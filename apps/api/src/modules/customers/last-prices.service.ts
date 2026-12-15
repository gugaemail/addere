// Último preço por produto para um cliente (plano 050).
//
// Fonte: a venda que a Inteligência sincroniza (SalesItem), que é a nota
// fiscal (SD2) ou o pedido (SC5/SC6), conforme a consulta de vendas da
// empresa. Só entra item com preço unitário (a coluna opcional preco_unit da
// consulta); o `amount` NÃO serve, porque é o que cada empresa escolheu como
// valor (na referência, D2_VALBRUT, com impostos). O documentKind diz ao app
// se o número é de nota ou de pedido.
import { prisma } from '@addere/db'
import type { Prisma } from '@prisma/client'
import { addDaysToYmd, resolveAppConfig, saoPauloYmd } from '@addere/types'
import type { LastPriceItem, LastPricesDto, UserRole } from '@addere/types'
import { notFound } from '../../lib/errors'
import { salesDocumentKind } from '../ops/impact-check'
import { customerWhere, resolveViewerScope } from '../users/data-scope'

/** Teto de linhas lidas: o cliente que compra muito não pode pesar na rota */
export const LAST_PRICES_MAX_ROWS = 5000

/** Loja de cliente sem loja: o mesmo padrão do mapSalesRows */
const DEFAULT_LOJA = '01'

export function isUnitPriceHidden(fieldConfig: Prisma.JsonValue | null | undefined): boolean {
  if (fieldConfig && typeof fieldConfig === 'object' && !Array.isArray(fieldConfig)) {
    const hidden = (fieldConfig as Record<string, unknown>).hidden
    return Array.isArray(hidden) && hidden.includes('orderItem.unitPrice')
  }
  return false
}

export async function getLastPrices(
  companyId: string,
  customerId: string,
  viewer: { id: string; role: UserRole }
): Promise<LastPricesDto> {
  // O mesmo recorte da ficha do cliente (plano 024): fora da carteira, 404
  const scope = await resolveViewerScope(viewer.id, viewer.role)
  const scopeWhere = await customerWhere(companyId, scope)
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, companyId, active: true, ...scopeWhere },
    select: { protheusCode: true, loja: true },
  })
  if (!customer) throw notFound('Cliente não encontrado')

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { appConfig: true, fieldConfig: true },
  })
  const { lastPrice } = resolveAppConfig(company?.appConfig)
  if (!lastPrice.enabled || isUnitPriceHidden(company?.fieldConfig)) {
    return { enabled: false, items: [] }
  }
  if (!customer.protheusCode) return { enabled: true, items: [] }

  // Janela no dia de São Paulo: a data da nota é @db.Date (meia-noite UTC)
  const since = new Date(`${addDaysToYmd(saoPauloYmd(), -lastPrice.maxAgeDays)}T00:00:00.000Z`)
  const rows = await prisma.salesItem.findMany({
    where: {
      companyId,
      customerCode: customer.protheusCode,
      loja: customer.loja ?? DEFAULT_LOJA,
      unitPrice: { gt: 0 },
      quantity: { gt: 0 },
      date: { gte: since },
    },
    // Mais recente primeiro; o empate de data sai sempre igual
    orderBy: [{ date: 'desc' }, { orderRef: 'desc' }, { itemSeq: 'desc' }],
    take: LAST_PRICES_MAX_ROWS,
    select: { productCode: true, unitPrice: true, quantity: true, date: true, orderRef: true },
  })

  // A primeira linha de cada produto é a nota mais recente dele
  const latest = new Map<string, (typeof rows)[number]>()
  for (const row of rows) {
    if (row.unitPrice === null || Number(row.unitPrice) <= 0 || Number(row.quantity) <= 0) continue
    if (!latest.has(row.productCode)) latest.set(row.productCode, row)
  }
  if (latest.size === 0) return { enabled: true, items: [] }

  // Só produto ativo do catálogo: o app não tem o que fazer com o resto.
  // A consulta publicada diz se o número é de nota ou de pedido
  const [products, query] = await Promise.all([
    prisma.product.findMany({
      where: { companyId, active: true, protheusCode: { in: [...latest.keys()] } },
      select: { id: true, protheusCode: true },
    }),
    prisma.intelQuery.findFirst({
      where: { companyId, name: 'SALES', published: true },
      orderBy: { version: 'desc' },
      select: { sql: true },
    }),
  ])
  const documentKind = query ? salesDocumentKind(query.sql) : null

  const items: LastPriceItem[] = []
  for (const product of products) {
    const row = product.protheusCode ? latest.get(product.protheusCode) : undefined
    if (!row) continue
    items.push({
      productId: product.id,
      productCode: row.productCode,
      unitPrice: Math.round(Number(row.unitPrice) * 100) / 100,
      quantity: Number(row.quantity),
      date: row.date.toISOString().slice(0, 10),
      document: row.orderRef,
      documentKind,
    })
  }
  return { enabled: true, items }
}
