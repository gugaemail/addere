// Login, refresh e redefinição de senha: as mensagens esperadas (credencial,
// token) respondem como antes; falha do servidor (banco fora do ar) vira 500
// genérico, sem o texto do Prisma com o endereço do banco (plano 032).
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

vi.mock('../../permissions/permissions.service', () => ({
  getEffectivePermissions: vi.fn(async () => new Set<string>()),
}))

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const DB_DOWN = "Can't reach database server at db.interno:5432"

let app: FastifyInstance

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
})

describe('POST /auth/login', () => {
  it('senha errada → 401 com a mensagem de sempre', async () => {
    prismaMock.user.findFirst.mockResolvedValue(null)
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'vendedor@addere.test', password: 'senha-errada' },
    })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({ message: 'Credenciais inválidas' })
  })

  it('banco fora do ar → 500 sem o texto do banco', async () => {
    prismaMock.user.findFirst.mockRejectedValue(new Error(DB_DOWN))
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'vendedor@addere.test', password: 'qualquer-senha' },
    })
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain('db.interno')
  })
})

describe('POST /auth/refresh', () => {
  it('token desconhecido → 401 com a mensagem de sempre', async () => {
    prismaMock.refreshToken.findUnique.mockResolvedValue(null)
    const res = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: 'nao-existe' },
    })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({ message: 'Refresh token inválido ou expirado' })
  })

  it('usuário inativo → 401 com a mensagem de sempre', async () => {
    prismaMock.refreshToken.findUnique.mockResolvedValue({
      token: 'rt',
      expiresAt: new Date(Date.now() + 60_000),
      user: { id: 'u1', active: false },
    })
    const res = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: 'rt' },
    })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({ message: 'Usuário inativo' })
  })

  it('banco fora do ar → 500 sem o texto do banco', async () => {
    prismaMock.refreshToken.findUnique.mockRejectedValue(new Error(DB_DOWN))
    const res = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: 'rt' },
    })
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain('db.interno')
  })
})

describe('POST /auth/reset-password', () => {
  it('token inválido → 400 com a mensagem de sempre', async () => {
    prismaMock.passwordResetToken.findUnique.mockResolvedValue(null)
    const res = await app.inject({
      method: 'POST',
      url: '/auth/reset-password',
      payload: { token: 'nao-existe', newPassword: 'nova-senha-123' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ message: 'Token inválido ou expirado' })
  })

  it('banco fora do ar → 500 sem o texto do banco', async () => {
    prismaMock.passwordResetToken.findUnique.mockRejectedValue(new Error(DB_DOWN))
    const res = await app.inject({
      method: 'POST',
      url: '/auth/reset-password',
      payload: { token: 'tk', newPassword: 'nova-senha-123' },
    })
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain('db.interno')
  })
})
