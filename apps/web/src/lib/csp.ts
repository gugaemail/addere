/**
 * CSP do painel (plano 044): script só com o nonce da requisição.
 *
 * Montada no middleware a cada requisição, porque o nonce muda sempre. Antes
 * ficava fixa no `next.config.mjs`, com `'unsafe-inline'` em `script-src`.
 */
export function buildCsp(nonce: string, opts: { isDev: boolean; apiUrl: string }): string {
  return [
    "default-src 'self'",
    // 'strict-dynamic': os chunks que o Next injeta herdam a confiança do
    // script com nonce. O host do Sentry fica para navegador sem CSP3.
    // Em desenvolvimento o Next carrega os módulos via eval (HMR e
    // source maps): sem 'unsafe-eval' o painel nem hidrata localmente.
    // Em produção a lista continua fechada.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.isDev ? " 'unsafe-eval'" : ''} https://*.sentry.io`,
    "style-src 'self' 'unsafe-inline'",
    // O Sentry Replay comprime a gravação num Web Worker criado de um
    // blob: — sem worker-src o navegador cai no fallback de script-src
    // e bloqueia (console.error em toda página, replay sem compressão).
    "worker-src 'self' blob:",
    "img-src 'self' data: https:",
    `connect-src 'self' ${opts.apiUrl} https://*.sentry.io`,
    "frame-ancestors 'none'",
  ].join('; ')
}
