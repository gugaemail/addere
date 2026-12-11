// Classificador de IP: a fonte única de "este endereço é interno?" (plano 019).
// Usado pela pré-checagem de impacto por empresa e pelo anti-SSRF do
// url-validator (plano 035). Faixa nova entra aqui, com teste, e vale para os
// dois ao mesmo tempo.

import { BlockList, isIP } from 'node:net'

export type IpClass =
  | 'public'
  | 'private'
  | 'loopback'
  | 'link-local'
  | 'cgnat'
  | 'unspecified'
  | 'unique-local'
  | 'multicast'
  | 'reserved'

type Family = 'ipv4' | 'ipv6'

function blockList(family: Family, subnets: Array<[string, number]>): BlockList {
  const list = new BlockList()
  for (const [network, prefix] of subnets) list.addSubnet(network, prefix, family)
  return list
}

// As faixas não se sobrepõem, então a ordem da tabela não muda o resultado
const IPV4_RANGES: Array<[Exclude<IpClass, 'public'>, BlockList]> = [
  ['unspecified', blockList('ipv4', [['0.0.0.0', 8]])],
  [
    'private',
    blockList('ipv4', [
      ['10.0.0.0', 8],
      ['172.16.0.0', 12],
      ['192.168.0.0', 16],
    ]),
  ],
  ['loopback', blockList('ipv4', [['127.0.0.0', 8]])],
  ['link-local', blockList('ipv4', [['169.254.0.0', 16]])],
  ['cgnat', blockList('ipv4', [['100.64.0.0', 10]])],
  ['multicast', blockList('ipv4', [['224.0.0.0', 4]])],
  ['reserved', blockList('ipv4', [['240.0.0.0', 4]])],
]

const IPV6_RANGES: Array<[Exclude<IpClass, 'public'>, BlockList]> = [
  ['unspecified', blockList('ipv6', [['::', 128]])],
  ['loopback', blockList('ipv6', [['::1', 128]])],
  ['link-local', blockList('ipv6', [['fe80::', 10]])],
  ['unique-local', blockList('ipv6', [['fc00::', 7]])],
  ['multicast', blockList('ipv6', [['ff00::', 8]])],
]

// IPv4 mapeado em IPv6 na forma canônica do WHATWG URL: ::ffff:7f00:1
const MAPPED_IPV4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/

/**
 * Tira colchetes e zona (`%eth0`) e põe o IPv6 na forma canônica, para que
 * toda grafia do mesmo endereço caia na mesma faixa. IPv4 mapeado em IPv6
 * (`::ffff:10.0.0.1`, `::ffff:a00:1`, `0:0:0:0:0:ffff:…`) vira o IPv4 de dentro.
 */
function normalize(raw: string): { ip: string; family: Family } {
  let s = raw.trim()
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1)
  const zone = s.indexOf('%')
  if (zone !== -1) s = s.slice(0, zone)

  const version = isIP(s)
  if (version === 4) return { ip: s, family: 'ipv4' }
  if (version !== 6) throw new Error('IP inválido')

  // O parser de URL serializa o IPv6 comprimido e em minúsculas
  const canonical = new URL(`http://[${s}]`).hostname.slice(1, -1)
  const mapped = MAPPED_IPV4.exec(canonical)
  if (mapped) {
    const hi = parseInt(mapped[1], 16)
    const lo = parseInt(mapped[2], 16)
    return { ip: `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, family: 'ipv4' }
  }
  return { ip: canonical, family: 'ipv6' }
}

/** Classe do IP (v4 ou v6, com ou sem colchetes). Lança `IP inválido` se não for IP. */
export function classifyIp(ip: string): IpClass {
  const { ip: normalized, family } = normalize(ip)
  const ranges = family === 'ipv4' ? IPV4_RANGES : IPV6_RANGES
  for (const [cls, list] of ranges) {
    if (list.check(normalized, family)) return cls
  }
  return 'public'
}
