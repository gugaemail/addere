# Plano 042: Prisma 5 → 6.19.3, provado num Postgres de verdade, com um estudo do 7

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte; não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- packages/db/ render.yaml .github/workflows/ apps/api/src/lib/error-handler.ts apps/api/src/modules/users/users.service.ts apps/api/src/modules/billing/billing-events.ts`
> Migrations novas na pasta são esperadas, porque outros planos da série criam
> as suas (038, 040 e outros). O passo 3 aplica **todas**.
> Se o `packages/db/package.json` já não estiver no `^5`, outro plano mexeu no
> Prisma. Isso é PARADA.

## Status

- **Prioridade**: P3
- **Esforço**: M. O passo 8 é um estudo (*spike*) com tempo limitado e não
  vai para produção.
- **Risco**: MED. Toda consulta da API passa pelo Prisma. O que reduz o risco é
  que o salto 5 → 6 não muda o schema deste projeto (ver "Estado atual") e
  que o deploy passa 48 horas na staging antes de ir para produção.
- **Depende de**: nenhum obrigatório. **Recomendado depois do 034** (Postgres
  na CI): com ele, toda migration roda num banco de verdade a cada PR, e a
  regressão do Prisma 6 aparece na CI, não no Render.
- **Categoria**: migration / dependências
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não. O passo 3 prova que o Prisma 6 não pede nenhuma.

## Por que isso importa

O projeto está no Prisma 5.22.0 (`node_modules/prisma` e
`node_modules/@prisma/client`). A última 6 é a 6.19.3, a última 7 é a 7.10.1,
e a tag `latest` do npm já aponta para `8.0.0-rc.42`. Ficar duas majors atrás
tem três custos:

- as correções de segurança e de engine só saem para as versões ativas;
- cada major pulado deixa o salto seguinte maior. O 7 muda a forma de conectar
  (adaptador de driver obrigatório, `prisma.config.ts`, gerador novo); o 6 é
  o degrau sem essas mudanças;
- o `package.json` declara `^5.17.0`. Um `npm install` sem lockfile fica preso
  no 5, mas a documentação e os exemplos que o time consulta já são do 6 e do 7.

O 6 tem poucas quebras, e nenhuma delas pega este schema. Ver abaixo.

## Estado atual

- `packages/db/package.json`:
  - `"@prisma/client": "^5.17.0"` (dependencies) e `"prisma": "^5.17.0"`
    (devDependencies);
  - o bloco `"prisma": { "seed": "tsx prisma/seed.ts" }`. No 6.x, ele gera um
    aviso de descontinuado e continua funcionando; no 7, não existe mais;
  - `exports` aponta para `./src/index.ts`.
- `apps/api/package.json` não declara Prisma: usa o da raiz, que vem do
  `packages/db`.
- `packages/db/prisma/schema.prisma:1-12`:
  - comentário "ORM: Prisma 5";
  - `generator client { provider = "prisma-client-js" }`, sem
    `previewFeatures`;
  - datasource `postgresql` com `url = env("DATABASE_URL")` e
    `directUrl = env("DATABASE_URL_DIRECT")`.
- `packages/db/src/index.ts`:
  - `UNIQUE_VIOLATION = /Unique constraint failed/`;
  - `logPrismaError`, que descarta do log o erro de unicidade (P2002) pela
    **mensagem**, porque "O Prisma 5 não põe o código no evento";
  - `new PrismaClient<Prisma.PrismaClientOptions, 'error'>({ log: [...] })` com
    `client.$on('error', logPrismaError)`.
- **Quebras do Prisma 6, uma a uma, conferidas neste repositório**:

  | Quebra no 6 | Aqui | Como conferir |
  |---|---|---|
  | Node ≥ 18.18, TypeScript ≥ 5.1 | Render e CI no Node 26 (`render.yaml:15-16`, `ci.yml:23`); o `deploy-api.yml:25` usa Node 20; TypeScript 5.4.5 | ok |
  | Tabela implícita de N:N ganha chave primária (gera migration) | **nenhuma** N:N implícita | `grep -rh 'CREATE TABLE "_' packages/db/prisma/migrations` vazio |
  | `Bytes` vira `Uint8Array` | **nenhum** campo `Bytes` | `grep -n "Bytes" packages/db/prisma/schema.prisma` vazio |
  | `fullTextSearch` vira `fullTextSearchPostgres` | sem `previewFeatures` | ok |
  | `NotFoundError` removido | 0 usos | `grep -rn "NotFoundError\|rejectOnNotFound" apps packages --include=*.ts` vazio |
  | `$use` (middleware) removido no 6.14 | 0 usos | `grep -rn '\$use(' apps packages --include=*.ts` vazio |
  | `async`, `await`, `using` reservados como nome de model | nenhum | ok |

- **Onde o comportamento de erro do Prisma importa**:
  - `apps/api/src/lib/error-handler.ts:22-25`: P2025 → 404 e P2002 → 409, pelo
    `code`;
  - `apps/api/src/modules/billing/billing-events.ts:56-57`: `isUniqueViolation`
    pelo `code`;
  - `apps/api/src/modules/users/users.service.ts:53-57`: `isEmailTaken` lê
    `err.meta?.target` e procura `'email'` (como array ou string). **É o
    ponto mais frágil**: se o formato de `meta.target` mudar, o cadastro de
    usuário com e-mail repetido deixa de responder "Email já cadastrado" e
    vira 409 genérico. O passo 4 confere num banco de verdade.
- **Onde o Prisma roda no deploy**:
  - `render.yaml:9` e `:63`: `npx prisma generate` e `npx prisma migrate deploy`
    no `buildCommand`;
  - `.github/workflows/deploy-api.yml:39` e `:55`: `npx prisma migrate deploy`.

  O `npx` usa o Prisma do `node_modules`: subir a versão no lockfile basta.
- O web, se o 040 ainda não tiver sido feito, roda `prisma generate` no build
  (`apps/web/package.json`, script `build`). Com o 040 feito, o web não usa
  Prisma.

## Impacto nos clientes

- **Quem é afetado**: todas as empresas. Toda leitura e escrita da API passa
  pelo Prisma.
- **O que muda de forma visível**: nada. O plano prova isso de três jeitos:
  - os testes (mockados) passam;
  - a fumaça da Inteligência roda num Postgres de verdade (passo 5);
  - os caminhos de erro que viram mensagem na tela são conferidos contra um
    banco de verdade (passo 4).
- **Compatibilidade com o app antigo**: total. Nenhum contrato HTTP muda.
- **Pré-checagem do plano 019**: não existe seção `042`, e ela não é
  necessária. O risco não depende de dado por empresa: ou o Prisma 6 funciona
  para todas, ou para nenhuma. A proteção é a staging.
- **Ordem de publicação**:
  1. Mesclar em `staging`. O Render da staging faz o build com o Prisma 6 e
     roda o `migrate deploy`, que tem de dizer "No pending migrations to
     apply".
  2. Na staging, rodar no Shell do Render
     `INTEL_SQL_ADAPTER=mock INTEL_GEOCODER=mock npm run intel:smoke -w @addere/api`.
  3. **Observar 48 horas** na staging:
     - zero erro novo no Sentry do `addere-api` (filtro `environment:staging`);
     - log do Render sem `prisma:error` novo;
     - um NIGHTLY completo na tela Saúde;
     - um pedido de teste enviado ao Protheus de homologação.
  4. Só então promover para produção, no fluxo normal do repositório.
  5. Em produção, nas primeiras 24 horas, acompanhar os mesmos sinais do item
     3.
- **Como reverter**: `git revert` do commit e novo deploy. Não há migration,
  então o banco não muda nos dois sentidos. O `_prisma_migrations` é lido do
  mesmo jeito pelo 5 e pelo 6.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Versão instalada | `npx prisma -v` (raiz) | `prisma : 6.19.3` e `@prisma/client : 6.19.3` |
| Validar schema | `cd packages/db && npx prisma validate` | "The schema … is valid" |
| Gerar client | `cd packages/db && npx prisma generate` | gera sem erro |
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes da API | `cd apps/api && npx vitest run` | todos passam (1706 na base) |
| Testes do web | `cd apps/web && npx vitest run` | todos passam |
| Build da API | `npm run build:api` | exit 0 |
| Postgres descartável | `docker run --name addere-042-pg -e POSTGRES_PASSWORD=pg -p 5433:5432 -d postgres:16-alpine` | id do container |
| Migrations no banco vazio | `DATABASE_URL=postgresql://postgres:pg@localhost:5433/postgres DATABASE_URL_DIRECT=postgresql://postgres:pg@localhost:5433/postgres npx prisma migrate deploy --schema packages/db/prisma/schema.prisma` | "All migrations have been successfully applied." |
| Schema igual ao banco | `npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel packages/db/prisma/schema.prisma --exit-code` (mesmas variáveis) | sai com 0 |
| Fumaça | `INTEL_SQL_ADAPTER=mock INTEL_GEOCODER=mock npm run intel:smoke -w @addere/api` (mesmas variáveis) | termina sem erro |

A porta 5432 desta máquina é do `prenotaia-postgres`, de outro projeto. **Não
use e não derrube.** Se a 5433 estiver ocupada, use a próxima livre.

## Escopo

**Dentro do escopo**:

- `packages/db/package.json`: as duas versões
- `package-lock.json`, regenerado
- `packages/db/prisma/schema.prisma`: só o comentário da linha 2
- `packages/db/src/index.ts`: só se o passo 4 mostrar que o filtro do log
  precisa mudar
- `packages/db/src/__tests__/` ou o teste existente de `logPrismaError`:
  acompanhar a mudança, se houver
- `docs/prisma-7.md` (criar, passo 8)

**Fora do escopo**:

- Prisma 7. Só o estudo do passo 8, sem código em produção.
- Mudar `prisma-client-js` para o gerador novo `prisma-client`.
- Criar `prisma.config.ts` ou tirar o `"prisma": { "seed" }` do
  `package.json`. É aviso no 6; vira trabalho no 7 (estudo do passo 8).
- `render.yaml` e workflows. O `npx prisma` já pega a versão nova.
- Qualquer mudança de schema ou migration. Se o 6 pedir uma, é PARADA.

## Fluxo de git

- Branch: `advisor/042-sair-do-prisma-5`, a partir de `origin/staging`.
- Commits em português. Exemplos:
  - `build(db): Prisma 6.19.3, fixado`;
  - `docs(db): estudo do Prisma 7`.
- PR direto para `staging`. **Não promova para produção** antes das 48 horas da
  "Ordem de publicação".
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: subir e fixar a versão

Em `packages/db/package.json`, use as versões **exatas**, sem `^`. A versão
fixa evita que um `npm install` futuro suba para 6.20 sem ninguém ver:

```json
"@prisma/client": "6.19.3"
"prisma": "6.19.3"
```

Rode `npm install` na raiz, depois `cd packages/db && npx prisma generate`.

**Verificar**:

- `npx prisma -v` mostra 6.19.3 nos dois;
- `npm ls prisma @prisma/client --all` mostra só a 6.19.3;
- `git diff package-lock.json | grep -E '^\+.*"version": ' | sort | uniq -c | sort -rn | head -20`
  só tem pacotes `prisma`, `@prisma/*` e as dependências deles. Um major de
  outro pacote é PARADA.

### Passo 2: tipos, testes e build

Rode, nesta ordem:

1. `npm run type-check`;
2. `npm run lint`;
3. `cd apps/api && npx vitest run`;
4. `cd apps/web && npx vitest run`;
5. `npm run build:api`.

Pontos de atenção no `type-check`:

- `packages/db/src/index.ts`: os genéricos de `PrismaClient<Prisma.PrismaClientOptions, 'error'>`
  e o tipo de `$on('error', …)`. Se o 6 mudou a assinatura, ajuste ao tipo
  novo **mantendo** o comportamento: log em modo evento, só para `error`.
- `Prisma.LogEvent` (usado em `logPrismaError`).

**Verificar**: os cinco saem com 0. Mais de 10 arquivos com erro novo é
PARADA: o salto não é o "sem quebra" que o plano supõe.

### Passo 3: as migrations num Postgres de verdade

Suba o container da tabela de comandos e rode os comandos "Migrations no banco
vazio" e "Schema igual ao banco".

**Verificar**:

- o `migrate deploy` aplica **todas** as migrations da pasta (o número bate com
  `ls packages/db/prisma/migrations | grep -c '^2'`);
- o `migrate diff --exit-code` sai com **0**.

Se o `diff` sair com 2, rode o mesmo comando com `--script` no lugar de
`--exit-code` e guarde o SQL. É PARADA: o Prisma 6 enxerga uma diferença que o
5 não via, e isso pediria migration. Reporte o SQL.

### Passo 4: os caminhos de erro contra o banco

Num script **temporário** no scratchpad (fora do repositório), com as
variáveis apontando para o container:

1. Crie uma empresa e um usuário com `a@teste.local`. Tente criar outro com o
   mesmo e-mail e capture o erro. Confira que:
   - `err.code === 'P2002'`;
   - `err.meta?.target` contém `'email'`, em array ou em string. É o que
     `users.service.ts:53-57` espera;
   - a mensagem do evento `error` do client ainda casa com
     `/Unique constraint failed/`. Para ver, assine `$on('error')` como faz
     `packages/db/src/index.ts`.
2. `update` de um id que não existe → `err.code === 'P2025'`. É o que
   `error-handler.ts:24` transforma em 404.

**Verificar**: os quatro itens batem.

- Se só a **mensagem** do evento mudou: ajuste o `UNIQUE_VIOLATION` e o
  comentário de `packages/db/src/index.ts`. Se o 6 passou a pôr o `code` no
  evento, filtre por ele e atualize o comentário ("O Prisma 5 não põe o
  código…").
- Se o `code` ou o `meta.target` mudou: é PARADA, porque o cadastro de usuário
  muda de resposta. Reporte o objeto do erro **sem** dados: só `code`,
  `meta` e o nome da classe.

### Passo 5: a fumaça

Com o banco migrado do passo 3, rode o comando "Fumaça".

**Verificar**: termina sem erro. Ele roda o pipeline da Inteligência inteiro
(sync, sinais, motor, plano) com dados sintéticos e grava de verdade.

### Passo 6: comentário do schema e limpeza

- `schema.prisma:2`: `// Banco: PostgreSQL | ORM: Prisma 6`.
- `docker rm -f addere-042-pg`. O container é seu.

### Passo 7: o aviso do `package.json#prisma`

Rode `cd packages/db && npx prisma generate` e leia a saída.

- Se aparecer aviso de descontinuação do `"prisma": { "seed" }`, **não mexa**
  agora. Anote o texto no PR e no estudo do passo 8.
- Se o 6.19.3 recusar o bloco, é PARADA.

### Passo 8: estudo do Prisma 7 (no máximo 4 horas, sem merge de código)

Numa branch descartável **local**, que não vai para PR, tente subir para a
`7.10.1` e escreva `docs/prisma-7.md` com:

1. O que o 7 exigiu neste repositório, conferido e não suposto:
   - o `prisma.config.ts`;
   - a `url` saindo do `datasource`;
   - o adaptador de driver (`@prisma/adapter-pg`) no `new PrismaClient`;
   - o gerador `prisma-client` com `output` e o efeito disso nos 63 arquivos
     que importam de `@prisma/client`;
   - a versão mínima de Node e de TypeScript;
   - o fim do `package.json#prisma`.
2. Quantos erros o `npm run type-check` deu, por pasta.
3. Se os testes da API rodaram com o `test-utils/prisma-mock.ts` como está.
4. Uma estimativa (S, M ou L) e o que precisa vir antes.
5. Recomendação: fazer agora, esperar, ou pular direto para o 8 quando sair
   da `rc`.

Comite **só** o `docs/prisma-7.md`, na branch deste plano. Apague a branch
descartável.

## Plano de testes

- Os testes existentes (1706 na API) passam sem mudança. Este plano não muda
  comportamento, e os testes usam o Prisma mockado.
- O que prova o salto é o que roda num Postgres de verdade:
  - migrations e `diff` (passo 3);
  - erros (passo 4);
  - fumaça (passo 5).
- Se o 034 já estiver no ar, o job `db-migrations` da CI repete o passo 3 no
  PR.
- **Verificação final**:
  - `npm run type-check`, `npm run lint`, os testes da API e do web e o
    `npm run build:api` passam;
  - os passos 3, 4 e 5 estão registrados no PR.

## Critérios de conclusão

- [ ] `npx prisma -v` mostra 6.19.3; `packages/db/package.json` com versão exata
- [ ] O `migrate diff --exit-code` sai com 0 contra o banco migrado
- [ ] Os caminhos de erro do passo 4 conferidos (P2002 com `email` no `target`, P2025, filtro do log)
- [ ] A fumaça roda sem erro
- [ ] `docs/prisma-7.md` escrito
- [ ] 48 horas de staging sem erro novo antes da produção (registrado no PR)
- [ ] Linha do 042 atualizada em `plans/README.md`

## Condições de PARADA

- O `migrate diff --exit-code` sai com 2, ou seja, o Prisma 6 pediria
  migration.
- O `code` ou o `meta.target` do P2002 mudou de formato (passo 4).
- Mais de 10 arquivos com erro de tipo novo no passo 2.
- O lockfile sobe de major um pacote que não é do Prisma.
- Na staging, durante as 48 horas, aparece erro novo do Prisma no Sentry ou
  um NIGHTLY falha num passo que antes passava.

## Notas de manutenção

- A versão fica **fixa**. Subir o Prisma vira uma decisão com PR próprio, e
  não efeito colateral de `npm install`.
- Os planos 038 e 040 criam migrations com o Prisma 5. Elas aplicam igual no
  6: o passo 3 aplica a pasta inteira, então a ordem entre os planos não
  importa.
- O comentário "O Prisma 5 não põe o código no evento", em
  `packages/db/src/index.ts`, tem de ficar verdadeiro depois do passo 4.
