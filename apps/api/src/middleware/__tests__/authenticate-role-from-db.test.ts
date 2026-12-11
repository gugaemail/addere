// Papel e empresa lidos do banco no authenticate (plano 023). O access token
// vive 8h: sem isto, um ADMIN rebaixado ou um usuário movido de empresa
// continuaria agindo com o papel e a empresa do JWT até ele expirar. A
// consulta é a mesma que já conferia o `active` — nenhuma ida a mais ao banco.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../test-utils/prisma-mock'
import { buildApp } from '../../app'

const COMPANY_A = '11111111-1111-4111-8111-111111111111'
const COMPANY_B = '22222222-2222-4222-8222-222222222222'
const USER = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'

let app: FastifyInstance

// O que o banco diz do usuário, independente do token
let dbRole: string
let dbCompanyId: string | null

function sign(role: string, companyId: string | null = COMPANY_A) {
  return app.jwt.sign({ sub: USER, email: 'ana@example.com', role, companyId })
}

const getCompany = (token: string, id = COMPANY_A) =>
  app.inject({
    method: 'GET',
    url: `/companies/${id}`,
    headers: { authorization: `Bearer ${token}` },
  })

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  dbRole = 'ADMIN'
  dbCompanyId = COMPANY_A
  prismaMock.user.findUnique.mockImplementation(async () => ({
    active: true,
    role: dbRole,
    companyId: dbCompanyId,
    company: { active: true, accessBlockedAt: null, accessBlockReason: null },
  }))
  prismaMock.company.findUnique.mockResolvedValue({
    id: COMPANY_A,
    name: 'Distribuidora Exemplo',
    passProtheus: null,
    branches: [],
    users: [],
    _count: { orders: 0 },
  })
})

describe('authenticate: papel e empresa valem os do banco (plano 023)', () => {
  it('token diz ADMIN, banco diz SALESPERSON → requireCompanyScope recusa com 403', async () => {
    dbRole = 'SALESPERSON'

    const res = await getCompany(sign('ADMIN'))

    expect(res.statusCode).toBe(403)
    expect(res.json()).toEqual({ message: 'Acesso restrito a administradores' })
    expect(prismaMock.company.findUnique).not.toHaveBeenCalled()
  })

  it('token e banco dizem SALESPERSON → o mesmo 403 de sempre', async () => {
    dbRole = 'SALESPERSON'

    const res = await getCompany(sign('SALESPERSON'))

    expect(res.statusCode).toBe(403)
    expect(res.json()).toEqual({ message: 'Acesso restrito a administradores' })
  })

  it('token e banco dizem ADMIN da empresa → 200 (controle)', async () => {
    const res = await getCompany(sign('ADMIN'))

    expect(res.statusCode).toBe(200)
    expect(res.json().id).toBe(COMPANY_A)
  })

  it('ADMIN movido para outra empresa: o token ainda diz A, o banco diz B → 403 em A', async () => {
    dbCompanyId = COMPANY_B

    const res = await getCompany(sign('ADMIN', COMPANY_A), COMPANY_A)

    expect(res.statusCode).toBe(403)
    expect(prismaMock.company.findUnique).not.toHaveBeenCalled()
  })

  it('a guarda do ADMIN das rotas /billing/me recusa o rebaixado com NOT_COMPANY_ADMIN', async () => {
    dbRole = 'SALESPERSON'

    const res = await app.inject({
      method: 'GET',
      url: '/billing/me',
      headers: { authorization: `Bearer ${sign('ADMIN')}` },
    })

    expect(res.statusCode).toBe(403)
    expect(res.json()).toEqual({
      message: 'Acesso restrito ao administrador da empresa',
      code: 'NOT_COMPANY_ADMIN',
    })
  })
})
