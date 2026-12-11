import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncStore, selectPendingCount, selectHasPending, selectOwnQueue } from '../syncStore'
import type { SyncQueueItem } from '../../types/sync'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)

function getStore() {
  return useSyncStore.getState()
}

beforeEach(() => {
  useSyncStore.setState({ queue: [], isSyncing: false, lastSyncAt: null, networkAvailable: true })
  jest.clearAllMocks()
})

describe('enqueue', () => {
  it('adiciona item com status pending', () => {
    const id = getStore().enqueue('order', { customerId: 'c1' })
    const item = useSyncStore.getState().queue.find((i) => i.id === id)
    expect(item).toBeDefined()
    expect(item?.status).toBe('pending')
    expect(item?.attempts).toBe(0)
    expect(item?.maxAttempts).toBe(5)
    expect(item?.lastError).toBeNull()
    expect(item?.syncedAt).toBeNull()
  })

  it('gera id único para cada item', () => {
    const id1 = getStore().enqueue('order', {})
    const id2 = getStore().enqueue('order', {})
    expect(id1).not.toBe(id2)
  })
})

describe('markSynced', () => {
  it('atualiza status para synced e seta syncedAt', () => {
    const id = getStore().enqueue('order', {})
    getStore().markSynced(id)
    const item = useSyncStore.getState().queue.find((i) => i.id === id)
    expect(item?.status).toBe('synced')
    expect(item?.syncedAt).not.toBeNull()
  })

  it('atualiza lastSyncAt no store', () => {
    const id = getStore().enqueue('order', {})
    getStore().markSynced(id)
    expect(useSyncStore.getState().lastSyncAt).not.toBeNull()
  })
})

describe('markError', () => {
  it('incrementa attempts e salva lastError', () => {
    const id = getStore().enqueue('order', {})
    getStore().markError(id, 'timeout')
    const item = useSyncStore.getState().queue.find((i) => i.id === id)
    expect(item?.status).toBe('error')
    expect(item?.attempts).toBe(1)
    expect(item?.lastError).toBe('timeout')
  })

  it('incrementa attempts a cada chamada', () => {
    const id = getStore().enqueue('order', {})
    getStore().markError(id, 'err1')
    getStore().markError(id, 'err2')
    const item = useSyncStore.getState().queue.find((i) => i.id === id)
    expect(item?.attempts).toBe(2)
    expect(item?.lastError).toBe('err2')
  })
})

describe('pendingCount', () => {
  it('conta itens pending e error com attempts < maxAttempts', () => {
    const _id1 = getStore().enqueue('order', {})
    const id2 = getStore().enqueue('order', {})
    getStore().markError(id2, 'err')

    const count = selectPendingCount(useSyncStore.getState())
    expect(count).toBe(2)
  })

  it('não conta itens synced', () => {
    const id = getStore().enqueue('order', {})
    getStore().markSynced(id)
    expect(selectPendingCount(useSyncStore.getState())).toBe(0)
  })

  it('não conta itens error com attempts >= maxAttempts', () => {
    const id = getStore().enqueue('order', {})
    for (let i = 0; i < 5; i++) getStore().markError(id, 'err')
    expect(selectPendingCount(useSyncStore.getState())).toBe(0)
  })
})

describe('hasPending', () => {
  it('retorna true quando há itens pendentes', () => {
    getStore().enqueue('order', {})
    expect(selectHasPending(useSyncStore.getState())).toBe(true)
  })

  it('retorna false quando fila está vazia', () => {
    expect(selectHasPending(useSyncStore.getState())).toBe(false)
  })
})

describe('clearSynced', () => {
  it('remove apenas itens synced', () => {
    const id1 = getStore().enqueue('order', {})
    const id2 = getStore().enqueue('order', {})
    getStore().markSynced(id1)
    getStore().clearSynced()
    const ids = useSyncStore.getState().queue.map((i) => i.id)
    expect(ids).not.toContain(id1)
    expect(ids).toContain(id2)
  })
})

describe('persist', () => {
  it('chama AsyncStorage.setItem ao mudar o estado', async () => {
    getStore().enqueue('order', { test: true })
    await new Promise((r) => setTimeout(r, 50))
    expect(AsyncStorage.setItem).toHaveBeenCalled()
  })
})

describe('dono da fila (aparelho compartilhado)', () => {
  it('o item leva o id de quem o criou e só o dono o vê', () => {
    getStore().setOwner('ana')
    const id = getStore().enqueue('order', { customerId: 'c1' })
    expect(getStore().queue.find((i) => i.id === id)?.userId).toBe('ana')
    expect(selectPendingCount(getStore())).toBe(1)

    // Outro usuário no mesmo aparelho: a fila da Ana não aparece nem é enviada
    getStore().setOwner('bia')
    expect(selectPendingCount(getStore())).toBe(0)
    expect(selectOwnQueue(getStore())).toEqual([])

    // A Ana volta e encontra o pedido dela
    getStore().setOwner('ana')
    expect(selectPendingCount(getStore())).toBe(1)
  })
})

describe('discardItem', () => {
  it('tira só o item indicado da fila', () => {
    const keep = getStore().enqueue('order', { customerId: 'c1' })
    const drop = getStore().enqueue('visit', { clientId: 'v1' })
    getStore().markFailedPermanently(drop, 'Inteligência não habilitada para esta empresa')

    getStore().discardItem(drop)

    const ids = useSyncStore.getState().queue.map((i) => i.id)
    expect(ids).toEqual([keep])
  })
})

// Plano 030: o pedido recusado tem saída na tela Pendentes
describe('discardItem — pedido esgotado', () => {
  it('tira o pedido que o app parou de tentar e para de contá-lo', () => {
    const keep = getStore().enqueue('order', { customerId: 'c1' })
    const drop = getStore().enqueue('order', { customerId: 'c2' })
    getStore().markFailedPermanently(drop, 'Um ou mais produtos não foram encontrados')
    expect(selectPendingCount(getStore())).toBe(1)

    getStore().discardItem(drop)

    expect(useSyncStore.getState().queue.map((i) => i.id)).toEqual([keep])
    expect(selectPendingCount(getStore())).toBe(1)
  })
})

// Plano 017: empresa suspensa não é falha do item
describe('requeue', () => {
  it('volta o item a pending com o erro, sem somar tentativa', () => {
    const id = getStore().enqueue('order', { customerId: 'c1' })
    getStore().markSyncing(id)
    getStore().requeue(id, 'Acesso da empresa suspenso. Fale com o administrador.')

    const item = useSyncStore.getState().queue.find((i) => i.id === id)
    expect(item).toMatchObject({
      status: 'pending',
      attempts: 0,
      lastError: 'Acesso da empresa suspenso. Fale com o administrador.',
    })
    expect(selectPendingCount(getStore())).toBe(1)
  })

  it('não mexe nas tentativas já gastas por outro erro', () => {
    const id = getStore().enqueue('order', {})
    getStore().markError(id, 'network error')
    getStore().requeue(id, 'suspenso')
    expect(useSyncStore.getState().queue.find((i) => i.id === id)?.attempts).toBe(1)
  })
})

// Plano 030: a fila não cresce para sempre, e a visita de hoje fica
describe('poda dos enviados', () => {
  const NOW = new Date('2026-12-11T15:00:00.000Z')
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString()

  function item(id: string, overrides: Partial<SyncQueueItem>): SyncQueueItem {
    return {
      id,
      type: 'order',
      payload: {},
      status: 'synced',
      attempts: 0,
      maxAttempts: 5,
      lastError: null,
      createdAt: daysAgo(0),
      syncedAt: daysAgo(0),
      ...overrides,
    }
  }

  it('pruneSynced tira o enviado há 8 dias e mantém o de 1 dia, a visita de hoje, pending e error', () => {
    useSyncStore.setState({
      queue: [
        item('old-order', { createdAt: daysAgo(8), syncedAt: daysAgo(8) }),
        item('old-visit', { type: 'visit', createdAt: daysAgo(8), syncedAt: daysAgo(8) }),
        item('recent', { createdAt: daysAgo(1), syncedAt: daysAgo(1) }),
        item('today-visit', { type: 'visit' }),
        item('pending', { status: 'pending', createdAt: daysAgo(30), syncedAt: null }),
        item('error', { status: 'error', attempts: 5, createdAt: daysAgo(30), syncedAt: null }),
      ],
    })

    getStore().pruneSynced(NOW)

    expect(useSyncStore.getState().queue.map((i) => i.id)).toEqual([
      'recent',
      'today-visit',
      'pending',
      'error',
    ])
  })

  it('pruneSynced sem nada a podar não regrava a fila', async () => {
    useSyncStore.setState({ queue: [item('recent', { syncedAt: daysAgo(1) })] })
    await new Promise((r) => setTimeout(r, 10))
    ;(AsyncStorage.setItem as jest.Mock).mockClear()

    getStore().pruneSynced(NOW)
    await new Promise((r) => setTimeout(r, 10))

    expect(AsyncStorage.setItem).not.toHaveBeenCalled()
  })

  it('clearSynced mantém a visita de hoje, que marca a parada como "Visitado"', () => {
    const order = getStore().enqueue('order', { customerId: 'c1' })
    const visit = getStore().enqueue('visit', { clientId: 'v1', planItemId: 'p1' })
    const pending = getStore().enqueue('order', { customerId: 'c2' })
    getStore().markSynced(order)
    getStore().markSynced(visit)
    useSyncStore.setState((s) => ({
      queue: [
        ...s.queue,
        item('yesterday-visit', { type: 'visit', createdAt: daysAgo(2), syncedAt: daysAgo(2) }),
      ],
    }))

    getStore().clearSynced()

    expect(useSyncStore.getState().queue.map((i) => i.id)).toEqual([visit, pending])
  })
})
