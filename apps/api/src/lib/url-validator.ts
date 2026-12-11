// Valida URLs de endpoints Protheus para evitar SSRF (Server-Side Request Forgery).
// As URLs são gravadas pelo ADMIN do cliente e o servidor faz POST nelas: só
// endereço público passa. As faixas vêm do classifyIp (fonte única, plano 019),
// o DNS é consultado por inteiro e a falha recusa, e a conexão usa o
// safeLookup, presa aos endereços públicos validados — sem rebinding entre a
// validação e o connect (plano 035).
//
// As mensagens nunca trazem o endereço nem o IP: o log de chamadas já tem o
// endpointKey, e o texto aparece na tela de teste do painel.

import {
  lookup as dnsLookup,
  promises as dnsPromises,
  type LookupAddress,
  type LookupAllOptions,
  type LookupOptions,
} from 'node:dns'
import { isIP } from 'node:net'
import { classifyIp } from './ip-class'

// Nomes que resolvem para a própria máquina ou para o serviço de metadados da
// nuvem, qualquer que seja o DNS
const BLOCKED_NAMES = new Set(['localhost', 'metadata.internal', 'metadata.google.internal'])

function isBlockedName(host: string): boolean {
  const name = host.replace(/\.$/, '') // "localhost." é o mesmo nome
  return BLOCKED_NAMES.has(name) || name.endsWith('.localhost')
}

function isPublicIp(ip: string): boolean {
  try {
    return classifyIp(ip) === 'public'
  } catch {
    return false
  }
}

/**
 * Lança erro se a URL não for HTTP/HTTPS ou não tiver nenhum endereço público.
 * IP literal é classificado direto; nome é resolvido por inteiro (todos os
 * registros) e DNS que falha recusa. Chame antes de qualquer chamada com URL
 * vinda do banco — e conecte com o safeLookup.
 */
export async function assertSafeUrl(url: string, field: string): Promise<void> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`${field}: URL inválida`)
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${field}: protocolo não permitido (use http ou https)`)
  }

  // O URL do Node devolve o IPv6 entre colchetes: sem tirá-los, nenhuma faixa casa
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')

  if (isBlockedName(host)) throw new Error(`${field}: endereço não permitido`)

  if (isIP(host) !== 0) {
    if (!isPublicIp(host)) throw new Error(`${field}: endereço não permitido`)
    return
  }

  let addresses: LookupAddress[]
  try {
    addresses = await dnsPromises.lookup(host, { all: true })
  } catch {
    throw new Error(`${field}: não foi possível resolver o endereço`)
  }
  // Basta um público: a conexão usa só os públicos (safeLookup)
  if (!addresses.some((a) => isPublicIp(a.address))) {
    throw new Error(`${field}: hostname resolve para endereço privado/reservado`)
  }
}

/**
 * Endereço entregue à conexão. A família estreita (4 | 6) serve aos dois
 * consumidores: o `lookup` do http/https do Node e o do axios.
 */
export interface SafeAddress {
  address: string
  family: 4 | 6
}

// Resolve e entrega só endereços públicos: a conexão fica presa ao que foi
// validado (sem rebinding entre a validação e o connect) — plano 035
export function safeLookup(
  hostname: string,
  options: LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | SafeAddress[],
    family?: 4 | 6
  ) => void
): void {
  const allOptions: LookupAllOptions = { ...options, all: true }
  dnsLookup(hostname, allOptions, (err, addresses) => {
    if (err) return callback(err, '')
    const allowed = addresses
      .filter((a) => isPublicIp(a.address))
      .map((a): SafeAddress => ({ address: a.address, family: a.family === 6 ? 6 : 4 }))
    if (allowed.length === 0) {
      const blocked: NodeJS.ErrnoException = new Error(
        'endereço não permitido (resolve só para endereço privado/reservado)'
      )
      blocked.code = 'EADDRNOTALLOWED'
      return callback(blocked, '')
    }
    // O Node 20+ com autoSelectFamily pede a lista (all: true); sem ela, o primeiro
    if (options?.all) return callback(null, allowed)
    callback(null, allowed[0].address, allowed[0].family)
  })
}
