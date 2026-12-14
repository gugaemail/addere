# Plano 025: Pedido aceito pelo Protheus nunca volta a PENDING (e o envio ganha testes)

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/sync/orders.sync.ts apps/api/src/modules/sync/order-payload.ts apps/api/src/modules/sync/protheus.client.ts apps/api/src/modules/sync/__tests__/ apps/api/src/modules/companies/companies.routes.ts apps/api/src/modules/orders/orders.service.ts 'apps/web/src/app/(admin)/empresas/[id]/tabs/OrdersTab.tsx' apps/web/src/hooks/useCompany.ts`
>
> Diferenças esperadas:
> - O plano 022 pode ter mudado uma linha de `order-payload.ts` (o formatador da
>   emissão) e criado `__tests__/order-payload.test.ts`. Isso não é deriva:
>   acrescente seus casos ao arquivo que já existir.
> - O plano 024 pode ter mexido em `orders.routes.ts`, que está fora do escopo
>   deste plano.
>
> Qualquer outra diferença nos trechos de "Estado atual" é condição de PARADA.

## Status

- **Prioridade**: P1
- **Esforço**: M
- **Risco**: MED. Mexe no caminho que grava pedido real no ERP. Por isso o passo 1 só escreve testes do comportamento atual, antes de mudar qualquer linha
- **Depende de**: nenhum. Combina com o 026 (idempotência app → API), mas não depende dele
- **Categoria**: bug
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não (a API muda a resposta de um caso de erro, e o app atual já lida com ela)
- **Migration**: não

## Por que isso importa

`syncOrderToProtheus` faz um "claim" atômico (PENDING → SYNCED) e, em **qualquer**
erro depois dele, devolve o pedido a PENDING. Três situações tornam isso
perigoso:

1. **Timeout sem resposta.** O POST ao `apiPedido` tem teto de 60 s. Um
   Protheus lento grava o pedido e a resposta não chega a tempo. O pedido volta
   a PENDING sem número, o vendedor toca em "Sincronizar" de novo e o pedido
   nasce **duas vezes no ERP**.
2. **Erro depois do "Retorno 100".** Se o `update` que grava o
   `protheusOrderId` falhar, o `catch` também reverte. O ERP já tem o pedido,
   e o próximo envio duplica.
3. **Cancelamento durante o envio.** O admin cancela pelo painel em qualquer
   status. Se o envio em andamento falhar depois, o `revertToPending` (um
   `update` sem condição) apaga o cancelamento e o pedido volta a PENDING em
   silêncio.

Hoje nenhum teste importa `orders.sync.ts` nem `order-payload.ts`. Mexer no
envio é mexer às cegas no caminho de dinheiro do produto.

## Estado atual

- `apps/api/src/modules/sync/orders.sync.ts:31-112`: o envio. Trechos:

  ```ts
  // :34-37 — claim atômico
  const claimed = await prisma.order.updateMany({
    where: { id: orderId, companyId, status: 'PENDING' },
    data: { status: 'SYNCED' },
  })
  // :53-54 — reversão sem condição
  const revertToPending = () =>
    prisma.order.update({ where: { id: orderId }, data: { status: 'PENDING' } })
  // :63 — envio
  const rawResponse = await protheusPost(companyId, company.apiPedido, payload, creds)
  // :73-79
  if (retorno !== '100') {
    throw badGateway(toStr(first['Mensagem']) || 'Erro ao gravar pedido no Protheus')
  }
  const protheusOrderId = toStr(first['Pedido']) || null
  if (!protheusOrderId)
    throw badGateway('Pedido gravado no Protheus mas número do pedido não foi retornado')
  // :81-84
  await prisma.order.update({
    where: { id: orderId },
    data: { protheusOrderId, syncedAt: new Date() },
  })
  // :97-110 — qualquer erro: loga, reverte e relança
  } catch (err) {
    ...
    await revertToPending()
    throw err
  }
  ```

- `apps/api/src/modules/sync/protheus-logger.ts:17-38`: `logProtheusCall`
  **nunca lança**, porque engole o erro e faz `console.error`. Ainda assim, a
  ordem do código deve garantir que nada depois do "Retorno 100" leve à
  reversão.
- **Como os erros de rede chegam** (`apps/api/src/modules/sync/protheus.client.ts`):
  - Timeout do POST: `:154-157`, `req.destroy(new Error(\`Timeout de ${timeoutMs / 1000}s em ${urlStr}\`))`.
    Sem `response`. O teto padrão é `opts.timeoutMs ?? 60000` (`:285`).
  - Conexão derrubada no meio: `:292-297`. `ECONNRESET` ou `socket hang up`
    viram `new Error('Protheus encerrou a conexão sem responder. ...')`, sem
    `response`.
  - Resposta HTTP de erro (4xx/5xx do Protheus): `enrichError` (`:196-209`)
    lança com `response`.
  - Falhas **antes** de o pedido chegar ao Protheus não são ambíguas: o
    pedido com certeza não foi gravado. São elas:
    - URL recusada (`assertSafeUrl`);
    - falha no token (`getToken`, que usa axios e é chamado antes do `try` de
      `postJson`);
    - DNS (`ENOTFOUND`, `EAI_AGAIN`);
    - conexão recusada (`ECONNREFUSED`).
- **O payload já leva o id do Addere**: `order-payload.ts:70`,
  `C5_XIDPED: order.id`. Nada no código do Addere indica se o Protheus de cada
  cliente deduplica por esse campo (é um campo customizado do cliente). Este
  plano **não** conta com isso.
- **Saídas que já existem para o pedido SYNCED:**
  - `orders.service.ts:148-158`: `resetOrderToPending(companyId, orderId)` só
    aceita SYNCED e zera `protheusOrderId`/`syncedAt`. É exposto em
    `PATCH /orders/:id/reset-pending` (`orders.routes.ts:118-127`, permissão
    `orders.reset_pending`, que o ADMIN recebe por padrão). **Nenhuma tela
    chama essa rota hoje** (`grep -rn reset-pending apps/web/src apps/mobile`
    → nada).
  - O painel já cancela pedido por
    `PATCH /companies/:id/orders/:orderId/cancel` (`companies.routes.ts:256-264`,
    `companyScoped` = ADMIN da empresa ou SUPERADMIN). É o molde para a rota
    nova do passo 4.
  - `consultOrderStatus` (`orders.sync.ts:114-175`) exige `protheusOrderId`,
    então não serve para o pedido sem número.
- **Onde o `protheusStatus` aparece:**
  - no app, `apps/mobile/app/(app)/pedidos/[id]/index.tsx:164-165`
    (`InfoRow label="Status Protheus"`, se o campo `order.protheusStatus`
    estiver visível na configuração da empresa);
  - no painel, em lugar nenhum (`grep -rn protheusStatus apps/web/src` →
    nada).
  - O tipo compartilhado já tem o campo (`packages/types/src/index.ts:328`).
- **Botão "Sincronizar" do app:** só aparece para `status === 'PENDING'`
  (`apps/mobile/app/(app)/pedidos/index.tsx:61`). Um pedido mantido SYNCED não
  pode ser reenviado pelo vendedor.
- **Painel, aba Pedidos da empresa:**
  - `apps/web/src/app/(admin)/empresas/[id]/tabs/OrdersTab.tsx`:
    - `OrderStatusBadge` em `:27-38` (rótulo "Sincronizado" para SYNCED);
    - ações por linha em `:240-263` (JSON e Cancelar).
  - A mutation de cancelar está em `apps/web/src/hooks/useCompany.ts:150`. Siga
    o mesmo molde.
- **Padrão de teste:** `apps/api/src/modules/sync/__tests__/customers.sync.test.ts:1-30`
  (`vi.mock('@addere/db', ...)` com `prisma-mock`, `vi.mock('../protheus-logger', ...)`,
  `vi.mock('../utils', ...)` trocando só `getCredentials`).

## Impacto nos clientes

- **Quem é afetado:** todas as empresas que enviam pedido ao Protheus.
- **O que muda de forma visível**, só nos casos de falha:
  - **Timeout ou conexão derrubada no envio:**
    - **antes:** o pedido voltava a PENDING e podia ser reenviado (risco de
      duplicar);
    - **agora:** fica `SYNCED` sem número, com
      `protheusStatus = 'Enviado sem confirmação do Protheus'`;
    - **o vendedor:** recebe a mensagem "O Protheus não respondeu a tempo. O
      pedido pode ter sido gravado: não reenvie, peça ao administrador para
      conferir" e não vê mais o botão "Sincronizar" nesse pedido;
    - **o admin, no painel:** vê o selo "Sem confirmação" e, depois de conferir
      no Protheus pelo `C5_XIDPED` (o id do pedido no Addere, visível no botão
      JSON), usa "Liberar para reenvio".
  - **"Retorno 100" sem número:** o mesmo tratamento, com
    `protheusStatus = 'Gravado no Protheus sem número retornado'`.
  - **Falha ao gravar o número depois do "Retorno 100":** o pedido fica SYNCED
    sem número, e o número vai para o `ProtheusLog`.
  - **Cancelamento durante o envio:** o cancelamento passa a prevalecer.
  - **Recusa do Protheus** ("Retorno" diferente de 100, erro HTTP com
    resposta) e **falha antes do envio** (token, DNS, URL): continuam como
    hoje, com o pedido de volta a PENDING.
- **Quem sente mais:** empresas cujo Protheus estoura o tempo com frequência
  passam a ter pedidos em "Sem confirmação" para o admin resolver, em vez de
  pedidos duplicados.
- **Pré-checagem:** rode no Shell do Render
  `npm run impact:check -w @addere/api -- --section 025` (plano 019) e cole a
  saída no PR.
  - Com `ATENÇÃO` por timeouts nos últimos 30 dias, avise o administrador da
    empresa antes do deploy: ele vai começar a ver "Sem confirmação" e precisa
    saber conferir no Protheus.
  - Com `ATENÇÃO` por pedidos `SYNCED` sem número já existentes, esses pedidos
    passam a aparecer com o selo novo. Liste-os para o suporte.
- **App antigo e fila:**
  - o app não muda;
  - a resposta do caso ambíguo continua sendo um erro (agora 504), que o app já
    mostra como mensagem;
  - a fila offline não chama esta rota: ela cria pedidos (`POST /orders`), não
    os envia ao Protheus.
- **Ordem de publicação:** API e painel juntos. O painel novo depende da rota
  nova; o painel velho com a API nova só não mostra o selo.
- **Como reverter:** reverter os commits. O dado novo é só texto em
  `protheusStatus`, uma coluna que já existe, então nada fica inconsistente.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes do plano | `cd apps/api && npx vitest run src/modules/sync src/modules/companies` | todos passam |
| Todos da API | `cd apps/api && npx vitest run` | todos passam |
| Testes do web | `cd apps/web && npx vitest run` | todos passam |
| Builds | `npm run build:api` e `npm run build:web` | exit 0 (o do web precisa de `apps/web/.env.local`, copiado de `.env.local.example`) |

## Escopo

**Dentro do escopo:**
- `apps/api/src/modules/sync/orders.sync.ts`
- `apps/api/src/modules/sync/__tests__/orders.sync.test.ts` (criar)
- `apps/api/src/modules/sync/__tests__/order-payload.test.ts` (criar, ou acrescentar se o 022 já criou)
- `apps/api/src/modules/companies/companies.routes.ts`: rota nova de liberação
- `apps/api/src/modules/companies/__tests__/` ou o teste de rotas de empresa que já existir: um teste da rota nova (procure com `grep -rln "orders/.*cancel" apps/api/src/modules/companies/__tests__`)
- `apps/web/src/hooks/useCompany.ts`: mutation nova
- `apps/web/src/app/(admin)/empresas/[id]/tabs/OrdersTab.tsx`: selo e botão

**Fora do escopo** (NÃO toque):
- `protheus.client.ts`: não mude timeout, retry nem mensagens. Classifique o
  erro em `orders.sync.ts`.
- `orders.service.ts` `resetOrderToPending`: reuse a função como está.
- `apps/mobile/`: o app já se comporta certo com a resposta nova.
- `C5_XIDPED` e o resto do payload (o plano 022 mexe só em `C5_EMISSAO`).
- Qualquer tentativa de consultar o Protheus pelo `C5_XIDPED`: nenhuma API do
  Protheus conhecida aqui faz isso. Ver PARADA.

## Fluxo de git

- Branch: `advisor/025-pedido-aceito-nao-volta-a-pendente`, a partir de
  `origin/staging`.
- Commits em português, um por passo. Exemplo:
  `test(sync): caracterização do envio de pedido ao Protheus`.
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: testes de caracterização do comportamento ATUAL

**Não mude código de produção neste passo.**

1. Crie `apps/api/src/modules/sync/__tests__/orders.sync.test.ts`:
   - Mocks no molde de `customers.sync.test.ts`, mais
     `vi.mock('../protheus.client', () => ({ protheusPost: vi.fn() }))`.
   - Um pedido de fixture com `branch.idProtheus`, `customer.protheusCode`,
     `user.idVendProt` e um item com `product.protheusCode`.
   - `prismaMock.order.updateMany` resolve `{ count: 1 }`.
   - `prismaMock.order.findUniqueOrThrow` resolve o pedido.
   - `prismaMock.company.findUniqueOrThrow` resolve
     `{ id: 'c1', apiPedido: 'https://erp.example.com/pedido' }`.
2. Escreva testes para cada caso, afirmando o que acontece **hoje**:
   - **claim perdido** (`updateMany` → `{ count: 0 }`): lança 422, e
     `protheusPost` não é chamado;
   - **"Retorno" diferente de 100**: lança 502 com a `Mensagem`, e `revert`
     (`order.update` com `status: 'PENDING'`) é chamado;
   - **"Retorno 100" sem número**: lança 502, e reverte;
   - **"Retorno 100" com número**: `order.update` com `protheusOrderId`, e
     devolve `{ protheusOrderId }`;
   - **erro HTTP** (`protheusPost` rejeita com `{ response: { status: 500 } }`):
     reverte;
   - **timeout** (`protheusPost` rejeita com `new Error('Timeout de 60s em https://erp.example.com/pedido')`):
     reverte;
   - **falha ao gravar o número** (`order.update` rejeita na chamada que tem
     `protheusOrderId`): reverte.
3. Em `__tests__/order-payload.test.ts`, crie ou acrescente:
   - payload **com** transportadora e condição de pagamento (`C5_TRANSP` e
     `C5_CONDPAG` com os códigos);
   - payload **sem** as duas (strings vazias);
   - `C5_XIDPED === order.id`;
   - item com desconto (`C6_VALDESC` calculado como hoje);
   - produto sem `protheusCode` → 422.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync/__tests__/orders.sync.test.ts src/modules/sync/__tests__/order-payload.test.ts`
→ todos passam contra o código **sem mudança**. Faça o commit deste passo
sozinho.

### Passo 2: classificar a falha e nunca reverter o que pode estar no ERP

Em `orders.sync.ts`:

1. **Exporte uma função pura** `isAmbiguousSendFailure(err: unknown): boolean`.
   É `true` quando o erro **não** tem `response` e:
   - a mensagem começa com `'Timeout de '`; ou
   - a mensagem começa com `'Protheus encerrou a conexão sem responder'`; ou
   - `code` é `'ECONNRESET'` ou `'EPIPE'`.

   Qualquer outro erro sem `response` é falha antes do envio e dá `false`:
   - `ENOTFOUND`, `EAI_AGAIN`, `ECONNREFUSED`;
   - erro do token;
   - erro do `assertSafeUrl`.

2. **Troque `revertToPending`** por uma reversão condicional:

   ```ts
   // Só volta a PENDING o que ainda está no nosso claim: nunca um pedido
   // cancelado no meio do envio, nem um que já recebeu número (plano 025)
   const revertToPending = () =>
     prisma.order.updateMany({
       where: { id: orderId, status: 'SYNCED', protheusOrderId: null },
       data: { status: 'PENDING' },
     })
   ```

3. **Reestruture o fluxo** em três zonas.
   - (a) **Antes do POST e no POST:** em erro, se `isAmbiguousSendFailure(err)`:
     - não reverta;
     - grave `protheusStatus: 'Enviado sem confirmação do Protheus'` com
       `updateMany({ where: { id: orderId, status: 'SYNCED', protheusOrderId: null } })`;
     - registre o `logProtheusCall` com `success: false` e
       `metadata: { orderId, ambiguous: true }`;
     - lance `new AppError(504, 'O Protheus não respondeu a tempo. O pedido pode ter sido gravado: não reenvie — peça ao administrador para conferir no Protheus.')`.

     Senão, reverta e relance, como hoje.
   - (b) **Resposta com "Retorno" diferente de 100:** reverta e lance 502, como
     hoje.
   - (c) **"Retorno 100":**
     - **sem número:** não reverta. Grave
       `protheusStatus: 'Gravado no Protheus sem número retornado'` (mesmo
       `updateMany` condicional), registre o log e lance
       `badGateway('O Protheus gravou o pedido mas não devolveu o número: confira no Protheus antes de reenviar.')`.
     - **com número:** grave `protheusOrderId` e `syncedAt` com até 3
       tentativas (laço simples, sem espera exponencial).
       - Se as 3 falharem: registre o log com
         `metadata: { orderId, protheusOrderId, numberNotSaved: true }` e
         `success: true`, e devolva normalmente `{ protheusOrderId, mensagem }`.
         **Nunca** reverta: o pedido está no ERP.

   O `logProtheusCall` de sucesso continua depois da gravação. Ele não lança,
   mas ponha-o fora do `try` que reverte, para que nenhuma mudança futura nele
   possa disparar reversão.

4. **Ajuste os testes do passo 1** que mudam de comportamento, deixando um
   comentário `// plano 025:` explicando a mudança:
   - timeout → não reverte, grava o `protheusStatus` e lança 504;
   - "100" sem número → não reverte, grava o `protheusStatus` e lança 502;
   - falha ao gravar o número → 3 tentativas, sem reversão, devolve sucesso.

   Os casos "Retorno diferente de 100" e "erro HTTP" continuam revertendo.
   Confira que a reversão agora é `updateMany` com
   `status: 'SYNCED', protheusOrderId: null`.

5. **Acrescente estes testes:**
   - `ECONNREFUSED` (erro com `code: 'ECONNREFUSED'`, sem `response`) → reverte;
   - erro do token (`new Error('timeout of 15000ms exceeded')`, sem `response`)
     → reverte. Essa mensagem é do axios, não do `postJson`;
   - pedido cancelado durante o envio: o `updateMany` da reversão é chamado com
     o `where` condicional. Com o mock devolvendo `{ count: 0 }`, nada mais é
     escrito;
   - testes unitários de `isAmbiguousSendFailure` para cada `code` e mensagem.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync` → todos passam.
`grep -n "prisma.order.update({ where: { id: orderId }, data: { status: 'PENDING' }" apps/api/src/modules/sync/orders.sync.ts`
→ nenhuma linha.

### Passo 3: rota do painel para liberar o reenvio

Em `companies.routes.ts`, logo abaixo da rota de cancelar (`:256-264`):

```ts
// PATCH /companies/:id/orders/:orderId/reset-pending — libera para reenvio o
// pedido que ficou SYNCED sem número (plano 025). O admin confere antes no
// Protheus, pelo C5_XIDPED, que o pedido NÃO foi gravado.
```

- Use `companyScoped`.
- Chame `resetOrderToPending(id, orderId)` de `orders.service.ts`.
- Antes, recuse com 422 o pedido que tem `protheusOrderId`:
  `'Pedido com número do Protheus não é liberado para reenvio'`. Pedido com
  número está no ERP.

Faça essa checagem na rota, com um `prisma.order.findFirst({ where: { id: orderId, companyId: id }, select: { protheusOrderId: true } })`,
ou numa função nova em `orders.service.ts`. Se escolher a função nova, liste o
arquivo no PR.

Teste no arquivo de rotas de empresa que já existir:
- ADMIN da empresa libera;
- ADMIN de outra empresa → 403;
- pedido com número → 422.

**Verificar**: `cd apps/api && npx vitest run src/modules/companies` → todos
passam.

### Passo 4: selo e botão no painel

1. **Em `useCompany.ts`**, crie a mutation `useResetCompanyOrder(companyId)`,
   no molde da de cancelar (`:150`), chamando
   `api.patch(\`/companies/${companyId}/orders/${orderId}/reset-pending\`)` e
   invalidando as mesmas queries.

2. **Em `OrdersTab.tsx`**, quando `o.status === 'SYNCED' && !o.protheusOrderId`:
   - **Selo:** troque o selo da coluna Status por um `Badge variant="warning"`
     com o texto "Sem confirmação". Use o componente `Badge` que já existe.
     Nenhuma cor fixa: só as variantes do `Badge`.
   - **Texto do selo:** se `o.protheusStatus` existir, mostre-o no `title` do
     selo.
   - **Botão:** acrescente `Button variant="outline" size="xs"` "Liberar para
     reenvio". Ele abre a confirmação que a tela já usa para cancelar (o mesmo
     componente de confirmação), com o texto:

     > Confira no Protheus, pelo campo C5_XIDPED = {o.id}, que este pedido NÃO
     > foi gravado. Se ele estiver lá, não libere: o reenvio cria um pedido
     > duplicado.

3. Ícones, se houver: só Lucide, com `strokeWidth={1.5}`.

**Verificar**:
- `cd apps/web && npx vitest run` → todos passam;
- `npm run type-check` → exit 0;
- `npm run build:web` → exit 0.

### Passo 5: verificação completa

**Verificar**:
- `npm run lint` → exit 0;
- `cd apps/api && npx vitest run` → todos passam;
- `npm run build:api` → exit 0.

## Plano de testes

- `orders.sync.test.ts`: os 7 casos de caracterização, ajustados no passo 2,
  mais ECONNREFUSED, erro do token, cancelamento concorrente e os unitários
  de `isAmbiguousSendFailure`.
- `order-payload.test.ts`: com e sem transportadora e condição, `C5_XIDPED`,
  desconto e produto sem código.
- Rota nova: liberação permitida, outra empresa e pedido com número.

## Critérios de conclusão

- [ ] O commit do passo 1 existe sozinho e os testes dele passavam contra o código antigo
- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` e `cd apps/web && npx vitest run` saem com 0
- [ ] `npm run build:api` e `npm run build:web` saem com 0
- [ ] `grep -n "isAmbiguousSendFailure" apps/api/src/modules/sync/orders.sync.ts` acha a definição e o uso
- [ ] `git status` mostra só os arquivos do escopo
- [ ] Linha do 025 atualizada em `plans/README.md`

## Condições de PARADA

- O código ou um comentário do repositório indicam que o Protheus deduplica
  pelo `C5_XIDPED`, ou existe uma consulta por esse campo (procure
  `C5_XIDPED` e `XIDPED` em `apps/api` e `docs`). Isso muda a decisão: com
  deduplicação, reenviar seria seguro. Reporte sem implementar.
- Os testes de caracterização do passo 1 não conseguem reproduzir o
  comportamento atual sem mudar código de produção.
- O painel não tem componente de confirmação reutilizável na `OrdersTab` e
  criar um exigiria mexer fora do escopo.
- O `protheusStatus` é sobrescrito por algum job automático (procure escritas
  em `protheusStatus`). Nesse caso o texto "Enviado sem confirmação" sumiria
  sozinho: reporte onde.

## Notas de manutenção

- O estado "SYNCED sem número" é o sinal de "precisa de gente". Se um dia
  existir uma consulta do Protheus pelo `C5_XIDPED`, um job pode resolver esses
  pedidos sozinho, gravando o número ou liberando para reenvio.
- Uma rota "informar o número do Protheus à mão" fica de fora de propósito.
  Hoje o pedido sem número que está no ERP fica SYNCED sem número, o que não
  causa duplicação. Só a consulta de status (`apiConsPed`) fica indisponível
  para ele.
- O plano 026 resolve a outra ponta da duplicação: o app reenviando
  `POST /orders`. Os dois são independentes.
- Na revisão, olhe com lupa a ordem do passo 2: nenhuma linha depois do
  "Retorno 100" com número pode chegar a `revertToPending`.
