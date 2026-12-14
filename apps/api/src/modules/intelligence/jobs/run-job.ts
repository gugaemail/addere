// Disparo de job com trava por empresa e faixa (E3; estendido na E4 com
// handler explícito p/ backfill, lock configurável, progresso e Sentry).
// Plano 038: a trava mora em IntelJobLock, uma linha por (empresa, faixa).
// NIGHTLY e REFRESH dividem a mesma faixa (sincronizam os mesmos contratos);
// os outros jobs usam o próprio nome, inclusive o backfill (SYNC), que fica
// fora da faixa do sync para não segurar o noturno durante a carga inicial.
// Tomar a trava é compare-and-swap no banco: de duas instâncias (deploy no
// Render), só uma entra. A execução continua gravando lockedUntil em
// IntelJobRun: a tela de modelo lê dali a execução "interrompida".
import { randomUUID } from 'node:crypto'
import { prisma } from '@addere/db'
import { Prisma } from '@prisma/client'
import type { IntelJob } from '@addere/types'
import { captureError } from '../../../lib/sentry'
import { getJobHandler, type IntelJobHandler } from './registry'

const DEFAULT_LOCK_MINUTES = 15

// NIGHTLY e REFRESH escrevem nas mesmas tabelas: uma faixa só (plano 038). O
// nome não pode ser "SYNC": é o nome do job de backfill, que tem faixa própria
const SYNC_LANE: readonly IntelJob[] = ['NIGHTLY', 'REFRESH']
const SYNC_LANE_NAME = 'NIGHTLY_REFRESH'

export function laneOf(job: IntelJob): string {
  return SYNC_LANE.includes(job) ? SYNC_LANE_NAME : job
}

function jobsOfLane(lane: string): IntelJob[] {
  return lane === SYNC_LANE_NAME ? [...SYNC_LANE] : [lane as IntelJob]
}

// O noturno e o refresh renovam a trava a cada passo (batimento)
export const LOCK_MINUTES: Partial<Record<IntelJob, number>> = { NIGHTLY: 60, REFRESH: 60 }
export const ABANDONED = 'Trava vencida: execução abandonada'

export interface StartJobOptions {
  /** Handler explícito (ex.: backfill) — sem ele, usa o registry */
  handler?: IntelJobHandler
  /** Duração do lock em minutos (backfill usa um valor folgado) */
  lockMinutes?: number
  /** Metadata inicial gravado na criação do run */
  metadata?: Record<string, unknown>
}

export interface StartJobResult {
  started: boolean
  runId: string
  /** Presente quando started=false: execução que segura o lock */
  activeRunId?: string
}

function busy(runId: string | null): StartJobResult {
  return { started: false, runId: runId ?? '', activeRunId: runId ?? undefined }
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

export async function startJobRun(
  companyId: string,
  job: IntelJob,
  opts: StartJobOptions = {}
): Promise<StartJobResult> {
  const now = new Date()
  const lane = laneOf(job)
  const lockMinutes = opts.lockMinutes ?? LOCK_MINUTES[job] ?? DEFAULT_LOCK_MINUTES
  const runId = randomUUID()
  const until = new Date(now.getTime() + lockMinutes * 60_000)

  // Compatibilidade com a instância velha durante o deploy: ela não conhece a
  // tabela de trava. Enquanto ela viver, quem protege é esta leitura
  const active = await prisma.intelJobRun.findFirst({
    where: {
      companyId,
      job: { in: jobsOfLane(lane) },
      status: 'RUNNING',
      lockedUntil: { gt: now },
    },
    select: { id: true },
  })
  if (active) return busy(active.id)

  const lockKey = { companyId_lane: { companyId, lane } }
  const reread = async () =>
    (await prisma.intelJobLock.findUnique({ where: lockKey, select: { runId: true } }))?.runId ??
    null

  const lock = await prisma.intelJobLock.findUnique({ where: lockKey })
  if (lock && lock.lockedUntil !== null && lock.lockedUntil > now) return busy(lock.runId)

  if (!lock) {
    try {
      await prisma.intelJobLock.create({ data: { companyId, lane, runId, lockedUntil: until } })
    } catch (err) {
      // Outra instância criou a linha primeiro
      if (isUniqueViolation(err)) return busy(await reread())
      throw err
    }
  } else {
    // Trava vencida ou solta: compare-and-swap. No Postgres, o UPDATE ... WHERE
    // reavalia a condição depois de esperar a trava da linha — de duas
    // instâncias, só uma recebe count 1
    const { count } = await prisma.intelJobLock.updateMany({
      where: { companyId, lane, runId: lock.runId, lockedUntil: lock.lockedUntil },
      data: { runId, lockedUntil: until },
    })
    if (count === 0) return busy(await reread()) // outra instância trocou antes
    // A dona anterior morreu sem soltar: a linha dela não fica RUNNING para sempre
    if (lock.runId) {
      await prisma.intelJobRun.updateMany({
        where: { id: lock.runId, status: 'RUNNING' },
        data: { status: 'ERROR', error: ABANDONED, finishedAt: now, lockedUntil: null },
      })
    }
  }

  try {
    // Id explícito: é o que a trava guarda. O @default só vale sem id
    await prisma.intelJobRun.create({
      data: {
        id: runId,
        companyId,
        job,
        status: 'RUNNING',
        lockedUntil: until,
        metadata: (opts.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
      },
      select: { id: true },
    })
  } catch (err) {
    // Sem a execução, a trava não pode ficar presa até vencer
    await prisma.intelJobLock
      .updateMany({ where: { companyId, lane, runId }, data: { lockedUntil: null } })
      .catch(() => undefined)
    throw err
  }

  // Execução em background — a rota responde 202 imediatamente
  void executeJob(companyId, job, runId, opts.handler)

  return { started: true, runId }
}

/** Renova a trava durante execuções longas (backfill janela a janela, batimento do noturno). */
export async function extendLock(runId: string, minutes: number): Promise<void> {
  const lockedUntil = new Date(Date.now() + minutes * 60_000)
  await prisma.intelJobRun.update({ where: { id: runId }, data: { lockedUntil } })
  // Se outra execução já tomou a faixa, o runId não bate e nada muda
  await prisma.intelJobLock.updateMany({ where: { runId }, data: { lockedUntil } })
}

/** Grava progresso/resultado parcial no metadata do run (tela Consultas/Saúde). */
export async function updateRunMetadata(
  runId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  await prisma.intelJobRun.update({
    where: { id: runId },
    data: { metadata: metadata as Prisma.InputJsonValue },
  })
}

async function executeJob(
  companyId: string,
  job: IntelJob,
  runId: string,
  explicitHandler?: IntelJobHandler
): Promise<void> {
  const handler = explicitHandler ?? getJobHandler(job)
  try {
    if (!handler) {
      await finishRun(runId, 'ERROR', 'Job ainda não implementado')
      return
    }
    await handler(companyId, runId)
    await finishRun(runId, 'OK', null)
  } catch (err) {
    captureError(err, { module: 'intel-jobs', job, companyId, runId })
    await finishRun(runId, 'ERROR', (err as Error).message.slice(0, 500)).catch(() => undefined)
  }
}

export async function finishRun(runId: string, status: 'OK' | 'ERROR', error: string | null) {
  await prisma.intelJobRun.update({
    where: { id: runId },
    data: { status, error, finishedAt: new Date(), lockedUntil: null },
  })
  // Solta a trava só se ainda for desta execução
  await prisma.intelJobLock.updateMany({ where: { runId }, data: { lockedUntil: null } })
}
