// "Sincronizar Clientes" do painel (POST /sync/customers): é sempre a carga
// completa, como a de produtos — o INTERV da agenda é só do auto-sync (plano 029).
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

const syncCustomers = vi.fn()
vi.mock('../customers.sync', () => ({
  syncCustomers: (...args: unknown[]) => syncCustomers(...args),
}))

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const COMPANY_A = '11111111-1111-4111-8111-111111111111'

let app: FastifyInstance
let adminToken: string

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  adminToken = app.jwt.sign({
    sub: 'admin-a',
    email: 'a@a.com',
    role: 'ADMIN',
    companyId: COMPANY_A,
  })
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  syncCustomers.mockReset()
  prismaMock.user.findUnique.mockResolvedValue({ active: true })
  prismaMock.userPermission.findMany.mockResolvedValue([{ permission: { key: 'sync.protheus' } }])
  prismaMock.company.findUnique.mockResolvedValue({ id: COMPANY_A })
})

describe('POST /sync/customers', () => {
  it('ADMIN da empresa sincroniza com a carga completa', async () => {
    syncCustomers.mockResolvedValue({ synced: 12, total: 12, errors: [] })

    const res = await app.inject({
      method: 'POST',
      url: '/sync/customers',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { companyId: COMPANY_A },
    })

    expect(res.statusCode).toBe(200)
    expect(syncCustomers).toHaveBeenCalledWith(COMPANY_A, 'syncCustomers', { full: true })
    expect(res.json()).toMatchObject({ synced: 12 })
  })
})
