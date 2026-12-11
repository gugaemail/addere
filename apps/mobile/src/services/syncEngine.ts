import { AppState, AppStateStatus } from 'react-native'
import NetInfo from '@react-native-community/netinfo'
import { focusManager, onlineManager } from '@tanstack/react-query'
import * as Sentry from '@sentry/react-native'
import { isCompanyBlockedError } from '@addere/types'
import { getApiErrorMessage } from '../lib/errors'
import { queryClient } from '../lib/query-client'
import { useAuthStore } from '../store/auth.store'
import { selectOwnQueue, useSyncStore } from '../store/syncStore'
import { pilotTracker } from './pilotTracking'
import { syncHandlers } from './syncHandlers'
import type { SyncQueueItem } from '../types/sync'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function getSyncDelay(attempts: number): number {
  if (attempts === 0) return 0
  if (attempts >= 5) return 30_000
  return 1_000 * Math.pow(2, attempts - 1)
}

const TRANSIENT_4XX = new Set([401, 408, 429])

const statusOf = (err: unknown) =>
  (err as { response?: { status?: unknown } } | null)?.response?.status

export function isPermanentRejection(err: unknown): boolean {
  // 403 COMPANY_BLOCKED (plano 017): a empresa está suspensa, o item não tem
  // nada de errado — ele espera na fila até o acesso voltar
  if (isCompanyBlockedError(err)) return false
  const status = statusOf(err)
  return typeof status === 'number' && status >= 400 && status < 500 && !TRANSIENT_4XX.has(status)
}

const clientIdOf = (item: SyncQueueItem) =>
  (item.payload as { clientId?: unknown } | null)?.clientId

const isExhausted = (item: SyncQueueItem) =>
  item.status === 'error' && item.attempts >= item.maxAttempts

/**
 * O resultado da visita (PATCH) só sai depois da própria visita (plano 030):
 * se ele chegasse antes, o servidor responderia 404 e o que o vendedor
 * registrou se perderia. Bloqueia enquanto a visita do mesmo clientId ainda
 * vai ser tentada; visita esgotada não bloqueia, para o resultado não ficar
 * preso na fila para sempre.
 */
export function blockedByPendingVisit(item: SyncQueueItem, queue: SyncQueueItem[]): boolean {
  if (item.type !== 'visitResult') return false
  const clientId = clientIdOf(item)
  if (typeof clientId !== 'string') return false
  return queue.some(
    (other) =>
      other.type === 'visit' &&
      other.status !== 'synced' &&
      !isExhausted(other) &&
      clientIdOf(other) === clientId
  )
}

const MERGED_VISIT_MESSAGE =
  'Visita registrada em dobro no mesmo dia; o resultado ficou na primeira'

/** O item voltou para a fila porque a empresa está suspensa: os próximos dariam o mesmo 403 */
type ItemOutcome = 'company-blocked' | undefined

async function processItem(item: SyncQueueItem): Promise<ItemOutcome> {
  const { markSyncing, markSynced, markError, markFailedPermanently, requeue } =
    useSyncStore.getState()

  const handler = syncHandlers[item.type]
  markSyncing(item.id)

  try {
    // Tipo desconhecido (downgrade do app?) ou payload malformado nunca vai
    // sincronizar — falha permanente, sem retentativas
    if (!handler || !handler.validate(item.payload)) {
      markFailedPermanently(item.id, 'Payload inválido: estrutura incorreta')
      Sentry.captureMessage('Item da fila de sync com payload inválido', {
        level: 'error',
        extra: { itemId: item.id, type: item.type, createdAt: item.createdAt },
        tags: { module: 'sync_engine' },
      })
      return
    }
    await handler.send(item.payload)
    markSynced(item.id)
    for (const key of handler.invalidates) {
      queryClient.invalidateQueries({ queryKey: key })
    }

    if (item.type === 'order') {
      const queuedDurationMs = Date.now() - new Date(item.createdAt).getTime()
      pilotTracker.track({ type: 'ORDER_SYNCED', metadata: { queuedDurationMs } })
    }
  } catch (err: unknown) {
    const msg = getApiErrorMessage(err)

    // Empresa suspensa (plano 017): volta para a fila sem gastar tentativa e
    // sem Sentry — não é falha do item. O interceptor (lib/api.ts) já levou o
    // app para a tela de acesso suspenso
    if (isCompanyBlockedError(err)) {
      requeue(item.id, msg)
      return 'company-blocked'
    }

    // 4xx é rejeição do servidor (posse, validação, item de plano que não
    // existe mais): retentar 5× com backoff só atrasa o aviso e deixa a fila
    // presa em "1 a enviar". 401/408/429 são transitórios (token, timeout,
    // rate limit) e continuam no retry. O cache que o handler invalidaria
    // pode estar defasado (ex.: plano regenerado no servidor) — refaz agora.
    let permanent = isPermanentRejection(err)
    let permanentMsg = msg
    // 404 no resultado da visita (plano 030): se a visita ainda não chegou ao
    // servidor, é espera (retry com backoff), não recusa. Com a visita já
    // enviada, o servidor fundiu as duas do mesmo dia e o PATCH não acha esta.
    if (permanent && item.type === 'visitResult' && statusOf(err) === 404) {
      const visitSynced = useSyncStore
        .getState()
        .queue.some(
          (other) =>
            other.type === 'visit' &&
            other.status === 'synced' &&
            clientIdOf(other) === clientIdOf(item)
        )
      if (visitSynced) permanentMsg = MERGED_VISIT_MESSAGE
      else permanent = false
    }

    if (permanent) {
      markFailedPermanently(item.id, permanentMsg)
      for (const key of handler.invalidates) {
        queryClient.invalidateQueries({ queryKey: key })
      }
      Sentry.captureEvent({
        message: 'Item da fila rejeitado pelo servidor',
        level: 'warning',
        extra: {
          itemId: item.id,
          type: item.type,
          ...(handler.reportPayload ? { lastError: permanentMsg } : {}),
          createdAt: item.createdAt,
        },
        tags: { module: 'sync_engine' },
      })
      return
    }

    markError(item.id, msg)

    if (item.attempts + 1 >= item.maxAttempts) {
      // LGPD: lastError pode citar dados do cliente nos tipos da Inteligência —
      // só o pedido (reportPayload) manda o erro completo ao Sentry
      Sentry.captureEvent({
        message: 'Item da fila atingiu máximo de tentativas sem sync',
        level: 'error',
        extra: {
          itemId: item.id,
          type: item.type,
          attempts: item.attempts + 1,
          ...(handler?.reportPayload ? { lastError: msg } : {}),
          createdAt: item.createdAt,
        },
        tags: { module: 'sync_engine' },
      })

      if (item.type === 'order') {
        pilotTracker.track({
          type: 'ORDER_SYNC_FAILED',
          metadata: { attempts: item.attempts + 1, lastError: msg },
        })
      }
    }
  }
}

const isSendable = (item: SyncQueueItem) =>
  item.status === 'pending' || (item.status === 'error' && item.attempts < item.maxAttempts)

/**
 * A fila só anda com a sessão do dono (plano 030): a API grava cada envio em
 * nome do token de quem está logado. Sem sessão hidratada, sem token ou com
 * outro usuário, um pedido de A seria gravado em nome de B.
 */
function hasSessionOf(ownerId: string | null): boolean {
  const { hydrated, accessToken, user } = useAuthStore.getState()
  return hydrated && !!accessToken && !!user && user.id === ownerId
}

export async function processSyncQueue(): Promise<void> {
  const state = useSyncStore.getState()

  if (!state.networkAvailable) return
  // Guarda de reentrância: tudo entre este check e setIsSyncing(true) é síncrono,
  // então chamadas concorrentes (AppState + NetInfo + interval) não passam juntas
  if (state.isSyncing) return
  if (!hasSessionOf(state.ownerId)) return

  // Só os itens do usuário logado: a API grava o pedido em nome de quem envia
  const items = selectOwnQueue(state).filter(isSendable)

  if (items.length === 0) return

  const ownerAtStart = state.ownerId
  state.setIsSyncing(true)

  // Relê a fila antes de cada envio: o flush pode levar minutos (backoff de
  // até 30s por item) e, nesse meio, a sessão trocar ou o item ser
  // descartado, reenviado ou enviado por outro caminho
  const current = (id: string): SyncQueueItem | 'stop' | null => {
    const now = useSyncStore.getState()
    if (now.ownerId !== ownerAtStart || !hasSessionOf(now.ownerId)) return 'stop'
    const item = now.queue.find((i) => i.id === id)
    if (!item || !isSendable(item)) return null
    // Resultado de visita que ainda não chegou ao servidor: fica para o
    // próximo flush, sem mudar de status nem gastar tentativa
    if (blockedByPendingVisit(item, now.queue)) return null
    return item
  }

  try {
    for (const { id } of items) {
      const before = current(id)
      if (before === 'stop') break
      if (!before) continue
      const delay = getSyncDelay(before.attempts)
      if (delay > 0) await sleep(delay)
      // De novo depois da espera: é o estado da hora do envio que vale
      const item = current(id)
      if (item === 'stop') break
      if (!item) continue
      // Empresa suspensa: os outros itens dariam o mesmo 403 — para aqui
      if ((await processItem(item)) === 'company-blocked') break
    }
  } finally {
    useSyncStore.getState().setIsSyncing(false)
    useSyncStore.getState().setLastSyncAt(new Date().toISOString())
    // Enviados há mais de 7 dias saem da fila (plano 030)
    useSyncStore.getState().pruneSynced()
  }
}

export function startSyncListener(): () => void {
  let intervalId: ReturnType<typeof setInterval> | null = null

  const handleAppStateChange = (nextState: AppStateStatus) => {
    // O React Query não sabe do foco no React Native (plano 036): sem isto o
    // refetchOnWindowFocus nunca dispara quando o app volta ao primeiro plano
    focusManager.setFocused(nextState === 'active')
    if (nextState === 'active') {
      processSyncQueue().catch((err) => Sentry.captureException(err))
    }
  }

  const appStateSubscription = AppState.addEventListener('change', handleAppStateChange)

  const netInfoUnsubscribe = NetInfo.addEventListener((state) => {
    // Só desliga com um `false` explícito. Quando o NetInfo não sabe responder
    // (isConnected null/undefined — acontece no simulador e em aparelho real),
    // assumir offline faz a fila parar de esvaziar mesmo com rede boa. Tentar e
    // falhar é seguro: o item volta para a fila com backoff e nada se perde.
    const available = state.isConnected !== false
    useSyncStore.getState().setNetworkAvailable(available)
    // Mesmo listener avisa o React Query (plano 036): refetchOnReconnect passa
    // a disparar quando a rede volta. Um segundo listener aqui competiria
    onlineManager.setOnline(available)
    if (available) {
      processSyncQueue().catch((err) => Sentry.captureException(err))
    }
  })

  intervalId = setInterval(() => {
    const { networkAvailable } = useSyncStore.getState()
    if (networkAvailable) {
      processSyncQueue().catch((err) => Sentry.captureException(err))
    }
  }, 30_000)

  return () => {
    appStateSubscription.remove()
    netInfoUnsubscribe()
    if (intervalId) clearInterval(intervalId)
  }
}
