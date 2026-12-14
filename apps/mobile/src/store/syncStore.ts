import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import AsyncStorage from '@react-native-async-storage/async-storage'
import type { SyncQueueItem, SyncStatus } from '../types/sync'
import { saoPauloYmd } from '../utils/calendar'

function generateId(): string {
  const bytes = new Uint8Array(16)
  // Sem crypto disponível o enqueue não pode falhar — perderia o pedido offline
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// Enviados ficam 7 dias na lista "Sincronizados" (plano 030); antes a fila só
// crescia, e o persist regravava tudo a cada mudança
const SYNCED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Visita de hoje (dia de São Paulo) fica na fila mesmo enviada: é ela que
 * marca a parada como "Visitado" na Rota (visitMarksByItem). Sem ela o
 * "Cheguei" voltava e gerava visita em dobro.
 */
function isTodayVisit(item: SyncQueueItem, today: string): boolean {
  return item.type === 'visit' && saoPauloYmd(new Date(item.createdAt)) === today
}

/** Tira os enviados há mais de 7 dias; nunca toca item que não foi enviado */
export function pruneSyncedQueue(queue: SyncQueueItem[], now: Date): SyncQueueItem[] {
  const today = saoPauloYmd(now)
  const cutoff = now.getTime() - SYNCED_RETENTION_MS
  return queue.filter((item) => {
    if (item.status !== 'synced' || isTodayVisit(item, today)) return true
    const syncedAt = new Date(item.syncedAt ?? item.createdAt).getTime()
    return !(syncedAt < cutoff)
  })
}

interface SyncStoreState {
  queue: SyncQueueItem[]
  /**
   * Usuário logado — a fila é do aparelho, e a API grava o pedido em nome de
   * quem envia: cada item leva o id de quem o criou e só o dono vê e envia.
   * Mantido pelo auth.store a cada troca de sessão.
   */
  ownerId: string | null
  isSyncing: boolean
  lastSyncAt: string | null
  networkAvailable: boolean
  justSyncedOrderAt: string | null

  enqueue: (type: SyncQueueItem['type'], payload: unknown) => string
  setOwner: (ownerId: string | null) => void
  markSyncing: (id: string) => void
  markSynced: (id: string) => void
  markError: (id: string, error: string) => void
  markFailedPermanently: (id: string, error: string) => void
  /**
   * Volta o item para a fila sem gastar tentativa (plano 017): a empresa está
   * suspensa, não é falha do item — ele sai quando o acesso voltar
   */
  requeue: (id: string, error: string) => void
  setNetworkAvailable: (available: boolean) => void
  /** Botão "Limpar sincronizados": tira os enviados, menos as visitas de hoje */
  clearSynced: () => void
  /** Tira os enviados há mais de 7 dias (visitas de hoje ficam) — plano 030 */
  pruneSynced: (now?: Date) => void
  /**
   * Tira um item da fila de vez — a tela oferece para o que o app parou de
   * tentar; no pedido, com confirmação explícita de que ele não foi gravado
   * (plano 030)
   */
  discardItem: (id: string) => void
  setIsSyncing: (value: boolean) => void
  setLastSyncAt: (at: string) => void
  clearJustSyncedOrder: () => void
}

export const useSyncStore = create<SyncStoreState>()(
  persist(
    (set, get) => ({
      queue: [],
      ownerId: null,
      isSyncing: false,
      lastSyncAt: null,
      networkAvailable: true,
      justSyncedOrderAt: null,

      enqueue: (type, payload) => {
        const id = generateId()
        const item: SyncQueueItem = {
          id,
          type,
          payload,
          status: 'pending',
          attempts: 0,
          maxAttempts: 5,
          lastError: null,
          createdAt: new Date().toISOString(),
          syncedAt: null,
          userId: get().ownerId ?? undefined,
        }
        set((s) => ({ queue: [...s.queue, item] }))
        return id
      },

      setOwner: (ownerId) => set({ ownerId }),

      markSyncing: (id) =>
        set((s) => ({
          queue: s.queue.map((item) =>
            item.id === id ? { ...item, status: 'syncing' as SyncStatus } : item
          ),
        })),

      markSynced: (id) =>
        set((s) => {
          const syncedItem = s.queue.find((i) => i.id === id)
          return {
            queue: s.queue.map((item) =>
              item.id === id
                ? { ...item, status: 'synced' as SyncStatus, syncedAt: new Date().toISOString() }
                : item
            ),
            lastSyncAt: new Date().toISOString(),
            justSyncedOrderAt:
              syncedItem?.type === 'order' ? new Date().toISOString() : s.justSyncedOrderAt,
          }
        }),

      markFailedPermanently: (id, error) =>
        set((s) => ({
          queue: s.queue.map((item) =>
            item.id === id
              ? {
                  ...item,
                  status: 'error' as SyncStatus,
                  attempts: item.maxAttempts,
                  lastError: error,
                }
              : item
          ),
        })),

      markError: (id, error) =>
        set((s) => ({
          queue: s.queue.map((item) =>
            item.id === id
              ? {
                  ...item,
                  status: 'error' as SyncStatus,
                  attempts: item.attempts + 1,
                  lastError: error,
                }
              : item
          ),
        })),

      requeue: (id, error) =>
        set((s) => ({
          queue: s.queue.map((item) =>
            item.id === id ? { ...item, status: 'pending' as SyncStatus, lastError: error } : item
          ),
        })),

      setNetworkAvailable: (available) => set({ networkAvailable: available }),

      clearSynced: () =>
        set((s) => {
          const today = saoPauloYmd()
          return {
            queue: s.queue.filter((item) => item.status !== 'synced' || isTodayVisit(item, today)),
          }
        }),

      // Sem nada a podar, nem chama o set: o persist regravaria a fila inteira
      pruneSynced: (now = new Date()) => {
        const { queue } = get()
        const pruned = pruneSyncedQueue(queue, now)
        if (pruned.length !== queue.length) set({ queue: pruned })
      },

      discardItem: (id) => set((s) => ({ queue: s.queue.filter((item) => item.id !== id) })),

      setIsSyncing: (value) => set({ isSyncing: value }),

      setLastSyncAt: (at) => set({ lastSyncAt: at }),

      clearJustSyncedOrder: () => set({ justSyncedOrderAt: null }),
    }),
    {
      name: 'addere-sync-queue',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        queue: state.queue,
        ownerId: state.ownerId,
        lastSyncAt: state.lastSyncAt,
      }),
      // Se o app morreu no meio de um envio, o item ficou 'syncing' no storage;
      // sem este reset ele nunca mais entraria no filtro de processamento
      onRehydrateStorage: () => (state) => {
        if (!state) return
        state.queue = pruneSyncedQueue(
          state.queue
            // Itens de antes da fila ter dono não têm como ser atribuídos a
            // ninguém — ficariam invisíveis para sempre
            .filter((item) => item.userId)
            .map((item) =>
              item.status === 'syncing' ? { ...item, status: 'pending' as SyncStatus } : item
            ),
          new Date()
        )
      },
    }
  )
)

/** Só os itens do usuário logado — o resto da fila é de outra sessão. */
export const selectOwnQueue = (state: SyncStoreState) =>
  state.queue.filter((item) => (item.userId ?? null) === state.ownerId)

export const selectPendingCount = (state: SyncStoreState) =>
  selectOwnQueue(state).filter(
    (item) =>
      item.status === 'pending' || (item.status === 'error' && item.attempts < item.maxAttempts)
  ).length

export const selectHasPending = (state: SyncStoreState) => selectPendingCount(state) > 0

export const selectPendingItems = (state: SyncStoreState) =>
  selectOwnQueue(state).filter(
    (item) =>
      item.status === 'pending' ||
      item.status === 'syncing' ||
      (item.status === 'error' && item.attempts < item.maxAttempts)
  )

export const selectErrorItems = (state: SyncStoreState) =>
  selectOwnQueue(state).filter((item) => item.status === 'error')
