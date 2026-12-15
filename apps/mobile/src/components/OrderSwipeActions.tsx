import React from 'react'
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable'
import { Copy, FileText } from 'lucide-react-native'
import type { Order } from '@addere/types'
import { colors, spacing, radius, typography } from '../theme'

interface Props {
  order: Order
  onPdf: (order: Order) => void
  /** Ausente, sem o botão: o gerente acompanha a equipe, não cria pedido */
  onCopy?: (order: Order) => void
  children: React.ReactNode
}

function PdfActionButton({ onPress }: { onPress: () => void }) {
  return (
    <TouchableOpacity style={s.action} onPress={onPress} activeOpacity={0.75}>
      <FileText size={20} color={colors.neutral.white} strokeWidth={1.5} />
      <Text style={s.actionText}>PDF</Text>
    </TouchableOpacity>
  )
}

function CopyActionButton({ onPress }: { onPress: () => void }) {
  return (
    <TouchableOpacity
      testID="btn-copiar-pedido-swipe"
      style={[s.action, s.copyAction]}
      onPress={onPress}
      activeOpacity={0.75}
      accessibilityLabel="Copiar pedido"
    >
      <Copy size={20} color={colors.neutral.white} strokeWidth={1.5} />
      <Text style={s.actionText}>Copiar</Text>
    </TouchableOpacity>
  )
}

export function OrderSwipeActions({ order, onPdf, onCopy, children }: Props) {
  return (
    <ReanimatedSwipeable
      renderRightActions={() => (
        <View style={s.rightContainer}>
          <PdfActionButton onPress={() => onPdf(order)} />
          {onCopy && <CopyActionButton onPress={() => onCopy(order)} />}
        </View>
      )}
      rightThreshold={40}
      friction={2}
      overshootRight={false}
    >
      {children}
    </ReanimatedSwipeable>
  )
}

const s = StyleSheet.create({
  rightContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: spacing.sm,
    marginLeft: spacing.sm,
  },
  action: {
    backgroundColor: colors.brand.primary,
    justifyContent: 'center',
    alignItems: 'center',
    width: 68,
    height: '100%',
    borderRadius: radius.md,
    gap: spacing.xs,
  },
  copyAction: {
    backgroundColor: colors.brand.dark,
  },
  actionText: {
    color: colors.neutral.white,
    fontFamily: typography.fontFamily.sansSemibold,
    fontSize: 11,
  },
})
