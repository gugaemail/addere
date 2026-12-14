// Cache do % do orçamento (plano 028): longe do limite vale 1 minuto; a partir
// de 90 % encurta para 5 s, senão um minuto de gerações passava dos 100 %.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@addere/db', async () => (await import('../../../../test-utils/prisma-mock')).mockDb())
vi.mock('../../../billing/llm-budget-alert', () => ({
  sendLlmBudgetAlert: vi.fn(async () => 'sent'),
}))
vi.mock('../../../billing/llm-usage.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../billing/llm-usage.service')>()),
  companyMonthUsage: vi.fn(async () => ({ month: '2026-12', tokens: 0, costBrl: 0 })),
  budgetUsedPct: vi.fn(() => null),
}))

import { budgetUsedPct, companyMonthUsage } from '../../../billing/llm-usage.service'
import { monthlyBudgetPct, resetLimitsState } from '../limits'

const usageMock = vi.mocked(companyMonthUsage)
const pctMock = vi.mocked(budgetUsedPct)

const budget = { tokens: 1_000_000, brl: null }
const t0 = new Date('2026-12-11T15:00:00Z')
const after = (ms: number) => new Date(t0.getTime() + ms)

beforeEach(() => {
  resetLimitsState()
  usageMock.mockClear()
  pctMock.mockReset()
})

describe('monthlyBudgetPct — cache por empresa', () => {
  it('95 % em cache há 10 s → recalcula', async () => {
    pctMock.mockReturnValue(95)
    expect(await monthlyBudgetPct('company-1', budget, t0)).toBe(95)
    await monthlyBudgetPct('company-1', budget, after(10_000))
    expect(usageMock).toHaveBeenCalledTimes(2)
  })

  it('95 % em cache há 3 s → usa o cache', async () => {
    pctMock.mockReturnValue(95)
    await monthlyBudgetPct('company-1', budget, t0)
    await monthlyBudgetPct('company-1', budget, after(3_000))
    expect(usageMock).toHaveBeenCalledTimes(1)
  })

  it('50 % em cache há 10 s → não recalcula', async () => {
    pctMock.mockReturnValue(50)
    expect(await monthlyBudgetPct('company-1', budget, t0)).toBe(50)
    expect(await monthlyBudgetPct('company-1', budget, after(10_000))).toBe(50)
    expect(usageMock).toHaveBeenCalledTimes(1)
  })

  it('50 % em cache há mais de 1 minuto → recalcula', async () => {
    pctMock.mockReturnValue(50)
    await monthlyBudgetPct('company-1', budget, t0)
    await monthlyBudgetPct('company-1', budget, after(61_000))
    expect(usageMock).toHaveBeenCalledTimes(2)
  })
})
