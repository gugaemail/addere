// A query pode levar CPF/CNPJ (busca de clientes) — o log guarda o nome do
// parâmetro, não o valor (plano 032)
export function redactQuery(url: string): string {
  const i = url.indexOf('?')
  if (i < 0) return url
  const params = new URLSearchParams(url.slice(i + 1))
  const keys = [...new Set([...params.keys()])]
  return `${url.slice(0, i)}?${keys.map((k) => `${k}=…`).join('&')}`
}
