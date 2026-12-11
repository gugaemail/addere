// Plano 044: com AUTH_HIDE_REFRESH_FROM_BROWSER ligada, o navegador (quem manda
// Origin) recebe o refresh token só no cookie httpOnly, e não no corpo do login
// e do refresh. O app RN não manda Origin e continua recebendo — inclusive no
// refresh só com o cookie, a primeira tentativa do auth.store.ts do app, que
// grava o token do corpo no SecureStore.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify'

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }))

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

vi.mock('../auth.service', () => ({
  loginUser: vi.fn(async () => ({
    id: 'user-1',
    name: 'Ana Vendedora',
    email: 'vendedor@addere.test',
    role: 'SALESPERSON',
    companyId: 'company-1',
    createdAt: new Date('2026-01-01T12:00:00Z'),
  })),
  createRefreshToken: vi.fn(async () => 'refresh-do-login'),
  rotateRefreshToken: vi.fn(async (token: string) => {
    if (token !== TOKEN_VALIDO) throw new Error('Refresh token inválido ou expirado')
    return {
      user: {
        id: 'user-1',
        email: 'vendedor@addere.test',
        role: 'SALESPERSON',
        companyId: 'company-1',
      },
      newToken: 'refresh-girado',
    }
  }),
  revokeRefreshToken: vi.fn(),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
}))

vi.mock('../../permissions/permissions.service', () => ({
  getEffectivePermissions: vi.fn(async () => []),
}))

// O aviso de verdade, com o logger da requisição trocado por um espião
vi.mock('../browser-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../browser-client')>()
  return {
    ...actual,
    warnIfOriginWithoutBrowserAgent: (request: FastifyRequest) =>
      actual.warnIfOriginWithoutBrowserAgent({
        headers: request.headers,
        routeOptions: request.routeOptions,
        log: { warn } as unknown as FastifyBaseLogger,
      }),
  }
})

import { resetPrismaMock } from '../../../test-utils/prisma-mock'
import { env } from '../../../lib/env'
import { buildApp } from '../../../app'
import { isBrowserRequest, isOriginWithoutBrowserAgent, uaFamily } from '../browser-client'

const TOKEN_VALIDO = 'refresh-valido'
const COOKIE = `refreshToken=${TOKEN_VALIDO}`
const PAINEL = 'https://admin.addere.com.br'
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36'

let app: FastifyInstance
const flagBefore = env.AUTH_HIDE_REFRESH_FROM_BROWSER

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  warn.mockClear()
})

afterEach(() => {
  env.AUTH_HIDE_REFRESH_FROM_BROWSER = flagBefore
})

function flag(on: boolean) {
  env.AUTH_HIDE_REFRESH_FROM_BROWSER = on ? 'true' : 'false'
}

const login = (headers: Record<string, string> = {}) =>
  app.inject({
    method: 'POST',
    url: '/auth/login',
    headers,
    payload: { email: 'vendedor@addere.test', password: 'senha12345' },
  })

const refresh = (opts: {
  cookie?: boolean
  body?: object
  xhr?: boolean
  headers?: Record<string, string>
}) =>
  app.inject({
    method: 'POST',
    url: '/auth/refresh',
    headers: {
      ...(opts.cookie ? { cookie: COOKIE } : {}),
      ...(opts.xhr ? { 'x-requested-with': 'XMLHttpRequest' } : {}),
      ...opts.headers,
    },
    payload: opts.body ?? {},
  })

const setsCookie = (res: { headers: Record<string, unknown> }) =>
  String(res.headers['set-cookie'] ?? '').includes('refreshToken=')

describe('flag desligada (padrão): nada muda', () => {
  it('o padrão da variável é false', () => {
    expect(flagBefore).toBe('false')
  })

  it('login com Origin: o corpo tem o refreshToken', async () => {
    flag(false)
    const res = await login({ origin: PAINEL, 'user-agent': CHROME })
    expect(res.statusCode).toBe(200)
    expect(res.json().refreshToken).toBe('refresh-do-login')
  })

  it('refresh do painel (cookie, X-Requested-With e Origin): o corpo tem o refreshToken', async () => {
    flag(false)
    const res = await refresh({ cookie: true, xhr: true, headers: { origin: PAINEL } })
    expect(res.statusCode).toBe(200)
    expect(res.json().refreshToken).toBe('refresh-girado')
  })
})

describe('flag ligada', () => {
  beforeEach(() => flag(true))

  it('login do navegador (Origin e UA Mozilla): sem refreshToken no corpo, com o cookie', async () => {
    const res = await login({ origin: PAINEL, 'user-agent': CHROME })
    expect(res.statusCode).toBe(200)
    expect(res.json()).not.toHaveProperty('refreshToken')
    expect(res.json().accessToken).toEqual(expect.any(String))
    expect(setsCookie(res)).toBe(true)
  })

  it('login do app (sem Origin): o corpo tem o refreshToken', async () => {
    const res = await login({ 'user-agent': 'okhttp/4.12.0' })
    expect(res.statusCode).toBe(200)
    expect(res.json().refreshToken).toBe('refresh-do-login')
  })

  it('refresh do painel (cookie, X-Requested-With e Origin): sem refreshToken no corpo', async () => {
    const res = await refresh({
      cookie: true,
      xhr: true,
      headers: { origin: PAINEL, 'user-agent': CHROME },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).not.toHaveProperty('refreshToken')
    expect(res.json().accessToken).toEqual(expect.any(String))
    expect(setsCookie(res)).toBe(true)
  })

  // O caso que protege o app: a 1ª tentativa do refreshSession (auth.store.ts)
  // é só com o cookie e grava data.refreshToken no SecureStore. Sem o token no
  // corpo, o SecureStore recusa undefined e o vendedor perde a sessão.
  it('refresh do app só com o cookie e X-Requested-With, sem Origin: o corpo tem o refreshToken', async () => {
    const res = await refresh({
      cookie: true,
      xhr: true,
      headers: { 'user-agent': 'okhttp/4.12.0' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().refreshToken).toBe('refresh-girado')
  })

  it('refresh do app com o token no corpo, sem Origin (2ª tentativa): o corpo tem o refreshToken', async () => {
    const res = await refresh({ body: { refreshToken: TOKEN_VALIDO } })
    expect(res.statusCode).toBe(200)
    expect(res.json().refreshToken).toBe('refresh-girado')
  })

  it('o CSRF do fluxo de cookie continua valendo', async () => {
    const res = await refresh({ cookie: true, headers: { origin: PAINEL } })
    expect(res.statusCode).toBe(403)
  })
})

describe('aviso da observação de 48 h', () => {
  it.each([false, true])(
    'Origin com UA okhttp (flag %s): o aviso é registrado uma vez, só com a rota e a família do UA',
    async (on) => {
      flag(on)
      await refresh({
        body: { refreshToken: TOKEN_VALIDO },
        headers: { origin: PAINEL, 'user-agent': 'okhttp/4.12.0' },
      })
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(
        { route: '/auth/refresh', uaFamily: 'okhttp' },
        'auth: Origin sem User-Agent de navegador (plano 044)'
      )
    }
  )

  it('no login também', async () => {
    await login({ origin: PAINEL, 'user-agent': 'Addere/1.4 CFNetwork/1490' })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toEqual({ route: '/auth/login', uaFamily: 'Addere' })
  })

  it('navegador de verdade (Mozilla) ou app sem Origin: nenhum aviso', async () => {
    await login({ origin: PAINEL, 'user-agent': CHROME })
    await refresh({ body: { refreshToken: TOKEN_VALIDO }, headers: { 'user-agent': 'okhttp/4' } })
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('browser-client — funções puras', () => {
  const req = (headers: Record<string, string>) => ({ headers })

  it('navegador é quem manda Origin não vazio', () => {
    expect(isBrowserRequest(req({ origin: PAINEL }))).toBe(true)
    expect(isBrowserRequest(req({}))).toBe(false)
    expect(isBrowserRequest(req({ origin: '' }))).toBe(false)
  })

  it('Origin sem "Mozilla/" no UA é o sinal de alerta', () => {
    expect(isOriginWithoutBrowserAgent(req({ origin: PAINEL, 'user-agent': 'okhttp/4' }))).toBe(
      true
    )
    expect(isOriginWithoutBrowserAgent(req({ origin: PAINEL }))).toBe(true)
    expect(isOriginWithoutBrowserAgent(req({ origin: PAINEL, 'user-agent': CHROME }))).toBe(false)
    expect(isOriginWithoutBrowserAgent(req({ 'user-agent': 'okhttp/4' }))).toBe(false)
  })

  it('uaFamily corta no primeiro "/"', () => {
    expect(uaFamily('okhttp/4.12.0')).toBe('okhttp')
    expect(uaFamily('curl/8.4.0')).toBe('curl')
    expect(uaFamily('Addere/1.4 CFNetwork/1490 Darwin/23')).toBe('Addere')
    expect(uaFamily(undefined)).toBe('desconhecido')
  })
})
