import { useState } from 'react'
import { Alert, Text, View } from 'react-native'
import { CircleCheck, History } from 'lucide-react-native'
import type { LastPriceItem } from '@addere/types'
import { colors } from '../../theme/colors'
import {
  applyLastPrice,
  applyLastPricesToCart,
  itemsToUpdate,
  lastPriceConfirmMessage,
  lastPriceResultText,
} from '../../utils/lastPrice'
import { Button, buttonForeground } from '../ui/Button'
import { orderFormStyles as s } from './styles'
import type { CartItem } from './types'

// Último preço no carrinho (plano 050), compartilhado pelo passo 3 do pedido
// novo e pela edição: "Usar" num item, "Usar em todos" com confirmação e a
// faixa do resultado. O preço do item é um campo não controlado: `revision`
// entra na key de cada CartItemEditor e sobe a cada troca, para o campo
// remontar com o preço novo.

export interface LastPriceResult {
  updated: number
  withoutHistory: number
}

export function useLastPriceCart({
  cart,
  prices,
  onCartChange,
  onItemUpdated,
}: {
  cart: CartItem[]
  prices: Map<string, LastPriceItem>
  onCartChange: (next: CartItem[]) => void
  /** Cada item trocado, para quem chama limpar os erros dos campos que mudaram */
  onItemUpdated?: (before: CartItem, after: CartItem) => void
}) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<LastPriceResult | null>(null)
  const pending = itemsToUpdate(cart, prices).length

  function applyToItem(productId: string) {
    const last = prices.get(productId)
    const before = cart.find((i) => i.productId === productId)
    if (!last || !before) return
    const after = applyLastPrice(before, last)
    onItemUpdated?.(before, after)
    onCartChange(cart.map((i) => (i.productId === productId ? after : i)))
    setRevision((r) => r + 1)
    setResult(null)
  }

  function confirmApplyToAll() {
    if (pending === 0) return
    Alert.alert('Usar o último preço?', lastPriceConfirmMessage(pending), [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Trocar preços',
        onPress: () => {
          const applied = applyLastPricesToCart(cart, prices)
          applied.cart.forEach((after, index) => {
            const before = cart[index]
            if (before && after !== before) onItemUpdated?.(before, after)
          })
          onCartChange(applied.cart)
          setRevision((r) => r + 1)
          setResult({ updated: applied.updated, withoutHistory: applied.withoutHistory })
        },
      },
    ])
  }

  return { revision, result, pending, applyToItem, confirmApplyToAll }
}

/**
 * Topo da lista de itens: o botão "Usar em todos" enquanto há item a trocar;
 * depois da troca, a faixa com o resultado. Se o vendedor mexer num preço e
 * voltar a ter item a trocar, o botão volta no lugar da faixa.
 */
export function LastPriceBulkAction({
  pending,
  result,
  onPress,
}: {
  pending: number
  result: LastPriceResult | null
  onPress: () => void
}) {
  if (pending > 0) {
    return (
      <Button
        variant="secondary"
        style={s.lastPriceAllBtn}
        onPress={onPress}
        icon={<History size={16} color={buttonForeground.secondary} strokeWidth={1.5} />}
      >
        Usar o último preço em todos os itens
      </Button>
    )
  }
  if (!result) return null
  const { title, detail } = lastPriceResultText(result)
  return (
    <View style={s.lastPriceResult} accessibilityLiveRegion="polite" accessible>
      <CircleCheck size={16} color={colors.brand.primary} strokeWidth={1.5} />
      <View style={s.lastPriceTextBox}>
        <Text style={s.lastPriceResultTitle}>{title}</Text>
        {detail && <Text style={s.lastPriceMeta}>{detail}</Text>}
      </View>
    </View>
  )
}
