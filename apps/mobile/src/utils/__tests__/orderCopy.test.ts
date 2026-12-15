import type { Branch, CondPag, OrderItemDetail, Product, Transportadora } from '@addere/types'
import {
  branchForCopy,
  cartFromOrder,
  copyNotice,
  missingCodes,
  missingItemsMessage,
  termsForCustomer,
} from '../orderCopy'

function item(
  productId: string,
  overrides: Partial<OrderItemDetail> = {},
  protheusCode: string | null = productId.toUpperCase()
): OrderItemDetail {
  return {
    id: `item-${productId}`,
    productId,
    product: { id: productId, name: `Produto ${productId}`, unit: 'UN', protheusCode },
    quantity: '30',
    unitPrice: '155.00',
    discount: '5',
    total: '4417.50',
    descricao: `Descrição ${productId}`,
    largura: null,
    espessura: null,
    encolhimento: null,
    xcrav: null,
    tara: null,
    ...overrides,
  }
}

const product = (id: string) => ({ id, name: `Produto ${id}`, unit: 'UN' }) as unknown as Product

const branch = (id: string) => ({ id, name: `Filial ${id}` }) as unknown as Branch

const TRANSP: Transportadora[] = [
  { id: 't-padrao', protheusCode: 'T01', nome: 'Transp. padrão' },
  { id: 't-pedido', protheusCode: 'T02', nome: 'Transp. do pedido' },
]
const CONDS: CondPag[] = [
  { id: 'c-padrao', protheusCode: '001', nome: '30 DD' },
  { id: 'c-pedido', protheusCode: '002', nome: '60/90 DD' },
]
const CUSTOMER = { id: 'cust-1', transpPadrao: 'T01', condPagPadrao: '001' }
const COPIED = { customerId: 'cust-1', transportId: 't-pedido', condId: 'c-pedido' }

describe('cartFromOrder', () => {
  it('copia quantidade, preço, desconto e campos do item', () => {
    const { cart, missing } = cartFromOrder(
      [item('p1', { largura: '1.5', xcrav: '1' })],
      [product('p1')]
    )
    expect(missing).toEqual([])
    expect(cart).toEqual([
      expect.objectContaining({
        productId: 'p1',
        quantity: 30,
        unitPrice: 155,
        discount: 5,
        descricao: 'Descrição p1',
        largura: 1.5,
        xcrav: '1',
      }),
    ])
  })

  it('produto fora do catálogo não entra: sai em missing, na ordem do pedido', () => {
    const { cart, missing } = cartFromOrder(
      [item('p1'), item('inativo'), item('p2')],
      [product('p1'), product('p2')]
    )
    expect(cart.map((i) => i.productId)).toEqual(['p1', 'p2'])
    expect(missing.map((i) => i.productId)).toEqual(['inativo'])
  })
})

describe('missingCodes e missingItemsMessage', () => {
  it('só os códigos que existem, sem repetir', () => {
    const missing = [item('a'), item('b', {}, null), item('c', {}, 'A')]
    expect(missingCodes(missing)).toEqual(['A'])
  })

  it('pedido salvo antes do protheusCode na API: nada a buscar', () => {
    const old = item('a')
    old.product = { id: 'a', name: 'Antigo', unit: 'UN' }
    expect(missingCodes([old])).toEqual([])
  })

  it('o aviso diz o nome dos produtos que faltaram', () => {
    expect(missingItemsMessage([item('a'), item('b')])).toBe(
      'Fora do catálogo do app: Produto a, Produto b. Os demais itens foram copiados.'
    )
  })
})

describe('branchForCopy', () => {
  it('a filial do pedido, se ainda ativa', () => {
    expect(branchForCopy('07', [branch('01'), branch('07')])?.id).toBe('07')
  })

  it('filial desativada com uma filial só: a que sobrou', () => {
    expect(branchForCopy('07', [branch('01')])?.id).toBe('01')
  })

  it('filial desativada com várias: o vendedor escolhe', () => {
    expect(branchForCopy('09', [branch('01'), branch('07')])).toBeNull()
    expect(branchForCopy(null, [branch('01'), branch('07')])).toBeNull()
  })
})

describe('termsForCustomer', () => {
  const base = {
    customer: CUSTOMER,
    transportadoras: TRANSP,
    condPags: CONDS,
    canChangeCarrier: true,
    canChangePaymentTerms: true,
  }

  it('sem cópia: as do cadastro do cliente', () => {
    const terms = termsForCustomer({ ...base, copied: null })
    expect(terms.transportadora?.id).toBe('t-padrao')
    expect(terms.condPag?.id).toBe('c-padrao')
  })

  it('cópia para o mesmo cliente: as do pedido', () => {
    const terms = termsForCustomer({ ...base, copied: COPIED })
    expect(terms.transportadora?.id).toBe('t-pedido')
    expect(terms.condPag?.id).toBe('c-pedido')
  })

  it('cliente trocado no passo 1: volta às do cadastro', () => {
    const terms = termsForCustomer({
      ...base,
      customer: { ...CUSTOMER, id: 'cust-2' },
      copied: COPIED,
    })
    expect(terms.transportadora?.id).toBe('t-padrao')
    expect(terms.condPag?.id).toBe('c-padrao')
  })

  it('sem permissão de alterar: a do cadastro, que é a que a API aceita', () => {
    const terms = termsForCustomer({
      ...base,
      copied: COPIED,
      canChangeCarrier: false,
      canChangePaymentTerms: false,
    })
    expect(terms.transportadora?.id).toBe('t-padrao')
    expect(terms.condPag?.id).toBe('c-padrao')
  })

  it('condição do pedido que não existe mais: cai na do cadastro', () => {
    const terms = termsForCustomer({
      ...base,
      copied: { ...COPIED, condId: 'c-removida' },
    })
    expect(terms.condPag?.id).toBe('c-padrao')
    expect(terms.transportadora?.id).toBe('t-pedido')
  })

  it('pedido sem transportadora: a do cadastro', () => {
    const terms = termsForCustomer({ ...base, copied: { ...COPIED, transportId: null } })
    expect(terms.transportadora?.id).toBe('t-padrao')
  })
})

describe('copyNotice', () => {
  it('com número do Protheus', () => {
    const text = copyNotice({ protheusOrderId: '021880', createdAt: '2026-12-14T15:00:00.000Z' })
    expect(text).toMatch(/^Cópia do pedido 021880 de \d{2}\/\d{2}\/\d{4}\./)
    expect(text).toContain('Os preços são os do pedido original')
  })

  it('pedido ainda sem número', () => {
    const text = copyNotice({ protheusOrderId: null, createdAt: '2026-12-14T15:00:00.000Z' })
    expect(text).toMatch(/^Cópia do pedido de \d{2}\/\d{2}\/\d{4}\./)
  })
})
