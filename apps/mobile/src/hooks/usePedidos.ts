import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ORDER_SYNC_TIMEOUT_MS } from '../lib/api'
import type { Order, DashboardStats, CreateOrderInput, UpdateOrderInput } from '@addere/types'

const ORDERS_STALE_TIME = 1000 * 60 * 5 // 5 min — pedidos mudam com frequência

export function usePedido(id: string) {
  return useQuery({
    queryKey: ['orders', 'detail', id],
    queryFn: async () => {
      const { data } = await api.get<Order>(`/orders/${id}`)
      return data
    },
    enabled: !!id,
    staleTime: ORDERS_STALE_TIME,
  })
}

export function usePedidos(limit?: number) {
  return useQuery({
    queryKey: ['orders', 'list', limit],
    queryFn: async () => {
      const { data } = await api.get<Order[]>('/orders', { params: limit ? { limit } : undefined })
      return data
    },
    staleTime: ORDERS_STALE_TIME,
  })
}

export function useDashboardStats() {
  return useQuery({
    queryKey: ['orders', 'stats'],
    queryFn: async () => {
      const { data } = await api.get<DashboardStats>('/orders/stats')
      return data
    },
    staleTime: ORDERS_STALE_TIME,
  })
}

export function useCriarPedido() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: CreateOrderInput) => {
      const { data } = await api.post<Order>('/orders', input)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['orders'] })
      queryClient.invalidateQueries({ queryKey: ['meta-vendedor'] })
    },
  })
}

export function useAtualizarPedido() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: UpdateOrderInput }) => {
      const { data } = await api.put<Order>(`/orders/${id}`, input)
      return data
    },
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['orders'] })
      queryClient.invalidateQueries({ queryKey: ['orders', 'detail', id] })
    },
  })
}

export function useSincronizarPedido() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (orderId: string) => {
      // Vai ao Protheus na mesma request: teto próprio, maior que o do cliente
      const { data } = await api.post(`/orders/${orderId}/sync`, undefined, {
        timeout: ORDER_SYNC_TIMEOUT_MS,
      })
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['orders'] })
      queryClient.invalidateQueries({ queryKey: ['meta-vendedor'] })
    },
  })
}

export function useMetaVendedor() {
  return useQuery({
    queryKey: ['meta-vendedor'],
    queryFn: async () => {
      const { data } = await api.get<{ periodo: string; vendido: string; meta: string }>(
        '/sync/metas'
      )
      return data
    },
    // Consulta cara ao Protheus — 15 min evita refetch a cada mount
    staleTime: 1000 * 60 * 15,
  })
}

export function useCancelarPedido() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (orderId: string) => {
      const { data } = await api.patch(`/orders/${orderId}/cancel`)
      return data
    },
    // Também na falha: o 409 diz que o pedido mudou (ex.: entrou em envio), e a
    // tela precisa mostrar o status atual
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['orders'] })
    },
  })
}

export function useConsultarStatusPedido() {
  return useMutation({
    mutationFn: async (orderId: string) => {
      const { data } = await api.get<{ protheusOrderId: string; codigo: string; status: string }>(
        `/orders/${orderId}/status`
      )
      return data
    },
  })
}
