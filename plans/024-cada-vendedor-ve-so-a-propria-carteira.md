# Plano 024: Cada vendedor vê só a própria carteira e só mexe nos pedidos que pode ver

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/users/data-scope.ts apps/api/src/modules/customers/ apps/api/src/modules/orders/orders.routes.ts apps/api/src/modules/orders/orders.service.ts apps/api/src/modules/sync/orders.sync.ts`
> Se algum arquivo mudou (o plano 023 mexe em `users/`, mas não em
> `data-scope.ts`), compare os trechos de "Estado atual" com o código vivo. Se
> não baterem, é condição de PARADA.

## Status

- **Prioridade**: P1
- **Esforço**: S
- **Risco**: LOW no código. MED na operação: vendedor sem código passa a ver a
  carteira vazia, e é preciso falar com o cliente antes (ver "Impacto nos
  clientes").
- **Depende de**: 019, para a pré-checagem (seção `024`)
- **Categoria**: security
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não (o app passa a receber listas menores das mesmas rotas)
- **Migration**: não

## Por que isso importa

O resolvedor de escopo (`users/data-scope.ts`, plano 007) existe para que o
vendedor veja só a própria carteira. Ele tem três furos:

1. **Vendedor sem código Protheus** (`idVendProt` nulo, sem `intel.manager`)
   recebe `{}` como filtro, ou seja, **a carteira da empresa inteira**: até 500
   clientes com documento, telefone, e-mail e endereço.
2. **`GET /customers/:id`** filtra só por empresa e devolve o cliente com os
   últimos 50 pedidos, **de qualquer vendedor**, com os itens.
3. **`POST /orders/:id/sync` e `GET /orders/:id/status`** filtram só por
   empresa. Qualquer usuário da empresa que conheça o id envia ao Protheus o
   pedido PENDING de outro vendedor, antes de o dono terminar de editar.

## Estado atual

- **`apps/api/src/modules/users/data-scope.ts`**:
  - `customerWhere`, linhas 68-82. No `self` sem código, sem filtro; no `team`
    sem ninguém, a lista vazia já fecha.

    ```ts
    if (scope.kind === 'company') return {}
    if (scope.kind === 'team') {
      const team = await loadTeamInCompany(companyId, scope.managerId)
      const vendorCodes = [
        ...(scope.ownVendorCode ? [scope.ownVendorCode] : []),
        ...team.map((s) => s.idVendProt as string),
      ]
      return { vendorCode: { in: vendorCodes } }
    }
    return scope.vendorCode ? { vendorCode: scope.vendorCode } : {}
    ```

  - O cabeçalho do arquivo (linhas 4-7) diz a regra: "Vendedor: a própria
    carteira (Customer.vendorCode = idVendProt)". O `{}` do caso nulo nasceu no
    commit `6c1035c`. Antes dele, todo mundo via a empresa inteira, e o caso
    sem código ficou com o comportamento antigo.
  - Vendedor sem código também **não consegue** enviar pedido ao Protheus:
    `buildOrderPayload` (`apps/api/src/modules/sync/order-payload.ts:31-32`)
    recusa com "Vendedor sem código Protheus configurado (idVendProt)".
- **`apps/api/src/modules/customers/customers.service.ts`**:
  - `listCustomers` (linhas 32-51): já aplica o escopo.
  - `getCustomerById(companyId, id)` (linhas 53-70): não aplica.

    ```ts
    const customer = await prisma.customer.findFirst({
      where: { id, companyId, active: true },
      include: {
        orders: { orderBy: { createdAt: 'desc' }, take: 50,
          include: { items: { include: { product: { select: { id: true, name: true, unit: true } } } } } },
      },
    })
    ```

- **`apps/api/src/modules/customers/customers.routes.ts:21-29`**: o handler de
  `/:id` chama `getCustomerById(request.user.companyId!, id)` sem o visualizador.
- **`apps/api/src/modules/orders/orders.routes.ts`**:
  - Já existe o helper de leitura `ownersOf(request)` (linhas 32-36). Ele
    devolve `null` para escopo `company` (sem filtro de dono), os ids da equipe
    para o gerente e `[userId]` para o vendedor. `GET /orders/:id` usa esse
    recorte via `getOrder(owners, companyId, id)`.
  - `GET /:id/status` (linhas 93-101) e `POST /:id/sync` (linhas 104-116)
    **não** usam:

    ```ts
    const result = await syncOrderToProtheus(id, request.user.companyId!)
    ```

- **`apps/api/src/modules/orders/orders.service.ts:110`**: `ownerWhere(owners)`
  é uma função **não exportada** que monta o filtro de dono.
- **Quem chama essas rotas (conferido com grep):**
  - `POST /orders/:id/sync` e `GET /orders/:id/status`: só o app
    (`apps/mobile/src/hooks/usePedidos.ts:77,121`). O painel não chama.
  - **No app, o botão de envio aparece também para o gerente.** Em
    `apps/mobile/app/(app)/pedidos/[id]/index.tsx:231`, a condição é só
    `order.status === 'PENDING'`, sem `!isManager`; o Editar e o Cancelar (linha
    219) é que exigem `!isManager`. O gerente enviar o pedido de alguém da
    equipe é fluxo em uso, e este plano **mantém**.
  - `GET /customers/:id`: só o app (`apps/mobile/src/hooks/useClientes.ts:30`,
    a ficha do cliente).
- **Testes de referência:** `apps/api/src/modules/users/__tests__/data-scope.test.ts`
  (funções puras com `prismaMock`) e
  `apps/api/src/modules/orders/__tests__/orders-blocked-customer.test.ts`
  (rotas com `buildApp`).

## Impacto nos clientes

- **Quem é afetado:**
  - **(a)** Empresas que têm **vendedor ativo sem código Protheus e sem
    `intel.manager`**. Esse vendedor deixa de ver a carteira da empresa inteira
    e passa a ver a lista vazia na aba Clientes. É o efeito desejado, mas pode
    surpreender quem usa esse vendedor como "televendas que atende todo mundo".
  - **(b)** Qualquer usuário que abria ficha de cliente ou enviava pedido de
    outro vendedor fora do seu recorte: passa a receber 404.
- **O que fica igual:**
  - ADMIN, SUPERADMIN e quem tem `intel.admin` continuam vendo a empresa inteira.
  - O gerente continua vendo e enviando os pedidos da equipe.
  - O vendedor com código não percebe nada.
- **Ficha do cliente:** passa a listar só os pedidos que o visualizador pode
  ver. Para o vendedor, os dele. Se a carteira foi reatribuída, os pedidos do
  vendedor anterior somem da ficha do novo, o que é coerente com a aba Pedidos.
- **App antigo e fila:** as rotas e os formatos não mudam; só o recorte.
  - Um pedido na fila do aparelho de um vendedor sempre é dele: o
    `POST /orders` não muda.
  - Um `POST /orders/:id/sync` de pedido fora do recorte passa a dar 404. O app
    mostra o erro (`useSincronizarPedido`) e o pedido continua PENDING.
- **Pré-checagem obrigatória:** `npm run impact:check -w @addere/api -- --section 024`
  (plano 019), no Shell do Render. Para cada empresa com `ATENÇÃO`, antes do
  deploy, combinar com o cliente uma das três saídas:
  - cadastrar o código Protheus do vendedor (`idVendProt`);
  - dar `intel.manager` a quem é gerente;
  - aceitar que ele fique sem carteira.

  **Não publique com `ATENÇÃO` sem esse combinado.**
- **Ordem de publicação:** só a API. Sem OTA.
- **Como reverter:** `git revert`. Sem migration.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` | exit 0 |
| Lint | `npm run lint` | exit 0 |
| Testes do plano | `cd apps/api && npx vitest run src/modules/users src/modules/customers src/modules/orders` | todos passam |
| Todos (API) | `cd apps/api && npx vitest run` | todos passam |

## Escopo

**Dentro do escopo:**
- `apps/api/src/modules/users/data-scope.ts`: só o ramo `self` de `customerWhere`
- `apps/api/src/modules/users/__tests__/data-scope.test.ts`
- `apps/api/src/modules/customers/customers.service.ts`: só `getCustomerById`
- `apps/api/src/modules/customers/customers.routes.ts`: só o handler `/:id`
- `apps/api/src/modules/customers/__tests__/customers-scope.test.ts` (criar)
- `apps/api/src/modules/orders/orders.service.ts`: só exportar `ownerWhere`
- `apps/api/src/modules/orders/orders.routes.ts`: só os handlers `/:id/status` e `/:id/sync`
- `apps/api/src/modules/sync/orders.sync.ts`: só as assinaturas de `syncOrderToProtheus` e `consultOrderStatus`, que recebem o filtro de dono
- `apps/api/src/modules/orders/__tests__/orders-owner-scope.test.ts` (criar)

**Fora do escopo** (NÃO toque):
- `sellerWhere` e `orderOwnerIds` em `data-scope.ts`: já estão certos.
  **Não crie um resolvedor de escopo novo.** O plano 007 unificou os dois que
  existiam, e criar outro desfaz o 007.
- **O texto do `EmptyState` da aba Clientes do app** (`apps/mobile/app/(app)/clientes/index.tsx:152-160`).
  Hoje ele diz "Sincronize os clientes pelo painel web", o que é enganoso para o
  vendedor sem código. Trocar exige OTA: fica como desdobramento (ver "Notas de
  manutenção").
- O envio dentro de `syncOrderToProtheus` (claim, payload, reversão): é do plano 025.
- As rotas `/companies/:id/orders/*` do painel: já são do ADMIN, por `requireCompanyScope`.

## Fluxo de git

- Branch: `advisor/024-cada-vendedor-ve-so-a-propria-carteira`, a partir de `origin/staging`.
- Commits em português, ex.: `fix(escopo): vendedor sem código não vê a carteira da empresa inteira`.
- PR direto para `staging`. NÃO faça push nem abra PR sem o operador mandar.

## Passos

### Passo 1: o ramo `self` sem código fecha

Em `data-scope.ts`, `customerWhere`, troque a última linha:

```ts
// Sem código Protheus não há carteira: o vendedor não vê cliente nenhum
// (antes via a empresa inteira — plano 024). Igual ao 'team' sem equipe.
return scope.vendorCode ? { vendorCode: scope.vendorCode } : { vendorCode: { in: [] } }
```

O tipo de retorno já admite `{ vendorCode: { in: string[] } }`.

**Verificar**: `cd apps/api && npx vitest run src/modules/users/__tests__/data-scope.test.ts`
→ passa, com um caso novo:
`customerWhere(COMPANY_A, { kind: 'self', userId: 'u1', vendorCode: null })` →
`{ vendorCode: { in: [] } }`.

### Passo 2: a ficha do cliente com o recorte do visualizador

- **`orders.service.ts`:** exporte `ownerWhere` (só acrescente `export`).
- **`customers.service.ts`:** `getCustomerById` passa a ser
  `getCustomerById(companyId, id, viewer: { id: string; role: UserRole })`.
  - Resolve o escopo com `resolveViewerScope(viewer.id, viewer.role)`.
  - Aplica `...(await customerWhere(companyId, scope))` no `where` do cliente.
  - Aplica `ownerWhere(await orderOwnerIds(companyId, scope))` no
    `orders.where` do `include`.
- **`customers.routes.ts`:** passa `{ id: request.user.sub, role: request.user.role }`,
  igual ao handler da lista.
- Cliente fora do recorte → o `notFound('Cliente não encontrado')` que já
  existe. **Use 404, não 403**: não confirme que o id existe.

**Verificar**: `cd apps/api && npx vitest run src/modules/customers` → passa
(testes do passo 4).

### Passo 3: envio e consulta de status com o recorte de leitura

- **`orders.sync.ts`:** `syncOrderToProtheus(orderId, companyId, owners: string[] | null)`
  e `consultOrderStatus(orderId, companyId, owners: string[] | null)`.
  - No `syncOrderToProtheus`, o `updateMany` do claim passa a ter
    `where: { id: orderId, companyId, status: 'PENDING', ...ownerWhere(owners) }`.
  - O `findFirst` de quando o claim falha (linha 40) usa o mesmo filtro, para que pedido
    fora do recorte dê `notFound` e não "Apenas pedidos com status PENDING".
  - No `consultOrderStatus`, o `findFirst` (linhas 116-119) ganha
    `...ownerWhere(owners)`.
- **`orders.routes.ts`:** os dois handlers passam `await ownersOf(request)`.
- **A regra é o recorte de leitura, e não "só o dono":** o gerente envia pelo
  app os pedidos da equipe (ver "Estado atual"), e este plano não pode tirar
  isso dele.
- Confira com grep se há outro chamador de `syncOrderToProtheus` ou de
  `consultOrderStatus` (ex.: `companies.routes.ts` ou `sync.routes.ts`). Se
  houver, passe `null` quando a rota for de ADMIN com `requireCompanyScope`, e
  anote no PR.

**Verificar**: `cd apps/api && npx vitest run src/modules/orders src/modules/sync`
→ passa (testes do passo 4). `npm run type-check` → exit 0.

### Passo 4: testes

**`customers-scope.test.ts`**, com rota via `buildApp`, como em
`orders-blocked-customer.test.ts`:
- vendedor com código abre cliente da própria carteira → 200;
- o mesmo vendedor abre cliente de outra carteira → 404;
- vendedor sem código → a lista vem vazia (`findMany` chamado com
  `vendorCode: { in: [] }`), e a ficha de qualquer cliente dá 404;
- ADMIN abre qualquer cliente da empresa → 200, com o `include` de pedidos sem
  filtro de dono.

**`orders-owner-scope.test.ts`:**
- dono envia o próprio pedido → o claim é chamado com `userId: { in: [dono] }`;
- outro vendedor da mesma empresa envia → 404;
- gerente envia pedido da equipe → passa;
- ADMIN envia → o claim é chamado sem filtro de dono;
- status: o mesmo, para o vendedor de fora → 404.

**Verificar**: `cd apps/api && npx vitest run` → todos passam.

## Plano de testes

O que deve ser coberto está no passo 4, mais o caso puro do passo 1 em
`data-scope.test.ts`. Use como padrão
`apps/api/src/modules/orders/__tests__/orders-blocked-customer.test.ts`.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` passa, com os testes novos
- [ ] `grep -n ": {}$" apps/api/src/modules/users/data-scope.ts` não mostra mais o retorno do ramo `self` (o `company: {}` continua)
- [ ] `grep -rn "getCustomerById(request.user.companyId!, id)" apps/api/src` → nada
- [ ] `git status` mostra só os arquivos do escopo
- [ ] A saída da seção `024` do `impact:check` foi colada no PR
- [ ] Linha do 024 atualizada em `plans/README.md`

## Condições de PARADA

- **A seção `024` do `impact:check` mostra `ATENÇÃO`** e ninguém registrou o
  combinado com o cliente. Pare antes do deploy, não antes do código.
- **Há outro chamador de `syncOrderToProtheus` ou `consultOrderStatus`** cujo
  recorte você não consegue decidir pela regra do passo 3.
- **Algum teste existente de `/orders` ou `/customers` falha** por esperar ver
  dado fora do recorte. Pode ser regra de negócio que este plano não conhece:
  reporte.
- **A correção parece pedir um resolvedor de escopo novo.** Não crie.

## Notas de manutenção

- **Desdobramento registrado:** o `EmptyState` da aba Clientes do app deveria
  dizer "Seu usuário ainda não tem código de vendedor. Peça ao administrador."
  quando o usuário não tem `idVendProt`. Exige OTA. Combine com o próximo plano
  que toque o app (021, 030 ou 036).
- **Regra para rotas novas:** qualquer rota nova que leia cliente ou pedido por
  id passa pelo `resolveViewerScope` com `customerWhere` ou `orderOwnerIds`.
  Ao revisar PR, procure `findFirst({ where: { id, companyId` em
  `customers` ou `orders` sem `...ownerWhere` ou `...customerWhere`.
- A consulta de status chama o Protheus. Com o recorte, um usuário fora dele
  não dispara mais chamadas ao ERP com ids alheios.
