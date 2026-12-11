// Relatório semanal do piloto (plano 040): saiu do cron do painel
// (apps/web/src/app/api/cron/weekly-report) para a API, no layout de e-mail
// da marca (lib/email-layout.ts), ligado por PILOT_WEEKLY_REPORT_ENABLED.
//
// - Período: a semana ANTERIOR inteira, de segunda 0h a segunda 0h em São
//   Paulo (antes: as 168 horas antes do cron), comparada com a semana antes
//   dela, sem sobreposição.
// - Quando: segunda-feira, a partir das 05:00 de São Paulo, no primeiro tick
//   do agendador (de hora em hora).
// - Uma vez por semana e por piloto: pilots.weeklyReportWeek guarda a segunda
//   da última semana enviada. Envia ANTES de gravar, com idempotencyKey: se o
//   processo cair entre os dois, o tick seguinte reenvia com a mesma chave e o
//   Resend devolve o envio anterior (vale 24 h) em vez de mandar outro.
import { Resend } from 'resend'
import { prisma } from '@addere/db'
import { addDaysToYmd, saoPauloInstant, saoPauloYmd, zonedParts } from '@addere/types'
import { escapeHtml, renderEmail } from '../../lib/email-layout'
import { env } from '../../lib/env'
import { captureError } from '../../lib/sentry'
import { normalizeRecipients, webUrl, type BillingEmail } from '../billing/billing-mailer'
import {
  avgQueueDuration,
  orderCompletionStats,
  syncSuccessRate,
  type TimeWindow,
} from './pilot-metrics'

const FROM = 'Addere Pilot <piloto@addere.com.br>'
const REPORT_HOUR = 5 // segunda, a partir das 05:00 de São Paulo

// ─── Período (puro) ──────────────────────────────────────────────────────────

export interface ReportWeek {
  /** Segunda-feira (AAAA-MM-DD, São Paulo) da semana relatada */
  key: string
  current: TimeWindow
  previous: TimeWindow
}

/** A semana anterior completa em São Paulo, e a semana antes dela. */
export function reportWeek(now: Date): ReportWeek {
  const today = saoPauloYmd(now)
  const weekday = zonedParts(now).weekday // 0=dom … 6=sáb
  const thisMonday = addDaysToYmd(today, weekday === 0 ? -6 : 1 - weekday)
  const key = addDaysToYmd(thisMonday, -7)
  const previousMonday = addDaysToYmd(key, -7)
  return {
    key,
    current: { from: saoPauloInstant(key), to: saoPauloInstant(thisMonday) },
    previous: { from: saoPauloInstant(previousMonday), to: saoPauloInstant(key) },
  }
}

/** Segunda-feira em São Paulo, a partir das 05:00. */
export function isReportDue(now: Date): boolean {
  const p = zonedParts(now)
  return p.weekday === 1 && p.hour >= REPORT_HOUR
}

/** Número ISO da semana de uma data AAAA-MM-DD (a da semana relatada). */
export function weekNumber(ymd: string): number {
  const [year, month, day] = ymd.split('-').map(Number)
  const d = new Date(Date.UTC(year, month - 1, day))
  const dayNum = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
}

// ─── Conteúdo (puro) ─────────────────────────────────────────────────────────

/** Porte de sendWeeklyReport.ts do painel, com o mesmo texto. */
export function generateHighlights(
  cur: Record<string, number | null>,
  prev: Record<string, number | null>
): string[] {
  const highlights: string[] = []
  if (cur.syncRate !== null && prev.syncRate !== null) {
    if (cur.syncRate >= 98)
      highlights.push(`Taxa de sync excelente: ${cur.syncRate}% — meta de 98% atingida.`)
    else if (cur.syncRate < prev.syncRate)
      highlights.push(
        `Taxa de sync caiu de ${prev.syncRate}% para ${cur.syncRate}% — verificar conectividade.`
      )
  }
  if (cur.syncRate !== null && cur.syncRate < 95) {
    highlights.push('Taxa de sync abaixo de 95% — investigar falhas de sincronização.')
  }
  if (cur.avgDuration !== null) {
    const mins = Math.round(cur.avgDuration / 60_000)
    highlights.push(
      mins <= 5
        ? `Tempo médio por pedido: ${mins}min — dentro da meta.`
        : `Tempo médio por pedido: ${mins}min — acima da meta de 5 min.`
    )
  }
  if (cur.offlineRate !== null && cur.offlineRate >= 50) {
    highlights.push(`${cur.offlineRate}% dos pedidos foram feitos em campo — ótima adoção.`)
  }
  if (cur.total !== null && prev.total !== null && cur.total > prev.total) {
    const growth = Math.round(((cur.total - prev.total) / Math.max(prev.total, 1)) * 100)
    highlights.push(`Volume de pedidos cresceu ${growth}% em relação à semana anterior.`)
  }
  return highlights.length > 0 ? highlights : ['Dados insuficientes para destaques automáticos.']
}

interface Metric {
  current: number | null
  previous: number | null
}

export interface WeeklyReportData {
  clientName: string
  week: ReportWeek
  metrics: {
    avgOrderDuration: Metric
    syncSuccessRate: Metric
    offlineOrderRate: Metric
    avgQueueDuration: Metric
    totalOrders: Metric
  }
  highlights: string[]
  feedbacks: { positive: number; negative: number; comments: (string | null)[] }
}

function formatDuration(ms: number | null): string {
  if (ms === null) return '—'
  const secs = Math.round(ms / 1000)
  if (secs < 60) return `${secs}s`
  return `${Math.floor(secs / 60)}min ${secs % 60}s`
}

const formatPercent = (v: number | null) => (v === null ? '—' : `${v}%`)
const formatCount = (v: number | null) => (v === null ? '—' : String(v))

/** 'AAAA-MM-DD' → 'DD/MM/AAAA' */
const brDate = (ymd: string) => ymd.split('-').reverse().join('/')

function metricValue(m: Metric, format: (v: number | null) => string): string {
  return `${format(m.current)} (semana anterior: ${format(m.previous)})`
}

export function renderWeeklyReport(data: WeeklyReportData): BillingEmail {
  const n = weekNumber(data.week.key)
  const lastDay = addDaysToYmd(data.week.key, 6)
  const period = `${brDate(data.week.key)} a ${brDate(lastDay)}`
  const total = data.metrics.totalOrders.current ?? 0
  const m = data.metrics

  const paragraphs = [
    `Resumo da semana de ${escapeHtml(period)} do piloto do Addere em <strong>${escapeHtml(data.clientName)}</strong>, comparado com a semana anterior.`,
    ...data.highlights.map((h) => `• ${escapeHtml(h)}`),
  ]
  const closing: string[] = []
  if (data.feedbacks.negative > 0) {
    closing.push(
      `<strong>Feedbacks negativos (${data.feedbacks.negative})</strong> · positivos: ${data.feedbacks.positive}`,
      // Texto livre do vendedor: sempre escapado
      ...data.feedbacks.comments.filter((c): c is string => !!c).map((c) => `“${escapeHtml(c)}”`)
    )
  }

  const rendered = renderEmail({
    preheader: `${total} pedido(s) na semana de ${period}`,
    heading: `Semana ${n}: ${data.clientName}`,
    paragraphs,
    details: [
      ['Total de pedidos', metricValue(m.totalOrders, formatCount)],
      ['Tempo médio por pedido (meta < 5 min)', metricValue(m.avgOrderDuration, formatDuration)],
      ['Taxa de sincronização (meta > 98%)', metricValue(m.syncSuccessRate, formatPercent)],
      ['Pedidos em campo (meta > 50%)', metricValue(m.offlineOrderRate, formatPercent)],
      ['Tempo médio de sync (meta < 30s)', metricValue(m.avgQueueDuration, formatDuration)],
    ],
    // A raiz escolhe a home pelo papel: /piloto é só do SUPERADMIN, e quem
    // recebe é o ADMIN da empresa
    action: { label: 'Abrir o painel', url: webUrl('/') },
    closing,
    reason: 'Você recebe este e-mail porque administra uma empresa em piloto do Addere.',
  })
  return {
    subject: `Relatório semanal — ${data.clientName} — Semana ${n}`,
    ...rendered,
  }
}

// ─── Envio ───────────────────────────────────────────────────────────────────

export interface WeeklyReportSummary {
  sent: number
  skipped: number
  failed: number
}

async function buildReportData(
  pilot: { id: string; clientName: string },
  week: ReportWeek
): Promise<WeeklyReportData> {
  const [curStats, prevStats, curSync, prevSync, curQueue, prevQueue, feedbackRows] =
    await Promise.all([
      orderCompletionStats(pilot.id, week.current),
      orderCompletionStats(pilot.id, week.previous),
      syncSuccessRate(pilot.id, week.current),
      syncSuccessRate(pilot.id, week.previous),
      avgQueueDuration(pilot.id, week.current),
      avgQueueDuration(pilot.id, week.previous),
      prisma.pilotFeedback.findMany({
        where: { pilotId: pilot.id, createdAt: { gte: week.current.from, lt: week.current.to } },
        select: { rating: true, comment: true },
      }),
    ])

  const highlights = generateHighlights(
    {
      syncRate: curSync,
      avgDuration: curStats.avgOrderDurationMs,
      offlineRate: curStats.offlineOrderRate,
      total: curStats.totalOrders,
    },
    {
      syncRate: prevSync,
      avgDuration: prevStats.avgOrderDurationMs,
      offlineRate: prevStats.offlineOrderRate,
      total: prevStats.totalOrders,
    }
  )

  return {
    clientName: pilot.clientName,
    week,
    metrics: {
      avgOrderDuration: {
        current: curStats.avgOrderDurationMs,
        previous: prevStats.avgOrderDurationMs,
      },
      syncSuccessRate: { current: curSync, previous: prevSync },
      offlineOrderRate: {
        current: curStats.offlineOrderRate,
        previous: prevStats.offlineOrderRate,
      },
      avgQueueDuration: { current: curQueue, previous: prevQueue },
      totalOrders: { current: curStats.totalOrders, previous: prevStats.totalOrders },
    },
    highlights,
    feedbacks: {
      positive: feedbackRows.filter((f) => f.rating === 'positive').length,
      negative: feedbackRows.filter((f) => f.rating === 'negative').length,
      comments: feedbackRows.filter((f) => f.rating === 'negative').map((f) => f.comment),
    },
  }
}

/** Nome do erro só (nunca destinatário, assunto nem a mensagem do Resend) */
function reportFailure(failure: unknown, pilotId: string): void {
  const name =
    failure instanceof Error ? failure.name : String((failure as { name?: unknown })?.name)
  captureError(new Error(`Resend recusou o envio: ${name}`), {
    module: 'pilot-report',
    op: 'send-weekly-report',
    pilotId,
  })
}

/**
 * Envia o relatório da semana anterior aos ADMIN ativos de cada empresa com
 * piloto ACTIVE que ainda não o recebeu. Fora da janela (segunda, 05:00 em
 * diante) não faz nada. Um piloto que falha não impede os demais; erro de
 * banco na consulta inicial é lançado (o agendador trata).
 */
export async function sendWeeklyPilotReports(now: Date = new Date()): Promise<WeeklyReportSummary> {
  const summary: WeeklyReportSummary = { sent: 0, skipped: 0, failed: 0 }
  if (!isReportDue(now)) return summary

  const week = reportWeek(now)
  const pilots = await prisma.pilot.findMany({
    where: {
      status: 'ACTIVE',
      OR: [{ weeklyReportWeek: null }, { weeklyReportWeek: { not: week.key } }],
    },
    select: {
      id: true,
      clientName: true,
      company: {
        select: {
          users: { where: { role: 'ADMIN', active: true }, select: { email: true } },
        },
      },
    },
  })

  if (!env.RESEND_API_KEY) {
    if (pilots.length > 0) {
      console.warn('[pilot-report] RESEND_API_KEY não configurada — relatório não enviado')
    }
    summary.skipped = pilots.length
    return summary
  }

  const resend = new Resend(env.RESEND_API_KEY)
  for (const pilot of pilots) {
    const to = normalizeRecipients(pilot.company.users.map((u) => u.email))
    if (to.length === 0) {
      summary.skipped++
      continue
    }

    let email: BillingEmail
    try {
      email = renderWeeklyReport(await buildReportData(pilot, week))
    } catch (err) {
      // Banco falhou só neste piloto: os demais seguem, e o próximo tick tenta de novo
      captureError(err, { module: 'pilot-report', op: 'build-report', pilotId: pilot.id })
      summary.failed++
      continue
    }

    let failure: unknown
    try {
      const { error } = await resend.emails.send(
        { from: FROM, to, subject: email.subject, html: email.html, text: email.text },
        { idempotencyKey: `pilot-weekly:${pilot.id}:${week.key}` }
      )
      failure = error
    } catch (err) {
      failure = err
    }
    if (failure) {
      // Nada gravado: o próximo tick tenta de novo, com a mesma idempotencyKey
      reportFailure(failure, pilot.id)
      summary.failed++
      continue
    }

    // Só depois de o Resend aceitar. Se a gravação falhar, o e-mail já saiu: o
    // tick seguinte reenvia com a mesma idempotencyKey e o Resend não duplica
    summary.sent++
    try {
      await prisma.pilot.updateMany({
        where: {
          id: pilot.id,
          OR: [{ weeklyReportWeek: null }, { weeklyReportWeek: { not: week.key } }],
        },
        data: { weeklyReportWeek: week.key },
      })
    } catch (err) {
      captureError(err, { module: 'pilot-report', op: 'record-week', pilotId: pilot.id })
    }
  }
  return summary
}
