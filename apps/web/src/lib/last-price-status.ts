import type { LastPriceStatusDto } from '@addere/types'

// Avisos da seção "Último preço do cliente" na aba Aplicativo (plano 050): o
// que falta para o preço aparecer no app, na ordem em que se resolve. Sem
// Inteligência não há venda sincronizada, então os avisos da consulta de vendas
// não fazem sentido; o preço oculto vale em qualquer caso.

export type LastPriceWarning =
  | 'intelligence-off'
  | 'sales-not-published'
  | 'sales-without-unit-price'
  | 'no-notes-with-price'
  | 'price-hidden'

export function lastPriceWarnings(status: LastPriceStatusDto): LastPriceWarning[] {
  const warnings: LastPriceWarning[] = []
  if (!status.intelligenceEnabled) warnings.push('intelligence-off')
  else if (!status.salesPublished) warnings.push('sales-not-published')
  else if (!status.salesHasUnitPrice) warnings.push('sales-without-unit-price')
  else if (status.notesWithPrice === 0) warnings.push('no-notes-with-price')
  if (status.priceHidden) warnings.push('price-hidden')
  return warnings
}

/**
 * De onde sai o preço, quando a consulta publicada já traz o preco_unit: das
 * notas (D2_PRCVEN) ou dos pedidos (C6_PRCVEN). É o que o app escreve antes do
 * número: "NF", "Pedido" ou, sem origem conhecida, "Doc."
 */
export function lastPriceSourceText(status: LastPriceStatusDto): string | null {
  if (!status.salesHasUnitPrice) return null
  if (status.documentKind === 'invoice') {
    return 'O preço vem das notas fiscais (D2_PRCVEN). No app, o número aparece como "NF 004512".'
  }
  if (status.documentKind === 'order') {
    return 'O preço vem dos pedidos (C6_PRCVEN). No app, o número aparece como "Pedido 021880".'
  }
  return 'A consulta não deixa saber se o preço é da nota ou do pedido. No app, o número aparece como "Doc. 004512".'
}
