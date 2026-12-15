// Pré-checagem de impacto por empresa dos planos 020–048 (plano 019) — só lê,
// nunca grava.
//
// Uso:
//   npm run impact:check -w @addere/api -- [--section <NNN>] [--company <id>]
//
// Imprime, empresa por empresa, os números de que cada plano da série depende,
// com um veredicto OK ou ATENÇÃO por seção. Cada plano cita a sua seção como
// pré-checagem obrigatória antes do deploy; a saída vai colada no PR.
//
// Roda à mão no Shell do Render (o banco de produção não é acessível de fora).
// Imprime nomes de empresa e ids curtos (8 caracteres) de usuário e pedido;
// nunca nome, e-mail ou documento de pessoa, nem credencial, caminho ou query
// string de URL.
// Carrega o .env como o server.ts faz — sem isso o schema de env recusa a
// partida e o comando documentado não roda fora de um shell já exportado.
import 'dotenv/config'
import { promises as dns } from 'node:dns'
import { isIP } from 'node:net'
import { prisma } from '@addere/db'
import type { Prisma } from '@prisma/client'
import { DEFAULT_SYNC_SCHEDULE, resolveAppConfig } from '@addere/types'
import type { SyncSchedule } from '@addere/types'
import { classifyIp } from '../src/lib/ip-class'
import {
  findDuplicateOrderGroups,
  isLastDayOfMonthSaoPaulo,
  isSuspiciousUnitPrice,
  maxRowsInMetadata,
  salesDocumentKind,
  salesHasUnitPrice,
  salesValueExpression,
  saoPauloHour,
  urlHostOnly,
} from '../src/modules/ops/impact-check'

const USAGE = `Pré-checagem de impacto por empresa (plano 019) — só lê, nunca grava.

Uso:
  npm run impact:check -w @addere/api -- [--section <NNN>] [--company <id>]

  --section <NNN>  só a seção do plano NNN (ou várias, separadas por vírgula)
  --company <id>   só esta empresa (sem a opção: todas as ativas)
  --help           mostra este texto

Seções: ${'%SECTIONS%'}
`

// ─── Empresa ─────────────────────────────────────────────────────────────────

// Nunca selecione o usuário nem a senha do Protheus: o script não tem por que
// ler credencial
const COMPANY_SELECT = {
  id: true,
  name: true,
  intelligenceEnabled: true,
  llmModel: true,
  syncSchedule: true,
  syncConfig: true,
  fieldConfig: true,
  appConfig: true,
  apiToken: true,
  apiPord: true,
  apiCliente: true,
  apiMetaVend: true,
  apiPedido: true,
  apiConsPed: true,
  apiCondPag: true,
  apiTransp: true,
  apiSql: true,
} satisfies Prisma.CompanySelect

type CompanyRow = Prisma.CompanyGetPayload<{ select: typeof COMPANY_SELECT }>

const ENDPOINT_FIELDS = [
  'apiToken',
  'apiPord',
  'apiCliente',
  'apiMetaVend',
  'apiPedido',
  'apiConsPed',
  'apiCondPag',
  'apiTransp',
  'apiSql',
] as const

// ─── Relatório ───────────────────────────────────────────────────────────────

interface Report {
  /** A primeira linha sai ao lado do nome da empresa; as outras, recuadas */
  lines: string[]
  /** Ausente → OK. Presente → o que conferir com o cliente */
  attention?: string
}

interface Section {
  title: string
  /** Parte que vale para o banco inteiro (roda uma vez) */
  global?: () => Promise<Report>
  /** Parte por empresa */
  perCompany?: (company: CompanyRow) => Promise<Report>
}

const MIN = 60_000
const DAY = 24 * 60 * MIN
const LIST_LIMIT = 20

const short = (id: string) => id.slice(0, 8)
const day = (d: Date) => d.toISOString().slice(0, 10)
const daysAgo = (n: number) => new Date(Date.now() - n * DAY)

/** Lista de ids curtos, cortada em LIST_LIMIT para não inundar o Shell */
function idList(ids: string[]): string {
  const shown = ids.slice(0, LIST_LIMIT).map(short).join(', ')
  return ids.length > LIST_LIMIT ? `${shown} … e mais ${ids.length - LIST_LIMIT}` : shown
}

function hiddenFields(fieldConfig: Prisma.JsonValue): string[] {
  if (fieldConfig && typeof fieldConfig === 'object' && !Array.isArray(fieldConfig)) {
    const hidden = (fieldConfig as Record<string, unknown>).hidden
    if (Array.isArray(hidden)) return hidden.filter((h): h is string => typeof h === 'string')
  }
  return []
}

// O mesmo merge do initSchedulers: agenda antiga sem uma das chaves cai no default
function resolveSchedule(raw: Prisma.JsonValue): SyncSchedule {
  const s = raw as Partial<SyncSchedule> | null
  return {
    products: { ...DEFAULT_SYNC_SCHEDULE.products, ...(s?.products ?? {}) },
    customers: { ...DEFAULT_SYNC_SCHEDULE.customers, ...(s?.customers ?? {}) },
  }
}

/** O objeto do Json, ou {} quando não é objeto */
function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

// Só os números de paginação do syncConfig.sqlApi (o resto do Json não é impresso)
function sqlApiOverrides(syncConfig: Prisma.JsonValue): {
  pageSize?: number
  text: string
} {
  const cfg = jsonObject(jsonObject(syncConfig).sqlApi)
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined)
  const pageSize = num(cfg.pageSize)
  const maxRows = num(cfg.maxRows)
  const parts = [
    pageSize !== undefined ? `pageSize=${pageSize}` : null,
    maxRows !== undefined ? `maxRows=${maxRows}` : null,
  ].filter((x): x is string => x !== null)
  return { pageSize, text: parts.length > 0 ? parts.join(', ') : 'padrão' }
}

// ─── Seções ──────────────────────────────────────────────────────────────────

// 021: preço unitário cortado (R$ 1.234,50 → R$ 1,23)
async function section021(company: CompanyRow): Promise<Report> {
  const hidden = hiddenFields(company.fieldConfig).includes('orderItem.unitPrice')
  const orders = await prisma.order.findMany({
    where: { companyId: company.id, createdAt: { gte: daysAgo(180) } },
    select: {
      id: true,
      createdAt: true,
      status: true,
      items: { select: { unitPrice: true, product: { select: { price: true } } } },
    },
    orderBy: { createdAt: 'desc' },
  })
  const suspicious = orders.filter((o) =>
    o.items.some((i) => isSuspiciousUnitPrice(Number(i.unitPrice), Number(i.product.price)))
  )
  const lines = [
    `preço unitário oculto no app: ${hidden ? 'sim' : 'não'}; ` +
      `${orders.length} pedido(s) em 180 dias, ${suspicious.length} com preço suspeito`,
    ...suspicious
      .slice(0, LIST_LIMIT)
      .map((o) => `${short(o.id)}  ${day(o.createdAt)}  ${o.status}`),
  ]
  if (suspicious.length > LIST_LIMIT) lines.push(`… e mais ${suspicious.length - LIST_LIMIT}`)
  return {
    lines,
    attention:
      suspicious.length > 0
        ? 'pedido já gravado com preço corrompido: revisar com o cliente (o plano 021 não conserta o passado)'
        : undefined,
  }
}

// 022: pedido criado à noite no último dia do mês vai ao Protheus no mês seguinte
async function section022(company: CompanyRow): Promise<Report> {
  const orders = await prisma.order.findMany({
    where: { companyId: company.id, createdAt: { gte: daysAgo(90) } },
    select: { createdAt: true, status: true },
  })
  const late = orders.filter((o) => saoPauloHour(o.createdAt) >= 21)
  const lastDay = late.filter((o) => isLastDayOfMonthSaoPaulo(o.createdAt))
  const synced = lastDay.filter((o) => o.status === 'SYNCED')
  return {
    lines: [
      `${late.length} pedido(s) entre 21h e 23h59 (SP) em 90 dias; ` +
        `${lastDay.length} no último dia do mês; ${synced.length} desses SYNCED`,
    ],
    attention:
      synced.length > 0
        ? 'o Protheus tem pedido no mês errado: conferir com o cliente o fechamento desses meses'
        : undefined,
  }
}

// 023: vendedor com chave de administrador
const ADMIN_KEYS = ['users.manage', 'sync.protheus', 'orders.reset_pending', 'intel.admin']

async function section023(company: CompanyRow): Promise<Report> {
  const admins = await prisma.user.count({
    where: { companyId: company.id, active: true, role: 'ADMIN' },
  })
  const sellers = await prisma.user.findMany({
    where: {
      companyId: company.id,
      active: true,
      role: 'SALESPERSON',
      permissions: { some: { permission: { key: { in: ADMIN_KEYS } } } },
    },
    select: {
      id: true,
      permissions: {
        where: { permission: { key: { in: ADMIN_KEYS } } },
        select: { permission: { select: { key: true } } },
      },
    },
  })
  return {
    lines: [
      `${admins} ADMIN(s) ativo(s); ${sellers.length} vendedor(es) com chave de administrador`,
      ...sellers
        .slice(0, LIST_LIMIT)
        .map((s) => `${short(s.id)}: ${s.permissions.map((p) => p.permission.key).join(', ')}`),
    ],
    attention:
      sellers.length > 0
        ? 'o plano 023 não remove permissão existente: o SUPERADMIN decide caso a caso'
        : undefined,
  }
}

// 024: vendedor sem código Protheus deixa de ver a carteira da empresa inteira
async function section024(company: CompanyRow): Promise<Report> {
  const users = await prisma.user.findMany({
    where: {
      companyId: company.id,
      active: true,
      role: 'SALESPERSON',
      OR: [{ idVendProt: null }, { idVendProt: '' }],
      permissions: { none: { permission: { key: { in: ['intel.manager', 'intel.admin'] } } } },
    },
    select: { id: true },
  })
  const lines = [`${users.length} vendedor(es) ativo(s) sem código e sem intel.manager/intel.admin`]
  if (users.length > 0) lines.push(`ids: ${idList(users.map((u) => u.id))}`)
  return {
    lines,
    attention:
      users.length > 0 ? 'com o plano 024 esses usuários passam a ver a carteira vazia' : undefined,
  }
}

// 025: pedido marcado SYNCED sem número e timeout no envio
async function section025(company: CompanyRow): Promise<Report> {
  const since30 = daysAgo(30)
  const [syncedNoNumber, stalePending, failed, timeouts] = await Promise.all([
    prisma.order.count({
      where: { companyId: company.id, status: 'SYNCED', protheusOrderId: null },
    }),
    prisma.order.count({
      where: { companyId: company.id, status: 'PENDING', createdAt: { lt: daysAgo(1) } },
    }),
    prisma.protheusLog.count({
      where: {
        companyId: company.id,
        operation: 'syncOrder',
        success: false,
        createdAt: { gte: since30 },
      },
    }),
    prisma.protheusLog.count({
      where: {
        companyId: company.id,
        operation: 'syncOrder',
        success: false,
        createdAt: { gte: since30 },
        errorMessage: { contains: 'timeout', mode: 'insensitive' },
      },
    }),
  ])
  const problems: string[] = []
  if (syncedNoNumber > 0) problems.push(`${syncedNoNumber} SYNCED sem número do Protheus`)
  if (timeouts > 0) problems.push(`${timeouts} timeout(s) de envio em 30 dias`)
  return {
    lines: [
      `${syncedNoNumber} SYNCED sem protheusOrderId; ${stalePending} PENDING há mais de 24h; ` +
        `${failed} envio(s) com falha em 30 dias, ${timeouts} por timeout`,
    ],
    attention:
      problems.length > 0
        ? `${problems.join('; ')}: conferir no Protheus se o pedido entrou`
        : undefined,
  }
}

// 026: pedido repetido (mesmo vendedor, cliente e total em até 10 min)
async function section026(company: CompanyRow): Promise<Report> {
  const orders = await prisma.order.findMany({
    where: { companyId: company.id, createdAt: { gte: daysAgo(90) } },
    select: { id: true, userId: true, customerId: true, total: true, createdAt: true },
  })
  const groups = findDuplicateOrderGroups(
    orders.map((o) => ({ ...o, total: o.total.toFixed(2) })),
    10 * MIN
  )
  return {
    lines: [
      `${groups.length} grupo(s) de pedidos repetidos em 90 dias`,
      ...groups.slice(0, LIST_LIMIT).map((g) => g.map(short).join(', ')),
    ],
    attention:
      groups.length > 0
        ? 'é a medida do problema que o plano 026 resolve: conferir os grupos com o cliente'
        : undefined,
  }
}

// 027: carga do Protheus perto do teto (50 mil linhas SQL, 25 mil registros REST)
async function section027(company: CompanyRow): Promise<Report> {
  const [runs, products] = await Promise.all([
    prisma.intelJobRun.findMany({
      where: { companyId: company.id, startedAt: { gte: daysAgo(60) } },
      select: { job: true, metadata: true },
    }),
    prisma.product.findMany({
      where: { companyId: company.id, active: true },
      select: { ufPrices: true },
    }),
  ])
  const maxByJob = new Map<string, number>()
  for (const run of runs) {
    const rows = maxRowsInMetadata(run.metadata)
    maxByJob.set(run.job, Math.max(maxByJob.get(run.job) ?? 0, rows))
  }
  const maxRows = Math.max(0, ...maxByJob.values())
  const perJob = [...maxByJob.entries()].map(([job, rows]) => `${job}=${rows}`).join(', ')
  // A apiPord manda um registro por produto e UF: é isso que bate no teto REST
  const apiPordRecords = products.reduce(
    (sum, p) => sum + 1 + Object.keys(jsonObject(p.ufPrices)).length,
    0
  )
  // Com pageSize < 25, as 2000 páginas do adapter cortam antes das 50 mil linhas
  const sqlApi = sqlApiOverrides(company.syncConfig)
  const problems: string[] = []
  if (maxRows >= 40_000) problems.push(`${maxRows} linhas SQL numa execução (teto 50 mil)`)
  if (products.length >= 20_000) {
    problems.push(`${products.length} produtos ativos (teto REST 25 mil registros)`)
  }
  if (apiPordRecords >= 90_000) {
    problems.push(`${apiPordRecords} registros estimados da apiPord: PARADA do plano 027`)
  } else if (apiPordRecords >= 20_000) {
    problems.push(`${apiPordRecords} registros estimados da apiPord`)
  }
  if (sqlApi.pageSize !== undefined && sqlApi.pageSize < 25) {
    problems.push(`sqlApi.pageSize=${sqlApi.pageSize} corta antes das 50 mil linhas`)
  }
  return {
    lines: [
      `maior número de linhas por job em 60 dias: ${perJob || 'nenhum job'}`,
      `produtos ativos: ${products.length}`,
      `registros estimados da apiPord (teto): ${apiPordRecords}`,
      `syncConfig.sqlApi: ${sqlApi.text}`,
    ],
    attention:
      problems.length > 0
        ? `${problems.join('; ')}: combinar com o cliente antes de publicar o plano 027`
        : undefined,
  }
}

// 028: código de vendedor que o agente/eval trata como coringa
async function section028Global(): Promise<Report> {
  const users = await prisma.user.findMany({
    where: { idVendProt: { in: ['eval', '*'] } },
    select: { id: true, companyId: true, idVendProt: true },
  })
  return {
    lines: [
      `${users.length} usuário(s), de qualquer empresa, com idVendProt "eval" ou "*"`,
      ...users
        .slice(0, LIST_LIMIT)
        .map(
          (u) =>
            `${short(u.id)} (empresa ${u.companyId ? short(u.companyId) : '—'}): "${u.idVendProt}"`
        ),
    ],
    attention:
      users.length > 0
        ? 'trocar o código desses usuários antes de publicar o plano 028'
        : undefined,
  }
}

async function section028(company: CompanyRow): Promise<Report> {
  const evalCases = await prisma.evalCase.count({ where: { companyId: company.id } })
  return {
    lines: [`${evalCases} caso(s) de eval; modelo: ${company.llmModel ?? 'padrão'}`],
  }
}

// 029: agenda do auto-sync e filial que o sync de produtos usa
async function section029(company: CompanyRow): Promise<Report> {
  const schedule = resolveSchedule(company.syncSchedule)
  const branches = await prisma.branch.findMany({
    where: { companyId: company.id, active: true },
    orderBy: { createdAt: 'asc' },
    select: { id: true, idProtheus: true, createdAt: true },
  })
  const coded = branches.filter((b) => b.idProtheus !== null)
  const { products: p, customers: c } = schedule
  const lines = [
    `agenda: produtos scheduleMin=${p.scheduleMin} interv=${p.interv} auto=${p.auto}; ` +
      `clientes scheduleMin=${c.scheduleMin} interv=${c.interv} auto=${c.auto}`,
    `${branches.length} filial(is) ativa(s), ${coded.length} com código`,
    ...coded.map(
      (b, i) =>
        `${i + 1}. código "${b.idProtheus}"  criada em ${day(b.createdAt)}  (${short(b.id)})`
    ),
  ]
  // A regra única do plano 029: a filial ativa com código mais antiga, a mesma
  // do cabeçalho tenantId automático
  const chosen = coded[0]?.idProtheus?.trim() ?? null
  lines.push(`filial que o sync de produtos vai usar: ${chosen ?? 'nenhuma (o sync falha)'}`)
  // O tenantId é o par "empresa,filial" de códigos — não é segredo
  const tenantId = jsonObject(company.syncConfig).tenantId
  let tenantBranch: string | null = null
  if (typeof tenantId === 'string') {
    lines.push(`tenantId próprio: "${tenantId}"`)
    if (tenantId.includes(',')) {
      tenantBranch = tenantId.slice(tenantId.indexOf(',') + 1).replace(/\s+/g, '')
      lines.push(`filial do tenantId: ${tenantBranch}`)
    }
  }
  const problems: string[] = []
  if (tenantBranch !== null && tenantBranch !== chosen) {
    problems.push(
      `o tenantId próprio aponta a filial ${tenantBranch}, e o sync vai usar ${chosen ?? 'nenhuma'}: PARADA do plano 029`
    )
  }
  if (coded.length > 1) {
    problems.push(
      'mais de uma filial ativa com código: confirmar com o cliente que a primeira da lista é a de estoque e preço'
    )
  }
  if (branches.length > 0 && branches[0].idProtheus === null) {
    problems.push(
      'a filial ativa mais antiga não tem código (o plano 029 usa a próxima com código)'
    )
  }
  return { lines, attention: problems.length > 0 ? problems.join('; ') : undefined }
}

// 031: retenção de log e de GPS
async function section031Global(): Promise<Report> {
  const [logs, runs] = await Promise.all([
    prisma.protheusLog.aggregate({ _count: { _all: true }, _min: { createdAt: true } }),
    prisma.intelJobRun.aggregate({ _count: { _all: true }, _min: { startedAt: true } }),
  ])
  const oldest = (d: Date | null) => (d ? day(d) : '—')
  return {
    lines: [
      `ProtheusLog: ${logs._count._all} linha(s), mais antiga ${oldest(logs._min.createdAt)}`,
      `IntelJobRun: ${runs._count._all} linha(s), mais antiga ${oldest(runs._min.startedAt)}`,
    ],
  }
}

async function section031(company: CompanyRow): Promise<Report> {
  if (company.intelligenceEnabled) {
    return { lines: ['Inteligência ligada: a retenção de GPS já roda no job dela'] }
  }
  const visits = await prisma.visit.count({
    where: { companyId: company.id, lat: { not: null }, arrivedAt: { lt: daysAgo(90) } },
  })
  return {
    lines: [`Inteligência desligada; ${visits} visita(s) com GPS há mais de 90 dias`],
    attention:
      visits > 0
        ? 'GPS além de 90 dias em empresa desligada: o plano 031 passa a zerar'
        : undefined,
  }
}

// 032: quem recebe o relatório semanal do piloto (informativo)
async function section032(company: CompanyRow): Promise<Report> {
  const pilots = await prisma.pilot.count({ where: { companyId: company.id, status: 'ACTIVE' } })
  return { lines: [`${pilots} piloto(s) ACTIVE`] }
}

// 033: chamados de ajuda e prints (o plano 033 supõe zero)
async function section033Global(): Promise<Report> {
  const [total, withScreenshot] = await Promise.all([
    prisma.helpReport.count(),
    prisma.helpReport.count({ where: { screenshotUrl: { not: null } } }),
  ])
  return {
    lines: [`${total} chamado(s) de ajuda, ${withScreenshot} com print`],
    attention: total > 0 ? 'o plano 033 supõe zero chamados: rever antes de publicar' : undefined,
  }
}

// 035: endereço de cada endpoint do Protheus (o anti-SSRF só aceita público)
const dnsCache = new Map<string, Promise<string[]>>()

function resolveAll(host: string): Promise<string[]> {
  let pending = dnsCache.get(host)
  if (!pending) {
    pending = dns.lookup(host, { all: true }).then((list) => list.map((a) => a.address))
    dnsCache.set(host, pending)
  }
  return pending
}

async function section035(company: CompanyRow): Promise<Report> {
  const lines: string[] = []
  const problems: string[] = []
  for (const field of ENDPOINT_FIELDS) {
    const url = company[field]
    if (!url) continue
    // Só o retorno de urlHostOnly é impresso: nunca a URL inteira
    const shown = urlHostOnly(url)
    if (!shown) {
      lines.push(`${field}: URL inválida`)
      problems.push(`${field} com URL inválida`)
      continue
    }
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '')
    let ips: string[]
    try {
      ips = isIP(host) !== 0 ? [host] : await resolveAll(host)
    } catch {
      lines.push(`${field}: ${shown} → DNS falhou`)
      problems.push(`${field} sem DNS`)
      continue
    }
    const classes = ips.map((ip) => ({ ip, cls: classifyIp(ip) }))
    lines.push(`${field}: ${shown} → ${classes.map((c) => `${c.ip} (${c.cls})`).join(', ')}`)
    const nonPublic = classes.filter((c) => c.cls !== 'public')
    if (nonPublic.length > 0) {
      const kinds = [...new Set(nonPublic.map((c) => c.cls))].join('/')
      const mixed = nonPublic.length < classes.length ? ', misturado com público' : ''
      problems.push(`${field} com IP ${kinds}${mixed}`)
    }
  }
  if (lines.length === 0) lines.push('nenhum endpoint configurado')
  return {
    lines,
    attention:
      problems.length > 0
        ? `${problems.join('; ')}: ver a tabela de ATENÇÃO do plano 035`
        : undefined,
  }
}

// 036: corte de 500 itens do app
async function section036(company: CompanyRow): Promise<Report> {
  const [customers, products, top] = await Promise.all([
    prisma.customer.count({ where: { companyId: company.id, active: true } }),
    prisma.product.count({ where: { companyId: company.id, active: true } }),
    prisma.customer.groupBy({
      by: ['vendorCode'],
      where: { companyId: company.id, active: true, vendorCode: { not: null } },
      _count: { vendorCode: true },
      orderBy: { _count: { vendorCode: 'desc' } },
      take: 1,
    }),
  ])
  const biggest = top[0]?._count.vendorCode ?? 0
  const over = [
    customers > 500 ? `${customers} clientes` : null,
    products > 500 ? `${products} produtos` : null,
    biggest > 500 ? `carteira de ${biggest}` : null,
  ].filter((x): x is string => x !== null)
  return {
    lines: [
      `${customers} cliente(s) ativo(s); ${products} produto(s) ativo(s); maior carteira: ${biggest}`,
    ],
    attention: over.length > 0 ? `${over.join(', ')} acima do corte de 500 do app` : undefined,
  }
}

// 043: quem roda o agente e com qual modelo (informativo)
async function section043(company: CompanyRow): Promise<Report> {
  return {
    lines: [
      `Inteligência ${company.intelligenceEnabled ? 'ligada' : 'desligada'}; ` +
        `modelo: ${company.llmModel ?? 'padrão'}`,
    ],
  }
}

// 049: seletores com busca (informativo) — quem tem lista longa ganha com a busca
async function section049(company: CompanyRow): Promise<Report> {
  const [condPags, carriers] = await Promise.all([
    prisma.condPag.count({ where: { companyId: company.id } }),
    prisma.transportadora.count({ where: { companyId: company.id } }),
  ])
  const { pickers } = resolveAppConfig(company.appConfig)
  const hint = condPags > 15 ? '; boa candidata à busca' : ''
  return {
    lines: [
      `${condPags} condição(ões) de pagamento; ${carriers} transportadora(s)${hint}`,
      `seletores: condição ${pickers.paymentTerms}, transportadora ${pickers.carrier}`,
    ],
  }
}

// 050: o que falta para o último preço faturado ter dado. Mostra só o trecho
// do `valor` da consulta de vendas (não a consulta inteira): é a prova de que o
// valor gravado hoje não é o preço unitário
async function section050(company: CompanyRow): Promise<Report> {
  const { lastPrice } = resolveAppConfig(company.appConfig)
  const query = await prisma.intelQuery.findFirst({
    where: { companyId: company.id, name: 'SALES', published: true },
    orderBy: { version: 'desc' },
    select: { sql: true, version: true },
  })
  const since = daysAgo(365)
  const [notes, withPrice] = await Promise.all([
    prisma.salesItem.count({ where: { companyId: company.id, date: { gte: since } } }),
    prisma.salesItem.count({
      where: { companyId: company.id, date: { gte: since }, unitPrice: { not: null } },
    }),
  ])
  const expression = query ? salesValueExpression(query.sql) : null
  const shown = expression && expression.length > 80 ? `${expression.slice(0, 77)}...` : expression
  const priceHidden = hiddenFields(company.fieldConfig).includes('orderItem.unitPrice')
  const kind = query ? salesDocumentKind(query.sql) : null
  const kindText = kind === 'order' ? 'pedido' : kind === 'invoice' ? 'nota' : 'não identificado'
  const lines = [
    `último preço ${lastPrice.enabled ? 'ligado' : 'desligado'} (notas dos últimos ${lastPrice.maxAgeDays} dias)`,
    `Inteligência ${company.intelligenceEnabled ? 'ligada' : 'desligada'}`,
    query
      ? `consulta de vendas publicada (v${query.version}): valor = ${shown ?? '?'}; ` +
        `${salesHasUnitPrice(query.sql) ? 'traz' : 'não traz'} preco_unit; documento: ${kindText}`
      : 'consulta de vendas não publicada',
    `notas em 365 dias: ${notes} item(ns), ${withPrice} com preço unitário`,
    `preço unitário ${priceHidden ? 'oculto' : 'visível'} no app`,
  ]
  const problems = [
    !company.intelligenceEnabled ? 'sem Inteligência não há notas sincronizadas' : null,
    priceHidden ? 'com o preço oculto a função não aparece' : null,
  ].filter((x): x is string => x !== null)
  return { lines, attention: problems.length > 0 ? problems.join('; ') : undefined }
}

const SECTIONS: Record<string, Section> = {
  '021': { title: 'Preço unitário corrompido', perCompany: section021 },
  '022': { title: 'Pedido da noite no último dia do mês', perCompany: section022 },
  '023': { title: 'Vendedor com chave de administrador', perCompany: section023 },
  '024': { title: 'Vendedor sem código Protheus', perCompany: section024 },
  '025': { title: 'Pedido SYNCED sem número e timeout no envio', perCompany: section025 },
  '026': { title: 'Pedido repetido', perCompany: section026 },
  '027': { title: 'Carga do Protheus perto do teto', perCompany: section027 },
  '028': {
    title: 'Código de vendedor coringa e eval',
    global: section028Global,
    perCompany: section028,
  },
  '029': { title: 'Agenda do auto-sync e filial do Protheus', perCompany: section029 },
  '031': { title: 'Retenção de log e de GPS', global: section031Global, perCompany: section031 },
  '032': { title: 'Pilotos ativos (relatório semanal)', perCompany: section032 },
  '033': { title: 'Chamados de ajuda e prints', global: section033Global },
  '035': { title: 'Endereço dos endpoints do Protheus', perCompany: section035 },
  '036': { title: 'Volume perto do corte de 500 do app', perCompany: section036 },
  '043': { title: 'Inteligência e modelo do agente', perCompany: section043 },
  '049': { title: 'Seletores do pedido com busca', perCompany: section049 },
  '050': { title: 'Último preço faturado por cliente', perCompany: section050 },
}

// ─── Execução ────────────────────────────────────────────────────────────────

interface Args {
  help: boolean
  sections: string[]
  companyId: string | null
}

function parseArgs(argv: string[]): Args {
  const valueOf = (flag: string) => {
    const i = argv.indexOf(flag)
    return i > -1 ? (argv[i + 1] ?? null) : null
  }
  const sectionArg = valueOf('--section')
  return {
    help: argv.includes('--help') || argv.includes('-h'),
    sections: sectionArg
      ? sectionArg.split(',').map((s) => s.trim().padStart(3, '0'))
      : Object.keys(SECTIONS),
    companyId: valueOf('--company'),
  }
}

interface Finding {
  section: string
  where: string
  text: string
}

async function runPart(
  label: string,
  fn: () => Promise<Report>,
  section: string,
  attention: Finding[],
  errors: Finding[]
): Promise<void> {
  try {
    const report = await fn()
    const [first, ...rest] = report.lines
    console.log(`  ${label}: ${first ?? ''}`)
    for (const l of rest) console.log(`    ${l}`)
    if (report.attention) {
      console.log(`  → ATENÇÃO: ${report.attention}`)
      attention.push({ section, where: label, text: report.attention })
    } else {
      console.log('  → OK')
    }
  } catch (err) {
    // Uma seção que falha não para o levantamento das outras empresas
    const message = (err as Error).message.split('\n')[0]
    console.log(`  ${label}: ERRO: ${message}`)
    errors.push({ section, where: label, text: message })
  }
}

async function main(args: Args): Promise<void> {
  const companies = await prisma.company.findMany({
    where: args.companyId ? { id: args.companyId } : { active: true },
    select: COMPANY_SELECT,
    orderBy: { name: 'asc' },
  })
  if (args.companyId && companies.length === 0) {
    throw new Error(`empresa ${short(args.companyId)} não encontrada`)
  }
  console.log(
    `\n[impact] ${companies.length} empresa(s) · seções ${args.sections.join(', ')} · ` +
      `${new Date().toISOString()}\n`
  )

  const attention: Finding[] = []
  const errors: Finding[] = []
  for (const id of args.sections) {
    const section = SECTIONS[id]
    console.log(`[${id}] ${section.title} (plano ${id})`)
    if (section.global) await runPart('Global', section.global, id, attention, errors)
    if (section.perCompany) {
      const perCompany = section.perCompany
      for (const company of companies) {
        await runPart(
          `${company.name} (${short(company.id)})`,
          () => perCompany(company),
          id,
          attention,
          errors
        )
      }
    }
    console.log('')
  }

  console.log('[impact] Resumo — seções com ATENÇÃO:')
  if (attention.length === 0) console.log('  nenhuma')
  for (const f of attention) console.log(`  [${f.section}] ${f.where}: ${f.text}`)
  if (errors.length > 0) {
    console.log('[impact] Seções com ERRO:')
    for (const f of errors) console.log(`  [${f.section}] ${f.where}: ${f.text}`)
    process.exitCode = 1
  }
}

const args = parseArgs(process.argv.slice(2))
const unknown = args.sections.filter((s) => !SECTIONS[s])
const usage = USAGE.replace('%SECTIONS%', Object.keys(SECTIONS).join(', '))

if (args.help) {
  // Sai sem abrir conexão com o banco
  console.log(usage)
} else if (unknown.length > 0) {
  console.error(`[impact] seção desconhecida: ${unknown.join(', ')}\n`)
  console.error(usage)
  process.exitCode = 1
} else {
  main(args)
    .catch((err) => {
      console.error('[impact] FALHOU:', (err as Error).message)
      process.exitCode = 1
    })
    .finally(() => prisma.$disconnect())
}
