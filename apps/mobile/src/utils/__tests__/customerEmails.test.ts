import { splitEmails } from '../customerEmails'

describe('splitEmails', () => {
  it('separa por ";" e tira os repetidos, sem diferença de maiúsculas', () => {
    expect(
      splitEmails('compras@LOJA.COM;compras@loja.com;fiscal@loja.com; dono@loja.com;')
    ).toEqual(['compras@loja.com', 'fiscal@loja.com', 'dono@loja.com'])
  })

  it('aceita vírgula e espaço como separador', () => {
    expect(splitEmails('a@x.com, b@x.com c@x.com')).toEqual(['a@x.com', 'b@x.com', 'c@x.com'])
  })

  it('um endereço só continua um só', () => {
    expect(splitEmails(' a@x.com ')).toEqual(['a@x.com'])
  })

  it('vazio não mostra nada, e texto sem "@" fica como veio', () => {
    expect(splitEmails(null)).toEqual([])
    expect(splitEmails('  ')).toEqual([])
    expect(splitEmails(' NAO TEM ')).toEqual(['NAO TEM'])
  })
})
