// Escopo de tenant do menu Empresas (E23): o ADMIN opera a própria empresa
// (cadastro e integração), o SUPERADMIN opera qualquer uma, e o que é global
// ou destrutivo — listar, criar, editar razão social e ligar/desligar — segue
// só do SUPERADMIN.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const COMPANY_A = '11111111-1111-4111-8111-111111111111'
const COMPANY_B = '22222222-2222-4222-8222-222222222222'

let app: FastifyInstance
let tokens: Record<string, string>

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  tokens = {
    super: app.jwt.sign({ sub: 'super-1', email: 's@a.com', role: 'SUPERADMIN' }),
    adminA: app.jwt.sign({
      sub: 'admin-a',
      email: 'a@a.com',
      role: 'ADMIN',
      companyId: COMPANY_A,
    }),
    salesA: app.jwt.sign({
      sub: 'sales-a',
      email: 'v@a.com',
      role: 'SALESPERSON',
      companyId: COMPANY_A,
    }),
  }
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  prismaMock.user.findUnique.mockResolvedValue({ active: true })
  prismaMock.userPermission.findMany.mockResolvedValue([])
  prismaMock.company.findUnique.mockResolvedValue({
    id: COMPANY_A,
    name: 'Empresa A',
    cnpj: '00.000.000/0001-00',
    active: true,
    passProtheus: null,
    branches: [],
    users: [],
    _count: { orders: 0 },
  })
})

const auth = (who: keyof typeof tokens) => ({ authorization: `Bearer ${tokens[who]}` })

describe('GET /companies/:id', () => {
  it('ADMIN abre a ficha da própria empresa', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/companies/${COMPANY_A}`,
      headers: auth('adminA'),
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ id: COMPANY_A })
  })

  it('ADMIN não alcança empresa de outro tenant', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/companies/${COMPANY_B}`,
      headers: auth('adminA'),
    })
    expect(res.statusCode).toBe(403)
    expect(prismaMock.company.findUnique).not.toHaveBeenCalled()
  })

  it('vendedor não entra nem na própria empresa', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/companies/${COMPANY_A}`,
      headers: auth('salesA'),
    })
    expect(res.statusCode).toBe(403)
  })

  it('sem token, 401', async () => {
    const res = await app.inject({ method: 'GET', url: `/companies/${COMPANY_A}` })
    expect(res.statusCode).toBe(401)
  })
})

describe('integração Protheus — o que o ADMIN foi liberado a fazer', () => {
  it('PATCH /:id/protheus na própria empresa', async () => {
    prismaMock.company.update.mockResolvedValue({ id: COMPANY_A, passProtheus: null })
    const res = await app.inject({
      method: 'PATCH',
      url: `/companies/${COMPANY_A}/protheus`,
      headers: auth('adminA'),
      payload: { apiMetaVend: 'https://erp.exemplo/meta' },
    })
    expect(res.statusCode).toBe(200)
  })

  it('PATCH /:id/protheus de outro tenant é barrado antes do banco', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/companies/${COMPANY_B}/protheus`,
      headers: auth('adminA'),
      payload: { apiMetaVend: 'https://erp.exemplo/meta' },
    })
    expect(res.statusCode).toBe(403)
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })

  it('GET /:id/customers da própria empresa', async () => {
    prismaMock.customer.findMany.mockResolvedValue([])
    const res = await app.inject({
      method: 'GET',
      url: `/companies/${COMPANY_A}/customers`,
      headers: auth('adminA'),
    })
    expect(res.statusCode).toBe(200)
  })

  it('GET /:id/customers de outro tenant, 403', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/companies/${COMPANY_B}/customers`,
      headers: auth('adminA'),
    })
    expect(res.statusCode).toBe(403)
  })
})

// O app lê o dicionário de campos por aqui. A rota é estática e mora depois de
// /:id/field-config, que é companyScoped — se um dia o roteador passar a casar
// o :id primeiro, o vendedor levaria 403 e o app voltaria a mostrar todo campo
// que o admin ocultou (sem config, useFieldVisible devolve true).
describe('GET /companies/me/field-config — o contrato que o app consome', () => {
  it('o vendedor lê o config da própria empresa', async () => {
    prismaMock.company.findUnique.mockResolvedValue({
      fieldConfig: { hidden: ['orderItem.largura', 'orderItem.tara'], required: [] },
    })
    const res = await app.inject({
      method: 'GET',
      url: '/companies/me/field-config',
      headers: auth('salesA'),
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      hidden: ['orderItem.largura', 'orderItem.tara'],
      required: [],
    })
  })

  it('a rota estática não é engolida pela paramétrica /:id/field-config', async () => {
    prismaMock.company.findUnique.mockResolvedValue({ fieldConfig: null })
    const res = await app.inject({
      method: 'GET',
      url: '/companies/me/field-config',
      headers: auth('salesA'),
    })
    // Se tivesse casado /:id com id="me", o guard de ADMIN responderia 403
    expect(res.statusCode).toBe(200)
    expect(prismaMock.company.findUnique).toHaveBeenCalledWith({
      where: { id: COMPANY_A },
      select: { fieldConfig: true },
    })
  })

  it('empresa sem config devolve listas vazias — o app mostra tudo', async () => {
    prismaMock.company.findUnique.mockResolvedValue({ fieldConfig: null })
    const res = await app.inject({
      method: 'GET',
      url: '/companies/me/field-config',
      headers: auth('salesA'),
    })
    expect(res.json()).toEqual({ hidden: [], required: [] })
  })
})

describe('o que continua exclusivo do SUPERADMIN', () => {
  it.each([
    ['GET', '/companies'],
    ['POST', '/companies'],
  ])('%s %s é negado ao ADMIN', async (method, url) => {
    const res = await app.inject({
      method: method as 'GET' | 'POST',
      url,
      headers: auth('adminA'),
      payload: method === 'POST' ? { name: 'Nova', cnpj: '00.000.000/0001-00' } : undefined,
    })
    expect(res.statusCode).toBe(403)
  })

  it('PATCH /:id (razão social/CNPJ) é negado ao ADMIN', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/companies/${COMPANY_A}`,
      headers: auth('adminA'),
      payload: { name: 'Outro nome' },
    })
    expect(res.statusCode).toBe(403)
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })

  it('PATCH /:id/active é negado ao ADMIN — não dá para se trancar para fora', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/companies/${COMPANY_A}/active`,
      headers: auth('adminA'),
      payload: { active: false },
    })
    expect(res.statusCode).toBe(403)
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })

  it('e o SUPERADMIN segue passando nas quatro', async () => {
    prismaMock.company.findMany.mockResolvedValue([])
    const res = await app.inject({ method: 'GET', url: '/companies', headers: auth('super') })
    expect(res.statusCode).toBe(200)
  })
})

describe('GET /companies/:id/orders/:orderId/payload — JSON do pedido', () => {
  const ORDER_ID = '33333333-3333-4333-8333-333333333333'
  const order = (over: Record<string, unknown> = {}) => ({
    id: ORDER_ID,
    companyId: COMPANY_A,
    status: 'PENDING',
    emissao: new Date('2026-10-29T12:00:00Z'),
    mennota: null,
    notes: 'Entregar pela manhã',
    branch: { idProtheus: '01' },
    customer: { protheusCode: '000123', loja: '01', tes: '501' },
    user: { idVendProt: 'V001' },
    transportadora: null,
    condPag: { protheusCode: '001' },
    items: [
      {
        quantity: 2,
        unitPrice: 898.62,
        discount: 0,
        largura: null,
        espessura: null,
        encolhimento: null,
        xcrav: null,
        tara: null,
        product: { name: 'Filme', protheusCode: 'PA0001' },
      },
    ],
    ...over,
  })
  const url = `/companies/${COMPANY_A}/orders/${ORDER_ID}/payload`

  it('ADMIN vê o payload do Protheus do pedido da própria empresa', async () => {
    prismaMock.order.findFirst.mockResolvedValue(order())
    const res = await app.inject({ method: 'GET', url, headers: auth('adminA') })
    expect(res.statusCode).toBe(200)
    expect(res.json().PEDIDO[0]).toMatchObject({
      C5_XIDPED: ORDER_ID,
      C5_CLIENTE: '000123',
      C5_VEND1: 'V001',
      C5_XOBS: 'Entregar pela manhã',
      ITENS: [{ C6_PRODUTO: 'PA0001', C6_QTDVEN: '2', C6_TES: '501' }],
    })
    // Busca presa ao tenant da URL — pedido de outra empresa não aparece
    expect(prismaMock.order.findFirst.mock.calls[0][0].where).toEqual({
      id: ORDER_ID,
      companyId: COMPANY_A,
    })
  })

  it('ADMIN não alcança pedido de outro tenant', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/companies/${COMPANY_B}/orders/${ORDER_ID}/payload`,
      headers: auth('adminA'),
    })
    expect(res.statusCode).toBe(403)
    expect(prismaMock.order.findFirst).not.toHaveBeenCalled()
  })

  it('pedido inexistente → 404', async () => {
    prismaMock.order.findFirst.mockResolvedValue(null)
    const res = await app.inject({ method: 'GET', url, headers: auth('adminA') })
    expect(res.statusCode).toBe(404)
  })

  it('cadastro incompleto → 422 com o motivo, que é o que trava o envio', async () => {
    prismaMock.order.findFirst.mockResolvedValue(order({ user: { idVendProt: null } }))
    const res = await app.inject({ method: 'GET', url, headers: auth('adminA') })
    expect(res.statusCode).toBe(422)
    expect(res.json().message).toContain('Vendedor sem código Protheus')
  })

  it('vendedor não vê o JSON', async () => {
    const res = await app.inject({ method: 'GET', url, headers: auth('salesA') })
    expect(res.statusCode).toBe(403)
  })
})

// Plano 025: o pedido que ficou SYNCED sem número (envio sem confirmação) é
// liberado para reenvio pelo admin, depois de conferir no Protheus
describe('PATCH /companies/:id/orders/:orderId/reset-pending', () => {
  const ORDER = 'order-sem-numero'
  const release = (who: keyof typeof tokens, companyId = COMPANY_A) =>
    app.inject({
      method: 'PATCH',
      url: `/companies/${companyId}/orders/${ORDER}/reset-pending`,
      headers: auth(who),
    })

  beforeEach(() => {
    prismaMock.order.findFirst.mockImplementation(
      async (args: { where: { id: string; companyId: string } }) =>
        args.where.id === ORDER && args.where.companyId === COMPANY_A
          ? { id: ORDER, companyId: COMPANY_A, status: 'SYNCED', protheusOrderId: null }
          : null
    )
    prismaMock.order.update.mockResolvedValue({ id: ORDER, status: 'PENDING' })
  })

  it('ADMIN da empresa libera: o pedido volta a PENDING', async () => {
    const res = await release('adminA')
    expect(res.statusCode).toBe(200)
    expect(prismaMock.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ORDER },
        data: { status: 'PENDING', protheusOrderId: null, syncedAt: null },
      })
    )
  })

  it('ADMIN de outra empresa → 403, sem escrever', async () => {
    const res = await release('adminA', COMPANY_B)
    expect(res.statusCode).toBe(403)
    expect(prismaMock.order.update).not.toHaveBeenCalled()
  })

  it('vendedor → 403', async () => {
    const res = await release('salesA')
    expect(res.statusCode).toBe(403)
  })

  it('pedido com número do Protheus → 422, sem escrever', async () => {
    prismaMock.order.findFirst.mockResolvedValue({
      id: ORDER,
      status: 'SYNCED',
      protheusOrderId: '012283',
    })
    const res = await release('adminA')
    expect(res.statusCode).toBe(422)
    expect(res.json().message).toMatch(/número do Protheus/)
    expect(prismaMock.order.update).not.toHaveBeenCalled()
  })

  it('pedido que não é SYNCED (ex.: cancelado) → 422 do resetOrderToPending', async () => {
    prismaMock.order.findFirst.mockResolvedValue({
      id: ORDER,
      status: 'CANCELLED',
      protheusOrderId: null,
    })
    const res = await release('adminA')
    expect(res.statusCode).toBe(422)
    expect(prismaMock.order.update).not.toHaveBeenCalled()
  })

  it('pedido de outra empresa pelo id → 404', async () => {
    prismaMock.order.findFirst.mockResolvedValue(null)
    const res = await release('super')
    expect(res.statusCode).toBe(404)
  })
})
