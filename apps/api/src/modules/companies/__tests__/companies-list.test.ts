// GET /companies (SUPERADMIN): a lista leva só os campos de CompanyListItem,
// nunca as credenciais nem as URLs do Protheus (plano 032).
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { listCompanies } from '../companies.service'

beforeEach(() => {
  resetPrismaMock()
})

describe('listCompanies', () => {
  it('consulta com select, sem credencial nem endpoint do Protheus', async () => {
    await listCompanies()

    expect(prismaMock.company.findMany).toHaveBeenCalledTimes(1)
    const args = prismaMock.company.findMany.mock.calls[0][0]
    expect(args.include).toBeUndefined()
    expect(Object.keys(args.select).sort()).toEqual(
      ['_count', 'active', 'cnpj', 'createdAt', 'id', 'idProtheus', 'name'].sort()
    )
    for (const secret of ['passProtheus', 'usrProtheus', 'apiToken', 'syncConfig']) {
      expect(args.select).not.toHaveProperty(secret)
    }
    expect(args.select._count).toEqual({ select: { users: true, branches: true, orders: true } })
  })
})
