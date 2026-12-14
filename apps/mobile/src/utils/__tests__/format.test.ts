import { formatDecimalInput, formatDocument, formatPhone, parseDecimalBR } from '../format'

describe('formatPhone', () => {
  it('fixo e celular com DDD', () => {
    expect(formatPhone('8330481349')).toBe('(83) 3048-1349')
    expect(formatPhone('81992919488')).toBe('(81) 99291-9488')
  })

  it('tira DDI 55, zero de operadora e pontuação', () => {
    expect(formatPhone('+55 81 99291-9488')).toBe('(81) 99291-9488')
    expect(formatPhone('081 3048 1349')).toBe('(81) 3048-1349')
  })

  it('0800 em blocos; formato desconhecido fica como veio; vazio é null', () => {
    expect(formatPhone('08001234567')).toBe('0800 123 4567')
    expect(formatPhone('3048-1349')).toBe('3048-1349')
    expect(formatPhone('')).toBeNull()
    expect(formatPhone(null)).toBeNull()
  })
})

describe('formatDocument', () => {
  it('CPF e CNPJ só com dígitos', () => {
    expect(formatDocument('99576619491')).toBe('995.766.194-91')
    expect(formatDocument('08039087000112')).toBe('08.039.087/0001-12')
  })
})

// Plano 021: o campo do carrinho grava o que o vendedor vê
describe('parseDecimalBR', () => {
  it('vírgula decimal, com ou sem ponto de milhar', () => {
    expect(parseDecimalBR('1.234,50')).toBe(1234.5)
    expect(parseDecimalBR('1234,50')).toBe(1234.5)
    expect(parseDecimalBR('1,5')).toBe(1.5)
  })

  it('um ponto só é decimal; inteiro e espaços nas pontas valem', () => {
    expect(parseDecimalBR('1.5')).toBe(1.5)
    expect(parseDecimalBR('1000')).toBe(1000)
    expect(parseDecimalBR(' 12,0 ')).toBe(12)
  })

  it('o que não é número devolve null', () => {
    expect(parseDecimalBR('1.234.567')).toBeNull()
    expect(parseDecimalBR('')).toBeNull()
    expect(parseDecimalBR('abc')).toBeNull()
    expect(parseDecimalBR('1,2,3')).toBeNull()
  })
})

describe('formatDecimalInput', () => {
  it('sem separador de milhar e com vírgula decimal', () => {
    expect(formatDecimalInput(1234.5, 2, 2)).toBe('1234,50')
    expect(formatDecimalInput(1000, 0, 3)).toBe('1000')
    expect(formatDecimalInput(1.125, 0, 3)).toBe('1,125')
  })

  it('ida e volta: o que o campo mostra é lido de volta igual', () => {
    for (const x of [0, 0.5, 9.99, 1234.5, 99999.99]) {
      expect(parseDecimalBR(formatDecimalInput(x, 2, 2))).toBe(x)
    }
  })
})
