# Plano 040: As métricas e o relatório semanal do piloto saem do painel e vão para a API

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte; não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/web/src/app/api/ apps/web/src/lib/metrics/ apps/web/src/lib/email/ apps/web/src/emails/ apps/web/src/lib/pilot-auth.ts apps/web/vercel.json apps/web/package.json "apps/web/src/app/(admin)/piloto/page.tsx" apps/api/src/modules/pilot/ apps/api/src/lib/env.ts apps/api/src/app.ts packages/db/prisma/schema.prisma`
> O 032 pode ter mexido em `api/cron/weekly-report/route.ts` e em
> `pilot-auth.ts`. Isso é esperado: este plano aposenta os dois. Qualquer outra
> mudança nesses caminhos, releia o trecho antes de seguir.

## Status

- **Prioridade**: P3
- **Esforço**: M
- **Risco**: MED. Troca de casa um e-mail que vai para clientes reais toda
  segunda-feira. O risco é mandar em dobro ou não mandar. A ordem de
  publicação abaixo cuida disso.
- **Depende de**: 032. O 032 fecha o cron do web enquanto ele existe; este
  plano o remove. Fazer na ordem evita dois PRs no mesmo arquivo.
- **Categoria**: arquitetura / correctness
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: sim. Uma coluna anulável, `pilots."weeklyReportWeek"`.

## Por que isso importa

O painel web é o único lugar fora da API que fala direto com o banco de
produção. São quatro arquivos com `import { prisma } from '@addere/db'`: as
rotas `api/pilot/[pilotId]/metrics`, `api/pilot/[pilotId]/export` e
`api/cron/weekly-report`, mais a `lib/metrics/pilot.ts`. Só por causa delas:

- o **Vercel guarda a `DATABASE_URL` de produção** e o build do web roda
  `prisma generate`;
- o painel tem uma **segunda regra de autorização**, a `lib/pilot-auth.ts`.
  Ela aceita o `CRON_SECRET` ou valida o Bearer chamando `/auth/me`, fora do
  `requireSuperAdmin` da API;
- o painel carrega `resend` e `@react-email/components`. O segundo é o que
  segura o painel no React 18 (plano 041).

As métricas também têm defeitos de cálculo:

- **A "semana anterior" é, na verdade, as últimas duas semanas.** Toda
  consulta de `lib/metrics/pilot.ts` tem só limite inferior
  (`occurredAt: { gte: since }`). Chamada com `now - 14d`, ela soma a semana
  atual junto. O relatório semanal e o painel comparam a semana com um número
  que a contém.
- **O período depende da hora em que o cron rodou**: `now - 7d` até `now`.
- **"Pedidos por dia" usa o dia em UTC**
  (`occurredAt.toISOString().slice(0, 10)`). Pedido feito depois das 21h em
  São Paulo cai no dia seguinte.
- **A atividade por vendedor faz 5 consultas por vendedor.**
- **O e-mail não confere o `{ error }` do Resend.** Uma recusa vira
  "enviado" na resposta do cron.

## Estado atual

- `apps/web/vercel.json`: `crons: [{ "path": "/api/cron/weekly-report", "schedule": "0 8 * * 1" }]`,
  segunda às 08:00 UTC (05:00 em Brasília). O mesmo arquivo tem os headers de
  segurança, que **ficam**.
- `apps/web/src/app/api/cron/weekly-report/route.ts`:
  - `:12`: `authorized = authHeader === \`Bearer ${expected}\` || manualSecret === expected`;
  - `:18-30`: pilotos `ACTIVE` com os e-mails dos `ADMIN` ativos da empresa;
  - `:42`: `sendWeeklyReport(pilot.id, recipients)`.
- `apps/web/src/lib/email/sendWeeklyReport.ts` (115 linhas):
  - `:56-60`: `weekStart = now - 7d` e `prevWeekStart = now - 14d`;
  - `:62-69`: as seis consultas, todas com só limite inferior;
  - `:109-114`: `resend.emails.send({ from: 'Addere Pilot <piloto@addere.com.br>', … react: WeeklyPilotReport({ report }) })`,
    sem ler o retorno;
  - `generateHighlights` (`:14-46`) e `weekNumber` (`:6-12`) são funções puras.
- `apps/web/src/lib/metrics/pilot.ts` (241 linhas):
  - `orderCompletionStats`, `syncSuccessRate` e `avgQueueDuration`, com
    `occurredAt: { gte: since }`;
  - `getFullDashboardMetrics`: `todayStart.setHours(0, 0, 0, 0)` usa o fuso
    do servidor (UTC na Vercel). `repActivity` faz 5 consultas por vendedor
    dentro de um `Promise.all`. `dailyOrders` usa chave UTC.
- `apps/web/src/app/api/pilot/[pilotId]/export/route.ts`:
  - `:11-13`: o `since` vem da query string, sem validação. Uma data inválida
    vira `Invalid Date` e erro 500;
  - `:21-38`: CSV com as colunas `data, representante, duracao_ms,
    valor_total, itens, foi_offline`.
- `apps/web/src/lib/pilot-auth.ts`: `CRON_SECRET`, ou Bearer validado em
  `${NEXT_PUBLIC_API_URL}/auth/me` exigindo `SUPERADMIN`.
- `apps/web/src/app/(admin)/piloto/page.tsx`:
  - `:63`: a lista já usa a API (`api.get('/admin/pilots')`);
  - `:298`: `axios.get(\`/api/pilot/${pilotId}/metrics\`, { headers: { Authorization: … } })`;
  - `:400`: o export, com `responseType: 'blob'`.

  Os dois usam o `axios` puro, sem o interceptor de 401. Quando o access token
  vence (8h), a tela quebra em vez de renovar.
- `apps/web/package.json`:
  - `"build": "prisma generate --schema=../../packages/db/prisma/schema.prisma && next build"`;
  - dependências `@addere/db`, `@react-email/components ^0.0.22` e
    `resend ^4.0.0`.
- `apps/web/.env.local.example`: tem `RESEND_API_KEY` e `CRON_SECRET`.
- `apps/web/src/lib/brand-tokens.ts:20`: cita o `WeeklyPilotReport.tsx` num
  comentário.
- `apps/web/src/emails/WeeklyPilotReport.tsx:263`: o botão do e-mail aponta
  para `${NEXT_PUBLIC_APP_URL}/piloto`.
- **API**:
  - `apps/api/src/modules/pilot/pilot.routes.ts` é registrada sem prefixo
    (`app.ts:120`);
  - `GET /admin/pilots` (`:136`) e `GET /admin/pilots/:id` (`:155`), as duas
    com `preHandler: requireSuperAdmin`.
- **Molde do agendador**: `apps/api/src/modules/billing/jobs/billing-scheduler.ts`.
  - É ligado por env: `BILLING_JOBS_ENABLED`, em `lib/env.ts:40`, com
    `z.enum(['true', 'false']).default('false')`;
  - roda de hora em hora (`TICK_MS`, `:22`) e nunca lança;
  - usa `isTransientDbError`;
  - é iniciado em `app.ts:146` (`initBillingScheduler()`).
- **Molde do e-mail**:
  - `apps/api/src/lib/email-layout.ts`: `renderEmail(content)` em `:240`
    (cabeçalho da marca), `escapeHtml` em `:53` e `htmlToText` em `:63`;
  - `apps/api/src/modules/billing/billing-mailer.ts`:
    `sendBillingEmailThenRecord` (`:223`) envia com `idempotencyKey` e só
    grava depois de o Resend aceitar. O comentário de `:200-222` explica por
    que essa ordem é a certa.
- **Data em São Paulo**: `apps/api/src/modules/intelligence/engine/business-days.ts`
  tem `ymdSaoPaulo` (`:11`), `addDaysYmd` (`:53`) e `mondayOf` (`:67`). Use
  esses; não escreva outro.

## Impacto nos clientes

- **Quem é afetado**:
  - os administradores (`ADMIN` ativo) das empresas com piloto `ACTIVE`, que
    recebem o e-mail de segunda;
  - o `SUPERADMIN` (Addere), que usa a tela Piloto.

  Nenhum vendedor e nenhuma tela do app.
- **O que muda de forma visível**:
  - **O e-mail ganha o layout da marca** (cabeçalho azul-marinho com o
    símbolo), o mesmo de contrato e fatura. O remetente continua
    `Addere Pilot <piloto@addere.com.br>`, e o assunto, o mesmo. O botão
    passa a abrir o painel na home do papel, e não `/piloto`, que o `ADMIN`
    não pode abrir.
  - **O período passa a ser a semana anterior inteira**, de segunda 00:00 a
    domingo 23:59 em São Paulo. Hoje é "as 168 horas antes do cron".
  - **Os números da "semana anterior" e os deltas mudam**, porque passam a ser
    a semana anterior de fato, e não as duas últimas somadas. É correção, mas
    vai parecer diferente. Avise quem acompanha o piloto (ver "Notas de
    manutenção").
  - **"Pedidos por dia" no painel** passa a contar pelo dia de São Paulo.
  - **O CSV exportado** tem as mesmas colunas. A diferença é que um valor que
    começa com `=`, `+`, `-` ou `@` ganha um `'` na frente, para o Excel não o
    executar como fórmula.
- **Compatibilidade com o app antigo**: nenhuma mudança. O app só grava
  eventos em `POST /pilot/events`, e essa rota não muda.
- **Pré-checagem do plano 019**: antes do deploy da API, rode no Shell do
  Render `npm run impact:check -w @addere/api -- --section 032` e cole a saída
  no PR.
  - **Zero pilotos `ACTIVE`**: nenhum cliente recebe nada. Siga sem cuidado
    extra de data.
  - **Algum piloto `ACTIVE`** (a seção marca `ATENÇÃO` informativo): siga a
    ordem de publicação à risca e anote quem são. Na segunda seguinte à
    virada, confira no painel do Resend que cada empresa recebeu **um**
    e-mail.
- **Ordem de publicação**:
  1. **API** (PR 1: passos 1 a 6) com `PILOT_WEEKLY_REPORT_ENABLED=false` no
     Render, de staging e de produção. A migration vai junto. Nada é
     enviado ainda.
  2. **Web** (PR 2: passos 7 a 9). A tela passa a usar a API, e o cron sai do
     `vercel.json`. A partir daqui o painel não manda mais e-mail.
  3. **Ligar** `PILOT_WEEKLY_REPORT_ENABLED=true` no Render (produção)
     **num dia entre terça e domingo**. O job só envia às segundas, das 05:00
     às 23:59 de São Paulo, então a primeira segunda depois da virada sai só
     da API. Não ligue numa segunda: se o cron do web já tiver rodado naquele
     dia, a empresa recebe dois e-mails.
  4. Depois de uma segunda com envio confirmado, apague `DATABASE_URL`, `DATABASE_URL_DIRECT`,
     `RESEND_API_KEY` e `CRON_SECRET` das variáveis do projeto web na
     Vercel. Quem faz é o operador, não o executor.
- **Como reverter**:
  - **E-mail**: `PILOT_WEEKLY_REPORT_ENABLED=false` no Render. O Render
    reinicia sem build e para de enviar.
  - **Tela**: reverta o PR 2 na Vercel ("Instant Rollback" do deploy
    anterior). As rotas antigas voltam, mas só funcionam se as variáveis do
    passo 4 ainda existirem. Por isso o passo 4 espera uma segunda
    confirmada.
  - **A coluna `weeklyReportWeek` fica**: ela é anulável e ninguém mais a lê.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes do piloto (API) | `cd apps/api && npx vitest run src/modules/pilot` | todos passam |
| Todos os testes da API | `cd apps/api && npx vitest run` | todos passam (1706 na base, mais os novos) |
| Testes do web | `cd apps/web && npx vitest run` | todos passam (311 na base, menos os de `pilot-auth`) |
| SQL da migration | `cd packages/db && npx prisma migrate diff --from-schema-datamodel <schema antes> --to-schema-datamodel prisma/schema.prisma --script` | só `ALTER TABLE "pilots" ADD COLUMN "weeklyReportWeek" TEXT;` |
| Build da API | `npm run build:api` | exit 0 |
| Build do web | `npm run build:web` | exit 0 (precisa de `apps/web/.env.local`, copiado do `.env.local.example`) |
| Sobra de Prisma no web | `grep -rn "@addere/db\|@prisma/client" apps/web/src apps/web/package.json` | vazio no fim do PR 2 |

## Escopo

**Dentro do escopo, PR 1 (API)**:

- `apps/api/src/modules/pilot/pilot-metrics.ts` (criar)
- `apps/api/src/modules/pilot/pilot-report.ts` (criar): período, conteúdo e
  envio
- `apps/api/src/modules/pilot/pilot-report-scheduler.ts` (criar)
- `apps/api/src/modules/pilot/pilot.routes.ts`: duas rotas novas
- `apps/api/src/modules/pilot/__tests__/` (criar): `pilot-metrics.test.ts`,
  `pilot-report.test.ts`, `pilot-routes.test.ts`
- `apps/api/src/lib/env.ts` e `apps/api/.env.example`:
  `PILOT_WEEKLY_REPORT_ENABLED`
- `apps/api/src/app.ts`: uma linha no `onReady`
- `packages/db/prisma/schema.prisma` e a migration
  `20261211130000_pilot_weekly_report_week`

**Dentro do escopo, PR 2 (web)**:

- `apps/web/src/app/(admin)/piloto/page.tsx`: as duas chamadas
- `apps/web/vercel.json`: só o bloco `crons`
- `apps/web/package.json`: o `build` e três dependências
- `apps/web/.env.local.example`
- `apps/web/src/lib/brand-tokens.ts`: só o comentário de `:20`
- **Remoção (com OK do usuário, passo 9)**:
  - `app/api/cron/weekly-report/route.ts`;
  - `app/api/pilot/[pilotId]/metrics/route.ts`;
  - `app/api/pilot/[pilotId]/export/route.ts`;
  - `lib/metrics/pilot.ts`;
  - `lib/email/sendWeeklyReport.ts`;
  - `emails/WeeklyPilotReport.tsx`;
  - `lib/pilot-auth.ts` e `lib/__tests__/pilot-auth.test.ts`.

**Fora do escopo**:

- `apps/web/src/lib/pilot-metrics.ts` e o teste dele. Esse arquivo é de
  **outra** coisa: métricas da Inteligência (lift, razão). Não confunda com
  `lib/metrics/pilot.ts`.
- `POST /pilot/events` e `POST /pilot/feedback` da API.
- `apps/web/src/app/api/health/route.ts`.
- O teste de matcher em `lib/__tests__/middleware.test.ts`, que cita
  `/api/cron/weekly-report` como caminho. Ele testa o padrão do matcher, não a
  rota, e continua válido.
- Mudar quem recebe o e-mail. Continuam sendo os `ADMIN` ativos da empresa.

## Fluxo de git

- Branch do PR 1: `advisor/040-piloto-na-api`, a partir de `origin/staging`.
- Branch do PR 2: `advisor/040-piloto-na-api-web`, criada a partir de
  `origin/staging` **depois** que o PR 1 for mesclado. Nunca empilhe.
- Commits em português. Exemplos:
  - `feat(pilot): métricas do piloto na API, com semana anterior de verdade`;
  - `feat(pilot): relatório semanal enviado pela API, ligado por env`;
  - `feat(db): pilots.weeklyReportWeek` (migration por último, separada);
  - `refactor(web): tela do piloto usa a API e o painel deixa de falar com o banco`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: `pilot-metrics.ts` na API, com janela fechada

Porte de `apps/web/src/lib/metrics/pilot.ts`, com estas diferenças:

- Toda função recebe `window: { from: Date; to: Date }` e filtra
  `occurredAt: { gte: window.from, lt: window.to }`.
- `getFullDashboardMetrics(pilotId, now = new Date())`:
  - atual = `[now - 7d, now)`; anterior = `[now - 14d, now - 7d)`;
  - `todayStart` = meia-noite de São Paulo de hoje:
    `new Date(\`${ymdSaoPaulo(now)}T00:00:00-03:00\`)`. São Paulo não tem
    horário de verão desde 2019. Escreva isso num comentário;
  - `dailyOrders`: chave `ymdSaoPaulo(occurredAt)`. Os 14 dias são os 14 dias
    de São Paulo que terminam hoje (`addDaysYmd`);
  - `repActivity` em **3 consultas no total**, não 5 por vendedor:
    ```ts
    const repIds = reps.map((r) => r.id)
    const [byRepType, todayByRep, weekSync] = await Promise.all([
      prisma.pilotEvent.groupBy({
        by: ['repId', 'eventType'],
        where: { pilotId, repId: { in: repIds } },
        _count: { _all: true },
        _max: { occurredAt: true },
      }),
      prisma.pilotEvent.groupBy({
        by: ['repId'],
        where: { pilotId, repId: { in: repIds }, eventType: 'ORDER_COMPLETED', occurredAt: { gte: todayStart } },
        _count: { _all: true },
      }),
      prisma.pilotEvent.groupBy({
        by: ['repId', 'eventType'],
        where: {
          pilotId,
          repId: { in: repIds },
          eventType: { in: ['ORDER_SYNCED', 'ORDER_SYNC_FAILED'] },
          occurredAt: { gte: current.from, lt: current.to },
        },
        _count: { _all: true },
      }),
    ])
    ```
    - `ordersTotal`: o `_count` de `ORDER_COMPLETED` em `byRepType`;
    - `lastActiveAt`: o maior `_max.occurredAt` entre os tipos do vendedor;
    - `syncRate`: o mesmo cálculo de hoje sobre `weekSync`.
- O tipo de retorno continua `PilotDashboardMetrics`
  (`packages/types/src/index.ts:468`). Não mude o tipo: a tela lê os mesmos
  campos.

**Verificar**: `pilot-metrics.test.ts` (ver "Plano de testes") passa.

### Passo 2: as rotas de métricas e de export

Em `pilot.routes.ts`, depois de `GET /admin/pilots/:id` (`:155`):

- `GET /admin/pilots/:id/metrics`, com `preHandler: requireSuperAdmin`:
  - 404 se o piloto não existir (use `findUnique` antes);
  - se existir, `getFullDashboardMetrics(id)`.
- `GET /admin/pilots/:id/export?since=YYYY-MM-DD`, com
  `preHandler: requireSuperAdmin`:
  - `since` validado com zod (`/^\d{4}-\d{2}-\d{2}$/`). O padrão é 30 dias
    atrás. Data inválida → 400, não 500;
  - mesmas colunas e mesma ordem do web (`export/route.ts:21-38`);
  - **neutralize fórmula**: valor que começa com `=`, `+`, `-` ou `@` ganha
    `'` na frente, antes do escape das aspas;
  - `Content-Type: text/csv; charset=utf-8` e o mesmo `Content-Disposition`
    de hoje.

**Verificar**: `pilot-routes.test.ts`, com `app.inject`, no molde de
`auth/__tests__/refresh-csrf.test.ts`:

- sem token → 401;
- `ADMIN` → 403;
- `SUPERADMIN` → 200;
- `since=abc` → 400;
- nome `=HYPERLINK(...)` → sai `'=HYPERLINK(...)`.

### Passo 3: o conteúdo e o período do relatório

`pilot-report.ts`, com funções puras primeiro:

- `reportWeek(now)`: devolve a semana **anterior completa** em São Paulo:
  ```ts
  { key: '2026-12-07',            // a segunda-feira da semana relatada (ymd)
    current: { from, to },         // [seg 00:00, seg seguinte 00:00) em SP
    previous: { from, to } }       // a semana antes dela
  ```
  Para calcular, use `mondayOf(ymdSaoPaulo(now))` e volte 7 dias.
- `isReportDue(now)`: `true` só se, em São Paulo, for segunda-feira **e**
  passar das 05:00. Use `Intl.DateTimeFormat` com `timeZone:
  'America/Sao_Paulo'`, no molde de `spParts` em
  `intelligence/jobs/scheduler.ts:26-30`.
- Porte `generateHighlights` e `weekNumber` **sem mudar o texto**. O
  `weekNumber` passa a ser o da semana relatada, não o de `now`.
- `renderWeeklyReport(data)`: monta `renderEmail({...})` com:
  - `tag: 'Piloto'`;
  - `heading: \`Semana ${n}: ${clientName}\``;
  - `preheader` com o total de pedidos;
  - `details` com os cinco indicadores (atual e anterior);
  - parágrafos com os destaques;
  - os comentários negativos **escapados com `escapeHtml`**, porque são
    texto livre do vendedor;
  - `action: { label: 'Abrir o painel', url: webUrl('/') }`, com `webUrl` de
    `apps/api/src/lib/web-url.ts`. Hoje o botão leva a `/piloto`
    (`WeeklyPilotReport.tsx:263`), mas essa tela é só do `SUPERADMIN`
    (`app/(admin)/layout.tsx:125-130`, `requires: 'superadmin'`). O `ADMIN`
    que recebe o e-mail caía numa tela que não abre. A raiz `/` escolhe a
    home pelo papel;
  - `reason: 'Você recebe este e-mail porque administra uma empresa em piloto do Addere.'`.

  O assunto continua `Relatório semanal — ${clientName} — Semana ${n}`.

**Verificar**: `pilot-report.test.ts` cobre:

- `reportWeek` numa segunda às 05:10, num domingo às 23:50 e numa segunda às
  02:00 UTC (que em São Paulo ainda é domingo);
- `isReportDue` de cada dia da semana;
- comentário com `<script>` sai escapado.

### Passo 4: envio idempotente

Ainda em `pilot-report.ts`:

```ts
export async function sendWeeklyPilotReports(now = new Date()): Promise<Summary>
```

1. Se `!isReportDue(now)`, devolve sem fazer nada.
2. `week = reportWeek(now)`. Busque os pilotos `ACTIVE` com
   `weeklyReportWeek` diferente de `week.key` (ou nulo), junto com os e-mails
   dos `ADMIN` ativos. É a mesma consulta de `weekly-report/route.ts:18-30`.
3. Para cada piloto:
   1. Sem destinatário: conte em `skipped` e siga.
   2. Monte o relatório (`pilot-metrics` com `week.current` e
      `week.previous`).
   3. Envie com o Resend, como em `billing-mailer.ts:247-250`:
      ```ts
      const { error } = await resend.emails.send(
        { from: 'Addere Pilot <piloto@addere.com.br>', to, subject, html, text },
        { idempotencyKey: `pilot-weekly:${pilot.id}:${week.key}` }
      )
      ```
   4. Com `error` ou exceção: `captureError` só com o **nome** do erro (nunca
      o destinatário; ver `billing-mailer.ts:255-260`) e siga **sem gravar**.
      O próximo tick tenta de novo.
   5. Só **depois** de o Resend aceitar, grave
      `pilot.updateMany({ where: { id, OR: [{ weeklyReportWeek: null }, { weeklyReportWeek: { not: week.key } }] }, data: { weeklyReportWeek: week.key } })`.
4. Devolva `{ sent, skipped, failed }`.

Por que enviar antes de gravar: se o processo cair entre os dois, o tick
seguinte reenvia com o **mesmo** `idempotencyKey`, e o Resend devolve o envio
anterior em vez de mandar outro. A chave vale 24 horas. Se a ordem fosse a
inversa, o relatório daquela semana se perderia.

Sem `RESEND_API_KEY`, devolva `skipped` para todos, sem lançar. É o mesmo
comportamento do `billing-mailer`.

**Verificar** (`pilot-report.test.ts`, com `vi.mock('resend')`):

- envia uma vez e grava a semana;
- num segundo tick na mesma segunda, não envia, porque o filtro da consulta
  já exclui o piloto;
- Resend devolve `{ error }` → não grava;
- sem destinatário → `skipped`;
- numa terça → não faz nada.

### Passo 5: agendador ligado por env

`pilot-report-scheduler.ts` no molde de `billing-scheduler.ts`:

- `TICK_MS = 3_600_000`, de hora em hora;
- roda um tick no boot;
- nunca lança;
- erro de banco transitório (`isTransientDbError`) só vai para o log;
- `isPilotReportSchedulerEnabled(e)`: `e.NODE_ENV !== 'test' && e.PILOT_WEEKLY_REPORT_ENABLED === 'true'`.
  Desligado, loga `[pilot-report] desligado (PILOT_WEEKLY_REPORT_ENABLED=false)`.

Em `lib/env.ts`, logo depois de `BILLING_JOBS_ENABLED` (`:40`):
`PILOT_WEEKLY_REPORT_ENABLED: z.enum(['true', 'false']).default('false')`.

Em `apps/api/.env.example`, depois do bloco do faturamento, acrescente:

```
# Relatório semanal do piloto (plano 040): segunda-feira, a partir das 05:00
# de São Paulo, para os ADMIN das empresas com piloto ACTIVE. Deixe false na
# sua máquina (o .env local aponta para um banco real).
PILOT_WEEKLY_REPORT_ENABLED=false
```

Em `app.ts`, ao lado de `initBillingScheduler()` (`:146`), chame
`initPilotReportScheduler()`.

**Verificar**: o teste do `isPilotReportSchedulerEnabled` segue o do billing.
`npx vitest run src/modules/pilot` passa.

### Passo 6: a migration (último commit do PR 1)

Em `model Pilot` (`schema.prisma:474`), depois de `status`:

```prisma
  /// Segunda-feira (ymd, São Paulo) da última semana cujo relatório saiu (plano 040)
  weeklyReportWeek String?
```

Gere o SQL com o comando da tabela. O `<schema antes>` sai de
`git show origin/staging:packages/db/prisma/schema.prisma`. Grave em
`packages/db/prisma/migrations/20261211130000_pilot_weekly_report_week/migration.sql`.
Use um timestamp maior que o da última migration da pasta.

**Verificar**:

- o SQL é **só** o `ALTER TABLE "pilots" ADD COLUMN "weeklyReportWeek" TEXT;`;
- `npx prisma generate` roda;
- `npm run type-check` sai com 0;
- **num Postgres descartável na porta 5433** (nunca na 5432, que é do
  `prenotaia-postgres`), o `migrate deploy` aplica tudo e o
  `migrate diff --from-url … --to-schema-datamodel … --exit-code` sai com 0.

### Passo 7 (PR 2): a tela usa a API

Em `piloto/page.tsx`:

- `:296-302`: `queryFn: () => api.get(\`/admin/pilots/${pilotId}/metrics\`).then((r) => r.data)`;
- `:400-403`: `api.get(\`/admin/pilots/${pilotId}/export\`, { params: { since }, responseType: 'blob' })`;
- remova o `import axios` e o `getAccessToken` se não sobrar nenhum uso. O
  `api` já injeta o token e renova no 401.

**Verificar**: com a API do PR 1 rodando localmente e `npm run dev` no web,
entre como `SUPERADMIN`, abra um piloto e confira que os cards, o gráfico e a
tabela de vendedores aparecem. Clique em exportar: o CSV baixa.

### Passo 8 (PR 2): tirar o cron e as dependências

- `vercel.json`: remova o bloco `crons`. **Mantenha** os headers.
- `apps/web/package.json`:
  - `"build": "next build"`;
  - remova `@addere/db`, `@react-email/components` e `resend`.
- Rode `npm install` na raiz para atualizar o `package-lock.json`.
- `.env.local.example`: remova `RESEND_API_KEY`, `CRON_SECRET`,
  `DATABASE_URL`, `DATABASE_URL_DIRECT` e `NEXT_PUBLIC_APP_URL`, com os
  comentários deles. O comentário da `DATABASE_URL` diz que ela existe só para
  as rotas do Prisma; o do `NEXT_PUBLIC_APP_URL`, que ele existe só para o
  link do e-mail. Antes de remover, confirme com
  `grep -rn "NEXT_PUBLIC_APP_URL" apps/web/src` que não sobrou uso.
- `brand-tokens.ts:20`: troque a menção a `WeeklyPilotReport.tsx` por "os
  e-mails da API usam `apps/api/src/lib/email-layout.ts`".

### Passo 9 (PR 2): remoção dos arquivos, **com confirmação**

O `CLAUDE.md` proíbe apagar arquivo sem confirmar com o usuário. Liste os
arquivos do escopo ("Remoção") e **peça o OK do operador antes** do `git rm`.
Sem OK, é PARADA: o PR 2 pode ir sem a remoção, porque as rotas antigas
ficam mortas mas inofensivas.

Com o OK, rode `git rm` nos oito arquivos.

**Verificar**:

- o `grep` de "Sobra de Prisma no web" vem vazio;
- `npm run type-check`, `npm run lint` e `cd apps/web && npx vitest run`
  passam;
- `npm run build:web` sai com 0, sem `prisma generate` no log.

## Plano de testes

- `pilot-metrics.test.ts`, com `prismaMock`:
  - as janelas são passadas com `gte` **e** `lt`;
  - `dailyOrders` põe um evento das 22:30 de São Paulo (01:30 UTC do dia
    seguinte) no dia certo;
  - `repActivity` faz exatamente 3 chamadas a `pilotEvent.groupBy` para 10
    vendedores.
- `pilot-report.test.ts`: os casos dos passos 3 e 4.
- `pilot-routes.test.ts`: os casos do passo 2.
- **Web**: os 311 testes, menos os do `pilot-auth.test.ts` removido.
- **Verificação final**:
  - `cd apps/api && npx vitest run` e `cd apps/web && npx vitest run` passam;
  - `npm run type-check` e `npm run lint` saem com 0;
  - `npm run build:api` e `npm run build:web` saem com 0.

## Critérios de conclusão

- [ ] PR 1: as rotas novas respondem só a `SUPERADMIN`; o relatório nasce desligado
- [ ] PR 1: migration num commit separado, o último
- [ ] PR 2: nenhum `@addere/db` nem `@prisma/client` no web; o `build` não roda `prisma generate`
- [ ] PR 2: `vercel.json` sem `crons` e com os headers intactos
- [ ] Remoção feita só com o OK do usuário (ou registrada como pendente no PR)
- [ ] `npm run type-check`, `npm run lint`, os testes de API e web e os dois builds passam
- [ ] Linha do 040 atualizada em `plans/README.md`, dizendo em que dia a flag foi ligada

## Condições de PARADA

- O tipo `PilotDashboardMetrics` não comporta a resposta nova sem mudar de
  forma. A tela depende dele; reporte antes de mudar o tipo.
- O `groupBy` com `_max` não passa no `type-check`.
- O SQL da migration tem qualquer coisa além do `ADD COLUMN`.
- O operador não confirmou a remoção dos arquivos (passo 9). Siga sem ela e
  registre.
- Na primeira segunda com a flag ligada, alguma empresa recebeu **dois**
  e-mails, ou nenhum, tendo `ADMIN` ativo. Desligue a flag e reporte.

## Notas de manutenção

- **Avise quem acompanha o piloto antes da primeira segunda**: os números da
  "semana anterior" vão mudar porque estavam errados. Antes, eram duas semanas
  somadas.
- O relatório só sai às segundas. Se a API ficar fora a segunda inteira, a
  semana não é enviada, e isso aparece no log. Não há recuperação na terça:
  ela mandaria em dobro numa virada (ver "Ordem de publicação").
- Com o painel sem banco, o plano 042 (Prisma 6) só mexe na API e no
  `packages/db`.
- O plano 041 (React 19 no painel) depende deste: o `@react-email/components`
  é o que sai daqui.
