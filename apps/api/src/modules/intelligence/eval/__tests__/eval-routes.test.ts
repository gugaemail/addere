// Rotas HTTP do eval (plano 028): só o SUPERADMIN. O ADMIN de cliente tem
// intel.admin por padrão, e o eval roda fora do teto e do orçamento.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../../test-utils/prisma-mock')).mockDb())
vi.mock('../eval.service', () => ({
  freezeEvalCases: vi.fn(async () => 26),
  runEval: vi.fn(async () => ({ total: 26, passed: 25, approved: true })),
}))

import { prismaMock, resetPrismaMock } from '../../../../test-utils/prisma-mock'
import { buildApp } from '../../../../app'
import { freezeEvalCases, runEval } from '../eval.service'

const COMPANY_A = '11111111-1111-4111-8111-111111111111'

const freezeMock = vi.mocked(freezeEvalCases)
const runMock = vi.mocked(runEval)

let app: FastifyInstance
let tokens: Record<string, string>

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  tokens = {
    admin: app.jwt.sign({ sub: 'admin-a', email: 'a@a.com', role: 'ADMIN', companyId: COMPANY_A }),
    super: app.jwt.sign({ sub: 'super-1', email: 's@a.com', role: 'SUPERADMIN' }),
  }
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  freezeMock.mockClear()
  runMock.mockClear()
  prismaMock.user.findUnique.mockResolvedValue({ active: true })
  // O ADMIN tem intel.admin, como todo ADMIN nasce (D3c)
  prismaMock.userPermission.findMany.mockImplementation(
    async (args: { where: { userId: string } }) =>
      args.where.userId === 'admin-a' ? [{ permission: { key: 'intel.admin' } }] : []
  )
  prismaMock.company.findUnique.mockResolvedValue({ id: COMPANY_A, name: 'Empresa A' })
})

const auth = (who: string) => ({ authorization: `Bearer ${tokens[who]}` })

describe('/intel/admin/eval — só o SUPERADMIN (plano 028)', () => {
  it.each(['freeze', 'run'])(
    'ADMIN com intel.admin → 403 em /%s, sem chamar o serviço',
    async (route) => {
      const res = await app.inject({
        method: 'POST',
        url: `/intel/admin/eval/${route}`,
        headers: auth('admin'),
        payload: { companyId: COMPANY_A },
      })
      expect(res.statusCode).toBe(403)
      expect(freezeMock).not.toHaveBeenCalled()
      expect(runMock).not.toHaveBeenCalled()
    }
  )

  it('SUPERADMIN congela os casos da empresa informada', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/eval/freeze',
      headers: auth('super'),
      payload: { companyId: COMPANY_A },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ created: 26 })
    expect(freezeMock).toHaveBeenCalledTimes(1)
    expect(freezeMock.mock.calls[0][0]).toMatchObject({ id: COMPANY_A })
  })

  it('SUPERADMIN roda o eval da empresa informada', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/eval/run',
      headers: auth('super'),
      payload: { companyId: COMPANY_A },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ total: 26, approved: true })
    expect(runMock).toHaveBeenCalledTimes(1)
  })
})
