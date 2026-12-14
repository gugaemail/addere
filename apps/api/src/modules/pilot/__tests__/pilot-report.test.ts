// Relatório semanal do piloto na API (plano 040, passos 3 e 4): a semana
// anterior inteira em São Paulo, só na segunda a partir das 05:00, o texto
// livre do vendedor escapado e um envio por semana e por piloto.
import { describe, it, expect, beforeEach, vi } from 'vitest'

const { sendMock, envMock, captureMock } = vi.hoisted(() => ({
  sendMock: vi.fn(),
  captureMock: vi.fn(),
  envMock: {
    RESEND_API_KEY: 're_test' as string | undefined,
    NODE_ENV: 'test',
    WEB_URL: 'https://painel.test',
  },
}))

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMock }
  },
}))
vi.mock('../../../lib/env', () => ({ env: envMock }))
vi.mock('../../../lib/sentry', () => ({ captureError: captureMock }))
vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import {
  isReportDue,
  renderWeeklyReport,
  reportWeek,
  sendWeeklyPilotReports,
  type WeeklyReportData,
} from '../pilot-report'

// Segunda-feira, 14/12/2026, 05:10 em São Paulo
const MONDAY_0510 = new Date('2026-12-14T08:10:00.000Z')

beforeEach(() => {
  resetPrismaMock()
  sendMock.mockReset()
  captureMock.mockReset()
  envMock.RESEND_API_KEY = 're_test'
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('reportWeek', () => {
  it('segunda às 05:10 de São Paulo: a semana de 07/12 a 13/12, comparada com 30/11 a 06/12', () => {
    expect(reportWeek(MONDAY_0510)).toEqual({
      key: '2026-12-07',
      current: {
        from: new Date('2026-12-07T03:00:00.000Z'),
        to: new Date('2026-12-14T03:00:00.000Z'),
      },
      previous: {
        from: new Date('2026-11-30T03:00:00.000Z'),
        to: new Date('2026-12-07T03:00:00.000Z'),
      },
    })
  })

  it('domingo às 23:50 de São Paulo: ainda é a semana de 30/11', () => {
    const sunday = new Date('2026-12-14T02:50:00.000Z') // 13/12 23:50 em SP
    expect(reportWeek(sunday).key).toBe('2026-11-30')
  })

  it('segunda às 02:00 UTC é domingo em São Paulo: a semana não vira antes da hora', () => {
    const mondayUtc = new Date('2026-12-14T02:00:00.000Z') // 13/12 23:00 em SP
    expect(reportWeek(mondayUtc).key).toBe('2026-11-30')
  })
})

describe('isReportDue', () => {
  it('só na segunda, em São Paulo', () => {
    // 14/12 (seg) a 20/12 (dom), 06:00 em São Paulo
    const due = Array.from({ length: 7 }, (_, i) =>
      isReportDue(new Date(Date.UTC(2026, 11, 14 + i, 9, 0)))
    )
    expect(due).toEqual([true, false, false, false, false, false, false])
  })

  it('segunda a partir das 05:00 de São Paulo, não antes', () => {
    expect(isReportDue(new Date('2026-12-14T07:59:00.000Z'))).toBe(false) // 04:59
    expect(isReportDue(new Date('2026-12-14T08:00:00.000Z'))).toBe(true) // 05:00
    expect(isReportDue(new Date('2026-12-15T02:59:00.000Z'))).toBe(true) // seg 23:59
  })
})

const reportData = (overrides: Partial<WeeklyReportData> = {}): WeeklyReportData => ({
  clientName: 'Distribuidora Teste',
  week: reportWeek(MONDAY_0510),
  metrics: {
    avgOrderDuration: { current: 240_000, previous: 300_000 },
    syncSuccessRate: { current: 99, previous: 97 },
    offlineOrderRate: { current: 60, previous: 40 },
    avgQueueDuration: { current: 12_000, previous: null },
    totalOrders: { current: 42, previous: 30 },
  },
  highlights: ['Taxa de sync excelente: 99% — meta de 98% atingida.'],
  feedbacks: { positive: 3, negative: 1, comments: ['<script>alert(1)</script>'] },
  ...overrides,
})

describe('renderWeeklyReport', () => {
  it('comentário do vendedor com <script> sai escapado', () => {
    const email = renderWeeklyReport(reportData())
    expect(email.html).not.toContain('<script>')
    expect(email.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('assunto com o número da semana relatada, e o botão leva à raiz do painel', () => {
    const email = renderWeeklyReport(reportData())
    expect(email.subject).toBe('Relatório semanal — Distribuidora Teste — Semana 50')
    expect(email.html).toContain('href="https://painel.test/"')
    expect(email.text).toContain('42 (semana anterior: 30)')
    expect(email.text).toContain('07/12/2026 a 13/12/2026')
  })
})

const PILOT_ROW = {
  id: 'pilot-1',
  clientName: 'Distribuidora Teste',
  company: { users: [{ email: 'admin@cliente.test' }] },
}

describe('sendWeeklyPilotReports', () => {
  it('envia uma vez com a idempotencyKey da semana e grava a semana depois', async () => {
    prismaMock.pilot.findMany.mockResolvedValue([PILOT_ROW])
    sendMock.mockResolvedValue({ data: { id: 'email-1' }, error: null })

    const summary = await sendWeeklyPilotReports(MONDAY_0510)

    expect(summary).toEqual({ sent: 1, skipped: 0, failed: 0 })
    expect(sendMock).toHaveBeenCalledTimes(1)
    const [payload, options] = sendMock.mock.calls[0]
    expect(payload.to).toEqual(['admin@cliente.test'])
    expect(payload.from).toBe('Addere Pilot <piloto@addere.com.br>')
    expect(options).toEqual({ idempotencyKey: 'pilot-weekly:pilot-1:2026-12-07' })
    expect(prismaMock.pilot.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'pilot-1',
        OR: [{ weeklyReportWeek: null }, { weeklyReportWeek: { not: '2026-12-07' } }],
      },
      data: { weeklyReportWeek: '2026-12-07' },
    })
    // A consulta já exclui quem recebeu a semana
    expect(prismaMock.pilot.findMany.mock.calls[0][0].where).toEqual({
      status: 'ACTIVE',
      OR: [{ weeklyReportWeek: null }, { weeklyReportWeek: { not: '2026-12-07' } }],
    })
  })

  it('segundo tick na mesma segunda não envia de novo', async () => {
    let recorded: string | null = null
    prismaMock.pilot.findMany.mockImplementation(async () =>
      recorded === '2026-12-07' ? [] : [PILOT_ROW]
    )
    prismaMock.pilot.updateMany.mockImplementation(
      async (args: { data: { weeklyReportWeek: string } }) => {
        recorded = args.data.weeklyReportWeek
        return { count: 1 }
      }
    )
    sendMock.mockResolvedValue({ data: { id: 'email-1' }, error: null })

    await sendWeeklyPilotReports(MONDAY_0510)
    const second = await sendWeeklyPilotReports(new Date('2026-12-14T09:10:00.000Z'))

    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(second).toEqual({ sent: 0, skipped: 0, failed: 0 })
  })

  it('Resend devolve { error }: não grava, e o Sentry recebe só o nome do erro', async () => {
    prismaMock.pilot.findMany.mockResolvedValue([PILOT_ROW])
    sendMock.mockResolvedValue({
      data: null,
      error: { name: 'validation_error', message: 'admin@cliente.test inválido' },
    })

    const summary = await sendWeeklyPilotReports(MONDAY_0510)

    expect(summary).toEqual({ sent: 0, skipped: 0, failed: 1 })
    expect(prismaMock.pilot.updateMany).not.toHaveBeenCalled()
    expect(captureMock).toHaveBeenCalledTimes(1)
    expect(String(captureMock.mock.calls[0][0].message)).toContain('validation_error')
    expect(JSON.stringify(captureMock.mock.calls[0])).not.toContain('admin@cliente.test')
  })

  it('Resend lança: não grava e conta como falha', async () => {
    prismaMock.pilot.findMany.mockResolvedValue([PILOT_ROW])
    sendMock.mockRejectedValue(new TypeError('fetch failed'))

    const summary = await sendWeeklyPilotReports(MONDAY_0510)

    expect(summary.failed).toBe(1)
    expect(prismaMock.pilot.updateMany).not.toHaveBeenCalled()
  })

  it('sem destinatário: skipped, sem envio', async () => {
    prismaMock.pilot.findMany.mockResolvedValue([{ ...PILOT_ROW, company: { users: [] } }])

    const summary = await sendWeeklyPilotReports(MONDAY_0510)

    expect(summary).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('sem RESEND_API_KEY: todos skipped, sem lançar', async () => {
    envMock.RESEND_API_KEY = undefined
    prismaMock.pilot.findMany.mockResolvedValue([PILOT_ROW, { ...PILOT_ROW, id: 'pilot-2' }])

    const summary = await sendWeeklyPilotReports(MONDAY_0510)

    expect(summary).toEqual({ sent: 0, skipped: 2, failed: 0 })
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('numa terça não faz nada', async () => {
    prismaMock.pilot.findMany.mockResolvedValue([PILOT_ROW])

    const summary = await sendWeeklyPilotReports(new Date('2026-12-15T12:00:00.000Z'))

    expect(summary).toEqual({ sent: 0, skipped: 0, failed: 0 })
    expect(prismaMock.pilot.findMany).not.toHaveBeenCalled()
    expect(sendMock).not.toHaveBeenCalled()
  })
})
