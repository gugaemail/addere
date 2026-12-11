import Fastify, { FastifyInstance } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import helmet from '@fastify/helmet'
import multipart from '@fastify/multipart'
import staticPlugin from '@fastify/static'
import path from 'node:path'
import fs from 'node:fs'
import cookiePlugin from './plugins/cookie'
import corsPlugin from './plugins/cors'
import jwtPlugin from './plugins/jwt'
import authRoutes from './modules/auth/auth.routes'
import customersRoutes from './modules/customers/customers.routes'
import productsRoutes from './modules/products/products.routes'
import ordersRoutes from './modules/orders/orders.routes'
import companiesRoutes from './modules/companies/companies.routes'
import branchesRoutes from './modules/branches/branches.routes'
import syncRoutes from './modules/sync/sync.routes'
import { initSchedulers } from './modules/sync/scheduler'
import { captureError, initSentry } from './lib/sentry'
import { registerIntelJobHandlers } from './modules/intelligence/jobs/register'
import { initIntelScheduler } from './modules/intelligence/jobs/scheduler'
import transportadorasRoutes from './modules/transportadoras/transportadoras.routes'
import condpagsRoutes from './modules/condpags/condpags.routes'
import intelligenceRoutes from './modules/intelligence/intelligence.routes'
import { pilotRoutes } from './modules/pilot/pilot.routes'
import helpRoutes from './modules/help/help.routes'
import usersRoutes from './modules/users/users.routes'
import permissionsRoutes, { userPermissionsRoutes } from './modules/permissions/permissions.routes'
import billingAdminRoutes from './modules/billing/billing.routes'
import contractTemplatesRoutes from './modules/billing/contract-templates.routes'
import contractDocumentsRoutes from './modules/billing/contract-documents.routes'
import billingMeRoutes from './modules/billing/me.routes'
import contractCancelRoutes from './modules/billing/contract-cancel.routes'
import invoicesRoutes from './modules/billing/invoices.routes'
import { initApplyDueTermsTicker } from './modules/billing/jobs/apply-due-terms'
import { initBillingScheduler } from './modules/billing/jobs/billing-scheduler'
import { initRetentionTicker } from './modules/ops/retention'
import { initPilotReportScheduler } from './modules/pilot/pilot-report-scheduler'
import { authenticate } from './middleware/authenticate'
import { env } from './lib/env'
import { registerErrorHandling } from './lib/error-handler'
import { redactQuery } from './lib/log-redact'

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    // IP real atrás do proxy do Render (plano 014: o aceite do contrato grava
    // o IP de quem aceita). Número de saltos, e não `true`: com `true` o
    // Fastify confia na cadeia inteira do X-Forwarded-For e o request.ip vira a
    // entrada mais à esquerda, que o próprio cliente escreve. Com N, ele confia
    // só nos N proxies mais próximos e ignora o que foi forjado à esquerda.
    //
    // Efeito no rate limit: o @fastify/rate-limit do login, do refresh, do
    // forgot-password, do reset-password e do logout usa request.ip como chave,
    // e o userRateLimit (lib/rate-limit.ts) cai nele sem usuário autenticado.
    // Sem isto, atrás do proxy todos os clientes tendem a dividir um balde só
    // (10 logins por minuto para o país inteiro); com isto, cada cliente tem o
    // seu. O código dos limitadores não muda.
    //
    // Função, e não o número: desde o 5.12.1 o Fastify recusa o número de
    // saltos ("falha fechado"), porque num servidor exposto direto o cliente
    // forjaria os saltos. No Render a API só recebe tráfego pelo proxy dele,
    // então confiar nos N saltos mais próximos continua seguro — e esta função
    // é exatamente o que o proxy-addr fazia com o número.
    trustProxy:
      env.TRUST_PROXY_HOPS > 0
        ? (_address: string, hop: number) => hop < env.TRUST_PROXY_HOPS
        : false,
    logger: {
      level: env.NODE_ENV === 'production' ? 'info' : 'debug',
      // Os mesmos campos do serializador padrão do Fastify 5, com a query sem
      // os valores: a busca de clientes levava CPF/CNPJ ao log (plano 032)
      serializers: {
        req: (req) => ({
          method: req.method,
          url: redactQuery(req.url),
          version: req.headers?.['accept-version'] as string | undefined,
          host: req.host,
          remoteAddress: req.ip,
          remotePort: req.socket?.remotePort,
        }),
      },
    },
  })

  // Plugins — a validação de env acontece no boot via lib/env (importado pelo server)
  await app.register(helmet, { global: true })
  await app.register(cookiePlugin)
  await app.register(corsPlugin)
  await app.register(jwtPlugin)

  // Rate limiting: desabilitado globalmente, ativado por rota onde necessário
  await app.register(rateLimit, { global: false })

  registerErrorHandling(app)

  // Upload de arquivos (screenshots da Central de Ajuda) — max 5MB, 1 arquivo por request
  await app.register(multipart, {
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  })

  // Serve pasta uploads/ (screenshots da Central de Ajuda) — somente autenticado:
  // as URLs contêm userId/ticketId e não podem ser públicas
  const uploadRoot = path.resolve(process.cwd(), env.UPLOAD_DIR)
  fs.mkdirSync(uploadRoot, { recursive: true })
  await app.register(async (scope) => {
    scope.addHook('onRequest', authenticate)
    await scope.register(staticPlugin, { root: uploadRoot, prefix: '/uploads/' })
  })

  // GET /health — sem autenticação; usado por load balancers, monitoramento e
  // pelo keep-alive (pré-requisito dos jobs noturnos da Inteligência). Faz ping
  // real no banco: 503 quando o Postgres está inacessível.
  app.get('/health', async (_request, reply) => {
    const { prisma } = await import('@addere/db')
    try {
      await prisma.$queryRaw`SELECT 1`
      return reply.send({
        status: 'ok',
        db: 'ok',
        environment: env.NODE_ENV,
        timestamp: new Date().toISOString(),
      })
    } catch {
      return reply.status(503).send({
        status: 'error',
        db: 'unreachable',
        environment: env.NODE_ENV,
        timestamp: new Date().toISOString(),
      })
    }
  })

  // Rotas
  await app.register(authRoutes, { prefix: '/auth' })
  await app.register(customersRoutes, { prefix: '/customers' })
  await app.register(productsRoutes, { prefix: '/products' })
  await app.register(ordersRoutes, { prefix: '/orders' })
  await app.register(companiesRoutes, { prefix: '/companies' })
  await app.register(branchesRoutes, { prefix: '/branches' })
  await app.register(syncRoutes, { prefix: '/sync' })
  await app.register(transportadorasRoutes, { prefix: '/transportadoras' })
  await app.register(condpagsRoutes, { prefix: '/condpags' })
  await app.register(intelligenceRoutes, { prefix: '/intel' })
  await app.register(pilotRoutes)
  await app.register(helpRoutes, { prefix: '/help' })
  await app.register(usersRoutes, { prefix: '/users' })
  await app.register(userPermissionsRoutes, { prefix: '/users' })
  await app.register(permissionsRoutes)
  await app.register(billingAdminRoutes, { prefix: '/admin/billing' })
  await app.register(contractTemplatesRoutes, { prefix: '/admin/billing/contract-templates' })
  await app.register(contractDocumentsRoutes, { prefix: '/admin/billing' })
  await app.register(contractCancelRoutes, { prefix: '/admin/billing' })
  await app.register(invoicesRoutes, { prefix: '/admin/billing' })
  await app.register(billingMeRoutes, { prefix: '/billing/me' })

  // Inicia schedulers de auto-sync após o servidor estar pronto
  initSentry()

  app.addHook('onReady', async () => {
    // Nenhum scheduler pode bloquear o boot: se este hook rejeitar, o Fastify
    // não sobe e a API fica fora do ar por causa de um job de segundo plano.
    try {
      await initSchedulers()
    } catch (err) {
      captureError(err, { module: 'scheduler' })
      app.log.error({ err }, '[scheduler] initSchedulers falhou — auto-sync off neste boot')
    }
    registerIntelJobHandlers()
    initIntelScheduler()
    initBillingScheduler()
    // Relatório semanal do piloto (plano 040): saiu do cron da Vercel
    initPilotReportScheduler()
    // Termos com "vale a partir de" no futuro mudam a Inteligência na data
    // (plano 014). O 016 absorve este ticker no agendador de cobrança.
    try {
      initApplyDueTermsTicker()
    } catch (err) {
      captureError(err, { module: 'apply-due-terms' })
      app.log.error({ err }, '[apply-due-terms] ticker não iniciou neste boot')
    }
    // Expurgo global e diário (plano 031): logs do Protheus, execuções de job e
    // visitas das empresas que o PURGE da Inteligência não alcança
    try {
      initRetentionTicker()
    } catch (err) {
      captureError(err, { module: 'retention' })
      app.log.error({ err }, '[retention] ticker não iniciou neste boot')
    }
  })

  return app
}
