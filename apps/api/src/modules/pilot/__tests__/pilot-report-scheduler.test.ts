// Agendador do relatório semanal do piloto (plano 040, passo 5): só liga com a
// env, nunca lança e erro transitório de banco não vai ao Sentry.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { captureMock } = vi.hoisted(() => ({ captureMock: vi.fn() }))

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())
vi.mock('../../../lib/sentry', () => ({ captureError: captureMock, initSentry: vi.fn() }))

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import {
  initPilotReportScheduler,
  isPilotReportSchedulerEnabled,
  tickPilotReportScheduler,
} from '../pilot-report-scheduler'

// Segunda-feira, 14/12/2026, 05:10 em São Paulo
const MONDAY_0510 = new Date('2026-12-14T08:10:00.000Z')

beforeEach(() => {
  resetPrismaMock()
  captureMock.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('isPilotReportSchedulerEnabled', () => {
  it("em teste: desligado mesmo com 'true'", () => {
    expect(
      isPilotReportSchedulerEnabled({ NODE_ENV: 'test', PILOT_WEEKLY_REPORT_ENABLED: 'true' })
    ).toBe(false)
  })

  it("produção com 'false': desligado; com 'true': ligado", () => {
    expect(
      isPilotReportSchedulerEnabled({
        NODE_ENV: 'production',
        PILOT_WEEKLY_REPORT_ENABLED: 'false',
      })
    ).toBe(false)
    expect(
      isPilotReportSchedulerEnabled({ NODE_ENV: 'production', PILOT_WEEKLY_REPORT_ENABLED: 'true' })
    ).toBe(true)
  })

  it('desenvolvimento segue a env (o .env local aponta para banco real)', () => {
    expect(
      isPilotReportSchedulerEnabled({
        NODE_ENV: 'development',
        PILOT_WEEKLY_REPORT_ENABLED: 'false',
      })
    ).toBe(false)
  })
})

describe('initPilotReportScheduler', () => {
  it('em teste não chama setInterval nem consulta o banco', () => {
    const spy = vi.spyOn(globalThis, 'setInterval')
    initPilotReportScheduler()
    expect(spy).not.toHaveBeenCalled()
    expect(prismaMock.pilot.findMany).not.toHaveBeenCalled()
  })
})

describe('tickPilotReportScheduler', () => {
  it('nunca lança: erro do banco vai ao Sentry', async () => {
    prismaMock.pilot.findMany.mockRejectedValue(new Error('boom'))
    await expect(tickPilotReportScheduler(MONDAY_0510)).resolves.toBeNull()
    expect(captureMock).toHaveBeenCalledTimes(1)
  })

  it('banco indisponível (P1001) só vai ao log', async () => {
    prismaMock.pilot.findMany.mockRejectedValue(Object.assign(new Error('down'), { code: 'P1001' }))
    await expect(tickPilotReportScheduler(MONDAY_0510)).resolves.toBeNull()
    expect(captureMock).not.toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalled()
  })
})
