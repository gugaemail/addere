// Equivalência do motor (plano 038): fotografa tudo o que o runEngine grava
// sobre uma carteira fixa. Escrito ANTES de trocar as leituras por vendedor
// pelas leituras em lote: o mesmo snapshot tem de passar antes e depois, sem
// `-u`. Os mocks leem de uma fixture única e respondem às duas formas — a
// antiga (findUnique/findFirst por vendedor) e a nova (findMany em lote).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../../test-utils/prisma-mock'
import { runEngine } from '../engine.service'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const OTHER_COMPANY = '22222222-2222-4222-8222-222222222222'

// Quarta-feira 16/09/2026 12:00 em São Paulo: sobram qua, qui e sex na semana
const NOW = new Date('2026-09-16T15:00:00Z')
const DAY_MS = 86_400_000
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY_MS)
const utcDay = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`)
const PLAN_DATE = utcDay('2026-09-16')
const WEEK_START = utcDay('2026-09-14')
const THURSDAY = utcDay('2026-09-17')

// ─── Carteira: três vendedores, cada um com 4 a 6 clientes ───
interface CustomerRow {
  protheusCode: string
  loja: string
  name: string
  vendorCode: string
  msblql: string | null
  ultcom: Date | null
  creditLimit: number | null
  segment: string | null
  municipio: string | null
  bairro: string | null
}

const customer = (
  code: string,
  vendorCode: string,
  over: Partial<CustomerRow> = {}
): CustomerRow => ({
  protheusCode: code,
  loja: '01',
  name: `Cliente ${code}`,
  vendorCode,
  msblql: null,
  ultcom: null,
  creditLimit: null,
  segment: null,
  municipio: 'Campinas',
  bairro: null,
  ...over,
})

const CUSTOMERS: CustomerRow[] = [
  customer('A1', 'V1'),
  customer('A2', 'V1', { bairro: 'Centro' }),
  customer('A3', 'V1', { msblql: '1', ultcom: daysAgo(10) }), // bloqueado
  customer('A4', 'V1', { segment: 'PADARIA' }), // pedido de 2 dias atrás
  customer('A5', 'V1', { ultcom: daysAgo(5), municipio: 'Valinhos' }), // novo
  customer('B1', 'V2', { municipio: 'Sumaré' }),
  customer('B2', 'V2', { municipio: 'Sumaré' }),
  customer('B3', 'V2', { municipio: 'Hortolândia' }),
  customer('B4', 'V2', { municipio: 'Sumaré', segment: 'PADARIA' }),
  customer('C1', 'V3', { municipio: 'Jundiaí' }),
  customer('C2', 'V3', { municipio: 'Jundiaí' }),
  customer('C3', 'V3', { municipio: 'Itupeva' }),
  customer('C4', 'V3', { municipio: 'Jundiaí', msblql: '1' }), // bloqueado, movido para hoje
  customer('C5', 'V3', { municipio: 'Jundiaí', ultcom: daysAgo(3) }),
]

const orders = (code: string, days: number[], amount: number, product = 'P1') =>
  days.map((d, i) => ({
    orderRef: `${code}-${i}`,
    date: daysAgo(d),
    productCode: product,
    productDesc: `Produto ${product}`,
    amount,
    customerCode: code,
    loja: '01',
  }))

const SALES = [
  ...orders('A1', [80, 60, 40, 20], 500),
  ...orders('A1', [80, 40], 120, 'P2'),
  ...orders('A2', [150, 120, 90, 60], 900),
  ...orders('A3', [50, 30, 10], 300),
  ...orders('A4', [62, 32, 2], 700),
  ...orders('A4', [62], 80, 'P3'),
  ...orders('B1', [100, 70, 40, 10], 450),
  ...orders('B2', [200, 100], 1200),
  ...orders('B3', [45, 30, 15], 260, 'P2'),
  ...orders('B4', [300], 2000, 'P3'),
  ...orders('C1', [90, 60, 30], 380),
  ...orders('C2', [120, 80, 40], 640),
  ...orders('C3', [35, 25, 15, 5], 150),
  ...orders('C4', [200, 150, 100, 50], 820),
]

const TITLES = [
  { customerCode: 'A3', loja: '01', balance: 1_500, dueDate: utcDay('2026-09-01') },
  { customerCode: 'B2', loja: '01', balance: 230, dueDate: utcDay('2026-09-20') },
  { customerCode: 'C4', loja: '01', balance: 900, dueDate: utcDay('2026-08-20') },
]

const USERS = [
  { id: 'u-v1', idVendProt: 'V1', visitsPerDay: 3, vehicle: 'CAR' },
  { id: 'u-v2', idVendProt: 'V2', visitsPerDay: 2, vehicle: null },
  { id: 'u-v3', idVendProt: 'V3', visitsPerDay: 3, vehicle: 'MOTORCYCLE' },
]

const GEO = [
  { customerCode: 'A1', loja: '01', lat: -22.9, lng: -47.06 },
  { customerCode: 'A2', loja: '01', lat: -22.91, lng: -47.05 },
  { customerCode: 'A4', loja: '01', lat: -22.95, lng: -47.1 },
  { customerCode: 'C1', loja: '01', lat: -23.18, lng: -46.89 },
  { customerCode: 'C2', loja: '01', lat: -23.19, lng: -46.88 },
]

const WINDOWS = [
  { customerCode: 'A2', loja: '01', weekday: 3, startTime: '14:00', endTime: '18:00' },
]

const RECENT_VISITS = [{ customerCode: 'B3', loja: '01' }]

// ─── Planos e metas já gravados ───
interface PlanItemRow {
  customerCode: string
  loja: string
  position: number
  plannedDate: Date | null
  removedAt: Date | null
}

interface PlanRow {
  id: string
  companyId: string
  vendorCode: string
  date: Date
  kind: 'DAY' | 'WEEK'
  status: 'GENERATED' | 'EDITED' | 'IN_PROGRESS'
  items: PlanItemRow[]
}

const item = (
  customerCode: string,
  position: number,
  plannedDate: Date | null,
  removedAt: Date | null = null
): PlanItemRow => ({ customerCode, loja: '01', position, plannedDate, removedAt })

const PLANS: PlanRow[] = [
  // V1: dia e semana GENERATED → substituídos
  {
    id: 'plan-v1-day',
    companyId: COMPANY,
    vendorCode: 'V1',
    date: PLAN_DATE,
    kind: 'DAY',
    status: 'GENERATED',
    items: [item('A2', 1, null)],
  },
  {
    id: 'plan-v1-week',
    companyId: COMPANY,
    vendorCode: 'V1',
    date: WEEK_START,
    kind: 'WEEK',
    status: 'GENERATED',
    // GENERATED não força nada, mesmo com item no dia
    items: [item('A5', 1, PLAN_DATE)],
  },
  // V1: plano de ontem e de outra empresa — fora do recorte
  {
    id: 'plan-v1-yesterday',
    companyId: COMPANY,
    vendorCode: 'V1',
    date: utcDay('2026-09-15'),
    kind: 'DAY',
    status: 'GENERATED',
    items: [],
  },
  {
    id: 'plan-other-company',
    companyId: OTHER_COMPANY,
    vendorCode: 'V1',
    date: PLAN_DATE,
    kind: 'DAY',
    status: 'GENERATED',
    items: [],
  },
  // V2: dia EDITED → intocável
  {
    id: 'plan-v2-day',
    companyId: COMPANY,
    vendorCode: 'V2',
    date: PLAN_DATE,
    kind: 'DAY',
    status: 'EDITED',
    items: [item('B4', 1, null)],
  },
  // V3: semana EDITED com dois itens movidos para hoje (forçados), um para
  // quinta e um removido
  {
    id: 'plan-v3-week',
    companyId: COMPANY,
    vendorCode: 'V3',
    date: WEEK_START,
    kind: 'WEEK',
    status: 'EDITED',
    items: [
      item('C5', 1, PLAN_DATE),
      item('C3', 2, THURSDAY),
      item('C1', 3, PLAN_DATE),
      item('C2', 4, PLAN_DATE, daysAgo(1)),
    ],
  },
]

const GOALS = [
  // V1: duas capturas no mês — vale a mais recente
  {
    companyId: COMPANY,
    vendorCode: 'V1',
    period: '202609',
    capturedAt: daysAgo(6),
    goalAmount: 10_000,
    soldAmount: 3_000,
  },
  {
    companyId: COMPANY,
    vendorCode: 'V1',
    period: '202609',
    capturedAt: daysAgo(1),
    goalAmount: 10_000,
    soldAmount: 5_500,
  },
  {
    companyId: COMPANY,
    vendorCode: 'V1',
    period: '202608',
    capturedAt: daysAgo(20),
    goalAmount: 1,
    soldAmount: 1,
  },
  // V2: uma
  {
    companyId: COMPANY,
    vendorCode: 'V2',
    period: '202609',
    capturedAt: daysAgo(2),
    goalAmount: 8_000,
    soldAmount: 2_000,
  },
  // V3: nenhuma
]

// ─── Mocks que respeitam where, orderBy, select e distinct ───
type Select = Record<string, unknown> | undefined
type ItemsArgs = {
  where?: { removedAt?: null; plannedDate?: Date }
  orderBy?: { position: 'asc' | 'desc' }
  select?: Record<string, true>
}

const sameTime = (a: Date | null, b: Date | null) =>
  a !== null && b !== null && a.getTime() === b.getTime()

function pick<T extends object>(row: T, select: Record<string, true> | undefined) {
  if (!select) return { ...row }
  return Object.fromEntries(Object.keys(select).map((k) => [k, row[k as keyof T]]))
}

function projectPlan(plan: PlanRow, select: Select) {
  if (!select) return { ...plan }
  const out: Record<string, unknown> = {}
  for (const [field, spec] of Object.entries(select)) {
    if (field !== 'items') {
      out[field] = plan[field as keyof PlanRow]
      continue
    }
    const args = (spec === true ? {} : spec) as ItemsArgs
    let items = plan.items
    if (args.where && 'removedAt' in args.where) {
      items = items.filter((i) => i.removedAt === args.where?.removedAt)
    }
    if (args.where?.plannedDate) {
      const day = args.where.plannedDate
      items = items.filter((i) => sameTime(i.plannedDate, day))
    }
    if (args.orderBy) {
      const dir = args.orderBy.position === 'desc' ? -1 : 1
      items = [...items].sort((a, b) => (a.position - b.position) * dir)
    }
    out.items = items.map((i) => pick(i, args.select))
  }
  return out
}

type VendorFilter = string | { in: string[] }
const vendorMatches = (filter: VendorFilter, vendorCode: string) =>
  typeof filter === 'string' ? filter === vendorCode : filter.in.includes(vendorCode)

function installPlanAndGoalMocks() {
  prismaMock.visitPlan.findUnique.mockImplementation(
    async (args: {
      where: {
        companyId_vendorCode_date_kind?: {
          companyId: string
          vendorCode: string
          date: Date
          kind: string
        }
      }
      select?: Select
    }) => {
      const k = args.where.companyId_vendorCode_date_kind
      if (!k) throw new Error('findUnique de visitPlan sem a chave composta')
      const plan = PLANS.find(
        (p) =>
          p.companyId === k.companyId &&
          p.vendorCode === k.vendorCode &&
          p.kind === k.kind &&
          sameTime(p.date, k.date)
      )
      return plan ? projectPlan(plan, args.select) : null
    }
  )
  prismaMock.visitPlan.findMany.mockImplementation(
    async (args: {
      where: { companyId: string; vendorCode: VendorFilter; date: Date; kind: string }
      select?: Select
    }) =>
      PLANS.filter(
        (p) =>
          p.companyId === args.where.companyId &&
          vendorMatches(args.where.vendorCode, p.vendorCode) &&
          p.kind === args.where.kind &&
          sameTime(p.date, args.where.date)
      ).map((p) => projectPlan(p, args.select))
  )

  const goalsFor = (
    where: { companyId: string; vendorCode: VendorFilter; period: string },
    orderBy?: { capturedAt: 'asc' | 'desc' }
  ) => {
    const rows = GOALS.filter(
      (g) =>
        g.companyId === where.companyId &&
        g.period === where.period &&
        vendorMatches(where.vendorCode, g.vendorCode)
    )
    if (!orderBy) return rows
    const dir = orderBy.capturedAt === 'desc' ? -1 : 1
    return [...rows].sort((a, b) => (a.capturedAt.getTime() - b.capturedAt.getTime()) * dir)
  }
  prismaMock.goalSnapshot.findFirst.mockImplementation(
    async (args: {
      where: { companyId: string; vendorCode: VendorFilter; period: string }
      orderBy?: { capturedAt: 'asc' | 'desc' }
      select?: Record<string, true>
    }) => {
      const first = goalsFor(args.where, args.orderBy)[0]
      return first ? pick(first, args.select) : null
    }
  )
  prismaMock.goalSnapshot.findMany.mockImplementation(
    async (args: {
      where: { companyId: string; vendorCode: VendorFilter; period: string }
      orderBy?: { capturedAt: 'asc' | 'desc' }
      distinct?: string[]
      select?: Record<string, true>
    }) => {
      let rows = goalsFor(args.where, args.orderBy)
      if (args.distinct?.includes('vendorCode')) {
        const seen = new Set<string>()
        rows = rows.filter((g) => (seen.has(g.vendorCode) ? false : seen.add(g.vendorCode)))
      }
      return rows.map((g) => pick(g, args.select))
    }
  )
}

/** Ids apagados, venha de delete (por vendedor) ou de deleteMany (em lote) */
function deletedPlanIds(): Set<string> {
  const ids = new Set<string>()
  for (const [args] of prismaMock.visitPlan.delete.mock.calls as [{ where: { id: string } }][]) {
    ids.add(args.where.id)
  }
  for (const [args] of prismaMock.visitPlan.deleteMany.mock.calls as [
    { where: { id?: string | { in: string[] } } },
  ][]) {
    const id = args.where.id
    if (typeof id === 'string') ids.add(id)
    else for (const one of id?.in ?? []) ids.add(one)
  }
  return ids
}

describe('runEngine — equivalência do que é gravado (plano 038)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    resetPrismaMock()
    prismaMock.company.findUnique.mockResolvedValue({ id: COMPANY, intelligenceEnabled: true })
    prismaMock.customer.findMany.mockResolvedValue(CUSTOMERS)
    prismaMock.salesItem.findMany.mockResolvedValue(SALES)
    prismaMock.openTitle.findMany.mockResolvedValue(TITLES)
    prismaMock.visit.findMany.mockResolvedValue(RECENT_VISITS)
    prismaMock.user.findMany.mockResolvedValue(USERS)
    prismaMock.customerWindow.findMany.mockResolvedValue(WINDOWS)
    prismaMock.geoAddress.findMany.mockResolvedValue(GEO)
    prismaMock.visitPlan.create.mockResolvedValue({ id: 'created' })
    installPlanAndGoalMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('a carteira fixa gera sempre os mesmos planos, sinais e contadores', async () => {
    const result = await runEngine(COMPANY, 'run-equivalence')

    expect(prismaMock.visitPlan.create.mock.calls).toMatchSnapshot()
    expect(prismaMock.customerSignal.createMany.mock.calls).toMatchSnapshot()
    expect(result).toMatchSnapshot() // contadores do retorno
    // Só os planos GENERATED do V1 saem; o EDITED do V2, a semana EDITED do V3,
    // o plano de ontem e o de outra empresa ficam
    expect(deletedPlanIds()).toEqual(new Set(['plan-v1-day', 'plan-v1-week']))
  })
})
