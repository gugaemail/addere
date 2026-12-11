// C5_EMISSAO sai com o dia de São Paulo, não com o do relógio do processo
// (UTC no Render): pedido das 21h às 23h59 entrava com a data de amanhã (plano 022).
import { describe, it, expect, afterEach, vi } from 'vitest'
import { buildOrderPayload, type OrderWithRelations } from '../order-payload'

function makeOrder(emissao: Date | null): OrderWithRelations {
  return {
    id: 'order-1',
    emissao,
    mennota: null,
    notes: null,
    branch: { idProtheus: '01' },
    customer: { protheusCode: '000123', loja: '01', tes: null },
    user: { idVendProt: '000001' },
    transportadora: null,
    condPag: null,
    items: [
      {
        quantity: 2,
        unitPrice: 10,
        discount: 0,
        largura: null,
        espessura: null,
        encolhimento: null,
        xcrav: null,
        tara: null,
        product: { name: 'Produto', protheusCode: 'P001' },
      },
    ],
  } as unknown as OrderWithRelations
}

afterEach(() => {
  vi.useRealTimers()
})

describe('buildOrderPayload — C5_EMISSAO', () => {
  it('pedido das 23h30 do último dia do mês sai com o dia de São Paulo', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T23:30:00-03:00'))
    const payload = buildOrderPayload(makeOrder(null))
    expect(payload.PEDIDO[0].C5_EMISSAO).toBe('30/11/2026')
  })

  it('emissão explícita usa o dia de São Paulo do instante', () => {
    const payload = buildOrderPayload(makeOrder(new Date('2026-12-10T22:00:00-03:00')))
    expect(payload.PEDIDO[0].C5_EMISSAO).toBe('10/12/2026')
  })
})
