// O log de requisição guarda o nome dos parâmetros da query, não o valor:
// a busca de clientes leva CPF, CNPJ e nome (plano 032).
import { describe, it, expect } from 'vitest'
import { redactQuery } from '../log-redact'

describe('redactQuery', () => {
  it('troca o valor do parâmetro por reticências', () => {
    expect(redactQuery('/customers?search=12345678000199')).toBe('/customers?search=…')
  })

  it('URL sem query fica igual', () => {
    expect(redactQuery('/customers')).toBe('/customers')
    expect(redactQuery('/orders/123/status')).toBe('/orders/123/status')
  })

  it('chave repetida aparece uma vez só', () => {
    expect(redactQuery('/orders?status=PENDING&status=SYNCED&page=2')).toBe(
      '/orders?status=…&page=…'
    )
  })
})
