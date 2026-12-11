// Testes de integração das rotas admin da Inteligência (E3) — app.inject com
// o prisma mockado (test-utils/prisma-mock) e o adapter SQL sintético (mock).
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

vi.mock('@addere/db', async () => (await import('../../../../test-utils/prisma-mock')).mockDb())

import { prismaMock, resetPrismaMock } from '../../../../test-utils/prisma-mock'
import { buildApp } from '../../../../app'

const COMPANY_A = '11111111-1111-4111-8111-111111111111'
const COMPANY_B = '22222222-2222-4222-8222-222222222222'

const companyRow = {
  id: COMPANY_A,
  name: 'Empresa A',
  apiMetaVend: 'https://erp/meta',
  apiSql: 'https://erp/rest/WSQUERY',
  intelligenceEnabled: false,
  intelligenceConfig: null,
}

// SQL de vendas válido para a guarda + adapter mock (janela via BETWEEN)
const VALID_SALES_SQL = `SELECT D2_DOC AS pedido, D2_ITEM AS item, D2_EMISSAO AS data,
D2_CLIENTE AS cliente_cod, D2_LOJA AS cliente_loja, A1_VEND AS vendedor_cod,
D2_COD AS produto_cod, D2_QUANT AS quantidade, D2_TOTAL AS valor
FROM SD2010 WHERE D_E_L_E_T_ = ' ' AND D2_FILIAL IN ({{FILIAL}})
AND D2_EMISSAO BETWEEN {{DATA_INI}} AND {{DATA_FIM}}`

const fakeQueryRow = (over: Record<string, unknown> = {}) => ({
  id: 'query-1',
  name: 'SALES',
  scope: 'ALL',
  sql: VALID_SALES_SQL,
  definition: null,
  exclusions: null,
  gotchas: null,
  version: 1,
  validatedAt: null,
  validatedBy: null,
  reconciliationPeriod: null,
  reconciliationRefAmount: null,
  reconciliationCalcAmount: null,
  reconciliationDiffPct: null,
  published: false,
  publishedAt: null,
  companyId: COMPANY_A,
  createdAt: new Date('2026-08-20T12:00:00Z'),
  updatedAt: new Date('2026-08-20T12:00:00Z'),
  ...over,
})

// Permissões por usuário (o serviço consulta userPermission.findMany por userId)
const PERMISSIONS_BY_SUB: Record<string, string[]> = {
  'admin-a': ['intel.admin'],
  'manager-a': ['intel.manager'],
  'sales-a': [],
}

let app: FastifyInstance
let tokens: Record<string, string>

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  tokens = {
    'admin-a': app.jwt.sign({ sub: 'admin-a', email: 'a@a.com', role: 'ADMIN', companyId: COMPANY_A }),
    'manager-a': app.jwt.sign({ sub: 'manager-a', email: 'm@a.com', role: 'ADMIN', companyId: COMPANY_A }),
    'sales-a': app.jwt.sign({ sub: 'sales-a', email: 's@a.com', role: 'SALESPERSON', companyId: COMPANY_A }),
  }
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  resetPrismaMock()
  prismaMock.user.findUnique.mockResolvedValue({ active: true })
  prismaMock.userPermission.findMany.mockImplementation(
    async (args: { where: { userId: string } }) =>
      (PERMISSIONS_BY_SUB[args.where.userId] ?? []).map((key) => ({ permission: { key } }))
  )
  prismaMock.company.findUnique.mockResolvedValue({ ...companyRow })
})

const auth = (sub: string) => ({ authorization: `Bearer ${tokens[sub]}` })
// SUPERADMIN só nos testes do config (plano 014)
const superAuth = () => ({
  authorization: `Bearer ${app.jwt.sign({ sub: 'super-1', email: 's@a.com', role: 'SUPERADMIN' })}`,
})

describe('autenticação e permissões', () => {
  it('sem token → 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/intel/admin/queries' })
    expect(res.statusCode).toBe(401)
  })

  it('vendedor sem intel.* → 403', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/intel/admin/queries',
      headers: auth('sales-a'),
    })
    expect(res.statusCode).toBe(403)
  })

  it('intel.manager não lê nem grava consultas e parâmetros', async () => {
    for (const url of [
      '/intel/admin/queries',
      '/intel/admin/parameters',
      '/intel/admin/parameters/history',
    ]) {
      const read = await app.inject({ method: 'GET', url, headers: auth('manager-a') })
      expect(read.statusCode, url).toBe(403)
    }

    const write = await app.inject({
      method: 'PUT',
      url: '/intel/admin/parameters',
      headers: auth('manager-a'),
      payload: { parameters: [{ key: 'late_factor', value: 1.5 }] },
    })
    expect(write.statusCode).toBe(403)
  })

  it('ADMIN da empresa A pedindo companyId da B → 403', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/queries/SALES',
      headers: auth('admin-a'),
      payload: { companyId: COMPANY_B, sql: 'SELECT 1' },
    })
    expect(res.statusCode).toBe(403)
  })
})

describe('GET /intel/admin/queries', () => {
  it('lista os 5 contratos com status e chip de metas via API', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/intel/admin/queries',
      headers: auth('admin-a'),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.contracts).toHaveLength(5)
    expect(body.contracts.map((c: { name: string }) => c.name).sort()).toEqual([
      'CUSTOMERS',
      'OPEN_TITLES',
      'PRODUCTS',
      'SALES',
      'STOCK',
    ])
    expect(body.contracts.every((c: { status: string }) => c.status === 'missing')).toBe(true)
    expect(body.goalMeta.viaApi).toBe(true)
    expect(body.sqlEndpointConfigured).toBe(true)
  })
})

describe('PUT /intel/admin/queries/:name', () => {
  it('SQL proibido → 422 com as violações da guarda', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/queries/SALES',
      headers: auth('admin-a'),
      payload: { sql: 'DELETE FROM SD2010' },
    })
    expect(res.statusCode).toBe(422)
    const body = res.json()
    expect(body.message).toMatch(/guarda/)
    expect(Array.isArray(body.details)).toBe(true)
    expect(body.details.length).toBeGreaterThan(0)
  })

  it('SQL válido → cria rascunho v1', async () => {
    prismaMock.intelQuery.create.mockImplementation(
      async (args: { data: Record<string, unknown> }) => fakeQueryRow(args.data)
    )
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/queries/SALES',
      headers: auth('admin-a'),
      payload: { sql: VALID_SALES_SQL },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.version).toBe(1)
    expect(body.published).toBe(false)
  })

  it('editar versão publicada gera nova versão em rascunho', async () => {
    prismaMock.intelQuery.findFirst.mockResolvedValue(
      fakeQueryRow({ published: true, version: 3 })
    )
    prismaMock.intelQuery.create.mockImplementation(
      async (args: { data: Record<string, unknown> }) => fakeQueryRow(args.data)
    )
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/queries/SALES',
      headers: auth('admin-a'),
      payload: { sql: VALID_SALES_SQL },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().version).toBe(4)
    expect(prismaMock.intelQuery.update).not.toHaveBeenCalled()
  })

  it('nome de consulta desconhecido → 400', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/queries/FATURAMENTO',
      headers: auth('admin-a'),
      payload: { sql: 'SELECT 1' },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('POST /intel/admin/queries/:name/preview', () => {
  it('roda contra o adapter mock e devolve checks verdes', async () => {
    prismaMock.intelQuery.findFirst.mockResolvedValue(fakeQueryRow())
    prismaMock.branch.findMany.mockResolvedValue([{ idProtheus: '0101' }])
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/preview',
      headers: auth('admin-a'),
      payload: {},
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.ok).toBe(true)
    expect(body.rows.length).toBeGreaterThan(0)
    expect(body.rows.length).toBeLessThanOrEqual(50)
    expect(body.checks.every((c: { ok: boolean }) => c.ok)).toBe(true)
    // Prévia verde marca a versão como validada
    expect(prismaMock.intelQuery.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ validatedAt: expect.any(Date) }),
      })
    )
  })

  it('sem filial cadastrada → 200 com ok:false (check de placeholders)', async () => {
    prismaMock.intelQuery.findFirst.mockResolvedValue(fakeQueryRow())
    prismaMock.branch.findMany.mockResolvedValue([])
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/preview',
      headers: auth('admin-a'),
      payload: {},
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.ok).toBe(false)
    const placeholderCheck = body.checks.find((c: { key: string }) => c.key === 'placeholders')
    expect(placeholderCheck.ok).toBe(false)
  })

  it('consulta não configurada → 404', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/preview',
      headers: auth('admin-a'),
      payload: {},
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('POST /intel/admin/queries/:name/reconcile', () => {
  it('soma o mês, grava o diff, devolve a auditoria e aponta causas concretas primeiro', async () => {
    prismaMock.intelQuery.findFirst.mockResolvedValue(fakeQueryRow())
    prismaMock.branch.findMany.mockResolvedValue([{ idProtheus: '0101' }, { idProtheus: '0102' }])
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/reconcile',
      headers: auth('admin-a'),
      payload: { period: '202607', refAmount: 1 },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.period).toBe('202607')
    expect(Number(body.calcAmount)).toBeGreaterThan(1)
    expect(body.withinTolerance).toBe(false)
    expect(prismaMock.intelQuery.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reconciliationPeriod: '202607' }),
      })
    )

    // Auditoria: dá para refazer a conta fora do Addere
    const { audit } = body
    expect(audit.source).toBe('mock')
    expect(audit.branches).toEqual(['0101', '0102'])
    expect(audit.executedSql).toContain("'0101','0102'")
    expect(audit.executedSql).not.toContain('{{')
    expect(audit.window).toEqual({ dataIni: '20260701', dataFim: '20260731' })
    expect(audit.rows).toBeGreaterThan(0)
    const byDaySum = audit.byDay.reduce((sum: number, d: { amount: string }) => sum + Number(d.amount), 0)
    expect(byDaySum).toBeCloseTo(Number(body.calcAmount), 1)

    // Causas concretas (dados sintéticos, filiais) antes das genéricas
    expect(body.probableCauses[0]).toMatch(/dados sintéticos/)
    expect(body.probableCauses.some((c: string) => c.includes('2 filiais'))).toBe(true)
  })

  it('exporta as linhas do mês em CSV sem gravar reconciliação', async () => {
    prismaMock.intelQuery.findFirst.mockResolvedValue(fakeQueryRow())
    prismaMock.branch.findMany.mockResolvedValue([{ idProtheus: '0101' }])
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/reconcile/export',
      headers: auth('admin-a'),
      payload: { period: '202607' },
    })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.headers['content-type']).toContain('text/csv')
    expect(res.headers['content-disposition']).toContain('vendas-202607.csv')
    const bom = String.fromCharCode(0xfeff)
    expect(res.body.startsWith(bom)).toBe(true)
    const lines = res.body.slice(1).split(String.fromCharCode(13, 10))
    expect(lines[0]).toContain('pedido')
    expect(lines.length).toBeGreaterThan(1)
    expect(prismaMock.intelQuery.update).not.toHaveBeenCalled()
  })

  it('período mal formado → 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/reconcile',
      headers: auth('admin-a'),
      payload: { period: '2026-07', refAmount: 1000 },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('POST /intel/admin/queries/:name/publish', () => {
  it('sem prévia validada → 422', async () => {
    prismaMock.intelQuery.findFirst.mockResolvedValue(fakeQueryRow())
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/publish',
      headers: auth('admin-a'),
      payload: {},
    })
    expect(res.statusCode).toBe(422)
    expect(res.json().message).toMatch(/prévia/)
  })

  it('validada e reconciliada dentro da tolerância → publica', async () => {
    prismaMock.intelQuery.findFirst.mockResolvedValue(
      fakeQueryRow({ validatedAt: new Date(), reconciliationDiffPct: 1.2 })
    )
    prismaMock.intelQuery.update.mockResolvedValue(
      fakeQueryRow({ published: true, publishedAt: new Date() })
    )
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/publish',
      headers: auth('admin-a'),
      payload: {},
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().published).toBe(true)
    // Despublica as versões anteriores na mesma transação
    expect(prismaMock.intelQuery.updateMany).toHaveBeenCalled()
  })

  it('publicar versão nova zera a marca d\'água do sync incremental (plano 009)', async () => {
    prismaMock.intelQuery.findFirst.mockResolvedValue(
      fakeQueryRow({ validatedAt: new Date(), reconciliationDiffPct: 1.2 })
    )
    prismaMock.intelQuery.update.mockResolvedValue(
      fakeQueryRow({ published: true, publishedAt: new Date() })
    )
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/publish',
      headers: auth('admin-a'),
      payload: {},
    })
    expect(res.statusCode).toBe(200)
    // SQL novo pode trazer o que o antigo filtrava: a próxima execução é completa
    expect(prismaMock.intelSyncCursor.deleteMany).toHaveBeenCalledWith({
      where: { companyId: expect.any(String), name: 'SALES' },
    })
  })

  it('reconciliação fora da tolerância → 422', async () => {
    prismaMock.intelQuery.findFirst.mockResolvedValue(
      fakeQueryRow({ validatedAt: new Date(), reconciliationDiffPct: 7.5 })
    )
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/publish',
      headers: auth('admin-a'),
      payload: {},
    })
    expect(res.statusCode).toBe(422)
    expect(res.json().message).toMatch(/tolerância/)
  })
})

describe('rotas de jobs', () => {
  it('POST /run dispara e responde 202; com lock ativo responde 409', async () => {
    prismaMock.intelJobRun.create.mockResolvedValue({ id: 'run-1' })
    const first = await app.inject({
      method: 'POST',
      url: '/intel/admin/jobs/run',
      headers: auth('admin-a'),
      payload: { job: 'nightly' },
    })
    expect(first.statusCode).toBe(202)
    // Plano 038: o id da execução nasce antes da trava e vai no create
    expect(first.json().runId).toBe(prismaMock.intelJobRun.create.mock.calls[0][0].data.id)

    prismaMock.intelJobRun.findFirst.mockResolvedValue({ id: 'run-1' })
    const second = await app.inject({
      method: 'POST',
      url: '/intel/admin/jobs/run',
      headers: auth('admin-a'),
      payload: { job: 'nightly' },
    })
    expect(second.statusCode).toBe(409)
  })

  it('GET /status resume a última execução por job', async () => {
    prismaMock.intelJobRun.findMany.mockResolvedValue([
      {
        id: 'r2',
        job: 'NIGHTLY',
        status: 'OK',
        startedAt: new Date(),
        finishedAt: new Date(),
        error: null,
      },
      {
        id: 'r1',
        job: 'NIGHTLY',
        status: 'ERROR',
        startedAt: new Date(Date.now() - 3600_000),
        finishedAt: new Date(),
        error: 'x',
      },
    ])
    const res = await app.inject({
      method: 'GET',
      url: '/intel/admin/jobs/status',
      headers: auth('manager-a'),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.latest).toHaveLength(1)
    expect(body.latest[0].id).toBe('r2')
    expect(body.recent).toHaveLength(2)
  })
})

describe('POST /intel/admin/queries/:name/backfill (E4)', () => {
  it('dispara a carga inicial como job SYNC → 202; lock ativo → 409', async () => {
    prismaMock.intelJobRun.create.mockResolvedValue({ id: 'run-bf' })
    const first = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/backfill',
      headers: auth('admin-a'),
      payload: {},
    })
    expect(first.statusCode).toBe(202)
    expect(first.json().runId).toBe(prismaMock.intelJobRun.create.mock.calls[0][0].data.id)
    // Job SYNC com lock folgado e metadata de progresso
    expect(prismaMock.intelJobRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          job: 'SYNC',
          metadata: expect.objectContaining({ kind: 'backfill', contract: 'SALES', total: 13 }),
        }),
      })
    )

    prismaMock.intelJobRun.findFirst.mockResolvedValue({ id: 'run-bf' })
    const second = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/backfill',
      headers: auth('admin-a'),
      payload: {},
    })
    expect(second.statusCode).toBe(409)
  })

  it('vendedor sem permissão → 403', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/intel/admin/queries/SALES/backfill',
      headers: auth('sales-a'),
      payload: {},
    })
    expect(res.statusCode).toBe(403)
  })
})

describe('GET /intel/admin/health (E4)', () => {
  it('relatório com base vazia → 100% saudável e frescor nulo', async () => {
    prismaMock.intelLlmCall.aggregate.mockResolvedValue({
      _sum: { inputTokens: 1000, outputTokens: 500, cacheCreationTokens: 200, attempts: 3 },
    })
    prismaMock.intelLlmCall.findMany.mockResolvedValue([
      { kind: 'today', source: 'engine', reason: 'self_check: número fora dos fatos: N', createdAt: new Date() },
      { kind: 'today', source: 'llm', reason: null, createdAt: new Date() },
    ])
    const res = await app.inject({
      method: 'GET',
      url: '/intel/admin/health',
      headers: auth('manager-a'),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.healthyPct).toBe(100)
    expect(body.freshness).toHaveLength(6)
    expect(body.freshness.every((f: { lastRunAt: null }) => f.lastRunAt === null)).toBe(true)
    // Custo do mês vem do registro de chamadas (o cache é expurgado em horas)
    expect(body.llmUsageMonth).toEqual({
      inputTokens: 1000,
      outputTokens: 500,
      cacheCreationTokens: 200,
      calls: 3,
    })
    expect(body.agent).toEqual([
      {
        kind: 'today',
        last24h: { calls: 2, llm: 1, cache: 0, engine: 1 },
        last7d: { calls: 2, llm: 1, cache: 0, engine: 1 },
        topReasons: [{ reason: 'self_check: número fora dos fatos: N', count: 1 }],
      },
    ])
    // Empresa com Inteligência desligada não tem próximo sync
    expect(body.nextSyncAt).toBeNull()
  })

  it('export.csv exige intel.admin (manager → 403) e responde text/csv', async () => {
    prismaMock.intelLlmCall.aggregate.mockResolvedValue({ _sum: {} })
    const denied = await app.inject({
      method: 'GET',
      url: '/intel/admin/health/export.csv',
      headers: auth('manager-a'),
    })
    expect(denied.statusCode).toBe(403)

    const res = await app.inject({
      method: 'GET',
      url: '/intel/admin/health/export.csv',
      headers: auth('admin-a'),
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/csv')
    expect(res.body.split('\n')[0]).toBe('tipo;codigo;detalhe')
  })
})

describe('rotas de config e parâmetros', () => {
  it('GET config devolve defaults quando não configurada', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/intel/admin/config',
      headers: auth('admin-a'),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.intelligenceEnabled).toBe(false)
    expect(body.config.syncHour).toBe(3)
    expect(body.config.defaultTone).toBe('informal')
  })

  // Plano 014: a Inteligência entra pelo contrato. Antes, o ADMIN ligava a
  // camada por aqui; agora leva 403, e quem liga à mão é só o SUPERADMIN, em
  // empresa sem contrato ACTIVE.
  it('PUT config: o ADMIN não liga a camada (403 INTEL_MANAGED_BY_CONTRACT)', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/config',
      headers: auth('admin-a'),
      payload: { intelligenceEnabled: true, config: { syncHour: 4 } },
    })
    expect(res.statusCode).toBe(403)
    expect(res.json()).toEqual({
      message: 'A Inteligência é definida pelo contrato da empresa. Fale com a Addere.',
      code: 'INTEL_MANAGED_BY_CONTRACT',
    })
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })

  it('PUT config: o ADMIN mandando o mesmo valor grava o config sem o flag', async () => {
    prismaMock.company.update.mockResolvedValue({
      intelligenceEnabled: false,
      intelligenceConfig: { syncHour: 4 },
    })
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/config',
      headers: auth('admin-a'),
      payload: { intelligenceEnabled: false, config: { syncHour: 4 } },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().config.syncHour).toBe(4)
    const data = prismaMock.company.update.mock.calls[0][0].data
    expect(data).not.toHaveProperty('intelligenceEnabled')
    expect(data.intelligenceConfig).toMatchObject({ syncHour: 4 })
  })

  it('PUT config: o SUPERADMIN liga a camada em empresa sem contrato', async () => {
    prismaMock.company.update.mockResolvedValue({
      intelligenceEnabled: true,
      intelligenceConfig: null,
    })
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/config',
      headers: superAuth(),
      payload: { companyId: COMPANY_A, intelligenceEnabled: true },
    })
    expect(res.statusCode).toBe(200)
    expect(prismaMock.company.update.mock.calls[0][0].data.intelligenceEnabled).toBe(true)
    expect(res.json().intelligenceEnabled).toBe(true)
  })

  it('PUT config: o SUPERADMIN com contrato ACTIVE → 409 (muda por aditivo)', async () => {
    prismaMock.companyContract.findUnique.mockResolvedValue({ status: 'ACTIVE' })
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/config',
      headers: superAuth(),
      payload: { companyId: COMPANY_A, intelligenceEnabled: true },
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().code).toBe('INTEL_MANAGED_BY_CONTRACT')
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })

  it('GET config devolve managedByContract e canToggle', async () => {
    const get = async (headers: Record<string, string>, url = '/intel/admin/config') =>
      (await app.inject({ method: 'GET', url, headers })).json()

    // ADMIN nunca liga à mão
    expect(await get(auth('admin-a'))).toMatchObject({ managedByContract: false, canToggle: false })
    const superUrl = `/intel/admin/config?companyId=${COMPANY_A}`
    expect(await get(superAuth(), superUrl)).toMatchObject({
      managedByContract: false,
      canToggle: true,
    })

    prismaMock.companyContract.findUnique.mockResolvedValue({ status: 'ACTIVE' })
    expect(await get(auth('admin-a'))).toMatchObject({ managedByContract: true, canToggle: false })
    expect(await get(superAuth(), superUrl)).toMatchObject({
      managedByContract: true,
      canToggle: false,
    })
  })

  it('PUT config com campo desconhecido falha alto em vez de ignorar', async () => {
    // Era assim que o painel mandava: `enabled` era descartado em silêncio e a
    // flag nunca era gravada, com a rota respondendo 200.
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/config',
      headers: auth('admin-a'),
      payload: { enabled: true, config: { syncHour: 4 } },
    })

    expect(res.statusCode).toBe(400)
    expect(prismaMock.company.update).not.toHaveBeenCalled()
  })

  it('PUT parameters com valor inválido → 422', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/parameters',
      headers: auth('admin-a'),
      payload: { parameters: [{ key: 'late_factor', value: -2 }] },
    })
    expect(res.statusCode).toBe(422)
  })

  it('PUT parameters grava override + histórico', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/intel/admin/parameters',
      headers: auth('admin-a'),
      payload: {
        parameters: [
          { key: 'late_factor', value: 1.5 },
          { key: 'visited_cooldown_days', value: 10 },
        ],
      },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().updated).toBe(2)
    expect(prismaMock.intelParameter.upsert).toHaveBeenCalledTimes(2)
    expect(prismaMock.intelParameterHistory.createMany).toHaveBeenCalledTimes(1)
  })

  it('GET parameters mescla defaults com overrides do tenant', async () => {
    prismaMock.intelParameter.findMany.mockResolvedValue([
      {
        key: 'late_factor',
        value: 1.5,
        segment: '',
        changedBy: 'admin-a',
        updatedAt: new Date(),
      },
    ])
    const res = await app.inject({
      method: 'GET',
      url: '/intel/admin/parameters',
      headers: auth('admin-a'),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    const late = body.parameters.find((p: { key: string }) => p.key === 'late_factor')
    expect(late.value).toBe(1.5)
    expect(late.isDefault).toBe(false)
    const risk = body.parameters.find((p: { key: string }) => p.key === 'risk_days')
    expect(risk.value).toBe(90)
    expect(risk.isDefault).toBe(true)
  })
})
