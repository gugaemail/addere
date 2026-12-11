# Plano 050: Último preço praticado por cliente e produto, ligado por empresa

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte; não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 3b47866..HEAD -- apps/mobile/src/components/order-form/ 'apps/mobile/app/(app)/novo-pedido/index.tsx' 'apps/mobile/app/(app)/pedidos/[id]/editar.tsx' apps/mobile/src/utils/orderPrefill.ts apps/api/src/modules/customers/ apps/api/src/modules/intelligence/protheus-sql/ apps/api/src/modules/intelligence/admin/queries.schema.ts apps/api/src/modules/intelligence/app/stock.routes.ts packages/db/prisma/schema.prisma packages/types/src/intelligence.ts`
>
> Diferença esperada: o 049 (a prop `mode` do `PickerField`, o `appConfig` e o
> `useAppConfig`). Qualquer outra mudança é deriva: confira se os trechos de
> "Estado atual" continuam lá e, se não continuam, PARE.

## Status

- **Prioridade**: P2
- **Esforço**: L
- **Risco**: MED. Mexe no preço que entra no carrinho quando o preenchimento
  automático está ligado. Desligado por padrão.
- **Depende de**: **049** (a coluna `appConfig`, o `resolveAppConfig`, a rota
  `/me/app-config` e a aba "Aplicativo").
- **Categoria**: feature (pedido de vendedor em campo)
- **Planejado em**: commit `3b47866` (`origin/staging`), 2026-12-11
- **Toca o app**: **sim, só JavaScript**: sai por OTA, sem build
- **Migration**: **sim**, um valor novo no enum `IntelQueryName`

## Por que isso importa

Pedido de um vendedor: cada cliente tem um preço negociado, e o app mostra o
preço cheio da tabela. Hoje o vendedor abre o Protheus (ou liga para o
escritório) para achar o último orçamento fechado daquele cliente e digita o
preço à mão, item por item.

O pedido é: ao montar o pedido, ver o **último preço praticado para aquele
cliente naquele produto**, e de preferência já entrar com ele.

Nem toda empresa trabalha assim. Quem tem preço único por tabela não quer o
carrinho mudando sozinho. Por isso tudo aqui é **ligado por empresa** e tem
três chaves: ligar, de onde vem o preço, e se o carrinho já entra com ele.

## Estado atual

### O preço que entra no carrinho

`cartItemFromProduct` (`apps/mobile/src/components/order-form/types.ts:27`)
monta o item com `unitPrice: productPriceForUf(product, customerUf)` (a tabela,
por UF) e `discount: 0`. Tem três chamadores:

| Onde | Linha | Quando |
|---|---|---|
| `app/(app)/novo-pedido/index.tsx` | 228 | toque no produto, no passo 2 |
| `app/(app)/pedidos/[id]/editar.tsx` | 118 | produto acrescentado na edição |
| `src/utils/orderPrefill.ts` | 49 | mix sugerido pela visita (E13) |

No catálogo do passo 2 (~linha 316), cada linha mostra
`R$ {fmtMoeda(productPriceForUf(item, customerUf))} / {item.unit}`.

O `CartItemEditor` deixa editar o preço quando `orderItem.unitPrice` está
visível no `fieldConfig`. O campo é **não controlado**: usa `defaultValue`,
com o texto digitado guardado num `ref` (`typed.current.unitPrice`, plano 021).
Mudar `item.unitPrice` por fora **não atualiza** o que está escrito no campo;
para aplicar um preço por um botão, o `Input` precisa remontar (troque a `key`
dele).

A API aceita qualquer `unitPrice >= 0` e `discount` de 0 a 100
(`orders.schema.ts:16-18`). Não existe preço mínimo nem alerta de preço abaixo
da tabela.

### O que já existe de histórico

**Pedidos feitos pelo app** (`Order` e `OrderItem`):

- `OrderItem` grava `unitPrice` (antes do desconto), `discount` (%) e
  `quantity`.
- O pedido conta como fechado quando `status = 'SYNCED'` e `protheusOrderId`
  não é nulo. A data é `emissao ?? createdAt`.
- Só cobre o que passou pelo app. Na saída do `impact:check` de 11/12, a Rava
  teve **4 pedidos em 180 dias**. Sozinha, essa fonte quase nunca vai ter o
  preço.

**Vendas do Protheus já sincronizadas** (`SalesItem`, contrato SALES):

- Têm cliente, produto, data e quantidade, mas **não servem para preço
  unitário**. A coluna `valor` é `D2_VALBRUT` na referência de faturamento
  (bruto, com impostos) e `C6_VALOR` na de pedidos. Valor dividido por
  quantidade daria um número errado, e diferente de empresa para empresa.
- Não use `SalesItem` para este plano.

**Consulta ao vivo no Protheus** (molde a copiar):

- O estoque ao vivo (E22, `intelligence/app/stock.routes.ts`) roda o contrato
  `STOCK`, que é `ON_DEMAND`. Cada empresa publica a própria SQL; a API troca
  os placeholders (`substitutePlaceholders`), roda pelo
  `resolveSqlAdapter(company).run(...)` com timeout de 8 s, guarda 10 min em
  memória e, sem consulta publicada ou com falha, cai no dado do sync e diz de
  onde veio o número (`source`).
- O `intel:onboarding` não cobra contrato `ON_DEMAND`
  (`scripts/intel-onboarding-check.ts:72`). Um contrato novo `ON_DEMAND` não
  muda a prontidão de ninguém.
- `IntelQueryName` é enum no Prisma (`schema.prisma:593`), no tipo
  (`packages/types/src/intelligence.ts:6`) e no Zod
  (`admin/queries.schema.ts:4`). `mock-dataset.ts:272` tem um
  `Record<IntelQueryName, ...>`: o `tsc` acusa se faltar o novo.
- Os placeholders aceitos são FILIAL, DATA_INI, DATA_FIM, HOJE, VENDEDOR,
  PRODUTO, DESDE e INCREMENTAL (`placeholders.ts`). Código vale pela
  `CODE_PATTERN` (`/^[A-Za-z0-9 ]{1,20}$/`) e entra com `quoteCode`.
- A prévia do painel preenche os placeholders em
  `placeholder-values.ts` (`buildPlaceholderValues`); o PRODUTO, por exemplo,
  vem do primeiro produto ativo com código.

### O cliente e a filial do pedido

- O vendedor escolhe cliente e filial no passo 1 (`handleStep1Complete`).
  `Customer` tem `protheusCode` e `loja`; `Branch` tem `idProtheus`.
- O recorte de quem vê qual cliente é `customerWhere` (`users/data-scope.ts:68`),
  usado por `getCustomerById` (`customers/customers.service.ts:61`).

### Cache do app

O cache do React Query vai para o aparelho (`persistPolicy.ts`), com
`staleTime` de 24 h e `gcTime` de 7 dias (`lib/query-client.ts`). Uma consulta
nova entra no cache gravado sem configuração extra.

## Impacto nos clientes

| Quem | O que muda | Precisa avisar? |
|---|---|---|
| Todas as empresas, no deploy | **Nada.** `lastPrice.enabled` nasce falso | não |
| Empresa que ligar só a exibição | No catálogo e no item do carrinho aparece "Último: R$ X · data". O preço do carrinho continua o da tabela | sim: avisar os vendedores |
| Empresa que ligar o preenchimento | O item já entra no carrinho com o último preço e desconto daquele cliente; sem histórico, entra o da tabela, como hoje | **sim**: o pedido muda de valor. Combinar com a empresa antes |
| Empresa que escolher a fonte Protheus | Uma chamada ao `apiSql` por cliente aberto no pedido (com cache de 10 min). Precisa publicar a consulta `LAST_PRICE` | sim: o consultor publica a SQL |
| Empresa com `orderItem.unitPrice` oculto | Nada aparece e nada é preenchido, mesmo ligado: quem esconde o preço não quer o vendedor mexendo nele | não |
| Inteligência e agente | O contrato novo é `ON_DEMAND`: fica fora do sync e da prontidão. Publicado, só o rótulo e a definição entram no `DADOS.md` do agente, como os do `STOCK`; nenhum preço | não |
| App antigo (antes da OTA) | Nada: não chama a rota nova | não |
| Sem sinal | Mostra o último preço buscado para aquele cliente, se já foi buscado com sinal; senão, nada (e a tabela, como hoje) | não |

Na saída de 11/12: todas as 4 empresas têm o preço visível no app; Rava e
Empresa Demonstração têm `apiSql` configurado. O passo 1 acrescenta ao
`impact:check` uma seção que mostra, por empresa, o que cada fonte cobriria.

## Comandos que você vai precisar

```bash
npm run db:generate
npm run type-check
npm test -w @addere/api -- last-price contracts placeholders queries
npm test -w @addere/mobile -- lastPrice types orderPrefill
npm run lint
npm run impact:check -w @addere/api    # só com banco
```

Migration sem banco: `prisma migrate diff --from-migrations ./prisma/migrations --to-schema-datamodel ./prisma/schema.prisma --script`
(em `packages/db`). A CI `db-migrations` valida.

## Escopo

**Dentro:**

- `packages/types/src/app-config.ts`: a chave `lastPrice`.
- `packages/types/src/last-price.ts` (novo): DTO e a escolha do mais recente.
- Contrato `LAST_PRICE`: `contracts.ts`, `placeholders.ts`,
  `placeholder-values.ts`, `queries.schema.ts`, `intelligence.ts`,
  `mock-dataset.ts`, o enum no Prisma e a migration.
- `apps/api/src/modules/customers/last-prices.service.ts` e `.routes.ts` (novos).
- `apps/api/src/modules/companies/`: schema do PATCH aceita `lastPrice`.
- Seção `[050]` no `impact:check`.
- App: `hooks/useLastPrices.ts` (novo), `cartItemFromProduct`,
  `orderPrefill.ts`, `CartItemEditor.tsx`, as duas telas do pedido.
- Painel: seção "Último preço" na aba "Aplicativo" do 049.

**Fora:**

- Tabela de preço por cliente no Protheus (DA0/DA1 por cliente). Se a empresa
  já usa tabela por cliente, o caminho é o sync de produtos ler a tabela do
  cliente, outro plano.
- Histórico completo de preços (só o último por produto).
- Bloquear preço abaixo do último ou da tabela.
- Buscar antes, para os clientes da rota do dia, para uso sem sinal. Fica
  registrado como desdobramento.
- Gravar o histórico do Protheus no banco da Addere: é consulta ao vivo.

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
   export type LastPriceSource = 'APP' | 'PROTHEUS' | 'BOTH'

   lastPrice: {
     enabled: boolean        // padrão false
     source: LastPriceSource // padrão 'BOTH': usa o que existir
     prefill: boolean        // padrão false: só mostra
     sameBranch: boolean     // padrão false: qualquer filial
     maxAgeDays: number      // padrão 365; aceita de 30 a 1095
   }
   ```

   O `resolveAppConfig` valida cada campo sozinho: `maxAgeDays` fora da faixa
   vira 365; `source` desconhecido vira `'BOTH'`. O schema do PATCH aceita
   `lastPrice` parcial, com `.strict()`.

2. **Seção `[050]` no `impact:check`**, por empresa:
   - `lastPrice` resolvido;
   - `orderItem.unitPrice` oculto? (se sim, `→ ATENÇÃO: com o preço oculto a função não aparece`);
   - `apiSql` configurado? consulta `LAST_PRICE` publicada?
   - pedidos `SYNCED` com `protheusOrderId` nos últimos 365 dias, e quantos
     clientes distintos eles cobrem (é o que a fonte "APP" alcança).

Testes: `resolveAppConfig` com `lastPrice` parcial, inválido e ausente; PATCH
de `lastPrice` preserva `pickers` (e o contrário, que o 049 já testa).

Commit: `feat(empresas): opção de último preço no appConfig e seção no impact:check (plano 050)`

### Passo 2: o contrato `LAST_PRICE`

1. **Enum**: `LAST_PRICE // contrato "último preço" (ao vivo, {{CLIENTE}}/{{LOJA}})`
   no Prisma, no tipo e no Zod. Migration `AAAAMMDDHHMMSS_intel_query_last_price`
   com o `ALTER TYPE "IntelQueryName" ADD VALUE 'LAST_PRICE';` e nada mais.

2. **Placeholders**: `CLIENTE` e `LOJA` em `PlaceholderName`,
   `KNOWN_PLACEHOLDERS` e `PlaceholderValues` (`cliente?`, `loja?`), com a
   mesma validação e o mesmo `quoteCode` do `PRODUTO`. Código inválido vira
   erro, nunca entra no SQL.

3. **Prévia**: em `buildPlaceholderValues`, quando a consulta pede `CLIENTE`,
   use o cliente ativo com `protheusCode` e `loja` que tiver a venda mais
   recente em `SalesItem`; sem vendas, o primeiro ativo com código. Mensagem
   de erro no formato das outras: "Nenhum cliente ativo com código Protheus
   para {{CLIENTE}}".

4. **Contrato** em `contracts.ts`:

   ```ts
   LAST_PRICE: {
     name: 'LAST_PRICE',
     labelPt: 'último preço por cliente (ao vivo)',
     frequency: 'ON_DEMAND',
     incrementalWindowDays: null,
     allowedScopes: ['ALL'],
     requiredPlaceholders: ['CLIENTE', 'LOJA'],
     optionalPlaceholders: ['FILIAL', 'DATA_INI'],
     columns: [
       col('produto_cod', true, 'string'),
       col('data', true, 'date'),
       col('preco_unit', true, 'number'),   // líquido: o que o cliente pagou por unidade
       col('quantidade', false, 'number'),
       col('documento', false, 'string'),   // nota, pedido ou orçamento
     ],
     reconciliation: { kind: 'NONE', ..., keyColumns: ['produto_cod'] },
   }
   ```

   O `helpText` diz: **uma linha por produto**, a mais recente; `preco_unit` é
   o preço unitário líquido de desconto (o que o cliente pagou), sem
   impostos; deixe de fora devolução, bonificação e remessa; `{{DATA_INI}}`
   corta o histórico na janela que a empresa escolheu.

   As referências (SQL Server, como as outras), cada uma com `ROW_NUMBER()`
   por produto e `ORDER BY produto_cod` no fim (o endpoint pagina e a ordem
   precisa ser estável):

   - **SD2 (faturado), recomendada**: `D2_PRCVEN AS preco_unit`,
     `D2_EMISSAO AS data`, `D2_DOC AS documento`, filtro `D2_CLIENTE = {{CLIENTE}}`,
     `D2_LOJA = {{LOJA}}`, `D2_FILIAL IN ({{FILIAL}})`, `D2_EMISSAO >= {{DATA_INI}}`,
     `D2_TIPO = 'N'` e o mesmo `EXISTS` no SF4 com `F4_DUPLIC='S'` da
     referência de vendas.
   - **SC5/SC6 (pedidos)**: `C6_PRCVEN`, `C5_EMISSAO`, `C5_NUM`, com
     `C6_BLQ<>'R'`, como na referência de vendas.
   - **SCJ/SCK (orçamentos aprovados)**: `CK_PRCVEN`, `CJ_EMISSAO`, `CJ_NUM`,
     filtrando o status de orçamento aprovado. O valor de `CJ_STATUS` muda de
     instalação para instalação: deixe no SQL `CJ_STATUS = 'B'` com um
     comentário `-- confirme com a empresa o status de orçamento aprovado`.

   Exemplo da recomendada:

   ```sql
   SELECT produto_cod, data, preco_unit, quantidade, documento
   FROM (
     SELECT D2_COD AS produto_cod, D2_EMISSAO AS data, D2_PRCVEN AS preco_unit,
            D2_QUANT AS quantidade, D2_DOC AS documento,
            ROW_NUMBER() OVER (PARTITION BY D2_COD
                               ORDER BY D2_EMISSAO DESC, D2.R_E_C_N_O_ DESC) AS rn
     FROM SD2010 D2
     WHERE D2.D_E_L_E_T_=' ' AND D2_FILIAL IN ({{FILIAL}})
       AND D2_CLIENTE = {{CLIENTE}} AND D2_LOJA = {{LOJA}}
       AND D2_EMISSAO >= {{DATA_INI}} AND D2_TIPO = 'N'
       AND EXISTS (SELECT 1 FROM SF4010 F4
                   WHERE F4_CODIGO=D2_TES AND F4_DUPLIC='S' AND F4.D_E_L_E_T_=' ')
   ) X
   WHERE rn = 1
   ORDER BY produto_cod
   ```

   Rode as três pelo `validateSql` do `sql-guard.ts` num teste: nenhuma pode
   violar regra (`ROW_NUMBER`, `OVER` e subconsulta no `FROM` não estão na lista
   proibida hoje; se o guarda recusar, PARE).

5. `mock-dataset.ts`: linhas de exemplo para o `LAST_PRICE`, no formato do
   `STOCK`.

6. Confira que nada que lista contratos trata o novo como obrigatório ou como
   dado de sync:
   - `intel-onboarding-check.ts:72` já filtra `ON_DEMAND`;
   - `contract-sync.service.ts:612` cai no `default`, que recusa o sync de
     contrato sem persistência (como o `STOCK`). Atualize o comentário, que
     cita só o `STOCK`;
   - `agent/tenant-context.ts:50` põe no `DADOS.md` o rótulo e a definição de
     toda consulta publicada. Para o `LAST_PRICE` isso é só texto, como no
     `STOCK`: deixe igual.

   Cubra com teste que o `intel:onboarding` não passa a cobrar o
   `LAST_PRICE`.

Commit: `feat(inteligencia): contrato LAST_PRICE com {{CLIENTE}} e {{LOJA}} (plano 050)`

### Passo 3: a rota `GET /customers/:id/last-prices`

`apps/api/src/modules/customers/last-prices.service.ts` e a rota registrada no
módulo de clientes, com `authenticate`, `requireCompany` e
`userRateLimit(30, '1 minute')`. Query `?branchId=<uuid>` opcional.

1. Carregue o cliente **pelo recorte** (`getCustomerById` com o usuário): fora
   da carteira do vendedor, 404, como as outras rotas de cliente.
2. `resolveAppConfig(company.appConfig).lastPrice`. Se `enabled` for falso,
   ou `orderItem.unitPrice` estiver em `fieldConfig.hidden`, devolva
   `{ items: [], protheus: 'off' }` com 200 (o app trata como "sem histórico").
3. **Fonte APP** (`source` APP ou BOTH): itens de pedidos da empresa, desse
   cliente, `status: 'SYNCED'`, `protheusOrderId` não nulo, data
   (`emissao ?? createdAt`) dentro de `maxAgeDays`, e `branchId` igual ao da
   query quando `sameBranch`. Ordene do mais novo para o mais velho, `take:
   2000`, e fique com o primeiro de cada `productId`.
4. **Fonte PROTHEUS** (`source` PROTHEUS ou BOTH), no molde do `liveStock`:
   - precisa de `company.apiSql`, de `LAST_PRICE` publicada e de cliente com
     `protheusCode` e `loja`; faltando qualquer um, `protheus:
     'not_published'` (ou `'off'` se a fonte for só APP);
   - `{{FILIAL}}`: só a filial da query quando `sameBranch`; senão, todas as
     ativas com código (como o estoque);
   - `{{DATA_INI}}`: hoje menos `maxAgeDays`, no dia de São Paulo (`zonedParts`
     de `@addere/types`; o teste-guarda do 037 recusa fuso literal);
   - timeout 10 s, `maxRows: 1000`; cache em memória de 10 min por
     `empresa|cliente|loja|filiais|data_ini`;
   - erro ou timeout: `protheus: 'failed'`, e segue com o que a fonte APP
     trouxe. **Nunca** devolva 5xx por falha do Protheus.
   - Associe cada `produto_cod` ao `Product` ativo da empresa pelo
     `protheusCode`; linha de produto que não está no catálogo fica de fora.
5. **Junção** (função pura em `packages/types/src/last-price.ts`, testada):
   por produto, vence a data mais recente; empate, vence o Protheus (é o que foi
   faturado).
6. Resposta:

   ```ts
   interface LastPriceItem {
     productId: string
     productCode: string
     unitPrice: number      // vai para o carrinho
     discount: number       // vai para o carrinho (0 a 100)
     netUnitPrice: number   // o que aparece na tela
     quantity: number | null
     date: string           // AAAA-MM-DD
     ref: string | null     // nº do pedido no Protheus, da nota ou do orçamento
     source: 'app' | 'protheus'
   }
   interface LastPricesDto {
     items: LastPriceItem[]
     protheus: 'ok' | 'off' | 'not_published' | 'failed'
   }
   ```

   Da fonte APP: `unitPrice` e `discount` do item, `netUnitPrice` =
   `unitPrice × (1 − discount/100)` arredondado em centavos, `ref` =
   `protheusOrderId`. Do Protheus: `unitPrice = netUnitPrice = preco_unit`,
   `discount = 0` (o `C6_PRCVEN`/`D2_PRCVEN` já é líquido).

**Testes** (`customers/__tests__/last-prices.test.ts`, no estilo dos testes de
rota com Prisma mockado):

- desligado: lista vazia e nenhuma chamada ao adaptador;
- preço oculto no `fieldConfig`: lista vazia mesmo ligado;
- vendedor pedindo cliente de outra carteira: 404;
- APP: ignora PENDING, CANCELLED, SYNCED sem número e pedido fora da janela;
  fica com o mais recente por produto; `sameBranch` filtra a filial;
- PROTHEUS: placeholders substituídos com os códigos do cliente; filial só a
  do pedido com `sameBranch`; produto fora do catálogo descartado;
- adaptador lança erro ou estoura o tempo: 200 com `protheus: 'failed'` e os
  itens da fonte APP;
- BOTH: data mais recente vence; empate vence Protheus;
- cache: a segunda chamada em 10 min não chama o adaptador.

Commit: `feat(clientes): último preço por produto, do app e do Protheus (plano 050)`

### Passo 4: o app busca e mostra

1. `hooks/useLastPrices.ts`: `useQuery` com a chave
   `['last-prices', customerId, branchId]`, `enabled` só quando a empresa
   ligou, o preço está visível e há cliente. `staleTime` de 10 min. Devolve um
   `Map<productId, LastPriceItem>`. O cache vai para o aparelho pela regra
   padrão do `persistPolicy`; confira que a chave não cai no filtro de busca.
2. **Catálogo do passo 2**: abaixo do preço da tabela, quando houver último
   preço, uma linha "Último: R$ 12,30 · 05/11/26" em texto secundário. Se o
   último for menor que a tabela, sem cor de alerta: é informação, não erro.
3. **Item do carrinho** (`CartItemEditor`, prop nova `lastPrice?: LastPriceItem`):
   - sem preenchimento: abaixo do campo de preço, "Último: R$ 12,30 em
     05/11/26 · Usar". "Usar" aplica `unitPrice` e `discount` do último e
     remonta os dois campos (troque a `key` dos `Input`; veja "Estado atual");
   - com preenchimento: "Preço do último pedido (05/11/26) · Tabela: R$ 15,00 ·
     Usar tabela", que volta à tabela e desconto zero.
   - O `ref` aparece quando existir ("NF 000123", "Pedido 004567").
4. **Preenchimento** (`prefill`): `cartItemFromProduct(product, customerUf, last?)`
   ganha o terceiro parâmetro opcional; com ele, `unitPrice` e `discount` vêm
   do último. Os três chamadores passam `lastPrices.get(product.id)` quando a
   empresa ligou o `prefill`, e nada quando não ligou. Sem histórico, o
   resultado é exatamente o de hoje.
5. Busca falhou ou `protheus: 'failed'`: o app segue com o que veio (ou com a
   tabela), sem bloquear o pedido. Se `failed`, uma linha discreta no topo do
   catálogo: "Não consegui buscar os últimos preços no Protheus agora."

Regras de marca: cores de `colors`, ícones Lucide (`History` para o último
preço), espaçamento de 4 em 4.

**Testes** (Jest, funções puras):

- `cartItemFromProduct` sem `last` é idêntico ao de hoje (o teste de
  `types.test.ts` continua passando sem mudança) e com `last` usa preço e
  desconto dele;
- `orderPrefill` com e sem mapa de últimos preços;
- a função que monta o texto "Último: R$ 12,30 · 05/11/26" (ponha em
  `utils/lastPrice.ts`), com e sem `ref`.

Commit: `feat(app): último preço do cliente no catálogo e no carrinho (plano 050)`

### Passo 5: o painel

Na aba "Aplicativo" (049), seção "Último preço do cliente":

- **Mostrar o último preço praticado** (liga e desliga).
- **De onde vem**: "Pedidos feitos pelo app" / "Protheus (consulta Último
  preço)" / "Os dois, o mais recente vence" (padrão).
- **Já preencher o carrinho com o último preço** (desligado por padrão), com a
  nota: "O pedido sai com o preço do último pedido do cliente. Sem histórico,
  usa a tabela."
- **Só da mesma filial do pedido**.
- **Janela**: 90, 180, 365 (padrão) ou 730 dias.

Avisos na própria seção:

- fonte com Protheus e consulta `LAST_PRICE` não publicada: "A consulta Último
  preço não está publicada. Publique em Inteligência → Consultas; até lá, só
  os pedidos do app entram."
- `orderItem.unitPrice` oculto na aba Campos: "O preço unitário está oculto no
  app. Com ele oculto, o último preço não aparece."

Para o primeiro aviso, use o que a tela de Consultas já consulta (a lista de
consultas da empresa); não crie rota nova só para isso, se der para reusar.
Se a tela de Consultas só existir com a Inteligência ligada, escreva isso no
aviso.

Commit: `feat(painel): opções do último preço na aba Aplicativo (plano 050)`

### Passo 6: roteiro no aparelho e com a empresa

1. Empresa desligada: catálogo e carrinho iguais a hoje.
2. Ligue só a exibição, fonte "Pedidos do app", numa empresa de teste com um
   pedido SYNCED: o produto desse pedido mostra o último preço; os outros não.
3. Toque em "Usar": o campo de preço e o de desconto mudam na tela, e o total
   do item e do pedido acompanham.
4. Ligue o preenchimento: produto com histórico entra com o último preço;
   produto sem histórico, com a tabela. "Usar tabela" volta.
5. Mix da visita (E13) com preenchimento: os itens entram com o último preço.
6. Modo avião depois de abrir o cliente com sinal: o último preço continua.
   Cliente nunca aberto com sinal: só a tabela, sem erro.
7. **Fonte Protheus (Rava ou empresa de teste com `apiSql`)**: publique a
   `LAST_PRICE` pela tela de Consultas, confira a prévia, abra um cliente que
   comprou há pouco e compare o preço com o da última nota no Protheus.
8. Derrube a URL do `apiSql` (empresa de teste): o pedido continua, com o aviso
   discreto e os preços do app.

## Plano de testes

| Teste | Onde | Prova |
|---|---|---|
| `resolveAppConfig` com `lastPrice` | types ou API | padrão, parcial, inválido |
| Placeholders `CLIENTE`/`LOJA` | `protheus-sql/__tests__/placeholders.test.ts` | validação e aspas |
| Referências do `LAST_PRICE` | `protheus-sql/__tests__/` | passam no `sql-guard` |
| Rota `last-prices` | `customers/__tests__/last-prices.test.ts` | os 8 casos do passo 3 |
| Junção das fontes | `packages/types` | data e empate |
| Carrinho e prefill | `apps/mobile/.../__tests__/` | sem `last` igual a hoje |
| Migration | CI `db-migrations` | enum novo aplicado |
| Tela e Protheus real | roteiro do passo 6 | aparelho e Rava |

## Critérios de conclusão

- [ ] `npm run type-check`, `npm test` e `npm run lint` verdes na raiz; CI do PR verde.
- [ ] Com `lastPrice.enabled` falso, nenhum teste antigo de carrinho ou pedido muda.
- [ ] A rota nunca devolve 5xx por falha do Protheus.
- [ ] `impact:check` mostra a seção `[050]`.
- [ ] Roteiro do passo 6 feito, inclusive a comparação com uma nota real (item 7).
- [ ] Linha do 050 atualizada em `plans/README.md`.

## Condições de PARADA

- O 049 não está na base.
- O `sql-guard` recusa `ROW_NUMBER() OVER` ou subconsulta no `FROM`: não afrouxe
  o guarda; reporte.
- A migration do enum gera algo além do `ADD VALUE`.
- `getCustomerById` deixou de aplicar o recorte do vendedor (plano 024): a rota
  nova vazaria preço de cliente de outra carteira.
- No item 7 do roteiro, o preço do app não bate com o da nota: reporte com a
  SQL usada e os números, sem ajustar a fórmula às cegas.

## Notas de manutenção

- **Por que não `SalesItem`**: a coluna `valor` do contrato SALES pode ser
  bruta (`D2_VALBRUT`) e varia por empresa. Se um dia o SALES ganhar uma
  coluna de preço unitário líquido, a fonte pode passar a ser o banco da
  Addere, sem consulta ao vivo.
- **Preço do Protheus vem com desconto zero**: o `preco_unit` já é líquido. Se
  uma empresa precisar ver o preço de lista e o desconto separados, acrescente
  colunas opcionais `preco_lista` e `desconto` ao contrato.
- **Desdobramento**: buscar antes os últimos preços dos clientes do plano do
  dia, para o vendedor ter o dado sem sinal. Não está neste plano.
- **Índice**: a busca da fonte APP usa o índice `[companyId, status]` de
  `orders`. Com volume de pedidos do app muito maior que o de hoje, avalie
  `@@index([customerId, status])`.
