// Envio de pedido ao Protheus (syncOrderToProtheus): o claim atômico
// PENDING → SYNCED e o que acontece em cada falha depois dele. Caracterização
// do comportamento (plano 025, passo 1).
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
import { syncOrderToProtheus } from '../orders.sync'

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

/** As chamadas que devolveram o pedido a PENDING. */
function revertCalls() {
  return prismaMock.order.update.mock.calls.filter(
    ([args]: [{ data: { status?: string } }]) => args.data.status === 'PENDING'
  )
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
  })

  it('"Retorno 100" sem número: 502, e reverte', async () => {
    post.mockResolvedValue([{ Retorno: '100', Mensagem: 'ok' }])
    await expect(send()).rejects.toMatchObject({ statusCode: 502 })
    expect(revertCalls()).toHaveLength(1)
  })

  it('"Retorno 100" com número: grava o número e devolve', async () => {
    post.mockResolvedValue([{ Retorno: '100', Pedido: '012283', Mensagem: 'Pedido incluído' }])
    await expect(send()).resolves.toEqual({
      protheusOrderId: '012283',
      mensagem: 'Pedido incluído',
    })
    expect(prismaMock.order.update).toHaveBeenCalledWith({
      where: { id: ORDER_ID },
      data: { protheusOrderId: '012283', syncedAt: expect.any(Date) },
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

  it('timeout do POST: reverte', async () => {
    post.mockRejectedValue(new Error('Timeout de 60s em https://erp.example.com/pedido'))
    await expect(send()).rejects.toThrow(/Timeout de 60s/)
    expect(revertCalls()).toHaveLength(1)
  })

  it('falha ao gravar o número depois do "Retorno 100": reverte', async () => {
    post.mockResolvedValue([{ Retorno: '100', Pedido: '012283', Mensagem: 'ok' }])
    prismaMock.order.update.mockImplementation(
      async (args: { data: { protheusOrderId?: string } }) => {
        if (args.data.protheusOrderId) throw new Error('conexão com o banco caiu')
        return { id: ORDER_ID }
      }
    )
    await expect(send()).rejects.toThrow(/banco caiu/)
    expect(revertCalls()).toHaveLength(1)
  })
})
