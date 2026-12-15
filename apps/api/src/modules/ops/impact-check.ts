// Funções puras da pré-checagem de impacto por empresa (plano 019). O script
// `scripts/tenant-impact-check.ts` só orquestra as consultas; o que dá para
// testar sem banco fica aqui, com tipos checados e testes.

import { zonedParts } from '@addere/types'
import type { LastPriceDocumentKind } from '@addere/types'

/** Hora 0–23 do instante no fuso de São Paulo */
export function saoPauloHour(d: Date): number {
  return zonedParts(d).hour
}

/** O instante cai no último dia do mês, no calendário de São Paulo */
export function isLastDayOfMonthSaoPaulo(d: Date): boolean {
  const { year, month, day } = zonedParts(d) // month 1–12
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

// ─── Consulta de vendas (plano 050) ──────────────────────────────────────────

/**
 * A expressão que a consulta SALES usa como `valor` (o trecho antes de
 * `AS valor`, ex.: `D2_VALBRUT`), com os espaços colapsados; null se a
 * consulta não tem a coluna. Volta até a vírgula ou o SELECT do mesmo nível
 * de parênteses, para `ROUND(D2_TOTAL, 2) AS valor` sair inteiro.
 */
export function salesValueExpression(sql: string): string | null {
  return salesColumnExpression(sql, 'valor')
}

/** A expressão de qualquer coluna da consulta (`... AS <alias>`), como a do valor */
export function salesColumnExpression(sql: string, alias: string): string | null {
  const match = new RegExp(`\\bas\\s+${alias}\\b`, 'i').exec(sql)
  if (!match) return null
  let depth = 0
  let start = 0
  for (let i = match.index - 1; i >= 0; i--) {
    const ch = sql[i]
    if (ch === ')') depth++
    else if (ch === '(') {
      if (depth === 0) {
        start = i + 1
        break
      }
      depth--
    } else if (depth === 0 && ch === ',') {
      start = i + 1
      break
    } else if (depth === 0 && /\bselect$/i.test(sql.slice(0, i + 1))) {
      start = i + 1
      break
    }
  }
  const expression = sql.slice(start, match.index).replace(/\s+/g, ' ').trim()
  return expression || null
}

/** A consulta SALES traz o preço unitário da venda (`... AS preco_unit`) */
export function salesHasUnitPrice(sql: string): boolean {
  return /\bas\s+preco_unit\b/i.test(sql)
}

/** O primeiro campo Protheus da expressão: pedido (SC5/SC6) ou nota (SD2/SF2) */
function documentKindOf(expression: string | null): LastPriceDocumentKind | null {
  const table = expression?.match(/\b(C5|C6|D2|F2)_\w+/i)?.[1]?.toUpperCase()
  if (table === 'C5' || table === 'C6') return 'order'
  if (table === 'D2' || table === 'F2') return 'invoice'
  return null
}

/**
 * De onde sai o último preço do cliente (plano 050): `C6_PRCVEN AS preco_unit`
 * é do pedido, `D2_PRCVEN AS preco_unit` é da nota. Se o preco_unit não tem
 * campo reconhecível, decide pela coluna pedido (C5_NUM ou D2_DOC). null quando
 * nenhuma das duas diz: o app escreve "Doc." no lugar de "NF" ou "Pedido".
 */
export function salesDocumentKind(sql: string): LastPriceDocumentKind | null {
  return (
    documentKindOf(salesColumnExpression(sql, 'preco_unit')) ??
    documentKindOf(salesColumnExpression(sql, 'pedido'))
  )
}
