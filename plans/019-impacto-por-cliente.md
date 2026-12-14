# Plano 019: Saber, empresa por empresa, quem cada correção da série 020–048 afeta, antes de publicar

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/package.json apps/api/scripts/ apps/api/src/lib/ packages/db/prisma/schema.prisma`
> Este plano só **cria** arquivos e acrescenta uma linha ao `package.json`.
> Se o `schema.prisma` mudou, confira que os campos usados na tabela de
> seções ainda existem com o mesmo nome; se algum sumiu, é condição de PARADA.

## Status

- **Prioridade**: P1 — é a resposta à pergunta "isto vai afetar outro
  cliente?" para os planos 020 a 048
- **Esforço**: S
- **Risco**: LOW — o script **só lê**. Nenhum `create`, `update`, `delete`,
  `upsert` nem `$executeRaw` pode existir nele
- **Depende de**: nenhum
- **Categoria**: dx
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

O Addere é multiempresa. Cada empresa tem o próprio Protheus, a própria
configuração de campos (`Company.fieldConfig`), os próprios endpoints, filiais,
agenda de sync, modelo de IA e volume de dados. Os planos 020 a 048 corrigem
bugs e brechas reais, mas várias correções **mudam comportamento** para quem
dependia do comportamento antigo. Exemplos:

- vendedor sem código Protheus que hoje vê a carteira da empresa inteira e
  passaria a ver lista vazia (plano 024);
- sync que hoje "dá certo" cortando em 50 mil linhas e passaria a falhar
  (plano 027);
- endpoint do Protheus num IP que a nova proteção anti-SSRF recusaria (plano 035).

O banco de produção não é acessível da máquina de desenvolvimento. Ele só é
alcançado pela aba **Shell** do serviço `addere-api` no Render. Este plano cria
um script só de leitura, no mesmo molde do `intel:onboarding`, que imprime,
empresa por empresa, os números de que cada plano depende, com um veredicto
`OK` ou `ATENÇÃO` por seção. Cada plano da série cita a sua seção como
**pré-checagem obrigatória antes do deploy**.

## Estado atual

- `apps/api/scripts/` já tem scripts operacionais rodados no Shell do Render.
  O molde a seguir é `apps/api/scripts/intel-onboarding-check.ts`:

  ```ts
  // apps/api/scripts/intel-onboarding-check.ts:1-14
  // Prontidão do tenant para o piloto (E14a) — só lê, nunca grava.
  //
  // Uso:
  //   npm run intel:onboarding -w @addere/api -- [--company <id>]
  // ...
  // Carrega o .env como o server.ts faz — sem isso o schema de env recusa a
  // partida e o comando documentado não roda fora de um shell já exportado.
  import 'dotenv/config'
  import { prisma } from '@addere/db'
  ```

  **Regra do repositório:** todo script em `apps/api/scripts/` precisa ter
  `import 'dotenv/config'` como primeira importação.
- Os scripts são registrados em `apps/api/package.json`, bloco `scripts`:

  ```json
  "intel:smoke": "tsx scripts/intel-smoke.ts",
  "intel:eval": "tsx scripts/intel-eval.ts",
  "intel:freeze-eval": "tsx scripts/intel-freeze-eval.ts",
  "intel:onboarding": "tsx scripts/intel-onboarding-check.ts",
  ```

- O Vitest da API só enxerga `src/**/*.test.ts` (`apps/api/vitest.config.ts:6`),
  e o `tsconfig` da API só inclui `src/**/*`. Por isso as funções puras deste
  plano ficam em `src` (testadas e com tipos checados) e o script só orquestra
  as consultas.
- **Regra do repositório:** só Prisma, nunca SQL cru. Agregações por hora do
  dia ou por grupo são feitas em JavaScript sobre um `findMany` com `select`
  enxuto.
- Modelos e campos usados (de `packages/db/prisma/schema.prisma`):
  - `Company`:
    - `id`, `name`, `active`, `intelligenceEnabled`, `llmModel`, `syncSchedule` (Json);
    - `fieldConfig` (Json, formato `{ hidden: string[] }`);
    - os endpoints `apiToken`, `apiPord`, `apiCliente`, `apiMetaVend`, `apiPedido`, `apiConsPed`, `apiCondPag`, `apiTransp`, `apiSql`.
  - `Branch`: `companyId`, `active`, `idProtheus`, `createdAt`.
  - `User`: `id`, `companyId`, `role` (`SUPERADMIN | ADMIN | SALESPERSON`), `active`, `idVendProt`.
  - `UserPermission` → `Permission.key`.
  - `Order`:
    - `id`, `companyId`, `userId`, `customerId`, `status`, `total`;
    - `protheusOrderId`, `createdAt`;
    - `items: OrderItem[]` (`unitPrice`, `quantity`, `productId`).
  - `Product`: `companyId`, `active`, `price`.
  - `Customer`: `companyId`, `active`, `vendorCode`.
  - `IntelJobRun`: `companyId`, `job`, `status`, `startedAt`, `metadata` (Json, com contagens `rows`).
  - `ProtheusLog`: `companyId`, `createdAt`, `operation`, `success`, `errorMessage`.
  - `Visit`: `companyId`, `arrivedAt`, `lat`.
  - `EvalCase`: `companyId`.
  - `Pilot`: `status`.
  - `HelpReport`: `id`, `screenshotUrl`.
- O formato de `syncSchedule` é lido em `apps/api/src/modules/sync/scheduler.ts`
  (`schedule.products.scheduleMin`, `schedule.products.interv`, e o mesmo em
  `customers`). Use o tipo `SyncSchedule` e o `DEFAULT_SYNC_SCHEDULE` que esse
  arquivo já importa, sem redefinir.

## Impacto nos clientes

Nenhum. O script só lê e roda à mão no Shell do Render. Ele imprime **nomes de
empresa** (dado comercial) e **ids curtos** de usuário e pedido (8 primeiros
caracteres). Nunca imprime nome, e-mail ou documento de pessoa, nem credencial,
caminho ou query string de URL.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes do plano | `cd apps/api && npx vitest run src/lib/__tests__/ip-class.test.ts src/modules/ops` | todos passam |
| Todos os testes da API | `cd apps/api && npx vitest run` | todos passam (1706 na base deste plano, mais os novos) |
| Fumaça local (sem banco) | `cd apps/api && npx tsx scripts/tenant-impact-check.ts --help` | imprime o uso e sai com 0 |

## Escopo

**Dentro do escopo** (os únicos arquivos que você deve criar ou modificar):
- `apps/api/src/lib/ip-class.ts` (criar): classificador de IP, reusado pelo plano 035
- `apps/api/src/lib/__tests__/ip-class.test.ts` (criar)
- `apps/api/src/modules/ops/impact-check.ts` (criar): funções puras
- `apps/api/src/modules/ops/__tests__/impact-check.test.ts` (criar)
- `apps/api/scripts/tenant-impact-check.ts` (criar)
- `apps/api/package.json`: uma linha nova no bloco `scripts`

**Fora do escopo** (NÃO toque):
- `apps/api/src/lib/url-validator.ts`: o plano 035 é quem troca as regex
  pelo `ip-class.ts`. Aqui só se cria o classificador.
- Qualquer rota HTTP: o levantamento não vira endpoint. Expor contagens de
  todas as empresas numa rota é exatamente o tipo de superfície que a série
  quer reduzir.

## Fluxo de git

- Branch: `advisor/019-impacto-por-cliente`, criada a partir de `origin/staging`
  (nunca da branch `staging` local, que é antiga).
- Commits em português, no estilo do repositório (`git log`): ex.
  `feat(ops): script só de leitura com o impacto por empresa dos planos 020–048`.
- PR direto para `staging` (nunca PR empilhado: ver o incidente registrado em
  `plans/README.md`).
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: classificador de IP em `apps/api/src/lib/ip-class.ts`

Use `net.BlockList` do Node (sem dependência nova). Exporte:

```ts
export type IpClass =
  | 'public' | 'private' | 'loopback' | 'link-local' | 'cgnat'
  | 'unspecified' | 'unique-local' | 'multicast' | 'reserved'

export function classifyIp(ip: string): IpClass
```

Regras:

- **Normalização antes de classificar:**
  - IPv4 mapeado em IPv6 (`::ffff:10.0.0.1`) é classificado como o IPv4 de dentro;
  - colchetes de IPv6 (`[fd00::1]`) são removidos.
- **Faixas IPv4:**
  - `0.0.0.0/8` → `unspecified`;
  - `10/8`, `172.16/12`, `192.168/16` → `private`;
  - `127/8` → `loopback`;
  - `169.254/16` → `link-local`;
  - `100.64/10` → `cgnat`;
  - `224/4` → `multicast`;
  - `240/4` → `reserved`.
- **Faixas IPv6:**
  - `::` → `unspecified`;
  - `::1` → `loopback`;
  - `fe80::/10` → `link-local`;
  - `fc00::/7` → `unique-local`;
  - `ff00::/8` → `multicast`.
- **O resto** → `public`.
- **Entrada que não é IP:** lança `Error('IP inválido')`.

**Verificar**: `cd apps/api && npx vitest run src/lib/__tests__/ip-class.test.ts`
→ passa, com pelo menos um caso por classe acima, mais `::ffff:192.168.0.1` →
`private` e `[::1]` → `loopback`.

### Passo 2: funções puras em `apps/api/src/modules/ops/impact-check.ts`

Exporte, com testes em `src/modules/ops/__tests__/impact-check.test.ts`:

- **`saoPauloHour(d: Date): number`:** hora 0–23 em `America/Sao_Paulo`, via
  `Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' })`.
  - Teste: `2026-12-11T01:30:00Z` → `22`.
- **`isLastDayOfMonthSaoPaulo(d: Date): boolean`.**
  - Teste: `2026-12-01T01:00:00Z` (22h de 30/11 em SP) → `true`.
- **`findDuplicateOrderGroups(orders, windowMs)`:** recebe
  `{ id, userId, customerId, total: string, createdAt: Date }[]` e devolve os
  grupos (arrays de ids, com 2 ou mais) com o mesmo `userId`, `customerId` e
  `total`, criados a no máximo `windowMs` um do outro, em cadeia.
  - Teste: três pedidos iguais a 4 min de distância formam um grupo de 3; um
    quarto pedido 30 min depois fica fora.
- **`isSuspiciousUnitPrice(unitPrice: number, tablePrice: number): boolean`:**
  `true` quando `tablePrice >= 10` e `unitPrice < tablePrice / 100`. É o
  rastro do bug do plano 021: R$ 1.234,50 virava R$ 1,23.
  - Testes: `(1.23, 1234.5)` → `true`; `(1100, 1234.5)` → `false`;
    `(0.05, 5)` → `false`, porque tabela menor que 10 não entra.
- **`maxRowsInMetadata(metadata: unknown): number`:** percorre o Json e
  devolve o maior valor numérico de qualquer chave chamada `rows`, em qualquer
  profundidade, ou `0`.
  - Teste com objeto aninhado e com array.
- **`urlHostOnly(url: string | null): string | null`:** devolve só
  `protocolo//host:porta`. Nunca devolve caminho, query nem credencial
  (`user:pass@`).
  - Teste: `http://u:p@erp.cliente.com:8088/rest/X?a=1` →
    `http://erp.cliente.com:8088`.

**Verificar**: `cd apps/api && npx vitest run src/modules/ops` → todos passam.

### Passo 3: o script `apps/api/scripts/tenant-impact-check.ts`

**Uso:**
`npm run impact:check -w @addere/api -- [--section <NNN>] [--company <id>]`.

- Sem `--section`, roda todas.
- Sem `--company`, roda todas as empresas com `active: true`.
- `--help` imprime o uso e sai sem abrir conexão com o banco.

**Cabeçalho:** use o do molde, com `import 'dotenv/config'` primeiro. No topo,
explique em comentário que o script só lê e cite este plano.

**Formato de saída por seção:**

```
[024] Vendedor sem código Protheus (plano 024)
  Empresa X (1a2b3c4d): 2 vendedores ativos sem código e sem intel.manager
    ids: 9f8e7d6c, 5a4b3c2d
  → ATENÇÃO: com o plano 024 esses usuários passam a ver a carteira vazia
```

Use `→ OK` ou `→ ATENÇÃO: <o que conferir com o cliente>` em uma linha.

**Seções** (o id é o número do plano que usa a seção; implemente todas):

| Seção | O que imprime, por empresa | ATENÇÃO quando |
|---|---|---|
| `021` | se `orderItem.unitPrice` está em `fieldConfig.hidden`; nos últimos 180 dias, pedidos com algum item em que `isSuspiciousUnitPrice(item.unitPrice, product.price)`, com id curto, data e status | houver pedido suspeito (já gravado com preço corrompido: revisar com o cliente; o plano 021 não conserta o passado) |
| `022` | nos últimos 90 dias: pedidos criados entre 21h e 23h59 de SP (`saoPauloHour >= 21`); destes, quantos no último dia do mês; destes, quantos `SYNCED` | algum `SYNCED` no último dia do mês (o Protheus tem pedido no mês errado) |
| `023` | ADMINs ativos; vendedores (`SALESPERSON`) ativos com qualquer uma de `users.manage`, `sync.protheus`, `orders.reset_pending`, `intel.admin` (id curto + chaves) | houver vendedor com chave de administrador, porque o plano 023 não remove permissões existentes e o SUPERADMIN decide caso a caso |
| `024` | `SALESPERSON` ativos sem `idVendProt` e **sem** `intel.manager` e **sem** `intel.admin` (ids curtos) | houver algum, porque eles perdem a visão da empresa inteira com o plano 024 |
| `025` | pedidos `SYNCED` com `protheusOrderId` nulo; `PENDING` criados há mais de 24h; `ProtheusLog` de `operation: 'syncOrder'` com `success: false` nos últimos 30 dias, separando os que têm `timeout` no `errorMessage` | houver `SYNCED` sem número, ou mais de 0 timeouts em 30 dias |
| `026` | grupos de `findDuplicateOrderGroups(pedidos dos últimos 90 dias, 10 min)`: quantidade e ids curtos | houver grupo (é a medida do problema que o plano 026 resolve) |
| `027` | maior `maxRowsInMetadata` por `job` em `IntelJobRun` dos últimos 60 dias; produtos ativos | linhas ≥ 40.000 ou produtos ativos ≥ 20.000 (perto dos tetos de 50 mil linhas e 25 mil registros) |
| `028` | usuários de **qualquer** empresa com `idVendProt` em `['eval', '*']`; `EvalCase` por empresa; `llmModel` (ou "padrão") | houver usuário com esses códigos |
| `029` | `syncSchedule` de produtos e clientes (`scheduleMin`, `interv`); filiais ativas; filiais ativas com `idProtheus`, ordenadas por `createdAt` | mais de uma filial ativa com código (o plano 029 fixa a mais antiga, e o cliente confirma que é a certa), ou a mais antiga ativa sem código |
| `031` | **global**: linhas e data mais antiga de `ProtheusLog` e de `IntelJobRun`. **Por empresa com `intelligenceEnabled: false`**: visitas com `lat` não nulo e `arrivedAt` há mais de 90 dias | houver visita com GPS além de 90 dias em empresa desligada |
| `032` | pilotos com `status: 'ACTIVE'` (empresa e quantidade) | nunca (informativo: são os que recebem o relatório semanal) |
| `033` | **global**: total de `HelpReport` e quantos têm `screenshotUrl` | total > 0 (o plano 033 supõe zero) |
| `035` | para cada endpoint não nulo: `urlHostOnly`, os IPs resolvidos por `dns.promises.lookup(host, { all: true })` e `classifyIp` de cada um; falha de DNS aparece como `DNS falhou` | algum IP não `public`, ou DNS falhou (o plano 035 passaria a recusar) |
| `036` | clientes ativos; produtos ativos; maior carteira de um vendedor (`Customer` ativos por `vendorCode`, via `groupBy`) | clientes, produtos ou carteira > 500 (corte de 500 do app) |
| `043` | `intelligenceEnabled`, `llmModel` (ou "padrão") | nunca (informativo: quem roda Haiku sente mais o plano 043) |

**Regras de implementação:**

- **Uma função `async` por seção**, `section021(company)` etc., registradas num
  `Record<string, …>`. Uma seção que falha imprime `ERRO: <mensagem>` e o
  script segue para a próxima: o levantamento não pode parar no meio por causa
  de uma empresa.
- **Consultas sempre com `select` enxuto**, nunca a linha inteira. A `Company`
  tem `passProtheus` e `usrProtheus`: **nunca** os selecione.
- **Seção `035`:** imprimir só o retorno de `urlHostOnly`. É proibido imprimir
  `company.apiToken` (ou qualquer endpoint) inteiro.
- **No fim:** um resumo com as seções que deram `ATENÇÃO`, uma por linha, e
  `prisma.$disconnect()`.

**Verificar**:
- `cd apps/api && npx tsx scripts/tenant-impact-check.ts --help` → imprime o
  uso, exit 0.
- `grep -nE "\.(create|update|delete|upsert|createMany|updateMany|deleteMany)\(|executeRaw|queryRaw" apps/api/scripts/tenant-impact-check.ts`
  → nenhuma linha.
- `grep -n "passProtheus\|usrProtheus" apps/api/scripts/tenant-impact-check.ts`
  → nenhuma linha.

### Passo 4: registrar o comando

Em `apps/api/package.json`, logo depois de `intel:onboarding`, acrescente:

```json
"impact:check": "tsx scripts/tenant-impact-check.ts",
```

**Verificar**: `npm run impact:check -w @addere/api -- --help` → imprime o uso.

### Passo 5: rodar localmente contra um banco descartável (opcional, recomendado)

O Postgres local da porta 5432 pertence a outro projeto: **não o derrube**. Use
5433 ou a próxima livre:

```
docker run --name addere-impact-pg -e POSTGRES_PASSWORD=pg -p 5433:5432 -d postgres:16-alpine
```

Com `DATABASE_URL` e `DATABASE_URL_DIRECT` apontando para ele, rode
`npx prisma migrate deploy` em `packages/db` e depois
`npm run impact:check -w @addere/api`.

**Verificar**: todas as seções imprimem `→ OK` (banco vazio) e nenhuma imprime
`ERRO`. Remova o container no fim (`docker rm -f addere-impact-pg`).

## Plano de testes

- `ip-class.test.ts`: uma asserção por classe, mais IPv4 mapeado, colchetes e
  entrada inválida.
- `impact-check.test.ts`: os casos listados no passo 2. Espelhe o estilo de
  `apps/api/src/modules/sync/__tests__/protheus-error.test.ts` (funções puras,
  sem mock de Prisma).
- **Verificação:** `cd apps/api && npx vitest run` → todos passam.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` sai com 0, com os testes novos passando
- [ ] `npm run impact:check -w @addere/api -- --help` sai com 0
- [ ] Os dois `grep` do passo 3 não retornam nada
- [ ] `git status` mostra só os arquivos do escopo
- [ ] Linha do 019 atualizada em `plans/README.md`

## Condições de PARADA

- Algum campo da tabela de seções não existe no `schema.prisma` vivo.
- A seção exigiria SQL cru para ser respondida. Reporte qual seção e por quê;
  não use `$queryRaw`.
- O `metadata` de `IntelJobRun` não tem nenhuma chave `rows` em nenhum job.
  Nesse caso a seção `027` não mede nada: reporte antes de seguir.

## Notas de manutenção

- **Como usar na prática:** antes de publicar a API de cada plano da série, o
  operador roda no Shell do Render
  `npm run impact:check -w @addere/api -- --section <NNN>` e cola a saída no PR.
  `ATENÇÃO` não bloqueia sozinho; cada plano diz o que fazer com ela, na seção
  "Impacto nos clientes".
- No Shell do Render, nunca digite `<id>` literal: o bash lê `<` como
  redirecionamento.
- Um plano novo que mude comportamento por empresa ganha uma seção aqui, com o
  número dele.
- O `ip-class.ts` passa a ser a fonte única de "este IP é interno?". O plano 035
  troca as regex do `url-validator.ts` por ele.
