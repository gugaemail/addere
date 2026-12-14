import { create } from 'zustand'
import * as SecureStore from 'expo-secure-store'
import type { CompanyAppConfig, CompanyFieldConfig, SyncSchedule } from '@addere/types'
import { DEFAULT_SYNC_SCHEDULE } from '@addere/types'
import { api } from '../lib/api'

const FIELD_CONFIG_KEY = 'addere_field_config'
const SYNC_SCHEDULE_KEY = 'addere_sync_schedule'
// Opções do app por empresa (plano 049). Guardado como veio da API; lido
// sempre por resolveAppConfig (useAppConfig), nunca cru
const APP_CONFIG_KEY = 'addere_app_config'

interface CompanyState {
  fieldConfig: CompanyFieldConfig | null
  syncSchedule: SyncSchedule | null
  appConfig: CompanyAppConfig | null
  setFieldConfig: (cfg: CompanyFieldConfig) => Promise<void>
  clearFieldConfig: () => Promise<void>
  hydrateFieldConfig: () => Promise<void>
  setSyncSchedule: (s: SyncSchedule) => Promise<void>
  clearSyncSchedule: () => Promise<void>
  hydrateSyncSchedule: () => Promise<void>
  setAppConfig: (cfg: CompanyAppConfig) => Promise<void>
  clearAppConfig: () => Promise<void>
  hydrateAppConfig: () => Promise<void>
  refreshFromServer: () => Promise<void>
}

export const useCompanyStore = create<CompanyState>((set, get) => ({
  fieldConfig: null,
  syncSchedule: null,
  appConfig: null,

  setFieldConfig: async (cfg) => {
    await SecureStore.setItemAsync(FIELD_CONFIG_KEY, JSON.stringify(cfg))
    set({ fieldConfig: cfg })
  },

  clearFieldConfig: async () => {
    await SecureStore.deleteItemAsync(FIELD_CONFIG_KEY)
    set({ fieldConfig: null })
  },

  hydrateFieldConfig: async () => {
    const raw = await SecureStore.getItemAsync(FIELD_CONFIG_KEY)
    if (raw) set({ fieldConfig: JSON.parse(raw) as CompanyFieldConfig })
  },

  setSyncSchedule: async (s) => {
    await SecureStore.setItemAsync(SYNC_SCHEDULE_KEY, JSON.stringify(s))
    set({ syncSchedule: s })
  },

  clearSyncSchedule: async () => {
    await SecureStore.deleteItemAsync(SYNC_SCHEDULE_KEY)
    set({ syncSchedule: null })
  },

  // Restaura do SecureStore no boot — disponível offline
  hydrateSyncSchedule: async () => {
    const raw = await SecureStore.getItemAsync(SYNC_SCHEDULE_KEY)
    set({ syncSchedule: raw ? (JSON.parse(raw) as SyncSchedule) : DEFAULT_SYNC_SCHEDULE })
  },

  setAppConfig: async (cfg) => {
    await SecureStore.setItemAsync(APP_CONFIG_KEY, JSON.stringify(cfg))
    set({ appConfig: cfg })
  },

  clearAppConfig: async () => {
    await SecureStore.deleteItemAsync(APP_CONFIG_KEY)
    set({ appConfig: null })
  },

  // Sem nada gravado (ou gravado ilegível), fica null: o useAppConfig devolve o
  // padrão, que é o comportamento de antes da opção existir
  hydrateAppConfig: async () => {
    const raw = await SecureStore.getItemAsync(APP_CONFIG_KEY)
    if (!raw) return
    try {
      set({ appConfig: JSON.parse(raw) as CompanyAppConfig })
    } catch {
      // ignora: vale o padrão
    }
  },

  /**
   * Rebusca as configs da empresa no servidor, no boot da sessão já restaurada.
   *
   * Sem isso, mudança feita no painel só chegava ao aparelho no próximo login:
   * o hydrate só lê o SecureStore, e as duas chamadas de /companies/me/* viviam
   * apenas no onSuccess do login. Usuário e permissões já se atualizavam a cada
   * abertura (fetchMe/fetchPermissions do auth.store) — o dicionário de campos,
   * não, então o vendedor seguia vendo campo que o admin tinha ocultado.
   *
   * Offline ou com erro, mantém o que veio do SecureStore: a última config
   * conhecida é melhor que nenhuma (sem config, o app mostra tudo).
   */
  refreshFromServer: async () => {
    try {
      const { data } = await api.get<CompanyFieldConfig>('/companies/me/field-config')
      await get().setFieldConfig(data)
    } catch {
      // mantém o hidratado
    }
    try {
      const { data } = await api.get<SyncSchedule>('/companies/me/sync-schedule')
      await get().setSyncSchedule(data)
    } catch {
      // mantém o hidratado
    }
    try {
      const { data } = await api.get<CompanyAppConfig>('/companies/me/app-config')
      await get().setAppConfig(data)
    } catch {
      // mantém o hidratado (API antiga sem a rota: 404, vale o padrão)
    }
  },
}))
