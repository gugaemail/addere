# Checklist de deploy — Addere

## Pré-deploy (rodar sempre antes de qualquer build de produção)

### Código

- [ ] `npm run type-check` sem erros
- [ ] `npm test -- --watchAll=false` todos passando
- [ ] Nenhum `console.log` com dados de pedido ou PII
- [ ] `npx expo-doctor` sem regressão (2 falhas são esperadas: `metro.config` e
      `react` duplicado — as duas faces do mesmo ajuste de monorepo, ver o
      comentário em `metro.config.js`)
- [ ] `eas env:list production` mostra as cinco variáveis da tabela abaixo

### Variáveis do ambiente `production` no EAS

O que **não** entra aqui: `EXPO_PUBLIC_APP_ENV`, `EXPO_PUBLIC_API_URL` e
`EXPO_PUBLIC_APP_VERSION` já estão fixos no perfil `production` do `eas.json`,
onde ficam versionados e auditáveis.

| Variável                      | Visibilidade | Sem ela                                          |
| ----------------------------- | ------------ | ------------------------------------------------ |
| `GOOGLE_MAPS_ANDROID_API_KEY` | sensitive    | mapa cinza na Rota (Android usa PROVIDER_GOOGLE) |
| `EXPO_PUBLIC_SENTRY_DSN`      | sensitive    | nenhum erro chega no dashboard                   |
| `SENTRY_ORG`                  | plaintext    | source map não sobe                              |
| `SENTRY_PROJECT`              | plaintext    | source map não sobe                              |
| `SENTRY_AUTH_TOKEN`           | secret       | source map não sobe                              |

### Credenciais de envio (onde cada uma mora)

Nenhuma delas é arquivo no disco. Ficam no servidor do EAS, em
`expo.dev/accounts/gugaemail/projects/addere/credentials`.

| Plataforma | Credencial                  | Observação                                                                                                                                                 |
| ---------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android    | Keystore de upload          | gerenciado pelo EAS; quem assina o APK que chega no aparelho é o Play App Signing, não ele                                                                 |
| Android    | Google service account key  | `eas-submit@addere-509602.iam.gserviceaccount.com`, com acesso **só ao app Addere** e sem permissão de produção — promover é clique humano no Play Console |
| iOS        | Distribuição + provisioning | gerenciados pelo EAS; `appleId`/`appleTeamId`/`ascAppId` ficam no `eas.json`                                                                               |

O `eas.json` **não** aponta para `serviceAccountKeyPath`: com um caminho de
arquivo ali, o `eas submit` ignora a chave do servidor e falha se o arquivo não
existir. `apps/mobile/google-service-account.json` segue no `.gitignore` só como
rede de proteção para quem baixar o JSON por engano.

### Versão

O `version` do app vem de `EXPO_PUBLIC_APP_VERSION`; o `app.config.js` só guarda
o fallback. Para o build de loja o valor está no perfil `production` do
`eas.json` — é lá que se sobe a versão, não no `app.config.js`.

- [ ] `EXPO_PUBLIC_APP_VERSION` do perfil `production` (`eas.json`) na versão nova
- [ ] `versionCode` (Android) e `buildNumber` (iOS) **não** editados à mão — o
      `appVersionSource: "remote"` + `autoIncrement` deixa isso com o EAS.
      Conferir o ponto de partida com `eas build:version:get -p <plataforma>`
- [ ] Tag git criada: `git tag v1.x.x`
- [ ] CHANGELOG.md atualizado via `./scripts/release-notes.sh v1.x.x`

### Sentry

Um build de produção sem source map devolve stack de bytecode Hermes minificado:
você fica sabendo que quebrou, não onde. Por isso o perfil `production` do
`eas.json` **não** define `SENTRY_DISABLE_AUTO_UPLOAD` (development e preview
definem, porque lá o upload só gastaria cota).

- [ ] `EXPO_PUBLIC_SENTRY_DSN`, `SENTRY_ORG`, `SENTRY_PROJECT` e
      `SENTRY_AUTH_TOKEN` no ambiente `production` do EAS
- [ ] No log do build, confirmar que o passo do `sentry-cli` subiu os source maps
      — sem o token ele passa batido e o build termina verde mesmo assim
- [ ] Forçar um erro no aparelho e conferir no dashboard que a stack aponta para
      o arquivo `.tsx` certo, não para `index.android.bundle`

### Localização (E12/D10)

O GPS é lido **uma vez**, no toque em "Cheguei" da visita — `when-in-use`, nunca
em background (`isAndroidBackgroundLocationEnabled: false` em `app.config.js`).

- [ ] Texto da permissão em `app.config.js` explica _quando_ e _para quê_ — a App
      Store recusa build cujo texto seja genérico
- [ ] Negar a permissão no aparelho e confirmar que o check-in **acontece assim
      mesmo**, sem coordenada — o vendedor não pode ficar travado por causa do GPS
- [ ] `GOOGLE_MAPS_ANDROID_API_KEY` no ambiente do build **Android** — sem ela o
      mapa do plano sai em branco (o iOS usa Apple Maps e não precisa)
- [ ] Coordenadas somem depois de 90 dias (job `PURGE`) — conferir em staging
      antes do primeiro piloto real

### testIDs

Os fluxos Detox em `e2e/flows/` dependem destes identificadores. **Renomear ou
remover um deles quebra o e2e sem quebrar o type-check** — se mexer numa tela,
rode `npm run test:e2e:ios` antes de abrir o PR.

| Área         | testIDs                                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Login        | `input-email`, `input-password`, `btn-login`, `error-login`                                                                        |
| Telas        | `screen-hoje`, `screen-rota`, `screen-visita`                                                                                      |
| Plano        | `card-plano-do-dia`, `plan-item-1`, `before-enter`                                                                                 |
| Visita       | `btn-cheguei-1`, `btn-concluir-visita`, `resultado-NO_ORDER`, `resultado-RESCHEDULED`, `input-motivo`                              |
| Pedido       | `btn-novo-pedido`, `produto-lista`, `btn-tirar-1`                                                                                  |
| Fila offline | `sync-pill`, `queue-count-badge`, `queue-item-0`, `empty-queue-message`, `sync-status-offline`, `sync-status-error`, `cache-badge` |

- [ ] `npm run test:e2e:ios` verde (build antes com `npm run test:e2e:build:ios`;
      exige `expo prebuild` — ver `e2e/README.md`)

### Testes manuais obrigatórios

- [ ] Login → criar pedido online → confirmar sync
- [ ] Desligar wifi → criar pedido → ligar wifi → confirmar sync automático
- [ ] Restart do app com pedido na fila → confirmar que não perde
- [ ] Testar em dispositivo físico (não só simulador)
- [ ] **Sessão sobrevive a restart**: logar, fechar o app pelo gerenciador de
      tarefas, reabrir — tem de voltar em "Olá, <nome>", nunca no dashboard com o
      nome vazio (regressão de sessão meio-restaurada)
- [ ] Com a Inteligência ligada: Hoje → Plano do dia → "Cheguei" → registrar
      resultado, e conferir a visita na Equipe em campo do painel
- [ ] Empresa bloqueada (staging): o app mostra 'Acesso suspenso', um pedido
      criado offline fica na fila sem falhar e é enviado depois da liberação.

## Publicação OTA (`eas update`)

Um update OTA **não** passa pelo perfil de build: o `eas update` resolve a
config com o ambiente da máquina que publica, então o `env` do perfil
`production` do `eas.json` — que é quem garante a URL certa nos builds — não
vale aqui. Quem vale é o `.env` local, e o `.env` de quem desenvolve aponta para
o IP da própria rede.

Publicar OTA sem cuidado manda todo aparelho do canal para um endereço que só
existe na máquina de quem publicou, em `http://` (que o Android bloqueia por
cleartext). O app fica sem backend até o próximo update, e quem está em campo
não tem como voltar atrás sozinho.

São **três** variáveis, e esquecer a terceira é a falha mais silenciosa das
duas. `runtimeVersion` usa a política `appVersion`, e o `version` do app vem de
`EXPO_PUBLIC_APP_VERSION ?? '1.0.0'` (`app.config.js`). Sem ela, o update sai
marcado como runtime **1.0.0** e **não chega em nenhum aparelho** — o build da
loja tem o runtime da versão dele. O comando termina verde, o dashboard mostra
o update publicado, e ninguém recebe nada.

Já aconteceu: em 07/10/2026 o canal `production` ainda tinha, como update mais
recente, um de **três meses antes marcado com runtime 1.0.0**, enquanto a loja
estava na 1.1.1. Nunca chegou a ninguém.

**E as três variáveis certas não bastam se o cache do Metro estiver sujo.** O
`EXPO_PUBLIC_*` é embutido no código na hora em que o Metro transforma o
arquivo, e a transformação fica em cache. Se o último export da máquina foi com
outra env (staging, dev, outra versão), o Metro reaproveita o `env.ts` antigo e
o pacote sai com a URL velha, sem erro e sem aviso.

Já aconteceu: em 14/12/2026 o primeiro export da OTA de produção saiu com
`addere-api-staging` no pacote **Android** (o iOS, exportado pela primeira vez,
saiu certo), porque uma OTA de staging tinha sido exportada uma hora antes. Foi
pego na conferência do `.hbc` antes de publicar; publicado, todo Android em
campo ficaria falando com o banco de staging.

- [ ] Env explícita no comando, nunca confiando no `.env` do disco, com a
      versão **igual à que está publicada na loja** e o cache limpo. O caminho
      seguro é exportar, conferir o pacote e só então publicar **o pacote
      conferido** (`--skip-bundler` lê a pasta `dist`, que o Git ignora):

```bash
cd apps/mobile
export EXPO_PUBLIC_API_URL=https://api.addere.com.br
export EXPO_PUBLIC_APP_ENV=production
export EXPO_PUBLIC_APP_VERSION=1.1.1

# 1. Exporta sem cache, com a env do EAS (o DSN do Sentry). No Windows o
#    env:exec roda pelo cmd.exe: o comando entre aspas não pode ter aspas dentro
npx eas-cli@latest env:exec production "npx expo export --clear --platform all --output-dir dist --dump-sourcemap"

# 2. Confere ANTES de publicar (um resultado por plataforma)
grep -a -c -F https://api.addere.com.br dist/_expo/static/js/*/*.hbc   # 1 em cada
grep -a -c -F addere-api-staging dist/_expo/static/js/*/*.hbc          # 0
grep -a -c -F 192.168. dist/_expo/static/js/*/*.hbc                    # 0
grep -a -c -F ingest dist/_expo/static/js/*/*.hbc                      # maior que 0 (Sentry)

# 3. Publica exatamente o que foi conferido
npx eas-cli@latest update --channel production --environment production --skip-bundler --message "<o que mudou>"
```

- [ ] Se for publicar direto, sem a conferência, pelo menos com `--clear-cache`:
      `npx eas-cli@latest update --channel production --environment production --clear-cache --message "<o que mudou>"`

- [ ] `--environment production` no comando (e o `env:exec production` no
      export). É ele que traz do EAS a `EXPO_PUBLIC_SENTRY_DSN`; sem ele, o OTA
      sai sem Sentry

- [ ] Antes de publicar, conferir o que a config resolve com essa env — se sair
      `Addere Dev` ou `com.addere.app.dev`, a env não foi aplicada:

```bash
EXPO_PUBLIC_APP_ENV=production EXPO_PUBLIC_APP_VERSION=1.1.1 node -e "const c=require('./app.config.js').expo; console.log(c.name, c.version, c.ios.bundleIdentifier)"
```

- [ ] A versão da loja é a de verdade, não a do `eas.json`. Conferir com
      `npx eas-cli@latest channel:view production` (mostra o runtime do último
      update) e com a ficha da loja — na App Store dá para ler sem login em
      `https://itunes.apple.com/lookup?id=6803013404&country=BR`
- [ ] O canal bate com o do build que está na loja (`channel` do perfil no
      `eas.json`: `production` para loja, `preview` para staging). Update no
      canal errado não chega em ninguém — ou chega em quem não devia
- [ ] Mudança é só de JS/TS. Qualquer coisa que toque código nativo (plugin
      novo, permissão, `app.config.js`, versão de SDK) exige **build**, não OTA
- [ ] Depois de publicar: abrir o app num aparelho real, fechar pelo
      gerenciador de tarefas e reabrir (OTA só troca o bundle no restart), e
      confirmar que a tela chama a API certa. No Android costuma precisar de
      **dois** ciclos de fechar e abrir (14/12/2026: o iPhone pegou no
      primeiro, o Android só no segundo)

### Versões no ar (19/10/2026)

| Plataforma | Onde                                | Versão (build)              | Runtime |
| ---------- | ----------------------------------- | --------------------------- | ------- |
| iOS        | App Store                           | 1.1.1 (8)                   | 1.1.1   |
| Android    | Play, teste interno, desde 19/10    | 1.1.1 (23), primeiro com R8 | 1.1.1   |
| Android    | aparelhos que ainda não atualizaram | 1.1.0 (22)                  | 1.1.0   |

Enquanto houver aparelho Android no build 22, todo OTA sai **duas vezes**: o
comando acima, com `1.1.1`, e de novo só para o Android, com a versão do
build 22. O export de novo **sem cache** é obrigatório aqui: a versão também é
embutida no código, e o cache do export 1.1.1 recém-feito a manteria:

```bash
export EXPO_PUBLIC_APP_VERSION=1.1.0   # as outras duas continuam as de produção
npx eas-cli@latest env:exec production "npx expo export --clear --platform android --output-dir dist --dump-sourcemap"
grep -a -c -F https://api.addere.com.br dist/_expo/static/js/android/*.hbc   # 1
npx eas-cli@latest update --channel production --platform android --environment production --skip-bundler --message "Android 1.1.0: mesmo JS do OTA 1.1.1 (<o que mudou>)"
```

Isso só funciona enquanto nenhum módulo nativo novo entrar no app. Desde o
build 22, a única mudança nativa foi o `expo-build-properties` (R8), que só age
na compilação. Com módulo nativo novo, o OTA 1.1.0 quebraria o app do build 22,
e o Android passa a depender só do build novo.

**Último OTA de produção:** 14/12/2026, `main` 434d717 (fase 7 e planos 049/050).
Grupos `45eb71c0-3224-4a66-a2e1-f6df42ad599b` (1.1.1) e
`ef9471a1-b360-43cd-848f-76d581c96ac3` (1.1.0). Para voltar atrás, republicar os
anteriores: `c493bca8-71df-40e7-a017-fd1245108650` (1.1.1) e
`005c21e3-e21d-4922-8850-b991da2a0a16` (1.1.0), com
`npx eas-cli@latest update:republish --group <id>`.

### OTA de staging (canal `preview`)

O app "Addere Staging" (`com.addere.app.staging`) vem do perfil `preview`, que
não define `EXPO_PUBLIC_APP_VERSION`: o runtime dele é **1.0.0**, não o da loja.
O build Android de staging é de 24/09/2026 e aceita OTA; o de iOS (15/09) tem
versões nativas mais antigas que as de hoje e precisa de build novo antes.

```bash
cd apps/mobile
EXPO_PUBLIC_API_URL=https://addere-api-staging.onrender.com \
EXPO_PUBLIC_APP_ENV=staging \
EXPO_PUBLIC_APP_VERSION=1.0.0 \
npx eas-cli@latest update --channel preview --environment preview --platform android --clear-cache --message "<o que mudou>"
```

Depois de qualquer OTA de staging, a próxima de produção **tem** de exportar sem
cache: foi exatamente essa sequência que sujou o pacote em 14/12/2026.

De 05/10 a 19/10/2026, nenhum OTA chegou ao Android: todos saíram como 1.1.1, e
o Android estava no 1.1.0. Quando todos os aparelhos Android mostrarem 1.1.1 em
Configurações → Apps → Addere, o segundo OTA deixa de ser necessário.

## Android: R8 e avisos do Play Console

Desde 15/10/2026 o release Android sai com **R8** ligado
(`enableMinifyInReleaseBuilds` no `expo-build-properties`, em `app.config.js`).
Antes disso a ofuscação de DEX era 1% e o Play Console marcou o build 22 com
"A otimização de código DEX está abaixo do nosso limite" (piso de 25%, prazo
fev/2027), afetando visibilidade e recursos de publicação.

O R8 renomeia e remove classes, e o erro típico dele não aparece no build: é um
módulo nativo que some e só quebra quando a tela o chama. Por isso o primeiro
build com R8 — e qualquer build que traga módulo nativo novo — passa por este
roteiro num aparelho Android com o `.aab` do teste interno, antes de promover:

- [ ] Login, sessão sobrevive a restart e desbloqueio por biometria
- [ ] Mapa da Rota com pinos (Google Maps) e GPS no "Cheguei"
- [ ] Pedido offline → fila → sync (SQLite, NetInfo)
- [ ] PDF do pedido: gerar, salvar na galeria e compartilhar
- [ ] Arrastar parada na Rota (Reanimated, Gesture Handler)
- [ ] Erro forçado aparece no Sentry

O build 23 (1.1.1, 19/10/2026) é o primeiro com R8. O log dele mostra o
`minifyReleaseWithR8` e o upload dos source maps ao Sentry
(`com.addere.app@1.1.1+23`). O roteiro acima ainda não foi feito.

O mapping do R8 vai dentro do `.aab`; o Play Console desofusca os crashes
nativos sozinho. O Sentry **não** recebe esse mapping (o plugin do Sentry não
liga o Android Gradle Plugin dele), então crash **nativo** chega lá ofuscado.
Crash de JS — a maioria — não muda: continua com source map.

`shrinkResources` fica desligado de propósito: o React Native carrega imagens
por nome (`getIdentifier`) a partir do bundle JS, e o shrinker não vê essas
referências — imagem some no release.

O outro aviso do build 22, "O app usa APIs ou parâmetros descontinuados para
exibição de ponta a ponta", **não tem correção do nosso lado**. O app já é
ponta a ponta (`edgeToEdgeEnabled=true`, padrão do SDK 54), não chama
`StatusBar.setBackgroundColor` nem cor de barra de navegação, e as referências
a `setStatusBarColor`/`setNavigationBarColor` que o Play detecta estão no
código compilado do próprio React Native (`StatusBarModule`, `WindowUtil`) e do
`react-native-screens` — no Android 15+ essas chamadas não fazem nada. É
recomendação, não bloqueio; some quando as bibliotecas tirarem as referências,
numa subida de SDK. Não usar `backgroundColor` no `StatusBar` nem as opções
`statusBarBackgroundColor`/`navigationBarColor` do Stack em código novo.

## Envio para as lojas (`eas submit`)

O `eas submit` tem a **mesma** armadilha de ambiente do `eas update`: resolve o
`app.config.js` com o ambiente da máquina, e sem `EXPO_PUBLIC_APP_ENV` o config
cai no default `development` e procura credenciais do bundle errado
(`com.addere.app.dev` em vez de `com.addere.app`). Em 05/10/2026 isso passou
despercebido porque a chave do App Store Connect é de conta, não de bundle — mas
com credencial amarrada ao bundle a busca falha.

- [ ] Env explícita, como no OTA:

```bash
EXPO_PUBLIC_APP_ENV=production npx eas-cli@latest submit --platform ios --profile production --latest
```

- [ ] **Usar `eas-cli@latest`, não o instalado.** Erro da Apple é a causa mais
      provável de um envio falhar, e a versão antiga do CLI esconde a mensagem.
      Em 05/10/2026 o `eas-cli` 19.0.5 imprimia apenas
      `Something went wrong when submitting your app to Apple App Store Connect`
      em quatro tentativas seguidas; o 24.10.0, no mesmo envio, mostrou a causa:

      ```
      Apple 403 detected - Access forbidden.
      A required agreement is missing or has expired.
      ```

- [ ] Nenhum contrato pendente no App Store Connect, em **Business** (contas
      antigas: *Agreements, Tax, and Banking*). A Apple atualiza o Developer
      Program License Agreement de tempos em tempos e **bloqueia upload de
      binário** até ser reaceito — dados fiscais ou bancários incompletos travam
      igual. Só o Account Holder assina; não há como contornar pelo EAS
- [ ] Aceitou o contrato e o 403 continua? Confira **todos** os contratos da
      lista, não só o que estava em destaque: o status de cada um precisa estar
      ativo, não pendente. Contrato aceito mas com formulário fiscal ou conta
      bancária incompletos permanece pendente e segue bloqueando. A entrada em
      vigor também não é instantânea — vale esperar e reenviar antes de procurar
      outra causa
- [ ] Falhou o envio, mas o build está íntegro? **Reenvie, não rebuilde.** O
      `.ipa`/`.aab` continua no EAS e o `--latest` pega ele de novo; rebuildar só
      queima um buildNumber/versionCode à toa

## Pós-deploy

- [ ] Health check do admin respondendo 200: `GET /api/health`
- [ ] Sentry dashboard sem spike de erros novos
- [ ] Primeiro usuário piloto consegue fazer login
