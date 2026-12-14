# Plano 021: O carrinho grava exatamente o preço, a quantidade e o desconto que o vendedor vê

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/mobile/src/components/order-form/ apps/mobile/src/utils/format.ts 'apps/mobile/app/(app)/novo-pedido/index.tsx' 'apps/mobile/app/(app)/pedidos/[id]/editar.tsx' apps/api/src/modules/orders/orders.pricing.ts apps/api/src/modules/orders/__tests__/orders.pricing.test.ts packages/types/src/index.ts`
> Se algum desses arquivos mudou, compare os trechos de "Estado atual" com o
> código vivo. Se não bater, é condição de PARADA.

## Status

- **Prioridade**: P1
- **Esforço**: S
- **Risco**: LOW. O editor de item é isolado e usado em duas telas; a função
  de preço do servidor só muda de endereço, não de conta.
- **Depende de**: nenhum. Combina com o 019, que mede o estrago já gravado.
- **Categoria**: bug
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: **sim, só JavaScript**: sai por OTA, sem build
- **Migration**: não

## Por que isso importa

No app, o editor de cada item do pedido (`CartItemEditor`) escreve o valor
inicial do campo com separador de milhar ("1.234,50") e lê de volta trocando só
a vírgula. O `parseFloat("1.234.50")` dá `1.234`. Como o campo grava no
`onEndEditing`, que dispara ao sair do campo mesmo sem edição, **basta tocar no
preço e sair** para um item de R$ 1.234,50 passar a custar R$ 1,23. Com a
quantidade é o mesmo: 1.000 unidades viram 1.

A API grava o `unitPrice` que o app manda, então o erro chega ao painel e ao
Protheus. Há ainda dois defeitos menores no mesmo caminho:

- O total mostrado ao vendedor é uma soma em ponto flutuante, enquanto o
  servidor arredonda item a item em centavos. Os dois podem diferir em
  centavos quando há desconto.
- Tocar em "Confirmar pedido" com o teclado aberto pode enviar o carrinho sem
  o último valor digitado.

Depois deste plano, o que o vendedor vê no campo, o total da tela e o total
gravado são o mesmo número.

## Estado atual

**Leitura do preço e do desconto**, em
`apps/mobile/src/components/order-form/CartItemEditor.tsx`:

```tsx
// CartItemEditor.tsx:54-71
function updatePrice(raw: string) {
  const value = parseFloat(raw.replace(',', '.'))
  if (isNaN(value) || value < 0) return
  onChange({ ...item, unitPrice: value })
}

// Percentual de 0 a 100, como a API aceita (orders.schema)
function updateDiscount(raw: string) {
  const value = parseFloat(raw.replace(',', '.'))
  const discount = isNaN(value) ? 0 : Math.min(100, Math.max(0, value))
  onChange({ ...item, discount })
}

function updateNumField(field: 'largura' | 'espessura' | 'tara', raw: string) {
  const value = parseFloat(raw.replace(',', '.'))
  if (isNaN(value) || value < 0) return
  onChange({ ...item, [field]: value })
}
```

**Campo de quantidade**, no mesmo arquivo:

```tsx
// CartItemEditor.tsx:129-137
<Input
  containerStyle={s.compactField}
  style={s.compactInput}
  keyboardType="decimal-pad"
  defaultValue={item.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
  onEndEditing={(e) => {
    const raw = parseFloat(e.nativeEvent.text.replace(',', '.'))
    updateQty(isNaN(raw) ? 1 : raw)
  }}
/>
```

**Campo de preço**, no mesmo arquivo:

```tsx
// CartItemEditor.tsx:144-154
<Input
  containerStyle={s.compactField}
  style={s.compactInput}
  keyboardType="decimal-pad"
  defaultValue={item.unitPrice.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}
  onEndEditing={(e) => updatePrice(e.nativeEvent.text)}
  error={errors?.unitPrice}
/>
```

- `updateQty` (`:46-52`) remove o item quando a quantidade é ≤ 0.
- O subtotal (`:161`) é `item.unitPrice * item.quantity * (1 - item.discount / 100)`.
- O desconto (`:176-181`) usa `toLocaleString('pt-BR', { maximumFractionDigits: 2 })`.
- Largura, espessura e tara (`:194`, `:208`, `:222`) usam `String(n)`, com ponto.

**Total do carrinho**, em `apps/mobile/src/components/order-form/types.ts`:

```ts
// types.ts:71-74
export function cartTotal(cart: CartItem[]): number {
  return cart.reduce((sum, i) => sum + i.unitPrice * i.quantity * (1 - i.discount / 100), 0)
}
```

- Mostrado em `apps/mobile/app/(app)/novo-pedido/index.tsx:390`, `:514`
  (`R$ {fmtMoeda(total)}`) e em `apps/mobile/app/(app)/pedidos/[id]/editar.tsx:108`.

**Total do servidor**, em `apps/api/src/modules/orders/orders.pricing.ts` (71
linhas, módulo puro). Arredonda item a item:

```ts
// orders.pricing.ts:28-37
export function computeItemTotalCents(unitPrice: number, quantity: number, discount: number): number {
  const priceCents = Math.round(unitPrice * 100)
  const qty1000 = Math.round(quantity * 1000)
  const discountBP = Math.round(discount * 100) // basis points 0-10000
  return Math.round((((priceCents * qty1000) / 1000) * (10000 - discountBP)) / 10000)
}
```

- `priceOrderItems` (`:44-71`) soma os centavos.
- Quem importa: `orders.service.ts:4` e o teste
  `apps/api/src/modules/orders/__tests__/orders.pricing.test.ts:2`.
- Exemplo do desvio: dois itens de R$ 10,05 com 50 % de desconto. O app mostra
  R$ 10,05; o servidor grava R$ 10,06 (5,025 vira 5,03 por item).

**Confirmação com o teclado aberto**:

- A tela de confirmação do novo pedido renderiza os `CartItemEditor`
  (`novo-pedido/index.tsx:426`) e o botão "Confirmar pedido" (`:523-531`, `testID="btn-confirmar-pedido"`) na
  mesma `KeyboardAwareScrollView`.
- Essa ScrollView usa `keyboardShouldPersistTaps="handled"`
  (`apps/mobile/src/components/ui/KeyboardAware.tsx:93` e `:102`). Com isso, o
  toque no botão não tira o foco do campo, e o `onEndEditing` do último campo
  não dispara antes de `handleConfirmWithValidation` (`novo-pedido/index.tsx:399-404`)
  ler o `cart`.
- Na edição, o mesmo acontece com `handleSave` (`editar.tsx:123`).

**Convenções que este plano segue**:

- **Funções puras compartilhadas** entre API e app moram em `packages/types/src/`
  e são reexportadas por `packages/types/src/index.ts`. Molde:
  `packages/types/src/reais-por-extenso.ts`, que é puro, comentado no topo e
  testado no Vitest da API em
  `apps/api/src/modules/billing/__tests__/reais-por-extenso.test.ts`.
- O `@addere/types` aponta `exports` direto para `src/index.ts`, então não há
  build a rodar.
- O app já importa de `@addere/types` (`types.ts:1`).
- **Formatadores do app** ficam em `apps/mobile/src/utils/format.ts`, testados
  em `apps/mobile/src/utils/__tests__/format.test.ts` (estilo `describe`/`it`
  em português).
- O app **não tem** `@testing-library/react-native`. Os testes deste plano são
  de funções puras. Não instale biblioteca nova.

## Impacto nos clientes

- **Quem é afetado:**
  - todas as empresas que vendem pelo app;
  - quem tem o campo `orderItem.unitPrice` oculto no `Company.fieldConfig`
    (`useFieldVisible`, `CartItemEditor.tsx:28`) só sente a mudança na
    quantidade e no desconto, porque o campo de preço não aparece.
- **O que muda de forma visível:**
  - os campos passam a mostrar números sem ponto de milhar: "1234,50" em vez
    de "1.234,50" e "1000" em vez de "1.000";
  - o total da tela passa a bater com o total gravado e com o PDF;
  - quem vende fracionado (kg, m) não muda nada: "1,5" e "1.5" continuam
    valendo 1,5.
- **Pedidos já gravados:**
  - este plano **não conserta o passado**;
  - a seção `021` do script do plano 019 lista, por empresa, os pedidos dos
    últimos 180 dias com item a menos de 1 % do preço de tabela, o rastro deste
    bug.
- **Pré-checagem:** rode
  `npm run impact:check -w @addere/api -- --section 021` no Shell do serviço
  `addere-api` no Render. Com `ATENÇÃO`:
  - a correção vai ao ar do mesmo jeito, porque ela só impede o erro novo;
  - os pedidos listados vão para o SUPERADMIN revisar com cada cliente.
    `PENDING` dá para corrigir no app ou no painel; `SYNCED` já está no
    Protheus e precisa de ajuste lá.
- **App antigo nos aparelhos:**
  - não há mudança de contrato com a API, então o app antigo continua igual,
    com o bug, até receber o OTA;
  - a API só passa a importar a mesma função de outro lugar, com o mesmo
    resultado, e os testes de `orders.pricing` provam isso.
- **Fila no AsyncStorage:** nada muda. O payload do pedido tem o mesmo formato.
- **Ordem de publicação:** API (mudança neutra) e OTA, em qualquer ordem. Pode
  sair no mesmo OTA dos planos 026 e 030.
- **Como reverter:**
  - **App:** publique de novo o grupo de update anterior; veja
    `npx eas-cli@latest update:republish --help`. Ou publique o commit
    anterior com o comando de `apps/mobile/docs/DEPLOY_CHECKLIST.md`, seção
    "Publicação OTA": as **três** variáveis (`EXPO_PUBLIC_API_URL`,
    `EXPO_PUBLIC_APP_ENV`, `EXPO_PUBLIC_APP_VERSION`), e o segundo OTA só
    Android enquanto houver aparelho no build 22 (seção "Versões no ar").
  - **API:** reverter o commit.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes do app | `cd apps/mobile && npx jest src/ --ci` | todos passam (263 na base, mais os novos) |
| Testes do preço na API | `cd apps/api && npx vitest run src/modules/orders` | todos passam |
| Testes da API | `cd apps/api && npx vitest run` | todos passam (1706 na base) |

## Escopo

**Dentro do escopo:**
- `packages/types/src/order-pricing.ts` (criar): `computeItemTotalCents`,
  `priceOrderItems` e as interfaces delas, movidas de `orders.pricing.ts`
- `packages/types/src/index.ts`: uma linha `export * from './order-pricing'`
- `apps/api/src/modules/orders/orders.pricing.ts`: passa a reexportar de
  `@addere/types`
- `apps/api/src/modules/orders/__tests__/orders.pricing.test.ts`: só se for
  preciso trocar a importação. **Nenhuma asserção muda.**
- `apps/mobile/src/utils/format.ts`: `parseDecimalBR` e `formatDecimalInput`
- `apps/mobile/src/utils/__tests__/format.test.ts`
- `apps/mobile/src/components/order-form/CartItemEditor.tsx`
- `apps/mobile/src/components/order-form/types.ts`: `cartTotal` e
  `cartItemSubtotal`
- `apps/mobile/src/components/order-form/__tests__/types.test.ts`
- `apps/mobile/app/(app)/novo-pedido/index.tsx`: só o `handleConfirmWithValidation`
- `apps/mobile/app/(app)/pedidos/[id]/editar.tsx`: só o `handleSave`

**Fora do escopo:**
- `fmtMoeda` e `fmtQtd`: são formatação **de exibição** (texto, não campo), e o
  ponto de milhar no texto está certo.
- `apps/api/src/modules/orders/orders.schema.ts`: o contrato do pedido não muda.
- Qualquer correção de pedido já gravado: é decisão do SUPERADMIN com o
  cliente, não código.

## Fluxo de git

- Branch: `advisor/021-carrinho-grava-o-que-se-ve`, a partir de `origin/staging`.
- Um commit por passo, mensagens em português no estilo do repositório, ex.:
  `fix(mobile): preço e quantidade do carrinho sem ponto de milhar no campo`.
- PR direto para `staging`. NÃO faça push nem abra PR a menos que o operador
  tenha mandado.

## Passos

### Passo 1: mover o cálculo do servidor para `packages/types`

1. Crie `packages/types/src/order-pricing.ts` com o conteúdo de
   `apps/api/src/modules/orders/orders.pricing.ts`, sem mudar uma linha de
   lógica:
   - `PricingItemInput`, `PricedItem`;
   - `computeItemTotalCents`, `priceOrderItems`.
2. Mantenha o comentário de topo e acrescente que o arquivo é compartilhado com
   o app (plano 021).
3. Em `packages/types/src/index.ts`, acrescente
   `export * from './order-pricing'`, junto dos outros `export *`.
4. Em `orders.pricing.ts`, troque o corpo por uma reexportação:

   ```ts
   // Movido para @addere/types (plano 021): o app usa a mesma conta para o total
   export { computeItemTotalCents, priceOrderItems } from '@addere/types'
   export type { PricingItemInput, PricedItem } from '@addere/types'
   ```

**Verificar**:
- `cd apps/api && npx vitest run src/modules/orders` → todos passam, sem
  mudança de asserção.
- `npm run type-check` → exit 0.

### Passo 2: parser e formatador de campo numérico no app

Em `apps/mobile/src/utils/format.ts`, acrescente:

```ts
// Lê número digitado num campo (pt-BR ou ponto). Plano 021.
// Com vírgula: pontos são milhar e saem; a vírgula vira o decimal.
// Só com ponto (um só): é o decimal ("1.5" = 1,5; teclado de alguns Androids).
// Mais de um ponto sem vírgula, letras ou vazio: null (quem chama mantém o valor).
export function parseDecimalBR(raw: string): number | null

// Valor para o campo editável: sem separador de milhar, vírgula decimal.
// Ex.: formatDecimalInput(1234.5, 2) === '1234,50'; formatDecimalInput(1000, 0, 3) === '1000'
export function formatDecimalInput(value: number, minDigits: number, maxDigits?: number): string
```

- `formatDecimalInput` usa
  `toLocaleString('pt-BR', { useGrouping: false, minimumFractionDigits, maximumFractionDigits })`.
- **Testes em `format.test.ts`**, em português, no estilo do arquivo:

  | Entrada | Esperado |
  |---|---|
  | `parseDecimalBR('1.234,50')` | `1234.5` |
  | `'1234,50'` | `1234.5` |
  | `'1,5'` | `1.5` |
  | `'1.5'` | `1.5` |
  | `'1000'` | `1000` |
  | `' 12,0 '` | `12` |
  | `'1.234.567'` | `null` |
  | `''` | `null` |
  | `'abc'` | `null` |
  | `'1,2,3'` | `null` |
  | `formatDecimalInput(1234.5, 2, 2)` | `'1234,50'` |
  | `formatDecimalInput(1000, 0, 3)` | `'1000'` |
  | `formatDecimalInput(1.125, 0, 3)` | `'1,125'` |

  Inclua também um teste de **ida e volta**:
  `parseDecimalBR(formatDecimalInput(x, 2, 2)) === x` para
  `x` em `[0, 0.5, 9.99, 1234.5, 99999.99]`.

**Verificar**: `cd apps/mobile && npx jest src/utils/__tests__/format.test.ts --ci` → passa.

### Passo 3: o `CartItemEditor` usa o parser e grava a cada mudança válida

Em `CartItemEditor.tsx`:

1. **`defaultValue` sem separador de milhar:**
   - quantidade: `formatDecimalInput(item.quantity, 0, 3)`;
   - preço: `formatDecimalInput(item.unitPrice, 2, 2)`;
   - desconto: `item.discount > 0 ? formatDecimalInput(item.discount, 0, 2) : ''`;
   - largura, espessura e tara: `formatDecimalInput(n, 0, 3)` quando não nulos.
2. **Ler todos com `parseDecimalBR`:** `updatePrice`, `updateDiscount`,
   `updateNumField` e o `onEndEditing` da quantidade. `null` significa
   "mantém o valor atual":
   - a quantidade **não** vira 1;
   - o desconto **não** vira 0.

   Exceção: campo de desconto **vazio** continua valendo 0, como hoje
   (`placeholder="0"`).
3. **Gravar a cada mudança válida** (`onChangeText`), além do `onEndEditing`.
   Assim o último dígito já está no carrinho quando o vendedor toca em
   "Confirmar".
   - No `onChangeText`, grave só quando `parseDecimalBR` devolve número
     **> 0** (quantidade) ou **≥ 0** (preço, desconto, largura, espessura e
     tara).
   - **Nunca remova o item no `onChangeText`**: digitar "0" a caminho de "0,5"
     não pode apagar o item. A regra "quantidade ≤ 0 remove" (`updateQty`)
     continua só no `onEndEditing`.
   - Sem estado local novo: o `Input` continua não controlado (`defaultValue`).
     Só se grava o número no carrinho.
4. **Subtotal da linha (`:161`):** passa a usar
   `cartItemSubtotal(item)` (passo 4), não a conta em float.

**Verificar**: `npm run type-check` → exit 0; `cd apps/mobile && npx jest src/ --ci` → todos passam.

### Passo 4: total do carrinho com a mesma conta do servidor

Em `apps/mobile/src/components/order-form/types.ts`:

```ts
import { computeItemTotalCents, productPriceForUf, type OrderItemDetail, type Product } from '@addere/types'

// Mesmo arredondamento do servidor (orders.pricing, plano 021): item a item, em centavos
export function cartItemSubtotal(i: CartItem): number {
  return computeItemTotalCents(i.unitPrice, i.quantity, i.discount) / 100
}

export function cartTotal(cart: CartItem[]): number {
  return cart.reduce((sum, i) => sum + computeItemTotalCents(i.unitPrice, i.quantity, i.discount), 0) / 100
}
```

**Testes em `__tests__/types.test.ts`:**
- dois itens de R$ 10,05 com 50 % dão `cartTotal` `10.06`;
- para um carrinho de 3 itens variados, `cartTotal` é igual ao `orderTotal` de
  `priceOrderItems` com os mesmos itens (importe de `@addere/types`).

**Verificar**: `cd apps/mobile && npx jest src/components/order-form --ci` → passa.

### Passo 5: confirmar e salvar fecham o teclado antes de validar

Em `novo-pedido/index.tsx`, `handleConfirmWithValidation` (`:399`), e em
`editar.tsx`, `handleSave` (`:123`):

- chame `Keyboard.dismiss()` (de `react-native`) na primeira linha;
- com o passo 3 o carrinho já está atualizado, e fechar o teclado evita a
  confirmação por cima do teclado aberto;
- não use `setTimeout`.

**Verificar**: `npm run type-check` → exit 0; `npm run lint` → exit 0.

### Passo 6: teste manual num aparelho, ou no emulador

Num build de desenvolvimento apontado para a API local ou de staging, faça os
quatro roteiros:

1. **Preço que só recebe foco:**
   - adicione um produto de preço ≥ R$ 1.000;
   - toque no campo de preço e saia sem digitar;
   - o subtotal não muda.
2. **Quantidade grande:** digite quantidade 1000, saia do campo; o campo mostra
   "1000" e o subtotal é preço × 1000.
3. **Desconto com o teclado aberto:**
   - digite desconto 10;
   - com o teclado ainda aberto, toque em "Confirmar pedido";
   - o pedido gravado (painel, Empresa → Pedidos) tem desconto 10.
4. **Total igual nas três telas:** o total da tela de confirmação, o do painel
   e o do PDF são iguais.

**Verificar**: os quatro resultados acima. Anote no PR o aparelho ou emulador
e a plataforma (iOS ou Android).

## Plano de testes

**Novos:**
- `format.test.ts`: tabela do passo 2, mais ida e volta;
- `types.test.ts`: `cartTotal` contra `priceOrderItems`, e o caso dos R$ 10,05.

**Existentes que precisam continuar verdes sem mudar asserção:**
- `apps/api/src/modules/orders/__tests__/orders.pricing.test.ts`;
- `orders-uf-price.test.ts`;
- `orders-blocked-customer.test.ts`.

**Verificação:**
- `cd apps/mobile && npx jest src/ --ci`;
- `cd apps/api && npx vitest run`.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/mobile && npx jest src/ --ci` e `cd apps/api && npx vitest run` saem com 0
- [ ] `grep -n "replace(',', '.')" apps/mobile/src/components/order-form/CartItemEditor.tsx` não retorna nada
- [ ] `grep -n "toLocaleString" apps/mobile/src/components/order-form/CartItemEditor.tsx` não retorna nada
- [ ] `git diff 38ad87e -- apps/api/src/modules/orders/__tests__/` não altera nenhuma linha com `expect(`
- [ ] Os quatro roteiros manuais do passo 6 anotados no PR
- [ ] `git status` mostra só arquivos do escopo
- [ ] Linha do 021 atualizada em `plans/README.md`

## Condições de PARADA

- O Hermes do app não respeitar `useGrouping: false` no `toLocaleString`.
  - Sinal: o teste de `formatDecimalInput(1234.5, 2, 2)` dá `'1.234,50'` no
    Jest, ou o campo mostra ponto no aparelho.
  - Reporte em vez de montar o número à mão.
- Mover `orders.pricing` para `packages/types` exige mudar asserção de algum
  teste da API: a conta mudou, e isso não pode acontecer.
- A quantidade de algum produto do catálogo de teste precisa de mais de 3 casas
  decimais. O `Decimal(10, 3)` de `OrderItem.quantity` não guarda isso, e o
  plano não trata.
- O roteiro 3 do passo 6 continuar perdendo o desconto mesmo com a gravação no
  `onChangeText`.

## Notas de manutenção

- **Campo novo numérico** no `CartItemEditor`: use `parseDecimalBR` e
  `formatDecimalInput`, nunca `parseFloat` nem `toLocaleString` com milhar no
  `defaultValue`.
- **Fonte única do arredondamento:** `computeItemTotalCents` agora mora em
  `@addere/types`. Qualquer mudança nele muda ao mesmo tempo o total do app e o
  gravado, e é o que se quer.
- **Na revisão,** olhe com lupa que o `onChangeText` da quantidade não chama
  `onRemove`.
- **Desdobramento de fora:** o mesmo padrão `parseFloat(x.replace(',', '.'))`
  pode existir em outras telas do app. Rode
  `grep -rn "replace(',', '.')" apps/mobile/app apps/mobile/src` e registre o
  que achar, mas não corrija aqui.
