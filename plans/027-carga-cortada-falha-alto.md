# Plano 027: Carga do Protheus cortada no teto falha alto, em vez de gravar pela metade

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/intelligence/protheus-sql/sql-api.adapter.ts apps/api/src/modules/intelligence/sync/contract-sync.service.ts apps/api/src/modules/sync/paginated-fetch.ts apps/api/src/modules/sync/products.sync.ts apps/api/src/modules/sync/customers.sync.ts apps/api/src/modules/sync/references.sync.ts apps/api/scripts/tenant-impact-check.ts`
>
> Diferença esperada, que não é deriva: o `tenant-impact-check.ts` nasce no
> plano 019. Qualquer outra diferença nesses arquivos é condição de PARADA. O
> plano 029 também mexe em `products.sync.ts` e `customers.sync.ts`, mas vem
> **depois** deste.

## Status

- **Prioridade**: P1
- **Esforço**: M
- **Risco**: MED. Quem hoje "sincroniza" cortado passa a ver erro
- **Depende de**: 019 (a pré-checagem). O 029 depende deste
- **Categoria**: bug
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

As duas portas de entrada de dados do Protheus têm um teto, e as duas **cortam
em silêncio**. Quando o corte acontece, o sync grava a parte que veio como se
fosse o todo.

1. **Contratos SQL da Inteligência** (vendas, títulos em aberto, clientes e
   produtos):
   - o adapter para em 50 mil linhas e marca `truncated: true`;
   - o sync joga a marca fora e segue gravando;
   - na carga completa de **títulos em aberto**, ele apaga **todos** os títulos
     da empresa e regrava só os 50 mil que vieram. Os demais somem, e a
     inadimplência, o limite e o motor passam a ler uma foto incompleta;
   - em **vendas**, apaga a janela inteira e regrava a parte;
   - no **incremental**, o cursor anda para o maior carimbo das linhas que
     vieram e pode pular, para sempre, alterações que ficaram do lado de fora.
2. **REST do núcleo** (`apiPord`, `apiCliente`, transportadoras e condições):
   - a paginação para em 500 páginas de 50, ou seja, 25 mil registros, sem
     avisar ninguém;
   - a `apiPord` manda **um registro por produto e UF**. Um catálogo de mil
     produtos com 27 UFs já passa do teto;
   - na carga completa, o produto cortado no meio tem os preços por UF
     substituídos só pelos que vieram, e `price` vira `generalPrice ?? 0`. Se o
     registro de UF em branco ficou do lado de fora, **o preço geral vira
     zero**;
   - clientes acima do corte nunca chegam ao app.

O correto é: carga cortada não grava nada e diz por quê.

## Estado atual

- **Adapter SQL:** `apps/api/src/modules/intelligence/protheus-sql/sql-api.adapter.ts`.
  - `:70-79`: defaults, com `pageSize: 100`, `pageable: true` e
    `maxRows: 50_000`.
  - `:81-85`: `resolveSqlApiConfig(syncConfig)` lê `syncConfig.sqlApi` e
    sobrepõe os defaults. **O teto já é configurável por empresa** em
    `syncConfig.sqlApi.maxRows`.
  - `:141`: `const MAX_PAGES = 2000`.
  - `:150`: `const maxRows = Math.min(opts.maxRows ?? cfg.maxRows, cfg.maxRows)`.
  - `:159-201`: o laço `while (page <= MAX_PAGES)`.
    - `:186-191`: o corte por `maxRows` marca `truncated = true`.
    - **Brecha:** quando o laço sai porque passou de `MAX_PAGES`, `truncated`
      fica `false`. Com `syncConfig.sqlApi.pageSize` menor que 25, as 2000
      páginas viram um teto menor que as 50 mil linhas, e silencioso.
  - `:204-215`: o log já grava `metadata: { queryName, pages, truncated }` e o
    retorno traz `truncated`.
- **Quem chama o adapter:**
  - prévia (`admin/queries.service.ts:268-272`, `maxRows: 200`) e estoque ao
    vivo (`app/stock.routes.ts:86-90`, `maxRows: 50`): o corte é esperado e
    exibido. **Não mudam;**
  - reconciliação (`admin/queries.service.ts:465-478`): já devolve
    `truncated`. **Não muda;**
  - sync (`sync/contract-sync.service.ts:174-191`): `fetchContractRows`
    devolve só `{ rows: result.rows, ms: result.ms }` e **descarta**
    `truncated`.
- **Sync dos contratos:** `apps/api/src/modules/intelligence/sync/contract-sync.service.ts`.
  - `:510-605`: `syncContract`. A busca é na `:535`. Depois vêm a checagem de
    carimbo (`:537-541`), a de linhas repetidas (`:548-558`), a gravação
    (`:560-596`) e o `advanceCursor` (`:598-602`).
  - **Replace por janela de vendas:** `:240-249` (`$transaction` com
    `deleteMany` mais `createMany`).
  - **Replace total de títulos:** `:303-307`.
  - **Cursor:** `:472-503`.
  - **Quem chama `syncContract`:**
    - `jobs/nightly.ts:58`, que grava `{ mode, rows, synced, errors }` nos
      `steps` do `IntelJobRun`;
    - `jobs/refresh.ts:21`;
    - `jobs/backfill.ts:32` e `:51` (por janela mensal, e o erro de uma janela
      não para as outras).
- **Paginação REST:** `apps/api/src/modules/sync/paginated-fetch.ts`.
  - `:4-5`: `PAGE_SIZE = 50`, `MAX_PAGES = 500`.
  - `:34-58`: o laço `while (deslocamento <= MAX_PAGES)`.
  - `:60`: devolve `{ records, totalRecords, totalFetched }`, **sem sinal de
    corte**.
  - Quem usa:
    - `products.sync.ts:180`;
    - `customers.sync.ts:69`;
    - `references.sync.ts:34`.
- **Produtos:** `apps/api/src/modules/sync/products.sync.ts`.
  - `:204`: `full = INTERV === 0`.
  - `:206`: só a recarga (`prune`) confere a carga com `assertCompleteLoad`
    (`:112-121`).
  - `:216-243`: o upsert grava `price: p.generalPrice ?? 0` e substitui
    `ufPrices` quando `full`.
- **Clientes:** `apps/api/src/modules/sync/customers.sync.ts:68-124`. Faz
  upsert do que veio, sem conferência nenhuma.
- **Erro tipado:** `unprocessable(msg)` em `apps/api/src/lib/errors.ts`, que
  vira 422.
  - As rotas `POST /sync/*` relançam `AppError`
    (`sync/sync.routes.ts:92`), e o painel mostra a mensagem.
  - Os jobs da Inteligência gravam a mensagem no `step` e deixam o run em
    `ERROR`.
- **Testes existentes:**
  - `protheus-sql/__tests__/sql-api.adapter.test.ts:132-188`: paginação e
    `maxRows`, com `protheusPost` mockado;
  - `sync/__tests__/contract-sync-incremental.test.ts`: mocka
    `resolveSqlAdapter` com `runMock`;
  - `sync/__tests__/products.sync.test.ts` e `customers.sync.test.ts`: mockam
    `fetchPaginated` inteiro. Não existe teste de `paginated-fetch.ts`.

## Impacto nos clientes

- **Quem é afetado:**
  - empresas com Inteligência cujo contrato passa de 50 mil linhas numa
    execução;
  - empresas cuja `apiPord` ou `apiCliente` passa de 25 mil registros.
  - Para as demais, nada muda.
- **O que muda de forma visível:**
  - **SQL acima do teto:** o passo `sync:<CONTRATO>` do job noturno ou do
    refresh fica com erro, e a mensagem diz o teto e o que fazer. As tabelas
    ficam como estavam na última carga boa (desatualizadas em vez de erradas).
    A tela Saúde da Inteligência mostra o run em `ERROR`.
  - **REST entre 25 mil e 100 mil registros:**
    - passa a trazer **tudo**. Clientes que nunca apareceram para o vendedor
      passam a aparecer, e produtos fora do catálogo do app também;
    - o preço de produto que estava zerado pelo corte volta ao correto;
    - o sync demora mais.
  - **REST acima de 100 mil registros:** o "Sincronizar" do painel mostra o
    erro 422, e o auto-sync registra a falha na aba Logs. Nada é gravado.
- **App antigo e fila:** não se aplica. Só a API muda.
- **Pré-checagem (antes de publicar a API):** no Shell do Render, rode
  `npm run impact:check -w @addere/api -- --section 027` e, para os clientes,
  `-- --section 036`. Cole as duas saídas no PR.
  - **`ATENÇÃO` por linhas SQL ≥ 40 mil:** combine com o cliente antes de
    publicar. Há dois caminhos:
    - **estreitar a consulta** (filial, janela ou colunas);
    - **subir o teto da empresa** em `syncConfig.sqlApi.maxRows`.
      - Isso é feito pelo `PATCH /companies/:id/protheus`, que **substitui o
        `syncConfig` inteiro**. Leia o atual antes e mande o objeto completo,
        com `tokenField` e `tenantId` se houver.
      - Não passe de 100 mil sem acompanhar a memória do serviço no Render
        (plano `starter`, 512 MB).
  - **`ATENÇÃO` por produtos ≥ 20 mil, ou registros estimados da `apiPord` ≥
    20 mil (passo 0), ou clientes ≥ 20 mil na seção 036:** não bloqueia. O
    primeiro sync depois da publicação vai trazer mais dados e demorar mais.
    Rode o "Sincronizar" dessas empresas fora do horário comercial e confira o
    resultado na aba Logs.
  - **Estimativa acima de 90 mil:** é condição de PARADA. O sync dessa empresa
    passaria a falhar.
- **Ordem de publicação:** só a API. Depois do deploy:
  - acompanhe o primeiro job noturno das empresas com `ATENÇÃO`;
  - rode o "Sincronizar" manual das empresas grandes.
- **Como reverter:** reverter os commits do plano. Não há dado a desfazer: este
  plano só deixa de gravar.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes focados | `cd apps/api && npx vitest run src/modules/sync src/modules/intelligence/protheus-sql src/modules/intelligence/sync` | todos passam |
| Todos da API | `cd apps/api && npx vitest run` | todos passam (base: 1706) |
| Build | `npm run build:api` | exit 0 |

## Escopo

**Dentro do escopo:**
- `apps/api/scripts/tenant-impact-check.ts`: só a função da seção `027` (passo 0)
- `apps/api/src/modules/intelligence/protheus-sql/sql-api.adapter.ts`: só o laço de `ProtheusSqlAdapter.run`
- `apps/api/src/modules/intelligence/sync/contract-sync.service.ts`: `fetchContractRows` e o começo de `syncContract`
- `apps/api/src/modules/sync/paginated-fetch.ts`
- `apps/api/src/modules/sync/products.sync.ts`, `customers.sync.ts`, `references.sync.ts`: só a checagem de corte logo depois do `fetchPaginated`
- Testes:
  - `apps/api/src/modules/intelligence/protheus-sql/__tests__/sql-api.adapter.test.ts`
  - `apps/api/src/modules/intelligence/sync/__tests__/contract-sync-incremental.test.ts`
  - `apps/api/src/modules/sync/__tests__/paginated-fetch.test.ts` (criar)
  - `apps/api/src/modules/sync/__tests__/products.sync.test.ts`
  - `apps/api/src/modules/sync/__tests__/customers.sync.test.ts`

**Fora do escopo** (NÃO toque):
- O default `maxRows: 50_000` do adapter. Subir o teto global pesa na memória
  de todo mundo. O teto sobe por empresa, quando a pré-checagem mostrar a
  necessidade.
- A prévia, o estoque ao vivo e a reconciliação: neles o corte é esperado e já
  aparece na tela.
- A recarga (`prune`) e o `assertCompleteLoad`: continuam como estão.
- O INTERV, a filial e a agenda do auto-sync: são do plano 029.

## Fluxo de git

- Branch: `advisor/027-carga-cortada-falha-alto`, a partir de
  `origin/staging`.
- Commits, nesta ordem:
  1. `chore(ops): pré-checagem 027 estima os registros da apiPord`
  2. `fix(intel): contrato cortado no teto não grava nem move o cursor`
  3. `fix(sync): paginação REST avisa o corte e o sync não grava pela metade`
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 0: a pré-checagem passa a medir o que importa para a `apiPord`

A seção `027` do plano 019 conta os produtos ativos. Como a `apiPord` pode
mandar um registro por produto **e UF**, é isso que bate no teto.

Em `apps/api/scripts/tenant-impact-check.ts`, na função da seção `027`:

1. Leia `prisma.product.findMany({ where: { companyId, active: true }, select: { ufPrices: true } })`.
2. Imprima "registros estimados da apiPord (teto)" como a soma, por produto, de
   `1 + número de chaves de ufPrices` (0 chaves quando `ufPrices` é nulo ou não
   é objeto).
3. Marque `ATENÇÃO` também quando essa estimativa for ≥ 20.000.

Mantenha o resto da seção igual. Se houver um teste da seção, acrescente um caso
com `ufPrices: { SP: 1, RJ: 2 }` e outro nulo: a estimativa esperada é 3 + 1 = 4.

**Verificar**:
- `cd apps/api && npx vitest run src/modules/ops` → todos passam;
- `npm run type-check` → exit 0.

### Passo 1: o adapter SQL marca corte também no teto de páginas

Em `sql-api.adapter.ts`, logo depois do fechamento do `while (page <= MAX_PAGES)`
(linha `:201`) e antes do `const ms = ...`, acrescente:

```ts
      // Saiu do laço pelo teto de páginas (nenhum break): ainda havia o que ler
      if (!truncated && page > MAX_PAGES) truncated = true
```

A condição é exata. Todos os `break` acontecem antes do `page += 1`, então
`page > MAX_PAGES` só acontece quando o laço terminou pelo teto.

Teste novo em `sql-api.adapter.test.ts`, no `describe('ProtheusSqlAdapter')`:
- `protheusPostMock.mockResolvedValue(page(1, [{ a: 1 }, { a: 2 }], true))`,
  ou seja, sempre página cheia com `hasNext: true`;
- `realCompany` com `syncConfig.sqlApi.maxRows` grande, por exemplo
  `{ ...realCompany, syncConfig: { sqlApi: { ...<o que o realCompany já tem>, maxRows: 1_000_000 } } }`.
  Leia como `realCompany` é montado no topo do arquivo e mantenha o `pageSize`
  dele;
- espere `r.truncated === true` e `protheusPostMock` chamado 2000 vezes.

**Verificar**: `cd apps/api && npx vitest run src/modules/intelligence/protheus-sql`
→ todos passam.

### Passo 2: o sync de contratos recusa a carga cortada antes de gravar

Em `contract-sync.service.ts`:

1. **`fetchContractRows`** (`:174-191`) passa a devolver
   `{ rows: result.rows, ms: result.ms, truncated: result.truncated === true }`.
   Atualize o tipo de retorno.
2. **`syncContract`**, na linha da busca (`:535`), desestruture também
   `truncated`. **Imediatamente depois**, antes da checagem de carimbo,
   acrescente:

   ```ts
   // Carga cortada no teto (linhas ou páginas): gravar a parte apagaria o resto
   // no replace e moveria o cursor por cima do que ficou de fora (plano 027)
   if (truncated) {
     const cap = resolveSqlApiConfig(company.syncConfig).maxRows
     throw unprocessable(
       `Consulta ${QUERY_CONTRACTS[name].labelPt} voltou cortada (teto de ${cap} linhas ` +
         'ou de 2000 páginas) — nada foi gravado. Estreite a consulta ou aumente ' +
         'syncConfig.sqlApi.maxRows da empresa.'
     )
   }
   ```

   Importe `resolveSqlApiConfig` do mesmo módulo de onde já vem
   `resolveSqlAdapter`.

Testes novos em `contract-sync-incremental.test.ts`, no molde dos que já
existem:
- **Legado com corte:** `publish(LEGACY_TITLES_SQL)` e
  `runMock.mockResolvedValue({ rows: [title('T1', 100, '')], ms: 5, truncated: true })`.
  `syncContract(COMPANY, 'OPEN_TITLES')` rejeita com mensagem contendo
  `cortada`, e `prismaMock.openTitle.deleteMany` **não** é chamado.
- **Incremental com corte:** com cursor existente
  (`prismaMock.intelSyncCursor.findUnique.mockResolvedValue({ stamp: ... })`,
  como os testes do arquivo já fazem), o mesmo `truncated: true`. A chamada
  rejeita, e `prismaMock.intelSyncCursor.update` **não** é chamado.
- **Sem a chave `truncated`:** os testes existentes, que não mandam a chave,
  continuam verdes. Isso confirma que `undefined` vale como "não cortado".

**Verificar**: `cd apps/api && npx vitest run src/modules/intelligence/sync` →
todos passam.

### Passo 3: a paginação REST avisa o corte e sobe o teto

Em `paginated-fetch.ts`:

1. `MAX_PAGES` passa de 500 para 2000 (100 mil registros). Atualize o
   comentário: "teto de 100 mil registros: passou disso, o sync recusa
   (plano 027)".
2. `PaginatedFetchOptions` ganha `maxPages?: number`, com o comentário "só para
   teste; padrão MAX_PAGES".
3. O laço usa `const maxPages = opts.maxPages ?? MAX_PAGES`.
4. O retorno ganha `truncated: boolean`, verdadeiro quando o laço saiu pelo
   teto. Mesmo raciocínio do passo 1: depois do laço,
   `const truncated = deslocamento > maxPages`.

Crie `apps/api/src/modules/sync/__tests__/paginated-fetch.test.ts`:
- mocke `../protheus.client` com `protheusPost: vi.fn()`;
- **página curta encerra:** primeira chamada com 50 itens, segunda com 10. O
  resultado tem 60 registros e `truncated: false`;
- **total informado encerra:** `paginas: { total: 50 }` e 50 itens. Uma
  chamada só, `truncated: false`;
- **teto:** sempre 50 itens, sem `paginas.total`, com `maxPages: 3`. São 3
  chamadas, 150 registros e `truncated: true`.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync/__tests__/paginated-fetch.test.ts`
→ 3 passam.

### Passo 4: produtos, clientes e referências não gravam carga cortada

Logo depois do `fetchPaginated`, e **antes** de qualquer leitura ou escrita no
banco:

- **`products.sync.ts`** (desestruture `truncated` na `:180`):

  ```ts
  if (truncated) {
    throw unprocessable(
      `A apiPord passou de ${totalFetched} registros sem terminar — nada foi gravado. ` +
        'Gravar a parte zeraria preço de produto cortado no meio (plano 027).'
    )
  }
  ```

- **`customers.sync.ts`** (`:69`) e **`references.sync.ts`** (`:34`): o mesmo
  `if`, com a mensagem
  `A ${'apiCliente' | cfg.endpointKey} passou de ${totalFetched} registros sem terminar — nada foi gravado.`
  (escreva o nome literal do endpoint em cada arquivo).

O `throw` está dentro do `try` de cada função, então o `catch` existente grava o
`ProtheusLog` com `success: false` e a mensagem, e relança. **Não** mude o
`catch`.

Testes:
- em `products.sync.test.ts`, o mock de `fetchPaginated` ganha um controle
  `truncated` (como o `reported` que já existe). Com `truncated: true`,
  `syncProducts('c1', 'syncProducts', { full: true })` rejeita, e
  `prismaMock.product.upsert` não é chamado;
- em `customers.sync.test.ts`, o mesmo, com `prismaMock.customer.upsert`.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync` → todos passam.

### Passo 5: verificação completa

**Verificar**:
- `npm run type-check` e `npm run lint` → exit 0
- `cd apps/api && npx vitest run` → todos passam
- `npm run build:api` → exit 0
- `grep -n "truncated" apps/api/src/modules/intelligence/sync/contract-sync.service.ts`
  → aparece em `fetchContractRows` e no `if` de `syncContract`

## Plano de testes

- **Adapter:** o corte pelo teto de páginas (passo 1).
- **Contratos:** o legado e o incremental cortados não apagam nem movem o
  cursor (passo 2).
- **Paginação REST:** página curta, total informado e teto (passo 3).
- **Produtos e clientes:** a carga cortada não grava (passo 4).
- **Manual, no staging, depois do deploy:** rodar "Sincronizar Produtos" e
  "Sincronizar Clientes" da empresa de teste e conferir, na aba Logs,
  `success: true` com o total de sempre.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` sai com 0, com os testes novos dos passos 1 a 4
- [ ] `grep -n "MAX_PAGES = 2000" apps/api/src/modules/sync/paginated-fetch.ts` acha a linha
- [ ] `grep -n "maxRows: 50_000" apps/api/src/modules/intelligence/protheus-sql/sql-api.adapter.ts` continua achando o default
- [ ] A saída das seções `027` e `036` está colada no PR
- [ ] `git status` mostra só os arquivos do escopo
- [ ] Linha do 027 atualizada em `plans/README.md`

## Condições de PARADA

- A pré-checagem mostra uma empresa com estimativa de registros da `apiPord`, ou
  clientes ativos, acima de 90 mil. Com o teto de 100 mil, o sync dela
  passaria a falhar: reporte a empresa (id curto) e o número.
- A pré-checagem mostra uma empresa com linhas SQL ≥ 40 mil e **ainda não há
  decisão com o cliente** sobre estreitar a consulta ou subir o teto. Não
  publique a API antes disso.
- Algum chamador de `fetchPaginated` ou de `adapter.run` além dos listados em
  "Estado atual" grava dados em modo de substituição.
- O `syncConfig` de alguma empresa já tem `sqlApi.pageSize` menor que 25. Nesse
  caso o teto de páginas corta antes das 50 mil linhas, e essa empresa vai
  passar a falhar: reporte antes.

## Notas de manutenção

- A regra de agora em diante: **nenhuma carga de substituição grava se a fonte
  não terminou**. Novo contrato ou nova entidade REST tem de passar pelo mesmo
  `if (truncated)`.
- O teto global de 50 mil linhas protege a memória do serviço. Se um dia o
  plano do Render subir, revise o default junto.
- O passo 2 transforma corte em erro visível na tela Saúde. Se uma empresa
  falhar todas as noites, o caminho é a consulta ou o teto dela, não afrouxar o
  `if`.
- O plano 029 ancora o INTERV do auto-sync no último sync bem-sucedido. A falha
  por corte, registrada como `success: false`, faz o 029 cair na carga completa
  na rodada seguinte. É o comportamento esperado.
