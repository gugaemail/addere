# Plano 050: Último preço faturado por cliente e produto, ligado por empresa

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte; não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 3b47866..HEAD -- apps/mobile/src/components/order-form/ 'apps/mobile/app/(app)/novo-pedido/index.tsx' 'apps/mobile/app/(app)/pedidos/[id]/editar.tsx' apps/api/src/modules/customers/ apps/api/src/modules/intelligence/protheus-sql/contracts.ts apps/api/src/modules/intelligence/sync/contract-sync.service.ts apps/api/src/modules/intelligence/protheus-sql/mock-dataset.ts packages/db/prisma/schema.prisma`
>
> Diferença esperada: o 049 (a prop `mode` do `PickerField`, o `appConfig`, o
> `useAppConfig` e a coluna `appConfig`). Qualquer outra mudança é deriva:
> confira se os trechos de "Estado atual" continuam lá e, se não continuam,
> PARE.

## Status

- **Situação**: DONE em 14/12/2026 (desligado por padrão; falta o roteiro no aparelho).
  Ajuste no mesmo dia: o número vem como "NF" ou "Pedido" conforme a consulta
  de vendas (`C6_PRCVEN` é pedido, `D2_PRCVEN` é nota); ver `plans/README.md`
- **Prioridade**: P2
- **Esforço**: M
- **Risco**: LOW. Desligado por padrão, e o preço do pedido só muda quando o
  vendedor toca para usar o último preço.
- **Depende de**: **049** (a coluna `appConfig`, o `resolveAppConfig`, a rota
  `/me/app-config` e a aba "Aplicativo").
- **Categoria**: feature (pedido de vendedor em campo)
- **Planejado em**: commit `3b47866` (`origin/staging`), 2026-12-11; revisto
  em 2026-12-13 com as decisões do usuário
- **Toca o app**: **sim, só JavaScript**: sai por OTA, sem build
- **Migration**: **sim**, uma coluna nula nova em `intel_sales_items`

## Por que isso importa

Pedido de um vendedor: cada cliente tem um preço negociado, e o app mostra o
preço cheio da tabela. Hoje o vendedor procura no Protheus a última venda
daquele cliente e digita o preço à mão, item por item.

**Decisões do usuário (13/12/2026):**

1. A função é **configurável no painel**, por empresa.
2. O app **mostra** o último preço e dá a opção de **atualizar um item** ou
   **todos os itens do pedido** com ele. O carrinho não troca o preço sozinho.
3. A fonte é a **nota fiscal de venda que o sistema já sincroniza** do
   Protheus (contrato SALES, tabela `intel_sales_items`). Pedidos feitos pelo
   app e consulta ao vivo no Protheus ficam de fora.

## Estado atual

### A nota que o sistema já puxa

O contrato SALES (`protheus-sql/contracts.ts:119`) é sincronizado para
`SalesItem` (`intel_sales_items`) pelo `contract-sync.service.ts`:

- `mapSalesRows` (linha ~95) grava `orderRef` (nota: `D2_DOC+D2_SERIE`),
  `itemSeq`, `productCode`, `date`, `customerCode`, `loja` (vazio vira `'01'`),
  `vendorCode`, `quantity` e `amount`.
- **Não existe preço unitário.** `amount` é a coluna `valor` da consulta da
  empresa. Nas referências de nota ela é `D2_VALBRUT`, o valor bruto do item,
  **com IPI e ICMS-ST**. `amount / quantity` daria um preço acima do que se
  digita no pedido, e diferente de empresa para empresa (depende do que cada
  uma pôs em `valor`). Não use essa conta.
- O preço que se quer é o `D2_PRCVEN`: preço unitário de venda da nota,
  líquido de desconto e sem impostos. Na referência de pedidos, o equivalente
  é o `C6_PRCVEN`.
- Modos do sync: completo (35 dias, primeira execução e carga semanal),
  incremental (o que mudou, numa janela de 400 dias) e a **"Carga inicial"**
  do painel (`jobs/backfill.ts`), que recarrega **13 meses** em janelas
  mensais (botão na tela Inteligência → Consultas → Vendas).
- O sync só roda para empresas com a Inteligência ligada
  (`jobs/scheduler.ts:101`, `intelligenceEnabled: true`).
- O índice `[companyId, customerCode, loja, date]` atende à busca por
  cliente.

Consequência: para a função ter dado, a empresa precisa (1) ter a Inteligência
ligada, (2) acrescentar a coluna `preco_unit` à consulta de vendas e publicar
de novo e (3) rodar a Carga inicial para preencher o histórico. Os três são
feitos no painel, sem código.

### O preço no carrinho

- `cartItemFromProduct` (`components/order-form/types.ts:27`) usa
  `productPriceForUf` (tabela por UF) e `discount: 0`. **Não muda** neste
  plano.
- No catálogo do passo 2 (`novo-pedido/index.tsx` ~316), cada linha mostra
  `R$ {fmtMoeda(productPriceForUf(item, customerUf))} / {item.unit}`.
- O carrinho do passo 3 (`novo-pedido/index.tsx` ~440) e a edição
  (`pedidos/[id]/editar.tsx`) renderizam um `CartItemEditor` por item.
- O `CartItemEditor` deixa editar o preço quando `orderItem.unitPrice` está
  visível. O campo é **não controlado** (`defaultValue` mais o texto digitado
  num `ref`, plano 021): mudar `item.unitPrice` por fora **não atualiza** o
  que está escrito. Para aplicar um preço por botão, o editor precisa remontar
  (troque a `key`).
- `OrderItem.unitPrice` é `Decimal(10, 2)`; a API aceita `unitPrice >= 0` e
  `discount` de 0 a 100 (`orders.schema.ts:16-18`).

### O cliente

- `Customer` tem `protheusCode` e `loja`. O recorte de quem vê qual cliente é
  `customerWhere` (`users/data-scope.ts:68`), usado por `getCustomerById`
  (`customers/customers.service.ts:61`).

### Cache do app

O React Query grava no aparelho (`persistPolicy.ts`), com `staleTime` de 24 h
e `gcTime` de 7 dias (`lib/query-client.ts`). Uma consulta nova entra no cache
gravado sem configuração extra.

## Impacto nos clientes

| Quem | O que muda | Precisa avisar? |
|---|---|---|
| Todas as empresas, no deploy | **Nada.** `lastPrice.enabled` nasce falso, e a coluna nova nasce vazia | não |
| Sync de vendas de quem não mexer na consulta | Nada: `preco_unit` é opcional, e sem ela a coluna fica nula | não |
| Motor de sinais e agente | Nada: continuam lendo `amount` e `quantity`; ninguém além da rota nova lê `unitPrice` | não |
| Empresa que ligar a função | No catálogo e no carrinho aparece "Último: R$ X · NF · data", com "Usar" no item e "Usar em todos" no pedido | sim: avisar os vendedores |
| Empresa ligada sem `preco_unit` na consulta | Nada aparece; o painel avisa o que falta | não |
| Empresa com a Inteligência desligada (hoje, a Empresa teste 02) | Não há notas sincronizadas: nada aparece; o painel avisa | não |
| Empresa com `orderItem.unitPrice` oculto | Nada aparece, mesmo ligada | não |
| Valor do pedido | Só muda quando o vendedor toca em "Usar" ou "Usar em todos" | não |
| App antigo (antes da OTA) | Nada: não chama a rota nova | não |
| Sem sinal | Mostra o último preço já buscado para aquele cliente com sinal; cliente nunca aberto, nada | não |

O passo 1 acrescenta ao `impact:check` uma seção que mostra, por empresa, o
que falta para a função ter dado, inclusive **qual coluna a consulta de
vendas publicada usa como `valor`**: é a prova, com o banco de produção, de que
o valor gravado hoje não é o preço unitário.

## Comandos que você vai precisar

```bash
npm run db:generate
npm run type-check
npm test -w @addere/api -- contract-sync contracts last-prices companies
npm test -w @addere/mobile -- lastPrice types
npm run lint
npm run impact:check -w @addere/api    # só com banco
```

Migration sem banco: `prisma migrate diff --from-migrations ./prisma/migrations --to-schema-datamodel ./prisma/schema.prisma --script`
(em `packages/db`). A CI `db-migrations` valida.

## Escopo

**Dentro:**

- `packages/types/src/app-config.ts`: a chave `lastPrice`.
- `packages/types/src/last-price.ts` (novo): DTO.
- Contrato SALES: coluna opcional `preco_unit` e as referências.
- `SalesItem.unitPrice` (schema e migration) e o `mapSalesRows`.
- `apps/api/src/modules/customers/`: rota `GET /customers/:id/last-prices`.
- `apps/api/src/modules/companies/`: schema do PATCH aceita `lastPrice`;
  rota de diagnóstico para o painel.
- Seção `[050]` no `impact:check`.
- App: `hooks/useLastPrices.ts` e `utils/lastPrice.ts` (novos),
  `CartItemEditor.tsx`, as duas telas do pedido.
- Painel: seção "Último preço do cliente" na aba "Aplicativo" do 049.

**Fora (decidido em 13/12):**

- Pedidos feitos pelo app como fonte.
- Consulta ao vivo no Protheus.
- Carrinho já entrando com o último preço.

**Fora (outros motivos):**

- Filtrar pela filial do pedido: `SalesItem` não guarda a filial. Ver "Notas
  de manutenção".
- Botão para voltar ao preço da tabela depois de usar o último.
- Bloquear ou alertar preço abaixo do último ou da tabela.

## Fluxo de git

- Branch `feat/050-ultimo-preco`, a partir de `origin/staging` **depois** do
  merge do 049.
- Commits em português, um por passo.
- PR para `staging`. API e migration antes da OTA.

## Passos

### Passo 0: pré-checagem

Checagem de deriva, `npm ci`, `npm run db:generate`, `npm run type-check`.
Confirme que o 049 está na base: `grep -n "resolveAppConfig" packages/types/src/app-config.ts`
tem de achar a função. Se não achar, PARE.

### Passo 1: a configuração e o `impact:check`

1. Em `CompanyAppConfig` (049), acrescente:

   ```ts
   lastPrice: {
     enabled: boolean    // padrão false
     maxAgeDays: number  // padrão 365; aceita de 30 a 730
   }
   ```

   O `resolveAppConfig` valida cada campo sozinho (`maxAgeDays` fora da faixa
   vira 365). O schema do PATCH aceita `lastPrice` parcial, com `.strict()`.

2. **Seção `[050]` no `impact:check`**, por empresa:
   - `lastPrice` resolvido;
   - Inteligência ligada? (se não: `→ ATENÇÃO: sem Inteligência não há notas sincronizadas`);
   - consulta SALES publicada? A expressão usada como `valor` (o trecho antes
     de `AS valor`, por regex, sem diferenciar maiúsculas; ex.: `D2_VALBRUT`) e
     se ela traz `AS preco_unit`;
   - notas em 365 dias: total de itens e quantos têm `unitPrice`;
   - `orderItem.unitPrice` oculto? (se sim: `→ ATENÇÃO: com o preço oculto a função não aparece`).

   O SQL é da empresa e não tem segredo; mostre só o trecho do `valor`, não a
   consulta inteira.

Testes: `resolveAppConfig` com `lastPrice` parcial, inválido e ausente; PATCH
de `lastPrice` preserva `pickers` (e o contrário, que o 049 já testa); a
função que extrai a expressão do `valor` (com `AS valor`, `as VALOR`, quebra
de linha e sem a coluna).

Commit: `feat(empresas): opção de último preço no appConfig e seção no impact:check (plano 050)`

### Passo 2: a nota passa a guardar o preço unitário

1. **Contrato SALES**: acrescente `col('preco_unit', false, 'number')`. Nas
   referências:
   - as duas de nota (incremental e faturamento): `D2_PRCVEN AS preco_unit`;
   - a de pedidos: `C6_PRCVEN AS preco_unit`.

   No `helpText`, uma frase: "A coluna opcional `preco_unit` (D2_PRCVEN ou
   C6_PRCVEN) é o preço unitário líquido, sem impostos; é dela que sai o último
   preço do cliente no app. Depois de acrescentar, publique e rode a Carga
   inicial para preencher o histórico."

2. **Banco**: em `SalesItem`, `unitPrice Decimal? @db.Decimal(14, 4) // D2_PRCVEN: preço unitário líquido (plano 050)`.
   Migration `AAAAMMDDHHMMSS_sales_item_unit_price` só com o
   `ALTER TABLE "intel_sales_items" ADD COLUMN "unitPrice" DECIMAL(14,4);`.
   Coluna nula: no Postgres, o `ADD COLUMN` sem padrão não reescreve a tabela.

3. **`mapSalesRows`**: `unitPrice` é `null` quando a coluna não veio ou veio
   vazia, e o número quando veio. Atenção: o `toNum` (`sync/utils.ts:21`)
   devolve **0** para valor ausente. Não use direto: 0 viraria "último preço
   R$ 0,00". Leia `get('preco_unit')`, trate `null`, `undefined` e texto vazio
   como `null`, e só então converta. O tipo `SalesItemRecord` ganha `unitPrice: number | null`.
   O `upsert` do modo incremental e o `createMany` do completo já gravam o
   registro inteiro; confira que `unitPrice` vai junto.

4. `mock-dataset.ts`: `preco_unit` nas linhas de exemplo do SALES.

**Testes** (`intelligence/sync/__tests__/` e `protheus-sql/__tests__/`):

- `mapSalesRows` com `preco_unit`, sem a coluna e com a coluna vazia (os dois
  últimos dão `null`);
- o validador de contrato aceita a consulta sem `preco_unit` (opcional);
- as três referências do SALES continuam passando no `validateSql`;
- os testes do motor que usam `SalesItem` não mudam.

Commit: `feat(inteligencia): nota de venda guarda o preço unitário (preco_unit) (plano 050)`

### Passo 3: a rota `GET /customers/:id/last-prices`

Serviço `customers/last-prices.service.ts` e a rota registrada no módulo de
clientes, com `authenticate`, `requireCompany` e
`userRateLimit(30, '1 minute')`.

1. Carregue o cliente **pelo recorte** (`getCustomerById` com o usuário): fora
   da carteira do vendedor, 404, como as outras rotas de cliente.
2. `resolveAppConfig(company.appConfig).lastPrice`. Desligado, ou
   `orderItem.unitPrice` em `fieldConfig.hidden`: devolva
   `{ enabled: false, items: [] }` com 200.
3. Cliente sem `protheusCode`: `{ enabled: true, items: [] }`.
4. Busque em `SalesItem`: `companyId`, `customerCode = protheusCode`,
   `loja = customer.loja ?? '01'` (o mesmo padrão do `mapSalesRows`),
   `unitPrice` não nulo, `quantity > 0` e `date` a partir de hoje menos
   `maxAgeDays`, no dia de São Paulo (`zonedParts` de `@addere/types`; o
   teste-guarda do 037 recusa fuso literal). Ordene por `date desc`, depois
   `orderRef desc` e `itemSeq desc`, para o empate ser sempre o mesmo. `take:
   5000`. Fique com a primeira linha de cada `productCode`.
5. Associe cada `productCode` ao `Product` ativo da empresa (um `findMany` com
   `protheusCode: { in: [...] }`). Produto fora do catálogo fica de fora.
6. Resposta (tipos em `packages/types/src/last-price.ts`):

   ```ts
   interface LastPriceItem {
     productId: string
     productCode: string
     unitPrice: number  // arredondado em 2 casas, como o OrderItem grava
     quantity: number
     date: string       // AAAA-MM-DD
     document: string   // orderRef: a nota (D2_DOC+D2_SERIE)
   }
   interface LastPricesDto {
     enabled: boolean
     items: LastPriceItem[]
   }
   ```

**Testes** (`customers/__tests__/last-prices.test.ts`, com Prisma mockado no
estilo dos testes de rota):

- desligado: `enabled: false` e nenhuma leitura de `SalesItem`;
- preço oculto no `fieldConfig`: o mesmo;
- vendedor pedindo cliente de outra carteira: 404;
- fica com a nota mais recente de cada produto; empate de data resolvido pela
  ordem fixa;
- ignora `unitPrice` nulo, `quantity <= 0` e nota fora da janela;
- `loja` nula no cliente procura `'01'`;
- produto fora do catálogo não aparece;
- `unitPrice` com 4 casas sai arredondado em 2.

Commit: `feat(clientes): último preço faturado por produto (plano 050)`

### Passo 4: o app mostra, e o vendedor usa num item ou em todos

1. **Funções puras** em `utils/lastPrice.ts`:

   ```ts
   /** { price: "R$ 12,30", meta: "NF 000123 · 05/11/26" }: as duas linhas do item do carrinho */
   export function lastPriceParts(item: LastPriceItem): { price: string; meta: string }

   /** "Último: R$ 12,30 · NF 000123 · 05/11/26": a linha única do catálogo */
   export function lastPriceLabel(item: LastPriceItem): string

   /** O item com o último preço; desconto vai a 0 (o D2_PRCVEN já é líquido). */
   export function applyLastPrice(item: CartItem, last: LastPriceItem): CartItem

   /** Itens que mudariam: há último preço e ele difere do preço atual (ou há desconto). */
   export function itemsToUpdate(cart: CartItem[], prices: Map<string, LastPriceItem>): CartItem[]

   /** Aplica a todos os que mudariam; conta os atualizados e os sem nota anterior. */
   export function applyLastPricesToCart(
     cart: CartItem[],
     prices: Map<string, LastPriceItem>
   ): { cart: CartItem[]; updated: number; withoutHistory: number }
   ```

2. **`hooks/useLastPrices.ts`**: `useQuery` com a chave
   `['last-prices', customerId]`, `enabled` só com a função ligada
   (`useAppConfig`), o preço visível (`useFieldVisible('orderItem.unitPrice')`)
   e cliente escolhido. `staleTime` de 10 min. Devolve um
   `Map<productId, LastPriceItem>` (vazio enquanto carrega ou em erro). Confira
   que a chave não cai no filtro de busca do `persistPolicy`.

3. **Catálogo do passo 2**: abaixo do preço da tabela, quando houver, o
   `lastPriceLabel` em texto secundário, com o ícone `History` do Lucide.

4. **Item do carrinho** (`CartItemEditor`, prop nova
   `lastPrice?: LastPriceItem` e `onUseLastPrice?: () => void`): numa faixa de
   largura inteira logo abaixo da linha de quantidade, preço e subtotal (a
   coluna do preço é estreita demais para o rótulo), com fundo
   `colors.brand.tint`, o ícone `History`, o preço em duas linhas
   ("Último: **R$ 82,50**" e, embaixo, "NF 004512 · 05/11/26") e, à direita,
   um botão de texto **"Usar"**. Quando o item já está com aquele preço e
   desconto zero, o botão dá lugar a "✓ Em uso" (ícone `Check`). Decidido na
   maquete aprovada em 14/12.

5. **Todos os itens** (passo 3 do pedido novo e tela de edição): no topo da
   lista de itens, quando `itemsToUpdate` não for vazio, o botão do kit
   (`Button`, variante secundária, largura inteira, ícone `History`)
   **"Usar o último preço em todos os itens"**. O toque abre um
   `Alert.alert` com o título **"Usar o último preço?"**, os botões
   **"Cancelar"** e **"Trocar preços"** e a mensagem:

   > Trocar o preço de N itens pelo último preço faturado para este cliente?
   > O desconto desses itens volta a zero. Os itens sem nota anterior ficam
   > como estão.

   Confirmado, aplica `applyLastPricesToCart` e mostra, no lugar do botão
   (que some, porque não sobra item a trocar), uma faixa com
   "N itens atualizados" e, se houver, "M sem nota anterior". Um "Usar" num
   item depois disso tira a faixa.

   Atenção, aprovado na maquete: num item com desconto, "Usar" pode **subir**
   o subtotal (R$ 145,00 com 5% = R$ 137,75 vira R$ 138,00 sem desconto). É o
   comportamento certo, porque o preço da nota já é líquido.

6. **Remontar os campos**: como o preço é não controlado, um contador de
   revisão no estado da tela entra na `key` de cada `CartItemEditor` e sobe a
   cada "Usar" ou "Usar em todos". Sem isso, o total muda e o campo continua
   mostrando o preço antigo.

7. Na edição de pedido, o cliente é `order.customer.id`.

Regras de marca: cores de `colors`, ícones Lucide com `strokeWidth={1.5}`,
espaçamento de 4 em 4, componentes do kit.

**Testes** (Jest): as quatro funções de `utils/lastPrice.ts` (rótulo com data
no formato dd/mm/aa; desconto zerado; item igual ao último não entra em
`itemsToUpdate`; contagem de atualizados e sem histórico) e o
`cartItemFromProduct` sem mudança (o `types.test.ts` passa como está).

Commit: `feat(app): último preço no catálogo e no carrinho, num item ou em todos (plano 050)`

### Passo 5: o painel

Na aba "Aplicativo" (049), seção **"Último preço do cliente"**:

- **Mostrar o último preço faturado** (liga e desliga).
- **Notas dos últimos**: 90, 180, 365 (padrão) ou 730 dias.

Para os avisos, crie `GET /companies/:id/app-config/last-price-status`
(`companyScoped`), que devolve
`{ intelligenceEnabled, salesPublished, salesHasUnitPrice, notesWithPrice, priceHidden }`
(`notesWithPrice`: itens de nota com `unitPrice` nos últimos 365 dias). Use a
mesma extração do `impact:check` (passo 1) para `salesHasUnitPrice`. Com a
função ligada, a seção mostra o que faltar:

- Inteligência desligada: "O último preço vem das notas fiscais que a
  Inteligência sincroniza. Com a Inteligência desligada, nada aparece no app."
- Consulta de vendas sem `preco_unit`: "A consulta de vendas publicada não
  traz o preço unitário. Em Inteligência → Consultas → Vendas, acrescente
  `D2_PRCVEN AS preco_unit`, publique e rode a Carga inicial para preencher os
  últimos 13 meses."
- Com a coluna, mas `notesWithPrice = 0`: "A consulta já traz o preço
  unitário, mas nenhuma nota foi carregada com ele ainda. Rode a Carga
  inicial."
- Preço oculto na aba Campos: "O preço unitário está oculto no app. Com ele
  oculto, o último preço não aparece."

Teste da rota de diagnóstico: cada aviso com o seu caso; ADMIN de outra
empresa recebe 403.

Commit: `feat(painel): último preço do cliente na aba Aplicativo, com o que falta (plano 050)`

### Passo 6: roteiro

Na staging, com uma empresa de teste com Inteligência e `apiSql`:

1. Empresa desligada: catálogo e carrinho iguais a hoje.
2. Ligue no painel: aparecem os avisos de consulta sem `preco_unit`.
3. Acrescente `D2_PRCVEN AS preco_unit` à consulta de vendas, rode a prévia
   (a coluna aparece), publique e rode a Carga inicial. Os avisos somem.
4. No app, abra um cliente com nota recente: o catálogo mostra o último preço
   nos produtos que ele comprou.
5. Ponha dois produtos com histórico e um sem no carrinho. "Usar" num item:
   o campo de preço muda na tela, o desconto zera e o total acompanha.
6. "Usar o último preço em todos os itens": a confirmação diz 1 item (o outro
   já foi), e depois "1 item atualizado" e "1 sem nota anterior".
7. Envie o pedido e confira no Protheus que o `C6_PRCVEN` saiu com o último
   preço.
8. Modo avião depois de abrir o cliente com sinal: o último preço continua.
9. Edição de pedido: o mesmo comportamento.
10. Compare o preço de três clientes com a última nota de cada um no Protheus
    (`D2_PRCVEN`).

### Depois do deploy em produção (para o usuário, por empresa)

1. Rodar `npm run impact:check -w @addere/api` e olhar a seção `[050]`.
2. Na empresa que vai usar: Inteligência → Consultas → Vendas, acrescentar
   `D2_PRCVEN AS preco_unit`, publicar e rodar a Carga inicial.
3. Aba "Aplicativo": ligar "Mostrar o último preço faturado".
4. Conferir três clientes contra o Protheus antes de avisar os vendedores.

## Plano de testes

| Teste | Onde | Prova |
|---|---|---|
| `resolveAppConfig` com `lastPrice` | types ou API | padrão, parcial, inválido |
| Extração do `valor` e do `preco_unit` | `ops/__tests__/` | variações de escrita |
| `mapSalesRows` com e sem `preco_unit` | `intelligence/sync/__tests__/` | `null` sem a coluna |
| Referências do SALES | `protheus-sql/__tests__/` | passam no `validateSql` |
| Rota `last-prices` | `customers/__tests__/last-prices.test.ts` | os 8 casos do passo 3 |
| Rota de diagnóstico | `companies/__tests__/` | avisos e 403 |
| Funções do carrinho | `apps/mobile/src/utils/__tests__/lastPrice.test.ts` | um item e todos |
| Migration | CI `db-migrations` | coluna nova aplicada |
| Tela e Protheus | roteiro do passo 6 | aparelho e nota real |

## Critérios de conclusão

- [ ] `npm run type-check`, `npm test` e `npm run lint` verdes na raiz; CI do PR verde.
- [ ] Com `lastPrice.enabled` falso, nenhum teste antigo de carrinho, pedido ou sync muda.
- [ ] O motor de sinais não lê `unitPrice` (`grep -rn "unitPrice" apps/api/src/modules/intelligence/engine` vazio).
- [ ] `impact:check` mostra a seção `[050]`, com a expressão do `valor` de cada empresa.
- [ ] Roteiro do passo 6 feito, inclusive os itens 7 e 10.
- [ ] Linha do 050 atualizada em `plans/README.md`.

## Condições de PARADA

- O 049 não está na base.
- A migration gera algo além do `ADD COLUMN`.
- Alguma referência do SALES deixa de passar no `validateSql` depois do
  `preco_unit`.
- `getCustomerById` deixou de aplicar o recorte do vendedor (plano 024): a rota
  nova vazaria preço de cliente de outra carteira.
- No item 10 do roteiro, o preço do app não bate com o `D2_PRCVEN` da nota:
  reporte com a consulta publicada e os números, sem ajustar a conta às
  cegas.

## Notas de manutenção

- **Por que não `amount / quantity`**: o `valor` do SALES é o que cada empresa
  escolheu, e a referência usa `D2_VALBRUT` (com impostos). A conta daria um
  preço que não é o do pedido. O `preco_unit` é explícito.
- **Filial**: `SalesItem` não guarda a filial da nota. Para "último preço só da
  filial do pedido", acrescente ao SALES uma coluna opcional `filial`
  (`D2_FILIAL`), grave em `SalesItem` e filtre na rota. Fica para um plano
  próprio, se alguma empresa pedir.
- **Preencher o carrinho sozinho**: foi recusado em 13/12. Se voltar, é uma
  opção nova no `lastPrice`, desligada por padrão, usando o mesmo
  `applyLastPrice` no `cartItemFromProduct`.
- **Voltar à tabela**: o vendedor pode digitar o preço; se pedirem um botão,
  ele usa `productPriceForUf` e o mesmo contador de revisão.
