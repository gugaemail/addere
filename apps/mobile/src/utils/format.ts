export function fmtMoeda(value: string | number): string {
  return Number(value).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

// Quantidades: inteiros sem casas decimais, fracionários com até 3 casas
export function fmtQtd(value: string | number): string {
  const n = Number(value)
  return n % 1 === 0
    ? n.toLocaleString('pt-BR')
    : n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 3 })
}

// Lê número digitado num campo (pt-BR ou ponto). Plano 021.
// Com vírgula: pontos são milhar e saem; a vírgula vira o decimal.
// Só com ponto (um só): é o decimal ("1.5" = 1,5; teclado de alguns Androids).
// Mais de um ponto sem vírgula, letras ou vazio: null (quem chama mantém o valor).
export function parseDecimalBR(raw: string): number | null {
  const text = raw.trim()
  let normalized: string
  if (text.includes(',')) {
    const [intPart, fracPart, ...rest] = text.split(',')
    // Mais de uma vírgula, ou ponto depois da vírgula, não é número
    if (rest.length > 0 || fracPart.includes('.')) return null
    normalized = `${intPart.replace(/\./g, '')}.${fracPart}`
  } else {
    if ((text.match(/\./g) ?? []).length > 1) return null
    normalized = text
  }
  if (!/^(\d+\.?\d*|\.\d+)$/.test(normalized)) return null
  return Number(normalized)
}

// Valor para o campo editável: sem separador de milhar, vírgula decimal.
// Ex.: formatDecimalInput(1234.5, 2) === '1234,50'; formatDecimalInput(1000, 0, 3) === '1000'
// Sem `maxDigits`, vale o padrão do Intl (o maior entre `minDigits` e 3).
export function formatDecimalInput(value: number, minDigits: number, maxDigits?: number): string {
  return value.toLocaleString('pt-BR', {
    useGrouping: false,
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits ?? Math.max(minDigits, 3),
  })
}

// Data (dd/mm/aaaa) a partir de ISO string
export function fmtData(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-BR')
}

// Data + hora curtas (ex.: 01/02/2026 14:30) a partir de ISO string
export function fmtDataHora(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

export function formatDocument(doc: string | null | undefined): string | null {
  if (!doc) return null
  const digits = doc.replace(/\D/g, '')
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
  if (digits.length === 14)
    return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
  return doc
}

// Telefone gravado (Protheus/cadastro) para exibição, como no painel
// (apps/web/src/lib/utils.ts): 10 dígitos = fixo (11) 3456-7890; 11 = celular
// (11) 98765-4321; 0800/0300 em blocos; DDI 55 e zero de operadora saem.
// Formato desconhecido fica como veio.
const SERVICE_NUMBER = /^0[3589]00/

export function formatPhone(phone: string | null | undefined): string | null {
  if (!phone) return null
  let d = phone.replace(/\D/g, '')
  if (SERVICE_NUMBER.test(d)) {
    return d.length >= 10 ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : phone
  }
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2)
  d = d.replace(/^0+/, '')
  if (d.length !== 10 && d.length !== 11) return phone
  const split = d.length === 11 ? 7 : 6
  return `(${d.slice(0, 2)}) ${d.slice(2, split)}-${d.slice(split)}`
}
