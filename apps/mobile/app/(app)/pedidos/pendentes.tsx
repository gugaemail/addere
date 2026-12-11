import React, { useMemo } from 'react'
import { View, Text, FlatList, StyleSheet, ActivityIndicator, Alert } from 'react-native'
import { RefreshCw, AlertCircle, Clock, CheckCircle } from 'lucide-react-native'
import { useSyncQueue } from '../../../src/hooks/useSyncQueue'
import { useClientes } from '../../../src/hooks/useClientes'
import { Button, buttonForeground } from '../../../src/components/ui/Button'
import { Card } from '../../../src/components/ui/Card'
import { EmptyState } from '../../../src/components/ui/EmptyState'
import { colors, spacing, typography } from '../../../src/theme'
import { fmtDataHora } from '../../../src/utils/format'
import type { SyncQueueItem } from '../../../src/types/sync'
import type { CreateOrderInput } from '@addere/types'

const STATUS_COLOR = {
  pending: colors.semantic.muted,
  syncing: colors.brand.primary,
  error: colors.semantic.danger,
  synced: colors.semantic.success,
} as const

const STATUS_LABEL = {
  pending: 'Pendente',
  syncing: 'Enviando...',
  error: 'Erro',
  synced: 'Sincronizado',
} as const

// A fila leva mais que pedidos (visitas, resultados, votos, mudanças no plano)
const TYPE_LABEL: Record<SyncQueueItem['type'], string> = {
  order: 'Pedido',
  visit: 'Visita',
  visitResult: 'Resultado da visita',
  feedback: 'Avaliação do plano',
  planPatch: 'Mudança no plano',
  messageSent: 'Mensagem enviada',
}

// O nome do cliente vem da lista em cache (plano 030); sem ele, o id curto
function getItemTitle(item: SyncQueueItem, customerName?: string): string {
  const type = TYPE_LABEL[item.type] ?? 'Envio'
  if (item.type !== 'order') return type
  if (customerName) return `${type} · ${customerName}`
  const p = item.payload as CreateOrderInput | null
  return p?.customerId ? `${type} · Cliente ID: ${p.customerId.slice(0, 8)}...` : type
}

function orderItemCount(item: SyncQueueItem): number | null {
  if (item.type !== 'order') return null
  const items = (item.payload as Partial<CreateOrderInput> | null)?.items
  return Array.isArray(items) ? items.length : null
}

function QueueItemCard({
  item,
  customerName,
  onRetry,
  onDiscard,
}: {
  item: SyncQueueItem
  customerName?: string
  onRetry: (id: string) => void
  onDiscard: (item: SyncQueueItem) => void
}) {
  const color = STATUS_COLOR[item.status]
  const label = STATUS_LABEL[item.status]
  const exhausted = item.status === 'error' && item.attempts >= item.maxAttempts
  const itemCount = orderItemCount(item)

  return (
    <Card>
      <View style={s.cardHeader}>
        <View style={s.statusRow}>
          {item.status === 'syncing' ? (
            <ActivityIndicator size={14} color={color} />
          ) : item.status === 'error' ? (
            <AlertCircle size={14} color={color} strokeWidth={1.5} />
          ) : item.status === 'synced' ? (
            <CheckCircle size={14} color={color} strokeWidth={1.5} />
          ) : (
            <Clock size={14} color={color} strokeWidth={1.5} />
          )}
          <Text style={[s.statusText, { color }]}>{label}</Text>
        </View>
        <Text style={s.date}>{fmtDataHora(item.createdAt)}</Text>
      </View>

      <Text style={s.customer}>{getItemTitle(item, customerName)}</Text>
      {itemCount !== null && (
        <Text style={s.summary}>
          {itemCount} {itemCount === 1 ? 'item' : 'itens'}
        </Text>
      )}

      {item.status === 'error' && (
        <>
          <Text style={s.error}>{item.lastError}</Text>
          <Text style={s.attempts}>
            {exhausted
              ? 'O app parou de tentar. Reenvie quando o motivo acima estiver resolvido.'
              : `Tentativas: ${item.attempts}/${item.maxAttempts}`}
          </Text>
          <View style={s.actionsRow}>
            <Button
              testID={`retry-item-${item.id}`}
              variant="secondary"
              size="xs"
              onPress={() => onRetry(item.id)}
              icon={<RefreshCw size={12} color={buttonForeground.secondary} strokeWidth={1.5} />}
            >
              Reenviar
            </Button>
            {/* Só o que o app parou de tentar; o pedido pede confirmação própria */}
            {exhausted && (
              <Button
                testID={`discard-item-${item.id}`}
                variant="ghostDanger"
                size="xs"
                onPress={() => onDiscard(item)}
              >
                Descartar
              </Button>
            )}
          </View>
        </>
      )}
    </Card>
  )
}

export default function PendentesScreen() {
  const {
    pendingItems,
    queue,
    isSyncing,
    errorItems,
    syncNow,
    retryItem,
    discardItem,
    dismissSynced,
  } = useSyncQueue()
  // Lista completa em cache (a mesma da Rota): dá nome ao pedido na fila
  const { data: customers } = useClientes()
  const customerNameById = useMemo(
    () => new Map((customers ?? []).map((c) => [c.id, c.name])),
    [customers]
  )

  const syncedItems = queue.filter((item) => item.status === 'synced')
  const activeItems = pendingItems
  // Esgotados (5 tentativas ou recusa definitiva) também aparecem: sumiam da
  // lista e a faixa seguia dizendo "requer ação manual" sem mostrar onde
  const exhaustedItems = errorItems.filter((item) => item.attempts >= item.maxAttempts)

  function handleDiscard(item: SyncQueueItem) {
    if (item.type === 'order') {
      Alert.alert(
        'Descartar pedido',
        'Este pedido NÃO foi gravado no servidor e vai sumir deste aparelho. Anote os itens antes, se for refazer.',
        [
          { text: 'Cancelar', style: 'cancel' },
          {
            text: 'Descartar pedido',
            style: 'destructive',
            onPress: () => discardItem(item.id),
          },
        ]
      )
      return
    }
    Alert.alert(
      'Descartar envio',
      `${TYPE_LABEL[item.type] ?? 'Envio'} não será mais enviado. Pedidos não são afetados.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Descartar', style: 'destructive', onPress: () => discardItem(item.id) },
      ]
    )
  }

  function handleRetryAll() {
    Alert.alert('Reenviar todos', 'Deseja tentar reenviar todos os pedidos com erro?', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Reenviar',
        onPress: () => {
          errorItems.forEach((item) => retryItem(item.id))
        },
      },
    ])
  }

  const totalActive = activeItems.length

  return (
    <View style={s.container}>
      {totalActive > 0 && (
        <View style={s.countBadgeRow}>
          <Text testID="queue-count-badge" style={s.countBadge}>
            {String(totalActive)}
          </Text>
          <Text style={s.countLabel}> pedido{totalActive !== 1 ? 's' : ''} na fila</Text>
        </View>
      )}

      {errorItems.length > 0 && (
        <Button
          style={s.retryAllBtn}
          onPress={handleRetryAll}
          icon={<RefreshCw size={14} color={buttonForeground.primary} strokeWidth={1.5} />}
        >
          Reenviar todos com erro ({errorItems.length})
        </Button>
      )}

      <FlatList
        data={[...activeItems, ...exhaustedItems, ...syncedItems]}
        keyExtractor={(item) => item.id}
        renderItem={({ item, index }) => (
          <View testID={`queue-item-${index}`}>
            <QueueItemCard
              item={item}
              customerName={
                item.type === 'order'
                  ? customerNameById.get(
                      (item.payload as CreateOrderInput | null)?.customerId ?? ''
                    )
                  : undefined
              }
              onRetry={retryItem}
              onDiscard={handleDiscard}
            />
          </View>
        )}
        onRefresh={syncNow}
        refreshing={isSyncing}
        ListEmptyComponent={
          <EmptyState
            testID="empty-queue-message"
            illustration="orders"
            title="Nenhum pedido pendente"
            subtitle="Todos os pedidos foram sincronizados."
          />
        }
        ListFooterComponent={
          syncedItems.length > 0 ? (
            <Button variant="ghost" size="sm" style={s.clearBtn} onPress={dismissSynced}>
              Limpar sincronizados ({syncedItems.length})
            </Button>
          ) : null
        }
        contentContainerStyle={{ padding: spacing.md, gap: spacing.sm, paddingBottom: spacing.xl }}
      />
    </View>
  )
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.neutral.bg },
  countBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  countBadge: {
    fontFamily: typography.fontFamily.sansSemibold,
    fontSize: 20,
    color: colors.brand.dark,
  },
  countLabel: {
    fontFamily: typography.fontFamily.body,
    fontSize: 14,
    color: colors.neutral.textSub,
  },
  retryAllBtn: {
    margin: spacing.md,
    marginBottom: 0,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  statusText: { fontFamily: typography.fontFamily.body, fontSize: 12 },
  date: { fontFamily: typography.fontFamily.body, fontSize: 11, color: colors.neutral.textSub },
  customer: {
    fontFamily: typography.fontFamily.sansSemibold,
    fontSize: 14,
    color: colors.brand.dark,
  },
  summary: {
    fontFamily: typography.fontFamily.body,
    fontSize: 12,
    color: colors.neutral.textSub,
    marginTop: spacing.xs,
  },
  error: {
    fontFamily: typography.fontFamily.body,
    fontSize: 12,
    color: colors.semantic.danger,
    marginTop: spacing.xs,
  },
  attempts: {
    fontFamily: typography.fontFamily.body,
    fontSize: 11,
    color: colors.neutral.textSub,
    marginTop: spacing.xs,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  clearBtn: {
    marginTop: spacing.md,
    alignSelf: 'center',
  },
})
