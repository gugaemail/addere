// Opções do app por empresa (plano 049), gravadas em Company.appConfig.
//
// O JSON gravado é lido SEMPRE por resolveAppConfig, na API e no app: valor
// por valor, o que faltar ou vier inválido vale o padrão, que é o
// comportamento de antes da opção existir. Chave nova: acrescente ao tipo, ao
// padrão, ao resolveAppConfig e ao schema do PATCH da API, sempre opcional.

/** LIST: a lista em linha de sempre. SEARCH: folha com campo de busca */
export type PickerMode = 'LIST' | 'SEARCH'

export const PICKER_MODES: readonly PickerMode[] = ['LIST', 'SEARCH']

export interface CompanyAppConfig {
  /** Seletores do formulário do pedido */
  pickers: {
    paymentTerms: PickerMode
    carrier: PickerMode
  }
}

/** Corpo do PATCH /companies/:id/app-config: cada grupo parcial; o que não vier fica como está */
export type CompanyAppConfigPatch = {
  [K in keyof CompanyAppConfig]?: Partial<CompanyAppConfig[K]>
}

export const DEFAULT_APP_CONFIG: CompanyAppConfig = {
  pickers: { paymentTerms: 'LIST', carrier: 'LIST' },
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function pickerMode(value: unknown, fallback: PickerMode): PickerMode {
  return PICKER_MODES.includes(value as PickerMode) ? (value as PickerMode) : fallback
}

/** Lê o JSON gravado, valor por valor; o que faltar ou vier inválido vale o padrão. Nunca lança. */
export function resolveAppConfig(raw: unknown): CompanyAppConfig {
  const root = asRecord(raw)
  const pickers = asRecord(root.pickers)
  return {
    pickers: {
      paymentTerms: pickerMode(pickers.paymentTerms, DEFAULT_APP_CONFIG.pickers.paymentTerms),
      carrier: pickerMode(pickers.carrier, DEFAULT_APP_CONFIG.pickers.carrier),
    },
  }
}
