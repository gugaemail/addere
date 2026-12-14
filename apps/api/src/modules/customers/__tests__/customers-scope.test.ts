// Recorte da carteira (plano 024): o vendedor vê só os próprios clientes, o
// vendedor sem código Protheus não vê nenhum, e a ficha do cliente lista só os
// pedidos que o visualizador pode ver. Fora do recorte é 404.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const COMPANY = '11111111-1111-4111-8111-111111111111'

// Código Protheus de cada usuário (null = sem carteira) e as permissões
const VENDOR_CODE: Record<string, string | null> = {
  'sales-1': '000001',
  'sales-nocode': null,
  'admin-1': null,
}
const PERMISSIONS: Record<string, string[]> = {
  'sales-1': [],
  'sales-nocode': [],
  'admin-1': ['intel.admin'],
}

// Carteira da empresa: um cliente de cada vendedor
const CUSTOMERS: Record<string, { id: string; name: string; vendorCode: string }> = {
  'cust-own': { id: 'cust-own', name: 'Cliente do 000001', vendorCode: '000001' },
  'cust-other': { id: 'cust-other', name: 'Cliente do 000002', vendorCode: '000002' },
}

let app: FastifyInstance
let tokens: Record<string, string>

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  tokens = {
    'sales-1': app.jwt.sign({
      sub: 'sales-1',
      email: 'v1@a.com',
      role: 'SALESPERSON',
      companyId: COMPANY,
    }),
    'sales-nocode': app.jwt.sign({
      sub: 'sales-nocode',
      email: 'v2@a.com',
      role: 'SALESPERSON',
      companyId: COMPANY,
    }),
    'admin-1': app.jwt.sign({
      sub: 'admin-1',
      email: 'a@a.com',
      role: 'ADMIN',
      companyId: COMPANY,
    }),
  }
})

afterAll(async () => {
  await app.close()
})

/** O filtro vendorCode do where casa com o código do cliente? */
function vendorMatches(filter: unknown, code: string): boolean {
  if (filter === undefined) return true
  if (typeof filter === 'string') return filter === code
  return (filter as { in: string[] }).in.includes(code)
}

beforeEach(() => {
  resetPrismaMock()
  // authenticate (active) e resolveViewerScope (idVendProt) leem o mesmo mock
  prismaMock.user.findUnique.mockImplementation(async (args: { where: { id: string } }) => ({
    active: true,
    idVendProt: VENDOR_CODE[args.where.id] ?? null,
  }))
  prismaMock.userPermission.findMany.mockImplementation(
    async (args: { where: { userId: string } }) =>
      (PERMISSIONS[args.where.userId] ?? []).map((key) => ({ permission: { key } }))
  )
  prismaMock.customer.findFirst.mockImplementation(
    async (args: { where: { id: string; companyId: string; vendorCode?: unknown } }) => {
      const customer = CUSTOMERS[args.where.id]
      if (!customer || args.where.companyId !== COMPANY) return null
      return vendorMatches(args.where.vendorCode, customer.vendorCode)
        ? { ...customer, orders: [] }
        : null
    }
  )
})

const get = (who: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${tokens[who]}` } })

describe('GET /customers/:id — ficha com o recorte do visualizador', () => {
  it('vendedor com código abre cliente da própria carteira → 200, só com os pedidos dele', async () => {
    const res = await get('sales-1', '/customers/cust-own')
    expect(res.statusCode).toBe(200)
    const args = prismaMock.customer.findFirst.mock.calls[0][0]
    expect(args.where).toMatchObject({ id: 'cust-own', companyId: COMPANY, vendorCode: '000001' })
    expect(args.include.orders.where).toEqual({ userId: { in: ['sales-1'] } })
  })

  it('o mesmo vendedor abre cliente de outra carteira → 404', async () => {
    const res = await get('sales-1', '/customers/cust-other')
    expect(res.statusCode).toBe(404)
    expect(res.json().message).toBe('Cliente não encontrado')
  })

  it('vendedor sem código: a ficha de qualquer cliente dá 404', async () => {
    expect((await get('sales-nocode', '/customers/cust-own')).statusCode).toBe(404)
    expect((await get('sales-nocode', '/customers/cust-other')).statusCode).toBe(404)
  })

  it('ADMIN abre qualquer cliente da empresa → 200, com os pedidos sem filtro de dono', async () => {
    const res = await get('admin-1', '/customers/cust-other')
    expect(res.statusCode).toBe(200)
    const args = prismaMock.customer.findFirst.mock.calls[0][0]
    expect(args.where).not.toHaveProperty('vendorCode')
    expect(args.include.orders.where).toEqual({})
  })
})

describe('GET /customers — a lista', () => {
  it('vendedor sem código recebe a lista vazia, não a empresa inteira', async () => {
    const res = await get('sales-nocode', '/customers')
    expect(res.statusCode).toBe(200)
    expect(prismaMock.customer.findMany.mock.calls[0][0].where).toMatchObject({
      companyId: COMPANY,
      vendorCode: { in: [] },
    })
  })

  it('vendedor com código: a própria carteira', async () => {
    await get('sales-1', '/customers')
    expect(prismaMock.customer.findMany.mock.calls[0][0].where).toMatchObject({
      vendorCode: '000001',
    })
  })
})
