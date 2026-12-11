// Permissões dinâmicas por usuário. SUPERADMIN não participa do cadastro — tem acesso total.

import { prisma, DEFAULT_PERMISSIONS_BY_ROLE } from '@addere/db'
import type { Prisma } from '@prisma/client'
import type { UserRole } from '@addere/types'

type Db = Prisma.TransactionClient

// Chaves "de administrador": as que o ADMIN recebe por padrão e o vendedor não
// (plano 023). Derivadas do catálogo: chave nova de administrador entra aqui
// sozinha. Quem não é SUPERADMIN nunca as repassa a um vendedor, e o ADMIN
// rebaixado a vendedor as perde.
export const ADMIN_ONLY_PERMISSION_KEYS: readonly string[] = (
  DEFAULT_PERMISSIONS_BY_ROLE.ADMIN ?? []
).filter((key) => !(DEFAULT_PERMISSIONS_BY_ROLE.SALESPERSON ?? []).includes(key))

/** O `db` é o prisma raiz (não uma transação já aberta)? */
function isRootClient(db: Db): boolean {
  return db === (prisma as unknown)
}

// Dentro da trava de licenças o db já é tx; fora dela é o prisma raiz, e a
// escrita abre a própria transação (seat-guard.ts, writeWithSeatGuard).
export function inTransaction<T>(db: Db, fn: (tx: Db) => Promise<T>): Promise<T> {
  return isRootClient(db) ? prisma.$transaction(fn) : fn(db)
}

interface PermissionCacheEntry {
  keys: Set<string>
  expiresAt: number
}

// Cache em memória: userId → permissões efetivas + expiração (mesmo padrão do protheus.client.ts)
const permissionCache = new Map<string, PermissionCacheEntry>()
const CACHE_TTL_MS = 60 * 1000

export function invalidateUserPermissions(userId: string): void {
  permissionCache.delete(userId)
}

export async function listPermissionCatalog() {
  return prisma.permission.findMany({ orderBy: [{ category: 'asc' }, { label: 'asc' }] })
}

export async function getUserPermissionKeys(userId: string): Promise<string[]> {
  const rows = await prisma.userPermission.findMany({
    where: { userId },
    include: { permission: true },
  })
  return rows.map((row) => row.permission.key)
}

// Com `db` (uma transação aberta por quem chama), as escritas entram nela; sem,
// o par apaga-e-cria roda na própria transação, como sempre.
export async function setUserPermissions(
  userId: string,
  keys: readonly string[],
  db: Db = prisma
): Promise<void> {
  const permissions = await db.permission.findMany({ where: { key: { in: [...keys] } } })
  const data = permissions.map((permission) => ({ userId, permissionId: permission.id }))

  if (isRootClient(db)) {
    await prisma.$transaction([
      prisma.userPermission.deleteMany({ where: { userId } }),
      prisma.userPermission.createMany({ data }),
    ])
  } else {
    await db.userPermission.deleteMany({ where: { userId } })
    await db.userPermission.createMany({ data })
  }

  invalidateUserPermissions(userId)
}

// Concede as permissões informadas sem remover as existentes (diferente de
// setUserPermissions, que substitui o conjunto inteiro). Devolve quantas das
// chaves existiam no catálogo: chave fora dele não é concedida e não dá erro.
export async function grantPermissions(
  userId: string,
  keys: readonly string[],
  db: Db = prisma
): Promise<number> {
  if (keys.length === 0) return 0

  const permissions = await db.permission.findMany({ where: { key: { in: [...keys] } } })
  await db.userPermission.createMany({
    data: permissions.map((permission) => ({ userId, permissionId: permission.id })),
    skipDuplicates: true,
  })

  invalidateUserPermissions(userId)
  return permissions.length
}

// Revoga as permissões informadas, deixando as demais intactas.
export async function revokePermissions(
  userId: string,
  keys: readonly string[],
  db: Db = prisma
): Promise<void> {
  if (keys.length === 0) return

  await db.userPermission.deleteMany({
    where: { userId, permission: { key: { in: [...keys] } } },
  })

  invalidateUserPermissions(userId)
}

// Concede as permissões padrão do role (catálogo em @addere/db) sem remover as existentes.
// Usada na criação de usuário (decisão D3c: ADMIN nasce com intel.admin).
export async function applyDefaultPermissions(
  userId: string,
  role: UserRole,
  db: Db = prisma
): Promise<void> {
  await grantPermissions(userId, DEFAULT_PERMISSIONS_BY_ROLE[role] ?? [], db)
}

export async function copyUserPermissions(fromUserId: string, toUserId: string): Promise<void> {
  const keys = await getUserPermissionKeys(fromUserId)
  await setUserPermissions(toUserId, keys)
}

// Retorna o conjunto de permissões efetivas do usuário. SUPERADMIN recebe o catálogo completo.
export async function getEffectivePermissions(
  userId: string,
  role: UserRole
): Promise<Set<string>> {
  if (role === 'SUPERADMIN') {
    const catalog = await listPermissionCatalog()
    return new Set(catalog.map((permission) => permission.key))
  }

  const cached = permissionCache.get(userId)
  if (cached && cached.expiresAt > Date.now()) return cached.keys

  const keys = new Set(await getUserPermissionKeys(userId))
  permissionCache.set(userId, { keys, expiresAt: Date.now() + CACHE_TTL_MS })
  return keys
}
