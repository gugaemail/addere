import { env } from './env'

// O painel no domínio da Addere: link com o mesmo domínio do remetente pesa a
// favor nos filtros de spam, e o *.vercel.app pesa contra. Um lugar só para o
// reset de senha, os e-mails da Gestão Addere e o logo do layout dos e-mails.
const FALLBACK_WEB_URL = 'https://admin.addere.com.br'

/** URL do painel com o caminho: WEB_URL do ambiente ou o domínio da Addere */
export function webUrl(path: string): string {
  const base = (env.WEB_URL ?? FALLBACK_WEB_URL).replace(/\/+$/, '')
  return `${base}${path.startsWith('/') ? path : `/${path}`}`
}
