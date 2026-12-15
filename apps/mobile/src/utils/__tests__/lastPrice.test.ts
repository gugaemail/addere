import type { LastPriceItem } from '@addere/types'
import type { CartItem } from '../../components/order-form/types'
import {
  applyLastPrice,
  applyLastPricesToCart,
  isUsingLastPrice,
  itemsToUpdate,
  lastPriceConfirmMessage,
  lastPriceLabel,
  lastPriceParts,
  lastPriceResultText,
} from '../lastPrice'

function last(
  productId: string,
  unitPrice: number,
  document = '004512',
  documentKind: LastPriceItem['documentKind'] = 'invoice'
): LastPriceItem {
  return {
    productId,
    productCode: productId.toUpperCase(),
    unitPrice,
    quantity: 10,
    date: '2026-11-05',
    document,
    documentKind,
  }
}

function item(productId: string, unitPrice: number, discount = 0): CartItem {
  return {
    productId,
    productName: `Produto ${productId}`,
    productUnit: 'UN',
    quantity: 5,
    unitPrice,
    discount,
  }
}

const ids = (list: CartItem[]) => list.map((i) => i.productId)

describe('lastPriceParts e lastPriceLabel', () => {
  it('preço em reais e a nota com a data em dd/mm/aa', () => {
    expect(lastPriceParts(last('p1', 82.5))).toEqual({
      price: 'R$ 82,50',
      meta: 'NF 004512 · 05/11/26',
    })
  })

  it('a linha do catálogo põe a data antes do documento', () => {
    expect(lastPriceLabel(last('p1', 12.3, '000123'))).toBe(
      'Último: R$ 12,30 · 05/11/26 · NF 000123'
    )
  })

  it('consulta sobre pedidos: "Pedido" no lugar de "NF"', () => {
    const fromOrder = last('p1', 12.3, '021880', 'order')
    expect(lastPriceParts(fromOrder).meta).toBe('Pedido 021880 · 05/11/26')
    expect(lastPriceLabel(fromOrder)).toBe('Último: R$ 12,30 · 05/11/26 · Pedido 021880')
  })

  it('sem origem conhecida (ou resposta sem o campo): "Doc."', () => {
    expect(lastPriceParts(last('p1', 12.3, '000123', null)).meta).toBe('Doc. 000123 · 05/11/26')
    const { documentKind: _omit, ...withoutKind } = last('p1', 12.3, '000123')
    expect(lastPriceParts(withoutKind as LastPriceItem).meta).toBe('Doc. 000123 · 05/11/26')
  })
})

describe('applyLastPrice', () => {
  it('troca o preço e zera o desconto, sem mexer no resto do item', () => {
    const before = { ...item('p1', 145, 5), largura: 30 }
    expect(applyLastPrice(before, last('p1', 138))).toEqual({
      ...before,
      unitPrice: 138,
      discount: 0,
    })
  })
})

describe('itemsToUpdate', () => {
  const prices = new Map([
    ['p1', last('p1', 82.5)],
    ['p2', last('p2', 138)],
    ['p3', last('p3', 10)],
  ])

  it('item igual ao último, sem desconto, não entra; com desconto ou preço diferente, entra', () => {
    const cart = [item('p1', 82.5), item('p2', 145, 5), item('p3', 10, 2), item('p4', 7)]
    expect(ids(itemsToUpdate(cart, prices))).toEqual(['p2', 'p3'])
  })

  it('compara em centavos: 82.5 e 82.500001 são o mesmo preço', () => {
    expect(itemsToUpdate([item('p1', 82.500001)], prices)).toEqual([])
    expect(isUsingLastPrice(item('p1', 82.500001), last('p1', 82.5))).toBe(true)
  })

  it('sem preço nenhum, nada muda', () => {
    expect(itemsToUpdate([item('p1', 1)], new Map())).toEqual([])
  })
})

describe('applyLastPricesToCart', () => {
  it('conta os atualizados e os sem nota anterior; o que já está no último fica como está', () => {
    const prices = new Map([
      ['p1', last('p1', 82.5)],
      ['p2', last('p2', 138)],
      ['p3', last('p3', 20)],
    ])
    const cart = [item('p1', 90), item('p2', 145, 5), item('p3', 20), item('p4', 7)]
    const result = applyLastPricesToCart(cart, prices)
    expect(result.updated).toBe(2)
    expect(result.withoutHistory).toBe(1)
    expect(result.cart.map((i) => [i.productId, i.unitPrice, i.discount])).toEqual([
      ['p1', 82.5, 0],
      ['p2', 138, 0],
      ['p3', 20, 0],
      ['p4', 7, 0],
    ])
    // O item sem mudança é o mesmo objeto: a tela não remonta o que não mudou
    expect(result.cart[2]).toBe(cart[2])
    expect(result.cart[3]).toBe(cart[3])
  })
})

describe('textos da troca em todos', () => {
  it('resultado no singular e no plural, com e sem itens sem compra anterior', () => {
    expect(lastPriceResultText({ updated: 1, withoutHistory: 0 })).toEqual({
      title: '1 item atualizado',
      detail: null,
    })
    expect(lastPriceResultText({ updated: 2, withoutHistory: 1 })).toEqual({
      title: '2 itens atualizados',
      detail: '1 sem compra anterior',
    })
  })

  it('a pergunta diz quantos itens mudam', () => {
    expect(lastPriceConfirmMessage(1)).toMatch(/^Trocar o preço de 1 item pelo último preço/)
    expect(lastPriceConfirmMessage(3)).toContain('3 itens')
    expect(lastPriceConfirmMessage(3)).toContain('O desconto desses itens volta a zero.')
  })
})
