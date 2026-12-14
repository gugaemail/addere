import { prisma } from '@addere/db'
import { protheusPost } from './protheus.client'
import { AppError, notFound, unprocessable, badGateway } from '../../lib/errors'
import { logProtheusCall } from './protheus-logger'
import { getCredentials, toStr } from './utils'
import { buildOrderPayload } from './order-payload'
import { ownerWhere } from '../orders/orders.service'

const orderSyncInclude = {
  branch: true,
  customer: true,
  user: true,
  transportadora: true,
  condPag: true,
  items: { include: { product: true } },
} as const

/**
 * JSON que o envio manda ao Protheus, montado com o cadastro atual e sem
 * enviar nada — o test-order faz o POST de verdade. Cadastro incompleto (filial,
 * cliente ou vendedor sem código Protheus) sai como 422 com o motivo.
 */
export async function previewOrderPayload(orderId: string, companyId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, companyId },
    include: orderSyncInclude,
  })
  if (!order) throw notFound('Pedido não encontrado')
  return buildOrderPayload(order)
}

// Textos do protheusStatus do pedido que ficou SYNCED sem número: é o sinal de
// "precisa de gente" — o admin confere no Protheus pelo C5_XIDPED e libera o
// reenvio no painel (plano 025)
export const UNCONFIRMED_SEND_STATUS = 'Enviado sem confirmação do Protheus'
export const NUMBER_MISSING_STATUS = 'Gravado no Protheus sem número retornado'
const SAVE_NUMBER_ATTEMPTS = 3

/**
 * O POST saiu e a resposta não voltou: o pedido PODE ter sido gravado no ERP,
 * e reenviar duplicaria (plano 025). É o timeout do postJson e a conexão
 * derrubada no meio (protheus.client.ts). Sem `response` e com outra causa —
 * DNS, conexão recusada, URL recusada, falha no token — o pedido com certeza
 * não chegou ao Protheus, e a falha não é ambígua.
 */
export function isAmbiguousSendFailure(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { response?: unknown; message?: unknown; code?: unknown }
  if (e.response) return false
  const message = typeof e.message === 'string' ? e.message : ''
  if (message.startsWith('Timeout de ')) return true
  if (message.startsWith('Protheus encerrou a conexão sem responder')) return true
  return e.code === 'ECONNRESET' || e.code === 'EPIPE'
}

/**
 * `owners` é o recorte de leitura de quem pede (orderOwnerIds; `null` = a
 * empresa inteira): o gerente envia os pedidos da equipe, o vendedor só os
 * dele (plano 024). Pedido fora do recorte é 404.
 *
 * Três zonas (plano 025): (a) até o POST, a falha devolve o pedido a PENDING,
 * salvo a ambígua, que o deixa SYNCED sem número; (b) "Retorno" diferente de
 * 100 devolve a PENDING; (c) depois do "Retorno 100" nada reverte — o pedido
 * está no ERP.
 */
export async function syncOrderToProtheus(
  orderId: string,
  companyId: string,
  owners: string[] | null
) {
  // Atomic claim: garante que apenas uma requisição concorrente processa o pedido.
  // updateMany retorna count=0 se o pedido não estiver em PENDING, evitando race condition.
  const claimed = await prisma.order.updateMany({
    where: { id: orderId, companyId, status: 'PENDING', ...ownerWhere(owners) },
    data: { status: 'SYNCED' },
  })

  if (claimed.count === 0) {
    const exists = await prisma.order.findFirst({
      where: { id: orderId, companyId, ...ownerWhere(owners) },
    })
    throw exists
      ? unprocessable('Apenas pedidos com status PENDING podem ser sincronizados')
      : notFound('Pedido não encontrado')
  }

  // Carrega detalhes do pedido e da empresa em paralelo agora que somos donos do lock
  const [order, company] = await Promise.all([
    prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderSyncInclude }),
    prisma.company.findUniqueOrThrow({ where: { id: companyId } }),
  ])

  // Só volta a PENDING o que ainda está no nosso claim: nunca um pedido
  // cancelado no meio do envio, nem um que já recebeu número (plano 025)
  const stillClaimed = { id: orderId, status: 'SYNCED' as const, protheusOrderId: null }
  const revertToPending = () =>
    prisma.order.updateMany({ where: stillClaimed, data: { status: 'PENDING' } })
  // O pedido que pode estar no ERP fica SYNCED sem número, com o motivo
  const markForReview = (protheusStatus: string) =>
    prisma.order.updateMany({ where: stillClaimed, data: { protheusStatus } })

  // (a) Antes do POST e o POST
  let rawResponse: unknown
  let ms: number
  try {
    if (!company.apiPedido) throw unprocessable('URL apiPedido não configurada')

    const creds = getCredentials(company)
    const payload = buildOrderPayload(order)

    const t0 = Date.now()
    rawResponse = await protheusPost(companyId, company.apiPedido, payload, creds)
    ms = Date.now() - t0
  } catch (err) {
    const e = err as { response?: { status?: number; data?: unknown }; message?: string }
    const ambiguous = isAmbiguousSendFailure(err)
    await logProtheusCall({
      companyId,
      operation: 'syncOrder',
      endpointKey: 'apiPedido',
      success: false,
      httpStatus: e.response?.status,
      errorMessage: e.message,
      // Resposta do ERP fica só no log interno — nunca em stdout nem em resposta HTTP
      metadata: ambiguous
        ? { orderId, ambiguous: true }
        : { orderId, protheusResponse: e.response?.data ?? null },
    })
    if (ambiguous) {
      // Não reverte: reenviar um pedido que o Protheus pode ter gravado duplica
      await markForReview(UNCONFIRMED_SEND_STATUS)
      throw new AppError(
        504,
        'O Protheus não respondeu a tempo. O pedido pode ter sido gravado: não reenvie — peça ao administrador para conferir no Protheus.'
      )
    }
    await revertToPending()
    throw err
  }

  // Protheus retorna array: [{ "Retorno": "100", "Mensagem": "...", "Pedido": "012283" }]
  const responseArray = Array.isArray(rawResponse)
    ? (rawResponse as Record<string, unknown>[])
    : [rawResponse as Record<string, unknown>]
  const first = responseArray[0] ?? {}
  const retorno = toStr(first['Retorno'])
  const mensagem = toStr(first['Mensagem'])

  // (b) Recusa do Protheus: o pedido não foi gravado, volta a PENDING
  if (retorno !== '100') {
    const refused = badGateway(mensagem || 'Erro ao gravar pedido no Protheus')
    await logProtheusCall({
      companyId,
      operation: 'syncOrder',
      endpointKey: 'apiPedido',
      success: false,
      durationMs: ms,
      errorMessage: refused.message,
      metadata: { orderId, protheusResponse: null },
    })
    await revertToPending()
    throw refused
  }

  // (c) "Retorno 100": o pedido está no ERP. Daqui para baixo nada reverte.
  const protheusOrderId = toStr(first['Pedido']) || null
  if (!protheusOrderId) {
    const message =
      'O Protheus gravou o pedido mas não devolveu o número: confira no Protheus antes de reenviar.'
    await logProtheusCall({
      companyId,
      operation: 'syncOrder',
      endpointKey: 'apiPedido',
      success: false,
      durationMs: ms,
      errorMessage: message,
      metadata: { orderId, numberMissing: true },
    })
    await markForReview(NUMBER_MISSING_STATUS)
    throw badGateway(message)
  }

  // Grava o número com algumas tentativas; se nenhuma der certo, o número fica
  // no ProtheusLog e o pedido, SYNCED sem número — nunca de volta a PENDING.
  // O protheusStatus antigo (de um envio sem confirmação liberado para
  // reenvio) não vale mais para o pedido confirmado agora.
  let numberSaved = false
  for (let attempt = 1; attempt <= SAVE_NUMBER_ATTEMPTS && !numberSaved; attempt++) {
    try {
      await prisma.order.update({
        where: { id: orderId },
        data: { protheusOrderId, syncedAt: new Date(), protheusStatus: null },
      })
      numberSaved = true
    } catch {
      // tenta de novo; a última falha fica registrada no log abaixo
    }
  }

  await logProtheusCall({
    companyId,
    operation: 'syncOrder',
    endpointKey: 'apiPedido',
    success: true,
    durationMs: ms,
    recordsSynced: 1,
    metadata: numberSaved
      ? { orderId, protheusOrderId }
      : { orderId, protheusOrderId, numberNotSaved: true },
  })

  return { protheusOrderId, mensagem }
}

/** `owners`: o mesmo recorte de leitura do envio (plano 024). */
export async function consultOrderStatus(
  orderId: string,
  companyId: string,
  owners: string[] | null
) {
  const [order, company] = await Promise.all([
    prisma.order.findFirst({
      where: { id: orderId, companyId, ...ownerWhere(owners) },
      include: { branch: true },
    }),
    prisma.company.findUniqueOrThrow({ where: { id: companyId } }),
  ])

  if (!order) throw notFound('Pedido não encontrado')
  if (!order.protheusOrderId)
    throw unprocessable('Pedido ainda não foi sincronizado com o Protheus (sem número de pedido)')
  if (!company.apiConsPed) throw unprocessable('URL apiConsPed não configurada')
  if (!order.branch.idProtheus) throw unprocessable('Filial sem código Protheus configurado')

  const creds = getCredentials(company)
  const payload = { C5_FILIAL: order.branch.idProtheus, C5_NUM: order.protheusOrderId }
  const t0 = Date.now()

  try {
    const rawResponse = (await protheusPost(
      companyId,
      company.apiConsPed,
      payload,
      creds
    )) as Record<string, unknown>

    const codigo = toStr(rawResponse['codigo'])
    const status = toStr(rawResponse['status'])

    if (status) {
      await prisma.order.update({
        where: { id: orderId },
        data: { protheusStatus: status },
      })
    }

    await logProtheusCall({
      companyId,
      operation: 'consultOrder',
      endpointKey: 'apiConsPed',
      success: true,
      durationMs: Date.now() - t0,
      metadata: { orderId, protheusOrderId: order.protheusOrderId },
    })

    return { protheusOrderId: order.protheusOrderId, codigo, status }
  } catch (err: unknown) {
    const e = err as { response?: { status?: number }; message?: string }
    await logProtheusCall({
      companyId,
      operation: 'consultOrder',
      endpointKey: 'apiConsPed',
      success: false,
      httpStatus: e.response?.status,
      durationMs: Date.now() - t0,
      errorMessage: e.message,
      metadata: { orderId },
    })
    throw err
  }
}

// Dry run: monta o payload e chama o Protheus sem alterar o status do pedido no banco.
// Útil para depuração — pode ser chamado em pedidos PENDING ou SYNCED.
// Usa o MESMO builder de payload do envio real (buildOrderPayload).
export async function testOrderSync(orderId: string, companyId: string) {
  const [order, company] = await Promise.all([
    prisma.order.findFirst({ where: { id: orderId, companyId }, include: orderSyncInclude }),
    prisma.company.findUniqueOrThrow({ where: { id: companyId } }),
  ])

  if (!order) throw notFound('Pedido não encontrado')
  if (!company.apiPedido) throw unprocessable('URL apiPedido não configurada')

  const creds = getCredentials(company)
  const payload = buildOrderPayload(order)

  const t0 = Date.now()
  try {
    const rawResponse = await protheusPost(companyId, company.apiPedido, payload, creds)
    const ms = Date.now() - t0

    await logProtheusCall({
      companyId,
      operation: 'testOrder',
      endpointKey: 'apiPedido',
      success: true,
      durationMs: ms,
      metadata: { orderId },
    })

    return { ok: true, orderStatus: order.status, ms, payload, rawResponse }
  } catch (err: unknown) {
    const e = err as { response?: { status?: number }; message?: string }
    await logProtheusCall({
      companyId,
      operation: 'testOrder',
      endpointKey: 'apiPedido',
      success: false,
      httpStatus: e.response?.status,
      durationMs: Date.now() - t0,
      errorMessage: e.message,
      metadata: { orderId },
    })
    throw err
  }
}
