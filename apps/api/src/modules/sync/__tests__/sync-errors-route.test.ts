// Erros das rotas de sincronização (plano 032): o /sync/metas, que o app do
// vendedor chama, responde 502 sem a URL do apiMetaVend; o sync do ADMIN
// mantém a mensagem (a URL é diagnóstico dele), mas erro do Prisma vira 500.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

const syncProducts = vi.fn()
vi.mock('../products.sync', () => ({ syncProducts: (...args: unknown[]) => syncProducts(...args) }))
const fetchMetaVendedor = vi.fn()
vi.mock('../metas.sync', () => ({
  fetchMetaVendedor: (...args: unknown[]) => fetchMetaVendedor(...args),
}))

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const COMPANY_A = '11111111-1111-4111-8111-111111111111'

let app: FastifyInstance
let tokens: Record<string, string>

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  tokens = {
    super: app.jwt.sign({ sub: 'super-1', email: 's@a.com', role: 'SUPERADMIN' }),
    salesA: app.jwt.sign({
      sub: 'sales-a',
      email: 'v@a.com',
      role: 'SALESPERSON',
      companyId: COMPANY_A,
    }),
  }
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  syncProducts.mockReset()
  fetchMetaVendedor.mockReset()
  prismaMock.user.findUnique.mockResolvedValue({ active: true })
  prismaMock.company.findUnique.mockResolvedValue({ id: COMPANY_A })
})

const metas = () =>
  app.inject({
    method: 'GET',
    url: '/sync/metas',
    headers: { authorization: `Bearer ${tokens.salesA}` },
  })

const products = () =>
  app.inject({
    method: 'POST',
    url: '/sync/products',
    headers: { authorization: `Bearer ${tokens.super}` },
    payload: { companyId: COMPANY_A },
  })

describe('GET /sync/metas — erro do Protheus', () => {
  it('resposta do ERP → 502 com status e detalhe, sem a URL', async () => {
    fetchMetaVendedor.mockRejectedValue(
      Object.assign(new Error('Protheus 403 em http://10.0.0.5:8088/rest/META — sem acesso'), {
        response: { status: 403, data: { message: 'sem acesso' } },
      })
    )
    const res = await metas()
    expect(res.statusCode).toBe(502)
    expect(res.json()).toEqual({ message: 'Protheus 403 — sem acesso' })
    expect(res.body).not.toContain('http')
  })

  it('falha de rede com a URL → 502 com a mensagem genérica', async () => {
    fetchMetaVendedor.mockRejectedValue(new Error('URL inválida: http://erp.interno/rest/meta'))
    const res = await metas()
    expect(res.statusCode).toBe(502)
    expect(res.body).not.toContain('http')
    expect(res.body).not.toContain('erp.interno')
  })

  it('erro do Prisma → 500 genérico', async () => {
    fetchMetaVendedor.mockRejectedValue(
      new Prisma.PrismaClientUnknownRequestError("Can't reach database server at db.interno", {
        clientVersion: '5.0.0',
      })
    )
    const res = await metas()
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain('db.interno')
  })
})

describe('POST /sync/products — erro na sincronização do ADMIN', () => {
  it('erro do Prisma no upsert → 500 genérico', async () => {
    syncProducts.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError(
        'Timed out fetching a new connection at db.interno',
        {
          code: 'P2024',
          clientVersion: '5.0.0',
        }
      )
    )
    const res = await products()
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain('db.interno')
  })

  it('falha de comunicação com o ERP → 502 com a mensagem completa (diagnóstico do ADMIN)', async () => {
    syncProducts.mockRejectedValue(new Error('Timeout de 60s em https://erp.example.com/rest/prod'))
    const res = await products()
    expect(res.statusCode).toBe(502)
    expect(res.json()).toEqual({ message: 'Timeout de 60s em https://erp.example.com/rest/prod' })
  })
})
