import { needsJsBackButton } from '../backButton'

describe('needsJsBackButton', () => {
  it('iOS 26 ou mais novo usa o botão próprio', () => {
    expect(needsJsBackButton('ios', '26.0')).toBe(true)
    expect(needsJsBackButton('ios', '26.1')).toBe(true)
    expect(needsJsBackButton('ios', '27')).toBe(true)
  })

  it('iOS anterior ao 26 fica com o nativo', () => {
    expect(needsJsBackButton('ios', '18.6')).toBe(false)
    expect(needsJsBackButton('ios', '17.0')).toBe(false)
  })

  it('Android fica com o nativo, qualquer que seja a versão', () => {
    expect(needsJsBackButton('android', 34)).toBe(false)
    expect(needsJsBackButton('android', 36)).toBe(false)
  })

  it('versão ilegível fica com o nativo', () => {
    expect(needsJsBackButton('ios', '')).toBe(false)
    expect(needsJsBackButton('ios', 'beta')).toBe(false)
  })
})
