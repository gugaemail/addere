import type { UserRole } from '@addere/types'

// Botões da linha em /users (plano 023): o painel esconde o que a API recusa.
// A regra que vale é a do guarda da API (users/user-admin-guard.ts); aqui é
// só para não oferecer um botão que termina em 403.

export interface UserRowActions {
  edit: boolean
  copy: boolean
  toggle: boolean
  permissions: boolean
}

export function userRowActions(
  viewer: { id: string; role: UserRole },
  row: { id: string; role: UserRole }
): UserRowActions {
  // O SUPERADMIN mexe em todo mundo; permissões não se aplicam a ele mesmo
  if (viewer.role === 'SUPERADMIN') {
    return { edit: true, copy: true, toggle: true, permissions: row.role !== 'SUPERADMIN' }
  }
  // A própria linha: só editar (nome, senha). Desativar a si mesmo ou trocar o
  // próprio papel a API recusa
  if (row.id === viewer.id) {
    return { edit: true, copy: false, toggle: false, permissions: false }
  }
  // Administrador (ou SUPERADMIN) de outra pessoa: só o SUPERADMIN mexe
  if (row.role !== 'SALESPERSON') {
    return { edit: false, copy: false, toggle: false, permissions: false }
  }
  // Vendedor ou gerente da empresa: editar, copiar (a API filtra as chaves de
  // administrador) e ativar/desativar
  return { edit: true, copy: true, toggle: true, permissions: false }
}
