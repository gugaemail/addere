import type { JwtPayload, UserRole } from '@addere/types'
import { forbidden } from '../../lib/errors'

// Guarda única de quem mexe em quem (plano 023). As duas famílias de rota de
// usuário (/users e /companies/:id/users) passam por aqui: a permissão
// `users.manage` diz que a pessoa gerencia usuários, e esta guarda diz QUAIS.
// Só o SUPERADMIN (a Addere) mexe em administrador; o ADMIN da empresa edita a
// si mesmo (sem trocar o perfil) e os vendedores e gerentes da empresa.

export interface ManagedUser {
  id: string
  role: UserRole | undefined
  companyId: string | null
}

export interface UserChange {
  role?: UserRole
  active?: boolean
  email?: string
  password?: string
}

const CREATE_ADMIN_MESSAGE = 'Apenas o super administrador pode criar administradores'

/** Edição e ativação: quem pode mexer em `target` com a mudança `change`. */
export function assertCanManageUser(
  requester: JwtPayload,
  target: ManagedUser,
  change: UserChange
): void {
  if (requester.role === 'SUPERADMIN') return

  if (target.companyId !== requester.companyId) {
    throw forbidden('Não é permitido editar usuários de outra empresa')
  }
  if (change.role === 'ADMIN' && target.role !== 'ADMIN') {
    throw forbidden(CREATE_ADMIN_MESSAGE)
  }

  const self = target.id === requester.sub
  if (target.role === 'ADMIN' && !self) {
    throw forbidden('Só a Addere altera ou desativa outro administrador. Fale com o suporte.')
  }
  // O painel sempre manda o `role` no corpo da edição: repetir o perfil atual
  // não é troca, senão o ADMIN não editaria nem o próprio nome
  if (self && change.role !== undefined && change.role !== target.role) {
    throw forbidden('Você não pode trocar o próprio perfil')
  }
  if (self && change.active === false) {
    throw forbidden('Você não pode desativar o próprio usuário')
  }
}

/** Criação: quem pode criar um usuário com `role`. */
export function assertCanCreateUser(requester: JwtPayload, role: UserRole): void {
  if (requester.role === 'SUPERADMIN') return
  if (role !== 'SALESPERSON') throw forbidden(CREATE_ADMIN_MESSAGE)
}
