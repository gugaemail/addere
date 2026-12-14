// GET /products?codes=A,B (plano 036): o mix da visita acha, com rede, o
// produto que ficou fora dos 500 da lista completa do app
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const COMPANY = '11111111-1111-4111-8111-111111111111'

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
  prismaMock.product.findMany.mockResolvedValue([{ id: 'p1', protheusCode: 'A' }])
})

function getProducts(query: string) {
  return app.inject({
    method: 'GET',
    url: `/products${query}`,
    headers: { authorization: `Bearer ${token}` },
  })
}

describe('GET /products?codes=', () => {
  it('filtra por protheusCode in [A, B] e ativo, com a lista aparada e sem vazios', async () => {
    const res = await getProducts('?codes=A,%20B%20,,')
    expect(res.statusCode).toBe(200)
    expect(prismaMock.product.findMany).toHaveBeenCalledTimes(1)
    expect(prismaMock.product.findMany.mock.calls[0][0]).toEqual({
      where: { companyId: COMPANY, active: true, protheusCode: { in: ['A', 'B'] } },
    })
  })

  it('mais de 100 códigos: 400 e nada é consultado', async () => {
    const codes = Array.from({ length: 101 }, (_, i) => `P${i}`).join(',')
    const res = await getProducts(`?codes=${codes}`)
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toContain('100')
    expect(prismaMock.product.findMany).not.toHaveBeenCalled()
  })

  it('100 códigos ainda passam', async () => {
    const codes = Array.from({ length: 100 }, (_, i) => `P${i}`).join(',')
    expect((await getProducts(`?codes=${codes}`)).statusCode).toBe(200)
  })

  it('sem codes: a mesma chamada de antes (busca, ordem por nome e teto de 500)', async () => {
    const res = await getProducts('?search=saco')
    expect(res.statusCode).toBe(200)
    expect(prismaMock.product.findMany.mock.calls[0][0]).toEqual({
      where: {
        companyId: COMPANY,
        active: true,
        AND: [
          {
            OR: [
              { name: { contains: 'saco', mode: 'insensitive' } },
              { protheusCode: { contains: 'saco', mode: 'insensitive' } },
            ],
          },
        ],
      },
      orderBy: { name: 'asc' },
      take: 500,
    })
  })
})
