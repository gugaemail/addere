# Plano 036: A busca do app funciona sem sinal, e nenhum cliente ou produto some depois do 500º

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/mobile/src/hooks/useCatalog.ts apps/mobile/src/hooks/useClientes.ts apps/mobile/src/lib/query-client.ts apps/mobile/app/_layout.tsx apps/mobile/src/services/syncEngine.ts 'apps/mobile/app/(app)/novo-pedido/index.tsx' 'apps/mobile/app/(app)/rota/index.tsx' 'apps/mobile/app/(app)/rota/carteira.tsx' 'apps/mobile/app/(app)/rota/visita/[itemId].tsx' 'apps/mobile/app/(app)/clientes/index.tsx' 'apps/mobile/app/(app)/produtos/index.tsx' apps/api/src/modules/products/ apps/api/src/modules/customers/customers.service.ts apps/api/src/modules/intelligence/app/plan.service.ts apps/api/src/modules/intelligence/app/customers.routes.ts packages/types/src/intelligence.ts`
>
> Diferenças esperadas, de outros planos:
> - 030: `syncEngine.ts` e `_layout.tsx` (o `startSyncListener` passa a ligar
>   depois da hidratação);
> - 021: `novo-pedido/index.tsx` (o `Keyboard.dismiss()` no confirmar).
>
> Confira só que os trechos citados em "Estado atual" continuam lá. Qualquer
> outra mudança é deriva: compare e, se não bater, PARE.

## Status

- **Prioridade**: P2
- **Esforço**: M
- **Risco**: MED. O passo 1 muda como o React Query enxerga a rede e o foco em
  todas as telas do app.
- **Depende de**: 030. Os dois mexem no `startSyncListener` (`syncEngine.ts`) e
  no `_layout.tsx`; rode depois dele para não brigar no rebase.
- **Categoria**: bug
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: **sim, só JavaScript**: sai por OTA, sem build
- **Migration**: não

## Por que isso importa

O vendedor externo trabalha sem sinal boa parte do dia, e o app promete
funcionar offline. Quatro defeitos quebram essa promessa:

1. **Busca sem sinal mente.**
   - Cada termo digitado é uma consulta nova ao servidor (`['customers', 'list', termo]`).
   - Sem rede, um termo nunca buscado antes não tem cache. A tela mostra
     "Não encontramos clientes para …" mesmo com o cliente salvo no aparelho,
     na lista completa.
2. **O cache offline incha.**
   - Todo termo buscado com sucesso é gravado no AsyncStorage por 7 dias, cada
     um com até 500 itens, e o cache inteiro fica numa chave só
     (`rq-offline-cache`).
   - Quanto mais o vendedor busca, maior a gravação a cada segundo, e mais
     perto do limite de tamanho do AsyncStorage no Android.
3. **O React Query não sabe quando a rede volta nem quando o app volta da
   segunda tela.**
   - Nada liga o `onlineManager` ao NetInfo nem o `focusManager` ao AppState,
     o que no React Native é configuração manual.
   - `refetchOnReconnect` e `refetchOnWindowFocus` nunca disparam: o plano do
     dia e as listas só se atualizam quando a tela remonta.
4. **Depois do 500º, o cliente ou o produto some sem aviso.**
   - A lista completa (sem termo) volta com no máximo 500 registros, em ordem
     alfabética.
   - Várias telas procuram o cliente ou o produto **nessa lista**:
     - a visita diz "Cliente não sincronizado" e não abre o pedido;
     - o pedido vindo da visita fica em branco para sempre;
     - a ficha não abre;
     - o mix da visita perde produtos.
   - Afeta a empresa com mais de 500 produtos ativos e o usuário cuja carteira
     visível passa de 500 clientes.

## Estado atual

### Busca e cache no app

- **`apps/mobile/src/hooks/useCatalog.ts:13-32`**, com a chave
  `['products', 'list', search]` em `:22`, e
  **`apps/mobile/src/hooks/useClientes.ts:8-24`**, com a chave em `:14`. Os dois
  usam `placeholderData: keepPreviousData`.

  ```ts
  queryKey: ['customers', 'list', search],
  queryFn: async () => {
    const { data } = await api.get<Customer[]>('/customers', { params: { search } })
    return data
  },
  ```

- **`apps/mobile/src/lib/query-client.ts:5-20`**:
  - `networkMode: 'offlineFirst'` nas queries;
  - `retry` devolve `false` quando `useSyncStore.getState().networkAvailable`
    é falso;
  - **não há** default para mutations; o padrão do React Query é
    `networkMode: 'online'`.
- **`apps/mobile/app/_layout.tsx`**:
  - `:156-160`: o persister grava tudo numa chave só, `rq-offline-cache`;
  - `:177`: `maxAge` de 7 dias;
  - `:179`: `shouldDehydrateQuery: (query) => query.state.status === 'success'`,
    ou seja, grava **todas** as buscas.
- **`onlineManager` e `focusManager`:** `grep -rn "onlineManager\|focusManager" apps/mobile/src apps/mobile/app`
  não retorna nada.
- **`apps/mobile/src/services/syncEngine.ts:156-191`**, `startSyncListener`:
  único listener de NetInfo e AppState do app. O comentário em
  `_layout.tsx:67-68` proíbe um segundo listener de NetInfo, porque os dois
  competiam escrevendo `networkAvailable`.

  ```ts
  const available = state.isConnected !== false
  useSyncStore.getState().setNetworkAvailable(available)
  ```

### Limite de 500 na API

- `apps/api/src/modules/products/products.service.ts:4` (`DEFAULT_LIMIT = 500`)
  e `:23-33` (`listProducts`, `take` em `:31`).
- `apps/api/src/modules/customers/customers.service.ts:7` e `:31-51`
  (`listCustomers`, com escopo por papel via `data-scope`; `take` em `:49`).
- `GET /products` e `GET /customers` aceitam só `search`
  (`products.routes.ts:12`, `customers.routes.ts:12`).

### Quem procura na lista completa

| Tela | Onde | O que quebra depois do 500º |
|---|---|---|
| Visita | `rota/visita/[itemId].tsx:122-128`; alerta em `:134-137` | "Cliente não sincronizado"; não abre o pedido |
| Novo pedido vindo da visita | `novo-pedido/index.tsx:574-576`; `:627-629` | `target` nunca é achado e o efeito sai sem nada; o formulário fica em branco |
| Novo pedido: mix da visita | `novo-pedido/index.tsx:644` (`cartFromMix`); alerta em `:657-661` | "Sem no catálogo do app: …" para produtos que existem |
| Rota: ficha | `rota/index.tsx:103-110` (`customerIdByKey`); `:213-215` | a ficha não abre |
| Carteira: ficha | `rota/carteira.tsx:100-106`; `:108-110` | idem |

### Tipos e montagem na API

- `packages/types/src/intelligence.ts:287` (`VisitPlanItemDto`) e `:344`
  (`CustomerSignalListItem`) trazem `customerCode` e `loja`, **sem o id do
  cliente**.
- A API já junta o cliente para montar o nome:
  - `apps/api/src/modules/intelligence/app/plan.service.ts:91` (`buildPlanDto`):
    consulta em `:95-105`, `customerName` em `:118`;
  - `apps/api/src/modules/intelligence/app/customers.routes.ts:99-101`:
    `select` sem `id`; `customerName` em `:122`; tipo `PortfolioRow` em `:81`.

### Testes a espelhar

- `apps/api/src/modules/products/__tests__/search.test.ts`: busca, com Prisma
  mockado.
- `apps/api/src/modules/intelligence/app/__tests__/app-routes.test.ts:135`
  (`GET /intel/app/home e /plan`; confere `customerName` em `:175`).
- `apps/mobile/src/utils/__tests__/*.test.ts`: funções puras do app.

## Impacto nos clientes

- **Quem é afetado:**
  - passos 1 a 3 (busca offline, cache, rede e foco): **toda empresa** que usa
    o app;
  - passos 4 e 5 (depois do 500º): só a empresa com mais de 500 produtos
    ativos, ou com usuário cuja carteira visível passa de 500 clientes. Para o
    vendedor, a carteira é a dele; para gerente e admin no app, a da equipe ou
    da empresa.
- **O que muda de forma visível:**
  - **Busca sem sinal:** procura no que está salvo no aparelho e diz isso numa
    linha acima da lista.
  - **Lista cortada:** quando a lista completa veio cortada em 500, aparece
    "Mostrando os primeiros 500. Digite para buscar entre todos."
  - **Depois do 500º:** a visita, a ficha e o pedido vindo da visita funcionam
    para esses clientes, e o mix acha os produtos com rede.
  - **Rede e foco:** o plano do dia e as listas se atualizam sozinhos quando a
    rede volta e quando o app volta ao primeiro plano, se estiverem vencidos
    pelo `staleTime`.
- **API:**
  - só acréscimos: `customerId?` opcional em dois DTOs e o parâmetro opcional
    `codes` em `GET /products`;
  - o app antigo ignora o campo novo e nunca manda `codes`;
  - o painel web não usa nenhum dos dois de forma que quebre: o campo é
    opcional, e o type-check do web prova.
- **App novo com API antiga** (se o OTA sair antes da API): `customerId`
  ausente faz o app cair na busca pela lista, como hoje. Ainda assim, a ordem
  certa é a API primeiro.
- **Cache já gravado nos aparelhos:**
  - as buscas antigas gravadas são restauradas uma vez e saem na próxima
    gravação, porque o filtro novo não as regrava;
  - o plano do dia em cache, sem `customerId`, cai na busca pela lista;
  - nenhuma chave do AsyncStorage muda de nome, então não é preciso `buster`.
- **Pré-checagem:** `npm run impact:check -w @addere/api -- --section 036` (do
  plano 019).
  - Em `ATENÇÃO`, as empresas listadas são as que veem os passos 4 e 5. Anote
    no PR quais são e o maior número de cada uma.
  - Nada bloqueia: os passos são os mesmos com ou sem `ATENÇÃO`.
- **Ordem de publicação:**
  1. a API (passo 4) vai ao ar e é conferida (`GET /intel/app/plan` com
     `customerId`);
  2. depois o OTA, no mesmo lote do 030 ou logo após.
- **Como reverter:**
  - **App:** publique de novo o grupo de update anterior
    (`npx eas-cli@latest update:republish --help`), ou publique o commit
    anterior com o comando de `apps/mobile/docs/DEPLOY_CHECKLIST.md`, seção
    "Publicação OTA". São as três variáveis `EXPO_PUBLIC_API_URL`,
    `EXPO_PUBLIC_APP_ENV` e `EXPO_PUBLIC_APP_VERSION`, mais o segundo OTA só
    Android enquanto houver build 22.
  - **API:** reverta o commit, ou use o rollback do Render para o deploy
    anterior. Como a mudança só acrescenta, reverter a API com o app novo no ar
    devolve o comportamento de hoje.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Pré-checagem | `npm run impact:check -w @addere/api -- --section 036` | relatório; `ATENÇÃO` não bloqueia |
| Tipos | `npm run type-check` (raiz) | exit 0 (api, web e mobile) |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes da API | `cd apps/api && npx vitest run` | todos passam (1706 na base, mais os de outros planos, mais os novos) |
| Testes do app | `cd apps/mobile && npx jest src/ --ci` | todos passam |

## Escopo

**Dentro do escopo:**
- `apps/mobile/src/lib/query-client.ts`
- `apps/mobile/src/services/syncEngine.ts` (só o `startSyncListener`)
- `apps/mobile/app/_layout.tsx` (só o `shouldDehydrateQuery`)
- `apps/mobile/src/hooks/useCatalog.ts`, `apps/mobile/src/hooks/useClientes.ts`
- `apps/mobile/src/utils/localSearch.ts` (novo) e `apps/mobile/src/lib/persistPolicy.ts` (novo)
- `apps/mobile/app/(app)/clientes/index.tsx`, `apps/mobile/app/(app)/produtos/index.tsx`, `apps/mobile/app/(app)/novo-pedido/index.tsx` (só a linha de aviso e o prefill da visita), `apps/mobile/app/(app)/rota/index.tsx`, `apps/mobile/app/(app)/rota/carteira.tsx`, `apps/mobile/app/(app)/rota/visita/[itemId].tsx`
- `apps/api/src/modules/products/products.service.ts`, `apps/api/src/modules/products/products.routes.ts`
- `apps/api/src/modules/intelligence/app/plan.service.ts`, `apps/api/src/modules/intelligence/app/customers.routes.ts`
- `packages/types/src/intelligence.ts`, `packages/types/src/index.ts` (só a constante do limite)
- Testes em `apps/mobile/src/utils/__tests__/`, `apps/mobile/src/lib/__tests__/`, `apps/api/src/modules/products/__tests__/`, `apps/api/src/modules/intelligence/app/__tests__/`

**Fora do escopo:**
- **Catálogo completo offline para empresa com milhares de produtos.** Exige
  guardar o catálogo em `expo-sqlite` (backlog do projeto). Sem sinal, os
  produtos depois do 500º continuam fora do aparelho; o aviso do passo 3 diz
  isso.
- **Trocar o limite de 500 ou paginar `GET /products` e `GET /customers`.**
- **`rota/semana.tsx:28-35` (cidade da parada) e
  `rota/mensagem/[customerKey].tsx:45-48`.** Com o cliente depois do 500º, a
  semana mostra a parada sem a cidade, e a mensagem usa o nome e o telefone do
  item do plano. Registrado nas notas.
- **`repriceCart` com produto fora da lista** (`types.ts:57-69`). O item mantém
  o preço da UF anterior; registrado nas notas.

## Fluxo de git

- Branch: `advisor/036-busca-offline-e-limite-de-500`, a partir de
  `origin/staging`, com o 030 já mergeado.
- PR direto para `staging`.
- Um commit por passo, em português, ex.:
  `fix(mobile): busca sem sinal procura no que está salvo no aparelho`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 0: pré-checagem

Rode `npm run impact:check -w @addere/api -- --section 036` e guarde a saída
para o PR.

**Verificar**: o comando termina; anote as empresas em `ATENÇÃO`, se houver.

### Passo 1: o React Query sabe da rede e do foco, e as mutations continuam como hoje

1. **`query-client.ts`:** acrescente `mutations: { networkMode: 'always' }` em
   `defaultOptions`. Sem isso, ligar o `onlineManager` faz login, cancelar
   pedido e salvar janelas **pausarem** em silêncio sem sinal e dispararem
   horas depois. Com `'always'`, falham na hora, como hoje.
2. **`syncEngine.ts`, dentro do `startSyncListener` que já existe** (não crie
   outro listener; veja `_layout.tsx:67-68`):
   - no callback do NetInfo, depois de `setNetworkAvailable(available)`, chame
     `onlineManager.setOnline(available)` (de `@tanstack/react-query`). Use o
     mesmo `available`, que trata `null` como online;
   - no `handleAppStateChange`, chame `focusManager.setFocused(nextState === 'active')`
     antes do `if`.
3. Não mude `refetchOnReconnect` nem `refetchOnWindowFocus`; o padrão
   (`true`) é o que se quer.

**Teste em `apps/mobile/src/services/__tests__/syncEngine.test.ts`:** com o
NetInfo mockado, um evento `isConnected: false` deixa
`onlineManager.isOnline()` falso, e `isConnected: null` deixa verdadeiro.

**Verificar**: `cd apps/mobile && npx jest src/services --ci` → passa;
`npm run type-check` → exit 0.

### Passo 2: busca não vai para o cache gravado

1. **Crie `apps/mobile/src/lib/persistPolicy.ts`** com
   `shouldPersistQuery(query: { queryKey: readonly unknown[]; state: { status: string } }): boolean`.
   Ela devolve `false` para chave `['products' | 'customers', 'list', termo]`
   com termo definido e não vazio. Para todo o resto, vale a regra de hoje
   (`status === 'success'`).
2. **Em `_layout.tsx:179`**, use `shouldDehydrateQuery: shouldPersistQuery`.

**Testes em `apps/mobile/src/lib/__tests__/persistPolicy.test.ts`:**
- `['products','list',undefined]` com sucesso → `true`;
- `['products','list','saco']` → `false`;
- `['customers','list','ana']` → `false`;
- `['plan','today']` com sucesso → `true`;
- qualquer chave com `status: 'error'` → `false`.

**Verificar**: `cd apps/mobile && npx jest src/lib --ci` → passa.

### Passo 3: busca sem sinal procura no que está salvo

1. **Crie `apps/mobile/src/utils/localSearch.ts`**, puro, espelhando as regras
   da API (`productSearchWhere` e `customerSearchWhere`):
   - `matchesProductSearch(p, search)`: cada palavra do termo (separada por
     espaço) aparece em `name` ou `protheusCode`, sem diferença de maiúsculas
     (`toLocaleLowerCase('pt-BR')`), **sem** tirar acento. O `ILIKE` do
     Postgres também não tira, e os dois têm de achar a mesma coisa;
   - `matchesCustomerSearch(c, search)`: o mesmo com `name` e `protheusCode`,
     mais os dígitos da palavra contidos em `document`, quando a palavra tem
     dígito;
   - `filterBySearch(list, search, matches)`: sem termo, devolve a lista
     inteira.
2. **Crie a função pura `resolveSearchSource({ term, networkAvailable, error })`**
   no mesmo arquivo. Ela devolve `'full'` sem termo; `'local'` com termo e
   (`networkAvailable === false` ou erro sem `response`, isto é, falha de
   rede); `'server'` no resto.
3. **Em `useCatalog` e `useClientes`:**
   - normalize `term = search?.trim() || undefined`;
   - a lista completa (`[..., 'list', undefined]`) é **sempre** observada com
     `useQuery`, mas com `enabled: !term`. Com termo, ela só lê o cache e não
     dispara pedido;
   - a busca (`[..., 'list', term]`) tem `enabled: !!term && networkAvailable`;
   - **`data` devolvido:**
     - `'full'`: a lista completa;
     - `'server'`: o resultado da busca;
     - `'local'`: `filterBySearch(listaCompleta ?? [], term, …)`.

     Atenção: **não** devolva `query.data` em `'local'`. A busca desligada fica
     em `pending`, e o `keepPreviousData` mostraria o resultado do termo
     anterior;
   - devolva também `isLocalSearch: boolean` e `isTruncated: boolean`, que vale
     `true` quando a lista completa tem `LIST_LIMIT` itens. A constante
     `LIST_LIMIT = 500` vai em `packages/types/src/index.ts`, e os dois
     `DEFAULT_LIMIT` da API passam a importá-la;
   - em `'local'`, `isLoading` é `false`.
4. **Nas telas `clientes/index.tsx`, `produtos/index.tsx` e nos passos 1 e 2 de
   `novo-pedido/index.tsx`**, uma linha de texto acima da lista, no estilo da
   que já existe para `isFromCache`:
   - com `isLocalSearch`: `'Sem conexão: buscando no que está salvo no aparelho.'`;
   - sem termo e com `isTruncated`: `'Mostrando os primeiros 500. Digite para buscar entre todos.'`.

   Use `Text` com cor de `colors` (texto secundário) e espaçamento de
   `spacing`. Nenhuma cor nova, nenhum componente novo.

**Testes em `apps/mobile/src/utils/__tests__/localSearch.test.ts`:**
- os mesmos casos de `apps/api/src/modules/products/__tests__/search.test.ts`
  (ex.: `' adc  saco '` acha "SACO ADC 100L" e não acha "SACO 100L");
  `'08.039.087'` acha o cliente com documento `08039087000199`;
- `'pão'` **não** acha "PAO FRANCES" (paridade com o `ILIKE`);
- a tabela de `resolveSearchSource`: sem termo → `full`; com termo e sem rede →
  `local`; com termo e erro de rede → `local`; com termo e erro 500 com
  `response` → `server`.

**Verificar**: `cd apps/mobile && npx jest src/utils --ci` → passa;
`npm run lint` → exit 0.

### Passo 4 (API): o id do cliente vem junto, e o catálogo busca por código

1. **`packages/types/src/intelligence.ts`:** em `VisitPlanItemDto` e em
   `CustomerSignalListItem`, acrescente `customerId?: string | null`.
   - Tem de ser **opcional**: o plano em cache nos aparelhos não o tem, e os
     testes e fixtures do web não precisam mudar.
2. **`plan.service.ts`:**
   - acrescente `id: true` ao `select` (`:97-105`);
   - acrescente `customerId: customer?.id ?? null` ao lado de `customerName`
     (`:118`).
3. **`intelligence/app/customers.routes.ts`:**
   - acrescente `id` em `PortfolioRow` (`:81`) e no `select` (`:101`);
   - acrescente `customerId: customer.id` ao lado de `customerName` (`:122`).
4. **`GET /products`:**
   - o parâmetro opcional `codes` é uma lista separada por vírgula, aparada,
     sem vazios, com no máximo 100 códigos. Acima de 100, `400` com mensagem
     em português, no padrão de validação da rota;
   - com `codes`, a resposta é `prisma.product.findMany({ where: { companyId, active: true, protheusCode: { in: codes } } })`,
     sem `take` além do próprio limite de 100;
   - sem `codes`, nada muda.

**Testes:**
- `app-routes.test.ts`, no `describe` de `:135`: o item do plano traz
  `customerId` do cliente mockado;
- os itens de `GET /intel/app/customers/signals` e de `GET /intel/app/portfolio`
  (`customers.routes.ts:144` e `:152`; testes em `app-routes-phase2.test.ts`)
  também trazem `customerId`;
- `products/__tests__/`: `codes=A,B` filtra por `protheusCode in [A, B]` e
  `active: true`; 101 códigos → 400; sem `codes` → mesma chamada de hoje.

**Verificar**: `cd apps/api && npx vitest run` → todos passam;
`npm run type-check` → exit 0 nos três apps.

### Passo 5 (app): as telas usam o id do item e buscam o que falta

1. **`rota/visita/[itemId].tsx:122-128`:** `customerId` vem de
   `item.customerId`; sem ele, cai na busca de hoje pela lista. O alerta de
   `:134-137` fica só para quando as duas formas falham.
2. **`rota/index.tsx:213-215` e `rota/carteira.tsx:108-110`:** a ficha usa
   `item.customerId ?? customerIdByKey.get(…)`.
3. **`novo-pedido/index.tsx:627`, prefill da visita:**
   - se `allCustomers` já carregou e não tem o cliente, busque-o com
     `GET /customers/:id`. Use a query `['customers', 'detail', id]` do
     `useCliente`, que já existe em `useClientes.ts:26-35`, chamado no topo do
     componente com `visitParams.customerId ?? ''`;
   - com o detalhe, siga o fluxo de hoje;
   - sem rede e sem o cliente: alerta `'Cliente fora do que está salvo no aparelho'`,
     texto `'Conecte-se para abrir o pedido deste cliente.'`, e `router.back()`.
     Hoje o formulário fica em branco sem explicação.
4. **`novo-pedido/index.tsx:644`, mix:**
   - antes do alerta de `:657-661`, se `missing` não está vazio e há rede,
     busque `GET /products?codes=<missing>`, junte ao catálogo e refaça o
     `cartFromMix` só com esses códigos;
   - o alerta continua para o que faltar depois disso;
   - escreva a junção como função pura em `apps/mobile/src/utils/orderPrefill.ts`
     (`mergeProducts(base, extra)`, sem duplicar por `id`), com teste.

**Testes:**
- `orderPrefill.test.ts`: `mergeProducts` não duplica, e o `cartFromMix` sobre
  o resultado acha o código que faltava;
- o resto é tela e vai no roteiro manual.

**Verificar**: `cd apps/mobile && npx jest src/ --ci` → todos passam;
`npm run type-check` → exit 0.

### Passo 6: roteiro manual num aparelho

Com o build de desenvolvimento apontado para a API local ou de staging:

1. **Busca sem sinal:**
   - abra Clientes uma vez com rede;
   - ponha em modo avião e busque um nome nunca buscado antes;
   - o cliente aparece, com a linha "Sem conexão: buscando no que está salvo
     no aparelho."
2. **Cache:**
   - busque 10 termos diferentes com rede;
   - feche e abra o app em modo avião;
   - a lista completa continua lá, e o tamanho de `rq-offline-cache` não
     cresceu com as buscas. Meça com `AsyncStorage.getItem` num log de
     desenvolvimento, antes e depois, e anote no PR.
3. **Rede volta:**
   - abra a Rota em modo avião e tire o modo avião;
   - com o plano vencido, ele se atualiza sozinho.
4. **Depois do 500º** (numa empresa de staging com mais de 500 clientes, ou
   com o vendedor de teste com carteira grande):
   - abra a visita de um cliente que começa com "Z";
   - "Fazer pedido" abre o formulário com o cliente marcado.

**Verificar**: os quatro resultados, anotados no PR com aparelho e plataforma.

## Plano de testes

- **Novos:**
  - `persistPolicy.test.ts`, `localSearch.test.ts` e o caso do
    `onlineManager` em `syncEngine.test.ts`;
  - os de `customerId` em `app-routes.test.ts`, os de `codes` em
    `products/__tests__/` e o de `mergeProducts`.
- **Existentes:** continuam verdes **sem mudar asserção**, em especial:
  - `products/__tests__/search.test.ts`;
  - `app-routes.test.ts`, pois o campo novo é acréscimo e `toEqual` com objeto
    exato pode quebrar: veja a PARADA;
  - `orderPrefill.test.ts`.
- **Verificação:** `cd apps/api && npx vitest run` e
  `cd apps/mobile && npx jest src/ --ci` → todos passam.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` e `cd apps/mobile && npx jest src/ --ci` saem com 0, com os testes novos
- [ ] `grep -rn "onlineManager.setOnline\|focusManager.setFocused" apps/mobile/src/services/syncEngine.ts` retorna 2 linhas
- [ ] `grep -rn "NetInfo.addEventListener" apps/mobile/src apps/mobile/app` retorna só a linha de `syncEngine.ts`
- [ ] `grep -n "networkMode: 'always'" apps/mobile/src/lib/query-client.ts` retorna 1 linha
- [ ] Saída do `impact:check --section 036` e roteiro manual do passo 6 anotados no PR
- [ ] Linha do 036 atualizada em `plans/README.md`

## Condições de PARADA

- O 030 ainda não está na base: este plano mexe na mesma função.
- Algum teste existente da API quebra por acréscimo de campo (`toEqual` com
  objeto exato) **fora** de `app-routes.test.ts`. PARE e reporte quais: o
  campo opcional pode estar sendo lido por algo que este plano não viu.
- O `@tanstack/react-query` instalado não expõe `onlineManager.setOnline` ou
  `focusManager.setFocused`. Reporte a versão (`apps/mobile/package.json`,
  hoje `^5.51.1`); não atualize a biblioteca.
- A medição do passo 6.2 mostrar `rq-offline-cache` acima de 2 MB **só com a
  lista completa**. O passo resolve as buscas, mas o tamanho da lista em si
  pede o `expo-sqlite`, que é outro plano.
- A pré-checagem mostrar empresa com mais de 5.000 produtos ativos. O passo 5
  funciona, mas a busca local cobre só 10% do catálogo: reporte antes de
  publicar, para o operador avisar a empresa.

## Notas de manutenção

- **Um listener de rede só.** O NetInfo e o AppState do app vivem no
  `startSyncListener`. Quem precisar saber da rede lê `networkAvailable` ou
  `onlineManager`; não crie outro `NetInfo.addEventListener`.
- **Paridade da busca.** `localSearch.ts` espelha
  `productSearchWhere`/`customerSearchWhere`. Mudou a regra na API (ex.:
  passar a ignorar acento com `unaccent`), mude nos dois e nos dois testes.
- **Desdobramentos de fora:**
  - catálogo e carteira completos no aparelho via `expo-sqlite`, com sync
    incremental (resolve o limite offline de vez);
  - `customerId` também em `rota/semana.tsx` e em
    `rota/mensagem/[customerKey].tsx`;
  - `repriceCart` buscar por código o produto que não está na lista;
  - a cidade no `VisitPlanItemDto` (hoje a semana a tira da lista em cache).
- **Atenção na revisão:**
  - `mutations.networkMode: 'always'` é o que mantém o login e as ações de
    pedido falhando na hora sem sinal;
  - sem isso, elas ficam presas em "carregando" e disparam sozinhas quando a
    rede volta.
