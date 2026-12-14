// Opções do app por empresa (plano 049; último preço no 050), gravadas em
// Company.appConfig.
//
// O JSON gravado é lido SEMPRE por resolveAppConfig, na API e no app: valor
// por valor, o que faltar ou vier inválido vale o padrão, que é o
// comportamento de antes da opção existir. Chave nova: acrescente ao tipo, ao
// padrão, ao resolveAppConfig e ao schema do PATCH da API, sempre opcional.

/** LIST: a lista em linha de sempre. SEARCH: folha com campo de busca */
export type PickerMode = 'LIST' | 'SEARCH'

export const PICKER_MODES: readonly PickerMode[] = ['LIST', 'SEARCH']

/** Janela de notas do último preço (plano 050), em dias */
export const LAST_PRICE_MAX_AGE_DAYS = { min: 30, max: 730, default: 365 } as const

export interface CompanyAppConfig {
  /** Seletores do formulário do pedido */
  pickers: {
    paymentTerms: PickerMode
    carrier: PickerMode
  }
  /** Último preço faturado por cliente e produto, das notas sincronizadas (plano 050) */
  lastPrice: {
    enabled: boolean
    /** Só notas emitidas nos últimos N dias */
    maxAgeDays: number
  }
}

/** Corpo do PATCH /companies/:id/app-config: cada grupo parcial; o que não vier fica como está */
export type CompanyAppConfigPatch = {
  [K in keyof CompanyAppConfig]?: Partial<CompanyAppConfig[K]>
}

export const DEFAULT_APP_CONFIG: CompanyAppConfig = {
  pickers: { paymentTerms: 'LIST', carrier: 'LIST' },
  lastPrice: { enabled: false, maxAgeDays: LAST_PRICE_MAX_AGE_DAYS.default },
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function pickerMode(value: unknown, fallback: PickerMode): PickerMode {
  return PICKER_MODES.includes(value as PickerMode) ? (value as PickerMode) : fallback
}

function maxAgeDays(value: unknown): number {
  const { min, max } = LAST_PRICE_MAX_AGE_DAYS
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : LAST_PRICE_MAX_AGE_DAYS.default
}

/** Lê o JSON gravado, valor por valor; o que faltar ou vier inválido vale o padrão. Nunca lança. */
export function resolveAppConfig(raw: unknown): CompanyAppConfig {
  const root = asRecord(raw)
  const pickers = asRecord(root.pickers)
  const lastPrice = asRecord(root.lastPrice)
  return {
    pickers: {
      paymentTerms: pickerMode(pickers.paymentTerms, DEFAULT_APP_CONFIG.pickers.paymentTerms),
      carrier: pickerMode(pickers.carrier, DEFAULT_APP_CONFIG.pickers.carrier),
    },
    lastPrice: {
      // Só liga com true explícito: qualquer outra coisa é o padrão (desligado)
      enabled: lastPrice.enabled === true,
      maxAgeDays: maxAgeDays(lastPrice.maxAgeDays),
    },
  }
}
