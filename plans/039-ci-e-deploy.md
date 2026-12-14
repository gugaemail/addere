# Plano 039: Um deploy por commit, migration num lugar só, e build do painel sem depender do Google Fonts

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- .github/workflows/ render.yaml apps/web/src/app/layout.tsx apps/web/src/app/globals.css apps/api/package.json apps/web/package.json package.json`
> Se o `ci.yml` ganhou o job `db-migrations` (plano 034), está certo: não mexa
> nele. Se o `deploy-api.yml` ou o `buildCommand` do `render.yaml` mudaram,
> compare com "Estado atual"; se não bater, é condição de PARADA.

## Status

- **Prioridade**: P3
- **Esforço**: S
- **Risco**: MED — mexe no caminho do deploy de produção. Depende de uma
  mudança no painel do Render que só o usuário faz, e a ordem importa.
- **Depende de**: decisão do usuário no passo 0. Faça depois do 034, porque
  os dois tocam o `ci.yml`.
- **Categoria**: dx / infra
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

São três problemas no caminho até a produção:

1. **O mesmo commit pode ser publicado duas vezes.** Desde 02/12/2026, o
   Render tem o Auto-Deploy em "After CI Checks Pass". E o `deploy-api.yml`
   também dispara o deploy hook depois da CI.
   - Cada deploy reinicia a API: perde o cache de token do Protheus e roda o
     catch-up dos tickers de novo.
   - Push que só mexe no painel também republica a API, porque o Auto-Deploy
     não tem filtro de caminho.
2. **A migration roda em dois lugares, e o caminho do GitHub é frágil:**
   - o `deploy-api.yml` aplica com **Node 20**, enquanto a CI e o Render usam
     Node 26;
   - ele usa os segredos com a URL do banco de produção guardados no GitHub;
   - depois, o build do Render roda o `migrate deploy` de novo;
   - o mesmo job ainda faz um `build:api` cujo resultado ninguém usa.
3. **O build do painel baixa as fontes do Google na hora.** O
   `next/font/google` depende de `fonts.googleapis.com` responder durante o
   `next build`, na CI e na Vercel. Uma oscilação do Google derruba o build.

E tem um quarto, menor: os tipos do Node (`@types/node` 20) não batem com o
runtime (Node 26).

## Estado atual

- **`.github/workflows/deploy-api.yml`** (lido inteiro, 63 linhas):
  - gatilho: push em `main`/`staging` com `paths` `apps/api/**`,
    `packages/db/**` e `packages/types/**` (linhas 3–9);
  - job `ci` (linhas 13–14): `uses: ./.github/workflows/ci.yml`;
  - job `migrate-and-deploy`, com `needs: ci` (linhas 16–63):

    ```yaml
    # deploy-api.yml:23-39
        - uses: actions/setup-node@v4
          with:
            node-version: '20'
            cache: 'npm'

        - name: Instalar dependências
          run: npm ci

        - name: Build da API
          run: npm run build:api

        - name: Rodar migrations (production)
          if: github.ref == 'refs/heads/main'
          env:
            DATABASE_URL: ${{ secrets.DATABASE_URL_PROD }}
            DATABASE_URL_DIRECT: ${{ secrets.DATABASE_URL_DIRECT_PROD }}
          run: npx prisma migrate deploy --schema packages/db/prisma/schema.prisma
    ```

  - as linhas 41–55 rodam a migration de staging e só avisam quando o segredo
    direto está vazio. O comentário registra que esse segredo ficou com o nome
    errado de 26/08 a 02/12, e a migration de staging foi feita pelo build do
    Render nesse período;
  - as linhas 57–63 disparam o deploy com
    `curl -fsSX POST "${{ secrets.RENDER_DEPLOY_HOOK_PROD }}"` (e
    `_STAGING`).
- **`render.yaml`**:
  - linhas 9 (`addere-api`) e 63 (`addere-api-staging`): o `buildCommand` já
    aplica a migration com a URL direta:

    ```
    npm install --include=dev && npx prisma generate --schema=packages/db/prisma/schema.prisma && DATABASE_URL=${DATABASE_URL_DIRECT:-$DATABASE_URL} npx prisma migrate deploy --schema=packages/db/prisma/schema.prisma && npm run build --workspace=@addere/api
    ```

  - linhas 15–16 e 69–70: `NODE_VERSION '26'`;
  - não define `autoDeploy`. O painel do Render não relê o `render.yaml`: o
    Auto-Deploy é ajustado lá, à mão.
- **`.github/workflows/ci.yml:3-8`** roda em `push` para `main`/`staging`
  **e** em `workflow_call`. Num push na `main` que toca a API, a CI roda duas
  vezes: o `gh run list` de 03/12 mostra o "CI" (push) e o "Deploy API" (que
  chama a CI de novo) começando no mesmo segundo. A CI leva cerca de 3 a 3,5
  minutos; o "Deploy API" leva uns 4.
- **`apps/web/src/app/layout.tsx:2-19`**:

  ```ts
  import { Plus_Jakarta_Sans, Inter } from 'next/font/google'
  // ...
  const plusJakartaSans = Plus_Jakarta_Sans({
    subsets: ['latin'],
    weight: ['600', '700'],
    variable: '--font-heading',
    display: 'swap',
  })

  const inter = Inter({
    subsets: ['latin'],
    weight: ['400', '500'],
    variable: '--font-body',
    display: 'swap',
  })
  ```

  As linhas 29–33 aplicam as duas variáveis no `<html>`. O `globals.css` usa
  `var(--font-heading)` e `var(--font-body)` (linhas 56, 62, 71, 89 e 98). É
  o único `next/font` do repositório.
- **`@types/node`:** `^20.14.11` em `apps/api/package.json:43` e
  `apps/web/package.json:37` (instalado: 20.19.37). O TypeScript instalado é o
  5.9.3.
- **`package.json` da raiz:** `"engines": { "node": ">=20.0.0", … }`. A Vercel
  lê esse campo. **Não mexa.**
- **Proteção de branch:** `main` e `staging` não têm check obrigatório. Mudar
  o nome ou a quantidade de jobs não quebra regra nenhuma.

## Impacto nos clientes

- **Quem é afetado:** todas as empresas usam a mesma API. Nenhuma vê mudança
  de comportamento.
- **O que muda:**
  - **um deploy por commit,** em vez de dois. Menos reinícios no meio do
    expediente;
  - push que só mexe no painel ou no app deixa de reiniciar a API;
  - **a migration passa a rodar só no build do Render.** Se ela falhar, o
    build falha e a versão anterior continua no ar, como já acontece hoje no
    staging.
  - **painel:** as mesmas fontes, nos mesmos pesos. Os arquivos passam a vir
    do repositório, e não do Google no momento do build.
- **Pré-checagem do 019:** não se aplica. Nada lê dado de cliente.
- **Pré-checagem do usuário, no painel do Render:**
  - nos dois serviços, `addere-api` e `addere-api-staging`, a variável
    `DATABASE_URL_DIRECT` está preenchida (Environment). Só confirme que
    existe, **sem copiar o valor**;
  - sem ela, o build migraria pela URL com pooler, o que pode falhar.
- **Ordem de publicação (importa):**
  1. **Usuário:** no painel do Render, Settings → Build & Deploy →
     Auto-Deploy = **Off**, nos dois serviços. A partir daí, o único gatilho é
     o `deploy-api.yml` atual, que continua funcionando.
  2. **Merge na `staging`.** Confira em Render → `addere-api-staging` →
     Events que saiu **um** deploy do commit, com "migrate deploy" no log do
     build.
  3. **Promover para `main`.** O mesmo, em `addere-api`.
  4. **Usuário, depois de uma semana sem problema:** apagar do GitHub os
     segredos `DATABASE_URL_PROD`, `DATABASE_URL_DIRECT_PROD`,
     `DATABASE_URL_STAGING` e `DATABASE_URL_DIRECT_STAGING` (Settings →
     Secrets → Actions). O workflow não os usa mais, e a URL do banco de
     produção deixa de estar em dois lugares.
- **Como reverter:**
  - reverter o commit volta o `deploy-api.yml` antigo, que funciona com o
    Auto-Deploy Off;
  - se preferir voltar ao estado de hoje inteiro, o Auto-Deploy volta para
    "After CI Checks Pass";
  - as fontes voltam com o revert.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes | `cd apps/api && npx vitest run` e `cd apps/web && npx vitest run` | todos passam |
| Build da API | `npm run build:api` | exit 0 |
| Build do painel | `npm run build:web` (exige `apps/web/.env.local`) | exit 0 |
| Build do painel sem rede para o Google | ver passo 3 | exit 0 |
| YAML válido | `python -c "import yaml,sys;yaml.safe_load(open(sys.argv[1]))" .github/workflows/deploy-api.yml` | sem erro |

## Escopo

**Dentro do escopo:**
- `.github/workflows/deploy-api.yml`
- `.github/workflows/ci.yml` — só o bloco `on.push` (`paths-ignore`)
- `apps/web/src/app/layout.tsx` (fontes)
- `apps/web/src/app/fonts/` (criar: 4 arquivos `.woff2` e o `OFL.txt`)
- `apps/api/package.json`, `apps/web/package.json` e `package-lock.json`
  (só o `@types/node`)

**Fora do escopo** (NÃO toque):
- `render.yaml`: o `buildCommand` já está certo. O Auto-Deploy é do painel,
  não do arquivo.
- `package.json` da raiz, campo `engines`: a Vercel lê.
- O job `db-migrations` do 034 e os passos do job `lint-typecheck-test`.
- **Dividir a CI em jobs paralelos.** Com 3 a 3,5 minutos de CI, o ganho seria
  de cerca de 1 minuto, ao custo de 4 `npm ci` por execução. Não vale agora.
- `keep-alive.yml`: é do plano 048.
- `globals.css` e o Tailwind: os nomes das variáveis não mudam.

## Fluxo de git

- Branch: `advisor/039-ci-e-deploy`, a partir de `origin/staging`.
- Commits em português, um por assunto:
  - `ci: deploy da API só pelo hook, sem migration nem build no GitHub`;
  - `ci: push que só toca a API não roda a CI duas vezes`;
  - `chore(web): fontes do painel no repositório, sem baixar do Google no build`;
  - `chore: @types/node no mesmo major do runtime`.
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 0: confirmar a decisão e a ordem com o usuário

Este plano assume a **opção A**: Auto-Deploy Off no Render, e o
`deploy-api.yml` como único gatilho.

A alternativa, **opção B**, seria manter o Auto-Deploy "After CI Checks
Pass" e apagar o `deploy-api.yml`. Ela é pior por três motivos:

- apaga arquivo, o que exige confirmação;
- push que só mexe no painel reiniciaria a API, a menos que se configurem
  Build Filters no Render;
- perde o `needs: ci` explícito.

Procure em `plans/README.md` o registro de que o usuário:

1. escolheu a opção A;
2. vai pôr ou já pôs o Auto-Deploy em Off nos dois serviços **antes** do
   merge;
3. confirmou que a `DATABASE_URL_DIRECT` existe nos dois serviços do Render.

**Se faltar algum dos três, é PARADA:** pergunte e espere. O código pode ser
preparado na branch, mas o PR não deve ir para merge.

**Verificar**: os três registros existem, ou o operador os deu nesta sessão.

### Passo 1: enxugar o `deploy-api.yml`

Substitua o job `migrate-and-deploy` por:

```yaml
  # Só dispara o deploy (plano 039). A migration roda no build do Render
  # (render.yaml, buildCommand), com o Node e a URL direta do próprio serviço.
  # O Auto-Deploy do Render fica em Off: este workflow é o único gatilho.
  deploy:
    needs: ci
    runs-on: ubuntu-latest
    steps:
      - name: Disparar deploy no Render (production)
        if: github.ref == 'refs/heads/main'
        run: curl -fsSX POST "${{ secrets.RENDER_DEPLOY_HOOK_PROD }}"

      - name: Disparar deploy no Render (staging)
        if: github.ref == 'refs/heads/staging'
        run: curl -fsSX POST "${{ secrets.RENDER_DEPLOY_HOOK_STAGING }}"
```

Mantenha o gatilho (linhas 3–9) e o job `ci` (linhas 12–14) como estão. Saem:
o checkout, o `setup-node` 20, o `npm ci`, o `build:api` e os dois passos de
migration, com o comentário do segredo de staging.

**Verificar**:
- o YAML é válido (comando da tabela);
- `grep -n "DATABASE_URL\|node-version\|build:api" .github/workflows/deploy-api.yml`
  → nenhuma linha;
- `grep -c "RENDER_DEPLOY_HOOK" .github/workflows/deploy-api.yml` → 2.

### Passo 2: o push que só toca a API não roda a CI duas vezes

No `ci.yml`, linhas 5–6, troque o `push` por:

```yaml
  push:
    branches: [main, staging]
    # Push que só toca a API, o banco ou os tipos já roda a CI dentro do
    # deploy-api.yml (workflow_call). Push misto roda as duas: é o preço de não
    # deixar um push de painel sem CI.
    paths-ignore:
      - 'apps/api/**'
      - 'packages/db/**'
      - 'packages/types/**'
```

Não mexa em `pull_request` nem em `workflow_call`. O PR continua rodando a
CI inteira, sempre.

**Verificar**: YAML válido. O `paths-ignore` está só debaixo de `push:`.

### Passo 3: fontes do painel no repositório

1. **Baixar os arquivos.** Numa pasta temporária, fora do repositório (a
   scratchpad da sessão), rode:

   ```bash
   npm pack @fontsource/inter@5.3.1 @fontsource/plus-jakarta-sans@5.3.1
   tar -xzf fontsource-inter-5.3.1.tgz && mv package inter
   tar -xzf fontsource-plus-jakarta-sans-5.3.1.tgz && mv package jakarta
   ```

   Copie para `apps/web/src/app/fonts/`:
   - `inter/files/inter-latin-400-normal.woff2`;
   - `inter/files/inter-latin-500-normal.woff2`;
   - `jakarta/files/plus-jakarta-sans-latin-600-normal.woff2`;
   - `jakarta/files/plus-jakarta-sans-latin-700-normal.woff2`;
   - a licença: `inter/LICENSE` → `apps/web/src/app/fonts/OFL-Inter.txt` e
     `jakarta/LICENSE` → `apps/web/src/app/fonts/OFL-PlusJakartaSans.txt`.

   Se algum nome de arquivo for diferente, use o equivalente "latin" do peso
   certo. Se o pacote não tiver o subconjunto `latin` em woff2, é PARADA.

2. **Trocar o `layout.tsx`.** Substitua o import da linha 2 e as linhas 7–19
   por:

   ```ts
   import localFont from 'next/font/local'
   // ...
   // Fontes da marca no repositório (plano 039): o build não depende do Google
   // Fonts. Arquivos do Fontsource 5.3.1, subconjunto latin, licença OFL ao lado.
   const plusJakartaSans = localFont({
     src: [
       { path: './fonts/plus-jakarta-sans-latin-600-normal.woff2', weight: '600', style: 'normal' },
       { path: './fonts/plus-jakarta-sans-latin-700-normal.woff2', weight: '700', style: 'normal' },
     ],
     variable: '--font-heading',
     display: 'swap',
   })

   const inter = localFont({
     src: [
       { path: './fonts/inter-latin-400-normal.woff2', weight: '400', style: 'normal' },
       { path: './fonts/inter-latin-500-normal.woff2', weight: '500', style: 'normal' },
     ],
     variable: '--font-body',
     display: 'swap',
   })
   ```

   O `className` do `<html>` (linhas 29–33) não muda.

3. **Provar que o build não depende do Google.** Desligue a rede para o
   Google, por exemplo acrescentando temporariamente
   `127.0.0.1 fonts.googleapis.com fonts.gstatic.com` ao arquivo de hosts, se
   tiver permissão. Ou faça só a prova negativa:
   `grep -rn "next/font/google" apps/web/src` → nenhuma linha.

**Verificar**:
- `npm run build:web` → exit 0;
- `grep -rn "next/font/google" apps/web/src` → nenhuma linha;
- no `npm run dev:web`, a tela `/login` mostra títulos em Plus Jakarta Sans e
  texto em Inter. No DevTools → Computed → font-family, aparece o nome gerado
  pelo `next/font`, e a aba Network mostra os `.woff2` vindo de
  `/_next/static/media/`.

### Passo 4: `@types/node` no major do runtime

- **API** (Render e CI usam Node 26):

  ```bash
  npm install -D @types/node@^26 -w @addere/api
  ```

- **Painel:** a Vercel usa o Node configurado no projeto (Project Settings →
  General → Node.js Version). Se o operador informar a versão, instale o mesmo
  major com `npm install -D @types/node@^<major> -w @addere/web`. Se não
  souber, **deixe o painel no 20** e registre isso na linha do `plans/README.md`.

**Verificar**:
- `npm run type-check` → exit 0;
- `npm run build:api` → exit 0;
- `cd apps/api && npx vitest run` → todos passam;
- `git diff --stat package-lock.json` mostra só o `@types/node` (e o
  `undici-types`, que vem junto).

Se o type-check quebrar com o `@types/node` 26 em mais de 5 lugares, ou num
lugar que exija mudar código de negócio, reverta só este passo e reporte. O
resto do plano segue.

## Plano de testes

- **Não há teste automatizado para workflow.** A verificação é o YAML válido e
  a primeira execução real, na ordem de "Impacto nos clientes":
  - no merge na `staging`, a aba Actions mostra **um** "Deploy API", com os
    jobs `ci` e `deploy`;
  - o Render mostra **um** deploy do commit, com o `migrate deploy` no log do
    build.
- **Painel:** o build e a conferência visual do passo 3.
- **Regressão:** `cd apps/web && npx vitest run` e `cd apps/api && npx vitest run`.

## Critérios de conclusão

- [ ] Passo 0: decisão e pré-checagens do usuário registradas
- [ ] `grep -n "DATABASE_URL\|node-version" .github/workflows/deploy-api.yml` → nenhuma linha
- [ ] `grep -n "paths-ignore" .github/workflows/ci.yml` → 1 linha
- [ ] `grep -rn "next/font/google" apps/web/src` → nenhuma linha
- [ ] `ls apps/web/src/app/fonts` → 4 `.woff2` e 2 licenças
- [ ] `npm run type-check`, `npm run lint`, `npm run build:api` e `npm run build:web` saem com 0
- [ ] `git diff --stat origin/staging -- render.yaml package.json` → vazio
- [ ] Linha do 039 atualizada em `plans/README.md`, com o lembrete dos 4
      segredos a apagar no GitHub (passo 4 da ordem de publicação)

## Condições de PARADA

- O usuário não confirmou o Auto-Deploy Off, ou não confirmou a
  `DATABASE_URL_DIRECT` nos dois serviços (passo 0).
- O log de um build recente do Render (`addere-api`) **não** mostra o
  `prisma migrate deploy` rodando. Sinal de que o `buildCommand` do painel
  diverge do `render.yaml`. Peça ao usuário para conferir em Settings → Build
  Command.
- O Fontsource 5.3.1 não tem os arquivos `latin` woff2 dos pesos 400, 500,
  600 e 700.
- A conferência visual do passo 3 mostra fonte diferente (fallback do sistema)
  em alguma tela.
- O `npm install` do passo 4 atualiza outras dependências em massa.

## Notas de manutenção

- **A migration agora só roda no build do Render.** Migration nova continua
  validada pela CI (job `db-migrations`, plano 034), e o deploy só sai com a
  CI verde.
- Se um dia o Auto-Deploy voltar a ser ligado no Render, o
  `deploy-api.yml` tem de sair, senão o deploy duplica de novo. Registre a
  escolha no `docs/billing/README.md` ou num `docs/DEPLOY.md`, se ele existir.
- Para trocar a versão de uma fonte, baixe de novo pelo Fontsource e troque os
  4 arquivos. O nome das variáveis CSS (`--font-heading`, `--font-body`) é
  contrato com o `globals.css`.
- Ao mudar o `NODE_VERSION` do `render.yaml`, mude junto o `node-version` do
  `ci.yml` e o `@types/node` da API.
