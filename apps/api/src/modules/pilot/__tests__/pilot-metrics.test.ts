// Métricas do piloto na API (plano 040, passo 1): janela fechada [from, to),
// dia de São Paulo e atividade por vendedor em 3 consultas no total.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { dailyOrderSeries, getFullDashboardMetrics } from '../pilot-metrics'

const DAY_MS = 86_400_000
// Quinta-feira, 10/12/2026, 12:00 em São Paulo
const NOW = new Date('2026-12-10T15:00:00.000Z')

const PILOT = {
  id: 'pilot-1',
  clientName: 'Cliente',
  startDate: new Date('2026-11-01T03:00:00.000Z'),
  endDate: new Date('2027-01-01T03:00:00.000Z'),
  status: 'ACTIVE',
  companyId: 'company-1',
  createdAt: new Date('2026-10-30T12:00:00.000Z'),
}

type Where = { eventType?: unknown; occurredAt?: { gte?: Date; lt?: Date }; repId?: unknown }

beforeEach(() => {
  resetPrismaMock()
  prismaMock.pilot.findUniqueOrThrow.mockResolvedValue(PILOT)
})

describe('getFullDashboardMetrics: janelas', () => {
  it('semana atual e anterior vão ao banco com gte E lt, sem sobreposição', async () => {
    await getFullDashboardMetrics('pilot-1', NOW)

    const windows = [
      ...prismaMock.pilotEvent.count.mock.calls,
      ...prismaMock.pilotEvent.findMany.mock.calls,
    ].map(([args]: [{ where: Where }]) => args.where.occurredAt)

    // Toda consulta de evento por janela tem os dois limites
    for (const w of windows) {
      expect(w?.gte).toBeInstanceOf(Date)
      expect(w?.lt).toBeInstanceOf(Date)
    }

    const current = { gte: new Date(NOW.getTime() - 7 * DAY_MS), lt: NOW }
    const previous = {
      gte: new Date(NOW.getTime() - 14 * DAY_MS),
      lt: new Date(NOW.getTime() - 7 * DAY_MS),
    }
    const countWindows = prismaMock.pilotEvent.count.mock.calls.map(
      ([args]: [{ where: Where }]) => args.where.occurredAt
    )
    // synced/failed na semana atual e na anterior
    expect(countWindows).toHaveLength(4)
    expect(countWindows.filter((w: Where['occurredAt']) => sameWindow(w, current))).toHaveLength(2)
    expect(countWindows.filter((w: Where['occurredAt']) => sameWindow(w, previous))).toHaveLength(2)
  })
})

function sameWindow(a: Where['occurredAt'], b: { gte: Date; lt: Date }): boolean {
  return a?.gte?.getTime() === b.gte.getTime() && a?.lt?.getTime() === b.lt.getTime()
}

describe('dailyOrders: dia de São Paulo', () => {
  it('pedido das 22:30 de São Paulo (01:30 UTC do dia seguinte) conta no dia de São Paulo', async () => {
    const late = new Date('2026-12-09T01:30:00.000Z') // 08/12 22:30 em SP
    prismaMock.pilotEvent.findMany.mockImplementation(
      async (args: { select?: { occurredAt?: boolean } }) =>
        args.select?.occurredAt ? [{ occurredAt: late, metadata: { wasOffline: true } }] : []
    )

    const metrics = await getFullDashboardMetrics('pilot-1', NOW)

    expect(metrics.dailyOrders).toHaveLength(14)
    expect(metrics.dailyOrders[0].date).toBe('2026-11-27')
    expect(metrics.dailyOrders[13].date).toBe('2026-12-10')
    expect(metrics.dailyOrders.find((d) => d.date === '2026-12-08')).toEqual({
      date: '2026-12-08',
      total: 1,
      offline: 1,
    })
    expect(metrics.dailyOrders.find((d) => d.date === '2026-12-09')?.total).toBe(0)
  })

  it('a consulta dos 14 dias começa à 0h de São Paulo do primeiro dia', async () => {
    await getFullDashboardMetrics('pilot-1', NOW)
    const daily = prismaMock.pilotEvent.findMany.mock.calls.find(
      ([args]: [{ select?: { occurredAt?: boolean } }]) => args.select?.occurredAt
    )
    expect(daily[0].where.occurredAt).toEqual({
      gte: new Date('2026-11-27T03:00:00.000Z'),
      lt: new Date('2026-12-11T03:00:00.000Z'),
    })
  })

  it('dailyOrderSeries preenche os dias sem pedido com zero', () => {
    const series = dailyOrderSeries([], new Date('2026-12-01T03:00:00.000Z'), 3)
    expect(series).toEqual([
      { date: '2026-12-01', total: 0, offline: 0 },
      { date: '2026-12-02', total: 0, offline: 0 },
      { date: '2026-12-03', total: 0, offline: 0 },
    ])
  })
})

describe('repActivity: 3 consultas no total', () => {
  it('10 vendedores → exatamente 3 chamadas a pilotEvent.groupBy', async () => {
    const reps = Array.from({ length: 10 }, (_, i) => ({ id: `rep-${i}`, name: `Vendedor ${i}` }))
    prismaMock.user.findMany.mockResolvedValue(reps)
    prismaMock.pilotEvent.groupBy.mockImplementation(
      async (args: { by: string[]; where: Where; _max?: unknown }) => {
        if (args._max) {
          return [
            {
              repId: 'rep-0',
              eventType: 'ORDER_COMPLETED',
              _count: { _all: 7 },
              _max: { occurredAt: new Date('2026-12-09T12:00:00.000Z') },
            },
            {
              repId: 'rep-0',
              eventType: 'SESSION_STARTED',
              _count: { _all: 2 },
              _max: { occurredAt: new Date('2026-12-10T11:00:00.000Z') },
            },
          ]
        }
        if (args.by.length === 1) return [{ repId: 'rep-0', _count: { _all: 2 } }]
        return [
          { repId: 'rep-0', eventType: 'ORDER_SYNCED', _count: { _all: 3 } },
          { repId: 'rep-0', eventType: 'ORDER_SYNC_FAILED', _count: { _all: 1 } },
        ]
      }
    )

    const metrics = await getFullDashboardMetrics('pilot-1', NOW)

    expect(prismaMock.pilotEvent.groupBy).toHaveBeenCalledTimes(3)
    expect(metrics.repActivity).toHaveLength(10)
    expect(metrics.repActivity[0]).toEqual({
      repId: 'rep-0',
      repName: 'Vendedor 0',
      ordersToday: 2,
      ordersTotal: 7,
      lastActiveAt: '2026-12-10T11:00:00.000Z',
      syncRate: 75,
    })
    expect(metrics.repActivity[1]).toMatchObject({
      ordersToday: 0,
      ordersTotal: 0,
      lastActiveAt: null,
      syncRate: null,
    })

    // "Hoje" começa à 0h de São Paulo, não à meia-noite UTC
    const today = prismaMock.pilotEvent.groupBy.mock.calls.find(
      ([args]: [{ by: string[] }]) => args.by.length === 1
    )
    expect(today[0].where.occurredAt).toEqual({ gte: new Date('2026-12-10T03:00:00.000Z') })
  })

  it('sem vendedor: nenhuma consulta de atividade', async () => {
    prismaMock.user.findMany.mockResolvedValue([])
    const metrics = await getFullDashboardMetrics('pilot-1', NOW)
    expect(prismaMock.pilotEvent.groupBy).not.toHaveBeenCalled()
    expect(metrics.repActivity).toEqual([])
  })
})
