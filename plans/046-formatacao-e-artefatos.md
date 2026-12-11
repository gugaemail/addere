# Plano 046: `lint` e `format:check` passam em qualquer máquina, e a CI não deixa voltar a sujar

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- .prettierrc.json .prettierignore eslint.config.mjs .gitignore .github/workflows/ci.yml apps/api/tsup.config.ts`
> Depois, os números de "Estado atual" vão ter mudado com os planos anteriores
> da série. Isso é esperado: refaça as contagens do passo 1 e siga com os
> números novos.

## Status

- **Prioridade**: P3
- **Esforço**: S
- **Risco**: LOW no comportamento (só formatação), **MED em conflito**: o
  commit de formatação toca cerca de 130 arquivos de código. Por isso este é o
  **último plano a ser executado** da série 019–048.
- **Depende de**: todos os outros planos da série já mergeados, ou abandonados
  (passo 0).
- **Categoria**: dx / tech-debt
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: só formatação de arquivos do `apps/mobile`. Não precisa de
  OTA nem de build: entra no próximo que sair por outro motivo.
- **Migration**: não

## Por que isso importa

O repositório tem `npm run lint` e `npm run format:check`, mas nenhum dos dois
é confiável hoje:

- **`format:check` reprova 708 arquivos na máquina de desenvolvimento.** A
  maior parte é só fim de linha:
  - o `core.autocrlf=true` do Windows grava CRLF na pasta de trabalho, e o
    Prettier espera LF;
  - mesmo ignorando o fim de linha, ainda sobram 179 arquivos fora do padrão
    (130 `.ts`/`.tsx`, 47 `.md` e 2 `.html`);
  - a CI não roda o `format:check`, então isso só cresce.
- **`npm run lint` falha localmente e passa na CI.** O motivo é um
  `packages/types/src/index.js` gerado por um `tsc` antigo, fora do git, que o
  ESLint lê. Quem roda o lint antes do PR vê um erro que não é dele.
- **`apps/api/dist` mistura saídas.** Tem a saída do `tsup` de hoje e restos de
  um `tsc` antigo (`app.js`, `apps/`, `lib/`…), porque o `tsup` não limpa a
  pasta antes de gerar.

Resultado: ninguém confia nas checagens locais, e diff de revisão vem com
ruído de formatação.

## Estado atual

- **`.prettierrc.json`:**
  `{"semi":false,"singleQuote":true,"trailingComma":"es5","printWidth":100,"tabWidth":2}`.
  Não define `endOfLine`; o padrão do Prettier 3.9.6 é `lf`.
- **`.prettierignore`** (8 linhas): `node_modules`, `dist`, `.next`, `.expo`,
  `package-lock.json`, `*.tsbuildinfo`, `apps/web/public` e
  `apps/api/e2e-billing`. Não ignora `*.md` nem `*.html`.
- **Fim de linha:**
  - não existe `.gitattributes` nem `.git-blame-ignore-revs`;
  - `git config core.autocrlf` dá `true`;
  - `git ls-files --eol`: **840 arquivos `i/lf`** e 4 binários (os `.png` de
    `apps/mobile/assets/`). **Nenhum arquivo tem CRLF no índice:** o CRLF só
    existe na pasta de trabalho do Windows.
- **Contagens de 2026-12-11** (Prettier 3.9.6, na raiz):
  - `npx prettier --check . --no-color` →
    `Code style issues found in 708 files`;
  - `npx prettier --check . --end-of-line auto --no-color` → 179 arquivos:
    - por pasta: `apps/api` 72, `plans` 37, `apps/mobile` 30, `apps/web` 28,
      `docs/billing` 3, `packages/types` 2, `docs/intelligence` 1, e mais 5
      soltos na raiz (`CLAUDE.md`, 2 `ADDERE-INTELIGENCIA-*.md` e 2
      `*-wireframes.html`);
    - por extensão: 104 `.ts`, 26 `.tsx`, 47 `.md`, 2 `.html`.
- **`eslint.config.mjs:9-27`:** a lista de `ignores` tem
  `'packages/types/dist/**'`, mas não cobre os artefatos dentro de `src`:

  ```
  $ npx eslint packages/types/src
  packages/types/src/index.js
    3:23  error  'exports' is not defined  no-undef
  ```

- **`.gitignore:26-30`** já ignora os artefatos, por isso a CI não os vê:

  ```
  # Compiled package outputs (gerados por tsc)
  packages/*/src/*.js
  packages/*/src/*.js.map
  packages/*/src/*.d.ts
  packages/*/src/*.d.ts.map
  ```

  Em `packages/types/src` existem, fora do git e datados de maio de 2026:
  `index.d.ts`, `index.d.ts.map`, `index.js` e `index.js.map`. O
  `packages/types/package.json` exporta `./src/index.ts` e o `tsconfig` dele
  tem `outDir: dist`. Nenhum dos quatro é usado.
- **`apps/api/tsup.config.ts`:** `entry: ['src/server.ts']`, `format: ['cjs']`,
  `noExternal: ['@addere/types', '@addere/db']`. Não tem `clean: true`.
  - o `apps/api/dist` local tem `server.js` (do tsup) e também `app.js`,
    `app.d.ts`, `apps/`, `lib/`, `middleware/`, `modules/`, `plugins/` e
    `tsconfig.tsbuildinfo` (de um tsc antigo);
  - nada em `apps/api/src` lê arquivo relativo a `__dirname`. O `dist` só
    precisa do `server.js`, que é o `startCommand` do Render
    (`render.yaml:10`).
- **`.github/workflows/ci.yml`:** roda `npm run lint` (linhas 32–33). **Não**
  roda `format:check`.
- **Git e PRs:**
  - o repositório aceita merge commit, squash e rebase. O histórico usa merge
    commit ("Merge pull request #315 …");
  - PR aberto em 2026-12-11: o #317 (`feat/email-marca` → `staging`).

## Impacto nos clientes

- **Quem é afetado:** nenhuma empresa. Formatação não muda comportamento.
- **Garantia:** o type-check, os testes da API, do web e do mobile e os dois
  builds rodam depois da formatação, e têm de dar o mesmo resultado de antes.
- **Pré-checagem do 019:** não se aplica.
- **Ordem de publicação:**
  - merge na `staging` como de costume. A API e o painel republicam com o
    mesmo comportamento;
  - o app não precisa de OTA.
- **Como reverter:** reverter os commits. Sem efeito em dado.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Formatação (o que a CI vai rodar) | `npm run format:check` | exit 0 |
| Formatação sem o ruído de CRLF | `npx prettier --check . --end-of-line auto --no-color` | antes: lista; depois: "All matched files use Prettier code style!" |
| Lint | `npm run lint` | exit 0 |
| Tipos | `npm run type-check` | exit 0 |
| Testes | `cd apps/api && npx vitest run`; `cd apps/web && npx vitest run`; `cd apps/mobile && npx jest src/ --ci` | todos passam |
| Builds | `npm run build:api`; `npm run build:web` (exige `apps/web/.env.local`) | exit 0 |
| PRs abertos | `gh pr list --state open` | ver passo 0 |
| Branches do advisor não mergeadas | `git fetch origin && git branch -r --list 'origin/advisor/*' --no-merged origin/staging` | vazio |

## Escopo

**Dentro do escopo:**
- `.gitattributes` (criar)
- `.prettierignore` (acrescentar `*.md` e `*.html`)
- `eslint.config.mjs` (acrescentar 2 padrões aos `ignores`)
- `apps/api/tsup.config.ts` (`clean: true`)
- Os arquivos `.ts`/`.tsx` que o `prettier --write` mudar (só formatação)
- `.git-blame-ignore-revs` (criar, com o hash do commit de formatação)
- `.github/workflows/ci.yml` (um passo `format:check` depois do Lint)

**Fora do escopo** (NÃO toque):
- `.prettierrc.json`: as regras não mudam. Só se aplica o que já está
  configurado.
- Qualquer mudança de código que não seja do `prettier --write`. Se o lint ou
  o type-check quebrarem depois da formatação, é PARADA, não conserto.
- Os quatro artefatos de `packages/types/src` e o `apps/api/dist`: **não
  apague à mão** (regra do `CLAUDE.md`). O passo 3 faz o lint ignorar os
  artefatos e, só com a confirmação do usuário, faz o build limpar o `dist`
  dali em diante.
- Arquivos `.md` e `.html`: ficam como estão; passam a ser ignorados.
- O script `types:build` do `package.json` da raiz.

## Fluxo de git

- Branch: `advisor/046-formatacao-e-artefatos`, a partir de `origin/staging`.
- Commits em português, nesta ordem e separados:
  1. `chore: .gitattributes com LF, prettier ignora md e html, lint ignora artefatos de tsc, tsup limpa o dist`;
  2. `style: prettier --write no código` (**só** a saída do Prettier, nada à
     mão);
  3. `chore: .git-blame-ignore-revs com o commit de formatação`;
  4. `ci: format:check na CI`.
- PR direto para `staging`, **com merge commit** (o padrão do repositório).
  Squash ou rebase trocam o hash do commit 2 e invalidam o commit 3.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 0: só quando não houver trabalho em voo

1. Rode `gh pr list --state open`.
2. Rode
   `git fetch origin && git branch -r --list 'origin/advisor/*' --no-merged origin/staging`.

**Verificar**: nenhum PR aberto, e nenhuma branch `advisor/*` não mergeada.

Se houver, é PARADA: liste os PRs e as branches no relatório. O commit de
formatação causaria conflito em todos eles. Este plano espera, ou o usuário
autoriza por escrito seguir mesmo assim e resolver os conflitos depois.

### Passo 1: medir de novo

Com o checkout atualizado:

- `npx prettier --check . --end-of-line auto --no-color 2>&1 | tail -1`;
- `npm run lint`.

Anote o número de arquivos (era 179) e o erro do lint (era o
`packages/types/src/index.js`).

**Verificar**: os números estão anotados para o PR.

### Passo 2: `.gitattributes`

Crie `.gitattributes` na raiz:

```
# LF no repositório e na pasta de trabalho, em qualquer sistema (plano 046).
# O Prettier grava LF; com o autocrlf do Windows, a pasta de trabalho ficava
# com CRLF e o format:check reprovava o repositório inteiro.
* text=auto eol=lf

*.png binary
*.jpg binary
*.jpeg binary
*.gif binary
*.ico binary
*.webp binary
*.woff binary
*.woff2 binary
*.ttf binary
*.otf binary
*.mp4 binary
*.pdf binary
```

Confira que o índice não muda: nenhum arquivo tem CRLF lá.

```bash
git add .gitattributes
git add --renormalize .
git status --porcelain
```

**Verificar**: `git status --porcelain` mostra só `A  .gitattributes`. Se
aparecer qualquer outro arquivo modificado pelo `--renormalize`, é PARADA.

**A pasta de trabalho de quem usa Windows** continua com CRLF até ser
regravada. Faça isso **só** no seu worktree e **só** se não houver arquivo
rastreado modificado:

1. `git status --porcelain --untracked-files=no` tem de dar vazio. Senão, é
   PARADA. Arquivo não rastreado, como os planos novos, não é afetado.
2. Rode `git rm --cached -r -q . && git reset -q --hard`.

No relatório, escreva para o usuário fazer o mesmo no checkout dele depois do
merge, com a mesma condição.

### Passo 3: o que o Prettier e o ESLint olham

- **`.prettierignore`:** acrescente, com um comentário:

  ```
  # Prosa e protótipos: o Prettier reformata tabelas e quebra de linha sem
  # ganho (plano 046)
  *.md
  *.html
  ```

- **`eslint.config.mjs`:** na lista de `ignores`, logo depois de
  `'packages/types/dist/**'`, acrescente:

  ```js
      // Saída de tsc antigo dentro de src (fora do git, .gitignore:26-30)
      'packages/*/src/**/*.js',
      'packages/*/src/**/*.d.ts',
  ```

- **`apps/api/tsup.config.ts`:** acrescente `clean: true`, com um comentário:

  ```ts
    // Limpa o dist antes de gerar: o startCommand só usa dist/server.js, e
    // restos de builds antigos confundiam (plano 046)
    clean: true,
  ```

  Com isso, todo `build:api` passa a apagar o que houver em `apps/api/dist`
  antes de gerar. É a pasta de saída do build, fora do git, mas a regra do
  `CLAUDE.md` pede confirmação para apagar arquivos.
  - Se `plans/README.md` não registrar a confirmação do usuário para o
    `clean: true`, **não** inclua esta mudança.
  - Nesse caso, registre na linha do 046 que ela ficou pendente de
    confirmação. O resto do plano segue.

Faça o **commit 1**.

**Verificar**:
- `npm run lint` → exit 0, sem o erro de `index.js`;
- `npm run build:api` → exit 0. Com o `clean: true`, `ls apps/api/dist`
  mostra só a saída do tsup (`server.js` e, se houver, o `.map`).

### Passo 4: aplicar o Prettier

```bash
npx prettier --write "apps/**/*.{ts,tsx,js,jsx,json,css}" "packages/**/*.{ts,json}" "*.{json,js,mjs}"
```

Depois:

- `git diff --stat | tail -1`: perto dos 130 arquivos do passo 1, todos
  `.ts`/`.tsx`;
- `npx prettier --check . --no-color` → "All matched files use Prettier code
  style!".

Faça o **commit 2**, só com isso.

**Verificar**, antes do commit:
- `npm run type-check` → exit 0;
- `npm run lint` → exit 0;
- `cd apps/api && npx vitest run`, `cd apps/web && npx vitest run` e
  `cd apps/mobile && npx jest src/ --ci` → todos passam, com o mesmo número
  de testes de antes;
- `npm run build:api` e `npm run build:web` → exit 0.

Qualquer quebra aqui é PARADA. O Prettier não muda semântica: quebra
significa algo inesperado, como um arquivo gerado no meio.

### Passo 5: `.git-blame-ignore-revs`

Crie na raiz:

```
# Commits só de formatação: o blame do GitHub pula estes (plano 046).
# Local: git config blame.ignoreRevsFile .git-blame-ignore-revs
<hash completo do commit 2>
```

O hash completo sai de `git log -1 --format=%H HEAD`, rodado logo depois do
commit 2. Faça o **commit 3**.

**Verificar**: `git cat-file -t $(grep -v '^#' .git-blame-ignore-revs)` →
`commit`.

### Passo 6: a CI passa a cobrar

No `.github/workflows/ci.yml`, logo depois do passo "Lint", acrescente:

```yaml
      - name: Formatação
        run: npm run format:check
```

Se o plano 039 tiver dividido a CI em jobs, ponha no mesmo job do lint. Faça
o **commit 4**.

**Verificar**:
- o YAML é válido:
  `python -c "import yaml,sys;yaml.safe_load(open(sys.argv[1]))" .github/workflows/ci.yml`;
- `npm run format:check` → exit 0 localmente.

## Plano de testes

- **A rede de proteção é a suíte inteira** (passo 4), antes e depois, com a
  mesma contagem de testes.
- A CI do PR roda o `format:check` novo e fica verde.

## Critérios de conclusão

- [ ] Passo 0 sem PR aberto nem branch `advisor/*` pendente (ou autorização
      escrita do usuário)
- [ ] `npm run format:check` → exit 0 (no Windows, depois do passo 2)
- [ ] `npm run lint` → exit 0, mesmo com os artefatos em `packages/types/src`
- [ ] `npm run type-check`, os testes dos três apps e os dois builds saem com 0
- [ ] `git log --oneline origin/staging..HEAD` mostra os 4 commits, na ordem
- [ ] `.git-blame-ignore-revs` aponta para um commit que existe
- [ ] `grep -n "format:check" .github/workflows/ci.yml` → 1 linha
- [ ] Linha do 046 atualizada em `plans/README.md`, com o lembrete do passo 2
      para o checkout do usuário e o de **mergear com merge commit**

## Condições de PARADA

- Há PR aberto ou branch `advisor/*` não mergeada (passo 0), sem autorização
  do usuário.
- O `git add --renormalize .` muda algum arquivo além do `.gitattributes`.
- Há arquivo rastreado modificado no worktree antes do `git reset --hard`.
- Depois do `prettier --write`, algum teste, o type-check, o lint ou um build
  quebra.
- O `prettier --write` muda arquivo fora de `.ts`, `.tsx`, `.json`, `.css`,
  `.js` ou `.mjs`, ou mexe em arquivo gerado (por exemplo, dentro de `dist`,
  `.next` ou `node_modules`).
- O PR só pode ser mergeado com squash. Nesse caso, faça o commit 3 depois,
  num PR à parte, com o hash que ficou na `staging`.

## Notas de manutenção

- **Para o usuário apagar, se quiser** (são lixo local, fora do git): os
  quatro arquivos de `packages/types/src` (`index.js`, `index.js.map`,
  `index.d.ts` e `index.d.ts.map`), `packages/types/tsconfig.tsbuildinfo` e o
  `packages/types/dist`. Com o passo 3, eles não atrapalham mais.
- **Novo commit só de formatação:** acrescente o hash ao
  `.git-blame-ignore-revs`.
- **Mudar uma regra do `.prettierrc.json`** é um commit de formatação inteiro.
  Faça só com a série de planos vazia, como neste.
- Se um dia os `.md` precisarem de padrão, use um linter de markdown. O
  Prettier quebra as tabelas dos planos.
