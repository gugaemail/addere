# Plano 041: Painel no React 19.1.0, a mesma versão do app, com um React só no monorepo

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte; não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- package.json package-lock.json apps/web/package.json apps/mobile/package.json apps/mobile/metro.config.js apps/web/src/components/intel/TeamMap.tsx`
> Antes de tudo, confirme que o **040 está mesclado**:
> `grep -n "@react-email/components" apps/web/package.json` tem de vir vazio.
> Se não vier, é PARADA: o `@react-email/components@0.0.22` declara peer
> `react ^18.2.0` e seguraria o painel no 18.
> Se o mobile mudou de `react` (hoje `19.1.0`), use a versão nova dele em todo
> lugar onde este plano diz `19.1.0`.

## Status

- **Prioridade**: P3
- **Esforço**: M
- **Risco**: MED. Troca a versão de React de todas as telas do painel e mexe
  no `metro.config.js` do app. Nenhuma das duas mudanças aparece no
  `type-check`: o erro, se houver, só aparece rodando.
- **Depende de**: 040 (tira o `@react-email/components` do painel)
- **Categoria**: migration / dependências
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: sim, só a configuração de build (`metro.config.js`). O
  React do app continua 19.1.0. Nenhuma tela do app muda, e este plano não
  publica OTA.
- **Migration**: não

## Por que isso importa

O monorepo instala **dois Reacts**:

- `node_modules/react` 18.3.1, que vem da raiz (`package.json:28-31`) e é o que
  o painel usa;
- `apps/mobile/node_modules/react` 19.1.0, do app.

Para o app não pegar o 18 por engano, o `metro.config.js` intercepta todo
`require('react')` e aponta para a cópia do mobile. O comentário diz "NÃO
REMOVA" e explica que, sem esse bloco, o app quebra **em runtime, não no
type-check**. Por causa disso, o `expo-doctor` acusa "duplicate dependencies:
react" para sempre. Cada atualização de dependência precisa provar de novo
que o bundle saiu com um React só.

O painel no 18 também segura bibliotecas em versões antigas. O
`react-leaflet` 4.2.1 aceita só `react ^18.0.0`, e a versão 5, a atual, exige
19.

Pôr o painel na **mesma** versão do app, `19.1.0` exata, permite ao npm deixar
uma cópia só na raiz. A exatidão importa: com `^19`, o npm poderia instalar
19.2 no painel e os dois Reacts continuariam lá.

## Estado atual

- Raiz `package.json:28-31`:
  `"dependencies": { "react": "^18.3.1", "react-dom": "^18.3.1" }`.
  Instalado: `node_modules/react` 18.3.1 e `node_modules/react-dom` 18.3.1.
- `apps/mobile/package.json:62`: `"react": "19.1.0"`. `:77`:
  `"@types/react": "~19.1.10"`. Instalado em `apps/mobile/node_modules/react`.
  O mobile não depende de `react-dom`.
- `apps/web/package.json`:
  - `"react": "^18.3.1"`, `"react-dom": "^18.3.1"` e `"react-leaflet": "^4.2.1"`;
  - devDeps `"@types/react": "^18.3.3"` e `"@types/react-dom": "^18.3.0"`;
  - o web não tem `node_modules/react` próprio: usa o da raiz.
- `apps/mobile/metro.config.js`:
  - `:13-16`: `nodeModulesPaths` procura primeiro em `apps/mobile/node_modules`,
    depois na raiz;
  - `:18-33`: o comentário "NÃO REMOVA" e a prova a repetir
    (`npx expo export --platform android --output-dir <dir>` e depois
    `grep -a -o -F 18.3.1 <dir>/_expo/static/js/android/*.hbc`, que tem de vir
    vazio);
  - `:34`: `const localReact = path.join(projectRoot, 'node_modules', 'react')`.
    **É um caminho fixo.** Quando o npm deduplicar o React para a raiz, essa
    pasta deixa de existir, e o Metro passa a apontar para um arquivo que não
    existe: o bundle do app não fecha. Por isso o passo 4 deste plano é
    obrigatório, e no mesmo PR;
  - `:36-45`: o `resolveRequest`.
- **Bibliotecas do painel e React 19**:
  - aceitam `^19`: `next` 15.5.15, `@tanstack/react-query` 5.96.1,
    `react-hook-form` 7.72.0, `lucide-react` 0.400.0, `sonner` 2.0.8 e
    `recharts` 2.15.4. Ninguém declara peer de React em `@sentry/nextjs`
    10.52.0 nem em `@hookform/resolvers`;
  - **`recharts` 2.15.4 depende de `react-is ^18.3.1`**, instalado em
    `node_modules/recharts/node_modules/react-is` (18.3.1). No React 19 o
    símbolo do elemento mudou, e o `react-is` 18 não reconhece os filhos do
    gráfico: o gráfico pode sair **em branco**, sem erro. A correção que a
    própria Recharts documenta é forçar o `react-is` da mesma versão do React.
    Há três gráficos: `gestao/RevenueChart.tsx`,
    `gestao/clientes/LlmUsageModal.tsx` e `piloto/page.tsx`;
  - `react-leaflet` 4.2.1 aceita só `^18.0.0`. A 5.0.0 pede `react ^19.0.0`,
    `react-dom ^19.0.0` e `leaflet ^1.9.0`. Só um arquivo usa:
    `components/intel/TeamMap.tsx:10`
    (`MapContainer, Marker, Popup, TileLayer, useMap`), carregado com
    `dynamic()` em `inteligencia/equipe/page.tsx:56`.
- **Padrões que quebram no React 19, contados em `apps/web/src`**: `JSX.`
  global 0, `useRef<T>()` sem argumento 0, `defaultProps` 0,
  `react-dom/test-utils` 0. Há `forwardRef` em 12 lugares, e no 19 ele
  continua funcionando.
- `.npmrc` da raiz: `legacy-peer-deps=true`. Conflito de peer **não** falha o
  `npm install`, então tem de ser conferido à mão (passo 3).

## Impacto nos clientes

- **Quem é afetado**: todo usuário do painel (`SUPERADMIN`, `ADMIN`,
  `MANAGER`), de todas as empresas. A versão de React é uma só para o painel
  inteiro e não depende de configuração por empresa.
- **O que muda de forma visível**: **nada**, se o plano der certo. Os três
  riscos reais são todos visuais e só aparecem rodando:
  1. gráfico em branco (Recharts, ver o passo 2);
  2. mapa da equipe sem marcadores (`react-leaflet` 5);
  3. aviso de hidratação no console.

  O passo 6 confere cada um, tela por tela.
- **Compatibilidade com o app antigo**: o app instalado não muda: a versão
  de React dele já é 19.1.0, e nada é publicado por OTA. A mudança no
  `metro.config.js` só entra na **próxima** build ou OTA, e o passo 5 prova
  antes que esse bundle sai com um React só, o 19.1.0.
- **Pré-checagem do plano 019**: não existe seção `041`, e ela não é
  necessária: nada aqui depende de dado ou de configuração por empresa.
- **Ordem de publicação**: um PR só, porque o `package-lock.json` é um só.
  1. Mescle em `staging` e confira o preview da Vercel com o roteiro do passo 6.
  2. Promova o web para produção.
  3. O app não é publicado por este plano. Avise no PR que a próxima OTA ou
     build do app vai sair com o `metro.config.js` novo, e que o passo 5 já
     provou o bundle.
- **Como reverter**:
  - **Painel**: "Instant Rollback" do deploy anterior na Vercel (um clique),
    depois `git revert` do merge.
  - **App**: se uma OTA posterior quebrar por causa do Metro, reverta o PR e
    publique a OTA de novo. O `git revert` volta o lockfile e o
    `metro.config.js` juntos.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Quantos Reacts | `npm ls react react-dom --all` (raiz) | só `19.1.0`; toda linha além da primeira termina em `deduped` |
| Tipos | `npm run type-check` (raiz) | exit 0 (api, web e mobile) |
| Lint | `npm run lint` (raiz) | exit 0 |
| Testes do web | `cd apps/web && npx vitest run` | todos passam (311 na base, menos os que o 040 removeu) |
| Testes do mobile | `cd apps/mobile && npx jest src/ --ci` | todos passam (263 na base) |
| Build do web | `npm run build:web` | exit 0 (precisa de `apps/web/.env.local`, copiado do `.env.local.example`) |
| Bundle do app | `cd apps/mobile && npx expo export --platform android --output-dir <scratchpad>/export-041` | termina sem erro |
| Prova do React do app | `grep -a -o -F 18.3.1 <scratchpad>/export-041/_expo/static/js/android/*.hbc` | **vazio** |
| Painel local | `npm run build:web && npm run start --workspace=apps/web` | painel em `http://localhost:3000` |

`<scratchpad>` é uma pasta temporária fora do repositório. O export **não** pode
ser commitado.

## Escopo

**Dentro do escopo**:

- `package.json` (raiz): `dependencies` e um bloco `overrides`
- `package-lock.json`, regenerado pelo `npm install`
- `apps/web/package.json`: `react`, `react-dom`, `react-leaflet`,
  `@types/react` e `@types/react-dom`
- `apps/mobile/metro.config.js`: só o cálculo de `localReact` e o comentário
- `apps/web/src/components/intel/TeamMap.tsx`, só se o `react-leaflet` 5 pedir
  ajuste de tipo
- Ajustes de tipo que o `type-check` do web apontar, no menor diff possível

**Fora do escopo**:

- Next 16, Tailwind 4 ou qualquer outro salto de versão. Só o que o React 19
  exige.
- `apps/mobile/package.json`. O app **não** muda de versão.
- Tirar o `resolveRequest` do Metro. O bloco continua; só o caminho passa a
  ser calculado. Remover o bloco inteiro é outra decisão: ver "Notas de
  manutenção".
- `recharts` 3. A v3 tem API diferente. O `overrides` do `react-is` resolve o
  19 na v2.

## Fluxo de git

- Branch: `advisor/041-react-19-no-painel`, a partir de `origin/staging`,
  **depois** do merge do 040.
- Commits em português. Exemplos:
  - `build(web): React 19.1.0 no painel, a mesma versão do app`;
  - `build(mobile): metro resolve o React pelo node em vez de caminho fixo`.
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: as versões

- **Raiz** `package.json`:
  - `"dependencies": { "react": "19.1.0", "react-dom": "19.1.0" }`, exatas,
    sem `^`;
  - acrescente, no nível de cima:
    ```json
    "overrides": {
      "recharts": { "react-is": "19.1.0" }
    }
    ```
    O override é **só** dentro do `recharts`: o `react-is` dos outros pacotes
    não muda.
- **`apps/web/package.json`**:
  - `"react": "19.1.0"`, `"react-dom": "19.1.0"` e `"react-leaflet": "^5.0.0"`;
  - devDeps: `"@types/react": "~19.1.10"`, o mesmo do mobile, e
    `"@types/react-dom": "~19.1.0"`. Use a última 19.1.x publicada; confira
    com `npm view @types/react-dom@19.1 version`.
- Rode `npm install` na raiz.

**Verificar**:

- `npm ls react react-dom --all` mostra **só** `19.1.0`;
- `ls apps/mobile/node_modules/react` provavelmente **não existe mais**, porque
  foi deduplicado para a raiz. Anote se existe ou não: o passo 4 precisa
  funcionar nos dois casos;
- `node -p "require('./node_modules/recharts/node_modules/react-is/package.json').version"`
  dá `19.1.0` ou falha por não existir; no segundo caso, `node_modules/react-is`
  na raiz tem de ser 19.x.

### Passo 2: conferir o lockfile

O `legacy-peer-deps` esconde conflito. Confira à mão:

- `git diff --stat package-lock.json`: muitas linhas é normal.
- `git diff package-lock.json | grep -E '^\+.*"version": ' | sort | uniq -c | sort -rn | head -40`:
  as versões que subiram têm de ser **só** de `react`, `react-dom`,
  `react-is`, `scheduler`, `react-leaflet`, `@react-leaflet/core`,
  `@types/react` e `@types/react-dom`. Uma subida de major em qualquer outro
  pacote é PARADA.
- `npm ls --all 2>&1 | grep -i "invalid\|ERESOLVE\|peer dep missing"` vem vazio.

### Passo 3: tipos e testes

- `npm run type-check`. Corrija só o que o React 19 apontou, no menor diff
  possível. Casos esperados, se aparecerem:
  - `useRef` sem valor inicial: passe `null`;
  - `ReactElement` com `props` `unknown`: tipe o elemento;
  - o tipo de `ref` em `forwardRef`.
- `cd apps/web && npx vitest run`.
- `cd apps/mobile && npx jest src/ --ci`.
- `npm run lint`.

**Verificar**: os quatro saem com 0. Mais de 20 arquivos com erro de tipo
novo é PARADA. A estimativa M deste plano supõe poucos ajustes.

### Passo 4: `metro.config.js` com o caminho resolvido pelo node

Troque `:34`:

```js
// O React que o Node resolveria a partir do app: apps/mobile/node_modules
// enquanto o mobile tiver cópia própria, ou o da raiz quando o npm deduplicar
// (plano 041: painel e app na mesma 19.1.0). Caminho fixo quebrava o bundle
// no dia em que a pasta local sumisse.
const localReact = path.dirname(require.resolve('react/package.json', { paths: [projectRoot] }))
```

Atualize o comentário de `:18-33`:

- tire a frase "A raiz do monorepo declara react@18.3.1";
- registre que, desde o 041, há um React só (19.1.0) e que o bloco ficou como
  rede de proteção;
- mantenha a receita da prova, com a data em que o passo 5 rodou.

**Verificar**: `node -e "const p=require('path');console.log(p.dirname(require.resolve('react/package.json',{paths:[p.resolve('apps/mobile')]})))"`
imprime um caminho que existe, e `require(<esse caminho>/package.json).version`
é `19.1.0`.

### Passo 5: a prova do bundle do app

```
cd apps/mobile
npx expo export --platform android --output-dir <scratchpad>/export-041
grep -a -o -F 18.3.1 <scratchpad>/export-041/_expo/static/js/android/*.hbc   # vazio
grep -a -c -F 19.1.0 <scratchpad>/export-041/_expo/static/js/android/*.hbc   # maior que 0
```

**Verificar**:

- o export termina sem erro;
- o primeiro `grep` vem **vazio**;
- o segundo conta pelo menos 1.

Se o `grep` de `19.1.0` der 0, a prova é **inconclusiva**: o bytecode pode não
carregar a string de versão. Nesse caso, repita com
`npx expo export --platform android --no-bytecode --output-dir <scratchpad>/export-041-js`
e procure nos `.js`. Se ainda for inconclusivo, é PARADA. Não siga sem a
prova.

Apague a pasta do export no fim.

### Passo 6: roteiro de telas, local e no preview da Vercel

Com o painel rodando (`npm run build:web && npm run start --workspace=apps/web`
apontando para uma API local ou de staging), abra o DevTools e, em cada tela,
confira que **o console não tem erro novo** (CSP, hidratação, "Invalid hook
call"):

| Tela | O que tem de aparecer |
|---|---|
| `/login` e entrar | login funciona; o formulário valida |
| `/gestao` (SUPERADMIN) | **gráfico de receita com barras/linhas**, não vazio |
| `/gestao/clientes` → abrir o uso de IA de um cliente | **gráfico do modal** desenhado |
| `/piloto` → um piloto | **gráfico de pedidos por dia** desenhado |
| `/inteligencia/equipe` | **mapa com marcadores**; clicar abre o popup |
| `/users` → editar | modal com o formulário (`react-hook-form`) salva |
| qualquer tela | o toast (`sonner`) aparece ao salvar |

Gráfico vazio é PARADA: confirme primeiro que o override do passo 1 pegou. Se
pegou e mesmo assim o gráfico sai vazio, reporte.

Repita o roteiro no **preview da Vercel** do PR antes do merge.

## Plano de testes

- Os testes do web e do mobile passam como estão. Este plano não cria teste
  de unidade: o risco dele é de integração, e quem cobre isso é a prova do
  passo 5 e o roteiro do passo 6.
- **Verificação final**:
  - `npm ls react react-dom --all` mostra só a 19.1.0;
  - `npm run type-check`, `npm run lint`, os testes de web e mobile e o
    `npm run build:web` passam;
  - o passo 5 está provado.

## Critérios de conclusão

- [ ] `npm ls react` mostra só `19.1.0`, e o resto `deduped`
- [ ] A prova do passo 5 está colada no PR: o `grep` de `18.3.1` vazio e o de `19.1.0` positivo
- [ ] O roteiro do passo 6 foi feito local **e** no preview da Vercel, com os três gráficos e o mapa conferidos
- [ ] Nenhum pacote fora da lista do passo 2 subiu de major
- [ ] `npm run type-check`, `npm run lint` e os testes passam; o `npm run build:web` sai com 0
- [ ] Linha do 041 atualizada em `plans/README.md`

## Condições de PARADA

- O 040 não está mesclado: `@react-email/components` ainda está no
  `apps/web/package.json`.
- `npm ls react` mostra qualquer versão além de 19.1.0.
- O lockfile sobe de major um pacote fora da lista do passo 2.
- A prova do bundle (passo 5) deu inconclusiva ou achou `18.3.1`.
- Um gráfico ou o mapa não desenha no roteiro do passo 6.
- Mais de 20 arquivos com erro de tipo novo no passo 3.

## Notas de manutenção

- **Regra daqui em diante**: `react` e `react-dom` do painel e da raiz andam
  **juntos com o do app**, sempre na versão exata. Quando o Expo SDK subir o
  React do app, suba o do painel no mesmo PR.
- **O `resolveRequest` do Metro pode sair?** Com um React só, ele não é mais
  necessário. Tirar o bloco é seguro **somente** se, na mesma mudança, a prova
  do passo 5 for repetida. Este plano não tira o bloco: o ganho é pequeno, e o
  erro, se houver, só aparece no app em campo.
- O `expo-doctor` deve parar de acusar "duplicate dependencies: react". Se
  continuar acusando, há uma segunda cópia que o `npm ls` não mostrou: rode
  `find node_modules apps/*/node_modules -path '*/react/package.json' -maxdepth 4`.
- O override do `react-is` sai quando o `recharts` for para a v3.
