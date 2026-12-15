// Tipos compartilhados entre API, web e mobile
export type { FieldDefinition } from './field-registry'
export { FIELD_REGISTRY, FIELD_REGISTRY_KEYS } from './field-registry'

// ─── Camada de Inteligência ────────────────────────────────────────────────
export * from './intelligence'

// ─── Gestão Addere (planos 013 a 018) ──────────────────────────────────────
export * from './billing'
export * from './contract-template'
export * from './reais-por-extenso'
export * from './order-pricing'
export * from './sao-paulo'
export * from './app-config'
export * from './last-price'
import type { PendingDocumentRef } from './contract-template'

// ─── Auth ──────────────────────────────────────────────────────────────────

export type UserRole = 'SUPERADMIN' | 'ADMIN' | 'SALESPERSON'

export interface JwtPayload {
  sub: string // user id
  email: string
  role: UserRole
  companyId: string | null // null para SUPERADMIN
}

export interface AuthTokens {
  accessToken: string
}

// ─── Acesso da empresa (plano 017) ─────────────────────────────────────────
/**
 * OVERDUE e MANUAL vêm de Company.accessBlockReason; INACTIVE é active = false.
 * MANUAL é reservado e desabilitado: nenhum código o grava (plano 017).
 */
export type CompanyAccessReason = 'OVERDUE' | 'MANUAL' | 'INACTIVE'

export interface CompanyAccess {
  blocked: boolean
  reason: CompanyAccessReason | null
}

export const COMPANY_BLOCKED_CODE = 'COMPANY_BLOCKED'

/** Corpo do 403 que o authenticate devolve para empresa bloqueada. */
export interface CompanyBlockedResponse {
  message: string
  code: typeof COMPANY_BLOCKED_CODE
  reason: CompanyAccessReason
}

/** Erro do axios (web ou app) que é o 403 de empresa bloqueada. */
export function isCompanyBlockedError(err: unknown): boolean {
  const response = (err as { response?: { status?: unknown; data?: { code?: unknown } } } | null)
    ?.response
  return response?.status === 403 && response.data?.code === COMPANY_BLOCKED_CODE
}

export interface UserPublic {
  id: string
  name: string
  email: string
  role: UserRole
  active: boolean
  idVendProt: string | null
  createdAt: string
  // ─── E1c: devolvidos por GET /auth/me (opcionais p/ compatibilidade) ───
  companyId?: string | null
  permissions?: string[]
  company?: {
    intelligenceEnabled: boolean
    defaultTone: string
    // Plano 014: documento enviado para aceite (só para ADMIN; o app ignora)
    pendingDocument?: PendingDocumentRef | null
    // Plano 017: opcional porque o app guarda o /auth/me antigo no SecureStore
    access?: CompanyAccess
  } | null
  // ─── E10: perfil de vendedor da Inteligência (detalhe da empresa) ───
  visitsPerDay?: number | null
  vehicle?: 'CAR' | 'MOTORCYCLE' | 'FOOT' | null
  servedCities?: string[]
  messageTone?: string | null
  managerId?: string | null
  llmDailyTokenCap?: number // teto diário de tokens do agente (GET /users; só o SUPERADMIN edita)
  intelManager?: boolean // tem a permissão intel.manager (D3b)
  canChangeCarrier?: boolean // tem orders.change_carrier (GET /users)
  canChangePaymentTerms?: boolean // tem orders.change_payment_terms (GET /users)
  companyName?: string | null // devolvido por GET /users (o SUPERADMIN vê várias empresas) e GET /auth/me
}

// ─── Permissões dinâmicas ──────────────────────────────────────────────────

export interface Permission {
  id: string
  key: string
  label: string
  category: string
}

export interface UserType {
  id: string
  name: string
}

export interface LoginRequest {
  email: string
  password: string
}

export interface LoginResponse {
  user: UserPublic
  accessToken: string
  refreshToken: string // enviado no body para que o mobile persista no SecureStore
}

// ─── Company ───────────────────────────────────────────────────────────────

export interface Company {
  id: string
  name: string
  cnpj: string
  idProtheus: string | null
  active: boolean
  apiToken: string | null
  apiPord: string | null
  apiCliente: string | null
  apiMetaVend: string | null
  apiPedido: string | null
  apiConsPed: string | null
  apiCondPag: string | null
  apiTransp: string | null
  apiSql: string | null // POST SELECT genérico (camada de Inteligência)
  usrProtheus: string | null
  passProtheus: string | null
  syncConfig: unknown | null
  createdAt: string
}

// ─── Company (painel admin) ────────────────────────────────────────────────

export interface CompanyListItem {
  id: string
  name: string
  cnpj: string
  idProtheus: string | null
  active: boolean
  createdAt: string
  _count: { users: number; branches: number; orders: number }
}

export interface CompanyDetail {
  id: string
  name: string
  cnpj: string
  idProtheus: string | null
  active: boolean
  branches: Branch[]
  users: UserPublic[]
  _count: { orders: number }
  apiToken: string | null
  apiPord: string | null
  apiCliente: string | null
  apiMetaVend: string | null
  apiPedido: string | null
  apiConsPed: string | null
  apiCondPag: string | null
  apiTransp: string | null
  apiSql: string | null
  usrProtheus: string | null
  passProtheus: string | null
}

// ─── Protheus Log ──────────────────────────────────────────────────────────

export interface ProtheusLog {
  id: string
  operation: string
  endpointKey: string
  success: boolean
  httpStatus: number | null
  durationMs: number | null
  recordsSynced: number | null
  totalRecords: number | null
  errorMessage: string | null
  metadata: unknown
  createdAt: string
}

export interface ProtheusLogPage {
  data: ProtheusLog[]
  total: number
  page: number
  pages: number
}

// ─── Branch ────────────────────────────────────────────────────────────────

export interface Branch {
  id: string
  name: string
  cnpj: string | null
  idProtheus: string | null
  razaoSocial: string | null
  endereco: string | null
  complemento: string | null
  cidade: string | null
  estado: string | null
  cep: string | null
  logo: string | null
  active: boolean
}

// ─── Transportadora ────────────────────────────────────────────────────────

export interface Transportadora {
  id: string
  protheusCode: string | null
  nome: string
}

// ─── CondPag — condições de pagamento ─────────────────────────────────────

export interface CondPag {
  id: string
  protheusCode: string | null
  nome: string
}

// ─── Customer ──────────────────────────────────────────────────────────────

/**
 * Teto da lista completa de GET /customers e GET /products (plano 036). O app
 * avisa quando a lista sem termo veio cortada nele: o resto só aparece buscando.
 */
export const LIST_LIMIT = 500

export interface Customer {
  id: string
  protheusCode: string | null
  loja: string | null
  name: string
  document: string | null
  email: string | null
  phone: string | null
  address: string | null
  municipio: string | null
  bairro: string | null
  cep: string | null
  uf: string | null
  vendorCode?: string | null
  ultcom: string | null
  msblql: string | null
  transpPadrao: string | null
  condPagPadrao: string | null
  tes: string | null
  xcodemp: string | null
  active: boolean
  createdAt: string
}

/**
 * Cliente bloqueado no Protheus (A1_MSBLQL = '1'; qualquer outro valor é
 * liberado). Bloqueado continua visível com o status Bloqueado e só não recebe
 * pedido — `active = false` é outra coisa (excluído). Fonte única para API,
 * app e painel.
 */
export function isCustomerBlocked(msblql: string | null | undefined): boolean {
  return msblql?.trim() === '1'
}

export interface CustomerWithOrders extends Customer {
  orders: Order[]
}

// ─── Product ───────────────────────────────────────────────────────────────

export interface Product {
  id: string
  protheusCode: string | null
  name: string
  description: string | null
  price: string // Decimal serializado como string — preço geral (UF em branco)
  ufPrices?: Record<string, number> | null // preço por UF do cliente (tabela de preço com UF)
  unit: string
  stock: string // Decimal serializado como string
  saldo: string // Decimal serializado como string
  active: boolean
}

/**
 * Preço de tabela do produto para um cliente: o da UF dele, se a tabela de
 * preço tiver; senão o geral (UF em branco). Sem nenhum dos dois sai 0 e o
 * vendedor informa o preço no pedido. Fonte única para API e app.
 */
export function productPriceForUf(
  product: { price: string | number | { toString(): string }; ufPrices?: unknown },
  uf: string | null | undefined
): number {
  const key = uf?.trim().toUpperCase()
  const byUf = product.ufPrices
  if (key && byUf && typeof byUf === 'object' && !Array.isArray(byUf)) {
    const value = (byUf as Record<string, unknown>)[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  const general = Number(product.price)
  return Number.isFinite(general) ? general : 0
}

// ─── Order ─────────────────────────────────────────────────────────────────

export type OrderStatus = 'PENDING' | 'SYNCED' | 'CANCELLED'

export interface OrderItemDetail {
  id: string
  productId: string
  // protheusCode chega da API desde a cópia de pedido; ausente no que ficou
  // salvo no aparelho antes dela
  product: Pick<Product, 'id' | 'name' | 'unit'> & { protheusCode?: string | null }
  quantity: string
  unitPrice: string
  discount: string
  total: string
  descricao: string | null
  largura: string | null
  espessura: string | null
  encolhimento: string | null
  xcrav: string | null
  tara: string | null
}

export interface Order {
  id: string
  status: OrderStatus
  total: string
  notes: string | null
  mennota: string | null
  protheusOrderId: string | null
  protheusStatus: string | null
  syncedAt: string | null
  emissao: string | null
  createdAt: string
  // uf: o preço de tabela do item adicionado na edição depende dela
  customer: Pick<Customer, 'id' | 'name' | 'document'> & { uf?: string | null }
  // cnpj chega da API desde a troca de filial na edição; ausente no que ficou
  // salvo no aparelho antes dela
  branch: { id: string; name: string; idProtheus: string | null; cnpj?: string | null } | null
  transportadora: { id: string; nome: string } | null
  condPag: { id: string; nome: string } | null
  items: OrderItemDetail[]
  // Quem criou — o gerente vê os pedidos da equipe no app e precisa saber de quem é
  user?: { id: string; name: string }
}

// Pedido retornado nas rotas admin da empresa (inclui o vendedor que criou)
export interface CompanyOrder extends Order {
  user: { id: string; name: string }
}

export interface CreateOrderItemInput {
  productId: string
  quantity: number
  discount?: number
  descricao?: string
  unitPrice?: number
  largura?: number
  espessura?: number
  encolhimento?: string
  xcrav?: string
  tara?: number
}

export interface CreateOrderInput {
  customerId: string
  branchId: string
  transportId?: string
  condId?: string
  emissao?: string
  mennota?: string
  notes?: string
  items: CreateOrderItemInput[]
  // Id gerado no app por pedido (plano 026): o reenvio devolve o pedido existente
  clientRequestId?: string
}

export interface UpdateOrderInput {
  /** Troca a filial do pedido ainda não enviado; ausente, fica a atual */
  branchId?: string
  transportId?: string
  condId?: string
  emissao?: string
  mennota?: string
  notes?: string
  items: CreateOrderItemInput[]
}

// ─── Dashboard ─────────────────────────────────────────────────────────────

export interface DashboardStats {
  totalOrders: number
  pendingOrders: number
  syncedOrders: number
  totalRevenue: string // Decimal serializado como string
}

// ─── Field Config ──────────────────────────────────────────────────────────

export interface CompanyFieldConfig {
  hidden: string[] // lista de keys do FIELD_REGISTRY que estão ocultas para a empresa
  required: string[] // lista de keys do FIELD_REGISTRY que são obrigatórias no formulário
}

// ─── Sync Schedule ─────────────────────────────────────────────────────────

export interface SyncScheduleEntity {
  interv: number // INTERV enviado ao Protheus (0 = todos, N = alterados nos últimos N min)
  scheduleMin: number // intervalo de auto-sync em minutos (0 = desabilitado)
  auto: boolean // auto-sync ligado/desligado
}

export interface SyncSchedule {
  products: SyncScheduleEntity
  customers: SyncScheduleEntity
}

export const DEFAULT_SYNC_SCHEDULE: SyncSchedule = {
  products: { interv: 0, scheduleMin: 0, auto: false },
  customers: { interv: 0, scheduleMin: 0, auto: false },
}

// ─── Pilot ─────────────────────────────────────────────────────────────────

export type PilotStatus = 'ACTIVE' | 'COMPLETED' | 'CANCELLED'

export type PilotEventType =
  | 'ORDER_STARTED'
  | 'ORDER_COMPLETED'
  | 'ORDER_SYNCED'
  | 'ORDER_SYNC_FAILED'
  | 'SESSION_STARTED'
  | 'CATALOG_LOADED'
  // Camada de Inteligência (E12) — já aceitos por POST /pilot/events
  | 'PLAN_OPENED'
  | 'VISIT_CHECKIN'
  | 'VISIT_RESULT'
  | 'MESSAGE_SENT'
  | 'PLAN_EDITED'

export interface Pilot {
  id: string
  clientName: string
  startDate: string
  endDate: string
  status: PilotStatus
  companyId: string
  createdAt: string
}

export interface PilotEventInput {
  type: PilotEventType
  metadata?: Record<string, unknown>
  occurredAt: string
}

export interface PilotFeedbackInput {
  orderId?: string
  rating: 'positive' | 'negative'
  comment?: string
}

export interface PilotMetrics {
  avgOrderDurationMs: number | null
  syncSuccessRate: number | null
  offlineOrderRate: number | null
  avgQueueDurationMs: number | null
  totalOrders: number
}

export interface PilotMetricDelta {
  current: number | null
  previous: number | null
  deltaPercent: number | null
}

export interface PilotDashboardMetrics {
  pilot: Pilot
  since: string
  avgOrderDuration: PilotMetricDelta
  syncSuccessRate: PilotMetricDelta
  offlineOrderRate: PilotMetricDelta
  avgQueueDuration: PilotMetricDelta
  totalOrders: PilotMetricDelta
  dailyOrders: Array<{ date: string; total: number; offline: number }>
  repActivity: Array<{
    repId: string
    repName: string
    ordersToday: number
    ordersTotal: number
    lastActiveAt: string | null
    syncRate: number | null
  }>
  recentNegativeFeedbacks: Array<{
    id: string
    repName: string
    comment: string | null
    createdAt: string
  }>
}

// ─── Erros ─────────────────────────────────────────────────────────────────

export interface ApiError {
  message: string
  statusCode: number
}
