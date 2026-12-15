import type { LastPriceDocumentKind, LastPriceItem } from '@addere/types'
import type { CartItem } from '../components/order-form/types'
import { fmtMoeda } from './format'

// Último preço por cliente e produto (plano 050): o rótulo que o catálogo e
// o carrinho mostram e a troca de preço num item ou em todos. O carrinho nunca
// troca o preço sozinho: só quando o vendedor toca em "Usar". O preço vem da
// nota ou do pedido, conforme a consulta de vendas da empresa (documentKind).

/** "2026-11-05" → "05/11/26" */
function shortDate(ymd: string): string {
  const [year, month, day] = ymd.split('-')
  return `${day}/${month}/${(year ?? '').slice(-2)}`
}

/** "NF 000123", "Pedido 021880" ou, sem origem conhecida, "Doc. 000123" */
function documentLabel(document: string, kind: LastPriceDocumentKind | null | undefined): string {
  const prefix = kind === 'invoice' ? 'NF' : kind === 'order' ? 'Pedido' : 'Doc.'
  return `${prefix} ${document}`
}

/** { price: "R$ 12,30", meta: "NF 000123 · 05/11/26" }: as duas linhas do item do carrinho */
export function lastPriceParts(item: LastPriceItem): { price: string; meta: string } {
  return {
    price: `R$ ${fmtMoeda(item.unitPrice)}`,
    meta: `${documentLabel(item.document, item.documentKind)} · ${shortDate(item.date)}`,
  }
}

/**
 * "Último: R$ 12,30 · 05/11/26 · NF 000123": a linha única do catálogo. A
 * data vem antes do documento: na tela estreita a linha corta no fim, e o
 * número é o que menos falta faz.
 */
export function lastPriceLabel(item: LastPriceItem): string {
  const price = `R$ ${fmtMoeda(item.unitPrice)}`
  return `Último: ${price} · ${shortDate(item.date)} · ${documentLabel(item.document, item.documentKind)}`
}

const cents = (value: number) => Math.round(value * 100)

/** O item já está no último preço, sem desconto: mostra "Em uso" no lugar de "Usar" */
export function isUsingLastPrice(item: CartItem, last: LastPriceItem): boolean {
  return cents(item.unitPrice) === cents(last.unitPrice) && item.discount === 0
}

/** O item com o último preço; desconto vai a 0 (o preco_unit já é líquido). */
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

/** Aplica a todos os que mudariam; conta os atualizados e os sem compra anterior. */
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

/** A faixa depois de "Usar em todos": "2 itens atualizados" e "1 sem compra anterior" */
export function lastPriceResultText(result: { updated: number; withoutHistory: number }): {
  title: string
  detail: string | null
} {
  const { updated, withoutHistory } = result
  return {
    title: `${updated} ${updated === 1 ? 'item atualizado' : 'itens atualizados'}`,
    detail: withoutHistory > 0 ? `${withoutHistory} sem compra anterior` : null,
  }
}

/** A pergunta antes de "Usar em todos" */
export function lastPriceConfirmMessage(count: number): string {
  return (
    `Trocar o preço de ${count} ${count === 1 ? 'item' : 'itens'} pelo último preço ` +
    'deste cliente? O desconto desses itens volta a zero. Os itens sem compra anterior ' +
    'ficam como estão.'
  )
}
