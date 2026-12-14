import { describe, it, expect } from 'vitest'
import { buildCsp } from '../csp'

const API_URL = 'https://api.addere.test'

function directives(csp: string): Map<string, string> {
  return new Map(
    csp.split('; ').map((d) => {
      const [name, ...values] = d.split(' ')
      return [name, values.join(' ')] as [string, string]
    })
  )
}

describe('buildCsp (plano 044)', () => {
  it('script-src leva o nonce e strict-dynamic, sem unsafe-inline', () => {
    const scriptSrc = directives(buildCsp('abc123', { isDev: false, apiUrl: API_URL })).get(
      'script-src'
    )

    expect(scriptSrc).toContain("'nonce-abc123'")
    expect(scriptSrc).toContain("'strict-dynamic'")
    expect(scriptSrc).toContain('https://*.sentry.io')
    expect(scriptSrc).not.toContain("'unsafe-inline'")
  })

  it("'unsafe-eval' só em desenvolvimento", () => {
    const prod = directives(buildCsp('n', { isDev: false, apiUrl: API_URL })).get('script-src')
    const dev = directives(buildCsp('n', { isDev: true, apiUrl: API_URL })).get('script-src')

    expect(prod).not.toContain("'unsafe-eval'")
    expect(dev).toContain("'unsafe-eval'")
  })

  it('as outras diretivas ficam iguais às do next.config.mjs de antes', () => {
    const csp = directives(buildCsp('n', { isDev: false, apiUrl: API_URL }))

    expect(csp.get('default-src')).toBe("'self'")
    expect(csp.get('style-src')).toBe("'self' 'unsafe-inline'")
    expect(csp.get('worker-src')).toBe("'self' blob:")
    expect(csp.get('img-src')).toBe("'self' data: https:")
    expect(csp.get('connect-src')).toBe(`'self' ${API_URL} https://*.sentry.io`)
    expect(csp.get('frame-ancestors')).toBe("'none'")
    expect([...csp.keys()]).toEqual([
      'default-src',
      'script-src',
      'style-src',
      'worker-src',
      'img-src',
      'connect-src',
      'frame-ancestors',
    ])
  })
})
