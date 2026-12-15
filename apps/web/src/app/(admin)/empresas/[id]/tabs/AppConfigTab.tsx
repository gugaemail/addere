'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { CompanyAppConfig, PickerMode } from '@addere/types'
import { useCompanyAppConfig, useLastPriceStatus, useSaveAppConfig } from '@/hooks/useCompany'
import { Button } from '@/components/ui/Button'
import { Switch } from '@/components/ui/Switch'
import {
  lastPriceSourceText,
  lastPriceWarnings,
  type LastPriceWarning,
} from '@/lib/last-price-status'

// Opções do app por empresa (planos 049 e 050). O padrão de cada opção é o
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

const MAX_AGE_OPTIONS = [90, 180, 365, 730]

const selectClass =
  'text-sm border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)] rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-brand'

const codeClass = 'bg-[var(--bg-subtle)] px-1 rounded font-mono text-xs'

// A coluna do preço depende do que a consulta de vendas lê: notas ou pedidos
const UNIT_PRICE_COLUMNS = (
  <>
    <code className={codeClass}>D2_PRCVEN AS preco_unit</code> se ela lê as notas (SD2), ou{' '}
    <code className={codeClass}>C6_PRCVEN AS preco_unit</code> se lê os pedidos (SC6)
  </>
)

// Texto de cada aviso da seção "Último preço do cliente" (plano 050)
const WARNING_TEXT: Record<LastPriceWarning, React.ReactNode> = {
  'intelligence-off':
    'O último preço vem das vendas que a Inteligência sincroniza (notas ou pedidos). Com a Inteligência desligada, nada aparece no app.',
  'sales-not-published': (
    <>
      Nenhuma consulta de vendas está publicada. Em Inteligência → Consultas → Vendas, publique a
      consulta com o preço unitário: {UNIT_PRICE_COLUMNS}. Depois rode a Carga inicial para
      preencher os últimos 13 meses.
    </>
  ),
  'sales-without-unit-price': (
    <>
      A consulta de vendas publicada não traz o preço unitário. Em Inteligência → Consultas →
      Vendas, acrescente {UNIT_PRICE_COLUMNS}. Depois publique e rode a Carga inicial para preencher
      os últimos 13 meses.
    </>
  ),
  'no-notes-with-price':
    'A consulta já traz o preço unitário, mas nenhuma venda foi carregada com ele ainda. Rode a Carga inicial.',
  'price-hidden':
    'O preço unitário está oculto no app. Com ele oculto, o último preço não aparece.',
}

export function AppConfigTab({ companyId }: { companyId: string }) {
  const { data: appConfig } = useCompanyAppConfig(companyId)
  const saveAppConfig = useSaveAppConfig(companyId)

  const [pickers, setPickers] = useState<CompanyAppConfig['pickers'] | null>(null)
  const [lastPrice, setLastPrice] = useState<CompanyAppConfig['lastPrice'] | null>(null)

  // Sincroniza o estado local quando a config chega do servidor
  useEffect(() => {
    if (appConfig) {
      setPickers(appConfig.pickers)
      setLastPrice(appConfig.lastPrice)
    }
  }, [appConfig])

  const { data: lastPriceStatus } = useLastPriceStatus(companyId, lastPrice?.enabled === true)

  if (!pickers || !lastPrice) {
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

      <section className="rounded-xl border border-[var(--border)] overflow-hidden">
        <div className="px-4 py-3 bg-[var(--bg-subtle)] border-b border-[var(--border)]">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Último preço do cliente
          </h3>
        </div>
        <div className="px-4 py-4 space-y-4">
          <div>
            <Switch
              checked={lastPrice.enabled}
              onChange={(enabled) => setLastPrice({ ...lastPrice, enabled })}
              label="Mostrar o último preço do cliente"
            />
            <p className="text-xs text-[var(--text-muted)] mt-1.5">
              No catálogo e em cada item do pedido, o app mostra o preço da última venda do produto
              para o cliente: a nota fiscal ou o pedido, conforme a consulta de vendas. O vendedor
              escolhe usar esse preço num item ou em todos; o app nunca troca o preço sozinho.
            </p>
          </div>

          <label className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-[var(--text-secondary)]">Vendas dos últimos</span>
            <select
              value={lastPrice.maxAgeDays}
              onChange={(e) => setLastPrice({ ...lastPrice, maxAgeDays: Number(e.target.value) })}
              disabled={!lastPrice.enabled}
              className={`${selectClass} disabled:opacity-50`}
            >
              {(MAX_AGE_OPTIONS.includes(lastPrice.maxAgeDays)
                ? MAX_AGE_OPTIONS
                : [...MAX_AGE_OPTIONS, lastPrice.maxAgeDays].sort((a, b) => a - b)
              ).map((days) => (
                <option key={days} value={days}>
                  {days} dias
                </option>
              ))}
            </select>
          </label>

          {lastPrice.enabled && lastPriceStatus && lastPriceSourceText(lastPriceStatus) && (
            <p className="text-xs text-[var(--text-secondary)]">
              {lastPriceSourceText(lastPriceStatus)}
            </p>
          )}

          {lastPrice.enabled && lastPriceStatus && (
            <ul className="space-y-2">
              {lastPriceWarnings(lastPriceStatus).map((warning) => (
                <li
                  key={warning}
                  className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-[var(--text-primary)]"
                >
                  <AlertTriangle
                    className="w-4 h-4 mt-0.5 shrink-0 text-warning"
                    strokeWidth={1.5}
                    aria-hidden
                  />
                  <span>{WARNING_TEXT[warning]}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <div className="flex items-center gap-4">
        <Button
          onClick={() => saveAppConfig.mutate({ pickers, lastPrice })}
          loading={saveAppConfig.isPending}
        >
          {saveAppConfig.isPending ? 'Salvando…' : 'Salvar configuração'}
        </Button>
      </div>
    </div>
  )
}
