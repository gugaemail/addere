import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  AxiosError,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'

// lib/api.ts cria o axios client no import e lê env — o mock é obrigatório
vi.mock('../../config/env', () => ({ env: { apiUrl: 'http://localhost:3333' } }))

// Refresh de sessão do painel (plano 047). Segura o bug do "F5 em /users cai
// no login": dois POST /auth/refresh em paralelo derrubavam a sessão, porque
// o refresh token gira a cada uso. Também cobre o 403 COMPANY_BLOCKED (plano
// 017), que não é sessão inválida.
//
// Escrito contra o comportamento do plano 044: para o navegador a API devolve
// só o accessToken no corpo do refresh (o refresh token fica no cookie
// httpOnly). O painel manda o corpo vazio, com o cookie, e lê só o
// accessToken — os mocks abaixo devolvem exatamente isso.

type ApiModule = typeof import('../api')

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// Deixa as rejeições do adapter percorrerem o interceptor até o await do refresh
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

let mod: ApiModule
let post: ReturnType<typeof vi.fn>
let validToken: string
let adapter: ReturnType<typeof vi.fn<AxiosAdapter>>
let blockedUrls: string[]

function authorizationOf(config: InternalAxiosRequestConfig): string | undefined {
  const value = config.headers.get('Authorization')
  return typeof value === 'string' ? value : undefined
}

function fail(config: InternalAxiosRequestConfig, status: number, data: object): Promise<never> {
  const response = { status, data, statusText: '', headers: {}, config } as AxiosResponse
  return Promise.reject(new AxiosError('x', 'ERR_BAD_REQUEST', config, null, response))
}

beforeEach(async () => {
  vi.stubGlobal('document', { cookie: '' })
  vi.stubGlobal('window', { location: { href: '' }, dispatchEvent: vi.fn() })
  vi.stubGlobal(
    'CustomEvent',
    class {
      constructor(public type: string) {}
    }
  )

  // Módulo novo a cada teste: zera _accessToken e _refreshPromise
  vi.resetModules()
  mod = await import('../api')
  // O refresh usa o axios global, não o `api`: pega a mesma instância que o
  // api.ts recém-importado usa
  const { default: axios } = await import('axios')
  post = vi.spyOn(axios, 'post') as unknown as ReturnType<typeof vi.fn>

  validToken = 't2'
  blockedUrls = []
  adapter = vi.fn<AxiosAdapter>((config) => {
    if (blockedUrls.includes(config.url ?? '')) {
      return fail(config, 403, { code: 'COMPANY_BLOCKED', message: 'Acesso suspenso' })
    }
    if (authorizationOf(config) !== `Bearer ${validToken}`) {
      return fail(config, 401, {})
    }
    return Promise.resolve({
      data: { url: config.url },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    })
  })
  mod.api.defaults.adapter = adapter
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('api — token na requisição', () => {
  it('manda o access token em memória no Authorization', async () => {
    validToken = 't1'
    mod.setAccessToken('t1')

    await expect(mod.api.get('/users')).resolves.toMatchObject({ status: 200 })

    expect(authorizationOf(adapter.mock.calls[0][0])).toBe('Bearer t1')
    expect(post).not.toHaveBeenCalled()
  })
})

describe('api — refresh de sessão (promessa única)', () => {
  it('dois 401 ao mesmo tempo abrem UM refresh, e as duas requisições repetem com o token novo', async () => {
    const refresh = deferred<{ data: { accessToken: string } }>()
    post.mockReturnValueOnce(refresh.promise)

    const users = mod.api.get('/users')
    const companies = mod.api.get('/companies')
    await flush()

    // Se o spy não foi chamado, o api.ts está usando outra instância do axios
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith(
      'http://localhost:3333/auth/refresh',
      {},
      expect.objectContaining({
        withCredentials: true,
        headers: expect.objectContaining({ 'X-Requested-With': 'XMLHttpRequest' }),
      })
    )

    // Plano 044: o corpo do refresh traz só o accessToken
    refresh.resolve({ data: { accessToken: 't2' } })

    await expect(users).resolves.toMatchObject({ data: { url: '/users' } })
    await expect(companies).resolves.toMatchObject({ data: { url: '/companies' } })
    expect(post).toHaveBeenCalledTimes(1)
    expect(mod.getAccessToken()).toBe('t2')

    const retried = adapter.mock.calls.slice(2).map(([config]) => authorizationOf(config))
    expect(retried).toEqual(['Bearer t2', 'Bearer t2'])
  })

  it('a promessa é liberada ao terminar: um 401 depois abre um refresh novo', async () => {
    post
      .mockResolvedValueOnce({ data: { accessToken: 't2' } })
      .mockResolvedValueOnce({ data: { accessToken: 't3' } })

    await mod.api.get('/users')
    expect(post).toHaveBeenCalledTimes(1)

    // O t2 expirou: o próximo 401 não pode reaproveitar a promessa antiga
    validToken = 't3'
    await expect(mod.api.get('/companies')).resolves.toMatchObject({ status: 200 })

    expect(post).toHaveBeenCalledTimes(2)
    expect(mod.getAccessToken()).toBe('t3')
  })

  it('refresh falhou: rejeita com o 401 original, limpa a sessão e manda para /login', async () => {
    mod.setAccessToken('t1')
    post.mockRejectedValueOnce(new Error('refresh recusado'))

    const error = await mod.api.get('/users').catch((err: unknown) => err)

    expect(error).toBeInstanceOf(AxiosError)
    expect((error as AxiosError).response?.status).toBe(401)
    expect(window.location.href).toBe('/login')
    expect(mod.getAccessToken()).toBeNull()
    expect(document.cookie).toContain('addere_session=;')
  })

  it('sem laço: a requisição repetida que leva 401 de novo rejeita, com um refresh só', async () => {
    validToken = 'nenhum'
    post.mockResolvedValue({ data: { accessToken: 't2' } })

    const error = await mod.api.get('/users').catch((err: unknown) => err)

    expect((error as AxiosError).response?.status).toBe(401)
    expect(post).toHaveBeenCalledTimes(1)
    expect(adapter).toHaveBeenCalledTimes(2)
  })

  it('401 nas rotas de auth não dispara refresh', async () => {
    for (const url of ['/auth/login', '/auth/refresh', '/auth/logout']) {
      const error = await mod.api.post(url, {}).catch((err: unknown) => err)
      expect((error as AxiosError).response?.status).toBe(401)
    }

    expect(post).not.toHaveBeenCalled()
    expect(window.location.href).toBe('')
  })
})

describe('api — empresa bloqueada (plano 017)', () => {
  it('403 COMPANY_BLOCKED avisa o AuthContext e rejeita, sem refresh nem logout', async () => {
    mod.setAccessToken('t2')
    blockedUrls = ['/intel/manager/losses']

    const error = await mod.api.get('/intel/manager/losses').catch((err: unknown) => err)

    expect((error as AxiosError).response?.status).toBe(403)
    expect(window.dispatchEvent).toHaveBeenCalledTimes(1)
    expect(vi.mocked(window.dispatchEvent).mock.calls[0][0].type).toBe(mod.COMPANY_BLOCKED_EVENT)
    expect(post).not.toHaveBeenCalled()
    expect(window.location.href).toBe('')
    expect(mod.getAccessToken()).toBe('t2')
  })
})
