import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { LookupAddress } from 'node:dns'

// DNS simulado: nenhum teste deste arquivo depende de rede (plano 035)
const dnsTable = new Map<string, LookupAddress[]>()

function resolveFake(hostname: string): LookupAddress[] {
  const found = dnsTable.get(hostname)
  if (!found)
    throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' })
  return found
}

vi.mock('node:dns', () => ({
  promises: { lookup: vi.fn(async (hostname: string) => resolveFake(hostname)) },
  lookup: vi.fn(
    (
      hostname: string,
      _options: unknown,
      cb: (err: Error | null, addresses: LookupAddress[]) => void
    ) => {
      try {
        cb(null, resolveFake(hostname))
      } catch (err) {
        cb(err as Error, [])
      }
    }
  ),
}))

import { assertSafeUrl, safeLookup } from '../url-validator'

const PUBLIC = { address: '200.155.10.20', family: 4 }
const PUBLIC_V6 = { address: '2001:4860:4860::8888', family: 6 }
const PRIVATE = { address: '10.0.0.5', family: 4 }

beforeEach(() => {
  dnsTable.clear()
  dnsTable.set('erp.cliente.com.br', [PUBLIC])
  dnsTable.set('interno.cliente.com.br', [PRIVATE, { address: '192.168.0.9', family: 4 }])
  dnsTable.set('misto.cliente.com.br', [PRIVATE, PUBLIC])
  dnsTable.set('dual.cliente.com.br', [PUBLIC_V6, PRIVATE, PUBLIC])
})

describe('assertSafeUrl', () => {
  it('aceita URL https pública', async () => {
    await expect(
      assertSafeUrl('https://erp.cliente.com.br/rest/token', 'apiToken')
    ).resolves.toBeUndefined()
  })

  it('rejeita protocolo não-HTTP', async () => {
    await expect(assertSafeUrl('ftp://example.com', 'apiToken')).rejects.toThrow(
      'protocolo não permitido'
    )
    await expect(assertSafeUrl('file:///etc/passwd', 'apiToken')).rejects.toThrow(
      'protocolo não permitido'
    )
  })

  it('rejeita URL malformada, sem repetir a URL no erro', async () => {
    await expect(assertSafeUrl('not-a-url', 'apiToken')).rejects.toThrow('apiToken: URL inválida')
    await expect(assertSafeUrl('not-a-url', 'apiToken')).rejects.not.toThrow('not-a-url')
  })

  it('bloqueia localhost e loopback', async () => {
    await expect(assertSafeUrl('http://localhost:8080/x', 'apiToken')).rejects.toThrow(
      'endereço não permitido'
    )
    await expect(assertSafeUrl('http://api.localhost/x', 'apiToken')).rejects.toThrow(
      'endereço não permitido'
    )
    await expect(assertSafeUrl('http://127.0.0.1/x', 'apiToken')).rejects.toThrow(
      'endereço não permitido'
    )
  })

  it('bloqueia IPs privados RFC 1918', async () => {
    await expect(assertSafeUrl('http://10.0.0.5/x', 'url')).rejects.toThrow(
      'endereço não permitido'
    )
    await expect(assertSafeUrl('http://192.168.1.1/x', 'url')).rejects.toThrow(
      'endereço não permitido'
    )
    await expect(assertSafeUrl('http://172.16.0.1/x', 'url')).rejects.toThrow(
      'endereço não permitido'
    )
  })

  it('bloqueia o endpoint de metadados de cloud (alvo clássico de SSRF via redirect)', async () => {
    await expect(
      assertSafeUrl('http://169.254.169.254/latest/meta-data', 'redirect')
    ).rejects.toThrow('endereço não permitido')
    await expect(
      assertSafeUrl('http://metadata.google.internal/computeMetadata/v1', 'redirect')
    ).rejects.toThrow('endereço não permitido')
  })

  it('fecha as faixas que as regex deixavam passar (plano 035)', async () => {
    const blocked = [
      'http://0.0.0.0/x',
      'http://100.64.0.1/x', // CGNAT
      'http://[fd00::1]/x', // IPv6 ULA entre colchetes
      'http://[fe80::1]/x', // IPv6 link-local entre colchetes
      'http://[::ffff:127.0.0.1]/x', // loopback como IPv4 mapeado em IPv6
      'http://[::1]/x',
      'http://0x7f.1/x', // 127.0.0.1 em outra grafia
    ]
    for (const url of blocked) {
      await expect(assertSafeUrl(url, 'url'), url).rejects.toThrow('url: endereço não permitido')
    }
  })

  it('aceita IP literal público, v4 e v6', async () => {
    await expect(assertSafeUrl('http://200.155.10.20:8088/rest', 'url')).resolves.toBeUndefined()
    await expect(
      assertSafeUrl('http://[2001:4860:4860::8888]/rest', 'url')
    ).resolves.toBeUndefined()
  })

  it('nome que resolve só para privados é recusado, sem citar o IP', async () => {
    const result = assertSafeUrl('https://interno.cliente.com.br/rest', 'apiPord')
    await expect(result).rejects.toThrow('apiPord: hostname resolve para endereço privado')
    await expect(
      assertSafeUrl('https://interno.cliente.com.br/rest', 'apiPord')
    ).rejects.not.toThrow('10.0.0.5')
  })

  it('nome que resolve para um público e um privado passa', async () => {
    await expect(
      assertSafeUrl('https://misto.cliente.com.br/rest', 'apiPord')
    ).resolves.toBeUndefined()
  })

  it('DNS que falha recusa (antes deixava passar)', async () => {
    await expect(assertSafeUrl('https://sumiu.cliente.com.br/rest', 'apiPord')).rejects.toThrow(
      'apiPord: não foi possível resolver o endereço'
    )
  })
})

describe('safeLookup', () => {
  function run(hostname: string, all: boolean) {
    return new Promise<{ err: NodeJS.ErrnoException | null; address: unknown; family?: number }>(
      (resolve) => {
        safeLookup(hostname, { all }, (err, address, family) => resolve({ err, address, family }))
      }
    )
  }

  it('com all: true devolve só os públicos', async () => {
    const r = await run('dual.cliente.com.br', true)
    expect(r.err).toBeNull()
    expect(r.address).toEqual([PUBLIC_V6, PUBLIC])
  })

  it('com all: false devolve o primeiro público', async () => {
    const r = await run('misto.cliente.com.br', false)
    expect(r.err).toBeNull()
    expect(r.address).toBe(PUBLIC.address)
    expect(r.family).toBe(4)
  })

  it('nome só com privados vira erro EADDRNOTALLOWED', async () => {
    const r = await run('interno.cliente.com.br', true)
    expect(r.err?.code).toBe('EADDRNOTALLOWED')
    expect(r.err?.message).not.toContain('10.0.0.5')
  })

  it('erro do DNS passa adiante', async () => {
    const r = await run('sumiu.cliente.com.br', false)
    expect(r.err?.code).toBe('ENOTFOUND')
  })
})

describe('safeLookup na conexão de verdade (sem rede)', () => {
  // Prova que o axios 1.15 chama o lookup recebido: o nome resolve só para
  // privado, e o erro que volta é o do safeLookup — a conexão nem é tentada
  it('o axios usa o lookup e recusa antes de conectar', async () => {
    const { default: axios } = await vi.importActual<typeof import('axios')>('axios')
    await expect(
      axios.post('http://interno.cliente.com.br/rest/token', 'x', {
        lookup: safeLookup,
        maxRedirects: 0,
        proxy: false,
        timeout: 2000,
      })
    ).rejects.toMatchObject({ code: 'EADDRNOTALLOWED' })
  })

  it('o http nativo usa o lookup e recusa antes de conectar', async () => {
    const http = await vi.importActual<typeof import('node:http')>('node:http')
    const err = await new Promise<NodeJS.ErrnoException>((resolve) => {
      const req = http.request({
        method: 'POST',
        hostname: 'interno.cliente.com.br',
        port: 80,
        path: '/rest',
        lookup: safeLookup,
      })
      req.on('error', resolve)
      req.end()
    })
    expect(err.code).toBe('EADDRNOTALLOWED')
  })
})
