// Busca dos seletores do pedido (plano 049): condição de pagamento e
// transportadora, na folha com campo de busca.
//
// Diferente do localSearch.ts (plano 036), que espelha o ILIKE da API de
// propósito, esta busca só existe no aparelho, sobre uma lista pequena: tira o
// acento, para "a vista" achar "À VISTA".

export interface SearchableItem {
  id: string
  nome: string
  code?: string | null
}

/** Minúsculas e sem acento */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

/** Sem acento e sem diferença de maiúsculas; cada palavra do termo tem de aparecer no nome ou no código. */
export function filterPickerItems<T extends SearchableItem>(items: T[], term: string): T[] {
  const words = fold(term).split(/\s+/).filter(Boolean)
  if (words.length === 0) return items
  return items.filter((item) => {
    const haystack = `${fold(item.nome)} ${fold(item.code ?? '')}`
    return words.every((word) => haystack.includes(word))
  })
}

/** O item preferido (padrão do cliente) vai para o topo, sem duplicar; o resto mantém a ordem. */
export function withPreferredFirst<T extends SearchableItem>(
  items: T[],
  preferredId: string | null
): T[] {
  if (!preferredId) return items
  const preferred = items.find((item) => item.id === preferredId)
  if (!preferred) return items
  return [preferred, ...items.filter((item) => item.id !== preferredId)]
}
