// Busca sem sinal no que está salvo no aparelho (plano 036). Puro — testado em
// __tests__/localSearch.test.ts.
//
// Espelha as regras da API (productSearchWhere em products.service.ts e
// customerSearchWhere em customers.service.ts): cada palavra do termo tem de
// aparecer no nome ou no código, sem diferença de maiúsculas e SEM tirar
// acento, como o ILIKE do Postgres. Mudou a regra lá, mude aqui e nos dois
// testes: a busca com e sem sinal tem de achar a mesma coisa.
import type { Customer, Product } from '@addere/types'
import { LIST_LIMIT } from '@addere/types'

const lower = (value: string | null | undefined) => (value ?? '').toLocaleLowerCase('pt-BR')

function searchTerms(search: string): string[] {
  return search.trim().split(/\s+/).filter(Boolean)
}

function containsTerm(fields: (string | null | undefined)[], term: string): boolean {
  const needle = lower(term)
  return fields.some((field) => lower(field).includes(needle))
}

export function matchesProductSearch(
  p: Pick<Product, 'name' | 'protheusCode'>,
  search: string
): boolean {
  return searchTerms(search).every((term) => containsTerm([p.name, p.protheusCode], term))
}

// O documento é gravado só com dígitos: "08.039.087" procura "08039087"
export function matchesCustomerSearch(
  c: Pick<Customer, 'name' | 'protheusCode' | 'document'>,
  search: string
): boolean {
  return searchTerms(search).every((term) => {
    if (containsTerm([c.name, c.protheusCode], term)) return true
    const digits = term.replace(/\D/g, '')
    return digits !== '' && (c.document ?? '').replace(/\D/g, '').includes(digits)
  })
}

export function filterBySearch<T>(
  list: T[],
  search: string | null | undefined,
  matches: (item: T, search: string) => boolean
): T[] {
  if (!search || searchTerms(search).length === 0) return list
  return list.filter((item) => matches(item, search))
}

/**
 * De onde vem a lista mostrada:
 * - 'full': sem termo, a lista completa;
 * - 'local': com termo e sem rede (NetInfo diz offline, ou a busca falhou por
 *   rede, sem `response`) — filtra a lista completa salva no aparelho;
 * - 'server': com termo e rede — o resultado da busca na API.
 */
export type SearchSource = 'full' | 'local' | 'server'

export function resolveSearchSource(input: {
  term: string | null | undefined
  networkAvailable: boolean
  error: unknown
}): SearchSource {
  if (!input.term || input.term.trim() === '') return 'full'
  if (!input.networkAvailable) return 'local'
  const error = input.error as { response?: unknown } | null | undefined
  if (error && !error.response) return 'local'
  return 'server'
}

/** A lista completa veio no teto da API: o resto só aparece buscando */
export function isListTruncated(list: unknown[] | undefined): boolean {
  return (list?.length ?? 0) >= LIST_LIMIT
}

/** Linha acima da lista: busca sem sinal, ou lista completa cortada no teto */
export function searchNotice(input: {
  term: string | null | undefined
  isLocalSearch: boolean
  isTruncated: boolean
}): string | null {
  if (input.isLocalSearch) return 'Sem conexão: buscando no que está salvo no aparelho.'
  if ((!input.term || input.term.trim() === '') && input.isTruncated) {
    return `Mostrando os primeiros ${LIST_LIMIT}. Digite para buscar entre todos.`
  }
  return null
}
