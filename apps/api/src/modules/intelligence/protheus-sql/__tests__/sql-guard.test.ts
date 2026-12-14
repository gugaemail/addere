import { describe, it, expect } from 'vitest'
import { validateSql, stripStringLiterals } from '../sql-guard'
import { QUERY_CONTRACTS } from '../contracts'
import { substitutePlaceholders } from '../placeholders'

const SALES = QUERY_CONTRACTS.SALES
const CUSTOMERS = QUERY_CONTRACTS.CUSTOMERS
const STOCK = QUERY_CONTRACTS.STOCK

const okSales = `SELECT D2_DOC AS pedido, D2_EMISSAO AS data, D2_CLIENTE AS cliente_cod
FROM SD2010 WHERE D_E_L_E_T_=' ' AND D2_FILIAL IN ({{FILIAL}})
AND D2_EMISSAO BETWEEN {{DATA_INI}} AND {{DATA_FIM}}`

const codes = (sql: string, contract = SALES, scope: 'ALL' | 'PER_SELLER' = 'ALL') =>
  validateSql(sql, contract, scope).map((v) => v.code)

describe('sql-guard', () => {
  it('aprova o SQL de referência de vendas', () => {
    expect(codes(okSales)).toEqual([])
  })

  it('rejeita consulta vazia', () => {
    expect(codes('')).toContain('empty')
  })

  it('rejeita ponto e vírgula', () => {
    expect(codes(okSales + ';')).toContain('semicolon')
  })

  it('rejeita comentário de linha', () => {
    expect(codes(okSales + ' -- oi')).toContain('line_comment')
  })

  it('rejeita comentário de bloco', () => {
    expect(codes('/* x */ ' + okSales)).toContain('block_comment')
  })

  it('rejeita statement que não começa com SELECT/WITH', () => {
    expect(codes('DELETE FROM SD2010')).toContain('not_select')
  })

  it.each([
    'INSERT',
    'UPDATE',
    'DELETE',
    'MERGE',
    'CREATE',
    'ALTER',
    'DROP',
    'TRUNCATE',
    'GRANT',
    'REVOKE',
    'EXEC',
    'EXECUTE',
    'WAITFOR',
    'BULK',
  ])('rejeita keyword proibida %s', (kw) => {
    expect(codes(`${okSales} ${kw} x`).join(',')).toContain('forbidden')
  })

  it('rejeita SELECT ... INTO', () => {
    expect(codes(okSales.replace('FROM', 'INTO tmp FROM'))).toContain('forbidden_into')
  })

  it('rejeita sp_executesql e procedures xp_/sp_', () => {
    expect(codes(`${okSales} AND sp_executesql('x')=1`).join(',')).toContain('forbidden')
    expect(codes(`${okSales} AND xp_cmdshell('dir')=1`)).toContain('forbidden_system_proc')
    expect(codes(`${okSales} AND sp_who()=1`)).toContain('forbidden_system_proc')
  })

  it('rejeita OPENROWSET/OPENQUERY/OPENDATASOURCE', () => {
    for (const fn of ['OPENROWSET', 'OPENQUERY', 'OPENDATASOURCE']) {
      expect(codes(`${okSales} AND ${fn}(1)=1`).join(',')).toContain('forbidden')
    }
  })

  it('rejeita schemas de sistema', () => {
    expect(codes(okSales.replace('SD2010', 'sys.objects'))).toContain('forbidden_system_schema')
    expect(codes(okSales.replace('SD2010', 'INFORMATION_SCHEMA.TABLES'))).toContain(
      'forbidden_system_schema'
    )
  })

  it('rejeita FOR XML/JSON', () => {
    expect(codes(`${okSales} FOR XML AUTO`)).toContain('forbidden_for_clause')
    expect(codes(`${okSales} FOR JSON PATH`)).toContain('forbidden_for_clause')
  })

  it('não confunde a coluna D_E_L_E_T_ com DELETE', () => {
    expect(codes(okSales)).not.toContain('forbidden_delete')
  })

  it('ignora keywords dentro de literais de string', () => {
    const sql = okSales.replace("' '", "'NAO DELETE ISSO'")
    expect(codes(sql)).not.toContain('forbidden_delete')
  })

  it('stripStringLiterals preserva estrutura e remove conteúdo', () => {
    expect(stripStringLiterals("SELECT 'a''b' AS x")).toBe("SELECT '' AS x")
  })

  // ─── CTE (decisão D6) ───
  it('aceita CTE com SELECT final', () => {
    const cte = `WITH vendas AS (${okSales}) SELECT * FROM vendas`
    expect(codes(cte)).toEqual([])
  })

  it('aceita duas CTEs encadeadas', () => {
    const cte = `WITH a AS (${okSales}), b AS (SELECT * FROM a) SELECT * FROM b`
    expect(codes(cte)).toEqual([])
  })

  it('rejeita CTE com DML no corpo', () => {
    const cte = `WITH a AS (${okSales}) UPDATE SD2010 SET D2_DOC='1'`
    expect(codes(cte).join(',')).toContain('forbidden_update')
  })

  // ─── Placeholders × contrato/escopo ───
  it('rejeita placeholder desconhecido', () => {
    expect(codes(okSales + ' AND x = {{FOO}}')).toContain('unknown_placeholder')
  })

  it('rejeita placeholder obrigatório ausente', () => {
    expect(codes('SELECT 1 AS pedido FROM SD2010')).toContain('missing_placeholder')
  })

  it('rejeita {{VENDEDOR}} em escopo ALL', () => {
    expect(codes(okSales + ' AND F2_VEND1 = {{VENDEDOR}}', SALES, 'ALL')).toContain(
      'vendor_in_all_scope'
    )
  })

  it('exige {{VENDEDOR}} em escopo PER_SELLER', () => {
    expect(codes(okSales, SALES, 'PER_SELLER')).toContain('missing_vendor_in_per_seller')
  })

  it('rejeita placeholder não permitido no contrato (PRODUTO em CUSTOMERS)', () => {
    const sql = `SELECT A1_COD AS cliente_cod FROM SA1010 WHERE A1_FILIAL IN ({{FILIAL}}) AND B = {{PRODUTO}}`
    expect(codes(sql, CUSTOMERS)).toContain('placeholder_not_allowed')
  })

  it('valida os SQLs de referência de todos os contratos', () => {
    for (const contract of Object.values(QUERY_CONTRACTS)) {
      for (const ref of contract.referenceSql) {
        expect(validateSql(ref.sql, contract, 'ALL')).toEqual([])
      }
    }
  })

  it('a referência incremental vem primeiro — é a que abre no editor vazio', () => {
    for (const name of ['CUSTOMERS', 'SALES', 'OPEN_TITLES', 'PRODUCTS'] as const) {
      expect(QUERY_CONTRACTS[name].referenceSql[0].sql, name).toContain('{{DESDE}}')
    }
  })

  it('títulos: as duas referências usam a chave completa (E1_NUM sozinho junta parcelas)', () => {
    for (const ref of QUERY_CONTRACTS.OPEN_TITLES.referenceSql) {
      expect(ref.sql, ref.label).toContain(
        'E1_FILIAL+E1_PREFIXO+E1_NUM+E1_PARCELA+E1_TIPO AS titulo'
      )
    }
  })

  it('referências paginadas terminam em ORDER BY R_E_C_N_O_ (paginação estável)', () => {
    for (const name of ['CUSTOMERS', 'SALES', 'OPEN_TITLES', 'PRODUCTS'] as const) {
      for (const ref of QUERY_CONTRACTS[name].referenceSql) {
        expect(ref.sql.trim(), ref.label).toMatch(/ORDER BY (\w+\.)?R_E_C_N_O_$/)
      }
    }
  })

  it('vendas: SF4 por EXISTS e SB1 por OUTER APPLY — JOIN multiplicava o item', () => {
    // TES excluída e reincluída N vezes (ou cadastro exclusivo por filial) num
    // JOIN repete o mesmo item N vezes, idêntico em todas as colunas
    for (const ref of QUERY_CONTRACTS.SALES.referenceSql) {
      expect(ref.sql, ref.label).not.toMatch(/JOIN SF4|JOIN SB1/)
      if (ref.sql.includes('SF4010')) expect(ref.sql, ref.label).toContain("F4.D_E_L_E_T_=' '")
      expect(codes(ref.sql, QUERY_CONTRACTS.SALES), ref.label).toEqual([])
    }
  })

  it('vendas: as três referências trazem o preço unitário (plano 050)', () => {
    const units = QUERY_CONTRACTS.SALES.referenceSql.map(
      (ref) => /(\w+) AS preco_unit/.exec(ref.sql)?.[1]
    )
    expect(units).toEqual(['D2_PRCVEN', 'D2_PRCVEN', 'C6_PRCVEN'])
  })

  it('clientes: as referências aceitam a filial em branco (SA1 compartilhada)', () => {
    // Cadastro compartilhado no Protheus grava A1_FILIAL em branco; só com
    // {{FILIAL}} a prévia voltava sem nenhuma linha (Rava, 28/10/2026)
    for (const ref of QUERY_CONTRACTS.CUSTOMERS.referenceSql) {
      expect(ref.sql, ref.label).toContain("A1_FILIAL IN ({{FILIAL}}, ' ')")
      const { sql, errors } = substitutePlaceholders(ref.sql, {
        branches: ['01'],
        desde: '1900-01-01T00:00:00.000',
        incremental: 0,
      })
      expect(errors, ref.label).toEqual([])
      expect(sql, ref.label).toContain("A1_FILIAL IN ('01', ' ')")
    }
  })

  it('STOCK exige {{PRODUTO}}', () => {
    expect(codes('SELECT B2_COD AS produto_cod, B2_QATU AS saldo FROM SB2010', STOCK)).toContain(
      'missing_placeholder'
    )
  })
})

// Consulta estruturalmente igual à real enviada pelo consultor (20/08/2026):
// UNION de tabelas por empresa, hints WITH (NOLOCK), CASE WHEN + SUBSTRING,
// aliases numéricos entre aspas simples e colunas D_E_L_E_T_.
const consultantStyleSales = `SELECT D2_FILIAL, D2_COD, C6_DESCRI, A1_EST, D2_UM,
  SUM(CASE WHEN SUBSTRING(F2_EMISSAO,1,6) = '202601' THEN (D2_QUANT-D2_QTDEDEV) ELSE 0 END) AS '202601'
FROM SD2010 SD2 WITH (NOLOCK)
INNER JOIN SF2010 SF2 WITH (NOLOCK) ON D2_FILIAL = F2_FILIAL AND D2_DOC = F2_DOC AND D2_SERIE = F2_SERIE
INNER JOIN SA1010 SA1 WITH (NOLOCK) ON F2_CLIENTE + F2_LOJA = A1_COD + A1_LOJA
INNER JOIN SC6010 SC6 WITH (NOLOCK) ON D2_FILIAL = C6_FILIAL AND D2_DOC = C6_NOTA AND D2_SERIE = C6_SERIE
  AND D2_COD = C6_PRODUTO AND D2_ITEMPV = C6_ITEM
WHERE SUBSTRING(SD2.D2_CF,1,2) IN ('51','61','59','69') AND SD2.D2_CF NOT IN ('5910','6910')
  AND SD2.D2_EMISSAO BETWEEN {{DATA_INI}} AND {{DATA_FIM}}
  AND D2_FILIAL IN ({{FILIAL}})
  AND SF2.D_E_L_E_T_ = '' AND SA1.D_E_L_E_T_ = '' AND SD2.D_E_L_E_T_ = '' AND SC6.D_E_L_E_T_ = ''
GROUP BY D2_FILIAL, D2_COD, C6_DESCRI, A1_EST, D2_UM
UNION
SELECT '9901', D2_COD, C6_DESCRI, A1_EST, D2_UM,
  SUM(CASE WHEN SUBSTRING(F2_EMISSAO,1,6) = '202601' THEN (D2_QUANT-D2_QTDEDEV) ELSE 0 END) AS '202601'
FROM SD2990 SD2 WITH (NOLOCK)
INNER JOIN SF2990 SF2 WITH (NOLOCK) ON D2_FILIAL = F2_FILIAL AND D2_DOC = F2_DOC AND D2_SERIE = F2_SERIE
INNER JOIN SA1010 SA1 WITH (NOLOCK) ON F2_CLIENTE + F2_LOJA = A1_COD + A1_LOJA
WHERE SD2.D2_EMISSAO BETWEEN {{DATA_INI}} AND {{DATA_FIM}}
  AND SF2.D_E_L_E_T_ = '' AND SA1.D_E_L_E_T_ = '' AND SD2.D_E_L_E_T_ = ''
GROUP BY D2_COD, C6_DESCRI, A1_EST, D2_UM`

describe('sql-guard × consulta real do consultor', () => {
  it('aprova UNION com WITH (NOLOCK), CASE WHEN e aliases numéricos', () => {
    expect(codes(consultantStyleSales)).toEqual([])
  })

  it('continua barrando keyword proibida dentro da mesma estrutura', () => {
    expect(codes(consultantStyleSales + ' UNION SELECT 1 INTO X')).toContain('forbidden_into')
  })
})
