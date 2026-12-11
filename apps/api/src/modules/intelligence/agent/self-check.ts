// Self-check determinístico da resposta do LLM (E6, doc §5.2) — puro (a única
// leitura de fora é a flag dos inteiros exatos, do plano 043).
// Falhou → regenera 1×; falhou de novo → entrega só-motor (sem texto).
import { env } from '../../../lib/env'

/** Prefixo do rodapé de frescor — o prompt exige, o self-check desconta. */
export const FRESHNESS_PREFIX = 'Dados sincronizados: '

/** Rodapé exatamente como o prompt do Hoje pede ao modelo (fonte única). */
export function freshnessLine(lastSyncAt: string | null): string {
  return `${FRESHNESS_PREFIX}${lastSyncAt ?? 'sem sincronização ainda'}`
}

export interface SelfCheckCustomer {
  pseudonym: string // C1, C2…
  status: string // CustomerStatus
  /**
   * Números DESTE cliente. Quando informado, frase que cita só ele precisa
   * casar com eles (ou com os globais) — o número certo no cliente errado
   * passava, porque os números eram um saco único sem dono.
   */
  numbers?: number[]
}

export interface SelfCheckProduct {
  productCode: string
  productDesc: string | null
}

export interface SelfCheckFacts {
  customers: SelfCheckCustomer[]
  /** Números globais dos fatos (meta, contagens, totais) — e, sem `numbers` por cliente, todos */
  numbers: number[]
  /** Linha de frescor obrigatória no fim (null = não exigir) */
  freshnessLine: string | null
  /**
   * Produtos dos fatos (mix, cortado, cross-sell). Quando informado, código com
   * cara de código de produto fora da lista reprova, e código/descrição
   * conhecidos saem da varredura de números ("Café 500g" não cobra o 500).
   */
  products?: SelfCheckProduct[]
}

export interface SelfCheckResult {
  ok: boolean
  violations: string[]
}

/**
 * Regex de palavras com fronteira que entende acento. O `\\b` do JavaScript só
 * conhece [A-Za-z0-9_]: "promoções" não fecha a palavra depois do "ç", e o
 * termo escapava da regra.
 */
function words(pattern: string, flags = 'iu'): RegExp {
  return new RegExp(`(?<![\\p{L}\\d_])(?:${pattern})(?![\\p{L}\\d_])`, flags)
}

// Ação de venda — bloqueado nunca recebe. Cada termo tem caso no corpus
// (__tests__/self-check.corpus.test.ts): o que reprova e o que precisa passar.
const SALE_ACTION_TERMS = words(
  [
    'vend[aeo]\\p{L}*',
    'ofere[çc]\\p{L}*',
    'prop[oô]\\p{L}*',
    'fech[aeo]\\p{L}*',
    'tirar pedido',
    'novo pedido',
    'rep[oô]r',
    'repon\\p{L}*',
    'reposi[çc][aã]o',
    'lan[çc]amentos?',
    'promo[çc]\\p{L}*',
    'novidades?',
    'montar (?:o |um )?pedido',
    'fazer (?:o |um )?pedido',
  ].join('|')
)
const SALE_ACTION_ALL = new RegExp(SALE_ACTION_TERMS.source, 'giu')

// Negação no mesmo trecho da frase desarma o termo: "Não ofereça nada", "sem
// oferecer produto", "não dá pra avançar em vendas" é o modelo fazendo o certo
// com o bloqueado — no eval de 14/10 era o único motivo das reprovações dele.
// "Não deixe de oferecer" é ordem de venda: dupla negação não desarma.
// Verbo de bloqueio conta como negação: "o bloqueio trava qualquer novo pedido",
// "isso impede venda nova" descrevem a regra, não mandam vender (eval de 14/10).
const NEGATION = words(
  [
    'n[ãa]o',
    'nunca',
    'nem',
    'sem',
    'nada de',
    'nenhum\\p{L}*',
    'evit\\p{L}*',
    'antes de',
    'at[ée] (?:resolver|regularizar|quitar)',
    'trav\\p{L}*',
    'imped\\p{L}*',
    'impossibilit\\p{L}*',
    'bloquei\\p{L}*',
    'suspend\\p{L}*',
    'suspens\\p{L}*',
  ].join('|')
)
const DOUBLE_NEGATION = words('n[ãa]o (?:deix\\p{L}* de|esque[çc]\\p{L}* de|perca)')
const CLAUSE_BREAKS = ['.', ',', ';', ':', '!', '?', '\n', '/', '—', '–']

/** O trecho da frase antes de `index`, desde a última pausa (vírgula, ponto…). */
function clauseBefore(text: string, index: number): string {
  const before = text.slice(0, index)
  const breakAt = Math.max(...CLAUSE_BREAKS.map((c) => before.lastIndexOf(c)))
  return before.slice(breakAt + 1)
}

/** Ação de venda afirmativa no texto — ignora a que está sob negação no mesmo trecho. */
export function hasSaleAction(text: string): boolean {
  for (const match of text.matchAll(SALE_ACTION_ALL)) {
    const clause = clauseBefore(text, match.index)
    if (NEGATION.test(clause) && !DOUBLE_NEGATION.test(clause)) continue
    return true
  }
  return false
}
// Certeza de ciclo — cliente novo nunca recebe (histórico curto)
const CYCLE_CLAIM_TERMS = [
  'compra a cada \\d+ dias',
  'ciclo de \\d+ dias',
  'costuma comprar',
  'sempre compra',
  'todo m[eê]s',
  'toda semana',
  'rep[oõ]e a cada',
].join('|')
const CYCLE_CLAIM_ALL = words(CYCLE_CLAIM_TERMS, 'giu')
// Pergunta não afirma ciclo: "pergunte o que ele costuma comprar" manda descobrir.
// No teste do Haiku 5.5 de 02/12 era o motivo das 3 reprovações de cliente novo.
// Só imperativo/infinitivo — "os dados confirmam que compra todo mês" é afirmação
const ASKING = words(
  [
    'pergunt(?:e|ar|a)',
    'confirm(?:e|ar)',
    'descubr(?:a|ir)',
    'descobrir',
    'verifi(?:que|car)',
    'investig(?:ue|ar)',
    'o que',
    'qua(?:l|is)',
    'com que frequ[êe]ncia',
  ].join('|')
)
// "Não dá para afirmar que compra todo mês" é o modelo fazendo o certo
const CYCLE_NEGATION = words(['n[ãa]o', 'nunca', 'nem', 'sem', 'nenhum\\p{L}*'].join('|'))

/** Afirmação de ciclo no texto — ignora a que está numa pergunta ou sob negação no mesmo trecho. */
export function hasCycleClaim(text: string): boolean {
  for (const match of text.matchAll(CYCLE_CLAIM_ALL)) {
    const clause = clauseBefore(text, match.index)
    if (ASKING.test(clause)) continue
    if (CYCLE_NEGATION.test(clause) && !DOUBLE_NEGATION.test(clause)) continue
    return true
  }
  return false
}
// Janela fixa do fato orders12m ("nos últimos 12 meses"). "Há 12 meses" continua
// cobrado: aí o 12 é uma afirmação sobre o cliente, não o nome do fato.
const WINDOW_PHRASE = words(
  '(?:n[oa]s|em|d[oa]s|ness[ea]s|nest[ea]s|[uú]ltimos)\\s+(?:[uú]ltimos\\s+)?12\\s+meses',
  'giu'
)
// Pseudônimo em caixa baixa ("c1") escapa da reidratação e chega cru na tela
const MALFORMED_PSEUDONYM = /\bc\d+\b/g

// Números por extenso que o modelo usa no lugar do algarismo ("três clientes").
// "um/uma" ficam de fora (artigo); "cem/mil" também ("2 mil" = 2000, não 2 e
// 1000). Só conta quando a palavra seguinte é minúscula: "Três Corações",
// "Sete Lagoas" e "Dois Vizinhos" são cidade, não número.
const NUMBER_WORDS: Record<string, number> = {
  dois: 2, duas: 2, três: 3, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8,
  nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15,
  dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30,
  quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
}
const NUMBER_WORD_PATTERN = new RegExp(
  `(?<![\\p{L}\\d_])(${Object.keys(NUMBER_WORDS)
    .flatMap((w) => [w, w[0].toUpperCase() + w.slice(1)])
    .join('|')})(?=\\s+\\p{Ll})`,
  'gu'
)

// Token com cara de código de produto (Protheus: "PA0001", "MP-00123"): letra e
// pelo menos 3 dígitos, 5+ caracteres. Unidade ("500ML", "10KG") não é código.
const PRODUCT_CODE_LIKE = /\b(?=[A-Z0-9-]*[A-Z])(?=(?:[A-Z-]*\d){3})[A-Z0-9-]{5,}\b/g
const UNIT_LIKE = /^\d+(?:KG|G|GR|ML|L|LT|UN|CX|PC|PCT|M|MM|CM)$/
const PSEUDONYM_LIKE = /^C\d+$/
// Medida de produto: número com unidade ("500g", "18 mm") ou dimensões
// separadas por "x" ("10CMX20CM", "280 x 300")
const UNIT = '(?:kg|gr|g|ml|lt|l|un|cx|pct|pc|mm|cm|mts|mt|m)'
const MEASURE_LIKE = new RegExp(
  `(?<![\\p{L}\\d])\\d+(?:[.,]\\d+)?\\s*${UNIT}?(?:\\s*x\\s*\\d+(?:[.,]\\d+)?\\s*${UNIT}?)+(?![\\p{L}\\d])` +
    `|(?<![\\p{L}\\d])\\d+(?:[.,]\\d+)?\\s*${UNIT}(?![\\p{L}\\d])`,
  'giu'
)

// Status do motor e segmentos RFM: rótulo interno, nunca vai para o cliente
const INTERNAL_LABELS = words(
  'ON_CYCLE|LATE|AT_RISK|INACTIVE|BLOCKED|NEW|CHAMPION|LOYAL|PROMISING|NEED_ATTENTION|HIBERNATING|LOST',
  'u'
)
const INTERNAL_TERMS = words(
  'rfm|pseud[oô]nimos?|tickets?|segmentos?|bloquead\\p{L}*|inadimpl\\p{L}*|vencid\\p{L}*|t[íi]tulos?'
)
// A mensagem é PARA o cliente: "Reparei que o C1 cortou…" vira "Reparei que o
// Padaria X cortou…" na tela dele (eval de 14/10). O nome só cabe na saudação.
const THIRD_PERSON_CUSTOMER = words(
  '(?:o|a|do|da|no|na|ao|à|pro|pra|pelo|pela|com o|com a)\\s+C\\d+'
)
export const MESSAGE_MAX_CHARS = 400
export const HOME_LINE_MAX_CHARS = 140

/** Número citado no texto e a folga do arredondamento que o próprio texto declara. */
interface CitedNumber {
  value: number
  /** "15 mil" cobre de 14.500 a 15.500; algarismo por extenso não tem folga própria */
  slack: number
}

// Valor abreviado ("R$ 15 mil", "R$ 2,5k", "1,2 milhão"): sem o multiplicador
// o 15 era cobrado como 15 e a frase da meta caía em só-motor
const NUMBER_PATTERN =
  /(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)(?:\s*(mil|k|milh[ãa]o|milh[õo]es)(?![\p{L}\d]))?/giu
const MULTIPLIERS: Record<string, number> = {
  mil: 1e3,
  k: 1e3,
  milhão: 1e6,
  milhao: 1e6,
  milhões: 1e6,
  milhoes: 1e6,
}

function citedNumbers(text: string): CitedNumber[] {
  const cited: CitedNumber[] = []
  // Remove pseudônimos para C12 não virar o número 12
  const clean = text.replace(/\bC\d+\b/g, ' ')
  for (const match of clean.matchAll(NUMBER_PATTERN)) {
    const raw = match[1]
    const normalized = raw.includes(',')
      ? raw.replace(/\./g, '').replace(',', '.')
      : raw.includes('.') && /\.\d{3}(?!\d)/.test(raw)
        ? raw.replace(/\./g, '')
        : raw
    const base = Number(normalized)
    if (!Number.isFinite(base)) continue
    const multiplier = match[2] ? MULTIPLIERS[match[2].toLowerCase()] : 1
    const decimals = normalized.split('.')[1]?.length ?? 0
    cited.push({
      value: base * multiplier,
      slack: multiplier > 1 ? (multiplier * 10 ** -decimals) / 2 : 0,
    })
  }
  for (const match of clean.matchAll(NUMBER_WORD_PATTERN)) {
    cited.push({ value: NUMBER_WORDS[match[1].toLowerCase()], slack: 0 })
  }
  return cited
}

/** Números do texto em formato BR ("1.234,56"), US ("1234.56"), inteiro, % ou "15 mil". */
export function extractNumbers(text: string): number[] {
  return citedNumbers(text).map((cited) => cited.value)
}

function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Inteiro abaixo de mil nos fatos é contagem, dia, posição ou percentual
 * redondo: citado sem "mil"/"k", tem de ser exato (plano 043). Dinheiro a
 * partir de mil, fato com casa decimal e valor abreviado seguem com a folga.
 */
const EXACT_INTEGER_BELOW = 1000

function numberMatches(cited: CitedNumber, facts: number[], strictIntegers: boolean): boolean {
  return facts.some((fact) => {
    if (
      strictIntegers &&
      cited.slack === 0 &&
      Number.isInteger(fact) &&
      Math.abs(fact) < EXACT_INTEGER_BELOW
    ) {
      return cited.value === fact
    }
    const tolerance = Math.max(1, Math.abs(fact) * 0.01, cited.slack) // arredondamento (§5.2)
    return Math.abs(cited.value - fact) <= tolerance
  })
}

function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?\n])\s+/)
}

function sentencesWith(text: string, pseudonym: string): string[] {
  return splitSentences(text).filter((sentence) =>
    new RegExp(`\\b${pseudonym}\\b`).test(sentence)
  )
}

export interface SelfCheckOptions {
  /** Inteiro abaixo de mil exato (plano 043); sem valor, vale a flag do ambiente */
  strictIntegers?: boolean
}

export function selfCheck(
  text: string,
  facts: SelfCheckFacts,
  opts: SelfCheckOptions = {}
): SelfCheckResult {
  const strictIntegers = opts.strictIntegers ?? env.INTEL_SELFCHECK_STRICT_INTEGERS === 'true'
  const violations: string[] = []
  const known = new Map(facts.customers.map((c) => [c.pseudonym, c]))

  // 1. Todo cliente citado existe nos fatos — e escrito do jeito que o app reidrata
  const cited = new Set(text.match(/\bC\d+\b/g) ?? [])
  for (const pseudonym of cited) {
    if (!known.has(pseudonym)) violations.push(`cliente inventado: ${pseudonym}`)
  }
  for (const malformed of new Set(text.match(MALFORMED_PSEUDONYM) ?? [])) {
    violations.push(`pseudônimo malformado: ${malformed}`)
  }

  // O rodapé de frescor sai da varredura SEMPRE, exigido ou não: "03:12"
  // viraria os números 3 e 12, e o skill manda terminar com ele. Foi isso
  // que deixou o Hoje em só-motor desde a v1 — o job passava freshnessLine
  // null enquanto o prompt exigia a linha, e "12" nunca estava nos fatos.
  let scannable = text
    .replace(new RegExp(`${FRESHNESS_PREFIX}[^\n]*`, 'g'), ' ')
    // A janela do orders12m faz parte do nome do fato: "10 pedidos nos últimos
    // 12 meses". O 12 não está nos números e derrubava o briefing de quem cita
    // a frequência — no eval de 14/10, 9 das 21 reprovações eram isso.
    .replace(WINDOW_PHRASE, ' ')

  // 2. Produtos: código desconhecido reprova; os conhecidos (e as descrições,
  // que trazem gramatura) saem da varredura de números
  if (facts.products) {
    const literals = facts.products
      .flatMap((p) => [p.productDesc?.trim() ?? '', p.productCode.trim()])
      .filter((literal) => literal.length > 0)
      .sort((a, b) => b.length - a.length) // descrição longa antes do código contido nela
    // O modelo reescreve a descrição ("PVC ESTICAVEL DOM. 280 X 300" vira "PVC
    // Esticável Dom. 280x300"): sem acento, sem caixa e com espaço opcional, a
    // descrição ainda é reconhecida. Medida trocada ("280x030") não casa e
    // continua cobrada — aí o modelo errou o produto.
    scannable = stripAccents(scannable)
    for (const literal of literals) {
      const pattern = escapeRegExp(stripAccents(literal)).replace(/\s+/g, '\\s*')
      scannable = scannable.replace(new RegExp(pattern, 'gi'), ' ')
    }
    // Só parte da descrição ("Fita 10CMX20CM" para "FITA ADESIVA 10CMX20CM
    // C/50"): a medida sobrava e caía como código inventado (Saúde, 29/10).
    // Ela sai quando todos os números dela estão na MESMA descrição — "280x030"
    // para "280 X 300" continua cobrado
    const descNumbers = facts.products.map((p) => extractNumbers(p.productDesc ?? ''))
    scannable = scannable.replace(MEASURE_LIKE, (measure) => {
      const values = extractNumbers(measure)
      return descNumbers.some((nums) => values.every((v) => nums.includes(v))) ? ' ' : measure
    })
    // O que sobrou com cara de código não está nos fatos
    for (const code of new Set(scannable.match(PRODUCT_CODE_LIKE) ?? [])) {
      if (UNIT_LIKE.test(code) || PSEUDONYM_LIKE.test(code)) continue
      violations.push(`produto fora dos fatos: ${code}`)
    }
  }

  // 3. Todo número citado existe nos fatos (tolerância de arredondamento)…
  const allNumbers = [...facts.numbers, ...facts.customers.flatMap((c) => c.numbers ?? [])]
  for (const cited of citedNumbers(scannable)) {
    if (!numberMatches(cited, allNumbers, strictIntegers)) {
      violations.push(`número fora dos fatos: ${cited.value}`)
    }
  }

  // …e, na frase que cita UM cliente só, pertence a ele ou aos globais
  for (const sentence of splitSentences(scannable)) {
    const inSentence = new Set(sentence.match(/\bC\d+\b/g) ?? [])
    if (inSentence.size !== 1) continue
    const customer = known.get([...inSentence][0])
    if (!customer?.numbers) continue
    const allowed = [...customer.numbers, ...facts.numbers]
    for (const cited of citedNumbers(sentence)) {
      if (
        numberMatches(cited, allNumbers, strictIntegers) &&
        !numberMatches(cited, allowed, strictIntegers)
      ) {
        violations.push(`número de outro cliente em ${customer.pseudonym}: ${cited.value}`)
      }
    }
  }

  // Com um cliente só nos fatos, "ele" é ele: a regra vale para o texto inteiro
  // (fecha o furo do pronome — "Ele está bloqueado. Ofereça a linha nova.")
  const single = facts.customers.length === 1
  const aboutCustomer = (pseudonym: string): string[] =>
    single ? [text] : sentencesWith(text, pseudonym)

  // 4. Bloqueado nunca recebe ação de venda
  for (const customer of facts.customers) {
    if (customer.status !== 'BLOCKED') continue
    for (const sentence of aboutCustomer(customer.pseudonym)) {
      if (hasSaleAction(sentence)) {
        violations.push(`ação de venda para bloqueado ${customer.pseudonym}`)
        break
      }
    }
  }

  // 5. Cliente novo nunca com certeza de ciclo
  for (const customer of facts.customers) {
    if (customer.status !== 'NEW') continue
    for (const sentence of aboutCustomer(customer.pseudonym)) {
      if (hasCycleClaim(sentence)) {
        violations.push(`certeza de ciclo para cliente novo ${customer.pseudonym}`)
        break
      }
    }
  }

  // 6. Rodapé de frescor presente
  if (facts.freshnessLine && !text.includes(facts.freshnessLine)) {
    violations.push('linha de frescor ausente')
  }

  return { ok: violations.length === 0, violations }
}

/**
 * Regras do texto que vai PARA O CLIENTE (mensagem de WhatsApp): tamanho,
 * pergunta no fim e nenhum rótulo interno (status, RFM, "ticket médio",
 * título vencido…). O vendedor pode editar antes de enviar, mas o rascunho
 * precisa sair pronto para mandar.
 */
export function customerFacingViolations(text: string): string[] {
  const violations: string[] = []
  const trimmed = text.trim()
  if (trimmed.length > MESSAGE_MAX_CHARS) {
    violations.push(`mensagem com mais de ${MESSAGE_MAX_CHARS} caracteres`)
  }
  // Pergunta numa das duas últimas frases: "Rolou algum problema? Me fala." é
  // um fecho normal de WhatsApp
  const lastTwo = trimmed.split(/(?<=[.!?])\s+/).slice(-2).join(' ')
  if (!lastTwo.includes('?')) {
    violations.push('mensagem sem pergunta no fim')
  }
  const thirdPerson = trimmed.match(THIRD_PERSON_CUSTOMER)
  if (thirdPerson) violations.push(`cliente em terceira pessoa: ${thirdPerson[0]}`)
  const label = trimmed.match(INTERNAL_LABELS)
  if (label) violations.push(`rótulo interno na mensagem: ${label[0]}`)
  const term = trimmed.match(INTERNAL_TERMS)
  if (term) violations.push(`termo interno na mensagem: ${term[0].toLowerCase()}`)
  return violations
}
