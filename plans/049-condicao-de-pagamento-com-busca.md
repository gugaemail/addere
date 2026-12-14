# Plano 049: Condição de pagamento com busca no app, ligada por empresa

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte; não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 3b47866..HEAD -- apps/mobile/src/components/order-form/PickerField.tsx apps/mobile/src/components/order-form/styles.ts 'apps/mobile/app/(app)/novo-pedido/index.tsx' 'apps/mobile/app/(app)/pedidos/[id]/editar.tsx' apps/mobile/src/store/company.store.ts apps/mobile/src/hooks/useAuth.ts apps/mobile/app/_layout.tsx apps/mobile/src/screens/auth/LoginScreen.tsx apps/api/src/modules/companies/ 'apps/web/src/app/(admin)/empresas/[id]/' packages/db/prisma/schema.prisma packages/types/src/index.ts`
>
> Saída vazia: siga. Se algum arquivo mudou, confira se os trechos citados em
> "Estado atual" continuam lá. Se não continuam, PARE.

## Status

- **Situação**: DONE em 14/12/2026 (desligado por padrão; falta o roteiro no aparelho)
- **Prioridade**: P2
- **Esforço**: M
- **Risco**: LOW. Padrão desligado: nenhuma empresa muda até alguém ligar no
  painel.
- **Depende de**: nada. É a base do 050, que reaproveita a configuração criada
  aqui.
- **Categoria**: feature (pedido de vendedor em campo)
- **Planejado em**: commit `3b47866` (`origin/staging`), 2026-12-11
- **Toca o app**: **sim, só JavaScript**: sai por OTA, sem build
- **Migration**: **sim**, uma coluna `Json?` nova em `companies`

## Por que isso importa

Um vendedor pediu: quando a empresa tem muitas condições de pagamento, achar a
certa exige rolar a lista inteira dentro do formulário do pedido. Ele quer
poder **digitar e ir filtrando**, sem perder a opção de só rolar a lista.

O pedido vem de uma empresa, mas outra pode preferir a lista como está. Por
isso o comportamento novo é **ligado por empresa**, no painel, e o padrão é o
de hoje.

Este plano também cria o lugar onde ficam as opções do app por empresa
(`Company.appConfig`). O 050 (último preço por cliente) usa o mesmo lugar.

## Estado atual

### O seletor

`apps/mobile/src/components/order-form/PickerField.tsx` é um dropdown "em
linha": o toque abre, logo abaixo do botão, uma `View` com **todos** os itens
num `items.map`. Não tem busca, altura máxima nem virtualização. A lista
empurra o resto do formulário para baixo, e o vendedor rola a tela inteira
para achar o item.

```tsx
{open && (
  <View style={s.pickerList}>
    <TouchableOpacity ... onPress={() => { onSelect(null); setOpen(false) }}>
      <Text style={s.pickerItemText}>— Nenhum —</Text>
    </TouchableOpacity>
    {items.map((item) => (
      <TouchableOpacity key={item.id} ...>
```

Os itens são `{ id, nome }`. O código Protheus da condição não chega ao
componente.

Quem usa (4 lugares, 2 telas):

| Tela | Linha | Seletor |
|---|---|---|
| `apps/mobile/app/(app)/novo-pedido/index.tsx` | ~465 | Transportadora |
| `apps/mobile/app/(app)/novo-pedido/index.tsx` | ~480 | Cond. Pagamento |
| `apps/mobile/app/(app)/pedidos/[id]/editar.tsx` | ~257 | Transportadora |
| `apps/mobile/app/(app)/pedidos/[id]/editar.tsx` | ~273 | Cond. Pagamento |

Em todos, `disabled={!canChangePaymentTerms}` (ou `!canChangeCarrier`) mostra
o valor sem deixar trocar, e `error` pinta a borda de vermelho. Os dois
comportamentos continuam iguais.

### De onde vêm as condições

- `GET /condpags` (`apps/api/src/modules/condpags/condpags.routes.ts`): todas
  as condições da empresa, `orderBy: { nome: 'asc' }`, `take: 1000`, com
  `{ id, protheusCode, nome }`.
- `useCondPags()` (`apps/mobile/src/hooks/useCondPags.ts`), chave
  `['condpags']`. O cache do React Query é gravado no aparelho
  (`persistPolicy.ts` só deixa de fora as buscas de produtos e clientes), então
  a lista existe sem sinal.
- No pedido novo, um `useEffect` (~linha 768) já preenche a condição padrão
  do cliente (`customer.condPagPadrao`, comparada com `protheusCode`).

### Configuração por empresa hoje

`Company` tem `syncConfig`, `fieldConfig`, `syncSchedule` e
`intelligenceConfig` (todos `Json?`). Nenhum serve para isto:

- `fieldConfig` é a visibilidade e a obrigatoriedade de campos
  (`{ hidden, required }`), lida por `useFieldVisible`/`useFieldRequired`.
  Misturar opções de comportamento ali quebraria o formato que o painel e o app
  esperam.
- `syncConfig` é da integração com o Protheus.

O caminho do `fieldConfig` até o aparelho é o molde a copiar:

1. API: `GET/PATCH /companies/:id/field-config` com `companyScoped`
   (`companies.routes.ts:293-307`) e `GET /companies/me/field-config` com
   `authenticate` (`:341-349`).
2. App: `company.store.ts` grava no SecureStore (`addere_field_config`),
   `hydrateFieldConfig` no boot (`app/_layout.tsx:58`), `refreshFromServer` a
   cada abertura, `setFieldConfig` no login (`LoginScreen.tsx:72`,
   `useAuth.ts:31`) e `clearFieldConfig` no logout (`useAuth.ts:74`).
3. Painel: aba "Campos" (`empresas/[id]/tabs/FieldsTab.tsx`).

### Testes a espelhar

- `apps/mobile/src/store/__tests__/company.store.test.ts`: `refreshFromServer`.
- `apps/mobile/src/components/order-form/__tests__/types.test.ts`: funções
  puras do formulário.
- `apps/api/src/modules/companies/__tests__/`: rotas de configuração da
  empresa; o `field-config` é testado em `companies-scope.test.ts`, copie o formato.
- O app **não tem** `@testing-library/react-native`. Tela e componente são
  testados no aparelho; a lógica vai para funções puras, com teste no Jest.

## Impacto nos clientes

| Quem | O que muda | Precisa avisar? |
|---|---|---|
| Todas as empresas, no deploy | **Nada.** A coluna nasce vazia e vazio vale "Lista", que é o seletor de hoje | não |
| Empresa que ligar "Lista com busca" | O toque no seletor abre uma folha com campo de busca e a lista inteira; a lista em linha deixa de abrir | sim: avisar os vendedores dessa empresa |
| App antigo (antes da OTA) | Não lê a configuração nova e segue com a lista | não |
| Vendedor sem permissão de trocar a condição | Nada: o seletor desabilitado continua igual nos dois modos | não |
| Sem sinal | A busca filtra a lista que já está no aparelho; funciona igual | não |
| Painel | Aba nova "Aplicativo" no detalhe da empresa | não |

O passo 1 acrescenta ao `impact:check` (plano 019) uma seção que conta as
condições de pagamento e as transportadoras de cada empresa. É ela que diz
para quem vale a pena ligar.

## Comandos que você vai precisar

```bash
npm run db:generate                       # depois de mexer no schema
npm run type-check                        # api + web + mobile
npm test -w @addere/api -- companies      # rotas da empresa
npm test -w @addere/mobile -- pickerSearch company.store types
npm run lint
npm run impact:check -w @addere/api       # só com banco; na CI não roda
```

Migration sem banco acessível (o banco do Render não é alcançável daqui):

```bash
cd packages/db
npx prisma migrate diff --from-migrations ./prisma/migrations \
  --to-schema-datamodel ./prisma/schema.prisma --script
```

A CI (`db-migrations`, plano 034) aplica todas as migrations num Postgres
vazio e falha se o schema divergir.

## Escopo

**Dentro:**

- `packages/db/prisma/schema.prisma`: `appConfig Json?` em `Company`, mais a
  migration.
- `packages/types/src/app-config.ts` (novo), exportado em `index.ts`.
- `apps/api/src/modules/companies/`: schema Zod, service e as três rotas.
- `apps/api/scripts/tenant-impact-check.ts` e
  `apps/api/src/modules/ops/impact-check.ts`: seção `[049]`.
- `apps/mobile/src/utils/pickerSearch.ts` (novo) e o teste.
- `apps/mobile/src/components/order-form/PickerField.tsx` e `styles.ts`.
- `apps/mobile/src/store/company.store.ts`, `useAuth.ts`, `_layout.tsx`,
  `LoginScreen.tsx` e um hook `useAppConfig`.
- As duas telas da tabela acima.
- `apps/web/src/app/(admin)/empresas/[id]/page.tsx` e
  `tabs/AppConfigTab.tsx` (novo).

**Fora:**

- Último preço por cliente: é o 050.
- Mudar a ordem ou o conteúdo de `GET /condpags`.
- Outros seletores do app (cliente, filial e produto já têm busca própria).
- Bloquear condição por cliente ou por valor do pedido.

## Fluxo de git

- Branch `feat/049-busca-condicao-pagamento`, a partir de `origin/staging`.
- Commits em português, um por passo.
- PR para `staging`. A API e a migration vão ao ar antes da OTA; o app antigo
  ignora a rota nova.

## Passos

### Passo 0: pré-checagem

Rode a checagem de deriva do topo, depois `npm ci`, `npm run db:generate` e
`npm run type-check`. Tudo verde antes de mexer.

### Passo 1: a configuração do app por empresa (tipos, banco e API)

1. **Tipos** (`packages/types/src/app-config.ts`):

   ```ts
   export type PickerMode = 'LIST' | 'SEARCH'

   export interface CompanyAppConfig {
     pickers: {
       paymentTerms: PickerMode
       carrier: PickerMode
     }
   }

   export const DEFAULT_APP_CONFIG: CompanyAppConfig = {
     pickers: { paymentTerms: 'LIST', carrier: 'LIST' },
   }

   /** Lê o JSON gravado, valor por valor; o que faltar ou vier inválido vale o padrão. */
   export function resolveAppConfig(raw: unknown): CompanyAppConfig
   ```

   O `resolveAppConfig` é a única porta de leitura, na API e no app. Ele aceita
   `null`, objeto parcial e lixo, e nunca lança exceção. O 050 vai acrescentar
   uma chave `lastPrice`; a função precisa aceitar chaves que ela ainda não
   conhece sem perdê-las na gravação (veja o PATCH abaixo).

2. **Banco**: `appConfig Json? // opções do app por empresa (plano 049): seletores, último preço`
   em `Company`, ao lado de `fieldConfig`. Gere a migration
   `AAAAMMDDHHMMSS_company_app_config` só com o `ALTER TABLE "companies" ADD COLUMN "appConfig" JSONB;`.

3. **API**:
   - `GET /companies/:id/app-config` (`companyScoped`): `resolveAppConfig(company.appConfig)`.
   - `PATCH /companies/:id/app-config` (`companyScoped`): corpo validado por
     Zod `.strict()` com tudo opcional (`{ pickers?: { paymentTerms?, carrier? } }`).
     Grava o **merge profundo** do que já está no banco com o corpo, para que o
     PATCH do 049 não apague a chave `lastPrice` que o 050 acrescentar. Devolve
     o resolvido.
   - `GET /companies/me/app-config` (`authenticate`): sem `companyId`
     (SUPERADMIN), devolve `DEFAULT_APP_CONFIG`.
   - Registre as três ao lado das rotas de `field-config`. A de `/me/` precisa
     ficar registrada de modo que `/:id` não a capture: confira como
     `/me/field-config` já resolve isso e faça igual.

4. **Seção `[049]` no `impact:check`**: por empresa, o número de condições de
   pagamento e de transportadoras, e o `appConfig` atual (resolvido). A linha
   vem com `→ OK` sempre (é informativa) e, quando passar de 15 condições,
   acrescente "boa candidata à busca".

**Testes da API** (novo arquivo ao lado do teste do `field-config`):

- GET sem nada gravado devolve o padrão;
- PATCH parcial grava só o campo enviado e preserva o resto, inclusive chave
  desconhecida já gravada (simule `{ lastPrice: { enabled: true } }` no banco);
- PATCH com valor fora do enum ou chave a mais devolve 400;
- ADMIN de outra empresa recebe 403 (o `companyScoped` já faz; o teste prova);
- `/me/app-config` de vendedor devolve a config da empresa dele; de SUPERADMIN
  sem empresa, o padrão.

Commit: `feat(empresas): opções do app por empresa, começando pelos seletores do pedido (plano 049)`

### Passo 2: o app guarda a configuração como guarda o `fieldConfig`

Em `company.store.ts`, acrescente `appConfig: CompanyAppConfig | null`, a chave
`addere_app_config` e `setAppConfig`, `clearAppConfig` e `hydrateAppConfig`,
copiando o formato dos de `fieldConfig`. Ligue cada um no mesmo lugar do
equivalente:

| Momento | Onde | O que chamar |
|---|---|---|
| Boot | `app/_layout.tsx`, junto do `hydrateFieldConfig()` | `hydrateAppConfig()` |
| Abertura com sessão | `refreshFromServer` | `GET /companies/me/app-config`, num `try` próprio |
| Login | `LoginScreen.tsx:72` e `useAuth.ts:31` | buscar e `setAppConfig` |
| Logout | `useAuth.ts:74` | `clearAppConfig()` |

Crie `useAppConfig()` (em `hooks/useFieldConfig.ts` ou num arquivo novo) que
devolve `resolveAppConfig(store.appConfig)`: o app nunca lê o objeto cru.

Falha de rede em qualquer ponto mantém o que veio do SecureStore; sem nada
gravado, vale o padrão (lista). É o mesmo contrato do `fieldConfig`.

**Teste**: em `company.store.test.ts`, `refreshFromServer` grava o `appConfig`
quando a rota responde, e mantém o anterior quando ela falha (com o
`field-config` respondendo normalmente, para provar que um `try` não derruba o
outro).

Commit: `feat(app): guarda as opções do app da empresa e atualiza a cada abertura (plano 049)`

### Passo 3: a busca, em função pura

`apps/mobile/src/utils/pickerSearch.ts`:

```ts
export interface SearchableItem { id: string; nome: string; code?: string | null }

/** Sem acento e sem diferença de maiúsculas; cada palavra do termo tem de aparecer no nome ou no código. */
export function filterPickerItems<T extends SearchableItem>(items: T[], term: string): T[]

/** O item preferido (padrão do cliente) vai para o topo, sem duplicar; o resto mantém a ordem. */
export function withPreferredFirst<T extends SearchableItem>(items: T[], preferredId: string | null): T[]
```

Aqui **tire o acento** (`normalize('NFD')` e remova `̀-ͯ`). É
diferente do `localSearch.ts` do 036, que espelha o `ILIKE` da API de
propósito: esta busca é só no aparelho, sobre uma lista pequena, e "a vista"
tem de achar "À VISTA".

Casos do teste (`utils/__tests__/pickerSearch.test.ts`):

- termo vazio ou só espaços devolve a lista inteira, na mesma ordem;
- "vista" acha "À VISTA"; "30 60" acha "30/60/90 DDL" e não acha "30 DDL";
- busca pelo código: "001" acha o item de `code` "001";
- item sem código não quebra;
- `withPreferredFirst` com id inexistente ou `null` devolve a lista igual.

Commit: `feat(app): busca sem acento para os seletores do pedido (plano 049)`

### Passo 4: o seletor com busca

Acrescente ao `PickerField` a prop `mode?: PickerMode` (padrão `'LIST'`), e aos
itens o `code?` opcional. Com `'LIST'`, o componente fica **exatamente** como
hoje: não mexa no caminho atual.

Com `'SEARCH'`, o toque no botão abre um `Modal` (`animationType="slide"`,
`onRequestClose` fechando, para o botão voltar do Android) com:

1. Cabeçalho com o rótulo do campo e um botão de fechar (`X` do Lucide).
2. `Input` do kit (`src/components/ui/Input.tsx`) com `leftElement` de lupa
   (`Search`), `onClear`, `autoFocus` e `placeholder="Digite o nome ou o código"`.
3. `FlatList` com `keyboardShouldPersistTaps="handled"`:
   - primeira linha "— Nenhum —", só quando o termo está vazio;
   - o item selecionado com o texto em `pickerItemSelected` e um `Check` à
     direita;
   - cada linha mostra o nome e, se houver, o código em texto secundário;
   - toque seleciona, chama `onSelect` e fecha.
4. Lista vazia depois do filtro: `EmptyState` com
   `title="Nenhuma opção encontrada"` e `subtitle` com o termo digitado.
5. Ao reabrir, o termo começa vazio.

Regras de marca (CLAUDE.md): cores só de `colors`, raio do tema, espaçamento
em múltiplos de 4, fundo da folha `colors.neutral.bg` (o `#F8FAFC`), ícones
Lucide com `strokeWidth={1.5}`. Os estilos novos vão para `styles.ts`, com
prefixo `searchSheet*`.

Acessibilidade: o botão segue com `accessibilityRole="button"`; cada linha com
`accessibilityRole="button"` e `accessibilityState={{ selected }}`.

O `disabled` continua igual nos dois modos (mostra o valor, sem abrir nada).

Commit: `feat(app): seletor com busca em folha, ligado pelo modo (plano 049)`

### Passo 5: as duas telas usam o modo da empresa

Nos quatro usos:

- `mode={appConfig.pickers.paymentTerms}` nos de condição e
  `mode={appConfig.pickers.carrier}` nos de transportadora;
- passe `code: c.protheusCode` nos itens;
- na condição de pagamento, em modo `'SEARCH'`, passe os itens por
  `withPreferredFirst` com o id da condição padrão do cliente. Na tela de
  edição o cliente vem de `order.customer`; se ele não trouxer
  `condPagPadrao`, deixe sem preferido (não acrescente campo à API neste
  plano).

Nada mais muda nas telas: validação, `clearError`, o preenchimento do padrão
do cliente e as permissões ficam como estão.

Commit: `feat(app): pedido novo e edição usam o seletor que a empresa escolheu (plano 049)`

### Passo 6: a aba "Aplicativo" no painel

Em `empresas/[id]/page.tsx`, acrescente a aba `{ key: 'aplicativo', label: 'Aplicativo' }`
logo depois de "Campos" e o componente `tabs/AppConfigTab.tsx`, no mesmo
formato do `FieldsTab` (busca com `GET`, grava com `PATCH`, toast de sucesso e
de erro).

Seção "Seletores do pedido", com duas opções de rádio por seletor:

- **Lista** (padrão): "Abre a lista inteira abaixo do campo, como hoje."
- **Lista com busca**: "Abre uma tela com campo de busca. O vendedor pode
  rolar ou digitar parte do nome ou do código."

Um aviso abaixo: "Vale a partir da próxima vez que o vendedor abrir o app."

Use os componentes e as classes de marca do painel; nada de cor solta.

Commit: `feat(painel): aba Aplicativo com o modo dos seletores do pedido (plano 049)`

### Passo 7: roteiro no aparelho

Sem o RNTL, a tela é conferida à mão, num build de desenvolvimento ou no Expo
Go contra a staging:

1. Empresa com o padrão: os dois seletores abrem a lista em linha, como hoje.
2. Ligue "Lista com busca" para a condição no painel, feche e abra o app: só a
   condição abre a folha; a transportadora segue em lista.
3. Digite parte do nome sem acento, depois o código: a lista filtra a cada
   letra.
4. Termo sem resultado: aparece o `EmptyState`. Limpe com o `X`: volta tudo.
5. Cliente com condição padrão: ela aparece no topo, marcada.
6. Botão voltar do Android fecha a folha sem mudar a seleção.
7. Modo avião: abra o pedido, a folha abre com a lista salva e a busca
   funciona.
8. Vendedor sem `orders.change_payment_terms`: o campo continua só de
   leitura.
9. Edição de pedido: o mesmo comportamento.

## Plano de testes

| Teste | Onde | Prova |
|---|---|---|
| Rotas `app-config` | `apps/api/src/modules/companies/__tests__/` | padrão, merge parcial, 400, 403, `/me` |
| `refreshFromServer` | `company.store.test.ts` | grava e mantém em falha |
| `filterPickerItems` e `withPreferredFirst` | `utils/__tests__/pickerSearch.test.ts` | acento, várias palavras, código, ordem |
| `resolveAppConfig` | `packages/types` ou no teste da API | `null`, parcial, lixo, chave desconhecida |
| Migration | CI `db-migrations` | schema e migrations batem |
| Tela | roteiro do passo 7 | aparelho |

## Critérios de conclusão

- [ ] `npm run type-check`, `npm test` e `npm run lint` verdes na raiz.
- [ ] CI do PR verde, inclusive `db-migrations`.
- [ ] Com a coluna vazia, as quatro telas se comportam como antes (passo 7, item 1).
- [ ] O painel liga e desliga a busca por seletor, e o app obedece na abertura seguinte.
- [ ] `impact:check` mostra a seção `[049]`.
- [ ] Linha do 049 atualizada em `plans/README.md`.

## Condições de PARADA

- A checagem de deriva mostra mudança em `PickerField.tsx` ou nas duas telas
  que você não consegue explicar por outro plano.
- `companies.routes.ts` não tem mais o `companyScoped`, ou `/me/field-config`
  mudou de forma: o molde deste plano deixou de valer.
- A migration gerada tem qualquer coisa além do `ADD COLUMN`.
- O `Modal` não abre por cima do formulário no Android dentro do wizard (por
  exemplo, por causa do `KeyboardAware`): reporte com o que viu, sem trocar de
  biblioteca.

## Notas de manutenção

- **Por que não `fieldConfig`**: ele é lido como lista de chaves escondidas e
  obrigatórias em vários pontos do painel e do app. Uma opção de
  comportamento ali exigiria mudar o formato e todos os leitores.
- **Chave nova no `appConfig`**: acrescente ao tipo, ao padrão, ao
  `resolveAppConfig` e ao schema do PATCH, sempre opcional e com padrão igual
  ao comportamento anterior. Nunca leia `company.appConfig` cru.
- **Seletor novo com busca**: basta passar `mode` e, se fizer sentido, o
  `code`. Se outra lista do app precisar de busca e não for de pedido, crie
  uma chave nova em `pickers` em vez de reaproveitar uma existente.
- **Por que a busca tira acento e a do 036 não**: a do 036 tem de achar o
  mesmo que a API. Esta só existe no aparelho.
