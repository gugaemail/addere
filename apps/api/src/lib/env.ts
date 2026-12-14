import { z } from 'zod'

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  DATABASE_URL_DIRECT: z.string().min(1),
  JWT_SECRET: z.string().min(1),
  JWT_REFRESH_SECRET: z.string().min(1),
  PROTHEUS_ENCRYPTION_KEY: z.string().length(64),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.string().default('3333'),
  // Uma ou mais origens extras permitidas no CORS, separadas por vírgula
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  // Navegador (requisição com Origin) não recebe o refresh token no corpo do
  // login/refresh, só no cookie httpOnly (plano 044). Liga só depois da
  // observação de 48 h do plano.
  AUTH_HIDE_REFRESH_FROM_BROWSER: z.enum(['true', 'false']).default('false'),
  UPLOAD_DIR: z.string().default('uploads'),
  RESEND_API_KEY: z.string().optional(),
  // Camada de Inteligência: 'mock' usa o gerador sintético (dev/smoke sem Protheus)
  INTEL_SQL_ADAPTER: z.enum(['protheus', 'mock']).default('protheus'),
  SENTRY_DSN: z.string().url().optional(),
  // Agente LLM (E6, decisão D13) — sem chave ou desligado, tudo cai no só-motor
  ANTHROPIC_API_KEY: z.string().optional(),
  INTEL_LLM_MODEL: z.string().default('claude-sonnet-5'),
  INTEL_LLM_ENABLED: z.enum(['true', 'false']).default('true'),
  // Teto diário das gerações sem vendedor (perdas da equipe toda, chave '*');
  // o de cada vendedor fica no cadastro do usuário (users.llmDailyTokenCap)
  INTEL_LLM_DAILY_TOKEN_CAP: z.coerce.number().int().positive().default(100_000),
  // Self-check cobra exatidão de inteiros abaixo de mil (dias, contagens,
  // posições) — plano 043. Nasce desligada; liga depois do eval com e sem ela.
  INTEL_SELFCHECK_STRICT_INTEGERS: z.enum(['true', 'false']).default('false'),
  // Geocodificação (E15-F1, decisão D14a) — Nominatim agora; Google via stub
  INTEL_GEOCODER: z.enum(['nominatim', 'google', 'mock']).default('nominatim'),
  GOOGLE_GEOCODING_API_KEY: z.string().optional(),
  // Teto de enderecos por execucao do job GEO. 300 cabe no noturno a 1 req/s
  // do Nominatim; com Google (sem esse limite) da para subir e fazer a carga
  // inicial de uma base inteira numa noite so.
  INTEL_GEO_MAX_PER_RUN: z.coerce.number().int().positive().max(20_000).default(300),
  WEB_URL: z.string().url().optional(),
  // Quantos proxies ficam na frente da API (no Render, a Cloudflare e o
  // balanceador: 2, vindo do render.yaml). O Fastify confia só nesses saltos do
  // X-Forwarded-For para achar o IP de quem chama; 0 desliga.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  // Agendador do faturamento (plano 016): gera faturas, encerra contratos e
  // manda lembretes. Desligado por padrão. Em produção, só liga depois do
  // primeiro contrato aceito; no staging, só de propósito, para teste.
  BILLING_JOBS_ENABLED: z.enum(['true', 'false']).default('false'),
  // Relatório semanal do piloto (plano 040): segunda-feira, a partir das 05:00
  // de São Paulo, para os ADMIN das empresas com piloto ACTIVE. Desligado por padrão.
  PILOT_WEEKLY_REPORT_ENABLED: z.enum(['true', 'false']).default('false'),
})

export type Env = z.infer<typeof envSchema>

/**
 * Variável de ambiente criada sem valor (comum no painel do Render/Vercel) chega
 * como string vazia, e string vazia NÃO é o mesmo que "não definida" para o zod:
 * `SENTRY_DSN=""` reprova em `.url()` e derruba o processo no boot, `PORT=""`
 * passaria batido pelo `.default()`. Tratamos vazio como ausente.
 */
export function withoutEmptyValues(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'string' && value.trim() === '') continue
    cleaned[key] = value
  }
  return cleaned
}

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return envSchema.parse(withoutEmptyValues(source))
}

// Valida no boot — lança erro claro antes de qualquer plugin Fastify carregar
export const env = parseEnv()
