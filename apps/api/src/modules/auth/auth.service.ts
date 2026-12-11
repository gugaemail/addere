import { env } from '../../lib/env'
import { prisma } from '@addere/db'
import bcrypt from 'bcryptjs'
import { randomUUID } from 'crypto'
import { Resend } from 'resend'
import { escapeHtml, renderEmail } from '../../lib/email-layout'
import { AppError, badGateway, badRequest } from '../../lib/errors'
import { captureError } from '../../lib/sentry'
import { RESET_EMAIL_FAILED_MESSAGE, type LoginInput } from './auth.schema'

const REFRESH_TOKEN_EXPIRES_DAYS = 30

// Hash dummy para equalizar timing quando o email não existe (previne enumeração por timing)
const DUMMY_HASH = '$2b$12$X4kv7j5ZcGaB3dcBp3rlsOBWRPqhf3IkHGBuPtXOt0OjbhAVJBXkW'

export async function loginUser(input: LoginInput) {
  const user = await prisma.user.findFirst({
    where: { email: input.email, active: true },
  })

  // Executa bcrypt mesmo quando o usuário não existe para equalizar o tempo de resposta
  const passwordToCompare = user?.password ?? DUMMY_HASH
  const passwordValid = await bcrypt.compare(input.password, passwordToCompare)

  if (!user || !passwordValid) throw new AppError(401, 'Credenciais inválidas')

  return user
}

export async function createRefreshToken(userId: string): Promise<string> {
  const token = randomUUID()
  const expiresAt = new Date()
  expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_EXPIRES_DAYS)

  await prisma.refreshToken.create({ data: { token, userId, expiresAt } })

  return token
}

export async function rotateRefreshToken(oldToken: string) {
  const existing = await prisma.refreshToken.findUnique({
    where: { token: oldToken },
    include: { user: true },
  })

  if (!existing || existing.expiresAt < new Date()) {
    throw new AppError(401, 'Refresh token inválido ou expirado')
  }

  if (!existing.user.active) {
    throw new AppError(401, 'Usuário inativo')
  }

  // Rotação atômica: invalida o token antigo e emite um novo na mesma transação
  const newTokenValue = randomUUID()
  const expiresAt = new Date()
  expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_EXPIRES_DAYS)

  await prisma.$transaction([
    prisma.refreshToken.delete({ where: { token: oldToken } }),
    prisma.refreshToken.create({
      data: { token: newTokenValue, userId: existing.userId, expiresAt },
    }),
  ])

  const newToken = newTokenValue

  return { user: existing.user, newToken }
}

export async function revokeRefreshToken(token: string): Promise<void> {
  await prisma.refreshToken.deleteMany({ where: { token } })
}

// O painel no domínio da Addere (o mesmo fallback do billing-mailer.ts)
const WEB_URL = env.WEB_URL ?? 'https://admin.addere.com.br'
const RESET_TOKEN_EXPIRES_HOURS = 1

// Falha no envio vira erro com a mensagem de suporte. O e-mail que não existe
// continua respondendo sucesso; só a falha de envio de um e-mail cadastrado
// fica visível, e esconder essa falha deixava o usuário esperando um e-mail
// que nunca chegaria.
async function failResetEmail(token: string, cause: unknown): Promise<never> {
  console.error('[auth] Falha ao enviar e-mail de reset via Resend:', cause)
  captureError(cause, { module: 'auth', op: 'forgot-password' })
  // O token não chegou a ninguém: não deixa um link válido sobrando
  await prisma.passwordResetToken.delete({ where: { token } }).catch(() => undefined)
  throw badGateway(RESET_EMAIL_FAILED_MESSAGE)
}

export async function forgotPassword(email: string): Promise<void> {
  const user = await prisma.user.findFirst({ where: { email, active: true } })
  if (!user) return // não revelar se email existe

  const token = randomUUID()
  const expiresAt = new Date()
  expiresAt.setHours(expiresAt.getHours() + RESET_TOKEN_EXPIRES_HOURS)

  await prisma.passwordResetToken.create({ data: { token, userId: user.id, expiresAt } })

  if (!env.RESEND_API_KEY) {
    // Em produção, sem chave ninguém recebe o link: é falha de envio
    if (env.NODE_ENV === 'production') {
      return failResetEmail(token, new Error('RESEND_API_KEY não configurada'))
    }
    console.warn('[auth] RESEND_API_KEY não configurada — email de reset não enviado')
    return
  }

  const resend = new Resend(env.RESEND_API_KEY)
  const resetLink = `${WEB_URL}/resetar-senha?token=${token}`

  // O resend devolve { data, error } e NÃO lança quando a API recusa o envio
  // (domínio, chave, limite): sem olhar o `error`, a falha passava calada.
  let failure: unknown
  try {
    const { error } = await resend.emails.send({
      from: 'Addere <noreply@addere.com.br>',
      to: [user.email],
      subject: 'Redefinição de senha — Addere',
      ...renderEmail({
        preheader: `Link para redefinir a sua senha do Addere, válido por ${RESET_TOKEN_EXPIRES_HOURS} hora.`,
        heading: 'Redefinição de senha',
        paragraphs: [
          `Olá, ${escapeHtml(user.name)}.`,
          'Recebemos um pedido para redefinir a sua senha no Addere. Para escolher uma senha nova, use o botão abaixo.',
        ],
        action: { label: 'Redefinir senha', url: resetLink },
        closing: [
          `O link expira em ${RESET_TOKEN_EXPIRES_HOURS} hora. Se você não pediu, ignore este e-mail: a sua senha continua a mesma.`,
        ],
        reason:
          'Você recebeu este e-mail porque alguém pediu a redefinição de senha da sua conta no Addere.',
      }),
    })
    failure = error
  } catch (err) {
    failure = err
  }
  if (failure) await failResetEmail(token, failure)
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const resetToken = await prisma.passwordResetToken.findUnique({
    where: { token },
    include: { user: true },
  })

  if (!resetToken || resetToken.usedAt || resetToken.expiresAt < new Date()) {
    throw badRequest('Token inválido ou expirado')
  }

  const hashedPassword = await bcrypt.hash(newPassword, 12)

  await prisma.$transaction([
    prisma.user.update({ where: { id: resetToken.userId }, data: { password: hashedPassword } }),
    prisma.passwordResetToken.update({ where: { token }, data: { usedAt: new Date() } }),
    prisma.refreshToken.deleteMany({ where: { userId: resetToken.userId } }),
  ])
}
