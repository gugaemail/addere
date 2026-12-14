// GET /sync/metas pede ao Protheus o ANOMES de São Paulo: depois das 21h do
// último dia do mês, o relógio do processo (UTC) já estava no mês seguinte (plano 022).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())
vi.mock('../protheus-logger', () => ({ logProtheusCall: async () => undefined }))
vi.mock('../utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils')>()),
  getCredentials: () => ({}),
}))
vi.mock('../protheus.client', () => ({ protheusPost: vi.fn() }))

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { protheusPost } from '../protheus.client'
import { fetchMetaVendedor } from '../metas.sync'

const protheusPostMock = vi.mocked(protheusPost)

beforeEach(() => {
  resetPrismaMock()
  protheusPostMock.mockReset()
  prismaMock.user.findUniqueOrThrow.mockResolvedValue({ idVendProt: '000001' })
  prismaMock.company.findUniqueOrThrow.mockResolvedValue({
    id: 'c1',
    apiMetaVend: 'https://erp.example.com/meta',
  })
  protheusPostMock.mockResolvedValue({ periodo: '202611', vendido: '1', meta: '2' })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('fetchMetaVendedor', () => {
  it('às 22h do último dia do mês pede o ANOMES do mês corrente de São Paulo', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T22:00:00-03:00'))

    const meta = await fetchMetaVendedor('u1', 'c1')

    expect(protheusPostMock).toHaveBeenCalledTimes(1)
    const body = protheusPostMock.mock.calls[0][2] as Record<string, unknown>
    expect(body).toEqual({ CODVEND: '000001', ANOMES: '202611' })
    expect(meta).toEqual({ periodo: '202611', vendido: '1', meta: '2' })
  })
})
