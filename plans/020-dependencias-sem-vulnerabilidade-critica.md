# Plano 020: A API e o painel rodam sem vulnerabilidade crítica conhecida nas dependências de runtime

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/package.json apps/web/package.json package-lock.json apps/api/src/plugins/jwt.ts apps/api/src/app.ts apps/web/next.config.mjs`
> Se algum desses arquivos mudou desde o carimbo, confira se as versões da
> tabela de "Estado atual" ainda são as instaladas (`node -p "require('<pacote>/package.json').version"`).
> Se alguém já subiu um dos pacotes, pule a linha dele; isso não é PARADA.

## Status

- **Prioridade**: P1
- **Esforço**: S
- **Risco**: LOW. Todas as subidas ficam na mesma versão principal, e a suíte
  (1706 testes na API, 311 no web, 263 no mobile) cobre o comportamento. O
  único ponto sensível é o `trustProxy`, que tem teste próprio.
- **Depende de**: nenhum. **Roda sozinho, antes dos outros planos da série**,
  para que uma regressão de dependência não se misture com mudança de código.
- **Categoria**: security
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não (`apps/mobile` fica fora)
- **Migration**: não

## Por que isso importa

O `npm audit --omit=dev` de 11/12/2026 acusou 5 vulnerabilidades críticas e 27
altas. Várias estão em dependências **diretas** do runtime da API e do painel,
com correção publicada **na mesma versão principal**. Só o `package-lock.json`
segura as versões vulneráveis. As que pesam no Addere:

- **`fastify` 5.8.5.**
  - Contorno de validação de schema.
  - Contorno de autenticação por URL malformada.
  - Falsificação do `X-Forwarded-*` com `trustProxy` por contagem de saltos.
    É exatamente o modo que a API usa (`app.ts:55`), e é dele que sai o
    `request.ip` gravado no **aceite do contrato** (plano 014) e a chave do
    rate limit do login.
- **`fast-jwt` 6.2.2, via `@fastify/jwt` 10.0.0.**
  - Validação de claims contornada quando o payload é um array.
  - Cache do verificador aceitando JWT expirado.
- **`next` 15.5.15.**
  - Contorno do middleware por rotas de prefetch. O `middleware.ts` do painel
    faz o gate das rotas.
  - Execução remota de código no otimizador de imagem.
- **`@sentry/nextjs` 10.52.0:** contorno do middleware quando se usa
  `tunnelRoute`. O painel usa: `next.config.mjs:57`, `tunnelRoute: '/monitoring'`.
- **`axios` 1.15.0**, na API e no web:
  - vazamento de `Proxy-Authorization` em redirect;
  - gadgets de prototype pollution.

  O cliente do Protheus usa axios.

Atualizar fecha tudo isso sem mudar uma linha de código do Addere.

## Estado atual

Versões instaladas hoje (lidas com `node -p "require('<pacote>/package.json').version"`)
e o alvo, sempre dentro da mesma versão principal:

| Pacote | Onde | Declarado | Instalado | Alvo |
|---|---|---|---|---|
| `fastify` | `apps/api/package.json` | `^5.8.5` | 5.8.5 | `^5.12.8` |
| `@fastify/jwt` | `apps/api/package.json` | `^10.0.0` | 10.0.0 | `^10.2.9` (exige `fast-jwt ^6.3.4`) |
| `fast-jwt` | `apps/api/package.json` (direto, mas nenhum arquivo de `src` o importa: só o `@fastify/jwt` usa) | `^6.2.2` | 6.2.2 | `^6.3.8` |
| `@fastify/multipart` | `apps/api/package.json` | `^10.0.0` | — | `^10.1.9` (tira o `@fastify/busboy` vulnerável) |
| `@sentry/node` | `apps/api/package.json` | `^10.52.0` | — | a última 10.x (`npm view @sentry/node@10 version`) |
| `axios` | `apps/api/package.json` e `apps/web/package.json` | `^1.15.0` | 1.15.0 | `^1.22.0` |
| `next` | `apps/web/package.json` | `^15.5.15` | 15.5.15 | `^15.5.29` |
| `@sentry/nextjs` | `apps/web/package.json` | `^10.52.0` | 10.52.0 | a última 10.x (10.78.0 em 11/12/2026) |

- **O JWT:** é registrado em `apps/api/src/plugins/jwt.ts`, com o segredo
  `env.JWT_SECRET`. O schema de env exige `z.string().min(1)`
  (`apps/api/src/lib/env.ts:6`), então o caso "segredo vazio" da advisory do
  `fast-jwt` não se aplica. Os outros casos se aplicam.
- **O `trustProxy`** tem teste próprio em
  `apps/api/src/lib/__tests__/trust-proxy.test.ts`. Ele prova que a entrada
  forjada à esquerda do `X-Forwarded-For` é ignorada e que o 11º login do mesmo
  IP leva 429:

  ```ts
  // apps/api/src/lib/__tests__/trust-proxy.test.ts:46-48
  it('a entrada que o cliente forjou à esquerda é ignorada', async () => {
    expect(await ipFor({ 'x-forwarded-for': '198.51.100.20, 203.0.113.9' })).toBe('203.0.113.9')
  })
  ```

- **O lockfile** é um só, `package-lock.json` na raiz (npm workspaces). Os
  nomes dos workspaces são `@addere/api`, `@addere/web` e `@addere/mobile`.

## Impacto nos clientes

- **Quem é afetado:** todas as empresas, do mesmo jeito. Nada depende de
  configuração por empresa.
- **O que muda de forma visível:** nada, se a suíte e o teste do `trustProxy`
  passarem. O texto de erro do Fastify em requisição inválida pode mudar de
  forma em algum caso de borda. As rotas validam com zod e devolvem as próprias
  mensagens.
- **App antigo e fila:** o app não muda. A API continua aceitando os mesmos
  corpos e devolvendo os mesmos formatos.
- **Pré-checagem:** não há seção no `impact:check`, porque nada varia por
  empresa. A pré-checagem é o staging (ver "Ordem de publicação").
- **Ordem de publicação:**
  1. PR para `staging`.
  2. No staging, confirme:
     - o login normal;
     - a 11ª senha errada seguida dá 429;
     - o painel abre `/gestao` e uma empresa;
     - um erro forçado no painel chega ao Sentry.
  3. Só então para `main`.
- **Como reverter:** `git revert` do commit do lockfile e novo deploy. Não há
  dado gravado em formato novo.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Audit (contagem) | `npm audit --omit=dev --json > %TEMP%/audit-antes.json` e depois `node -e "console.log(require(process.argv[1]).metadata.vulnerabilities)" <arquivo>` | imprime `{ critical, high, ... }` |
| Tipos | `npm run type-check` | exit 0 |
| Lint | `npm run lint` | exit 0 |
| Testes API | `cd apps/api && npx vitest run` | todos passam |
| Teste do proxy | `cd apps/api && npx vitest run src/lib/__tests__/trust-proxy.test.ts` | passa |
| Testes web | `cd apps/web && npx vitest run` | todos passam |
| Testes mobile | `cd apps/mobile && npx jest src/ --ci` | todos passam (o app não muda; é só a prova de que o lockfile não o afetou) |
| Build API | `npm run build:api` | exit 0 |
| Build web | `npm run build:web` (exige `apps/web/.env.local`; se não existir, copie de `apps/web/.env.local.example`) | exit 0 |

## Escopo

**Dentro do escopo:**
- `apps/api/package.json`: só as linhas das dependências da tabela
- `apps/web/package.json`: só `next`, `axios` e `@sentry/nextjs`
- `package-lock.json`

**Fora do escopo** (NÃO toque):
- **`@fastify/static`** (9.1.3; a correção só existe na 11, uma major). Ele
  serve a pasta `/uploads` do módulo `/help`, que o plano 033 propõe remover. Se
  o 033 for feito, a dependência sai; se não, a major entra num plano próprio.
- **`zod` 4, `sharp` 0.35, `expo-router` 58 e `next` 16:** todas majors.
- **Qualquer coisa em `apps/mobile/package.json`:** o Expo pina as versões
  (`~`), e o `expo install --fix` faz upgrade agressivo. O que o audit acusa no
  mobile (`detox`, `expo/cli`, `react-native`, `metro`) é ferramenta de
  desenvolvimento e build, fora do runtime do servidor.
- **`cross-spawn`, `shell-quote`, `brace-expansion`, `js-yaml`, `tar`,
  `undici`:** são transitivos do `eslint`, do `detox`, do Expo CLI e do
  `vitest`, ferramentas de desenvolvimento. Não rode `npm audit fix --force`.
- **Código-fonte:** se algum teste quebrar por mudança de comportamento de
  dependência, é PARADA, não ajuste de código.

## Fluxo de git

- Branch: `advisor/020-dependencias-sem-vulnerabilidade-critica`, a partir de
  `origin/staging`.
- Um commit, com o lockfile e os dois `package.json`. Mensagem no estilo do
  repositório: `fix(deps): fastify, @fastify/jwt, next, axios e Sentry nas versões corrigidas da mesma major`.
- PR direto para `staging`. NÃO faça push nem abra PR sem o operador mandar.

## Passos

### Passo 1: registrar a linha de base do audit

```
npm audit --omit=dev --json > "%TEMP%\audit-antes.json"
```

(No Git Bash, use um caminho absoluto em vez de `%TEMP%`.)

**Verificar**: o `metadata.vulnerabilities` do arquivo mostra `critical` ≥ 1.
Anote os números (em 11/12/2026: `critical: 5, high: 27`).

### Passo 2: subir as dependências da API

```
npm install fastify@^5.12.8 @fastify/jwt@^10.2.9 fast-jwt@^6.3.8 @fastify/multipart@^10.1.9 axios@^1.22.0 @sentry/node@^10 -w @addere/api
```

**Verificar**:
- `node -p "require('fastify/package.json').version"` → `5.12.x` (x ≥ 8);
- `node -p "require('fast-jwt/package.json').version"` → `6.3.x` (x ≥ 8);
- `git diff apps/mobile/package.json` → vazio.

### Passo 3: subir as dependências do painel

```
npm install next@^15.5.29 axios@^1.22.0 @sentry/nextjs@^10 -w @addere/web
```

**Verificar**:
- `node -p "require('next/package.json').version"` → `15.5.x` (x ≥ 29);
- `node -p "require('@sentry/nextjs/package.json').version"` → `10.x` (≥ 10.75.2);
- `git diff apps/mobile/package.json` → vazio.

### Passo 4: rodar a suíte inteira

Rode, nesta ordem: `npm run type-check`, `npm run lint`, os testes da API, o
teste do proxy, os testes do web, os testes do mobile, `npm run build:api` e
`npm run build:web`.

**Verificar**: todos saem com 0. O `trust-proxy.test.ts` passa sem alteração.

### Passo 5: comparar o audit

```
npm audit --omit=dev --json > "%TEMP%\audit-depois.json"
```

**Verificar**:
- **Diretos:** `fast-jwt`, `next`, `@sentry/nextjs`, `fastify` e `axios` **não
  aparecem** em `vulnerabilities` com severidade `critical` ou `high`.
- **Transitivos da API:** `@fastify/busboy`, `follow-redirects`, `form-data`,
  `fast-uri` e `find-my-way` também não aparecem.
- **`critical`:** menor que no passo 1. O que sobrar de `critical` precisa ser
  só `cross-spawn` (via `eslint`/`execa`) e `shell-quote` (via `detox`),
  ferramentas de desenvolvimento.

Registre no corpo do PR a tabela antes e depois.

## Plano de testes

Nenhum teste novo: a mudança é de dependência. A rede é a suíte existente, com
atenção especial a três testes:

- `apps/api/src/lib/__tests__/trust-proxy.test.ts`: IP do aceite e rate limit;
- os testes de rota que usam `app.inject` com JWT (por exemplo
  `apps/api/src/modules/users/__tests__/users-routes.test.ts`), que exercitam
  o `@fastify/jwt` novo;
- `apps/web/src/lib/__tests__/middleware.test.ts`: o gate do painel com o
  `next` novo.

## Critérios de conclusão

- [ ] `npm run type-check`, `npm run lint`, `npm run build:api` e `npm run build:web` saem com 0
- [ ] As suítes da API, do web e do mobile passam, com o mesmo número de testes da base
- [ ] `npm audit --omit=dev --json` não lista `fast-jwt`, `next`, `@sentry/nextjs`, `fastify` nem `axios` como `critical` ou `high`
- [ ] `git diff --stat` mostra só `apps/api/package.json`, `apps/web/package.json` e `package-lock.json`
- [ ] Linha do 020 atualizada em `plans/README.md`

## Condições de PARADA

- **O `trust-proxy.test.ts` falha depois do passo 2.** O `request.ip` mudou de
  comportamento, e isso afeta o IP gravado no aceite do contrato e o rate limit
  do login de todos os clientes. Não ajuste o teste nem o `TRUST_PROXY_HOPS`:
  reporte a saída.
- **Algum teste de rota com JWT falha com 401 onde antes passava.** O
  `@fastify/jwt` novo mudou a verificação; reporte.
- **O `npm install` tenta mudar `apps/mobile/package.json`** ou qualquer pacote
  `expo-*` ou `react-native*` no lockfile, por conflito de peer dependency.
- **O build do web falha por mudança do `@sentry/nextjs`** em
  `withSentryConfig` (`next.config.mjs:48-57`): não reescreva a configuração.
  Exceção: o build falha ao baixar a fonte do Google (falha conhecida e
  intermitente do `next/font`). Rode de novo antes de considerar PARADA.

## Notas de manutenção

- Depois deste plano, o `npm audit --omit=dev` passa a mostrar quase só
  ferramenta de desenvolvimento e majors. As majors pendentes, cada uma no seu
  plano:
  - `@fastify/static`: plano 033 (remove) ou um plano próprio;
  - `zod` 4;
  - `next` 16, que vem depois do React 19 (plano 041);
  - Prisma 6 (plano 042).
- O `fast-jwt` está declarado como dependência direta da API sem que o código o
  importe. Ele está ali para forçar a versão. Quando o `@fastify/jwt` passar a
  exigir uma versão corrigida por conta própria, a linha pode sair, em outro PR.
- Ao revisar, olhe com atenção o diff do `package-lock.json` nas entradas
  `node_modules/expo*` e `node_modules/react-native*`: não deve haver mudança
  de versão nelas.
