import { useMemo, useState } from 'react'
import { View, Text, FlatList, StyleSheet, TouchableOpacity } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { ChevronRight, Search, X } from 'lucide-react-native'
import { useClientes } from '../../../src/hooks/useClientes'
import { useDebouncedValue } from '../../../src/hooks/useDebounce'
import { ClienteItemSkeleton } from '../../../src/components/Skeleton'
import { Card } from '../../../src/components/ui/Card'
import { Input } from '../../../src/components/ui/Input'
import { EmptyState } from '../../../src/components/ui/EmptyState'
import { useFieldVisible } from '../../../src/hooks/useFieldConfig'
import { colors, spacing, typography } from '../../../src/theme'
import { isCustomerBlocked, type Customer } from '@addere/types'
import { formatDocument, formatPhone } from '../../../src/utils/format'
import { useCustomerSignals } from '../../../src/hooks/useIntel'
import { parseIntelStatusParam } from '../../../src/utils/customerStatus'
import { searchNotice } from '../../../src/utils/localSearch'
import { StatusPill } from '../../../src/components/intel/StatusPill'

function ClienteItem({ customer, onPress }: { customer: Customer; onPress: () => void }) {
  const showDocument = useFieldVisible('customer.document')
  const showPhone = useFieldVisible('customer.phone')
  return (
    <Card onPress={onPress} style={s.card}>
      <View style={{ flex: 1 }}>
        <Text style={s.name}>{customer.name}</Text>
        {showDocument && customer.document && (
          <Text style={s.sub}>{formatDocument(customer.document)}</Text>
        )}
        {showPhone && customer.phone && <Text style={s.sub}>{formatPhone(customer.phone)}</Text>}
      </View>
      {/* Bloqueado no Protheus continua na carteira, com o selo (plano 010) */}
      {isCustomerBlocked(customer.msblql) && <StatusPill status="BLOCKED" />}
      <ChevronRight size={18} color={colors.neutral.placeholder} strokeWidth={1.5} />
    </Card>
  )
}

export default function ClientesScreen() {
  const router = useRouter()
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search)
  const {
    data: customers,
    isLoading,
    refetch,
    isLocalSearch,
    isTruncated,
  } = useClientes(debouncedSearch || undefined)
  // Sem sinal, a busca é no que está salvo; sem termo, a lista pode ter vindo
  // cortada no teto da API (plano 036)
  const notice = searchNotice({ term: debouncedSearch, isLocalSearch, isTruncated })

  // Filtro por status do motor (E13): atalho "Quem está esfriando?" do Hoje.
  // Derivado do parâmetro, nunca copiado para estado: a aba fica montada, então
  // um `useState` só lia o parâmetro no primeiro mount — o atalho parava de
  // filtrar da segunda vez em diante, e limpar o filtro mudava só o estado
  // local, deixando o parâmetro para ressuscitá-lo no mount seguinte.
  const params = useLocalSearchParams<{ intelStatus?: string }>()
  const statusFilter = useMemo(
    () => parseIntelStatusParam(params.intelStatus),
    [params.intelStatus]
  )
  // A API já devolve só os status do filtro; o `filter` aqui é rede de
  // proteção para o cache de uma resposta antiga
  const signals = useCustomerSignals(statusFilter)
  const filteredSignals = useMemo(() => {
    if (!statusFilter || !signals.data) return null
    return signals.data.items.filter((i) => statusFilter.includes(i.status))
  }, [statusFilter, signals.data])
  const idByKey = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of customers ?? []) {
      if (c.protheusCode) map.set(`${c.protheusCode}|${c.loja ?? '01'}`, c.id)
    }
    return map
  }, [customers])

  return (
    <View style={s.container}>
      <View style={s.searchContainer}>
        <Input
          leftElement={<Search size={18} color={colors.neutral.placeholder} strokeWidth={1.5} />}
          placeholder="Buscar por nome ou CPF/CNPJ..."
          value={search}
          onChangeText={setSearch}
          onClear={() => setSearch('')}
          returnKeyType="search"
          autoCorrect={false}
        />
      </View>

      {statusFilter && (
        <View style={s.filterBar}>
          <Text style={s.filterLabel}>Esfriando:</Text>
          {statusFilter.map((status) => (
            <StatusPill key={status} status={status} />
          ))}
          <TouchableOpacity
            testID="btn-limpar-filtro"
            onPress={() => router.setParams({ intelStatus: '' })}
            hitSlop={8}
            style={{ marginLeft: 'auto' }}
          >
            <X size={16} color={colors.neutral.textSub} strokeWidth={1.5} />
          </TouchableOpacity>
        </View>
      )}

      {!statusFilter && notice && <Text style={s.notice}>{notice}</Text>}

      {statusFilter && filteredSignals ? (
        <FlatList
          data={filteredSignals}
          keyExtractor={(item) => `${item.customerCode}|${item.loja}`}
          renderItem={({ item }) => (
            <Card
              onPress={() => {
                // Id do sinal (plano 036); resposta em cache sem ele cai na lista
                const id = item.customerId ?? idByKey.get(`${item.customerCode}|${item.loja}`)
                if (id) router.push(`/(app)/clientes/${id}`)
              }}
              style={s.card}
            >
              <View style={{ flex: 1 }}>
                <Text style={s.name}>{item.customerName}</Text>
                <Text style={s.sub}>
                  {item.daysSinceLastPurchase !== null
                    ? `${item.daysSinceLastPurchase} dias sem comprar`
                    : (item.reason ?? '')}
                </Text>
              </View>
              <StatusPill status={item.status} />
            </Card>
          )}
          contentContainerStyle={{ padding: spacing.md }}
          ListEmptyComponent={
            <EmptyState
              illustration="clients"
              title="Ninguém esfriando"
              subtitle="Nenhum cliente da carteira está atrasado ou em risco."
            />
          }
        />
      ) : isLoading || (statusFilter && signals.isLoading) ? (
        // Com o filtro ligado e a lista ainda vindo, esqueleto — não a carteira inteira
        <View style={{ padding: spacing.md }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <ClienteItemSkeleton key={i} />
          ))}
        </View>
      ) : (
        <FlatList
          data={customers}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <ClienteItem
              customer={item}
              onPress={() => router.push(`/(app)/clientes/${item.id}`)}
            />
          )}
          onRefresh={refetch}
          refreshing={false}
          ListEmptyComponent={
            <EmptyState
              illustration="clients"
              title={search ? 'Nenhum resultado' : 'Nenhum cliente ainda'}
              subtitle={
                search
                  ? `Não encontramos clientes para "${search}".`
                  : 'Sincronize os clientes pelo painel web.'
              }
            />
          }
          contentContainerStyle={{ padding: spacing.md, gap: spacing.sm }}
        />
      )}
    </View>
  )
}

const s = StyleSheet.create({
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  filterLabel: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.sm,
    color: colors.neutral.textSub,
  },
  container: {
    flex: 1,
    backgroundColor: colors.neutral.bg,
  },
  searchContainer: {
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  name: {
    fontFamily: typography.fontFamily.sansSemibold,
    fontSize: typography.size.md,
    color: colors.brand.dark,
  },
  sub: {
    fontFamily: typography.fontFamily.body,
    fontSize: typography.size.sm,
    color: colors.neutral.textSub,
    marginTop: spacing.xs,
  },
  notice: {
    fontFamily: typography.fontFamily.body,
    fontSize: typography.size.sm,
    color: colors.neutral.textSub,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
})
