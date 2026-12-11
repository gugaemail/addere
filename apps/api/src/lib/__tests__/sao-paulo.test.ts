// O "hoje" de São Paulo num lugar só (plano 037): packages/types/src/sao-paulo.ts.
// O pacote não tem script de teste; o Vitest da API é quem o cobre.
import { describe, it, expect } from 'vitest'
import {
  addDaysToYmd,
  saoPauloDayStart,
  saoPauloInstant,
  saoPauloMonthStart,
  saoPauloYm,
  saoPauloYmd,
  saoPauloYmdCompact,
  zonedParts,
  zonedWallTimeToInstant,
} from '@addere/types'

describe('dia e mês de São Paulo', () => {
  it('saoPauloYmd vira o dia à 0h de São Paulo, não à 0h UTC', () => {
    expect(saoPauloYmd(new Date('2026-12-11T02:30:00Z'))).toBe('2026-12-10')
    expect(saoPauloYmd(new Date('2026-12-11T03:00:00Z'))).toBe('2026-12-11')
  })

  it('saoPauloYmdCompact e saoPauloYm', () => {
    expect(saoPauloYmdCompact(new Date('2026-12-11T02:30:00Z'))).toBe('20261210')
    expect(saoPauloYm(new Date('2026-12-01T02:59:00Z'))).toBe('202611')
    expect(saoPauloYm(new Date('2026-12-01T03:00:00Z'))).toBe('202612')
  })

  it('zonedParts lê o dia da semana de São Paulo (domingo 23h; em UTC já é segunda)', () => {
    const parts = zonedParts(new Date('2026-12-14T02:00:00Z'))
    expect(parts.weekday).toBe(0)
    expect(parts).toMatchObject({ year: 2026, month: 12, day: 13, hour: 23, minute: 0 })
  })

  it('zonedParts nunca devolve hora 24 na meia-noite', () => {
    expect(zonedParts(new Date('2026-12-11T03:00:00Z')).hour).toBe(0)
  })
})

describe('relógio de parede → instante', () => {
  it('saoPauloInstant: 0h e hora com segundos', () => {
    expect(saoPauloInstant('2026-12-11').toISOString()).toBe('2026-12-11T03:00:00.000Z')
    expect(saoPauloInstant('2026-10-29', '13:11:53').toISOString()).toBe(
      '2026-10-29T16:11:53.000Z'
    )
  })

  it('saoPauloDayStart e saoPauloMonthStart contam o dia/mês de São Paulo', () => {
    expect(saoPauloDayStart(new Date('2026-12-11T02:30:00Z')).toISOString()).toBe(
      '2026-12-10T03:00:00.000Z'
    )
    expect(saoPauloMonthStart(new Date('2026-12-01T02:00:00Z')).toISOString()).toBe(
      '2026-11-01T03:00:00.000Z'
    )
  })

  it('segue o horário de verão pelo Intl, sem deslocamento fixo (prova com Nova York)', () => {
    expect(zonedWallTimeToInstant('2026-07-01', '00:00', 'America/New_York').toISOString()).toBe(
      '2026-07-01T04:00:00.000Z'
    )
    expect(zonedWallTimeToInstant('2026-01-15', '00:00', 'America/New_York').toISOString()).toBe(
      '2026-01-15T05:00:00.000Z'
    )
  })

  it('data inexistente ou fora do formato lança RangeError', () => {
    expect(() => saoPauloInstant('2026-02-30')).toThrow(RangeError)
    expect(() => saoPauloInstant('11/12/2026')).toThrow(RangeError)
    expect(() => saoPauloInstant('2026-12-11', '25:00')).toThrow(RangeError)
  })
})

describe('addDaysToYmd', () => {
  it('soma e subtrai dias em AAAA-MM-DD, atravessando mês e ano', () => {
    expect(addDaysToYmd('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDaysToYmd('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDaysToYmd('2026-12-11', 30)).toBe('2027-01-10')
  })
})
