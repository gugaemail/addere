import { formatDocument } from './format'

interface BranchLike {
  id: string
  name: string
  cnpj?: string | null
  idProtheus?: string | null
}

/**
 * Nome da filial para seletor e detalhe do pedido. Filiais da mesma empresa
 * costumam ter o mesmo nome (o da empresa): com outra de mesmo nome entre as
 * ativas, junta o CNPJ, como o passo 1 do pedido novo mostra; sem CNPJ, o
 * código do Protheus.
 */
export function branchLabel(branch: BranchLike, all: BranchLike[]): string {
  const name = branch.name.trim()
  const duplicated = all.some((b) => b.id !== branch.id && b.name.trim() === name)
  if (!duplicated) return name
  const detail = formatDocument(branch.cnpj) ?? branch.idProtheus
  return detail ? `${name} — ${detail}` : name
}
