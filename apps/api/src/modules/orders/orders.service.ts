import { Prisma } from '@prisma/client'
import { prisma } from '@addere/db'
import { isCustomerBlocked, productPriceForUf } from '@addere/types'
import { notFound, forbidden, unprocessable, conflict } from '../../lib/errors'
import { priceOrderItems } from './orders.pricing'
import type { CreateOrderInput, UpdateOrderInput } from './orders.schema'

const orderInclude = {
  customer: { select: { id: true, name: true, document: true, uf: true } },
  // Quem criou — o gerente vê os pedidos da equipe e precisa saber de quem é
  user: { select: { id: true, name: true } },
  // cnpj: o app distingue filiais de mesmo nome no detalhe e na edição
  branch: { select: { id: true, name: true, idProtheus: true, cnpj: true } },
  transportadora: { select: { id: true, nome: true } },
  condPag: { select: { id: true, nome: true } },
  items: {
    // protheusCode: copiar o pedido no app acha pelo código o produto que
    // ficou fora dos 500 da lista salva no aparelho (plano 036)
    include: { product: { select: { id: true, name: true, unit: true, protheusCode: true } } },
  },
} as const

// Verifica se o usuário tem permissão para definir transportadora/condição de pagamento
// diferentes do padrão cadastrado no cliente. Lança erro se não tiver.
export async function assertCarrierAndPaymentTermsAllowed(
  companyId: string,
  customerId: string,
  input: { transportId?: string; condId?: string },
  permissions: Set<string>
): Promise<void> {
  if (input.transportId === undefined && input.condId === undefined) return

  const customer = await prisma.customer.findFirst({ where: { id: customerId, companyId } })
  if (!customer) throw notFound('Cliente não encontrado')

  if (input.transportId !== undefined && !permissions.has('orders.change_carrier')) {
    const defaultTransp = customer.transpPadrao
      ? await prisma.transportadora.findFirst({
          where: { companyId, protheusCode: customer.transpPadrao },
        })
      : null
    if (input.transportId !== (defaultTransp?.id ?? '')) {
      throw forbidden('Você não tem permissão para alterar a transportadora do pedido')
    }
  }

  if (input.condId !== undefined && !permissions.has('orders.change_payment_terms')) {
    const defaultCond = customer.condPagPadrao
      ? await prisma.condPag.findFirst({
          where: { companyId, protheusCode: customer.condPagPadrao },
        })
      : null
    if (input.condId !== (defaultCond?.id ?? '')) {
      throw forbidden('Você não tem permissão para alterar a condição de pagamento do pedido')
    }
  }
}

const BLOCKED_CUSTOMER_MESSAGE = 'Cliente bloqueado no Protheus — não é possível fazer pedido'

// Pedido só para cliente da empresa, não excluído (active) e não bloqueado no
// Protheus (A1_MSBLQL='1'). O app já não oferece o bloqueado — aqui é a garantia,
// inclusive para pedido offline que chega depois do bloqueio
// Devolve a UF do cliente: o preço de tabela do item depende dela
async function assertCustomerAcceptsOrders(
  companyId: string,
  customerId: string
): Promise<{ uf: string | null }> {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, companyId, active: true },
    select: { msblql: true, uf: true },
  })
  if (!customer) throw notFound('Cliente não encontrado')
  if (isCustomerBlocked(customer.msblql)) throw unprocessable(BLOCKED_CUSTOMER_MESSAGE)
  return { uf: customer.uf }
}

// Garante que filial, transportadora e condição de pagamento referenciadas
// pertencem à empresa do usuário — ids de outra empresa eram aceitos sem checagem
async function assertOrderRefsBelongToCompany(
  companyId: string,
  refs: { branchId?: string; transportId?: string; condId?: string }
): Promise<void> {
  const [branch, transp, cond] = await Promise.all([
    refs.branchId
      ? prisma.branch.findFirst({
          where: { id: refs.branchId, companyId, active: true },
          select: { id: true },
        })
      : Promise.resolve(null),
    refs.transportId
      ? prisma.transportadora.findFirst({
          where: { id: refs.transportId, companyId },
          select: { id: true },
        })
      : Promise.resolve(null),
    refs.condId
      ? prisma.condPag.findFirst({ where: { id: refs.condId, companyId }, select: { id: true } })
      : Promise.resolve(null),
  ])
  if (refs.branchId && !branch) throw unprocessable('Filial não encontrada')
  if (refs.transportId && !transp) throw unprocessable('Transportadora não encontrada')
  if (refs.condId && !cond) throw unprocessable('Condição de pagamento não encontrada')
}

/**
 * Dono(s) visíveis nas leituras: o vendedor vê os seus; o gerente, os da
 * equipe (users/data-scope:orderOwnerIds). `null` é o escopo 'company' (ADMIN/
 * intel.admin/SUPERADMIN) — sem filtro de dono, a empresa inteira, sem
 * excluir pedidos de usuário desativado. Escrita continua só do dono.
 */
type OrderOwners = string | string[] | null

export function ownerWhere(owners: OrderOwners) {
  if (owners === null) return {}
  return Array.isArray(owners) ? { userId: { in: owners } } : { userId: owners }
}

export async function getOrder(owners: OrderOwners, companyId: string, orderId: string) {
  return prisma.order.findFirst({
    where: { id: orderId, companyId, ...ownerWhere(owners) },
    include: orderInclude,
  })
}

export async function listOrders(owners: OrderOwners, companyId: string, limit?: number) {
  return prisma.order.findMany({
    where: { companyId, ...ownerWhere(owners) },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: orderInclude,
  })
}

export async function getOrderStats(owners: OrderOwners, companyId: string) {
  const where = { companyId, ...ownerWhere(owners) }
  const [totalOrders, pendingOrders, syncedOrders, revenueResult] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.count({ where: { ...where, status: 'PENDING' } }),
    prisma.order.count({ where: { ...where, status: 'SYNCED' } }),
    prisma.order.aggregate({ where, _sum: { total: true } }),
  ])

  return {
    totalOrders,
    pendingOrders,
    syncedOrders,
    totalRevenue: revenueResult._sum.total?.toString() ?? '0',
  }
}

export async function resetOrderToPending(companyId: string, orderId: string) {
  const order = await prisma.order.findFirst({ where: { id: orderId, companyId } })
  if (!order) throw notFound('Pedido não encontrado')
  if (order.status !== 'SYNCED')
    throw unprocessable('Apenas pedidos com status SYNCED podem ser revertidos para PENDING')
  return prisma.order.update({
    where: { id: orderId },
    data: { status: 'PENDING', protheusOrderId: null, syncedAt: null },
    include: orderInclude,
  })
}

export async function cancelOrder(userId: string, companyId: string, orderId: string) {
  const order = await prisma.order.findFirst({ where: { id: orderId, userId, companyId } })
  if (!order) throw notFound('Pedido não encontrado')
  if (order.status === 'CANCELLED') throw unprocessable('Pedido já está cancelado')
  if (order.status !== 'PENDING' && order.status !== 'SYNCED')
    throw unprocessable('Apenas pedidos pendentes ou sincronizados podem ser cancelados')

  // Grava só se o pedido continua como foi lido. O envio ao Protheus marca o
  // pedido SYNCED, ainda sem número, antes do POST (orders.sync): cancelar nesse
  // meio deixaria cancelado um pedido que pode entrar no ERP. Sincronizado só se
  // cancela com número — o caso do pedido que o Protheus não encontrou
  const { count } = await prisma.order.updateMany({
    where: {
      id: orderId,
      status: order.status,
      ...(order.status === 'SYNCED' ? { protheusOrderId: { not: null } } : {}),
    },
    data: { status: 'CANCELLED' },
  })
  if (count === 0) {
    throw conflict(
      'O pedido mudou de situação (pode estar sendo enviado ao Protheus) e não foi cancelado. Atualize a tela e confira o status.'
    )
  }
  return prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude })
}

export async function updateOrder(
  userId: string,
  companyId: string,
  orderId: string,
  input: UpdateOrderInput,
  permissions: Set<string>
) {
  const order = await prisma.order.findFirst({ where: { id: orderId, userId, companyId } })
  if (!order) throw notFound('Pedido não encontrado')
  if (order.status !== 'PENDING') throw unprocessable('Apenas pedidos pendentes podem ser editados')

  const customer = await assertCustomerAcceptsOrders(companyId, order.customerId)
  await assertCarrierAndPaymentTermsAllowed(companyId, order.customerId, input, permissions)
  await assertOrderRefsBelongToCompany(companyId, input)

  const productIds = input.items.map((i) => i.productId)
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, companyId, active: true },
  })

  if (products.length !== productIds.length) {
    throw unprocessable('Um ou mais produtos não foram encontrados ou estão inativos')
  }

  const defaultPrices = new Map(products.map((p) => [p.id, productPriceForUf(p, customer.uf)]))
  const { items: itemsWithTotals, orderTotal } = priceOrderItems(input.items, defaultPrices)

  return prisma.$transaction(async (tx) => {
    // Só grava se o pedido ainda está PENDING: o envio ao Protheus pode ter
    // começado depois da leitura acima. O UPDATE condicional trava a linha até
    // o fim da transação, e o claim do envio (orders.sync) espera por ele e lê
    // o pedido já editado. Sem isto, o Protheus podia receber a filial antiga
    // enquanto o banco ficava com a nova
    const { count } = await tx.order.updateMany({
      where: { id: orderId, status: 'PENDING' },
      data: {
        ...(input.branchId ? { branchId: input.branchId } : {}),
        transportId: input.transportId ?? null,
        condId: input.condId ?? null,
        emissao: input.emissao ? new Date(input.emissao) : null,
        mennota: input.mennota,
        notes: input.notes,
        total: orderTotal,
      },
    })
    if (count === 0) throw unprocessable('Apenas pedidos pendentes podem ser editados')

    await tx.orderItem.deleteMany({ where: { orderId } })
    return tx.order.update({
      where: { id: orderId },
      data: { items: { create: itemsWithTotals } },
      include: orderInclude,
    })
  })
}

export async function createOrder(
  userId: string,
  companyId: string,
  input: CreateOrderInput,
  permissions: Set<string>
) {
  const customer = await assertCustomerAcceptsOrders(companyId, input.customerId)
  await assertCarrierAndPaymentTermsAllowed(companyId, input.customerId, input, permissions)
  await assertOrderRefsBelongToCompany(companyId, input)

  // Busca os produtos para calcular os preços (filtrado pela empresa)
  const productIds = input.items.map((i) => i.productId)
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, companyId, active: true },
  })

  if (products.length !== productIds.length) {
    throw unprocessable('Um ou mais produtos não foram encontrados ou estão inativos')
  }

  const defaultPrices = new Map(products.map((p) => [p.id, productPriceForUf(p, customer.uf)]))
  const { items: itemsWithTotals, orderTotal } = priceOrderItems(input.items, defaultPrices)

  return prisma.order.create({
    data: {
      userId,
      companyId,
      customerId: input.customerId,
      branchId: input.branchId,
      transportId: input.transportId,
      condId: input.condId,
      emissao: input.emissao ? new Date(input.emissao) : undefined,
      mennota: input.mennota,
      notes: input.notes,
      total: orderTotal,
      clientRequestId: input.clientRequestId,
      items: { create: itemsWithTotals },
    },
    include: orderInclude,
  })
}

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'

/**
 * POST /orders idempotente (plano 026). Com `clientRequestId`, o reenvio do
 * mesmo pedido (resposta perdida, app morto no meio do envio) devolve o
 * pedido já criado em vez de criar outro. Sem a chave (app antigo, item
 * antigo da fila), cria sempre, como antes.
 */
export async function createOrderIdempotent(
  userId: string,
  companyId: string,
  input: CreateOrderInput,
  permissions: Set<string>
): Promise<{ order: Awaited<ReturnType<typeof createOrder>>; created: boolean }> {
  const { clientRequestId } = input
  if (!clientRequestId) {
    return { order: await createOrder(userId, companyId, input, permissions), created: true }
  }

  const findExisting = async () => {
    const existing = await prisma.order.findUnique({
      where: { companyId_clientRequestId: { companyId, clientRequestId } },
      include: orderInclude,
    })
    if (existing && existing.userId !== userId) {
      throw conflict('Identificador de pedido já usado por outro usuário')
    }
    return existing
  }

  const existing = await findExisting()
  if (existing) return { order: existing, created: false }

  try {
    return { order: await createOrder(userId, companyId, input, permissions), created: true }
  } catch (err) {
    // Corrida entre duas requisições com a mesma chave: a outra gravou primeiro
    if (!isUniqueViolation(err)) throw err
    const winner = await findExisting()
    if (!winner) throw err
    return { order: winner, created: false }
  }
}
