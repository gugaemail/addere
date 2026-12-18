import { describe, expect, it } from 'vitest'
import { DEFAULT_INTEL_PARAMETERS, type CustomerStatus } from '@addere/types'
import { PORTFOLIO_STATUS_HELP, TEAM_METRIC_HELP } from '../team-help'

// O balão do (i) é para uma leitura rápida: passou disso, o texto virou manual.
const MAX_CHARS = 160

const ALL_STATUSES: CustomerStatus[] = ['NEW', 'ON_CYCLE', 'LATE', 'AT_RISK', 'INACTIVE', 'BLOCKED']

describe('PORTFOLIO_STATUS_HELP', () => {
  it('explica todos os status da carteira', () => {
    for (const status of ALL_STATUSES) expect(PORTFOLIO_STATUS_HELP[status]).toBeTruthy()
  })

  it('cita os padrões das premissas do motor, lidos dos defaults', () => {
    const p = DEFAULT_INTEL_PARAMETERS
    const factor = String(p.risk_factor).replace('.', ',')
    expect(PORTFOLIO_STATUS_HELP.AT_RISK).toContain(
      `${factor} vezes o ciclo ou ${p.risk_days} dias`
    )
    expect(PORTFOLIO_STATUS_HELP.INACTIVE).toContain(`${p.active_days} dias`)
    expect(PORTFOLIO_STATUS_HELP.NEW).toContain(`menos de ${p.cycle_min_orders}`)
  })
})

describe('textos das dicas', () => {
  const all = [...Object.values(PORTFOLIO_STATUS_HELP), ...Object.values(TEAM_METRIC_HELP)]

  it('são curtos e terminam em ponto', () => {
    for (const text of all) {
      expect(text.length).toBeLessThanOrEqual(MAX_CHARS)
      expect(text.endsWith('.')).toBe(true)
    }
  })
})
