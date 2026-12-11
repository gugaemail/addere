// Guarda de quem mexe em quem (plano 023): uma regra por caso, na ordem do
// user-admin-guard.ts.
import { describe, it, expect } from 'vitest'
import type { JwtPayload } from '@addere/types'
import { AppError } from '../../../lib/errors'
import {
  assertCanCreateUser,
  assertCanManageUser,
  type ManagedUser,
  type UserChange,
} from '../user-admin-guard'

const COMPANY_A = 'company-a'
const COMPANY_B = 'company-b'

const superAdmin: JwtPayload = {
  sub: 'super-1',
  email: 's@x.com',
  role: 'SUPERADMIN',
  companyId: null,
}
const adminA: JwtPayload = { sub: 'admin-a', email: 'a@x.com', role: 'ADMIN', companyId: COMPANY_A }
// Vendedor que ganhou users.manage: a permissão abre a rota, a guarda é que limita
const salesWithManage: JwtPayload = {
  sub: 'sales-a',
  email: 'v@x.com',
  role: 'SALESPERSON',
  companyId: COMPANY_A,
}

const sellerA: ManagedUser = { id: 'seller-a', role: 'SALESPERSON', companyId: COMPANY_A }
const otherAdminA: ManagedUser = { id: 'admin-a2', role: 'ADMIN', companyId: COMPANY_A }
const selfAdminA: ManagedUser = { id: 'admin-a', role: 'ADMIN', companyId: COMPANY_A }

/** Lança AppError 403 com a mensagem esperada. */
function expectForbidden(fn: () => void, message: RegExp) {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(AppError)
    expect((err as AppError).statusCode).toBe(403)
    expect((err as AppError).message).toMatch(message)
    return
  }
  throw new Error('esperava 403 e passou')
}

const manage =
  (requester: JwtPayload, target: ManagedUser, change: UserChange = {}) =>
  () =>
    assertCanManageUser(requester, target, change)

describe('assertCanManageUser', () => {
  it('regra 1: SUPERADMIN passa em qualquer caso, inclusive outro ADMIN e outra empresa', () => {
    expect(manage(superAdmin, otherAdminA, { role: 'SALESPERSON', active: false })).not.toThrow()
    expect(
      manage(superAdmin, { id: 'x', role: 'ADMIN', companyId: COMPANY_B }, { role: 'ADMIN' })
    ).not.toThrow()
  })

  it('regra 2: alvo de outra empresa → 403', () => {
    expectForbidden(
      manage(adminA, { id: 'seller-b', role: 'SALESPERSON', companyId: COMPANY_B }),
      /outra empresa/
    )
  })

  it('regra 2: alvo sem empresa → 403 para quem não é SUPERADMIN', () => {
    expectForbidden(
      manage(adminA, { id: 'orfao', role: 'SALESPERSON', companyId: null }),
      /outra empresa/
    )
  })

  it('regra 3: promover vendedor a ADMIN → 403 com a mensagem de sempre', () => {
    expectForbidden(
      manage(adminA, sellerA, { role: 'ADMIN' }),
      /Apenas o super administrador pode criar administradores/
    )
  })

  it('regra 3: alvo sem papel conhecido também não vira ADMIN', () => {
    expectForbidden(
      manage(adminA, { id: 'x', role: undefined, companyId: COMPANY_A }, { role: 'ADMIN' }),
      /criar administradores/
    )
  })

  it('regra 4: ADMIN não edita outro ADMIN da mesma empresa', () => {
    expectForbidden(manage(adminA, otherAdminA, { email: 'novo@x.com' }), /Só a Addere/)
  })

  it('regra 4: ADMIN não desativa outro ADMIN', () => {
    expectForbidden(manage(adminA, otherAdminA, { active: false }), /Só a Addere/)
  })

  it('regra 4: vendedor com users.manage não edita ADMIN (a cadeia do plano 023)', () => {
    expectForbidden(
      manage(salesWithManage, selfAdminA, { email: 'meu@x.com', password: 'nova-senha' }),
      /Só a Addere/
    )
  })

  it('regra 5: ADMIN não troca o próprio perfil', () => {
    expectForbidden(manage(adminA, selfAdminA, { role: 'SALESPERSON' }), /próprio perfil/)
  })

  it('regra 5: repetir o próprio perfil não é troca (o painel sempre manda o role)', () => {
    expect(manage(adminA, selfAdminA, { role: 'ADMIN', email: 'eu@x.com' })).not.toThrow()
  })

  it('regra 6: ninguém desativa o próprio usuário', () => {
    expectForbidden(manage(adminA, selfAdminA, { active: false }), /próprio usuário/)
  })

  it('regra 6: reativar a si mesmo não é recusado pela guarda', () => {
    expect(manage(adminA, selfAdminA, { active: true })).not.toThrow()
  })

  it('ADMIN edita vendedor da própria empresa → passa', () => {
    expect(
      manage(adminA, sellerA, { role: 'SALESPERSON', email: 'v2@x.com', password: 'x' })
    ).not.toThrow()
    expect(manage(adminA, sellerA, { active: false })).not.toThrow()
  })
})

describe('assertCanCreateUser', () => {
  it('SUPERADMIN cria ADMIN', () => {
    expect(() => assertCanCreateUser(superAdmin, 'ADMIN')).not.toThrow()
  })

  it('ADMIN cria vendedor', () => {
    expect(() => assertCanCreateUser(adminA, 'SALESPERSON')).not.toThrow()
  })

  it('ADMIN não cria ADMIN nem SUPERADMIN', () => {
    expectForbidden(() => assertCanCreateUser(adminA, 'ADMIN'), /criar administradores/)
    expectForbidden(() => assertCanCreateUser(adminA, 'SUPERADMIN'), /criar administradores/)
  })

  it('vendedor com users.manage não cria ADMIN', () => {
    expectForbidden(() => assertCanCreateUser(salesWithManage, 'ADMIN'), /criar administradores/)
  })
})
