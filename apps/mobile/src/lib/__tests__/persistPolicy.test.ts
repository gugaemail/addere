import { shouldPersistQuery } from '../persistPolicy'

const success = (queryKey: readonly unknown[]) => ({ queryKey, state: { status: 'success' } })

describe('shouldPersistQuery (plano 036)', () => {
  it('a lista completa de produtos e clientes vai para o cache gravado', () => {
    expect(shouldPersistQuery(success(['products', 'list', undefined]))).toBe(true)
    expect(shouldPersistQuery(success(['customers', 'list', undefined]))).toBe(true)
  })

  it('o resultado de uma busca não vai', () => {
    expect(shouldPersistQuery(success(['products', 'list', 'saco']))).toBe(false)
    expect(shouldPersistQuery(success(['customers', 'list', 'ana']))).toBe(false)
  })

  it('o último preço do cliente vai, para valer sem sinal (plano 050)', () => {
    expect(shouldPersistQuery(success(['last-prices', 'cust-1']))).toBe(true)
  })

  it('o resto continua como antes: só o que deu certo', () => {
    expect(shouldPersistQuery(success(['plan', 'today']))).toBe(true)
    expect(shouldPersistQuery({ queryKey: ['plan', 'today'], state: { status: 'error' } })).toBe(
      false
    )
    expect(
      shouldPersistQuery({ queryKey: ['products', 'list', undefined], state: { status: 'error' } })
    ).toBe(false)
  })
})
