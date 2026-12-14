# Plano 028: A IA respeita o teto e o orçamento, e o eval fica com a Addere

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/intelligence/agent/agent.service.ts apps/api/src/modules/intelligence/agent/limits.ts apps/api/src/modules/intelligence/eval/ apps/api/src/modules/intelligence/manager/manager.routes.ts apps/api/src/modules/users/users.schema.ts apps/api/src/modules/companies/companies.schema.ts`
> Se algum arquivo mudou (o plano 023 mexe em `users/`), compare os trechos de
> "Estado atual" com o código vivo. Se não baterem, é condição de PARADA.

## Status

- **Prioridade**: P1
- **Esforço**: M
- **Risco**: LOW
- **Depende de**: 019, para a pré-checagem (seção `028`)
- **Categoria**: security (custo)
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

O custo de IA sai da margem da licença (R$ 99 a R$ 129 por vendedor). O teto
diário do vendedor e o orçamento mensal da empresa existem para isso, e hoje
**um ADMIN de cliente consegue passar por cima dos dois**:

1. **O eval sai das rotas com `intel.admin`, que todo ADMIN de cliente tem por
   padrão.**
   - `POST /intel/admin/eval/freeze` congela mais 26 casos a cada chamada
     (até 2 por minuto), sem apagar os anteriores.
   - `POST /intel/admin/eval/run` roda **todos** os casos da empresa (até 2
     chamadas ao modelo por caso), sem teto e sem orçamento.
   - Uma hora alternando as duas rotas deixa a empresa com milhares de casos,
     e cada run custa milhares de chamadas.
2. **A isenção do eval é um texto, não um sinal.** O `agent.service.ts` pula os
   limites quando `vendorCode === 'eval'`. O ADMIN pode gravar `eval` no código
   Protheus de um vendedor (`users.schema.ts` aceita qualquer texto de até 20
   caracteres). A partir daí, as gerações desse vendedor ficam sem teto e sem
   orçamento, e o custo dele aparece como "custo do eval" no relatório.
3. **`GET /intel/manager/losses` não tem limite por usuário.** Cada combinação
   de `date` e `baselineMonths` é uma geração nova. Com `vendorCode` de um
   vendedor, a pergunta do gerente gasta o teto do vendedor, e o vendedor fica
   sem o briefing do dia.
4. **O % do orçamento fica em cache por 60 s.** Perto dos 100 %, um minuto de
   gerações passa do limite.

## Estado atual

- **`apps/api/src/modules/intelligence/eval/eval.routes.ts:9`**: as duas rotas
  usam `const adminOnly = requirePermission('intel.admin')`. O `/freeze` tem
  `userRateLimit(2, '1 minute')` e o `/run` tem `userRateLimit(1, '1 minute')`.
  As rotas ficam em `/intel/admin/eval` (`intelligence.routes.ts:25`).
- **Quem tem `intel.admin`:** todo ADMIN nasce com ela
  (`permissions.service.ts:72`, "decisão D3c: ADMIN nasce com intel.admin").
- **Quem usa o eval de verdade (conferido com grep):**
  - **Painel:** só o teste de modelo, `POST /billing/clients/:companyId/llm-eval`
    (`billing.routes.ts:139-147`), que é `superadmin`. Ele dispara o job `EVAL`
    (`eval.job.ts`), que chama `freezeEvalCases` só quando a empresa não tem
    casos (linha 36) e depois `runEval`.
  - **Scripts:** `intel-eval.ts:33` e `intel-freeze-eval.ts:14` chamam o
    serviço direto, sem HTTP.
  - **Ninguém chama `/intel/admin/eval/*` por HTTP:** nem o painel, nem o app,
    nem os scripts.
- **`apps/api/src/modules/intelligence/eval/eval.service.ts`**:
  - `freezeEvalCases` (linhas 52-100): um `prisma.evalCase.create` por caso
    (linha 86), sem apagar os anteriores. O modelo `EvalCase`
    (`schema.prisma:1121-1138`) não tem chave única.
  - `runEval` (linha 196): `findMany({ where: { companyId: company.id } })`, sem
    `take`.
  - `runCase` (linhas 148-156) passa `vendorCode: EVAL_VENDOR_CODE` e `cache: false`.
- **`apps/api/src/modules/intelligence/agent/agent.service.ts`**:
  - linha 55: `export const EVAL_VENDOR_CODE = 'eval'`;
  - linhas 176-190: a isenção.

    ```ts
    if (input.vendorCode !== EVAL_VENDOR_CODE) {
      const [used, cap] = await Promise.all([
        vendorTokensToday(input.companyId, input.vendorCode),
        vendorDailyCap(input.companyId, input.vendorCode),
      ])
      if (used >= cap) { return finish({ ... reason: 'daily_cap' }) }
      const budgetPct = await monthlyBudgetPct(input.companyId, settings.budget)
      if (budgetPct !== null && budgetPct >= 100) { return finish({ ... reason: 'monthly_budget' }) }
    }
    ```

  - `GenerateInput` (linhas 20-39): já tem `cache?: boolean` e `model?: string`,
    ambos marcados como "só o eval".
- **`apps/api/src/modules/billing/llm-usage.service.ts:34`**:
  `const EVAL_VENDOR = 'eval'`. `evalCostSince` (linha 151) soma por esse
  `vendorCode`.
- **Códigos de vendedor:**
  - `users.schema.ts:7`: `idVendProt: z.string().max(20).nullable().optional()`, sem nada reservado.
  - `companies.schema.ts:7`: `protheusCode` é `/^[A-Za-z0-9 ]{1,20}$/`. Recusa
    `*`, mas aceita `eval`, e é usado no `idVendProt` da linha 59.
- **`apps/api/src/modules/intelligence/manager/manager.routes.ts:161`**:
  `app.get('/losses', { preHandler: [guard] }, ...)`, sem `userRateLimit`. As
  rotas que geram texto no app têm: `messages.routes.ts:64` (10 por minuto) e
  `customers.routes.ts:261` (20 por minuto).
- **`apps/api/src/modules/intelligence/manager/losses.service.ts:237`**:
  `vendorCode: query.vendorCode ?? '*'`. O `'*'` (a equipe toda) cai no teto do
  ambiente, `INTEL_LLM_DAILY_TOKEN_CAP`, padrão 100 mil (`env.ts:24`).
- **`apps/api/src/modules/intelligence/agent/limits.ts:75-76`**:
  `BUDGET_TTL_MS = 60_000` e o `budgetCache`. O cache é usado nas linhas 97-98.
- **Testes que travam o comportamento atual:**
  `agent/__tests__/agent.service.test.ts:244-252` ("teto diário ignora o eval")
  e `:336-342` ("o eval passa pelo orçamento estourado") usam
  `vendorCode: 'eval'`. Este plano troca isso pela flag explícita.

## Impacto nos clientes

- **Quem é afetado:**
  - **ADMIN de cliente:** perde o acesso a `/intel/admin/eval/*`. Nenhuma tela
    chama essas rotas, então nada visível muda.
  - **Vendedor com código `eval` ou `*`:** se existir, passa a ter teto e
    orçamento, e o cadastro com esses códigos passa a ser recusado (400).
  - **Gerente:** a tela "Onde estou perdendo" ganha limite de 6 consultas por
    minuto, que não se atinge usando a tela normalmente.
- **O que fica igual:**
  - O teste de modelo do painel (SUPERADMIN) e os scripts `intel:eval` e
    `intel:freeze-eval`.
  - O custo do eval continua no mês da empresa, como hoje.
- **O eval passa a rodar no máximo 26 casos** (20 briefings + 6 mensagens, o
  tamanho de um congelamento). Se uma empresa já tiver mais casos (congelamentos
  repetidos), o próximo teste de modelo roda os 26 mais recentes. O critério de
  aprovação (`evalApproved`) é percentual e não muda; o custo do teste cai.
- **Congelar de novo substitui os casos**, em vez de somar. O `lastResult` dos
  casos antigos se perde. O `intel:onboarding` conta casos (mínimo 20) e
  continua passando depois de um congelamento com 20 ou mais. O selo de "modelo
  aprovado" vem do `IntelJobRun` do teste, não do `EvalCase`
  (`llm-model.service.ts:108-127`), então não é perdido.
- **App antigo e fila:** não envolvidos.
- **Pré-checagem obrigatória:** `npm run impact:check -w @addere/api -- --section 028`
  (plano 019), no Shell do Render.
  - **`ATENÇÃO` (há usuário com `idVendProt` `eval` ou `*`):** **antes** do
    deploy, descubra com o ADMIN da empresa qual é o código Protheus real desse
    vendedor e corrija o cadastro. Sem isso, o próximo salvamento do usuário
    pelo painel dá 400, e o vendedor passa a ter teto. Os pedidos dele usam o
    `idVendProt` no `C5_VEND1`, então um código `eval` já mandava pedido errado
    ao Protheus.
  - **Empresa com mais de 26 `EvalCase`:** é informativo. Anote no PR que o
    próximo teste de modelo vai rodar menos casos que o anterior.
- **Ordem de publicação:** só a API.
- **Como reverter:** `git revert`. Sem migration; os casos apagados pelo novo
  congelamento não voltam, mas são refeitos a partir dos sinais com
  `npm run intel:freeze-eval -w @addere/api -- --company <id>`.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` | exit 0 |
| Lint | `npm run lint` | exit 0 |
| Testes do plano | `cd apps/api && npx vitest run src/modules/intelligence/agent src/modules/intelligence/eval src/modules/intelligence/manager src/modules/users src/modules/companies` | todos passam |
| Todos (API) | `cd apps/api && npx vitest run` | todos passam |

## Escopo

**Dentro do escopo:**
- `apps/api/src/modules/intelligence/eval/eval.routes.ts`
- `apps/api/src/modules/intelligence/eval/eval.service.ts`: `freezeEvalCases`, `runEval`, `runCase`
- `apps/api/src/modules/intelligence/agent/agent.service.ts`: `GenerateInput` e o bloco das linhas 176-190
- `apps/api/src/modules/intelligence/agent/limits.ts`: só o TTL do cache do orçamento
- `apps/api/src/modules/intelligence/manager/manager.routes.ts`: só o `preHandler` do `/losses`
- `apps/api/src/modules/users/users.schema.ts` e `apps/api/src/modules/companies/companies.schema.ts`: só o `idVendProt`
- `apps/api/src/lib/vendor-code.ts` (criar): os códigos reservados
- Os testes correspondentes em `__tests__/`

**Fora do escopo** (NÃO toque):
- **O `vendorCode: 'eval'` dos registros de chamada** (`intelLlmCall`) e o
  `EVAL_VENDOR` do `llm-usage.service.ts`. O relatório de custo separa o eval
  por esse código, e o histórico já gravado depende dele. O código continua
  sendo gravado; ele só deixa de **isentar**.
- O teste de modelo do painel (`billing/llm-model.service.ts`, `eval.job.ts`):
  já é SUPERADMIN.
- As outras rotas de `/intel/admin/*` (config, parameters, queries, jobs):
  continuam com `intel.admin`. São a configuração da Inteligência pelo cliente.
- Mudar o teto padrão ou o orçamento de alguma empresa.

## Fluxo de git

- Branch: `advisor/028-ia-dentro-do-orcamento`, a partir de `origin/staging`.
- Commits em português, ex.: `fix(ia): eval só do SUPERADMIN e isenção por flag, não por código de vendedor`.
- PR direto para `staging`. NÃO faça push nem abra PR sem o operador mandar.

## Passos

### Passo 1: códigos de vendedor reservados

1. Crie `apps/api/src/lib/vendor-code.ts`:

    ```ts
    // Códigos que o motor usa para si: 'eval' (casos de regressão) e '*' (a
    // equipe toda, nas perdas). Um vendedor de verdade com esses códigos
    // misturava o custo dele com o do eval (plano 028).
    export const RESERVED_VENDOR_CODES = ['eval', '*'] as const
    export const isReservedVendorCode = (code: string | null | undefined) =>
      !!code && (RESERVED_VENDOR_CODES as readonly string[]).includes(code.trim())
    ```

2. Em `users.schema.ts:7` e `companies.schema.ts:59`, acrescente ao `idVendProt` um
   `.refine((v) => !isReservedVendorCode(v), 'Código de vendedor reservado pelo sistema')`.
   - Mantenha `nullable`/`optional`.
   - **Não** acrescente a regex do `protheusCode` ao `users.schema`: um
     cadastro existente com `-` ou `.` passaria a dar 400 ao ser salvo.
3. Em `agent.service.ts:55`, use a constante nova: `EVAL_VENDOR_CODE = RESERVED_VENDOR_CODES[0]`.
   Ou deixe a literal e acrescente um teste que garanta que as duas batem.

**Verificar**: `cd apps/api && npx vitest run src/modules/users src/modules/companies`
→ passa, com dois casos novos: criar e editar usuário com `idVendProt: 'eval'`
dá 400.

### Passo 2: a isenção vira uma flag que só o eval passa

1. Em `GenerateInput` (`agent.service.ts:20-39`), acrescente:

    ```ts
    /** Só o eval (casos congelados, SUPERADMIN/scripts): fora do teto e do orçamento */
    evalRun?: boolean
    ```

2. Linha 178: troque `if (input.vendorCode !== EVAL_VENDOR_CODE)` por
   `if (input.evalRun !== true)`. Atualize o comentário da linha 176.
3. Em `eval.service.ts`, `runCase` (linhas 148-156): acrescente
   `evalRun: true` ao `common`. O `vendorCode: EVAL_VENDOR_CODE` continua (é o
   que o relatório de custo lê).
4. Confira com grep que nenhum outro chamador de `generateWithGuardrails`
   passa `evalRun`:
   `grep -rn "evalRun" apps/api/src --include=*.ts | grep -v __tests__` → só
   `agent.service.ts` e `eval.service.ts`.
5. Testes em `agent.service.test.ts`:
   - os dois testes das linhas 244-252 e 336-342 passam a usar
     `{ ...baseInput(), vendorCode: 'eval', evalRun: true }`;
   - **caso novo:** `{ ...baseInput(), vendorCode: 'eval' }` **sem** a flag,
     com o teto estourado → `reason: 'daily_cap'`;
   - **caso novo:** o mesmo com o orçamento estourado → `reason: 'monthly_budget'`.

**Verificar**: `cd apps/api && npx vitest run src/modules/intelligence/agent src/modules/intelligence/eval`
→ passa.

### Passo 3: as rotas HTTP do eval são do SUPERADMIN

Em `eval.routes.ts`, troque `requirePermission('intel.admin')` por
`requireSuperAdmin` (de `../../../middleware/authenticate`, como em
`billing.routes.ts:2`). Mantenha os `userRateLimit`.

Teste novo em `eval/__tests__/eval-routes.test.ts`, com `buildApp`:
- ADMIN com `intel.admin` → 403 nas duas rotas, e `freezeEvalCases`/`runEval`
  não são chamados;
- SUPERADMIN → passa.

**Verificar**: `cd apps/api && npx vitest run src/modules/intelligence/eval` → passa.

### Passo 4: congelar substitui, e o run tem teto

1. Em `freezeEvalCases`, monte primeiro a lista de `data` (o laço atual, sem
   gravar). Depois grave numa transação:

    ```ts
    await prisma.$transaction([
      prisma.evalCase.deleteMany({ where: { companyId: company.id } }),
      prisma.evalCase.createMany({ data: rows }),
    ])
    ```

   - **Se `rows` estiver vazio, não apague nada** e devolva 0. O `eval.job.ts:38`
     trata 0 como "rode o motor antes", e apagar os casos bons por causa de um
     motor vazio seria pior.
   - O comentário do topo da função passa a dizer que congelar substitui.
2. Exporte `MAX_EVAL_CASES = FREEZE_LIMIT + FREEZE_MESSAGE_LIMIT` (26). Em
   `runEval` (linha 196), use
   `findMany({ where: { companyId: company.id }, orderBy: { createdAt: 'desc' }, take: MAX_EVAL_CASES })`.
3. Testes em `eval.service.test.ts`:
   - congelar com sinais → `deleteMany` e `createMany` na mesma `$transaction`;
   - congelar sem sinais → nem `deleteMany` nem `createMany`, e devolve 0;
   - `runEval` chama `findMany` com `take: 26`.

**Verificar**: `cd apps/api && npx vitest run src/modules/intelligence/eval` → passa.

### Passo 5: limite no `/losses` e cache do orçamento mais curto perto do fim

1. Em `manager.routes.ts:161`:
   `{ preHandler: [guard, userRateLimit(6, '1 minute')] }`. Importe de
   `../../../lib/rate-limit`, como em `eval.routes.ts:5`. 6 por minuto é o
   mesmo padrão de `queries.routes.ts:57`.
2. Em `limits.ts`, perto dos 100 % o cache encurta:

    ```ts
    // Perto do fim do orçamento o minuto de cache deixava passar do limite
    const BUDGET_TTL_NEAR_LIMIT_MS = 5_000
    ...
    const ttl = cached && cached.pct !== null && cached.pct >= 90 ? BUDGET_TTL_NEAR_LIMIT_MS : BUDGET_TTL_MS
    if (cached && now.getTime() - cached.at < ttl) return cached.pct
    ```

3. Teste em `limits` (ou no `agent.service.test.ts`, onde o orçamento já é
   testado):
   - com `pct` 95 em cache há 10 s → recalcula;
   - com `pct` 50 em cache há 10 s → não recalcula.

**Verificar**: `cd apps/api && npx vitest run` → todos passam.
`npm run type-check` e `npm run lint` → exit 0.

## Plano de testes

Os casos estão nos passos 1 a 5. Os que não podem faltar são os de **flag
ausente com `vendorCode: 'eval'`** (passo 2): são eles que provam que o código
de vendedor não isenta mais. Use como padrão os testes de orçamento que já
existem em `agent.service.test.ts` (a partir de "orçamento atingido → pausa", perto da linha 310).

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` passa, com os testes novos
- [ ] `grep -n "vendorCode !== EVAL_VENDOR_CODE" apps/api/src -r` → nada
- [ ] `grep -n "requirePermission('intel.admin')" apps/api/src/modules/intelligence/eval/eval.routes.ts` → nada
- [ ] `git status` mostra só os arquivos do escopo
- [ ] A saída da seção `028` do `impact:check` foi colada no PR
- [ ] Linha do 028 atualizada em `plans/README.md`

## Condições de PARADA

- **A seção `028` mostra vendedor com `idVendProt` `eval` ou `*`** e o código
  real dele não foi corrigido com o cliente. Não publique: o vendedor
  passaria a ter teto sem aviso, e o cadastro dele travaria.
- **Algum chamador de `/intel/admin/eval/*` aparece** fora dos testes (no
  painel, no app, num script ou num cron externo). Não restrinja a rota sem
  saber quem é.
- **`generateWithGuardrails` tem outro chamador que depende da isenção** (por
  exemplo, um job da Addere que passe `vendorCode: 'eval'`). Reporte: a flag
  teria que ir para ele também, e isso é decisão do operador.
- **A substituição dos casos parece pedir SQL** (um `DELETE`/`INSERT` em
  `$executeRaw`). Não use. O `prismaMock` já aceita `$transaction([...])` e
  `createMany` (`src/test-utils/prisma-mock.ts:24,67-68`), e **SQL raw é
  proibido** (CLAUDE.md).

## Notas de manutenção

- **Regra:** isenção de custo é sempre uma flag explícita, nunca um valor de
  dado que o cliente consegue gravar. Ao revisar PR que mexa em
  `agent.service.ts`, procure comparações de `vendorCode` com literais.
- Se um dia o cliente precisar rodar o eval sozinho, faça por um job com teto
  próprio (como o `EVAL` do teste de modelo), não reabrindo a rota.
- O limite de 6 por minuto no `/losses` vale por usuário. Se o painel passar a
  carregar várias perdas de uma vez (por vendedor), revise o número.
