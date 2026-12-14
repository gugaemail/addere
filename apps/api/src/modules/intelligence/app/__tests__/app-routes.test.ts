// Testes de integração das rotas do app do vendedor (E7) — posse por
// {companyId, vendorCode} e portões de acesso (idVendProt, empresa desligada).
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../../test-utils/prisma-mock')).mockDb())
vi.mock('../../agent/plan-summary.job', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fillDaySummary: vi.fn(async () => undefined),
}))

import { prismaMock, resetPrismaMock } from '../../../../test-utils/prisma-mock'
import { buildApp } from '../../../../app'
import { fillDaySummary } from '../../agent/plan-summary.job'

const COMPANY_A = '11111111-1111-4111-8111-111111111111'
const PLAN_ID = '33333333-3333-4333-8333-333333333333'
const ITEM_ID = '44444444-4444-4444-8444-444444444444'
const CLIENT_ID = '55555555-5555-4555-8555-555555555555'
const ORDER_ID = '66666666-6666-4666-8666-666666666666'
const CLIENT_ID_2 = '77777777-7777-4777-8777-777777777777'

let app: FastifyInstance

// idVendProt/empresa por usuário — requireVendorCode consulta user.findUnique
const USER_ROWS: Record<string, object> = {
  'seller-a': { active: true, idVendProt: 'V1', company: { intelligenceEnabled: true } },
  'seller-no-code': { active: true, idVendProt: null, company: { intelligenceEnabled: true } },
  'seller-off': { active: true, idVendProt: 'V9', company: { intelligenceEnabled: false } },
}

const fakePlan = (over: Record<string, unknown> = {}) => ({
  id: PLAN_ID,
  companyId: COMPANY_A,
  vendorCode: 'V1',
  date: new Date('2026-08-21T00:00:00Z'),
  kind: 'DAY',
  generatedAt: new Date(),
  engineVersion: 'engine-v1',
  goalGap: null,
  expectedAmount: 1500,
  grouping: 'Campinas',
  llmSummary: 'Comece por Campinas',
  status: 'GENERATED',
  items: [
    {
      id: ITEM_ID,
      planId: PLAN_ID,
      position: 1,
      customerCode: 'A',
      loja: '01',
      statusAtTime: 'LATE',
      scoreAtTime: 0.7,
      shortReason: 'motivo',
      suggestedOffer: null,
      expectedAmount: 750,
      origin: 'ENGINE',
      signalsSnapshot: { status: 'LATE', reasons: ['r'] },
      removedAt: null,
      movedToPlanId: null,
      lat: null,
      lng: null,
      distFromPrevM: null,
      etaMin: null,
      plannedTime: null,
      createdAt: new Date(),
    },
  ],
  ...over,
})

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  vi.mocked(fillDaySummary).mockClear()
  prismaMock.user.findUnique.mockImplementation(
    async (args: { where: { id: string } }) => USER_ROWS[args.where.id] ?? null
  )
})

const auth = (sub = 'seller-a') => ({
  authorization: `Bearer ${app.jwt.sign({ sub, email: 'x@a.com', role: 'SALESPERSON', companyId: COMPANY_A })}`,
})

describe('portões de acesso (require-vendor-code)', () => {
  it('sem idVendProt → 422 com orientação', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/intel/app/home',
      headers: auth('seller-no-code'),
    })
    expect(res.statusCode).toBe(422)
    expect(res.json().message).toContain('vendedor')
  })

  it('empresa com Inteligência desligada → 403', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/intel/app/home',
      headers: auth('seller-off'),
    })
    expect(res.statusCode).toBe(403)
  })

  it('sem token → 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/intel/app/home' })
    expect(res.statusCode).toBe(401)
  })

  it('marca o uso do app (decide a frase do Hoje de madrugada)', async () => {
    await app.inject({ method: 'GET', url: '/intel/app/home', headers: auth() })
    const update = prismaMock.user.update.mock.calls[0][0]
    expect(update.where).toEqual({ id: 'seller-a' })
    expect(update.data.lastAppSeenAt).toBeInstanceOf(Date)
  })

  it('uso marcado há menos de 15 min não grava de novo', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      ...USER_ROWS['seller-a'],
      lastAppSeenAt: new Date(Date.now() - 5 * 60_000),
    })
    await app.inject({ method: 'GET', url: '/intel/app/home', headers: auth() })
    expect(prismaMock.user.update).not.toHaveBeenCalled()
  })
})

describe('GET /intel/app/home e /plan', () => {
  it('home devolve resumo com carteira e frescor', async () => {
    prismaMock.visitPlan.findUnique.mockResolvedValue(fakePlan())
    prismaMock.customer.findMany.mockResolvedValue([{ protheusCode: 'A', loja: '01' }])
    prismaMock.customerSignal.findMany.mockResolvedValue([
      { customerCode: 'A', loja: '01', status: 'LATE' },
    ])
    const res = await app.inject({ method: 'GET', url: '/intel/app/home', headers: auth() })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.llmSummary).toBe('Comece por Campinas')
    expect(body.plan.itemsCount).toBe(1)
    expect(body.portfolio).toEqual({ total: 1, byStatus: { LATE: 1 } })
    expect(body.freshness.stale).toBe(true) // sem run OK mockado
    expect(fillDaySummary).not.toHaveBeenCalled() // a frase já existe
  })

  it('plano sem frase: a home pede a frase e responde sem esperar', async () => {
    prismaMock.visitPlan.findUnique.mockResolvedValue(fakePlan({ llmSummary: null }))
    const res = await app.inject({ method: 'GET', url: '/intel/app/home', headers: auth() })
    expect(res.statusCode).toBe(200)
    expect(res.json().llmSummary).toBeNull()
    expect(fillDaySummary).toHaveBeenCalledWith(COMPANY_A, PLAN_ID)
  })

  it('plan devolve DTO com itens, sinais e meta nula sem snapshot', async () => {
    prismaMock.visitPlan.findUnique.mockResolvedValue(fakePlan())
    prismaMock.customer.findMany.mockResolvedValue([
      {
        protheusCode: 'A',
        loja: '01',
        name: 'Cliente A',
        address: 'Rua X',
        municipio: 'Campinas',
        phone: null,
      },
    ])
    const res = await app.inject({ method: 'GET', url: '/intel/app/plan', headers: auth() })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.items[0].customerName).toBe('Cliente A')
    expect(body.items[0].signals.status).toBe('LATE')
    expect(body.goal).toBeNull()
  })

  // Plano 036: o id do cliente vem junto — a visita e a ficha abrem o cliente
  // que ficou fora dos 500 da lista do app
  it('plan traz o customerId do cliente; sem o cliente no banco, null', async () => {
    prismaMock.visitPlan.findUnique.mockResolvedValue(fakePlan())
    prismaMock.customer.findMany.mockResolvedValue([
      { id: 'cust-a', protheusCode: 'A', loja: '01', name: 'Cliente A' },
    ])
    const res = await app.inject({ method: 'GET', url: '/intel/app/plan', headers: auth() })
    expect(res.json().items[0].customerId).toBe('cust-a')
    expect(prismaMock.customer.findMany.mock.calls[0][0].select.id).toBe(true)

    prismaMock.customer.findMany.mockResolvedValue([])
    const missing = await app.inject({ method: 'GET', url: '/intel/app/plan', headers: auth() })
    expect(missing.json().items[0].customerId).toBeNull()
  })

  it('sem plano do dia → 404 com mensagem amigável', async () => {
    const res = await app.inject({ method: 'GET', url: '/intel/app/plan', headers: auth() })
    expect(res.statusCode).toBe(404)
  })
})

describe('PATCH /intel/app/plans/:id/items — posse', () => {
  it('plano de OUTRO vendedor → 403', async () => {
    prismaMock.visitPlan.findFirst.mockResolvedValue(fakePlan({ vendorCode: 'V2' }))
    const res = await app.inject({
      method: 'PATCH',
      url: `/intel/app/plans/${PLAN_ID}/items`,
      headers: auth(),
      payload: { ops: [{ opId: '1', type: 'remove', itemId: ITEM_ID }] },
    })
    expect(res.statusCode).toBe(403)
  })

  it('edição própria aplica ops e marca EDITED', async () => {
    prismaMock.visitPlan.findFirst.mockResolvedValue(fakePlan())
    prismaMock.visitPlan.findUnique.mockResolvedValue(fakePlan())
    prismaMock.customer.findMany.mockResolvedValue([])
    const res = await app.inject({
      method: 'PATCH',
      url: `/intel/app/plans/${PLAN_ID}/items`,
      headers: auth(),
      payload: { ops: [{ opId: 'op1', type: 'remove', itemId: ITEM_ID }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().applied).toEqual(['op1'])
    // persistiu removedAt + status EDITED na transação
    expect(prismaMock.visitPlanItem.update).toHaveBeenCalled()
    expect(prismaMock.visitPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'EDITED' }) })
    )
  })
})

describe('visitas — idempotência offline e posse', () => {
  const visitPayload = {
    clientId: CLIENT_ID,
    customerCode: 'A',
    loja: '01',
    arrivedAt: '2026-08-21T14:00:00.000Z',
  }

  it('check-in novo → 201; retry do mesmo clientId → atualiza (200)', async () => {
    prismaMock.visit.create.mockResolvedValue({ id: 'visit-1' })
    const first = await app.inject({
      method: 'POST',
      url: '/intel/app/visits',
      headers: auth(),
      payload: visitPayload,
    })
    expect(first.statusCode).toBe(201)

    prismaMock.visit.findUnique.mockResolvedValue({ id: 'visit-1', vendorCode: 'V1' })
    const retry = await app.inject({
      method: 'POST',
      url: '/intel/app/visits',
      headers: auth(),
      payload: visitPayload,
    })
    expect(retry.statusCode).toBe(200)
    expect(retry.json().updated).toBe(true)
  })

  it('check-in com planItemId promove o plano GENERATED → IN_PROGRESS', async () => {
    const PLAN_ITEM_ID = '7c1f9c0e-6d0e-4d8a-9f3b-2a1b3c4d5e6f'
    prismaMock.visitPlanItem.findFirst.mockResolvedValue({ id: PLAN_ITEM_ID, planId: 'plan-1' })
    prismaMock.visit.create.mockResolvedValue({ id: 'visit-3' })
    const res = await app.inject({
      method: 'POST',
      url: '/intel/app/visits',
      headers: auth(),
      payload: { ...visitPayload, planItemId: PLAN_ITEM_ID },
    })
    expect(res.statusCode).toBe(201)
    // Só GENERATED vira IN_PROGRESS — EDITED/IN_PROGRESS ficam como estão
    expect(prismaMock.visitPlan.updateMany).toHaveBeenCalledWith({
      where: { id: 'plan-1', status: 'GENERATED' },
      data: { status: 'IN_PROGRESS' },
    })
  })

  it('check-in sem planItemId (fora do plano) não mexe em plano nenhum', async () => {
    prismaMock.visit.create.mockResolvedValue({ id: 'visit-4' })
    const res = await app.inject({
      method: 'POST',
      url: '/intel/app/visits',
      headers: auth(),
      payload: visitPayload,
    })
    expect(res.statusCode).toBe(201)
    expect(prismaMock.visitPlan.updateMany).not.toHaveBeenCalled()
  })

  it('clientId de OUTRO vendedor → 409', async () => {
    prismaMock.visit.findUnique.mockResolvedValue({ id: 'visit-2', vendorCode: 'V2' })
    const res = await app.inject({
      method: 'POST',
      url: '/intel/app/visits',
      headers: auth(),
      payload: visitPayload,
    })
    expect(res.statusCode).toBe(409)
  })

  it('orderId de outro usuário → 422', async () => {
    prismaMock.order.findFirst.mockResolvedValue(null)
    const res = await app.inject({
      method: 'POST',
      url: '/intel/app/visits',
      headers: auth(),
      payload: { ...visitPayload, orderId: ORDER_ID },
    })
    expect(res.statusCode).toBe(422)
    expect(res.json().message).toContain('Pedido')
  })

  // Plano 006: o pedido passa a valer como check-in. A visita implícita nasce
  // sem GPS/duração (source: 'ORDER') e precisa deduplicar por dia civil —
  // senão a aderência passa a contar o mesmo atendimento duas vezes.
  describe('visita implícita (plano 006) — source e deduplicação por dia civil', () => {
    it('POST com source "ORDER" cria a visita com o source gravado', async () => {
      prismaMock.visit.create.mockResolvedValue({ id: 'visit-order-1' })
      const res = await app.inject({
        method: 'POST',
        url: '/intel/app/visits',
        headers: auth(),
        payload: { ...visitPayload, clientId: CLIENT_ID_2, source: 'ORDER', result: 'ORDER' },
      })
      expect(res.statusCode).toBe(201)
      expect(prismaMock.visit.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ source: 'ORDER', result: 'ORDER' }),
        })
      )
    })

    it('segundo POST ao mesmo cliente no mesmo dia não cria outra visita: atualiza a existente e preserva o arrivedAt do primeiro', async () => {
      prismaMock.visit.findMany.mockResolvedValue([
        {
          id: 'visit-same-day',
          clientId: CLIENT_ID,
          vendorCode: 'V1',
          customerCode: 'A',
          loja: '01',
          arrivedAt: new Date('2026-08-21T10:00:00.000Z'), // check-in da manhã
          result: null,
          orderId: null,
          source: 'CHECKIN',
        },
      ])
      prismaMock.order.findFirst.mockResolvedValue({ id: ORDER_ID })
      const res = await app.inject({
        method: 'POST',
        url: '/intel/app/visits',
        headers: auth(),
        payload: {
          ...visitPayload,
          clientId: CLIENT_ID_2, // pedido criado depois, pela aba Clientes
          arrivedAt: '2026-08-21T14:00:00.000Z',
          result: 'ORDER',
          orderId: ORDER_ID,
          source: 'ORDER',
        },
      })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ id: 'visit-same-day', clientId: CLIENT_ID, updated: true })
      expect(prismaMock.visit.create).not.toHaveBeenCalled()
      // Só result e orderId mudam — arrivedAt e source do check-in original
      // não entram no update, portanto ficam como estavam.
      expect(prismaMock.visit.update).toHaveBeenCalledWith({
        where: { id: 'visit-same-day' },
        data: { result: 'ORDER', orderId: ORDER_ID },
      })
    })

    it('mesmo cliente em dia civil diferente cria uma visita nova', async () => {
      prismaMock.visit.findMany.mockResolvedValue([
        {
          id: 'visit-day-before',
          clientId: CLIENT_ID,
          vendorCode: 'V1',
          customerCode: 'A',
          loja: '01',
          arrivedAt: new Date('2026-08-20T23:50:00.000Z'), // 20:50 em SP, dia 20
          result: null,
          orderId: null,
          source: 'CHECKIN',
        },
      ])
      prismaMock.visit.create.mockResolvedValue({ id: 'visit-new-day' })
      const res = await app.inject({
        method: 'POST',
        url: '/intel/app/visits',
        headers: auth(),
        payload: { ...visitPayload, clientId: CLIENT_ID_2, arrivedAt: '2026-08-21T14:00:00.000Z' },
      })
      expect(res.statusCode).toBe(201)
      expect(prismaMock.visit.create).toHaveBeenCalled()
      expect(prismaMock.visit.update).not.toHaveBeenCalled()
    })

    it('visita implícita com planItemId promove o plano GENERATED → IN_PROGRESS mesmo passando pela deduplicação', async () => {
      const PLAN_ITEM_ID = '7c1f9c0e-6d0e-4d8a-9f3b-2a1b3c4d5e6f'
      prismaMock.visitPlanItem.findFirst.mockResolvedValue({ id: PLAN_ITEM_ID, planId: 'plan-1' })
      prismaMock.visit.findMany.mockResolvedValue([
        {
          id: 'visit-same-day-2',
          clientId: CLIENT_ID,
          vendorCode: 'V1',
          customerCode: 'A',
          loja: '01',
          arrivedAt: new Date('2026-08-21T10:00:00.000Z'),
          result: null,
          orderId: null,
          planItemId: null,
          source: 'CHECKIN',
        },
      ])
      const res = await app.inject({
        method: 'POST',
        url: '/intel/app/visits',
        headers: auth(),
        payload: {
          ...visitPayload,
          clientId: CLIENT_ID_2,
          arrivedAt: '2026-08-21T14:00:00.000Z',
          result: 'ORDER',
          source: 'ORDER',
          planItemId: PLAN_ITEM_ID,
        },
      })
      expect(res.statusCode).toBe(200)
      expect(prismaMock.visitPlan.updateMany).toHaveBeenCalledWith({
        where: { id: 'plan-1', status: 'GENERATED' },
        data: { status: 'IN_PROGRESS' },
      })
    })

    it('orderId de outro usuário continua rejeitado para a visita implícita (source ORDER), sem tocar na deduplicação', async () => {
      prismaMock.order.findFirst.mockResolvedValue(null)
      const res = await app.inject({
        method: 'POST',
        url: '/intel/app/visits',
        headers: auth(),
        payload: {
          ...visitPayload,
          clientId: CLIENT_ID_2,
          result: 'ORDER',
          source: 'ORDER',
          orderId: ORDER_ID,
        },
      })
      expect(res.statusCode).toBe(422)
      expect(res.json().message).toContain('Pedido')
      expect(prismaMock.visit.findMany).not.toHaveBeenCalled()
      expect(prismaMock.visit.create).not.toHaveBeenCalled()
    })

    it('visita implícita (ORDER) existente + check-in explícito (CHECKIN) no mesmo dia: a linha adota o clientId novo, vira CHECKIN, e um PATCH nesse clientId acha a visita', async () => {
      prismaMock.visit.findMany.mockResolvedValue([
        {
          id: 'visit-implicit',
          clientId: CLIENT_ID, // gerado quando o pedido criou a visita implícita
          vendorCode: 'V1',
          customerCode: 'A',
          loja: '01',
          arrivedAt: new Date('2026-08-21T10:00:00.000Z'), // instante do pedido
          result: 'ORDER',
          orderId: ORDER_ID,
          source: 'ORDER',
        },
      ])
      const res = await app.inject({
        method: 'POST',
        url: '/intel/app/visits',
        headers: auth(),
        payload: {
          ...visitPayload,
          clientId: CLIENT_ID_2, // gerado pelo app ao tocar em "Cheguei"
          arrivedAt: '2026-08-21T14:00:00.000Z',
          source: 'CHECKIN',
          lat: -22.9,
          lng: -47.0,
          accuracyM: 15,
        },
      })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ id: 'visit-implicit', clientId: CLIENT_ID_2, updated: true })
      expect(prismaMock.visit.update).toHaveBeenCalledWith({
        where: { id: 'visit-implicit' },
        data: {
          result: 'ORDER', // preservado — a venda já estava registrada
          orderId: ORDER_ID,
          clientId: CLIENT_ID_2,
          source: 'CHECKIN',
          lat: -22.9,
          lng: -47.0,
          accuracyM: 15,
        },
      })

      // O PATCH que a tela de Rota faz ao concluir a visita usa o clientId
      // que ela mesma gerou (CLIENT_ID_2) — sem a adoção acima, dava 404 e
      // leftAt/result/notes do check-in explícito se perdiam.
      resetPrismaMock()
      prismaMock.user.findUnique.mockResolvedValue(USER_ROWS['seller-a'])
      prismaMock.visit.findFirst.mockResolvedValue({ id: 'visit-implicit' })
      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/intel/app/visits/${CLIENT_ID_2}`,
        headers: auth(),
        payload: { result: 'NO_ORDER', leftAt: '2026-08-21T14:20:00.000Z' },
      })
      expect(patchRes.statusCode).toBe(200)
    })

    it('visita explícita (CHECKIN) existente + pedido implícito (ORDER) no mesmo dia: o clientId e o source da existente NÃO mudam', async () => {
      prismaMock.visit.findMany.mockResolvedValue([
        {
          id: 'visit-explicit',
          clientId: CLIENT_ID, // do check-in, ainda pendente de PATCH na tela de visita
          vendorCode: 'V1',
          customerCode: 'A',
          loja: '01',
          arrivedAt: new Date('2026-08-21T08:00:00.000Z'),
          result: null,
          orderId: null,
          source: 'CHECKIN',
        },
      ])
      prismaMock.order.findFirst.mockResolvedValue({ id: ORDER_ID })
      const res = await app.inject({
        method: 'POST',
        url: '/intel/app/visits',
        headers: auth(),
        payload: {
          ...visitPayload,
          clientId: CLIENT_ID_2, // visita implícita nascida do pedido, pela aba Clientes
          arrivedAt: '2026-08-21T14:00:00.000Z',
          result: 'ORDER',
          source: 'ORDER',
          orderId: ORDER_ID,
        },
      })
      expect(res.statusCode).toBe(200)
      // O clientId e o source continuam os do check-in: a tela de visita pode
      // concluir mais tarde com um PATCH nesse clientId, e ele não pode sumir.
      expect(res.json()).toEqual({ id: 'visit-explicit', clientId: CLIENT_ID, updated: true })
      expect(prismaMock.visit.update).toHaveBeenCalledWith({
        where: { id: 'visit-explicit' },
        data: { result: 'ORDER', orderId: ORDER_ID },
      })
    })

    it('visita implícita sem planItemId + check-in no mesmo dia trazendo um planItemId válido: a linha ganha o vínculo com o plano', async () => {
      // Cenário: pedido de manhã para cliente fora do plano (planItemId null);
      // o gerente inclui o cliente no plano no meio do dia; à tarde o
      // vendedor toca em "Cheguei" e o POST chega com o planItemId novo.
      const PLAN_ITEM_ID = '7c1f9c0e-6d0e-4d8a-9f3b-2a1b3c4d5e6f'
      prismaMock.visitPlanItem.findFirst.mockResolvedValue({ id: PLAN_ITEM_ID, planId: 'plan-1' })
      prismaMock.visit.findMany.mockResolvedValue([
        {
          id: 'visit-no-plan',
          clientId: CLIENT_ID,
          vendorCode: 'V1',
          customerCode: 'A',
          loja: '01',
          arrivedAt: new Date('2026-08-21T10:00:00.000Z'),
          result: 'ORDER',
          orderId: null,
          planItemId: null, // fora do plano quando o pedido foi feito
          source: 'ORDER',
        },
      ])
      const res = await app.inject({
        method: 'POST',
        url: '/intel/app/visits',
        headers: auth(),
        payload: {
          ...visitPayload,
          clientId: CLIENT_ID_2,
          arrivedAt: '2026-08-21T14:00:00.000Z',
          planItemId: PLAN_ITEM_ID,
        },
      })
      expect(res.statusCode).toBe(200)
      expect(prismaMock.visit.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'visit-no-plan' },
          data: expect.objectContaining({ planItemId: PLAN_ITEM_ID }),
        })
      )
    })

    it('visita existente com planItemId + POST no mesmo dia sem planItemId: o vínculo não é zerado', async () => {
      const PLAN_ITEM_ID = '7c1f9c0e-6d0e-4d8a-9f3b-2a1b3c4d5e6f'
      prismaMock.visit.findMany.mockResolvedValue([
        {
          id: 'visit-with-plan',
          clientId: CLIENT_ID,
          vendorCode: 'V1',
          customerCode: 'A',
          loja: '01',
          arrivedAt: new Date('2026-08-21T10:00:00.000Z'),
          result: null,
          orderId: null,
          planItemId: PLAN_ITEM_ID,
          source: 'CHECKIN',
        },
      ])
      const res = await app.inject({
        method: 'POST',
        url: '/intel/app/visits',
        headers: auth(),
        payload: {
          ...visitPayload,
          clientId: CLIENT_ID_2,
          arrivedAt: '2026-08-21T14:00:00.000Z',
          result: 'ORDER',
          source: 'ORDER',
          // sem planItemId no corpo
        },
      })
      expect(res.statusCode).toBe(200)
      expect(prismaMock.visit.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'visit-with-plan' },
          data: expect.objectContaining({ planItemId: PLAN_ITEM_ID }),
        })
      )
    })
  })

  describe('atendimento à distância (plano 011) — sem GPS, canal e prioridade no dia', () => {
    const sameDayVisit = (over: Record<string, unknown>) => ({
      id: 'visit-existing',
      clientId: CLIENT_ID,
      vendorCode: 'V1',
      customerCode: 'A',
      loja: '01',
      arrivedAt: new Date('2026-08-21T10:00:00.000Z'),
      result: null,
      orderId: null,
      channel: null,
      ...over,
    })
    const post = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/intel/app/visits',
        headers: auth(),
        payload: {
          ...visitPayload,
          clientId: CLIENT_ID_2,
          arrivedAt: '2026-08-21T14:00:00.000Z',
          ...payload,
        },
      })

    it('REMOTE grava o canal e descarta a posição que o app mandou', async () => {
      prismaMock.visit.create.mockResolvedValue({ id: 'visit-remote' })
      const res = await post({
        source: 'REMOTE',
        channel: 'WHATSAPP',
        lat: -23.5,
        lng: -46.6,
        accuracyM: 10,
      })
      expect(res.statusCode).toBe(201)
      expect(prismaMock.visit.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            source: 'REMOTE',
            channel: 'WHATSAPP',
            lat: null,
            lng: null,
            accuracyM: null,
          }),
        })
      )
    })

    it('CHECKIN com channel no corpo grava channel null', async () => {
      prismaMock.visit.create.mockResolvedValue({ id: 'visit-checkin' })
      await post({ source: 'CHECKIN', channel: 'PHONE', lat: -23.5, lng: -46.6 })
      expect(prismaMock.visit.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            source: 'CHECKIN',
            channel: null,
            lat: -23.5,
            lng: -46.6,
          }),
        })
      )
    })

    it('existente ORDER + chega REMOTE: adota o clientId e vira REMOTE, mantendo o pedido', async () => {
      prismaMock.visit.findMany.mockResolvedValue([
        sameDayVisit({ source: 'ORDER', result: 'ORDER', orderId: ORDER_ID }),
      ])
      const res = await post({ source: 'REMOTE', channel: 'PHONE' })
      expect(res.json()).toEqual({ id: 'visit-existing', clientId: CLIENT_ID_2, updated: true })
      expect(prismaMock.visit.update).toHaveBeenCalledWith({
        where: { id: 'visit-existing' },
        data: {
          result: 'ORDER',
          orderId: ORDER_ID,
          clientId: CLIENT_ID_2,
          source: 'REMOTE',
          lat: null,
          lng: null,
          accuracyM: null,
          channel: 'PHONE',
        },
      })
    })

    it('existente REMOTE + chega CHECKIN (ligou de manhã, foi à tarde): vira presencial com o GPS e sem canal', async () => {
      prismaMock.visit.findMany.mockResolvedValue([
        sameDayVisit({ source: 'REMOTE', channel: 'WHATSAPP', result: 'RESCHEDULED' }),
      ])
      const res = await post({ source: 'CHECKIN', lat: -22.9, lng: -47.0, accuracyM: 15 })
      expect(res.json()).toEqual({ id: 'visit-existing', clientId: CLIENT_ID_2, updated: true })
      expect(prismaMock.visit.update).toHaveBeenCalledWith({
        where: { id: 'visit-existing' },
        data: {
          result: 'RESCHEDULED',
          orderId: null,
          clientId: CLIENT_ID_2,
          source: 'CHECKIN',
          lat: -22.9,
          lng: -47.0,
          accuracyM: 15,
          channel: null,
        },
      })
    })

    it('existente REMOTE + chega ORDER: continua REMOTE (clientId e canal intactos) e ganha o pedido', async () => {
      prismaMock.visit.findMany.mockResolvedValue([
        sameDayVisit({ source: 'REMOTE', channel: 'PHONE' }),
      ])
      prismaMock.order.findFirst.mockResolvedValue({ id: ORDER_ID })
      const res = await post({ source: 'ORDER', result: 'ORDER', orderId: ORDER_ID })
      expect(res.json()).toEqual({ id: 'visit-existing', clientId: CLIENT_ID, updated: true })
      expect(prismaMock.visit.update).toHaveBeenCalledWith({
        where: { id: 'visit-existing' },
        data: { result: 'ORDER', orderId: ORDER_ID },
      })
    })

    it('existente CHECKIN + chega REMOTE: continua presencial', async () => {
      prismaMock.visit.findMany.mockResolvedValue([
        sameDayVisit({ source: 'CHECKIN', lat: -22.9, lng: -47.0 }),
      ])
      const res = await post({ source: 'REMOTE', channel: 'WHATSAPP' })
      expect(res.json()).toEqual({ id: 'visit-existing', clientId: CLIENT_ID, updated: true })
      expect(prismaMock.visit.update).toHaveBeenCalledWith({
        where: { id: 'visit-existing' },
        data: { result: null, orderId: null },
      })
    })

    it('PATCH com channel grava o canal na visita REMOTE e ignora na CHECKIN', async () => {
      prismaMock.visit.findFirst.mockResolvedValue({ id: 'visit-remote', source: 'REMOTE' })
      await app.inject({
        method: 'PATCH',
        url: `/intel/app/visits/${CLIENT_ID}`,
        headers: auth(),
        payload: { result: 'ORDER', channel: 'WHATSAPP' },
      })
      expect(prismaMock.visit.update).toHaveBeenLastCalledWith({
        where: { id: 'visit-remote' },
        data: { result: 'ORDER', channel: 'WHATSAPP' },
      })

      prismaMock.visit.findFirst.mockResolvedValue({ id: 'visit-checkin', source: 'CHECKIN' })
      await app.inject({
        method: 'PATCH',
        url: `/intel/app/visits/${CLIENT_ID}`,
        headers: auth(),
        payload: { result: 'ORDER', channel: 'WHATSAPP' },
      })
      expect(prismaMock.visit.update).toHaveBeenLastCalledWith({
        where: { id: 'visit-checkin' },
        data: { result: 'ORDER' },
      })
    })
  })

  it('PATCH fecha a visita própria; de outro vendedor → 404', async () => {
    prismaMock.visit.findFirst.mockResolvedValue({ id: 'visit-1' })
    const ok = await app.inject({
      method: 'PATCH',
      url: `/intel/app/visits/${CLIENT_ID}`,
      headers: auth(),
      payload: { result: 'NO_ORDER', noOrderReason: 'sem verba' },
    })
    expect(ok.statusCode).toBe(200)

    resetPrismaMock()
    prismaMock.user.findUnique.mockResolvedValue(USER_ROWS['seller-a'])
    prismaMock.visit.findFirst.mockResolvedValue(null) // filtro por vendorCode não achou
    const denied = await app.inject({
      method: 'PATCH',
      url: `/intel/app/visits/${CLIENT_ID}`,
      headers: auth(),
      payload: { result: 'ORDER' },
    })
    expect(denied.statusCode).toBe(404)
  })
})

// Histórico de visitas do vendedor (plano 003) — GET /intel/app/visits.
// Decisão inegociável do plano: a rota é estritamente do dono do token, sem
// parâmetro vendorCode (ver grep do critério de conclusão); quem prova isso
// aqui é o teste de isolamento abaixo.
describe('GET /intel/app/visits — histórico (plano 003)', () => {
  // Duas visitas de vendedores diferentes "no banco" — o mock simula o
  // filtro do `where` (como userPermission.findMany faz em manager-routes.test.ts),
  // para provar que é a query, e não um acaso do mock, que isola por vendorCode.
  const ALL_VISITS = [
    {
      id: 'visit-v1',
      vendorCode: 'V1',
      customerCode: 'A',
      loja: '01',
      arrivedAt: new Date('2026-08-21T14:00:00.000Z'),
      leftAt: new Date('2026-08-21T14:24:00.000Z'),
      planItemId: null,
      result: 'ORDER',
      noOrderReason: null,
      orderId: null,
      source: 'CHECKIN',
    },
    {
      id: 'visit-v2',
      vendorCode: 'V2',
      customerCode: 'B',
      loja: '01',
      arrivedAt: new Date('2026-08-22T14:00:00.000Z'),
      leftAt: new Date('2026-08-22T14:24:00.000Z'),
      planItemId: null,
      result: 'ORDER',
      noOrderReason: null,
      orderId: null,
      source: 'CHECKIN',
    },
  ]

  it('devolve só as visitas do vendorCode do token, mesmo com visita de outro vendedor no banco', async () => {
    prismaMock.visit.findMany.mockImplementation(async (args: { where: { vendorCode: string } }) =>
      ALL_VISITS.filter((v) => v.vendorCode === args.where.vendorCode)
    )
    prismaMock.customer.findMany.mockResolvedValue([
      { protheusCode: 'A', loja: '01', name: 'Cliente A' },
    ])
    const res = await app.inject({
      method: 'GET',
      url: '/intel/app/visits?from=2026-08-01&to=2026-08-31',
      headers: auth(),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].customerCode).toBe('A')
    expect(body.items.find((i: { customerCode: string }) => i.customerCode === 'B')).toBeUndefined()
  })

  it('sem idVendProt → 422 (mesmo portão de requireVendorCode das outras rotas)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/intel/app/visits',
      headers: auth('seller-no-code'),
    })
    expect(res.statusCode).toBe(422)
  })

  it('empresa com Inteligência desligada → 403', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/intel/app/visits',
      headers: auth('seller-off'),
    })
    expect(res.statusCode).toBe(403)
  })

  it('janela maior que 90 dias → 400', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/intel/app/visits?from=2026-01-01&to=2026-08-01',
      headers: auth(),
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toContain('90 dias')
  })

  it('período sem visitas → 200 com total 0 e lista vazia (não 404)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/intel/app/visits?from=2026-08-01&to=2026-08-31',
      headers: auth(),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total).toBe(0)
    expect(body.withOrder).toBe(0)
    expect(body.outOfPlan).toBe(0)
    expect(body.items).toEqual([])
  })
})

describe('mensagens e feedback', () => {
  it('mensagem sem LLM usa o template determinístico e registra', async () => {
    prismaMock.customer.findFirst.mockResolvedValue({
      name: 'Padaria Central',
      municipio: 'Campinas',
    })
    prismaMock.company.findUnique.mockResolvedValue({ id: COMPANY_A, intelligenceConfig: null })
    prismaMock.customerSignal.findUnique.mockResolvedValue({
      status: 'LATE',
      confidence: 'HIGH',
      cycleDays: 28,
      daysSinceLastPurchase: 41,
      orders12m: 10,
      avgTicket: 1500,
      trendPct: null,
      usualMix: [],
      cutMix: [],
      reasons: [],
    })
    prismaMock.customerMessage.create.mockImplementation(
      async (args: { data: Record<string, unknown> }) => ({
        id: 'msg-1',
        generatedAt: new Date(),
        ...args.data,
      })
    )
    const res = await app.inject({
      method: 'POST',
      url: '/intel/app/messages',
      headers: auth(),
      payload: { customerCode: 'A', loja: '01', template: 'WENT_QUIET' },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.text).toContain('Padaria Central')
    expect(body.text).toContain('41 dias')
    expect(body.text).toContain('28 dias')
  })

  it('mensagem lê os títulos em aberto do cliente (não zera mais)', async () => {
    prismaMock.customer.findFirst.mockResolvedValue({
      name: 'Padaria Central',
      municipio: 'Campinas',
    })
    prismaMock.customerSignal.findUnique.mockResolvedValue({
      status: 'LATE',
      confidence: 'HIGH',
      cycleDays: 28,
      daysSinceLastPurchase: 41,
      orders12m: 10,
      avgTicket: 1500,
      trendPct: null,
      usualMix: [],
      cutMix: [],
      reasons: [],
    })
    prismaMock.customerMessage.create.mockImplementation(
      async (args: { data: Record<string, unknown> }) => ({
        id: 'msg-1',
        generatedAt: new Date(),
        ...args.data,
      })
    )
    await app.inject({
      method: 'POST',
      url: '/intel/app/messages',
      headers: auth(),
      payload: { customerCode: 'A', loja: '01', template: 'WENT_QUIET' },
    })
    expect(prismaMock.openTitle.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: COMPANY_A, customerCode: 'A', loja: '01' } })
    )
  })

  it.each([
    ['status BLOCKED no sinal', { msblql: null }, 'BLOCKED'],
    ['bloqueado no cadastro (MSBLQL=1), sinal ainda em dia', { msblql: '1' }, 'ON_CYCLE'],
  ])('cliente bloqueado → 422 e nenhuma mensagem (%s)', async (_label, customerOver, status) => {
    prismaMock.customer.findFirst.mockResolvedValue({
      name: 'Padaria Central',
      municipio: 'Campinas',
      ...customerOver,
    })
    prismaMock.customerSignal.findUnique.mockResolvedValue({
      status,
      confidence: 'HIGH',
      cycleDays: 28,
      daysSinceLastPurchase: 41,
      orders12m: 10,
      avgTicket: 1500,
      trendPct: null,
      usualMix: [],
      cutMix: [],
      reasons: [],
    })
    const res = await app.inject({
      method: 'POST',
      url: '/intel/app/messages',
      headers: auth(),
      payload: { customerCode: 'A', loja: '01', template: 'STALLED_PROPOSAL' },
    })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({ code: 'CUSTOMER_BLOCKED' })
    expect(prismaMock.customerMessage.create).not.toHaveBeenCalled()
  })

  it('cliente fora da carteira → 404 (não revela existência)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/intel/app/messages',
      headers: auth(),
      payload: { customerCode: 'DE-OUTRO', loja: '01', template: 'REACTIVATE' },
    })
    expect(res.statusCode).toBe(404)
  })

  it('feedback em item de plano de outro vendedor → 404', async () => {
    prismaMock.visitPlanItem.findFirst.mockResolvedValue(null)
    const res = await app.inject({
      method: 'POST',
      url: '/intel/app/feedback',
      headers: auth(),
      payload: { targetType: 'ITEM', targetId: ITEM_ID, rating: -1 },
    })
    expect(res.statusCode).toBe(404)
  })

  it('feedback válido em plano próprio → 201', async () => {
    prismaMock.visitPlan.findFirst.mockResolvedValue({ id: PLAN_ID })
    prismaMock.intelFeedback.create.mockResolvedValue({ id: 'fb-1' })
    const res = await app.inject({
      method: 'POST',
      url: '/intel/app/feedback',
      headers: auth(),
      payload: { targetType: 'PLAN', targetId: PLAN_ID, rating: 1, comment: 'plano bom' },
    })
    expect(res.statusCode).toBe(201)
  })
})

describe('POST /intel/app/messages/:id/sent — marca envio', () => {
  const MSG_ID = 'ed3e7801-f230-43de-b383-4ba7cfb497ea'
  const markSent = (payload: Record<string, unknown>) =>
    app.inject({
      method: 'POST',
      url: `/intel/app/messages/${MSG_ID}/sent`,
      headers: auth(),
      payload,
    })

  it('corpo vazio (app até 09/10/2026) → 200 e canal whatsapp — antes era 400 e a fila descartava', async () => {
    prismaMock.customerMessage.findFirst.mockResolvedValue({ id: MSG_ID })
    const res = await markSent({})
    expect(res.statusCode).toBe(200)
    expect(prismaMock.customerMessage.update).toHaveBeenCalledWith({
      where: { id: MSG_ID },
      data: { sentAt: expect.any(Date), channel: 'whatsapp' },
    })
  })

  it('canal copy é gravado', async () => {
    prismaMock.customerMessage.findFirst.mockResolvedValue({ id: MSG_ID })
    await markSent({ channel: 'copy' })
    expect(prismaMock.customerMessage.update).toHaveBeenCalledWith({
      where: { id: MSG_ID },
      data: { sentAt: expect.any(Date), channel: 'copy' },
    })
  })

  it('canal desconhecido continua 400; mensagem de outro vendedor → 404', async () => {
    expect((await markSent({ channel: 'sms' })).statusCode).toBe(400)
    prismaMock.customerMessage.findFirst.mockResolvedValue(null)
    expect((await markSent({ channel: 'whatsapp' })).statusCode).toBe(404)
    expect(prismaMock.customerMessage.update).not.toHaveBeenCalled()
  })
})

describe('briefing', () => {
  it('cliente da carteira sem sinais → 404 amigável; com sinais → DTO com fallback', async () => {
    prismaMock.customer.findFirst.mockResolvedValue({ name: 'Cliente A', municipio: 'Campinas' })
    const noSignals = await app.inject({
      method: 'GET',
      url: '/intel/app/customers/A/01/briefing',
      headers: auth(),
    })
    expect(noSignals.statusCode).toBe(404)
    expect(noSignals.json().message).toContain('Sinais')

    prismaMock.customerSignal.findUnique.mockResolvedValue({
      status: 'LATE',
      confidence: 'HIGH',
      cycleDays: 28,
      daysSinceLastPurchase: 41,
      orders12m: 10,
      avgTicket: 1500,
      trendPct: -10,
      usualMix: [],
      cutMix: [],
      reasons: ['Compra a cada 28 dias, está no dia 41'],
    })
    prismaMock.company.findUnique.mockResolvedValue({ id: COMPANY_A, intelligenceConfig: null })
    const res = await app.inject({
      method: 'GET',
      url: '/intel/app/customers/A/01/briefing',
      headers: auth(),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.signals.status).toBe('LATE')
    expect(body.text).toBeNull() // sem ANTHROPIC_API_KEY → fallback só-motor
  })
})
