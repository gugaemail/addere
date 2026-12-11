// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'

// Molde para testar hook do painel (plano 047): ambiente jsdom por comentário
// no topo, wrapper com createElement (o tsconfig tem jsx: preserve) e os
// contextos mockados. O useLosses decide se o companyId vai na query — é o
// que impede o cache do SUPERADMIN de misturar empresas.

const auth = { isSuperAdmin: false }
const company = { companyId: null as string | null, ready: true }
const get = vi.fn()

vi.mock('@/lib/api', () => ({ api: { get: (...a: unknown[]) => get(...a) } }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/contexts/CompanyContext', () => ({ useCompanyContext: () => company }))

import { useLosses, intelKeys } from '../useIntel'

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return {
    client,
    Wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  }
}

const DATE = '2026-12-01'

beforeEach(() => {
  get.mockReset()
  get.mockResolvedValue({ data: { ok: true } })
  auth.isSuperAdmin = false
  company.companyId = null
  company.ready = true
})

describe('useLosses', () => {
  it('SUPERADMIN com empresa escolhida manda o companyId e separa o cache por empresa', async () => {
    auth.isSuperAdmin = true
    company.companyId = 'c1'
    const { client, Wrapper } = wrapper()

    const { result } = renderHook(() => useLosses({ date: DATE, baselineMonths: 3 }), {
      wrapper: Wrapper,
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(get).toHaveBeenCalledWith('/intel/manager/losses', {
      params: { date: DATE, baselineMonths: 3, companyId: 'c1' },
    })
    expect(
      client.getQueryCache().find({ queryKey: intelKeys.losses(DATE, null, 3, 'c1'), exact: true })
    ).toBeDefined()
    expect(result.current.data).toEqual({ ok: true })
  })

  it('ADMIN não manda companyId (a API resolve pelo token) e a chave usa own', async () => {
    company.companyId = 'c1'
    const { client, Wrapper } = wrapper()

    const { result } = renderHook(() => useLosses({ date: DATE, baselineMonths: 3 }), {
      wrapper: Wrapper,
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    const [, options] = get.mock.calls[0] as [string, { params: Record<string, unknown> }]
    expect(options.params).toEqual({ date: DATE, baselineMonths: 3 })
    expect(options.params).not.toHaveProperty('companyId')
    const [query] = client.getQueryCache().getAll()
    expect(query.queryKey).toEqual(intelKeys.losses(DATE, null, 3))
    expect(query.queryKey.at(-1)).toBe('own')
  })

  it("vendedor vazio vira 'todos'; com código, ele vai na query e na chave", async () => {
    const empty = wrapper()
    const { result: all } = renderHook(
      () => useLosses({ date: DATE, vendorCode: '', baselineMonths: 6 }),
      { wrapper: empty.Wrapper }
    )
    await waitFor(() => expect(all.current.isSuccess).toBe(true))

    expect(get.mock.calls[0][1].params).not.toHaveProperty('vendorCode')
    expect(empty.client.getQueryCache().getAll()[0].queryKey).toContain('all')

    const one = wrapper()
    const { result: vendor } = renderHook(
      () => useLosses({ date: DATE, vendorCode: '000123', baselineMonths: 6 }),
      { wrapper: one.Wrapper }
    )
    await waitFor(() => expect(vendor.current.isSuccess).toBe(true))

    expect(get.mock.calls[1][1].params).toEqual({
      date: DATE,
      baselineMonths: 6,
      vendorCode: '000123',
    })
    expect(one.client.getQueryCache().getAll()[0].queryKey).toEqual(
      intelKeys.losses(DATE, '000123', 6)
    )
  })

  it('espera o tenant: com o contexto ainda não pronto, não busca', async () => {
    company.ready = false
    const { Wrapper } = wrapper()

    const { result } = renderHook(() => useLosses({ date: DATE, baselineMonths: 3 }), {
      wrapper: Wrapper,
    })
    // Dá uma volta no event loop para uma busca indevida ter tempo de sair
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(get).not.toHaveBeenCalled()
    expect(result.current.fetchStatus).toBe('idle')
  })

  it('enabled=false também segura a busca, mesmo com o tenant pronto', async () => {
    const { Wrapper } = wrapper()

    const { result } = renderHook(() => useLosses({ date: DATE, baselineMonths: 3 }, false), {
      wrapper: Wrapper,
    })
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(get).not.toHaveBeenCalled()
    expect(result.current.fetchStatus).toBe('idle')
  })
})
