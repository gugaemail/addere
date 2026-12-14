import { CONTRATADA } from '@addere/types'

// Layout único dos e-mails do Addere (reset de senha e Gestão Addere): HTML de
// tabela com estilo inline, que é o que Gmail, Outlook e os webmails respeitam,
// e sempre com a versão em texto puro ao lado. E-mail só em HTML, sem estrutura
// de documento e com um link só pesa contra nos filtros de spam (SpamAssassin:
// MIME_HTML_ONLY e parentes); o rodapé com quem envia, o endereço e o motivo do
// envio pesa a favor.
//
// O resumo escondido (preheader) usa só display:none, sem cor transparente nem
// opacity: cor igual ao fundo acerta o HTML_FONT_LOW_CONTRAST do SpamAssassin.
//
// O padrão da marca é o dos e-mails do site (sites/addere/email-template.html)
// e do relatório semanal: cabeçalho azul-marinho com o símbolo e o nome, e o
// título em branco; o botão é o do site, ciano com texto azul-marinho.
//
// O símbolo é o logo oficial publicado no site, num quadrado branco como o
// ícone do app: direto sobre o marinho, os braços escuros do logo somem. Quem
// bloqueia imagem perde só o símbolo: o nome Addere vem em texto ao lado, e o
// alt fica vazio para não repetir o nome.

// Os tokens de apps/web/src/lib/brand-tokens.ts (BRAND e EMAIL_PALETTE): a API
// não importa do web, e e-mail não lê classe Tailwind nem variável CSS
const COLORS = {
  primary: '#1B4FA8',
  accent: '#29BEFF',
  navy: '#0D2045',
  tint: '#E8F4FF',
  surface: '#F8FAFC',
  border: '#E2E8F0',
  white: '#FFFFFF',
  textBody: '#334155',
  textSecondary: '#475569',
  muted: '#64748B',
  // Sobre o azul-marinho, em cor sólida (o Outlook não lê rgba): a camada de
  // superfície do modo escuro do site para a linha, e o ciano a 12% e a 28%
  // sobre o marinho para a etiqueta, como no email-template.html do site
  navyLine: '#1E3A72',
  tagBg: '#10335B',
  tagBorder: '#154C79',
} as const

/**
 * O logo oficial (sites/addere/assets/logo), já no ar no domínio do remetente.
 * É o addere-mark.png em 180 px: 14,6 KB contra 154 KB, exibido em 28 px.
 */
const LOGO_URL = 'https://addere.com.br/assets/logo/apple-touch-180.png'

const FONT_BODY = "Inter, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const FONT_HEADING = "'Plus Jakarta Sans', Inter, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"

/** Texto do banco → seguro dentro do HTML do e-mail */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** HTML seguro (só tags simples, como <strong>) → texto puro da versão sem HTML */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

export interface EmailContent {
  /** Resumo que a caixa de entrada mostra ao lado do assunto (texto puro) */
  preheader: string
  /** Etiqueta do assunto no cabeçalho, como "Contrato" (texto puro, curta) */
  tag?: string
  /** Título do cabeçalho (texto puro) */
  heading: string
  /** Parágrafos em HTML seguro: quem chama já escapou o que veio do banco */
  paragraphs: string[]
  /** Quadro de rótulo e valor, em texto puro (escapado aqui) */
  details?: Array<[label: string, value: string]>
  /** O botão: o link do painel */
  action?: { label: string; url: string }
  /** Parágrafos depois do botão, em HTML seguro */
  closing?: string[]
  /** Por que a pessoa recebeu este e-mail (texto puro), no rodapé */
  reason: string
}

export interface RenderedEmail {
  html: string
  text: string
}

function paragraphHtml(html: string): string {
  return `<p style="margin:0 0 16px;font-family:${FONT_BODY};font-size:15px;line-height:24px;color:${COLORS.textBody};">${html}</p>`
}

function detailsHtml(rows: Array<[string, string]>): string {
  const cells = rows
    .map(
      ([label, value], i) =>
        `<tr>` +
        `<td style="padding:10px 16px;${i > 0 ? `border-top:1px solid ${COLORS.border};` : ''}font-family:${FONT_BODY};font-size:13px;line-height:20px;color:${COLORS.muted};vertical-align:top;width:40%;">${escapeHtml(label)}</td>` +
        `<td style="padding:10px 16px;${i > 0 ? `border-top:1px solid ${COLORS.border};` : ''}font-family:${FONT_BODY};font-size:14px;line-height:20px;color:${COLORS.navy};font-weight:600;vertical-align:top;">${escapeHtml(value)}</td>` +
        `</tr>`
    )
    .join('')
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
    `style="margin:0 0 24px;border-collapse:separate;background:${COLORS.tint};border-radius:10px;">${cells}</table>`
  )
}

function actionHtml(action: { label: string; url: string }): string {
  const url = escapeHtml(action.url)
  // Botão "à prova de bala": a célula pintada leva a cor mesmo no Outlook, que
  // ignora padding e border-radius no <a>. O do site: ciano com texto
  // azul-marinho (texto sobre o ciano nunca é branco, pelo design system).
  // O link de reserva fica no azul primário: ciano sobre branco não se lê.
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 16px;">` +
    `<tr><td align="center" bgcolor="${COLORS.accent}" style="border-radius:10px;background:${COLORS.accent};">` +
    `<a href="${url}" target="_blank" style="display:inline-block;padding:14px 32px;font-family:${FONT_BODY};font-size:15px;line-height:20px;font-weight:700;letter-spacing:-0.15px;color:${COLORS.navy};text-decoration:none;border-radius:10px;">${escapeHtml(action.label)}</a>` +
    `</td></tr></table>` +
    `<p style="margin:0 0 24px;font-family:${FONT_BODY};font-size:12px;line-height:18px;color:${COLORS.muted};">` +
    `Se o botão não abrir, copie e cole este endereço no navegador:<br>` +
    `<a href="${url}" target="_blank" style="color:${COLORS.primary};word-break:break-all;">${url}</a></p>`
  )
}

function headerHtml(c: EmailContent): string {
  const logo =
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>` +
    `<td valign="middle" bgcolor="${COLORS.white}" style="padding:6px;background:${COLORS.white};border-radius:10px;"><img src="${LOGO_URL}" width="28" height="28" alt="" style="display:block;width:28px;height:28px;border:0;outline:none;text-decoration:none;"></td>` +
    `<td valign="middle" style="padding-left:12px;font-family:${FONT_HEADING};font-size:20px;line-height:28px;font-weight:800;letter-spacing:-0.4px;color:${COLORS.white};">Addere</td>` +
    `</tr></table>`
  // A legenda em caixa alta é o único uso de maiúsculas do design system
  const tag = c.tag
    ? `<td align="right" valign="middle" style="padding-left:12px;">` +
      `<span style="display:inline-block;padding:4px 12px;background:${COLORS.tagBg};border:1px solid ${COLORS.tagBorder};border-radius:999px;font-family:${FONT_BODY};font-size:11px;line-height:16px;font-weight:600;letter-spacing:0.66px;text-transform:uppercase;white-space:nowrap;color:${COLORS.accent};">${escapeHtml(c.tag)}</span>` +
      `</td>`
    : ''
  return (
    `<tr><td bgcolor="${COLORS.navy}" style="padding:28px 32px 32px;background:${COLORS.navy};border-radius:16px 16px 0 0;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td valign="middle">${logo}</td>${tag}</tr></table>` +
    `<h1 style="margin:24px 0 0;padding:24px 0 0;border-top:1px solid ${COLORS.navyLine};font-family:${FONT_HEADING};font-size:24px;line-height:32px;font-weight:700;letter-spacing:-0.5px;color:${COLORS.white};">${escapeHtml(c.heading)}</h1>` +
    `</td></tr>` +
    // A faixa do azul ao ciano: o gradiente da marca, com o azul de reserva
    `<tr><td height="4" bgcolor="${COLORS.primary}" style="height:4px;line-height:4px;font-size:0;background:${COLORS.primary};background-image:linear-gradient(90deg,${COLORS.primary},${COLORS.accent});">&nbsp;</td></tr>`
  )
}

function reasonHtml(reason: string): string {
  return (
    `<tr><td bgcolor="${COLORS.surface}" style="padding:16px 32px;background:${COLORS.surface};border-top:1px solid ${COLORS.border};border-radius:0 0 16px 16px;">` +
    `<p style="margin:0;font-family:${FONT_BODY};font-size:12px;line-height:18px;color:${COLORS.muted};">${escapeHtml(reason)}</p>` +
    `</td></tr>`
  )
}

function footerHtml(): string {
  const contato = escapeHtml(CONTRATADA.emailContato)
  const lines = [
    `Dúvidas: responda este e-mail ou escreva para <a href="mailto:${contato}" style="color:${COLORS.primary};text-decoration:none;">${contato}</a>.`,
    // O CNPJ não quebra no hífen na tela estreita do celular
    `${escapeHtml(CONTRATADA.razaoSocial)} · CNPJ <span style="white-space:nowrap;">${escapeHtml(CONTRATADA.cnpj)}</span><br>${escapeHtml(CONTRATADA.endereco)}`,
  ]
  return lines
    .map(
      (l) =>
        `<p style="margin:0 0 8px;font-family:${FONT_BODY};font-size:12px;line-height:18px;color:${COLORS.muted};text-align:center;">${l}</p>`
    )
    .join('')
}

function renderHtml(c: EmailContent): string {
  const body = [
    ...c.paragraphs.map(paragraphHtml),
    c.details?.length ? detailsHtml(c.details) : '',
    c.action ? actionHtml(c.action) : '',
    ...(c.closing ?? []).map(paragraphHtml),
  ].join('')

  // As fontes da marca: o Apple Mail e o iOS carregam; o Gmail fica no Arial e
  // no Roboto da pilha. O Outlook do Windows não pode ver o <link>: com fonte
  // da web na pilha ele cai no Times New Roman, por isso a regra só dele.
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(c.heading)}</title>
<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=Plus+Jakarta+Sans:wght@700;800&display=swap" rel="stylesheet"><!--<![endif]-->
<!--[if mso]><style>body,table,td,p,a,h1,span{font-family:'Segoe UI',Arial,sans-serif !important;}</style><![endif]-->
</head>
<body style="margin:0;padding:0;background:${COLORS.surface};">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;mso-hide:all;">${escapeHtml(c.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.surface}" style="background:${COLORS.surface};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td bgcolor="${COLORS.white}" style="background:${COLORS.white};border:1px solid ${COLORS.border};border-radius:16px;overflow:hidden;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${headerHtml(c)}
<tr><td style="padding:32px 32px 16px;">${body}</td></tr>
${reasonHtml(c.reason)}
</table>
</td></tr>
<tr><td style="padding:24px 16px 0;">${footerHtml()}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`
}

function renderText(c: EmailContent): string {
  const blocks: string[] = [c.heading, ...c.paragraphs.map(htmlToText)]
  if (c.details?.length) blocks.push(c.details.map(([l, v]) => `${l}: ${v}`).join('\n'))
  if (c.action) blocks.push(`${c.action.label}:\n${c.action.url}`)
  blocks.push(...(c.closing ?? []).map(htmlToText))
  blocks.push(
    '—',
    [
      c.reason,
      `Dúvidas: responda este e-mail ou escreva para ${CONTRATADA.emailContato}.`,
      `${CONTRATADA.razaoSocial} · CNPJ ${CONTRATADA.cnpj}`,
      CONTRATADA.endereco,
    ].join('\n')
  )
  return blocks.join('\n\n') + '\n'
}

/** O e-mail no padrão do Addere: HTML e texto puro, do mesmo conteúdo */
export function renderEmail(content: EmailContent): RenderedEmail {
  return { html: renderHtml(content), text: renderText(content) }
}
