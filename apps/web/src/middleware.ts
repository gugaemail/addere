import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { safeNextPath } from '@/lib/home-redirect'
import { buildCsp } from '@/lib/csp'

// Cookie indicador de sessão ativa (sem valor sensível — apenas presença importa)
const SESSION_COOKIE = 'addere_session'
const PUBLIC_PATHS = ['/login', '/resetar-senha']
// Mesmo default do next.config.mjs: a CSP libera o connect-src para a API
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333'

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  const isPublic = PUBLIC_PATHS.some((p) => pathname.startsWith(p))
  const hasSession = !!request.cookies.get(SESSION_COOKIE)?.value

  if (!isPublic && !hasSession) {
    // Guarda o destino: sem isso um link direto para /inteligencia/saude
    // sempre terminava na home do papel depois do login.
    const login = new URL('/login', request.url)
    const next = safeNextPath(`${pathname}${request.nextUrl.search}`)
    if (next) login.searchParams.set('next', next)
    return NextResponse.redirect(login)
  }

  if (isPublic && hasSession) {
    // '/' decide a home pelo papel (E9): SUPERADMIN → /gestao; demais → /inteligencia
    const next = safeNextPath(request.nextUrl.searchParams.get('next'))
    return NextResponse.redirect(new URL(next ?? '/', request.url))
  }

  // CSP com nonce por requisição (plano 044). O Next lê a CSP da requisição
  // para pôr o nonce nos scripts que ele injeta; a resposta leva a mesma CSP.
  const nonce = btoa(crypto.randomUUID())
  const csp = buildCsp(nonce, { isDev: process.env.NODE_ENV === 'development', apiUrl: API_URL })
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', csp)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', csp)
  return response
}

export const config = {
  // /api/* fica fora: hoje só o health-check, que não tem sessão (o cron do
  // relatório do piloto foi para a API no plano 040); o redirect para /login o
  // quebrava. Fica fora também o túnel do Sentry (`/monitoring`), que sem
  // sessão era redirecionado e perdia o erro.
  matcher: ['/((?!api|monitoring|_next/static|_next/image|favicon.ico).*)'],
}
