import { resolveAppConfig } from '@addere/types'
import type { CompanyAppConfig } from '@addere/types'
import { useCompanyStore } from '../store/company.store'

export function useFieldVisible(key: string): boolean {
  const fieldConfig = useCompanyStore((s) => s.fieldConfig)
  if (!fieldConfig) return true
  return !fieldConfig.hidden.includes(key)
}

export function useFieldRequired(key: string): boolean {
  const fieldConfig = useCompanyStore((s) => s.fieldConfig)
  if (!fieldConfig) return false
  return (fieldConfig.required ?? []).includes(key)
}

/**
 * Opções do app da empresa (plano 049), já resolvidas: o que não veio do
 * servidor vale o padrão (o comportamento de antes). Nunca leia o objeto cru
 * do store.
 */
export function useAppConfig(): CompanyAppConfig {
  const appConfig = useCompanyStore((s) => s.appConfig)
  return resolveAppConfig(appConfig)
}
