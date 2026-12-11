# Plano 032: Erro interno fica no log, não na tela

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/auth/auth.routes.ts apps/api/src/modules/auth/auth.service.ts apps/api/src/modules/orders/orders.routes.ts apps/api/src/modules/sync/sync.routes.ts apps/api/src/modules/companies/companies.service.ts apps/api/src/app.ts apps/web/src/app/api/cron/weekly-report/route.ts apps/web/src/lib/pilot-auth.ts`
> O plano 024 mexe em `orders.routes.ts` (só os handlers `/:id/status` e
> `/:id/sync`, não o `toUnprocessable`). Se algum arquivo mudou, compare os
> trechos de "Estado atual" com o código vivo. Se não baterem, é condição de
> PARADA.

## Status

- **Prioridade**: P2
- **Esforço**: M
- **Risco**: LOW
- **Depende de**: 019, para a pré-checagem (seção `032`). Melhor depois do 024,
  que toca o mesmo arquivo.
- **Categoria**: security
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

O handler global de erro (`lib/error-handler.ts`) já faz a coisa certa: erro
inesperado vira "Erro interno do servidor" e vai para o log. Cinco lugares
escapam dele:

1. **Login, refresh e redefinição de senha** devolvem `err.message` de
   qualquer erro.
   - Banco fora do ar → o texto cru do Prisma (com o endereço do banco) aparece
     na tela de login.
   - Status 401 para uma falha do servidor.
2. **Envio e consulta de pedido no app** (`toUnprocessable`) transformam
   qualquer erro em 422 com a mensagem crua. As mensagens do cliente Protheus
   trazem a URL do ERP do cliente (host e porta internos). O vendedor vê isso
   no celular, e o Prisma também cai aqui.
3. **O cron do relatório semanal** compara o cabeçalho com
   `` `Bearer ${process.env.CRON_SECRET}` ``. Sem a variável, o texto literal
   `Bearer undefined` autoriza o envio do relatório para todos os pilotos. O
   `pilot-auth.ts` vizinho já tem a guarda; o cron não.
4. **`GET /companies`** (SUPERADMIN) devolve a linha inteira da empresa,
   inclusive `usrProtheus` e `passProtheus` (criptografada). O detalhe da
   empresa já mascara; a lista não.
5. **O log de requisição grava a URL com a query.** A busca de clientes
   (`/customers?search=`) leva CPF, CNPJ e nome ao log do Render.

## Estado atual

- **`apps/api/src/modules/auth/auth.service.ts`**, erros como `Error` puro:
  - linha 26: `throw new Error('Credenciais inválidas')`;
  - linha 48: `throw new Error('Refresh token inválido ou expirado')`;
  - linha 52: `throw new Error('Usuário inativo')`;
  - linha 150: `throw new Error('Token inválido ou expirado')`.
- **`apps/api/src/modules/auth/auth.routes.ts`**:
  - linhas 94-96 (login): `catch (err) { return reply.status(401).send({ message: (err as Error).message }) }`;
  - linhas 147-149 (refresh): o mesmo;
  - linhas 295-297 (reset): o mesmo, com 400.
- **`apps/api/src/modules/orders/orders.routes.ts:20-25`**:

    ```ts
    // O módulo de sync ainda lança Error puro — até a migração dele, os erros de
    // integração viram 422 aqui em vez de caírem como 500 no handler global
    function toUnprocessable(err: unknown): never {
      if (err instanceof AppError) throw err
      throw unprocessable((err as Error).message)
    }
    ```

  Usado nas linhas 99 (`/:id/status`) e 113 (`/:id/sync`).
- **As mensagens que chegam ali com endereço:**
  - `apps/api/src/modules/sync/protheus.client.ts`:
    - linha 97: `URL inválida: ${urlStr}`;
    - linhas 113 e 115: redirects;
    - linha 137: `Protheus ${status} em ${urlStr}`;
    - linha 156: `Timeout de Ns em ${urlStr}`;
    - linha 205 (`enrichError`): `Protheus ${status} em ${url} — ${detail}`.
  - `apps/api/src/lib/url-validator.ts:42,53,60`: citam a URL, o host e o IP resolvido.
  - Erros de rede do Node (`connect ECONNREFUSED <ip>:<porta>`) passam direto.
- **O detalhe curto do ERP é desejado.** O commit `591c2f0` criou
  `protheusErrorDetail` (`protheus.client.ts:183`, até 200 caracteres, sem
  HTML) para o vendedor saber se é permissão, caminho ou outro motivo. O plano
  mantém o detalhe e tira só o endereço.
- **O ERP que recusa o pedido já sai certo:** `badGateway(Mensagem)`
  (`orders.sync.ts:74`) é `AppError` e passa intacto.
- **`apps/api/src/modules/sync/sync.routes.ts`**, dois `catch` que respondem
  502 com `err.message`, para públicos diferentes:
  - **linhas 89-96** (`POST /sync/products`, `/customers` etc.): rotas do ADMIN
    (`sync.protheus`). Ele configurou as URLs, então a URL ali é diagnóstico
    legítimo. Mas um erro do Prisma no upsert também cai ali.
  - **linhas 296-300** (`GET /sync/metas`, só `authenticate` +
    `requireCompany`): quem chama é o **app do vendedor**
    (`apps/mobile/src/hooks/usePedidos.ts:94`), e a mensagem leva a URL do
    `apiMetaVend`.
- **`apps/web/src/app/api/cron/weekly-report/route.ts:8-12`**:

    ```ts
    const authHeader = req.headers.get('authorization')
    const manualSecret = req.headers.get('x-cron-secret')
    const expected = process.env.CRON_SECRET
    const authorized = authHeader === `Bearer ${expected}` || manualSecret === expected
    ```

  Compare com `apps/web/src/lib/pilot-auth.ts:12`:
  `if (secret && (authHeader === \`Bearer ${secret}\` || manualSecret === secret))`.
  O cron está em `apps/web/vercel.json` (`0 8 * * 1`).
- **`apps/api/src/modules/companies/companies.service.ts:17-25`**:
  `listCompanies` usa `findMany` com `include: { _count }`, sem `select`.
  `getCompanyById` (linha 69) mascara `passProtheus` com `'••••••••'`.
  Consumidores da lista:
  - `apps/web/src/hooks/useCompanies.ts:20`, tipo `CompanyListItem`
    (`packages/types/src/index.ts:139-147`): `id`, `name`, `cnpj`,
    `idProtheus`, `active`, `createdAt`, `_count`;
  - `CreatePilotModal.tsx:56,96`, `gestao/faturas/page.tsx`, `InvoiceModals.tsx`, `users/page.tsx`, `vendedores/page.tsx` e o seletor de empresa do `(admin)/layout.tsx:263,297`: só `id`,
    `name`, `cnpj` e `active` (o `pendingDocument` do layout vem do `/auth/me`, não da lista).
- **`apps/api/src/app.ts:56-58`**: `logger: { level: ... }`, sem
  `serializers`. O serializador padrão do Fastify grava `req.url` com a query.
- **Antecedente:** `users.routes.ts:6-11` registra a mesma correção feita só
  ali ("o catch antigo repassava o `message` de qualquer erro, e a mensagem
  crua do Prisma ... chegava ao painel").

## Impacto nos clientes

- **Quem é afetado:** ninguém, no uso normal. As mensagens esperadas são as
  mesmas palavra por palavra: "Credenciais inválidas", "Refresh token inválido
  ou expirado", "Usuário inativo", "Token inválido ou expirado", e o texto do
  ERP ao recusar um pedido.
- **O que muda na tela:**
  - **Falha no envio ao Protheus**, no app: de
    `Protheus 403 em http://<host>:<porta>/rest/... — usuário sem acesso` para
    `Protheus 403 — usuário sem acesso`.
  - **Falha ao buscar a meta do vendedor** (`/sync/metas`): a mesma limpeza,
    e o status continua 502.
  - **Timeout e rede:** viram "O Protheus não respondeu..." ou "Não foi
    possível falar com o Protheus...". O endereço continua no log de chamadas
    do Protheus (`logProtheusCall`), que o ADMIN vê no painel.
  - **Falha do servidor no login ou no refresh** (banco fora do ar, por
    exemplo): de 401 com o texto do Prisma para 500 "Erro interno do servidor".
    - No app, o comportamento é o mesmo de hoje: qualquer resposta do servidor
      ao refresh desloga (`apps/mobile/src/lib/api.ts:88-90`), seja 401 ou 500.
    - No painel, o login mostra a mensagem do servidor
      (`getApiErrorMessage`), agora sem o texto do Prisma.
- **App antigo e fila:** as rotas, os status das respostas esperadas e o
  formato `{ message }` não mudam.
  - O `/orders/:id/sync` só ganha 500 no lugar do 422 quando o erro é do
    Prisma. Hoje isso já é um erro mostrado ao usuário; continua sendo.
  - O `POST /orders`, cujo 4xx/5xx decide se o pedido entra na fila do app,
    não é tocado.
- **Relatório semanal:** se o `CRON_SECRET` está configurado no Vercel, nada
  muda. Se não está, o cron **já** recebia 401 (o Vercel só manda o cabeçalho
  quando a variável existe), e continua igual.
- **Pré-checagem obrigatória:**
  - `npm run impact:check -w @addere/api -- --section 032` (plano 019): lista
    os pilotos ativos, que são os destinatários do relatório. É informativo.
  - **E, à mão, no painel do Vercel (projeto web, ambiente Production):**
    confirme que `CRON_SECRET` existe e que a última execução do cron
    `/api/cron/weekly-report` respondeu 200. **Não copie o valor para lugar
    nenhum.** Se a variável não existir, o relatório semanal já está parado;
    avise o operador, porque é outro problema e está fora deste plano.
- **Ordem de publicação:** API e web são independentes; qualquer ordem.
- **Como reverter:** `git revert` em cada um. Sem migration.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` | exit 0 |
| Lint | `npm run lint` | exit 0 |
| Testes API | `cd apps/api && npx vitest run` | todos passam |
| Testes web | `cd apps/web && npx vitest run` | todos passam |
| Build web | `npm run build:web` | exit 0 (precisa de `apps/web/.env.local`, copiado de `.env.local.example`) |

## Escopo

**Dentro do escopo:**
- `apps/api/src/modules/auth/auth.service.ts`: só os 4 `throw new Error`
- `apps/api/src/modules/auth/auth.routes.ts`: só os 3 `catch`
- `apps/api/src/lib/public-error.ts` (criar), com o teste
- `apps/api/src/modules/orders/orders.routes.ts`: só `toUnprocessable`
- `apps/api/src/modules/sync/sync.routes.ts`: só os dois `catch` de 502 (linhas 89-96, do ADMIN, e 296-300, do `/sync/metas` do vendedor)
- `apps/api/src/modules/companies/companies.service.ts`: só `listCompanies`
- `apps/api/src/lib/log-redact.ts` (criar), com o teste, e `apps/api/src/app.ts`: só a opção `logger`
- `apps/web/src/lib/pilot-auth.ts`: extrair `isCronAuthorized`
- `apps/web/src/app/api/cron/weekly-report/route.ts`: usar `isCronAuthorized`
- Testes correspondentes

**Fora do escopo** (NÃO toque):
- **O texto de `protheus.client.ts` e de `url-validator.ts`.** O log de
  chamadas e as telas de teste do ADMIN precisam do endereço. A limpeza é na
  borda que fala com o vendedor. O plano 035 reescreve o `url-validator.ts`.
- **As rotas `test-*` do `sync.routes.ts`**, que devolvem o corpo do ERP ao
  ADMIN: é o plano 035.
- **O deslogar do app em qualquer resposta ao refresh**
  (`apps/mobile/src/lib/api.ts:88-90`). Deslogar só em 401/403 exige OTA; fica
  como desdobramento.
- `apps/api/src/lib/error-handler.ts`: já está certo.

## Fluxo de git

- Branch: `advisor/032-erro-interno-fica-no-log`, a partir de `origin/staging`.
- Commits em português, um por item, ex.: `fix(auth): erro do servidor no login não mostra o texto do banco`.
- PR direto para `staging`. NÃO faça push nem abra PR sem o operador mandar.

## Passos

### Passo 1: autenticação lança `AppError`, e a rota não engole o resto

1. Em `auth.service.ts`, troque os quatro `throw new Error(msg)` por
   `throw new AppError(401, msg)` (linhas 26, 48, 52) e `throw badRequest(msg)`
   (linha 150). **Mantenha as mensagens exatamente iguais.** `AppError` e
   `badRequest` vêm de `../../lib/errors`.
2. Em `auth.routes.ts`, nos três `catch` (linhas 94-96, 147-149, 295-297):

    ```ts
    } catch (err) {
      // AppError (credencial, token, usuário inativo) responde como antes; o
      // resto vai ao handler global (500 genérico + log) — plano 032
      if (err instanceof AppError) {
        return reply.status(err.statusCode).send({ message: err.message })
      }
      throw err
    }
    ```

3. Testes, em `auth/__tests__/auth-errors.test.ts`, no padrão de
   `refresh-csrf.test.ts`:
   - login com senha errada → 401 `{ message: 'Credenciais inválidas' }`;
   - login com `prismaMock.user.findFirst` rejeitando
     `new Error("Can't reach database server at db.interno:5432")` → 500, e o
     corpo **não** contém `db.interno`;
   - o mesmo para o refresh e o reset.

**Verificar**: `cd apps/api && npx vitest run src/modules/auth` → passa, e os
testes de auth que já existiam continuam passando.

### Passo 2: a mensagem pública do erro de integração

Crie `apps/api/src/lib/public-error.ts`:

```ts
// O que o vendedor vê quando o envio ou a consulta ao Protheus falha. O texto
// completo (com URL do ERP) fica no log de chamadas do Protheus e no log do
// servidor; na tela, só o status e o detalhe curto do ERP — plano 032.
import { Prisma } from '@prisma/client'
import { AppError, unprocessable } from './errors'
import { protheusErrorDetail } from '../modules/sync/protheus.client'

const ADDRESS = /(https?:\/\/\S+|\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b|"[^"]*")/i

export function toPublicIntegrationError(err: unknown): Error {
  if (err instanceof AppError) return err
  if (
    err instanceof Prisma.PrismaClientKnownRequestError ||
    err instanceof Prisma.PrismaClientUnknownRequestError ||
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientValidationError
  ) return err as Error // handler global: 500 genérico + log
  const e = err as { message?: string; response?: { status?: number; data?: unknown } }
  if (e.response?.status) {
    const detail = protheusErrorDetail(e.response.data)
    return unprocessable(`Protheus ${e.response.status}${detail ? ` — ${detail}` : ''}`)
  }
  const message = e.message ?? ''
  if (/^Timeout/i.test(message))
    return unprocessable('O Protheus não respondeu a tempo. Tente de novo em alguns minutos.')
  if (!message || ADDRESS.test(message))
    return unprocessable('Não foi possível falar com o Protheus agora. Se continuar, avise o administrador.')
  return unprocessable(message)
}
```

- **O import de `protheusErrorDetail`:** se ele criar ciclo
  (`lib` → `modules`), mova a função para `apps/api/src/lib/protheus-error-detail.ts`
  e reexporte de `protheus.client.ts`, para não quebrar quem já importa de lá.
- **As mensagens sem endereço passam como estão**, por exemplo "Protheus
  encerrou a conexão sem responder..." (`protheus.client.ts:295`) e "Token não
  encontrado na resposta...". Hoje o vendedor já as vê, e elas ajudam o suporte.

Em `orders.routes.ts`, `toUnprocessable` passa a ser:

```ts
function toUnprocessable(err: unknown): never {
  throw toPublicIntegrationError(err)
}
```

Atualize o comentário das linhas 20-21.

Testes em `lib/__tests__/public-error.test.ts`, um por ramo:
- `AppError` passa igual;
- Prisma volta o próprio erro;
- erro com `response: { status: 403, data: { message: 'usuário sem acesso' } }`
  e `message` com URL → `Protheus 403 — usuário sem acesso`, sem `http`;
- `Timeout de 60s em http://...` → a mensagem de timeout;
- `connect ECONNREFUSED 10.1.2.3:8088` → a genérica;
- `Protheus encerrou a conexão sem responder...` → igual.

**Verificar**: `cd apps/api && npx vitest run src/lib src/modules/orders` → passa.

### Passo 3: as rotas de sincronização não mostram o Prisma

Em `sync.routes.ts`:

- **`catch` das linhas 89-96 (ADMIN):** antes do `reply.status(502)`, um erro
  do Prisma (`instanceof Prisma.PrismaClient*Error`, como no passo 2) é
  relançado com `throw err`. **O resto continua com a mensagem como está:** é
  o ADMIN quem lê, e a URL é diagnóstico dele.
- **`catch` das linhas 296-300 (`/sync/metas`, vendedor):** use a mensagem
  pública e **mantenha o 502**, para o app não perceber diferença de status:

    ```ts
    const pub = toPublicIntegrationError(err)
    if (!(pub instanceof AppError)) throw err // Prisma → handler global
    return reply.status(502).send({ message: pub.message })
    ```

  O `if (err instanceof Error && 'statusCode' in err) throw err` que já existe
  continua antes disso.

Testes: `/sync/metas` com um erro cuja mensagem tenha `http://` → 502 sem
`http` no corpo; `/sync/products` com erro do Prisma → 500.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync` → passa.

### Passo 4: a lista de empresas sem credencial

Em `companies.service.ts:17-25`, troque o `include` por `select`:

```ts
select: {
  id: true, name: true, cnpj: true, idProtheus: true, active: true, createdAt: true,
  _count: { select: { users: true, branches: true, orders: true } },
},
```

Esses são exatamente os campos de `CompanyListItem`, que é o que os dois
consumidores leem (ver "Estado atual").

- Rode de novo `grep -rln "useCompanies()\|'/companies')" apps/web/src` e
  confira se apareceu consumidor novo que leia campo fora dessa lista. Se
  aparecer, acrescente o campo ao `select`, **desde que não seja `apiToken`,
  `api*`, `usrProtheus`, `passProtheus` ou `syncConfig`**, e anote no PR.
- Teste em `apps/api/src/modules/companies/__tests__/companies-scope.test.ts`
  (ou num arquivo novo ao lado): `findMany` chamado com `select` sem
  `passProtheus` nem `usrProtheus`.

**Verificar**: `cd apps/api && npx vitest run src/modules/companies` e
`npm run type-check` → passam.

### Passo 5: o log de requisição sem os valores da query

1. Crie `apps/api/src/lib/log-redact.ts`:

    ```ts
    // A query pode levar CPF/CNPJ (busca de clientes) — o log guarda o nome do
    // parâmetro, não o valor (plano 032)
    export function redactQuery(url: string): string {
      const i = url.indexOf('?')
      if (i < 0) return url
      const params = new URLSearchParams(url.slice(i + 1))
      const keys = [...new Set([...params.keys()])]
      return `${url.slice(0, i)}?${keys.map((k) => `${k}=…`).join('&')}`
    }
    ```

2. Em `app.ts:56-58`, acrescente ao `logger`:

    ```ts
    serializers: {
      req: (req) => ({
        method: req.method,
        url: redactQuery(req.url),
        hostname: req.hostname,
        remoteAddress: req.ip,
      }),
    },
    ```

   - Confira na documentação do Fastify 5 o tipo do `req` no serializador
     (`FastifyRequest` ou `RawRequest`). Se `req.ip` não existir ali, use o
     mesmo campo que o serializador padrão usa.
   - **Mantenha `remoteAddress`:** o `trust-proxy.test.ts` e a investigação de
     abuso dependem dele.
3. Teste em `lib/__tests__/log-redact.test.ts`:
   - `/customers?search=12345678000199` → `/customers?search=…`;
   - URL sem query fica igual;
   - chave repetida aparece uma vez só.

**Verificar**: `cd apps/api && npx vitest run src/lib` → passa. `npm run dev`
na API e um `GET /customers?search=teste` (com token de teste local) → o log
mostra `search=…`.

### Passo 6: o cron do relatório semanal exige o segredo

1. Em `apps/web/src/lib/pilot-auth.ts`, extraia e exporte:

    ```ts
    import { timingSafeEqual } from 'node:crypto'

    const same = (a: string | null, b: string) =>
      !!a && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

    /** Vercel Cron (Bearer) ou chamada manual (x-cron-secret). Sem CRON_SECRET, ninguém. */
    export function isCronAuthorized(req: NextRequest): boolean {
      const secret = process.env.CRON_SECRET
      if (!secret) return false
      return same(req.headers.get('authorization'), `Bearer ${secret}`) ||
        same(req.headers.get('x-cron-secret'), secret)
    }
    ```

   Use em `isPilotRequestAuthorized` (linha 12), no lugar da condição atual.
2. Em `weekly-report/route.ts:8-12`: `if (!isCronAuthorized(req)) return 401`.
   Apague as três variáveis locais.
3. Testes em `apps/web/src/lib/__tests__/pilot-auth.test.ts`, que já testa o
   `CRON_SECRET`:
   - sem `CRON_SECRET`, `Authorization: Bearer undefined` → `false`;
   - sem `CRON_SECRET`, sem cabeçalho → `false`;
   - com o segredo certo, no Bearer ou no `x-cron-secret` → `true`;
   - errado, com o mesmo tamanho → `false`.

**Verificar**: `cd apps/web && npx vitest run` → passa. `npm run build:web` → exit 0.

## Plano de testes

Os casos estão em cada passo. Os que provam o objetivo do plano são:
- os de **mensagem sem endereço** (passos 1 e 2): o corpo da resposta não
  contém `http`, IP nem o texto do Prisma;
- o de **`Bearer undefined`** (passo 6).

Use `apps/api/src/lib/__tests__/error-handler.test.ts` como padrão para os
testes de resposta.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` e `cd apps/web && npx vitest run` passam
- [ ] `grep -rn "(err as Error).message" apps/api/src/modules/auth/auth.routes.ts apps/api/src/modules/orders/orders.routes.ts` → nada
- [ ] `grep -n "Bearer \${expected}" apps/web/src/app/api/cron/weekly-report/route.ts` → nada
- [ ] `npm run build:web` sai com 0
- [ ] A conferência do `CRON_SECRET` no Vercel foi registrada no PR (existe, sim ou não; **sem o valor**)
- [ ] `git status` mostra só os arquivos do escopo
- [ ] Linha do 032 atualizada em `plans/README.md`

## Condições de PARADA

- **O `CRON_SECRET` não existe em Production no Vercel.** O relatório semanal
  já está parado, e decidir o que fazer é do operador. Registre e pare antes
  do deploy do web.
- **Alguma mensagem esperada muda de texto** num teste existente do app ou do
  painel (por exemplo, um teste que confira "Credenciais inválidas"). O texto
  é contrato com as telas. Não ajuste o teste para passar: reporte.
- **O import de `protheusErrorDetail` em `lib/` cria ciclo** e mover a função
  quebra outro import fora do escopo.
- **O serializador de `req` muda o formato do log** de um jeito que quebra
  algum alerta ou consulta do Sentry/Render que o operador use. Pergunte antes
  de publicar, se não tiver certeza.

## Notas de manutenção

- **Regra:** rota não faz `catch` que devolve `err.message`. Ou o serviço lança
  `AppError` com uma mensagem pensada para a tela, ou o erro vai para o handler
  global. Ao revisar PR, procure `(err as Error).message` em `*.routes.ts`.
- **Desdobramento registrado:** o app desloga em qualquer resposta do servidor
  ao refresh (`apps/mobile/src/lib/api.ts:88-90`). Com este plano, um banco
  fora do ar devolve 500 em vez de 401, e o app poderia manter a sessão se
  deslogasse só em 401/403. Exige OTA; combine com o próximo plano que toque o
  app (021, 030 ou 036).
- O Sentry pode capturar a URL com a query por conta própria. A configuração
  está em `apps/api/src/lib/sentry.ts`, sem `beforeSend` hoje. Limpar
  `request.query_string` ali fica fora deste plano.
