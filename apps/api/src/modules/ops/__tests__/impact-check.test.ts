import { describe, it, expect } from 'vitest'
import {
  saoPauloHour,
  isLastDayOfMonthSaoPaulo,
  findDuplicateOrderGroups,
  isSuspiciousUnitPrice,
  maxRowsInMetadata,
  salesColumnExpression,
  salesDocumentKind,
  salesHasUnitPrice,
  salesValueExpression,
  urlHostOnly,
  type OrderForDuplicates,
} from '../impact-check'
import { QUERY_CONTRACTS } from '../../intelligence/protheus-sql/contracts'

describe('saoPauloHour', () => {
  it('converte o instante UTC para a hora de São Paulo', () => {
    expect(saoPauloHour(new Date('2026-12-11T01:30:00Z'))).toBe(22)
    expect(saoPauloHour(new Date('2026-12-11T03:00:00Z'))).toBe(0)
    expect(saoPauloHour(new Date('2026-12-11T15:59:00Z'))).toBe(12)
  })
})

describe('isLastDayOfMonthSaoPaulo', () => {
  it('usa o calendário de São Paulo, não o UTC', () => {
    // 22h de 30/11 em SP, já 01/12 em UTC
    expect(isLastDayOfMonthSaoPaulo(new Date('2026-12-01T01:00:00Z'))).toBe(true)
    // 01/12 em SP
    expect(isLastDayOfMonthSaoPaulo(new Date('2026-12-01T15:00:00Z'))).toBe(false)
  })

  it('reconhece fevereiro e dezembro', () => {
    expect(isLastDayOfMonthSaoPaulo(new Date('2027-02-28T15:00:00Z'))).toBe(true)
    expect(isLastDayOfMonthSaoPaulo(new Date('2028-02-28T15:00:00Z'))).toBe(false) // bissexto
    expect(isLastDayOfMonthSaoPaulo(new Date('2026-12-31T15:00:00Z'))).toBe(true)
  })
})

describe('findDuplicateOrderGroups', () => {
  const base = new Date('2026-12-10T14:00:00Z').getTime()
  const min = 60_000
  const order = (id: string, offsetMin: number, over: Partial<OrderForDuplicates> = {}) => ({
    id,
    userId: 'u1',
    customerId: 'c1',
    total: '150.00',
    createdAt: new Date(base + offsetMin * min),
    ...over,
  })

  it('encadeia pedidos iguais dentro da janela e deixa de fora o que vem depois', () => {
    const groups = findDuplicateOrderGroups(
      [order('a', 0), order('b', 4), order('c', 8), order('d', 38)],
      10 * min
    )
    expect(groups).toEqual([['a', 'b', 'c']])
  })

  it('não junta vendedor, cliente ou total diferentes', () => {
    const groups = findDuplicateOrderGroups(
      [
        order('a', 0),
        order('b', 1, { userId: 'u2' }),
        order('c', 2, { customerId: 'c2' }),
        order('d', 3, { total: '151.00' }),
      ],
      10 * min
    )
    expect(groups).toEqual([])
  })

  it('aceita a entrada fora de ordem', () => {
    const groups = findDuplicateOrderGroups([order('b', 5), order('a', 0)], 10 * min)
    expect(groups).toEqual([['a', 'b']])
  })
})

describe('isSuspiciousUnitPrice', () => {
  it('marca o preço cem vezes menor que o da tabela', () => {
    expect(isSuspiciousUnitPrice(1.23, 1234.5)).toBe(true)
  })

  it('não marca desconto comum', () => {
    expect(isSuspiciousUnitPrice(1100, 1234.5)).toBe(false)
  })

  it('não marca quando a tabela é menor que 10', () => {
    expect(isSuspiciousUnitPrice(0.05, 5)).toBe(false)
  })
})

describe('maxRowsInMetadata', () => {
  it('acha o maior rows em objeto aninhado', () => {
    expect(maxRowsInMetadata({ rows: 10, nested: { deep: { rows: 42_000 } } })).toBe(42_000)
  })

  it('acha o maior rows dentro de array (steps do nightly)', () => {
    const metadata = {
      steps: [
        { step: 'sync:SALES', ok: true, detail: { mode: 'full', rows: 1200, synced: 1200 } },
        { step: 'sync:OPEN_TITLES', ok: true, detail: { rows: 51_000 } },
        { step: 'geo', ok: true, detail: { geocoded: 3 } },
      ],
    }
    expect(maxRowsInMetadata(metadata)).toBe(51_000)
  })

  it('devolve 0 sem nenhuma chave rows numérica', () => {
    expect(maxRowsInMetadata(null)).toBe(0)
    expect(maxRowsInMetadata({ rows: '9000', other: 5 })).toBe(0)
    expect(maxRowsInMetadata([])).toBe(0)
  })
})

describe('urlHostOnly', () => {
  it('devolve só protocolo, host e porta', () => {
    expect(urlHostOnly('http://u:p@erp.cliente.com:8088/rest/X?a=1')).toBe(
      'http://erp.cliente.com:8088'
    )
    expect(urlHostOnly('https://erp.cliente.com/rest')).toBe('https://erp.cliente.com')
  })

  it('devolve null para vazio ou URL que não abre', () => {
    expect(urlHostOnly(null)).toBeNull()
    expect(urlHostOnly('')).toBeNull()
    expect(urlHostOnly('não é url')).toBeNull()
  })
})

// Plano 050: o que a consulta de vendas publicada grava como valor, e se ela
// já traz o preço unitário da nota
describe('salesValueExpression', () => {
  it('pega a coluna antes de AS valor', () => {
    expect(salesValueExpression('SELECT D2_DOC AS pedido, D2_VALBRUT AS valor FROM SD2010')).toBe(
      'D2_VALBRUT'
    )
  })

  it('não diferencia maiúsculas e aceita quebra de linha', () => {
    expect(salesValueExpression('select d2_doc as pedido,\n   D2_TOTAL\n   as VALOR\nfrom x')).toBe(
      'D2_TOTAL'
    )
  })

  it('expressão com vírgula dentro de parênteses sai inteira', () => {
    expect(salesValueExpression('SELECT a AS pedido, ROUND(D2_TOTAL, 2) AS valor FROM x')).toBe(
      'ROUND(D2_TOTAL, 2)'
    )
  })

  it('a primeira coluna do SELECT', () => {
    expect(salesValueExpression('SELECT D2_VALBRUT AS valor, D2_DOC AS pedido FROM x')).toBe(
      'D2_VALBRUT'
    )
  })

  it('sem a coluna, ou com outro nome parecido, null', () => {
    expect(salesValueExpression('SELECT D2_DOC AS pedido FROM x')).toBeNull()
    expect(salesValueExpression('SELECT D2_TOTAL AS valor_total FROM x')).toBeNull()
  })

  it('nas referências do contrato SALES: nota com D2_VALBRUT, pedido com C6_VALOR', () => {
    const refs = QUERY_CONTRACTS.SALES.referenceSql.map((r) => salesValueExpression(r.sql))
    expect(refs).toEqual(['D2_VALBRUT', 'D2_VALBRUT', 'C6_VALOR'])
  })
})

describe('salesHasUnitPrice', () => {
  it('acha AS preco_unit em qualquer caixa', () => {
    expect(salesHasUnitPrice('SELECT D2_PRCVEN AS preco_unit FROM x')).toBe(true)
    expect(salesHasUnitPrice('select d2_prcven\n as PRECO_UNIT from x')).toBe(true)
  })

  it('sem a coluna, false', () => {
    expect(salesHasUnitPrice('SELECT D2_VALBRUT AS valor FROM x')).toBe(false)
    expect(salesHasUnitPrice('SELECT D2_PRCVEN AS preco_unitario FROM x')).toBe(false)
  })
})

describe('salesColumnExpression', () => {
  it('a expressão de qualquer coluna, inteira mesmo com vírgula dentro', () => {
    const sql = 'SELECT C5_NUM AS pedido, ROUND(C6_PRCVEN, 2) AS preco_unit FROM x'
    expect(salesColumnExpression(sql, 'preco_unit')).toBe('ROUND(C6_PRCVEN, 2)')
    expect(salesColumnExpression(sql, 'pedido')).toBe('C5_NUM')
    expect(salesColumnExpression(sql, 'valor')).toBeNull()
  })
})

describe('salesDocumentKind', () => {
  it('C6_PRCVEN é do pedido, D2_PRCVEN é da nota', () => {
    expect(salesDocumentKind('SELECT C5_NUM AS pedido, C6_PRCVEN AS preco_unit FROM x')).toBe(
      'order'
    )
    expect(salesDocumentKind('SELECT D2_DOC AS pedido, D2_PRCVEN AS preco_unit FROM x')).toBe(
      'invoice'
    )
  })

  it('com o alias da tabela na frente e com função em volta', () => {
    expect(salesDocumentKind('select c6.c6_prcven as PRECO_UNIT from x')).toBe('order')
    expect(salesDocumentKind('SELECT SD2.D2_PRCVEN AS preco_unit FROM x')).toBe('invoice')
    expect(salesDocumentKind('SELECT ROUND(C6_PRCVEN, 2) AS preco_unit FROM x')).toBe('order')
  })

  it('a consulta da Rava: pedidos, com subconsultas depois da lista de colunas', () => {
    const sql = `SELECT C5_NUM AS pedido, C6_ITEM AS item, C5_EMISSAO AS data,
       C6_QTDVEN AS quantidade, C6_PRCVEN AS preco_unit, C6_QTDVEN*C6_PRUNIT-C6_VALDESC AS valor,
       X.excluido AS excluido, CONVERT(VARCHAR(23), C5.S_T_A_M_P_, 121) AS stamp
FROM SC6020 C6
JOIN SC5020 C5 ON C5_FILIAL=C6_FILIAL AND C5_NUM=C6_NUM
OUTER APPLY (SELECT TOP 1 B1_DESC FROM SB1010 B1 WHERE B1_COD=C6_PRODUTO) B1`
    expect(salesDocumentKind(sql)).toBe('order')
  })

  it('preco_unit sem campo reconhecível: decide pela coluna pedido', () => {
    expect(salesDocumentKind('SELECT D2_DOC AS pedido, X.preco AS preco_unit FROM x')).toBe(
      'invoice'
    )
    expect(salesDocumentKind('SELECT C5_NUM AS pedido, C6_VALOR AS valor FROM x')).toBe('order')
  })

  it('nenhuma coluna diz: null', () => {
    expect(salesDocumentKind('SELECT a AS pedido, b AS preco_unit FROM x')).toBeNull()
    expect(salesDocumentKind('SELECT 1')).toBeNull()
  })

  it('nas referências do contrato SALES: duas de nota e a de pedidos', () => {
    const kinds = QUERY_CONTRACTS.SALES.referenceSql.map((r) => salesDocumentKind(r.sql))
    expect(kinds).toEqual(['invoice', 'invoice', 'order'])
  })
})
