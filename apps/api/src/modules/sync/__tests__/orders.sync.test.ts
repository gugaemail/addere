// Envio de pedido ao Protheus (syncOrderToProtheus): o claim atômico
// PENDING → SYNCED e o que acontece em cada falha depois dele. Começou como
// caracterização (plano 025, passo 1); os casos marcados com "plano 025:"
// mudaram no passo 2 — o que pode estar no ERP nunca volta a PENDING.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())
vi.mock('../protheus.client', () => ({ protheusPost: vi.fn() }))
vi.mock('../protheus-logger', () => ({ logProtheusCall: vi.fn(async () => undefined) }))
vi.mock('../utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils')>()),
  getCredentials: () => ({}),
}))

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { protheusPost } from '../protheus.client'
import { logProtheusCall } from '../protheus-logger'
import {
  isAmbiguousSendFailure,
  NUMBER_MISSING_STATUS,
  syncOrderToProtheus,
  UNCONFIRMED_SEND_STATUS,
} from '../orders.sync'

const ORDER_ID = 'order-1'
const COMPANY_ID = 'c1'
const post = vi.mocked(protheusPost)
const log = vi.mocked(logProtheusCall)

const order = {
  id: ORDER_ID,
  emissao: new Date('2026-12-10T12:00:00Z'),
  mennota: null,
  notes: null,
  branch: { idProtheus: '01' },
  customer: { protheusCode: '000100', loja: '01', tes: null },
  user: { idVendProt: '000001' },
  transportadora: null,
  condPag: null,
  items: [
    {
      quantity: 2,
      unitPrice: 10,
      discount: 0,
      largura: null,
      espessura: null,
      encolhimento: null,
      xcrav: null,
      tara: null,
      product: { name: 'Produto A', protheusCode: 'P001' },
    },
  ],
}

beforeEach(() => {
  resetPrismaMock()
  post.mockReset()
  log.mockClear()
  prismaMock.order.updateMany.mockResolvedValue({ count: 1 })
  prismaMock.order.findUniqueOrThrow.mockResolvedValue(order)
  prismaMock.company.findUniqueOrThrow.mockResolvedValue({
    id: COMPANY_ID,
    apiPedido: 'https://erp.example.com/pedido',
  })
  prismaMock.order.update.mockResolvedValue({ id: ORDER_ID })
})

const send = () => syncOrderToProtheus(ORDER_ID, COMPANY_ID, null)

// plano 025: a reversão é um updateMany condicional — só o que ainda está no
// nosso claim (SYNCED e sem número) volta a PENDING
const STILL_CLAIMED = { id: ORDER_ID, status: 'SYNCED', protheusOrderId: null }

/** As chamadas que devolveram (ou tentaram devolver) o pedido a PENDING. */
function revertCalls() {
  const viaUpdate = prismaMock.order.update.mock.calls.filter(
    ([args]: [{ data: { status?: string } }]) => args.data.status === 'PENDING'
  )
  const viaUpdateMany = prismaMock.order.updateMany.mock.calls.filter(
    ([args]: [{ data: { status?: string } }]) => args.data.status === 'PENDING'
  )
  return [...viaUpdate, ...viaUpdateMany]
}

/** A marca de "precisa de gente" gravada no pedido (protheusStatus). */
function reviewMarks() {
  return prismaMock.order.updateMany.mock.calls
    .map(([args]: [{ where: unknown; data: { protheusStatus?: string } }]) => args)
    .filter((args: { data: { protheusStatus?: string } }) => 'protheusStatus' in args.data)
}

describe('syncOrderToProtheus — caracterização', () => {
  it('claim perdido (não está PENDING): 422 e o Protheus não é chamado', async () => {
    prismaMock.order.updateMany.mockResolvedValue({ count: 0 })
    prismaMock.order.findFirst.mockResolvedValue({ id: ORDER_ID })
    await expect(send()).rejects.toMatchObject({ statusCode: 422 })
    expect(post).not.toHaveBeenCalled()
  })

  it('claim perdido e o pedido não existe: 404', async () => {
    prismaMock.order.updateMany.mockResolvedValue({ count: 0 })
    prismaMock.order.findFirst.mockResolvedValue(null)
    await expect(send()).rejects.toMatchObject({ statusCode: 404 })
  })

  it('o claim é PENDING → SYNCED, na empresa', async () => {
    post.mockResolvedValue([{ Retorno: '100', Pedido: '012283', Mensagem: 'ok' }])
    await send()
    expect(prismaMock.order.updateMany.mock.calls[0][0]).toEqual({
      where: { id: ORDER_ID, companyId: COMPANY_ID, status: 'PENDING' },
      data: { status: 'SYNCED' },
    })
  })

  it('"Retorno" diferente de 100: 502 com a Mensagem, e reverte', async () => {
    post.mockResolvedValue([{ Retorno: '200', Mensagem: 'Cliente bloqueado no ERP' }])
    await expect(send()).rejects.toMatchObject({
      statusCode: 502,
      message: 'Cliente bloqueado no ERP',
    })
    expect(revertCalls()).toHaveLength(1)
    // plano 025: a reversão só pega o pedido ainda no nosso claim
    expect(revertCalls()[0][0]).toEqual({ where: STILL_CLAIMED, data: { status: 'PENDING' } })
  })

  it('"Retorno 100" sem número: 502, sem reverter, e marca o pedido', async () => {
    // plano 025: o ERP disse que gravou — voltar a PENDING abriria o reenvio
    // e duplicaria o pedido
    post.mockResolvedValue([{ Retorno: '100', Mensagem: 'ok' }])
    await expect(send()).rejects.toMatchObject({
      statusCode: 502,
      message: expect.stringMatching(/não devolveu o número/),
    })
    expect(revertCalls()).toHaveLength(0)
    expect(reviewMarks()).toEqual([
      { where: STILL_CLAIMED, data: { protheusStatus: NUMBER_MISSING_STATUS } },
    ])
  })

  it('"Retorno 100" com número: grava o número e devolve', async () => {
    post.mockResolvedValue([{ Retorno: '100', Pedido: '012283', Mensagem: 'Pedido incluído' }])
    await expect(send()).resolves.toEqual({
      protheusOrderId: '012283',
      mensagem: 'Pedido incluído',
    })
    // plano 025: grava também protheusStatus null — o status de um envio sem
    // confirmação, liberado para reenvio, não vale para o pedido confirmado
    expect(prismaMock.order.update).toHaveBeenCalledWith({
      where: { id: ORDER_ID },
      data: { protheusOrderId: '012283', syncedAt: expect.any(Date), protheusStatus: null },
    })
    expect(revertCalls()).toHaveLength(0)
  })

  it('erro HTTP do Protheus (com response): reverte', async () => {
    post.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 500'), {
        response: { status: 500, data: { erro: 'interno' } },
      })
    )
    await expect(send()).rejects.toThrow(/status code 500/)
    expect(revertCalls()).toHaveLength(1)
  })

  it('timeout do POST: não reverte, marca o pedido e responde 504', async () => {
    // plano 025: o Protheus lento pode ter gravado — reenviar duplicaria
    post.mockRejectedValue(new Error('Timeout de 60s em https://erp.example.com/pedido'))
    await expect(send()).rejects.toMatchObject({
      statusCode: 504,
      message: expect.stringMatching(/não reenvie/),
    })
    expect(revertCalls()).toHaveLength(0)
    expect(reviewMarks()).toEqual([
      { where: STILL_CLAIMED, data: { protheusStatus: UNCONFIRMED_SEND_STATUS } },
    ])
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, metadata: { orderId: ORDER_ID, ambiguous: true } })
    )
  })

  it('conexão derrubada no meio do envio: o mesmo tratamento do timeout', async () => {
    post.mockRejectedValue(
      new Error(
        'Protheus encerrou a conexão sem responder. Verifique os logs do servidor Protheus.'
      )
    )
    await expect(send()).rejects.toMatchObject({ statusCode: 504 })
    expect(revertCalls()).toHaveLength(0)
  })

  it('falha ao gravar o número depois do "Retorno 100": 3 tentativas, sem reverter, e devolve', async () => {
    // plano 025: o pedido está no ERP; o número fica no ProtheusLog
    post.mockResolvedValue([{ Retorno: '100', Pedido: '012283', Mensagem: 'ok' }])
    prismaMock.order.update.mockImplementation(
      async (args: { data: { protheusOrderId?: string } }) => {
        if (args.data.protheusOrderId) throw new Error('conexão com o banco caiu')
        return { id: ORDER_ID }
      }
    )
    await expect(send()).resolves.toEqual({ protheusOrderId: '012283', mensagem: 'ok' })
    expect(prismaMock.order.update).toHaveBeenCalledTimes(3)
    expect(revertCalls()).toHaveLength(0)
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        metadata: { orderId: ORDER_ID, protheusOrderId: '012283', numberNotSaved: true },
      })
    )
  })

  it('o número grava na segunda tentativa: devolve normalmente', async () => {
    post.mockResolvedValue([{ Retorno: '100', Pedido: '012283', Mensagem: 'ok' }])
    prismaMock.order.update
      .mockRejectedValueOnce(new Error('deadlock'))
      .mockResolvedValueOnce({ id: ORDER_ID })
    await expect(send()).resolves.toMatchObject({ protheusOrderId: '012283' })
    expect(prismaMock.order.update).toHaveBeenCalledTimes(2)
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { orderId: ORDER_ID, protheusOrderId: '012283' } })
    )
  })
})

describe('syncOrderToProtheus — falhas antes de o pedido chegar ao Protheus', () => {
  it('conexão recusada (ECONNREFUSED, sem response): reverte', async () => {
    post.mockRejectedValue(
      Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:443'), { code: 'ECONNREFUSED' })
    )
    await expect(send()).rejects.toThrow(/ECONNREFUSED/)
    expect(revertCalls()).toHaveLength(1)
    expect(reviewMarks()).toHaveLength(0)
  })

  it('erro do token (timeout do axios, sem response): reverte', async () => {
    // A mensagem é do axios (getToken), não do postJson: não é ambígua
    post.mockRejectedValue(new Error('timeout of 15000ms exceeded'))
    await expect(send()).rejects.toThrow(/timeout of 15000ms/)
    expect(revertCalls()).toHaveLength(1)
  })

  it('URL apiPedido não configurada: 422 e reverte, sem chamar o Protheus', async () => {
    prismaMock.company.findUniqueOrThrow.mockResolvedValue({ id: COMPANY_ID, apiPedido: null })
    await expect(send()).rejects.toMatchObject({ statusCode: 422 })
    expect(post).not.toHaveBeenCalled()
    expect(revertCalls()).toHaveLength(1)
  })

  it('pedido cancelado durante o envio: a reversão condicional não o reabre', async () => {
    // O claim pega o pedido; enquanto o Protheus responde, o admin cancela.
    // A reversão só casa com SYNCED sem número: com o pedido CANCELLED, o
    // banco não acha nada (count 0) e o cancelamento prevalece.
    prismaMock.order.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
    post.mockRejectedValue(
      Object.assign(new Error('Protheus 500 em https://erp.example.com/pedido'), {
        response: { status: 500, data: null },
      })
    )
    await expect(send()).rejects.toThrow(/Protheus 500/)
    expect(prismaMock.order.updateMany).toHaveBeenCalledTimes(2)
    expect(prismaMock.order.updateMany.mock.calls[1][0]).toEqual({
      where: STILL_CLAIMED,
      data: { status: 'PENDING' },
    })
    expect(prismaMock.order.update).not.toHaveBeenCalled()
  })
})

describe('isAmbiguousSendFailure', () => {
  const withCode = (code: string) => Object.assign(new Error(`erro ${code}`), { code })

  it('timeout do POST e conexão derrubada: ambíguas', () => {
    expect(isAmbiguousSendFailure(new Error('Timeout de 60s em https://x/pedido'))).toBe(true)
    expect(
      isAmbiguousSendFailure(new Error('Protheus encerrou a conexão sem responder. Verifique.'))
    ).toBe(true)
    expect(isAmbiguousSendFailure(withCode('ECONNRESET'))).toBe(true)
    expect(isAmbiguousSendFailure(withCode('EPIPE'))).toBe(true)
  })

  it('falhas antes do envio: não ambíguas', () => {
    expect(isAmbiguousSendFailure(withCode('ENOTFOUND'))).toBe(false)
    expect(isAmbiguousSendFailure(withCode('EAI_AGAIN'))).toBe(false)
    expect(isAmbiguousSendFailure(withCode('ECONNREFUSED'))).toBe(false)
    expect(isAmbiguousSendFailure(new Error('timeout of 15000ms exceeded'))).toBe(false)
    expect(isAmbiguousSendFailure(new Error('URL recusada: endereço privado'))).toBe(false)
  })

  it('com response (o Protheus respondeu): não ambígua, mesmo com mensagem de timeout', () => {
    const err = Object.assign(new Error('Timeout de 60s em https://x'), {
      response: { status: 504 },
    })
    expect(isAmbiguousSendFailure(err)).toBe(false)
  })

  it('o que não é erro: não ambíguo', () => {
    expect(isAmbiguousSendFailure(null)).toBe(false)
    expect(isAmbiguousSendFailure('Timeout de 60s')).toBe(false)
  })
})
