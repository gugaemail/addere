import { Pressable, StyleSheet } from 'react-native'
import { useNavigation } from 'expo-router'
import { ChevronLeft } from 'lucide-react-native'
import { colors, spacing } from '../theme'

// Botão de voltar do cabeçalho no iOS 26+. O nativo do react-native-screens
// 4.16 (o do Expo SDK 54) desliga o toque do botão a cada volta e só o religa
// quando ela termina; se a volta não termina (arrastar para voltar e desistir,
// tocar durante a animação), o botão fica sem resposta naquela tela. A 4.17
// corrige, mas exige build nativo novo nas lojas — até lá, este botão volta
// pelo JS. O gesto de arrastar para voltar continua o nativo. No iOS 26 o
// sistema já desenha o fundo de vidro em volta: aqui vai só o ícone.
export function HeaderBackButton({ tintColor }: { tintColor?: string }) {
  const navigation = useNavigation()

  function handlePress() {
    // Toque duplo não volta duas telas: depois do primeiro, esta já saiu de foco
    if (!navigation.isFocused() || !navigation.canGoBack()) return
    navigation.goBack()
  }

  return (
    <Pressable
      testID="header-back"
      accessibilityRole="button"
      accessibilityLabel="Voltar"
      hitSlop={spacing.sm}
      onPress={handlePress}
      style={({ pressed }) => [s.button, pressed && s.pressed]}
    >
      <ChevronLeft size={24} color={tintColor ?? colors.brand.dark} strokeWidth={1.5} />
    </Pressable>
  )
}

const s = StyleSheet.create({
  button: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
})
