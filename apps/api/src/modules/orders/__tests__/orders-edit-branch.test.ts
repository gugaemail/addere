// Edição do pedido pendente: troca de filial e a guarda contra o envio que
// começa no meio da edição. A filial nova precisa ser da empresa e estar ativa;
// sem branchId (app antigo), a filial fica como está.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const CUSTOMER = 'cust-1'
const PRODUCT = 'prod-1'
const ORDER = 'order-1'
const NEW_BRANCH = 'branch-07'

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
  prismaMock.product.findMany.mockResolvedValue([{ id: PRODUCT, price: 10 }])
  prismaMock.order.findFirst.mockResolvedValue({
    id: ORDER,
    customerId: CUSTOMER,
    status: 'PENDING',
  })
  prismaMock.order.updateMany.mockResolvedValue({ count: 1 })
  prismaMock.order.update.mockResolvedValue({ id: ORDER })
})

function editOrder(body: Record<string, unknown> = {}) {
  return app.inject({
    method: 'PUT',
    url: `/orders/${ORDER}`,
    headers: { authorization: `Bearer ${token}` },
    payload: { items: [{ productId: PRODUCT, quantity: 2 }], ...body },
  })
}

function savedData() {
  return prismaMock.order.updateMany.mock.calls[0][0]
}

describe('PUT /orders/:id — filial', () => {
  it('troca para filial ativa da empresa', async () => {
    prismaMock.branch.findFirst.mockResolvedValue({ id: NEW_BRANCH })
    const res = await editOrder({ branchId: NEW_BRANCH })
    expect(res.statusCode).toBe(200)
    expect(prismaMock.branch.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: NEW_BRANCH, companyId: COMPANY, active: true } })
    )
    expect(savedData().data.branchId).toBe(NEW_BRANCH)
  })

  it('sem branchId (app antigo): a filial fica como está', async () => {
    const res = await editOrder()
    expect(res.statusCode).toBe(200)
    expect(prismaMock.branch.findFirst).not.toHaveBeenCalled()
    expect(savedData().data).not.toHaveProperty('branchId')
  })

  it('filial de outra empresa ou inativa → 422, sem gravar', async () => {
    const res = await editOrder({ branchId: 'branch-de-outra-empresa' })
    expect(res.statusCode).toBe(422)
    expect(res.json().message).toBe('Filial não encontrada')
    expect(prismaMock.order.updateMany).not.toHaveBeenCalled()
    expect(prismaMock.orderItem.deleteMany).not.toHaveBeenCalled()
  })

  it('branchId vazio → 400', async () => {
    const res = await editOrder({ branchId: '' })
    expect(res.statusCode).toBe(400)
    expect(prismaMock.order.updateMany).not.toHaveBeenCalled()
  })
})

describe('PUT /orders/:id — pedido enviado no meio da edição', () => {
  it('só grava com o pedido ainda PENDING', async () => {
    prismaMock.branch.findFirst.mockResolvedValue({ id: NEW_BRANCH })
    await editOrder({ branchId: NEW_BRANCH })
    expect(savedData().where).toEqual({ id: ORDER, status: 'PENDING' })
  })

  it('envio começou depois da leitura → 422, sem mexer nos itens', async () => {
    prismaMock.branch.findFirst.mockResolvedValue({ id: NEW_BRANCH })
    prismaMock.order.updateMany.mockResolvedValue({ count: 0 })
    const res = await editOrder({ branchId: NEW_BRANCH })
    expect(res.statusCode).toBe(422)
    expect(res.json().message).toBe('Apenas pedidos pendentes podem ser editados')
    expect(prismaMock.orderItem.deleteMany).not.toHaveBeenCalled()
    expect(prismaMock.order.update).not.toHaveBeenCalled()
  })

  it('pedido já sincronizado na leitura → 422, sem gravar', async () => {
    prismaMock.order.findFirst.mockResolvedValue({
      id: ORDER,
      customerId: CUSTOMER,
      status: 'SYNCED',
    })
    const res = await editOrder({ branchId: NEW_BRANCH })
    expect(res.statusCode).toBe(422)
    expect(prismaMock.order.updateMany).not.toHaveBeenCalled()
  })

  it('itens recriados depois do UPDATE condicional', async () => {
    await editOrder()
    const updateManyOrder = prismaMock.order.updateMany.mock.invocationCallOrder[0]
    const deleteOrder = prismaMock.orderItem.deleteMany.mock.invocationCallOrder[0]
    const createOrder = prismaMock.order.update.mock.invocationCallOrder[0]
    expect(updateManyOrder).toBeLessThan(deleteOrder)
    expect(deleteOrder).toBeLessThan(createOrder)
    expect(prismaMock.order.update.mock.calls[0][0].data.items.create).toHaveLength(1)
  })
})
