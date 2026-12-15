// Último preço faturado por cliente e produto (plano 050): desligado não lê
// nota, o recorte da carteira vale (fora dela é 404), a nota mais recente de
// cada produto vence e só produto ativo do catálogo aparece.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { buildApp } from '../../../app'

const COMPANY = '11111111-1111-4111-8111-111111111111'

const CUSTOMERS: Record<
  string,
  { vendorCode: string; protheusCode: string | null; loja: string | null }
> = {
  'cust-own': { vendorCode: '000001', protheusCode: 'C00010', loja: '02' },
  'cust-noloja': { vendorCode: '000001', protheusCode: 'C00020', loja: null },
  'cust-other': { vendorCode: '000002', protheusCode: 'C00030', loja: '01' },
}

const ENABLED = { lastPrice: { enabled: true, maxAgeDays: 365 } }

let app: FastifyInstance
let token: string

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  token = app.jwt.sign({
    sub: 'sales-1',
    email: 'v1@a.com',
    role: 'SALESPERSON',
    companyId: COMPANY,
  })
})

afterAll(async () => {
  await app.close()
})

function vendorMatches(filter: unknown, code: string): boolean {
  if (filter === undefined) return true
  if (typeof filter === 'string') return filter === code
  return (filter as { in: string[] }).in.includes(code)
}

function sale(
  productCode: string,
  unitPrice: number | null,
  date: string,
  orderRef: string,
  quantity = 10
) {
  return { productCode, unitPrice, quantity, date: new Date(`${date}T00:00:00.000Z`), orderRef }
}

function setCompany(appConfig: unknown, fieldConfig: unknown = null) {
  prismaMock.company.findUnique.mockResolvedValue({ appConfig, fieldConfig })
}

beforeEach(() => {
  resetPrismaMock()
  prismaMock.user.findUnique.mockResolvedValue({ active: true, idVendProt: '000001' })
  prismaMock.userPermission.findMany.mockResolvedValue([])
  prismaMock.customer.findFirst.mockImplementation(
    async (args: { where: { id: string; companyId: string; vendorCode?: unknown } }) => {
      const customer = CUSTOMERS[args.where.id]
      if (!customer || args.where.companyId !== COMPANY) return null
      if (!vendorMatches(args.where.vendorCode, customer.vendorCode)) return null
      return { protheusCode: customer.protheusCode, loja: customer.loja }
    }
  )
  prismaMock.product.findMany.mockImplementation(
    async (args: { where: { protheusCode: { in: string[] } } }) =>
      args.where.protheusCode.in
        .filter((code) => code !== 'P-INATIVO')
        .map((code) => ({ id: `prod-${code}`, protheusCode: code }))
  )
})

function get(customerId: string) {
  return app.inject({
    method: 'GET',
    url: `/customers/${customerId}/last-prices`,
    headers: { authorization: `Bearer ${token}` },
  })
}

describe('GET /customers/:id/last-prices', () => {
  it('função desligada: enabled false e nenhuma leitura de nota', async () => {
    setCompany(null)
    const res = await get('cust-own')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ enabled: false, items: [] })
    expect(prismaMock.salesItem.findMany).not.toHaveBeenCalled()
  })

  it('preço unitário oculto no app: enabled false e nenhuma leitura de nota', async () => {
    setCompany(ENABLED, { hidden: ['orderItem.unitPrice'] })
    const res = await get('cust-own')
    expect(res.json()).toEqual({ enabled: false, items: [] })
    expect(prismaMock.salesItem.findMany).not.toHaveBeenCalled()
  })

  it('cliente de outra carteira: 404', async () => {
    setCompany(ENABLED)
    const res = await get('cust-other')
    expect(res.statusCode).toBe(404)
    expect(prismaMock.salesItem.findMany).not.toHaveBeenCalled()
  })

  it('fica com a nota mais recente de cada produto, na ordem fixa do empate', async () => {
    setCompany(ENABLED)
    prismaMock.intelQuery.findFirst.mockResolvedValue({
      sql: 'SELECT D2_DOC AS pedido, D2_PRCVEN AS preco_unit FROM SD2010',
    })
    // O banco devolve já ordenado: a primeira linha de cada produto vence
    prismaMock.salesItem.findMany.mockResolvedValue([
      sale('P1', 12.3, '2026-11-05', '000123-1'),
      sale('P2', 7.5, '2026-11-05', '000122-1'),
      sale('P1', 11.9, '2026-11-05', '000100-1'),
      sale('P1', 10, '2026-09-01', '000050-1'),
    ])
    const res = await get('cust-own')
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.enabled).toBe(true)
    expect(body.items).toEqual([
      {
        productId: 'prod-P1',
        productCode: 'P1',
        unitPrice: 12.3,
        quantity: 10,
        date: '2026-11-05',
        document: '000123-1',
        documentKind: 'invoice',
      },
      {
        productId: 'prod-P2',
        productCode: 'P2',
        unitPrice: 7.5,
        quantity: 10,
        date: '2026-11-05',
        document: '000122-1',
        documentKind: 'invoice',
      },
    ])
    const args = prismaMock.salesItem.findMany.mock.calls[0][0]
    expect(args.orderBy).toEqual([{ date: 'desc' }, { orderRef: 'desc' }, { itemSeq: 'desc' }])
    expect(args.take).toBe(5000)
  })

  it('filtra preço nulo, quantidade zero e a janela da empresa', async () => {
    setCompany({ lastPrice: { enabled: true, maxAgeDays: 90 } })
    prismaMock.salesItem.findMany.mockResolvedValue([
      sale('P1', null, '2026-11-05', '000123-1'),
      sale('P1', 9.9, '2026-11-04', '000120-1', 0),
      sale('P1', 8.8, '2026-11-03', '000110-1'),
    ])
    const res = await get('cust-own')
    expect(res.json().items).toEqual([
      expect.objectContaining({ productCode: 'P1', unitPrice: 8.8, document: '000110-1' }),
    ])
    const { where } = prismaMock.salesItem.findMany.mock.calls[0][0]
    expect(where).toMatchObject({
      companyId: COMPANY,
      customerCode: 'C00010',
      loja: '02',
      unitPrice: { gt: 0 },
      quantity: { gt: 0 },
    })
    // 90 dias antes de hoje em São Paulo, à meia-noite UTC (a data da nota é @db.Date)
    const since = where.date.gte as Date
    expect(since.toISOString().endsWith('T00:00:00.000Z')).toBe(true)
    const days = Math.round((Date.now() - since.getTime()) / 86_400_000)
    expect(days).toBeGreaterThanOrEqual(89)
    expect(days).toBeLessThanOrEqual(91)
  })

  it('cliente sem loja procura a loja 01', async () => {
    setCompany(ENABLED)
    await get('cust-noloja')
    expect(prismaMock.salesItem.findMany.mock.calls[0][0].where).toMatchObject({
      customerCode: 'C00020',
      loja: '01',
    })
  })

  it('produto fora do catálogo ativo não aparece', async () => {
    setCompany(ENABLED)
    prismaMock.salesItem.findMany.mockResolvedValue([
      sale('P-INATIVO', 5, '2026-11-05', '000123-1'),
      sale('P1', 4, '2026-11-05', '000123-2'),
    ])
    const res = await get('cust-own')
    expect(res.json().items.map((i: { productCode: string }) => i.productCode)).toEqual(['P1'])
    expect(prismaMock.product.findMany.mock.calls[0][0].where).toMatchObject({
      companyId: COMPANY,
      active: true,
    })
  })

  it('preço com 4 casas sai arredondado em 2', async () => {
    setCompany(ENABLED)
    prismaMock.salesItem.findMany.mockResolvedValue([sale('P1', 12.3456, '2026-11-05', '000123-1')])
    const res = await get('cust-own')
    expect(res.json().items[0].unitPrice).toBe(12.35)
  })

  it('sem nota nenhuma: enabled true e lista vazia, sem ler o catálogo', async () => {
    setCompany(ENABLED)
    const res = await get('cust-own')
    expect(res.json()).toEqual({ enabled: true, items: [] })
    expect(prismaMock.product.findMany).not.toHaveBeenCalled()
    expect(prismaMock.intelQuery.findFirst).not.toHaveBeenCalled()
  })

  it('consulta de vendas sobre pedidos (C6_PRCVEN): o número é de pedido', async () => {
    setCompany(ENABLED)
    prismaMock.intelQuery.findFirst.mockResolvedValue({
      sql: 'SELECT C5_NUM AS pedido, C6_PRCVEN AS preco_unit FROM SC6020 C6',
    })
    prismaMock.salesItem.findMany.mockResolvedValue([sale('P1', 12.3, '2026-11-05', '021880')])
    const res = await get('cust-own')
    expect(res.json().items[0]).toMatchObject({ document: '021880', documentKind: 'order' })
    expect(prismaMock.intelQuery.findFirst.mock.calls[0][0]).toMatchObject({
      where: { companyId: COMPANY, name: 'SALES', published: true },
      orderBy: { version: 'desc' },
    })
  })

  it('sem consulta publicada que diga a origem: documentKind null', async () => {
    setCompany(ENABLED)
    prismaMock.intelQuery.findFirst.mockResolvedValue(null)
    prismaMock.salesItem.findMany.mockResolvedValue([sale('P1', 12.3, '2026-11-05', '000123-1')])
    const res = await get('cust-own')
    expect(res.json().items[0].documentKind).toBeNull()
  })
})
