import { prisma } from '@addere/db'
import type { SyncSchedule } from '@addere/types'
import { DEFAULT_SYNC_SCHEDULE } from '@addere/types'
import { syncProducts } from './products.sync'
import { syncCustomers } from './customers.sync'
import {
  anchoredInterv,
  firstRunDelayMs,
  FULL_AFTER_MIN,
  lastOkSyncStart,
  type SyncEntity,
} from './interv'

// Por empresa: o setInterval de cada entidade e, depois do boot, o setTimeout
// do primeiro disparo (o *Kickoff), que retoma o horário já previsto
interface CompanyTimers {
  products?: NodeJS.Timeout
  customers?: NodeJS.Timeout
  productsKickoff?: NodeJS.Timeout
  customersKickoff?: NodeJS.Timeout
}

const timers = new Map<string, CompanyTimers>()

const ENTITIES: SyncEntity[] = ['products', 'customers']
const ENTITY_LABEL: Record<SyncEntity, string> = { products: 'produtos', customers: 'clientes' }
const KICKOFF_KEY = {
  products: 'productsKickoff',
  customers: 'customersKickoff',
} as const satisfies Record<SyncEntity, keyof CompanyTimers>

// Piso do primeiro disparo depois do boot, escalonado por empresa para não
// disparar todas ao mesmo tempo
const BOOT_FLOOR_MS = 60_000
const BOOT_STAGGER_MS = 15_000

// Guarda contra execuções sobrepostas: se um sync da empresa ainda está
// rodando quando o intervalo dispara de novo, o novo disparo é ignorado
const running = new Set<string>()

function getEntry(companyId: string) {
  if (!timers.has(companyId)) timers.set(companyId, {})
  return timers.get(companyId)!
}

function runSafe(key: string, fn: () => Promise<unknown>) {
  if (running.has(key)) return
  running.add(key)
  fn()
    .catch((err) => {
      console.error(`[scheduler] Erro no auto-sync ${key}:`, (err as Error).message)
    })
    .finally(() => running.delete(key))
}

/**
 * Um disparo do auto-sync: o INTERV é ancorado no último sync bom (plano 029),
 * para que um buraco entre execuções (deploy, falha, demora) não perca
 * alteração.
 */
function runEntity(companyId: string, entity: SyncEntity, schedule: SyncSchedule) {
  runSafe(`${entity}/${companyId}`, async () => {
    const now = new Date()
    const last = await lastOkSyncStart(companyId, entity, now, FULL_AFTER_MIN)
    const interv = anchoredInterv(schedule[entity].interv, last, now)
    return entity === 'products'
      ? syncProducts(companyId, 'autoSyncProducts', { interv })
      : syncCustomers(companyId, 'autoSyncCustomers', { interv })
  })
}

function clearEntity(entry: CompanyTimers, entity: SyncEntity) {
  const kickoff = KICKOFF_KEY[entity]
  if (entry[entity]) clearInterval(entry[entity])
  if (entry[kickoff]) clearTimeout(entry[kickoff])
  entry[entity] = undefined
  entry[kickoff] = undefined
}

/**
 * Liga (ou religa) o auto-sync da empresa. Sem `opts`, o primeiro disparo é
 * depois de um intervalo inteiro — é o salvar da agenda no painel e a
 * reativação da empresa. Com `firstDelayMs[entity]`, a entidade começa por um
 * setTimeout desse atraso e só então liga o setInterval — é o boot, que
 * retoma o horário que já estava previsto.
 */
export function applySchedule(
  companyId: string,
  schedule: SyncSchedule,
  opts: { firstDelayMs?: Partial<Record<SyncEntity, number>> } = {}
) {
  const entry = getEntry(companyId)

  for (const entity of ENTITIES) {
    clearEntity(entry, entity)
    const cfg = schedule[entity]
    if (!cfg.auto || cfg.scheduleMin <= 0) continue

    const ms = cfg.scheduleMin * 60_000
    const startInterval = () => {
      entry[entity] = setInterval(() => runEntity(companyId, entity, schedule), ms)
    }
    const firstDelay = opts.firstDelayMs?.[entity]
    if (firstDelay !== undefined) {
      const kickoff = KICKOFF_KEY[entity]
      entry[kickoff] = setTimeout(() => {
        entry[kickoff] = undefined
        runEntity(companyId, entity, schedule)
        startInterval()
      }, firstDelay)
    } else {
      startInterval()
    }

    const first = firstDelay !== undefined ? `, primeiro em ${Math.round(firstDelay / 1000)} s` : ''
    console.log(
      `[scheduler] Auto-sync ${ENTITY_LABEL[entity]} iniciado para ${companyId} (a cada ${cfg.scheduleMin} min, INTERV=${cfg.interv}${first})`
    )
  }
}

export function clearSchedule(companyId: string) {
  const entry = timers.get(companyId)
  if (!entry) return
  for (const entity of ENTITIES) clearEntity(entry, entity)
  timers.delete(companyId)
}

export async function initSchedulers() {
  const companies = await prisma.company.findMany({
    where: { active: true },
    select: { id: true, syncSchedule: true },
  })

  let started = 0
  for (const company of companies) {
    const s = company.syncSchedule as Partial<SyncSchedule> | null
    const schedule: SyncSchedule = {
      products: { ...DEFAULT_SYNC_SCHEDULE.products, ...(s?.products ?? {}) },
      customers: { ...DEFAULT_SYNC_SCHEDULE.customers, ...(s?.customers ?? {}) },
    }
    const enabled = ENTITIES.filter((e) => schedule[e].auto && schedule[e].scheduleMin > 0)
    if (enabled.length === 0) continue

    // O setInterval recomeçava do zero a cada boot: com deploys mais frequentes
    // que a agenda, o auto-sync nunca rodava. O primeiro disparo agora respeita
    // o horário previsto a partir do último sync bom (plano 029)
    const floorMs = BOOT_FLOOR_MS + started * BOOT_STAGGER_MS
    const firstDelayMs: Partial<Record<SyncEntity, number>> = {}
    for (const entity of enabled) {
      const { scheduleMin } = schedule[entity]
      try {
        const now = new Date()
        const lookbackMin = Math.max(scheduleMin, FULL_AFTER_MIN)
        const last = await lastOkSyncStart(company.id, entity, now, lookbackMin)
        firstDelayMs[entity] = firstRunDelayMs(scheduleMin, last, now, floorMs)
      } catch (err) {
        // Erro ao ler o log de uma empresa não derruba as outras: fica o piso
        console.error(
          `[scheduler] Último sync de ${entity}/${company.id} ilegível, usando o piso:`,
          (err as Error).message
        )
        firstDelayMs[entity] = floorMs
      }
    }

    applySchedule(company.id, schedule, { firstDelayMs })
    started++
  }

  console.log(`[scheduler] initSchedulers: ${started} empresa(s) com auto-sync ativo`)
}
