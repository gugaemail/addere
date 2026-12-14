# Plano 022: Pedido entra no Protheus com a data de São Paulo, e a meta pede o mês de São Paulo

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/sync/utils.ts apps/api/src/modules/sync/order-payload.ts apps/api/src/modules/sync/metas.sync.ts apps/api/src/modules/intelligence/sync/goals.service.ts apps/api/src/modules/sync/__tests__/`
> Se algum desses arquivos mudou, compare os trechos de "Estado atual" com o
> código vivo. Se não bater, trate como condição de PARADA. Exceção: o plano 025
> pode ter criado `apps/api/src/modules/sync/__tests__/order-payload.test.ts` e
> `orders.sync.test.ts` antes deste. Isso é esperado; acrescente os seus casos
> ao arquivo que já existir.

## Status

- **Prioridade**: P1
- **Esforço**: S
- **Risco**: LOW. Muda só a data enviada no pedido e o mês pedido à meta, e as duas passam a ser as certas
- **Depende de**: nenhum
- **Categoria**: bug
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

A API roda no Render, em UTC, e nada no repositório configura `TZ`. O payload
do pedido monta `C5_EMISSAO` com `getDate()`/`getMonth()`/`getFullYear()`, que
leem o relógio do processo. Resultado: **todo pedido enviado ao Protheus entre
21h e 23h59 de Brasília entra com a data do dia seguinte**. No último dia do
mês, entra no mês seguinte, e isso afeta faturamento, comissão e a meta do
vendedor no ERP.

O mesmo erro aparece no `ANOMES` de `GET /sync/metas`. Depois das 21h do último
dia do mês, a API pede ao Protheus a meta de um mês que ainda não começou.

A Inteligência já faz a conta certa (`goalPeriods`, com `Intl` em
`America/Sao_Paulo`). Este plano faz o núcleo usar a mesma regra.

## Estado atual

- `apps/api/src/modules/sync/order-payload.ts`: único builder do payload de
  pedido, usado pelo envio real e pelo dry-run.

  ```ts
  // apps/api/src/modules/sync/order-payload.ts:12
  import { formatDateDDMMYYYY } from './utils'
  // apps/api/src/modules/sync/order-payload.ts:34
  const emissaoStr = formatDateDDMMYYYY(order.emissao ?? new Date())
  // apps/api/src/modules/sync/order-payload.ts:71
  C5_EMISSAO: emissaoStr,
  ```

- `apps/api/src/modules/sync/utils.ts:50-55`: o formatador lê o fuso do
  processo.

  ```ts
  export function formatDateDDMMYYYY(date: Date): string {
    const dd = String(date.getDate()).padStart(2, '0')
    const mm = String(date.getMonth() + 1).padStart(2, '0')
    const yyyy = date.getFullYear()
    return `${dd}/${mm}/${yyyy}`
  }
  ```

- **Quem chama `formatDateDDMMYYYY`** (`grep -rn formatDateDDMMYYYY apps/api/src`):
  só `order-payload.ts:34` e o teste `sync/__tests__/utils.test.ts:67-71`.
  - Nenhum outro código formata as datas civis criadas por
    `parseProtheusDate` (`utils.ts:40-48`, que faz `new Date(year, month, day)`:
    meia-noite UTC no servidor).
  - Por isso a função antiga **não** é alterada. Se um dia alguém formatar com
    ela uma data vinda de `parseProtheusDate`, o certo é ler em UTC. Trocá-la
    para São Paulo faria essas datas voltarem um dia (meia-noite UTC = 21h do
    dia anterior em SP).
  - A regra deste plano: **um formatador novo, específico para "instante →
    dia de São Paulo"**, usado só na emissão.
- **Quem manda `emissao`:** ninguém. O schema aceita
  (`orders/orders.schema.ts:8`, `z.string().datetime({ offset: true }).optional()`),
  mas nem o app (`grep -rn emissao apps/mobile/src apps/mobile/app`: só exibe)
  nem o painel (`grep -rn emissao apps/web/src`: nada) enviam o campo. Na
  prática vale sempre o `new Date()`. Quando alguém mandar, virá um instante
  ISO com offset, e o dia de São Paulo desse instante é o certo.
- `apps/api/src/modules/sync/metas.sync.ts:17-18`:

  ```ts
  const now = new Date()
  const anomes = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`
  ```

  Chamado só por `GET /sync/metas` (`sync.routes.ts:291-301`).
- `apps/api/src/modules/intelligence/sync/goals.service.ts:25-36`: já existe e
  está testado (`intelligence/sync/__tests__/goals.test.ts:24-32`).

  ```ts
  /** ANOMES (YYYYMM) do mês atual e do anterior no fuso de São Paulo. */
  export function goalPeriods(ref: Date = new Date()): [string, string] {
  ```

- Convenção de "dia em São Paulo": `Intl.DateTimeFormat` com
  `timeZone: 'America/Sao_Paulo'`, como em
  `intelligence/engine/business-days.ts:3-13` (`ymdSaoPaulo`). **Não** use
  offset fixo `-03:00` (há dois lugares no repo que usam; não copie).
- Padrão de teste com mocks de Prisma e do cliente Protheus:
  `apps/api/src/modules/sync/__tests__/customers.sync.test.ts:1-30`
  (`vi.mock('@addere/db', ...)`, `vi.mock('../protheus-logger', ...)`,
  `vi.mock('../utils', ...)` trocando só `getCredentials`).

## Impacto nos clientes

- **Quem é afetado:** todas as empresas que enviam pedido ao Protheus
  (`apiPedido` configurado) e todas que usam a meta do vendedor
  (`apiMetaVend`).
- **O que muda de forma visível:**
  - pedido enviado entre 21h e 23h59 (horário de Brasília) passa a entrar no
    Protheus com a data de **hoje**, não a de amanhã;
  - pedido enviado nos outros horários sai igual a antes, byte a byte;
  - a meta consultada depois das 21h do último dia do mês passa a ser a do mês
    corrente.
- **Pedidos que já estão no Protheus** com a data errada continuam como estão.
  Este plano não reenvia nem corrige nada no ERP.
- **Pré-checagem:** rode no Shell do Render
  `npm run impact:check -w @addere/api -- --section 022` (plano 019) e cole a
  saída no PR.
  - A seção mostra, por empresa, quantos pedidos dos últimos 90 dias foram
    criados entre 21h e 23h59 e quantos destes já estão `SYNCED` no último dia
    do mês.
  - `ATENÇÃO` não bloqueia o deploy: é a lista de pedidos que o cliente pode
    querer conferir no Protheus (competência errada). Repasse ao suporte.
  - Se o plano 019 ainda não estiver no ar, o deploy pode seguir, porque a
    mudança não tira nada de nenhum cliente.
- **App e fila:** não tocam. O payload do Protheus é montado no servidor, na
  hora do envio. Pedidos que já estão na fila dos aparelhos saem com a data
  certa quando forem enviados.
- **Configuração por empresa:** nenhuma interfere. O `C5_EMISSAO` não depende
  de `fieldConfig`, `syncConfig` nem filial.
- **Ordem de publicação:** só a API.
- **Como reverter:** reverter o commit. Nenhum dado muda de formato.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes do plano | `cd apps/api && npx vitest run src/modules/sync src/modules/intelligence/sync/__tests__/goals.test.ts` | todos passam |
| Todos da API | `cd apps/api && npx vitest run` | todos passam (1706 na base, mais os novos) |
| Build | `npm run build:api` | exit 0 |

## Escopo

**Dentro do escopo:**
- `apps/api/src/modules/sync/utils.ts`: acrescentar o formatador novo
- `apps/api/src/modules/sync/order-payload.ts`: usar o formatador novo
- `apps/api/src/modules/sync/metas.sync.ts`: usar `goalPeriods`
- `apps/api/src/modules/sync/__tests__/utils.test.ts`: casos novos
- `apps/api/src/modules/sync/__tests__/order-payload.test.ts`: criar (ou acrescentar, se o plano 025 já criou)
- `apps/api/src/modules/sync/__tests__/metas.sync.test.ts`: criar

**Fora do escopo** (NÃO toque):
- O corpo de `formatDateDDMMYYYY` e o de `parseProtheusDate`: ver "Estado
  atual" para o porquê.
- `goals.service.ts`: só importe `goalPeriods`, sem mudar.
- Os outros "dia em São Paulo" espalhados pela API (`limits.ts`,
  `llm-usage.service.ts`, `health.service.ts`...). A unificação é o plano 037.
- `apps/mobile` e `apps/web`.

## Fluxo de git

- Branch: `advisor/022-emissao-no-dia-de-sao-paulo`, a partir de
  `origin/staging`.
- Commits em português, no estilo do repositório:
  - `fix(sync): pedido entra no Protheus com a data de São Paulo`
  - `fix(sync): meta pede o ANOMES de São Paulo`
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: formatador "instante → dd/mm/aaaa em São Paulo"

Em `apps/api/src/modules/sync/utils.ts`, logo abaixo de `formatDateDDMMYYYY`,
acrescente:

```ts
const SP_DDMMYYYY = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})

/**
 * Dia de São Paulo de um instante, em dd/mm/aaaa (C5_EMISSAO). O servidor
 * roda em UTC: com os getters locais, um pedido das 21h às 23h59 de Brasília
 * saía com a data de amanhã (plano 022). Não use com datas civis de
 * parseProtheusDate (meia-noite UTC): para elas, formatDateDDMMYYYY.
 */
export function formatDateDDMMYYYYSaoPaulo(date: Date): string {
  return SP_DDMMYYYY.format(date)
}
```

Acima de `formatDateDDMMYYYY`, acrescente um comentário de uma linha: "Lê o fuso
do processo (UTC no Render). Para o 'hoje' de um instante, use
`formatDateDDMMYYYYSaoPaulo`."

Em `__tests__/utils.test.ts`, crie um `describe('formatDateDDMMYYYYSaoPaulo')`
com:

- `new Date('2026-12-11T01:30:00Z')` → `'10/12/2026'` (22h30 do dia 10 em SP)
- `new Date('2026-12-01T02:59:00Z')` → `'30/11/2026'` (virada de mês)
- `new Date('2026-12-01T03:00:00Z')` → `'01/12/2026'`
- `new Date('2027-01-01T02:00:00Z')` → `'31/12/2026'` (virada de ano)

**Verificar**: `cd apps/api && npx vitest run src/modules/sync/__tests__/utils.test.ts`
→ todos passam.

### Passo 2: o payload do pedido usa o dia de São Paulo

Em `order-payload.ts`:

- troque o import da linha 12 por `formatDateDDMMYYYYSaoPaulo`;
- na linha 34, use `formatDateDDMMYYYYSaoPaulo(order.emissao ?? new Date())`.

Crie (ou complete, se já existir) `__tests__/order-payload.test.ts`, com um
`buildOrderPayload` sobre um pedido montado à mão:

- `branch.idProtheus`, `customer.protheusCode`, `user.idVendProt`;
- um item com `product.protheusCode`;
- `emissao: null`;
- `transportadora: null` e `condPag: null`.

Casos:

- com `vi.useFakeTimers()` e `vi.setSystemTime(new Date('2026-11-30T23:30:00-03:00'))`
  → `PEDIDO[0].C5_EMISSAO === '30/11/2026'`. Antes do plano dava `'01/12/2026'`.
- com `emissao: new Date('2026-12-10T22:00:00-03:00')` → `'10/12/2026'`.
- `vi.useRealTimers()` no `afterEach`.

`buildOrderPayload` é pura e não precisa de mock de Prisma.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync/__tests__/order-payload.test.ts`
→ passa. Para confirmar que o teste pega o bug: troque temporariamente o
import de volta para `formatDateDDMMYYYY`, rode de novo (o primeiro caso tem de
falhar) e desfaça a troca.

### Passo 3: a meta pede o ANOMES de São Paulo

Em `metas.sync.ts`:

- importe `goalPeriods` de `'../intelligence/sync/goals.service'`;
- troque as linhas 17-18 por `const [anomes] = goalPeriods()`.

Confira que não cria import circular: `goals.service.ts` importa de
`../../sync/protheus.client`, `../../sync/protheus-logger` e
`../../sync/utils`, e nenhum deles importa `metas.sync`.

Crie `__tests__/metas.sync.test.ts`, no molde de `customers.sync.test.ts`:

- mock de `@addere/db`, de `../protheus-logger` e de `../utils` (só
  `getCredentials`);
- `vi.mock('../protheus.client', () => ({ protheusPost: vi.fn() }))`;
- `prismaMock.user.findUniqueOrThrow` → `{ idVendProt: '000001' }`;
- `prismaMock.company.findUniqueOrThrow` → `{ id: 'c1', apiMetaVend: 'https://erp.example.com/meta' }`;
- `protheusPost` resolvendo `{ periodo: '202611', vendido: '1', meta: '2' }`.

Caso: com o relógio em `2026-11-30T22:00:00-03:00`, o corpo enviado ao
`protheusPost` tem `ANOMES: '202611'`. Antes do plano, `'202612'`.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync/__tests__/metas.sync.test.ts`
→ passa.

### Passo 4: verificação completa

**Verificar**:
- `npm run type-check` → exit 0
- `npm run lint` → exit 0
- `cd apps/api && npx vitest run` → todos passam
- `npm run build:api` → exit 0
- `grep -n "getFullYear\|getMonth\|getDate" apps/api/src/modules/sync/order-payload.ts apps/api/src/modules/sync/metas.sync.ts`
  → nenhuma linha.

## Plano de testes

- `utils.test.ts`: 4 casos novos do formatador de São Paulo (virada de dia,
  mês e ano).
- `order-payload.test.ts`: emissão das 23h30 do último dia do mês e emissão
  explícita.
- `metas.sync.test.ts`: `ANOMES` das 22h do último dia do mês.
- O teste antigo de `formatDateDDMMYYYY` continua lá, sem mudança.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` sai com 0, com os testes novos passando
- [ ] `npm run build:api` sai com 0
- [ ] O `grep` de getters locais do passo 4 não acha nada em `order-payload.ts` nem em `metas.sync.ts`
- [ ] `git status` mostra só os arquivos do escopo
- [ ] Linha do 022 atualizada em `plans/README.md`

## Condições de PARADA

- `formatDateDDMMYYYY` tem outro chamador além de `order-payload.ts`. Reporte
  qual, sem mudar a função.
- O app ou o painel passaram a enviar `emissao` como data sem hora (ex.
  `2026-12-10T00:00:00.000Z` vindo de um seletor de data). Formatar esse valor
  em São Paulo daria o dia anterior. Pare e reporte: a regra precisaria
  distinguir "data civil" de "instante".
- O teste do passo 2 não falha com o formatador antigo, mesmo com o relógio
  falso. Sinal de que o `vi.setSystemTime` não está valendo: não siga sem
  entender.

## Notas de manutenção

- Se o painel ganhar um campo "Data de emissão" com seletor de data, ele deve
  mandar o instante ao meio-dia de São Paulo (ou a API deve aceitar
  `YYYY-MM-DD` e tratar como data civil). Senão volta o deslocamento de um dia,
  agora para trás.
- O plano 037 unifica os "dia em São Paulo" da API num módulo só. Quando ele
  entrar, `formatDateDDMMYYYYSaoPaulo` pode passar a usar esse módulo, sem
  mudar comportamento.
- No PR, revise com lupa o import novo em `metas.sync.ts`: é o único ponto em
  que o núcleo (`modules/sync`) passa a importar da Inteligência.
