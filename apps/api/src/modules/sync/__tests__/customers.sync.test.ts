// Sync REST de clientes: bloqueio (A1_MSBLQL='1') fica só em msblql — o
// cliente bloqueado continua ativo (visível como Bloqueado, plano 010).
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../test-utils/prisma-mock')).mockDb())

// A paginação real chama o Protheus; aqui ela só aplica o mapRecord às linhas
const rawRows: Record<string, unknown>[] = []
const bodyExtra: Record<string, unknown> = {}
// A paginação parou no teto com a fonte ainda mandando registros (plano 027)
const cut = { truncated: false }
vi.mock('../paginated-fetch', () => ({
  fetchPaginated: async (opts: {
    bodyExtra: Record<string, unknown>
    mapRecord: (raw: Record<string, unknown>) => unknown
  }) => {
    Object.assign(bodyExtra, opts.bodyExtra)
    const records = rawRows.map(opts.mapRecord).filter((r) => r !== null)
    return {
      records,
      totalRecords: records.length,
      totalFetched: records.length,
      truncated: cut.truncated,
    }
  },
}))
vi.mock('../protheus-logger', () => ({ logProtheusCall: async () => undefined }))
vi.mock('../utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils')>()),
  getCredentials: () => ({}),
}))

import { prismaMock, resetPrismaMock } from '../../../test-utils/prisma-mock'
import { syncCustomers } from '../customers.sync'

beforeEach(() => {
  resetPrismaMock()
  rawRows.length = 0
  cut.truncated = false
  for (const key of Object.keys(bodyExtra)) delete bodyExtra[key]
  prismaMock.company.findUniqueOrThrow.mockResolvedValue({
    id: 'c1',
    apiCliente: 'https://erp.example.com/clientes',
    syncSchedule: null,
  })
})

function upsertArgsFor(code: string) {
  const call = prismaMock.customer.upsert.mock.calls.find(
    ([args]: [{ where: { companyId_loja_protheusCode: { protheusCode: string } } }]) =>
      args.where.companyId_loja_protheusCode.protheusCode === code
  )
  return call?.[0]
}

describe('syncCustomers', () => {
  it('cliente com A1_MSBLQL=1 sincroniza com active=true e msblql=1', async () => {
    rawRows.push(
      { A1_COD: '000001', A1_LOJA: '01', A1_NOME: 'BLOQUEADO LTDA', A1_MSBLQL: '1' },
      { A1_COD: '000002', A1_LOJA: '01', A1_NOME: 'LIBERADO LTDA', A1_MSBLQL: '2' }
    )

    const result = await syncCustomers('c1')

    expect(result.synced).toBe(2)
    const blocked = upsertArgsFor('000001')
    expect(blocked.create).toMatchObject({ msblql: '1', active: true })
    expect(blocked.update).toMatchObject({ msblql: '1', active: true })
    const released = upsertArgsFor('000002')
    expect(released.update).toMatchObject({ msblql: '2', active: true })
  })

  it('agenda antiga sem a chave customers usa INTERV 0', async () => {
    prismaMock.company.findUniqueOrThrow.mockResolvedValue({
      id: 'c1',
      apiCliente: 'https://erp.example.com/clientes',
      syncSchedule: { products: { interv: 30, scheduleMin: 0, auto: false } },
    })
    await syncCustomers('c1')
    expect(bodyExtra.INTERV).toBe(0)
  })

  it('carga cortada no teto não grava nada (plano 027)', async () => {
    cut.truncated = true
    rawRows.push({ A1_COD: '000001', A1_LOJA: '01', A1_NOME: 'CLIENTE LTDA' })

    await expect(syncCustomers('c1')).rejects.toThrow('A apiCliente passou de 1 registros')
    expect(prismaMock.customer.upsert).not.toHaveBeenCalled()
  })
})

describe('syncCustomers — INTERV (plano 029)', () => {
  beforeEach(() => {
    prismaMock.company.findUniqueOrThrow.mockResolvedValue({
      id: 'c1',
      apiCliente: 'https://erp.example.com/clientes',
      syncSchedule: {
        products: { interv: 0, scheduleMin: 0, auto: false },
        customers: { interv: 30, scheduleMin: 30, auto: true },
      },
    })
  })

  it('full (o botão do painel) é a carga completa e ignora a agenda', async () => {
    await syncCustomers('c1', 'syncCustomers', { full: true })
    expect(bodyExtra.INTERV).toBe(0)
  })

  it('sem opts vale o INTERV da agenda', async () => {
    await syncCustomers('c1')
    expect(bodyExtra.INTERV).toBe(30)
  })

  it('o INTERV calculado pelo auto-sync vence o da agenda', async () => {
    await syncCustomers('c1', 'autoSyncCustomers', { interv: 47 })
    expect(bodyExtra.INTERV).toBe(47)
  })
})
