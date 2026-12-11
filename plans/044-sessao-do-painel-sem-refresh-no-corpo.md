# Plano 044: O refresh token do painel fica só no cookie, e o script do painel só roda com nonce

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte; não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/auth/auth.routes.ts apps/api/src/plugins/cors.ts apps/api/src/lib/env.ts apps/mobile/src/store/auth.store.ts apps/mobile/src/hooks/useAuth.ts apps/web/src/lib/api.ts apps/web/src/middleware.ts apps/web/next.config.mjs apps/web/src/app/layout.tsx`
> O 032 mexe em `auth.routes.ts` (mensagens de erro): é esperado e não
> conflita com este plano, mas releia os trechos de `:80-85` e `:119-146`
> antes de editar. Se `auth.store.ts` do app mudou o jeito de renovar a
> sessão, é PARADA: a parte A depende dele.

## Status

- **Prioridade**: P3
- **Esforço**: M
- **Risco**: MED. A parte A mexe na resposta do login e do refresh, que o app
  em campo usa. Uma regra errada derruba a sessão dos vendedores. A parte B
  muda a CSP do painel, e uma CSP errada deixa o painel em branco. As duas
  partes são independentes e têm reversão rápida: a parte A por variável de
  ambiente, a parte B pelo rollback da Vercel.
- **Depende de**: nenhum
- **Categoria**: security
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não. O app não muda, e o plano existe para não quebrá-lo:
  ver "Impacto nos clientes".
- **Migration**: não

## Por que isso importa

O painel guarda o refresh token (30 dias) num cookie `httpOnly`, que nenhum
script consegue ler. Esse cuidado se perde porque a API **também devolve o
token no corpo** do login e do refresh, para o app guardar no SecureStore.

Um script injetado no painel (XSS) não precisa ler o cookie. Basta chamar
`POST /auth/refresh` com `X-Requested-With`: o navegador anexa o cookie
sozinho, e a resposta traz um refresh token **novo** no corpo. Esse token vale
30 dias e funciona de qualquer lugar, mandado no corpo.

A CSP do painel, por sua vez, tem `script-src 'self' 'unsafe-inline'`. Com
`'unsafe-inline'`, qualquer `<script>` injetado no HTML roda. É ela que
deveria barrar o XSS.

Um defeito menor, no mesmo caminho: o túnel do Sentry (`/monitoring`) passa
pelo middleware de sessão. Sem o cookie de sessão, o envio do erro é
redirecionado para `/login` e se perde. É exatamente o caso da tela de login
e da sessão expirada.

## Estado atual

**API**: `apps/api/src/modules/auth/auth.routes.ts`

- **Login**:
  - `:80`: `reply.setCookie(COOKIE_NAME, refreshToken, cookieOptions(isProduction))`;
  - `:82-85`: `return reply.send({ accessToken, refreshToken, // mobile persiste no SecureStore para biometria`.
- **Refresh**:
  - `:119-121`: `cookieToken`, `bodyToken` e
    `const token = bodyToken ?? cookieToken`. O corpo tem prioridade;
  - `:129`: `const usingCookie = !bodyToken && Boolean(cookieToken)`. Com
    cookie, exige `X-Requested-With: XMLHttpRequest` (CSRF);
  - `:144`: `setCookie` com o token girado;
  - `:146`: `return reply.send({ accessToken, refreshToken: newToken })`.
- **CORS** (`apps/api/src/plugins/cors.ts`): lista de origens e
  `allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']`
  (`:30`). Um cabeçalho próprio novo exigiria mexer aqui. Este plano não usa
  cabeçalho novo.
- **Teste molde**: `auth/__tests__/refresh-csrf.test.ts` (`app.inject` com e
  sem cookie, corpo e `X-Requested-With`).

**App**: quem depende do token no corpo

- `apps/mobile/src/hooks/useAuth.ts:26`:
  `SecureStore.setItemAsync(REFRESH_TOKEN_KEY, data.refreshToken)` no login.
- `apps/mobile/src/store/auth.store.ts:136-176`, `refreshSession`:
  - **primeiro** tenta o refresh **só com o cookie** (`tryRefresh()` com corpo
    vazio, `:154`);
  - só se falhar, tenta com o token do SecureStore (`:159`);
  - nos dois casos, grava `data.refreshToken` no SecureStore (`:172-173`).

  Ou seja, **o app também faz refresh só com cookie e precisa do token no
  corpo da resposta**. Se a API omitir o token quando o refresh vem do cookie,
  o app grava `undefined`. O `SecureStore.setItemAsync` recusa valor que não é
  string, o `refreshSession` lança, e o vendedor perde a sessão. A regra
  "omitir quando vem do cookie" **quebra o app**: por isso este plano não a
  usa.

**Painel**

- `apps/web/src/lib/api.ts`:
  - `:64-80`: `refreshAccessToken`, com `withCredentials` e `X-Requested-With` (`:70`), que **só lê
    `data.accessToken`**;
  - em todo `apps/web/src`, `refreshToken` aparece só no comentário de `:13`.

  O painel nunca usou o token do corpo.
- `apps/web/next.config.mjs:15-45`: headers para `/(.*)`, com a CSP na
  `:31`: ``script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} https://*.sentry.io``.
  Também tem `style-src 'self' 'unsafe-inline'`, `worker-src 'self' blob:`,
  `connect-src 'self' ${apiUrl} https://*.sentry.io` e
  `frame-ancestors 'none'`.
- `apps/web/next.config.mjs:57`: `tunnelRoute: '/monitoring'`.
- `apps/web/src/middleware.ts`:
  - redireciona para `/login` quando falta o cookie `addere_session`;
  - `matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)']`.
    O `/monitoring` **casa**, e é por isso que o túnel é redirecionado.
- **Script inline próprio**: não há. `dangerouslySetInnerHTML` aparece só em
  `components/contracts/ContractMarkdown.tsx:21`, e é HTML de contrato, não
  script. Não há `next/script`. O tema é aplicado num `useEffect`
  (`app/theme-provider.tsx`).
- 10 páginas já têm `export const dynamic = 'force-dynamic'`, entre elas
  `gestao/*`, `contrato/*` e `plano`. O `app/layout.tsx` não tem.
- Teste: `src/lib/__tests__/middleware.test.ts` compila o `config.matcher`
  com o mesmo `path-to-regexp` do Next.

## Impacto nos clientes

**Parte A (API, token no corpo)**

- **Quem é afetado**: os usuários do painel, de todas as empresas (`ADMIN`,
  `MANAGER`, `SUPERADMIN`).
- **O que muda de forma visível**: nada. O painel nunca leu o token do corpo.
- **App**: nada, nem o antigo, nem o novo. A regra é **"requisição de
  navegador não recebe o token no corpo"**, e navegador é o que manda o
  cabeçalho `Origin`:
  - o navegador **sempre** manda `Origin` num `POST` para outra origem, e o
    painel (Vercel) chama a API (Render) sempre de outra origem;
  - um script não consegue tirar o `Origin`, porque é um cabeçalho proibido
    para scripts. Por isso a regra fecha o caminho do XSS;
  - o app React Native (okhttp no Android, NSURLSession no iOS) **não manda
    `Origin`**. Ele continua recebendo o token no corpo no login e nos dois
    tipos de refresh.

  O passo 2 **mede** isso em produção antes de ligar, em vez de supor.
- **Pré-checagem do plano 019**: não existe seção `044`, e ela não se aplica.
  O que decide é o tipo de cliente, não a empresa. O passo 2 faz o papel da
  pré-checagem.
- **Ordem de publicação**:
  1. Deploy da API com `AUTH_HIDE_REFRESH_FROM_BROWSER=false` (o padrão). A
     resposta não muda, mas o aviso do passo 2 já registra.
  2. **48 horas de observação** em produção (passo 2).
  3. Liga na staging, com o roteiro do passo 4.
  4. Liga em produção.
- **Como reverter**: `AUTH_HIDE_REFRESH_FROM_BROWSER=false` no Render. Reinicia
  em cerca de um minuto, sem build.

**Parte B (painel, CSP com nonce e túnel do Sentry)**

- **Quem é afetado**: todos os usuários do painel.
- **O que muda de forma visível**:
  - nada, se der certo;
  - o painel passa a ser renderizado sob demanda em todas as páginas, porque
    o nonce muda a cada requisição. Isso pode deixar a primeira carga de
    página um pouco mais lenta. As páginas principais (`gestao`, `contrato`,
    `plano`) já são dinâmicas hoje;
  - os erros da tela de login e de sessão expirada passam a chegar ao Sentry.
- **App**: não muda.
- **Ordem de publicação**: independente da parte A.
  1. PR próprio.
  2. Conferir no **preview da Vercel** com o roteiro do passo 8.
  3. Produção.
- **Como reverter**: "Instant Rollback" do deploy anterior na Vercel.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Testes do auth | `cd apps/api && npx vitest run src/modules/auth` | todos passam |
| Testes da API | `cd apps/api && npx vitest run` | todos passam (1706 na base, mais os novos) |
| Testes do web | `cd apps/web && npx vitest run` | todos passam (311 na base, mais os novos) |
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Build | `npm run build:api` e `npm run build:web` | exit 0 (o web precisa de `apps/web/.env.local`, copiado do `.env.local.example`) |
| CSP no HTML | `npm run start --workspace=apps/web` e depois `curl -sI http://localhost:3000/login` | `content-security-policy` com `'nonce-…'` e sem `'unsafe-inline'` em `script-src` |
| Túnel fora do middleware | `curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/monitoring` | qualquer código **menos 307** |

## Escopo

**Parte A (PR 1, API)**:

- `apps/api/src/modules/auth/auth.routes.ts`: login e refresh
- `apps/api/src/modules/auth/browser-client.ts` (criar): funções puras
- `apps/api/src/modules/auth/__tests__/refresh-exposure.test.ts` (criar)
- `apps/api/src/lib/env.ts` e `apps/api/.env.example`: a flag

**Parte B (PR 2, web)**:

- `apps/web/src/lib/csp.ts` (criar): monta a política
- `apps/web/src/middleware.ts`: nonce, CSP e matcher
- `apps/web/next.config.mjs`: tira **só** a entrada `Content-Security-Policy`
- `apps/web/src/app/layout.tsx`: renderização dinâmica
- `apps/web/src/lib/__tests__/csp.test.ts` (criar) e
  `apps/web/src/lib/__tests__/middleware.test.ts`

**Fora do escopo**:

- O app (`apps/mobile`). Nada muda nele.
- `style-src 'unsafe-inline'`. O Tailwind, o Leaflet e o Recharts escrevem
  estilo inline; trocar isso é outro trabalho, de risco visual alto e ganho
  pequeno.
- Os outros headers do `next.config.mjs` (`X-Frame-Options`, `nosniff`,
  `Referrer-Policy`, `Permissions-Policy`). Eles ficam onde estão.
- Encurtar a validade do refresh token ou mudar a rotação.

## Fluxo de git

- Parte A: branch `advisor/044-refresh-fora-do-corpo-no-navegador`, a partir de
  `origin/staging`.
- Parte B: branch `advisor/044-csp-com-nonce`, a partir de `origin/staging`.
  As duas são independentes; **nunca** empilhe uma sobre a outra.
- Commits em português. Exemplos:
  - `fix(auth): navegador não recebe o refresh token no corpo (atrás de flag)`;
  - `fix(web): CSP com nonce no lugar de unsafe-inline e túnel do Sentry fora do middleware`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1 (parte A): a regra, atrás de flag

`apps/api/src/modules/auth/browser-client.ts`:

```ts
import type { FastifyRequest } from 'fastify'

// Navegador sempre manda Origin num POST para outra origem, e script não
// consegue tirá-lo (cabeçalho proibido). O app RN (okhttp/NSURLSession) não
// manda. Plano 044: é assim que a API sabe para quem NÃO devolver o refresh
// token no corpo, sem cabeçalho combinado e sem quebrar app antigo.
export function isBrowserRequest(request: Pick<FastifyRequest, 'headers'>): boolean {
  const origin = request.headers.origin
  return typeof origin === 'string' && origin.length > 0
}

// Sinal de alerta para a observação (passo 2): Origin sem cara de navegador.
// Todo navegador põe "Mozilla/" no User-Agent; okhttp e CFNetwork não põem.
export function isOriginWithoutBrowserAgent(request: Pick<FastifyRequest, 'headers'>): boolean {
  const ua = request.headers['user-agent'] ?? ''
  return isBrowserRequest(request) && !/Mozilla\//.test(ua)
}
```

Em `auth.routes.ts`:

- calcule, no login e no refresh:
  ```ts
  const hideFromBody = env.AUTH_HIDE_REFRESH_FROM_BROWSER === 'true' && isBrowserRequest(request)
  ```
- login (`:82-85`): inclua `refreshToken` no objeto só se `!hideFromBody`.
  Mantenha o comentário do mobile e acrescente "navegador recebe só no cookie
  (plano 044)";
- refresh (`:146`): `reply.send(hideFromBody ? { accessToken } : { accessToken, refreshToken: newToken })`;
- nos dois, **antes** de responder:
  ```ts
  if (isOriginWithoutBrowserAgent(request)) {
    request.log.warn(
      { route: request.routeOptions.url, uaFamily: uaFamily(request.headers['user-agent']) },
      'auth: Origin sem User-Agent de navegador (plano 044)'
    )
  }
  ```
  `uaFamily` corta o UA no primeiro `/` (`okhttp`, `Addere`, `curl`).
  **Nunca** registre o UA inteiro, o e-mail ou o IP.

O `setCookie` continua igual nos dois casos.

Em `lib/env.ts`:
`AUTH_HIDE_REFRESH_FROM_BROWSER: z.enum(['true', 'false']).default('false')`.

Em `.env.example`:

```
# Navegador (requisição com Origin) não recebe o refresh token no corpo do
# login/refresh, só no cookie httpOnly — plano 044. O app RN não manda Origin
# e continua recebendo. Ligue só depois da observação de 48 h do plano.
AUTH_HIDE_REFRESH_FROM_BROWSER=false
```

**Verificar** (`refresh-exposure.test.ts`, no molde de `refresh-csrf.test.ts`,
com `env` mockado nas duas posições da flag):

| Flag | Requisição | Corpo tem `refreshToken`? |
|---|---|---|
| `false` | login com `origin` | **sim** (nada muda desligada) |
| `true` | login com `origin` e UA `Mozilla/5.0` | **não**; o cookie é gravado |
| `true` | login **sem** `origin` (app) | **sim** |
| `true` | refresh com cookie, `X-Requested-With` e `origin` (painel) | **não** |
| `true` | refresh **só com cookie**, `X-Requested-With`, **sem** `origin` (1ª tentativa do app, `auth.store.ts:154`) | **sim** |
| `true` | refresh com token no corpo, sem `origin` (2ª tentativa do app) | **sim** |
| qualquer | `origin` com UA `okhttp/4.12.0` | o aviso é registrado uma vez |

O quinto caso é o mais importante do plano: é o que protege o app.

### Passo 2 (parte A): observação de 48 horas em produção

Com o PR 1 no ar e a flag desligada, procure nos logs do serviço `addere-api`
no Render por `auth: Origin sem User-Agent de navegador` durante 48 horas, das
quais pelo menos um dia útil (o app renova a sessão ao abrir).

**Verificar**: **zero** ocorrências com `uaFamily` `okhttp` ou `Addere`, ou
qualquer família que pareça o app.

- Ocorrências de `curl`, `PostmanRuntime` ou `python-requests` não são o app.
  Anote no PR e siga.
- Uma ocorrência que pareça o app é PARADA: ligar a flag derrubaria a sessão
  dos vendedores.

### Passo 3 (parte A): o painel continua funcionando

Localmente, com a flag `true` na API e o painel em `npm run dev`:

1. faça login;
2. dê F5 numa página interna. O refresh do `api.ts` renova pelo cookie;
3. no DevTools, aba Network, confira que a resposta de `/auth/refresh` **não**
   tem `refreshToken`;
4. deixe a aba aberta e, no console, rode `document.cookie`: o refresh token
   **não** aparece (é `httpOnly`).

### Passo 4 (parte A): ligar

1. **Staging**:
   1. `AUTH_HIDE_REFRESH_FROM_BROWSER=true` no Render.
   2. Repita o passo 3 contra o painel de staging.
   3. Com o app apontando para a staging (build de desenvolvimento ou canal
      de staging, se existir), faça login, feche e abra o app, e use a
      biometria. A sessão tem de sobreviver às três coisas.
   4. Se não houver como apontar o app para a staging, registre no PR. O
      passo 2 é a garantia, e o teste do quinto caso é a prova em código.
2. **Produção**: `AUTH_HIDE_REFRESH_FROM_BROWSER=true`. Nas 24 horas
   seguintes, acompanhe no Sentry e no log os `401` de `/auth/refresh`. Um
   salto deles é sinal de app derrubado: desligue a flag.

### Passo 5 (parte B): a política num lugar só

`apps/web/src/lib/csp.ts`:

```ts
/** CSP do painel (plano 044): script só com o nonce da requisição. */
export function buildCsp(nonce: string, opts: { isDev: boolean; apiUrl: string }): string {
  return [
    "default-src 'self'",
    // 'strict-dynamic': os chunks que o Next injeta herdam a confiança do
    // script com nonce. O host do Sentry fica para navegador sem CSP3.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.isDev ? " 'unsafe-eval'" : ''} https://*.sentry.io`,
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self' blob:",
    "img-src 'self' data: https:",
    `connect-src 'self' ${opts.apiUrl} https://*.sentry.io`,
    "frame-ancestors 'none'",
  ].join('; ')
}
```

Copie os comentários que hoje explicam cada diretiva no `next.config.mjs`
(`:28-30` e `:33-35`) para cá. Eles contam por que `unsafe-eval` existe em dev
e por que `worker-src` tem `blob:`.

### Passo 6 (parte B): middleware com nonce e túnel fora

Em `middleware.ts`:

- nonce por requisição: `const nonce = btoa(crypto.randomUUID())`. O runtime
  Edge tem `crypto.randomUUID` e `btoa`;
- nos caminhos que **não** redirecionam, monte os headers da requisição com
  `x-nonce` e `Content-Security-Policy` e devolva:
  ```ts
  const csp = buildCsp(nonce, { isDev: process.env.NODE_ENV === 'development', apiUrl })
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', csp)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', csp)
  return response
  ```
  O Next lê a CSP **da requisição** para pôr o nonce nos scripts dele.
  `apiUrl` é o mesmo `NEXT_PUBLIC_API_URL ?? 'http://localhost:3333'` do
  `next.config.mjs:3`;
- os dois redirecionamentos (`/login` sem sessão, e página pública com sessão)
  ficam como estão;
- matcher: `'/((?!api|monitoring|_next/static|_next/image|favicon.ico).*)'`.
  O comentário do matcher ganha "e o túnel do Sentry (`/monitoring`), que sem
  sessão era redirecionado e perdia o erro".

Em `next.config.mjs`, tire **só** o objeto `{ key: 'Content-Security-Policy', … }`
(`:24-41`). Os outros quatro headers ficam.

Em `app/layout.tsx`, acrescente `export const dynamic = 'force-dynamic'`, com
o comentário: "nonce da CSP muda a cada requisição (plano 044): página
pré-renderizada no build sairia sem nonce e o navegador bloquearia os
scripts".

### Passo 7 (parte B): testes

- `csp.test.ts`:
  - `script-src` tem o nonce e `'strict-dynamic'`, e **não** tem
    `'unsafe-inline'`;
  - `'unsafe-eval'` só com `isDev`;
  - as outras diretivas, iguais às de hoje.
- `middleware.test.ts`, que acrescenta:
  - `/monitoring` e `/monitoring?o=1&p=2` **não** casam o matcher;
  - uma página interna com sessão devolve `content-security-policy` com
    `'nonce-`;
  - o nonce de duas requisições é diferente;
  - a requisição repassada leva o mesmo nonce. O Next expõe o cabeçalho
    sobrescrito como `x-middleware-request-x-nonce` na resposta do
    `NextResponse.next`;
  - os testes de redirecionamento existentes continuam passando sem mudança.

**Verificar**: `cd apps/web && npx vitest run` passa.

### Passo 8 (parte B): a prova no navegador

1. Rode `npm run build:web && npm run start --workspace=apps/web`, apontando
   para uma API local ou de staging.
2. Rode os dois comandos `curl` da tabela.
3. Rode `curl -s http://localhost:3000/login | grep -o 'nonce="[^"]*"' | head -3`:
   os scripts do HTML têm o **mesmo** nonce do cabeçalho daquela resposta.
4. No navegador, com o DevTools aberto, o **console não pode ter nenhum**
   "Refused to execute" nem "Content Security Policy" nestas telas:
   - `/login` e o login;
   - `/gestao`, com o gráfico;
   - `/inteligencia/equipe`, com o mapa e um clique num marcador;
   - `/piloto`, abrindo um piloto;
   - `/users`, abrindo e salvando o modal.
5. Na tela de login, **sem** estar logado, rode no console
   `throw new Error('teste 044')`. O erro tem de chegar ao Sentry do
   `addere-web`.
6. Repita os itens 4 e 5 no **preview da Vercel** do PR.

## Plano de testes

- API: a tabela do passo 1 em `refresh-exposure.test.ts`. O
  `refresh-csrf.test.ts` existente passa sem mudança.
- Web: `csp.test.ts` e os casos novos de `middleware.test.ts`.
- Manual: os passos 3, 4 e 8.
- **Verificação final**:
  - `npm run type-check` e `npm run lint` saem com 0;
  - os testes da API e do web passam;
  - os dois builds saem com 0.

## Critérios de conclusão

- [ ] Parte A: o caso "refresh só com cookie, sem Origin" devolve o token no corpo (teste)
- [ ] Parte A: 48 horas de observação sem o app mandando `Origin`, registradas no PR
- [ ] Parte A: flag ligada na staging e depois em produção, com data no PR
- [ ] Parte B: `script-src` sem `'unsafe-inline'`; console sem violação de CSP nas telas do passo 8, local e no preview
- [ ] Parte B: `/monitoring` fora do matcher, e o erro da tela de login chega ao Sentry
- [ ] `npm run type-check`, `npm run lint`, os testes e os builds passam
- [ ] Linha do 044 atualizada em `plans/README.md`

## Condições de PARADA

- Na observação do passo 2, o aviso aparece com o que parece ser o app.
- O teste do quinto caso do passo 1 (refresh só com cookie, sem Origin) não
  devolve o token, ou alguém propõe trocar a regra para "omitir quando vem do
  cookie". Isso derruba a sessão do app (`auth.store.ts:154` e `:172-173`).
- Depois de ligar em produção, os `401` de `/auth/refresh` sobem. Desligue a
  flag antes de investigar.
- Parte B: algum script do próprio painel ou de biblioteca precisa de
  `'unsafe-inline'` para rodar, e o nonce não resolve. Nesse caso, **a parte
  B para**, e a parte A segue sozinha. Reporte qual script e em que tela.
- Parte B: a renderização dinâmica deixa alguma página visivelmente lenta no
  preview, com mais de 2 segundos a mais que em produção na mesma tela.

## Decisões registradas

- **`Origin` em vez de um cabeçalho combinado** (`X-Addere-Client: web`). Com
  um cabeçalho opcional, o script injetado faria o refresh **sem** o
  cabeçalho e receberia o token do mesmo jeito: a mudança não fecharia o
  caminho que justifica o plano. Além disso, um cabeçalho novo exigiria mudar
  o `allowedHeaders` do CORS. O `Origin` o navegador sempre manda, e o script
  não consegue tirá-lo.
- **Não usar "veio do cookie" como regra.** O app também faz refresh só com o
  cookie (`auth.store.ts:154`) e grava o token do corpo. Ver "Estado atual".
- **Flag na parte A.** A premissa "o app não manda `Origin`" é medida em
  produção (passo 2) antes de valer, e a reversão não precisa de deploy.

## Notas de manutenção

- Cliente novo da API que rode em navegador (outro painel, o site) não recebe
  refresh token no corpo com a flag ligada. Ele tem de usar o cookie, como o
  painel.
- Se um dia o app passar a mandar `Origin` (uma troca de biblioteca HTTP, por
  exemplo), o aviso do passo 1 aparece no log antes de qualquer vendedor cair:
  desligue a flag e reavalie.
- O comentário "mobile persiste no SecureStore para biometria" no login
  continua verdadeiro. Ele ganhou a segunda metade, "navegador recebe só no
  cookie".
