import { FastifyRequest, FastifyReply } from 'fastify'
import { authenticate } from './authenticate'

// preHandler: exige que o usuário autenticado pertença a uma empresa.
// Compor após authenticate/requirePermission — request.user já validado.
export async function requireCompany(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!request.user.companyId) {
    return reply
      .status(403)
      .send({ message: 'Rota disponível apenas para usuários de uma empresa' })
  }
}

/**
 * preHandler de rota de empresa com :id na URL (E23): SUPERADMIN abre qualquer
 * empresa; ADMIN só a dele; os demais papéis, 403. É o que abre o menu Empresas
 * para o ADMIN cadastrar e conferir a integração sem depender do SUPERADMIN.
 *
 * Fica de fora de propósito (seguem só do SUPERADMIN): listar/criar empresa,
 * editar razão social/CNPJ e o liga-desliga da empresa — o ADMIN se trancaria
 * para fora e só o SUPERADMIN reverteria.
 */
export function requireCompanyScope(param = 'id') {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await authenticate(request, reply)
    if (reply.sent) return

    const { role } = request.user
    if (role === 'SUPERADMIN') return
    if (role !== 'ADMIN') {
      return reply.status(403).send({ message: 'Acesso restrito a administradores' })
    }

    const id = (request.params as Record<string, string | undefined>)[param]
    if (!id) {
      return reply.status(400).send({ message: 'Informe o companyId da empresa' })
    }
    assertSameCompany(request, reply, id)
  }
}

/**
 * preHandler das rotas /billing/me/* (plano 014): só o ADMIN de uma empresa.
 * O SUPERADMIN também leva 403, porque tem as rotas /admin/billing. Deixa
 * QUALQUER ADMIN da empresa passar: o que só o administrador indicado faz
 * (aceitar, e no 015 pedir licenças) confere também assertDesignatedAdmin,
 * dentro da transação. O 015, o 016 e o 017 usam esta mesma guarda.
 */
export function requireCompanyAdmin() {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await authenticate(request, reply)
    if (reply.sent) return
    if (request.user.role !== 'ADMIN' || !request.user.companyId) {
      // O papel vem do banco (plano 023): o ADMIN rebaixado com a página aberta
      // cai aqui, e o código diz ao painel para reler o /auth/me
      return reply.status(403).send({
        message: 'Acesso restrito ao administrador da empresa',
        code: 'NOT_COMPANY_ADMIN',
      })
    }
  }
}

// Para rotas que recebem companyId no body/params: ADMIN só acessa a própria
// empresa; SUPERADMIN acessa qualquer uma.
export function assertSameCompany(
  request: FastifyRequest,
  reply: FastifyReply,
  companyId: string
): boolean {
  const { role, companyId: userCompanyId } = request.user
  if (role !== 'SUPERADMIN' && companyId !== userCompanyId) {
    reply.status(403).send({ message: 'Acesso negado' })
    return false
  }
  return true
}
