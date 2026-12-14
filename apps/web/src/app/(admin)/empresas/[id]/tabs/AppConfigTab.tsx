'use client'

import { useEffect, useState } from 'react'
import type { CompanyAppConfig, PickerMode } from '@addere/types'
import { useCompanyAppConfig, useSaveAppConfig } from '@/hooks/useCompany'
import { Button } from '@/components/ui/Button'

// Opções do app por empresa (plano 049). O padrão de cada opção é o
// comportamento de antes; nada muda para os vendedores até alguém salvar aqui.

type PickerKey = keyof CompanyAppConfig['pickers']

const PICKERS: { key: PickerKey; label: string }[] = [
  { key: 'paymentTerms', label: 'Condição de pagamento' },
  { key: 'carrier', label: 'Transportadora' },
]

const MODES: { value: PickerMode; label: string; hint: string }[] = [
  { value: 'LIST', label: 'Lista', hint: 'Abre a lista inteira abaixo do campo, como hoje.' },
  {
    value: 'SEARCH',
    label: 'Lista com busca',
    hint: 'Abre uma tela com campo de busca. O vendedor pode rolar ou digitar parte do nome ou do código.',
  },
]

export function AppConfigTab({ companyId }: { companyId: string }) {
  const { data: appConfig } = useCompanyAppConfig(companyId)
  const saveAppConfig = useSaveAppConfig(companyId)

  const [pickers, setPickers] = useState<CompanyAppConfig['pickers'] | null>(null)

  // Sincroniza o estado local quando a config chega do servidor
  useEffect(() => {
    if (appConfig) setPickers(appConfig.pickers)
  }, [appConfig])

  if (!pickers) {
    return <div className="h-40 rounded-xl bg-[var(--bg-subtle)] animate-skeleton-pulse" />
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">Aplicativo</h2>
        <p className="text-sm text-[var(--text-muted)] mt-1">
          Como o app dos vendedores desta empresa se comporta. Vale a partir da próxima vez que o
          vendedor abrir o app.
        </p>
      </div>

      <section className="rounded-xl border border-[var(--border)] overflow-hidden">
        <div className="px-4 py-3 bg-[var(--bg-subtle)] border-b border-[var(--border)]">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Seletores do pedido</h3>
        </div>
        <div className="divide-y divide-[var(--border)]">
          {PICKERS.map((picker) => (
            <fieldset key={picker.key} className="px-4 py-4">
              <legend className="sr-only">{picker.label}</legend>
              <p aria-hidden="true" className="text-sm font-medium text-[var(--text-primary)] mb-3">
                {picker.label}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {MODES.map((mode) => {
                  const checked = pickers[picker.key] === mode.value
                  return (
                    <label
                      key={mode.value}
                      className={`flex cursor-pointer gap-3 rounded-lg border px-4 py-3 transition-colors ${
                        checked
                          ? 'border-brand bg-brand/10'
                          : 'border-[var(--border)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <input
                        type="radio"
                        name={`picker-${picker.key}`}
                        value={mode.value}
                        checked={checked}
                        onChange={() => setPickers({ ...pickers, [picker.key]: mode.value })}
                        className="mt-0.5 h-4 w-4 cursor-pointer accent-brand"
                      />
                      <span>
                        <span className="block text-sm font-medium text-[var(--text-primary)]">
                          {mode.label}
                        </span>
                        <span className="block text-xs text-[var(--text-muted)] mt-1">
                          {mode.hint}
                        </span>
                      </span>
                    </label>
                  )
                })}
              </div>
            </fieldset>
          ))}
        </div>
      </section>

      <div className="flex items-center gap-4">
        <Button onClick={() => saveAppConfig.mutate({ pickers })} loading={saveAppConfig.isPending}>
          {saveAppConfig.isPending ? 'Salvando…' : 'Salvar configuração'}
        </Button>
      </div>
    </div>
  )
}
