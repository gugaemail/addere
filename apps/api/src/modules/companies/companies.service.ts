import { prisma, DEFAULT_PERMISSIONS_BY_ROLE } from '@addere/db'
import bcrypt from 'bcryptjs'
import type { JwtPayload } from '@addere/types'
import { encryptCredential } from '../../lib/protheus-crypto'
import { invalidateToken } from '../sync/protheus.client'
import { applySchedule, clearSchedule } from '../sync/scheduler'
import { conflict, notFound, unprocessable } from '../../lib/errors'
import {
  ADMIN_ONLY_PERMISSION_KEYS,
  applyDefaultPermissions,
  grantPermissions,
  inTransaction,
  invalidateUserPermissions,
  revokePermissions,
} from '../permissions/permissions.service'
import { assertCanCreateUser, assertCanManageUser } from '../users/user-admin-guard'
import { changedFields, isUniqueViolation, recordBillingEvent } from '../billing/billing-events'
import type { ClientProfileData } from '../billing/billing.schema'
import { createClientProfile, PROFILE_KEYS } from '../billing/clients.service'
import { writeWithSeatGuard } from '../billing/seat-guard'

const MAX_PAGE_SIZE = 500

// ─── Companies ────────────────────────────────────────────────────────────────

// Só os campos de CompanyListItem: a linha inteira levava usrProtheus e
// passProtheus (criptografada) ao painel — o detalhe já mascarava (plano 032)
export async function listCompanies() {
  return prisma.company.findMany({
    orderBy: { name: 'asc' },
    take: 200,
    select: {
      id: true,
      name: true,
      cnpj: true,
      idProtheus: true,
      active: true,
      createdAt: true,
      _count: { select: { users: true, branches: true, orders: true } },
    },
  })
}

export async function getCompanyById(id: string) {
  const company = await prisma.company.findUnique({
    where: { id },
    include: {
      branches: {
        orderBy: { name: 'asc' },
      },
      users: {
        where: { active: true },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          active: true,
          idVendProt: true,
          createdAt: true,
          visitsPerDay: true,
          vehicle: true,
          servedCities: true,
          messageTone: true,
          managerId: true,
        },
        orderBy: { name: 'asc' },
      },
      _count: { select: { orders: true } },
    },
  })

  if (!company) throw notFound('Empresa não encontrada')

  // Quem tem intel.manager (D3b) — alimenta o select de gerente no UserModal
  const managerHolders = await prisma.userPermission.findMany({
    where: { user: { companyId: id }, permission: { key: 'intel.manager' } },
    select: { userId: true },
  })
  const managerSet = new Set(managerHolders.map((m) => m.userId))

  // Nunca expõe a senha; retorna null para não vazar nem o valor criptografado
  return {
    ...company,
    users: company.users.map((u) => ({ ...u, intelManager: managerSet.has(u.id) })),
    passProtheus: company.passProtheus ? '••••••••' : null,
  }
}

export interface CreateCompanyInput {
  name: string
  cnpj: string
  idProtheus?: string
  profile?: ClientProfileData // cadastro comercial (plano 013), opcional
}

// Empresa, cadastro comercial e o evento CLIENT_CREATED numa transação só. O
// evento leva os nomes dos campos do cadastro preenchidos ([] sem cadastro).
export async function createCompany(input: CreateCompanyInput, actorId: string) {
  const { profile, ...data } = input
  try {
    return await prisma.$transaction(async (tx) => {
      const company = await tx.company.create({ data })
      if (profile) await createClientProfile(tx, company.id, profile)
      await recordBillingEvent(tx, {
        type: 'CLIENT_CREATED',
        companyId: company.id,
        actorId,
        fields: profile ? changedFields(null, profile, PROFILE_KEYS) : [],
      })
      return company
    })
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw conflict('Já existe uma empresa com este CNPJ', 'CNPJ_TAKEN')
    }
    throw err
  }
}

export async function toggleCompanyActive(id: string, active: boolean) {
  const company = await prisma.company.update({ where: { id }, data: { active } })
  // Desativar a empresa também interrompe o auto-sync; reativar retoma o agendamento salvo
  if (!active) {
    clearSchedule(id)
  } else {
    applySchedule(id, await getSyncSchedule(id))
  }
  return company
}

export async function updateCompany(
  id: string,
  input: { name?: string; cnpj?: string; idProtheus?: string | null }
) {
  return prisma.company.update({ where: { id }, data: input })
}

export interface UpdateCompanyProtheusInput {
  apiToken?: string
  apiPord?: string
  apiCliente?: string
  apiPedido?: string
  apiConsPed?: string
  apiCondPag?: string
  apiTransp?: string
  apiMetaVend?: string
  apiSql?: string
  usrProtheus?: string
  passProtheus?: string
  syncConfig?: Record<string, unknown>
}

export async function updateCompanyProtheus(id: string, input: UpdateCompanyProtheusInput) {
  const data: Record<string, unknown> = {}

  if (input.apiToken !== undefined) data.apiToken = input.apiToken || null
  if (input.apiPord !== undefined) data.apiPord = input.apiPord || null
  if (input.apiCliente !== undefined) data.apiCliente = input.apiCliente || null
  if (input.apiPedido !== undefined) data.apiPedido = input.apiPedido || null
  if (input.apiConsPed !== undefined) data.apiConsPed = input.apiConsPed || null
  if (input.apiCondPag !== undefined) data.apiCondPag = input.apiCondPag || null
  if (input.apiTransp !== undefined) data.apiTransp = input.apiTransp || null
  if (input.apiMetaVend !== undefined) data.apiMetaVend = input.apiMetaVend || null
  if (input.apiSql !== undefined) data.apiSql = input.apiSql || null
  if (input.usrProtheus !== undefined) data.usrProtheus = input.usrProtheus || null
  if (input.syncConfig !== undefined) data.syncConfig = input.syncConfig

  // Criptografa a senha antes de gravar
  if (input.passProtheus !== undefined) {
    data.passProtheus = input.passProtheus ? encryptCredential(input.passProtheus) : null
  }

  const company = await prisma.company.update({ where: { id }, data })

  // Invalida token em cache se credenciais de autenticação mudaram
  const credentialChanged =
    input.apiToken !== undefined ||
    input.usrProtheus !== undefined ||
    input.passProtheus !== undefined
  if (credentialChanged) invalidateToken(id)

  return { ...company, passProtheus: company.passProtheus ? '••••••••' : null }
}

// ─── Sync Schedule ───────────────────────────────────────────────────────────

import type { SyncSchedule } from '@addere/types'
import { DEFAULT_SYNC_SCHEDULE } from '@addere/types'

export async function getSyncSchedule(companyId: string): Promise<SyncSchedule> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { syncSchedule: true },
  })
  const s = company?.syncSchedule as Partial<SyncSchedule> | null
  return {
    products: { ...DEFAULT_SYNC_SCHEDULE.products, ...(s?.products ?? {}) },
    customers: { ...DEFAULT_SYNC_SCHEDULE.customers, ...(s?.customers ?? {}) },
  }
}

export async function updateSyncSchedule(
  companyId: string,
  schedule: SyncSchedule
): Promise<SyncSchedule> {
  await prisma.company.update({
    where: { id: companyId },
    data: { syncSchedule: schedule as object },
  })
  return schedule
}

// ─── Field Config ────────────────────────────────────────────────────────────

export async function getCompanyFieldConfig(companyId: string) {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { fieldConfig: true },
  })
  const cfg = company?.fieldConfig as { hidden?: string[]; required?: string[] } | null
  return { hidden: cfg?.hidden ?? [], required: cfg?.required ?? [] }
}

export async function updateCompanyFieldConfig(
  companyId: string,
  hidden: string[],
  required: string[]
) {
  await prisma.company.update({
    where: { id: companyId },
    data: { fieldConfig: { hidden, required } },
  })
  return { hidden, required }
}

// ─── Customers (por empresa) ─────────────────────────────────────────────────

export async function listCompanyCustomers(companyId: string, limit?: number, page?: number) {
  const take = Math.min(limit ?? 200, MAX_PAGE_SIZE)
  const skip = page && page > 1 ? (page - 1) * take : 0
  return prisma.customer.findMany({
    where: { companyId, active: true },
    orderBy: { name: 'asc' },
    take,
    skip,
  })
}

// ─── Products (por empresa) ───────────────────────────────────────────────────

export async function listCompanyProducts(companyId: string, limit?: number, page?: number) {
  const take = Math.min(limit ?? 200, MAX_PAGE_SIZE)
  const skip = page && page > 1 ? (page - 1) * take : 0
  return prisma.product.findMany({
    where: { companyId, active: true },
    orderBy: { name: 'asc' },
    take,
    skip,
  })
}

// ─── Orders (por empresa) ─────────────────────────────────────────────────────

export async function listCompanyOrders(companyId: string, limit?: number, page?: number) {
  const take = Math.min(limit ?? 100, MAX_PAGE_SIZE)
  const skip = page && page > 1 ? (page - 1) * take : 0
  return prisma.order.findMany({
    where: { companyId },
    orderBy: { createdAt: 'desc' },
    take,
    skip,
    include: {
      customer: { select: { id: true, name: true } },
      user: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true } },
      items: {
        include: { product: { select: { id: true, name: true, unit: true } } },
      },
    },
  })
}

// ─── Users (por empresa) ────────────────────────────────────────────────────

export interface VendorProfileInput {
  visitsPerDay?: number | null
  vehicle?: 'CAR' | 'MOTORCYCLE' | 'FOOT' | null
  servedCities?: string[]
  messageTone?: string | null
  managerId?: string | null
}

export interface CreateUserInput extends VendorProfileInput {
  name: string
  email: string
  password: string
  role: 'ADMIN' | 'SALESPERSON'
  idVendProt?: string | null
}

// Gerente precisa ser usuário ativo da MESMA empresa (D3b); nunca ele mesmo
export async function assertValidManager(companyId: string, managerId: string, selfId?: string) {
  if (selfId && managerId === selfId) {
    throw unprocessable('O vendedor não pode ser gerente de si mesmo')
  }
  const manager = await prisma.user.findFirst({
    where: { id: managerId, companyId, active: true },
    select: { id: true },
  })
  if (!manager) throw unprocessable('Gerente inválido: precisa ser um usuário ativo da empresa')
}

export async function createUser(companyId: string, input: CreateUserInput, requester: JwtPayload) {
  // Só o SUPERADMIN cria administrador (plano 023)
  assertCanCreateUser(requester, input.role)
  if (input.managerId) await assertValidManager(companyId, input.managerId)
  const passwordHash = await bcrypt.hash(input.password, 12)
  // Vendedor e gerente ocupam licença: a criação passa pela trava (plano 015).
  // Usuário e permissões padrão na mesma transação (plano 023)
  return writeWithSeatGuard(null, { role: input.role, active: true, companyId }, (db) =>
    inTransaction(db, async (tx) => {
      const user = await tx.user.create({
        data: {
          ...input,
          password: passwordHash,
          companyId,
          idVendProt: input.idVendProt ?? null,
          managerId: input.managerId ?? null,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          active: true,
          idVendProt: true,
          createdAt: true,
          visitsPerDay: true,
          vehicle: true,
          servedCities: true,
          messageTone: true,
          managerId: true,
        },
      })
      // Permissões padrão do role (mesmo catálogo do seed — decisão D3c)
      await applyDefaultPermissions(user.id, user.role, tx)
      return user
    })
  )
}

export async function toggleUserActive(
  companyId: string,
  id: string,
  active: boolean,
  requester: JwtPayload
) {
  const exists = await prisma.user.findFirst({ where: { id, companyId } })
  if (!exists) throw notFound('Usuário não encontrado')
  // Quem mexe em quem (plano 023): antes de deslogar alguém. A empresa do alvo
  // é a do filtro da consulta acima
  assertCanManageUser(requester, { id, role: exists.role, companyId }, { active })
  // Ao desativar, invalida todas as sessões ativas
  if (!active) {
    await prisma.refreshToken.deleteMany({ where: { userId: id } })
  }
  // Reativar vendedor ou gerente ocupa licença; desativar nunca passa pela trava
  return writeWithSeatGuard(exists, { ...exists, active }, (db) =>
    db.user.update({
      where: { id },
      data: { active },
      select: { id: true, name: true, email: true, role: true, active: true, createdAt: true },
    })
  )
}

// ─── Users (update) ──────────────────────────────────────────────────────────

export interface UpdateUserInput extends VendorProfileInput {
  name?: string
  email?: string
  password?: string
  role?: 'ADMIN' | 'SALESPERSON'
  idVendProt?: string | null
}

export async function updateUser(
  companyId: string,
  id: string,
  input: UpdateUserInput,
  requester: JwtPayload
) {
  const exists = await prisma.user.findFirst({ where: { id, companyId } })
  if (!exists) throw notFound('Usuário não encontrado')
  // Quem mexe em quem (plano 023): só o SUPERADMIN mexe em administrador. A
  // empresa do alvo é a do filtro da consulta acima
  assertCanManageUser(
    requester,
    { id, role: exists.role, companyId },
    { role: input.role, email: input.email, password: input.password }
  )
  if (input.managerId) await assertValidManager(companyId, input.managerId, id)
  const data: Record<string, unknown> = {}
  if (input.name !== undefined) data.name = input.name
  if (input.email !== undefined) data.email = input.email
  if (input.role !== undefined) data.role = input.role
  if (input.idVendProt !== undefined) data.idVendProt = input.idVendProt ?? null
  // Perfil de vendedor da Inteligência (E10)
  if (input.visitsPerDay !== undefined) data.visitsPerDay = input.visitsPerDay
  if (input.vehicle !== undefined) data.vehicle = input.vehicle
  if (input.servedCities !== undefined) data.servedCities = input.servedCities
  if (input.messageTone !== undefined) data.messageTone = input.messageTone
  if (input.managerId !== undefined) data.managerId = input.managerId
  if (input.password) data.password = await bcrypt.hash(input.password, 12)

  // Invalida todas as sessões ativas ao trocar role ou senha — dentro da
  // escrita travada: uma troca de ADMIN para vendedor recusada pelo limite de
  // licenças não desloga ninguém (plano 015)
  const sensitiveChange = input.role !== undefined || !!input.password
  // Troca de papel de fato (o painel repete o papel atual em toda edição)
  const demoted = exists.role === 'ADMIN' && input.role === 'SALESPERSON'
  const promoted = exists.role !== 'ADMIN' && input.role === 'ADMIN'

  const user = await writeWithSeatGuard(
    exists,
    { ...exists, role: input.role ?? exists.role },
    (db) =>
      inTransaction(db, async (tx) => {
        if (sensitiveChange) await tx.refreshToken.deleteMany({ where: { userId: id } })
        // As permissões acompanham o papel (plano 023): o ADMIN rebaixado não
        // fica com as chaves de administrador, e o promovido (só o SUPERADMIN
        // chega aqui) ganha as do papel novo
        if (demoted) await revokePermissions(id, ADMIN_ONLY_PERMISSION_KEYS, tx)
        if (promoted) await grantPermissions(id, DEFAULT_PERMISSIONS_BY_ROLE.ADMIN ?? [], tx)
        return tx.user.update({
          where: { id },
          data,
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            active: true,
            idVendProt: true,
            createdAt: true,
            visitsPerDay: true,
            vehicle: true,
            servedCities: true,
            messageTone: true,
            managerId: true,
          },
        })
      })
  )
  // Depois do commit: uma leitura concorrente durante a transação pode ter
  // posto no cache (60 s) as chaves de antes
  if (demoted || promoted) invalidateUserPermissions(id)
  return user
}

// ─── Customers (CRUD por empresa) ────────────────────────────────────────────

export interface CreateCustomerInput {
  name: string
  protheusCode?: string
  loja?: string
  document?: string
  email?: string
  phone?: string
  address?: string
  municipio?: string
  bairro?: string
  cep?: string
  uf?: string
  vendorCode?: string
  msblql?: string
  transpPadrao?: string
  condPagPadrao?: string
  tes?: string
  xcodemp?: string
}

export async function createCustomer(companyId: string, input: CreateCustomerInput) {
  return prisma.customer.create({ data: { ...input, companyId } })
}

export type UpdateCustomerInput = Partial<CreateCustomerInput>

export async function updateCustomer(companyId: string, id: string, input: UpdateCustomerInput) {
  const exists = await prisma.customer.findFirst({ where: { id, companyId } })
  if (!exists) throw notFound('Cliente não encontrado')
  const data: Record<string, unknown> = {}
  // 'name' fica fora do loop: é obrigatório e não deve ser convertido para null
  const fields: (keyof CreateCustomerInput)[] = [
    'protheusCode',
    'loja',
    'document',
    'email',
    'phone',
    'address',
    'municipio',
    'bairro',
    'cep',
    'uf',
    'vendorCode',
    'msblql',
    'transpPadrao',
    'condPagPadrao',
    'tes',
    'xcodemp',
  ]
  for (const f of fields) {
    if (input[f] !== undefined) data[f] = input[f] || null
  }
  if (input.name !== undefined) data.name = input.name
  return prisma.customer.update({ where: { id }, data })
}

export async function toggleCustomerActive(companyId: string, id: string, active: boolean) {
  const exists = await prisma.customer.findFirst({ where: { id, companyId } })
  if (!exists) throw notFound('Cliente não encontrado')
  return prisma.customer.update({ where: { id }, data: { active } })
}

// ─── Products (CRUD por empresa) ─────────────────────────────────────────────

export interface CreateProductInput {
  name: string
  protheusCode?: string
  description?: string
  price: number
  unit?: string
  stock?: number
  saldo?: number
}

export async function createProduct(companyId: string, input: CreateProductInput) {
  return prisma.product.create({
    data: {
      companyId,
      name: input.name,
      protheusCode: input.protheusCode || null,
      description: input.description || null,
      price: input.price,
      unit: input.unit ?? 'UN',
      stock: input.stock ?? 0,
      saldo: input.saldo ?? 0,
    },
  })
}

export type UpdateProductInput = Partial<CreateProductInput>

export async function updateProduct(companyId: string, id: string, input: UpdateProductInput) {
  const exists = await prisma.product.findFirst({ where: { id, companyId } })
  if (!exists) throw notFound('Produto não encontrado')
  const data: Record<string, unknown> = {}
  if (input.name !== undefined) data.name = input.name
  if (input.protheusCode !== undefined) data.protheusCode = input.protheusCode || null
  if (input.description !== undefined) data.description = input.description || null
  if (input.price !== undefined) data.price = input.price
  if (input.unit !== undefined) data.unit = input.unit
  if (input.stock !== undefined) data.stock = input.stock
  if (input.saldo !== undefined) data.saldo = input.saldo
  return prisma.product.update({ where: { id }, data })
}

export async function toggleProductActive(companyId: string, id: string, active: boolean) {
  const exists = await prisma.product.findFirst({ where: { id, companyId } })
  if (!exists) throw notFound('Produto não encontrado')
  return prisma.product.update({ where: { id }, data: { active } })
}

// ─── Orders (cancelar) ───────────────────────────────────────────────────────

export async function cancelOrder(companyId: string, id: string) {
  const exists = await prisma.order.findFirst({ where: { id, companyId } })
  if (!exists) throw notFound('Pedido não encontrado')
  return prisma.order.update({ where: { id }, data: { status: 'CANCELLED' } })
}

// ─── Protheus Logs ───────────────────────────────────────────────────────────

export interface ListProtheusLogsOpts {
  page: number
  limit: number
  operation?: string
  success?: boolean
  from?: Date
  to?: Date
}

export async function listProtheusLogs(companyId: string, opts: ListProtheusLogsOpts) {
  const { page, limit, operation, success, from, to } = opts
  const skip = (page - 1) * limit

  const where = {
    companyId,
    ...(operation !== undefined ? { operation } : {}),
    ...(success !== undefined ? { success } : {}),
    ...(from || to
      ? {
          createdAt: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {}),
  }

  const [data, total] = await Promise.all([
    prisma.protheusLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.protheusLog.count({ where }),
  ])

  return {
    data,
    total,
    page,
    pages: Math.ceil(total / limit),
  }
}
