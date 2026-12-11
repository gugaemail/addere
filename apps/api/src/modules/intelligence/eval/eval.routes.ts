// Rotas do eval do agente (E6) — prefixo /intel/admin/eval. Só o SUPERADMIN
// (plano 028): o eval chama o modelo fora do teto e do orçamento da empresa, e
// o ADMIN de cliente tem intel.admin por padrão. O teste de modelo do painel
// usa o job EVAL (billing), e os scripts chamam o serviço direto.
import { FastifyInstance } from 'fastify'
import { requireSuperAdmin } from '../../../middleware/authenticate'
import { resolveTenant } from '../../../middleware/resolve-tenant'
import { userRateLimit } from '../../../lib/rate-limit'
import { freezeEvalCases, runEval } from './eval.service'

export default async function evalRoutes(app: FastifyInstance) {
  const superadminOnly = requireSuperAdmin

  // Congela casos a partir dos sinais atuais (snapshot pseudonimizado)
  app.post(
    '/freeze',
    { preHandler: [superadminOnly, userRateLimit(2, '1 minute')] },
    async (request, reply) => {
      const company = await resolveTenant(request, reply, 'body')
      if (!company) return
      const created = await freezeEvalCases(company)
      return reply.send({ created })
    }
  )

  // Roda a regressão (antes de mudar prompt/modelo — doc §5.3)
  app.post(
    '/run',
    { preHandler: [superadminOnly, userRateLimit(1, '1 minute')] },
    async (request, reply) => {
      const company = await resolveTenant(request, reply, 'body')
      if (!company) return
      return reply.send(await runEval(company))
    }
  )
}
