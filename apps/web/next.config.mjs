import { withSentryConfig } from '@sentry/nextjs'

// A Content-Security-Policy saiu daqui (plano 044): com nonce por requisição,
// ela é montada no middleware (src/lib/csp.ts).

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@addere/types'],

  // APP_ENV não tem o prefixo NEXT_PUBLIC_, então no bundle do navegador ele
  // chegava como undefined: o Sentry do cliente subia sem `environment` e com
  // tracesSampleRate 1.0 em produção. Inline explícito no build.
  env: { APP_ENV: process.env.APP_ENV ?? 'development' },

  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ]
  },
}

export default withSentryConfig(nextConfig, {
  silent: true,
  // Opção fixa aqui vence a variável de ambiente, então errar o slug é silencioso:
  // com `silent: true` o upload falha e o build termina verde. A org é
  // `gh-engenharia` (era 'addere', que não existe). Os defaults cobrem build
  // local; na Vercel as duas vêm do ambiente.
  org: process.env.SENTRY_ORG ?? 'gh-engenharia',
  project: process.env.SENTRY_PROJECT ?? 'addere-web',
  widenClientFileUpload: true,
  tunnelRoute: '/monitoring',
  hideSourceMaps: true,
  disableLogger: true,
})
