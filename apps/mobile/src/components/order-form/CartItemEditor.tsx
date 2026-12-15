import { useRef } from 'react'
import { View, Text, TouchableOpacity } from 'react-native'
import { Check, History, X } from 'lucide-react-native'
import type { LastPriceItem } from '@addere/types'
import { useFieldVisible, useFieldRequired } from '../../hooks/useFieldConfig'
import { colors } from '../../theme/colors'
import { spacing } from '../../theme/spacing'
import { fmtMoeda, formatDecimalInput, parseDecimalBR } from '../../utils/format'
import { isUsingLastPrice, lastPriceParts } from '../../utils/lastPrice'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { orderFormStyles as s } from './styles'
import { cartItemSubtotal, type CartItem } from './types'
import type { CartItemErrors } from './validation'

// Editor de um item do carrinho: quantidade, preço, desconto (%) e campos
// extras (descrição, largura, espessura, encolhimento, xcrav, tara).
// Antes duplicado no wizard de novo pedido e na tela de edição.
// `errors` exibe as mensagens de validação inline em cada campo.
// Campos numéricos (plano 021): o valor vai ao campo sem ponto de milhar
// (formatDecimalInput) e volta lido por parseDecimalBR; cada mudança válida
// já grava no carrinho, para "Confirmar" com o teclado aberto não perder o
// último dígito.
// Último preço do cliente (plano 050): com `lastPrice` e `onUseLastPrice`, uma
// faixa abaixo do preço mostra a última venda (nota ou pedido) e o botão "Usar" (ou "Em uso").
// O preço só muda com o toque: quem chama remonta o editor (key) depois.
type NumField = 'quantity' | 'unitPrice' | 'discount' | 'largura' | 'espessura' | 'tara'

export function CartItemEditor({
  item,
  onChange,
  onRemove,
  errors,
  lastPrice,
  onUseLastPrice,
}: {
  item: CartItem
  onChange: (updated: CartItem) => void
  onRemove: () => void
  errors?: CartItemErrors
  lastPrice?: LastPriceItem
  onUseLastPrice?: () => void
}) {
  const showUnitPrice = useFieldVisible('orderItem.unitPrice')
  const showDiscount = useFieldVisible('orderItem.discount')
  const showLargura = useFieldVisible('orderItem.largura')
  const showEspessura = useFieldVisible('orderItem.espessura')
  const showEncolhimento = useFieldVisible('orderItem.encolhimento')
  const showXcrav = useFieldVisible('orderItem.xcrav')
  const showTara = useFieldVisible('orderItem.tara')
  const showDescricao = useFieldVisible('orderItem.descricao')

  const reqUnitPrice = useFieldRequired('orderItem.unitPrice')
  const reqDiscount = useFieldRequired('orderItem.discount')
  const reqLargura = useFieldRequired('orderItem.largura')
  const reqEspessura = useFieldRequired('orderItem.espessura')
  const reqEncolhimento = useFieldRequired('orderItem.encolhimento')
  const reqXcrav = useFieldRequired('orderItem.xcrav')
  const reqTara = useFieldRequired('orderItem.tara')
  const reqDescricao = useFieldRequired('orderItem.descricao')

  // Último texto digitado em cada campo numérico. O campo continua não
  // controlado, mas o RN reaplica o `defaultValue` quando ele muda: sem isto,
  // gravar a cada tecla reescreveria o campo no meio da digitação ("1" viraria
  // "1,00" no preço). Enquanto o número do carrinho é o que o texto digitado
  // lê, o campo fica com o texto como foi digitado; mudou por fora (produto
  // adicionado de novo, troca de UF), volta o valor formatado.
  const typed = useRef<Partial<Record<NumField, string>>>({})

  function fieldText(
    field: NumField,
    value: number | null | undefined,
    format: (n: number) => string
  ): string {
    const text = typed.current[field]
    if (text !== undefined && value != null && parseDecimalBR(text) === value) return text
    return value != null ? format(value) : ''
  }

  function updateQty(qty: number) {
    if (qty <= 0) {
      onRemove()
      return
    }
    onChange({ ...item, quantity: qty })
  }

  // Enquanto digita: grava só quantidade > 0 e nunca remove o item — o "0" a
  // caminho de "0,5" não pode apagar a linha. Remover fica no fim da edição.
  function changeQty(raw: string) {
    const value = parseDecimalBR(raw)
    if (value === null || value <= 0) return
    typed.current.quantity = raw
    onChange({ ...item, quantity: value })
  }

  // Fim da edição: texto que não é número mantém a quantidade de antes (não
  // vira 1); zero remove o item, como antes
  function endQty(raw: string) {
    const value = parseDecimalBR(raw)
    if (value === null) return
    typed.current.quantity = raw
    updateQty(value)
  }

  function updatePrice(raw: string) {
    const value = parseDecimalBR(raw)
    if (value === null || value < 0) return
    typed.current.unitPrice = raw
    onChange({ ...item, unitPrice: value })
  }

  // Percentual de 0 a 100, como a API aceita (orders.schema). Campo vazio vale
  // 0 (placeholder "0"); texto que não é número mantém o desconto de antes.
  function updateDiscount(raw: string) {
    const value = raw.trim() === '' ? 0 : parseDecimalBR(raw)
    if (value === null) return
    typed.current.discount = raw
    onChange({ ...item, discount: Math.min(100, Math.max(0, value)) })
  }

  function updateNumField(field: 'largura' | 'espessura' | 'tara', raw: string) {
    const value = parseDecimalBR(raw)
    if (value === null || value < 0) return
    typed.current[field] = raw
    onChange({ ...item, [field]: value })
  }

  function updateStrField(field: 'encolhimento' | 'descricao', value: string) {
    onChange({ ...item, [field]: value })
  }

  function toggleXcrav() {
    onChange({ ...item, xcrav: item.xcrav === '1' ? '2' : '1' })
  }

  const removeButton = (
    <TouchableOpacity
      onPress={onRemove}
      style={s.removeBtn}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityLabel="Remover item"
      accessibilityRole="button"
    >
      <X size={16} color={colors.semantic.danger} strokeWidth={1.5} />
    </TouchableOpacity>
  )

  return (
    <View style={s.itemRow}>
      {showDescricao ? (
        <View style={s.itemExtraFull}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: spacing.xs,
            }}
          >
            <Text style={s.controlLabel}>Descrição{reqDescricao ? ' *' : ''}</Text>
            {removeButton}
          </View>
          <Input
            containerStyle={s.compactField}
            style={s.compactInput}
            placeholder="Descrição do item"
            defaultValue={item.descricao ?? ''}
            onEndEditing={(e) => updateStrField('descricao', e.nativeEvent.text)}
            error={errors?.descricao}
          />
        </View>
      ) : (
        <View style={s.itemHeader}>
          <Text style={s.itemName} numberOfLines={2}>
            {item.productName}
          </Text>
          {removeButton}
        </View>
      )}

      <View style={[s.itemControls, { marginTop: spacing.sm }]}>
        <View style={s.itemQty}>
          <Text style={s.controlLabel}>Qtd</Text>
          <Input
            containerStyle={s.compactField}
            style={s.compactInput}
            keyboardType="decimal-pad"
            defaultValue={fieldText('quantity', item.quantity, (n) => formatDecimalInput(n, 0, 3))}
            onChangeText={changeQty}
            onEndEditing={(e) => endQty(e.nativeEvent.text)}
          />
        </View>

        {showUnitPrice && (
          <View style={s.itemPrice}>
            <Text style={s.controlLabel}>Preço unit. (R$){reqUnitPrice ? ' *' : ''}</Text>
            <Input
              containerStyle={s.compactField}
              style={s.compactInput}
              keyboardType="decimal-pad"
              defaultValue={fieldText('unitPrice', item.unitPrice, (n) =>
                formatDecimalInput(n, 2, 2)
              )}
              onChangeText={updatePrice}
              onEndEditing={(e) => updatePrice(e.nativeEvent.text)}
              error={errors?.unitPrice}
            />
          </View>
        )}

        <View style={s.itemSubtotal}>
          <Text style={s.controlLabel}>Subtotal</Text>
          <Text style={s.subtotalValue}>R$ {fmtMoeda(cartItemSubtotal(item))}</Text>
        </View>
      </View>

      {showUnitPrice && lastPrice && onUseLastPrice && (
        <LastPriceBand item={item} lastPrice={lastPrice} onUse={onUseLastPrice} />
      )}

      {(showDiscount || showLargura || showEspessura || showTara) && (
        <View style={s.itemExtraRow}>
          {showDiscount && (
            <View style={s.itemExtraField}>
              <Text style={s.controlLabel}>Desconto (%){reqDiscount ? ' *' : ''}</Text>
              <Input
                containerStyle={s.compactField}
                style={s.compactInput}
                keyboardType="decimal-pad"
                placeholder="0"
                defaultValue={fieldText('discount', item.discount, (n) =>
                  n > 0 ? formatDecimalInput(n, 0, 2) : ''
                )}
                onChangeText={updateDiscount}
                onEndEditing={(e) => updateDiscount(e.nativeEvent.text)}
                error={errors?.discount}
              />
            </View>
          )}
          {showLargura && (
            <View style={s.itemExtraField}>
              <Text style={s.controlLabel}>Largura{reqLargura ? ' *' : ''}</Text>
              <Input
                containerStyle={s.compactField}
                style={s.compactInput}
                keyboardType="decimal-pad"
                placeholder="0"
                defaultValue={fieldText('largura', item.largura, (n) =>
                  formatDecimalInput(n, 0, 3)
                )}
                onChangeText={(text) => updateNumField('largura', text)}
                onEndEditing={(e) => updateNumField('largura', e.nativeEvent.text)}
                error={errors?.largura}
              />
            </View>
          )}
          {showEspessura && (
            <View style={s.itemExtraField}>
              <Text style={s.controlLabel}>Espessura{reqEspessura ? ' *' : ''}</Text>
              <Input
                containerStyle={s.compactField}
                style={s.compactInput}
                keyboardType="decimal-pad"
                placeholder="0"
                defaultValue={fieldText('espessura', item.espessura, (n) =>
                  formatDecimalInput(n, 0, 3)
                )}
                onChangeText={(text) => updateNumField('espessura', text)}
                onEndEditing={(e) => updateNumField('espessura', e.nativeEvent.text)}
                error={errors?.espessura}
              />
            </View>
          )}
          {showTara && (
            <View style={s.itemExtraField}>
              <Text style={s.controlLabel}>Tara{reqTara ? ' *' : ''}</Text>
              <Input
                containerStyle={s.compactField}
                style={s.compactInput}
                keyboardType="decimal-pad"
                placeholder="0"
                defaultValue={fieldText('tara', item.tara, (n) => formatDecimalInput(n, 0, 3))}
                onChangeText={(text) => updateNumField('tara', text)}
                onEndEditing={(e) => updateNumField('tara', e.nativeEvent.text)}
                error={errors?.tara}
              />
            </View>
          )}
        </View>
      )}

      {showEncolhimento && (
        <View style={s.itemExtraFull}>
          <Text style={s.controlLabel}>Encolhimento{reqEncolhimento ? ' *' : ''}</Text>
          <Input
            containerStyle={s.compactField}
            style={s.compactInput}
            placeholder="Texto"
            defaultValue={item.encolhimento ?? ''}
            onEndEditing={(e) => updateStrField('encolhimento', e.nativeEvent.text)}
            error={errors?.encolhimento}
          />
        </View>
      )}

      {showXcrav && (
        <View style={s.itemExtraFull}>
          <Text style={s.controlLabel}>Largura Crav.{reqXcrav ? ' *' : ''}</Text>
          <Button
            size="xs"
            variant={item.xcrav === '1' ? 'primary' : 'secondary'}
            style={s.xcravBtn}
            onPress={toggleXcrav}
            accessibilityRole="switch"
            accessibilityState={{ checked: item.xcrav === '1' }}
          >
            {item.xcrav === '1' ? 'Sim' : 'Não'}
          </Button>
        </View>
      )}
    </View>
  )
}

// Faixa do último preço: "Último: R$ 82,50" e "NF 004512 · 05/11/26", com
// "Usar" à direita, ou "Em uso" quando o item já está nesse preço sem desconto
function LastPriceBand({
  item,
  lastPrice,
  onUse,
}: {
  item: CartItem
  lastPrice: LastPriceItem
  onUse: () => void
}) {
  const { price, meta } = lastPriceParts(lastPrice)
  return (
    <View style={s.lastPriceBand}>
      <History size={16} color={colors.brand.primary} strokeWidth={1.5} />
      <View style={s.lastPriceTextBox}>
        <Text style={s.lastPriceLine}>
          Último: <Text style={s.lastPriceValue}>{price}</Text>
        </Text>
        <Text style={s.lastPriceMeta}>{meta}</Text>
      </View>
      {isUsingLastPrice(item, lastPrice) ? (
        <View style={s.lastPriceInUse} accessible accessibilityLabel="Último preço em uso">
          <Check size={14} color={colors.brand.primary} strokeWidth={1.5} />
          <Text style={s.lastPriceInUseText}>Em uso</Text>
        </View>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          onPress={onUse}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel={`Usar o último preço em ${item.productName}, ${price}`}
        >
          Usar
        </Button>
      )}
    </View>
  )
}
