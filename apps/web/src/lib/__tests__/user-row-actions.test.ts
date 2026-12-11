import { describe, expect, it } from 'vitest'
import { userRowActions } from '../user-row-actions'

// Botões da linha em /users (plano 023): o painel esconde o que a API recusa

const NONE = { edit: false, copy: false, toggle: false, permissions: false }

describe('userRowActions — SUPERADMIN', () => {
  const superadmin = { id: 'super-1', role: 'SUPERADMIN' as const }

  it('mexe em todo mundo, com permissões em quem não é SUPERADMIN', () => {
    expect(userRowActions(superadmin, { id: 'a1', role: 'ADMIN' })).toEqual({
      edit: true,
      copy: true,
      toggle: true,
      permissions: true,
    })
    expect(userRowActions(superadmin, { id: 's1', role: 'SALESPERSON' })).toEqual({
      edit: true,
      copy: true,
      toggle: true,
      permissions: true,
    })
  })

  it('não oferece Permissões numa linha de SUPERADMIN (como antes)', () => {
    expect(userRowActions(superadmin, { id: 'super-2', role: 'SUPERADMIN' }).permissions).toBe(
      false
    )
    expect(userRowActions(superadmin, superadmin).permissions).toBe(false)
  })
})

describe('userRowActions — ADMIN da empresa', () => {
  const admin = { id: 'admin-a', role: 'ADMIN' as const }

  it('linha de outro ADMIN: nenhum botão', () => {
    expect(userRowActions(admin, { id: 'admin-b', role: 'ADMIN' })).toEqual(NONE)
  })

  it('linha de SUPERADMIN: nenhum botão', () => {
    expect(userRowActions(admin, { id: 'super-1', role: 'SUPERADMIN' })).toEqual(NONE)
  })

  it('a própria linha: só Editar', () => {
    expect(userRowActions(admin, { id: 'admin-a', role: 'ADMIN' })).toEqual({
      ...NONE,
      edit: true,
    })
  })

  it('linha de vendedor ou gerente: Editar, Copiar e Desativar, sem Permissões', () => {
    expect(userRowActions(admin, { id: 's1', role: 'SALESPERSON' })).toEqual({
      edit: true,
      copy: true,
      toggle: true,
      permissions: false,
    })
  })
})

describe('userRowActions — quem não é administrador', () => {
  it('vendedor com users.manage segue a regra do ADMIN: nada em administrador', () => {
    const seller = { id: 's1', role: 'SALESPERSON' as const }
    expect(userRowActions(seller, { id: 'admin-a', role: 'ADMIN' })).toEqual(NONE)
    expect(userRowActions(seller, { id: 's2', role: 'SALESPERSON' }).copy).toBe(true)
  })
})
