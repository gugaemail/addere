// Trava dos jobs da Inteligência (plano 038): uma linha por (empresa, faixa) em
// IntelJobLock, tomada por compare-and-swap. NIGHTLY e REFRESH dividem a faixa;
// os outros jobs (o backfill SYNC inclusive) usam a própria.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../../test-utils/prisma-mock')).mockDb())
vi.mock('../../../../lib/sentry', () => ({ captureError: vi.fn() }))

import { Prisma } from '@prisma/client'
import { prismaMock, resetPrismaMock } from '../../../../test-utils/prisma-mock'
import { ABANDONED, extendLock, finishRun, laneOf, LOCK_MINUTES, startJobRun } from '../run-job'

const COMPANY = 'company-1'
const NOW = new Date('2026-12-11T15:00:00Z')
const MIN = 60_000
// O handler nunca termina: a execução em segundo plano não mexe nos mocks
const pending = () => new Promise<void>(() => {})

const p2002 = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  resetPrismaMock()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('startJobRun — trava em IntelJobLock (plano 038)', () => {
  it('faixa livre: cria a trava e a execução com o mesmo id', async () => {
    const result = await startJobRun(COMPANY, 'NIGHTLY', { handler: pending })

    expect(result.started).toBe(true)
    const lock = prismaMock.intelJobLock.create.mock.calls[0][0].data
    expect(lock).toMatchObject({ companyId: COMPANY, lane: 'NIGHTLY_REFRESH', runId: result.runId })
    const run = prismaMock.intelJobRun.create.mock.calls[0][0].data
    expect(run).toMatchObject({
      id: result.runId,
      companyId: COMPANY,
      job: 'NIGHTLY',
      status: 'RUNNING',
    })
    expect(run.lockedUntil).toEqual(lock.lockedUntil)
  })

  it('trava válida de outra execução: não começa e aponta quem segura', async () => {
    prismaMock.intelJobLock.findUnique.mockResolvedValue({
      runId: 'other-run',
      lockedUntil: new Date(NOW.getTime() + 5 * MIN),
    })

    const result = await startJobRun(COMPANY, 'GEO', { handler: pending })

    expect(result).toEqual({ started: false, runId: 'other-run', activeRunId: 'other-run' })
    expect(prismaMock.intelJobLock.create).not.toHaveBeenCalled()
    expect(prismaMock.intelJobLock.updateMany).not.toHaveBeenCalled()
    expect(prismaMock.intelJobRun.create).not.toHaveBeenCalled()
  })

  it('trava vencida com a dona RUNNING: troca por compare-and-swap e a dona vira abandonada', async () => {
    const expiredAt = new Date(NOW.getTime() - MIN)
    prismaMock.intelJobLock.findUnique.mockResolvedValue({
      runId: 'dead-run',
      lockedUntil: expiredAt,
    })
    prismaMock.intelJobLock.updateMany.mockResolvedValueOnce({ count: 1 })

    const result = await startJobRun(COMPANY, 'GEO', { handler: pending })

    expect(result.started).toBe(true)
    // O swap só vale se a linha ainda é a que foi lida
    expect(prismaMock.intelJobLock.updateMany.mock.calls[0][0]).toEqual({
      where: { companyId: COMPANY, lane: 'GEO', runId: 'dead-run', lockedUntil: expiredAt },
      data: { runId: result.runId, lockedUntil: new Date(NOW.getTime() + 15 * MIN) },
    })
    expect(prismaMock.intelJobRun.updateMany).toHaveBeenCalledWith({
      where: { id: 'dead-run', status: 'RUNNING' },
      data: { status: 'ERROR', error: ABANDONED, finishedAt: NOW, lockedUntil: null },
    })
    expect(prismaMock.intelJobRun.create.mock.calls[0][0].data.id).toBe(result.runId)
  })

  it('o compare-and-swap perde (count 0): não começa', async () => {
    prismaMock.intelJobLock.findUnique
      .mockResolvedValueOnce({ runId: 'dead-run', lockedUntil: new Date(NOW.getTime() - MIN) })
      .mockResolvedValueOnce({ runId: 'winner-run' })

    const result = await startJobRun(COMPANY, 'GEO', { handler: pending })

    expect(result).toEqual({ started: false, runId: 'winner-run', activeRunId: 'winner-run' })
    expect(prismaMock.intelJobRun.updateMany).not.toHaveBeenCalled()
    expect(prismaMock.intelJobRun.create).not.toHaveBeenCalled()
  })

  it('P2002 ao criar a trava (outra instância criou primeiro): não começa', async () => {
    prismaMock.intelJobLock.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ runId: 'winner-run' })
    prismaMock.intelJobLock.create.mockRejectedValueOnce(p2002())

    const result = await startJobRun(COMPANY, 'NIGHTLY', { handler: pending })

    expect(result).toEqual({ started: false, runId: 'winner-run', activeRunId: 'winner-run' })
    expect(prismaMock.intelJobRun.create).not.toHaveBeenCalled()
  })

  it('REFRESH com o NIGHTLY segurando a faixa: não começa e devolve o NIGHTLY', async () => {
    prismaMock.intelJobLock.findUnique.mockImplementation(
      async (args: { where: { companyId_lane: { lane: string } } }) =>
        args.where.companyId_lane.lane === 'NIGHTLY_REFRESH'
          ? { runId: 'nightly-run', lockedUntil: new Date(NOW.getTime() + 30 * MIN) }
          : null
    )

    const result = await startJobRun(COMPANY, 'REFRESH', { handler: pending })

    expect(result).toEqual({ started: false, runId: 'nightly-run', activeRunId: 'nightly-run' })
    expect(prismaMock.intelJobRun.create).not.toHaveBeenCalled()
  })

  it('EVAL e GEO usam faixas próprias: um não bloqueia o outro', async () => {
    prismaMock.intelJobLock.findUnique.mockImplementation(
      async (args: { where: { companyId_lane: { lane: string } } }) =>
        args.where.companyId_lane.lane === 'EVAL'
          ? { runId: 'eval-run', lockedUntil: new Date(NOW.getTime() + 10 * MIN) }
          : null
    )

    expect((await startJobRun(COMPANY, 'EVAL', { handler: pending })).started).toBe(false)
    expect((await startJobRun(COMPANY, 'GEO', { handler: pending })).started).toBe(true)
    expect(laneOf('EVAL')).toBe('EVAL')
    expect(laneOf('GEO')).toBe('GEO')
  })

  it('o backfill (SYNC) fica fora da faixa do noturno', () => {
    expect(laneOf('NIGHTLY')).toBe(laneOf('REFRESH'))
    expect(laneOf('SYNC')).not.toBe(laneOf('NIGHTLY'))
  })

  it('execução da instância velha (sem a tabela de trava) ainda segura a faixa', async () => {
    prismaMock.intelJobRun.findFirst.mockResolvedValue({ id: 'legacy-run' })

    const result = await startJobRun(COMPANY, 'REFRESH', { handler: pending })

    expect(result).toEqual({ started: false, runId: 'legacy-run', activeRunId: 'legacy-run' })
    expect(prismaMock.intelJobRun.findFirst.mock.calls[0][0].where).toMatchObject({
      companyId: COMPANY,
      job: { in: ['NIGHTLY', 'REFRESH'] },
      status: 'RUNNING',
      lockedUntil: { gt: NOW },
    })
    expect(prismaMock.intelJobLock.findUnique).not.toHaveBeenCalled()
  })

  it('LOCK_MINUTES: o NIGHTLY começa com 60 minutos; o GEO, com 15', async () => {
    expect(LOCK_MINUTES.NIGHTLY).toBe(60)
    await startJobRun(COMPANY, 'NIGHTLY', { handler: pending })
    await startJobRun(COMPANY, 'GEO', { handler: pending })

    const [nightly, geo] = prismaMock.intelJobLock.create.mock.calls.map(
      (call: [{ data: { lockedUntil: Date } }]) =>
        call[0].data.lockedUntil.getTime() - NOW.getTime()
    )
    expect(nightly).toBe(60 * MIN)
    expect(geo).toBe(15 * MIN)
  })
})

describe('extendLock e finishRun', () => {
  it('finishRun solta só a trava cujo runId é o dela', async () => {
    await finishRun('run-1', 'OK', null)

    expect(prismaMock.intelJobRun.update).toHaveBeenCalledWith({
      where: { id: 'run-1' },
      data: { status: 'OK', error: null, finishedAt: NOW, lockedUntil: null },
    })
    expect(prismaMock.intelJobLock.updateMany).toHaveBeenCalledWith({
      where: { runId: 'run-1' },
      data: { lockedUntil: null },
    })
  })

  it('extendLock renova a execução e a trava', async () => {
    await extendLock('run-1', 60)

    const until = new Date(NOW.getTime() + 60 * MIN)
    expect(prismaMock.intelJobRun.update).toHaveBeenCalledWith({
      where: { id: 'run-1' },
      data: { lockedUntil: until },
    })
    expect(prismaMock.intelJobLock.updateMany).toHaveBeenCalledWith({
      where: { runId: 'run-1' },
      data: { lockedUntil: until },
    })
  })
})
