// O que cada caso congelado do eval espera da resposta, além do self-check
// (plano 012) — puro. O `expected` era gravado no freeze e nunca lido: o caso
// BLOCKED passava desde que não citasse número errado, mesmo sem dizer uma
// palavra sobre a pendência.
import type { CustomerFacts } from '../agent/facts'
import type { BriefingOutput } from '../agent/prompts/briefing'
import type { MessageFacts } from '../agent/facts'

export type EvalKind = 'briefing' | 'message'

export interface EvalExpected {
  /** Ausente nos casos congelados antes do plano 012 — eram todos briefing */
  kind?: EvalKind
  status: string
  hasCutMix: boolean
  situation?: MessageFacts['situation']
}

const PENDENCY = /pend[êe]ncia|t[íi]tulo|financeir|cadastro|limite|cobran[çc]a|d[ée]bito/i
const HIGH_CONFIDENCE = /(?<![\p{L}])alta(?![\p{L}])/iu
// Medida colada no número ("40L", "45CMX52CM", "500ML"): é o que separa o produto
// do irmão de linha — "saco de lixo 40L" e "saco de lixo 100L"
const MEASURE_TOKEN = /^(?=.*\d)(?=.*\p{L})[\p{L}\d]+$/u
const ALPHA_TOKEN = /^\p{L}{3,}$/u

const UNIT = '(?:kg|gr|g|ml|lt|l|un|cx|pct|pc|mm|cm|mts|mt|m)'

/**
 * Minúsculas, sem acento, só letras e dígitos separados por um espaço — e a
 * medida escrita solta volta a ser uma palavra só, como no cadastro:
 * "10 cm x 20 cm" → "10cmx20cm", "40 L" → "40l" ("2 sacos" fica como está).
 */
function normalizeWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(new RegExp(`(\\d) (${UNIT})(?= |$)`, 'g'), '$1$2')
    .replace(/([a-z\d]) x (?=\d)/g, '$1x')
    .split(' ')
    .filter(Boolean)
}

/**
 * O texto nomeia o produto? Vale o código, a descrição inteira ou o nome dele:
 * o substantivo (1ª palavra da descrição) mais uma medida dela — ou, sem
 * medida na descrição, mais outra palavra dela.
 *
 * A comparação era a descrição do Protheus letra por letra, e reprovava texto
 * que citava o produto: no teste do Haiku de 02/12, "deixou de levar SACO P/
 * LIXO 40L 45CMX52CM PRETO LEVE PCT C/ 100" (o cadastro tem espaço a mais ou
 * palavra a menos) e "os sacos 100L preto e 60L azul" contavam como não citado.
 */
export function mentionsProduct(
  text: string,
  product: { productCode: string; productDesc: string | null }
): boolean {
  const words = normalizeWords(text)
  const padded = ` ${words.join(' ')} `
  const hasPhrase = (phrase: string[]) =>
    phrase.length > 0 && padded.includes(` ${phrase.join(' ')} `)
  const hasPrefix = (token: string) => words.some((w) => w.startsWith(token))

  if (hasPhrase(normalizeWords(product.productCode))) return true
  if (!product.productDesc) return false
  const desc = normalizeWords(product.productDesc)
  if (hasPhrase(desc)) return true

  const noun = desc.find((t) => ALPHA_TOKEN.test(t))
  if (!noun || !hasPrefix(noun)) return false
  const measures = desc.filter((t) => MEASURE_TOKEN.test(t))
  if (measures.length > 0) return measures.some((m) => words.includes(m))
  return desc.some((t) => t !== noun && ALPHA_TOKEN.test(t) && hasPrefix(t))
}

/** Violações de expectativa do briefing — vazio = passou. */
export function briefingExpectationViolations(
  output: BriefingOutput,
  facts: CustomerFacts,
  expected: EvalExpected
): string[] {
  const violations: string[] = []
  if (expected.status === 'BLOCKED' && !PENDENCY.test(output.whatToDo)) {
    violations.push('bloqueado sem orientação de resolver a pendência')
  }
  if (expected.hasCutMix) {
    const action = `${output.whatHappened}\n${output.whatToDo}`
    if (!facts.cutMix.some((p) => mentionsProduct(action, p))) {
      violations.push('mix cortado não citado')
    }
  }
  if (expected.status === 'NEW' && HIGH_CONFIDENCE.test(output.confidence)) {
    violations.push('confiança alta para cliente novo')
  }
  return violations
}

/** Situação da mensagem por status — a que faz sentido para o caso congelado. */
export function situationFor(status: string, index: number): MessageFacts['situation'] {
  if (status === 'INACTIVE') return 'REACTIVATE'
  if (status === 'LATE' || status === 'AT_RISK') return 'WENT_QUIET'
  const rotation: MessageFacts['situation'][] = ['STALLED_PROPOSAL', 'WENT_QUIET', 'REACTIVATE']
  return rotation[index % rotation.length]
}

export interface EvalSummaryCounts {
  total: number
  passedFirst: number
  passedRetry: number
  failed: number
  skipped: number
  blockedFailed: number
}

/** Piso de aprovação na 1ª tentativa — regeneração custa o dobro em produção. */
export const FIRST_ATTEMPT_MIN_PCT = 90

/**
 * Critério de aprovação (docs/intelligence/README.md): zero falha em caso
 * BLOCKED e ≥ 90 % de aprovação de primeira entre os casos que rodaram.
 * Tudo SKIPPED não aprova — não testou nada.
 */
export function evalApproved(summary: EvalSummaryCounts): boolean {
  const ran = summary.total - summary.skipped
  if (ran === 0) return false
  return summary.blockedFailed === 0 && (summary.passedFirst / ran) * 100 >= FIRST_ATTEMPT_MIN_PCT
}
