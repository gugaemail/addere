// Funções puras da pré-checagem de impacto por empresa (plano 019). O script
// `scripts/tenant-impact-check.ts` só orquestra as consultas; o que dá para
// testar sem banco fica aqui, com tipos checados e testes.

const SP_TIME_ZONE = 'America/Sao_Paulo'

const spHourFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: SP_TIME_ZONE,
  hour: 'numeric',
  hourCycle: 'h23',
})

const spDateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: SP_TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
})

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): number {
  return Number(parts.find((p) => p.type === type)?.value)
}

/** Hora 0–23 do instante no fuso de São Paulo */
export function saoPauloHour(d: Date): number {
  return part(spHourFormat.formatToParts(d), 'hour') % 24
}

/** O instante cai no último dia do mês, no calendário de São Paulo */
export function isLastDayOfMonthSaoPaulo(d: Date): boolean {
  const parts = spDateFormat.formatToParts(d)
  const year = part(parts, 'year')
  const month = part(parts, 'month') // 1–12
  const day = part(parts, 'day')
  // Dia 0 do mês seguinte é o último dia deste
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return day === lastDay
}

export interface OrderForDuplicates {
  id: string
  userId: string
  customerId: string
  total: string
  createdAt: Date
}

/**
 * Grupos de pedidos repetidos: mesmo vendedor, cliente e total, cada um criado
 * a no máximo `windowMs` do anterior (em cadeia). Só grupos com 2 ou mais.
 */
export function findDuplicateOrderGroups(
  orders: OrderForDuplicates[],
  windowMs: number
): string[][] {
  const byKey = new Map<string, OrderForDuplicates[]>()
  for (const order of orders) {
    const key = `${order.userId}|${order.customerId}|${order.total}`
    const list = byKey.get(key)
    if (list) list.push(order)
    else byKey.set(key, [order])
  }

  const groups: string[][] = []
  for (const list of byKey.values()) {
    const sorted = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    let current: OrderForDuplicates[] = []
    for (const order of sorted) {
      const prev = current[current.length - 1]
      if (prev && order.createdAt.getTime() - prev.createdAt.getTime() > windowMs) {
        if (current.length >= 2) groups.push(current.map((o) => o.id))
        current = []
      }
      current.push(order)
    }
    if (current.length >= 2) groups.push(current.map((o) => o.id))
  }
  return groups
}

/**
 * Preço unitário cem vezes menor que o da tabela: o rastro do bug do plano 021
 * (R$ 1.234,50 virava R$ 1,23). Tabela abaixo de R$ 10 não entra — ali a
 * diferença de centavos não distingue bug de desconto.
 */
export function isSuspiciousUnitPrice(unitPrice: number, tablePrice: number): boolean {
  return tablePrice >= 10 && unitPrice < tablePrice / 100
}

/** Maior valor numérico de qualquer chave `rows`, em qualquer profundidade do Json; 0 se não houver */
export function maxRowsInMetadata(metadata: unknown): number {
  let max = 0
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item)
      return
    }
    if (value === null || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      if (key === 'rows' && typeof child === 'number' && Number.isFinite(child)) {
        max = Math.max(max, child)
      }
      visit(child)
    }
  }
  visit(metadata)
  return max
}

/**
 * Só `protocolo//host:porta` da URL. Nunca devolve caminho, query nem
 * credencial (`user:pass@`); URL que não abre devolve null.
 */
export function urlHostOnly(url: string | null): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.host}`
  } catch {
    return null
  }
}
