// POST /orders idempotente (plano 026): o reenvio da fila do app com o mesmo
// clientRequestId devolve o pedido já criado em vez de criar outro.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const CUSTOMER = 'cust-1'
const BRANCH = 'branch-1'
const PRODUCT = 'prod-1'
const REQUEST_ID = '22222222-2222-4222-8222-222222222222'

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
  prismaMock.customer.findFirst.mockResolvedValue({ msblql: null, uf: 'SP' })
  prismaMock.branch.findFirst.mockResolvedValue({ id: BRANCH })
  prismaMock.product.findMany.mockResolvedValue([{ id: PRODUCT, price: 10, ufPrices: null }])
  prismaMock.order.create.mockResolvedValue({ id: 'order-new', userId: 'sales-1' })
})

function postOrder(extra: Record<string, unknown> = {}) {
  return app.inject({
    method: 'POST',
    url: '/orders',
    headers: { authorization: `Bearer ${token}` },
    payload: {
      customerId: CUSTOMER,
      branchId: BRANCH,
      items: [{ productId: PRODUCT, quantity: 2 }],
      ...extra,
    },
  })
}

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '5.22.0',
  })

describe('POST /orders — idempotência por clientRequestId', () => {
  it('sem clientRequestId: cria como antes (201) e nem procura', async () => {
    const res = await postOrder()
    expect(res.statusCode).toBe(201)
    expect(prismaMock.order.create).toHaveBeenCalledTimes(1)
    expect(prismaMock.order.findUnique).not.toHaveBeenCalled()
    expect(prismaMock.order.create.mock.calls[0][0].data.clientRequestId).toBeUndefined()
  })

  it('chave nova: grava a chave no pedido e responde 201', async () => {
    const res = await postOrder({ clientRequestId: REQUEST_ID })
    expect(res.statusCode).toBe(201)
    expect(prismaMock.order.findUnique.mock.calls[0][0].where).toEqual({
      companyId_clientRequestId: { companyId: COMPANY, clientRequestId: REQUEST_ID },
    })
    expect(prismaMock.order.create).toHaveBeenCalledTimes(1)
    expect(prismaMock.order.create.mock.calls[0][0].data.clientRequestId).toBe(REQUEST_ID)
  })

  it('chave repetida do mesmo vendedor: 200 com o pedido existente, sem criar outro', async () => {
    prismaMock.order.findUnique.mockResolvedValue({ id: 'order-1', userId: 'sales-1' })
    const res = await postOrder({ clientRequestId: REQUEST_ID })
    expect(res.statusCode).toBe(200)
    expect(res.json().id).toBe('order-1')
    expect(prismaMock.order.create).not.toHaveBeenCalled()
  })

  it('chave repetida de outro vendedor: 409', async () => {
    prismaMock.order.findUnique.mockResolvedValue({ id: 'order-1', userId: 'sales-2' })
    const res = await postOrder({ clientRequestId: REQUEST_ID })
    expect(res.statusCode).toBe(409)
    expect(prismaMock.order.create).not.toHaveBeenCalled()
  })

  it('corrida: o create perde para outra requisição (P2002) e devolve o vencedor com 200', async () => {
    prismaMock.order.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'order-1', userId: 'sales-1' })
    prismaMock.order.create.mockRejectedValue(uniqueViolation())
    const res = await postOrder({ clientRequestId: REQUEST_ID })
    expect(res.statusCode).toBe(200)
    expect(res.json().id).toBe('order-1')
    expect(prismaMock.order.findUnique).toHaveBeenCalledTimes(2)
  })

  it('chave que não é uuid: 400', async () => {
    const res = await postOrder({ clientRequestId: 'nao-e-uuid' })
    expect(res.statusCode).toBe(400)
    expect(prismaMock.order.create).not.toHaveBeenCalled()
  })
})
