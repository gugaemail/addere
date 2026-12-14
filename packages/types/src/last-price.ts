// Último preço faturado por cliente e produto (plano 050): da nota fiscal de
// venda que a Inteligência sincroniza (SalesItem.unitPrice, a coluna
// preco_unit da consulta de vendas).

export interface LastPriceItem {
  productId: string
  productCode: string
  /** Preço unitário líquido da nota, em 2 casas (como o OrderItem grava) */
  unitPrice: number
  quantity: number
  /** Emissão da nota, AAAA-MM-DD */
  date: string
  /** A nota (D2_DOC+D2_SERIE), ou o pedido na referência SC5/SC6 */
  document: string
}

/** GET /customers/:id/last-prices. enabled false: a função está desligada para a empresa */
export interface LastPricesDto {
  enabled: boolean
  items: LastPriceItem[]
}
