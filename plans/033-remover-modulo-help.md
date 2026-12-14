# Plano 033: Tirar a rota `/help` e a pasta `/uploads`, que nenhum app chama e que servem arquivo do disco efêmero do Render

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/app.ts apps/api/src/modules/help/ apps/api/src/lib/env.ts apps/api/package.json apps/api/src/middleware/__tests__/authenticate-company-block.test.ts apps/mobile/src apps/web/src`
> Se o `app.ts` mudou nas linhas de multipart/static/help, compare com "Estado
> atual". Se o app ou o painel passaram a chamar `/help` (passo 1), é condição
> de PARADA.

## Status

- **Prioridade**: P2
- **Esforço**: S
- **Risco**: LOW — nenhum cliente chama a rota hoje; o que sai é superfície de
  ataque e duas dependências
- **Depende de**: decisão do usuário registrada (passo 0). Relaciona-se com o
  020: se este plano for feito, o `@fastify/static` sai e o 020 não precisa da
  major dele.
- **Categoria**: security / tech-debt
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não (a tabela `help_reports` fica)

## Por que isso importa

A API tem uma "Central de Ajuda" pela metade:

- `POST /help/report` recebe texto mais uma imagem de até 5 MB e grava no disco;
- `GET /help/reports` lista os reportes do próprio usuário;
- `/uploads/*` serve os arquivos gravados.

Nenhum app chama nenhuma dessas rotas: não há tela no celular nem no painel.
Mesmo assim, elas carregam:

- **duas dependências:** `@fastify/multipart` e `@fastify/static`. A correção
  de segurança do `@fastify/static` só existe numa versão principal nova (plano
  020, linha 140);
- **um endpoint de upload aberto** a qualquer usuário autenticado de qualquer
  empresa;
- **gravação em `uploads/` no disco do Render,** que não tem disco persistente
  no `render.yaml`. Todo deploy apagaria o que foi gravado.

A recomendação é tirar. Se o produto quiser uma Central de Ajuda, ela deve
nascer de novo com tela, armazenamento de objeto e um responsável por
responder, não a partir deste esqueleto.

## Estado atual

- Os arquivos do módulo são `apps/api/src/modules/help/help.routes.ts`,
  `help.schema.ts` e `help.service.ts`. Não há pasta `__tests__`.
- O `app.ts` registra multipart e static **só** para isso:

  ```ts
  // apps/api/src/app.ts:4-7
  import multipart from '@fastify/multipart'
  import staticPlugin from '@fastify/static'
  import path from 'node:path'
  import fs from 'node:fs'
  // apps/api/src/app.ts:26
  import helpRoutes from './modules/help/help.routes'
  // apps/api/src/app.ts:72-84
  // Upload de arquivos (screenshots da Central de Ajuda) — max 5MB, 1 arquivo por request
  await app.register(multipart, {
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  })

  // Serve pasta uploads/ (screenshots da Central de Ajuda) — somente autenticado:
  // as URLs contêm userId/ticketId e não podem ser públicas
  const uploadRoot = path.resolve(process.cwd(), env.UPLOAD_DIR)
  fs.mkdirSync(uploadRoot, { recursive: true })
  await app.register(async (scope) => {
    scope.addHook('onRequest', authenticate)
    await scope.register(staticPlugin, { root: uploadRoot, prefix: '/uploads/' })
  })
  // apps/api/src/app.ts:121
  await app.register(helpRoutes, { prefix: '/help' })
  ```

  O `authenticate` (import na linha 37) só é usado no `app.ts` dentro desse
  escopo de `/uploads`. `path`, `fs` e `env` — confira se `env` continua usado
  (é, na linha 55 e em outras).
- Uma busca no repositório por `@fastify/multipart`/`@fastify/static` só acha
  `app.ts:4-5` e `apps/api/package.json:27,29`.
- `UPLOAD_DIR` aparece em:
  - `apps/api/src/lib/env.ts:13` (`UPLOAD_DIR: z.string().default('uploads')`);
  - `.env.example:30-31` e `apps/api/.env.example:29-30`;
  - `apps/api/e2e-billing/start-api.sh:31`, que também cria a pasta na linha
    13 (`mkdir -p "$E2E/uploads"`);
  - `help.routes.ts:10`;
  - `apps/api/e2e-billing/RELATORIO-2026-10-18.md:17`, que é registro
    histórico e **não** deve ser editado.

  **Não** aparece no `render.yaml`. O `z.object` do env ignora chave
  desconhecida, então uma `UPLOAD_DIR` que sobrar no painel do Render não
  quebra o boot.
- O teste de bloqueio de empresa cobre o `/uploads`:

  ```ts
  // apps/api/src/middleware/__tests__/authenticate-company-block.test.ts:1-4
  // Bloqueio por rota (plano 017): o authenticate devolve 403 COMPANY_BLOCKED
  // para empresa bloqueada ou desativada em toda rota de negócio, por qualquer
  // guarda (authenticate, requirePermission, requireCompanyScope e o hook de
  // /uploads), e deixa passar só /auth/me, /auth/me/permissions e /billing/me/*.
  // ...:125-127
  it('GET /uploads/qualquer.png (hook onRequest)', async () => {
    expectBlocked(await get('/uploads/qualquer.png'), 'OVERDUE')
  })
  ```

- O model `HelpReport` (`packages/db/prisma/schema.prisma:535-552`) e a
  relação no `User` **ficam**. Apagar tabela é decisão à parte, e ela não custa
  nada vazia.
- Uma busca por `help/report`, `'/help` e `` `/help `` em `apps/mobile` e
  `apps/web` não acha nada. O `git log -S"help/report" -- apps/mobile` também
  vem vazio: o app nunca chamou.
- O `.gitignore:41-42` (`uploads/`) **fica**: protege qualquer pasta local
  antiga de ir para o git.

## Impacto nos clientes

- **Quem é afetado:** nenhuma empresa, de forma visível. Nenhum app (versão
  publicada ou OTA) chama `/help` nem `/uploads`.
- **Pré-checagem:**
  `npm run impact:check -w @addere/api -- --section 033` (plano 019) no Shell
  do Render.
  - **Esperado:** `help_reports` com total 0.
  - **Se der `ATENÇÃO`** (alguma linha): alguém usou a rota por fora, com
    curl ou um app de teste. Pare e reporte a contagem por empresa ao usuário,
    antes de tirar a rota. As linhas continuam na tabela de qualquer forma, e os
    arquivos de imagem já se perderam no último deploy do Render.
- **Ordem de publicação:** só a API. Sem migration, sem OTA.
- **Como reverter:** reverter o commit traz o módulo e as dependências de
  volta (`npm install` reinstala).

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes da API | `cd apps/api && npx vitest run` | todos passam |
| Build | `npm run build:api` | exit 0 |
| Dependências | `npm uninstall @fastify/multipart @fastify/static -w @addere/api` | `package.json` e lock atualizados |

## Escopo

**Dentro do escopo:**
- `apps/api/src/modules/help/` (apagar os 3 arquivos, **só com confirmação**,
  ver passo 0)
- `apps/api/src/app.ts` (imports, multipart, escopo de `/uploads`, registro de
  `/help`)
- `apps/api/src/lib/env.ts` (tirar `UPLOAD_DIR`)
- `.env.example`, `apps/api/.env.example` (tirar o bloco do `UPLOAD_DIR`)
- `apps/api/e2e-billing/start-api.sh` (tirar a linha do `UPLOAD_DIR`)
- `apps/api/src/middleware/__tests__/authenticate-company-block.test.ts`
  (comentário e o caso do `/uploads`)
- `apps/api/package.json` e `package-lock.json` (via `npm uninstall`)

**Fora do escopo** (NÃO toque):
- `packages/db/prisma/schema.prisma`: o `HelpReport` fica. Sem migration.
- `.gitignore`: o `uploads/` fica.
- `apps/api/e2e-billing/RELATORIO-*.md`: são registros históricos.
- Qualquer outra dependência do `apps/api/package.json`: as versões são do
  plano 020.

## Fluxo de git

- Branch: `advisor/033-remover-modulo-help`, a partir de `origin/staging`.
- Commits em português, ex.:
  `chore(api): tira a rota /help e o /uploads, que nenhum app chama`.
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 0: confirmação do usuário

A regra do repositório (`CLAUDE.md`) é: "Nunca deletar arquivos sem confirmar
com o usuário primeiro". Este plano apaga os 3 arquivos de
`apps/api/src/modules/help/`.

- Procure em `plans/README.md` uma linha que registre a decisão do usuário
  pela remoção do 033 (ex.: "033: remover confirmado pelo usuário em …").
- **Se não houver,** é PARADA: pergunte ao usuário "remover a Central de Ajuda
  que nenhum app usa (rota `/help`, pasta `/uploads`, dependências
  `@fastify/multipart` e `@fastify/static`)? A tabela `help_reports` fica." e
  espere a resposta. Não apague nada antes.

**Verificar**: a confirmação está registrada, ou o operador a deu nesta sessão.

### Passo 1: confirmar que nenhum cliente chama

```bash
grep -rn "help/report\|help/reports\|/uploads/" apps/mobile apps/web --include=*.ts --include=*.tsx | grep -v node_modules
```

**Verificar**: nenhuma linha. Se aparecer alguma, é PARADA.

### Passo 2: tirar do `app.ts`

- Apague os imports de `multipart`, `staticPlugin` e `helpRoutes`, e também
  os de `path` e `fs` se não sobrar outro uso no arquivo (hoje não sobra).
- Apague o import de `authenticate`, se não sobrar outro uso (hoje só o escopo
  de `/uploads` o usa).
- Apague o bloco das linhas 72–84 (comentários, multipart, `uploadRoot`,
  `mkdirSync` e o escopo com o static).
- Apague a linha `await app.register(helpRoutes, { prefix: '/help' })`.

Não mexa no resto.

**Verificar**: `npm run type-check` → exit 0. O lint acusa import não usado, se
tiver sobrado.

### Passo 3: apagar o módulo (com a confirmação do passo 0)

```bash
git rm apps/api/src/modules/help/help.routes.ts apps/api/src/modules/help/help.schema.ts apps/api/src/modules/help/help.service.ts
```

**Verificar**: `grep -rn "modules/help" apps/api/src` → nenhuma linha.

### Passo 4: tirar o `UPLOAD_DIR`

- `apps/api/src/lib/env.ts:13`: apague a linha.
- `.env.example`: apague o comentário e a linha do `UPLOAD_DIR` (linhas
  30–31) e a linha em branco que sobrar.
- `apps/api/.env.example`: o mesmo (linhas 29–30).
- `apps/api/e2e-billing/start-api.sh`:
  - apague a linha 13, `mkdir -p "$E2E/uploads"`;
  - apague a linha 31, `UPLOAD_DIR="$E2E/uploads" \`. Confira que a linha
    anterior continua terminando em ` \` e que a seguinte
    (`npx tsx src/server.ts`) continua sendo o comando.

**Verificar**:
`grep -rn "UPLOAD_DIR" --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.next .`
→ só `apps/api/e2e-billing/RELATORIO-2026-10-18.md`.

### Passo 5: ajustar o teste de bloqueio

Em `apps/api/src/middleware/__tests__/authenticate-company-block.test.ts`:

- no comentário das linhas 1–4, troque
  `(authenticate, requirePermission, requireCompanyScope e o hook de /uploads)`
  por `(authenticate, requirePermission e requireCompanyScope)`;
- apague o caso `it('GET /uploads/qualquer.png (hook onRequest)', …)`, nas
  linhas 125–127.

A rota deixou de existir; um 404 ali não testa bloqueio nenhum.

**Verificar**: `cd apps/api && npx vitest run src/middleware` → todos passam.

### Passo 6: tirar as dependências

```bash
npm uninstall @fastify/multipart @fastify/static -w @addere/api
```

**Verificar**:
- `grep -n "fastify/multipart\|fastify/static" apps/api/package.json` →
  nenhuma linha;
- `git diff --stat package-lock.json` mostra mudança só no lock, sem
  atualização de outras dependências em massa. Se aparecer centenas de linhas
  de pacotes não relacionados, é PARADA;
- `npm run build:api` → exit 0;
- `cd apps/api && npx vitest run` → todos passam.

## Plano de testes

- Nenhum teste novo: o que sai é código sem uso.
- O que garante o resto: a suíte inteira da API, que sobe o `buildApp()` em
  vários arquivos, e o teste de bloqueio do 017 sem o caso de `/uploads`.
- Opcional, para conferir à mão:
  `cd apps/api && npx vitest run src/middleware/__tests__/authenticate-company-block.test.ts`.

## Critérios de conclusão

- [ ] Confirmação do usuário registrada (passo 0)
- [ ] `ls apps/api/src/modules/help` → não existe
- [ ] `grep -rn "multipart\|staticPlugin\|helpRoutes\|uploads" apps/api/src/app.ts` → nenhuma linha
- [ ] `grep -n "fastify/multipart\|fastify/static" apps/api/package.json` → nenhuma linha
- [ ] `npm run type-check`, `npm run lint`, `npm run build:api` e `cd apps/api && npx vitest run` saem com 0
- [ ] `git diff --stat origin/staging -- packages/db/` → vazio
- [ ] Linha do 033 atualizada em `plans/README.md`, mencionando que o
      `@fastify/static` do plano 020 deixou de existir

## Condições de PARADA

- Não há confirmação do usuário para apagar os arquivos (passo 0).
- O passo 1 encontra algum uso de `/help` ou `/uploads` no app ou no painel.
- A pré-checagem do 019 (`--section 033`) mostra reportes gravados.
- O `npm uninstall` mexe em outras dependências além das duas (lock com
  atualização em massa).
- Outro módulo passou a usar `request.parts()`, `request.file()` ou
  `reply.sendFile()`. Procure com
  `grep -rn "\.parts()\|\.file()\|sendFile" apps/api/src`; hoje é só o
  `help.routes.ts`.

## Notas de manutenção

- Se o produto quiser uma Central de Ajuda de verdade:
  - guarde a imagem em armazenamento de objeto (S3, R2), com URL assinada e
    expiração;
  - limite por usuário com o `userRateLimit` (`apps/api/src/lib/rate-limit.ts`);
  - crie uma tela no painel para alguém responder;
  - inclua a tabela na retenção do plano 031.
- O `HelpReport` vazio pode sair numa migration futura, junto com outra
  limpeza de schema. Não vale uma migration só para ele.
- Ao revisar, confira que nenhum outro plugin global foi tirado junto
  (`helmet`, `cookie`, `cors`, `jwt`, `rateLimit` continuam).
