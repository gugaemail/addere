import type { Prisma } from '@prisma/client'
import { prisma } from '@addere/db'
import { LIST_LIMIT } from '@addere/types'

// Mesmo teto que o app usa para avisar da lista cortada (plano 036)
const DEFAULT_LIMIT = LIST_LIMIT

/**
 * Busca do catálogo: cada palavra tem de aparecer na descrição ou no código,
 * sem diferença de maiúsculas — "adc", "ADC945" e "saco preto 100l" acham.
 */
export function productSearchWhere(search?: string): Prisma.ProductWhereInput {
  const terms = search?.trim().split(/\s+/).filter(Boolean) ?? []
  if (terms.length === 0) return {}
  return {
    AND: terms.map((term) => ({
      OR: [
        { name: { contains: term, mode: 'insensitive' as const } },
        { protheusCode: { contains: term, mode: 'insensitive' as const } },
      ],
    })),
  }
}

/** Teto de códigos por chamada de GET /products?codes= (plano 036) */
export const MAX_PRODUCT_CODES = 100

/**
 * "a,b , ,c" → ['a', 'b', 'c']: lista separada por vírgula, aparada, sem
 * vazios. Quem chama confere o teto.
 */
export function parseProductCodes(raw: string): string[] {
  return raw
    .split(',')
    .map((code) => code.trim())
    .filter(Boolean)
}

/**
 * Produtos ativos por código Protheus (plano 036): o mix da visita acha o
 * produto que ficou fora dos 500 da lista completa do app.
 */
export async function listProductsByCodes(companyId: string, codes: string[]) {
  return prisma.product.findMany({
    where: { companyId, active: true, protheusCode: { in: codes } },
  })
}

export async function listProducts(companyId: string, search?: string) {
  return prisma.product.findMany({
    where: {
      companyId,
      active: true,
      ...productSearchWhere(search),
    },
    orderBy: { name: 'asc' },
    take: DEFAULT_LIMIT,
  })
}
