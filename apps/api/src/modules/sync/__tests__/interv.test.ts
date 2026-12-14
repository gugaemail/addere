import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { anchoredInterv, firstRunDelayMs, lastOkSyncStart, SYNC_OPERATIONS } from '../interv'

const NOW = new Date('2026-12-11T15:00:00Z')
const MIN = 60_000
const ago = (min: number) => new Date(NOW.getTime() - min * MIN)

beforeEach(() => {
  resetPrismaMock()
})

describe('anchoredInterv', () => {
  it('configurado 0 continua 0 (a empresa escolheu buscar todos)', () => {
    expect(anchoredInterv(0, ago(8), NOW)).toBe(0)
  })

  it('sem âncora é a carga completa', () => {
    expect(anchoredInterv(15, null, NOW)).toBe(0)
  })

  it('último bom recente: vale o configurado', () => {
    expect(anchoredInterv(15, ago(8), NOW)).toBe(15)
  })

  it('buraco maior que o configurado: cobre desde o último bom, com margem', () => {
    expect(anchoredInterv(15, ago(60), NOW)).toBe(65)
  })

  it('último bom há mais de 24h: carga completa', () => {
    expect(anchoredInterv(15, ago(25 * 60), NOW)).toBe(0)
  })
})

describe('lastOkSyncStart', () => {
  it('pula a execução incompleta e devolve o início da seguinte', async () => {
    prismaMock.protheusLog.findMany.mockResolvedValue([
      { createdAt: ago(10), durationMs: 30_000, metadata: { interv: 15, complete: false } },
      { createdAt: ago(40), durationMs: 120_000, metadata: { interv: 15, complete: true } },
    ])

    const start = await lastOkSyncStart('c1', 'products', NOW, 24 * 60)

    expect(start).toEqual(new Date(ago(40).getTime() - 120_000))
  })

  it('log antigo sem metadata e sem duração serve de âncora', async () => {
    prismaMock.protheusLog.findMany.mockResolvedValue([
      { createdAt: ago(20), durationMs: null, metadata: null },
    ])
    expect(await lastOkSyncStart('c1', 'customers', NOW, 60)).toEqual(ago(20))
  })

  it('sem logs devolve null', async () => {
    expect(await lastOkSyncStart('c1', 'products', NOW, 60)).toBeNull()
  })

  it('consulta só os syncs bons da entidade, na janela pedida', async () => {
    await lastOkSyncStart('c1', 'customers', NOW, 90)

    expect(prismaMock.protheusLog.findMany).toHaveBeenCalledWith({
      where: {
        companyId: 'c1',
        operation: { in: SYNC_OPERATIONS.customers },
        success: true,
        createdAt: { gte: ago(90) },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { createdAt: true, durationMs: true, metadata: true },
    })
    expect(SYNC_OPERATIONS.customers).toEqual(['autoSyncCustomers', 'syncCustomers'])
  })
})

describe('firstRunDelayMs', () => {
  const FLOOR = 60_000

  it('retoma o horário previsto: último bom há 1h numa agenda de 6h → 5h', () => {
    expect(firstRunDelayMs(360, ago(60), NOW, FLOOR)).toBe(5 * 60 * MIN)
  })

  it('horário já passou: o piso', () => {
    expect(firstRunDelayMs(360, ago(7 * 60), NOW, FLOOR)).toBe(FLOOR)
  })

  it('sem âncora: o piso', () => {
    expect(firstRunDelayMs(360, null, NOW, FLOOR)).toBe(FLOOR)
  })

  it('nunca passa de um intervalo inteiro', () => {
    expect(firstRunDelayMs(1, ago(0), NOW, 5 * MIN)).toBe(MIN)
  })
})
