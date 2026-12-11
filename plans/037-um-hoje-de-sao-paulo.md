# Plano 037: Um "hoje" de São Paulo só, para a API, o painel e o app

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- packages/types/src/ apps/api/src/modules/intelligence/engine/business-days.ts apps/api/src/modules/intelligence/jobs/ apps/api/src/modules/intelligence/agent/limits.ts apps/api/src/modules/intelligence/agent/plan-summary.job.ts apps/api/src/modules/intelligence/admin/health.service.ts apps/api/src/modules/intelligence/sync/goals.service.ts apps/api/src/modules/intelligence/protheus-sql/placeholders.ts apps/api/src/modules/billing/ apps/api/src/modules/sync/utils.ts apps/web/src/lib/ apps/web/src/emails/ 'apps/web/src/app/(admin)/' apps/mobile/src/utils/calendar.ts apps/mobile/src/utils/visitHistory.ts apps/mobile/src/screens/HojeScreen.tsx`
>
> A lista é longa porque o plano toca muitos arquivos com troca pequena.
>
> Diferenças esperadas, de outros planos:
> - 022: cria `formatDateDDMMYYYYSaoPaulo` em `sync/utils.ts` e mexe em
>   `goals.service.ts`/`metas.sync.ts`;
> - 019: cria `impact-check`;
> - 023: telas de usuários no painel.
>
> Rode também o inventário do passo 0. Ele mostra **toda** ocorrência atual,
> inclusive as que entraram depois deste plano. Trecho de "Estado atual" que
> mudou de lógica (não só de linha) é deriva: compare e, se não bater, PARE.

## Status

- **Prioridade**: P3
- **Esforço**: M (muitos arquivos, cada um com troca pequena)
- **Risco**: LOW. Quase tudo é troca de implementação com a mesma saída,
  provada pelos testes de hoje sem mudar asserção. As quatro correções de
  comportamento estão isoladas no passo 3.
- **Depende de**: 022. Ele cria o formatador da emissão em São Paulo, que este
  plano passa a montar sobre a função única.
- **Categoria**: tech-debt + bug
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: **sim, só JavaScript**: sai por OTA, sem build
- **Migration**: não

## Por que isso importa

O produto inteiro conta o dia e o mês de São Paulo: plano do dia, meta, teto
de IA, competência da fatura, noturno. Hoje essa conta está escrita **mais de
20 vezes**: um `Intl.DateTimeFormat` com `timeZone: 'America/Sao_Paulo'` em
cada módulo, mais 5 lugares com o fuso fixo `-03:00` dentro de uma string.

Isso causa dois problemas:

1. **Onde alguém esqueceu, o dia é o de Londres.** Quatro lugares contam o dia
   ou o mês em UTC, ou no fuso de quem abre o painel:
   - **app:** quem dá 👍/👎 no plano depois das 21h fica sem poder avaliar o
     plano do dia seguinte;
   - **painel, Saúde da Inteligência:** o "uso de IA no mês" começa às 21h do
     último dia do mês anterior, e não bate com a Gestão nem com o orçamento;
   - **métricas do piloto:** os pedidos das 21h às 23h59 contam no dia
     seguinte, e "pedidos hoje" começa às 21h da véspera;
   - **painel:** dez telas mostram hora no fuso do navegador, contra a regra
     escrita em `apps/web/src/lib/utils.ts:15-16`.
2. **Se o horário de verão voltar, é preciso achar todos os pontos.**
   - O governo chegou a estudar a volta em 2024.
   - O `Intl` segue o fuso sozinho, porque o tzdata é atualizado; os cinco
     `-03:00` fixos, não.
   - Com uma função só, a correção vira uma linha, e um teste impede o sexto
     `-03:00`.

## Estado atual

### Já existe e está certo (só duplicado)

**API:**

| Arquivo | O que faz |
|---|---|
| `apps/api/src/modules/intelligence/engine/business-days.ts:3-13` | `ymdSaoPaulo` → `'AAAAMMDD'` |
| `apps/api/src/modules/intelligence/jobs/scheduler.ts:17-29` | `spParts` → dia e hora |
| `apps/api/src/modules/intelligence/agent/limits.ts:11-21` | `spDayStart`, com `T00:00:00-03:00` em `:20` |
| `apps/api/src/modules/billing/llm-usage.service.ts:27-41` | `spDay` (`:38`); `monthStart` com `-03:00` (`:41`) |
| `apps/api/src/modules/billing/usd-brl.ts:21-26` e `:57` | data da consulta ao BCB; hora da PTAX lida com `-03:00` |
| `apps/api/src/modules/intelligence/admin/health.service.ts:98-114` | `nextNightlyAt`, com `-03:00` em `:110` |
| `apps/api/src/modules/intelligence/sync/goals.service.ts:26-36` | `goalPeriods` → `AAAAMM` |
| `apps/api/src/modules/intelligence/jobs/nightly.ts:22-28` | `isSundaySaoPaulo` |
| `apps/api/src/modules/intelligence/agent/plan-summary.job.ts:59-63` e `:181-183` | hora de exibição; `-03:00` |
| `apps/api/src/modules/intelligence/protheus-sql/placeholders.ts:199-209` | `formatDateYmdSaoPaulo` |
| `apps/api/src/modules/billing/contract-email.ts:12-22` | formatador de exibição |
| `apps/api/src/modules/sync/utils.ts` | `formatDateDDMMYYYYSaoPaulo`, criado pelo 022 |

**Tipos (`packages/types/src/billing.ts`):**

| Trecho | O que faz |
|---|---|
| `:28-40` | `civilDateInSaoPaulo` (privada) |
| `:56-58` e `:75-86` | UTC−3 fixo por `Date.UTC(…, 3)`, com o aviso "se voltar a ter, revise aqui" |

**Painel:**

| Arquivo | O que faz |
|---|---|
| `apps/web/src/lib/intel-helpers.ts:111-118` | `todayInSaoPaulo` |
| `apps/web/src/lib/utils.ts:17` | `BRAZIL_TIME_ZONE` |
| `apps/web/src/lib/contract-ui.ts:52-72` | `formatDateTimeBrasilia` |
| `seller-goal.ts:45`, `team-map.ts:97`, `visit-history.ts:7`, `billing-dashboard.ts:188`, `billing-ui.ts:310`, `llm-usage-ui.ts:70` (em `apps/web/src/lib/`) e `apps/web/src/app/(admin)/gestao/clientes/LlmUsageModal.tsx:730` | literal `'America/Sao_Paulo'` |

**App:**

| Arquivo | O que faz |
|---|---|
| `apps/mobile/src/utils/calendar.ts:3-21` | `saoPauloYmd`, com recaída no relógio local se o `Intl` falhar |
| `apps/mobile/src/utils/visitHistory.ts:116` | literal `'America/Sao_Paulo'` |

### Está errado

1. **`apps/mobile/src/screens/HojeScreen.tsx:49` e `:56`:** o 👍/👎 do plano
   compara dias em UTC.

   ```ts
   setFeedbackGiven(at ? at.slice(0, 10) === new Date().toISOString().slice(0, 10) : false)
   // ...
   AsyncStorage.setItem(PLAN_FEEDBACK_KEY, new Date().toISOString())
   ```

   Avaliado às 22h, grava a data de amanhã em UTC. No dia seguinte, até as
   21h, o app acha que já avaliou e esconde os botões.

2. **`apps/web/src/lib/metrics/pilot.ts`** (roda no servidor do Next, em UTC):
   - `:113` e `:121`: agrupam os pedidos por `toISOString().slice(0, 10)`;
   - `:135-136`: `todayStart.setHours(0, 0, 0, 0)` é a meia-noite do servidor,
     21h da véspera em São Paulo;
   - usado por `apps/web/src/app/api/pilot/[pilotId]/metrics/route.ts` e
     `apps/web/src/lib/email/sendWeeklyReport.ts`.

3. **`apps/api/src/modules/intelligence/admin/health.service.ts:209`:** mês em
   UTC.

   ```ts
   const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
   ```

   `llm-usage.service.ts` e o orçamento (`limits.ts`) usam o mês de São Paulo.

4. **`apps/web/src/app/(admin)/piloto/CreatePilotModal.tsx:50-51`:** o início
   padrão do piloto é o dia UTC; depois das 21h, sugere amanhã.

5. **Hora no fuso do navegador** (`toLocaleString('pt-BR')` ou
   `toLocaleDateString('pt-BR')` sem `timeZone`), em `apps/web/src/`:
   - `app/(admin)/empresas/[id]/tabs/LogsTab.tsx:53`;
   - `app/(admin)/empresas/[id]/tabs/OrdersTab.tsx:92` e `:230`;
   - `app/(admin)/inteligencia/consultas/[name]/page.tsx:290`, `:306`, `:309`
     e `:452`;
   - `app/(admin)/inteligencia/premissas/page.tsx:251` e `:278`;
   - `app/(admin)/inteligencia/saude/page.tsx:151` e `:249`;
   - `emails/WeeklyPilotReport.tsx:121-122`: renderizado no servidor, em UTC.

### Convenções

- `packages/types` não tem build: o `exports` aponta para `src/index.ts`. API,
  painel e app já importam dele; o app importa `productPriceForUf`, por
  exemplo.
- O molde de módulo puro compartilhado é `packages/types/src/reais-por-extenso.ts`,
  testado em `apps/api/src/modules/billing/__tests__/reais-por-extenso.test.ts`.
- Os testes de hoje que fixam essas funções são:
  - `business-days.test.ts`, `health.test.ts`, `plan-summary.test.ts`,
    `placeholders.test.ts`, `goals.test.ts`, `billing-rules.test.ts` e
    `dashboard.test.ts`, na API;
  - `intel-helpers.test.ts` e `billing-ui.test.ts`, no painel;
  - `calendar.test.ts`, no app.

  Todos têm de continuar verdes **sem mudar asserção**.

## Impacto nos clientes

- **Quem é afetado:** toda empresa, mas **só nas quatro correções**. Todo o
  resto troca a implementação e mantém a mesma saída.
- **O que muda de forma visível:**
  - **app:** quem avalia o plano à noite volta a poder avaliar o do dia
    seguinte;
  - **painel, Saúde da Inteligência:** o "uso de IA no mês" passa a contar a
    partir da 0h de São Paulo do dia 1, e bate com a Gestão e com o orçamento.
    Nos primeiros dias depois do deploy, o número pode cair em relação ao que
    se via antes, porque deixa de contar as últimas 3h do mês anterior;
  - **métricas e e-mail semanal do piloto:** o pedido das 21h às 23h59 conta
    no dia certo, e "pedidos hoje" começa à 0h de São Paulo. Anote no PR a
    data do deploy: a série diária muda nesse corte;
  - **painel:** as datas com hora aparecem no horário de Brasília para todo
    mundo. Para quem está em São Paulo, nada muda; para quem abre de Manaus,
    Cuiabá, Rio Branco ou do exterior, a hora passa a ser a de Brasília, como
    o resto do painel.
- **Nada no Protheus nem na fatura muda:**
  - a emissão do pedido (022), a competência e o vencimento dão o mesmo
    resultado;
  - os testes de `billing-rules.test.ts`, `dashboard.test.ts` e do 022 provam.
- **App antigo nos aparelhos:** nenhum contrato de API muda.
- **Valor já gravado no aparelho:** `PLAN_FEEDBACK_KEY` continua gravando o
  instante ISO, e a comparação nova lê os valores antigos.
- **Pré-checagem:** nenhuma seção do `impact:check` (plano 019) se aplica.
  A garantia de que nada além das quatro correções muda são os testes de hoje,
  sem mudar asserção.
- **Ordem de publicação:** API, painel e app são independentes entre si.
  - A API e o painel vão quando a PR entrar.
  - O OTA vai no próximo lote (pode ir junto com 021/026/030/036).
- **Como reverter:**
  - **API:** reverta o commit, ou use o rollback do Render para o deploy
    anterior;
  - **Painel:** promova o deploy anterior na Vercel;
  - **App:** publique de novo o grupo de update anterior
    (`npx eas-cli@latest update:republish --help`), ou publique o commit
    anterior com o comando de `apps/mobile/docs/DEPLOY_CHECKLIST.md`, seção
    "Publicação OTA". São as três variáveis `EXPO_PUBLIC_API_URL`,
    `EXPO_PUBLIC_APP_ENV` e `EXPO_PUBLIC_APP_VERSION`, mais o segundo OTA só
    Android enquanto houver build 22.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Inventário | o comando do passo 0 | 30 linhas na base; depois do passo 4, só `packages/types/src/sao-paulo.ts` |
| Tipos | `npm run type-check` (raiz) | exit 0 (api, web e mobile) |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes da API | `cd apps/api && npx vitest run` | todos passam |
| Testes do painel | `cd apps/web && npx vitest run` | todos passam (311 na base, mais os de outros planos, mais os novos) |
| Testes do app | `cd apps/mobile && npx jest src/ --ci` | todos passam |

## Escopo

**Dentro do escopo:**
- `packages/types/src/sao-paulo.ts` (novo), `packages/types/src/index.ts`
  (export) e `packages/types/src/billing.ts` (só `civilDateInSaoPaulo`)
- Os arquivos da API, do painel e do app listados em "Estado atual"
- Testes novos:
  - `apps/api/src/lib/__tests__/sao-paulo.test.ts`;
  - `apps/api/src/lib/__tests__/sao-paulo-guard.test.ts`;
  - `apps/web/src/lib/metrics/__tests__/pilot-days.test.ts`;
  - casos novos em `calendar.test.ts` e `health.test.ts`.

**Fora do escopo:**
- `competenceStartInstant` e `effectiveInstantOfDay`
  (`packages/types/src/billing.ts:56-58` e `:75-86`). São regra de cobrança, já
  com aviso explícito. Ficam como estão; o teste-guarda não os pega, porque
  não usam a string `-03:00`. Registrado nas notas.
- Os `toISOString().slice(0, 10)` aplicados a campos `@db.Date` (ex.:
  `plan.service.ts:144`, `manager.service.ts:135`). Estão **certos**: o Prisma
  devolve meia-noite UTC do dia civil. Não mexa neles.
- Feriados nos dias úteis (`business-days.ts:1`): é outro tema.
- Qualquer mudança de horário dos jobs, do noturno ou do teto de IA.

## Fluxo de git

- Branch: `advisor/037-um-hoje-de-sao-paulo`, a partir de `origin/staging`,
  com o 022 já mergeado.
- PR direto para `staging`.
- Um commit por passo, em português, ex.:
  `refactor(types): dia e mês de São Paulo numa função só`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 0: inventário

Rode e guarde a saída:

```bash
grep -rnE "['\"\`]America/Sao_Paulo['\"\`]|-03:00['\"\`]" --include=*.ts --include=*.tsx apps/api/src apps/web/src apps/mobile/src apps/mobile/app packages/types/src | grep -v "__tests__\|\.test\."
```

Toda linha que ele mostrar tem de estar coberta pelos passos 2 a 4. Para linha nova, que não está
em "Estado atual":

- se for troca de literal pela constante, inclua-a;
- se for lógica diferente, PARE.

**Verificar**: na base `38ad87e` a saída tem 30 linhas, todas nos arquivos
de "Estado atual". O 022 pode ter acrescentado uma, em `sync/utils.ts`.

### Passo 1: o módulo único

Crie `packages/types/src/sao-paulo.ts`, puro e sem dependências, e acrescente
`export * from './sao-paulo'` em `packages/types/src/index.ts`.

```ts
export const SAO_PAULO_TZ = 'America/Sao_Paulo'

export interface ZonedParts {
  year: number; month: number; day: number   // month 1–12
  hour: number; minute: number; second: number
  weekday: number                            // 0=dom … 6=sáb
}

/** Partes do relógio de parede do instante no fuso (padrão: São Paulo). */
export function zonedParts(date: Date, timeZone = SAO_PAULO_TZ): ZonedParts
/** 'AAAA-MM-DD' de São Paulo */
export function saoPauloYmd(date: Date = new Date()): string
/** 'AAAAMMDD' de São Paulo (Protheus, plano do dia) */
export function saoPauloYmdCompact(date: Date = new Date()): string
/** 'AAAAMM' de São Paulo (ANOMES, competência) */
export function saoPauloYm(date: Date = new Date()): string
/** Relógio de parede no fuso → instante. Calcula o deslocamento pelo Intl: sem '-03:00' fixo. */
export function zonedWallTimeToInstant(ymd: string, time: string, timeZone = SAO_PAULO_TZ): Date
/** 'AAAA-MM-DD' + 'HH:MM[:SS]' em São Paulo → instante */
export function saoPauloInstant(ymd: string, time = '00:00'): Date
/** 0h de hoje (do instante) em São Paulo */
export function saoPauloDayStart(date: Date = new Date()): Date
/** 0h do dia 1 do mês (do instante) em São Paulo */
export function saoPauloMonthStart(date: Date = new Date()): Date
```

**Regras de implementação:**

- **Formatador:** um `Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', weekday:'short' })`
  por fuso, guardado num `Map`. Leia com `formatToParts`. Use `hourCycle: 'h23'`
  para nunca sair hora `24`.
- **`zonedWallTimeToInstant`:**
  1. `guess = Date.UTC(partes pedidas)`;
  2. `offset = Date.UTC(zonedParts(guess)) - guess`;
  3. `candidato = guess - offset`;
  4. recalcule o `offset` no candidato e, se mudou, use o novo.

  Duas passadas resolvem a virada de horário de verão.
- **Entrada inválida:** `ymd` fora de `AAAA-MM-DD` ou data inexistente lança
  `RangeError`, como `effectiveInstantOfDay`.

**Testes em `apps/api/src/lib/__tests__/sao-paulo.test.ts`:**
- `saoPauloYmd(new Date('2026-12-11T02:30:00Z'))` → `'2026-12-10'`; `'2026-12-11T03:00:00Z'` → `'2026-12-11'`
- `saoPauloYm(new Date('2026-12-01T02:59:00Z'))` → `'202611'`
- `zonedParts(new Date('2026-12-14T02:00:00Z')).weekday` → `0` (domingo, 23h em São Paulo; em UTC já é segunda)
- `saoPauloInstant('2026-12-11').toISOString()` → `'2026-12-11T03:00:00.000Z'`
- `saoPauloInstant('2026-10-29', '13:11:53').toISOString()` → `'2026-10-29T16:11:53.000Z'`
- `saoPauloMonthStart(new Date('2026-12-01T02:00:00Z')).toISOString()` → `'2026-11-01T03:00:00.000Z'`
- **prova do horário de verão:**
  - `zonedWallTimeToInstant('2026-07-01', '00:00', 'America/New_York')` → `'2026-07-01T04:00:00.000Z'`;
  - `zonedWallTimeToInstant('2026-01-15', '00:00', 'America/New_York')` → `'2026-01-15T05:00:00.000Z'`.
- `saoPauloInstant('2026-02-30')` lança `RangeError`

**Verificar**: `cd apps/api && npx vitest run src/lib/__tests__/sao-paulo.test.ts` → passa.

### Passo 2: a API e os tipos usam o módulo (mesma saída)

Troque a implementação e **mantenha o nome exportado** de cada função, para
que chamadores e testes não mudem.

| Arquivo | Troca |
|---|---|
| `business-days.ts:3-13` | `ymdSaoPaulo = saoPauloYmdCompact` (apague `SP_FMT`) |
| `scheduler.ts:17-29` | `spParts` lê `zonedParts` (`dayKey` = `AAAAMMDD`; `hour`) |
| `limits.ts:11-21` | `spDayStart = saoPauloDayStart` |
| `llm-usage.service.ts:27-41` | `spDay = saoPauloYmd`; `monthStart(month)` devolve `saoPauloInstant(month + '-01')` |
| `usd-brl.ts:21-26` | monte `MM-DD-AAAA` a partir de `zonedParts` |
| `usd-brl.ts:57` | `saoPauloInstant(raw.slice(0, 10), raw.slice(11, 19))` |
| `health.service.ts:98-114` | `nextNightlyAt` com `zonedParts` e `saoPauloInstant(ymd, hh + ':00')` |
| `goals.service.ts:26-36` | `goalPeriods` a partir de `saoPauloYm` |
| `nightly.ts:22-28` | `zonedParts(date).weekday === 0` |
| `plan-summary.job.ts:59-63` | `timeZone: SAO_PAULO_TZ` |
| `plan-summary.job.ts:181-183` | `saoPauloInstant` com o `AAAA-MM-DD` montado de `since` |
| `placeholders.ts:199-209` | `formatDateYmdSaoPaulo = saoPauloYmdCompact` |
| `contract-email.ts:12-22` | `timeZone: SAO_PAULO_TZ` |
| `sync/utils.ts` (do 022) | `formatDateDDMMYYYYSaoPaulo` a partir de `zonedParts` |
| `packages/types/src/billing.ts:28-40` | `civilDateInSaoPaulo` devolve `{ year, month, day }` de `zonedParts` |

**Verificar**: `cd apps/api && npx vitest run` → **todos** passam, sem mudar
nenhuma asserção. Confira com
`git diff -- 'apps/api/**/__tests__/**' | grep "^[-+].*expect("`, que não deve
mostrar nada.

### Passo 3: as quatro correções

1. **Saúde da Inteligência (`health.service.ts:209`):**
   - extraia e exporte a função pura `llmMonthStart(now: Date): Date`, que
     devolve `saoPauloMonthStart(now)`, e use-a no lugar da linha;
   - teste em `health.test.ts`:
     `llmMonthStart(new Date('2026-12-01T01:00:00Z')).toISOString()` →
     `'2026-11-01T03:00:00.000Z'`, pois são 22h de 30/11 em São Paulo.
2. **Métricas do piloto (`apps/web/src/lib/metrics/pilot.ts`):**
   - extraia a função pura
     `dailyOrderSeries(events: { occurredAt: Date; metadata: unknown }[], start: Date, days: number)`.
     Ela agrupa por `saoPauloYmd(e.occurredAt)` e monta os `days` dias a
     partir de `saoPauloYmd(start)`, somando dias em `AAAA-MM-DD` sem passar
     pelo fuso do servidor (como `addDays` de `apps/mobile/src/utils/calendar.ts:25-29`);
   - use-a no lugar de `:111-123`;
   - `todayStart` (`:135-136`) passa a ser `saoPauloDayStart(new Date())`.

   **Teste em `apps/web/src/lib/metrics/__tests__/pilot-days.test.ts`:** um
   pedido em `2026-12-11T01:30:00Z` cai em `'2026-12-10'`; a série de 14 dias
   não pula nem repete dia.
3. **👍/👎 do plano (`HojeScreen.tsx:49`):**
   - acrescente em `apps/mobile/src/utils/calendar.ts` a função pura
     `sameSaoPauloDay(iso: string, now: Date = new Date()): boolean`, que
     compara `saoPauloYmd(new Date(iso))` com `saoPauloYmd(now)`;
   - use-a em `:49`. A gravação em `:56` continua o instante ISO, para os
     valores antigos continuarem válidos.

   **Testes em `calendar.test.ts`:**
   - `sameSaoPauloDay('2026-12-11T01:30:00.000Z', new Date('2026-12-11T13:00:00Z'))`
     → `false` (hoje dá `true`: é o defeito);
   - `sameSaoPauloDay('2026-12-11T13:00:00.000Z', new Date('2026-12-12T01:00:00Z'))`
     → `true`.
4. **Início padrão do piloto (`CreatePilotModal.tsx:50-51`):**
   - `startDate: saoPauloYmd()`;
   - `endDate`: 30 dias depois, somados em `AAAA-MM-DD`, com a mesma conta do
     item 2.

**Verificar**: `cd apps/api && npx vitest run`,
`cd apps/web && npx vitest run` e `cd apps/mobile && npx jest src/ --ci` →
todos passam.

### Passo 4: o painel e o app sem literal de fuso

1. **Painel:**
   - `apps/web/src/lib/utils.ts:17`: `BRAZIL_TIME_ZONE = SAO_PAULO_TZ`;
   - `intel-helpers.ts:111-118`: `todayInSaoPaulo = saoPauloYmd`;
   - `contract-ui.ts:52-72`, `seller-goal.ts:45`, `team-map.ts:97`,
     `visit-history.ts:7`, `billing-dashboard.ts:188`, `billing-ui.ts:310`,
     `llm-usage-ui.ts:70` e `LlmUsageModal.tsx:730`: `timeZone: SAO_PAULO_TZ`.
2. **Painel, as telas do item 5 de "Está errado":**
   - **com hora:** `formatDateTimeBrasilia(iso)` de `apps/web/src/lib/contract-ui.ts`;
   - **só data:** `formatDate` de `apps/web/src/lib/utils.ts`, que já trata dia
     civil e instante;
   - **sem cor, componente ou texto novo.**
3. **App:**
   - `calendar.ts:6-21`: dentro do `try`, chame `saoPauloYmd` de
     `@addere/types`. **Mantenha o `catch`** com o relógio local: o app não pode
     quebrar num aparelho com `Intl` reduzido;
   - `visitHistory.ts:116`: `timeZone: SAO_PAULO_TZ`;
   - **no app, o resto do código importa de `src/utils/calendar.ts`, não direto
     de `@addere/types`**, para passar pela recaída.

**Verificar**: `npm run type-check` e `npm run lint` → exit 0. O inventário do
passo 0, rodado de novo, mostra **só** `packages/types/src/sao-paulo.ts`.

### Passo 5: o teste-guarda

Crie `apps/api/src/lib/__tests__/sao-paulo-guard.test.ts`.

1. Ele lê recursivamente `.ts` e `.tsx` de:
   - `apps/api/src`, `apps/web/src`, `apps/mobile/src`, `apps/mobile/app`;
   - `packages/types/src`.

   O caminho parte da raiz do repositório, com `path.resolve(__dirname, '../../../../..')`;
   confira contando as pastas.
2. Ele pula `node_modules`, `.next`, `__tests__`, `*.test.*` e o próprio
   `packages/types/src/sao-paulo.ts`.
3. Ele falha listando `arquivo:linha` de toda ocorrência de:
   - `` /['"`]America\/Sao_Paulo['"`]/ ``;
   - `` /-03:00['"`]/ ``.
4. A mensagem: `"Use SAO_PAULO_TZ / saoPaulo* de @addere/types (plano 037)"`.

**Verificar**:
- `cd apps/api && npx vitest run src/lib/__tests__/sao-paulo-guard.test.ts` → passa;
- acrescente de propósito `const x = 'America/Sao_Paulo'` num arquivo
  qualquer do painel; o teste falha apontando a linha. Desfaça.

## Plano de testes

- **Novos:**
  - `sao-paulo.test.ts` e `sao-paulo-guard.test.ts`, na API;
  - `llmMonthStart` em `health.test.ts`;
  - `pilot-days.test.ts`, no painel;
  - `sameSaoPauloDay` em `calendar.test.ts`.
- **Existentes:** todos verdes **sem mudar asserção**, em especial:
  - `business-days.test.ts`, `goals.test.ts`, `placeholders.test.ts`,
    `plan-summary.test.ts`, `health.test.ts`, `billing-rules.test.ts`,
    `dashboard.test.ts` e os testes do 022, na API;
  - `intel-helpers.test.ts` e `billing-ui.test.ts`, no painel;
  - `calendar.test.ts`, no app.
- **Verificação:** os três comandos de teste da tabela → todos passam.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run`, `cd apps/web && npx vitest run` e `cd apps/mobile && npx jest src/ --ci` saem com 0, com os testes novos
- [ ] O inventário do passo 0 mostra só `packages/types/src/sao-paulo.ts`
- [ ] `git diff 38ad87e..HEAD -- '**/__tests__/**' | grep "^-.*expect("` não mostra nada (nenhuma asserção removida ou trocada)
- [ ] Linha do 037 atualizada em `plans/README.md`

## Condições de PARADA

- O 022 ainda não está na base.
- Algum teste existente precisar mudar de asserção. Neste plano, só os testes
  **novos** fixam comportamento novo; teste antigo vermelho quer dizer que a
  troca mudou uma saída.
- O teste do horário de verão (`America/New_York`) falhar na CI. Significa
  `Node` sem ICU completo: reporte `node --version` do ambiente da CI. A base
  local tem Node 24, com ICU completo.
- O type-check do app acusar que `@addere/types` não resolve
  `sao-paulo.ts` pelo Metro ou pelo Jest. Os outros módulos do pacote
  resolvem; se este não, reporte em vez de mexer no `metro.config.js`.
- O inventário do passo 0 mostrar lógica de fuso que não está neste plano.

## Notas de manutenção

- **Regra daqui em diante:**
  - dia, mês ou hora de São Paulo saem de `@addere/types` (`saoPaulo*`,
    `zonedParts`, `SAO_PAULO_TZ`); no app, via `src/utils/calendar.ts`;
  - o teste-guarda recusa literal novo.
- **Se o horário de verão voltar:**
  - `sao-paulo.ts` já segue o tzdata, sem nada a fazer;
  - revise **à mão** `competenceStartInstant` e `effectiveInstantOfDay`
    (`packages/types/src/billing.ts`), que ficaram com UTC−3 fixo de
    propósito;
  - atualize o Node/ICU do Render e da Vercel.
- **Desdobramento de fora: feriados nos dias úteis** (`business-days.ts:1`).
  Com o dia num lugar só, o calendário de feriados entra num ponto.
- **Atenção na revisão:** `toISOString().slice(0, 10)` sobre campo `@db.Date`
  está certo e fica; o errado é sobre um **instante** (`new Date()`, `createdAt`,
  `occurredAt`).
