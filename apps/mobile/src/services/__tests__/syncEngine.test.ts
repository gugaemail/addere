import {
  blockedByPendingVisit,
  getSyncDelay,
  isPermanentRejection,
  processSyncQueue,
  startSyncListener,
} from '../syncEngine'
import { useSyncStore } from '../../store/syncStore'
import type { SyncQueueItem } from '../../types/sync'

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('../../lib/api', () => ({
  api: { post: jest.fn(), patch: jest.fn() },
}))
jest.mock('../../lib/query-client', () => ({
  queryClient: { invalidateQueries: jest.fn() },
}))
// A fila só anda com a sessão do dono (plano 030): o syncEngine lê a sessão
// do auth.store. O mock evita carregar axios, SecureStore e env no teste.
const mockSession: {
  hydrated: boolean
  accessToken: string | null
  user: { id: string } | null
} = { hydrated: true, accessToken: 'token', user: { id: 'u1' } }
jest.mock('../../store/auth.store', () => ({
  useAuthStore: { getState: () => mockSession },
}))
// isConnected pode vir null quando o NetInfo não consegue determinar o estado
type NetInfoListener = (state: { isConnected: boolean | null }) => void
const mockNetInfoAddEventListener = jest.fn((_cb: NetInfoListener): (() => void) => jest.fn())
jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: (cb: NetInfoListener) => mockNetInfoAddEventListener(cb),
}))
jest.mock('../pilotTracking', () => ({
  pilotTracker: {
    track: jest.fn(),
    getOrderDuration: jest.fn().mockReturnValue(0),
    startOrderTimer: jest.fn(),
  },
}))

import { AppState } from 'react-native'
import { focusManager, onlineManager } from '@tanstack/react-query'
import { api } from '../../lib/api'

const mockPost = api.post as jest.Mock
const mockPatch = api.patch as jest.Mock

const validPayload = { customerId: 'c1', branchId: 'b1', items: [{ productId: 'p1', quantity: 1 }] }

function resetStore(overrides = {}) {
  Object.assign(mockSession, { hydrated: true, accessToken: 'token', user: { id: 'u1' } })
  useSyncStore.setState({
    queue: [],
    ownerId: 'u1',
    isSyncing: false,
    lastSyncAt: null,
    networkAvailable: true,
    ...overrides,
  })
}

beforeEach(() => {
  resetStore()
  mockPost.mockReset()
  mockPatch.mockReset()
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('getSyncDelay', () => {
  it('retorna 0 para 0 tentativas', () => expect(getSyncDelay(0)).toBe(0))
  it('retorna 1000 para 1 tentativa', () => expect(getSyncDelay(1)).toBe(1_000))
  it('retorna 2000 para 2 tentativas', () => expect(getSyncDelay(2)).toBe(2_000))
  it('retorna 4000 para 3 tentativas', () => expect(getSyncDelay(3)).toBe(4_000))
  it('retorna 8000 para 4 tentativas', () => expect(getSyncDelay(4)).toBe(8_000))
  it('retorna 30000 para 5+ tentativas', () => {
    expect(getSyncDelay(5)).toBe(30_000)
    expect(getSyncDelay(10)).toBe(30_000)
  })
})

describe('processSyncQueue', () => {
  it('4xx (ex.: 422) falha de vez: sem retentativa e cache do handler invalidado', async () => {
    const { queryClient } = jest.requireMock('../../lib/query-client') as {
      queryClient: { invalidateQueries: jest.Mock }
    }
    queryClient.invalidateQueries.mockClear()
    mockPost.mockRejectedValue({ response: { status: 422, data: { message: 'Item de plano não pertence ao seu plano' } } })
    useSyncStore.getState().enqueue('order', validPayload)
    await processSyncQueue()
    const [item] = useSyncStore.getState().queue
    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(item.status).toBe('error')
    expect(item.attempts).toBe(item.maxAttempts)
    expect(item.lastError).toContain('Item de plano')
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['orders'] })
  })

  it('401 continua transitório: entra no retry normal', async () => {
    mockPost.mockRejectedValue({ response: { status: 401, data: { message: 'expirado' } } })
    useSyncStore.getState().enqueue('order', validPayload)
    await processSyncQueue()
    const [item] = useSyncStore.getState().queue
    expect(item.status).toBe('error')
    expect(item.attempts).toBe(1)
  })

  it('não processa se offline', async () => {
    resetStore({ networkAvailable: false })
    useSyncStore.getState().enqueue('order', {})
    await processSyncQueue()
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('não processa se já está sincronizando', async () => {
    resetStore({ isSyncing: true })
    useSyncStore.getState().enqueue('order', {})
    await processSyncQueue()
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('não processa se fila está vazia', async () => {
    await processSyncQueue()
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('marca como synced após sucesso', async () => {
    mockPost.mockResolvedValueOnce({ data: { id: 'order-1' } })
    const id = useSyncStore.getState().enqueue('order', validPayload)
    await processSyncQueue()
    const item = useSyncStore.getState().queue.find((i) => i.id === id)
    expect(item?.status).toBe('synced')
  })

  it('marca como error após falha', async () => {
    mockPost.mockRejectedValueOnce(new Error('network error'))
    const id = useSyncStore.getState().enqueue('order', validPayload)
    await processSyncQueue()
    const item = useSyncStore.getState().queue.find((i) => i.id === id)
    expect(item?.status).toBe('error')
    expect(item?.attempts).toBe(1)
    expect(item?.lastError).toBe('network error')
  })

  it('processa múltiplos itens sequencialmente', async () => {
    const callOrder: string[] = []
    mockPost.mockImplementation((_url: string, data: { customerId?: string }) => {
      callOrder.push(data?.customerId ?? '?')
      return Promise.resolve({ data: {} })
    })

    useSyncStore.getState().enqueue('order', { ...validPayload, customerId: 'first' })
    useSyncStore.getState().enqueue('order', { ...validPayload, customerId: 'second' })

    await processSyncQueue()

    expect(callOrder).toEqual(['first', 'second'])
    expect(mockPost).toHaveBeenCalledTimes(2)
  })

  it('não tenta item com error e attempts >= maxAttempts', async () => {
    const id = useSyncStore.getState().enqueue('order', {})
    for (let i = 0; i < 5; i++) useSyncStore.getState().markError(id, 'err')
    await processSyncQueue()
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('reseta isSyncing para false mesmo após erro', async () => {
    mockPost.mockRejectedValueOnce(new Error('crash'))
    useSyncStore.getState().enqueue('order', {})
    await processSyncQueue()
    expect(useSyncStore.getState().isSyncing).toBe(false)
  })

  it('reprocessa item error com attempts < maxAttempts', async () => {
    jest.useRealTimers()
    mockPost.mockResolvedValueOnce({ data: {} })
    const id = useSyncStore.getState().enqueue('order', validPayload)
    // força estado de erro sem incrementar attempts (para manter delay=0)
    useSyncStore.setState((s) => ({
      queue: s.queue.map((i) =>
        i.id === id ? { ...i, status: 'error' as const, attempts: 0 } : i
      ),
    }))
    await processSyncQueue()
    const item = useSyncStore.getState().queue.find((i) => i.id === id)
    expect(item?.status).toBe('synced')
    jest.useFakeTimers()
  })
})

describe('startSyncListener', () => {
  let appStateSpy: jest.SpyInstance

  beforeEach(() => {
    mockNetInfoAddEventListener.mockReset()
    mockNetInfoAddEventListener.mockReturnValue(jest.fn())
    appStateSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockReturnValue({ remove: jest.fn() } as ReturnType<typeof AppState.addEventListener>)
  })

  afterEach(() => {
    appStateSpy.mockRestore()
  })

  it('registra listener no NetInfo ao iniciar', () => {
    const cleanup = startSyncListener()
    expect(mockNetInfoAddEventListener).toHaveBeenCalledTimes(1)
    cleanup()
  })

  it('registra listener no AppState ao iniciar', () => {
    const cleanup = startSyncListener()
    expect(appStateSpy).toHaveBeenCalledWith('change', expect.any(Function))
    cleanup()
  })

  it('chama processSyncQueue quando network fica disponível', async () => {
    jest.useRealTimers()
    let netInfoCallback: ((state: { isConnected: boolean }) => void) | null = null
    mockNetInfoAddEventListener.mockImplementation(
      (cb: (state: { isConnected: boolean }) => void) => {
        netInfoCallback = cb
        return jest.fn()
      }
    )
    mockPost.mockResolvedValue({ data: {} })
    useSyncStore.getState().enqueue('order', validPayload)

    const cleanup = startSyncListener()
    netInfoCallback!({ isConnected: true })
    await new Promise((r) => setTimeout(r, 50))

    expect(mockPost).toHaveBeenCalled()
    cleanup()
    jest.useFakeTimers()
  })

  it('estado indeterminado do NetInfo não é tratado como offline', async () => {
    // isConnected null (o NetInfo não sabe) fazia a fila parar de esvaziar com
    // rede boa — o app ficava marcado "Offline" e as visitas nunca subiam.
    jest.useRealTimers()
    let netInfoCallback: ((state: { isConnected: boolean | null }) => void) | null = null
    mockNetInfoAddEventListener.mockImplementation(
      (cb: (state: { isConnected: boolean | null }) => void) => {
        netInfoCallback = cb
        return jest.fn()
      }
    )
    mockPost.mockResolvedValue({ data: {} })
    useSyncStore.getState().enqueue('order', validPayload)

    const cleanup = startSyncListener()
    netInfoCallback!({ isConnected: null })
    await new Promise((r) => setTimeout(r, 50))

    expect(useSyncStore.getState().networkAvailable).toBe(true)
    expect(mockPost).toHaveBeenCalled()
    cleanup()
    jest.useFakeTimers()
  })

  it('isConnected false explícito continua marcando offline', async () => {
    jest.useRealTimers()
    let netInfoCallback: ((state: { isConnected: boolean }) => void) | null = null
    mockNetInfoAddEventListener.mockImplementation(
      (cb: (state: { isConnected: boolean }) => void) => {
        netInfoCallback = cb
        return jest.fn()
      }
    )

    const cleanup = startSyncListener()
    netInfoCallback!({ isConnected: false })

    expect(useSyncStore.getState().networkAvailable).toBe(false)
    cleanup()
    jest.useFakeTimers()
  })

  it('chama processSyncQueue quando app volta ao foreground', async () => {
    jest.useRealTimers()
    let appStateCallback: ((state: string) => void) | null = null
    appStateSpy.mockImplementation((_event: string, cb: (state: string) => void) => {
      appStateCallback = cb
      return { remove: jest.fn() }
    })
    mockPost.mockResolvedValue({ data: {} })
    useSyncStore.getState().enqueue('order', validPayload)

    const cleanup = startSyncListener()
    appStateCallback!('active')
    await new Promise((r) => setTimeout(r, 50))

    expect(mockPost).toHaveBeenCalled()
    cleanup()
    jest.useFakeTimers()
  })

  // Plano 036: o React Query sabe da rede e do foco pelo mesmo listener
  it('NetInfo avisa o onlineManager: false explícito desliga, null continua online', () => {
    let netInfoCallback: ((state: { isConnected: boolean | null }) => void) | null = null
    mockNetInfoAddEventListener.mockImplementation(
      (cb: (state: { isConnected: boolean | null }) => void) => {
        netInfoCallback = cb
        return jest.fn()
      }
    )
    const cleanup = startSyncListener()

    netInfoCallback!({ isConnected: false })
    expect(onlineManager.isOnline()).toBe(false)
    netInfoCallback!({ isConnected: null })
    expect(onlineManager.isOnline()).toBe(true)

    cleanup()
  })

  it('AppState avisa o focusManager', () => {
    let appStateCallback: ((state: string) => void) | null = null
    appStateSpy.mockImplementation((_event: string, cb: (state: string) => void) => {
      appStateCallback = cb
      return { remove: jest.fn() }
    })
    const cleanup = startSyncListener()

    appStateCallback!('background')
    expect(focusManager.isFocused()).toBe(false)
    appStateCallback!('active')
    expect(focusManager.isFocused()).toBe(true)

    cleanup()
  })

  it('cleanup remove listener do NetInfo e do AppState', () => {
    const mockNetInfoUnsub = jest.fn()
    const mockAppStateRemove = jest.fn()
    mockNetInfoAddEventListener.mockReturnValue(mockNetInfoUnsub)
    appStateSpy.mockReturnValue({ remove: mockAppStateRemove })

    const cleanup = startSyncListener()
    cleanup()

    expect(mockNetInfoUnsub).toHaveBeenCalled()
    expect(mockAppStateRemove).toHaveBeenCalled()
  })
})

// Plano 017: empresa suspensa (403 COMPANY_BLOCKED) não é rejeição do item —
// ele espera na fila sem gastar tentativa, e a fila para no primeiro
describe('empresa suspensa (COMPANY_BLOCKED)', () => {
  const blocked = {
    response: {
      status: 403,
      data: {
        code: 'COMPANY_BLOCKED',
        reason: 'OVERDUE',
        message: 'Acesso da empresa suspenso. Fale com o administrador.',
      },
    },
  }

  it('isPermanentRejection: 403 COMPANY_BLOCKED → false; 403 sem código e 422 → true; 401 → false', () => {
    expect(isPermanentRejection(blocked)).toBe(false)
    expect(
      isPermanentRejection({
        response: { status: 403, data: { message: 'Permissão insuficiente' } },
      })
    ).toBe(true)
    expect(isPermanentRejection({ response: { status: 422, data: {} } })).toBe(true)
    expect(isPermanentRejection({ response: { status: 401, data: {} } })).toBe(false)
  })

  it('o primeiro volta a pending sem gastar tentativa e o segundo nem é enviado', async () => {
    mockPost.mockRejectedValue(blocked)
    const first = useSyncStore.getState().enqueue('order', { ...validPayload, customerId: 'first' })
    const second = useSyncStore
      .getState()
      .enqueue('order', { ...validPayload, customerId: 'second' })

    await processSyncQueue()

    expect(mockPost).toHaveBeenCalledTimes(1)
    const queue = useSyncStore.getState().queue
    const a = queue.find((i) => i.id === first)
    const b = queue.find((i) => i.id === second)
    expect(a).toMatchObject({ status: 'pending', attempts: 0 })
    expect(a?.lastError).toContain('suspenso')
    expect(b).toMatchObject({ status: 'pending', attempts: 0, lastError: null })
    expect(useSyncStore.getState().isSyncing).toBe(false)
  })

  it('várias rodadas bloqueadas não esgotam o item: ele sai quando o acesso voltar', async () => {
    mockPost.mockRejectedValue(blocked)
    const id = useSyncStore.getState().enqueue('order', validPayload)
    for (let i = 0; i < 8; i++) await processSyncQueue()
    expect(useSyncStore.getState().queue.find((q) => q.id === id)).toMatchObject({
      status: 'pending',
      attempts: 0,
    })

    mockPost.mockResolvedValueOnce({ data: { id: 'order-1' } })
    await processSyncQueue()
    expect(useSyncStore.getState().queue.find((q) => q.id === id)?.status).toBe('synced')
  })
})

// Plano 030: a fila só anda com a sessão do dono
describe('sessão da fila', () => {
  it('sessão ainda não hidratada: nenhum envio', async () => {
    mockSession.hydrated = false
    useSyncStore.getState().enqueue('order', validPayload)
    await processSyncQueue()
    expect(mockPost).not.toHaveBeenCalled()
    expect(useSyncStore.getState().isSyncing).toBe(false)
  })

  it('sem token ou com outro usuário logado: nenhum envio', async () => {
    useSyncStore.getState().enqueue('order', validPayload)
    mockSession.accessToken = null
    await processSyncQueue()
    mockSession.accessToken = 'token'
    mockSession.user = { id: 'u2' }
    await processSyncQueue()
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('dono trocado no meio do flush: o segundo item não sai com o token do outro', async () => {
    mockPost.mockImplementationOnce(async () => {
      // Logout de A e login de B enquanto o primeiro envio estava no ar
      mockSession.user = { id: 'u2' }
      useSyncStore.getState().setOwner('u2')
      return { data: {} }
    })
    useSyncStore.getState().enqueue('order', { ...validPayload, customerId: 'first' })
    const second = useSyncStore
      .getState()
      .enqueue('order', { ...validPayload, customerId: 'second' })

    await processSyncQueue()

    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(useSyncStore.getState().queue.find((i) => i.id === second)?.status).toBe('pending')
    expect(useSyncStore.getState().isSyncing).toBe(false)
  })

  it('item descartado no meio do flush não é enviado', async () => {
    let secondId = ''
    mockPost.mockImplementationOnce(async () => {
      useSyncStore.getState().discardItem(secondId)
      return { data: {} }
    })
    useSyncStore.getState().enqueue('order', { ...validPayload, customerId: 'first' })
    secondId = useSyncStore.getState().enqueue('order', { ...validPayload, customerId: 'second' })

    await processSyncQueue()

    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(mockPost.mock.calls[0][1]).toMatchObject({ customerId: 'first' })
  })
})

// Plano 030: o resultado da visita (PATCH) espera a visita chegar ao servidor
describe('resultado da visita espera a visita', () => {
  const visitPayload = {
    clientId: 'v1',
    customerCode: '000123',
    loja: '01',
    arrivedAt: '2026-12-11T12:00:00.000Z',
  }
  const resultPayload = { clientId: 'v1', result: 'NO_ORDER' }

  function queueItem(overrides: Partial<SyncQueueItem>): SyncQueueItem {
    return {
      id: 'x',
      type: 'visit',
      payload: visitPayload,
      status: 'pending',
      attempts: 0,
      maxAttempts: 5,
      lastError: null,
      createdAt: '2026-12-11T12:00:00.000Z',
      syncedAt: null,
      ...overrides,
    }
  }

  it('blockedByPendingVisit: visita pendente bloqueia; enviada ou ausente, não', () => {
    const result = queueItem({ id: 'r', type: 'visitResult', payload: resultPayload })
    expect(blockedByPendingVisit(result, [queueItem({ id: 'v' }), result])).toBe(true)
    expect(blockedByPendingVisit(result, [queueItem({ id: 'v', status: 'synced' }), result])).toBe(
      false
    )
    expect(blockedByPendingVisit(result, [result])).toBe(false)
    // Outro tipo nunca é bloqueado
    expect(blockedByPendingVisit(queueItem({ id: 'v' }), [queueItem({ id: 'v' })])).toBe(false)
  })

  it('visita que falha por rede segura o PATCH do resultado no mesmo flush', async () => {
    mockPost.mockRejectedValueOnce(new Error('network error'))
    useSyncStore.getState().enqueue('visit', visitPayload)
    const resultId = useSyncStore.getState().enqueue('visitResult', resultPayload)

    await processSyncQueue()

    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(mockPatch).not.toHaveBeenCalled()
    expect(useSyncStore.getState().queue.find((i) => i.id === resultId)).toMatchObject({
      status: 'pending',
      attempts: 0,
    })
  })

  it('404 no resultado com a visita ainda não enviada (fora da fila) é espera, não recusa', async () => {
    mockPatch.mockRejectedValueOnce({
      response: { status: 404, data: { message: 'Visita não encontrada' } },
    })
    const resultId = useSyncStore.getState().enqueue('visitResult', resultPayload)

    await processSyncQueue()

    expect(useSyncStore.getState().queue.find((i) => i.id === resultId)).toMatchObject({
      status: 'error',
      attempts: 1,
    })
  })

  it('404 no resultado com a visita esgotada na fila também é espera', async () => {
    const visitId = useSyncStore.getState().enqueue('visit', visitPayload)
    useSyncStore.getState().markFailedPermanently(visitId, 'recusada')
    mockPatch.mockRejectedValueOnce({ response: { status: 404, data: {} } })
    const resultId = useSyncStore.getState().enqueue('visitResult', resultPayload)

    await processSyncQueue()

    expect(mockPatch).toHaveBeenCalledTimes(1)
    expect(useSyncStore.getState().queue.find((i) => i.id === resultId)).toMatchObject({
      status: 'error',
      attempts: 1,
    })
  })

  it('404 com a visita já enviada: o servidor fundiu as duas — recusa com o motivo', async () => {
    const visitId = useSyncStore.getState().enqueue('visit', visitPayload)
    useSyncStore.getState().markSynced(visitId)
    mockPatch.mockRejectedValueOnce({ response: { status: 404, data: {} } })
    const resultId = useSyncStore.getState().enqueue('visitResult', resultPayload)

    await processSyncQueue()

    const item = useSyncStore.getState().queue.find((i) => i.id === resultId)
    expect(item?.status).toBe('error')
    expect(item?.attempts).toBe(item?.maxAttempts)
    expect(item?.lastError).toBe(
      'Visita registrada em dobro no mesmo dia; o resultado ficou na primeira'
    )
  })
})
