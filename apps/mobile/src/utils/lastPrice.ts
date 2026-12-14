import type { LastPriceItem } from '@addere/types'
import type { CartItem } from '../components/order-form/types'
import { fmtMoeda } from './format'

// Último preço faturado por cliente e produto (plano 050): o rótulo que o
// catálogo e o carrinho mostram e a troca de preço num item ou em todos. O
// carrinho nunca troca o preço sozinho: só quando o vendedor toca em "Usar".

/** "2026-11-05" → "05/11/26" */
function shortDate(ymd: string): string {
  const [year, month, day] = ymd.split('-')
  return `${day}/${month}/${(year ?? '').slice(-2)}`
}

/** { price: "R$ 12,30", meta: "NF 000123 · 05/11/26" }: as duas linhas do item do carrinho */
export function lastPriceParts(item: LastPriceItem): { price: string; meta: string } {
  return {
    price: `R$ ${fmtMoeda(item.unitPrice)}`,
    meta: `NF ${item.document} · ${shortDate(item.date)}`,
  }
}

/** "Último: R$ 12,30 · NF 000123 · 05/11/26": a linha única do catálogo */
export function lastPriceLabel(item: LastPriceItem): string {
  const { price, meta } = lastPriceParts(item)
  return `Último: ${price} · ${meta}`
}

const cents = (value: number) => Math.round(value * 100)

/** O item já está no último preço, sem desconto: mostra "Em uso" no lugar de "Usar" */
export function isUsingLastPrice(item: CartItem, last: LastPriceItem): boolean {
  return cents(item.unitPrice) === cents(last.unitPrice) && item.discount === 0
}

/** O item com o último preço; desconto vai a 0 (o D2_PRCVEN já é líquido). */
export function applyLastPrice(item: CartItem, last: LastPriceItem): CartItem {
  return { ...item, unitPrice: last.unitPrice, discount: 0 }
}

/** Itens que mudariam: há último preço e ele difere do preço atual (ou há desconto). */
export function itemsToUpdate(cart: CartItem[], prices: Map<string, LastPriceItem>): CartItem[] {
  return cart.filter((item) => {
    const last = prices.get(item.productId)
    return last !== undefined && !isUsingLastPrice(item, last)
  })
}

/** Aplica a todos os que mudariam; conta os atualizados e os sem nota anterior. */
export function applyLastPricesToCart(
  cart: CartItem[],
  prices: Map<string, LastPriceItem>
): { cart: CartItem[]; updated: number; withoutHistory: number } {
  let updated = 0
  let withoutHistory = 0
  const next = cart.map((item) => {
    const last = prices.get(item.productId)
    if (!last) {
      withoutHistory++
      return item
    }
    if (isUsingLastPrice(item, last)) return item
    updated++
    return applyLastPrice(item, last)
  })
  return { cart: next, updated, withoutHistory }
}

/** A faixa depois de "Usar em todos": "2 itens atualizados" e "1 sem nota anterior" */
export function lastPriceResultText(result: { updated: number; withoutHistory: number }): {
  title: string
  detail: string | null
} {
  const { updated, withoutHistory } = result
  return {
    title: `${updated} ${updated === 1 ? 'item atualizado' : 'itens atualizados'}`,
    detail: withoutHistory > 0 ? `${withoutHistory} sem nota anterior` : null,
  }
}

/** A pergunta antes de "Usar em todos" */
export function lastPriceConfirmMessage(count: number): string {
  return (
    `Trocar o preço de ${count} ${count === 1 ? 'item' : 'itens'} pelo último preço ` +
    'faturado para este cliente? O desconto desses itens volta a zero. Os itens sem nota ' +
    'anterior ficam como estão.'
  )
}
