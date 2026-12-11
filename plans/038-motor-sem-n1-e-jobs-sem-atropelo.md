# Plano 038: Motor sem N+1 e jobs da Inteligência que não se atropelam

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte; não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/intelligence/engine/ apps/api/src/modules/intelligence/jobs/ apps/api/src/modules/intelligence/admin/jobs.routes.ts apps/api/src/modules/billing/llm-model.service.ts packages/db/prisma/schema.prisma`
> Se `engine.service.ts` ou `run-job.ts` mudaram, releia os trechos citados em
> "Estado atual" antes de editar. Se o `schema.prisma` ganhou um model
> `IntelJobLock` ou um índice em `intel_job_runs`, outro plano já mexeu na trava.
> Isso é PARADA.

## Status

- **Prioridade**: P3
- **Esforço**: M
- **Risco**: MED. Mexe no gerador do plano do dia de todas as empresas e na
  trava de todos os jobs da Inteligência. O teste de equivalência (passo 1)
  existe para provar que o plano gerado não muda.
- **Depende de**: nenhum. Se o **034** (Postgres na CI) já estiver no ar, a
  migration deste plano passa pelo job `db-migrations` dele. Foi por isso que
  a trava virou tabela, e não índice parcial: ver "Decisões registradas".
- **Categoria**: performance / correctness
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: sim. Uma tabela nova, `intel_job_locks`, sem tocar em dados
  existentes.

## Por que isso importa

O código tem dois defeitos independentes. Os dois aparecem no noturno, que
roda para toda empresa com a Inteligência ligada.

1. **O motor consulta o banco vendedor a vendedor.** Dentro do laço por
   vendedor de `runEngine`, cada um custa até 8 idas ao banco: 4 leituras e 4
   escritas. Uma empresa com 60 vendedores faz cerca de 480 consultas só nesse
   laço. Além disso, o plano antigo é apagado antes de o novo ser criado, **fora
   de transação**. Se o `create` falhar, o vendedor fica sem plano do dia, e o
   app mostra o "Hoje" vazio.
2. **Os jobs se atropelam.** A trava é por `(empresa, job)`, e o `findFirst` +
   `create` não é atômico:
   - **NIGHTLY e REFRESH correm juntos.** Quando chega a hora do noturno e o
     refresh também venceu, o mesmo tick dispara os dois
     (`computeDueJobs` devolve os dois). Eles sincronizam os mesmos contratos ao
     mesmo tempo. No domingo, o noturno troca **todos** os títulos em aberto
     (`openTitle.deleteMany` seguido de recarga) enquanto o refresh grava neles.
   - **Duas instâncias da API entram juntas.** No deploy do Render, a instância
     velha e a nova convivem por alguns minutos. As duas leem "não há execução"
     e as duas criam uma.
   - **A trava vence com o job ainda rodando.** Ela vale 15 minutos, e o
     NIGHTLY e o REFRESH não a renovam. Um noturno mais longo que isso aceita
     um segundo "Rodar agora", e as duas execuções correm juntas, gastando IA
     duas vezes.

## Estado atual

**Motor**: `apps/api/src/modules/intelligence/engine/engine.service.ts`

- `runEngine` começa em `:207`. O laço que importa é o segundo,
  `for (const seller of sellers) {` em `:395`. O de `:352` só monta contexto.
- Leituras por vendedor:
  - `:421`: `forcedForToday(...)`, que faz um `visitPlan.findUnique` do plano
    da semana com os itens (função em `:612`, consulta em `:618`);
  - `:431`: `visitPlan.findUnique` do plano do dia (`kind: 'DAY'`);
  - `:444`: `goalSnapshot.findFirst` da meta do mês;
  - `:498`: `visitPlan.findUnique` do plano da semana **de novo**, desta vez
    para decidir se ele é substituído.
- Escritas por vendedor:
  - `:441`: `visitPlan.delete` do plano do dia (com o comentário "cascade nos
    itens") e, depois, `:475`: `visitPlan.create` com os itens aninhados;
  - `:508`: `visitPlan.delete` do plano da semana e, depois, `:545`:
    `visitPlan.create`.
- O retorno (`:596`) é `{ customers, signals, sellers, plansCreated,
  plansSkipped, weekPlansCreated, weekPlansSkipped }` e vai para o `metadata`
  da execução.
- Testes: `engine/__tests__/engine.service.test.ts` (184 linhas). O `baseMocks()`
  monta `company`, `customer`, `salesItem`, `user` (`V1`), `goalSnapshot`
  (`findFirst`) e `visitPlan.create`. Três testes montam `visitPlan.findUnique`:
  - "não sobrescreve plano EDITED do dia";
  - "plano GENERATED existente é substituído (delete + create)", que espera
    `delete` com `{ where: { id: 'plan-old' } }`;
  - o do plano da semana EDITED (fase 2), com `mockImplementation` por `kind`.

**Jobs**

- `apps/api/src/modules/intelligence/jobs/run-job.ts`:
  - `:11`: `DEFAULT_LOCK_MINUTES = 15`;
  - `:29`: `startJobRun`. Em `:36-40` ela faz
    `intelJobRun.findFirst({ where: { companyId, job, status: 'RUNNING', lockedUntil: { gt: now } } })`.
    Se não acha nada, faz `intelJobRun.create` em `:43`. Entre as duas
    consultas não há nada que impeça outra instância de criar também;
  - `:61`: `extendLock`. Só o backfill a usa;
  - `:99`: `finishRun` grava `status`, `error`, `finishedAt` e
    `lockedUntil: null`.
- `apps/api/src/modules/intelligence/jobs/scheduler.ts`:
  - `computeDueJobs` (`:41-54`) pode devolver `['NIGHTLY', 'REFRESH']` no mesmo
    tick;
  - `:156-158`: `// Noturno tem prioridade; o lock em IntelJobRun impede duplicidade`
    seguido de `await startJobRun(company.id, job)` para cada um. O comentário
    está errado: a trava é por job, então ela não impede os dois.
- `jobs/nightly.ts`:
  - `:38-46`: o helper `record`, que roda um passo e grava o progresso com
    `updateRunMetadata`;
  - `:51-54`: o noturno sincroniza os contratos `DAILY` e **`REFRESH`**. Ou
    seja, ele já faz o trabalho do refresh;
  - `:58`: `syncContract(company, name, undefined, { full: sunday })`.
- `jobs/refresh.ts`: o laço de contratos fica em `:19`, com `updateRunMetadata`
  em `:34`.
- `sync/contract-sync.service.ts:304`:
  `prisma.openTitle.deleteMany({ where: { companyId: company.id } })`, a troca
  completa de domingo.
- **Quem chama `startJobRun`**:
  - `jobs/scheduler.ts:158`;
  - `admin/jobs.routes.ts:34` ("Rodar agora", que responde 409 se a trava está
    ativa);
  - `admin/queries.routes.ts:112` (backfill, job `SYNC`, que responde 409);
  - `billing/llm-model.service.ts:85` (`EVAL`).
- `billing/llm-model.service.ts:42` considera "interrompida" a execução
  `RUNNING` com `lockedUntil <= now`. Continue gravando `lockedUntil` na
  execução: a tela de modelo depende disso.
- `schema.prisma:788-803`, model `IntelJobRun` (tabela `intel_job_runs`). O
  único índice é `@@index([companyId, job, startedAt])`. Há outros dois lugares
  que criam execuções: `scripts/intel-smoke.ts:78` e
  `scripts/seed-demo-tenant.ts:234`. Eles gravam linhas prontas e não passam
  pela trava. Não precisam mudar.

## Impacto nos clientes

- **Quem é afetado**: toda empresa com `intelligenceEnabled = true`. O motor e
  o agendador rodam para todas, sem configuração por empresa.
- **O que muda de forma visível**:
  - **O plano do dia continua o mesmo.** É o que o teste de equivalência do
    passo 1 garante, para os mesmos dados de entrada. A diferença boa é que o
    vendedor deixa de ficar sem plano quando a gravação falha no meio, porque
    apagar e criar passam a ser uma transação só.
  - **Painel, Inteligência › Saúde**: o REFRESH deixa de rodar no mesmo minuto
    que o NIGHTLY. Ele também deixa de rodar logo depois dele, porque o noturno
    passa a contar como sync. O horário do "último refresh" passa a seguir o do
    noturno.
  - **Painel, botão "Rodar agora"**: o REFRESH pedido enquanto o NIGHTLY roda
    passa a responder 409 ("Este job já está em execução"), com o id do NIGHTLY.
    Hoje a chamada é aceita e os dois rodam juntos.
  - **Execuções abandonadas**: uma execução que morreu num deploy e ficou
    `RUNNING` para sempre passa a `ERROR` ("Trava vencida: execução
    abandonada") quando a próxima do mesmo grupo começa.
- **Compatibilidade com o app antigo**: total. O app só lê o plano, e o
  formato não muda.
- **Pré-checagem do plano 019**: não existe seção `038`, e ela não é
  necessária. A mudança não depende de dado nem de configuração por empresa.
  Antes do deploy, confira na tela Saúde de 2 ou 3 empresas grandes quanto o
  último NIGHTLY durou. Anote esses tempos no PR: eles são a linha de base do
  passo 9.
- **Ordem de publicação**: só a API. A migration e o código vão no mesmo
  deploy: o `render.yaml` roda o `migrate deploy` antes de subir o código novo.
  Publique **fora da janela dos noturnos**. O `syncHour` padrão é 3h em São
  Paulo (`packages/types/src/intelligence.ts:229`), então evite das 02:00 às
  08:00 de São Paulo.
- **Como reverter**:
  - Reverta o commit de código e publique. A tabela `intel_job_locks` pode
    ficar: ninguém a lê sem o código novo, e ela não trava nada sozinha.
  - **Não** reverta a migration à mão.
  - Se o motor gerar planos errados depois do deploy, reverta só o commit do
    motor (passos 2 e 3). Os commits da trava ficam.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes do motor | `cd apps/api && npx vitest run src/modules/intelligence/engine` | todos passam |
| Testes dos jobs | `cd apps/api && npx vitest run src/modules/intelligence/jobs src/modules/billing/__tests__/llm-model.test.ts` | todos passam |
| Todos os testes da API | `cd apps/api && npx vitest run` | todos passam (1706 na base, mais os novos) |
| Fumaça da Inteligência | `INTEL_SQL_ADAPTER=mock INTEL_GEOCODER=mock npm run intel:smoke -w @addere/api` | termina sem erro (precisa de banco: use o da porta 5433) |
| SQL da migration | `cd packages/db && npx prisma migrate diff --from-schema-datamodel <schema antes> --to-schema-datamodel prisma/schema.prisma --script` | só o `CREATE TABLE "intel_job_locks"`, a PK e a FK |
| Postgres descartável | `docker run --name addere-038-pg -e POSTGRES_PASSWORD=pg -p 5433:5432 -d postgres:16-alpine` | id do container |
| Build da API | `npm run build:api` | exit 0 |

A porta 5432 desta máquina é de outro projeto (`prenotaia-postgres`). **Não a
use e não derrube esse container.** Se a 5433 estiver ocupada, use a próxima
livre.

## Escopo

**Dentro do escopo**:

- `apps/api/src/modules/intelligence/engine/engine.service.ts`
- `apps/api/src/modules/intelligence/engine/__tests__/engine.service.test.ts`
  (ajustar o *setup* dos mocks)
- `apps/api/src/modules/intelligence/engine/__tests__/engine-equivalence.test.ts`
  (criar)
- `apps/api/src/modules/intelligence/jobs/run-job.ts`
- `apps/api/src/modules/intelligence/jobs/nightly.ts` e `jobs/refresh.ts`
  (só o batimento da trava)
- `apps/api/src/modules/intelligence/jobs/scheduler.ts` (só a linha do
  `lastRefreshAt` e o comentário de `:156`)
- `apps/api/src/modules/intelligence/jobs/__tests__/run-job.test.ts` (criar)
- `apps/api/src/modules/intelligence/jobs/__tests__/scheduler.test.ts` (um caso
  novo)
- `packages/db/prisma/schema.prisma`: o model `IntelJobLock` e a relação em
  `Company`
- `packages/db/prisma/migrations/20261211120000_intel_job_locks/migration.sql`
  (criar)

**Fora do escopo**:

- As regras do ranking, da rota e da meta (`rankCustomers`, `routeDay`,
  `computeVendorGoal`). Este plano muda **como** o motor lê e grava, nunca
  **o que** ele decide.
- O job `SYNC` (backfill). Ele continua com a trava dele, por empresa. Pôr o
  backfill na faixa de sync bloquearia o noturno durante a carga inicial, que
  pode levar horas. Fica registrado como decisão.
- `customerSignal` (`:592`). Ele já é gravado em lote, numa transação.
- `scripts/intel-smoke.ts` e `scripts/seed-demo-tenant.ts`.

## Fluxo de git

- Branch: `advisor/038-motor-sem-n1-e-jobs-sem-atropelo`, criada a partir de
  `origin/staging`. Nunca use a `staging` local, que é antiga.
- Commits em português e pequenos, um por passo. A migration vai num commit
  separado, **por último**. Exemplos:
  - `test(intel): equivalência do plano do dia antes de mexer no motor`;
  - `perf(intel): motor lê planos e metas em lote e grava cada vendedor numa transação`;
  - `fix(intel): trava de job atômica e NIGHTLY/REFRESH na mesma faixa`;
  - `feat(db): tabela intel_job_locks`.
- PR direto para `staging`, nunca empilhado.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: o teste de equivalência, ANTES de tocar no motor

Crie `engine/__tests__/engine-equivalence.test.ts`. Ele roda `runEngine` sobre
uma carteira fixa e tira um *snapshot* de tudo o que o motor grava. O mesmo
arquivo tem de passar **antes e depois** dos passos 2 e 3, sem trocar o
snapshot.

Para isso, os mocks leem de uma **tabela de fixture** e respondem tanto à forma
antiga (`findUnique` por vendedor) quanto à nova (`findMany` em lote):

- Relógio fixo, igual ao da fase 2 do teste existente:
  `vi.useFakeTimers({ toFake: ['Date'] })` e
  `vi.setSystemTime(new Date('2026-09-16T15:00:00Z'))`, uma quarta-feira.
  Assim o plano da semana também é gerado.
- **Três vendedores** (`V1`, `V2`, `V3`), cada um com 4 a 6 clientes. Pelo
  menos um cliente é bloqueado e um tem pedido recente.
- Planos já existentes na fixture:
  - `V1`: plano do dia e plano da semana `GENERATED`, que têm de ser
    substituídos (`plan-v1-day` e `plan-v1-week`);
  - `V2`: plano do dia `EDITED`, que não pode ser tocado;
  - `V3`: plano da semana `EDITED`, com dois itens movidos para hoje, que
    viram "forçados".
- `goalSnapshot`:
  - `V1` com duas capturas no mês, para provar que vale a mais recente;
  - `V2` com uma;
  - `V3` sem nenhuma.
- Implemente `visitPlan.findUnique`, `visitPlan.findMany`,
  `goalSnapshot.findFirst` e `goalSnapshot.findMany` com `mockImplementation`
  sobre a **mesma** fixture, respeitando o `where`, o `orderBy` e o
  `distinct`.

Asserções:

```ts
expect(prismaMock.visitPlan.create.mock.calls).toMatchSnapshot()
expect(result).toMatchSnapshot() // contadores do retorno
// apagados: o conjunto de ids, venha de delete ou de deleteMany
expect(deletedPlanIds(prismaMock)).toEqual(new Set(['plan-v1-day', 'plan-v1-week']))
```

`deletedPlanIds` é um helper do próprio teste. Ele junta os ids de
`visitPlan.delete` e de `visitPlan.deleteMany`. O conjunto esperado é o que
o código **atual** faz com esta fixture: só os planos `GENERATED` do `V1`.
Se o código atual apagar outra coisa, é PARADA: o teste estaria fotografando
um defeito.

Rode o teste na base, gere o snapshot e **leia o `.snap`**: três chamadas de
`create` do DAY (ou duas, se o `V2` for pulado) e as do WEEK. Faça commit
**do teste e do snapshot antes** de mexer no motor.

**Verificar**: `npx vitest run src/modules/intelligence/engine` passa, e o
`.snap` está no commit.

### Passo 2: leituras em lote no motor

Em `runEngine`, **antes** do laço de `:395`, depois de ter `vendorCodes`,
`planDate`, `weekStart` e `currentPeriod`:

```ts
// Uma leitura por tipo, não por vendedor (plano 038)
const [dayPlans, weekPlans, goalRows] = await Promise.all([
  prisma.visitPlan.findMany({
    where: { companyId, vendorCode: { in: vendorCodes }, date: planDate, kind: 'DAY' },
    select: { id: true, vendorCode: true, status: true },
  }),
  prisma.visitPlan.findMany({
    where: { companyId, vendorCode: { in: vendorCodes }, date: weekStart, kind: 'WEEK' },
    select: {
      id: true,
      vendorCode: true,
      status: true,
      items: {
        where: { removedAt: null, plannedDate: planDate },
        orderBy: { position: 'asc' },
        select: { customerCode: true, loja: true },
      },
    },
  }),
  prisma.goalSnapshot.findMany({
    where: { companyId, vendorCode: { in: vendorCodes }, period: currentPeriod },
    orderBy: { capturedAt: 'desc' },
    distinct: ['vendorCode'], // a captura mais recente de cada um
    select: { vendorCode: true, goalAmount: true, soldAmount: true },
  }),
])
const dayPlanBy = new Map(dayPlans.map((p) => [p.vendorCode, p]))
const weekPlanBy = new Map(weekPlans.map((p) => [p.vendorCode, p]))
const goalBy = new Map(goalRows.map((g) => [g.vendorCode, g]))
```

`vendorCodes` são os `idVendProt` de `sellers` que têm carteira. Pode usar
todos os de `sellers`, porque vendedor sem carteira é pulado dentro do laço.

Dentro do laço:

- `forcedForToday(...)` vira uma função **pura** sobre `weekPlanBy.get(vendorCode)`:
  devolve um Set vazio se o plano não for `EDITED`; senão, as chaves dos itens.
  A regra continua a mesma de `:612-632`.
- `existing` (`:431`) vira `dayPlanBy.get(vendorCode)`.
- `goalSnapshot` (`:444`) vira `goalBy.get(vendorCode) ?? null`.
- `existingWeek` (`:498`) vira `weekPlanBy.get(vendorCode)`.

**Verificar**: o teste de equivalência passa **sem atualizar o snapshot**
(não use `-u`). Os testes antigos de `engine.service.test.ts` vão falhar por
causa do mock: siga para o passo 3 e ajuste os dois juntos.

### Passo 3: cada vendedor grava numa transação

O plano é lido no começo do laço e gravado segundos ou minutos depois. Nesse
meio-tempo, o vendedor pode ter editado o plano no app, e então ele vira
`EDITED`. Hoje essa janela é de milissegundos. Com a leitura em lote, ela
cresce. Por isso a troca passa a ser condicional e atômica:

```ts
// Apaga só se ainda for GENERATED e cria na mesma transação. Se o vendedor
// editou no meio do caminho, o delete não acha a linha (P2025) ou o create
// bate no único (P2002): a transação inteira volta e o plano dele fica.
async function replacePlan(
  existingId: string | null,
  data: Prisma.VisitPlanCreateInput
): Promise<'created' | 'skipped'> {
  try {
    await prisma.$transaction([
      ...(existingId
        ? [prisma.visitPlan.delete({ where: { id: existingId, status: 'GENERATED' } })]
        : []),
      prisma.visitPlan.create({ data }),
    ])
    return 'created'
  } catch (err) {
    if (isKnownCode(err, 'P2025') || isKnownCode(err, 'P2002')) return 'skipped'
    throw err
  }
}
```

- O `delete` com `status` no `where` usa o *extended where unique* do
  Prisma 5, que é GA. Se o `type-check` recusar, é PARADA: não troque por
  `deleteMany` sem reportar.
- `isKnownCode` compara `err instanceof Prisma.PrismaClientKnownRequestError &&
  err.code === code`. Siga o molde de `isUniqueViolation` em
  `billing/billing-events.ts:56`.
- No DAY, `'skipped'` soma `plansSkipped`. No WEEK, soma `weekPlansSkipped`.
- Use `replacePlan` em `:441`/`:475` (DAY) e em `:508`/`:545` (WEEK). O `data`
  é exatamente o objeto que vai hoje no `create`.

Ajuste `engine.service.test.ts`:

- **O setup muda**: troque `visitPlan.findUnique.mockResolvedValue(...)` por
  `visitPlan.findMany.mockImplementation(({ where }) => …)`, filtrando por
  `kind`. Troque também `goalSnapshot.findFirst` por `goalSnapshot.findMany`
  com `[{ vendorCode: 'V1', goalAmount: …, soldAmount: … }]`.
- **As asserções ficam**, com uma exceção deliberada. A de "GENERATED existente
  é substituído" passa a esperar
  `delete` com `{ where: { id: 'plan-old', status: 'GENERATED' } }`.
- **Um teste novo**: `$transaction` rejeita com um erro P2002 →
  `plansSkipped` sobe, e o motor não lança.

**Verificar**:

- `npx vitest run src/modules/intelligence/engine` passa;
- o snapshot de equivalência **não** muda;
- `git diff --stat` mostra só o motor e os testes.

### Passo 4: o model `IntelJobLock`

Em `schema.prisma`, logo depois de `IntelJobRun`:

```prisma
/// Trava dos jobs da Inteligência (plano 038): uma linha por empresa e faixa.
/// NIGHTLY e REFRESH dividem a faixa "SYNC" (sincronizam os mesmos contratos);
/// os outros jobs usam o próprio nome. A troca de dona é compare-and-swap.
model IntelJobLock {
  companyId   String
  lane        String
  runId       String?
  lockedUntil DateTime?
  updatedAt   DateTime  @updatedAt

  company Company @relation(fields: [companyId], references: [id], onDelete: Cascade)

  @@id([companyId, lane])
  @@map("intel_job_locks")
}
```

Em `Company`, ao lado de `intelJobRuns IntelJobRun[]` (`:114`), acrescente
`intelJobLocks IntelJobLock[]`.

Gere o SQL com o `migrate diff` da tabela de comandos. O `<schema antes>` é o
`schema.prisma` de `origin/staging`: salve com
`git show origin/staging:packages/db/prisma/schema.prisma > <scratchpad>/schema-antes.prisma`.
Grave o resultado em
`packages/db/prisma/migrations/20261211120000_intel_job_locks/migration.sql`.
Se já houver migration com timestamp maior na pasta, use um timestamp maior
que ela.

**Verificar**: o SQL tem **só** `CREATE TABLE "intel_job_locks"`, a PK
`("companyId", "lane")` e a FK para `companies`. Qualquer `ALTER` ou `DROP` em
outra tabela é PARADA. Rode `npx prisma generate` (em `packages/db`).

### Passo 5: `startJobRun` com compare-and-swap

Em `run-job.ts`:

```ts
import { randomUUID } from 'node:crypto'

// NIGHTLY e REFRESH escrevem nas mesmas tabelas: uma faixa só (plano 038)
const SYNC_LANE: readonly IntelJob[] = ['NIGHTLY', 'REFRESH']
export function laneOf(job: IntelJob): string {
  return SYNC_LANE.includes(job) ? 'SYNC' : job
}
// O noturno e o refresh renovam a trava a cada passo (batimento)
export const LOCK_MINUTES: Partial<Record<IntelJob, number>> = { NIGHTLY: 60, REFRESH: 60 }
const ABANDONED = 'Trava vencida: execução abandonada'
```

O fluxo de `startJobRun`, nesta ordem:

1. `lane = laneOf(job)`; `lockMinutes = opts.lockMinutes ?? LOCK_MINUTES[job] ?? DEFAULT_LOCK_MINUTES`;
   `runId = randomUUID()`; `until = now + lockMinutes`.
2. **Compatibilidade com a instância velha durante o deploy**: mantenha o
   `findFirst` de `:36`, agora com `job: { in: jobsOfLane(lane) }`. A
   instância velha não conhece a tabela de trava. Enquanto ela viver, quem
   protege é este `findFirst`. Se achar uma execução, devolva
   `{ started: false, runId: active.id, activeRunId: active.id }`.
3. Leia a trava: `intelJobLock.findUnique({ where: { companyId_lane: { companyId, lane } } })`.
4. Trava válida (`lockedUntil > now`) → `{ started: false, runId: lock.runId, activeRunId: lock.runId }`.
5. Sem linha → `intelJobLock.create({ data: { companyId, lane, runId, lockedUntil: until } })`.
   Um P2002 aqui quer dizer que outra instância criou primeiro: releia a trava
   e devolva `started: false`.
6. Linha vencida ou solta (`lockedUntil` nulo ou `<= now`) → compare-and-swap:
   ```ts
   const { count } = await prisma.intelJobLock.updateMany({
     where: { companyId, lane, runId: lock.runId, lockedUntil: lock.lockedUntil },
     data: { runId, lockedUntil: until },
   })
   if (count === 0) return busy(await reread()) // outra instância trocou antes
   // A dona anterior morreu sem soltar: a linha dela não fica RUNNING para sempre
   if (lock.runId) {
     await prisma.intelJobRun.updateMany({
       where: { id: lock.runId, status: 'RUNNING' },
       data: { status: 'ERROR', error: ABANDONED, finishedAt: now, lockedUntil: null },
     })
   }
   ```
   No Postgres, o `UPDATE ... WHERE` reavalia a condição depois de esperar a
   trava da linha. De duas instâncias, só uma recebe `count === 1`.
7. `intelJobRun.create({ data: { id: runId, companyId, job, status: 'RUNNING', lockedUntil: until, metadata } })`.
   O id é explícito. O campo tem `@default(cuid())`, que só vale quando o id
   não é informado. As execuções novas passam a ter UUID; as antigas continuam
   cuid. Os dois são `String`.
8. `void executeJob(...)`, como hoje.

Ajustes no resto do arquivo:

- `extendLock(runId, minutes)` passa a atualizar **as duas** linhas:
  `intelJobRun.update` como hoje, mais
  `intelJobLock.updateMany({ where: { runId }, data: { lockedUntil } })`.
- `finishRun` solta a trava:
  `intelJobLock.updateMany({ where: { runId }, data: { lockedUntil: null } })`.
  Use `updateMany` com `runId`: se outra execução já tomou a trava, nada
  acontece.
- Atualize o comentário do topo (`:1-4`). Atualize também o de
  `scheduler.ts:156`: "a faixa SYNC em IntelJobLock impede NIGHTLY e REFRESH
  juntos".

**Verificar**: `npx vitest run src/modules/intelligence/jobs src/modules/billing/__tests__/llm-model.test.ts`
passa. Os testes que mockam `startJobRun` não mudam.

### Passo 6: batimento no NIGHTLY e no REFRESH

- `nightly.ts`, no helper `record` (`:38-46`): depois do `updateRunMetadata`,
  chame `await extendLock(runId, LOCK_MINUTES.NIGHTLY!).catch(() => undefined)`.
- `refresh.ts`: o mesmo depois do `updateRunMetadata` de `:34`, com
  `LOCK_MINUTES.REFRESH!`.

Uma falha de banco no batimento não derruba o job. No pior caso, a trava vence
e o próximo tick marca a execução como abandonada, que é o comportamento de
hoje.

### Passo 7: o REFRESH conta o noturno como sync

Em `scheduler.ts`, no `computeDueJobs` chamado em `:149` (o campo está em
`:154`), passe `lastRefreshAt: latest(lastRefreshAt, lastNightlyRunAt)`. A
função `latest` já existe em `:68`. O motivo é que o noturno sincroniza os
contratos `REFRESH` (`nightly.ts:51-54`). Sem esta linha, o REFRESH que esperou a faixa
rodaria logo depois do noturno, repetindo o trabalho.

Caso novo em `scheduler.test.ts`: NIGHTLY iniciado há 10 minutos, último
REFRESH há 5 horas e `syncEveryHours` 4. O REFRESH **não** vence.

### Passo 8: `run-job.test.ts`

Casos, com `prismaMock`. O `$transaction` do mock já chama o callback com o
próprio mock.

1. Faixa livre (sem linha): cria a trava, cria a execução com o mesmo `id` e
   devolve `started: true`.
2. Trava válida de outra execução: `started: false` com `activeRunId`. Nada
   é criado.
3. Trava vencida com a dona `RUNNING`: o compare-and-swap dá `count: 1`, a dona
   antiga vira `ERROR` com `ABANDONED` e a nova começa.
4. O compare-and-swap perde (`count: 0`): `started: false`.
5. P2002 no `create` da trava: `started: false`.
6. **REFRESH com o NIGHTLY segurando a faixa `SYNC`**: `started: false` e o
   `activeRunId` do NIGHTLY.
7. `EVAL` e `GEO` usam faixas próprias: um não bloqueia o outro.
8. `finishRun` solta só a trava cujo `runId` é o dela.
9. `LOCK_MINUTES`: o NIGHTLY começa com 60 minutos; o `GEO`, com 15.

### Passo 9: prova num Postgres de verdade

Suba o container da porta 5433 e rode o `migrate deploy` com as duas URLs
apontando para ele:

```
DATABASE_URL=postgresql://postgres:pg@localhost:5433/postgres DATABASE_URL_DIRECT=postgresql://postgres:pg@localhost:5433/postgres npx prisma migrate deploy --schema packages/db/prisma/schema.prisma
```

**Verificar**:

1. "All migrations have been successfully applied."
2. Com as mesmas URLs, rode
   `npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel packages/db/prisma/schema.prisma --exit-code`.
   Ele tem de sair com **0**: é exatamente o que o job do plano 034 confere na
   CI.
3. **Corrida de verdade.** Crie uma empresa mínima com o `prisma` e escreva um
   script **temporário** no scratchpad (fora do repositório) que dispare
   `Promise.all` de 10 `startJobRun(companyId, 'NIGHTLY', { handler: async () => { await sleep(2000) } })`.
   Exatamente **1** tem de voltar `started: true`. Repita com 5 `NIGHTLY` e 5
   `REFRESH` misturados: de novo, 1.
4. `INTEL_SQL_ADAPTER=mock INTEL_GEOCODER=mock npm run intel:smoke -w @addere/api`
   contra o mesmo banco termina sem erro.

Pare o container no fim (`docker rm -f addere-038-pg`). Ele é seu.

### Passo 10: commit da migration

Faça commit de `schema.prisma` e da pasta da migration por último, num commit
só deles.

## Plano de testes

- `engine-equivalence.test.ts` (passo 1): o snapshot fica igual antes e depois.
- `engine.service.test.ts`: muda o setup e ganha um teste novo de P2002.
- `run-job.test.ts`: os 9 casos do passo 8.
- `scheduler.test.ts`: um caso novo (passo 7).
- Postgres real: a corrida do passo 9.3.
- **Verificação final**: `cd apps/api && npx vitest run` passa, e `npm run
  type-check` e `npm run lint` saem com 0.

## Critérios de conclusão

- [ ] O snapshot de equivalência foi commitado **antes** do motor e não mudou depois
- [ ] O laço de `runEngine` não tem mais `findUnique`/`findFirst`: confira com
      `grep -n "visitPlan.findUnique\|goalSnapshot.findFirst" apps/api/src/modules/intelligence/engine/engine.service.ts`, que tem de vir vazio
- [ ] Na corrida do passo 9.3, exatamente 1 de 10 começa (nos dois cenários)
- [ ] O `migrate diff --exit-code` contra o banco migrado sai com 0
- [ ] `npm run type-check`, `npm run lint` e `cd apps/api && npx vitest run` saem com 0
- [ ] `npm run build:api` sai com 0
- [ ] Migration num commit separado, o último
- [ ] Linha do 038 atualizada em `plans/README.md`

## Condições de PARADA

- O snapshot de equivalência muda depois dos passos 2 e 3. Isso quer dizer que
  o motor passou a decidir outra coisa. Reporte o diff do `.snap`; não o
  atualize com `-u`.
- O `delete` com `status` no `where` não passa no `type-check` (o *extended
  where unique* não está disponível).
- O SQL gerado no passo 4 toca qualquer tabela além de `intel_job_locks`.
- O `migrate diff --exit-code` do passo 9.2 sai com 2.
- Na corrida do passo 9.3, mais de 1 execução começa.
- Depois do deploy, o NIGHTLY de uma empresa grande leva **mais** tempo do que
  a linha de base anotada no PR. Esperado: o mesmo tempo ou menos.

## Decisões registradas

- **Tabela de trava em vez de índice único parcial.** Um índice
  `UNIQUE (companyId, job) WHERE status = 'RUNNING'` resolveria a atomicidade,
  mas o Prisma 5 não representa índice parcial no `schema.prisma`. O job
  `db-migrations` do plano 034 roda `migrate diff --exit-code` entre o banco
  migrado e o schema. Com o índice parcial, esse job ficaria vermelho para
  sempre, e quem gerasse uma migration depois receberia um `DROP INDEX`
  silencioso. A tabela fica inteira no schema.
- **O backfill (`SYNC`) fica fora da faixa.** Ver "Fora do escopo".
- **60 minutos com batimento** para NIGHTLY e REFRESH. Os outros jobs continuam
  com 15 minutos e sem batimento, como hoje.

## Notas de manutenção

- Job novo que escreva nas mesmas tabelas do sync entra em `SYNC_LANE`.
- Para liberar à mão uma trava presa, rode no Shell do Render um script com
  `intelJobLock.updateMany({ where: { companyId, lane }, data: { lockedUntil: null } })`.
  Nunca apague a linha.
- O plano 042 (Prisma 6) não muda nada aqui.
