import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'
// Mesmo path-to-regexp que o Next usa internamente para compilar `config.matcher`
// (ver next/dist/lib/try-to-parse-path.js) — garante que o teste reflita o build real.
// @ts-expect-error módulo interno do Next sem declaração de tipos
import { pathToRegexp } from 'next/dist/compiled/path-to-regexp'
import { middleware, config } from '../../middleware'

const SESSION_COOKIE = 'addere_session'

// Regexes compiladas a partir do matcher exportado (uma por padrão)
const matcherRegexps: RegExp[] = (config.matcher as string[]).map((source) => pathToRegexp(source))
const matchesMiddleware = (pathname: string) => matcherRegexps.some((re) => re.test(pathname))

function makeRequest(pathname: string, opts: { session?: boolean } = {}) {
  const request = new NextRequest(new URL(`http://localhost${pathname}`))
  if (opts.session) request.cookies.set(SESSION_COOKIE, '1')
  return request
}

describe('middleware config.matcher', () => {
  it('não casa rotas /api/* (cron e pilot têm autenticação própria)', () => {
    expect(matchesMiddleware('/api/cron/weekly-report')).toBe(false)
    expect(matchesMiddleware('/api/pilot/abc/export')).toBe(false)
    expect(matchesMiddleware('/api/health')).toBe(false)
  })

  it('não casa assets internos do Next', () => {
    expect(matchesMiddleware('/_next/static/chunks/main.js')).toBe(false)
    expect(matchesMiddleware('/_next/image?url=x')).toBe(false)
    expect(matchesMiddleware('/favicon.ico')).toBe(false)
  })

  it('não casa o túnel do Sentry (plano 044: sem sessão, o erro era redirecionado)', () => {
    expect(matchesMiddleware('/monitoring')).toBe(false)
    expect(matchesMiddleware('/monitoring?o=1&p=2')).toBe(false)
  })

  it('casa páginas da aplicação', () => {
    expect(matchesMiddleware('/')).toBe(true)
    expect(matchesMiddleware('/login')).toBe(true)
    expect(matchesMiddleware('/dashboard')).toBe(true)
    expect(matchesMiddleware('/empresas/123')).toBe(true)
  })
})

describe('middleware(request)', () => {
  it('redireciona rota protegida sem sessão para /login', () => {
    const res = middleware(makeRequest('/dashboard'))
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')!).pathname).toBe('/login')
  })

  it('deixa passar rota protegida com cookie de sessão', () => {
    const res = middleware(makeRequest('/dashboard', { session: true }))
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
  })

  it('deixa passar rotas públicas sem sessão', () => {
    for (const path of ['/login', '/resetar-senha', '/resetar-senha?token=abc']) {
      const res = middleware(makeRequest(path))
      expect(res.status).toBe(200)
      expect(res.headers.get('location')).toBeNull()
    }
  })

  it("redireciona rota pública com sessão ativa para '/' (home por papel — E9)", () => {
    const res = middleware(makeRequest('/login', { session: true }))
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')!).pathname).toBe('/')
  })
})

describe('middleware — destino do login', () => {
  it('guarda o caminho pedido no ?next=', () => {
    const res = middleware(makeRequest('/inteligencia/saude'))
    const location = new URL(res.headers.get('location') as string)

    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('next')).toBe('/inteligencia/saude')
  })

  it('com sessão, devolve o usuário ao destino guardado', () => {
    const request = new NextRequest(new URL('http://localhost/login?next=/inteligencia/saude'))
    request.cookies.set(SESSION_COOKIE, '1')

    const location = new URL(middleware(request).headers.get('location') as string)
    expect(location.pathname).toBe('/inteligencia/saude')
  })

  it('ignora destino externo e cai na home', () => {
    const request = new NextRequest(new URL('http://localhost/login?next=https://evil.test'))
    request.cookies.set(SESSION_COOKIE, '1')

    const location = new URL(middleware(request).headers.get('location') as string)
    expect(location.pathname).toBe('/')
  })
})

describe('middleware — CSP com nonce (plano 044)', () => {
  const nonceOf = (csp: string | null) => /'nonce-([^']+)'/.exec(csp ?? '')?.[1]

  it('página interna com sessão sai com a CSP e o nonce', () => {
    const res = middleware(makeRequest('/dashboard', { session: true }))
    const csp = res.headers.get('content-security-policy')

    expect(res.status).toBe(200)
    expect(csp).toContain("'nonce-")
    const scriptSrc = csp?.split('; ').find((d) => d.startsWith('script-src '))
    expect(scriptSrc).not.toContain("'unsafe-inline'")
  })

  it('o nonce muda a cada requisição', () => {
    const first = middleware(makeRequest('/dashboard', { session: true }))
    const second = middleware(makeRequest('/dashboard', { session: true }))

    const a = nonceOf(first.headers.get('content-security-policy'))
    const b = nonceOf(second.headers.get('content-security-policy'))
    expect(a).toBeTruthy()
    expect(b).toBeTruthy()
    expect(a).not.toBe(b)
  })

  it('a requisição repassada ao Next leva o mesmo nonce e a mesma CSP', () => {
    const res = middleware(makeRequest('/login'))
    const csp = res.headers.get('content-security-policy')

    // O Next expõe os cabeçalhos sobrescritos da requisição como
    // x-middleware-request-<nome> na resposta do NextResponse.next
    expect(res.headers.get('x-middleware-request-x-nonce')).toBe(nonceOf(csp))
    expect(res.headers.get('x-middleware-request-content-security-policy')).toBe(csp)
  })

  it('redirecionamento não leva CSP (a página de destino monta a dela)', () => {
    const res = middleware(makeRequest('/dashboard'))

    expect(res.status).toBe(307)
    expect(res.headers.get('content-security-policy')).toBeNull()
  })
})
