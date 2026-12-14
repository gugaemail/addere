# Plano 047: Testes do painel além das funções puras — o refresh de sessão e um hook de dados como modelo

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/web/src/lib/api.ts apps/web/src/hooks/useIntel.ts apps/web/vitest.config.ts apps/web/package.json apps/web/src/contexts/`
> Se o interceptor de `api.ts` (linhas 62–117) mudou, ajuste os casos do passo
> 1 ao comportamento novo **só se** o commit que mudou explicar a intenção.
> Senão, é condição de PARADA.
>
> Outros planos que mexem no painel:
> - o **041** pode ter subido o painel para React 19. O
>   `@testing-library/react` 16 aceita os dois; siga igual;
> - o **040** pode ter removido arquivos de teste de `src/lib/__tests__`. Use
>   a contagem que existir no início, não os 28 citados abaixo.

## Status

- **Prioridade**: P3
- **Esforço**: M
- **Risco**: LOW — só acrescenta testes e três dependências de
  desenvolvimento. Nenhum código de produção muda.
- **Depende de**: nenhum
- **Categoria**: tests
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

O painel tem 28 arquivos de teste, todos em `apps/web/src/lib/__tests__/`, e
todos de funções puras. O que mais quebrou o painel em produção não está
coberto:

- **O refresh de sessão.** Dois `POST /auth/refresh` em paralelo derrubavam a
  sessão: quem dava F5 em `/users` caía no login. O conserto foi a "promessa
  única" de `api.ts:53-81`. Nada impede que uma refatoração desfaça isso sem
  ninguém perceber.
- **O bloqueio de empresa** (plano 017): o 403 `COMPANY_BLOCKED` não pode
  disparar refresh nem logout.
- **Os hooks de dados** (`useIntel.ts`, quase 500 linhas). Eles decidem se o
  `companyId` vai na query, e isso é o que impede o cache do SUPERADMIN de
  misturar empresas. Não há infraestrutura para testar hook: o Vitest do
  painel roda em `node`, sem DOM e sem React Testing Library.

## Estado atual

- **`apps/web/vitest.config.ts`:**

  ```ts
  export default defineConfig({
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, 'src'),
        '@addere/types': path.resolve(__dirname, '../../packages/types/src/index.ts'),
      },
    },
  })
  ```

- **`apps/web/package.json`:** `"test": "vitest run"`. Versões instaladas:
  vitest 3.2.7, react 18.3.1, `@tanstack/react-query` 5.96.1 e axios 1.x. Não
  tem `@testing-library/*`, `jsdom` nem `happy-dom`. O `tsconfig.json` tem
  `"jsx": "preserve"` (do Next).
- **`apps/web/src/lib/api.ts`:**
  - linhas 11–14: `api = axios.create({ baseURL: env.apiUrl, withCredentials: true })`;
  - linhas 20–43: token em variável de módulo. `setAccessToken` e
    `clearAccessToken` escrevem `document.cookie`, o que exige um `document`;
  - linhas 46–51: o interceptor de request põe `Authorization: Bearer <token>`;
  - linhas 62–81, a promessa única do refresh:

    ```ts
    let _refreshPromise: Promise<string> | null = null

    export function refreshAccessToken(): Promise<string> {
      if (!_refreshPromise) {
        _refreshPromise = axios
          .post<{ accessToken: string }>(
            `${env.apiUrl}/auth/refresh`,
            {},
            { withCredentials: true, headers: { 'X-Requested-With': 'XMLHttpRequest' } }
          )
          .then(({ data }) => {
            setAccessToken(data.accessToken)
            return data.accessToken
          })
          .finally(() => {
            _refreshPromise = null
          })
      }
      return _refreshPromise
    }
    ```

  - linhas 84–117, o interceptor de resposta:
    - 403 `COMPANY_BLOCKED` → `window.dispatchEvent(new CustomEvent(COMPANY_BLOCKED_EVENT))`
      e rejeita;
    - não-401, ou `original._retry` → rejeita;
    - 401 em `/auth/(login|refresh|logout)` → rejeita;
    - senão, marca `_retry`, faz o refresh e repete a requisição. Se o refresh
      falhar, chama `clearAccessToken()`, faz `window.location.href = '/login'`
      e rejeita.
- **Molde de teste:** `src/lib/__tests__/api-errors.test.ts:4` e
  `company-block.test.ts:5` isolam o `env` assim:

  ```ts
  // lib/api.ts cria o axios client no import e lê env — isola só a função pura
  vi.mock('../../config/env', () => ({ env: { apiUrl: 'http://localhost:3333' } }))
  ```

  O `src/config/env.ts` lança erro se `NEXT_PUBLIC_API_URL` não existir. Por
  isso o mock é obrigatório em todo teste que importa `api.ts`.
- **`apps/web/src/hooks/useIntel.ts`:**
  - linha 1: `'use client'`. Linhas 6, 23 e 25–26: importa `useQuery` do
    react-query, `api` de `@/lib/api`, `useAuth` de `@/contexts/AuthContext`
    e `useCompanyContext` de `@/contexts/CompanyContext`;
  - linhas 53–59, a chave:

    ```ts
    losses: (date: string, vendorCode: string | null, baselineMonths: number, companyId?: string | null) =>
      [...intelKeys.lossesAll(), date, vendorCode ?? 'all', baselineMonths, companyId ?? 'own'] as const,
    ```

  - linhas 72–81: `useIntelReady()` devolve `useCompanyContext().ready`.
    `useIntelCompanyParam()` devolve `{ companyId }` só se
    `useAuth().isSuperAdmin` e houver `companyId`; senão, `{}`;
  - linhas 475–489, o `useLosses`:

    ```ts
    export function useLosses({ date, vendorCode, baselineMonths }: LossesQuery, enabled = true) {
      const companyParams = useIntelCompanyParam()
      const ready = useIntelReady()
      const vendor = vendorCode || null
      return useQuery({
        enabled: enabled && ready,
        queryKey: intelKeys.losses(date, vendor, baselineMonths, companyParams.companyId),
        queryFn: () =>
          api
            .get<LossesReportDto>('/intel/manager/losses', {
              params: { date, baselineMonths, ...(vendor ? { vendorCode: vendor } : {}), ...companyParams },
            })
            .then((r) => r.data),
      })
    }
    ```

- **Node:** a CI roda Node 26; a máquina de desenvolvimento, a 24.14.1. O
  `jsdom` 31 exige `^24.15.0` na linha 24. O `jsdom` 27 aceita
  `^20.19 || ^22.12 || >=24`, por isso este plano fixa o 27.
  `@testing-library/react` 16.3.3 aceita React 18 e pede o
  `@testing-library/dom` ^10 como peer.

## Impacto nos clientes

- **Quem é afetado:** ninguém. Só entram testes e dependências de
  desenvolvimento do `apps/web`. O build do painel na Vercel não muda, porque
  dependência de desenvolvimento não vai para o bundle.
- **Pré-checagem do 019:** não se aplica.
- **Ordem de publicação:** merge normal. Não há deploy de comportamento.
- **Como reverter:** reverter o commit.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Testes do painel | `cd apps/web && npx vitest run` | todos passam (antes: 28 arquivos) |
| Só os novos | `cd apps/web && npx vitest run src/lib/__tests__/api-refresh.test.ts src/hooks/__tests__` | todos passam |
| Dependências | `npm install -D @testing-library/react@^16 @testing-library/dom@^10 jsdom@^27 -w @addere/web` | `package.json` e lock atualizados |
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Build do painel | `npm run build:web` (exige `apps/web/.env.local`) | exit 0 |

## Escopo

**Dentro do escopo:**
- `apps/web/src/lib/__tests__/api-refresh.test.ts` (criar)
- `apps/web/src/hooks/__tests__/useLosses.test.ts` (criar)
- `apps/web/package.json` e `package-lock.json` (3 devDependencies)

**Fora do escopo** (NÃO toque):
- `apps/web/src/lib/api.ts` e `apps/web/src/hooks/useIntel.ts`: este plano só
  testa. Se um teste revelar bug, é PARADA: reporte o caso que falha.
- `apps/web/vitest.config.ts`: o ambiente padrão continua `node`. O arquivo
  de hook escolhe o `jsdom` por comentário no topo, e os 28 testes de hoje não
  mudam. O `include` (`src/**/*.test.ts`) já cobre os dois arquivos novos.
- Testes de tela inteira (`page.tsx`) e e2e de navegador: ficam para depois,
  usando o molde deste plano.

## Fluxo de git

- Branch: `advisor/047-testes-do-painel`, a partir de `origin/staging`.
- Commits em português:
  1. `test(web): refresh de sessão com promessa única e bloqueio de empresa`;
  2. `test(web): base para testar hooks (jsdom e Testing Library) e o useLosses`.
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: o interceptor, sem dependência nova

Crie `apps/web/src/lib/__tests__/api-refresh.test.ts`, no ambiente `node`.

**Montagem:**

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'

vi.mock('../../config/env', () => ({ env: { apiUrl: 'http://localhost:3333' } }))
```

- Antes de cada teste:
  - `vi.stubGlobal('document', { cookie: '' })`;
  - `vi.stubGlobal('window', { location: { href: '' }, dispatchEvent: vi.fn() })`;
  - `vi.stubGlobal('CustomEvent', class { constructor(public type: string) {} })`;
  - `vi.resetModules()` e
    `const mod = await import('../api')`, para zerar `_accessToken` e
    `_refreshPromise` a cada teste.
- Depois de cada teste: `vi.unstubAllGlobals()` e `vi.restoreAllMocks()`.
- **Requisições do `api`:** troque o adapter, `mod.api.defaults.adapter = adapter`,
  por uma função que decide pela URL e pelo header `Authorization`:
  - devolve `{ data, status: 200, statusText: 'OK', headers: {}, config }`
    quando o token é o novo;
  - rejeita com `new AxiosError('x', 'ERR_BAD_REQUEST', config, null, { status: 401, data: {}, statusText: '', headers: {}, config })`
    quando não é.
- **Refresh:** ele usa o `axios` global, não o `api`.
  - Faça `vi.spyOn(axios, 'post')` e devolva uma promessa controlada (um
    `deferred`), para conseguir disparar duas requisições antes de ela
    resolver.
  - Pegue o `axios` **depois** do `vi.resetModules()`, com
    `const { default: axios } = await import('axios')`, para garantir que é a
    mesma instância que o `api.ts` recém-importado usa.
  - Confira no primeiro caso que o spy foi chamado; se não foi, a instância é
    outra.

**Casos (mínimo 7):**

1. **Requisição com token:** depois de `setAccessToken('t1')`, o adapter
   recebe `Authorization: Bearer t1`.
2. **Promessa única:**
   - duas chamadas `api.get('/users')` e `api.get('/companies')` levam 401
     ao mesmo tempo;
   - `axios.post` é chamado **uma vez**, com `'http://localhost:3333/auth/refresh'`
     e o header `X-Requested-With: XMLHttpRequest`;
   - quando ele resolve com `{ data: { accessToken: 't2' } }`, as duas
     requisições são repetidas com `Bearer t2` e resolvem.
3. **A promessa é liberada depois:** um terceiro 401, depois que o primeiro
   refresh terminou, abre um refresh **novo** (`axios.post` chamado 2 vezes no
   total).
4. **Refresh falha:**
   - `axios.post` rejeita;
   - a requisição original rejeita com o erro 401 original;
   - `window.location.href === '/login'`;
   - `mod.getAccessToken() === null`;
   - `document.cookie` contém `addere_session=;`.
5. **Sem laço:** se a requisição repetida também levar 401, ela rejeita, e
   `axios.post` foi chamado **uma** vez (o `_retry` funciona).
6. **Rotas de auth:** um 401 em `/auth/login` rejeita **sem** chamar
   `axios.post`.
7. **Empresa bloqueada:**
   - um 403 com `{ code: 'COMPANY_BLOCKED' }` chama `window.dispatchEvent`
     uma vez, com um evento do tipo `mod.COMPANY_BLOCKED_EVENT`;
   - não chama `axios.post`;
   - não mexe em `window.location.href`;
   - rejeita.

**Verificar**:
- `cd apps/web && npx vitest run src/lib/__tests__/api-refresh.test.ts` → 7
  ou mais passam;
- **prova de que o teste pega a regressão:** comente temporariamente o
  `if (!_refreshPromise)` em `api.ts`, de forma que todo chamador crie a sua
  promessa. O caso 2 tem de **falhar**. Desfaça e confirme
  `git diff --stat -- apps/web/src/lib/api.ts` vazio.

Faça o **commit 1**.

### Passo 2: base para testar hooks

```bash
npm install -D @testing-library/react@^16 @testing-library/dom@^10 jsdom@^27 -w @addere/web
```

**Verificar**:
- `git diff apps/web/package.json` mostra só as três linhas em
  `devDependencies`;
- `git diff --stat package-lock.json` não traz atualização em massa de outras
  dependências;
- `cd apps/web && npx vitest run` → os arquivos de antes mais o do passo 1
  passam (o ambiente padrão continua `node`).

### Passo 3: o teste do `useLosses`

Crie `apps/web/src/hooks/__tests__/useLosses.test.ts`, em `.ts` e sem JSX: o
`tsconfig` tem `jsx: preserve`, e o `createElement` evita mexer no config. A
primeira linha:

```ts
// @vitest-environment jsdom
```

**Montagem:**

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'

const auth = { isSuperAdmin: false }
const company = { companyId: null as string | null, ready: true }
const get = vi.fn()

vi.mock('@/lib/api', () => ({ api: { get: (...a: unknown[]) => get(...a) } }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/contexts/CompanyContext', () => ({ useCompanyContext: () => company }))

import { useLosses, intelKeys } from '../useIntel'

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return {
    client,
    Wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  }
}
```

No `beforeEach`: `get.mockReset()`, `get.mockResolvedValue({ data: { ok: true } })`,
`auth.isSuperAdmin = false`, `company.companyId = null` e
`company.ready = true`.

Se o `useIntel.ts` importar mais algum módulo que quebre em teste (por
exemplo, algo que leia `env`), mocke-o do mesmo jeito e anote no relatório.

**Casos (mínimo 4):**

1. **SUPERADMIN com empresa escolhida:**
   - com `auth.isSuperAdmin = true` e `company.companyId = 'c1'`, o `get` é
     chamado com `'/intel/manager/losses'` e
     `{ params: { date: '2026-12-01', baselineMonths: 3, companyId: 'c1' } }`;
   - a chave no cache é `intelKeys.losses('2026-12-01', null, 3, 'c1')`. Use
     `client.getQueryCache().find({ queryKey: … })` não nulo.
2. **ADMIN:** com `company.companyId = 'c1'`, mas `isSuperAdmin = false`, os
   `params` **não** têm `companyId`, e a chave termina em `'own'`.
3. **Vendedor vazio vira "todos":** com `vendorCode: ''`, os `params` não têm
   `vendorCode`, e a chave tem `'all'`. Com `vendorCode: '000123'`, eles têm.
4. **Espera o tenant:** com `company.ready = false`, o `get` **não** é chamado
   (o `fetchStatus` fica `'idle'`).

Use `await waitFor(() => expect(result.current.isSuccess).toBe(true))` nos
casos que buscam.

**Verificar**:
- `cd apps/web && npx vitest run src/hooks/__tests__` → 4 ou mais passam;
- **prova:** troque temporariamente `isSuperAdmin && companyId` por
  `companyId` em `useIntelCompanyParam` (linha 80). O caso 2 tem de
  **falhar**. Desfaça e confirme `git diff --stat -- apps/web/src/hooks/useIntel.ts`
  vazio.

Faça o **commit 2** (dependências + teste).

### Passo 4: regressão completa

**Verificar**:
- `npm run type-check` → exit 0. Os testes entram no `tsc` do web, porque o
  `include` do tsconfig é `**/*.ts`;
- `npm run lint` → exit 0;
- `cd apps/web && npx vitest run` → todos passam;
- `npm run build:web` → exit 0.

## Plano de testes

- Os dois arquivos novos são o entregável. Cada um tem uma "prova de
  regressão" (passos 1 e 3): o teste falha quando a proteção que ele cobre é
  desfeita.
- **Molde para os próximos:**
  - **função pura** → `src/lib/__tests__`, ambiente `node`;
  - **hook** → `src/hooks/__tests__`, com `// @vitest-environment jsdom`,
    `createElement` no wrapper e os contextos mockados como no passo 3.

## Critérios de conclusão

- [ ] `apps/web/src/lib/__tests__/api-refresh.test.ts` com 7 ou mais casos, passando
- [ ] `apps/web/src/hooks/__tests__/useLosses.test.ts` com 4 ou mais casos, passando
- [ ] As duas provas de regressão feitas e desfeitas (`git diff --stat origin/staging -- apps/web/src/lib/api.ts apps/web/src/hooks/useIntel.ts` vazio)
- [ ] `apps/web/vitest.config.ts` sem mudança
- [ ] `npm run type-check`, `npm run lint`, `cd apps/web && npx vitest run` e `npm run build:web` saem com 0
- [ ] Linha do 047 atualizada em `plans/README.md`

## Condições de PARADA

- Um caso do passo 1 ou do passo 3 falha com o código de produção intacto:
  é bug real. Reporte o caso e o que aconteceu; **não** corrija `api.ts` nem
  `useIntel.ts` neste plano.
- O `npm install` do passo 2 atualiza outras dependências em massa, ou pede
  `--legacy-peer-deps`.
- O `jsdom` 27 não roda na versão de Node da máquina (erro de engine ou de
  runtime). Tente `happy-dom` (`// @vitest-environment happy-dom`, mesma
  instalação, trocando o pacote). Se também não rodar, pare.
- Não dá para importar `useIntel.ts` em teste sem mexer no arquivo (por
  exemplo, um efeito colateral no import que não se resolve com `vi.mock`).

## Notas de manutenção

- **Mexeu no refresh ou no tratamento do 401/403 em `api.ts`?** Rode o
  `api-refresh.test.ts`. Ele é o que segura o bug do "F5 cai no login".
- **Hook novo que manda `companyId`:** use o `useIntelCompanyParam`, e copie
  os casos 1 e 2 do `useLosses.test.ts` para ele.
- Se um dia o `vitest.config.ts` mudar o ambiente padrão para `jsdom`, os 28
  testes de `lib/` continuam funcionando, mas ficam mais lentos. Prefira o
  comentário por arquivo.
