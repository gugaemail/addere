import { filterPickerItems, withPreferredFirst } from '../pickerSearch'

const ITEMS = [
  { id: 'a', nome: 'À VISTA', code: '001' },
  { id: 'b', nome: '30 DDL', code: '002' },
  { id: 'c', nome: '30/60/90 DDL', code: '003' },
  { id: 'd', nome: 'Boleto 28 dias' },
  { id: 'e', nome: 'Cartão de crédito', code: null },
]

const ids = (list: { id: string }[]) => list.map((i) => i.id)

describe('filterPickerItems', () => {
  it('termo vazio ou só espaços devolve a lista inteira, na mesma ordem', () => {
    expect(filterPickerItems(ITEMS, '')).toEqual(ITEMS)
    expect(filterPickerItems(ITEMS, '   ')).toEqual(ITEMS)
  })

  it('ignora acento e maiúsculas: "vista" acha "À VISTA"', () => {
    expect(ids(filterPickerItems(ITEMS, 'vista'))).toEqual(['a'])
    expect(ids(filterPickerItems(ITEMS, 'CARTAO'))).toEqual(['e'])
  })

  it('cada palavra tem de aparecer: "30 60" acha "30/60/90 DDL" e não "30 DDL"', () => {
    expect(ids(filterPickerItems(ITEMS, '30 60'))).toEqual(['c'])
  })

  it('busca pelo código', () => {
    expect(ids(filterPickerItems(ITEMS, '001'))).toEqual(['a'])
  })

  it('item sem código não quebra', () => {
    expect(ids(filterPickerItems(ITEMS, 'boleto'))).toEqual(['d'])
    expect(filterPickerItems(ITEMS, 'xyz')).toEqual([])
  })
})

describe('withPreferredFirst', () => {
  it('o preferido vai para o topo, sem duplicar, e o resto mantém a ordem', () => {
    expect(ids(withPreferredFirst(ITEMS, 'c'))).toEqual(['c', 'a', 'b', 'd', 'e'])
  })

  it('id inexistente ou null devolve a lista igual', () => {
    expect(withPreferredFirst(ITEMS, 'zzz')).toEqual(ITEMS)
    expect(withPreferredFirst(ITEMS, null)).toEqual(ITEMS)
  })
})
