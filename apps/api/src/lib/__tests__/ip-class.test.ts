import { describe, it, expect } from 'vitest'
import { classifyIp } from '../ip-class'

describe('classifyIp — IPv4', () => {
  it('classifica cada faixa reservada', () => {
    expect(classifyIp('0.0.0.0')).toBe('unspecified')
    expect(classifyIp('0.1.2.3')).toBe('unspecified')
    expect(classifyIp('10.0.0.1')).toBe('private')
    expect(classifyIp('172.16.0.1')).toBe('private')
    expect(classifyIp('172.31.255.255')).toBe('private')
    expect(classifyIp('192.168.1.1')).toBe('private')
    expect(classifyIp('127.0.0.1')).toBe('loopback')
    expect(classifyIp('127.255.0.9')).toBe('loopback')
    expect(classifyIp('169.254.169.254')).toBe('link-local')
    expect(classifyIp('100.64.0.1')).toBe('cgnat')
    expect(classifyIp('100.127.255.255')).toBe('cgnat')
    expect(classifyIp('224.0.0.1')).toBe('multicast')
    expect(classifyIp('240.0.0.1')).toBe('reserved')
    expect(classifyIp('255.255.255.255')).toBe('reserved')
  })

  it('o resto é público, inclusive vizinhos das faixas', () => {
    expect(classifyIp('8.8.8.8')).toBe('public')
    expect(classifyIp('172.32.0.1')).toBe('public')
    expect(classifyIp('100.128.0.1')).toBe('public')
    expect(classifyIp('1.0.0.0')).toBe('public')
  })
})

describe('classifyIp — IPv6', () => {
  it('classifica cada faixa reservada', () => {
    expect(classifyIp('::')).toBe('unspecified')
    expect(classifyIp('::1')).toBe('loopback')
    expect(classifyIp('fe80::1')).toBe('link-local')
    expect(classifyIp('febf::1')).toBe('link-local')
    expect(classifyIp('fc00::1')).toBe('unique-local')
    expect(classifyIp('fd12:3456::1')).toBe('unique-local')
    expect(classifyIp('ff02::1')).toBe('multicast')
  })

  it('o resto é público', () => {
    expect(classifyIp('2001:4860:4860::8888')).toBe('public')
    expect(classifyIp('fec0::1')).toBe('public')
  })

  it('remove colchetes', () => {
    expect(classifyIp('[::1]')).toBe('loopback')
    expect(classifyIp('[fd00::1]')).toBe('unique-local')
  })

  it('classifica o IPv4 mapeado em IPv6 pelo IPv4 de dentro, em qualquer grafia', () => {
    expect(classifyIp('::ffff:192.168.0.1')).toBe('private')
    expect(classifyIp('::ffff:10.0.0.1')).toBe('private')
    expect(classifyIp('[::ffff:127.0.0.1]')).toBe('loopback')
    expect(classifyIp('::ffff:7f00:1')).toBe('loopback') // como o URL do Node serializa
    expect(classifyIp('0:0:0:0:0:ffff:a9fe:a9fe')).toBe('link-local')
    expect(classifyIp('::FFFF:8.8.8.8')).toBe('public')
  })

  it('ignora a zona do endereço link-local', () => {
    expect(classifyIp('fe80::1%eth0')).toBe('link-local')
  })
})

describe('classifyIp — entrada inválida', () => {
  it('lança para o que não é IP', () => {
    expect(() => classifyIp('erp.cliente.com')).toThrow('IP inválido')
    expect(() => classifyIp('')).toThrow('IP inválido')
    expect(() => classifyIp('256.1.1.1')).toThrow('IP inválido')
    expect(() => classifyIp('[10.0.0.1')).toThrow('IP inválido')
  })
})
