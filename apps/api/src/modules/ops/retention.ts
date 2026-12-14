// Expurgo global e diário (plano 031): nada fica guardado além do prazo,
// com a Inteligência ligada ou não.
//
// - protheus_logs: uma linha por sync agendado de cada empresa, e o envio de
//   pedido com falha guarda a resposta crua do ERP (pode ter dado de cliente);
// - intel_job_runs: uma linha por job de cada empresa. A mais recente de cada
//   (empresa, job) fica sempre (o agendador lê a última para saber se o
//   NIGHTLY já rodou), e a que está RUNNING também;
// - visitas e textos da Inteligência das empresas que o PURGE não alcança: ele
//   só roda para empresa ativa com a Inteligência ligada. Desligou ou
//   desativou, o GPS e o texto livre ficavam para sempre.
//
// Independe de flag: roda no boot e a cada 24 h. Duas instâncias juntas (deploy)
// não atrapalham: apagar por lista de id que a outra já apagou conta 0.
import { prisma } from '@addere/db'
import { IntelJob } from '@prisma/client'
import { env } from '../../lib/env'
import { captureError } from '../../lib/sentry'
import { mergeIntelligenceConfig } from '../intelligence/admin/config.routes'
import { purgeCompany } from '../intelligence/jobs/purge'

/** Log de integração: a aba Logs do painel não promete mais que isso */
export const PROTHEUS_LOG_RETENTION_DAYS = 90
/** Execuções de job: as telas leem 7 dias ou as 30 mais recentes; o teste de modelo, 30 dias */
export const JOB_RUN_RETENTION_DAYS = 180
/** Lote de exclusão: a primeira passada pode apagar meses de histórico de uma vez */
export const DELETE_BATCH = 5000

const DAY_MS = 24 * 60 * 60 * 1000

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS)
}

/** Apaga logs do Protheus mais velhos que o prazo, empresa a empresa (inclusive inativas) */
export async function purgeProtheusLogs(now: Date = new Date()): Promise<number> {
  const cutoff = daysBefore(now, PROTHEUS_LOG_RETENTION_DAYS)
  const companies = await prisma.company.findMany({ select: { id: true } })
  let total = 0
  for (const { id: companyId } of companies) {
    for (;;) {
      // companyId sempre no filtro: é o que usa o índice [companyId, createdAt]
      const batch = await prisma.protheusLog.findMany({
        where: { companyId, createdAt: { lt: cutoff } },
        select: { id: true },
        take: DELETE_BATCH,
      })
      if (batch.length === 0) break
      const { count } = await prisma.protheusLog.deleteMany({
        where: { companyId, id: { in: batch.map((row) => row.id) } },
      })
      total += count
      if (batch.length < DELETE_BATCH) break
    }
  }
  return total
}

/**
 * Apaga execuções de job mais velhas que o prazo. Nunca a mais recente de cada
 * (empresa, job) nem uma RUNNING: sem a última, o NIGHTLY seria tido como
 * "nunca rodou" e dispararia.
 */
export async function purgeJobRuns(now: Date = new Date()): Promise<number> {
  const cutoff = daysBefore(now, JOB_RUN_RETENTION_DAYS)
  const companies = await prisma.company.findMany({ select: { id: true } })
  let total = 0
  for (const { id: companyId } of companies) {
    for (const job of Object.values(IntelJob)) {
      const latest = await prisma.intelJobRun.findFirst({
        where: { companyId, job },
        orderBy: { startedAt: 'desc' },
        select: { id: true },
      })
      if (!latest) continue
      for (;;) {
        const batch = await prisma.intelJobRun.findMany({
          where: {
            companyId,
            job,
            startedAt: { lt: cutoff },
            status: { not: 'RUNNING' },
            id: { not: latest.id },
          },
          select: { id: true },
          take: DELETE_BATCH,
        })
        if (batch.length === 0) break
        const { count } = await prisma.intelJobRun.deleteMany({
          where: { companyId, id: { in: batch.map((row) => row.id) } },
        })
        total += count
        if (batch.length < DELETE_BATCH) break
      }
    }
  }
  return total
}

/**
 * O expurgo da Inteligência (purgeCompany) para quem o PURGE não alcança:
 * empresa desativada ou com a Inteligência desligada. As ativas e ligadas
 * ficam com o ticker da Inteligência. Devolve as empresas processadas.
 */
export async function purgeCompaniesWithoutIntelligence(now: Date = new Date()): Promise<number> {
  const companies = await prisma.company.findMany({
    where: { OR: [{ active: false }, { intelligenceEnabled: false }] },
    select: { id: true, intelligenceConfig: true },
  })
  let processed = 0
  for (const company of companies) {
    // Uma empresa com problema não segura as outras
    try {
      await purgeCompany(company.id, mergeIntelligenceConfig(company.intelligenceConfig), now)
      processed++
    } catch (err) {
      captureError(err, { module: 'retention', step: 'companies', companyId: company.id })
    }
  }
  return processed
}

export interface RetentionResult {
  protheusLogs: number
  jobRuns: number
  companies: number
  /** Passos que falharam (os outros rodam mesmo assim) */
  errors: string[]
}

/** As três passadas em sequência; a falha de uma não impede as outras */
export async function runRetention(now: Date = new Date()): Promise<RetentionResult> {
  const result: RetentionResult = { protheusLogs: 0, jobRuns: 0, companies: 0, errors: [] }
  const steps: Array<[keyof Omit<RetentionResult, 'errors'>, (now: Date) => Promise<number>]> = [
    ['protheusLogs', purgeProtheusLogs],
    ['jobRuns', purgeJobRuns],
    ['companies', purgeCompaniesWithoutIntelligence],
  ]
  for (const [step, run] of steps) {
    try {
      result[step] = await run(now)
    } catch (err) {
      result.errors.push(step)
      captureError(err, { module: 'retention', step })
    }
  }
  return result
}

const TICK_MS = 24 * 60 * 60 * 1000
let ticker: ReturnType<typeof setInterval> | null = null

/** No molde do initApplyDueTermsTicker: desligado em test, passada no boot e a cada 24 h */
export function initRetentionTicker(): void {
  if (env.NODE_ENV === 'test' || ticker) return
  const run = () =>
    void runRetention()
      .then((r) => {
        console.log(
          `[retention] protheus_logs=${r.protheusLogs} job_runs=${r.jobRuns} empresas=${r.companies}` +
            (r.errors.length > 0 ? ` falhas=${r.errors.join(',')}` : '')
        )
      })
      .catch((err) => captureError(err, { module: 'retention' }))
  run()
  ticker = setInterval(run, TICK_MS)
  ticker.unref()
  console.log('[retention] ticker de 24 h iniciado')
}
