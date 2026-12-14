// O dia, o mês e a hora de São Paulo num lugar só (plano 037). API, painel e
// app contam o "hoje" daqui: plano do dia, meta, teto de IA, competência da
// fatura, noturno. Puro e sem dependências; testado em
// apps/api/src/lib/__tests__/sao-paulo.test.ts, e o teste-guarda
// (sao-paulo-guard.test.ts) recusa literal de fuso fora deste arquivo.
//
// Nada de '-03:00' fixo: o deslocamento sai do Intl, que segue o tzdata —
// se o horário de verão voltar, basta o Node/ICU atualizado.
//
// Os formatadores são criados na primeira chamada, não no carregamento do
// módulo: o barrel de @addere/types também é carregado pelo app mobile, que
// pode estar num runtime com Intl reduzido (lá, src/utils/calendar.ts tem a
// recaída no relógio local).

export const SAO_PAULO_TZ = 'America/Sao_Paulo'

export interface ZonedParts {
  year: number
  month: number // 1–12
  day: number
  hour: number
  minute: number
  second: number
  weekday: number // 0=dom … 6=sáb
}

const WEEKDAYS: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** Partes do relógio de parede do instante no fuso (padrão: São Paulo). */
export function zonedParts(date: Date, timeZone: string = SAO_PAULO_TZ): ZonedParts {
  const parts: Record<string, string> = {}
  for (const part of formatterFor(timeZone).formatToParts(date)) parts[part.type] = part.value
  const year = Number(parts.year)
  const month = Number(parts.month)
  const day = Number(parts.day)
  return {
    year,
    month,
    day,
    // h23 já evita o '24' da meia-noite; o % 24 cobre runtimes que o ignoram
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS[parts.weekday] ?? new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  }
}

/** 'AAAA-MM-DD' de São Paulo */
export function saoPauloYmd(date: Date = new Date()): string {
  const p = zonedParts(date)
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`
}

/** 'AAAAMMDD' de São Paulo (Protheus, plano do dia) */
export function saoPauloYmdCompact(date: Date = new Date()): string {
  const p = zonedParts(date)
  return `${p.year}${pad2(p.month)}${pad2(p.day)}`
}

/** 'AAAAMM' de São Paulo (ANOMES, competência) */
export function saoPauloYm(date: Date = new Date()): string {
  const p = zonedParts(date)
  return `${p.year}${pad2(p.month)}`
}

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME = /^(\d{2}):(\d{2})(?::(\d{2}))?$/

function wallClockUtc(
  p: Pick<ZonedParts, 'year' | 'month' | 'day' | 'hour' | 'minute' | 'second'>
) {
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
}

/**
 * Relógio de parede no fuso → instante. Calcula o deslocamento pelo Intl, sem
 * '-03:00' fixo: duas passadas resolvem a virada de horário de verão. Lança
 * RangeError para data ou hora inválida.
 */
export function zonedWallTimeToInstant(
  ymd: string,
  time: string,
  timeZone: string = SAO_PAULO_TZ
): Date {
  const d = YMD.exec(ymd)
  if (!d) throw new RangeError(`data inválida: ${ymd}`)
  const t = TIME.exec(time)
  if (!t) throw new RangeError(`hora inválida: ${time}`)
  const wall = {
    year: Number(d[1]),
    month: Number(d[2]),
    day: Number(d[3]),
    hour: Number(t[1]),
    minute: Number(t[2]),
    second: Number(t[3] ?? 0),
  }
  const civil = new Date(Date.UTC(wall.year, wall.month - 1, wall.day))
  if (civil.getUTCMonth() !== wall.month - 1 || civil.getUTCDate() !== wall.day) {
    throw new RangeError(`data inválida: ${ymd}`)
  }
  if (wall.hour > 23 || wall.minute > 59 || wall.second > 59) {
    throw new RangeError(`hora inválida: ${time}`)
  }

  const guess = wallClockUtc(wall)
  const offsetAt = (instant: number) =>
    wallClockUtc(zonedParts(new Date(instant), timeZone)) - instant
  let offset = offsetAt(guess)
  let candidate = guess - offset
  const corrected = offsetAt(candidate)
  if (corrected !== offset) {
    offset = corrected
    candidate = guess - offset
  }
  return new Date(candidate)
}

/** 'AAAA-MM-DD' + 'HH:MM[:SS]' em São Paulo → instante */
export function saoPauloInstant(ymd: string, time = '00:00'): Date {
  return zonedWallTimeToInstant(ymd, time, SAO_PAULO_TZ)
}

/** 0h de hoje (do instante) em São Paulo */
export function saoPauloDayStart(date: Date = new Date()): Date {
  return saoPauloInstant(saoPauloYmd(date))
}

/** 0h do dia 1 do mês (do instante) em São Paulo */
export function saoPauloMonthStart(date: Date = new Date()): Date {
  const p = zonedParts(date)
  return saoPauloInstant(`${p.year}-${pad2(p.month)}-01`)
}

/** Soma dias a 'AAAA-MM-DD' sem passar pelo fuso de quem roda (negativo volta). */
export function addDaysToYmd(ymd: string, days: number): string {
  const d = YMD.exec(ymd)
  if (!d) throw new RangeError(`data inválida: ${ymd}`)
  const date = new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3])))
  date.setUTCDate(date.getUTCDate() + days)
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}
