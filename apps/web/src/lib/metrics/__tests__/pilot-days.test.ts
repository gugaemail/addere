// Pedidos por dia do piloto contam o dia de São Paulo (plano 037): a chave em
// UTC jogava o pedido das 21h às 23h59 no dia seguinte.
import { describe, it, expect, vi } from 'vitest'

vi.mock('@addere/db', () => ({ prisma: {} }))

import { dailyOrderSeries } from '../pilot'

describe('dailyOrderSeries', () => {
  it('pedido das 22h30 de São Paulo cai no próprio dia', () => {
    const series = dailyOrderSeries(
      [
        { occurredAt: new Date('2026-12-11T01:30:00Z'), metadata: { wasOffline: true } },
        { occurredAt: new Date('2026-12-11T13:00:00Z'), metadata: {} },
      ],
      new Date('2026-12-09T12:00:00Z'),
      3
    )
    expect(series).toEqual([
      { date: '2026-12-09', total: 0, offline: 0 },
      { date: '2026-12-10', total: 1, offline: 1 },
      { date: '2026-12-11', total: 1, offline: 0 },
    ])
  })

  it('a série começa no dia de São Paulo do início (21h UTC−3 ainda é o dia anterior)', () => {
    const series = dailyOrderSeries([], new Date('2026-12-01T02:00:00Z'), 1)
    expect(series[0].date).toBe('2026-11-30')
  })

  it('14 dias seguidos, sem pular nem repetir dia, atravessando o mês', () => {
    const series = dailyOrderSeries([], new Date('2026-11-24T15:00:00Z'), 14)
    const dates = series.map((d) => d.date)
    expect(dates).toHaveLength(14)
    expect(new Set(dates).size).toBe(14)
    expect(dates[0]).toBe('2026-11-24')
    expect(dates[13]).toBe('2026-12-07')
    for (let i = 1; i < dates.length; i++) {
      const prev = Date.parse(`${dates[i - 1]}T00:00:00Z`)
      expect(Date.parse(`${dates[i]}T00:00:00Z`) - prev).toBe(86_400_000)
    }
  })
})
