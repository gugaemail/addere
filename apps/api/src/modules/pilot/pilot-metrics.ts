// Métricas do piloto comercial (plano 040): porte de apps/web/src/lib/metrics/pilot.ts
// para a API, que passa a ser o único lugar que fala com o banco.
//
// Diferenças de propósito em relação ao painel:
// - toda consulta recebe uma janela FECHADA [from, to): a "semana anterior"
//   era `gte now-14d` e somava a semana atual junto;
// - o dia é o de São Paulo (@addere/types), não o UTC nem o do servidor;
// - a atividade por vendedor sai em 3 consultas no total, não 5 por vendedor.
import { prisma } from '@addere/db'
import {
  addDaysToYmd,
  saoPauloDayStart,
  saoPauloInstant,
  saoPauloYmd,
  type Pilot,
  type PilotDashboardMetrics,
} from '@addere/types'

const DAY_MS = 24 * 60 * 60 * 1000

/** Janela fechada no início e aberta no fim: [from, to) */
export interface TimeWindow {
  from: Date
  to: Date
}

const inWindow = (w: TimeWindow) => ({ gte: w.from, lt: w.to })

// Estatísticas derivadas dos eventos ORDER_COMPLETED. Uma única query cobre
// duração média, taxa de pedidos offline e total.
export interface OrderCompletionStats {
  avgOrderDurationMs: number | null
  offlineOrderRate: number | null
  totalOrders: number
}

export async function orderCompletionStats(
  pilotId: string,
  window: TimeWindow
): Promise<OrderCompletionStats> {
  const events = await prisma.pilotEvent.findMany({
    where: { pilotId, eventType: 'ORDER_COMPLETED', occurredAt: inWindow(window) },
    select: { metadata: true },
  })

  const durations = events
    .map((e) => (e.metadata as Record<string, unknown>)?.durationMs as number | undefined)
    .filter((v): v is number => typeof v === 'number' && v > 0)
  const avgOrderDurationMs = durations.length
    ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
    : null

  const total = events.length
  const offline = events.filter(
    (e) => (e.metadata as Record<string, unknown>)?.wasOffline === true
  ).length
  const offlineOrderRate = total > 0 ? Math.round((offline / total) * 100) : null

  return { avgOrderDurationMs, offlineOrderRate, totalOrders: total }
}

export async function syncSuccessRate(pilotId: string, window: TimeWindow): Promise<number | null> {
  const [synced, failed] = await Promise.all([
    prisma.pilotEvent.count({
      where: { pilotId, eventType: 'ORDER_SYNCED', occurredAt: inWindow(window) },
    }),
    prisma.pilotEvent.count({
      where: { pilotId, eventType: 'ORDER_SYNC_FAILED', occurredAt: inWindow(window) },
    }),
  ])
  const total = synced + failed
  return total > 0 ? Math.round((synced / total) * 100) : null
}

export async function avgQueueDuration(
  pilotId: string,
  window: TimeWindow
): Promise<number | null> {
  const events = await prisma.pilotEvent.findMany({
    where: { pilotId, eventType: 'ORDER_SYNCED', occurredAt: inWindow(window) },
    select: { metadata: true },
  })
  const durations = events
    .map((e) => (e.metadata as Record<string, unknown>)?.queuedDurationMs as number | undefined)
    .filter((v): v is number => typeof v === 'number' && v > 0)
  return durations.length
    ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
    : null
}

/**
 * Pedidos por dia de São Paulo: `days` dias a partir do dia (em São Paulo) de
 * `start`. Os dias são somados em AAAA-MM-DD, sem passar pelo fuso do servidor.
 */
export function dailyOrderSeries(
  events: { occurredAt: Date; metadata: unknown }[],
  start: Date,
  days: number
): PilotDashboardMetrics['dailyOrders'] {
  const dailyMap: Record<string, { total: number; offline: number }> = {}
  for (const e of events) {
    const key = saoPauloYmd(e.occurredAt)
    if (!dailyMap[key]) dailyMap[key] = { total: 0, offline: 0 }
    dailyMap[key].total++
    if ((e.metadata as Record<string, unknown>)?.wasOffline === true) dailyMap[key].offline++
  }
  const first = saoPauloYmd(start)
  return Array.from({ length: days }, (_, i) => {
    const key = addDaysToYmd(first, i)
    return { date: key, ...(dailyMap[key] ?? { total: 0, offline: 0 }) }
  })
}

function deltaPercent(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null
  return Math.round(((current - previous) / previous) * 100)
}

const delta = (current: number | null, previous: number | null) => ({
  current,
  previous,
  deltaPercent: deltaPercent(current, previous),
})

const syncRateOf = (synced: number, failed: number) =>
  synced + failed > 0 ? Math.round((synced / (synced + failed)) * 100) : null

type RepActivity = PilotDashboardMetrics['repActivity'][number]

/** Atividade por vendedor em 3 consultas no total (antes: 5 por vendedor). */
async function repActivityOf(
  pilotId: string,
  reps: { id: string; name: string }[],
  todayStart: Date,
  current: TimeWindow
): Promise<RepActivity[]> {
  if (reps.length === 0) return []
  const repIds = reps.map((r) => r.id)
  const [byRepType, todayByRep, weekSync] = await Promise.all([
    prisma.pilotEvent.groupBy({
      by: ['repId', 'eventType'],
      where: { pilotId, repId: { in: repIds } },
      _count: { _all: true },
      _max: { occurredAt: true },
    }),
    prisma.pilotEvent.groupBy({
      by: ['repId'],
      where: {
        pilotId,
        repId: { in: repIds },
        eventType: 'ORDER_COMPLETED',
        occurredAt: { gte: todayStart },
      },
      _count: { _all: true },
    }),
    prisma.pilotEvent.groupBy({
      by: ['repId', 'eventType'],
      where: {
        pilotId,
        repId: { in: repIds },
        eventType: { in: ['ORDER_SYNCED', 'ORDER_SYNC_FAILED'] },
        occurredAt: inWindow(current),
      },
      _count: { _all: true },
    }),
  ])

  return reps.map((rep) => {
    const mine = byRepType.filter((row) => row.repId === rep.id)
    const ordersTotal = mine.find((row) => row.eventType === 'ORDER_COMPLETED')?._count._all ?? 0
    const lastActive = mine.reduce<Date | null>((latest, row) => {
      const at = row._max.occurredAt
      return at && (!latest || at > latest) ? at : latest
    }, null)
    const syncCount = (type: 'ORDER_SYNCED' | 'ORDER_SYNC_FAILED') =>
      weekSync.find((row) => row.repId === rep.id && row.eventType === type)?._count._all ?? 0
    return {
      repId: rep.id,
      repName: rep.name,
      ordersToday: todayByRep.find((row) => row.repId === rep.id)?._count._all ?? 0,
      ordersTotal,
      lastActiveAt: lastActive?.toISOString() ?? null,
      syncRate: syncRateOf(syncCount('ORDER_SYNCED'), syncCount('ORDER_SYNC_FAILED')),
    }
  })
}

export async function getFullDashboardMetrics(
  pilotId: string,
  now: Date = new Date()
): Promise<PilotDashboardMetrics> {
  const pilot = await prisma.pilot.findUniqueOrThrow({
    where: { id: pilotId },
    select: {
      id: true,
      clientName: true,
      startDate: true,
      endDate: true,
      status: true,
      companyId: true,
      createdAt: true,
    },
  })

  // Semana atual = os 7 dias até agora; anterior = os 7 dias antes dela, sem sobreposição
  const current: TimeWindow = { from: new Date(now.getTime() - 7 * DAY_MS), to: now }
  const previous: TimeWindow = { from: new Date(now.getTime() - 14 * DAY_MS), to: current.from }

  const [curStats, prevStats, curSyncRate, prevSyncRate, curQueue, prevQueue] = await Promise.all([
    orderCompletionStats(pilotId, current),
    orderCompletionStats(pilotId, previous),
    syncSuccessRate(pilotId, current),
    syncSuccessRate(pilotId, previous),
    avgQueueDuration(pilotId, current),
    avgQueueDuration(pilotId, previous),
  ])

  // Pedidos por dia: os 14 dias de São Paulo que terminam hoje
  const today = saoPauloYmd(now)
  const firstDay = addDaysToYmd(today, -13)
  const dailyEvents = await prisma.pilotEvent.findMany({
    where: {
      pilotId,
      eventType: 'ORDER_COMPLETED',
      occurredAt: { gte: saoPauloInstant(firstDay), lt: saoPauloInstant(addDaysToYmd(today, 1)) },
    },
    select: { occurredAt: true, metadata: true },
  })
  const dailyOrders = dailyOrderSeries(dailyEvents, saoPauloInstant(firstDay), 14)

  const reps = await prisma.user.findMany({
    where: { companyId: pilot.companyId, role: 'SALESPERSON', active: true },
    select: { id: true, name: true },
  })
  // 0h de São Paulo (deslocamento pelo Intl): a meia-noite do servidor era 21h da véspera
  const repActivity = await repActivityOf(pilotId, reps, saoPauloDayStart(now), current)

  const negativeFeedbacks = await prisma.pilotFeedback.findMany({
    where: { pilotId, rating: 'negative' },
    orderBy: { createdAt: 'desc' },
    take: 10,
    include: { rep: { select: { name: true } } },
  })

  const pilotOut: Pilot = {
    id: pilot.id,
    clientName: pilot.clientName,
    startDate: pilot.startDate.toISOString(),
    endDate: pilot.endDate.toISOString(),
    status: pilot.status as Pilot['status'],
    companyId: pilot.companyId,
    createdAt: pilot.createdAt.toISOString(),
  }

  return {
    pilot: pilotOut,
    since: current.from.toISOString(),
    avgOrderDuration: delta(curStats.avgOrderDurationMs, prevStats.avgOrderDurationMs),
    syncSuccessRate: delta(curSyncRate, prevSyncRate),
    offlineOrderRate: delta(curStats.offlineOrderRate, prevStats.offlineOrderRate),
    avgQueueDuration: delta(curQueue, prevQueue),
    totalOrders: delta(curStats.totalOrders, prevStats.totalOrders),
    dailyOrders,
    repActivity,
    recentNegativeFeedbacks: negativeFeedbacks.map((f) => ({
      id: f.id,
      repName: f.rep.name,
      comment: f.comment,
      createdAt: f.createdAt.toISOString(),
    })),
  }
}
