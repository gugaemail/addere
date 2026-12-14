import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { requireCompany } from '../../middleware/require-company'
import { badRequest } from '../../lib/errors'
import {
  MAX_PRODUCT_CODES,
  listProducts,
  listProductsByCodes,
  parseProductCodes,
} from './products.service'

export default async function productsRoutes(app: FastifyInstance) {
  // GET /products?search=... ou ?codes=A,B (plano 036: até 100 códigos)
  app.get(
    '/',
    { preHandler: [authenticate, requireCompany] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { search, codes } = request.query as { search?: string; codes?: string }
      if (typeof codes === 'string') {
        const list = parseProductCodes(codes)
        if (list.length > MAX_PRODUCT_CODES) {
          throw badRequest(`Informe no máximo ${MAX_PRODUCT_CODES} códigos de produto por vez`)
        }
        if (list.length > 0) {
          return reply.send(await listProductsByCodes(request.user.companyId!, list))
        }
      }
      const products = await listProducts(request.user.companyId!, search)
      return reply.send(products)
    }
  )
}
