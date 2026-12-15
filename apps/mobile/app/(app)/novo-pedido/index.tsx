import { useState, useCallback, useEffect, useRef } from 'react'
import { View, Text, FlatList, StyleSheet, Alert, ScrollView, Keyboard } from 'react-native'
import { useRouter, Stack } from 'expo-router'
import { ArrowLeft, ArrowRight, Copy, History, Minus, Plus, Search } from 'lucide-react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useLocalSearchParams } from 'expo-router'
import { useSyncStore } from '../../../src/store/syncStore'
import { useCliente, useClientes } from '../../../src/hooks/useClientes'
import { fetchProductsByCodes, useCatalog } from '../../../src/hooks/useCatalog'
import { usePedido } from '../../../src/hooks/usePedidos'
import { useBranches } from '../../../src/hooks/useBranches'
import { usePlan } from '../../../src/hooks/useIntel'
import { useDebouncedValue } from '../../../src/hooks/useDebounce'
import { logsImplicitVisit, submitOrder, startOrderSession } from '../../../src/utils/createOrder'
import { cartFromMix, mergeProducts, parseMixParam } from '../../../src/utils/orderPrefill'
import {
  branchForCopy,
  cartFromOrder,
  copyNotice,
  missingCodes,
  missingItemsMessage,
  termsForCustomer,
  type CopiedTerms,
} from '../../../src/utils/orderCopy'
import { searchNotice } from '../../../src/utils/localSearch'
import { withPreferredFirst } from '../../../src/utils/pickerSearch'
import { lastPriceLabel } from '../../../src/utils/lastPrice'
import { generateUuid } from '../../../src/utils/uuid'
import { branchLabel } from '../../../src/utils/branchLabel'
import { useTransportadoras } from '../../../src/hooks/useTransportadoras'
import { useCondPags } from '../../../src/hooks/useCondPags'
import { useLastPrices } from '../../../src/hooks/useLastPrices'
import { useAppConfig, useFieldVisible, useFieldRequired } from '../../../src/hooks/useFieldConfig'
import { useAuthStore } from '../../../src/store/auth.store'
import { useIntelEnabled } from '../../../src/hooks/useIntelEnabled'
import { useHasVendorCode } from '../../../src/hooks/useProfile'
import { colors, spacing, radius, typography } from '../../../src/theme'
import { Badge } from '../../../src/components/ui/Badge'
import { Button, buttonForeground } from '../../../src/components/ui/Button'
import { Card } from '../../../src/components/ui/Card'
import { EmptyState } from '../../../src/components/ui/EmptyState'
import { Input } from '../../../src/components/ui/Input'
import { KeyboardAwareScrollView } from '../../../src/components/ui/KeyboardAware'
import { LoadingState } from '../../../src/components/Skeleton'
import { PickerField } from '../../../src/components/order-form/PickerField'
import { StatusPill } from '../../../src/components/intel/StatusPill'
import { canOrderFor } from '../../../src/utils/customerBlock'
import { CartItemEditor } from '../../../src/components/order-form/CartItemEditor'
import {
  LastPriceBulkAction,
  useLastPriceCart,
} from '../../../src/components/order-form/LastPriceBulkAction'
import {
  useOrderValidation,
  useOrderFormErrors,
  changedItemFields,
} from '../../../src/components/order-form/validation'
import { orderFormStyles } from '../../../src/components/order-form/styles'
import {
  cartItemFromProduct,
  cartTotal,
  cartToOrderItems,
  repriceCart,
} from '../../../src/components/order-form/types'
import type { CartItem } from '../../../src/components/order-form/types'
import {
  productPriceForUf,
  type Branch,
  type Customer,
  type Product,
  type Transportadora,
  type CondPag,
  type CreateOrderItemInput,
  type LastPriceItem,
} from '@addere/types'
import { fmtMoeda, formatDocument } from '../../../src/utils/format'
import { getApiErrorMessage } from '../../../src/lib/errors'

type Step = 1 | 2 | 3

function StepIndicator({ current }: { current: Step }) {
  return (
    <View style={styles.steps}>
      {([1, 2, 3] as Step[]).map((s) => (
        <View key={s} style={[styles.step, current >= s && styles.stepActive]}>
          <Text style={[styles.stepText, current >= s && styles.stepTextActive]}>{s}</Text>
        </View>
      ))}
    </View>
  )
}

// ─── Step 1: Seleção de cliente e filial ─────────────────────────────────

// Cliente controlado pelo pai: vindo da Visita ele já chega escolhido (E13) e
// o vendedor só confirma a filial.
function Step1({
  selectedCustomer,
  onSelectCustomer,
  onComplete,
}: {
  selectedCustomer: Customer | null
  onSelectCustomer: (customer: Customer | null) => void
  onComplete: (customer: Customer, branch: Branch) => void
}) {
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search)
  const {
    data: customers,
    isLoading: loadingCustomers,
    isLocalSearch,
    isTruncated,
  } = useClientes(debouncedSearch || undefined)
  const { data: branches, isLoading: loadingBranches } = useBranches()
  // Busca sem sinal ou lista cortada no teto da API (plano 036)
  const notice = searchNotice({ term: debouncedSearch, isLocalSearch, isTruncated })

  if (selectedCustomer) {
    return (
      <View style={{ flex: 1 }}>
        <Card style={styles.selectedCard} onPress={() => onSelectCustomer(null)}>
          <Text style={styles.selectedCardLabel}>Cliente selecionado</Text>
          <Text style={styles.selectedCardValue}>{selectedCustomer.name}</Text>
          <View style={styles.selectedCardChange}>
            <Text style={styles.selectedCardChangeText}>Trocar</Text>
            <ArrowRight size={14} color={colors.brand.primary} strokeWidth={1.5} />
          </View>
        </Card>

        <Text style={[styles.stepTitle, { marginTop: spacing.md }]}>Selecione a filial</Text>

        {loadingBranches ? (
          <LoadingState />
        ) : (
          <FlatList
            data={branches}
            keyExtractor={(b) => b.id}
            renderItem={({ item, index }) => (
              <Card
                testID={`btn-adicionar-produto-${index}`}
                style={styles.listItem}
                onPress={() => onComplete(selectedCustomer, item)}
              >
                <Text style={styles.listItemTitle}>{item.name}</Text>
                {item.cnpj && <Text style={styles.listItemSub}>{formatDocument(item.cnpj)}</Text>}
              </Card>
            )}
            ListEmptyComponent={
              <EmptyState illustration="orders" title="Nenhuma filial encontrada" />
            }
          />
        )}
      </View>
    )
  }

  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.stepTitle}>Selecione o cliente</Text>
      <Input
        testID="input-busca-cliente"
        containerStyle={styles.input}
        placeholder="Buscar cliente..."
        value={search}
        onChangeText={setSearch}
        onClear={() => setSearch('')}
        leftElement={<Search size={16} color={colors.neutral.placeholder} strokeWidth={1.5} />}
      />
      {notice && <Text style={styles.searchNotice}>{notice}</Text>}
      {loadingCustomers ? (
        <LoadingState />
      ) : (
        <FlatList
          data={customers}
          keyExtractor={(c) => c.id}
          keyboardShouldPersistTaps="handled"

          renderItem={({ item, index }) => {
            // Bloqueado no Protheus aparece desabilitado com o selo, não some:
            // o vendedor entende por que não consegue (plano 010)
            const blocked = !canOrderFor(item)
            return (
              <Card
                testID={`resultado-cliente-${index}`}
                style={[styles.listItem, blocked && styles.listItemDisabled]}
                onPress={() => onSelectCustomer(item)}
                disabled={blocked}
              >
                <View style={styles.customerRow}>
                  <Text style={[styles.listItemTitle, { flex: 1 }]}>{item.name}</Text>
                  {blocked && <StatusPill status="BLOCKED" testID={`cliente-bloqueado-${index}`} />}
                </View>
                {item.document && (
                  <Text style={styles.listItemSub}>{formatDocument(item.document)}</Text>
                )}
                {blocked && (
                  <Text style={styles.listItemSub}>Bloqueado no Protheus — não recebe pedido</Text>
                )}
              </Card>
            )
          }}
          ListEmptyComponent={
            <EmptyState
              illustration="clients"
              title="Nenhum cliente encontrado"
              subtitle={search ? `Não encontramos clientes para "${search}".` : undefined}
            />
          }
        />
      )}
    </View>
  )
}

// ─── Step 2: Adicionar produtos ───────────────────────────────────────────

function Step2({
  cart,
  customerUf,
  lastPrices,
  onCartChange,
  onBack,
}: {
  cart: CartItem[]
  customerUf: string | null | undefined
  /** Último preço faturado por produto para o cliente (plano 050) */
  lastPrices: Map<string, LastPriceItem>
  onCartChange: (cart: CartItem[]) => void
  onBack: () => void
}) {
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search)
  const {
    data: products,
    isLoading,
    isFromCache,
    isLocalSearch,
    isTruncated,
  } = useCatalog(debouncedSearch || undefined)
  // Busca sem sinal ou lista cortada no teto da API (plano 036)
  const notice = searchNotice({ term: debouncedSearch, isLocalSearch, isTruncated })

  function addToCart(product: Product) {
    const existing = cart.find((i) => i.productId === product.id)
    if (existing) {
      onCartChange(
        cart.map((i) => (i.productId === product.id ? { ...i, quantity: i.quantity + 1 } : i))
      )
    } else {
      onCartChange([...cart, cartItemFromProduct(product, customerUf)])
    }
  }

  function removeFromCart(productId: string) {
    onCartChange(cart.filter((i) => i.productId !== productId))
  }

  function updateQty(productId: string, qty: number) {
    if (qty <= 0) {
      removeFromCart(productId)
      return
    }
    onCartChange(cart.map((i) => (i.productId === productId ? { ...i, quantity: qty } : i)))
  }

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Text style={styles.stepTitle}>Adicionar produtos</Text>
        {isFromCache && (
          <View style={styles.cacheBadge}>
            <Badge testID="cache-badge" variant="warning">
              cache
            </Badge>
          </View>
        )}
      </View>
      <Input
        containerStyle={styles.input}
        placeholder="Buscar produto..."
        value={search}
        onChangeText={setSearch}
        onClear={() => setSearch('')}
        leftElement={<Search size={16} color={colors.neutral.placeholder} strokeWidth={1.5} />}
      />

      {cart.length > 0 && (
        <View style={styles.cartBox}>
          <Text style={styles.cartTitle}>Carrinho ({cart.length})</Text>
          <ScrollView style={styles.cartList} nestedScrollEnabled>
            {cart.map((item) => (
              <View key={item.productId} style={styles.cartRow}>
                <Text style={styles.cartName} numberOfLines={1}>
                  {item.productName}
                </Text>
                <View style={styles.qtyRow}>
                  <Button
                    variant="ghost"
                    size="xs"
                    onPress={() => updateQty(item.productId, item.quantity - 1)}
                    icon={<Minus size={16} color={buttonForeground.ghost} strokeWidth={1.5} />}
                    accessibilityLabel="Diminuir quantidade"
                  />
                  <Text style={styles.qtyNum}>{item.quantity}</Text>
                  <Button
                    variant="ghost"
                    size="xs"
                    onPress={() => updateQty(item.productId, item.quantity + 1)}
                    icon={<Plus size={16} color={buttonForeground.ghost} strokeWidth={1.5} />}
                    accessibilityLabel="Aumentar quantidade"
                  />
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      {notice && <Text style={styles.searchNotice}>{notice}</Text>}

      {isLoading ? (
        <LoadingState />
      ) : (
        <FlatList
          testID="produto-lista"
          data={products}
          keyExtractor={(p) => p.id}
          keyboardShouldPersistTaps="handled"

          renderItem={({ item, index }) => {
            const last = lastPrices.get(item.id)
            return (
              <Card
                testID={`produto-${index}`}
                style={styles.listItem}
                onPress={() => addToCart(item)}
              >
                <Text style={styles.listItemTitle}>{item.name}</Text>
                <Text style={styles.listItemSub}>
                  R$ {fmtMoeda(productPriceForUf(item, customerUf))} / {item.unit}
                </Text>
                {last && (
                  <View style={orderFormStyles.catalogLastPrice}>
                    <History size={12} color={colors.neutral.textSub} strokeWidth={1.5} />
                    <Text style={orderFormStyles.catalogLastPriceText} numberOfLines={1}>
                      {lastPriceLabel(last)}
                    </Text>
                  </View>
                )}
              </Card>
            )
          }}
          ListEmptyComponent={
            <EmptyState
              illustration="products"
              title="Nenhum produto encontrado"
              subtitle={search ? `Não encontramos produtos para "${search}".` : undefined}
            />
          }
        />
      )}

      <Button
        variant="secondary"
        style={styles.backBtn}
        onPress={onBack}
        icon={<ArrowLeft size={16} color={buttonForeground.secondary} strokeWidth={1.5} />}
      >
        Voltar
      </Button>
    </View>
  )
}

// ─── Step 3: Resumo e confirmação (editável) ──────────────────────────────

function Step3({
  customer,
  branch,
  cart,
  mennota,
  notes,
  transportadora,
  condPag,
  lastPrices,
  onCartChange,
  onMennotaChange,
  onNotesChange,
  onTransportChange,
  onCondChange,
  onConfirm,
  onBack,
  onCancel,
  isLoading,
}: {
  customer: Customer
  branch: Branch
  cart: CartItem[]
  mennota: string
  notes: string
  transportadora: Transportadora | null
  condPag: CondPag | null
  lastPrices: Map<string, LastPriceItem>
  onCartChange: (cart: CartItem[]) => void
  onMennotaChange: (mennota: string) => void
  onNotesChange: (notes: string) => void
  onTransportChange: (t: Transportadora | null) => void
  onCondChange: (c: CondPag | null) => void
  onConfirm: () => void
  onBack: () => void
  onCancel: () => void
  isLoading: boolean
}) {
  const { data: transportadoras = [], isLoading: loadingTransp } = useTransportadoras()
  const { data: condPags = [], isLoading: loadingCond } = useCondPags()
  // Filiais ativas: distinguem no resumo duas filiais de mesmo nome
  const { data: branches = [] } = useBranches()
  const { pickers } = useAppConfig()
  const permissions = useAuthStore((s) => s.permissions)
  const canChangeCarrier = permissions.includes('orders.change_carrier')
  const canChangePaymentTerms = permissions.includes('orders.change_payment_terms')
  const showTransportadora = useFieldVisible('order.transportadora')
  const showCondPag = useFieldVisible('order.condPag')
  const showMennota = useFieldVisible('order.mennota')
  const showNotes = useFieldVisible('order.notes')

  const reqTransportadora = useFieldRequired('order.transportadora')
  const reqCondPag = useFieldRequired('order.condPag')
  const reqMennota = useFieldRequired('order.mennota')
  const reqNotes = useFieldRequired('order.notes')

  const validate = useOrderValidation({
    emptyCart: 'Adicione pelo menos um produto antes de confirmar.',
    transportadora: 'Selecione uma transportadora antes de confirmar.',
    condPag: 'Selecione uma condição de pagamento antes de confirmar.',
  })

  // Erros de validação exibidos inline (limpos campo a campo conforme o usuário edita)
  const {
    errors,
    setErrors,
    clearError,
    clearItemErrors,
    hasErrors: showErrorSummary,
  } = useOrderFormErrors()

  // Último preço do cliente (plano 050): "Usar" num item ou em todos
  const lastPriceCart = useLastPriceCart({
    cart,
    prices: lastPrices,
    onCartChange,
    onItemUpdated: (before, after) =>
      clearItemErrors(before.productId, changedItemFields(before, after)),
  })

  const total = cartTotal(cart)

  // Na folha com busca (plano 049), a condição padrão do cliente vai para o topo
  const condPagItems = condPags.map((c) => ({ id: c.id, nome: c.nome, code: c.protheusCode }))
  const preferredCondPagId = customer.condPagPadrao
    ? (condPags.find((c) => c.protheusCode === customer.condPagPadrao)?.id ?? null)
    : null
  const condPagOptions =
    pickers.paymentTerms === 'SEARCH'
      ? withPreferredFirst(condPagItems, preferredCondPagId)
      : condPagItems

  function handleCancel() {
    Alert.alert('Cancelar pedido', 'Tem certeza que deseja cancelar? Os dados serão perdidos.', [
      { text: 'Não', style: 'cancel' },
      { text: 'Sim, cancelar', style: 'destructive', onPress: onCancel },
    ])
  }

  function handleConfirmWithValidation() {
    // Fecha o teclado antes de validar (plano 021): o carrinho já tem o último
    // valor digitado (o editor grava a cada mudança)
    Keyboard.dismiss()
    const result = validate({ cart, transportadora, condPag, mennota, notes })
    setErrors(result.errors)
    if (!result.ok) return
    onConfirm()
  }

  return (
    <KeyboardAwareScrollView testID="scroll-confirmacao">
      <Text style={styles.stepTitle}>Resumo do pedido</Text>

      <Card style={styles.summaryBox}>
        <Text style={styles.summaryLabel}>Cliente</Text>
        <Text style={styles.summaryValue}>{customer.name}</Text>
      </Card>

      <Card style={styles.summaryBox}>
        <Text style={styles.summaryLabel}>Filial</Text>
        <Text style={styles.summaryValue}>{branchLabel(branch, branches)}</Text>
      </Card>

      <Card style={styles.summaryBox}>
        <Text style={styles.summaryLabel}>Itens</Text>
        {cart.length === 0 && (
          <Text style={styles.empty}>Nenhum item. Volte e adicione produtos.</Text>
        )}
        <LastPriceBulkAction
          pending={lastPriceCart.pending}
          result={lastPriceCart.result}
          onPress={lastPriceCart.confirmApplyToAll}
        />
        {cart.map((item) => (
          <CartItemEditor
            key={`${item.productId}:${lastPriceCart.revision}`}
            item={item}
            errors={errors.items[item.productId]}
            lastPrice={lastPrices.get(item.productId)}
            onUseLastPrice={() => lastPriceCart.applyToItem(item.productId)}
            onChange={(updated) => {
              clearItemErrors(item.productId, changedItemFields(item, updated))
              onCartChange(cart.map((i) => (i.productId === item.productId ? updated : i)))
            }}
            onRemove={() => {
              clearItemErrors(item.productId)
              onCartChange(cart.filter((i) => i.productId !== item.productId))
            }}
          />
        ))}
      </Card>

      {showTransportadora && (
        <PickerField
          label={reqTransportadora ? 'Transportadora *' : 'Transportadora'}
          selected={transportadora ? { id: transportadora.id, nome: transportadora.nome } : null}
          items={transportadoras.map((t) => ({ id: t.id, nome: t.nome, code: t.protheusCode }))}
          mode={pickers.carrier}
          onSelect={(item) => {
            clearError('transportadora')
            onTransportChange(item ? (transportadoras.find((t) => t.id === item.id) ?? null) : null)
          }}
          loading={loadingTransp}
          disabled={!canChangeCarrier}
          error={errors.transportadora}
        />
      )}

      {showCondPag && (
        <PickerField
          label={reqCondPag ? 'Cond. Pagamento *' : 'Cond. Pagamento'}
          selected={condPag ? { id: condPag.id, nome: condPag.nome } : null}
          items={condPagOptions}
          mode={pickers.paymentTerms}
          onSelect={(item) => {
            clearError('condPag')
            onCondChange(item ? (condPags.find((c) => c.id === item.id) ?? null) : null)
          }}
          loading={loadingCond}
          disabled={!canChangePaymentTerms}
          error={errors.condPag}
        />
      )}

      {showMennota && (
        <Card style={styles.summaryBox}>
          <Text style={styles.summaryLabel}>Obs. Nota Fiscal{reqMennota ? ' *' : ''}</Text>
          <Input
            containerStyle={orderFormStyles.notesField}
            style={orderFormStyles.notesInput}
            placeholder="Mensagem para a nota fiscal (opcional)..."
            value={mennota}
            onChangeText={(text) => {
              clearError('mennota')
              onMennotaChange(text)
            }}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
            error={errors.mennota}
          />
        </Card>
      )}

      {showNotes && (
        <Card style={styles.summaryBox}>
          <Text style={styles.summaryLabel}>Obs. Interna{reqNotes ? ' *' : ''}</Text>
          <Input
            containerStyle={orderFormStyles.notesField}
            style={orderFormStyles.notesInput}
            placeholder="Observação interna (não sai na nota)..."
            value={notes}
            onChangeText={(text) => {
              clearError('notes')
              onNotesChange(text)
            }}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
            error={errors.notes}
          />
        </Card>
      )}

      <Card style={[styles.summaryBox, { flexDirection: 'row', justifyContent: 'space-between' }]}>
        <Text style={styles.totalLabel}>Total</Text>
        <Text style={styles.totalValue}>R$ {fmtMoeda(total)}</Text>
      </Card>

      {showErrorSummary && (
        <Text style={orderFormStyles.formError} accessibilityLiveRegion="polite">
          {errors.form ?? 'Corrija os campos destacados antes de confirmar.'}
        </Text>
      )}

      <Button
        testID="btn-confirmar-pedido"
        size="lg"
        style={styles.confirmBtn}
        onPress={handleConfirmWithValidation}
        loading={isLoading}
        disabled={cart.length === 0}
      >
        Confirmar pedido
      </Button>

      <Button
        variant="secondary"
        style={styles.backBtn}
        onPress={onBack}
        disabled={isLoading}
        icon={<ArrowLeft size={16} color={buttonForeground.secondary} strokeWidth={1.5} />}
      >
        Voltar
      </Button>

      <Button
        variant="ghostDanger"
        style={styles.cancelBtn}
        onPress={handleCancel}
        disabled={isLoading}
      >
        Cancelar
      </Button>
    </KeyboardAwareScrollView>
  )
}

// ─── Tela principal ───────────────────────────────────────────────────────

export default function NovoPedidoScreen() {
  const router = useRouter()
  const [step, setStep] = useState<Step>(1)
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [branch, setBranch] = useState<Branch | null>(null)
  const [cart, setCart] = useState<CartItem[]>([])
  // Último preço faturado por produto para o cliente escolhido (plano 050)
  const lastPrices = useLastPrices(customer?.id)
  const [mennota, setMennota] = useState('')
  const [notes, setNotes] = useState('')
  const [transportadora, setTransportadora] = useState<Transportadora | null>(null)
  const [condPag, setCondPag] = useState<CondPag | null>(null)

  const [isPending, setIsPending] = useState(false)
  const { data: transportadoras = [] } = useTransportadoras()
  const { data: condPags = [] } = useCondPags()
  // Mesmas chaves de cache que Step1/Step2 usam com a busca vazia — nenhuma
  // requisição a mais, e funciona offline como o resto do formulário.
  const { data: allCustomers } = useClientes()
  const { data: allBranches } = useBranches()
  const { data: allProducts } = useCatalog()
  // Plano do dia, só para casar a visita implícita (sem check-in) com o
  // planItemId certo quando o cliente do pedido estiver nele (plano 006).
  // Mesma chave de cache que a tela de Rota usa — nenhuma requisição a mais.
  const { data: plan } = usePlan()
  const intelEnabled = useIntelEnabled()
  const hasVendorCode = useHasVendorCode()

  // Reseta o formulário toda vez que a tela ganha foco.
  // Necessário porque o Tab Navigator mantém a tela montada em memória
  // mesmo quando não está visível (href: null no _layout).
  // Vindo da Visita (E12/E13): pré-seleciona o cliente e liga o pedido à visita
  const visitParams = useLocalSearchParams<{
    customerId?: string
    visitClientId?: string
    mix?: string
  }>()
  const cameFromVisit = !!visitParams.visitClientId
  // Copiar pedido (lista ou detalhe do pedido): o original vira o formulário.
  // O copyKey muda a cada toque em "Copiar"
  const copyParams = useLocalSearchParams<{ copyOrderId?: string; copyKey?: string }>()
  const copyOrderId = cameFromVisit ? undefined : copyParams.copyOrderId || undefined
  const isCopy = !!copyOrderId
  const copiedOrderQuery = usePedido(copyOrderId ?? '')
  const copiedOrder = copiedOrderQuery.data
  // Transportadora e condição do pedido copiado, presas ao cliente dele
  const copiedTermsRef = useRef<CopiedTerms | null>(null)
  // Faixa do topo do carrinho: de que pedido veio a cópia
  const [copySource, setCopySource] = useState<string | null>(null)
  const permissions = useAuthStore((s) => s.permissions)
  const canChangeCarrier = permissions.includes('orders.change_carrier')
  const canChangePaymentTerms = permissions.includes('orders.change_payment_terms')
  const networkAvailable = useSyncStore((s) => s.networkAvailable)
  // Cliente da visita ou do pedido copiado fora dos 500 da lista salva (plano
  // 036): busca o detalhe, na mesma chave do useCliente. Só quando a lista já
  // carregou e não tem o cliente — com ele na lista, nenhuma requisição a mais.
  const prefillCustomerId = cameFromVisit ? visitParams.customerId : copiedOrder?.customer.id
  const needCustomerDetail =
    (cameFromVisit || isCopy) &&
    !!prefillCustomerId &&
    !!allCustomers &&
    !allCustomers.some((c) => c.id === prefillCustomerId)
  const customerDetail = useCliente(needCustomerDetail ? (prefillCustomerId ?? '') : '')
  // Produtos do mix buscados por código (fora dos 500 da lista): entram na
  // reprecificação por UF junto com o catálogo
  const [extraProducts, setExtraProducts] = useState<Product[]>([])

  useFocusEffect(
    useCallback(() => {
      // Com params de visita ou de cópia o formulário NÃO reseta — perderia o
      // contexto (o preenchimento é dos efeitos abaixo)
      if (cameFromVisit || isCopy) {
        startOrderSession()
        return
      }
      setStep(1)
      setCustomer(null)
      setBranch(null)
      setCart([])
      setMennota('')
      setNotes('')
      setTransportadora(null)
      setCondPag(null)
      setIsPending(false)
      setCopySource(null)
      copiedTermsRef.current = null
      // Marca o início da sessão de pedido para medir a duração no tracking
      startOrderSession()
    }, [cameFromVisit, isCopy])
  )

  // Pré-preenche cliente, filial e mix quando o pedido nasce de uma visita.
  // A chave inclui o clientId da visita: abrir outra visita refaz o preenchimento
  // em vez de reaproveitar o carrinho da anterior (a tela fica montada no tab).
  const prefilledKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!cameFromVisit || !visitParams.customerId) return
    const key = `${visitParams.visitClientId}|${visitParams.customerId}|${visitParams.mix ?? ''}`
    if (prefilledKeyRef.current === key) return

    // Espera o que a navegação pediu: sem o cliente não há pedido, e preencher
    // antes do catálogo deixaria o carrinho vazio sem o vendedor entender.
    if (!allCustomers) return
    const target = allCustomers.find((c) => c.id === visitParams.customerId) ?? customerDetail.data
    if (!target) {
      // Fora da lista salva e sem como buscar: avisa em vez de deixar o
      // formulário em branco sem explicação
      if (!networkAvailable || customerDetail.isError) {
        prefilledKeyRef.current = key
        const answered = !!(customerDetail.error as { response?: unknown } | null)?.response
        const back = [{ text: 'OK', onPress: () => router.back() }]
        if (networkAvailable && answered) {
          Alert.alert(
            'Não foi possível abrir o cliente',
            getApiErrorMessage(customerDetail.error),
            back
          )
        } else {
          Alert.alert(
            'Cliente fora do que está salvo no aparelho',
            'Conecte-se para abrir o pedido deste cliente.',
            back
          )
        }
      }
      return
    }
    if (!allBranches) return
    const codes = parseMixParam(visitParams.mix)
    if (codes.length > 0 && !allProducts) return

    prefilledKeyRef.current = key
    // Pedido da visita não é cópia: sem a faixa nem as condições da anterior
    copiedTermsRef.current = null
    setCopySource(null)
    // Bloqueado depois que o plano foi gerado (o item ainda tinha "Cheguei"):
    // não pré-seleciona — pularia o seletor, onde ele fica desabilitado, e a
    // API recusaria o pedido no fim (plano 010)
    if (!canOrderFor(target)) {
      Alert.alert(
        'Cliente bloqueado',
        'Cliente bloqueado no Protheus — não é possível fazer pedido.',
        [{ text: 'OK', onPress: () => router.back() }]
      )
      return
    }
    const { cart: mixCart, missing } = cartFromMix(codes, allProducts ?? [], target.uf)

    setCustomer(target)
    setCart(mixCart)
    setMennota('')
    setNotes('')
    setIsPending(false)
    // Uma filial só: nada a escolher, vai direto para os produtos. Com mais de
    // uma, para no passo 1 com o cliente já marcado.
    const onlyBranch = allBranches.length === 1 ? allBranches[0] : null
    setBranch(onlyBranch)
    setStep(onlyBranch ? 2 : 1)

    if (missing.length === 0) return
    const alertMissing = (codesLeft: string[]) =>
      Alert.alert(
        'Parte do mix não entrou',
        `Sem no catálogo do app: ${codesLeft.join(', ')}. Os demais já estão no carrinho.`
      )
    if (!networkAvailable) {
      alertMissing(missing)
      return
    }
    // Código fora dos 500 da lista salva (plano 036): busca no servidor e
    // junta ao carrinho; o alerta fica só para o que faltar depois disso
    fetchProductsByCodes(missing)
      .then((fetched) => {
        if (prefilledKeyRef.current !== key) return
        const merged = mergeProducts(allProducts ?? [], fetched)
        const { cart: found, missing: stillMissing } = cartFromMix(missing, merged, target.uf)
        if (fetched.length > 0) setExtraProducts((prev) => mergeProducts(prev, fetched))
        if (found.length > 0) setCart((prev) => [...prev, ...found])
        if (stillMissing.length > 0) alertMissing(stillMissing)
      })
      .catch(() => {
        if (prefilledKeyRef.current === key) alertMissing(missing)
      })
  }, [
    cameFromVisit,
    visitParams.customerId,
    visitParams.visitClientId,
    visitParams.mix,
    allCustomers,
    customerDetail.data,
    customerDetail.isError,
    customerDetail.error,
    networkAvailable,
    allBranches,
    allProducts,
    router,
  ])

  // O preço de tabela depende da UF do cliente: voltar ao passo 1 e trocar o
  // cliente reprecifica o carrinho para a UF nova
  const pricedUfRef = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!customer) return
    const fromUf = pricedUfRef.current
    pricedUfRef.current = customer.uf
    if (fromUf === undefined || fromUf === customer.uf) return
    setCart((prev) =>
      repriceCart(prev, mergeProducts(allProducts ?? [], extraProducts), fromUf, customer.uf)
    )
  }, [customer, allProducts, extraProducts])

  // Auto-preenche transportadora e condPag a partir dos padrões do cliente.
  // Na cópia, valem as do pedido copiado enquanto o cliente for o dele
  // (utils/orderCopy)
  useEffect(() => {
    if (!customer) return
    const terms = termsForCustomer({
      customer,
      transportadoras,
      condPags,
      copied: copiedTermsRef.current,
      canChangeCarrier,
      canChangePaymentTerms,
    })
    setTransportadora(terms.transportadora)
    setCondPag(terms.condPag)
  }, [customer, transportadoras, condPags, canChangeCarrier, canChangePaymentTerms])

  // Id do pedido gerado no app (plano 026): vai na tentativa e na fila, e o
  // reenvio devolve o pedido já criado em vez de criar outro. Só muda depois
  // de um envio que deu certo (ou ficou na fila): tocar em "Confirmar" de novo
  // depois de um erro é reenviar o MESMO pedido.
  const clientRequestIdRef = useRef(generateUuid())

  // Copiar pedido: cliente, filial, itens (com os preços e descontos do
  // original), transportadora, condição e observações. Espera o pedido, o
  // cliente, as filiais e o catálogo; preenche uma vez por copyKey.
  useEffect(() => {
    if (!copyOrderId) return
    const key = `copy|${copyOrderId}|${copyParams.copyKey ?? ''}`
    if (prefilledKeyRef.current === key) return
    const back = [{ text: 'OK', onPress: () => router.back() }]

    if (!copiedOrder) {
      // Sem o pedido no aparelho e sem sinal, a busca fica parada: avisa em
      // vez de deixar o formulário em branco sem explicação
      const offline = copiedOrderQuery.fetchStatus === 'paused'
      if (copiedOrderQuery.isError || offline) {
        prefilledKeyRef.current = key
        Alert.alert(
          'Não foi possível copiar o pedido',
          offline
            ? 'Conecte-se para abrir o pedido e copiá-lo.'
            : getApiErrorMessage(copiedOrderQuery.error),
          back
        )
      }
      return
    }

    if (!allCustomers) return
    const target = allCustomers.find((c) => c.id === copiedOrder.customer.id) ?? customerDetail.data
    if (!target) {
      if (!networkAvailable || customerDetail.isError) {
        prefilledKeyRef.current = key
        const answered = !!(customerDetail.error as { response?: unknown } | null)?.response
        if (networkAvailable && answered) {
          Alert.alert(
            'Não foi possível copiar o pedido',
            getApiErrorMessage(customerDetail.error),
            back
          )
        } else {
          Alert.alert(
            'Cliente fora do que está salvo no aparelho',
            'Conecte-se para copiar o pedido deste cliente.',
            back
          )
        }
      }
      return
    }
    if (!allBranches || !allProducts) return

    prefilledKeyRef.current = key
    // Bloqueado no Protheus depois do pedido original: a API recusaria a cópia
    if (!canOrderFor(target)) {
      Alert.alert(
        'Cliente bloqueado',
        'Cliente bloqueado no Protheus — não é possível fazer pedido.',
        back
      )
      return
    }

    const { cart: copiedCart, missing } = cartFromOrder(
      copiedOrder.items,
      mergeProducts(allProducts, extraProducts)
    )
    const copied: CopiedTerms = {
      customerId: target.id,
      transportId: copiedOrder.transportadora?.id ?? null,
      condId: copiedOrder.condPag?.id ?? null,
    }
    copiedTermsRef.current = copied
    const terms = termsForCustomer({
      customer: target,
      transportadoras,
      condPags,
      copied,
      canChangeCarrier,
      canChangePaymentTerms,
    })
    // O carrinho já vem nos preços do pedido: a reprecificação por UF compara
    // com este cliente, não com o da sessão anterior da tela
    pricedUfRef.current = target.uf
    // Pedido novo, id novo: nunca o de uma tentativa anterior desta tela (plano 026)
    clientRequestIdRef.current = generateUuid()

    setCustomer(target)
    setCart(copiedCart)
    setMennota(copiedOrder.mennota ?? '')
    setNotes(copiedOrder.notes ?? '')
    setTransportadora(terms.transportadora)
    setCondPag(terms.condPag)
    setIsPending(false)
    setCopySource(copyNotice(copiedOrder))
    // Filial do pedido, se ainda ativa (ou a única): vai direto ao carrinho.
    // Senão para no passo 1, com o cliente já marcado, para escolher a filial
    const copiedBranch = branchForCopy(copiedOrder.branch?.id, allBranches)
    setBranch(copiedBranch)
    setStep(copiedBranch ? 2 : 1)

    if (missing.length === 0) return
    const alertMissing = (left: typeof missing) =>
      Alert.alert('Parte do pedido não foi copiada', missingItemsMessage(left))
    const codes = missingCodes(missing)
    if (!networkAvailable || codes.length === 0) {
      alertMissing(missing)
      return
    }
    // Produto fora dos 500 da lista salva (plano 036): busca por código e
    // junta ao carrinho; o aviso fica só para o que faltar depois disso
    fetchProductsByCodes(codes)
      .then((fetched) => {
        if (prefilledKeyRef.current !== key) return
        const { cart: found, missing: stillMissing } = cartFromOrder(missing, fetched)
        if (fetched.length > 0) setExtraProducts((prev) => mergeProducts(prev, fetched))
        if (found.length > 0) setCart((prev) => [...prev, ...found])
        if (stillMissing.length > 0) alertMissing(stillMissing)
      })
      .catch(() => {
        if (prefilledKeyRef.current === key) alertMissing(missing)
      })
  }, [
    copyOrderId,
    copyParams.copyKey,
    copiedOrder,
    copiedOrderQuery.fetchStatus,
    copiedOrderQuery.isError,
    copiedOrderQuery.error,
    allCustomers,
    customerDetail.data,
    customerDetail.isError,
    customerDetail.error,
    networkAvailable,
    allBranches,
    allProducts,
    extraProducts,
    transportadoras,
    condPags,
    canChangeCarrier,
    canChangePaymentTerms,
    router,
  ])

  function handleStep1Complete(c: Customer, b: Branch) {
    setCustomer(c)
    setBranch(b)
    setStep(2)
  }

  async function handleConfirm() {
    if (!customer || !branch || cart.length === 0) return

    setIsPending(true)

    const items: CreateOrderItemInput[] = cartToOrderItems(cart)

    try {
      const result = await submitOrder({
        customerId: customer.id,
        branchId: branch.id,
        items,
        mennota: mennota || undefined,
        notes: notes || undefined,
        transportId: transportadora?.id,
        condId: condPag?.id,
        clientRequestId: clientRequestIdRef.current,
      })

      setIsPending(false)
      // Enviado ou na fila: o próximo pedido desta tela é outro pedido
      if (result.synced || result.queued) clientRequestIdRef.current = generateUuid()

      // O servidor dá 422 em orderId de pedido que não é do próprio usuário
      // (assertOwnOrder) — nunca mande um id local de pedido offline.
      const serverOrderId = result.data?.id

      if (visitParams.visitClientId) {
        // Pedido nascido de uma visita (E12): registra o resultado ORDER na fila
        useSyncStore.getState().enqueue('visitResult', {
          clientId: visitParams.visitClientId,
          result: 'ORDER',
          leftAt: new Date().toISOString(),
          ...(serverOrderId ? { orderId: serverOrderId } : {}),
        })
      } else if (
        logsImplicitVisit({
          intelEnabled,
          hasVendorCode,
          protheusCode: customer.protheusCode,
          loja: customer.loja,
        })
      ) {
        // Sem check-in prévio (plano 006): o pedido passa a valer como
        // check-in. Visita implícita, sem GPS e sem duração — o servidor
        // deduplica por dia civil, então não vira visita extra se o
        // vendedor já tinha dado "Cheguei" nesse cliente hoje.
        const planItem = plan?.items.find(
          (item) => item.customerCode === customer.protheusCode && item.loja === customer.loja
        )
        useSyncStore.getState().enqueue('visit', {
          clientId: generateUuid(),
          customerCode: customer.protheusCode,
          loja: customer.loja,
          arrivedAt: new Date().toISOString(),
          result: 'ORDER',
          source: 'ORDER',
          lat: null,
          lng: null,
          accuracyM: null,
          leftAt: null,
          planItemId: planItem?.id ?? null,
          ...(serverOrderId ? { orderId: serverOrderId } : {}),
        })
      }

      if (result.synced) {
        Alert.alert('Pedido criado', 'Pedido salvo com sucesso!', [
          { text: 'OK', onPress: () => router.replace('/(app)/pedidos') },
        ])
      } else {
        Alert.alert(
          'Pedido salvo offline',
          'Sem conexão. O pedido foi salvo e será enviado automaticamente ao reconectar.',
          [{ text: 'OK', onPress: () => router.replace('/(app)/pedidos') }]
        )
      }
    } catch (err: unknown) {
      setIsPending(false)
      Alert.alert(
        'Erro ao criar pedido',
        getApiErrorMessage(err, 'Verifique os dados e tente novamente.')
      )
    }
  }

  const stepLabel = ['Selecionar cliente / filial', 'Adicionar produtos', 'Confirmar']

  return (
    <View style={{ flex: 1, backgroundColor: colors.neutral.bg }}>
      <Stack.Screen options={{ title: `Novo pedido — ${stepLabel[step - 1]}` }} />
      <StepIndicator current={step} />

      <View style={{ flex: 1, padding: spacing.md }}>
        {step === 1 && (
          <Step1
            selectedCustomer={customer}
            onSelectCustomer={setCustomer}
            onComplete={handleStep1Complete}
          />
        )}
        {step === 2 && (
          <View style={{ flex: 1 }}>
            {copySource && (
              <View style={styles.copyNotice} testID="copy-notice">
                <Copy size={16} color={colors.brand.primary} strokeWidth={1.5} />
                <Text style={styles.copyNoticeText}>{copySource}</Text>
              </View>
            )}
            <Step2
              cart={cart}
              customerUf={customer?.uf}
              lastPrices={lastPrices}
              onCartChange={setCart}
              onBack={() => setStep(1)}
            />
            <Button
              testID="btn-proximo-step"
              size="lg"
              style={styles.confirmBtn}
              disabled={cart.length === 0}
              onPress={() => setStep(3)}
              iconPosition="right"
              icon={<ArrowRight size={16} color={buttonForeground.primary} strokeWidth={1.5} />}
            >
              Próximo
            </Button>
          </View>
        )}
        {step === 3 && customer && branch && (
          <Step3
            customer={customer}
            branch={branch}
            cart={cart}
            mennota={mennota}
            notes={notes}
            transportadora={transportadora}
            condPag={condPag}
            lastPrices={lastPrices}
            onCartChange={setCart}
            onMennotaChange={setMennota}
            onNotesChange={setNotes}
            onTransportChange={setTransportadora}
            onCondChange={setCondPag}
            onConfirm={handleConfirm}
            onBack={() => setStep(2)}
            onCancel={() => router.back()}
            isLoading={isPending}
          />
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  steps: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.md,
    backgroundColor: colors.neutral.white,
    borderBottomWidth: 1,
    borderBottomColor: colors.neutral.border,
  },
  step: {
    width: 32,
    height: 32,
    borderRadius: radius.full,
    backgroundColor: colors.neutral.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepActive: { backgroundColor: colors.brand.primary },
  stepText: { fontFamily: typography.fontFamily.bodyBold, color: colors.neutral.textSub },
  stepTextActive: { color: colors.neutral.white },
  stepTitle: {
    fontFamily: typography.fontFamily.sansBold,
    fontSize: 16,
    color: colors.brand.dark,
    marginBottom: spacing.md,
  },
  cacheBadge: { marginBottom: spacing.md },
  input: { marginBottom: spacing.sm },
  listItem: { marginBottom: spacing.sm },
  listItemDisabled: { opacity: 0.6 },
  customerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  listItemTitle: {
    fontFamily: typography.fontFamily.sansSemibold,
    fontSize: 14,
    color: colors.brand.dark,
  },
  listItemSub: {
    fontFamily: typography.fontFamily.body,
    fontSize: 12,
    color: colors.neutral.textSub,
    marginTop: spacing.xs,
  },
  searchNotice: {
    fontFamily: typography.fontFamily.body,
    fontSize: 12,
    color: colors.neutral.textSub,
    marginBottom: spacing.sm,
  },
  cartBox: {
    backgroundColor: colors.brand.tint,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  cartList: { maxHeight: 160 },
  cartTitle: {
    fontFamily: typography.fontFamily.sansBold,
    fontSize: 13,
    color: colors.brand.primary,
    marginBottom: spacing.sm,
  },
  cartRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.xs,
  },
  cartName: {
    flex: 1,
    fontFamily: typography.fontFamily.body,
    fontSize: 13,
    color: colors.brand.dark,
  },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  qtyNum: {
    fontFamily: typography.fontFamily.sansBold,
    fontSize: 14,
    minWidth: 20,
    textAlign: 'center',
    color: colors.brand.dark,
  },
  empty: {
    fontFamily: typography.fontFamily.body,
    color: colors.neutral.textSub,
    textAlign: 'center',
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  summaryBox: { borderRadius: radius.md, marginBottom: spacing.sm },
  summaryLabel: {
    fontFamily: typography.fontFamily.body,
    fontSize: 12,
    color: colors.neutral.textSub,
    marginBottom: spacing.sm,
  },
  summaryValue: {
    fontFamily: typography.fontFamily.sansSemibold,
    fontSize: 15,
    color: colors.brand.dark,
  },
  totalLabel: {
    fontFamily: typography.fontFamily.sansBold,
    fontSize: 16,
    color: colors.brand.dark,
  },
  totalValue: {
    fontFamily: typography.fontFamily.sansBold,
    fontSize: 20,
    color: colors.brand.primary,
  },
  confirmBtn: { marginTop: spacing.md },
  copyNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.brand.tint,
    borderRadius: radius.md,
    padding: spacing.sm,
    marginBottom: spacing.sm,
  },
  copyNoticeText: {
    flex: 1,
    fontFamily: typography.fontFamily.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.brand.dark,
  },
  backBtn: { marginTop: spacing.sm, backgroundColor: colors.neutral.white },
  cancelBtn: { marginTop: spacing.xs, marginBottom: spacing.lg },
  selectedCard: {
    backgroundColor: colors.brand.tint,
    borderColor: colors.brand.tint,
    borderRadius: radius.md,
  },
  selectedCardLabel: {
    fontFamily: typography.fontFamily.body,
    fontSize: 11,
    color: colors.neutral.textSub,
    marginBottom: spacing.xs,
  },
  selectedCardValue: {
    fontFamily: typography.fontFamily.sansBold,
    fontSize: 15,
    color: colors.brand.dark,
  },
  selectedCardChange: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  selectedCardChangeText: {
    fontFamily: typography.fontFamily.body,
    fontSize: 12,
    color: colors.brand.primary,
  },
})
