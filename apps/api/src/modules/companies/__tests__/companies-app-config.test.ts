// Opções do app por empresa (plano 049): o padrão é o comportamento de antes,
// o PATCH grava o merge (nunca apaga chave que não mandou) e o vendedor lê a
// config da própria empresa por /me/app-config.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'
import { DEFAULT_APP_CONFIG, resolveAppConfig } from '@addere/types'
import { mergeAppConfig } from '../app-config.service'

const COMPANY_A = '11111111-1111-4111-8111-111111111111'
const COMPANY_B = '22222222-2222-4222-8222-222222222222'

let app: FastifyInstance
let tokens: Record<string, string>

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  tokens = {
    super: app.jwt.sign({ sub: 'super-1', email: 's@a.com', role: 'SUPERADMIN' }),
    adminA: app.jwt.sign({ sub: 'admin-a', email: 'a@a.com', role: 'ADMIN', companyId: COMPANY_A }),
    salesA: app.jwt.sign({
      sub: 'sales-a',
      email: 'v@a.com',
      role: 'SALESPERSON',
      companyId: COMPANY_A,
    }),
  }
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  prismaMock.user.findUnique.mockResolvedValue({ active: true })
  prismaMock.userPermission.findMany.mockResolvedValue([])
})

const auth = (who: keyof typeof tokens) => ({ authorization: `Bearer ${tokens[who]}` })

describe('resolveAppConfig', () => {
  it('nulo, lixo ou objeto vazio valem o padrão', () => {
    for (const raw of [null, undefined, 'x', 42, [], {}, { pickers: 'SEARCH' }]) {
      expect(resolveAppConfig(raw)).toEqual(DEFAULT_APP_CONFIG)
    }
  })

  it('lê valor por valor: o inválido vira padrão sem derrubar o válido', () => {
    expect(resolveAppConfig({ pickers: { paymentTerms: 'SEARCH', carrier: 'GRID' } })).toEqual({
      ...DEFAULT_APP_CONFIG,
      pickers: { paymentTerms: 'SEARCH', carrier: 'LIST' },
    })
  })
})

describe('resolveAppConfig — lastPrice (plano 050)', () => {
  it('ausente vale desligado com 365 dias', () => {
    expect(resolveAppConfig({}).lastPrice).toEqual({ enabled: false, maxAgeDays: 365 })
  })

  it('parcial: o que veio vale, o resto é padrão', () => {
    expect(resolveAppConfig({ lastPrice: { enabled: true } }).lastPrice).toEqual({
      enabled: true,
      maxAgeDays: 365,
    })
    expect(resolveAppConfig({ lastPrice: { maxAgeDays: 90 } }).lastPrice).toEqual({
      enabled: false,
      maxAgeDays: 90,
    })
  })

  it('inválido vira padrão: só true liga, janela fora de 30 a 730 vira 365', () => {
    for (const enabled of ['true', 1, null]) {
      expect(resolveAppConfig({ lastPrice: { enabled } }).lastPrice.enabled).toBe(false)
    }
    for (const maxAgeDays of [29, 731, 90.5, '90', null]) {
      expect(resolveAppConfig({ lastPrice: { maxAgeDays } }).lastPrice.maxAgeDays).toBe(365)
    }
    expect(resolveAppConfig({ lastPrice: { maxAgeDays: 30 } }).lastPrice.maxAgeDays).toBe(30)
    expect(resolveAppConfig({ lastPrice: { maxAgeDays: 730 } }).lastPrice.maxAgeDays).toBe(730)
  })
})

describe('mergeAppConfig', () => {
  it('mescla objetos chave a chave e preserva chave desconhecida', () => {
    const stored = { pickers: { paymentTerms: 'SEARCH' }, futuro: { a: 1 } }
    expect(mergeAppConfig(stored, { pickers: { carrier: 'SEARCH' } })).toEqual({
      pickers: { paymentTerms: 'SEARCH', carrier: 'SEARCH' },
      futuro: { a: 1 },
    })
  })

  it('banco vazio ou inválido começa de um objeto vazio', () => {
    expect(mergeAppConfig(null, { pickers: { carrier: 'LIST' } })).toEqual({
      pickers: { carrier: 'LIST' },
    })
    expect(mergeAppConfig([1, 2], {})).toEqual({})
  })
})

describe('GET /companies/:id/app-config', () => {
  it('sem nada gravado devolve o padrão', async () => {
    prismaMock.company.findUnique.mockResolvedValue({ appConfig: null })
    const res = await app.inject({
      method: 'GET',
      url: `/companies/${COMPANY_A}/app-config`,
      headers: auth('adminA'),
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(DEFAULT_APP_CONFIG)
  })

  it('ADMIN de outra empresa recebe 403 sem ler o banco', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/companies/${COMPANY_B}/app-config`,
      headers: auth('adminA'),
    })
    expect(res.statusCode).toBe(403)
    expect(prismaMock.company.findUnique).not.toHaveBeenCalled()
  })
})

describe('PATCH /companies/:id/app-config', () => {
  const patch = (body: unknown, who: keyof typeof tokens = 'adminA', id = COMPANY_A) =>
    app.inject({
      method: 'PATCH',
      url: `/companies/${id}/app-config`,
      headers: auth(who),
      payload: body as Record<string, unknown>,
    })

  it('grava só o campo enviado e preserva o resto, inclusive chave desconhecida', async () => {
    prismaMock.company.findUnique.mockResolvedValue({
      appConfig: { pickers: { carrier: 'SEARCH' }, lastPrice: { enabled: true } },
    })
    const res = await patch({ pickers: { paymentTerms: 'SEARCH' } })
    expect(res.statusCode).toBe(200)
    expect(prismaMock.company.update).toHaveBeenCalledWith({
      where: { id: COMPANY_A },
      data: {
        appConfig: {
          pickers: { carrier: 'SEARCH', paymentTerms: 'SEARCH' },
          lastPrice: { enabled: true },
        },
      },
    })
    expect(res.json().pickers).toEqual({ paymentTerms: 'SEARCH', carrier: 'SEARCH' })
  })

  it('PATCH de lastPrice preserva os seletores', async () => {
    prismaMock.company.findUnique.mockResolvedValue({
      appConfig: { pickers: { paymentTerms: 'SEARCH', carrier: 'LIST' } },
    })
    const res = await patch({ lastPrice: { enabled: true, maxAgeDays: 180 } })
    expect(res.statusCode).toBe(200)
    expect(prismaMock.company.update).toHaveBeenCalledWith({
      where: { id: COMPANY_A },
      data: {
        appConfig: {
          pickers: { paymentTerms: 'SEARCH', carrier: 'LIST' },
          lastPrice: { enabled: true, maxAgeDays: 180 },
        },
      },
    })
    expect(res.json().lastPrice).toEqual({ enabled: true, maxAgeDays: 180 })
  })

  it('janela fora de 30 a 730 dias, ou chave a mais em lastPrice, é 400', async () => {
    for (const body of [
      { lastPrice: { maxAgeDays: 10 } },
      { lastPrice: { maxAgeDays: 1000 } },
      { lastPrice: { enabled: true, prefill: true } },
    ]) {
      const res = await patch(body)
      expect(res.statusCode).toBe(400)
    }
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })

  it('valor fora do enum é 400, sem gravar', async () => {
    const res = await patch({ pickers: { paymentTerms: 'GRID' } })
    expect(res.statusCode).toBe(400)
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })

  it('chave a mais é 400, sem gravar', async () => {
    const res = await patch({ pickers: { paymentTerms: 'LIST' }, tema: 'escuro' })
    expect(res.statusCode).toBe(400)
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })

  it('ADMIN de outra empresa recebe 403, sem gravar', async () => {
    const res = await patch({ pickers: { carrier: 'SEARCH' } }, 'adminA', COMPANY_B)
    expect(res.statusCode).toBe(403)
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })

  it('vendedor não grava a config da empresa', async () => {
    const res = await patch({ pickers: { carrier: 'SEARCH' } }, 'salesA')
    expect(res.statusCode).toBe(403)
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })
})

describe('GET /companies/me/app-config — o contrato que o app consome', () => {
  it('o vendedor lê a config da própria empresa (a rota estática vence /:id)', async () => {
    prismaMock.company.findUnique.mockResolvedValue({
      appConfig: { pickers: { paymentTerms: 'SEARCH' } },
    })
    const res = await app.inject({
      method: 'GET',
      url: '/companies/me/app-config',
      headers: auth('salesA'),
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().pickers).toEqual({ paymentTerms: 'SEARCH', carrier: 'LIST' })
    expect(prismaMock.company.findUnique).toHaveBeenCalledWith({
      where: { id: COMPANY_A },
      select: { appConfig: true },
    })
  })

  it('SUPERADMIN sem empresa recebe o padrão', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/companies/me/app-config',
      headers: auth('super'),
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(DEFAULT_APP_CONFIG)
    expect(prismaMock.company.findUnique).not.toHaveBeenCalled()
  })
})

describe('GET /companies/:id/app-config/last-price-status (plano 050)', () => {
  const SQL_WITH = 'SELECT D2_DOC AS pedido, D2_VALBRUT AS valor, D2_PRCVEN AS preco_unit FROM SD2'
  const SQL_WITHOUT = 'SELECT D2_DOC AS pedido, D2_VALBRUT AS valor FROM SD2'

  function setup({
    intelligenceEnabled = true,
    sql = SQL_WITH as string | null,
    notes = 120,
    hidden = [] as string[],
  } = {}) {
    prismaMock.company.findUnique.mockResolvedValue({
      intelligenceEnabled,
      fieldConfig: { hidden },
    })
    prismaMock.intelQuery.findFirst.mockResolvedValue(sql === null ? null : { sql })
    prismaMock.salesItem.count.mockResolvedValue(notes)
  }

  const get = (who: keyof typeof tokens, company = COMPANY_A) =>
    app.inject({
      method: 'GET',
      url: `/companies/${company}/app-config/last-price-status`,
      headers: auth(who),
    })

  it('tudo pronto: nenhum aviso a mostrar', async () => {
    setup()
    const res = await get('adminA')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      intelligenceEnabled: true,
      salesPublished: true,
      salesHasUnitPrice: true,
      notesWithPrice: 120,
      documentKind: 'invoice',
      priceHidden: false,
    })
    // A consulta é a SALES publicada mais nova; as notas, as que têm preço unitário
    const queryArgs = prismaMock.intelQuery.findFirst.mock.calls[0][0]
    expect(queryArgs.where).toEqual({ companyId: COMPANY_A, name: 'SALES', published: true })
    expect(queryArgs.orderBy).toEqual({ version: 'desc' })
    expect(prismaMock.salesItem.count.mock.calls[0][0].where).toMatchObject({
      companyId: COMPANY_A,
      unitPrice: { not: null },
    })
  })

  it('Inteligência desligada', async () => {
    setup({ intelligenceEnabled: false })
    expect((await get('adminA')).json().intelligenceEnabled).toBe(false)
  })

  it('consulta de vendas sem preco_unit, ou não publicada', async () => {
    setup({ sql: SQL_WITHOUT })
    expect((await get('adminA')).json()).toMatchObject({
      salesPublished: true,
      salesHasUnitPrice: false,
    })
    setup({ sql: null })
    expect((await get('adminA')).json()).toMatchObject({
      salesPublished: false,
      salesHasUnitPrice: false,
    })
  })

  it('a origem do preço: pedido com C6_PRCVEN; sem consulta publicada, null', async () => {
    setup({ sql: 'SELECT C5_NUM AS pedido, C6_PRCVEN AS preco_unit FROM SC6020' })
    expect((await get('adminA')).json().documentKind).toBe('order')
    setup({ sql: null })
    expect((await get('adminA')).json().documentKind).toBeNull()
  })

  it('com a coluna, mas nenhuma nota carregada com o preço ainda', async () => {
    setup({ notes: 0 })
    expect((await get('adminA')).json()).toMatchObject({
      salesHasUnitPrice: true,
      notesWithPrice: 0,
    })
  })

  it('preço unitário oculto na aba Campos', async () => {
    setup({ hidden: ['orderItem.unitPrice'] })
    expect((await get('adminA')).json().priceHidden).toBe(true)
  })

  it('empresa inexistente é 404', async () => {
    const res = await get('super')
    expect(res.statusCode).toBe(404)
  })

  it('ADMIN de outra empresa recebe 403 sem ler o banco', async () => {
    setup()
    const res = await get('adminA', COMPANY_B)
    expect(res.statusCode).toBe(403)
    expect(prismaMock.salesItem.count).not.toHaveBeenCalled()
  })

  it('vendedor não lê o diagnóstico', async () => {
    setup()
    expect((await get('salesA')).statusCode).toBe(403)
  })
})
