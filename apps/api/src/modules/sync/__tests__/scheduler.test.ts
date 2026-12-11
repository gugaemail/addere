// Agendador do auto-sync (plano 029): o INTERV de cada disparo é ancorado no
// último sync bom e, depois do boot, o primeiro disparo retoma o horário que
// já estava previsto em vez de esperar um intervalo inteiro de novo.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())
vi.mock('../products.sync', () => ({ syncProducts: vi.fn(async () => ({})) }))
vi.mock('../customers.sync', () => ({ syncCustomers: vi.fn(async () => ({})) }))

import type { SyncSchedule } from '@addere/types'
import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { syncProducts } from '../products.sync'
import { syncCustomers } from '../customers.sync'
import { applySchedule, clearSchedule, initSchedulers } from '../scheduler'

const syncProductsMock = vi.mocked(syncProducts)
const syncCustomersMock = vi.mocked(syncCustomers)

const MIN = 60_000
const T0 = new Date('2026-12-11T15:00:00Z')

function schedule(
  products: Partial<SyncSchedule['products']>,
  customers: Partial<SyncSchedule['customers']> = {}
): SyncSchedule {
  return {
    products: { auto: false, scheduleMin: 0, interv: 0, ...products },
    customers: { auto: false, scheduleMin: 0, interv: 0, ...customers },
  }
}

function companyWith(s: SyncSchedule) {
  prismaMock.company.findMany.mockResolvedValue([{ id: 'c1', syncSchedule: s }])
}

/** Último sync bom que começou `startedMinAgo` minutos antes de agora (relógio falso) */
function lastOkStartedAgo(startedMinAgo: number) {
  const durationMs = 2 * MIN
  const createdAt = new Date(Date.now() - startedMinAgo * MIN + durationMs)
  prismaMock.protheusLog.findMany.mockResolvedValue([
    { createdAt, durationMs, metadata: { interv: 15, complete: true } },
  ])
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  resetPrismaMock()
  syncProductsMock.mockClear()
  syncCustomersMock.mockClear()
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

afterEach(() => {
  clearSchedule('c1')
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('initSchedulers — retoma a agenda depois do boot', () => {
  it('roda no horário previsto, com o INTERV coberto desde o último bom', async () => {
    companyWith(schedule({ auto: true, scheduleMin: 60, interv: 15 }))
    lastOkStartedAgo(50)

    await initSchedulers()

    // Último bom há 50 min numa agenda de 60: faltam 10 min
    await vi.advanceTimersByTimeAsync(10 * MIN - 1)
    expect(syncProductsMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(syncProductsMock).toHaveBeenCalledTimes(1)
    // No disparo o último bom começou há 60 min: 60 + 5 de margem
    expect(syncProductsMock).toHaveBeenLastCalledWith('c1', 'autoSyncProducts', { interv: 65 })

    // A execução de agora vira a âncora da próxima, 60 min depois
    lastOkStartedAgo(0)
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(syncProductsMock).toHaveBeenCalledTimes(2)
    expect(syncProductsMock).toHaveBeenLastCalledWith('c1', 'autoSyncProducts', { interv: 65 })
    expect(syncCustomersMock).not.toHaveBeenCalled()
  })

  it('sem âncora: o primeiro disparo é no piso de 60 s, com carga completa', async () => {
    companyWith(
      schedule(
        { auto: true, scheduleMin: 30, interv: 15 },
        { auto: true, scheduleMin: 30, interv: 15 }
      )
    )

    await initSchedulers()

    await vi.advanceTimersByTimeAsync(60_000 - 1)
    expect(syncProductsMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(syncProductsMock).toHaveBeenCalledWith('c1', 'autoSyncProducts', { interv: 0 })
    expect(syncCustomersMock).toHaveBeenCalledWith('c1', 'autoSyncCustomers', { interv: 0 })
  })

  it('INTERV 0 configurado continua sempre a carga completa', async () => {
    companyWith(schedule({ auto: true, scheduleMin: 30, interv: 0 }))
    lastOkStartedAgo(10)

    await initSchedulers()

    await vi.advanceTimersByTimeAsync(20 * MIN)
    expect(syncProductsMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30 * MIN)
    expect(syncProductsMock).toHaveBeenCalledTimes(2)
    for (const call of syncProductsMock.mock.calls) expect(call[2]).toEqual({ interv: 0 })
  })

  it('erro ao ler o log da empresa usa o piso, sem derrubar o boot', async () => {
    companyWith(schedule({ auto: true, scheduleMin: 60, interv: 15 }))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    prismaMock.protheusLog.findMany.mockRejectedValueOnce(new Error('timeout'))

    await initSchedulers()

    await vi.advanceTimersByTimeAsync(60_000)
    expect(syncProductsMock).toHaveBeenCalledTimes(1)
  })

  it('clearSchedule antes do primeiro disparo: nada roda', async () => {
    companyWith(schedule({ auto: true, scheduleMin: 60, interv: 15 }))
    lastOkStartedAgo(50)

    await initSchedulers()
    clearSchedule('c1')

    await vi.advanceTimersByTimeAsync(3 * 60 * MIN)
    expect(syncProductsMock).not.toHaveBeenCalled()
  })
})

describe('applySchedule sem opts (salvar a agenda no painel)', () => {
  it('o primeiro disparo é só depois de um intervalo inteiro', async () => {
    applySchedule('c1', schedule({ auto: true, scheduleMin: 30, interv: 15 }))

    await vi.advanceTimersByTimeAsync(30 * MIN - 1)
    expect(syncProductsMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(syncProductsMock).toHaveBeenCalledTimes(1)
  })

  it('religar a agenda cancela o primeiro disparo pendente do boot', async () => {
    companyWith(schedule({ auto: true, scheduleMin: 60, interv: 15 }))
    lastOkStartedAgo(50)
    await initSchedulers()

    applySchedule('c1', schedule({ auto: true, scheduleMin: 60, interv: 15 }))

    await vi.advanceTimersByTimeAsync(60 * MIN - 1)
    expect(syncProductsMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(syncProductsMock).toHaveBeenCalledTimes(1)
  })
})
