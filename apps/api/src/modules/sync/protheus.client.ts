// Cliente HTTP para APIs Protheus com autenticação por token por empresa.
// O token é obtido via POST no endpoint `apiToken` e cacheado por 55 minutos.

import axios, { type AxiosResponse } from 'axios'
import * as http from 'http'
import * as https from 'https'
import { prisma } from '@addere/db'
import { assertSafeUrl, safeLookup } from '../../lib/url-validator'
import { PROTHEUS_BRANCH_QUERY } from './protheus-branch'

interface TokenCache {
  token: string
  expiresAt: Date
}

// Cache em memória: companyId → token + expiração
const tokenCache = new Map<string, TokenCache>()

export interface CompanyCredentials {
  apiToken: string // URL do endpoint de autenticação
  usrProtheus: string
  passProtheus: string
  syncConfig?: Record<string, unknown> | null
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout de ${ms / 1000}s ao ${label}`)), ms)
    promise.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        clearTimeout(timer)
        reject(e)
      }
    )
  })
}

async function getToken(companyId: string, creds: CompanyCredentials): Promise<string> {
  const cached = tokenCache.get(companyId)
  if (cached && cached.expiresAt > new Date()) return cached.token

  // OAuth2 password grant — envia como form-urlencoded (padrão Protheus)
  const params = new URLSearchParams()
  params.set('grant_type', 'password')
  params.set('username', creds.usrProtheus)
  params.set('password', creds.passProtheus)

  const response = await withTimeout(
    postProtheusToken(creds.apiToken, params, 15000),
    15000,
    'obter token Protheus'
  )

  // Campo do token configurável via syncConfig.tokenField (padrão OAuth2: 'access_token')
  const tokenField = (creds.syncConfig?.tokenField as string | undefined) ?? 'access_token'
  const token = response.data[tokenField] as string | undefined

  if (!token)
    throw new Error(
      `Token não encontrado na resposta (campo esperado: "${tokenField}"). Campos recebidos: ${Object.keys(response.data as object).join(', ')}`
    )

  // Cache por 55 minutos (tokens Protheus geralmente expiram em 1h)
  tokenCache.set(companyId, {
    token,
    expiresAt: new Date(Date.now() + 55 * 60 * 1000),
  })

  return token
}

const MAX_TOKEN_REDIRECTS = 5

/**
 * POST form-urlencoded do token, com a MESMA regra de redirect do axios
 * (301/302/303 → GET sem corpo; 307/308 → repete o POST) e cada destino
 * revalidado — o axios seguia o redirect sem passar pelo anti-SSRF (plano 035).
 */
export async function postProtheusToken(
  url: string,
  params: URLSearchParams,
  timeoutMs: number
): Promise<AxiosResponse> {
  let current = url
  let method: 'POST' | 'GET' = 'POST'
  let data: URLSearchParams | undefined = params

  for (let hops = 0; hops <= MAX_TOKEN_REDIRECTS; hops++) {
    await assertSafeUrl(current, hops === 0 ? 'apiToken' : 'redirect')
    const response = await axios.request({
      url: current,
      method,
      data,
      headers: data ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {},
      timeout: timeoutMs,
      maxRedirects: 0,
      lookup: safeLookup,
      // 3xx volta para cá; ≥ 400 o axios rejeita com `response`, como antes
      validateStatus: (s) => (s >= 200 && s < 300) || (s >= 300 && s < 400),
    })
    if (response.status < 300) return response

    const location = response.headers['location']
    if (typeof location !== 'string' || !location) throw new Error('Redirect sem Location')
    current = new URL(location, current).href
    if (response.status === 301 || response.status === 302 || response.status === 303) {
      method = 'GET'
      data = undefined
    }
  }
  throw new Error('Muitos redirects no token')
}

// POST com seguimento de redirect como POST.
// O axios converte POST→GET em redirects 301/302 (RFC padrão), quebrando endpoints
// Protheus que redirecionam (ex: WSCLI→wscli). O módulo nativo http/https
// nos dá controle total sobre o comportamento do redirect.
async function postJson(
  urlStr: string,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
  hopsLeft = 5
): Promise<unknown> {
  const bodyBuf = Buffer.from(JSON.stringify(body), 'utf-8')

  return new Promise<unknown>((resolve, reject) => {
    let u: URL
    try {
      u = new URL(urlStr)
    } catch {
      return reject(new Error(`URL inválida: ${urlStr}`))
    }

    const client = u.protocol === 'https:' ? https : http
    const req = client.request(
      {
        method: 'POST',
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        headers: { ...headers, 'Content-Length': bodyBuf.length },
        // O connect de cada salto (inclusive redirect) só vai a endereço
        // público. IP literal não passa pelo lookup: vale o assertSafeUrl
        lookup: safeLookup,
      },
      (res) => {
        // Segue redirect como POST (301/302 normalmente convertem para GET no axios)
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400) {
          res.resume() // descarta body do redirect
          if (hopsLeft <= 0) return reject(new Error(`Muitos redirects em ${urlStr}`))
          const loc = res.headers.location
          if (!loc) return reject(new Error(`Redirect sem Location em ${urlStr}`))
          // Revalida o destino do redirect — sem isso um 302 para IP privado contorna o anti-SSRF
          const nextUrl = new URL(loc, urlStr).href
          assertSafeUrl(nextUrl, 'redirect')
            .then(() => postJson(nextUrl, body, headers, timeoutMs, hopsLeft - 1))
            .then(resolve, reject)
          return
        }

        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          clearTimeout(timer)
          const raw = Buffer.concat(chunks).toString('utf-8')
          if (res.statusCode && res.statusCode >= 400) {
            let data: unknown = raw
            try {
              data = JSON.parse(raw)
            } catch {
              /* mantém string */
            }
            return reject(
              Object.assign(new Error(`Protheus ${res.statusCode} em ${urlStr}`), {
                response: { status: res.statusCode, data },
              })
            )
          }
          try {
            resolve(JSON.parse(raw))
          } catch {
            resolve(raw)
          }
        })
        res.on('error', (e) => {
          clearTimeout(timer)
          reject(e)
        })
      }
    )

    const timer = setTimeout(
      () => req.destroy(new Error(`Timeout de ${timeoutMs / 1000}s em ${urlStr}`)),
      timeoutMs
    )
    req.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    req.write(bodyBuf)
    req.end()
  })
}

// Campos onde o Protheus (FWRest, SetRestFault, OAuth2) põe a mensagem do erro
const ERROR_TEXT_FIELDS = [
  'errorMessage',
  'message',
  'error_description',
  'detailedMessage',
  'error',
]
const MAX_ERROR_DETAIL = 200

/**
 * O texto curto do erro que o Protheus devolveu ("usuário sem permissão",
 * "método não encontrado"...), sem o corpo inteiro: só os campos de mensagem
 * conhecidos ou, se o corpo for texto, o começo dele, sem HTML.
 */
export function protheusErrorDetail(data: unknown): string | null {
  let text: string | null = null
  if (typeof data === 'string') {
    text = data.replace(/<[^>]*>/g, ' ')
  } else if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    const field = ERROR_TEXT_FIELDS.find((key) => typeof record[key] === 'string' && record[key])
    if (field) text = record[field] as string
  }
  const clean = text?.replace(/\s+/g, ' ').trim()
  if (!clean) return null
  return clean.length > MAX_ERROR_DETAIL ? `${clean.slice(0, MAX_ERROR_DETAIL)}…` : clean
}

function enrichError(err: unknown, url: string): never {
  const e = err as { response?: { status: number; data: unknown }; message: string }
  if (e.response) {
    // Só a mensagem curta do ERP entra no texto (protheusErrorDetail), nunca o
    // corpo inteiro: o texto aparece no log de chamadas e na tela de teste, e
    // sem ele um 403 não dizia se era permissão, caminho ou outra coisa
    const detail = protheusErrorDetail(e.response.data)
    throw Object.assign(
      new Error(`Protheus ${e.response.status} em ${url}${detail ? ` — ${detail}` : ''}`),
      { response: e.response }
    )
  }
  throw err as Error
}

// ─── tenantId ────────────────────────────────────────────────────────────────
// Protheus com mais de uma empresa: sem o header tenantId ("empresa,filial") o
// REST abre a empresa padrão do servidor, e um usuário que só acessa outra
// responde 403 "Usuário sem acesso a empresa/filial" em todo serviço (o token
// sai normalmente). O valor vem do cadastro: código Protheus da empresa e da
// primeira filial ativa com código. syncConfig.tenantId sobrescreve; vazio ("")
// desliga o header.

const TENANT_CACHE_MS = 5 * 60 * 1000
const tenantCache = new Map<string, { value: string | null; expiresAt: number }>()

/** "empresa,filial" a partir dos códigos do cadastro; sem os dois, null */
export function buildTenantId(
  companyCode: string | null | undefined,
  branchCode: string | null | undefined
): string | null {
  const company = companyCode?.trim()
  const branch = branchCode?.trim()
  return company && branch ? `${company},${branch}` : null
}

async function resolveTenantId(
  companyId: string,
  creds: CompanyCredentials
): Promise<string | null> {
  const override = creds.syncConfig?.tenantId
  if (typeof override === 'string') return override.trim() || null

  const cached = tenantCache.get(companyId)
  if (cached && cached.expiresAt > Date.now()) return cached.value

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      idProtheus: true,
      branches: { ...PROTHEUS_BRANCH_QUERY, select: { idProtheus: true } },
    },
  })
  const value = buildTenantId(company?.idProtheus, company?.branches[0]?.idProtheus)
  tenantCache.set(companyId, { value, expiresAt: Date.now() + TENANT_CACHE_MS })
  return value
}

export interface ProtheusPostOptions {
  /** Timeout da requisição em ms (default 60s) — prévia usa 30s, backfill usa mais (E2) */
  timeoutMs?: number
}

export async function protheusPost(
  companyId: string,
  url: string,
  body: unknown,
  creds: CompanyCredentials,
  opts: ProtheusPostOptions = {},
  isRetry = false
): Promise<unknown> {
  await assertSafeUrl(url, 'url')
  const token = await getToken(companyId, creds)
  const tenantId = await resolveTenantId(companyId, creds)
  try {
    return await postJson(
      url,
      body,
      {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(tenantId ? { tenantId } : {}),
      },
      opts.timeoutMs ?? 60000
    )
  } catch (err) {
    const e = err as { code?: string; message?: string; response?: { status?: number } }
    // Token cacheado pode ter sido revogado antes dos 55 min — renova e retenta uma vez
    if (e.response?.status === 401 && !isRetry) {
      invalidateToken(companyId)
      return protheusPost(companyId, url, body, creds, opts, true)
    }
    if (e.code === 'ECONNRESET' || e.message === 'socket hang up') {
      throw new Error(
        'Protheus encerrou a conexão sem responder. Verifique os logs do servidor Protheus (possível campo inválido ou erro interno).',
        { cause: err }
      )
    }
    return enrichError(err, url)
  }
}

// Invalida o cache de token de uma empresa (útil quando credenciais mudam)
export function invalidateToken(companyId: string): void {
  tokenCache.delete(companyId)
  tenantCache.delete(companyId)
}
