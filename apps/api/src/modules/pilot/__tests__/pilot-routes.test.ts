// Rotas de métricas e de export do piloto na API (plano 040, passo 2): só o
// SUPERADMIN, data inválida é 400 e o CSV não deixa o Excel rodar fórmula.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'
import { csvCell } from '../pilot.routes'

const COMPANY_A = '11111111-1111-4111-8111-111111111111'

let app: FastifyInstance
let tokens: Record<string, string>

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  tokens = {
    super: app.jwt.sign({ sub: 'super-1', email: 's@a.com', role: 'SUPERADMIN' }),
    admin: app.jwt.sign({
      sub: 'admin-a',
      email: 'a@a.com',
      role: 'ADMIN',
      companyId: COMPANY_A,
    }),
  }
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  prismaMock.user.findUnique.mockResolvedValue({ active: true })
  prismaMock.company.findUnique.mockResolvedValue({ id: COMPANY_A })
  prismaMock.pilot.findUnique.mockResolvedValue({ id: 'pilot-1' })
  prismaMock.pilot.findUniqueOrThrow.mockResolvedValue({
    id: 'pilot-1',
    clientName: 'Cliente',
    startDate: new Date('2026-11-01T03:00:00.000Z'),
    endDate: new Date('2027-01-01T03:00:00.000Z'),
    status: 'ACTIVE',
    companyId: COMPANY_A,
    createdAt: new Date('2026-10-30T12:00:00.000Z'),
  })
})

const get = (url: string, token?: string) =>
  app.inject({
    method: 'GET',
    url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

describe('GET /admin/pilots/:id/metrics', () => {
  it('sem token → 401', async () => {
    expect((await get('/admin/pilots/pilot-1/metrics')).statusCode).toBe(401)
  })

  it('ADMIN → 403', async () => {
    expect((await get('/admin/pilots/pilot-1/metrics', tokens.admin)).statusCode).toBe(403)
  })

  it('SUPERADMIN → 200 com as métricas', async () => {
    const res = await get('/admin/pilots/pilot-1/metrics', tokens.super)
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.pilot.id).toBe('pilot-1')
    expect(body.dailyOrders).toHaveLength(14)
  })

  it('piloto inexistente → 404', async () => {
    prismaMock.pilot.findUnique.mockResolvedValue(null)
    expect((await get('/admin/pilots/nao-existe/metrics', tokens.super)).statusCode).toBe(404)
  })
})

describe('GET /admin/pilots/:id/export', () => {
  it('sem token → 401', async () => {
    expect((await get('/admin/pilots/pilot-1/export')).statusCode).toBe(401)
  })

  it('ADMIN → 403', async () => {
    expect((await get('/admin/pilots/pilot-1/export', tokens.admin)).statusCode).toBe(403)
  })

  it('since=abc → 400, não 500', async () => {
    const res = await get('/admin/pilots/pilot-1/export?since=abc', tokens.super)
    expect(res.statusCode).toBe(400)
  })

  it('since com dia que não existe → 400', async () => {
    const res = await get('/admin/pilots/pilot-1/export?since=2026-02-31', tokens.super)
    expect(res.statusCode).toBe(400)
  })

  it('SUPERADMIN → CSV com as colunas de antes e fórmula neutralizada', async () => {
    prismaMock.pilotEvent.findMany.mockResolvedValue([
      {
        occurredAt: new Date('2026-12-01T13:00:00.000Z'),
        metadata: { durationMs: 1000, totalValue: 50, itemCount: 2, wasOffline: true },
        rep: { name: '=HYPERLINK("http://x","clique")' },
      },
    ])

    const res = await get('/admin/pilots/pilot-1/export?since=2026-12-01', tokens.super)

    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8')
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="piloto-pilot-1-2026-12-01.csv"'
    )
    const [header, row] = res.body.split('\n')
    expect(header).toBe('"data","representante","duracao_ms","valor_total","itens","foi_offline"')
    expect(row).toContain(`"'=HYPERLINK(""http://x"",""clique"")"`)
    expect(row).toContain('"sim"')
    // since = 0h de São Paulo
    expect(prismaMock.pilotEvent.findMany.mock.calls[0][0].where.occurredAt).toEqual({
      gte: new Date('2026-12-01T03:00:00.000Z'),
    })
  })
})

describe('csvCell', () => {
  it('neutraliza =, +, - e @ no começo; o resto só ganha aspas', () => {
    expect(csvCell('=1+1')).toBe(`"'=1+1"`)
    expect(csvCell('+55 11')).toBe(`"'+55 11"`)
    expect(csvCell('-3')).toBe(`"'-3"`)
    expect(csvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`)
    expect(csvCell('Maria "Mari"')).toBe('"Maria ""Mari"""')
  })
})
