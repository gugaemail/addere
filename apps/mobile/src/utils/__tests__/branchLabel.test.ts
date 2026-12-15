import { branchLabel } from '../branchLabel'

const B01 = { id: 'b01', name: 'RAVA EMBALAGENS', cnpj: '12345678000199', idProtheus: '01' }
const B07 = { id: 'b07', name: 'RAVA EMBALAGENS ', cnpj: null, idProtheus: '07' }
const OUTRA = { id: 'b02', name: 'Filial Centro', cnpj: '98765432000110', idProtheus: '02' }

describe('branchLabel', () => {
  it('nome único: só o nome', () => {
    expect(branchLabel(OUTRA, [B01, OUTRA])).toBe('Filial Centro')
  })

  it('mesmo nome que outra filial: junta o CNPJ', () => {
    expect(branchLabel(B01, [B01, B07])).toBe('RAVA EMBALAGENS — 12.345.678/0001-99')
  })

  it('mesmo nome e sem CNPJ: junta o código do Protheus', () => {
    expect(branchLabel(B07, [B01, B07])).toBe('RAVA EMBALAGENS — 07')
  })

  it('filial fora da lista de ativas: compara com as ativas', () => {
    expect(branchLabel(B07, [B01])).toBe('RAVA EMBALAGENS — 07')
    expect(branchLabel(B07, [])).toBe('RAVA EMBALAGENS')
  })
})
