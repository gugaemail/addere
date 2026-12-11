import { useShallow } from 'zustand/react/shallow'
import {
  useSyncStore,
  selectOwnQueue,
  selectPendingCount,
  selectHasPending,
  selectPendingItems,
  selectErrorItems,
} from '../store/syncStore'
import { processSyncQueue } from '../services/syncEngine'
import type { CreateOrderInput } from '@addere/types'

export function useSyncQueue() {
  // Os seletores de lista devolvem array novo a cada leitura: sem o useShallow
  // a tela re-renderizava a cada set da fila (plano 030)
  const queue = useSyncStore(useShallow(selectOwnQueue))
  const isSyncing = useSyncStore((s) => s.isSyncing)
  const lastSyncAt = useSyncStore((s) => s.lastSyncAt)
  const networkAvailable = useSyncStore((s) => s.networkAvailable)
  const pendingCount = useSyncStore(selectPendingCount)
  const hasPending = useSyncStore(selectHasPending)
  const pendingItems = useSyncStore(useShallow(selectPendingItems))
  const errorItems = useSyncStore(useShallow(selectErrorItems))

  const { enqueue, clearSynced } = useSyncStore.getState()

  function enqueueOrder(payload: CreateOrderInput) {
    return enqueue('order', payload)
  }

  function syncNow() {
    return processSyncQueue()
  }

  function retryItem(id: string) {
    useSyncStore.setState((s) => ({
      queue: s.queue.map((item) =>
        item.id === id ? { ...item, status: 'pending', attempts: 0, lastError: null } : item
      ),
    }))
    syncNow()
  }

  function dismissSynced() {
    clearSynced()
  }

  function discardItem(id: string) {
    useSyncStore.getState().discardItem(id)
  }

  return {
    queue,
    discardItem,
    pendingCount,
    hasPending,
    isSyncing,
    lastSyncAt,
    networkAvailable,
    pendingItems,
    errorItems,
    enqueueOrder,
    syncNow,
    retryItem,
    dismissSynced,
  }
}
