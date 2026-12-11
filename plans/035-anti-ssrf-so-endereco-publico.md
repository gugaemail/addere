# Plano 035: O servidor só chama o Protheus em endereço público

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/lib/url-validator.ts apps/api/src/lib/__tests__/url-validator.test.ts apps/api/src/modules/sync/protheus.client.ts apps/api/src/modules/sync/sync.routes.ts`
> O plano 032 mexe em `sync.routes.ts` (só dois `catch` de 502). Se algum
> arquivo mudou, compare os trechos de "Estado atual" com o código vivo. Se não
> baterem, é condição de PARADA. Confirme também que
> `apps/api/src/lib/ip-class.ts` existe (vem do plano 019).

## Status

- **Prioridade**: P1
- **Esforço**: M
- **Risco**: MED. Toca todas as chamadas ao Protheus de todos os clientes; a
  pré-checagem existe para isso.
- **Depende de**: 019 (`ip-class.ts` e a seção `035` da pré-checagem)
- **Categoria**: security
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

As URLs do Protheus (`apiToken`, `apiPord`, `apiCliente`, `apiPedido` etc.)
são gravadas pelo **ADMIN do cliente**: `PATCH /companies/:id/protheus`, com
`requireCompanyScope` (`companies.routes.ts:94-98`). O servidor faz POST
nelas. É o desenho clássico de SSRF, e o `url-validator.ts` existe para
barrar endereço interno, mas tem buracos.

1. **A lista de bloqueio é feita de regex de texto.** Ficam de fora:
   - `0.0.0.0` (no Linux, vai para a própria máquina);
   - a faixa `100.64.0.0/10`;
   - IPv6 link-local;
   - **qualquer IPv6 escrito entre colchetes**, inclusive IPv4 mapeado em
     IPv6. O `URL` do Node devolve o `hostname` com os colchetes, e nenhuma
     regex (`^fd`, `^::1$`) casa com texto que começa com `[`.
2. **O DNS é consultado uma vez, só o primeiro endereço, e a falha é
   engolida.** Um nome que resolve para vários endereços passa pelo primeiro.
   Se o DNS falha, a validação deixa passar. A conexão de verdade resolve o
   nome **de novo**, e um DNS que responde diferente na segunda vez (rebinding)
   escapa.
3. **O POST do token usa o axios com os redirects padrão**
   (`protheus.client.ts:53-56` e `sync.routes.ts:127-130`). O `postJson` dos
   serviços revalida cada redirect (`protheus.client.ts:116-118`); o do token,
   não. Um 302 do endpoint de token leva o servidor a qualquer endereço.

## Estado atual

- **`apps/api/src/lib/url-validator.ts`**:
  - linhas 7-12: `BLOCKED_HOSTS` com `localhost`, `metadata.internal`,
    `169.254.169.254` e `[::1]`;
  - linhas 15-24: `PRIVATE_IP_PATTERNS`, regex sobre o texto;
  - linha 49: `const hostname = parsed.hostname.toLowerCase()`, com colchetes no IPv6;
  - linhas 57-66: resolução e falha engolida.

    ```ts
    try {
      const { address } = await dns.lookup(hostname)
      if (isBlockedAddress(address)) { throw new Error(`${field}: hostname resolve para endereço privado/reservado — "${address}"`) }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith(field + ':')) throw err
      // Falha de resolução DNS: deixa o axios lidar com o erro naturalmente
    }
    ```

- **`apps/api/src/modules/sync/protheus.client.ts`**:
  - linhas 51-58 (`getToken`): `assertSafeUrl(creds.apiToken)` e depois
    `axios.post(creds.apiToken, params, { headers })`, sem `maxRedirects` nem
    `lookup`. O axios instalado é o 1.15.0, com `follow-redirects` 1.16.0.
  - linhas 83-166 (`postJson`): `http`/`https.request` nativo, com redirect
    manual revalidado (linhas 111-120), sem `lookup` próprio.
  - linha 273 (`protheusPost`): `assertSafeUrl(url, 'url')` antes de tudo.
- **`apps/api/src/modules/sync/sync.routes.ts:106-176`** (`POST /sync/test-token`):
  `assertSafeUrl` (linha 118) e `axios.post` direto (linhas 127-130). Não
  devolve o corpo (há um comentário sobre o `access_token`), só os nomes dos campos.
- **Os outros caminhos até o Protheus passam todos por `protheusPost`:**
  - `test-products` e `test-customers` (`registerEntityTest`, linhas 180-275);
  - os `*.sync.ts`;
  - o adaptador SQL da Inteligência (`intelligence/protheus-sql/sql-api.adapter.ts:168`).

  O único `axios` fora do Protheus é o da PTAX (`billing/usd-brl.ts:42`), com
  URL fixa do Banco Central, e fica fora.
- **`apps/api/src/lib/ip-class.ts`** (plano 019): `classifyIp(ip)` devolve
  `'public' | 'private' | 'loopback' | 'link-local' | 'cgnat' | 'unspecified' | 'unique-local' | 'multicast' | 'reserved'`.
  Ele já normaliza colchetes e IPv4 mapeado em IPv6, e lança erro para
  entrada que não é IP.
- **`apps/api/src/lib/__tests__/url-validator.test.ts`**: 6 casos. O primeiro
  ("aceita URL https pública") faz **DNS de verdade** para um domínio
  público e só passa sem rede porque a falha é engolida. Com este plano, ele
  precisa de DNS simulado.
- **Comportamento de redirect que precisa ser preservado no token:** o axios
  (via `follow-redirects`) troca POST por GET em 301, 302 e 303, e mantém o
  POST em 307 e 308. É assim que os clientes funcionam hoje.

## Impacto nos clientes

- **Quem é afetado:** só empresas cujo endpoint:
  - **não tem nenhum endereço público** (todos os IPs resolvidos são
    privados, CGNAT, link-local etc.);
  - é um IP literal não público;
  - **ou não resolve no DNS.**

  Para essas, a sincronização e o envio de pedido passam a falhar com
  "`<campo>`: endereço não permitido" ou "não foi possível resolver o
  endereço". Na prática, o Render não alcança rede privada de cliente, então
  um endpoint assim **já falha hoje**. Só muda a mensagem.
- **Nome com endereço público e privado ao mesmo tempo** (DNS com vários
  registros): continua funcionando. A conexão passa a usar só os endereços
  públicos, quando antes usava o primeiro que viesse.
- **O que fica igual:**
  - os redirects do token seguem a mesma regra do axios (ver "Estado atual"),
    agora com o destino validado em cada salto;
  - o envio de pedido, a sincronização e as telas de teste do painel têm a
    mesma resposta para endpoints públicos.
- **App antigo e fila:** não envolvidos. Um pedido na fila de uma empresa com
  endpoint recusado fica PENDING, como numa queda do ERP.
- **Pré-checagem obrigatória:** `npm run impact:check -w @addere/api -- --section 035`
  (plano 019), no Shell do Render de produção. A seção imprime só o host
  (`urlHostOnly`), os IPs e a classe de cada um. **Não copie URL completa nem
  credencial para o PR.**

  O que fazer com cada `ATENÇÃO`:

  | O que a seção mostra | O que fazer |
  |---|---|
  | todos os IPs não públicos, ou `DNS falhou` | Veja no painel (log de chamadas do Protheus) se essa empresa teve chamada com sucesso nos últimos 7 dias. **Se não teve**, ela já está quebrada: avise o operador e siga. **Se teve**, é condição de PARADA. |
  | mistura de IP público e não público | Informativo: continua funcionando. Anote no PR. |
  | IP na faixa `cgnat` (`100.64/10`) | Pare e pergunte ao operador: pode ser VPN (Tailscale ou parecida) que o cliente usa de propósito. |

- **Ordem de publicação:** só a API. Publique fora do horário comercial, para
  que o primeiro auto-sync depois do deploy aconteça com alguém olhando.
- **Depois do deploy:** no painel, para **cada empresa ativa**, rode "Testar
  token" (`POST /sync/test-token`) **ou** espere o próximo auto-sync e confira o
  log de chamadas do Protheus. Qualquer falha nova com "endereço não
  permitido" → reverta e reporte.
- **Como reverter:** `git revert` e deploy. Sem migration e sem estado novo. O
  cache de token em memória se refaz sozinho.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Tipos | `npm run type-check` | exit 0 |
| Lint | `npm run lint` | exit 0 |
| Testes do plano | `cd apps/api && npx vitest run src/lib src/modules/sync src/modules/intelligence/protheus-sql` | todos passam, **sem rede** |
| Todos (API) | `cd apps/api && npx vitest run` | todos passam |
| Build | `npm run build:api` | exit 0 |

## Escopo

**Dentro do escopo:**
- `apps/api/src/lib/url-validator.ts`: reescrever sobre `classifyIp` e exportar `safeLookup`
- `apps/api/src/lib/__tests__/url-validator.test.ts`
- `apps/api/src/modules/sync/protheus.client.ts`: `getToken`, `postJson` (só o `lookup`) e um helper novo do POST do token
- `apps/api/src/modules/sync/sync.routes.ts`: só o `axios.post` do `test-token`
- `apps/api/src/modules/sync/__tests__/protheus-token.test.ts` (criar)

**Fora do escopo** (NÃO toque):
- `apps/api/src/lib/ip-class.ts`: é do plano 019. Se faltar uma faixa,
  corrija lá, com teste, e anote no PR.
- O corpo devolvido pelo `test-products`/`test-customers`. Depois deste plano,
  ele só pode vir de endereço público, que é o Protheus configurado pelo
  próprio ADMIN.
- `billing/usd-brl.ts`: URL fixa do Banco Central.
- As mensagens de erro na tela do vendedor: é o plano 032.
- Restringir quem grava as URLs. O ADMIN configurar o próprio Protheus é
  requisito do produto.

## Fluxo de git

- Branch: `advisor/035-anti-ssrf-so-endereco-publico`, a partir de `origin/staging`.
- Commits em português, ex.: `fix(sync): validação de endereço do Protheus por faixa de IP e conexão presa ao IP validado`.
- PR direto para `staging`. NÃO faça push nem abra PR sem o operador mandar.

## Passos

### Passo 1: o validador por faixa de IP, sem engolir o DNS

Reescreva `url-validator.ts` sobre `classifyIp`.

1. **Host:** `const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')`.
2. **Nomes bloqueados:**
   - `localhost`;
   - qualquer nome terminado em `.localhost`;
   - `metadata.internal` e `metadata.google.internal`.

   Mensagem: `` `${field}: endereço não permitido` ``.
3. **Host que é IP literal** (`net.isIP(host) !== 0`): se
   `classifyIp(host) !== 'public'`, a mesma mensagem.
4. **Host que é nome:**
   - resolva com `dns.lookup(host, { all: true })`;
   - **se o DNS falhar**, lance `` `${field}: não foi possível resolver o endereço` ``;
   - **se nenhum endereço for `public`**, lance
     `` `${field}: hostname resolve para endereço privado/reservado` ``;
   - se houver ao menos um `public`, passe. A conexão vai usar só esses (passo 2).
5. **Não ponha o endereço nem o IP no texto do erro.** O log de chamadas já
   tem o `endpointKey`, e o plano 032 tira endereços da tela.
6. **Mantenha os prefixos de mensagem** (`endereço não permitido`,
   `protocolo não permitido`, `URL inválida`): os testes atuais e a tela de
   teste do painel dependem deles.

Exporte também `safeLookup`, no formato de `lookup` do `net`/`http` e do axios:

```ts
// Resolve e entrega só endereços públicos: a conexão fica presa ao que foi
// validado (sem rebinding entre a validação e o connect) — plano 035
export function safeLookup(
  hostname: string,
  options: dns.LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void
): void
```

- Chame `dns.lookup(hostname, { ...options, all: true })` (a versão com
  callback, de `node:dns`), filtre os endereços com `classifyIp === 'public'`
  e, se sobrar nenhum, chame `callback` com erro (`code: 'EADDRNOTALLOWED'`).
- Se `options.all` veio `true`, devolva a lista filtrada. Senão, devolva o
  primeiro (`address`, `family`). O Node 20+ com `autoSelectFamily` chama com
  `all: true`, e os dois formatos precisam funcionar.

**Verificar**: `cd apps/api && npx vitest run src/lib/__tests__/url-validator.test.ts`
→ passa, com `vi.mock('node:dns')` (ou `'dns'`, o mesmo módulo que o arquivo
importa) e **sem rede**. Casos novos:
- `0.0.0.0`, `100.64.0.1`, IPv6 ULA entre colchetes, IPv6 link-local entre
  colchetes e o loopback escrito como IPv4 mapeado em IPv6 entre colchetes →
  "endereço não permitido";
- nome que resolve só para privados → "resolve para endereço privado";
- nome que resolve para um público e um privado → passa;
- DNS que falha → "não foi possível resolver";
- `safeLookup` com `all: true` e com `all: false` → só públicos; nome só com
  privados → erro.

O caso atual "aceita URL https pública" passa a usar o DNS simulado.

### Passo 2: a conexão usa o endereço validado

- **`postJson`** (`protheus.client.ts`, chamada a `client.request`, linhas
  101-108): acrescente `lookup: safeLookup` às opções. Com isso, o connect de
  cada salto (inclusive redirects) só vai a endereço público. **IP literal não
  passa pelo `lookup`** no Node; para ele vale a checagem estática do
  `assertSafeUrl`, que o `protheusPost` (linha 273) e o redirect (linha 118)
  já chamam.

**Verificar**: `cd apps/api && npx vitest run src/modules/sync` → passa.

### Passo 3: o POST do token com redirect validado

Crie em `protheus.client.ts` e exporte:

```ts
/**
 * POST form-urlencoded do token, com a MESMA regra de redirect do axios
 * (301/302/303 → GET sem corpo; 307/308 → repete o POST) e cada destino
 * revalidado — o axios seguia o redirect sem passar pelo anti-SSRF (plano 035).
 */
export async function postProtheusToken(
  url: string,
  params: URLSearchParams,
  timeoutMs: number
): Promise<AxiosResponse>
```

- Laço de até 5 saltos. Cada um faz:
  1. `await assertSafeUrl(atual, saltos === 0 ? 'apiToken' : 'redirect')`;
  2. `axios.request({ url: atual, method, data, headers, timeout: timeoutMs, maxRedirects: 0, lookup: safeLookup, validateStatus: (s) => s >= 200 && s < 300 || (s >= 300 && s < 400) })`.
- **Em 3xx**, calcule o próximo com `new URL(location, atual).href`.
  - **Sem `Location`:** lance `Error('Redirect sem Location')`.
  - **301, 302 e 303:** passam a `GET`, sem `data` e sem `Content-Type`.
  - **307 e 308:** mantêm o método e o corpo.
- **Passou de 5 saltos:** lance `Error('Muitos redirects no token')`.
- **Em 2xx**, devolva a resposta.
- **Erros ≥ 400:** o axios já rejeita com `response`, e o `enrichError` e os
  catches atuais continuam funcionando.

Use o helper em dois lugares:

- **`getToken`** (linhas 51-58): troque `assertSafeUrl` + `axios.post` por
  `postProtheusToken(creds.apiToken, params, 15000)`. Mantenha o `withTimeout`
  em volta.
- **`sync.routes.ts:118-130`** (`test-token`): o mesmo. O resto da rota
  (`tokenRes.status`, `tokenRes.data`) não muda.

Testes em `sync/__tests__/protheus-token.test.ts`, com `vi.mock('axios')` e o
DNS simulado:
- 200 direto → devolve a resposta e chama o axios uma vez, com
  `maxRedirects: 0` e `lookup`;
- 302 para um host público → segunda chamada com `method: 'GET'` e sem `data`;
- 307 → segunda chamada com POST e o mesmo corpo;
- 302 para IP privado literal → rejeita com "endereço não permitido", e o
  axios foi chamado **uma vez só**;
- 6 redirects seguidos → "Muitos redirects".

**Verificar**: `cd apps/api && npx vitest run src/modules/sync` → passa.
`grep -n "axios.post(" apps/api/src/modules/sync` → nada.

### Passo 4: tudo junto

**Verificar**:
- `cd apps/api && npx vitest run` → todos passam, sem rede (rode com o Wi-Fi
  desligado, ou confira que nenhum teste novo depende de DNS real);
- `npm run type-check`, `npm run lint` e `npm run build:api` → exit 0.

## Plano de testes

Os casos estão nos passos 1 e 3. Os que provam o objetivo do plano são:
- **IPv6 entre colchetes e IPv4 mapeado** (passo 1): eram o buraco principal;
- **redirect do token para IP privado** (passo 3): o axios só é chamado uma vez;
- **DNS que falha** (passo 1): passa a recusar.

Use o padrão de `src/lib/__tests__/url-validator.test.ts` e de
`src/modules/sync/__tests__/protheus-client.test.ts`.

## Critérios de conclusão

- [ ] `npm run type-check`, `npm run lint` e `npm run build:api` saem com 0
- [ ] `cd apps/api && npx vitest run` passa, sem depender de rede
- [ ] `grep -n "PRIVATE_IP_PATTERNS\|BLOCKED_HOSTS" apps/api/src/lib/url-validator.ts` → nada (as faixas vêm do `classifyIp`)
- [ ] `grep -rn "axios.post(" apps/api/src/modules/sync` → nada
- [ ] A saída da seção `035` do `impact:check` (só hosts e classes) foi colada no PR, com a decisão para cada `ATENÇÃO`
- [ ] Depois do deploy, o teste de token ou o auto-sync de cada empresa ativa foi conferido e registrado no PR
- [ ] Linha do 035 atualizada em `plans/README.md`

## Condições de PARADA

- **`apps/api/src/lib/ip-class.ts` não existe** (o plano 019 não foi
  executado). Não recrie o classificador aqui.
- **A seção `035` mostra uma empresa sem nenhum IP público (ou com `DNS
  falhou`) que teve chamada ao Protheus com sucesso nos últimos 7 dias.** Algo
  na rede do Render alcança esse endereço, e este plano cortaria um cliente
  que funciona. Não publique; reporte o host (só o host) ao operador.
- **Há IP na faixa `cgnat`.** Pergunte antes: pode ser VPN usada de propósito.
- **O `lookup` do axios 1.15 não é chamado nos testes** (o axios ignora a
  opção). Não troque por `httpAgent`/`httpsAgent` com `lookup` sem anotar no
  PR, e confira que o teste prova que o `lookup` roda.
- **Um teste existente de `sync` ou de `protheus-sql` passa a precisar de
  rede.** Simule o DNS; não desligue a validação no teste.
- **Depois do deploy, aparece falha nova "endereço não permitido"** em empresa
  que funcionava: reverta e reporte.

## Notas de manutenção

- **Regra:** toda chamada a URL gravada por cliente passa por `protheusPost`
  ou `postProtheusToken`, nunca por `axios`/`fetch` direto. Ao revisar PR em
  `modules/sync` ou `protheus-sql`, procure `axios.` e `fetch(`.
- O `classifyIp` (plano 019) é a fonte única de "este IP é interno?". Faixa
  nova (por exemplo, a rede privada de outro provedor) entra lá, com teste, e
  vale para a pré-checagem e para o validador ao mesmo tempo.
- Se um dia um cliente precisar de Protheus só em rede privada, a saída é um
  túnel com endereço público (ou IP fixo de saída do Render liberado no
  firewall do cliente), não uma exceção no validador.
