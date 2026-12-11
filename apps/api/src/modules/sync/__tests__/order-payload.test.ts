// Payload de gravação de pedido no Protheus (C5/C6): o mesmo builder do envio
// real e do dry-run. Caracterização do comportamento (plano 025, passo 1).
import { describe, it, expect } from 'vitest'
import { AppError } from '../../../lib/errors'
import { buildOrderPayload, type OrderWithRelations } from '../order-payload'

type ItemOver = Record<string, unknown>

function makeOrder(
  over: Record<string, unknown> = {},
  items: ItemOver[] = [{}]
): OrderWithRelations {
  return {
    id: 'order-abc',
    emissao: new Date('2026-12-10T12:00:00Z'),
    mennota: null,
    notes: null,
    branch: { idProtheus: '01' },
    customer: { protheusCode: '000100', loja: '02', tes: null },
    user: { idVendProt: '000001' },
    transportadora: null,
    condPag: null,
    items: items.map((item) => ({
      quantity: 2,
      unitPrice: 10,
      discount: 0,
      largura: null,
      espessura: null,
      encolhimento: null,
      xcrav: null,
      tara: null,
      product: { name: 'Produto A', protheusCode: 'P001' },
      ...item,
    })),
    ...over,
  } as unknown as OrderWithRelations
}

const header = (order: OrderWithRelations) => buildOrderPayload(order).PEDIDO[0]

describe('buildOrderPayload', () => {
  it('com transportadora e condição de pagamento: os códigos vão em C5_TRANSP e C5_CONDPAG', () => {
    const order = makeOrder({
      transportadora: { protheusCode: 'T01' },
      condPag: { protheusCode: '030' },
    })
    expect(header(order)).toMatchObject({ C5_TRANSP: 'T01', C5_CONDPAG: '030' })
  })

  it('sem transportadora nem condição: strings vazias', () => {
    expect(header(makeOrder())).toMatchObject({ C5_TRANSP: '', C5_CONDPAG: '' })
  })

  it('C5_XIDPED é o id do pedido no Addere', () => {
    expect(header(makeOrder()).C5_XIDPED).toBe('order-abc')
  })

  it('cabeçalho com filial, cliente, loja e vendedor', () => {
    expect(header(makeOrder())).toMatchObject({
      C5_FILIAL: '01',
      C5_CLIENTE: '000100',
      C5_LOJA: '02',
      C5_LOJACLI: '02',
      C5_VEND1: '000001',
    })
  })

  it('item com desconto: C6_VALDESC = preço × quantidade × desconto / 100, em 2 casas', () => {
    const order = makeOrder({}, [{ quantity: 3, unitPrice: 12.5, discount: 7 }])
    expect(header(order).ITENS[0]).toMatchObject({
      C6_PRODUTO: 'P001',
      C6_QTDVEN: '3',
      C6_PRCVEN: '12.5',
      C6_PRUNIT: '12.5',
      // 12,5 × 3 × 7 / 100 = 2,625 → 2.63 (toFixed)
      C6_VALDESC: '2.63',
    })
  })

  it('item sem desconto: C6_VALDESC 0', () => {
    expect(header(makeOrder()).ITENS[0].C6_VALDESC).toBe('0')
  })

  it('produto sem código Protheus → 422 com o nome do produto', () => {
    const order = makeOrder({}, [{ product: { name: 'Sem Código', protheusCode: null } }])
    try {
      buildOrderPayload(order)
      throw new Error('esperava 422')
    } catch (err) {
      expect(err).toBeInstanceOf(AppError)
      expect((err as AppError).statusCode).toBe(422)
      expect((err as AppError).message).toMatch(/Sem Código/)
    }
  })

  it('vendedor sem idVendProt → 422', () => {
    expect(() => buildOrderPayload(makeOrder({ user: { idVendProt: null } }))).toThrow(
      /Vendedor sem código Protheus/
    )
  })
})
