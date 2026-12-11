import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../protheus.client', () => ({ protheusPost: vi.fn() }))

import { protheusPost } from '../protheus.client'
import { fetchPaginated } from '../paginated-fetch'

const protheusPostMock = vi.mocked(protheusPost)

const creds = { apiToken: 'https://erp/token', usrProtheus: 'u', passProtheus: 'p' }

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ code: `P${i}` }))

function fetchAll(maxPages?: number) {
  return fetchPaginated<string>({
    companyId: 'c1',
    url: 'https://erp/produtos',
    creds,
    listKey: 'produtos',
    mapRecord: (raw) => String(raw.code),
    maxPages,
  })
}

beforeEach(() => {
  protheusPostMock.mockReset()
})

describe('fetchPaginated', () => {
  it('página curta encerra sem corte', async () => {
    protheusPostMock
      .mockResolvedValueOnce({ produtos: items(50) })
      .mockResolvedValueOnce({ produtos: items(10) })

    const r = await fetchAll()

    expect(protheusPostMock).toHaveBeenCalledTimes(2)
    expect(r.records).toHaveLength(60)
    expect(r.totalFetched).toBe(60)
    expect(r.truncated).toBe(false)
  })

  it('total informado encerra sem pedir a página seguinte', async () => {
    protheusPostMock.mockResolvedValueOnce({ paginas: { total: 50 }, produtos: items(50) })

    const r = await fetchAll()

    expect(protheusPostMock).toHaveBeenCalledTimes(1)
    expect(r.totalRecords).toBe(50)
    expect(r.truncated).toBe(false)
  })

  it('para no teto de páginas e marca truncated (plano 027)', async () => {
    protheusPostMock.mockResolvedValue({ produtos: items(50) })

    const r = await fetchAll(3)

    expect(protheusPostMock).toHaveBeenCalledTimes(3)
    expect(r.records).toHaveLength(150)
    expect(r.truncated).toBe(true)
  })
})
