import type { LastPriceStatusDto } from '@addere/types'

// Avisos da seção "Último preço do cliente" na aba Aplicativo (plano 050): o
// que falta para o preço aparecer no app, na ordem em que se resolve. Sem
// Inteligência não há nota sincronizada, então os avisos da consulta de vendas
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
