// O que o vendedor vê quando o envio ou a consulta ao Protheus falha. O texto
// completo (com URL do ERP) fica no log de chamadas do Protheus e no log do
// servidor; na tela, só o status e o detalhe curto do ERP — plano 032.
import { Prisma } from '@prisma/client'
import { AppError, unprocessable } from './errors'
import { protheusErrorDetail } from '../modules/sync/protheus.client'

// URL, IP (com porta) ou o valor entre aspas das mensagens do url-validator
// (`— "host"`). As aspas de "Token não encontrado (campo esperado: "x")" não
// são endereço e passam.
const ADDRESS = /(https?:\/\/\S+|\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b|—\s*"[^"]*")/i

// Erro de rede do Node (ENOTFOUND, ECONNREFUSED, EHOSTUNREACH...): a mensagem
// traz o host ou o IP do ERP
const NODE_NETWORK_CODE = /^E[A-Z_]+$/

const TIMEOUT_MESSAGE = 'O Protheus não respondeu a tempo. Tente de novo em alguns minutos.'
const UNREACHABLE_MESSAGE =
  'Não foi possível falar com o Protheus agora. Se continuar, avise o administrador.'

export function isPrismaError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError ||
    err instanceof Prisma.PrismaClientUnknownRequestError ||
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientValidationError ||
    err instanceof Prisma.PrismaClientRustPanicError
  )
}

export function toPublicIntegrationError(err: unknown): Error {
  if (err instanceof AppError) return err
  if (isPrismaError(err)) return err as Error // handler global: 500 genérico + log
  const e = err as {
    message?: string
    code?: unknown
    response?: { status?: number; data?: unknown }
  }
  if (e?.response?.status) {
    const detail = protheusErrorDetail(e.response.data)
    return unprocessable(`Protheus ${e.response.status}${detail ? ` — ${detail}` : ''}`)
  }
  const message = e?.message ?? ''
  if (/^Timeout/i.test(message)) return unprocessable(TIMEOUT_MESSAGE)
  if (typeof e?.code === 'string' && NODE_NETWORK_CODE.test(e.code))
    return unprocessable(UNREACHABLE_MESSAGE)
  if (!message || ADDRESS.test(message)) return unprocessable(UNREACHABLE_MESSAGE)
  return unprocessable(message)
}
