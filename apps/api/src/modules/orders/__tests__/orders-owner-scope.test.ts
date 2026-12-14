// Envio ao Protheus e consulta de status com o recorte de leitura (plano 024):
// o dono envia o próprio pedido, o gerente os da equipe e o ADMIN os da
// empresa; outro vendedor da mesma empresa recebe 404 e não dispara nada no
// ERP. A regra é o recorte de leitura, não "só o dono".
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

// O ERP fica de fora: o envio devolve "Retorno 100" com número e a consulta,
// um status. O payload e as credenciais não são o assunto aqui.
const protheusPost = vi.fn()
vi.mock('../../sync/protheus.client', () => ({
  protheusPost: (...args: unknown[]) => protheusPost(...args),
}))
vi.mock('../../sync/protheus-logger', () => ({ logProtheusCall: async () => undefined }))
vi.mock('../../sync/order-payload', () => ({ buildOrderPayload: () => ({}) }))
vi.mock('../../sync/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../sync/utils')>()),
  getCredentials: () => ({}),
}))

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const ORDER = 'order-1'
// O pedido é do sales-1, que está na equipe do manager-1
const ORDER_OWNER = 'sales-1'

const PERMISSIONS: Record<string, string[]> = {
  'sales-1': [],
  'sales-2': [],
  'manager-1': ['intel.manager'],
  'admin-1': ['intel.admin'],
}

let app: FastifyInstance
let tokens: Record<string, string>

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  const sign = (sub: string, role: 'ADMIN' | 'SALESPERSON') =>
    app.jwt.sign({ sub, email: `${sub}@a.com`, role, companyId: COMPANY })
  tokens = {
    'sales-1': sign('sales-1', 'SALESPERSON'),
    'sales-2': sign('sales-2', 'SALESPERSON'),
    'manager-1': sign('manager-1', 'SALESPERSON'),
    'admin-1': sign('admin-1', 'ADMIN'),
  }
})

afterAll(async () => {
  await app.close()
})

/** O filtro de dono do where (ownerWhere) deixa o pedido do ORDER_OWNER passar? */
function ownerMatches(userId: unknown): boolean {
  if (userId === undefined) return true
  if (typeof userId === 'string') return userId === ORDER_OWNER
  return (userId as { in: string[] }).in.includes(ORDER_OWNER)
}

type OrderWhere = { id: string; companyId: string; status?: string; userId?: unknown }
const visible = (where: OrderWhere) =>
  where.id === ORDER && where.companyId === COMPANY && ownerMatches(where.userId)

beforeEach(() => {
  resetPrismaMock()
  protheusPost.mockReset()
  prismaMock.user.findUnique.mockResolvedValue({ active: true, idVendProt: null })
  prismaMock.userPermission.findMany.mockImplementation(
    async (args: { where: { userId: string } }) =>
      (PERMISSIONS[args.where.userId] ?? []).map((key) => ({ permission: { key } }))
  )
  // Equipe do gerente (loadTeamInCompany)
  prismaMock.user.findMany.mockImplementation(async (args: { where: { managerId?: string } }) =>
    args.where.managerId === 'manager-1' ? [{ id: ORDER_OWNER, idVendProt: '000001' }] : []
  )
  // O claim e a leitura obedecem ao where, como o banco
  prismaMock.order.updateMany.mockImplementation(async (args: { where: OrderWhere }) => ({
    count: visible(args.where) && args.where.status === 'PENDING' ? 1 : 0,
  }))
  prismaMock.order.findFirst.mockImplementation(async (args: { where: OrderWhere }) =>
    visible(args.where)
      ? { id: ORDER, userId: ORDER_OWNER, protheusOrderId: '000123', branch: { idProtheus: '01' } }
      : null
  )
  prismaMock.order.findUniqueOrThrow.mockResolvedValue({ id: ORDER, userId: ORDER_OWNER })
  prismaMock.company.findUniqueOrThrow.mockResolvedValue({
    id: COMPANY,
    apiPedido: 'https://erp.example.com/pedido',
    apiConsPed: 'https://erp.example.com/consulta',
  })
  protheusPost.mockResolvedValue([{ Retorno: '100', Pedido: '000123', Mensagem: 'ok' }])
})

const send = (who: string) =>
  app.inject({
    method: 'POST',
    url: `/orders/${ORDER}/sync`,
    headers: { authorization: `Bearer ${tokens[who]}` },
  })
const status = (who: string) =>
  app.inject({
    method: 'GET',
    url: `/orders/${ORDER}/status`,
    headers: { authorization: `Bearer ${tokens[who]}` },
  })
const claimWhere = () => prismaMock.order.updateMany.mock.calls[0][0].where

describe('POST /orders/:id/sync — recorte de leitura', () => {
  it('o dono envia o próprio pedido: o claim leva o filtro de dono', async () => {
    const res = await send('sales-1')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ protheusOrderId: '000123' })
    expect(claimWhere()).toEqual({
      id: ORDER,
      companyId: COMPANY,
      status: 'PENDING',
      userId: { in: [ORDER_OWNER] },
    })
  })

  it('outro vendedor da mesma empresa → 404, e nada vai ao ERP', async () => {
    const res = await send('sales-2')
    expect(res.statusCode).toBe(404)
    expect(res.json().message).toBe('Pedido não encontrado')
    expect(claimWhere()).toMatchObject({ userId: { in: ['sales-2'] } })
    expect(protheusPost).not.toHaveBeenCalled()
  })

  it('o gerente envia o pedido de alguém da equipe → passa', async () => {
    const res = await send('manager-1')
    expect(res.statusCode).toBe(200)
    expect(claimWhere()).toMatchObject({ userId: { in: ['manager-1', ORDER_OWNER] } })
    expect(protheusPost).toHaveBeenCalledTimes(1)
  })

  it('o ADMIN envia: o claim não tem filtro de dono', async () => {
    const res = await send('admin-1')
    expect(res.statusCode).toBe(200)
    expect(claimWhere()).not.toHaveProperty('userId')
  })

  it('pedido do recorte que não está PENDING continua 422, não 404', async () => {
    prismaMock.order.updateMany.mockResolvedValue({ count: 0 })
    const res = await send('sales-1')
    expect(res.statusCode).toBe(422)
  })
})

describe('GET /orders/:id/status — recorte de leitura', () => {
  it('o dono consulta → 200', async () => {
    const res = await status('sales-1')
    expect(res.statusCode).toBe(200)
    expect(prismaMock.order.findFirst.mock.calls[0][0].where).toMatchObject({
      userId: { in: [ORDER_OWNER] },
    })
  })

  it('vendedor de fora do recorte → 404, e o Protheus não é chamado', async () => {
    const res = await status('sales-2')
    expect(res.statusCode).toBe(404)
    expect(protheusPost).not.toHaveBeenCalled()
  })

  it('o ADMIN consulta sem filtro de dono', async () => {
    const res = await status('admin-1')
    expect(res.statusCode).toBe(200)
    expect(prismaMock.order.findFirst.mock.calls[0][0].where).not.toHaveProperty('userId')
  })
})
