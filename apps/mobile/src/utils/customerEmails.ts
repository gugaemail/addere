// O A1_EMAIL do Protheus guarda vários endereços num campo só, separados por
// ";" (às vezes "," ou espaço) e com repetidos. Mostrado cru, a tela quebrava
// a linha no meio dos endereços.

/** Um endereço por item, em minúsculas e sem repetidos. */
export function splitEmails(raw: string | null | undefined): string[] {
  const text = raw?.trim()
  if (!text) return []
  // Sem "@" não é lista de e-mails ("NAO TEM"): fica como veio
  if (!text.includes('@')) return [text]
  const emails = text
    .toLowerCase()
    .split(/[;,\s]+/)
    .filter(Boolean)
  return [...new Set(emails)]
}
