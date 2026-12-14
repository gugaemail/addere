import { useEffect, useMemo, useState } from 'react'
import { FlatList, Modal, Text, TouchableOpacity, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Check, Search, X } from 'lucide-react-native'
import { colors } from '../../theme/colors'
import { spacing } from '../../theme/spacing'
import { filterPickerItems, type SearchableItem } from '../../utils/pickerSearch'
import { EmptyState } from '../ui/EmptyState'
import { Input } from '../ui/Input'
import { KeyboardInsetView } from '../ui/KeyboardAware'
import { orderFormStyles as s } from './styles'

// Folha com campo de busca do PickerField no modo SEARCH (plano 049): a lista
// inteira para rolar, filtrada a cada letra pelo nome ou pelo código. A busca
// roda sobre a lista que já está no aparelho, então funciona sem sinal.

const NONE_ID = '__none__'

export function PickerSearchSheet<T extends SearchableItem>({
  visible,
  title,
  items,
  selectedId,
  onSelect,
  onClose,
}: {
  visible: boolean
  title: string
  items: T[]
  selectedId: string | null
  onSelect: (item: T | null) => void
  onClose: () => void
}) {
  const insets = useSafeAreaInsets()
  const [term, setTerm] = useState('')

  // Ao reabrir, o termo começa vazio
  useEffect(() => {
    if (visible) setTerm('')
  }, [visible])

  const filtered = useMemo(() => filterPickerItems(items, term), [items, term])
  const typed = term.trim()
  // "— Nenhum —" só com o termo vazio: com algo digitado, a lista é o resultado
  const rows: (T | { id: string; nome: string; code?: null })[] =
    typed === '' ? [{ id: NONE_ID, nome: '— Nenhum —' }, ...filtered] : filtered

  function choose(id: string) {
    if (id === NONE_ID) onSelect(null)
    else onSelect(items.find((item) => item.id === id) ?? null)
    onClose()
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardInsetView style={[s.searchSheetOverlay, { paddingTop: insets.top + spacing.xl }]}>
        <View style={[s.searchSheet, { paddingBottom: insets.bottom + spacing.md }]}>
          <View style={s.searchSheetHeader}>
            <Text style={s.searchSheetTitle} numberOfLines={1}>
              {title}
            </Text>
            <TouchableOpacity
              onPress={onClose}
              style={s.searchSheetClose}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Fechar"
            >
              <X size={20} color={colors.brand.dark} strokeWidth={1.5} />
            </TouchableOpacity>
          </View>

          <Input
            value={term}
            onChangeText={setTerm}
            onClear={() => setTerm('')}
            autoFocus
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            placeholder="Digite o nome ou o código"
            accessibilityLabel={`Buscar ${title.toLowerCase()}`}
            leftElement={<Search size={16} color={colors.neutral.placeholder} strokeWidth={1.5} />}
          />

          <View style={s.searchSheetList}>
            <FlatList
              data={rows}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => {
                const selected = item.id === NONE_ID ? selectedId === null : item.id === selectedId
                return (
                  <TouchableOpacity
                    style={s.searchSheetRow}
                    onPress={() => choose(item.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <View style={s.searchSheetRowText}>
                      <Text style={[s.pickerItemText, selected && s.pickerItemSelected]}>
                        {item.nome}
                      </Text>
                      {item.code ? <Text style={s.searchSheetCode}>{item.code}</Text> : null}
                    </View>
                    {selected && <Check size={18} color={colors.brand.primary} strokeWidth={1.5} />}
                  </TouchableOpacity>
                )
              }}
              ListEmptyComponent={
                <EmptyState
                  illustration="orders"
                  title="Nenhuma opção encontrada"
                  subtitle={`Nada encontrado para "${typed}".`}
                />
              }
            />
          </View>
        </View>
      </KeyboardInsetView>
    </Modal>
  )
}
