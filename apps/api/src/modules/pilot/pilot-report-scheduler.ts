import { env, type Env } from '../../lib/env'
import { captureError } from '../../lib/sentry'
import { isTransientDbError } from '../intelligence/jobs/scheduler'
import { sendWeeklyPilotReports, type WeeklyReportSummary } from './pilot-report'

// Agendador do relatório semanal do piloto (plano 040), no molde do
// billing-scheduler: tick no boot, setInterval com unref, desligado em teste e
// ligado só com PILOT_WEEKLY_REPORT_ENABLED=true. Bate de hora em hora; o
// sendWeeklyPilotReports só age na segunda a partir das 05:00 de São Paulo e
// grava a semana enviada no piloto, então os ticks seguintes não reenviam.

const TICK_MS = 3_600_000 // de hora em hora

/** Nunca lança: roda solto no boot e no setInterval. */
export async function tickPilotReportScheduler(
  now: Date = new Date()
): Promise<WeeklyReportSummary | null> {
  try {
    return await sendWeeklyPilotReports(now)
  } catch (err) {
    if (isTransientDbError(err)) {
      // Banco piscando: a hora seguinte tenta de novo; alarme no Sentry seria falso
      console.warn('[pilot-report] banco indisponível; tenta de novo na próxima hora')
    } else {
      captureError(err, { module: 'pilot-report-scheduler' })
    }
    return null
  }
}

export function isPilotReportSchedulerEnabled(
  e: Pick<Env, 'NODE_ENV' | 'PILOT_WEEKLY_REPORT_ENABLED'>
): boolean {
  return e.NODE_ENV !== 'test' && e.PILOT_WEEKLY_REPORT_ENABLED === 'true'
}

let ticker: ReturnType<typeof setInterval> | null = null

export function initPilotReportScheduler(): void {
  if (ticker) return
  if (!isPilotReportSchedulerEnabled(env)) {
    if (env.NODE_ENV !== 'test') {
      console.log('[pilot-report] desligado (PILOT_WEEKLY_REPORT_ENABLED=false)')
    }
    return
  }
  const run = () => void tickPilotReportScheduler()
  // Primeiro tick já no boot: um deploy na segunda de manhã não perde a semana
  run()
  ticker = setInterval(run, TICK_MS)
  ticker.unref()
  console.log('[pilot-report] ticker de 1 h iniciado')
}
