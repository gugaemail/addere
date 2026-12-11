import type { Prisma } from '@prisma/client'

/**
 * A filial do Protheus da empresa: a ativa com código mais antiga. É a mesma
 * do cabeçalho tenantId, do estoque e da tabela de preço do sync de produtos
 * e da rota de diagnóstico — antes cada um escolhia de um jeito (plano 029).
 */
export const PROTHEUS_BRANCH_QUERY = {
  where: { active: true, idProtheus: { not: null } },
  orderBy: { createdAt: 'asc' },
  take: 1,
} satisfies Prisma.BranchFindManyArgs
