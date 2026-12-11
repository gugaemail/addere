// Datas civis no fuso de São Paulo (Fase 2) — o plano é do dia do vendedor,
// não do UTC do aparelho. Tudo em 'YYYY-MM-DD'; nenhum Date vaza para a UI.
//
// A conta mora em @addere/types (plano 037); no app, o resto do código importa
// daqui, não direto do pacote, para passar pela recaída no relógio local.
import { SAO_PAULO_TZ, saoPauloYmd as sharedSaoPauloYmd } from '@addere/types'

export { SAO_PAULO_TZ }

/** Dia civil de São Paulo em 'YYYY-MM-DD' */
export function saoPauloYmd(now: Date = new Date()): string {
  try {
    return sharedSaoPauloYmd(now)
  } catch {
    // Runtime sem dados de fuso (Intl reduzido): cai no relógio local
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const d = String(now.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
}

/**
 * O instante ISO gravado cai no mesmo dia civil de São Paulo que `now`? É a
 * comparação do 👍/👎 do plano: em UTC, quem avaliava depois das 21h ficava
 * sem poder avaliar o plano do dia seguinte (plano 037).
 */
export function sameSaoPauloDay(iso: string, now: Date = new Date()): boolean {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return false
  return saoPauloYmd(at) === saoPauloYmd(now)
}

const toUtc = (ymd: string): Date => new Date(`${ymd}T00:00:00Z`)

export function addDays(ymd: string, days: number): string {
  const date = toUtc(ymd)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** 0=dom … 6=sáb (mesma convenção de CustomerWindowDto.weekday) */
export function weekdayOf(ymd: string): number {
  return toUtc(ymd).getUTCDay()
}

/** Segunda-feira da semana do dia informado (semana começa na segunda) */
export function mondayOf(ymd: string): string {
  return addDays(ymd, -((weekdayOf(ymd) + 6) % 7))
}

export const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const

/** "Seg 15/09" */
export function dayLabel(ymd: string): string {
  const [, month, day] = ymd.split('-')
  return `${WEEKDAY_SHORT[weekdayOf(ymd)]} ${day}/${month}`
}
