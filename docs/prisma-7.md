# Estudo: Prisma 6 → 7

Estudo do plano 042 (passo 8), feito em 11/12/2026 sobre o Prisma 6.19.3, que
é o que o repositório usa. Ele sobe o Prisma para a **7.10.1** fora do
repositório (mudanças descartadas, nada disso foi para a branch) e confere,
contra um Postgres 16 descartável, o que quebra. Tudo abaixo foi rodado; o que
é só estimativa está marcado como tal.

## 1. O que o 7 exigiu aqui

### `prisma.config.ts` e a URL fora do `datasource`

O `prisma generate` do 7 recusa o schema atual:

```
error: The datasource property `url` is no longer supported in schema files.
error: The datasource property `directUrl` is no longer supported in schema files.
Move connection URLs to `prisma.config.ts`.
```

O `datasource db` fica só com `provider = "postgresql"`, e as URLs vão para um
`packages/db/prisma.config.ts`. O que funcionou:

```ts
import { defineConfig, env } from 'prisma/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  // O CLI (migrate) usa a URL direta; o runtime conecta pelo adaptador
  datasource: { url: env('DATABASE_URL_DIRECT') },
})
```

- O `directUrl` deixa de existir. Quem decide a URL do CLI passa a ser o
  `prisma.config.ts`; o runtime usa a URL que o código passa ao adaptador (a
  com pooler, `DATABASE_URL`).
- O config **não carrega `.env` sozinho**. Hoje o `packages/db` não depende de
  `dotenv`; quem rodar `prisma` à mão com `.env` vai precisar do
  `import 'dotenv/config'` no config. No Render e na CI as variáveis já estão
  no ambiente.
- O bloco `"prisma": { "seed" }` do `package.json` sai: o seed vai para
  `migrations.seed` no config. No 6.19.3 ele já gera o aviso
  `The configuration property package.json#prisma is deprecated and will be
removed in Prisma 7`.

### Adaptador de driver obrigatório

Sem adaptador, o client do 7 não conecta:

```
PrismaClientConstructorValidationError: PrismaClient requires a driver adapter
to connect to your database, but none was provided.
```

Isso vale para **três** lugares que fazem `new PrismaClient`:

- `packages/db/src/index.ts` (o client da API);
- `packages/db/prisma/seed.ts` (`new PrismaClient()` sem opções; falha com
  `PrismaClient was instantiated without any options`);
- `apps/api/e2e-billing/seed-local.cjs` (não testado, mesmo padrão).

A troca testada no `index.ts` foi uma linha, mais o pacote
`@prisma/adapter-pg@7.10.1` (que traz o `pg` como dependência de produção):

```ts
import { PrismaPg } from '@prisma/adapter-pg'
// ...
new PrismaClient<Prisma.PrismaClientOptions, 'error'>({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  log: [...stdout, { emit: 'event', level: 'error' }],
})
```

Sem o adaptador, 9 arquivos de teste da API caem já no import, porque carregam
o `@addere/db` real (por exemplo, `prisma-log.test.ts`). Com ele, nenhum.

### Gerador

O `prisma-client-js` **continua funcionando** no 7.10.1: gera em
`node_modules/@prisma/client`, sem aviso de descontinuação. Os 63 arquivos que
importam de `@prisma/client` (61 em `apps/api/src`, 2 em `packages/db`) não
precisaram mudar.

O gerador novo (`prisma-client`, com `output` obrigatório) **não foi
testado**. Estimativa: ele gera o client numa pasta do `packages/db`, e os 61
imports da API passariam a vir de um re-export do `@addere/db` em vez de
`@prisma/client`. É uma troca mecânica, mas é a parte grande do salto, e pode
ficar para depois do 7, enquanto o `prisma-client-js` existir.

### CLI: o `migrate diff` mudou de flags

O `migrate deploy` aplica as 36 migrations num banco vazio sem problema. Mas o
`migrate diff --from-url … --to-schema-datamodel …` **não existe mais** (sai
com erro e imprime a ajuda). O equivalente que funcionou:

```bash
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
# No difference detected. (exit 0)
```

Muda junto com o salto:

- o job `db-migrations` do `.github/workflows/ci.yml` (plano 034);
- a receita de `docs/intelligence/README.md` (seção de migrations);
- o `buildCommand` do `render.yaml` e os `migrate deploy` do
  `deploy-api.yml`, que trocam a URL na linha de comando
  (`DATABASE_URL=${DATABASE_URL_DIRECT:-$DATABASE_URL}`): com o config lendo
  `DATABASE_URL_DIRECT`, a troca vira desnecessária, mas o comando precisa ser
  revisto;
- o `build` do `apps/web/package.json` (`prisma generate --schema=…`), se o
  painel ainda gerar o client (plano 040).

### Node e TypeScript

- `prisma`, `@prisma/client` e `@prisma/adapter-pg` 7.10.1 pedem Node
  `^20.19 || ^22.12 || >=24.0`. O Render e a CI usam Node 26; o
  `deploy-api.yml` usa Node 20 (o plano 039 tira esse passo), e o `engines` da
  raiz diz `>=20.0.0`, o que deixaria passar um 20.x antigo.
- TypeScript `>=5.4.0`. Instalado: 5.9.3.

## 2. Erros de tipo

**Nenhum**, nas duas variações:

| Variação                                   | API | Painel | App |
| ------------------------------------------ | --- | ------ | --- |
| 7.10.1, `prisma-client-js`, sem adaptador  | 0   | 0      | 0   |
| 7.10.1, `prisma-client-js`, com `PrismaPg` | 0   | 0      | 0   |

O `PrismaClient<Prisma.PrismaClientOptions, 'error'>` e o `$on('error', …)`
do `index.ts` continuam aceitos.

## 3. Testes

Com o adaptador, o `test-utils/prisma-mock.ts` funciona como está:

- API: 1702 de 1702;
- painel: 311 de 311.

A fumaça da Inteligência (`intel:smoke` com `INTEL_SQL_ADAPTER=mock`), num
banco migrado pelo 7 e com o seed adaptado, dá o mesmo resultado no 5, no 6 e
no 7. Os passos `sync:*`, `geo`, `engine`, `plan`, `agent-health` e `purge`
passam, e só `goals` falha, porque a empresa do seed não tem `apiMetaVend`.

## 4. O que muda de comportamento (o achado principal)

Pelo adaptador, o erro de unicidade **muda de formato**. Mesmo teste do passo
4 do plano 042 (e-mail duplicado em `users`):

|                                  | Prisma 5.22 e 6.19.3                                                    | Prisma 7.10.1 com `adapter-pg`                                                                                                          |
| -------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| classe / `code`                  | `PrismaClientKnownRequestError` / `P2002`                               | igual                                                                                                                                   |
| `meta.target`                    | `['email']`                                                             | **ausente**                                                                                                                             |
| onde está a constraint           | `meta.target`                                                           | `meta.driverAdapterError.cause.constraint.index` = `"users_email_key"` (e `kind: "UniqueConstraintViolation"`, `originalCode: "23505"`) |
| evento `error` do client         | `message`, `target`, `timestamp`; casa com `/Unique constraint failed/` | igual                                                                                                                                   |
| P2025 (update de id inexistente) | `code` `P2025`                                                          | igual; o `meta` traz `operation` em vez de `cause`                                                                                      |

Efeito: o `isEmailTaken` de `apps/api/src/modules/users/users.service.ts`
lê `err.meta?.target` e passaria a devolver `false`. Duas criações simultâneas
com o mesmo e-mail deixariam de responder "Email já cadastrado" e virariam o
409 genérico do handler ("Registro duplicado"). É o único uso de `meta.target`
no código. O conserto é pequeno, mas precisa de teste contra banco de verdade:
aceitar também o nome da constraint (`users_email_key`) ou os `fields` que o
adaptador devolve.

O resto do tratamento de erro (`error-handler.ts` por `code`,
`billing-events.ts` por `code`, filtro do log por mensagem) segue igual.

## 5. Estimativa e o que precisa vir antes

**M**, se ficar no `prisma-client-js`. São mudanças pequenas e localizadas:

- o config;
- o adaptador nos três `new PrismaClient`;
- o `isEmailTaken`;
- as flags do `migrate diff` na CI e na doc;
- a revisão do `buildCommand` do Render;
- o seed fora do `package.json`.

Pede staging, como o 6: troca o driver de conexão de toda a API (o pool passa
a ser o do `pg`, e não o do engine).

**L**, se incluir o gerador `prisma-client` (61 imports da API).

Antes:

1. O plano 034 no ar (`db-migrations`), já com as flags novas do
   `migrate diff`.
2. O plano 039, que tira o `migrate deploy` do `deploy-api.yml`. Sobra um
   lugar só para ajustar, o `render.yaml`.
3. O plano 040, que tira o Prisma do painel. Sem ele, o `build` do web também
   precisa do config.
4. Um teste do `isEmailTaken` contra Postgres de verdade, que hoje só existe
   com mock.

## 6. Recomendação

**Esperar.** O 6.19.3 recebe correções e não pede nada agora. O 7 não traz
ganho que o Addere use hoje, e o achado do item 4 mostra que o adaptador muda
o formato de erro em silêncio, de um jeito que os testes com mock não pegam. O
`latest` do npm já é o `8.0.0-rc.42`: vale decidir quando o 8 sair da `rc`,
indo direto para ele se as exigências forem as mesmas do 7 (config, adaptador,
flags do CLI), com os pré-requisitos acima já feitos.
