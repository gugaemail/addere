// Uma renovação de sessão por vez (plano 030): a API rotaciona o refresh token
// apagando o velho. Duas renovações em paralelo (hidratação do boot, interceptor
// de 401, biometria) faziam dois POST /auth/refresh, e quem perdia a corrida
// levava 401 e derrubava a sessão.
import * as SecureStore from 'expo-secure-store'
import { useAuthStore } from '../auth.store'

const mockPost = jest.fn()
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: (...a: unknown[]) => mockPost(...a) },
}))
jest.mock('../../config/env', () => ({ env: { apiUrl: 'http://api.test' } }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}))
jest.mock('../../services/sentryContext', () => ({
  setSentryUser: jest.fn(),
  clearSentryUser: jest.fn(),
}))

beforeEach(() => {
  jest.clearAllMocks()
  useAuthStore.setState({ user: null, accessToken: null, permissions: [], hydrated: false })
})

describe('refreshSession', () => {
  it('duas chamadas simultâneas fazem um POST só e recebem o mesmo token', async () => {
    ;(SecureStore.getItemAsync as jest.Mock).mockResolvedValue('refresh-salvo')
    let resolveRefresh: (v: unknown) => void = () => {}
    mockPost.mockReturnValue(
      new Promise((resolve) => {
        resolveRefresh = resolve
      })
    )

    const first = useAuthStore.getState().refreshSession()
    const second = useAuthStore.getState().refreshSession()
    resolveRefresh({ data: { accessToken: 'novo', refreshToken: 'novo-r' } })

    await expect(Promise.all([first, second])).resolves.toEqual(['novo', 'novo'])
    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().accessToken).toBe('novo')
  })

  it('terminada a renovação, a próxima chamada faz um POST novo', async () => {
    mockPost
      .mockResolvedValueOnce({ data: { accessToken: 't1', refreshToken: 'r1' } })
      .mockResolvedValueOnce({ data: { accessToken: 't2', refreshToken: 'r2' } })

    await expect(useAuthStore.getState().refreshSession()).resolves.toBe('t1')
    await expect(useAuthStore.getState().refreshSession()).resolves.toBe('t2')
    expect(mockPost).toHaveBeenCalledTimes(2)
  })

  it('falha compartilhada: as duas chamadas recebem o mesmo erro, e a seguinte tenta de novo', async () => {
    ;(SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null)
    mockPost.mockRejectedValueOnce(new Error('network error'))

    const first = useAuthStore.getState().refreshSession()
    const second = useAuthStore.getState().refreshSession()
    await expect(first).rejects.toThrow('network error')
    await expect(second).rejects.toThrow('network error')
    expect(mockPost).toHaveBeenCalledTimes(1)

    mockPost.mockResolvedValueOnce({ data: { accessToken: 't3', refreshToken: 'r3' } })
    await expect(useAuthStore.getState().refreshSession()).resolves.toBe('t3')
  })

  it('depois de um logout, a renovação da sessão nova não reaproveita a da antiga', async () => {
    let resolveOld: (v: unknown) => void = () => {}
    mockPost.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve
      })
    )
    const old = useAuthStore.getState().refreshSession()
    await useAuthStore.getState().clearAuth()

    mockPost.mockResolvedValueOnce({ data: { accessToken: 'da-nova', refreshToken: 'r' } })
    await expect(useAuthStore.getState().refreshSession()).resolves.toBe('da-nova')
    expect(mockPost).toHaveBeenCalledTimes(2)

    resolveOld({ data: { accessToken: 'da-antiga', refreshToken: 'r-antigo' } })
    await old
  })
})
