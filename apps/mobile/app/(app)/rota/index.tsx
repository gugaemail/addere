// Plano do dia (E13/Fase 2) — lista de paradas do ranking com edição
// (arrasto, setas, tirar do dia), check-in e navegação. Toggle Lista/Mapa e
// atalho para a Semana (E18). Funciona do cache offline.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native'
import DraggableFlatList, {
  ScaleDecorator,
  type DragEndParams,
  type RenderItemParams,
} from 'react-native-draggable-flatlist'
import { useRouter } from 'expo-router'
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  GripVertical,
  History,
  MessageCircle,
  Navigation,
  PhoneCall,
  User as UserIcon,
  X,
} from 'lucide-react-native'
import type { VisitPlanItemDto } from '@addere/types'
import { useAuthStore } from '../../../src/store/auth.store'
import { useShallow } from 'zustand/react/shallow'
import { selectOwnQueue, useSyncStore } from '../../../src/store/syncStore'
import { useClientes } from '../../../src/hooks/useClientes'
import { makePlanOp, prefetchBriefings, usePlan, usePlanPatch, useVisitMutation } from '../../../src/hooks/useIntel'
import { getVisitPosition } from '../../../src/services/location'
import { chooseRouteApp, chooseStopApp } from '../../../src/services/mapChooser'
import { pilotTracker } from '../../../src/services/pilotTracking'
import { routeStops, stopMetaLine } from '../../../src/utils/intelText'
import { remoteCheckInPayload, visitMarksByItem } from '../../../src/utils/remoteVisit'
import { generateUuid } from '../../../src/utils/uuid'
import { StatusPill } from '../../../src/components/intel/StatusPill'
import { PlanMap } from '../../../src/components/intel/PlanMap'
import { unmappedCount } from '../../../src/utils/mapRegion'
import { SyncPill } from '../../../src/components/intel/SyncPill'
import { FreshnessFooter } from '../../../src/components/intel/FreshnessFooter'
import { EmptyState } from '../../../src/components/ui/EmptyState'
import { colors, spacing, radius, typography } from '../../../src/theme'

type Offer = NonNullable<VisitPlanItemDto['suggestedOffer']>[number]

// "?" = perguntar sobre o item cortado; "+" = cross-sell (pares compram)
const offerPrefix = (source: Offer['source']): string =>
  source === 'ask_about_cut' ? '? ' : source === 'cross_sell' ? '+ ' : ''

function WeekButton({ onPress }: { onPress: () => void }) {
  return (
    <TouchableOpacity testID="btn-semana" style={s.weekButton} onPress={onPress} hitSlop={4}>
      <CalendarDays size={14} color={colors.brand.primary} strokeWidth={1.5} />
      <Text style={s.weekButtonText}>Semana</Text>
    </TouchableOpacity>
  )
}

// Entrada do histórico de visitas (E24, plano 003) — ao lado do botão Semana,
// mesma pílula: a tela é de consulta, não de uso diário (por isso não ganhou
// aba própria).
function HistoryButton({ onPress }: { onPress: () => void }) {
  return (
    <TouchableOpacity testID="btn-historico" style={s.weekButton} onPress={onPress} hitSlop={4}>
      <History size={14} color={colors.brand.primary} strokeWidth={1.5} />
      <Text style={s.weekButtonText}>Histórico</Text>
    </TouchableOpacity>
  )
}

export default function RotaScreen() {
  const router = useRouter()
  const user = useAuthStore((s) => s.user)
  const { data: plan, isLoading } = usePlan()
  const planPatch = usePlanPatch()
  const visits = useVisitMutation()
  const { data: customers } = useClientes()
  const [view, setView] = useState<'lista' | 'mapa'>('lista')
  // Guarda só o id: depois de um reorder o item em cache muda de posição e o
  // card do mapa precisa refletir isso (uma cópia do objeto ficaria velha)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selectedItem = useMemo(
    () => plan?.items.find((i) => i.id === selectedId) ?? null,
    [plan, selectedId]
  )
  // Pino cheio = visita registrada NESTE aparelho (fila de sync, E13b);
  // "remote" quando o atendimento foi só à distância (plano 011)
  // Só os itens de visita, comparados um a um (plano 030): o Map novo a cada
  // set da fila recriava o renderCard e re-renderizava a lista arrastável
  const visitItems = useSyncStore(
    useShallow((state) => selectOwnQueue(state).filter((i) => i.type === 'visit'))
  )
  const visitMarks = useMemo(() => visitMarksByItem(visitItems), [visitItems])
  const visitedItemIds = useMemo(() => new Set(visitMarks.keys()), [visitMarks])

  useEffect(() => {
    prefetchBriefings(plan)
    if (plan) {
      pilotTracker.track({
        type: 'PLAN_OPENED',
        metadata: { itemCount: plan.items.filter((i) => !i.removedAt).length },
      })
    }
    // Track 1× por plano carregado — id cobre regeneração diária
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id])

  // Ficha precisa do id do banco — resolve pelo código/loja na lista em cache
  const customerIdByKey = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of customers ?? []) {
      if (c.protheusCode) map.set(`${c.protheusCode}|${c.loja ?? '01'}`, c.id)
    }
    return map
  }, [customers])

  const active = useMemo(
    () => (plan?.items ?? []).filter((i) => !i.removedAt && i.statusAtTime !== 'BLOCKED'),
    [plan]
  )
  const blocked = useMemo(
    () => (plan?.items ?? []).filter((i) => !i.removedAt && i.statusAtTime === 'BLOCKED'),
    [plan]
  )

  // Pergunta única "qual cidade hoje?" — só com 2+ cidades atendidas e plano gerado
  const cities = user?.servedCities ?? []
  const [cityAsked, setCityAsked] = useState(false)
  const showCityQuestion =
    !cityAsked && cities.length > 1 && !!plan && plan.status === 'GENERATED'

  const pickCity = useCallback(
    (city: string) => {
      if (plan) planPatch.apply(plan.id, [makePlanOp({ type: 'setGrouping', grouping: city })])
      setCityAsked(true)
      pilotTracker.track({ type: 'PLAN_EDITED', metadata: { ops: 1 } })
    },
    [plan, planPatch]
  )

  const move = useCallback(
    (item: VisitPlanItemDto, direction: -1 | 1) => {
      if (!plan) return
      const position = Math.max(1, item.position + direction)
      planPatch.apply(plan.id, [makePlanOp({ type: 'reorder', itemId: item.id, position })])
      pilotTracker.track({ type: 'PLAN_EDITED', metadata: { ops: 1 } })
    },
    [plan, planPatch]
  )

  // Arrasto (E17): uma única op reorder para o item solto — a posição é entre
  // os ativos não bloqueados (os bloqueados ficam fora da lista arrastável)
  const onDragEnd = useCallback(
    ({ data, from, to }: DragEndParams<VisitPlanItemDto>) => {
      if (!plan || from === to) return
      const moved = data[to]
      if (!moved) return
      planPatch.apply(plan.id, [makePlanOp({ type: 'reorder', itemId: moved.id, position: to + 1 })])
      pilotTracker.track({ type: 'PLAN_EDITED', metadata: { ops: 1 } })
    },
    [plan, planPatch]
  )

  const removeFromDay = useCallback(
    (item: VisitPlanItemDto) => {
      if (!plan) return
      Alert.alert('Tirar do dia', `Tirar ${item.customerName} do plano de hoje?`, [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Tirar',
          style: 'destructive',
          onPress: () => {
            planPatch.apply(plan.id, [makePlanOp({ type: 'remove', itemId: item.id })])
            pilotTracker.track({ type: 'PLAN_EDITED', metadata: { ops: 1 } })
          },
        },
      ])
    },
    [plan, planPatch]
  )

  // Paradas com "Cheguei" em andamento (plano 030): o GPS espera até 5s, e o
  // segundo toque nesse meio gerava outra visita com outro clientId — o
  // servidor funde as duas e o resultado da segunda nunca acha a visita
  const checkInInFlight = useRef<Set<string>>(new Set())

  // Cheguei: registra a visita na fila (GPS 5s, nunca bloqueia) e abre a tela
  const checkIn = useCallback(
    async (item: VisitPlanItemDto) => {
      if (checkInInFlight.current.has(item.id)) return
      checkInInFlight.current.add(item.id)
      try {
        const clientId = generateUuid()
        const position = await getVisitPosition()
        visits.checkIn({
          clientId,
          planItemId: item.id,
          customerCode: item.customerCode,
          loja: item.loja,
          arrivedAt: new Date().toISOString(),
          lat: position?.lat ?? null,
          lng: position?.lng ?? null,
          accuracyM: position?.accuracyM ?? null,
        })
        pilotTracker.track({ type: 'VISIT_CHECKIN', metadata: { hasGps: !!position } })
        router.push({ pathname: '/rota/visita/[itemId]', params: { itemId: item.id, clientId } })
      } finally {
        checkInInFlight.current.delete(item.id)
      }
    },
    [visits, router]
  )

  // À distância (plano 011): telefone ou WhatsApp — sem GPS; o canal e o
  // resultado são escolhidos na tela da visita
  const attendRemotely = useCallback(
    (item: VisitPlanItemDto) => {
      const clientId = generateUuid()
      visits.checkIn(remoteCheckInPayload(item, clientId, new Date().toISOString()))
      pilotTracker.track({ type: 'VISIT_CHECKIN', metadata: { hasGps: false, remote: true } })
      router.push({
        pathname: '/rota/visita/[itemId]',
        params: { itemId: item.id, clientId, mode: 'remote' },
      })
    },
    [visits, router]
  )

  const openFicha = useCallback(
    (item: VisitPlanItemDto) => {
      // Id do item do plano (plano 036); plano em cache sem ele cai na lista
      const id = item.customerId ?? customerIdByKey.get(`${item.customerCode}|${item.loja}`)
      // withAnchor: a aba Clientes ainda pode não estar montada — sem isso a
      // pilha nasce na ficha, sem lista embaixo e sem Voltar (decisão 5)
      if (id) router.push({ pathname: '/clientes/[id]', params: { id } }, { withAnchor: true })
      else router.push('/clientes')
    },
    [customerIdByKey, router]
  )

  const openWeek = useCallback(() => router.push('/rota/semana'), [router])
  const openHistory = useCallback(() => router.push('/rota/historico'), [router])

  // Card de parada — `drag` só vem nos ativos (lista arrastável); os
  // bloqueados são renderizados no rodapé, na seção "Resolver"
  const renderCard = useCallback(
    (item: VisitPlanItemDto, index: number, drag?: () => void, isActive = false) => {
      const isBlocked = item.statusAtTime === 'BLOCKED'
      // Visita registrada neste aparelho: o card diz "Visitado" em vez de
      // oferecer "Cheguei" de novo — antes só o pino do mapa mudava.
      const mark = visitMarks.get(item.id)
      const isVisited = mark !== undefined
      const meta = stopMetaLine(item)
      return (
        <View style={[s.card, isActive && s.cardDragging]} testID={`plan-item-${index + 1}`}>
          <View style={s.cardHeader}>
            {drag && (
              <TouchableOpacity
                testID={`plan-drag-handle-${index + 1}`}
                onLongPress={drag}
                delayLongPress={120}
                disabled={isActive}
                hitSlop={8}
                accessibilityLabel="Arrastar para reordenar"
              >
                <GripVertical size={18} color={colors.neutral.placeholder} strokeWidth={1.5} />
              </TouchableOpacity>
            )}
            <View style={[s.position, isBlocked && { backgroundColor: colors.status.blocked }]}>
              <Text style={s.positionText}>{isBlocked ? '!' : item.position}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.name} numberOfLines={1}>
                {item.customerName}
              </Text>
              {item.customerAddress ? (
                <Text style={s.address} numberOfLines={1}>
                  {item.customerAddress}
                </Text>
              ) : null}
              {meta ? <Text style={s.meta}>{meta}</Text> : null}
            </View>
            <StatusPill status={item.statusAtTime} />
          </View>

          {item.shortReason ? <Text style={s.reason}>{item.shortReason}</Text> : null}

          {item.suggestedOffer && item.suggestedOffer.length > 0 && (
            <View style={s.offerRow}>
              {item.suggestedOffer.slice(0, 3).map((offer) => (
                <View
                  key={offer.productCode}
                  style={[
                    s.offerChip,
                    offer.source === 'ask_about_cut' && s.offerChipCut,
                    offer.source === 'cross_sell' && s.offerChipCross,
                  ]}
                >
                  <Text style={s.offerText} numberOfLines={1}>
                    {offerPrefix(offer.source)}
                    {offer.productDesc ?? offer.productCode}
                  </Text>
                </View>
              ))}
              <Text style={s.offerHint}>confirme disponibilidade</Text>
            </View>
          )}

          <View style={s.actions}>
            <TouchableOpacity
              style={s.action}
              onPress={() => chooseStopApp({ lat: item.lat, lng: item.lng, address: item.customerAddress })}
            >
              <Navigation size={14} color={colors.brand.primary} strokeWidth={1.5} />
              <Text style={s.actionText}>Navegar</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.action} onPress={() => openFicha(item)}>
              <UserIcon size={14} color={colors.brand.primary} strokeWidth={1.5} />
              <Text style={s.actionText}>Ficha</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={s.action}
              onPress={() =>
                router.push({
                  pathname: '/rota/mensagem/[customerKey]',
                  params: { customerKey: `${item.customerCode}_${item.loja}` },
                })
              }
            >
              <MessageCircle size={14} color={colors.brand.primary} strokeWidth={1.5} />
              <Text style={s.actionText}>Mensagem</Text>
            </TouchableOpacity>
            {!isBlocked && isVisited && (
              <View
                style={[s.action, s.actionDone]}
                testID={mark === 'remote' ? `badge-atendido-${index + 1}` : `badge-visitado-${index + 1}`}
              >
                <Check size={14} color={colors.semantic.success} strokeWidth={1.5} />
                <Text style={[s.actionText, s.actionDoneText]}>
                  {mark === 'remote' ? 'Atendido' : 'Visitado'}
                </Text>
              </View>
            )}
            {!isBlocked && !isVisited && (
              // Juntos: na quebra de linha os dois descem lado a lado
              <View style={s.arrivalGroup}>
                <TouchableOpacity
                  testID={`btn-a-distancia-${index + 1}`}
                  style={s.action}
                  onPress={() => attendRemotely(item)}
                >
                  <PhoneCall size={14} color={colors.brand.primary} strokeWidth={1.5} />
                  <Text style={s.actionText}>À distância</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  testID={`btn-cheguei-${index + 1}`}
                  style={[s.action, s.actionPrimary]}
                  onPress={() => checkIn(item)}
                >
                  <Text style={[s.actionText, { color: colors.neutral.white }]}>Cheguei</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {!isBlocked && (
            <View style={s.editRow}>
              <TouchableOpacity onPress={() => move(item, -1)} hitSlop={8} disabled={item.position <= 1}>
                <ChevronUp
                  size={16}
                  color={item.position <= 1 ? colors.neutral.disabled : colors.neutral.textSub}
                  strokeWidth={1.5}
                />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => move(item, 1)} hitSlop={8}>
                <ChevronDown size={16} color={colors.neutral.textSub} strokeWidth={1.5} />
              </TouchableOpacity>
              <TouchableOpacity
                testID={`btn-tirar-${index + 1}`}
                onPress={() => removeFromDay(item)}
                hitSlop={8}
                style={{ marginLeft: 'auto' }}
              >
                <X size={16} color={colors.neutral.textSub} strokeWidth={1.5} />
              </TouchableOpacity>
            </View>
          )}
        </View>
      )
    },
    [attendRemotely, checkIn, move, openFicha, removeFromDay, router, visitMarks]
  )

  const renderDraggable = useCallback(
    ({ item, drag, isActive, getIndex }: RenderItemParams<VisitPlanItemDto>) => (
      <ScaleDecorator activeScale={1.02}>
        {renderCard(item, getIndex() ?? 0, drag, isActive)}
      </ScaleDecorator>
    ),
    [renderCard]
  )

  if (!isLoading && !plan) {
    return (
      <View style={s.container} testID="screen-rota">
        <View style={s.headerRow}>
          <View style={s.headerRight}>
            <WeekButton onPress={openWeek} />
            <HistoryButton onPress={openHistory} />
          </View>
          <SyncPill />
        </View>
        <EmptyState
          illustration="orders"
          title="Sem plano para hoje"
          subtitle="O plano do dia é calculado de madrugada pelo motor da Inteligência."
        />
      </View>
    )
  }

  return (
    <View style={s.container} testID="screen-rota">
      <View style={s.headerRow}>
        <View style={s.toggle}>
          <TouchableOpacity
            style={[s.toggleItem, view === 'lista' && s.toggleActive]}
            onPress={() => setView('lista')}
          >
            <Text style={[s.toggleText, view === 'lista' && s.toggleTextActive]}>Lista</Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="toggle-mapa"
            style={[s.toggleItem, view === 'mapa' && s.toggleActive]}
            onPress={() => setView('mapa')}
          >
            <Text style={[s.toggleText, view === 'mapa' && s.toggleTextActive]}>Mapa</Text>
          </TouchableOpacity>
        </View>
        <View style={s.headerRight}>
          <WeekButton onPress={openWeek} />
          <HistoryButton onPress={openHistory} />
          <SyncPill />
        </View>
      </View>

      {showCityQuestion && (
        <View style={s.cityCard}>
          <Text style={s.cityTitle}>Qual cidade hoje?</Text>
          <View style={s.cityRow}>
            {cities.map((city) => (
              <TouchableOpacity key={city} style={s.cityChip} onPress={() => pickCity(city)}>
                <Text style={s.cityChipText}>{city}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )}

      {view === 'mapa' ? (
        <View style={s.mapContainer}>
          <PlanMap
            items={plan?.items ?? []}
            visitedItemIds={visitedItemIds}
            onSelect={(item) => setSelectedId(item.id)}
          />
          {unmappedCount(plan?.items ?? []) > 0 && (
            <TouchableOpacity
              testID="chip-sem-posicao"
              style={s.unmappedChip}
              onPress={() => setView('lista')}
            >
              <Text style={s.unmappedText}>
                {unmappedCount(plan?.items ?? [])} sem posição — ver na lista
              </Text>
            </TouchableOpacity>
          )}
          {!selectedItem && active.length > 1 && (
            <TouchableOpacity
              testID="btn-rota-completa-mapa"
              style={s.mapRouteButton}
              onPress={() => chooseRouteApp(routeStops(plan))}
            >
              <Navigation size={14} color={colors.neutral.white} strokeWidth={1.5} />
              <Text style={s.mapRouteText}>Abrir rota completa</Text>
            </TouchableOpacity>
          )}
          {selectedItem && (
            <View style={s.stopCard} testID="map-stop-card">
              <View style={s.cardHeader}>
                <View style={s.position}>
                  <Text style={s.positionText}>{selectedItem.position}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.name} numberOfLines={1}>
                    {selectedItem.customerName}
                  </Text>
                  {selectedItem.customerAddress ? (
                    <Text style={s.address} numberOfLines={1}>
                      {selectedItem.customerAddress}
                    </Text>
                  ) : null}
                  {stopMetaLine(selectedItem) ? (
                    <Text style={s.meta}>{stopMetaLine(selectedItem)}</Text>
                  ) : null}
                </View>
                <StatusPill status={selectedItem.statusAtTime} />
              </View>
              <View style={s.actions}>
                <TouchableOpacity
                  style={s.action}
                  onPress={() =>
                    chooseStopApp({
                      lat: selectedItem.lat,
                      lng: selectedItem.lng,
                      address: selectedItem.customerAddress,
                    })
                  }
                >
                  <Navigation size={14} color={colors.brand.primary} strokeWidth={1.5} />
                  <Text style={s.actionText}>Navegar</Text>
                </TouchableOpacity>
                <TouchableOpacity style={s.action} onPress={() => openFicha(selectedItem)}>
                  <UserIcon size={14} color={colors.brand.primary} strokeWidth={1.5} />
                  <Text style={s.actionText}>Ficha</Text>
                </TouchableOpacity>
                {selectedItem.statusAtTime !== 'BLOCKED' && (
                  <>
                    <TouchableOpacity
                      testID="map-stop-subir"
                      style={s.action}
                      disabled={selectedItem.position <= 1}
                      onPress={() => move(selectedItem, -1)}
                    >
                      <ChevronUp
                        size={14}
                        color={
                          selectedItem.position <= 1 ? colors.neutral.disabled : colors.brand.primary
                        }
                        strokeWidth={1.5}
                      />
                      <Text
                        style={[
                          s.actionText,
                          selectedItem.position <= 1 && { color: colors.neutral.disabled },
                        ]}
                      >
                        Subir
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      testID="map-stop-descer"
                      style={s.action}
                      onPress={() => move(selectedItem, 1)}
                    >
                      <ChevronDown size={14} color={colors.brand.primary} strokeWidth={1.5} />
                      <Text style={s.actionText}>Descer</Text>
                    </TouchableOpacity>
                  </>
                )}
                <TouchableOpacity
                  style={s.action}
                  onPress={() => {
                    if (plan) {
                      planPatch.apply(plan.id, [
                        makePlanOp({ type: 'skip', itemId: selectedItem.id }),
                      ])
                      pilotTracker.track({ type: 'PLAN_EDITED', metadata: { ops: 1 } })
                    }
                    setSelectedId(null)
                  }}
                >
                  <X size={14} color={colors.brand.primary} strokeWidth={1.5} />
                  <Text style={s.actionText}>Pular</Text>
                </TouchableOpacity>
                {selectedItem.statusAtTime !== 'BLOCKED' && (
                  <View style={s.arrivalGroup}>
                    <TouchableOpacity style={s.action} onPress={() => attendRemotely(selectedItem)}>
                      <PhoneCall size={14} color={colors.brand.primary} strokeWidth={1.5} />
                      <Text style={s.actionText}>À distância</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[s.action, s.actionPrimary]}
                      onPress={() => checkIn(selectedItem)}
                    >
                      <Text style={[s.actionText, { color: colors.neutral.white }]}>Cheguei</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            </View>
          )}
        </View>
      ) : (
        // DraggableFlatList: precisa de keyExtractor e não pode ficar dentro
        // de um ScrollView — a tela é View + lista, como antes
        <DraggableFlatList
          data={active}
          keyExtractor={(item) => item.id}
          renderItem={renderDraggable}
          onDragEnd={onDragEnd}
          containerStyle={{ flex: 1 }}
          contentContainerStyle={{ gap: spacing.sm, paddingBottom: spacing.xl }}
          ListHeaderComponent={
            blocked.length > 0 || active.length > 0 ? (
              <Text style={s.countLine}>
                {active.length} visita(s)
                {blocked.length > 0 ? ` · ${blocked.length} bloqueado(s) para resolver` : ''}
                {active.length > 1 ? ' · segure a alça para reordenar' : ''}
              </Text>
            ) : null
          }
          ListFooterComponent={
            <View style={{ gap: spacing.sm }}>
              {blocked.length > 0 && (
                <>
                  <Text style={s.sectionTitle}>Resolver</Text>
                  {blocked.map((item, index) => (
                    <View key={item.id}>{renderCard(item, active.length + index)}</View>
                  ))}
                </>
              )}
              {active.length > 1 && (
                <TouchableOpacity
                  testID="btn-rota-completa"
                  style={s.fullRoute}
                  onPress={() => chooseRouteApp(routeStops(plan))}
                >
                  <Navigation size={14} color={colors.brand.primary} strokeWidth={1.5} />
                  <Text style={s.fullRouteText}>Abrir rota completa no Maps</Text>
                </TouchableOpacity>
              )}
              <FreshnessFooter computedAt={plan?.freshness.lastSyncAt ?? null} />
            </View>
          }
        />
      )}
    </View>
  )
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.neutral.bg, padding: spacing.lg },
  mapContainer: {
    flex: 1,
    borderRadius: radius.lg,
    overflow: 'hidden',
    marginBottom: spacing.md,
  },
  unmappedChip: {
    position: 'absolute',
    top: spacing.sm,
    alignSelf: 'center',
    backgroundColor: colors.brand.dark,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  unmappedText: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.xs,
    color: colors.neutral.white,
  },
  mapRouteButton: {
    position: 'absolute',
    bottom: spacing.md,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.brand.primary,
    borderRadius: radius.full,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  mapRouteText: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.sm,
    color: colors.neutral.white,
  },
  stopCard: {
    position: 'absolute',
    left: spacing.sm,
    right: spacing.sm,
    bottom: spacing.sm,
    backgroundColor: colors.neutral.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.neutral.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  weekButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.brand.tint,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  weekButtonText: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.sm,
    color: colors.brand.primary,
  },
  toggle: {
    flexDirection: 'row',
    backgroundColor: colors.neutral.subtle,
    borderRadius: radius.full,
    padding: 3,
  },
  toggleItem: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.full },
  toggleActive: { backgroundColor: colors.neutral.white },
  toggleText: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.sm,
    color: colors.neutral.textSub,
  },
  toggleTextActive: { color: colors.brand.primary },
  cityCard: {
    backgroundColor: colors.brand.tint,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  cityTitle: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.sm,
    color: colors.brand.dark,
  },
  cityRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  cityChip: {
    backgroundColor: colors.neutral.white,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderWidth: 1,
    borderColor: colors.brand.primary,
  },
  cityChipText: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.sm,
    color: colors.brand.primary,
  },
  countLine: {
    fontFamily: typography.fontFamily.body,
    fontSize: typography.size.sm,
    color: colors.neutral.textSub,
    marginBottom: spacing.xs,
  },
  sectionTitle: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.sm,
    color: colors.neutral.textSub,
    marginTop: spacing.sm,
  },
  card: {
    backgroundColor: colors.neutral.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.neutral.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardDragging: { borderColor: colors.brand.primary },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  position: {
    width: 26,
    height: 26,
    borderRadius: radius.full,
    backgroundColor: colors.brand.dark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  positionText: {
    fontFamily: typography.fontFamily.bodyBold,
    fontSize: typography.size.sm,
    color: colors.neutral.white,
  },
  name: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.md,
    color: colors.neutral.text,
  },
  address: {
    fontFamily: typography.fontFamily.body,
    fontSize: typography.size.xs,
    color: colors.neutral.textSub,
  },
  meta: {
    fontFamily: typography.fontFamily.body,
    fontSize: typography.size.xs,
    color: colors.neutral.placeholder,
    marginTop: 2,
  },
  reason: {
    fontFamily: typography.fontFamily.body,
    fontSize: typography.size.sm,
    color: colors.neutral.text,
    lineHeight: 19,
  },
  offerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  offerChip: {
    backgroundColor: colors.brand.tint,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    maxWidth: 150,
  },
  offerChipCut: { backgroundColor: colors.semantic.warning + '1F' },
  offerChipCross: { backgroundColor: colors.semantic.successLight },
  offerText: {
    fontFamily: typography.fontFamily.body,
    fontSize: typography.size.xs,
    color: colors.neutral.text,
  },
  offerHint: {
    fontFamily: typography.fontFamily.body,
    fontSize: typography.size.xs,
    color: colors.neutral.placeholder,
    fontStyle: 'italic',
  },
  actions: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.neutral.subtle,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  actionPrimary: { backgroundColor: colors.brand.primary, marginLeft: 'auto' },
  arrivalGroup: { flexDirection: 'row', gap: spacing.sm, marginLeft: 'auto' },
  actionDone: { backgroundColor: colors.semantic.successLight, marginLeft: 'auto' },
  actionDoneText: { color: colors.semantic.success },
  actionText: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.xs,
    color: colors.brand.primary,
  },
  editRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.neutral.subtle,
    paddingTop: spacing.sm,
  },
  fullRoute: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: colors.brand.tint,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
  },
  fullRouteText: {
    fontFamily: typography.fontFamily.bodySemibold,
    fontSize: typography.size.sm,
    color: colors.brand.primary,
  },
})
