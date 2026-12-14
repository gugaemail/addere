# Plano 023: Só o SUPERADMIN mexe em administrador, e vendedor não herda poder de administrador

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/middleware/authenticate.ts apps/api/src/modules/users/ apps/api/src/modules/companies/companies.routes.ts apps/api/src/modules/companies/companies.service.ts apps/api/src/modules/companies/companies.schema.ts apps/api/src/modules/permissions/permissions.service.ts packages/db/src/permission-catalog.ts 'apps/web/src/app/(admin)/users/page.tsx' apps/web/src/lib/`
> Se algum arquivo mudou, compare os trechos de "Estado atual" com o código
> vivo. Se não baterem, é condição de PARADA.

## Status

- **Prioridade**: P1
- **Esforço**: M
- **Risco**: HIGH. O passo 5 mexe no `authenticate`, que roda em toda
  requisição autenticada do app e do painel. Um erro ali tranca clientes para
  fora.
- **Depende de**: nenhum. Combina com o 024 (mesma área). Se o mesmo executor
  fizer os dois, faça este primeiro.
- **Categoria**: security
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

Hoje uma cadeia de três passos permite que um vendedor assuma a conta do
administrador da empresa:

1. **A cópia de permissões não confere a origem.** Quem tem `users.manage` (todo
   ADMIN de cliente, por padrão) cria um "vendedor" pelo `POST /users` com
   `copyPermissionsFromUserId` apontando para si mesmo. O vendedor nasce com
   `users.manage`, `intel.admin` e `sync.protheus`.
2. **Nenhuma rota confere o papel do alvo.** As rotas de edição e de ativação
   barram só a promoção a ADMIN. Esse vendedor troca o e-mail e a senha do ADMIN
   e o desativa.
3. **Rebaixar não tira nada.** Um ADMIN rebaixado a vendedor continua com todas
   as chaves de administrador. Pior: o papel que as guardas leem vem do JWT, que
   vive 8h.

O ADMIN é quem aceita o contrato e pede licenças (planos 014 e 015). Tomar a
conta dele é tomar o contrato. Desde 15/10/2026, o `plans/README.md` registra
que "um ADMIN do cliente cria e altera outros ADMINs pela API". Este plano
fecha isso nas duas famílias de rota.

## Estado atual

- **`apps/api/src/modules/users/users.routes.ts`**: guardas por permissão, não
  por papel.
  - `POST /` (linhas 35-62): `requirePermission('users.manage')`. Barra o papel
    criado (`role !== 'SALESPERSON'` → 403) e a empresa diferente, mas não olha
    `copyPermissionsFromUserId`.
  - `PATCH /:id` (linhas 67-88): só barra promover a ADMIN.

    ```ts
    // users.routes.ts:79-84
    // Só o SUPERADMIN promove alguém a administrador
    if (request.user.role !== 'SUPERADMIN' && result.data.role === 'ADMIN') {
      return reply.status(403).send({ message: 'Apenas o super administrador pode criar administradores' })
    }
    return reply.send(await updateUserById(id, result.data, request.user))
    ```

    Repare que esta checagem barra também o ADMIN editando a **si mesmo**,
    porque o painel sempre manda `role` no corpo (ver o web abaixo). Hoje, para
    o ADMIN, isso só funciona porque o `updateUserById` delega sem ler o papel.
    O helper novo substitui esta checagem.
  - `PATCH /:id/active` (linhas 91-100): desativa qualquer usuário da empresa,
    inclusive ADMIN.
- **`apps/api/src/modules/users/users.service.ts`**:
  - `createUser` (linhas 125-185):
    - `bcrypt.hash(input.password, 10)`, enquanto todo o resto do sistema usa 12;
    - copia as permissões da origem sem conferir empresa nem papel
      (`copyUserPermissions(input.copyPermissionsFromUserId, user.id)`, linhas
      173-174);
    - concede e revoga permissões **fora** da escrita do usuário (linhas
      173-185), então uma falha ali deixa o usuário criado pela metade.
  - `toggleUserActive` (linhas 187-206): procura o alvo só por empresa.
  - `updateUserById` (linhas 214-282): o alvo é lido com
    `select: { companyId: true, role: true, active: true }`. A função confere
    só a empresa e delega a `updateCompanyUser` (o `updateUser` de
    `companies.service.ts`).
- **`apps/api/src/modules/users/users.schema.ts:26`**: um id livre, nem uuid.

  ```ts
  copyPermissionsFromUserId: z.string().optional(),
  ```

- **`apps/api/src/modules/companies/companies.routes.ts:133-160`**:
  `POST /companies/:id/users`, `PATCH /companies/:id/users/:userId` e
  `PATCH /companies/:id/users/:userId/active`, todas com
  `requireCompanyScope()`, que deixa passar o ADMIN da própria empresa. O
  schema `createCompanyUserSchema` (`companies.schema.ts:53-63`) aceita
  `role: z.enum(['ADMIN', 'SALESPERSON'])`, e o `updateCompanyUserSchema` é o
  `.partial()` dele.
- **`apps/api/src/modules/companies/companies.service.ts`**:
  - `createUser` (linhas 297-334): grava o usuário e só depois aplica
    `applyDefaultPermissions`, fora da escrita.
  - `toggleUserActive` (linhas 336-351).
  - `updateUser` (linhas 359-412): troca `role` sem mexer em permissão nenhuma.
    Apaga os refresh tokens na troca de papel ou senha (linhas 380-384).
- **`apps/api/src/modules/permissions/permissions.service.ts`**:
  - `grantPermissions`, `revokePermissions` e `setUserPermissions` usam o
    `prisma` raiz (não aceitam `tx`) e chamam `invalidateUserPermissions`.
  - Há um cache em memória de 60 s (`permissionCache`).
- **`packages/db/src/permission-catalog.ts:43-56`**: as chaves padrão.

  ```ts
  ADMIN: ['users.view','users.manage','sync.protheus','orders.reset_pending',
          'orders.change_carrier','orders.change_payment_terms','intel.admin'],
  SALESPERSON: ['orders.change_carrier', 'orders.change_payment_terms'],
  ```

  As chaves "de administrador" são, portanto, `ADMIN − SALESPERSON`:
  `users.view`, `users.manage`, `sync.protheus`, `orders.reset_pending` e
  `intel.admin`. **Derive a lista por código**, não a copie: chave nova no
  catálogo entra sozinha.
- **`apps/api/src/middleware/authenticate.ts:26-40`**: a consulta ao banco já
  existe, mas lê só `active` e `company`. O `role` e o `companyId` que todas as
  guardas usam vêm do JWT.

  ```ts
  const dbUser = await prisma.user.findUnique({
    where: { id: request.user.sub },
    select: {
      active: true,
      company: { select: { active: true, accessBlockedAt: true, accessBlockReason: true } },
    },
  })
  if (!dbUser?.active) { return reply.status(401).send({ message: 'Usuário inativo' }) }
  ...
  if (request.user.role === 'SUPERADMIN') return
  ```

- **`apps/api/src/modules/billing/seat-guard.ts:84-92`**:
  - O `writeWithSeatGuard(before, after, write)` chama
    `withSeat(companyId, write)`, que é um `prisma.$transaction`, quando a
    escrita ocupa licença.
  - Senão, chama `write(prisma)` com o cliente raiz, **sem transação**.
  - O tipo do `db` é `Prisma.TransactionClient` (`type Db`, linha 21).
- **Painel, `apps/web/src/app/(admin)/users/page.tsx:152-181`**: a coluna
  `actions` mostra **Editar, Copiar e Desativar em todas as linhas**,
  inclusive nas de ADMIN, para qualquer ADMIN da empresa.
  - O "Copiar" **não** usa `copyPermissionsFromUserId`: ele só preenche o
    formulário (`UserFormModal.tsx:89,93`) e cria com `POST /users` sem esse
    campo.
  - O `UserFormModal.tsx` (linhas 140-150) sempre manda `role` no `PATCH /users/:id`.
- **Quem usa o quê (grep em `apps/web`, `apps/mobile` e `apps/api/scripts`):**
  - `copyPermissionsFromUserId`: nenhum cliente envia. Só existe no schema da
    API e em `apps/web/src/lib/schemas.ts:15`.
  - `useCreateUser`, o hook que chamaria `POST /companies/:id/users`: nenhuma
    tela o chama.
  - `/companies/:id/users/...`: nenhuma tela chama.
- **Padrão de teste**: `apps/api/src/modules/users/__tests__/users-routes.test.ts`
  monta o app com `buildApp()`, assina tokens com `app.jwt.sign`, mocka o
  Prisma com `test-utils/prisma-mock` e define as permissões por `sub` em
  `PERMISSIONS_BY_SUB`. Para as rotas `/companies/:id/users`, espelhe
  `apps/api/src/modules/companies/__tests__/companies-users-seats.test.ts`.

## Impacto nos clientes

- **Quem é afetado:**
  - Empresas com **mais de um ADMIN**: hoje um ADMIN edita, troca a senha e
    desativa o outro pelo painel. Depois, só a Addere (SUPERADMIN) faz isso. O
    ADMIN continua editando o próprio nome, e-mail e senha e todos os
    vendedores e gerentes.
  - Empresas com um ADMIN só: nada muda na prática. A tela esconde os botões da
    própria linha que ele não pode usar (Copiar e Desativar de si mesmo).
- **O que muda de forma visível:**
  - Na tela Usuários do painel, as linhas de **outros** ADMINs perdem Editar,
    Copiar e Desativar para quem não é SUPERADMIN.
  - Na linha do próprio ADMIN, fica só o Editar.
  - Pela API, essas operações dão 403 com mensagem clara.
- **Vendedores que já têm chave de administrador continuam com ela.** O plano
  não apaga permissão existente: é decisão caso a caso do SUPERADMIN, no modal
  Permissões.
- **Papel do banco no `authenticate`:** um usuário rebaixado perde o acesso de
  ADMIN na próxima requisição, e não daqui a 8h. Para quem não teve o papel
  trocado, nada muda.
- **App e fila:** o app só usa SALESPERSON e não chama nenhuma rota de usuário.
  App antigo e itens na fila não são afetados.
- **Pré-checagem:** `npm run impact:check -w @addere/api -- --section 023`
  (plano 019), no Shell do Render. O que fazer com o resultado:
  - Empresa com 2 ou mais ADMINs ativos: avise o cliente de que gerenciar outro
    administrador passa a ser pedido à Addere.
  - Vendedor listado com chave de administrador: o SUPERADMIN revisa no modal
    Permissões **antes** do deploy e remove o que não deveria estar lá.
  - `ATENÇÃO` não bloqueia o deploy.
- **Ordem de publicação:** API e painel no mesmo dia. API primeiro: se o painel
  antigo mostrar um botão que a API recusa, o usuário recebe o 403 com
  mensagem, sem dano.
- **Como reverter:** `git revert` dos commits. Sem migration e sem dado gravado
  em formato novo. Permissões revogadas na troca de papel durante a vigência
  não voltam sozinhas; o SUPERADMIN as concede de novo no modal.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` | exit 0 |
| Lint | `npm run lint` | exit 0 |
| Testes do plano (API) | `cd apps/api && npx vitest run src/modules/users src/modules/companies src/middleware src/modules/permissions` | todos passam |
| Todos (API) | `cd apps/api && npx vitest run` | todos passam (1706 na base, mais os novos) |
| Testes web | `cd apps/web && npx vitest run` | todos passam |
| Build web | `npm run build:web` (com `apps/web/.env.local`) | exit 0 |

## Escopo

**Dentro do escopo:**
- `apps/api/src/modules/users/user-admin-guard.ts` (criar)
- `apps/api/src/modules/users/users.routes.ts`
- `apps/api/src/modules/users/users.service.ts`
- `apps/api/src/modules/users/users.schema.ts`
- `apps/api/src/modules/companies/companies.routes.ts`: só os três handlers de usuário
- `apps/api/src/modules/companies/companies.service.ts`: só `createUser`, `toggleUserActive` e `updateUser`
- `apps/api/src/modules/permissions/permissions.service.ts`
- `apps/api/src/middleware/authenticate.ts`: só a consulta do usuário e a sobrescrita
- Testes: `apps/api/src/modules/users/__tests__/user-admin-guard.test.ts` (criar), `users-routes.test.ts`, `apps/api/src/modules/companies/__tests__/companies-users-seats.test.ts` e `apps/api/src/middleware/__tests__/authenticate-role-from-db.test.ts` (criar)
- `apps/web/src/lib/user-row-actions.ts` (criar) e `apps/web/src/lib/__tests__/user-row-actions.test.ts` (criar)
- `apps/web/src/app/(admin)/users/page.tsx`: só a coluna `actions`

**Fora do escopo** (NÃO toque):
- `packages/db/src/permission-catalog.ts`: não acrescente nem renomeie chave.
- O modal de Permissões do SUPERADMIN e as rotas `/permissions/*`: já são só do
  SUPERADMIN.
- **Invalidar o access token na troca de senha.** Exigiria versão do token ou
  lista de revogação. Fica como limitação conhecida (ver "Notas de manutenção").
- **Remover permissões que vendedores já têm hoje.** É decisão do SUPERADMIN,
  não do código.
- `data-scope.ts`, `customers.service.ts` e `orders.routes.ts`: são do plano 024.

## Fluxo de git

- Branch: `advisor/023-so-superadmin-mexe-em-administrador`, a partir de `origin/staging`.
- Um commit por passo, em português, ex.: `fix(users): só o SUPERADMIN edita ou desativa outro administrador`.
- PR direto para `staging`. NÃO faça push nem abra PR sem o operador mandar.

## Passos

### Passo 1: o guarda único, `apps/api/src/modules/users/user-admin-guard.ts`

Funções puras que lançam `forbidden(...)` de `apps/api/src/lib/errors.ts`:

```ts
import type { JwtPayload, UserRole } from '@addere/types'

export interface ManagedUser { id: string; role: UserRole | undefined; companyId: string | null }
export interface UserChange { role?: UserRole; active?: boolean; email?: string; password?: string }

/** Edição e ativação: quem pode mexer em `target` com a mudança `change`. */
export function assertCanManageUser(requester: JwtPayload, target: ManagedUser, change: UserChange): void
/** Criação: quem pode criar um usuário com `role`. */
export function assertCanCreateUser(requester: JwtPayload, role: UserRole): void
```

**Regras, na ordem:**

1. **SUPERADMIN:** retorna sem checar.
2. **Alvo de outra empresa:** `target.companyId !== requester.companyId` → `forbidden('Não é permitido editar usuários de outra empresa')`.
3. **Promoção:** `change.role === 'ADMIN'` e `target.role !== 'ADMIN'` → `forbidden('Apenas o super administrador pode criar administradores')` (a mensagem de hoje).
4. **Outro ADMIN:** `target.role === 'ADMIN'` e `target.id !== requester.sub` → `forbidden('Só a Addere altera ou desativa outro administrador. Fale com o suporte.')`.
5. **A si mesmo, só se o papel de fato mudar:** `target.id === requester.sub` e `change.role !== undefined` e `change.role !== target.role` → `forbidden('Você não pode trocar o próprio perfil')`.
6. **Desativar a si mesmo:** `target.id === requester.sub` e `change.active === false` → `forbidden('Você não pode desativar o próprio usuário')`.

**`assertCanCreateUser`:** quem não é SUPERADMIN, com `role !== 'SALESPERSON'`
→ `forbidden('Apenas o super administrador pode criar administradores')`.

**Verificar**: `cd apps/api && npx vitest run src/modules/users/__tests__/user-admin-guard.test.ts`
→ passa, com um caso por regra mais:
- ADMIN editando vendedor da própria empresa → passa;
- vendedor com `users.manage` editando ADMIN → 403 (regra 4).

### Passo 2: permissões dentro da transação

Em `apps/api/src/modules/permissions/permissions.service.ts`:

- **`db` opcional em três funções:** `grantPermissions`, `revokePermissions` e
  `setUserPermissions` ganham um último parâmetro
  `db: Prisma.TransactionClient = prisma`, usado no lugar do `prisma` nas
  consultas.
  - No `setUserPermissions`, troque o `prisma.$transaction([...])` por
    `deleteMany` e `createMany` em sequência no `db`. Quem chama sem `db`
    continua com o comportamento de hoje, porque o `prisma` raiz executa cada
    um.
  - **Atenção:** o `$transaction` original garantia atomicidade para chamadas
    sem `db`. Mantenha-o quando `db === prisma`, e use o `db` direto quando for
    um `tx`.
- **Lista das chaves de administrador:** exporte
  `ADMIN_ONLY_PERMISSION_KEYS`, derivada de `DEFAULT_PERMISSIONS_BY_ROLE.ADMIN`
  menos `DEFAULT_PERMISSIONS_BY_ROLE.SALESPERSON`.
- **`inTransaction`:** exporte um helper para rodar a escrita em transação nas
  duas saídas do `writeWithSeatGuard`:

  ```ts
  // Dentro da trava de licenças o db já é tx; fora dela é o prisma raiz, e a
  // escrita abre a própria transação (seat-guard.ts:84-92).
  export function inTransaction<T>(db: Prisma.TransactionClient, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return db === (prisma as unknown) ? prisma.$transaction(fn) : fn(db)
  }
  ```

**Verificar**: `cd apps/api && npx vitest run src/modules/permissions src/modules/users`
→ passa, sem mudar nenhuma asserção existente.

### Passo 3: criação de usuário, nas duas rotas

**`users.service.ts`, `createUser`:**

- **Guarda e hash:**
  - chame `assertCanCreateUser(requester, input.role)` antes de tudo;
  - `bcrypt.hash(input.password, 12)`.
- **Cópia de permissões (`input.copyPermissionsFromUserId`):**
  - Leia a origem com `select: { companyId, role }`.
  - Quem não é SUPERADMIN só copia de origem da **mesma empresa** com
    `role === 'SALESPERSON'`. Senão, `forbidden('Só é possível copiar permissões de um vendedor da sua empresa')`.
  - As chaves copiadas excluem `ADMIN_ONLY_PERMISSION_KEYS` quando quem pede
    não é SUPERADMIN.
- **Validar antes de gravar:** as chaves das caixas do pedido existem no
  catálogo (`prisma.permission.count({ where: { key: { in: grant } } })`). Se
  faltar alguma, o `conflict` de hoje, **antes** de qualquer escrita.
- **Tudo numa transação:** usuário, permissões padrão (ou copiadas),
  `intel.manager` e as caixas do pedido, dentro do callback do
  `writeWithSeatGuard`, embrulhado em `inTransaction(db, async (tx) => …)`,
  passando o `tx` para `grantPermissions`, `revokePermissions` e
  `setUserPermissions`.

**`users.schema.ts`:** `copyPermissionsFromUserId: z.string().uuid().optional()`.

**`companies.service.ts`, `createUser(companyId, input, requester)`:**

- ganha o `requester`;
- chama `assertCanCreateUser`;
- aplica `applyDefaultPermissions` dentro da mesma transação. Se precisar,
  acrescente o parâmetro `db` a `applyDefaultPermissions` também.

**`companies.routes.ts:133-138`:** passa `request.user`.

**Verificar**: `cd apps/api && npx vitest run src/modules/users src/modules/companies`
→ passa, incluindo os testes novos do passo 7 sobre criação.

### Passo 4: edição e ativação, nas duas rotas

**`companies.service.ts`, `updateUser(companyId, id, input, requester)`:**

- **Guarda:** depois do `findFirst` do alvo, chame
  `assertCanManageUser(requester, exists, { role: input.role, email: input.email, password: input.password })`.
- **Troca de papel, dentro do callback do `writeWithSeatGuard`** (junto do
  `refreshToken.deleteMany` que já existe, linhas 380-384, e com
  `inTransaction`):
  - ADMIN → SALESPERSON: `revokePermissions(id, ADMIN_ONLY_PERMISSION_KEYS, tx)`;
  - SALESPERSON → ADMIN (só o SUPERADMIN chega aqui): `grantPermissions(id, DEFAULT_PERMISSIONS_BY_ROLE.ADMIN, tx)`.

**`companies.service.ts`, `toggleUserActive(companyId, id, active, requester)`:**

- **Guarda:** `assertCanManageUser(requester, exists, { active })`.
- **Ordem:** mova o `refreshToken.deleteMany` para **depois** do guarda. Hoje
  ele roda antes de qualquer checagem.

**`users.service.ts`:**

- `toggleUserActive(id, requester)`: o mesmo guarda, com `{ active: !user.active }`.
- `updateUserById` passa o `requester` adiante para `updateCompanyUser`.

**`users.routes.ts`:** remova a checagem das linhas 79-84 (o guarda cobre a
regra, inclusive a promoção).

**`companies.routes.ts`:** os handlers de `PATCH` passam `request.user`.

**Verificar**: `cd apps/api && npx vitest run src/modules/users src/modules/companies`
→ passa. Os testes existentes de toggle e edição continuam verdes sem mudar
asserção.

### Passo 5: papel e empresa lidos do banco no `authenticate`

Em `apps/api/src/middleware/authenticate.ts`:

- Acrescente `role: true, companyId: true` ao `select` da consulta que já
  existe (sem consulta nova).
- Logo depois do `if (!dbUser?.active)` e **antes** do
  `if (request.user.role === 'SUPERADMIN') return`, sobrescreva com o que veio
  do banco:

  ```ts
  // Papel e empresa valem os do banco, não os do JWT (8h): rebaixar ou mover
  // alguém vale na próxima requisição (plano 023). No banco os dois campos
  // sempre vêm; `undefined` só aparece em mock de teste que devolve { active }.
  if (dbUser.role !== undefined) request.user.role = dbUser.role
  if (dbUser.companyId !== undefined) request.user.companyId = dbUser.companyId
  ```

- Os outros guardas (`requireSuperAdmin`, `requirePermission`,
  `requireAnyPermission` e `requireCompanyScope`) chamam o `authenticate` antes
  de ler `request.user.role`, então passam a ver o papel do banco sem mudança.
  Confirme com grep que todos chamam o `authenticate` primeiro.

**Verificar**:
- `cd apps/api && npx vitest run src/middleware` → passa, incluindo o teste novo;
- `cd apps/api && npx vitest run` → **todos** os testes da API passam. Este é
  o passo de maior risco: rode a suíte inteira aqui.

### Passo 6: o painel esconde o que a API recusa

1. **`apps/web/src/lib/user-row-actions.ts`**, função pura:

   ```ts
   export function userRowActions(viewer: { id: string; role: UserRole }, row: { id: string; role: UserRole }):
     { edit: boolean; copy: boolean; toggle: boolean; permissions: boolean }
   ```

   **Regras:**
   - SUPERADMIN → tudo `true`, e `permissions` = `row.role !== 'SUPERADMIN'`
     (como hoje);
   - linha ADMIN de outra pessoa → tudo `false`;
   - a própria linha → só `edit`;
   - linha de vendedor ou gerente → `edit`, `copy` e `toggle`, com
     `permissions: false`.

2. **`users/page.tsx`**, coluna `actions`: renderize cada botão só quando a
   flag dele for `true`. O `viewer` vem do `useAuth()` (`user`), que já traz
   `id` e `role`.

**Verificar**: `cd apps/web && npx vitest run src/lib/__tests__/user-row-actions.test.ts`
→ passa. Depois, `npm run build:web` → exit 0.

### Passo 7: testes de rota

**Em `users-routes.test.ts`** (mesmo `buildApp` e mesmos tokens; use os
helpers que já existem):

- `admin-a` faz `PATCH /users/<outro ADMIN de A>` → 403;
- `admin-a` faz `PATCH /users/admin-a` com nome novo e o mesmo `role: 'ADMIN'` → 200;
- `admin-a` faz `PATCH /users/admin-a` com `role: 'SALESPERSON'` → 403;
- `admin-a` faz `PATCH /users/admin-a/active` → 403;
- `admin-a` faz `PATCH /users/<outro ADMIN>/active` → 403;
- um vendedor com `users.manage` em `PERMISSIONS_BY_SUB` faz `PATCH /users/<ADMIN>` → 403;
- `super-1` faz `PATCH /users/<ADMIN>` → 200;
- `POST /users` com `copyPermissionsFromUserId` de outra empresa → 403;
- `POST /users` com origem ADMIN → 403;
- `POST /users` com origem vendedor de A → 201, e o `createMany` de
  `userPermission` não contém nenhuma chave de `ADMIN_ONLY_PERMISSION_KEYS`;
- troca ADMIN → SALESPERSON pelo `super-1` → o `deleteMany` de
  `userPermission` foi chamado com as chaves de administrador;
- falha na concessão de permissão dentro da criação → a rota responde erro e o
  `$transaction` foi usado: o usuário não fica gravado.

**Em `companies-users-seats.test.ts`:** o ADMIN faz `POST /companies/<A>/users`
com `role: 'ADMIN'` → 403.

**Em `authenticate-role-from-db.test.ts`** (novo):
- o token diz `ADMIN` e o banco devolve `role: 'SALESPERSON'` → uma rota com
  `requireCompanyScope()` responde 403;
- o token diz `SALESPERSON` e o banco diz `SALESPERSON` → comportamento de hoje.

**Verificar**: `cd apps/api && npx vitest run` → todos passam.

## Plano de testes

O que deve ser coberto está nos passos 1, 6 e 7:
- o guarda puro, regra por regra;
- as rotas das duas famílias;
- o `authenticate` lendo o papel do banco;
- a função pura do painel.

Use como padrão `users-routes.test.ts` (rotas) e
`apps/web/src/lib/__tests__/vendors.test.ts` (função pura do web).

## Critérios de conclusão

- [ ] `npm run type-check` e `npm run lint` saem com 0
- [ ] `cd apps/api && npx vitest run` e `cd apps/web && npx vitest run` passam, com os testes novos
- [ ] `npm run build:web` sai com 0
- [ ] `grep -n "bcrypt.hash(input.password, 10)" apps/api/src -r` → nada
- [ ] `grep -n "result.data.role === 'ADMIN'" apps/api/src/modules/users/users.routes.ts` → nada (a regra mora no guarda)
- [ ] `git status` mostra só os arquivos do escopo
- [ ] Linha do 023 atualizada em `plans/README.md`

## Condições de PARADA

- **Algum teste existente da API falha depois do passo 5.** O `authenticate`
  está quebrando outra rota. Não ajuste o teste: reporte qual e por quê.
- **Uma guarda lê `request.user.role` sem ter chamado o `authenticate` antes.**
  Ela continuaria usando o papel do JWT. Reporte o arquivo.
- **O `writeWithSeatGuard` não passa o `prisma` raiz na saída sem licença.** A
  comparação do `inTransaction` não serve, e é preciso outra forma de saber se
  `db` já é transação.
- **Alguma tela do painel ou do app envia `copyPermissionsFromUserId`, ou chama
  `/companies/:id/users`.** Na planificação, o grep não achou nenhuma. Se achar,
  a regra nova pode quebrá-la: reporte antes.
- **O dono do produto decidiu que o ADMIN pode, sim, gerenciar outros ADMINs.**
  Pare e devolva o plano.

## Notas de manutenção

- **Limitação conhecida:** trocar a senha não invalida o access token já
  emitido. Ele vale até 8h, enquanto o refresh é apagado na hora. Para fechar
  isso, é preciso um `tokenVersion` no usuário conferido no `authenticate`, o
  que exige migration. Fica fora daqui.
- **Regra para rotas novas:** qualquer rota que mexa em usuário passa pelo
  `user-admin-guard.ts`. Ao revisar PR, procure `prisma.user.update` fora de
  `companies.service.ts` e `users.service.ts`.
- **Fonte única das chaves de administrador:** o
  `ADMIN_ONLY_PERMISSION_KEYS` é derivado do catálogo. Ao criar uma chave
  "de administrador", ponha-a só no `DEFAULT_PERMISSIONS_BY_ROLE.ADMIN` e ela
  entra na lista sozinha.
- **O `authenticate` lê o papel do banco a cada requisição**, na consulta que
  já existia, sem custo extra. Não reintroduza leitura de papel a partir do
  JWT em guardas novas.
