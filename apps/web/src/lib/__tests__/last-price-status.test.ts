import { describe, expect, it } from 'vitest'
import type { LastPriceStatusDto } from '@addere/types'
import { lastPriceWarnings } from '../last-price-status'

const READY: LastPriceStatusDto = {
  intelligenceEnabled: true,
  salesPublished: true,
  salesHasUnitPrice: true,
  notesWithPrice: 120,
  priceHidden: false,
}

describe('lastPriceWarnings (plano 050)', () => {
  it('tudo pronto: nenhum aviso', () => {
    expect(lastPriceWarnings(READY)).toEqual([])
  })

  it('Inteligência desligada esconde os avisos da consulta', () => {
    expect(
      lastPriceWarnings({ ...READY, intelligenceEnabled: false, salesHasUnitPrice: false })
    ).toEqual(['intelligence-off'])
  })

  it('um aviso da consulta por vez, na ordem em que se resolve', () => {
    expect(
      lastPriceWarnings({ ...READY, salesPublished: false, salesHasUnitPrice: false })
    ).toEqual(['sales-not-published'])
    expect(lastPriceWarnings({ ...READY, salesHasUnitPrice: false, notesWithPrice: 0 })).toEqual([
      'sales-without-unit-price',
    ])
    expect(lastPriceWarnings({ ...READY, notesWithPrice: 0 })).toEqual(['no-notes-with-price'])
  })

  it('preço oculto aparece junto com qualquer outro', () => {
    expect(lastPriceWarnings({ ...READY, priceHidden: true })).toEqual(['price-hidden'])
    expect(lastPriceWarnings({ ...READY, intelligenceEnabled: false, priceHidden: true })).toEqual([
      'intelligence-off',
      'price-hidden',
    ])
  })
})
