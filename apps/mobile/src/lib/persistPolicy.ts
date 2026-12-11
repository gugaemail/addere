// O que vai para o cache offline gravado (rq-offline-cache) — plano 036.
// Cada termo buscado em Clientes e Produtos virava uma entrada de até 500
// itens gravada por 7 dias, numa chave só do AsyncStorage: quanto mais o
// vendedor buscava, maior a gravação a cada segundo. Sem sinal, a busca
// procura na lista completa salva (utils/localSearch), então o resultado de
// cada termo não precisa ir para o disco.
const SEARCHABLE_LISTS = new Set(['products', 'customers'])

export function shouldPersistQuery(query: {
  queryKey: readonly unknown[]
  state: { status: string }
}): boolean {
  if (query.state.status !== 'success') return false
  const [entity, kind, term] = query.queryKey
  const isSearch =
    typeof entity === 'string' &&
    SEARCHABLE_LISTS.has(entity) &&
    kind === 'list' &&
    typeof term === 'string' &&
    term.trim() !== ''
  return !isSearch
}
