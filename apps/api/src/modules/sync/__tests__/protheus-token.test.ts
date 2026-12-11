// POST do token do Protheus (plano 035): mesma regra de redirect do axios
// (301/302/303 → GET sem corpo; 307/308 → repete o POST), com cada destino
// revalidado pelo anti-SSRF e a conexão presa ao endereço público.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { LookupAddress } from 'node:dns'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

const axiosRequest = vi.fn()
vi.mock('axios', () => ({ default: { request: (...args: unknown[]) => axiosRequest(...args) } }))

// DNS simulado: nada aqui depende de rede
const dnsTable = new Map<string, LookupAddress[]>()
vi.mock('node:dns', () => ({
  promises: {
    lookup: vi.fn(async (hostname: string) => {
      const found = dnsTable.get(hostname)
      if (!found) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
      return found
    }),
  },
  lookup: vi.fn(),
}))

import { postProtheusToken } from '../protheus.client'
import { safeLookup } from '../../../lib/url-validator'

const TOKEN_URL = 'https://erp.cliente.com.br/rest/api/oauth2/v1/token'
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' }

function params() {
  const p = new URLSearchParams()
  p.set('grant_type', 'password')
  p.set('username', 'u')
  p.set('password', 'p')
  return p
}

const reply = (status: number, headers: Record<string, string> = {}, data: unknown = {}) => ({
  status,
  headers,
  data,
})

beforeEach(() => {
  axiosRequest.mockReset()
  dnsTable.clear()
  dnsTable.set('erp.cliente.com.br', [{ address: '200.155.10.20', family: 4 }])
  dnsTable.set('outro.cliente.com.br', [{ address: '200.155.10.21', family: 4 }])
  dnsTable.set('interno.cliente.com.br', [{ address: '10.0.0.7', family: 4 }])
})

describe('postProtheusToken', () => {
  it('200 direto: uma chamada, sem redirect automático e com o lookup seguro', async () => {
    const body = params()
    axiosRequest.mockResolvedValueOnce(reply(200, {}, { access_token: 'tok' }))

    const res = await postProtheusToken(TOKEN_URL, body, 15000)

    expect(res.data).toEqual({ access_token: 'tok' })
    expect(axiosRequest).toHaveBeenCalledTimes(1)
    expect(axiosRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: TOKEN_URL,
        method: 'POST',
        data: body,
        headers: FORM,
        timeout: 15000,
        maxRedirects: 0,
        lookup: safeLookup,
      })
    )
  })

  it('302 para host público: segue como GET, sem corpo e sem Content-Type', async () => {
    axiosRequest
      .mockResolvedValueOnce(reply(302, { location: 'https://outro.cliente.com.br/token' }))
      .mockResolvedValueOnce(reply(200, {}, { access_token: 'tok' }))

    await postProtheusToken(TOKEN_URL, params(), 15000)

    expect(axiosRequest).toHaveBeenCalledTimes(2)
    const second = axiosRequest.mock.calls[1][0]
    expect(second).toMatchObject({
      url: 'https://outro.cliente.com.br/token',
      method: 'GET',
      headers: {},
    })
    expect(second.data).toBeUndefined()
  })

  it('307: repete o POST com o mesmo corpo', async () => {
    const body = params()
    axiosRequest
      .mockResolvedValueOnce(reply(307, { location: '/rest/token-novo' }))
      .mockResolvedValueOnce(reply(200, {}, { access_token: 'tok' }))

    await postProtheusToken(TOKEN_URL, body, 15000)

    expect(axiosRequest.mock.calls[1][0]).toMatchObject({
      url: 'https://erp.cliente.com.br/rest/token-novo', // Location relativa
      method: 'POST',
      data: body,
      headers: FORM,
    })
  })

  it('302 para IP privado literal é recusado antes da segunda chamada', async () => {
    axiosRequest.mockResolvedValueOnce(reply(302, { location: 'http://10.0.0.5/token' }))

    await expect(postProtheusToken(TOKEN_URL, params(), 15000)).rejects.toThrow(
      'redirect: endereço não permitido'
    )
    expect(axiosRequest).toHaveBeenCalledTimes(1)
  })

  it('302 para nome que resolve só para privado também é recusado', async () => {
    axiosRequest.mockResolvedValueOnce(
      reply(302, { location: 'https://interno.cliente.com.br/token' })
    )

    await expect(postProtheusToken(TOKEN_URL, params(), 15000)).rejects.toThrow(
      'redirect: hostname resolve para endereço privado'
    )
    expect(axiosRequest).toHaveBeenCalledTimes(1)
  })

  it('apiToken sem endereço público não chega a chamar o axios', async () => {
    await expect(
      postProtheusToken('https://interno.cliente.com.br/token', params(), 15000)
    ).rejects.toThrow('apiToken: hostname resolve para endereço privado')
    expect(axiosRequest).not.toHaveBeenCalled()
  })

  it('6 redirects seguidos: Muitos redirects', async () => {
    axiosRequest.mockResolvedValue(reply(302, { location: '/de-novo' }))

    await expect(postProtheusToken(TOKEN_URL, params(), 15000)).rejects.toThrow(
      'Muitos redirects no token'
    )
    expect(axiosRequest).toHaveBeenCalledTimes(6)
  })

  it('redirect sem Location é erro', async () => {
    axiosRequest.mockResolvedValueOnce(reply(301))

    await expect(postProtheusToken(TOKEN_URL, params(), 15000)).rejects.toThrow(
      'Redirect sem Location'
    )
  })

  it('erro ≥ 400 do axios sobe como veio, com response', async () => {
    axiosRequest.mockRejectedValueOnce(
      Object.assign(new Error('Request failed with status code 401'), {
        response: { status: 401, data: { error: 'invalid_grant' } },
      })
    )

    await expect(postProtheusToken(TOKEN_URL, params(), 15000)).rejects.toMatchObject({
      response: { status: 401 },
    })
  })
})
