// Plano 036: sem sinal, a busca procura na lista completa salva no aparelho,
// com as mesmas regras da API (products/__tests__/search.test.ts)
import {
  filterBySearch,
  isListTruncated,
  matchesCustomerSearch,
  matchesProductSearch,
  resolveSearchSource,
  searchNotice,
} from '../localSearch'

const product = (name: string, protheusCode: string | null = null) => ({ name, protheusCode })
const customer = (
  name: string,
  document: string | null = null,
  protheusCode: string | null = null
) => ({
  name,
  document,
  protheusCode,
})

describe('matchesProductSearch', () => {
  it('cada palavra na descrição ou no código, sem diferença de maiúsculas', () => {
    expect(matchesProductSearch(product('SACO ADC 100L'), ' adc  saco ')).toBe(true)
    expect(matchesProductSearch(product('SACO 100L'), ' adc  saco ')).toBe(false)
    expect(matchesProductSearch(product('Saco preto', 'ADC945'), 'adc945')).toBe(true)
  })

  it('não tira acento, como o ILIKE do Postgres', () => {
    expect(matchesProductSearch(product('PAO FRANCES'), 'pão')).toBe(false)
    expect(matchesProductSearch(product('PÃO FRANCÊS'), 'pão')).toBe(true)
  })
})

describe('matchesCustomerSearch', () => {
  it('documento procurado só pelos dígitos', () => {
    expect(matchesCustomerSearch(customer('Mercado Silva', '08039087000199'), '08.039.087')).toBe(
      true
    )
  })

  it('palavra sem dígito não procura no documento; nome e código continuam valendo', () => {
    expect(matchesCustomerSearch(customer('Mercado Silva', '08039087000199'), 'silva')).toBe(true)
    expect(matchesCustomerSearch(customer('Padaria', null, 'C00123'), 'c00123')).toBe(true)
    expect(matchesCustomerSearch(customer('Padaria', '08039087000199'), 'mercado')).toBe(false)
  })
})

describe('filterBySearch', () => {
  const list = [product('SACO ADC 100L'), product('SACO 100L'), product('FITA')]

  it('sem termo, a lista inteira', () => {
    expect(filterBySearch(list, undefined, matchesProductSearch)).toBe(list)
    expect(filterBySearch(list, '   ', matchesProductSearch)).toBe(list)
  })

  it('com termo, só o que casa', () => {
    expect(filterBySearch(list, 'saco', matchesProductSearch).map((p) => p.name)).toEqual([
      'SACO ADC 100L',
      'SACO 100L',
    ])
  })
})

describe('resolveSearchSource', () => {
  it('sem termo: lista completa', () => {
    expect(resolveSearchSource({ term: undefined, networkAvailable: false, error: null })).toBe(
      'full'
    )
  })

  it('com termo e sem rede: busca local', () => {
    expect(resolveSearchSource({ term: 'ana', networkAvailable: false, error: null })).toBe('local')
  })

  it('com termo e erro de rede (sem response): busca local', () => {
    expect(
      resolveSearchSource({
        term: 'ana',
        networkAvailable: true,
        error: new Error('Network Error'),
      })
    ).toBe('local')
  })

  it('com termo e erro 500 (com response): continua no servidor', () => {
    expect(
      resolveSearchSource({
        term: 'ana',
        networkAvailable: true,
        error: { response: { status: 500 } },
      })
    ).toBe('server')
    expect(resolveSearchSource({ term: 'ana', networkAvailable: true, error: null })).toBe('server')
  })
})

describe('searchNotice', () => {
  it('busca local avisa; lista completa cortada avisa só sem termo', () => {
    expect(searchNotice({ term: 'ana', isLocalSearch: true, isTruncated: true })).toBe(
      'Sem conexão: buscando no que está salvo no aparelho.'
    )
    expect(searchNotice({ term: undefined, isLocalSearch: false, isTruncated: true })).toBe(
      'Mostrando os primeiros 500. Digite para buscar entre todos.'
    )
    expect(searchNotice({ term: 'ana', isLocalSearch: false, isTruncated: true })).toBeNull()
    expect(searchNotice({ term: undefined, isLocalSearch: false, isTruncated: false })).toBeNull()
  })

  it('isListTruncated: a lista no teto da API', () => {
    expect(isListTruncated(new Array(500).fill(0))).toBe(true)
    expect(isListTruncated(new Array(499).fill(0))).toBe(false)
    expect(isListTruncated(undefined)).toBe(false)
  })
})
