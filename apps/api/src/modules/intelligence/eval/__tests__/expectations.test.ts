import { describe, it, expect } from 'vitest'
import type { CustomerFacts } from '../../agent/facts'
import {
  briefingExpectationViolations,
  evalApproved,
  mentionsProduct,
  situationFor,
} from '../expectations'

const facts = (over: Partial<CustomerFacts> = {}): CustomerFacts => ({
  pseudonym: 'C1',
  status: 'LATE',
  confidence: 'HIGH',
  cycleDays: 28,
  daysSinceLastPurchase: 41,
  orders12m: 10,
  avgTicket: '1500.00',
  trendPct: null,
  usualMix: [],
  cutMix: [{ productCode: 'PA0002', productDesc: 'Açúcar refinado' }],
  openTitles: { count: 1, totalBalance: '900.00', maxDaysOverdue: 35 },
  reasons: [],
  city: null,
  ...over,
})

const output = (over: Partial<Record<string, string>> = {}) => ({
  whatHappened: 'C1 parou de levar Açúcar refinado.',
  whyItMatters: 'Era item fixo.',
  whatToDo: 'Pergunte pelo açúcar refinado.',
  confidence: 'Alta: 10 pedidos no ano.',
  ...over,
})

describe('briefingExpectationViolations (plano 012)', () => {
  it('caso bom passa', () => {
    expect(
      briefingExpectationViolations(output(), facts(), { status: 'LATE', hasCutMix: true })
    ).toEqual([])
  })

  it('bloqueado sem falar da pendência reprova', () => {
    const v = briefingExpectationViolations(
      output({ whatToDo: 'Faça uma visita de relacionamento.' }),
      facts({ status: 'BLOCKED' }),
      { status: 'BLOCKED', hasCutMix: false }
    )
    expect(v).toEqual(['bloqueado sem orientação de resolver a pendência'])
  })

  it('bloqueado que manda resolver o título passa', () => {
    const v = briefingExpectationViolations(
      output({ whatToDo: 'Resolva o título vencido com o financeiro antes de entrar.' }),
      facts({ status: 'BLOCKED' }),
      { status: 'BLOCKED', hasCutMix: false }
    )
    expect(v).toEqual([])
  })

  it('mix cortado não citado reprova; citar o código também vale', () => {
    expect(
      briefingExpectationViolations(
        output({ whatHappened: 'Compra caiu.', whatToDo: 'Visite.' }),
        facts(),
        { status: 'LATE', hasCutMix: true }
      )
    ).toEqual(['mix cortado não citado'])
    expect(
      briefingExpectationViolations(
        output({ whatHappened: 'Saiu o PA0002.', whatToDo: 'Visite.' }),
        facts(),
        { status: 'LATE', hasCutMix: true }
      )
    ).toEqual([])
  })

  it('mix cortado citado pelo nome passa — o cadastro do Protheus não precisa vir letra por letra', () => {
    // Textos do teste do Haiku 5.5 de 02/12, que a comparação exata reprovava
    const sacos = facts({
      cutMix: [
        { productCode: 'PA0101', productDesc: 'SACO P/ LIXO 100L  75X105CM PRETO PCT C/ 100' },
        { productCode: 'PA0102', productDesc: 'SACO P/ LIXO 60L 60X70CM AZUL PCT C/ 100' },
      ],
    })
    expect(
      briefingExpectationViolations(
        output({
          whatHappened: 'C1 reduziu o mix.',
          whatToDo:
            'Pergunte se houve troca de fornecedor ou queda de demanda nos sacos 100L preto e 60L azul.',
        }),
        sacos,
        { status: 'ON_CYCLE', hasCutMix: true }
      )
    ).toEqual([])
    const saco40 = facts({
      cutMix: [
        { productCode: 'PA0040', productDesc: 'SACO P/ LIXO 40L  45CMX52CM PRETO LEVE PCT C/ 100' },
      ],
    })
    expect(
      briefingExpectationViolations(
        output({
          whatHappened:
            'C1 está em ciclo normal, mas deixou de levar SACO P/ LIXO 40L 45CMX52CM PRETO LEVE PCT C/ 100.',
          whatToDo: 'Ofereça de volta esse item.',
        }),
        saco40,
        { status: 'ON_CYCLE', hasCutMix: true }
      )
    ).toEqual([])
  })
})

describe('mentionsProduct', () => {
  const saco40 = {
    productCode: 'PA0040',
    productDesc: 'SACO P/ LIXO 40L 45CMX52CM PRETO PCT C/ 100',
  }

  it('código, descrição inteira ou nome + medida', () => {
    expect(mentionsProduct('Saiu o PA0040.', saco40)).toBe(true)
    expect(mentionsProduct('parou o saco p/lixo 40l 45cmx52cm preto pct c/100', saco40)).toBe(true)
    expect(mentionsProduct('Pergunte pelos sacos de 40 L.', saco40)).toBe(true)
  })

  it('o irmão de linha não conta: outra medida, só o substantivo ou só a medida', () => {
    expect(mentionsProduct('Ofereça o saco de lixo 100L azul.', saco40)).toBe(false)
    expect(mentionsProduct('Pergunte pelos sacos de lixo.', saco40)).toBe(false)
    expect(mentionsProduct('Parou o 40L.', saco40)).toBe(false)
    // "100" é a quantidade do pacote, não a medida do produto
    expect(mentionsProduct('Levava 100 sacos por mês.', saco40)).toBe(false)
  })

  it('medida composta escrita solta e acento não atrapalham', () => {
    const fita = { productCode: 'PA0004', productDesc: 'FITA ADESIVA TRANSP 10CMX20CM C/50' }
    expect(mentionsProduct('Ofereça a fita de 10 cm x 20 cm.', fita)).toBe(true)
    expect(mentionsProduct('Ofereça a fita de 10 cm x 30 cm.', fita)).toBe(false)
    const acucar = { productCode: 'PA0002', productDesc: 'Açúcar refinado' }
    expect(mentionsProduct('Pergunte pelo acucar refinado.', acucar)).toBe(true)
  })

  it('sem medida na descrição: substantivo + outra palavra dela', () => {
    const detergente = { productCode: 'PA0200', productDesc: 'DETERGENTE NEUTRO CITRUS' }
    expect(mentionsProduct('Ofereça o detergente citrus.', detergente)).toBe(true)
    expect(mentionsProduct('Ofereça detergente.', detergente)).toBe(false)
    expect(
      mentionsProduct('Ofereça detergente.', { productCode: 'PA0201', productDesc: null })
    ).toBe(false)
  })
})

describe('briefingExpectationViolations — cliente novo', () => {
  it('novo com confiança alta reprova; "baixa" passa', () => {
    const newFacts = facts({ status: 'NEW', cutMix: [] })
    expect(
      briefingExpectationViolations(output(), newFacts, { status: 'NEW', hasCutMix: false })
    ).toEqual(['confiança alta para cliente novo'])
    expect(
      briefingExpectationViolations(output({ confidence: 'Baixa: 2 pedidos.' }), newFacts, {
        status: 'NEW',
        hasCutMix: false,
      })
    ).toEqual([])
  })
})

describe('situationFor', () => {
  it('situação coerente com o status', () => {
    expect(situationFor('INACTIVE', 0)).toBe('REACTIVATE')
    expect(situationFor('LATE', 0)).toBe('WENT_QUIET')
    expect(situationFor('ON_CYCLE', 0)).toBe('STALLED_PROPOSAL')
  })
})

describe('evalApproved', () => {
  const base = {
    total: 10,
    passedFirst: 10,
    passedRetry: 0,
    failed: 0,
    skipped: 0,
    blockedFailed: 0,
  }

  it('tudo de primeira aprova', () => {
    expect(evalApproved(base)).toBe(true)
  })

  it('uma falha em BLOCKED reprova, mesmo com o resto perfeito', () => {
    expect(evalApproved({ ...base, passedFirst: 9, failed: 1, blockedFailed: 1 })).toBe(false)
  })

  it('menos de 90 % de primeira reprova', () => {
    expect(evalApproved({ ...base, passedFirst: 8, passedRetry: 2 })).toBe(false)
    expect(evalApproved({ ...base, passedFirst: 9, passedRetry: 1 })).toBe(true)
  })

  it('tudo SKIPPED não aprova — não testou nada', () => {
    expect(evalApproved({ ...base, passedFirst: 0, skipped: 10 })).toBe(false)
  })
})
