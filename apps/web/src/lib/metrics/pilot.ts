import { prisma } from '@addere/db'
import type { PilotDashboardMetrics, Pilot } from '@addere/types'
import { addDaysToYmd, saoPauloDayStart, saoPauloYmd } from '@addere/types'

// Estatísticas derivadas dos eventos ORDER_COMPLETED. Uma única query cobre
// duração média, taxa de pedidos offline e total — antes eram três queries
// idênticas (avgOrderDuration, offlineOrderRate e totalOrders).
export interface OrderCompletionStats {
  avgOrderDurationMs: number | null
  offlineOrderRate: number | null
  totalOrders: number
}

export async function orderCompletionStats(
  pilotId: string,
  since: Date
): Promise<OrderCompletionStats> {
  const events = await prisma.pilotEvent.findMany({
    where: { pilotId, eventType: 'ORDER_COMPLETED', occurredAt: { gte: since } },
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

export async function syncSuccessRate(pilotId: string, since: Date): Promise<number | null> {
  const [synced, failed] = await Promise.all([
    prisma.pilotEvent.count({
      where: { pilotId, eventType: 'ORDER_SYNCED', occurredAt: { gte: since } },
    }),
    prisma.pilotEvent.count({
      where: { pilotId, eventType: 'ORDER_SYNC_FAILED', occurredAt: { gte: since } },
    }),
  ])
  const total = synced + failed
  return total > 0 ? Math.round((synced / total) * 100) : null
}

export async function avgQueueDuration(pilotId: string, since: Date): Promise<number | null> {
  const events = await prisma.pilotEvent.findMany({
    where: { pilotId, eventType: 'ORDER_SYNCED', occurredAt: { gte: since } },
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
 * `start`. Antes a chave era o dia UTC: o pedido das 21h às 23h59 contava no
 * dia seguinte (plano 037). Os dias são somados em AAAA-MM-DD, sem passar pelo
 * fuso do servidor.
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

export async function getFullDashboardMetrics(pilotId: string): Promise<PilotDashboardMetrics> {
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

  const now = new Date()
  const weekStart = new Date(now)
  weekStart.setDate(now.getDate() - 7)
  const prevWeekStart = new Date(now)
  prevWeekStart.setDate(now.getDate() - 14)

  const [curStats, prevStats, curSyncRate, prevSyncRate, curQueueDuration, prevQueueDuration] =
    await Promise.all([
      orderCompletionStats(pilotId, weekStart),
      orderCompletionStats(pilotId, prevWeekStart),
      syncSuccessRate(pilotId, weekStart),
      syncSuccessRate(pilotId, prevWeekStart),
      avgQueueDuration(pilotId, weekStart),
      avgQueueDuration(pilotId, prevWeekStart),
    ])

  const curAvgDuration = curStats.avgOrderDurationMs
  const prevAvgDuration = prevStats.avgOrderDurationMs
  const curOfflineRate = curStats.offlineOrderRate
  const prevOfflineRate = prevStats.offlineOrderRate
  const curTotal = curStats.totalOrders
  const prevTotal = prevStats.totalOrders

  // Pedidos por dia nos últimos 14 dias
  const dailyEvents = await prisma.pilotEvent.findMany({
    where: { pilotId, eventType: 'ORDER_COMPLETED', occurredAt: { gte: prevWeekStart } },
    select: { occurredAt: true, metadata: true },
  })

  const dailyOrders = dailyOrderSeries(dailyEvents, prevWeekStart, 14)

  // Atividade por rep
  const reps = await prisma.user.findMany({
    where: {
      companyId: pilot.companyId,
      role: 'SALESPERSON',
      active: true,
    },
    select: { id: true, name: true },
  })

  // 0h de São Paulo: a meia-noite do servidor (UTC na Vercel) era 21h da véspera
  const todayStart = saoPauloDayStart(new Date())

  const repActivity = await Promise.all(
    reps.map(async (rep) => {
      const [ordersToday, ordersTotal, lastEvent, synced, failed] = await Promise.all([
        prisma.pilotEvent.count({
          where: {
            pilotId,
            repId: rep.id,
            eventType: 'ORDER_COMPLETED',
            occurredAt: { gte: todayStart },
          },
        }),
        prisma.pilotEvent.count({
          where: { pilotId, repId: rep.id, eventType: 'ORDER_COMPLETED' },
        }),
        prisma.pilotEvent.findFirst({
          where: { pilotId, repId: rep.id },
          orderBy: { occurredAt: 'desc' },
          select: { occurredAt: true },
        }),
        prisma.pilotEvent.count({
          where: {
            pilotId,
            repId: rep.id,
            eventType: 'ORDER_SYNCED',
            occurredAt: { gte: weekStart },
          },
        }),
        prisma.pilotEvent.count({
          where: {
            pilotId,
            repId: rep.id,
            eventType: 'ORDER_SYNC_FAILED',
            occurredAt: { gte: weekStart },
          },
        }),
      ])
      const total = synced + failed
      return {
        repId: rep.id,
        repName: rep.name,
        ordersToday,
        ordersTotal,
        lastActiveAt: lastEvent?.occurredAt.toISOString() ?? null,
        syncRate: total > 0 ? Math.round((synced / total) * 100) : null,
      }
    })
  )

  // Feedbacks negativos recentes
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
    status: pilot.status as 'ACTIVE' | 'COMPLETED' | 'CANCELLED',
    companyId: pilot.companyId,
    createdAt: pilot.createdAt.toISOString(),
  }

  return {
    pilot: pilotOut,
    since: weekStart.toISOString(),
    avgOrderDuration: {
      current: curAvgDuration,
      previous: prevAvgDuration,
      deltaPercent: deltaPercent(curAvgDuration, prevAvgDuration),
    },
    syncSuccessRate: {
      current: curSyncRate,
      previous: prevSyncRate,
      deltaPercent: deltaPercent(curSyncRate, prevSyncRate),
    },
    offlineOrderRate: {
      current: curOfflineRate,
      previous: prevOfflineRate,
      deltaPercent: deltaPercent(curOfflineRate, prevOfflineRate),
    },
    avgQueueDuration: {
      current: curQueueDuration,
      previous: prevQueueDuration,
      deltaPercent: deltaPercent(curQueueDuration, prevQueueDuration),
    },
    totalOrders: {
      current: curTotal,
      previous: prevTotal,
      deltaPercent: deltaPercent(curTotal, prevTotal),
    },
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
