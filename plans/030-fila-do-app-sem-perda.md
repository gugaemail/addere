# Plano 030: Nada se perde nem fica preso na fila do app

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/mobile/src/services/syncEngine.ts apps/mobile/src/services/syncHandlers.ts apps/mobile/src/store/syncStore.ts apps/mobile/src/store/auth.store.ts apps/mobile/src/lib/api.ts apps/mobile/src/hooks/useSyncQueue.ts apps/mobile/src/components/intel/SyncPill.tsx apps/mobile/src/types/sync.ts apps/mobile/app/_layout.tsx 'apps/mobile/app/(app)/pedidos/pendentes.tsx' 'apps/mobile/app/(app)/rota/index.tsx'`
> Este plano roda **depois do 026**, que mexe em `syncHandlers.ts`, no payload
> do pedido e talvez em `createOrder.ts`. A diferença nesses arquivos vinda do
> 026 é esperada: confira só que os trechos de "Estado atual" continuam lá.
> Qualquer outra mudança nos arquivos acima é deriva: compare e, se não bater,
> PARE.

## Status

- **Prioridade**: P2
- **Esforço**: M
- **Risco**: MED. Mexe no motor da fila e no refresh de sessão, que rodam em
  todo aparelho. Um erro aqui pode travar a fila ou deslogar no boot.
- **Depende de**: 026 (idempotência do pedido). Os dois tocam `syncHandlers` e
  o payload do pedido; execute depois dele.
- **Categoria**: bug
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: **sim, só JavaScript**: sai por OTA, sem build
- **Migration**: não (nenhuma no banco; ver o passo 6 sobre a versão do
  `persist` no aparelho)

## Por que isso importa

A fila offline do app (`syncStore` + `syncEngine`) é o que garante que pedido
e visita feitos sem sinal chegam ao servidor. Quatro defeitos fazem ela perder
dado ou mentir:

1. **Pedido recusado preso para sempre.** A tela "Pendentes" nunca oferece
   descartar pedido, e "Reenviar" repete o mesmo payload recusado. A pílula
   da Rota conta esse item como "1 a enviar" para sempre.
2. **Resultado da visita descartado.**
   - O resultado (`visitResult`, um PATCH) pode chegar ao servidor antes da
     própria visita.
   - O 404 que volta é tratado como recusa definitiva, e o que o vendedor
     registrou (pedido, não pedido, motivo) some.
   - Toque duplo no "Cheguei" cria duas visitas com `clientId` diferentes. O
     servidor funde as duas e o PATCH da segunda dá 404 para sempre.
3. **Fila solta da sessão.**
   - O flush tira uma foto dos itens uma vez e envia com o token de quem
     estiver logado **na hora do envio**. Num aparelho compartilhado, o pedido
     de A pode ser gravado em nome de B.
   - No boot, a fila começa antes da sessão hidratar, e o refresh do token não
     é único: duas renovações em paralelo podem derrubar a sessão.
4. **A fila só cresce.** Itens `synced` nunca saem sozinhos. O persist
   regrava a fila inteira a cada mudança (inclusive cada oscilação de rede), e
   os seletores devolvem array novo a cada leitura, re-renderizando a Rota
   inteira a cada passo do envio.

## Estado atual

### Motor da fila (`apps/mobile/src/services/syncEngine.ts`)

- `:20-28`: 4xx fora de 401/408/429 é permanente; 404 incluso.

  ```ts
  const TRANSIENT_4XX = new Set([401, 408, 429])
  export function isPermanentRejection(err: unknown): boolean {
    if (isCompanyBlockedError(err)) return false
    const status = (err as { response?: { status?: unknown } } | null)?.response?.status
    return typeof status === 'number' && status >= 400 && status < 500 && !TRANSIENT_4XX.has(status)
  }
  ```

- `:78-79`: a recusa permanente esgota o item (`markFailedPermanently`).
- `:125-154`, `processSyncQueue`:
  - tira `selectOwnQueue(state)` **uma vez** (`:134-137`);
  - depois faz `sleep` de até 8 s e `processItem` por item, sem conferir de
    novo o dono nem se o item ainda existe (`:144-149`);
  - a guarda de reentrância `isSyncing` é síncrona e funciona; não mexa nela.
- `:156-191`, `startSyncListener`: AppState, NetInfo e um intervalo de 30 s
  disparam `processSyncQueue`.

### Store da fila (`apps/mobile/src/store/syncStore.ts`)

- `ownerId` (`:27`) é mantido pelo `auth.store` a cada troca de sessão
  (`auth.store.ts:273`); `selectOwnQueue` (`:178-179`) filtra por ele.
- `clearSynced` (`:142-143`) remove **todo** `synced`, inclusive as visitas de
  hoje que marcam a parada como "Visitado".
- `discardItem` (`:145`) já existe; o comentário diz que a tela só oferece para
  o que não é pedido.
- Persist: `name: 'addere-sync-queue'`. O `partialize` (`:156-160`) grava
  `queue`, `ownerId` e `lastSyncAt`. O `onRehydrateStorage` (`:163-172`)
  devolve `syncing` para `pending`. **Não há `version`.**
- `selectPendingCount` (`:181-185`) conta só o que ainda vai ser tentado.

### Pílula e hook

- **`SyncPill`** (`apps/mobile/src/components/intel/SyncPill.tsx:8-10`) conta
  `pending` **ou qualquer `error`**, inclusive os esgotados. Diverge do
  `selectPendingCount`.

  ```ts
  const pending = useSyncStore(
    (s) => selectOwnQueue(s).filter((i) => i.status === 'pending' || i.status === 'error').length
  )
  ```

- **`useSyncQueue`** (`apps/mobile/src/hooks/useSyncQueue.ts:13-20`): os
  seletores `selectOwnQueue`, `selectPendingItems` e `selectErrorItems`
  devolvem array novo a cada chamada. O Zustand compara com `Object.is` e
  re-renderiza a cada `set`.

### Tela Pendentes (`apps/mobile/app/(app)/pedidos/pendentes.tsx`)

- `:37-42`: o título do pedido é `Pedido · Cliente ID: xxxxxxxx...`.
- `:96-105`: "Descartar" só aparece para `exhausted && item.type !== 'order'`.
- `:131-140`: o `handleDiscard` diz "Pedidos não são afetados".

### Rota (`apps/mobile/app/(app)/rota/index.tsx`)

- `:88`: `useSyncStore((state) => visitMarksByItem(selectOwnQueue(state)))`
  devolve um `Map` novo a cada `set`, o que recria `renderCard` (dependências
  em `:374`) e re-renderiza a lista arrastável inteira.
- `:178-197`: o `checkIn` gera `clientId`, espera o GPS (até 5 s,
  `getVisitPosition`), enfileira e navega. **Não há trava contra toque duplo.**

### Marcas "Visitado" (`apps/mobile/src/utils/remoteVisit.ts:45-57`)

`visitMarksByItem` lê os itens `visit` da fila, inclusive os `synced`. Se eles
somem, a marca some e o "Cheguei" volta.

### Handlers (`apps/mobile/src/services/syncHandlers.ts`)

- `visit` faz `POST /intel/app/visits` (idempotente por `clientId`).
- `visitResult` faz `PATCH /intel/app/visits/:clientId`.
- No servidor (`apps/api/src/modules/intelligence/app/visits.routes.ts`):
  - `:258-259`: o PATCH responde 404 quando a visita com aquele `clientId` não
    existe;
  - `:196-214`: um segundo check-in no mesmo cliente e dia é fundido no
    primeiro, sem adotar o `clientId` novo. A API **não muda** neste plano.

### Sessão (`apps/mobile/src/store/auth.store.ts` e `apps/mobile/src/lib/api.ts`)

- `auth.store.ts:136-177`, `refreshSession`: cada chamada faz o próprio POST
  `/auth/refresh`; não há promessa compartilhada. A API rotaciona apagando o
  token velho, e quem perde a corrida leva 401.
- `auth.store.ts:180-245`, `hydrate`: chama `refreshSession` (`:220`) e, em
  401, `dropSession` apaga tudo, inclusive o refresh token da biometria.
- `api.ts:35-95`: o interceptor tem a própria trava `isRefreshing`, que vale
  só para ele.
- `apps/mobile/app/_layout.tsx:69-72`: `startSyncListener()` roda na montagem,
  antes de `hydrate` terminar (`:55-59`). O primeiro evento do NetInfo dispara
  a fila com `accessToken` nulo.

### Convenções e testes

- Os testes da fila estão em
  `apps/mobile/src/services/__tests__/syncEngine.test.ts` (mocks de
  `../../lib/api`, `../../lib/query-client`, NetInfo, `pilotTracking`;
  `resetStore`) e `apps/mobile/src/store/__tests__/syncStore.test.ts`.
  Espelhe esses arquivos.
- O app não tem `@testing-library/react-native`. Teste a lógica em funções
  puras e no store, não em tela.
- Marca: cores só de `colors` (`src/theme`), ícones do `lucide-react-native`
  com `strokeWidth={1.5}`, espaçamento de `spacing`, componentes `Button`,
  `Card` e `EmptyState` de `src/components/ui/`. Siga `pendentes.tsx`.

## Impacto nos clientes

- **Quem é afetado:** aparelhos, não empresas. Toda empresa que usa o app
  recebe o mesmo comportamento; nada depende de `fieldConfig`, Protheus ou
  Inteligência ligada.
- **O que muda de forma visível:**
  - o pedido recusado pode ser descartado, com confirmação explícita, e mostra
    o nome do cliente;
  - a pílula para de contar o que o app já desistiu de enviar;
  - o "Cheguei" não aceita toque duplo;
  - itens enviados há mais de 7 dias somem da lista "Sincronizados", exceto as
    visitas de hoje, que continuam marcando a parada.
- **Fila já persistida nos aparelhos:**
  - o OTA chega com itens na fila, inclusive pedidos pendentes;
  - nenhum item pendente, com erro ou `syncing` pode ser perdido na
    atualização; o passo 6 trata a migração e o teste prova;
  - itens de versões antigas continuam sem `clientRequestId` (o campo do 026),
    e o servidor os aceita como antes.
- **App antigo nos aparelhos:** não há mudança de API. Quem não recebeu o OTA
  continua com o comportamento de hoje.
- **Pré-checagem:** nenhuma seção do plano 019 é específica deste plano. A
  seção `026` mostra quantos pedidos duplicados existem; rode-a antes e algumas
  semanas depois do OTA (do 026 e deste) para ver o número cair.
- **Ordem de publicação:**
  - no mesmo OTA dos planos 021 e 026;
  - a API do 026 vai ao ar antes desse OTA;
  - este plano não tem parte de API.
- **Como reverter:**
  - Publique de novo o grupo de update anterior (`npx eas-cli@latest update:republish --help`),
    ou publique o commit anterior com o comando de
    `apps/mobile/docs/DEPLOY_CHECKLIST.md`, seção "Publicação OTA": as três
    variáveis `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_APP_ENV` e
    `EXPO_PUBLIC_APP_VERSION`, mais o segundo OTA só Android enquanto houver
    build 22.
  - **Atenção:** se o passo 6 subir a `version` do persist, o app antigo lê a
    fila nova sem saber migrar para trás. O formato novo precisa continuar
    legível pelo código antigo (só campos opcionais a mais, nenhum renomeado
    nem removido); o passo 6 exige isso.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes da fila | `cd apps/mobile && npx jest src/services src/store --ci` | todos passam |
| Testes do app | `cd apps/mobile && npx jest src/ --ci` | todos passam (263 na base, mais os do 021 e do 026, mais os novos) |

## Escopo

**Dentro do escopo:**
- `apps/mobile/src/services/syncEngine.ts`
- `apps/mobile/src/store/syncStore.ts`
- `apps/mobile/src/store/auth.store.ts` (só `refreshSession`)
- `apps/mobile/src/lib/api.ts` (só o interceptor de 401)
- `apps/mobile/src/hooks/useSyncQueue.ts`
- `apps/mobile/src/components/intel/SyncPill.tsx`
- `apps/mobile/app/_layout.tsx` (só o `useEffect` do `startSyncListener`)
- `apps/mobile/app/(app)/pedidos/pendentes.tsx`
- `apps/mobile/app/(app)/rota/index.tsx` (só o `checkIn` e o seletor `visitMarks`)
- `apps/mobile/src/utils/remoteVisit.ts` (se precisar de função pura nova)
- Testes em `apps/mobile/src/services/__tests__/`, `apps/mobile/src/store/__tests__/`, `apps/mobile/src/utils/__tests__/`

**Fora do escopo:**
- `apps/api/**`: a API não muda. Devolver o `clientId` canônico quando o
  servidor funde duas visitas é desdobramento registrado nas notas.
- `apps/mobile/app/(app)/novo-pedido/index.tsx`: "Refazer pedido" com o
  formulário preenchido exigiria mudar a tela (os parâmetros de hoje são os da
  visita, `visitClientId` e `mix`, e marcariam o pedido como visita).
  Registrado como desdobramento.
- Trocar AsyncStorage por `expo-sqlite`: backlog conhecido do projeto.
- `apps/mobile/src/services/syncHandlers.ts`: só o 026 mexe nele.

## Fluxo de git

- Branch: `advisor/030-fila-do-app-sem-perda`, a partir de `origin/staging` (com
  o 026 já mergeado na `staging`, ou a partir da branch do 026 se ele ainda não
  entrou; nesse caso, PR para `staging` **depois** do 026).
- Um commit por passo, em português, ex.:
  `fix(mobile): resultado da visita espera a visita chegar ao servidor`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: o resultado da visita espera a visita, e o 404 dele vira espera

Em `syncEngine.ts`:

1. Crie e exporte a função pura
   `blockedByPendingVisit(item: SyncQueueItem, queue: SyncQueueItem[]): boolean`.
   Ela devolve `true` quando `item.type === 'visitResult'` e existe na fila um
   item `visit` com o mesmo `payload.clientId` e `status !== 'synced'`.
2. No laço de `processSyncQueue`, item bloqueado é **pulado**: não muda de
   status nem gasta tentativa. Sai no próximo flush.
3. No `catch` de `processItem`, um `visitResult` que recebe **404** **não** é
   permanente quando a visita com o mesmo `clientId` **não** está na fila como
   `synced`. Nesse caso use `markError`, que gasta tentativa e segue com
   backoff.
   - Se a visita do mesmo `clientId` está `synced` e o PATCH ainda dá 404, a
     visita foi fundida no servidor. Continue permanente, com a mensagem
     `'Visita registrada em dobro no mesmo dia; o resultado ficou na primeira'`,
     e registre no Sentry como hoje (sem payload: `reportPayload: false`).

**Testes em `syncEngine.test.ts`:**
- `blockedByPendingVisit` com a visita `pending` → `true`; com a visita `synced` → `false`; com a visita ausente → `false`;
- um flush com `[visit pending que falha com rede, visitResult pending]` não envia o PATCH;
- o 404 no `visitResult` com a visita ainda pendente → `status: 'error'`, `attempts: 1`.

**Verificar**: `cd apps/mobile && npx jest src/services --ci` → passa.

### Passo 2: o "Cheguei" não aceita toque duplo

Em `rota/index.tsx`, no `checkIn` (`:178-197`):

- guarde num `useRef<Set<string>>` os `item.id` com check-in em andamento;
- se o id já está no conjunto, saia sem fazer nada;
- tire do conjunto no `finally`, depois do `router.push`.

Sem mudança visual.

**Verificar**: `npm run type-check` → exit 0.

### Passo 3: pedido recusado tem saída, e a pílula conta o que de fato vai ser enviado

1. **`SyncPill.tsx`:** troque o seletor por `useSyncStore(selectPendingCount)`.
2. **`pendentes.tsx`:**
   - **título do pedido** (`getItemTitle`): mostre o nome do cliente, buscado
     na lista em cache (`useClientes()` sem termo, já usado em `rota/index.tsx:77`).
     Sem o cliente na lista, mantenha o texto de hoje. Passe o nome como
     argumento; `getItemTitle` continua pura;
   - **resumo do pedido** no card: o número de itens (`payload.items.length`);
   - **"Descartar"** passa a aparecer também para pedido esgotado
     (`exhausted`), com outro alerta:
     - título `'Descartar pedido'`;
     - texto `'Este pedido NÃO foi gravado no servidor e vai sumir deste aparelho. Anote os itens antes, se for refazer.'`;
     - botões `'Cancelar'` e `'Descartar pedido'` (`style: 'destructive'`).
   - o texto do alerta dos outros tipos continua como está.
3. Atualize o comentário de `discardItem` em `syncStore.ts:46`.

**Testes:**
- `syncStore.test.ts`: `discardItem` tira um pedido esgotado;
- `selectPendingCount` não conta `error` com `attempts >= maxAttempts` (já
  existe; confira que segue passando).

**Verificar**: `cd apps/mobile && npx jest src/store --ci` → passa; `npm run lint` → exit 0.

### Passo 4: a fila só anda com a sessão certa

1. **No `processSyncQueue`**, antes de tudo, saia sem fazer nada se
   `useAuthStore.getState()` não tiver `hydrated === true`, `accessToken`
   não nulo e `user?.id === state.ownerId`. Importe o `useAuthStore` de
   `../store/auth.store`.
   - Antes, confira que isso não cria importação circular quebrada: o
     `auth.store` já importa o `syncStore`. Se o type-check ou o Jest acusar
     ciclo, injete um `getSession` no `startSyncListener` em vez de importar.
2. **Dentro do laço**, antes de **cada** item, releia o estado:
   - se `ownerId` mudou desde o início do flush, ou a sessão deixou de valer,
     **interrompa o flush** (`break`);
   - se o item não existe mais na fila, ou não está mais `pending`/`error`,
     pule-o.
3. **Em `_layout.tsx`**, o `useEffect` que chama `startSyncListener()`
   (`:69-72`) passa a depender de `hydrated` e só liga o listener depois que
   ele for `true`. O cleanup continua igual.

**Testes em `syncEngine.test.ts`:**
- sessão não hidratada → nenhum `api.post`;
- `ownerId` trocado no meio do flush (o mock do primeiro envio troca o dono) → o segundo item não é enviado;
- item descartado no meio do flush não é enviado.

**Verificar**: `cd apps/mobile && npx jest src/services --ci` → passa.

### Passo 5: uma renovação de sessão por vez

Em `auth.store.ts`, `refreshSession` passa a compartilhar a promessa em curso:

```ts
let refreshInFlight: Promise<string> | null = null
// ...
refreshSession: () => {
  if (refreshInFlight) return refreshInFlight
  refreshInFlight = (async () => { /* corpo de hoje, sem mudança */ })()
    .finally(() => { refreshInFlight = null })
  return refreshInFlight
},
```

- O corpo de hoje (cookie primeiro, refresh token do SecureStore depois,
  checagem de `epochIsCurrent`) **não muda**.
- O interceptor de `api.ts` continua com `isRefreshing` e `refreshQueue`.
  Agora as chamadas paralelas de `hydrate`, interceptor e biometria resolvem
  com o mesmo token.

**Teste em `apps/mobile/src/store/__tests__/`** (arquivo novo
`authRefresh.test.ts`, com axios e SecureStore mockados): duas chamadas
simultâneas a `refreshSession()` fazem **um** POST `/auth/refresh` e devolvem
o mesmo token.

**Verificar**: `cd apps/mobile && npx jest src/store --ci` → passa.

### Passo 6: poda dos enviados e seletores estáveis

1. **`syncStore.ts`**, ação nova `pruneSynced(now = new Date())`: remove
   `synced` com `syncedAt` há mais de 7 dias.
   - **Visitas de hoje ficam**: o dia é o de São Paulo; use `saoPauloYmd` de
     `apps/mobile/src/utils/calendar.ts`, que já existe.
   - Chame-a no `onRehydrateStorage` e no fim de cada `processSyncQueue` (no
     `finally`).
2. **`clearSynced`** (o botão "Limpar sincronizados") passa a **manter** os
   itens `visit` de hoje (São Paulo). Assim a marca "Visitado" não some, e o
   "Cheguei" não volta a aparecer gerando visita em dobro.
3. **Persist:**
   - se a forma do estado persistido não mudar, **não** suba `version`;
   - se mudar, use `version: 1` e um `migrate` que preserve **todo** item
     pendente, com erro ou `syncing`, e só acrescente campos opcionais.
4. **Seletores:**
   - em `useSyncQueue.ts`, use `useShallow` (de `zustand/react/shallow`;
     confira que existe na versão instalada em `apps/mobile/package.json`) nos
     seletores que devolvem array;
   - em `rota/index.tsx:88`, selecione com `useShallow` a lista de itens
     `visit` e calcule o `Map` num `useMemo`.

**Testes:**
- `pruneSynced` remove `synced` de 8 dias e mantém `synced` de 1 dia, a visita de hoje, `pending` e `error`;
- `clearSynced` mantém a visita de hoje;
- se houver `migrate`: um estado v0 com 3 itens (um `pending`, um `error`, um `syncing`) chega à v1 com os 3.

**Verificar**: `cd apps/mobile && npx jest src/ --ci` → todos passam.

### Passo 7: roteiro manual num aparelho

Com o build de desenvolvimento:

1. **Pedido recusado:**
   - modo avião, crie um pedido;
   - no painel, inative um produto do pedido;
   - tire o modo avião;
   - o pedido aparece com erro em Pendentes, com o nome do cliente e
     "Descartar";
   - a pílula da Rota **não** o conta.
2. **Toque duplo:** toque duas vezes rápido em "Cheguei"; só uma visita na
   fila.
3. **Troca de usuário:**
   - em modo avião, crie um pedido como A;
   - saia, entre como B e tire o modo avião;
   - o pedido de A **não** é enviado;
   - volte para A e ele vai.

**Verificar**: os três resultados acima, anotados no PR com aparelho e
plataforma.

## Plano de testes

- **Novos:** os listados nos passos 1, 3, 4, 5 e 6, espelhando
  `syncEngine.test.ts` e `syncStore.test.ts`.
- **Existentes:** todos os de `src/services/__tests__` e `src/store/__tests__`
  continuam verdes **sem mudar asserção**. Se algum teste de hoje fixa o
  comportamento antigo (ex.: 404 sempre permanente para `visitResult`), só
  aquele caso muda, e o PR diz qual e por quê.
- **Verificação:** `cd apps/mobile && npx jest src/ --ci` → todos passam.

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/mobile && npx jest src/ --ci` sai com 0, com os testes novos
- [ ] `grep -n "i.status === 'pending' || i.status === 'error'" apps/mobile/src/components/intel/SyncPill.tsx` não retorna nada
- [ ] `grep -n "exhausted && item.type !== 'order'" "apps/mobile/app/(app)/pedidos/pendentes.tsx"` não retorna nada
- [ ] `git diff --stat 38ad87e..HEAD -- apps/api/` vazio, ou só com o que veio do 026
- [ ] Roteiro manual do passo 7 anotado no PR
- [ ] Linha do 030 atualizada em `plans/README.md`

## Condições de PARADA

- O plano 026 ainda não está na base. Este plano depende dele: PARE.
- Importar o `useAuthStore` no `syncEngine` criar ciclo que quebre o boot ou o
  Jest, e a injeção alternativa do passo 4 também não servir.
- Algum teste existente de `syncEngine.test.ts` ou `syncStore.test.ts`
  precisar mudar de asserção por outro motivo que não os casos declarados.
- A migração do persist exigir **renomear ou remover** campo do item. O app
  antigo, num rollback, não leria a fila, e isso é perda de pedido.
- O `useShallow` não existir na versão do Zustand instalada. Reporte a versão
  em vez de atualizar a biblioteca.

## Notas de manutenção

- **Regra de ordem da fila:** um tipo que dependa de outro (como o resultado
  depende da visita) precisa de uma função `blockedBy…` como a do passo 1. A
  fila não garante ordem entre itens de tipos diferentes quando o primeiro
  falha.
- **Desdobramento de fora: a API devolver o `clientId` canônico** quando funde
  duas visitas do mesmo dia (`visits.routes.ts:196-214`). Assim o app
  reescreve o `visitResult` pendente e nenhum resultado se perde, nem com
  check-in do mesmo cliente em dois aparelhos.
- **Desdobramento de fora: "Refazer pedido"** com o formulário preenchido a
  partir do payload recusado. Exige um parâmetro novo no `novo-pedido` que não
  marque o pedido como visita.
- **Atenção na revisão:**
  - o `break` do passo 4 não pode deixar `isSyncing` preso; o `finally` de
    `processSyncQueue` precisa continuar soltando a trava;
  - a poda não pode tocar item que não seja `synced`.
