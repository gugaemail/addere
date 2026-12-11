import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { api } from '../lib/api'
import { pilotTracker } from '../services/pilotTracking'
import { useSyncStore } from '../store/syncStore'
import { useCompanyStore } from '../store/company.store'
import {
  filterBySearch,
  isListTruncated,
  matchesProductSearch,
  resolveSearchSource,
} from '../utils/localSearch'
import type { Product } from '@addere/types'

const FALLBACK_STALE_TIME = 1000 * 60 * 60 * 24 // 24h

const fetchProducts = (search: string | undefined) => async () => {
  const { data } = await api.get<Product[]>('/products', { params: { search } })
  return data
}

// Hook único do catálogo de produtos (fusão dos dois hooks antigos de produtos):
// cache offline-first com staleTime dinâmico vindo do sync schedule da empresa.
// Sem sinal (plano 036), a busca procura na lista completa salva no aparelho.
export function useCatalog(search?: string) {
  const term = search?.trim() || undefined
  const trackedRef = useRef(false)
  const networkAvailable = useSyncStore((s) => s.networkAvailable)
  const syncSchedule = useCompanyStore((s) => s.syncSchedule)

  const scheduleMin = syncSchedule?.products.scheduleMin ?? 0
  const staleTime = scheduleMin > 0 ? scheduleMin * 60_000 : FALLBACK_STALE_TIME

  // A lista completa é sempre observada: é dela que sai a busca sem sinal.
  // Com termo ela só lê o cache, sem pedir nada à API.
  const full = useQuery({
    queryKey: ['products', 'list', undefined],
    queryFn: fetchProducts(undefined),
    staleTime,
    gcTime: 1000 * 60 * 60 * 24 * 7,
    networkMode: 'offlineFirst',
    enabled: !term,
  })

  const searchQuery = useQuery({
    queryKey: ['products', 'list', term],
    queryFn: fetchProducts(term),
    staleTime,
    gcTime: 1000 * 60 * 60 * 24 * 7,
    networkMode: 'offlineFirst',
    enabled: !!term && networkAvailable,
    // Mantém a lista anterior enquanto a nova busca carrega (evita piscar a cada tecla)
    placeholderData: keepPreviousData,
  })

  const source = resolveSearchSource({ term, networkAvailable, error: searchQuery.error })
  // Na busca local, nunca o data da busca: desligada, ela fica em pending e o
  // keepPreviousData mostraria o resultado do termo anterior
  const localData = useMemo(
    () =>
      source === 'local' ? filterBySearch(full.data ?? [], term, matchesProductSearch) : undefined,
    [source, full.data, term]
  )
  const query = source === 'server' ? searchQuery : full
  const data = source === 'local' ? localData : query.data

  const isFromCache =
    query.dataUpdatedAt > 0 && (!networkAvailable || Date.now() - query.dataUpdatedAt > staleTime)

  const lastUpdated = query.dataUpdatedAt > 0 ? new Date(query.dataUpdatedAt) : null

  useEffect(() => {
    if (query.isSuccess && !trackedRef.current) {
      trackedRef.current = true
      pilotTracker.track({
        type: 'CATALOG_LOADED',
        metadata: { fromCache: isFromCache, itemCount: query.data?.length ?? 0 },
      })
    }
  }, [query.isSuccess, isFromCache, query.data])

  return {
    ...query,
    data,
    isLoading: source === 'local' ? false : query.isLoading,
    isFromCache,
    lastUpdated,
    isLocalSearch: source === 'local',
    isTruncated: isListTruncated(full.data),
  }
}

/**
 * Produtos ativos por código Protheus, até 100 por chamada (plano 036,
 * GET /products?codes=): acha o que ficou fora dos 500 da lista completa.
 */
export async function fetchProductsByCodes(codes: string[]): Promise<Product[]> {
  if (codes.length === 0) return []
  const { data } = await api.get<Product[]>('/products', {
    params: { codes: codes.slice(0, 100).join(',') },
  })
  return data
}
