import type { FastifyRequest } from 'fastify'

// Navegador sempre manda Origin num POST para outra origem, e script não
// consegue tirá-lo (cabeçalho proibido). O app RN (okhttp/NSURLSession) não
// manda. Plano 044: é assim que a API sabe para quem NÃO devolver o refresh
// token no corpo, sem cabeçalho combinado e sem quebrar app antigo.
export function isBrowserRequest(request: Pick<FastifyRequest, 'headers'>): boolean {
  const origin = request.headers.origin
  return typeof origin === 'string' && origin.length > 0
}

// Sinal de alerta para a observação (passo 2): Origin sem cara de navegador.
// Todo navegador põe "Mozilla/" no User-Agent; okhttp e CFNetwork não põem.
export function isOriginWithoutBrowserAgent(request: Pick<FastifyRequest, 'headers'>): boolean {
  const ua = request.headers['user-agent'] ?? ''
  return isBrowserRequest(request) && !/Mozilla\//.test(ua)
}

/** A família do User-Agent: o trecho antes da primeira "/" (okhttp, Addere, curl). */
export function uaFamily(userAgent: string | undefined): string {
  const family = (userAgent ?? '').split('/')[0].trim()
  return family || 'desconhecido'
}

/**
 * Registra o aviso da observação de 48 h do plano 044 quando a requisição tem
 * Origin sem User-Agent de navegador. Nunca registra o UA inteiro, o e-mail
 * nem o IP: só a rota e a família do UA.
 */
export function warnIfOriginWithoutBrowserAgent(
  request: Pick<FastifyRequest, 'headers' | 'log' | 'routeOptions'>
): void {
  if (!isOriginWithoutBrowserAgent(request)) return
  request.log.warn(
    { route: request.routeOptions.url, uaFamily: uaFamily(request.headers['user-agent']) },
    'auth: Origin sem User-Agent de navegador (plano 044)'
  )
}
