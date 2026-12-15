// Copiar pedido: o pedido escolhido vira o formulário de um pedido novo, com
// cliente, filial, transportadora, condição, itens e observações do original.
// Os preços e descontos são os do pedido copiado: o vendedor confere antes de
// confirmar (o "Usar o último preço" do plano 050 continua à mão).
import type {
  Branch,
  CondPag,
  Customer,
  Order,
  OrderItemDetail,
  Product,
  Transportadora,
} from '@addere/types'
import { cartItemFromOrderItem, type CartItem } from '../components/order-form/types'
import { fmtData } from './format'

export interface CopiedCart {
  cart: CartItem[]
  /** Itens cujo produto não está no catálogo do app (inativo ou fora da lista salva) */
  missing: OrderItemDetail[]
}

/**
 * Itens do pedido copiado que viram carrinho: só produto que está no catálogo.
 * Produto inativado depois do pedido faria a API recusar o pedido inteiro,
 * sem dizer qual item; aqui ele sai em `missing` para a tela avisar.
 */
export function cartFromOrder(items: OrderItemDetail[], products: Product[]): CopiedCart {
  const ids = new Set(products.map((p) => p.id))
  const cart: CartItem[] = []
  const missing: OrderItemDetail[] = []
  for (const item of items) {
    if (ids.has(item.product.id)) cart.push(cartItemFromOrderItem(item))
    else missing.push(item)
  }
  return { cart, missing }
}

/** Códigos Protheus dos itens que faltaram, para buscar fora dos 500 da lista (plano 036) */
export function missingCodes(missing: OrderItemDetail[]): string[] {
  const codes = missing
    .map((item) => item.product.protheusCode)
    .filter((code): code is string => !!code)
  return [...new Set(codes)]
}

/** Texto do aviso dos itens que não entraram na cópia */
export function missingItemsMessage(missing: OrderItemDetail[]): string {
  const names = missing.map((item) => item.product.name).join(', ')
  return `Fora do catálogo do app: ${names}. Os demais itens foram copiados.`
}

/**
 * Filial do pedido copiado, se ainda está ativa. Com uma filial só, ela; senão
 * `null`, e o vendedor escolhe no passo 1.
 */
export function branchForCopy(
  branchId: string | null | undefined,
  branches: Branch[]
): Branch | null {
  const same = branchId ? branches.find((b) => b.id === branchId) : undefined
  if (same) return same
  return branches.length === 1 ? branches[0] : null
}

/** Transportadora e condição do pedido copiado, presas ao cliente dele */
export interface CopiedTerms {
  customerId: string
  transportId: string | null
  condId: string | null
}

/**
 * Transportadora e condição de pagamento do formulário para o cliente.
 *
 * Padrão: as do cadastro do cliente. Na cópia, enquanto o cliente for o do
 * pedido original, valem as do pedido — mas só com a permissão de alterar:
 * sem ela, a API aceita apenas a do cadastro, e o seletor fica travado nela.
 * A do pedido que não existe mais (desativada no Protheus) cai no padrão.
 */
export function termsForCustomer(args: {
  customer: Pick<Customer, 'id' | 'transpPadrao' | 'condPagPadrao'>
  transportadoras: Transportadora[]
  condPags: CondPag[]
  copied: CopiedTerms | null
  canChangeCarrier: boolean
  canChangePaymentTerms: boolean
}): { transportadora: Transportadora | null; condPag: CondPag | null } {
  const { customer, transportadoras, condPags } = args
  const defaultTransp = customer.transpPadrao
    ? (transportadoras.find((t) => t.protheusCode === customer.transpPadrao) ?? null)
    : null
  const defaultCond = customer.condPagPadrao
    ? (condPags.find((c) => c.protheusCode === customer.condPagPadrao) ?? null)
    : null

  const copied = args.copied?.customerId === customer.id ? args.copied : null
  const copiedTransp =
    copied?.transportId && args.canChangeCarrier
      ? (transportadoras.find((t) => t.id === copied.transportId) ?? null)
      : null
  const copiedCond =
    copied?.condId && args.canChangePaymentTerms
      ? (condPags.find((c) => c.id === copied.condId) ?? null)
      : null

  return {
    transportadora: copiedTransp ?? defaultTransp,
    condPag: copiedCond ?? defaultCond,
  }
}

/** Faixa no topo do carrinho da cópia: de onde veio e o aviso dos preços */
export function copyNotice(order: Pick<Order, 'protheusOrderId' | 'createdAt'>): string {
  const source = order.protheusOrderId ? `pedido ${order.protheusOrderId}` : 'pedido'
  return `Cópia do ${source} de ${fmtData(order.createdAt)}. Os preços são os do pedido original: confira antes de confirmar.`
}
