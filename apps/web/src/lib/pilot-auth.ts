import { timingSafeEqual } from 'node:crypto'
import type { NextRequest } from 'next/server'

const same = (a: string | null, b: string) => {
  if (!a) return false
  const received = Buffer.from(a)
  const expected = Buffer.from(b)
  return received.length === expected.length && timingSafeEqual(received, expected)
}

/**
 * Vercel Cron (Bearer) ou chamada manual (x-cron-secret). Sem CRON_SECRET,
 * ninguém: antes, o cron comparava com `Bearer ${undefined}` e o texto
 * literal "Bearer undefined" autorizava o envio (plano 032).
 */
export function isCronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return (
    same(req.headers.get('authorization'), `Bearer ${secret}`) ||
    same(req.headers.get('x-cron-secret'), secret)
  )
}

// Autoriza chamadas às rotas /api/pilot/*:
// - CRON_SECRET (Vercel Cron / chamadas internas), ou
// - Bearer token do painel validado contra a API (exige SUPERADMIN ativo).
// O cookie addere_session é só um indicador de UX — nunca serve como autorização.
export async function isPilotRequestAuthorized(req: NextRequest): Promise<boolean> {
  if (isCronAuthorized(req)) return true

  const authHeader = req.headers.get('authorization')

  if (authHeader?.startsWith('Bearer ')) {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/auth/me`, {
        headers: { authorization: authHeader },
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      })
      if (!res.ok) return false
      const user = (await res.json()) as { role?: string; active?: boolean }
      return user.role === 'SUPERADMIN' && user.active !== false
    } catch {
      return false
    }
  }

  return false
}
