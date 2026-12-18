/**
 * Se o cabeçalho das telas de detalhe usa o botão de voltar próprio
 * (HeaderBackButton) em vez do nativo: só no iOS 26 ou mais novo, onde o
 * nativo do react-native-screens 4.16 pode ficar sem resposta.
 *
 * `version` é o `Platform.Version`: texto no iOS ("26.1"), número no Android.
 */
export function needsJsBackButton(os: string, version: string | number): boolean {
  if (os !== 'ios') return false
  const major = parseInt(String(version), 10)
  return Number.isFinite(major) && major >= 26
}
