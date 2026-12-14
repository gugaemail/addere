import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import * as LocalAuthentication from 'expo-local-authentication'
import { useAuthStore, REFRESH_TOKEN_KEY } from '../store/auth.store'
import { useCompanyStore } from '../store/company.store'
import { api } from '../lib/api'
import type {
  CompanyAppConfig,
  CompanyFieldConfig,
  LoginRequest,
  LoginResponse,
  SyncSchedule,
} from '@addere/types'

export const BIOMETRIC_KEY = 'addere_biometric_enabled'

export function useLogin() {
  const queryClient = useQueryClient()
  const setAuth = useAuthStore((s) => s.setAuth)
  const setFieldConfig = useCompanyStore((s) => s.setFieldConfig)
  const setSyncSchedule = useCompanyStore((s) => s.setSyncSchedule)
  const setAppConfig = useCompanyStore((s) => s.setAppConfig)

  return useMutation({
    mutationFn: async (input: LoginRequest) => {
      const { data } = await api.post<LoginResponse>('/auth/login', input)
      return data
    },
    onSuccess: async (data) => {
      queryClient.clear() // limpa dados do usuário anterior antes de carregar os do novo
      await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, data.refreshToken)
      await setAuth(data.user, data.accessToken)
      // Atualiza configs em background sem bloquear a navegação
      api
        .get<CompanyFieldConfig>('/companies/me/field-config')
        .then(({ data: cfg }) => setFieldConfig(cfg))
        .catch(() => {})
      api
        .get<SyncSchedule>('/companies/me/sync-schedule')
        .then(({ data: s }) => setSyncSchedule(s))
        .catch(() => {})
      api
        .get<CompanyAppConfig>('/companies/me/app-config')
        .then(({ data: cfg }) => setAppConfig(cfg))
        .catch(() => {})

      // Oferecer biometria na primeira vez após login
      const alreadyAsked = await AsyncStorage.getItem(BIOMETRIC_KEY)
      if (alreadyAsked === null) {
        const hasHardware = await LocalAuthentication.hasHardwareAsync()
        const isEnrolled = await LocalAuthentication.isEnrolledAsync()
        if (hasHardware && isEnrolled) {
          Alert.alert(
            'Usar biometria?',
            'Deseja usar impressão digital ou reconhecimento facial para entrar no app nas próximas vezes?',
            [
              { text: 'Não agora', onPress: () => AsyncStorage.setItem(BIOMETRIC_KEY, 'false') },
              { text: 'Sim, ativar', onPress: () => AsyncStorage.setItem(BIOMETRIC_KEY, 'true') },
            ]
          )
        } else {
          // Dispositivo sem biometria — marca como perguntado para não perguntar de novo
          await AsyncStorage.setItem(BIOMETRIC_KEY, 'false')
        }
      }
    },
  })
}

export function useLogout() {
  const queryClient = useQueryClient()
  const clearAuth = useAuthStore((s) => s.clearAuth)
  const clearFieldConfig = useCompanyStore((s) => s.clearFieldConfig)
  const clearSyncSchedule = useCompanyStore((s) => s.clearSyncSchedule)
  const clearAppConfig = useCompanyStore((s) => s.clearAppConfig)

  return useMutation({
    mutationFn: async () => {
      // Soft logout: não revoga o token no servidor para que a biometria
      // funcione na próxima sessão. O refresh token fica no SecureStore,
      // protegido por hardware-encryption + biometria do dispositivo.
    },
    onSettled: async () => {
      await Promise.all([clearAuth(), clearFieldConfig(), clearSyncSchedule(), clearAppConfig()])
      queryClient.clear()
    },
  })
}
