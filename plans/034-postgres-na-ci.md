# Plano 034: A CI aplica as migrations num Postgres de verdade e recusa schema sem migration

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- .github/workflows/ packages/db/prisma/ packages/db/package.json apps/api/e2e-billing/`
> Se o `ci.yml` mudou (por exemplo, o plano 039 já dividiu o job em vários),
> adapte o passo 1 à estrutura nova: o job deste plano é independente dos
> outros e só precisa ser acrescentado. Se a pasta de migrations ganhou alguma
> que não está no `origin/staging`, rode o passo 2 contra ela também.

## Status

- **Prioridade**: P2
- **Esforço**: M
- **Risco**: LOW — só muda a CI. Pode deixar o deploy da API uns 2 minutos mais
  lento, porque o `deploy-api.yml` espera a CI inteira.
- **Depende de**: nenhum. Toca no mesmo arquivo que o 039 (`ci.yml`): faça
  este antes, porque ele só acrescenta um job, e o 039 reorganiza o resto.
- **Categoria**: tests / migration
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não (valida as que existem)

## Por que isso importa

Todos os 2.280 testes rodam com o Prisma **mockado**. Nenhum passo da CI fala
com um Postgres. Hoje, três coisas só aparecem no build do Render, já em
produção:

- uma migration com SQL inválido;
- uma migration que não aplica em cima das anteriores;
- um `schema.prisma` alterado sem a migration correspondente (o client gerado
  enxerga uma coluna que o banco não tem).

A migration roda no build do Render (`render.yaml:9` e `:63`). Se ela falhar,
o deploy da API cai, e as duas instâncias (produção e staging) atendem todas
as empresas. A receita manual para pegar isso já existe
(`docs/intelligence/README.md:292-294`), mas depende de alguém lembrar de
rodá-la.

## Estado atual

- `.github/workflows/ci.yml` tem um job só, `lint-typecheck-test`
  (linhas 10–62). A sequência é: `npm ci` → `npm run db:generate` → lint →
  type-check dos três apps → testes de API, web e mobile → build de API e web.
  Os gatilhos ficam nas linhas 3–8:

  ```yaml
  on:
    pull_request:
    push:
      branches: [main, staging]
    # Reutilizável: deploy-api.yml chama este workflow como job e só faz deploy se o CI passar
    workflow_call:
  ```

  Node da CI: `node-version: '26'` (linha 23), igual ao `NODE_VERSION` do
  `render.yaml`.
- O datasource (`packages/db/prisma/schema.prisma:8-12`) exige as **duas**
  variáveis:

  ```prisma
  datasource db {
    provider  = "postgresql"
    url       = env("DATABASE_URL")
    directUrl = env("DATABASE_URL_DIRECT")
  }
  ```

- Há 34 migrations em `packages/db/prisma/migrations/` (mais o
  `migration_lock.toml`); a última é `20261029200000_llm_cost_controls`. Nenhuma
  usa `CREATE EXTENSION`. O Prisma instalado é o 5.22.0 (`package-lock.json`,
  `node_modules/prisma`).
- O Postgres de desenvolvimento e do e2e é o `postgres:16-alpine`
  (`docker-compose.yml:3`, `apps/api/e2e-billing/README.md:36`).
- A receita manual de validação está em `docs/intelligence/README.md:292-294`:

  ```
  3. Validar antes do PR (checklist do plano, §9):
     - banco limpo → `migrate deploy` → `migrate diff --from-url <banco> --to-schema-datamodel` retorna vazio;
     - banco simulando produção (colunas já existentes) → `migrate deploy` aplica sem erro.
  ```

- O e2e da Gestão (`apps/api/e2e-billing/`) roda contra um Postgres real, mas
  o próprio README diz "Não roda no CI" (linha 9). Ele usa
  `docker exec <container> psql` (`lib.mjs:12` e `:43`; o container sai de
  `E2E_CONTAINER`, padrão `addere-e2e-db`). O `check()` (`lib.mjs:76`) só
  registra `PASSOU`/`FALHOU`: o processo não sai com erro quando um item falha.
- O `deploy-api.yml` chama a CI como job (`uses: ./.github/workflows/ci.yml`),
  e o deploy só sai com ela verde. Um job novo no `ci.yml` entra nessa espera
  automaticamente.
- A proteção de branch de `main` e `staging` não tem check obrigatório
  configurado (`required_status_checks` vazio). Nenhum nome de job está
  amarrado lá.

## Impacto nos clientes

- **Quem é afetado:** nenhuma empresa. Só muda a CI.
- **O que muda:**
  - PR com `schema.prisma` alterado sem migration, ou com migration quebrada,
    passa a ficar vermelho antes do merge, e não no build do Render;
  - o deploy da API espera esse job também, uns 2 minutos a mais.
- **Pré-checagem do 019:** não se aplica. Nada roda contra o banco de nenhum
  cliente: o Postgres é um container descartável do runner do GitHub.
- **Ordem de publicação:** merge na `staging`; o próprio PR já roda o job
  novo.
- **Como reverter:** reverter o commit tira o job.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Postgres local descartável | `docker run --name addere-034-pg -e POSTGRES_PASSWORD=pg -p 5433:5432 -d postgres:16-alpine` | id do container |
| Aplicar migrations (local) | `cd packages/db && DATABASE_URL=postgresql://postgres:pg@localhost:5433/postgres DATABASE_URL_DIRECT=postgresql://postgres:pg@localhost:5433/postgres npx prisma migrate deploy` | "All migrations have been successfully applied." |
| Diferença schema × banco | `cd packages/db && DATABASE_URL=… DATABASE_URL_DIRECT=… npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code` | exit 0 ("No difference detected.") |
| Validar YAML | `npx --yes yaml-lint .github/workflows/ci.yml` ou `python -c "import yaml,sys;yaml.safe_load(open(sys.argv[1]))" .github/workflows/ci.yml` | sem erro |
| Remover o container | `docker rm -f addere-034-pg` | — |

**Porta:** use 5433 ou acima. A 5432 desta máquina pertence a outro projeto
(container `prenotaia-postgres`): **não derrube nem reutilize**.

## Escopo

**Dentro do escopo:**
- `.github/workflows/ci.yml`: um job novo, `db-migrations`; e, só se o
  operador pedir o passo 4, um job `e2e-billing` com `workflow_dispatch`.
- `docs/intelligence/README.md`: uma frase na receita das linhas 292–294
  dizendo que a CI roda a primeira checagem.

**Fora do escopo** (NÃO toque):
- `packages/db/prisma/migrations/**`: nunca edite migration já aplicada
  (`docs/intelligence/README.md:295`). Se o passo 2 achar diferença, é PARADA.
- `packages/db/prisma/schema.prisma`.
- `deploy-api.yml` e `render.yaml` (são do plano 039).
- Converter testes do Vitest para banco real: é outro plano, se um dia for
  preciso.

## Fluxo de git

- Branch: `advisor/034-postgres-na-ci`, a partir de `origin/staging`.
- Commits em português, ex.:
  `ci: aplica as migrations num Postgres e recusa schema sem migration`.
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: rodar a checagem localmente, antes de escrever o job

Com o container da tabela de comandos de pé na porta 5433:

1. Rode `migrate deploy` e confirme que as 34 migrations aplicam.
2. Rode o `migrate diff … --exit-code`.

**Verificar**: o `migrate deploy` termina com "All migrations have been
successfully applied.", e o `migrate diff` sai com 0.

- Se o `diff` sair com **2** (há diferença), o `schema.prisma` e as migrations
  já divergem hoje. É PARADA: reporte o SQL que o `migrate diff … --script`
  mostra, sem corrigir.
- Se sair com **1**, é erro de execução (URL, Prisma). Corrija o comando, não
  o schema.

### Passo 2: o job `db-migrations` no `ci.yml`

Acrescente, depois do job `lint-typecheck-test` (não dentro dele):

```yaml
  # Migrations num Postgres de verdade (plano 034): pega migration quebrada e
  # schema.prisma alterado sem migration antes do build do Render.
  db-migrations:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16-alpine
        env:
          POSTGRES_PASSWORD: ci
          POSTGRES_DB: addere_ci
        ports:
          - 5432:5432
        options: >-
          --health-cmd "pg_isready -U postgres"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 10
    env:
      DATABASE_URL: postgresql://postgres:ci@localhost:5432/addere_ci
      DATABASE_URL_DIRECT: postgresql://postgres:ci@localhost:5432/addere_ci
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '26'
          cache: 'npm'

      - name: Instalar dependências
        run: npm ci

      - name: Aplicar todas as migrations num banco vazio
        run: npx prisma migrate deploy --schema=packages/db/prisma/schema.prisma

      - name: schema.prisma igual ao banco migrado
        run: >-
          npx prisma migrate diff
          --from-url "$DATABASE_URL"
          --to-schema-datamodel packages/db/prisma/schema.prisma
          --exit-code
```

Observações:

- A senha `ci` é do container efêmero do runner. Não é segredo e não vai para
  nenhum `secrets.*`.
- O `--exit-code` faz o passo falhar com 2 quando há diferença. A mensagem do
  Prisma mostra o que difere.
- O job não depende do outro (`needs`); roda em paralelo.
- Se o 039 já tiver mudado o `npm ci` para outro formato de cache, siga o
  formato dele.

**Verificar**: o YAML é válido (comando da tabela). No PR, o job aparece como
`db-migrations` e fica verde.

### Passo 3: provar que o job pega o erro

Na sua branch, num commit **temporário** (não vai para o PR final):

1. Acrescente um campo qualquer a um model em `schema.prisma`, por exemplo
   `ciProbe String?` no `Branch`.
2. Rode localmente o `migrate diff … --exit-code` contra o container de 5433
   (já migrado no passo 1).

**Verificar**: sai com 2. Depois reverta o commit temporário
(`git reset --hard HEAD~1`, só se ele for o último e for seu) e confirme
`git diff origin/staging -- packages/db/` vazio.

Se o operador tiver mandado fazer push, você pode empurrar o commit temporário
para ver o job ficar vermelho no GitHub, e depois um revert. Senão, a prova
local basta.

### Passo 4 (opcional, só se o operador pedir): e2e da Gestão sob demanda

Só faça este passo se a instrução do operador disser para incluir o e2e. Ele
fica fora do `pull_request`:

- crie um workflow **novo**, `.github/workflows/e2e-billing.yml`, só com
  `on: workflow_dispatch`, que reproduz a seção "Preparar" de
  `apps/api/e2e-billing/README.md`:
  - `docker run` com o nome `addere-e2e-db` na 5434;
  - `migrate deploy`;
  - `seed-local.cjs`;
  - `fake-resend.cjs` e `start-api.sh` em segundo plano;
  - espera o `/health` da 3334.
- Em seguida, ele roda os scripts 1 a 5 da tabela "Rodar" (`t013.mjs` a
  `t014d.mjs`), com `tee` num arquivo.
- Ele falha se o arquivo tiver `[FALHOU]`:
  `! grep -F "[FALHOU]" e2e.log`.
- O worktree do README não é preciso no runner, porque o checkout não tem
  `.env`.
- Os scripts `t014f` (reinicia a API), `t016prep` (viagem no tempo) e
  `race*` ficam de fora desta primeira versão.

**Verificar**: o workflow aparece em Actions → "Run workflow". Se o operador
permitir rodar, ele termina verde. Se algum script depender de algo do
ambiente local que o runner não tem, pare o passo 4, deixe o arquivo fora do
PR e reporte qual script e por quê. Os passos 1–3 seguem valendo.

### Passo 5: documentação

Em `docs/intelligence/README.md`, na linha 293, acrescente ao fim do item
"banco limpo → …":

> " — a CI faz esta checagem em todo PR (job `db-migrations`, plano 034)".

O segundo item ("banco simulando produção") continua manual.

**Verificar**: `grep -n "db-migrations" docs/intelligence/README.md` → 1 linha.

## Plano de testes

- **O próprio job é o teste.** O passo 3 prova que ele reprova a divergência.
- **Local:** passos 1 e 3 no container da 5433.
- Nada muda nos testes do Vitest ou do Jest.

## Critérios de conclusão

- [ ] `grep -n "db-migrations:" .github/workflows/ci.yml` → 1 linha
- [ ] `grep -n "\-\-exit-code" .github/workflows/ci.yml` → 1 linha
- [ ] Passo 1 rodado: `migrate deploy` aplica as 34 e o `diff` sai com 0
- [ ] Passo 3 rodado: o `diff` sai com 2 com o campo de teste, e o campo não
      está no PR (`git diff origin/staging -- packages/db/` vazio)
- [ ] O container `addere-034-pg` foi removido; o `prenotaia-postgres` continua
      de pé (`docker ps`)
- [ ] Linha do 034 atualizada em `plans/README.md`

## Condições de PARADA

- O passo 1 mostra diferença entre o `schema.prisma` e as migrations (exit 2).
  Isso é um achado novo e grave: reporte o SQL do diff e não corrija.
- Alguma migration não aplica num banco vazio, ou exige extensão que o
  `postgres:16-alpine` não tem.
- A versão do Postgres de produção (Neon: painel do projeto → Settings) for
  diferente da 16 **e** o operador não tiver dito qual usar. Pergunte; não
  troque por conta própria.
- A única porta livre for a 5432.

## Notas de manutenção

- Migration nova continua sendo gerada como em
  `docs/intelligence/README.md:272-290`. A CI só confere.
- Se o Postgres de produção mudar de versão principal, troque a imagem do job
  junto.
- Quando houver check obrigatório na proteção de branch, o nome deste job é
  `db-migrations`. Se o 039 colocar um prefixo (por exemplo,
  `CI / db-migrations`), use o nome que o GitHub mostrar no PR.
- Para o e2e completo (passo 4 com todos os scripts) entrar na CI, o `check()`
  de `lib.mjs` precisaria devolver exit code. É melhoria à parte.
