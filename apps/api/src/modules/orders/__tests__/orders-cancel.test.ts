// Cancelamento do pedido pelo vendedor: o pendente que ele não quer mais enviar
// (ex.: cópia duplicada) e o sincronizado que o Protheus não encontrou. A
// gravação é condicional ao status lido, para não cancelar um pedido que o
// envio ao Protheus já pegou (claim deixa SYNCED sem número antes do POST).
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const ORDER = 'order-1'

let app: FastifyInstance
let token: string

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  token = app.jwt.sign({
    sub: 'sales-1',
    email: 'v@a.com',
    role: 'SALESPERSON',
    companyId: COMPANY,
  })
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  prismaMock.user.findUnique.mockResolvedValue({ active: true })
  prismaMock.order.findFirst.mockResolvedValue({ id: ORDER, status: 'PENDING' })
  prismaMock.order.updateMany.mockResolvedValue({ count: 1 })
  prismaMock.order.findUniqueOrThrow.mockResolvedValue({ id: ORDER, status: 'CANCELLED' })
})

function cancel() {
  return app.inject({
    method: 'PATCH',
    url: `/orders/${ORDER}/cancel`,
    headers: { authorization: `Bearer ${token}` },
  })
}

function savedWhere() {
  return prismaMock.order.updateMany.mock.calls[0][0].where
}

describe('PATCH /orders/:id/cancel', () => {
  it('cancela o pendente do próprio vendedor, só se ainda estiver pendente', async () => {
    const res = await cancel()
    expect(res.statusCode).toBe(200)
    expect(res.json().status).toBe('CANCELLED')
    expect(prismaMock.order.findFirst).toHaveBeenCalledWith({
      where: { id: ORDER, userId: 'sales-1', companyId: COMPANY },
    })
    expect(savedWhere()).toEqual({ id: ORDER, status: 'PENDING' })
    expect(prismaMock.order.updateMany.mock.calls[0][0].data).toEqual({ status: 'CANCELLED' })
  })

  it('o envio ao Protheus pegou o pedido no meio: 409 e nada muda', async () => {
    prismaMock.order.updateMany.mockResolvedValue({ count: 0 })
    const res = await cancel()
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toMatch(/não foi cancelado/)
    expect(prismaMock.order.findUniqueOrThrow).not.toHaveBeenCalled()
  })

  it('sincronizado só se cancela com o número do Protheus', async () => {
    prismaMock.order.findFirst.mockResolvedValue({ id: ORDER, status: 'SYNCED' })
    const res = await cancel()
    expect(res.statusCode).toBe(200)
    expect(savedWhere()).toEqual({
      id: ORDER,
      status: 'SYNCED',
      protheusOrderId: { not: null },
    })
  })

  it('pedido de outro vendedor (ou de outra empresa): 404', async () => {
    prismaMock.order.findFirst.mockResolvedValue(null)
    const res = await cancel()
    expect(res.statusCode).toBe(404)
    expect(prismaMock.order.updateMany).not.toHaveBeenCalled()
  })

  it('já cancelado: 422', async () => {
    prismaMock.order.findFirst.mockResolvedValue({ id: ORDER, status: 'CANCELLED' })
    const res = await cancel()
    expect(res.statusCode).toBe(422)
    expect(prismaMock.order.updateMany).not.toHaveBeenCalled()
  })
})
