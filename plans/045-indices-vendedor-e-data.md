# Plano 045: Índices para "clientes do vendedor" e "vendas do período", sem travar a tabela de nenhuma empresa

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- packages/db/prisma/ apps/api/src/modules/intelligence/app/ apps/api/src/modules/intelligence/manager/ apps/api/src/modules/customers/`
> Se o `Customer` ou o `SalesItem` já ganharam um índice que começa por
> `[companyId, vendorCode]` ou por `[companyId, date]`, o trabalho está feito:
> reporte. Se a pasta de migrations ganhou alguma depois de
> `20261029200000_llm_cost_controls`, use um timestamp maior que o dela.

## Status

- **Prioridade**: P3
- **Esforço**: S
- **Risco**: LOW — índice novo não muda resultado de consulta nenhuma. O
  cuidado é não travar a escrita durante a criação.
- **Depende de**: nenhum. O 034 (CI com Postgres) é recomendado antes, porque
  ele confere a migration sozinho.
- **Categoria**: perf / migration
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: sim — duas, cada uma com um `CREATE INDEX CONCURRENTLY`, sem
  mudança de coluna

## Por que isso importa

As telas mais usadas da Inteligência fazem duas consultas que o banco não tem
índice para atender. Ele lê todos os clientes ou todas as vendas da empresa e
filtra depois:

- **"Clientes deste vendedor"** (`Customer` por `companyId` + `vendorCode`):
  - a carteira do app;
  - o plano do dia;
  - as perdas;
  - a lista de clientes do celular, que o plano 024 restringe à carteira.

  Os índices de hoje são `[companyId, active]` e `[companyId, name]`. Numa
  empresa com 20 mil clientes, a carteira de um vendedor com 300 lê os 20 mil.
- **"Vendas do período, de todos os vendedores"** (`SalesItem` por
  `companyId` + `date`):
  - a tela do gerente;
  - a semana da equipe;
  - o `deleteMany` por janela do sync de vendas.

  Os índices de hoje começam por `customerCode` ou por `vendorCode`, e nenhum
  serve para uma faixa de data sozinha.

Com poucas empresas pequenas, isso não aparece. Com a primeira grande, aparece
no tempo de resposta do celular de **todas**, porque o banco é um só.

## Estado atual

- **`Customer`** (`packages/db/prisma/schema.prisma:289-331`, tabela
  `customers`): tem `vendorCode String?` (linha 293) e os índices:

  ```prisma
  // schema.prisma:321-325
    @@unique([companyId, loja, protheusCode])
    @@unique([companyId, document])
    @@index([companyId, active])
    @@index([companyId, name])
    @@map("customers")
  ```

- **`SalesItem`** (`schema.prisma:699-726`, tabela `intel_sales_items`): tem
  `date DateTime @db.Date` e os índices:

  ```prisma
  // schema.prisma:716-719
    @@id([companyId, orderRef, itemSeq, productCode])
    @@index([companyId, customerCode, loja, date])
    @@index([companyId, vendorCode, date])
    @@map("intel_sales_items")
  ```

- **Consultas que pedem o índice de `Customer`** (todas com `companyId` +
  `vendorCode`):
  - `apps/api/src/modules/intelligence/app/customers.routes.ts:99-102`:

    ```ts
    const portfolio = await prisma.customer.findMany({
      where: { companyId, vendorCode, active: true, protheusCode: { not: null } },
    ```

  - `apps/api/src/modules/intelligence/app/plan.service.ts:63-66`: igual;
  - `apps/api/src/modules/intelligence/app/customers.routes.ts:269`, a ficha do
    cliente: `{ companyId, vendorCode, protheusCode, loja, active: true }`;
  - `apps/api/src/modules/intelligence/manager/losses.service.ts:77-80`, com
    `vendorCode: { in: vendorCodes }`;
  - `apps/api/src/modules/customers/customers.service.ts:41`, a lista do
    celular, com o filtro de carteira do plano 024.
- **Consultas que pedem o índice de `SalesItem`** (`companyId` + faixa de
  `date`, sem `vendorCode` nem `customerCode`):
  - `apps/api/src/modules/intelligence/manager/manager.service.ts:95-99`:

    ```ts
    const sales = await prisma.salesItem.findMany({
      where: { companyId, date: { gte: monthStart, lte: monthEnd } },
      select: { customerCode: true, loja: true },
      distinct: ['customerCode', 'loja'],
    })
    ```

  - `manager.service.ts:337-344`: a mesma forma, com outra janela;
  - `apps/api/src/modules/intelligence/sync/contract-sync.service.ts:241-246`:
    o `deleteMany` por `companyId` + `date` dentro da transação do sync. Hoje
    ele varre a empresa inteira, e é exatamente o que segura a tabela durante o
    sync noturno.
- **Migrations:** 34 hoje; nenhuma usa `CONCURRENTLY`. A última é
  `20261029200000_llm_cost_controls`. O `prisma migrate deploy` roda no build
  do Render (`render.yaml:9` e `:63`), com a URL direta.
- **O banco não é acessível daqui** (`CLAUDE.md`). A validação é num Postgres
  descartável, numa porta a partir da 5433. A 5432 desta máquina é de outro
  projeto (container `prenotaia-postgres`): **não derrube nem reutilize**.

## Impacto nos clientes

- **Quem é afetado:** todas as empresas, porque o banco é um só. Ninguém vê
  mudança de resultado, só de tempo de resposta (para melhor) nas telas de
  carteira, plano, perdas e gerente.
- **Durante o deploy:**
  - com `CONCURRENTLY`, a criação do índice **não bloqueia** escrita: pedidos,
    sync e visitas seguem;
  - sem `CONCURRENTLY` (o plano B do passo 2), a tabela fica travada para
    escrita enquanto o índice é criado. Em `customers` e `intel_sales_items`
    grandes, isso pode levar de segundos a minutos. Por isso o plano B só pode
    sair fora do horário comercial.
- **Pré-checagem:**
  - `npm run impact:check -w @addere/api -- --section 036` (plano 019) no
    Shell do Render: mostra clientes ativos e a maior carteira por empresa;
  - a contagem de `intel_sales_items` não está no 019. O usuário vê o tamanho
    da tabela no console do Neon (Tables), sem rodar SQL.
  - **`ATENÇÃO` no `036`** (alguma empresa com mais de 500 clientes ou uma
    carteira acima de 500) é o caso em que este plano mais ajuda. Não bloqueia.
- **Ordem de publicação:** só a API (a migration vai no build do Render).
  Primeiro na `staging`, conferindo o tempo do build; depois na `main`.
- **Como reverter:**
  - o índice não muda nenhuma consulta. Se for preciso tirá-lo, crie uma
    migration nova com `DROP INDEX CONCURRENTLY IF EXISTS "<nome>"` e tire a
    linha do `schema.prisma`;
  - **nunca** edite nem apague a migration já aplicada.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Postgres descartável | `docker run --name addere-045-pg -e POSTGRES_PASSWORD=pg -p 5433:5432 -d postgres:16-alpine` | id do container |
| URL local (exporte nas duas) | `export DATABASE_URL=postgresql://postgres:pg@localhost:5433/postgres DATABASE_URL_DIRECT=postgresql://postgres:pg@localhost:5433/postgres` | — |
| Aplicar migrations | `cd packages/db && npx prisma migrate deploy` | "All migrations have been successfully applied." |
| Schema × banco | `cd packages/db && npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code` | exit 0 |
| Validar schema | `cd packages/db && npx prisma validate` | "The schema … is valid" |
| Gerar client | `npm run db:generate` (raiz) | exit 0 |
| Tipos e testes | `npm run type-check`; `cd apps/api && npx vitest run` | exit 0; todos passam |
| Remover o container | `docker rm -f addere-045-pg` | — |

## Escopo

**Dentro do escopo:**
- `packages/db/prisma/schema.prisma`: duas linhas `@@index`
- `packages/db/prisma/migrations/<ts1>_customers_company_vendor_idx/migration.sql` (criar)
- `packages/db/prisma/migrations/<ts2>_sales_items_company_date_idx/migration.sql` (criar)

**Fora do escopo** (NÃO toque):
- As consultas listadas acima: o índice atende do jeito que elas estão.
- Qualquer migration existente.
- Índices em outras tabelas, mesmo que pareçam úteis: cada índice custa
  escrita no sync. Se achar outro candidato, anote no relatório.
- Tirar índices existentes.

## Fluxo de git

- Branch: `advisor/045-indices-vendedor-e-data`, a partir de `origin/staging`.
- Commits em português; **a migration vai num commit separado, o último**:
  1. `perf(db): índices de carteira do vendedor e de vendas por data no schema`
     (só o `schema.prisma`);
  2. `perf(db): migrations dos índices, com CREATE INDEX CONCURRENTLY` (só as
     duas pastas de migration).
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: o schema

- No `Customer`, depois de `@@index([companyId, name])`, acrescente:

  ```prisma
    // Carteira do vendedor: app, plano do dia, perdas e lista do celular (plano 045)
    @@index([companyId, vendorCode])
  ```

- No `SalesItem`, depois de `@@index([companyId, vendorCode, date])`,
  acrescente:

  ```prisma
    // Vendas do período da equipe toda: gerente e deleteMany do sync (plano 045)
    @@index([companyId, date])
  ```

**Verificar**:
- `cd packages/db && npx prisma validate` → válido;
- `npm run db:generate` → exit 0.

### Passo 2: as migrations, uma por índice

Os nomes de índice que o Prisma espera são o padrão dele:
`customers_companyId_vendorCode_idx` e `intel_sales_items_companyId_date_idx`.
Confirme gerando o SQL "normal" com:

```bash
cd packages/db
npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script
```

Rode isso contra o container já migrado até a 34ª. O comando deve mostrar dois
`CREATE INDEX` com esses nomes. Use exatamente os nomes que ele mostrar.

Crie **duas** pastas (timestamps maiores que `20261029200000`, ex.
`20261211120000` e `20261211120100`), cada uma com um `migration.sql` de **um
comando só**:

```sql
-- Plano 045: carteira do vendedor. CONCURRENTLY para não travar a escrita
-- de nenhuma empresa durante a criação. Um comando por migration: o
-- CONCURRENTLY não roda dentro de transação com outros comandos.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "customers_companyId_vendorCode_idx" ON "customers"("companyId", "vendorCode");
```

```sql
-- Plano 045: vendas do período da equipe toda (gerente e deleteMany do sync).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "intel_sales_items_companyId_date_idx" ON "intel_sales_items"("companyId", "date");
```

**Verificar**, no container da 5433, que estava migrado até a 34ª:

1. `npx prisma migrate deploy` → aplica as duas novas, sem o erro
   `CREATE INDEX CONCURRENTLY cannot run inside a transaction block`;
2. `npx prisma migrate diff … --exit-code` → exit 0;
3. repita num banco **vazio** (`docker exec addere-045-pg createdb -U postgres
   vazio` e a URL com `/vazio`): as 36 aplicam em sequência e o `diff` dá 0.

**Plano B, se o passo 1 der o erro de transação:**

- troque os dois arquivos para `CREATE INDEX IF NOT EXISTS …`, sem
  `CONCURRENTLY`;
- repita a verificação;
- registre no PR e na linha do `plans/README.md`: "**merge na `main` só fora
  do horário comercial** — a criação trava a escrita em `customers` e
  `intel_sales_items` enquanto roda".

Se nem o plano B aplicar, é PARADA.

### Passo 3: regressão

**Verificar**:
- `npm run type-check` → exit 0;
- `cd apps/api && npx vitest run` → todos passam (índice não muda mock nenhum);
- `docker rm -f addere-045-pg`; o `prenotaia-postgres` continua de pé
  (`docker ps`).

## Plano de testes

- **Não há teste unitário para índice.** A prova é:
  - a migration aplicando nos dois cenários do passo 2 (em sequência e do
    zero);
  - o `diff` vazio;
  - o job `db-migrations` da CI (plano 034), se já existir.
- **Opcional,** para medir: no container, com o `seed` sintético do smoke
  (`npm run intel:smoke -w @addere/api` usa o adaptador mock), rode
  `EXPLAIN` da consulta de carteira antes e depois. É só leitura no banco
  descartável e não vai para o repositório.

## Critérios de conclusão

- [ ] `grep -n "@@index(\[companyId, vendorCode\])" packages/db/prisma/schema.prisma` → 1 linha (no `Customer`)
- [ ] `grep -n "@@index(\[companyId, date\])" packages/db/prisma/schema.prisma` → 1 linha (no `SalesItem`)
- [ ] Duas pastas novas em `packages/db/prisma/migrations/`, cada uma com um comando só
- [ ] `migrate deploy` e `migrate diff --exit-code` (exit 0) rodados no banco descartável, em sequência e do zero
- [ ] `npm run type-check` e `cd apps/api && npx vitest run` saem com 0
- [ ] O último commit da branch contém só as migrations
- [ ] Linha do 045 atualizada em `plans/README.md`, dizendo se saiu com
      `CONCURRENTLY` ou com o plano B (e, nesse caso, a restrição de horário)

## Condições de PARADA

- Nem o `CONCURRENTLY` nem o plano B aplicam no banco descartável.
- O `migrate diff --script` do passo 2 gera algo além dos dois `CREATE INDEX`.
  Isso é deriva entre schema e migrations: reporte o SQL.
- Os nomes que o Prisma espera não são os do passo 2.
- O usuário informa que `intel_sales_items` ou `customers` têm mais de 10
  milhões de linhas. Mesmo com `CONCURRENTLY`, a criação vai levar muito tempo
  no build do Render e pode estourar o tempo limite do build. Reporte; o
  índice pode ter de ser criado à mão numa janela, fora do build.
- Só a porta 5432 está livre.

## Notas de manutenção

- **Se um build com uma destas migrations falhar no meio** (Render cancelou,
  queda de conexão), o `CONCURRENTLY` pode deixar um índice `INVALID`, e o
  Prisma marca a migration como falha. O conserto é do usuário, no Shell do
  Render:
  - `npx prisma migrate resolve --rolled-back <nome_da_pasta> --schema=packages/db/prisma/schema.prisma`;
  - depois, um novo deploy. O `IF NOT EXISTS` não recria um índice inválido;
    se o `migrate deploy` seguinte acusar o índice, ele tem de ser removido à
    mão antes.

  Registre isso no PR.
- Índice novo em tabela grande: sempre uma migration por índice, com
  `CONCURRENTLY`.
- Todas essas consultas também filtram `active: true`, inclusive a lista do
  celular (`customers.service.ts:41-48`). Não vale criar um
  `[companyId, vendorCode, active]` além deste: quase todo cliente é ativo, e
  o filtro depois do índice é barato. Se um dia for preciso, ele **substitui**
  o deste plano; não crie os dois.
