# Plano 031: Nada fica guardado além do prazo — logs do Protheus, execuções de job e dados de visita de toda empresa, com a Inteligência ligada ou não

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/intelligence/jobs/ apps/api/src/app.ts apps/api/src/modules/companies/companies.service.ts apps/api/src/modules/intelligence/admin/health.service.ts apps/api/src/modules/billing/llm-model.service.ts docs/intelligence/README.md packages/db/prisma/schema.prisma`
> Se `purge.ts`, `scheduler.ts` ou o bloco `onReady` do `app.ts` mudaram,
> compare com "Estado atual"; se não bater, é condição de PARADA. O plano 019
> cria `apps/api/src/modules/ops/` — se a pasta já existir, use-a; se não
> existir, crie.

## Status

- **Prioridade**: P2
- **Esforço**: S
- **Risco**: LOW — só apaga dado vencido; o maior risco é a primeira execução
  apagar meses de histórico de uma vez (por isso os lotes)
- **Depende de**: nenhum (o 019 é recomendado antes, para a pré-checagem)
- **Categoria**: perf
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

Duas tabelas crescem para sempre:

- **`protheus_logs`:** recebe uma linha a cada sync agendado de cada empresa. No
  envio de pedido com falha, também guarda a **resposta crua do ERP**, que pode
  ter dado de cliente.
- **`intel_job_runs`:** uma linha a cada job de cada empresa.

Além disso, o expurgo que já existe (o `PURGE` da Inteligência) só roda para
empresa **ativa e com a Inteligência ligada**. Desligou a Inteligência ou
desativou a empresa, e o GPS e o texto livre das visitas ficam guardados para
sempre. Isso contradiz a regra publicada de "GPS zerado em 90 dias"
(`docs/intelligence/README.md:247`).

Este plano cria um expurgo global, diário e independente da Inteligência.

## Estado atual

- `apps/api/src/modules/intelligence/jobs/purge.ts:19-67` é o expurgo de hoje.
  Ele roda por empresa e cobre cache e registro de chamadas do LLM, mensagens,
  comentários de feedback, notas, motivo de não-venda e GPS das visitas:

  ```ts
  // purge.ts:5-7
  const GPS_RETENTION_DAYS = 90 // D4: GPS zerado após 90 dias
  const LLM_CALLS_RETENTION_DAYS = 90 // registro de chamadas do agente (plano 012)
  const DAY_MS = 24 * 60 * 60 * 1000
  // purge.ts:19-25
  export async function purgeCompany(
    companyId: string,
    config: IntelligenceConfig,
    now: Date = new Date()
  ): Promise<PurgeResult> {
    const retentionCutoff = new Date(now.getTime() - config.retentionDays * DAY_MS)
    const gpsCutoff = new Date(now.getTime() - GPS_RETENTION_DAYS * DAY_MS)
  ```

  **Não** toca `ProtheusLog` nem `IntelJobRun`.
- Quem chama o `purgeCompany`:
  - o `nightly.ts:120`, dentro do NIGHTLY;
  - o handler do job `PURGE` em `jobs/register.ts:21-27`, que lê o
    `intelligenceConfig` da empresa e usa
    `mergeIntelligenceConfig(company?.intelligenceConfig)`;
  - só o ticker da Inteligência dispara esses dois, e ele lista apenas as empresas
    ligadas:

  ```ts
  // apps/api/src/modules/intelligence/jobs/scheduler.ts:108-114
  function listEnabledCompanies() {
    return prisma.company.findMany({
      where: { active: true, intelligenceEnabled: true },
      // accessBlockedAt (plano 017): empresa bloqueada só roda o PURGE
      select: { id: true, intelligenceConfig: true, accessBlockedAt: true },
    })
  }
  ```

- O `mergeIntelligenceConfig` mora em
  `apps/api/src/modules/intelligence/admin/config.routes.ts:30-33`. O
  `retentionDays` padrão é 365 (`packages/types/src/intelligence.ts:232`).
- O `ProtheusLog` (`packages/db/prisma/schema.prisma:558-576`) tem
  `@@index([companyId, createdAt])`. Ele é escrito em
  `apps/api/src/modules/sync/protheus-logger.ts` a cada sync, e
  `apps/api/src/modules/sync/orders.sync.ts:107` grava
  `metadata: { orderId, protheusResponse: e.response?.data ?? null }`.
- Quem **lê** `ProtheusLog`: só `listProtheusLogs` em
  `apps/api/src/modules/companies/companies.service.ts:537-570`, paginado e com
  filtro opcional `from`/`to`. É a aba Logs da empresa no painel
  (`apps/web/src/app/(admin)/empresas/[id]/tabs/LogsTab.tsx`). Nada promete
  histórico maior que 90 dias.
- O `IntelJobRun` (`schema.prisma:788-803`) tem
  `@@index([companyId, job, startedAt])` e status `RUNNING | OK | ERROR`. Quem lê:
  - `admin/health.service.ts:199-203`: 7 dias;
  - `admin/jobs.routes.ts:49`: as 30 mais recentes;
  - `scheduler.ts:76-83` (`lastRunStartedAt`): a **mais recente por job**. Se
    ela for apagada, o NIGHTLY é considerado "nunca rodou" e dispara;
  - `app/plan.service.ts:22` e `agent/plan-summary.job.ts:53`: o último sync;
  - `billing/llm-model.service.ts:56` e `:111`: os últimos testes de modelo
    (`EVAL`), com aprovação válida por `APPROVAL_VALID_DAYS`;
  - `eval/eval.job.ts:24`: por id.
- **Regra a respeitar:** nunca apague a execução mais recente de cada
  `(companyId, job)`, nem uma com `status: 'RUNNING'`.
- Molde de ticker sempre ligado, sem flag (hourly, catch-up no boot):

  ```ts
  // apps/api/src/modules/billing/jobs/apply-due-terms.ts:76-88
  const TICK_MS = 60 * 60 * 1000
  let ticker: ReturnType<typeof setInterval> | null = null

  /** No molde do initIntelScheduler: desligado em test, passada no boot (catch-up) e de hora em hora */
  export function initApplyDueTermsTicker(): void {
    if (env.NODE_ENV === 'test' || ticker) return
    const run = () =>
      void tickApplyDueTerms().catch((err) => captureError(err, { module: 'apply-due-terms' }))
    run()
    ticker = setInterval(run, TICK_MS)
    ticker.unref()
    console.log('[apply-due-terms] ticker de 1 h iniciado')
  }
  ```

  Ele é iniciado no `onReady` do `app.ts:135-155`, cada um dentro de
  `try/catch`. **Não use** o agendador do faturamento (`billing-scheduler.ts`):
  ele só liga com `BILLING_JOBS_ENABLED=true`, que está `false` em produção.
- Os testes com Prisma mockado usam `apps/api/src/test-utils/prisma-mock.ts`:

  ```ts
  vi.mock('@addere/db', async () => (await import('../../test-utils/prisma-mock')).mockDb())
  ```

  O mock devolve `[]` em `findMany` e `{ count: 0 }` em `deleteMany`/`updateMany`.
- Tabela de retenção publicada, em `docs/intelligence/README.md:240-252`:

  ```
  | Cache de texto do LLM          | 24 h                         | `IntelLlmCache`   |
  | Registro de chamadas do agente | 90 dias (sem texto/cliente)  | `IntelLlmCall`    |
  | Briefings e mensagens geradas  | `retentionDays` (padrão 365) | `CustomerMessage` |
  | Coordenadas de GPS das visitas | 90 dias, depois zeradas      | `Visit.lat/lng`   |

  Quem aplica é o job `PURGE`, dentro do `nightly`. ...
  ```

## Impacto nos clientes

- **Quem é afetado:** todas as empresas, ativas ou não, com a Inteligência
  ligada ou não.
- **O que muda de forma visível:**
  - a aba Logs da empresa no painel passa a mostrar no máximo 90 dias de
    histórico;
  - a lista de execuções de job continua igual, porque as telas leem 7 dias ou
    as 30 mais recentes;
  - nas empresas com a Inteligência **desligada** ou **desativadas**, notas e
    motivo de não-venda das visitas passam a ser apagados conforme o
    `retentionDays` da empresa (padrão 365), e o GPS em 90 dias, exatamente
    como já acontece com as ligadas.
- **Pré-checagem:**
  `npm run impact:check -w @addere/api -- --section 031` no Shell do Render.
  - Anote o total de linhas e a data mais antiga de `protheus_logs` e
    `intel_job_runs`: é o que a primeira execução vai apagar.
  - Se der `ATENÇÃO` (visitas com GPS além de 90 dias em empresa desligada),
    este plano é exatamente o que conserta isso; não há o que conversar com o
    cliente.
  - Se alguma empresa estiver no meio de uma investigação de suporte que
    dependa de log antigo do Protheus, exporte os logs dela antes, pela aba
    Logs, filtrando por data.
- **Ordem de publicação:** só a API. Sem migration, sem app.
- **Como reverter:** reverter o commit tira o ticker. O que já foi apagado não
  volta, por isso a pré-checagem vem antes.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes do plano | `cd apps/api && npx vitest run src/modules/ops` | todos passam |
| Todos os testes da API | `cd apps/api && npx vitest run` | todos passam |
| Build | `npm run build:api` | exit 0 |

## Escopo

**Dentro do escopo:**
- `apps/api/src/modules/ops/retention.ts` (criar)
- `apps/api/src/modules/ops/__tests__/retention.test.ts` (criar)
- `apps/api/src/app.ts` — só o bloco `onReady` (iniciar o ticker) e o import
- `docs/intelligence/README.md` — só a seção "Retenção e LGPD"

**Fora do escopo** (NÃO toque):
- `apps/api/src/modules/intelligence/jobs/purge.ts`: reaproveite o
  `purgeCompany` como está. Mudar prazos dele é decisão de produto.
- `apps/api/src/modules/intelligence/jobs/scheduler.ts`: o PURGE das empresas
  ligadas continua como hoje. Mexer no ticker da Inteligência arrisca o
  NIGHTLY de cliente pagante.
- `schema.prisma`: nenhuma coluna nem índice novo.
- A aba Logs do painel: ela já pagina e filtra por data.

## Fluxo de git

- Branch: `advisor/031-retencao-global`, a partir de `origin/staging`.
- Commits em português, no estilo do repositório, ex.:
  `feat(ops): expurgo diário de protheus_logs, intel_job_runs e visitas de empresa sem Inteligência`.
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: o módulo `apps/api/src/modules/ops/retention.ts`

Constantes no topo, com comentário do porquê:

```ts
export const PROTHEUS_LOG_RETENTION_DAYS = 90
export const JOB_RUN_RETENTION_DAYS = 180
export const DELETE_BATCH = 5000
```

Funções exportadas (todas recebem `now: Date = new Date()`, para teste):

1. **`purgeProtheusLogs(now)`**
   - Para cada empresa (`prisma.company.findMany({ select: { id: true } })`,
     **todas**, inclusive inativas), apaga em lotes:
     - `findMany({ where: { companyId, createdAt: { lt: cutoff } }, select: { id: true }, take: DELETE_BATCH })`;
     - em seguida, `deleteMany({ where: { id: { in: ids } } })`.
   - Repete até vir menos que `DELETE_BATCH`.
   - Filtre sempre por `companyId`: é o que usa o índice
     `[companyId, createdAt]`.
   - Devolve o total apagado.
2. **`purgeJobRuns(now)`**
   - Para cada empresa e cada valor de `IntelJob` (importe o enum de
     `@prisma/client` ou liste os nove: `NIGHTLY`, `REFRESH`, `SYNC`, `GOALS`,
     `ENGINE`, `PLAN`, `GEO`, `PURGE`, `EVAL`):
     - descubra a mais recente com
       `findFirst({ where: { companyId, job }, orderBy: { startedAt: 'desc' }, select: { id: true } })`;
     - apague em lotes as que têm `startedAt < cutoff`, `status` diferente de
       `'RUNNING'` e `id` diferente da mais recente.
   - Devolve o total apagado.
3. **`purgeCompaniesWithoutIntelligence(now)`**
   - Para cada empresa com `OR: [{ active: false }, { intelligenceEnabled: false }]`,
     chame
     `purgeCompany(company.id, mergeIntelligenceConfig(company.intelligenceConfig), now)`.
     Importe de `../intelligence/jobs/purge` e
     `../intelligence/admin/config.routes`, como o `jobs/register.ts:21-27` já
     faz.
   - As ativas com a Inteligência ligada ficam de fora: o ticker delas já cuida.
   - Devolve o número de empresas processadas.
4. **`runRetention(now)`**
   - Chama as três em sequência, cada uma em `try/catch` próprio, com
     `captureError(err, { module: 'retention', step })`.
   - Uma falha não impede as outras.
   - Devolve `{ protheusLogs, jobRuns, companies, errors: string[] }`.
5. **`initRetentionTicker()`**
   - No molde exato do `initApplyDueTermsTicker`: desligado em
     `NODE_ENV === 'test'`, roda no boot e depois a cada 24 h
     (`TICK_MS = 24 * 60 * 60 * 1000`), com `unref()`.
   - Loga uma linha com o resumo, por exemplo:
     `console.log('[retention] protheus_logs=… job_runs=… empresas=…')`.
   - Nunca propaga erro.

Duas instâncias rodando ao mesmo tempo durante um deploy não causam problema:
`deleteMany` por lista de id que já foi apagada conta 0.

**Verificar**: `npm run type-check` → exit 0.

### Passo 2: testes em `apps/api/src/modules/ops/__tests__/retention.test.ts`

Use o `prismaMock` (veja "Estado atual") e cubra:

- **`purgeProtheusLogs`:**
  - com duas empresas e um primeiro `findMany` de logs devolvendo 5000 ids e o
    segundo 3, chama `deleteMany` duas vezes;
  - o `where` sempre tem `companyId` e `createdAt: { lt: <now - 90 dias> }`.
- **`purgeJobRuns`:**
  - o `where` do `findMany` de candidatos tem `status: { not: 'RUNNING' }` e
    `id: { not: <id da mais recente> }`;
  - sem nenhuma execução (`findFirst` devolve `null`), não apaga nada daquele job.
- **`purgeCompaniesWithoutIntelligence`:**
  - consulta empresas com
    `OR: [{ active: false }, { intelligenceEnabled: false }]`;
  - chama `purgeCompany` uma vez por empresa (mocke
    `../../intelligence/jobs/purge` com `vi.mock`).
- **`runRetention`:** se `purgeJobRuns` lançar, as outras duas ainda rodam e
  `errors` contém `'jobRuns'`.

**Verificar**: `cd apps/api && npx vitest run src/modules/ops` → todos passam.

### Passo 3: iniciar o ticker no `app.ts`

No `onReady` (`app.ts:135-155`), depois do `initApplyDueTermsTicker`, inclua:

```ts
try {
  initRetentionTicker()
} catch (err) {
  captureError(err, { module: 'retention' })
}
```

Use o mesmo formato dos vizinhos. Importe `initRetentionTicker` no topo, perto
dos outros `init*`.

**Verificar**:
- `npm run type-check` → exit 0;
- `cd apps/api && npx vitest run` → todos passam. O ticker não liga em teste.

### Passo 4: documentação

Em `docs/intelligence/README.md`, seção "Retenção e LGPD" (linhas 240-252):

- acrescente as linhas:
  - `| Log de integração do Protheus | 90 dias | ProtheusLog |`;
  - `| Execuções de job | 180 dias (a mais recente de cada job fica) | IntelJobRun |`.
- troque a frase "Quem aplica é o job `PURGE`, dentro do `nightly`." por um
  parágrafo que diga:
  - para empresa ativa com a Inteligência ligada, quem aplica é o `PURGE`;
  - para as demais (Inteligência desligada ou empresa desativada), e para os
    logs e execuções de todas, quem aplica é o expurgo diário de
    `apps/api/src/modules/ops/retention.ts`, que roda no boot e a cada 24 h, sem
    depender de flag.

**Verificar**:
- `grep -n "ProtheusLog" docs/intelligence/README.md` → a linha nova aparece;
- `npm run format:check` não reclama do arquivo. Se o `format:check` já falhar
  antes da sua mudança por causa de fim de linha no Windows, rode
  `npx prettier --check --end-of-line auto docs/intelligence/README.md`.

## Plano de testes

- **Testes novos:** os do passo 2, em
  `apps/api/src/modules/ops/__tests__/retention.test.ts`.
- **Padrão de estrutura:** os testes de rota com `prismaMock`, por exemplo
  `apps/api/src/modules/intelligence/app/__tests__/app-routes.test.ts`
  (`vi.mock` do `@addere/db` no topo, `resetPrismaMock()` no `beforeEach`).
- **Verificação:** `cd apps/api && npx vitest run` → todos passam, incluindo os
  novos.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` sai com 0; existe
      `src/modules/ops/__tests__/retention.test.ts` com pelo menos 6 casos
- [ ] `npm run build:api` sai com 0
- [ ] `grep -n "initRetentionTicker" apps/api/src/app.ts` → import e chamada
- [ ] `git diff --stat origin/staging -- apps/api/src/modules/intelligence/` → vazio
- [ ] `git status` mostra só os arquivos do escopo
- [ ] Linha do 031 atualizada em `plans/README.md`

## Condições de PARADA

- Alguma tela ou rota lê `ProtheusLog` com mais de 90 dias ou `IntelJobRun`
  com mais de 180 dias, por padrão. Procure com
  `grep -rn "protheusLog\.\|intelJobRun\." apps/api/src`; hoje são só os
  leitores listados em "Estado atual".
- A Política de Privacidade publicada no site (repositório separado) promete
  outro prazo para log de integração. Se você tiver acesso a ela e o prazo for
  diferente, pare. O texto público manda.
- O `purgeCompany` mudou de assinatura.
- A pré-checagem do 019 mostra mais de 5 milhões de linhas em `protheus_logs`.
  Nesse caso, a primeira passada precisa de outra estratégia (janela de
  manutenção). Reporte.

## Notas de manutenção

- Tabela nova que guarde log, payload de terceiro ou texto livre precisa de uma
  linha aqui **e** na tabela do README. Esta é a fonte única do expurgo fora da
  Inteligência.
- Se um dia o `IntelJobRun` ganhar uma tela de histórico longo (por exemplo,
  "saúde dos últimos 12 meses"), aumente `JOB_RUN_RETENTION_DAYS` antes.
- O `metadata.protheusResponse` do `orders.sync.ts:107` continua sendo gravado.
  Este plano só garante que ele não fica para sempre. Guardar menos da
  resposta do ERP é uma melhoria à parte, que nenhum plano da série cobre
  hoje.
- Ao revisar, confira que a mais recente de cada job nunca entra no lote, e que
  os `where` de exclusão sempre têm `companyId`.
