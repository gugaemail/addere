import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { LastPriceItem, LastPricesDto } from '@addere/types'
import { api } from '../lib/api'
import { useAppConfig, useFieldVisible } from './useFieldConfig'

const EMPTY = new Map<string, LastPriceItem>()

/**
 * Último preço faturado de cada produto para o cliente (plano 050), por id de
 * produto. Só consulta com a função ligada para a empresa, o preço unitário
 * visível no app e um cliente escolhido. Vazio enquanto carrega, em erro ou
 * sem sinal e sem cache: o pedido segue com o preço da tabela.
 * A chave vai para o cache gravado (persistPolicy): sem sinal, o vendedor vê
 * o último preço do cliente que já abriu.
 */
export function useLastPrices(customerId: string | null | undefined): Map<string, LastPriceItem> {
  const { lastPrice } = useAppConfig()
  const showUnitPrice = useFieldVisible('orderItem.unitPrice')
  const enabled = lastPrice.enabled && showUnitPrice && !!customerId

  const { data } = useQuery({
    queryKey: ['last-prices', customerId],
    queryFn: async () => {
      const { data: dto } = await api.get<LastPricesDto>(`/customers/${customerId}/last-prices`)
      return dto
    },
    enabled,
    staleTime: 10 * 60 * 1000,
  })

  return useMemo(() => {
    if (!enabled || !data?.enabled) return EMPTY
    return new Map(data.items.map((item) => [item.productId, item]))
  }, [enabled, data])
}
