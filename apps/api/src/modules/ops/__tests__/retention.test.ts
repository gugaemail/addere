// Expurgo global (plano 031): logs do Protheus, execuções de job e o PURGE das
// empresas que o ticker da Inteligência não alcança.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())
vi.mock('../../intelligence/jobs/purge', () => ({
  purgeCompany: vi.fn(async () => ({})),
}))
vi.mock('../../../lib/sentry', () => ({ captureError: vi.fn() }))

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { captureError } from '../../../lib/sentry'
import { purgeCompany } from '../../intelligence/jobs/purge'
import {
  DELETE_BATCH,
  JOB_RUN_RETENTION_DAYS,
  PROTHEUS_LOG_RETENTION_DAYS,
  purgeCompaniesWithoutIntelligence,
  purgeJobRuns,
  purgeProtheusLogs,
  runRetention,
} from '../retention'

const purgeCompanyMock = vi.mocked(purgeCompany)
const captureErrorMock = vi.mocked(captureError)

const NOW = new Date('2026-12-11T12:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000
const ids = (n: number, prefix = 'id') =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }))

beforeEach(() => {
  resetPrismaMock()
  purgeCompanyMock.mockClear()
  captureErrorMock.mockClear()
})

describe('purgeProtheusLogs', () => {
  it('apaga em lotes até vir menos que o lote, empresa a empresa', async () => {
    prismaMock.company.findMany.mockResolvedValue([{ id: 'co-1' }, { id: 'co-2' }])
    prismaMock.protheusLog.findMany
      .mockResolvedValueOnce(ids(DELETE_BATCH))
      .mockResolvedValueOnce(ids(3, 'tail'))
    prismaMock.protheusLog.deleteMany
      .mockResolvedValueOnce({ count: DELETE_BATCH })
      .mockResolvedValueOnce({ count: 3 })

    const total = await purgeProtheusLogs(NOW)

    expect(total).toBe(DELETE_BATCH + 3)
    expect(prismaMock.protheusLog.deleteMany).toHaveBeenCalledTimes(2)
    // co-1: o lote cheio e o resto; co-2: nada a apagar
    expect(prismaMock.protheusLog.findMany).toHaveBeenCalledTimes(3)
    expect(prismaMock.protheusLog.deleteMany.mock.calls[1][0].where).toEqual({
      companyId: 'co-1',
      id: { in: ['tail-0', 'tail-1', 'tail-2'] },
    })
  })

  it('todas as empresas, inclusive inativas, e o where sempre com companyId e o corte de 90 dias', async () => {
    prismaMock.company.findMany.mockResolvedValue([{ id: 'co-1' }, { id: 'co-2' }])

    await purgeProtheusLogs(NOW)

    // Sem filtro de active: empresa desativada também tem log a vencer
    expect(prismaMock.company.findMany.mock.calls[0][0]).toEqual({ select: { id: true } })
    const cutoff = new Date(NOW.getTime() - PROTHEUS_LOG_RETENTION_DAYS * DAY_MS)
    const wheres = prismaMock.protheusLog.findMany.mock.calls.map(
      (call: [{ where: unknown; take: number }]) => call[0]
    )
    expect(wheres).toEqual([
      expect.objectContaining({
        where: { companyId: 'co-1', createdAt: { lt: cutoff } },
        take: DELETE_BATCH,
      }),
      expect.objectContaining({ where: { companyId: 'co-2', createdAt: { lt: cutoff } } }),
    ])
    expect(prismaMock.protheusLog.deleteMany).not.toHaveBeenCalled()
  })
})

describe('purgeJobRuns', () => {
  it('nunca apaga a mais recente de cada job nem uma RUNNING', async () => {
    prismaMock.company.findMany.mockResolvedValue([{ id: 'co-1' }])
    prismaMock.intelJobRun.findFirst.mockImplementation(async (args: { where: { job: string } }) =>
      args.where.job === 'NIGHTLY' ? { id: 'run-latest' } : null
    )
    prismaMock.intelJobRun.findMany.mockResolvedValueOnce(ids(2, 'old'))
    prismaMock.intelJobRun.deleteMany.mockResolvedValueOnce({ count: 2 })

    const total = await purgeJobRuns(NOW)

    expect(total).toBe(2)
    // A mais recente vem por job, na ordem de início
    expect(prismaMock.intelJobRun.findFirst.mock.calls[0][0]).toMatchObject({
      where: { companyId: 'co-1' },
      orderBy: { startedAt: 'desc' },
    })
    const cutoff = new Date(NOW.getTime() - JOB_RUN_RETENTION_DAYS * DAY_MS)
    expect(prismaMock.intelJobRun.findMany.mock.calls[0][0].where).toEqual({
      companyId: 'co-1',
      job: 'NIGHTLY',
      startedAt: { lt: cutoff },
      status: { not: 'RUNNING' },
      id: { not: 'run-latest' },
    })
    expect(prismaMock.intelJobRun.deleteMany.mock.calls[0][0].where).toEqual({
      companyId: 'co-1',
      id: { in: ['old-0', 'old-1'] },
    })
  })

  it('job sem nenhuma execução: não procura nem apaga nada dele', async () => {
    prismaMock.company.findMany.mockResolvedValue([{ id: 'co-1' }])

    expect(await purgeJobRuns(NOW)).toBe(0)
    // Os nove jobs consultados, nenhum com execução
    expect(prismaMock.intelJobRun.findFirst).toHaveBeenCalledTimes(9)
    expect(prismaMock.intelJobRun.findMany).not.toHaveBeenCalled()
    expect(prismaMock.intelJobRun.deleteMany).not.toHaveBeenCalled()
  })
})

describe('purgeCompaniesWithoutIntelligence', () => {
  it('só as desativadas ou com a Inteligência desligada, uma chamada por empresa', async () => {
    prismaMock.company.findMany.mockResolvedValue([
      { id: 'co-off', intelligenceConfig: { retentionDays: 30 } },
      { id: 'co-inactive', intelligenceConfig: null },
    ])

    expect(await purgeCompaniesWithoutIntelligence(NOW)).toBe(2)

    expect(prismaMock.company.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ active: false }, { intelligenceEnabled: false }],
    })
    expect(purgeCompanyMock).toHaveBeenCalledTimes(2)
    // O prazo de cada empresa vale; sem config, o padrão (365 dias)
    expect(purgeCompanyMock.mock.calls[0]).toEqual([
      'co-off',
      expect.objectContaining({ retentionDays: 30 }),
      NOW,
    ])
    expect(purgeCompanyMock.mock.calls[1]).toEqual([
      'co-inactive',
      expect.objectContaining({ retentionDays: 365 }),
      NOW,
    ])
  })

  it('uma empresa que falha não segura as outras', async () => {
    prismaMock.company.findMany.mockResolvedValue([
      { id: 'co-1', intelligenceConfig: null },
      { id: 'co-2', intelligenceConfig: null },
    ])
    purgeCompanyMock.mockRejectedValueOnce(new Error('db fora'))

    expect(await purgeCompaniesWithoutIntelligence(NOW)).toBe(1)
    expect(purgeCompanyMock).toHaveBeenCalledTimes(2)
    expect(captureErrorMock).toHaveBeenCalledWith(expect.any(Error), {
      module: 'retention',
      step: 'companies',
      companyId: 'co-1',
    })
  })
})

describe('runRetention', () => {
  it('se as execuções de job falham, os logs e as empresas ainda rodam', async () => {
    prismaMock.company.findMany.mockResolvedValue([{ id: 'co-1', intelligenceConfig: null }])
    prismaMock.protheusLog.findMany.mockResolvedValueOnce(ids(4))
    prismaMock.protheusLog.deleteMany.mockResolvedValueOnce({ count: 4 })
    prismaMock.intelJobRun.findFirst.mockRejectedValue(new Error('timeout'))

    const result = await runRetention(NOW)

    expect(result).toEqual({ protheusLogs: 4, jobRuns: 0, companies: 1, errors: ['jobRuns'] })
    expect(purgeCompanyMock).toHaveBeenCalledTimes(1)
    expect(captureErrorMock).toHaveBeenCalledWith(expect.any(Error), {
      module: 'retention',
      step: 'jobRuns',
    })
  })
})
