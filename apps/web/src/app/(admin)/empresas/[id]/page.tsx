'use client'

import { useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { StatCard } from '@/components/ui/StatCard'
import { useAuth } from '@/contexts/AuthContext'
import { useCompany, useToggleCompany } from '@/hooks/useCompany'
import { getApiErrorMessage } from '@/lib/api'
import { DEACTIVATE_COMPANY_WARNING } from '@/lib/company-block'
import { ConfirmModal } from './ConfirmModal'
import { BranchesTab } from './tabs/BranchesTab'
import { CustomersTab } from './tabs/CustomersTab'
import { ProductsTab } from './tabs/ProductsTab'
import { OrdersTab } from './tabs/OrdersTab'
import { ProtheusTab } from './tabs/ProtheusTab'
import { FieldsTab } from './tabs/FieldsTab'
import { AppConfigTab } from './tabs/AppConfigTab'
import { LogsTab } from './tabs/LogsTab'
import { IntelligenceTab } from './tabs/IntelligenceTab'

type Tab =
  | 'filiais'
  | 'clientes'
  | 'produtos'
  | 'pedidos'
  | 'protheus'
  | 'inteligencia'
  | 'campos'
  | 'aplicativo'
  | 'logs'

function PageSkeleton() {
  return (
    <div className="space-y-6 animate-skeleton-pulse">
      <div className="h-6 w-48 bg-[var(--bg-subtle)] rounded" />
      <div className="h-8 w-64 bg-[var(--bg-subtle)] rounded" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl px-5 py-4 space-y-2"
          >
            <div className="h-3 w-16 bg-[var(--bg-subtle)] rounded" />
            <div className="h-7 w-10 bg-[var(--bg-subtle)] rounded" />
          </div>
        ))}
      </div>
    </div>
  )
}

export default function EmpresaPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { isSuperAdmin } = useAuth()
  const [tab, setTab] = useState<Tab>('filiais')
  const [confirmDeactivate, setConfirmDeactivate] = useState(false)

  const { data: company, isLoading, error, refetch } = useCompany(id)
  const toggleCompany = useToggleCompany(id)

  if (isLoading) return <PageSkeleton />

  if (error)
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center gap-3">
        <p className="font-semibold text-danger">Erro ao carregar empresa</p>
        <p className="text-sm text-[var(--text-muted)]">
          {getApiErrorMessage(error, 'Erro ao carregar empresa')}
        </p>
        <Button onClick={() => refetch()} className="mt-2">
          Tentar novamente
        </Button>
      </div>
    )

  if (!company)
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center gap-3">
        <p className="font-semibold text-[var(--text-primary)]">Empresa não encontrada</p>
      </div>
    )

  const tabs: { key: Tab; label: string }[] = [
    { key: 'filiais', label: `Filiais (${company.branches.length})` },
    { key: 'clientes', label: 'Clientes' },
    { key: 'produtos', label: 'Produtos' },
    { key: 'pedidos', label: 'Pedidos' },
    { key: 'protheus', label: 'Protheus' },
    { key: 'inteligencia', label: 'Inteligência' },
    { key: 'campos', label: 'Campos' },
    { key: 'aplicativo', label: 'Aplicativo' },
    { key: 'logs', label: 'Logs API' },
  ]

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {/* "Voltar" é para a ficha do cliente na Gestão Addere, que só o
              SUPERADMIN tem — para o ADMIN esta é a única ficha, e o link
              cairia no gate */}
          {isSuperAdmin && (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={ArrowLeft}
              onClick={() => router.push(`/gestao/clientes/${company.id}`)}
              className="mb-3 -ml-3 text-[var(--text-muted)] hover:text-brand font-medium"
            >
              Voltar
            </Button>
          )}
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            {company.name}
          </h1>
          <p className="text-[var(--text-muted)] text-sm mt-1">
            {company.cnpj}
            {company.idProtheus && <span className="ml-3">Protheus: {company.idProtheus}</span>}
          </p>
        </div>
        {/* Liga-desliga da empresa é do SUPERADMIN: o ADMIN se trancaria para
            fora da própria conta e só o SUPERADMIN reverteria (E23) */}
        {/* Plano 017: desativar corta o acesso de todos os usuários, então pede
            confirmação; ativar continua direto */}
        {isSuperAdmin && (
          <Button
            variant={company.active ? 'danger-outline' : 'success-outline'}
            onClick={() =>
              company.active ? setConfirmDeactivate(true) : toggleCompany.mutate(true)
            }
            loading={toggleCompany.isPending}
          >
            {company.active ? 'Desativar empresa' : 'Ativar empresa'}
          </Button>
        )}
        {confirmDeactivate && (
          <ConfirmModal
            title="Desativar empresa"
            description={DEACTIVATE_COMPANY_WARNING}
            confirmLabel="Desativar"
            onConfirm={() => toggleCompany.mutate(false)}
            onClose={() => setConfirmDeactivate(false)}
          />
        )}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Filiais" value={company.branches.length} />
        <StatCard label="Usuários" value={company.users.length} />
        <StatCard label="Pedidos" value={company._count.orders} />
        <StatCard label="Status" value={company.active ? 'Ativa' : 'Inativa'} text />
      </div>

      {/* Tabs */}
      <div className="border-b border-[var(--border)]">
        <nav className="flex gap-1 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`shrink-0 whitespace-nowrap px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                tab === t.key
                  ? 'border-brand text-brand'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </div>

      {/* Conteúdo da aba ativa */}
      {tab === 'filiais' && <BranchesTab company={company} />}
      {tab === 'clientes' && <CustomersTab companyId={company.id} />}
      {tab === 'produtos' && <ProductsTab companyId={company.id} />}
      {tab === 'pedidos' && <OrdersTab companyId={company.id} />}
      {tab === 'protheus' && <ProtheusTab company={company} />}
      {tab === 'inteligencia' && (
        <IntelligenceTab companyId={company.id} apiSqlConfigured={!!company.apiSql} />
      )}
      {tab === 'campos' && <FieldsTab companyId={company.id} />}
      {tab === 'aplicativo' && <AppConfigTab companyId={company.id} />}
      {tab === 'logs' && <LogsTab companyId={company.id} />}
    </div>
  )
}
