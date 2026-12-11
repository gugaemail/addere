import { env } from '../../lib/env'
import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import {
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  RESET_EMAIL_FAILED_MESSAGE,
} from './auth.schema'
import {
  loginUser,
  createRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
  forgotPassword,
  resetPassword,
} from './auth.service'
import { AppError } from '../../lib/errors'
import { resolveCompanyAccess } from '../../lib/company-access'
import { authenticate } from '../../middleware/authenticate'
import { getEffectivePermissions } from '../permissions/permissions.service'
import { findPendingDocument } from '../billing/me.service'
import { isBrowserRequest, warnIfOriginWithoutBrowserAgent } from './browser-client'
import { prisma } from '@addere/db'

const COOKIE_NAME = 'refreshToken'
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30 // 30 dias em segundos

function cookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    secure,
    // Em produção (HTTPS): SameSite=None para permitir cross-origin entre
    // addere-web.vercel.app e addere-api.onrender.com.
    // Em desenvolvimento (HTTP): SameSite=Strict (same-origin apenas).
    sameSite: (secure ? 'none' : 'strict') as 'none' | 'strict',
    path: '/auth',
    maxAge: COOKIE_MAX_AGE,
  }
}

export default async function authRoutes(app: FastifyInstance) {
  const isProduction = env.NODE_ENV === 'production'

  // POST /auth/login — rate limit: 10 tentativas por minuto por IP.
  // O plugin LANÇA o que o errorResponseBuilder devolve: sem statusCode, o
  // handler global respondia 500 "Erro interno" no lugar do 429 (achado no
  // teste do trustProxy, plano 014). Vale para os cinco limites deste arquivo.
  app.post(
    '/login',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute',
          errorResponseBuilder: () => ({
            statusCode: 429,
            message: 'Muitas tentativas. Aguarde 1 minuto e tente novamente.',
          }),
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      warnIfOriginWithoutBrowserAgent(request)
      // Navegador (requisição com Origin) não recebe o refresh token no corpo,
      // só no cookie httpOnly — atrás de flag (plano 044)
      const hideFromBody =
        env.AUTH_HIDE_REFRESH_FROM_BROWSER === 'true' && isBrowserRequest(request)
      const result = loginSchema.safeParse(request.body)
      if (!result.success) {
        return reply
          .status(400)
          .send({ message: 'Dados inválidos', errors: result.error.flatten() })
      }

      try {
        const user = await loginUser(result.data)
        const refreshToken = await createRefreshToken(user.id)

        const accessToken = app.jwt.sign({
          sub: user.id,
          email: user.email,
          role: user.role,
          companyId: user.companyId,
        })

        reply.setCookie(COOKIE_NAME, refreshToken, cookieOptions(isProduction))

        return reply.send({
          accessToken,
          // mobile persiste no SecureStore para biometria; navegador recebe só
          // no cookie (plano 044)
          ...(hideFromBody ? {} : { refreshToken }),
          user: {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            companyId: user.companyId,
            createdAt: user.createdAt,
          },
        })
      } catch (err) {
        // AppError (credencial, token, usuário inativo) responde como antes; o
        // resto vai ao handler global (500 genérico + log) — plano 032
        if (err instanceof AppError) {
          return reply.status(err.statusCode).send({ message: err.message })
        }
        throw err
      }
    }
  )

  // POST /auth/refresh — rate limit: 30 tentativas por minuto por IP
  app.post(
    '/refresh',
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: '1 minute',
          errorResponseBuilder: () => ({
            statusCode: 429,
            message: 'Muitas tentativas. Aguarde 1 minuto e tente novamente.',
          }),
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      warnIfOriginWithoutBrowserAgent(request)
      // A regra é "navegador", não "veio do cookie": o app também renova só
      // com o cookie e grava o token do corpo (plano 044)
      const hideFromBody =
        env.AUTH_HIDE_REFRESH_FROM_BROWSER === 'true' && isBrowserRequest(request)
      // Token no corpo (mobile/biometria) tem prioridade sobre o cookie (web):
      // o app RN também guarda o cookie da sessão e o envia junto, então dar
      // prioridade ao cookie fazia a checagem de CSRF barrar o refresh do app.
      const cookieToken = request.cookies[COOKIE_NAME]
      const bodyToken = (request.body as { refreshToken?: string } | null)?.refreshToken
      const token = bodyToken ?? cookieToken
      if (!token) {
        return reply.status(401).send({ message: 'Refresh token ausente' })
      }

      // CSRF: só quando o token vem do cookie, que o browser anexa sozinho.
      // Browsers não enviam X-Requested-With em requisições cross-site (form/img/etc.),
      // e um token mandado explicitamente no corpo não é um vetor de CSRF.
      const usingCookie = !bodyToken && Boolean(cookieToken)
      if (usingCookie && request.headers['x-requested-with'] !== 'XMLHttpRequest') {
        return reply.status(403).send({ message: 'CSRF check falhou' })
      }

      try {
        const { user, newToken } = await rotateRefreshToken(token)

        const accessToken = app.jwt.sign({
          sub: user.id,
          email: user.email,
          role: user.role,
          companyId: user.companyId,
        })

        reply.setCookie(COOKIE_NAME, newToken, cookieOptions(isProduction))

        return reply.send(hideFromBody ? { accessToken } : { accessToken, refreshToken: newToken })
      } catch (err) {
        // AppError (credencial, token, usuário inativo) responde como antes; o
        // resto vai ao handler global (500 genérico + log) — plano 032
        if (err instanceof AppError) {
          return reply.status(err.statusCode).send({ message: err.message })
        }
        throw err
      }
    }
  )

  // GET /auth/me — retorna o usuário autenticado. Liberada para empresa
  // bloqueada (plano 017): é por ela que o app e o painel sabem do bloqueio
  app.get(
    '/me',
    { preHandler: authenticate, config: { allowBlockedCompany: true } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const user = await prisma.user.findUnique({
        where: { id: request.user.sub },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          active: true,
          createdAt: true,
          idVendProt: true,
          companyId: true,
          servedCities: true,
          managerId: true,
          company: {
            select: {
              name: true,
              intelligenceEnabled: true,
              intelligenceConfig: true,
              // Plano 017: o mesmo acesso que o authenticate calcula
              active: true,
              accessBlockedAt: true,
              accessBlockReason: true,
            },
          },
        },
      })
      if (!user) return reply.status(404).send({ message: 'Usuário não encontrado' })

      // Permissões efetivas + flag da camada de Inteligência (E1c — consumidos por web/mobile)
      const permissions = await getEffectivePermissions(request.user.sub, request.user.role)
      const intelligenceConfig = (user.company?.intelligenceConfig ?? null) as {
        defaultTone?: string
      } | null
      // Contrato aguardando aceite (plano 014): só o ADMIN vê a faixa do painel.
      // O painel compara pendingDocument.designatedAdmin.id com o usuário; o
      // app ignora o campo.
      const pendingDocument =
        user.role === 'ADMIN' && user.companyId ? await findPendingDocument(user.companyId) : null

      return reply.send({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        active: user.active,
        createdAt: user.createdAt,
        idVendProt: user.idVendProt,
        companyId: user.companyId,
        servedCities: user.servedCities,
        managerId: user.managerId,
        // O painel mostra no rodapé da sidebar em qual empresa a sessão está
        companyName: user.company?.name ?? null,
        // Perfil "Gerente" (SALESPERSON + intel.manager) — o app troca a home e
        // esconde a Rota por este campo; SUPERADMIN tem o catálogo inteiro
        intelManager: user.role !== 'SUPERADMIN' && permissions.has('intel.manager'),
        permissions: Array.from(permissions),
        company: user.company
          ? {
              intelligenceEnabled: user.company.intelligenceEnabled,
              defaultTone: intelligenceConfig?.defaultTone ?? 'informal',
              pendingDocument,
              access: resolveCompanyAccess(user.company),
            }
          : null,
      })
    }
  )

  // GET /auth/me/permissions — permissões efetivas do usuário autenticado.
  // Liberada para empresa bloqueada (plano 017), como o /auth/me
  app.get(
    '/me/permissions',
    { preHandler: authenticate, config: { allowBlockedCompany: true } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const permissions = await getEffectivePermissions(request.user.sub, request.user.role)
      return reply.send({ keys: Array.from(permissions) })
    }
  )

  // POST /auth/forgot-password — envia email de redefinição de senha
  app.post(
    '/forgot-password',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '5 minutes',
          errorResponseBuilder: () => ({
            statusCode: 429,
            message: 'Muitas tentativas. Aguarde 5 minutos e tente novamente.',
          }),
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const result = forgotPasswordSchema.safeParse(request.body)
      if (!result.success) return reply.status(400).send({ message: 'Email inválido' })

      try {
        await forgotPassword(result.data.email)
      } catch (err) {
        app.log.error(err, '[auth] forgotPassword falhou')
        // Quem pediu precisa saber que o e-mail não vai chegar: falha de envio
        // (502) ou erro inesperado (500), sempre com o caminho do suporte
        const status = err instanceof AppError ? err.statusCode : 500
        return reply.status(status).send({ message: RESET_EMAIL_FAILED_MESSAGE })
      }
      // E-mail não cadastrado também responde sucesso, para não revelar quem existe
      return reply.send({
        message: 'Se o e-mail estiver cadastrado, você receberá as instruções em breve.',
      })
    }
  )

  // POST /auth/reset-password — redefine a senha com o token recebido por e-mail
  app.post(
    '/reset-password',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '5 minutes',
          errorResponseBuilder: () => ({
            statusCode: 429,
            message: 'Muitas tentativas. Aguarde 5 minutos e tente novamente.',
          }),
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const result = resetPasswordSchema.safeParse(request.body)
      if (!result.success) return reply.status(400).send({ message: 'Dados inválidos' })

      try {
        await resetPassword(result.data.token, result.data.newPassword)
        return reply.send({ message: 'Senha redefinida com sucesso.' })
      } catch (err) {
        // AppError (credencial, token, usuário inativo) responde como antes; o
        // resto vai ao handler global (500 genérico + log) — plano 032
        if (err instanceof AppError) {
          return reply.status(err.statusCode).send({ message: err.message })
        }
        throw err
      }
    }
  )

  // POST /auth/logout — revoga o refresh token e limpa o cookie
  app.post(
    '/logout',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute',
          errorResponseBuilder: () => ({
            statusCode: 429,
            message: 'Muitas tentativas. Aguarde 1 minuto e tente novamente.',
          }),
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const token = request.cookies[COOKIE_NAME]
      if (token) {
        await revokeRefreshToken(token)
      }

      reply.clearCookie(COOKIE_NAME, { path: '/auth' })
      return reply.send({ message: 'Logout realizado com sucesso' })
    }
  )
}
