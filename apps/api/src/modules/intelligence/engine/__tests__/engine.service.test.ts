import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../../test-utils/prisma-mock')).mockDb())

import { Prisma } from '@prisma/client'
import { prismaMock, resetPrismaMock } from '../../../../test-utils/prisma-mock'
import { runEngine } from '../engine.service'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)

function baseMocks() {
  prismaMock.company.findUnique.mockResolvedValue({ id: COMPANY, intelligenceEnabled: true })
  prismaMock.customer.findMany.mockResolvedValue([
    {
      protheusCode: 'A',
      loja: '01',
      name: 'Cliente A',
      vendorCode: 'V1',
      msblql: null,
      ultcom: null,
      creditLimit: null,
      segment: null,
      municipio: 'Campinas',
      bairro: null,
    },
    {
      protheusCode: 'B',
      loja: '01',
      name: 'Cliente B (bloqueado)',
      vendorCode: 'V1',
      msblql: '1',
      ultcom: daysAgo(30),
      creditLimit: null,
      segment: null,
      municipio: 'Campinas',
      bairro: null,
    },
  ])
  // 4 pedidos do cliente A, ciclo ~20d, último há 10d
  prismaMock.salesItem.findMany.mockResolvedValue(
    [70, 50, 30, 10].map((d, i) => ({
      orderRef: `PED${i}`,
      date: daysAgo(d),
      productCode: 'P1',
      productDesc: 'Produto 1',
      amount: 500,
      customerCode: 'A',
      loja: '01',
    }))
  )
  prismaMock.user.findMany.mockResolvedValue([{ idVendProt: 'V1', visitsPerDay: 5 }])
  // Plano 038: metas e planos vêm numa leitura em lote, não por vendedor
  prismaMock.goalSnapshot.findMany.mockResolvedValue([
    { vendorCode: 'V1', goalAmount: 10_000, soldAmount: 4_000 },
  ])
  prismaMock.visitPlan.create.mockResolvedValue({ id: 'plan-1' })
}

/** Planos já gravados, por tipo — o motor lê o dia e a semana com findMany */
function existingPlans(byKind: { DAY?: object[]; WEEK?: object[] }) {
  prismaMock.visitPlan.findMany.mockImplementation(
    async (args: { where: { kind: 'DAY' | 'WEEK' } }) => byKind[args.where.kind] ?? []
  )
}

describe('runEngine (E5)', () => {
  beforeEach(() => {
    resetPrismaMock()
    baseMocks()
  })

  it('título vencido além de blocked_days bloqueia mesmo sem dias_atraso da consulta', async () => {
    // A consulta de referência da SE1 não traz dias_atraso (daysOverdue null no
    // banco). O atraso tem de sair do vencimento — antes, o bloqueio nunca disparava.
    const venceu10DiasAtras = new Date(`${daysAgo(10).toISOString().slice(0, 10)}T00:00:00.000Z`)
    prismaMock.openTitle.findMany.mockResolvedValue([
      {
        customerCode: 'A',
        loja: '01',
        balance: 1_500,
        dueDate: venceu10DiasAtras,
        daysOverdue: null,
      },
    ])

    await runEngine(COMPANY, 'run-1')

    const items = prismaMock.visitPlan.create.mock.calls[0][0].data.items.create
    const a = items.find((i: { customerCode: string }) => i.customerCode === 'A')
    expect(a.statusAtTime).toBe('BLOCKED')
    expect(a.signalsSnapshot.openTitles.maxDaysOverdue).toBeGreaterThanOrEqual(9)
  })

  it('grava sinais + plano do dia com bloqueado ao final', async () => {
    const summary = await runEngine(COMPANY, 'run-1')

    expect(summary).toMatchObject({ customers: 2, signals: 2, sellers: 1, plansCreated: 1, plansSkipped: 0 })

    // Plano: A (no ciclo) primeiro, B (bloqueado) na seção final
    const planArgs = prismaMock.visitPlan.create.mock.calls[0][0]
    const items = planArgs.data.items.create
    expect(items.map((i: { customerCode: string }) => i.customerCode)).toEqual(['A', 'B'])
    expect(items[0].statusAtTime).toBe('ON_CYCLE')
    expect(items[0].signalsSnapshot.reasons.length).toBeGreaterThan(0)
    expect(items[1].statusAtTime).toBe('BLOCKED')
    expect(planArgs.data.goalGap).toBe(6_000)
    expect(planArgs.data.grouping).toBe('Campinas')
    expect(planArgs.data.status).toBe('GENERATED')

    // Sinais: replace por tenant em transação
    expect(prismaMock.customerSignal.deleteMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY },
    })
    const signalRows = prismaMock.customerSignal.createMany.mock.calls[0][0].data
    expect(signalRows).toHaveLength(2)
    const a = signalRows.find((r: { customerCode: string }) => r.customerCode === 'A')
    expect(a.status).toBe('ON_CYCLE')
    expect(a.cycleDays).toBe(20)
    expect(a.scoreTotal).not.toBeNull()
  })

  it('não sobrescreve plano EDITED do dia', async () => {
    // O plano da semana também EDITED: de segunda a quinta o motor monta a
    // semana (E18), e sem isto o create da semana fazia o teste depender do
    // dia em que roda (passava de sexta a domingo, falhava nos outros)
    existingPlans({
      DAY: [{ id: 'plan-x', vendorCode: 'V1', status: 'EDITED' }],
      WEEK: [{ id: 'week-x', vendorCode: 'V1', status: 'EDITED', items: [] }],
    })
    const summary = await runEngine(COMPANY, 'run-2')
    expect(summary.plansSkipped).toBe(1)
    expect(summary.plansCreated).toBe(0)
    expect(prismaMock.visitPlan.create).not.toHaveBeenCalled()
    expect(prismaMock.visitPlan.delete).not.toHaveBeenCalled()
  })

  it('plano GENERATED existente é substituído (delete + create)', async () => {
    existingPlans({ DAY: [{ id: 'plan-old', vendorCode: 'V1', status: 'GENERATED' }] })
    const summary = await runEngine(COMPANY, 'run-3')
    // Plano 038: só apaga se ainda for GENERATED, na mesma transação do create
    expect(prismaMock.visitPlan.delete).toHaveBeenCalledWith({
      where: { id: 'plan-old', status: 'GENERATED' },
    })
    expect(summary.plansCreated).toBe(1)
  })

  it('empresa com camada desligada → erro claro', async () => {
    prismaMock.company.findUnique.mockResolvedValue({ id: COMPANY, intelligenceEnabled: false })
    await expect(runEngine(COMPANY, 'run-4')).rejects.toThrow(/desligada/)
  })
})

describe('runEngine — fase 2 (E16/E18)', () => {
  beforeEach(() => {
    resetPrismaMock()
    baseMocks()
    // Quarta-feira 16/09/2026 12:00 em São Paulo — sobram qua, qui e sex na semana
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-16T15:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('anota hora prevista e distância quando há coordenadas', async () => {
    prismaMock.geoAddress.findMany.mockResolvedValue([
      { customerCode: 'A', loja: '01', lat: -22.9, lng: -47.06 },
    ])
    await runEngine(COMPANY, 'run-geo')
    const dayPlan = prismaMock.visitPlan.create.mock.calls[0][0]
    const first = dayPlan.data.items.create[0]
    expect(first.customerCode).toBe('A')
    expect(first.plannedTime).toBe('08:00')
    expect(first.distFromPrevM).toBeNull()
    // bloqueado fica sem hora
    expect(dayPlan.data.items.create[1].plannedTime).toBeNull()
  })

  it('cria o plano da semana com segunda-feira como data e um dia por parada', async () => {
    const summary = await runEngine(COMPANY, 'run-week')
    expect(summary.weekPlansCreated).toBe(1)
    const week = prismaMock.visitPlan.create.mock.calls.find(
      (call: [{ data: { kind: string } }]) => call[0].data.kind === 'WEEK'
    )[0].data
    expect(week.date.toISOString().slice(0, 10)).toBe('2026-09-14')
    expect(week.status).toBe('GENERATED')
    const dates = week.items.create.map((i: { plannedDate: Date }) => i.plannedDate.toISOString().slice(0, 10))
    // só há 1 cliente elegível → entra na quarta; os outros dias ficam vazios
    expect(dates).toEqual(['2026-09-16'])
  })

  it('plano da semana EDITED pelo vendedor não é sobrescrito', async () => {
    existingPlans({ WEEK: [{ id: 'week-x', vendorCode: 'V1', status: 'EDITED', items: [] }] })
    const summary = await runEngine(COMPANY, 'run-week-edited')
    expect(summary.weekPlansSkipped).toBe(1)
    expect(summary.plansCreated).toBe(1)
  })

  // Plano 038: o vendedor editou entre a leitura em lote e a gravação — a
  // transação volta inteira e o plano dele fica
  it('a troca do plano do dia bate no único (P2002): conta como preservado e o motor segue', async () => {
    const unique = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    })
    prismaMock.$transaction.mockRejectedValueOnce(unique)

    const summary = await runEngine(COMPANY, 'run-race')

    expect(summary).toMatchObject({ plansCreated: 0, plansSkipped: 1, weekPlansCreated: 1 })
    // Os sinais continuam sendo gravados
    expect(prismaMock.customerSignal.createMany).toHaveBeenCalledTimes(1)
  })

  it('erro que não é de corrida sobe', async () => {
    prismaMock.$transaction.mockRejectedValueOnce(new Error('conexão caiu'))
    await expect(runEngine(COMPANY, 'run-db-down')).rejects.toThrow('conexão caiu')
  })
})
