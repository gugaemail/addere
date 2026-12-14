# Plano 029: Sync de produtos e clientes não perde alteração: manual completo, filial única e INTERV ancorado no último sync bom

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/sync/ 'apps/web/src/app/(admin)/empresas/[id]/tabs/ProtheusTab.tsx' apps/api/scripts/tenant-impact-check.ts`
>
> Diferenças esperadas, que não são deriva:
> - o plano 027 mexeu em `paginated-fetch.ts`, `products.sync.ts`,
>   `customers.sync.ts` e `references.sync.ts` (o `if (truncated)` depois do
>   `fetchPaginated`);
> - o plano 025 mexeu em `orders.sync.ts`;
> - o plano 019 criou o `tenant-impact-check.ts`.
>
> Nesses arquivos, confira só que os trechos citados aqui continuam iguais.
> Qualquer outra diferença é condição de PARADA.

## Status

- **Prioridade**: P1
- **Esforço**: M
- **Risco**: MED. Pode trocar a filial de estoque e preço de quem tem mais de uma filial com código
- **Depende de**: 027 (mexe nos mesmos arquivos e no mesmo log), 019 (pré-checagem)
- **Categoria**: bug
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não. Muda só a API e um texto do painel
- **Migration**: não

## Por que isso importa

O sync REST de produtos e clientes é a base do app: catálogo, preço, estoque e
carteira. Hoje ele perde alteração de quatro formas.

1. **"Sincronizar Clientes" no painel não é carga completa.**
   - O de produtos é (`{ full: true }`). O de clientes usa o INTERV da agenda.
   - Com INTERV 30, por exemplo, o botão só traz o que mudou nos últimos 30
     minutos. O ADMIN acha que ressincronizou tudo, e não ressincronizou.
2. **A filial do Protheus é escolhida de dois jeitos.**
   - O cabeçalho `tenantId` usa a filial ativa **com código** mais antiga.
   - O sync de produtos pega **qualquer** filial ativa (`take: 1` sem
     `orderBy`), e o Postgres não garante ordem.
   - Quem tem mais de uma filial pode receber estoque e tabela de preço de uma
     filial com o cabeçalho de outra. Se a escolhida não tem código, o sync
     falha com "Filial sem código Protheus configurado", embora o painel diga
     que está tudo certo.
3. **O INTERV do auto-sync é fixo.**
   - Ele traz "o que mudou nos últimos N minutos", contados a partir de cada
     execução.
   - Qualquer buraco entre execuções perde alteração para sempre: um deploy,
     uma execução que falhou, uma que demorou, ou um INTERV menor que o
     intervalo.
4. **O auto-sync não sobrevive ao deploy.**
   - O `setInterval` recomeça do zero a cada boot, e a primeira execução só
     acontece depois de um intervalo inteiro.
   - Com agenda de 6 horas e deploys mais frequentes que isso, o auto-sync
     simplesmente não roda.

## Estado atual

- **Rotas:** `apps/api/src/modules/sync/sync.routes.ts`.
  - `:53-76`: `syncEndpoints`.
    - Produtos: `:60-64`, `run: (companyId) => syncProducts(companyId, 'syncProducts', { full: true })`.
    - Recarga: `:67-72`, `'reloadProducts'` com `{ prune: true }`.
    - **Clientes: `:73`, `{ path: '/customers', label: 'clientes', run: syncCustomers }`.**
      Chama `syncCustomers(companyId)` e usa o INTERV da agenda.
  - `:200-204`: a rota de diagnóstico `test-products` inclui
    `branches: { where: { active: true }, take: 1 }`, também sem `orderBy`. A
    `:262` usa `company.branches?.[0]?.idProtheus ?? ''`.
- **Clientes:** `apps/api/src/modules/sync/customers.sync.ts`.
  - `:58`: `syncCustomers(companyId: string, operationLabel = 'syncCustomers')`,
    sem `opts`.
  - `:64-65`: `schedule = company.syncSchedule ?? DEFAULT_SYNC_SCHEDULE` e
    `INTERV = schedule.customers.interv ?? 0`.
  - `:126-134`: log de sucesso sem `metadata`.
- **Produtos:** `apps/api/src/modules/sync/products.sync.ts`.
  - `:157-161`: `syncProducts(companyId, operationLabel = 'syncProducts', opts: { full?; prune? })`.
  - `:162-165`: `include: { branches: { where: { active: true }, take: 1 } }`.
  - `:170-171`: "Nenhuma filial ativa encontrada" e "Filial sem código Protheus
    configurado".
  - `:176`: `INTERV = opts.full || opts.prune ? 0 : (schedule.products.interv ?? 0)`.
  - `:261-270`: log de sucesso, com `metadata` só quando há `deactivated`.
- **Cabeçalho:** `apps/api/src/modules/sync/protheus.client.ts:233-258`.
  - `resolveTenantId` primeiro respeita `syncConfig.tenantId`.
  - Senão, busca `branches: { where: { active: true, idProtheus: { not: null } }, orderBy: { createdAt: 'asc' }, take: 1 }`
    (`:246-251`).
- **Agendador:** `apps/api/src/modules/sync/scheduler.ts` (92 linhas).
  - `:19-27`: `runSafe(key, fn)`. Ignora disparo sobreposto e, em erro, só faz
    `console.error`.
  - `:29-59`: `applySchedule(companyId, schedule)`.
    - É um `setInterval` puro por entidade, que chama
      `syncProducts(companyId, 'autoSyncProducts')` e
      `syncCustomers(companyId, 'autoSyncCustomers')`.
    - A primeira execução só acontece depois de `scheduleMin` minutos.
  - `:69-92`: `initSchedulers()`, chamado no `onReady` (`apps/api/src/app.ts:135-143`).
  - `applySchedule` também é chamado ao salvar a agenda no painel
    (`companies/companies.routes.ts:296-310`) e ao reativar a empresa
    (`companies/companies.service.ts:108-110`).
- **Os nomes de operação no `ProtheusLog`** são a âncora do INTERV:
  - produtos: `autoSyncProducts`, `syncProducts` e `reloadProducts`;
  - clientes: `autoSyncCustomers` e `syncCustomers`.

  O `ProtheusLog` tem `@@index([companyId, operation, success])`
  (`packages/db/prisma/schema.prisma:558-576`). O plano 031 mantém esse log por
  90 dias.
- **Agenda:** `packages/types/src/index.ts:398-412`.
  - `interv` é o INTERV enviado: 0 = todos, N = alterados nos últimos N min.
  - `scheduleMin` vai de 0 a 10080 (`companies.schema.ts:120-124`).
  - `getSyncSchedule` (`companies.service.ts:174-184`) completa com os
    defaults.
- **Painel:** `apps/web/src/app/(admin)/empresas/[id]/tabs/ProtheusTab.tsx`.
  - `:144`: dica do INTERV. Para produtos, "Só no auto-sync · 0 = busca
    todos"; para clientes, "0 = busca todos".
  - `:365-366`: texto do card de clientes, "Importa via apiCliente e atualiza a
    base."
  - `:113`: `hasActiveBranch` já usa "ativa **e** com código". O painel e a
    nova regra concordam.
- **Testes de referência:**
  - `sync/__tests__/products.sync.test.ts`: mock de `fetchPaginated` que guarda
    `sentBody`, e `companyWithInterv(interv)`;
  - `sync/__tests__/customers.sync.test.ts`: mock sem `sentBody`;
  - `sync/__tests__/sync-reload-route.test.ts`: molde de rota com `buildApp`,
    `app.jwt.sign` e mock de `../products.sync`.
  - Não existe teste do agendador.

## Impacto nos clientes

- **Quem é afetado:**
  1. **Empresas com mais de uma filial ativa com código Protheus:** o sync de
     produtos passa a usar sempre a mais antiga com código, a mesma do
     cabeçalho. Se hoje o Postgres devolvia outra, **o estoque (`B2_FILIAL`) e
     a tabela de preço (`DA1_FILIAL`) mudam** no próximo sync.
  2. **Empresas cuja primeira filial devolvida não tem código:** o sync de
     produtos, que hoje falha, passa a funcionar.
  3. **Empresas com `customers.interv > 0`:** o "Sincronizar Clientes" do painel
     vira carga completa. Demora mais e corrige o que o incremental perdeu.
  4. **Empresas com auto-sync ligado:**
     - com `interv > 0`, o INTERV de cada execução passa a ser o maior entre o
       configurado e o tempo desde o último sync bom mais 5 minutos. Sem sync
       bom há mais de 24h, a execução vira carga completa;
     - com `interv = 0`, nada muda: carga completa, como hoje;
     - depois de um deploy, a primeira execução respeita o horário que já
       estava previsto, em vez de esperar um intervalo inteiro de novo. Quem
       hoje não rodava por causa de deploys frequentes passa a rodar na
       frequência configurada.
  - **Empresas sem auto-sync e com uma filial só:** só sentem o item 3.
- **App antigo e fila:** não se aplica. O app lê o que a API grava, e nada no
  contrato muda.
- **Pré-checagem (antes de publicar):** rode no Shell do Render
  `npm run impact:check -w @addere/api -- --section 029` e cole a saída no PR.
  - **`ATENÇÃO` por mais de uma filial ativa com código:** antes de publicar,
    confirme com o cliente que a filial **mais antiga com código** (a primeira
    da lista impressa) é a de onde o vendedor deve ver estoque e preço. É a
    mesma que já vai no cabeçalho de todas as chamadas.
    - Se o cliente disser que é outra, é condição de PARADA.
  - **`ATENÇÃO` por filial mais antiga sem código:** é informativo. A filial
    sem código é pulada, e a regra usa a próxima com código.
  - **`tenantId` próprio com filial diferente da escolhida (passo 0):** é
    condição de PARADA.
- **Ordem de publicação:**
  1. API (Render);
  2. painel (Vercel), que só muda o texto e pode ir junto;
  3. nas empresas com `ATENÇÃO` de filial, rodar "Sincronizar Produtos" logo
     depois do deploy, fora do horário comercial, e conferir o estoque de dois
     ou três produtos com o cliente.
- **Como reverter:** reverter os commits do plano. Se a filial de alguma empresa
  mudou, rode "Sincronizar Produtos" depois do revert. O estoque e o preço
  voltam a vir da filial anterior.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes do sync | `cd apps/api && npx vitest run src/modules/sync` | todos passam |
| Todos da API | `cd apps/api && npx vitest run` | todos passam |
| Testes do painel | `cd apps/web && npx vitest run` | todos passam (base: 311) |
| Build | `npm run build:api` e `npm run build:web` (o do web exige `apps/web/.env.local`, copiado de `.env.local.example`) | exit 0 |

## Escopo

**Dentro do escopo:**
- `apps/api/scripts/tenant-impact-check.ts`: só a função da seção `029` (passo 0)
- `apps/api/src/modules/sync/protheus-branch.ts` (criar)
- `apps/api/src/modules/sync/interv.ts` (criar)
- `apps/api/src/modules/sync/products.sync.ts`
- `apps/api/src/modules/sync/customers.sync.ts`
- `apps/api/src/modules/sync/sync.routes.ts`: a linha de `/customers` e o `include` da `test-products`
- `apps/api/src/modules/sync/protheus.client.ts`: só o `select` de `resolveTenantId`
- `apps/api/src/modules/sync/scheduler.ts`
- `apps/web/src/app/(admin)/empresas/[id]/tabs/ProtheusTab.tsx`: só os dois textos
- Testes:
  - `apps/api/src/modules/sync/__tests__/interv.test.ts` (criar)
  - `apps/api/src/modules/sync/__tests__/scheduler.test.ts` (criar)
  - `apps/api/src/modules/sync/__tests__/sync-customers-route.test.ts` (criar)
  - `apps/api/src/modules/sync/__tests__/products.sync.test.ts`
  - `apps/api/src/modules/sync/__tests__/customers.sync.test.ts`

**Fora do escopo** (NÃO toque):
- O formato de `syncSchedule` e o `updateSyncScheduleSchema`: nenhuma chave nova.
- Escolha de filial configurável por empresa: se for preciso, é outro plano (ver
  PARADA).
- O sync dos contratos SQL e as filiais do `{{FILIAL}}`: são outra regra, a da
  Inteligência.
- Sentry no `runSafe`: a falha já fica no `ProtheusLog` (aba Logs). Mandar ao
  Sentry a cada N minutos com o Protheus fora do ar gastaria cota sem
  informação nova.
- O teto de páginas e o `if (truncated)`: são do 027.

## Fluxo de git

- Branch: `advisor/029-sync-do-nucleo-completo`, a partir de `origin/staging`
  (com o 027 já integrado).
- Commits, nesta ordem:
  1. `chore(ops): pré-checagem 029 mostra o tenantId e a filial que o sync vai usar`
  2. `fix(sync): uma regra só para a filial do Protheus`
  3. `fix(sync): Sincronizar Clientes do painel é carga completa`
  4. `fix(sync): auto-sync ancora o INTERV no último sync bom e sobrevive ao deploy`
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 0: a pré-checagem mostra a filial que o sync vai usar

Em `apps/api/scripts/tenant-impact-check.ts`, na função da seção `029`,
acrescente:

1. **Se `syncConfig.tenantId` for string:**
   - imprima `tenantId próprio: <valor>`. É o par "empresa,filial", de
     códigos, e não é segredo;
   - imprima `filial do tenantId: <parte depois da vírgula, sem espaços>`.
2. **"filial que o sync de produtos vai usar":** o `idProtheus` da primeira
   filial da lista ativa com código, ordenada por `createdAt`. É a lista que a
   seção já imprime.
3. **`ATENÇÃO`** quando o item 1 existir, tiver vírgula, e a filial dele for
   diferente do item 2.

**Verificar**: `npm run type-check` → exit 0.

### Passo 1: uma regra só para a filial

1. **Crie `apps/api/src/modules/sync/protheus-branch.ts`:**

   ```ts
   import type { Prisma } from '@prisma/client'

   /**
    * A filial do Protheus da empresa: a ativa com código mais antiga. É a mesma
    * do cabeçalho tenantId, do estoque e da tabela de preço do sync de produtos
    * e da rota de diagnóstico — antes cada um escolhia de um jeito (plano 029).
    */
   export const PROTHEUS_BRANCH_QUERY = {
     where: { active: true, idProtheus: { not: null } },
     orderBy: { createdAt: 'asc' },
     take: 1,
   } satisfies Prisma.BranchFindManyArgs
   ```

   Se o `satisfies` não compilar com a versão do Prisma, troque por
   `as const` e confira o tipo nos três usos.

2. **`products.sync.ts:162-165`:** `include: { branches: PROTHEUS_BRANCH_QUERY }`.
   As duas mensagens de `:170-171` viram uma:
   `if (!branch?.idProtheus) throw unprocessable('Nenhuma filial ativa com código Protheus (aba Filiais)')`.
   É o mesmo texto do aviso do painel.

3. **`sync.routes.ts:203`:** `include: { branches: PROTHEUS_BRANCH_QUERY }`.

4. **`protheus.client.ts:246-251`:**
   `branches: { ...PROTHEUS_BRANCH_QUERY, select: { idProtheus: true } }`. O
   comportamento não muda, porque a regra é a mesma que já estava lá.

5. **Teste em `products.sync.test.ts`:** `prismaMock.company.findUniqueOrThrow`
   é chamado com `include: { branches: PROTHEUS_BRANCH_QUERY }`. E, com
   `branches: []`, o sync rejeita com `filial ativa com código`.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync` → todos passam.

### Passo 2: "Sincronizar Clientes" é carga completa

1. **`customers.sync.ts:58`:** a assinatura vira
   `syncCustomers(companyId: string, operationLabel = 'syncCustomers', opts: { full?: boolean; interv?: number } = {})`.
   O `interv` é usado no passo 4.
   - `:65`: `const INTERV = opts.full ? 0 : (opts.interv ?? schedule.customers?.interv ?? 0)`.
   - O `?.` protege `syncSchedule` antigo sem a chave `customers`.

2. **`sync.routes.ts:73`:**

   ```ts
   // Manual é sempre a carga completa, como a de produtos (plano 029)
   { path: '/customers', label: 'clientes', run: (companyId) => syncCustomers(companyId, 'syncCustomers', { full: true }) },
   ```

3. **Painel, `ProtheusTab.tsx`:**
   - `:144`: a dica do INTERV fica igual para as duas entidades,
     `'Só no auto-sync · 0 = busca todos'`. O ternário sai.
   - `:365-366`: o texto do card de clientes vira "Importa todos os clientes via
     `apiCliente` (carga completa, ignora o INTERV)." Mantenha o `<code>` como
     está.

4. **Testes:**
   - em `customers.sync.test.ts`, o mock de `fetchPaginated` passa a guardar
     `bodyExtra` (copie o `sentBody` de `products.sync.test.ts`). Casos:
     - agenda com `customers.interv: 30` mais `{ full: true }` → `INTERV: 0`;
     - a mesma agenda sem opts → `INTERV: 30`;
     - `{ interv: 47 }` → `INTERV: 47`;
   - crie `sync-customers-route.test.ts` no molde de `sync-reload-route.test.ts`
     (mock de `../customers.sync`). `POST /sync/customers` como ADMIN da empresa
     → 200, e `syncCustomers` chamado com
     `(COMPANY_A, 'syncCustomers', { full: true })`.

**Verificar**:
- `cd apps/api && npx vitest run src/modules/sync` → todos passam;
- `cd apps/web && npx vitest run` → todos passam.

### Passo 3: as regras do INTERV ancorado, como funções testáveis

Crie `apps/api/src/modules/sync/interv.ts`:

```ts
export type SyncEntity = 'products' | 'customers'

/** Operações do ProtheusLog que contam como sync bom de cada entidade */
export const SYNC_OPERATIONS: Record<SyncEntity, string[]> = {
  products: ['autoSyncProducts', 'syncProducts', 'reloadProducts'],
  customers: ['autoSyncCustomers', 'syncCustomers'],
}

export const INTERV_MARGIN_MIN = 5
export const FULL_AFTER_MIN = 24 * 60
```

Funções exportadas:

1. **`anchoredInterv(configured: number, lastOkStart: Date | null, now: Date): number`**, pura.
   - `configured === 0` → `0`. A empresa escolheu "busca todos".
   - `lastOkStart === null` → `0`.
   - `gap = Math.ceil((now - lastOkStart) / 60_000) + INTERV_MARGIN_MIN`.
   - `gap > FULL_AFTER_MIN` → `0`.
   - Senão, `Math.max(configured, gap)`.
2. **`lastOkSyncStart(companyId: string, entity: SyncEntity, now: Date, lookbackMin: number): Promise<Date | null>`.**
   - Faz `prisma.protheusLog.findMany`:
     - `where: { companyId, operation: { in: SYNC_OPERATIONS[entity] }, success: true, createdAt: { gte: now - lookbackMin } }`;
     - `orderBy: { createdAt: 'desc' }`, `take: 20`;
     - `select: { createdAt: true, durationMs: true, metadata: true }`.
   - Escolhe o primeiro cujo `metadata?.complete !== false`. Execução com erro
     de gravação não serve de âncora, porque os registros que falharam não
     voltariam.
   - Devolve `createdAt - (durationMs ?? 0)`, que é o **início** da execução.
3. **`firstRunDelayMs(scheduleMin: number, lastOkStart: Date | null, now: Date, floorMs: number): number`**, pura.
   - Sem `lastOkStart`, devolve `floorMs`.
   - Senão, devolve `Math.min(Math.max(scheduleMin * 60_000 - (now - lastOkStart), floorMs), scheduleMin * 60_000)`.

Crie `apps/api/src/modules/sync/__tests__/interv.test.ts`:

- **`anchoredInterv`:**
  - configurado 0 → 0;
  - sem âncora → 0;
  - configurado 15 e último bom há 8 min → 15;
  - configurado 15 e último bom há 60 min → 65;
  - último bom há 25h → 0.
- **`lastOkSyncStart`** (com `prismaMock`):
  - pula o log com `metadata: { complete: false }`;
  - devolve `createdAt - durationMs` do seguinte;
  - sem logs → `null`;
  - confere o `where` (operações e `success: true`).
- **`firstRunDelayMs`** (`scheduleMin` 360, piso 60 s):
  - último bom há 1h → 5h;
  - há 7h → 60 s;
  - sem âncora → 60 s.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync/__tests__/interv.test.ts`
→ todos passam.

### Passo 4: o sync aceita o INTERV de fora e diz se terminou inteiro

1. **`products.sync.ts`:**
   - `opts` ganha `interv?: number`;
   - `:176` vira `INTERV = opts.full || opts.prune ? 0 : (opts.interv ?? schedule.products?.interv ?? 0)`;
   - o log de sucesso (`:261-270`) passa a gravar sempre
     `metadata: { interv: INTERV, complete: errors.length === 0, ...(deactivated !== undefined ? { deactivated } : {}) }`.
2. **`customers.sync.ts`:** o log de sucesso (`:126-134`) ganha
   `metadata: { interv: INTERV, complete: errors.length === 0 }`.
3. **Testes:** em `products.sync.test.ts`, `{ interv: 47 }` com a agenda em 10
   manda `INTERV: 47`. Os testes existentes continuam verdes.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync` → todos passam.

### Passo 5: o agendador ancora o INTERV e retoma a agenda depois do deploy

Em `scheduler.ts`:

1. **Cada disparo** (o corpo do `setInterval`) passa a calcular o INTERV antes
   de chamar o sync. Para produtos:

   ```ts
   runSafe(`products/${companyId}`, async () => {
     const now = new Date()
     const last = await lastOkSyncStart(companyId, 'products', now, FULL_AFTER_MIN)
     const interv = anchoredInterv(schedule.products.interv, last, now)
     return syncProducts(companyId, 'autoSyncProducts', { interv })
   })
   ```

   Clientes é igual, com `'customers'` e
   `syncCustomers(companyId, 'autoSyncCustomers', { interv })`. Extraia uma
   função `runEntity(companyId, entity, schedule)` para não duplicar.

2. **`applySchedule`** ganha um terceiro parâmetro opcional,
   `opts: { firstDelayMs?: Partial<Record<SyncEntity, number>> } = {}`.
   - Quando há `firstDelayMs[entity]`, a entidade começa com um `setTimeout`
     desse atraso. Ele roda `runEntity` uma vez e então liga o `setInterval` de
     sempre.
   - Guarde o `setTimeout` na entrada do `timers`
     (`productsKickoff`/`customersKickoff`).
   - `applySchedule` e `clearSchedule` limpam o `setTimeout` com
     `clearTimeout`, além do `clearInterval`.
   - Sem `opts`, o comportamento é o de hoje: só `setInterval`. Assim ficam o
     salvar da agenda no painel e a reativação da empresa.

3. **`initSchedulers`:**
   - para cada empresa com agenda e cada entidade ligada, calcule
     `firstRunDelayMs(scheduleMin, await lastOkSyncStart(id, entity, now, Math.max(scheduleMin, FULL_AFTER_MIN)), now, 60_000 + i * 15_000)`,
     onde `i` é o índice da empresa na lista;
   - passe o resultado em `applySchedule(id, schedule, { firstDelayMs })`.
   - Um erro ao ler o log de uma empresa não pode derrubar as outras. Envolva o
     cálculo em `try` e, em erro, use o piso.

4. **Crie `scheduler.test.ts`:**
   - setup: `vi.useFakeTimers()`; `vi.mock('../products.sync')`,
     `vi.mock('../customers.sync')` e o mock do `@addere/db`;
   - **retoma a agenda:** empresa com produtos `{ auto: true, scheduleMin: 60, interv: 15 }`
     e último bom há 50 min → `syncProducts` **não** roda antes de 10 min, roda
     uma vez em 10 min com `{ interv: 55 }`, e de novo 60 min depois;
   - **sem âncora:** o primeiro disparo é em 60 s, com `{ interv: 0 }`;
   - **`interv` 0 configurado:** sempre `{ interv: 0 }`;
   - **`clearSchedule` antes do primeiro disparo:** nada roda;
   - **`applySchedule` sem opts** (o salvar do painel): o primeiro disparo é só
     depois de `scheduleMin`.

   Ao calcular os minutos esperados com relógio falso, fixe `vi.setSystemTime`
   e monte `createdAt`/`durationMs` dos logs a partir dele.

**Verificar**:
- `cd apps/api && npx vitest run src/modules/sync/__tests__/scheduler.test.ts`
  → todos passam;
- `cd apps/api && npx vitest run` → todos passam. Os testes que sobem o
  `buildApp` chamam `initSchedulers` com `company.findMany` → `[]` e não podem
  mudar.

### Passo 6: verificação completa

**Verificar**:
- `npm run type-check` e `npm run lint` → exit 0
- `cd apps/api && npx vitest run` e `cd apps/web && npx vitest run` → todos passam
- `npm run build:api` e `npm run build:web` → exit 0
- `grep -rn "take: 1" apps/api/src/modules/sync/*.ts` → nenhuma linha com
  `branches` (só o `PROTHEUS_BRANCH_QUERY`)

## Plano de testes

- **Filial:** o `include` usa a regra única, e a empresa sem filial com código
  recebe a mensagem nova.
- **Clientes:** o manual manda `INTERV: 0`; o auto usa o INTERV recebido; a rota
  passa `{ full: true }`.
- **INTERV:** as funções puras e a âncora no log.
- **Agendador:** retoma depois do boot, não roda antes da hora, respeita
  `interv` 0 e limpa o `setTimeout`.
- **Manual, em staging, depois do deploy:**
  - com auto-sync de produtos ligado (`scheduleMin` 5, `interv` 5), conferir na
    aba Logs duas execuções `autoSyncProducts` seguidas e o `metadata.interv`
    de cada uma;
  - fazer um redeploy e conferir que a próxima execução acontece no horário
    previsto, sem esperar 5 minutos inteiros a partir do boot.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` e `cd apps/web && npx vitest run` saem com 0
- [ ] `grep -n "run: syncCustomers" apps/api/src/modules/sync/sync.routes.ts` não acha nada
- [ ] `grep -rn "PROTHEUS_BRANCH_QUERY" apps/api/src/modules/sync` acha `products.sync.ts`, `sync.routes.ts` e `protheus.client.ts`
- [ ] A saída da seção `029` está colada no PR, com a confirmação do cliente para cada `ATENÇÃO` de filial
- [ ] `git status` mostra só os arquivos do escopo
- [ ] Linha do 029 atualizada em `plans/README.md`

## Condições de PARADA

- **Filial errada:** para uma empresa com mais de uma filial ativa com código,
  o cliente diz que a filial certa de estoque e preço **não** é a mais antiga
  com código. A regra única não serve para ela: reporte a empresa (id curto).
  A solução é uma filial configurável, que é outro plano.
- **`tenantId` divergente:** o passo 0 mostra uma empresa cujo `tenantId`
  próprio aponta para uma filial diferente da que a regra escolhe.
- **Log incompatível:** o `ProtheusLog` de produção não tem nenhum `success:
  true` com as operações de `SYNC_OPERATIONS` nas últimas 24h para uma empresa
  com auto-sync ligado e funcionando. Indica um nome de operação diferente do
  esperado, e a âncora nunca acharia o último sync bom.
- **INTERV recusado:** depois do deploy, a aba Logs de alguma empresa mostra
  erro do Protheus no auto-sync que cite o INTERV ou "parâmetro inválido".
  Pode indicar um endpoint que limita o INTERV (por exemplo, ao mesmo dia).
  Reverta o commit 4 e reporte.

## Notas de manutenção

- **O INTERV configurado virou piso, não valor fixo.** Configurar `interv` igual
  ao `scheduleMin` continua sendo o certo. A âncora só cobre os buracos.
- **A âncora é o início da execução boa** (`createdAt - durationMs`), com 5
  minutos de margem para relógio diferente entre o Render e o Protheus.
- **Execução com erro de gravação** grava `metadata.complete: false` e não
  serve de âncora. A seguinte relê o período.
- **Falha por carga cortada** (plano 027) grava `success: false`, e depois de
  24h sem sucesso a execução vira carga completa. Se uma empresa ficar presa
  nisso, o problema é o tamanho, não o INTERV.
- **Instâncias:** o agendador vive em memória, numa instância. Se um dia a API
  rodar em mais de uma instância no Render, o auto-sync roda em dobro. O
  `runSafe` só protege dentro do processo.
