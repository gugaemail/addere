import { useMemo } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useCompanyStore } from '../store/company.store'
import { useSyncStore } from '../store/syncStore'
import {
  filterBySearch,
  isListTruncated,
  matchesCustomerSearch,
  resolveSearchSource,
} from '../utils/localSearch'
import type { Customer, CustomerWithOrders } from '@addere/types'

const FALLBACK_STALE_TIME = 1000 * 60 * 60 * 24 // 24h

const fetchCustomers = (search: string | undefined) => async () => {
  const { data } = await api.get<Customer[]>('/customers', { params: { search } })
  return data
}

// Lista de clientes, com busca. Sem sinal (plano 036), a busca procura na
// lista completa salva no aparelho em vez de dizer que não achou nada.
export function useClientes(search?: string) {
  const term = search?.trim() || undefined
  const networkAvailable = useSyncStore((s) => s.networkAvailable)
  const syncSchedule = useCompanyStore((s) => s.syncSchedule)
  const scheduleMin = syncSchedule?.customers.scheduleMin ?? 0
  const staleTime = scheduleMin > 0 ? scheduleMin * 60_000 : FALLBACK_STALE_TIME

  // A lista completa é sempre observada: é dela que sai a busca sem sinal.
  // Com termo ela só lê o cache, sem pedir nada à API.
  const full = useQuery({
    queryKey: ['customers', 'list', undefined],
    queryFn: fetchCustomers(undefined),
    staleTime,
    enabled: !term,
  })

  const searchQuery = useQuery({
    queryKey: ['customers', 'list', term],
    queryFn: fetchCustomers(term),
    staleTime,
    enabled: !!term && networkAvailable,
    // Mantém a lista anterior enquanto a nova busca carrega — sem isso a FlatList é
    // trocada por LoadingState a cada tecla (pisca e engole toques durante a digitação)
    placeholderData: keepPreviousData,
  })

  const source = resolveSearchSource({ term, networkAvailable, error: searchQuery.error })
  // Na busca local, nunca o data da busca: desligada, ela fica em pending e o
  // keepPreviousData mostraria o resultado do termo anterior
  const localData = useMemo(
    () =>
      source === 'local' ? filterBySearch(full.data ?? [], term, matchesCustomerSearch) : undefined,
    [source, full.data, term]
  )

  const active = source === 'server' ? searchQuery : full
  return {
    ...active,
    data: source === 'local' ? localData : active.data,
    isLoading: source === 'local' ? false : active.isLoading,
    isLocalSearch: source === 'local',
    isTruncated: isListTruncated(full.data),
  }
}

export function useCliente(id: string) {
  return useQuery({
    queryKey: ['customers', 'detail', id],
    queryFn: async () => {
      const { data } = await api.get<CustomerWithOrders>(`/customers/${id}`)
      return data
    },
    enabled: !!id,
  })
}
