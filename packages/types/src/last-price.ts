// Último preço por cliente e produto (plano 050): da venda que a Inteligência
// sincroniza (SalesItem.unitPrice, a coluna preco_unit da consulta de vendas).
// A venda é a nota fiscal (SD2) ou o pedido (SC5/SC6), conforme a consulta
// que cada empresa publicou.

/** De onde sai o preço: pedido (C6_PRCVEN) ou nota fiscal (D2_PRCVEN) */
export type LastPriceDocumentKind = 'order' | 'invoice'

export interface LastPriceItem {
  productId: string
  productCode: string
  /** Preço unitário líquido da venda, em 2 casas (como o OrderItem grava) */
  unitPrice: number
  quantity: number
  /** Emissão da nota ou do pedido, AAAA-MM-DD */
  date: string
  /** O número da nota (D2_DOC) ou do pedido (C5_NUM): a coluna pedido da consulta */
  document: string
  /**
   * O que é o `document`, para o app escrever "NF" ou "Pedido". null quando a
   * consulta não deixa saber: o app escreve "Doc."
   */
  documentKind: LastPriceDocumentKind | null
}

/** GET /customers/:id/last-prices. enabled false: a função está desligada para a empresa */
export interface LastPricesDto {
  enabled: boolean
  items: LastPriceItem[]
}

/**
 * GET /companies/:id/app-config/last-price-status: o que falta para o último
 * preço aparecer no app (aba Aplicativo do painel)
 */
export interface LastPriceStatusDto {
  intelligenceEnabled: boolean
  /** Há consulta de vendas (SALES) publicada */
  salesPublished: boolean
  /** A consulta publicada traz `... AS preco_unit` */
  salesHasUnitPrice: boolean
  /** Itens de venda com preço unitário nos últimos 365 dias */
  notesWithPrice: number
  /** De onde sai o preço na consulta publicada; null sem consulta ou sem campo reconhecível */
  documentKind: LastPriceDocumentKind | null
  /** O preço unitário está oculto no app (aba Campos) */
  priceHidden: boolean
}
