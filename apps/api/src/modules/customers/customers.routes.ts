import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { requireCompany } from '../../middleware/require-company'
import { userRateLimit } from '../../lib/rate-limit'
import { listCustomers, getCustomerById } from './customers.service'
import { getLastPrices } from './last-prices.service'

export default async function customersRoutes(app: FastifyInstance) {
  // Um balde por registro do plugin: o app abre a rota uma vez por cliente
  const lastPricesLimit = userRateLimit(30, '1 minute')

  // GET /customers?search=...
  app.get(
    '/',
    { preHandler: [authenticate, requireCompany] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { search } = request.query as { search?: string }
      const customers = await listCustomers(request.user.companyId!, search, {
        id: request.user.sub,
        role: request.user.role,
      })
      return reply.send(customers)
    }
  )

  // GET /customers/:id
  app.get(
    '/:id',
    { preHandler: [authenticate, requireCompany] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const customer = await getCustomerById(request.user.companyId!, id, {
        id: request.user.sub,
        role: request.user.role,
      })
      return reply.send(customer)
    }
  )

  // GET /customers/:id/last-prices — último preço faturado por produto (plano
  // 050), com o mesmo recorte da ficha: fora da carteira, 404
  app.get(
    '/:id/last-prices',
    { preHandler: [authenticate, requireCompany, lastPricesLimit] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const prices = await getLastPrices(request.user.companyId!, id, {
        id: request.user.sub,
        role: request.user.role,
      })
      return reply.send(prices)
    }
  )
}
