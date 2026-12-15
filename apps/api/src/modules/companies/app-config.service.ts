// Opções do app por empresa (plano 049), em Company.appConfig.
//
// Leitura sempre por resolveAppConfig (o que faltar vale o padrão). A
// gravação é um merge profundo do que já está no banco com o PATCH: uma chave
// que esta versão da API não conhece (gravada por uma versão mais nova, ou por
// outro plano) nunca é apagada por um PATCH de outra chave.
import { prisma } from '@addere/db'
import type { Prisma } from '@prisma/client'
import { addDaysToYmd, resolveAppConfig, saoPauloYmd } from '@addere/types'
import type { CompanyAppConfig, LastPriceStatusDto } from '@addere/types'
import { notFound } from '../../lib/errors'
import { isUnitPriceHidden } from '../customers/last-prices.service'
import { salesDocumentKind, salesHasUnitPrice } from '../ops/impact-check'
import type { AppConfigPatch } from './companies.schema'

type JsonObject = Record<string, unknown>

function isPlainObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Merge profundo: objeto com objeto mescla chave a chave; o resto o patch substitui. */
export function mergeAppConfig(stored: unknown, patch: JsonObject): JsonObject {
  const base: JsonObject = isPlainObject(stored) ? { ...stored } : {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    base[key] = isPlainObject(value) ? mergeAppConfig(base[key], value) : value
  }
  return base
}

export async function getCompanyAppConfig(companyId: string): Promise<CompanyAppConfig> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { appConfig: true },
  })
  return resolveAppConfig(company?.appConfig)
}

export async function updateCompanyAppConfig(
  companyId: string,
  patch: AppConfigPatch
): Promise<CompanyAppConfig> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { appConfig: true },
  })
  if (!company) throw notFound('Empresa não encontrada')
  const merged = mergeAppConfig(company.appConfig, patch as JsonObject)
  await prisma.company.update({
    where: { id: companyId },
    data: { appConfig: merged as Prisma.InputJsonObject },
  })
  return resolveAppConfig(merged)
}

/**
 * O que falta para o último preço aparecer no app (plano 050): a aba
 * Aplicativo mostra um aviso para cada item. Só lê.
 */
export async function getLastPriceStatus(companyId: string): Promise<LastPriceStatusDto> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { intelligenceEnabled: true, fieldConfig: true },
  })
  if (!company) throw notFound('Empresa não encontrada')

  const since = new Date(`${addDaysToYmd(saoPauloYmd(), -365)}T00:00:00.000Z`)
  const [query, notesWithPrice] = await Promise.all([
    prisma.intelQuery.findFirst({
      where: { companyId, name: 'SALES', published: true },
      orderBy: { version: 'desc' },
      select: { sql: true },
    }),
    prisma.salesItem.count({
      where: { companyId, date: { gte: since }, unitPrice: { not: null } },
    }),
  ])

  return {
    intelligenceEnabled: company.intelligenceEnabled,
    salesPublished: query !== null,
    salesHasUnitPrice: query !== null && salesHasUnitPrice(query.sql),
    notesWithPrice,
    documentKind: query !== null ? salesDocumentKind(query.sql) : null,
    priceHidden: isUnitPriceHidden(company.fieldConfig),
  }
}
