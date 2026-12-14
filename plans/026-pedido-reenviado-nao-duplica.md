# Plano 026: Pedido reenviado pela fila do app não é criado duas vezes

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/orders/ packages/types/src/index.ts packages/db/prisma/schema.prisma apps/mobile/src/utils/createOrder.ts apps/mobile/src/services/syncHandlers.ts 'apps/mobile/app/(app)/novo-pedido/index.tsx'`
>
> Diferenças esperadas, que não são deriva:
> - o plano 024 pode ter mexido em `orders.routes.ts` (recorte de dono nas
>   rotas por id);
> - o plano 021 pode ter mexido em `novo-pedido/index.tsx` (`Keyboard.dismiss()`
>   no confirmar).
>
> Nesses arquivos, confira só que os trechos citados aqui continuam iguais.
> Qualquer outra diferença é condição de PARADA.

## Status

- **Prioridade**: P1
- **Esforço**: M
- **Risco**: MED. Muda o contrato do `POST /orders`, com campo novo e opcional, e exige migration e OTA
- **Depende de**: nenhum obrigatório. Sai no mesmo OTA dos planos 021 (carrinho) e 030 (fila)
- **Categoria**: bug
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: **sim, só JavaScript**: sai por OTA, sem build
- **Migration**: **sim**: coluna `orders.clientRequestId` e índice único `(companyId, clientRequestId)`, em commit separado, por último

## Por que isso importa

O vendedor trabalha com sinal ruim. Quando ele confirma um pedido online, o app
faz `POST /orders` com timeout de 30 s. Em timeout, erro de rede ou 5xx, o app
**enfileira o mesmo payload** e a fila reenvia depois. Se a primeira tentativa
chegou ao servidor e só a resposta se perdeu, o reenvio cria um **segundo
pedido**. A mesma coisa acontece quando o app morre durante o envio: o item
`syncing` volta a `pending` e é reenviado.

O `POST /orders` não tem nenhuma chave de idempotência. A visita já resolveu
isso, com o `clientId` gerado no app (E7). O pedido, que é o que vale dinheiro,
ficou sem.

O pedido duplicado vai parar no painel e, se o vendedor sincronizar os dois,
também no Protheus.

## Estado atual

- **API:**
  - `apps/api/src/modules/orders/orders.schema.ts:3-27`: `createOrderSchema`,
    sem nenhum id gerado no cliente.
  - `apps/api/src/modules/orders/orders.routes.ts:65-75`:

    ```ts
    // POST /orders
    app.post(
      '/',
      { ...auth, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const input = createOrderSchema.parse(request.body)
        const permissions = await getEffectivePermissions(request.user.sub, request.user.role)
        const order = await createOrder(request.user.sub, request.user.companyId!, input, permissions)
        return reply.status(201).send(order)
      }
    )
    ```

  - `apps/api/src/modules/orders/orders.service.ts`:
    - `:218-258`: `createOrder` valida o cliente, a transportadora, a condição
      e os produtos, calcula os preços e faz `prisma.order.create({ ..., include: orderInclude })`
      **sem condição nenhuma**;
    - `:7-17`: o `orderInclude`.
  - **Padrão de violação de unicidade:**
    `apps/api/src/modules/billing/billing-events.ts:56-58`:

    ```ts
    export function isUniqueViolation(err: unknown): boolean {
      return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
    }
    ```

    O handler global transforma um P2002 não tratado em 409 "Registro
    duplicado" (`lib/error-handler.ts:25`).
  - **Molde de idempotência por id do cliente:**
    `apps/api/src/modules/intelligence/app/visits.routes.ts:19-20`
    (`clientId: z.string().uuid()`).
- **Tipos:** `packages/types/src/index.ts:360-369`, `interface CreateOrderInput`
  (usado pelo app).
- **App:**
  - `apps/mobile/src/utils/createOrder.ts:35-85`: `submitOrder(payload, meta)`.
    - Sem rede, faz `enqueue('order', payload)`.
    - Online, faz `api.post<Order>('/orders', payload)`.
    - No `catch`, um 4xx é relançado. Qualquer outro erro (sem `status`, como
      timeout ou rede, e 5xx) faz `enqueue('order', payload)` com o **mesmo**
      payload.
  - `apps/mobile/src/services/syncHandlers.ts:96-104`: o handler `order` da
    fila faz `api.post('/orders', payload)`. `isValidOrderPayload` (`:23-32`)
    só confere `customerId`, `branchId` e `items`, então um campo a mais passa.
  - `apps/mobile/app/(app)/novo-pedido/index.tsx:704-720`: `handleConfirm`
    monta o payload e chama `submitOrder`. Com erro, o vendedor pode tocar em
    "Confirmar" de novo.
  - `apps/mobile/src/utils/uuid.ts`: `generateUuid()`, já usado para o
    `clientId` da visita (`novo-pedido/index.tsx:15` e `:752`).
  - **Ninguém mais cria pedido:**
    - `grep -rn "'/orders'" apps/web/src` → nada;
    - `pedidos/[id]/editar.tsx` usa `PUT /orders/:id`, que é atualização e
      fica fora deste plano.
- **Testes de referência:**
  - API: `apps/api/src/modules/orders/__tests__/orders-uf-price.test.ts`
    (`buildApp` + `prismaMock` + `app.jwt.sign`).
  - App: `apps/mobile/src/utils/__tests__/createOrder.test.ts`.

## Impacto nos clientes

- **Quem é afetado:** todas as empresas, e só no caminho em que o app cria
  pedido.
- **O que muda de forma visível:** nada no caminho feliz. Quando o reenvio de um
  pedido que já foi criado acontece, a API devolve o pedido existente em vez de
  criar outro. A fila marca o item como enviado, e o pedido aparece uma vez só.
- **App antigo nos aparelhos e itens já na fila:**
  - o campo é **opcional**, e payload sem `clientRequestId` é tratado
    exatamente como hoje (cria sempre);
  - itens enfileirados por versões antigas continuam funcionando, mas sem a
    proteção;
  - a proteção vale para os pedidos criados depois do OTA.
- **Painel:** não cria pedido e não muda.
- **Pré-checagem:** rode no Shell do Render
  `npm run impact:check -w @addere/api -- --section 026` (plano 019) e cole a
  saída no PR.
  - A seção conta os grupos de pedidos suspeitos de duplicação (mesmo vendedor,
    cliente e total, a até 10 min um do outro).
  - `ATENÇÃO` não bloqueia: é a medida do problema e a lista que o suporte
    confere com o cliente. **Este plano não apaga nem junta duplicados
    antigos.**
- **Migration:** a coluna nasce nula para todos os pedidos existentes. Um índice
  único com NULL não conflita no Postgres. A criação do índice numa tabela
  `orders` pequena é instantânea; mesmo assim, publique fora do horário
  comercial.
- **Ordem de publicação (obrigatória):** migration → API → OTA do app.
  - **App novo contra API velha:** o zod da API velha descarta o campo
    desconhecido em silêncio (o `z.object` não é `.strict()`), e o pedido nasce
    sem proteção. Não quebra, mas também não protege.
  - **API nova contra app velho:** sem o campo, vale o comportamento antigo.
- **Como reverter:**
  - **API:** reverter o commit de código. A coluna e o índice podem ficar,
    porque nada lê a coluna fora deste plano.
  - **App:** reverter o OTA (republicar o update anterior).

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes da API | `cd apps/api && npx vitest run src/modules/orders` | todos passam |
| Testes do app | `cd apps/mobile && npx jest src/utils src/services --ci` | todos passam |
| Todos | `cd apps/api && npx vitest run` e `cd apps/mobile && npx jest src/ --ci` | todos passam |
| Prisma | `cd packages/db && npx prisma validate` e `npx prisma generate` | exit 0 |
| Build | `npm run build:api` | exit 0 |

## Escopo

**Dentro do escopo:**
- `packages/db/prisma/schema.prisma`: campo e índice no `model Order`
- `packages/db/prisma/migrations/<carimbo>_order_client_request_id/migration.sql` (criar)
- `packages/types/src/index.ts`: `clientRequestId?: string` em `CreateOrderInput`
- `apps/api/src/modules/orders/orders.schema.ts`
- `apps/api/src/modules/orders/orders.service.ts`
- `apps/api/src/modules/orders/orders.routes.ts`: só o handler de `POST /`
- `apps/api/src/modules/orders/__tests__/orders-idempotency.test.ts` (criar)
- `apps/mobile/src/utils/createOrder.ts`
- `apps/mobile/app/(app)/novo-pedido/index.tsx`: só o `handleConfirm` e um `useRef`
- `apps/mobile/src/utils/__tests__/createOrder.test.ts`

**Fora do escopo** (NÃO toque):
- `updateOrderSchema` e `PUT /orders/:id`: atualização não cria pedido.
- `syncHandlers.ts`: o handler reenvia o payload inteiro, que já vai carregar
  o campo. Não precisa mudar.
- O envio ao Protheus (`sync/orders.sync.ts`): é o plano 025.
- Limpeza de duplicados antigos: decisão do cliente, fora do código.

## Fluxo de git

- Branch: `advisor/026-pedido-reenviado-nao-duplica`, a partir de
  `origin/staging`.
- Commits, nesta ordem:
  1. `feat(orders): POST /orders idempotente por clientRequestId`
  2. `feat(mobile): pedido leva clientRequestId na tentativa e na fila`
  3. `feat(db): coluna clientRequestId em orders` (a migration, por último)
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: schema do Prisma e tipo compartilhado

No `model Order` de `packages/db/prisma/schema.prisma`, acrescente:

```prisma
  // Id gerado no app uma vez por pedido (plano 026): o reenvio da fila depois
  // de uma resposta perdida devolve o pedido existente em vez de criar outro
  clientRequestId String?
```

Ao lado dos índices existentes, acrescente
`@@unique([companyId, clientRequestId])`.

Em `packages/types/src/index.ts`, `CreateOrderInput`, acrescente
`clientRequestId?: string` com um comentário de uma linha.

**Verificar**: `cd packages/db && npx prisma validate && npx prisma generate`
→ exit 0.

### Passo 2: a API aceita a chave e devolve o pedido existente

1. **Schema:** em `orders.schema.ts`, `createOrderSchema` ganha
   `clientRequestId: z.string().uuid().optional()`.

2. **Service:** em `orders.service.ts`, crie e exporte

   ```ts
   export async function createOrderIdempotent(
     userId: string,
     companyId: string,
     input: CreateOrderInput,
     permissions: Set<string>
   ): Promise<{ order: OrderWithInclude; created: boolean }>
   ```

   O tipo de retorno do pedido é o do `createOrder` que já existe (use
   `Awaited<ReturnType<typeof createOrder>>`). O comportamento:

   - **sem `clientRequestId`:** `{ order: await createOrder(...), created: true }`;
   - **com `clientRequestId`:**
     1. procure
        `prisma.order.findUnique({ where: { companyId_clientRequestId: { companyId, clientRequestId } }, include: orderInclude })`.
        Se existir e `order.userId === userId`, devolva `{ order, created: false }`.
        Se existir com outro dono, lance
        `conflict('Identificador de pedido já usado por outro usuário')`;
     2. senão, chame `createOrder`, passando o `clientRequestId` para o
        `prisma.order.create` (acrescente `clientRequestId: input.clientRequestId`
        no `data` de `createOrder`);
     3. em erro de unicidade (P2002, que é a corrida entre duas requisições com
        a mesma chave), repita a busca do item 1 e devolva o resultado com
        `created: false`.

   Para o P2002, não importe de `billing/`: escreva o teste
   `err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'`
   localmente, ou reaproveite o padrão. `Prisma` vem de `@prisma/client`, como
   em `billing-events.ts`.

3. **Rota:** em `orders.routes.ts`, o handler de `POST /` passa a chamar
   `createOrderIdempotent` e responde `reply.status(created ? 201 : 200).send(order)`.

**Verificar**: `cd apps/api && npx vitest run src/modules/orders` → todos
passam (os testes antigos continuam verdes).

### Passo 3: testes de idempotência na API

Crie `apps/api/src/modules/orders/__tests__/orders-idempotency.test.ts`, no
molde de `orders-uf-price.test.ts`. Casos:

1. **Sem `clientRequestId`:** `order.create` é chamado e a resposta é 201.
2. **Chave nova:** `order.findUnique` → `null`, `order.create` é chamado com
   `data.clientRequestId` e a resposta é 201.
3. **Chave repetida, mesmo dono:** `order.findUnique` → o pedido com
   `userId: 'sales-1'`. A resposta é 200 com o mesmo `id`, e `order.create`
   **não** é chamado.
4. **Chave repetida, outro dono:** a resposta é 409.
5. **Corrida:** `order.findUnique` → `null` na primeira vez e o pedido na
   segunda, e `order.create` rejeita com um `PrismaClientKnownRequestError`
   `P2002`. A resposta é 200.
6. **Chave que não é uuid:** a resposta é 400.

**Verificar**: `cd apps/api && npx vitest run src/modules/orders/__tests__/orders-idempotency.test.ts`
→ 6 passam.

### Passo 4: o app gera a chave uma vez por pedido

1. **`novo-pedido/index.tsx`:**
   - crie `const clientRequestIdRef = useRef(generateUuid())` (o
     `generateUuid` já está importado na linha 15);
   - no `handleConfirm`, inclua `clientRequestId: clientRequestIdRef.current`
     no objeto passado a `submitOrder`;
   - depois de um resultado bem-sucedido (`result.synced` ou `result.queued`),
     troque a ref por `generateUuid()`. O próximo pedido da mesma tela é outro
     pedido.
   - **Não** troque a ref no `catch`: o vendedor que toca em "Confirmar" de
     novo depois de um erro está reenviando **o mesmo** pedido.

2. **`createOrder.ts`:** nada muda na lógica. O `payload` recebido já carrega a
   chave, e tanto a tentativa online quanto os dois `enqueue('order', payload)`
   usam esse mesmo objeto. Acrescente só um comentário acima de `submitOrder`:
   "o `clientRequestId` do payload vai na tentativa e na fila: é ele que faz o
   reenvio devolver o pedido existente (plano 026)".

3. **Testes em `createOrder.test.ts`:**
   - com rede, o `api.post` recebe o payload com `clientRequestId`;
   - em timeout (rejeição sem `response`), o `enqueue` recebe o **mesmo**
     `clientRequestId`;
   - sem rede, o `enqueue` recebe o payload com a chave.

**Verificar**:
- `cd apps/mobile && npx jest src/utils/__tests__/createOrder.test.ts --ci` →
  passa;
- `npm run type-check` → exit 0.

### Passo 5: migration (por último, commit separado)

Crie `packages/db/prisma/migrations/<AAAAMMDDhhmmss em UTC>_order_client_request_id/migration.sql`.
O carimbo tem de ser **posterior** ao da última pasta (hoje
`20261029200000_llm_cost_controls`). Conteúdo:

```sql
-- Idempotência do POST /orders (plano 026): id gerado no app por pedido
ALTER TABLE "orders" ADD COLUMN "clientRequestId" TEXT;

CREATE UNIQUE INDEX "orders_companyId_clientRequestId_key" ON "orders"("companyId", "clientRequestId");
```

Confira o nome do índice com o que o Prisma geraria:

```
cd packages/db
npx prisma migrate diff --from-migrations ./prisma/migrations --to-schema-datamodel ./prisma/schema.prisma --shadow-database-url <url do Postgres descartável> --script
```

Com a sua migration já na pasta, a saída tem de vir **vazia**.

Para validar, use um Postgres descartável. A porta 5432 é de outro projeto: use
5433 ou a próxima livre.

```
docker run --name addere-026-pg -e POSTGRES_PASSWORD=pg -p 5433:5432 -d postgres:16-alpine
```

Com `DATABASE_URL`/`DATABASE_URL_DIRECT` apontando para ele, rode
`npx prisma migrate deploy`, depois o `migrate diff` acima, e por fim
`docker rm -f addere-026-pg`.

**Verificar**: `migrate deploy` aplica sem erro e o `migrate diff` sai vazio.

### Passo 6: verificação completa

**Verificar**:
- `npm run type-check`, `npm run lint` → exit 0
- `cd apps/api && npx vitest run` → todos passam
- `cd apps/mobile && npx jest src/ --ci` → todos passam
- `npm run build:api` → exit 0

## Plano de testes

- **API:** os 6 casos do passo 3, mais os testes existentes de `orders/__tests__`
  sem alteração.
- **App:** os 3 casos do passo 4. O teste antigo de `createOrder.test.ts`
  continua verde.
- **Manual, depois do OTA, em staging:** criar um pedido com o modo avião ligado
  logo depois de tocar em "Confirmar", reconectar e conferir que só um pedido
  aparece no painel.

## Critérios de conclusão

- [ ] `npx prisma validate` sai com 0, e a migration aplica num Postgres descartável com o `migrate diff` vazio
- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` e `cd apps/mobile && npx jest src/ --ci` saem com 0
- [ ] `grep -n "clientRequestId" apps/mobile/app/\(app\)/novo-pedido/index.tsx` acha a ref e o uso no payload
- [ ] A migration está num commit separado, o último da branch
- [ ] `git status` mostra só os arquivos do escopo
- [ ] Linha do 026 atualizada em `plans/README.md`

## Condições de PARADA

- O `createOrderSchema` é `.strict()` ou é reutilizado num lugar que recusaria o
  campo novo.
- Existe outro caminho de criação de pedido além do `novo-pedido`, como uma
  "duplicar pedido" ou uma criação pelo painel. Ele também precisaria da chave:
  reporte qual é.
- O `syncStore` reescreve ou filtra o payload ao enfileirar, de modo que a chave
  se perderia. Confira em `src/store/syncStore.ts`, na função `enqueue`.
- O `migrate diff` mostra diferença além da coluna e do índice deste plano.
  Indica deriva entre o schema e as migrations: não a corrija aqui.

## Notas de manutenção

- O `clientRequestId` é por **empresa**: dois aparelhos diferentes nunca geram o
  mesmo uuid na prática, e o recorte por empresa evita colisão entre clientes.
- Se um dia houver "editar pedido offline" criando outro pedido, ele precisa da
  própria chave.
- O plano 030 (fila) dá saída ao pedido recusado pela API. Os dois mexem na
  fila de pedidos, mas em pontos diferentes: este plano no payload, o 030 na
  tela de pendentes.
- Revise com lupa, no PR, que a ref **não** é renovada no `catch` do
  `handleConfirm`: renovar ali traria de volta o pedido duplicado.
