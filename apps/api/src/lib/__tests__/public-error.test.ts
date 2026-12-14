// A mensagem que chega ao vendedor quando o Protheus falha: status e detalhe
// curto do ERP, nunca a URL, o IP ou o texto do Prisma (plano 032).
import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import { AppError, badGateway } from '../errors'
import { toPublicIntegrationError } from '../public-error'

const GENERIC = 'Não foi possível falar com o Protheus agora. Se continuar, avise o administrador.'

describe('toPublicIntegrationError', () => {
  it('AppError passa igual (ex.: o ERP recusou o pedido)', () => {
    const err = badGateway('Pedido recusado: cliente bloqueado')
    expect(toPublicIntegrationError(err)).toBe(err)
  })

  it('erro do Prisma volta o próprio erro (handler global: 500)', () => {
    const err = new Prisma.PrismaClientKnownRequestError("Can't reach database", {
      code: 'P1001',
      clientVersion: '5.0.0',
    })
    const pub = toPublicIntegrationError(err)
    expect(pub).toBe(err)
    expect(pub).not.toBeInstanceOf(AppError)
  })

  it('resposta do ERP vira status + detalhe curto, sem a URL', () => {
    const err = Object.assign(
      new Error('Protheus 403 em http://10.0.0.5:8088/rest/PEDIDO — usuário sem acesso'),
      { response: { status: 403, data: { message: 'usuário sem acesso' } } }
    )
    const pub = toPublicIntegrationError(err)
    expect(pub).toBeInstanceOf(AppError)
    expect((pub as AppError).statusCode).toBe(422)
    expect(pub.message).toBe('Protheus 403 — usuário sem acesso')
    expect(pub.message).not.toContain('http')
  })

  it('resposta do ERP sem detalhe vira só o status', () => {
    const err = Object.assign(new Error('Protheus 500 em https://erp.cliente.com.br/rest'), {
      response: { status: 500, data: '' },
    })
    expect(toPublicIntegrationError(err).message).toBe('Protheus 500')
  })

  it('timeout vira a mensagem de timeout, sem a URL', () => {
    const pub = toPublicIntegrationError(new Error('Timeout de 60s em http://10.0.0.5:8088/rest'))
    expect(pub.message).toBe('O Protheus não respondeu a tempo. Tente de novo em alguns minutos.')
    expect((pub as AppError).statusCode).toBe(422)
  })

  it('erro de rede com IP vira a mensagem genérica', () => {
    const pub = toPublicIntegrationError(new Error('connect ECONNREFUSED 10.1.2.3:8088'))
    expect(pub.message).toBe(GENERIC)
    expect((pub as AppError).statusCode).toBe(422)
  })

  it('erro de rede com o nome do host (ENOTFOUND) vira a mensagem genérica', () => {
    const err = Object.assign(new Error('getaddrinfo ENOTFOUND erp.cliente.local'), {
      code: 'ENOTFOUND',
    })
    expect(toPublicIntegrationError(err).message).toBe(GENERIC)
  })

  it('recusa do anti-SSRF (host entre aspas) vira a mensagem genérica', () => {
    const pub = toPublicIntegrationError(
      new Error('apiPedido: endereço não permitido — "erp.interno"')
    )
    expect(pub.message).toBe(GENERIC)
  })

  it('mensagem sem endereço passa como está', () => {
    const msg =
      'Protheus encerrou a conexão sem responder. Verifique os logs do servidor Protheus (possível campo inválido ou erro interno).'
    expect(toPublicIntegrationError(new Error(msg)).message).toBe(msg)

    const token =
      'Token não encontrado na resposta (campo esperado: "access_token"). Campos recebidos: error'
    expect(toPublicIntegrationError(new Error(token)).message).toBe(token)
  })

  it('erro sem mensagem vira a genérica', () => {
    expect(toPublicIntegrationError({}).message).toBe(GENERIC)
  })
})
