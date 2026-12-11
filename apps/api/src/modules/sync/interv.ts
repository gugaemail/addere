// INTERV ancorado no último sync bom (plano 029).
//
// O INTERV pede ao Protheus "o que mudou nos últimos N minutos". Contado a
// partir de cada execução, qualquer buraco entre elas (deploy, execução que
// falhou ou demorou, INTERV menor que o intervalo) perdia alteração para
// sempre. Aqui o INTERV configurado vira piso: cada execução pede pelo menos
// o tempo desde o início do último sync bom, mais uma margem para relógio.

import { prisma } from '@addere/db'

export type SyncEntity = 'products' | 'customers'

/** Operações do ProtheusLog que contam como sync bom de cada entidade */
export const SYNC_OPERATIONS: Record<SyncEntity, string[]> = {
  products: ['autoSyncProducts', 'syncProducts', 'reloadProducts'],
  customers: ['autoSyncCustomers', 'syncCustomers'],
}

export const INTERV_MARGIN_MIN = 5
export const FULL_AFTER_MIN = 24 * 60

const MINUTE_MS = 60_000

/**
 * INTERV de uma execução do auto-sync: o maior entre o configurado e o tempo
 * desde o início do último sync bom (mais a margem). Sem âncora, ou com a
 * âncora mais velha que FULL_AFTER_MIN, é a carga completa (0).
 */
export function anchoredInterv(configured: number, lastOkStart: Date | null, now: Date): number {
  // A empresa escolheu "busca todos"
  if (configured === 0) return 0
  if (lastOkStart === null) return 0
  const gap = Math.ceil((now.getTime() - lastOkStart.getTime()) / MINUTE_MS) + INTERV_MARGIN_MIN
  if (gap > FULL_AFTER_MIN) return 0
  return Math.max(configured, gap)
}

function isIncomplete(metadata: unknown): boolean {
  return (
    metadata !== null &&
    typeof metadata === 'object' &&
    (metadata as Record<string, unknown>).complete === false
  )
}

/**
 * Início do último sync bom da entidade nos últimos `lookbackMin` minutos, ou
 * null. Execução com erro de gravação (`metadata.complete === false`) não
 * serve de âncora: os registros que falharam não voltariam na próxima.
 */
export async function lastOkSyncStart(
  companyId: string,
  entity: SyncEntity,
  now: Date,
  lookbackMin: number
): Promise<Date | null> {
  const logs = await prisma.protheusLog.findMany({
    where: {
      companyId,
      operation: { in: SYNC_OPERATIONS[entity] },
      success: true,
      createdAt: { gte: new Date(now.getTime() - lookbackMin * MINUTE_MS) },
    },
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: { createdAt: true, durationMs: true, metadata: true },
  })
  const ok = logs.find((log) => !isIncomplete(log.metadata))
  // O log é gravado no fim: o início é o carimbo menos a duração
  return ok ? new Date(ok.createdAt.getTime() - (ok.durationMs ?? 0)) : null
}

/**
 * Atraso do primeiro disparo depois do boot: o que falta para o horário que
 * já estava previsto (último sync bom + scheduleMin), nunca menos que o piso
 * nem mais que um intervalo inteiro. Sem âncora, o piso.
 */
export function firstRunDelayMs(
  scheduleMin: number,
  lastOkStart: Date | null,
  now: Date,
  floorMs: number
): number {
  if (lastOkStart === null) return floorMs
  const periodMs = scheduleMin * MINUTE_MS
  const elapsedMs = now.getTime() - lastOkStart.getTime()
  return Math.min(Math.max(periodMs - elapsedMs, floorMs), periodMs)
}
