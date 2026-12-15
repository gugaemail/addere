# Planos de implementação

Gerados pela skill improve:

- em 2026-10-06, contra o commit `6a440c8`: planos 001 a 018, nas fases 1 a 6;
- em 2026-12-11, contra `38ad87e` (`origin/staging`): planos 019 a 048, na
  **Fase 7**. A fase 7 vem logo depois da fase 6, mais abaixo.

Tema comum: fechar o ciclo entre **o que o motor mandou fazer** e **o que
aconteceu de verdade**. Hoje o Addere planeja bem e mede mal — o dado da
execução é coletado inteiro e lido quase nunca.

Execute na ordem abaixo, salvo quando as dependências disserem outra coisa.
Cada executor: leia o plano inteiro antes de começar, respeite as condições de
PARADA e atualize a sua linha ao terminar.

## Ordem de execução e status

**Decisão de entrega (06/10/2026): um build só, no fim.** Nada de publicar o app
a cada plano. Os três primeiros não encostam em `apps/mobile`; os quatro últimos
encostam, e o build sai **uma vez**, depois do 004. Deploy de API e de painel
continua acontecendo plano a plano — esses são baratos e independentes.

### Fase 1 — sem build: só API e painel — **MERGEADA NA `main` em 07/10/2026**

| Plano | Título | Prioridade | Esforço | Toca o app? | Depende de | Status |
|-------|--------|------------|---------|-------------|------------|--------|
| 007 | Unificar os dois mecanismos de escopo de equipe | P1 | M | não | — | **DONE** |
| 001 | Dar tela às métricas de conversão que já existem na API | P1 | S | não | — | **DONE** |
| 002 | Fazer o `noOrderReason` sair do banco e virar informação | P1 | M | não | — | **DONE** |

### Fase 2 — CONCLUÍDA e **no ar** desde 07/10/2026

| Plano | Título | Prioridade | Esforço | O que muda no app | Depende de | Status |
|-------|--------|------------|---------|-------------------|------------|--------|
| 006 | Fazer o pedido valer como check-in | P1 | M | comportamento, nenhuma tela | — | **DONE** |
| 005 | Dar ao gerente a carteira da equipe com os sinais da Inteligência | P1 | M | **tela nova** + bloco na home do gerente | — | **DONE** |
| 003 | Devolver ao vendedor o histórico do próprio trabalho (e ao gerente, o da equipe) | P2 | L | **tela nova** em Rota | — | **DONE** |
| 004 | Medir a conversão em reais, não só em "comprou ou não" | P2 | L | nenhuma (passo 1 já feito pelo 006) | 001, 006 | **DONE** |
| 008 | Conter a rolagem lateral e o corte silencioso no painel | P2 | S | não | — | **DONE** |

**Nenhum executor publica build.** Ao terminar um plano da fase 2, pare no
código: o build é um passo de operação, manual, depois que os quatro estiverem
na branch.

A numeração é de criação; a ordem acima é de execução. O **007 vem primeiro**
porque é refactor de visibilidade — feito antes, os planos 002, 003 e 005 já
nascem usando um resolvedor só; feito depois, ele tem que migrar o código deles
junto. O **006 abre a fase 2** porque conserta a origem do dado que o 004 lê, e
é o único plano com migration.

### Fase 3 — sync incremental (planejada em 08/10/2026)

| Plano | Título | Prioridade | Esforço | Toca o app? | Depende de | Status |
|-------|--------|------------|---------|-------------|------------|--------|
| 009 | Sincronizar só o que mudou no Protheus (`S_T_A_M_P_`) | P1 | L | não | — (pré-requisito de ambiente conferido no piloto) | **DONE** |
| 010 | Cliente bloqueado aparece como Bloqueado e não recebe pedido | P1 | M | **sim** (seletor de cliente e selo) | — (combina com o 009) | **DONE** |

O passo 1 do 009 corrige sozinho um bug ativo — bloqueio por título vencido
nunca dispara com a consulta de referência da SE1 — e pode ir ao ar antes do
resto.

**Regras confirmadas em 08/10/2026** (valem para os dois planos): bloqueado =
`A1_MSBLQL='1'` — aparece, mas não recebe pedido; excluído = `D_E_L_E_T_='*'` —
vira `active=false` no Addere, registro preservado, como no Protheus.

**009 — DONE em 08/10/2026**, em duas entregas. Passo 1 (atraso calculado do
vencimento) mergeado na `staging` pelo PR #197. Passos 2–7 na branch
`feat/sync-incremental`: código (`b3c9282`) e migration (`e91f174`) em commits
separados. **Ainda não mergeado.**
Dois desvios do plano, os dois descobertos na execução:
- **Placeholder `{{INCREMENTAL}}` (0/1), além do `{{DESDE}}`.** Com uma consulta
  só, a carga completa de títulos (`{{DESDE}}` = 1900) traria o histórico
  inteiro, inclusive os já pagos. `{{INCREMENTAL}} = 0` faz a mesma consulta
  devolver a foto do que está em aberto — e é o que a prévia e a reconciliação
  usam, então a reconciliação compara exatamente o saldo em aberto de hoje.
- **`{{DESDE}}` em ISO com "T"** (`2026-10-08T11:33:19.920`). Com
  `'AAAA-MM-DD hh:mm:ss'`, um SQL Server em português (DATEFORMAT dmy) lê
  ano-dia-mês.
Verificação: 638 testes da API (21 novos), duas mutações deliberadas pegas
pelos testes; migration validada num banco local descartável (as migrations do
zero reproduzem o schema sem diferença; sem a nova, a tabela aparece).
**Atenção ao publicar:** a consulta só vira incremental quando a versão
publicada usa `{{DESDE}}` — basta publicar a referência incremental. A primeira
execução depois disso é completa e cria o cursor. Confirmar com o DBA do
cliente índice em `S_T_A_M_P_` na SE1 e na SD2.

**010 — DONE em 08/10/2026**, branch `fix/cliente-bloqueado-visivel`, 5
commits. **Ainda não mergeado.** Executado por agente, revisado: diff lido,
regras da marca conferidas (StatusPill reaproveitado, nenhuma cor fixa).
Um acréscimo aceito: se o cliente for bloqueado depois de o plano do dia ser
gerado, o item ainda tem "Cheguei" e o atalho visita → pedido pularia o
seletor — agora o app avisa na hora em vez de falhar no envio (422).
Mudança de comportamento a saber: `createOrder` não validava o cliente; agora
cliente de outra empresa ou excluído dá 404.
**009 + 010 juntos:** as duas branches se fundem sem conflito; o resultado
combinado passou em tipos, lint, 651 testes da API, 166 do web e 185 do mobile.
Ordem de merge indiferente. O 010 toca o app: entra no próximo OTA, sem build.

### Fase 4 — atendimento à distância (planejada em 08/10/2026)

| Plano | Título | Prioridade | Esforço | Toca o app? | Depende de | Status |
|-------|--------|------------|---------|-------------|------------|--------|
| 011 | Atendimento à distância — registrar contato por telefone ou WhatsApp | P2 | M | **sim**, só JS (OTA, sem build) | — | **DONE** |

**Decisão de produto (08/10/2026):** o cliente distante **continua no plano de
visitas** e o raio de distância do ranking **não** será mudado agora — só se
acrescenta a opção de registrar o atendimento como feito à distância. Tem
migration (valor de enum + coluna), gerada por último.

**011 — DONE em 08/10/2026**, branch `feat/atendimento-a-distancia`: API e
histórico (`3e36f8a`), app (`ce21408`) e migration em commit separado.
Verificação: tipos, lint, 683 testes da API (7 novos), 171 do web (3 novos),
196 do mobile (9 novos); os testes do plano 006 passaram sem alteração;
mutação deliberada na regra de prioridade derrubou 7 testes. Migration com
exatamente as três instruções previstas, validada num banco local descartável
(as migrations do zero reproduzem o schema; sem a nova, a diferença aparece).
Desvio pequeno: a linha da visita do painel saiu da página para
`apps/web/src/lib/visit-history.ts`, como o passo 4 previa para poder testar.
"À distância" e "Cheguei" ficam num grupo, para descerem juntos na quebra de
linha — não conferido em aparelho de 375 pt. **Ordem de publicação
obrigatória:** API (com a migration) no ar **antes** do OTA. App novo mandando
`REMOTE` para API antiga leva 400, e a fila trata 4xx como rejeição permanente
(`isPermanentRejection` em `syncEngine.ts`) — o atendimento se perde, não
fica esperando.

Valores de status: TODO | IN PROGRESS | DONE | BLOCKED (com o motivo em uma linha) | REJECTED (com a justificativa em uma linha)

**Fase 1 fechada e em produção.** Os três planos foram revisados, aprovados e
mergeados até a `main` (`b7be724`) pelos PRs #169 (007), #170 (001) e #173 (002).

**Incidente registrado, para não repetir:** o 002 foi aberto primeiro como PR
empilhado (#171), com base na branch do 007 em vez de `staging`, para o diff da
revisão não repetir o código do 007. O GitHub só reaponta um PR empilhado quando
a branch base é **apagada** no merge — ela não foi, então o #171 mergeou o 002
para dentro de uma branch já integrada, e o código ficou fora de `staging` e de
`main`. Foi detectado na conferência pós-merge (o arquivo `no-order.ts` não
existia na `main`) e corrigido pelo #173, apontando direto para `staging`.
**Lição: nesta base de código, PR vai direto para `staging`.** Diff sobreposto
custa alguns minutos de revisão; PR empilhado que depende de um passo manual
custa um deploy incompleto.

**Planos da fase 2 atualizados em 07/10/2026** para o estado pós-fase-1: nova
base (`b7be724`) na checagem de deriva, e os trechos de "Estado atual" que
citavam `sellerScopeWhere`/`TeamScope`/`resolveTeamScope`/`resolveDataScope`
foram trocados pelo resolvedor único (`resolveViewerScope`, `sellerWhere` em
`users/data-scope.ts`), com os números de linha reconferidos no código vivo.
Sem isso, a checagem de deriva dispararia e um executor pararia no início —
corretamente.

Os worktrees de revisão (`../addere-wt-001`, `../addere-wt-002`,
`../addere-wt-007`) continuam no disco. Tudo que há neles já está na `main`;
podem ser removidos com `git worktree remove`.

**Fase 2 publicada em 07/10/2026 por OTA** (`eas update`), canal `production`,
runtime **1.1.1**, Android e iOS, a partir do commit `55929e765206` —
update group `af95cb65-f129-4e0d-852e-ab58f399115d`. Nenhum build de loja foi
necessário: as quatro entregas da fase 2 são só JavaScript, nenhuma toca config
nativa, plugin ou permissão.

**Armadilha encontrada na publicação, agora documentada em
`apps/mobile/docs/DEPLOY_CHECKLIST.md`:** o comando de OTA precisa de **três**
variáveis de ambiente, não duas. Além da URL da API e do `APP_ENV`, o
`EXPO_PUBLIC_APP_VERSION` decide o `runtimeVersion` (política `appVersion`), e
sem ele o update sai como runtime `1.0.0` e **não chega em nenhum aparelho** —
termina verde, aparece no dashboard, e ninguém recebe. O canal `production`
tinha, como update mais recente, exatamente isso: um de três meses antes
marcado com runtime 1.0.0, enquanto a loja estava na 1.1.1.

**008 — DONE em 07/10/2026**, branch `fix/responsividade-do-painel`, 3 commits,
5 arquivos. **Ainda não mergeado.** Aprovado sem rodada de revisão.
Origem: um print do painel no celular com o título cortado. A suspeita era
layout estourando a largura; **não era**. A 393px no emulador a `/users` não
vaza — é **scroll chaining do WebKit**, o gesto escapando da tabela para o
`<main>` quando ela chega ao fim. Corrigido com `overscroll-x-contain`, não
com mudança de largura.
A varredura das 14 telas achou mais dois, de naturezas diferentes: o
`OrderDetail` cortava colunas em silêncio dentro de um `overflow-hidden` (único
caso de dado invisível), e quatro modais punham campos de formulário em três
colunas a 390px.
Verificação: type-check, lint e `build:web` exit 0; 4 ocorrências de
`overscroll-x-contain`; os 8 `grid-cols-2` do `EntityModals` intocados; o
`<main>` do layout com diff vazio. No passo 2, confirmei por leitura do diff
que o rodapé do Protheus ficou **fora** da área de rolagem — era o erro que
compila sem reclamar.
Um desvio do executor, bem julgado: o comentário que ele ia pôr no `Table.tsx`
repetia o literal da classe e inflaria o grep de verificação que eu mesmo
escrevi. Ele reescreveu descrevendo o comportamento sem citar o token.

**004 — DONE em 07/10/2026**, branch `advisor/004-conversao-em-reais`, 4 commits,
7 arquivos, 809 linhas. **Ainda não mergeado.** Aprovado sem rodada de revisão.
O passo 1 foi corretamente **pulado**: o 006 já fazia o app gravar `Visit.orderId`,
então este plano não tocou `apps/mobile` — é o único da fase 2 que não mexe no app.
Verificação: type-check e lint exit 0, 612 testes da API, `build:web` exit 0;
`schema.prisma`, `engine/`, `intelligence/app/` e `apps/mobile/` com diff vazio.
As duas frases obrigatórias estão literalmente na tela: a nota de que o valor
esperado é ticket médio × probabilidade (e por isso não há comparação por
cliente) e o rodapé que declara quantos pedidos foram conciliados por data.
`CANCELLED` vira `orderTotal: null` nos dois caminhos de conciliação.
O executor acrescentou uma camada de teste que o plano não pedia — testes de
rota além dos de função pura —, com o argumento certo: a tradução de
`CANCELLED` e a conciliação por data acontecem no serviço, não no cálculo puro,
então testar só o puro não provaria que as regras funcionam.
**Nota de ambiente:** `npm run build:web` exige `apps/web/.env.local` (copiado do
`.env.local.example`); sem ele o build falha em `/inteligencia/saude` com
"NEXT_PUBLIC_API_URL não está definida". O arquivo é ignorado pelo git.

**003 — DONE em 07/10/2026**, branch `advisor/003-historico-de-visitas` (base: a
branch do 005), 15 arquivos, 5 commits. **Ainda não mergeado.** Uma rodada de
revisão, por **falha do plano, não do executor**: o 003 não tinha sido
atualizado para a regra do mês civil quando ela foi fixada, e saiu com pílulas
de 7/30/90 dias. Como a tela mostra conversão — apuração, não só log —, ela
precisa reconciliar com a tela de Resultado e com a meta mensal. Corrigido para
`Este mês`/`Mês passado`, com o último dia vindo do calendário e teste para
fevereiro bissexto e virada de ano. **Duas opções, não três, por cálculo:** três
meses civis podem dar 92 dias (jul+ago+set) e bateriam no `MAX_WINDOW_DAYS = 90`
da própria API. O plano 003 foi corrigido junto, para o erro não sobreviver no
registro.
Verificação: type-check e lint exit 0, 602 testes da API, 177 do mobile,
`build:web` exit 0; `require-vendor-code.ts`, `(app)/_layout.tsx` e
`schema.prisma` intocados; a rota do vendedor confirmadamente sem parâmetro
`vendorCode` de query; nenhum resolvedor de escopo novo.
Dois acertos do executor além do plano: acrescentou `source` ao DTO porque
`durationMin: null` é ambíguo entre "nasceu do pedido" e "ainda não concluiu" —
lacuna real do meu esboço; e trocou o "[ carregar mais ]" por seletor de
período, já que a API não tem paginação, em vez de inventar um parâmetro.

**005 — DONE em 07/10/2026**, branch `advisor/005-carteira-da-equipe` (base: a
branch do 006), 14 arquivos, 834 linhas. **Ainda não mergeado.** Aprovado sem
rodada de revisão. Verificação: type-check e lint exit 0, 590 testes da API, 159
do mobile, `build:web` exit 0; `require-vendor-code.ts`, `schema.prisma`,
`users/data-scope.ts` e `intelligence/app/` com diff vazio; nenhum resolvedor de
escopo novo foi criado.
Quatro desvios documentados e aceitos. O mais valioso: o executor percebeu que
`/intel/manager/home` é fixo na equipe direta de quem chama (decisão correta,
vinda do 007) e que reaproveitá-la no painel devolveria carteira **vazia** para
ADMIN/SUPERADMIN. Resolveu usando a rota da lista, que passa por `scopeFor`, sem
tocar a `/home` — evitou um card quebrado em produção. Os outros três:
`(app)/_layout.tsx` ganhou `href: null` para a pasta `equipe` não virar uma sexta
aba (o plano proíbe a sexta aba, então a mudança serve à intenção dele); o teste
de posse entrou no `manager-routes.test.ts` existente, onde o fixture
`manager-b` já existia; e `byStatus` mostra as seis chaves de `CustomerStatus`,
não as cinco do esboço, porque nenhum status pode sumir da tela.
O teste de 403 vai além do pedido: prova também que o corte acontece **antes de
qualquer consulta de cliente**.

**006 — DONE em 07/10/2026**, branch `advisor/006-pedido-vale-check-in`, 6
commits, 6 arquivos, 439 linhas. **Ainda não mergeado.** Duas rodadas de revisão:
(1) a deduplicação fazia o PATCH posterior do check-in explícito cair em 404,
perdendo resultado, duração e observação da visita — corrigido com adoção
direcional do `clientId` (ORDER→CHECKIN adota; o inverso nunca, porque a visita
explícita pode ter PATCH pendente); (2) o ramo de dedup descartava o
`planItemId` que chegava, fazendo a aderência contar visita planejada como fora
do plano. Verificação do revisor: nenhum `.env` no worktree e nenhum comando de
banco em commit nenhum (a migration foi escrita à mão), type-check e lint exit 0,
580 testes da API e 159 do mobile passando, `engine/` e `orders/` com diff vazio.
O executor melhorou o plano num ponto: usou `body.result ?? sameDay.result` em
vez do literal do texto, evitando que um check-in posterior zerasse um
`result: ORDER` já gravado.

**002 — DONE em 07/10/2026**, branch `advisor/002-motivos-de-nao-venda`
(worktree `../addere-wt-002`), 5 commits, 8 arquivos, 451 linhas. **Mergeado na
`main` pelo PR #173** (o #171 não contou — ver o incidente acima).
Revisão: critérios re-rodados — type-check e lint exit 0, 571 testes passando,
`build:web` exit 0, `apps/mobile` e `schema.prisma` com diff vazio. Os três
requisitos inegociáveis foram auditados um a um: normalização burra (com teste
provando que pontuação interna sobrevive e só a final cai), aviso de motivos
únicos incondicional quando `singletons > 0` com a frase "As barras não são
100% dos casos", e `noOrderReason` incluído no expurgo com o mesmo
`retentionCutoff` de `notes`. A rota usa `sellerWhere` do resolvedor unificado
do 007 — nenhum resolvedor novo foi criado.
Desvio aceito: o esboço previa um link "ver todas as N" para os motivos únicos,
que não foi implementado porque não existe endpoint de paginação no escopo. O
executor preferiu não prometer funcionalidade inexistente — decisão correta.

**007 — DONE em 07/10/2026**, branch `advisor/007-unificar-escopo-de-equipe`
(worktree `../addere-wt-007`), 6 commits, 10 arquivos. **Mergeado na `main` pelo PR #169.**

Histórico, porque ele importa: a primeira execução **parou no passo 4**, numa
condição de PARADA legítima — um teste pré-existente de `manager/__tests__/`
falhou e o executor não o ajustou. A causa era **defeito do plano**: a forma
alvo mandava o resolvedor pré-carregar a equipe inteira, o que adicionava uma
consulta redundante em todo request de `/intel/manager/*` e deslocava o
`mock.calls[0]` que o teste inspeciona. O plano foi corrigido (seção "Correção
de 07/10/2026"): `ViewerScope` passou a carregar só a decisão, e a equipe é
lida sob demanda por `customerWhere`/`orderOwnerIds`. A retomada fechou tudo.

Revisão: critérios re-rodados pelo revisor — `type-check` e `lint` exit 0, 564
testes passando, um resolvedor só (as ocorrências restantes de
`resolveTeamScope` são comentários históricos), e diffs vazios em
`schema.prisma`, `apps/web` e `apps/mobile`. **Nenhuma asserção de teste
pré-existente foi alterada** — a única mudança em `manager/__tests__/` é a
remoção do describe da função deletada, com comentário apontando onde o
comportamento passou a ser testado. O teste novo inclui
`expect(prismaMock.user.findMany).not.toHaveBeenCalled()`, trava de regressão
contra justamente o erro que causou a parada.

Fora do plano original, autorizado na correção: `orders.service.ts` entrou no
escopo para `ownerWhere(null)` devolver `{}` — escopo de empresa passa a não
filtrar dono, em vez de enumerar usuários ativos (que excluiria pedidos de quem
foi desativado).

**001 — DONE em 07/10/2026**, na branch `advisor/001-tela-resultado-inteligencia`
(worktree `../addere-wt-001`), 4 commits, 397 linhas em 4 arquivos. Revisão:
critérios re-rodados pelo revisor, escopo limpo, testes de calendário auditados.
Uma rodada de revisão foi necessária — a faixa de lift negativo não mostrava a
magnitude, só a positiva; corrigido em `0747394`. **Mergeado na `main` pelo PR #170.**
Desvio aceito e registrado: o selo de frescor do esboço foi omitido porque
`PilotMetricsResponse` não tem campo de `lastSyncAt` — se um dia a tela precisar
dele, é mudança de API, não de front.

### Fase 5 — blindagem do agente (planejada em 14/10/2026)

| Plano | Título | Prioridade | Esforço | Toca o app? | Depende de | Status |
|-------|--------|------------|---------|-------------|------------|--------|
| 012 | Blindar o agente contra os erros que ele já pode cometer hoje | P1 | L | **sim**, só JS (OTA) — tela de mensagem | — | **DONE** |

Levantamento de 17 modos de falha do agente (texto errado chegando ao usuário,
queda silenciosa para só-motor, eval que aprova sem testar). Quatro ondas, um
PR cada; **a onda 1 primeiro** — o cache devolve texto escrito para outros
fatos e reidrata pseudônimos com o mapa da requisição atual, o que pode pôr o
número de um cliente no nome de outro e mostrar a um gerente a análise de
perdas de outra equipe. A onda 2 tem migration (`intel_llm_calls`).

**012 — DONE em 14/10/2026**, branch `feat/012-blindar-agente` (a partir da
`staging`), um commit por onda + a migration em commit separado. **Ainda não
mergeado.** Desvios do plano, todos registrados aqui:

- **PARADA do passo 2 disparou, e era pior que o previsto:** em qualquer erro
  da API, a tela de mensagem montava o molde local — que é de venda. Um 422
  sozinho não protegia nada. Com a recusa (422 `CUSTOMER_BLOCKED`) aprovada, o
  app foi ajustado junto: aviso "Cliente bloqueado" no lugar dos moldes, tanto
  pelo 422 quanto offline (`canMessageFor`: MSBLQL ou status BLOCKED do plano).
  Só JavaScript — sai por OTA, sem build.
- **Corpus do self-check com textos escritos à mão**, não tirados do
  `intel_llm_cache` de staging (o banco não é acessível daqui). Ao aparecer um
  texto real que escapou ou caiu sem motivo, ele entra no corpus.
- **As expectativas do eval rodam como `validate`** do `generateWithGuardrails`:
  expectativa não cumprida regenera, como o self-check — por isso conta contra
  a taxa de aprovação de primeira.
- Achados durante a execução e corrigidos junto: o `\b` do JavaScript não
  fecha palavra depois de letra acentuada ("promoções" escapava da regra do
  bloqueado); número por extenso pegaria nome de cidade ("Sete Lagoas"); a
  descrição de produto com gramatura ("Café 500g") derrubava texto bom por
  número fora dos fatos.

Verificação: type-check e lint exit 0; testes da API, do web e do mobile
verdes; migration validada em banco limpo (deploy + diff vazio). **Antes do
deploy da API**, rodar `intel:freeze-eval` de novo (os casos antigos não têm
mensagem nem títulos reais) e o `intel:eval` com chave: a versão do prompt
mudou (skill, briefing e o hash passou a cobrir modelo e prompts).

### Fase 6 — Gestão de clientes Addere (planejada em 15/10/2026)

| Plano | Título | Prioridade | Esforço | Toca o app? | Depende de | Status |
|-------|--------|------------|---------|-------------|------------|--------|
| 013 | Cadastro de clientes, pacotes e contrato em rascunho | P1 | L | não | — | **DONE** (16/10/2026). Desvios: migration validada num Postgres descartável na porta 5433, porque a 5432 estava ocupada; dinheiro do painel lido por `parseMoneyInput` próprio ("1.800" = 1800), não pelo `parseOfficialNumber` da reconciliação |
| 014 | Contrato de licença de uso e aceite eletrônico no painel | P1 | L | não | 013 | **DONE** (16/10/2026). Desvios: migration validada num Postgres descartável na porta 5433, porque a 5432 estava ocupada; `licenca.tipo` sai "Padrão"/"Com Inteligência" e `licenca.inteligencia` "Incluída"/"Não incluída", como pedem as notas de renderização do texto do contrato (os nomes do §3.6), e não "Padrão (sem Inteligência)" e "Sim"/"Não" da tabela do passo 5; os cinco `errorResponseBuilder` de `auth.routes.ts` ganharam `statusCode: 429` (o plugin lançava objeto sem status e o 11º login saía 500, achado pelo teste do `trustProxy`); `isPriceIncrease` e `minimumEffectiveDate` moram em `@addere/types` para o painel avisar ao vivo, e `amendment-rules.ts` os reexporta; a lógica do aceite e de `/billing/me` ficou em `me.service.ts`; o `.contract-doc` entrou no passo 11 (primeiro uso); §12.2 (aviso de 30 dias da Addere ao rescindir) e §12.4 (acesso bloqueado no encerramento) não têm linha na tabela de promessas da minuta e ficaram registrados com dono em `docs/billing/README.md`. Site: commit na branch `advisor/014-termos-e-privacidade`, sem deploy |
| 015 | Limite de licenças por contrato e pedido de licenças adicionais | P1 | M | não | 014 | **DONE** (16/10/2026). Desvios: migration validada num Postgres descartável na porta 5434, porque a 5432 e a 5433 estavam ocupadas por outros containers, e com carimbo em UTC (`20261016122413`), porque o horário local ficava antes da pasta do 014; a checagem de deriva acusou o `1b1c0cc` (PR #242, permissões do pedido no formulário do usuário) em `users.service.ts`, `users.schema.ts`, `UserFormModal.tsx` e `users-routes.test.ts`: os seis caminhos são os mesmos do "Estado atual", só com as linhas deslocadas, e por isso o `git diff --stat 80fe328` de `users.schema.ts` e de `apps/mobile/` não sai vazio (PRs #242, #240 e #244); contra a `origin/staging`, sai; `seats` e `licenseRequests` só entram no `GET /billing/me` quando o cliente vê um contrato (sem contrato ou em rascunho a resposta é a do 014, cujo teste confere as cinco chaves com `toEqual`), e ficaram opcionais no `MyBillingDto`; a aprovação também recusa aditivo aceito que ainda não passou a valer (409 `AMENDMENT_NOT_YET_EFFECTIVE`, o código do 014), pelo mesmo motivo da decisão de desenho 3; a Inteligência na aprovação sai do `syncIntelligenceWithTerms` do aceite, que só grava quando muda; o `details.unitPrice` e o dinheiro dos DTOs vão como `toFixed(2)` (`99.00`), no formato do resto da API; o e-mail à Addere ficou em `license-request-email.ts`, no molde do `contract-email.ts`, usando o `sendBillingEmail` do 014, para não disputar o `billing-mailer.ts` com o 016; o aviso acima do limite pede para desativar uso − limite + 1 (com 24 de 22, 3, e não 2 como no esboço: com 2 a empresa fica no limite e continua travada); o `/plano` com contrato cancelado diz que não se cria nem ativa ninguém (a frase "não há limite" seria falsa: a trava recusa com `CONTRACT_CANCELLED`); o "Ver plano" do `IntelConfigForm` passou a apontar para `/plano`, como o 014 deixou para o 015 |
| 016 | Faturamento mensal pós-pago com baixa manual | P1 | L | não | 014 | **DONE** (16/10/2026). Desvios: migration validada num Postgres descartável na porta 5435, porque a 5432 estava ocupada; o lembrete de documento pendente vai só ao administrador indicado (decisão 10, como diz o próprio plano), e não a todos os ADMINs ativos do texto do passo 7.1; o envio com dedupeKey mora no `billing-mailer.ts` do 014, num envio só com todos os destinatários (o `idempotencyKey` é o `dedupeKey`), e o `replyTo` cai em contato@addere.com.br sem o e-mail das regras; o item "Plano e cobrança" usa `requires: 'companyAdmin'`, como o `/contrato` e como o 015 prevê (`'admin'` mostraria ao SUPERADMIN uma tela que leva 403), e o `/plano` ganhou o gate do `/contrato`; os tipos de evento são String, então entraram em `BILLING_EVENT_TYPES` com os rótulos do histórico no web, e o payload leva `invoiceNumber`; o item do pacote sai "Pacote 20 — Com Inteligência (20 licenças)" (o nome do pacote já começa com "Pacote"); o ticker `apply-due-terms` do 014 ficou como está, porque o plano não diz como absorvê-lo. O 015 cria o mesmo `/plano`: quem mergear por último junta as duas partes |
| 017 | Inadimplência: aviso de suspensão, bloqueio e liberação | P1 | L | **sim**, só JS (OTA) — tela de acesso suspenso | 016 | **DONE** (17/10/2026). Desvios: migration validada num Postgres descartável na porta 5434, porque a 5432 e a 5433 estavam ocupadas por outros containers, com carimbo em UTC (`20261017134043`); a checagem de deriva acusou `auth.service.ts` (`f6f1e2f`, o fix do "esqueci a senha"), então o `git diff --stat 80fe328` dele não sai vazio; contra a `origin/staging`, sai, e o diff de `auth.routes.ts` só toca `/me` e `/me/permissions`; os outros arquivos com deriva (`require-company.ts`, `auth.routes.ts`, `auth.store.ts`, `syncStore.ts`, `AuthContext.tsx`, `empresas/[id]`) vêm do 013, do 014, do #244 e do #246 e batem com o "Estado atual", só com as linhas deslocadas; os rótulos dos quatro tipos de evento entraram no passo 1, e não no 8, porque o `Record` de `BILLING_EVENT_LABELS` não compila sem eles; o número da fatura sai com seis dígitos ("nº 000012") no e-mail, na faixa e na ficha, como no resto do 016, e não "nº 12" como no esboço; fatura com total zero não gera aviso e, sem aviso, nunca sustenta bloqueio (`overdueInvoicesWhere`: em aberto, vencida e total > 0), pelo mesmo motivo do lembrete de vencimento do 016; o `PUT /admin/billing/settings` passou a aceitar `autoBlockEnabled` opcional (sem a chave, mantém o valor), para o switch de Pacotes e regras que o passo 8.7 pede e a ordem de liberação usa, e o teste do 013 que fixava "o PUT ignora" virou dois (grava com a chave, mantém sem ela); o switch pede confirmação ao ligar e ao desligar e salva com os valores já gravados das outras regras; o teste do 013 da lista de clientes esperava `NO_CONTRACT` para empresa com `active: false` e agora espera `BLOCKED`, como o passo 5 pede (só a asserção mudou); o teste do agendador do 016 passou a listar sete passos; o `unblock` devolve `{ block, emailSent }`, com `emailSent: null` sem data (nenhum e-mail a enviar), 400 `UNBLOCK_UNTIL_OUT_OF_RANGE` e 409 `NOTHING_TO_UNBLOCK`; `ClientBlockState.exemptUntil` traz só a liberação vigente; no painel, o `refreshUser` continua imediato (uma chamada por vez) e o limite de uma releitura a cada 10 s vale só para o evento do 403 e o `visibilitychange`, para não pular a releitura do aceite do 014 nem o "Verificar de novo"; sair do bloqueio invalida as queries; a faixa usa o tom na borda, no fundo e no ícone e o texto em `--text-primary` (amarelo sobre claro não passa no AA); "Desativar empresa" ganhou a confirmação também na ficha do cliente (`/gestao/clientes/[id]`), que tinha o mesmo botão sem confirmação, e não só em `/empresas/[id]`; o `/dashboard` já é redirect desde o 013, sem rótulo a trocar; no app, "Tentar novamente" com o acesso de volta dispara a fila na hora, e a linha da fila diz "pedido" ou "envio" como o `SyncStatusBar`. Não coberto pelo 017 e registrado: o `deriveClientStatus` continua sem `hasOverdueInvoice` e o "Próximo vencimento" da lista de clientes não entrou (os dois são do 016). Testes: API 1328 → 1447, web 241 → 268, mobile 220 → 245 |
| 018 | Painel administrativo da Gestão Addere | P2 | M | não | 015, 016, 017 | **DONE** (17/10/2026). Desvios: a checagem de deriva acusou só o `387f692` (o `formatDate` do piloto), fora dos planos 013 a 017, e o painel não copia data dele; os passos 2 e 3 saíram num commit só, porque o type-check não fecha sem a lista; a entrada da `deriveClientStatus` trocou `now` por `today` ('YYYYMMDD' de São Paulo, como o passo 2 pede) e o `hasOverdueInvoice` opcional por `openInvoiceDueDates` obrigatório, com `accessBlockReason` também obrigatório; a precedência é a do 013, sem mudança; o `invoiceDisplayStatus` do 016 passou a usar a `isInvoiceOverdue`, para "vencida" ser uma regra só; a ficha do cliente também passa as faturas em aberto (uma consulta), não só a lista; `paidAt` é `@db.Date`, então o mês da baixa sai por `dateToYmdUtc`, o teste da baixa das 22h virou o da baixa do dia 1 e a consulta de faturas recorta pela janela sem a folga de um dia; `graceContracts` conta os `ACTIVE` fora do MRR faturável (mês do aceite ou carência, o mesmo `isBillableNow`), e não a situação `IN_GRACE`, e o cartão diz "fora da soma: mês do aceite ou carência"; o corte de 90 % é um número só: `NEAR_SEAT_LIMIT_PCT`, de que o `SEAT_NEAR_LIMIT_RATIO` do 015 passou a derivar, com o mesmo valor; a consulta 5 é o `usedSeatsByCompany` da lista, exportado; dinheiro na tela pelo `formatBrl`, e não pelo `brl()`; as mutações de fatura invalidavam só `['invoices']` e passaram a invalidar também `billingKeys.all`, senão a baixa não atualizaria o painel, a situação na lista e na ficha nem o histórico; as grades de 4 e 7 colunas entram em `xl`, não em `lg`, e os KPIs ficam em uma coluna no celular (`sm:grid-cols-2 xl:grid-cols-4`), porque valor em reais no `text-3xl` do `KpiCard` e o rótulo "Aguardando aceite" estouram ao lado da sidebar em 1024 px; o KPI "Aguardando aceite" separa contrato e aditivo só com a lista inteira (até cinco), senão diz o total de documentos; "Perto do limite" com uso igual ao limite diz "no limite"; o grep de `queryRaw` em `modules/billing` acha só a asserção `not.toHaveBeenCalled()` que o próprio plano pede no teste de rota; os comentários da lista de Clientes e do `middleware.ts` deixaram de chamar a lista de home; a seção de indicadores do `docs/billing/README.md` saiu num commit próprio, antes deste. Não coberto pelo 018 e registrado: o "Próximo vencimento" da lista de clientes (do 016) continua fora, e quem tinha `/dashboard` salvo continua caindo em `/gestao/clientes` (o redirect do 013, fora do escopo). Testes: API 1447 → 1493, web 268 → 287, mobile 245 → 245 |

Esta fase cria um módulo exclusivo do SUPERADMIN. Nele se:

- cadastram os clientes;
- contratam pacotes de licenças com valores negociados;
- envia o Contrato de Licença de Uso para o ADMIN do cliente aceitar no painel;
- limita quantos usuários o ADMIN cria;
- fatura mês a mês, com baixa manual;
- suspende quem atrasa;
- acompanha tudo num painel.

Hoje nada disso existe:

- `Company` não tem plano nem contrato.
- A criação de usuário não checa limite.
- O ADMIN do cliente liga a Inteligência sozinho.
- Desativar uma empresa não corta o acesso de ninguém.

**Ordem de execução:**

- O 013 e o 014 vão juntos para produção, porque sem o aceite o contrato não sai do rascunho.
- Depois, o 015 e o 016 podem andar em paralelo.
- O 017 vem depois do 016, e o 018 por último.

**Liberação do bloqueio:** API do 017 no ar com `autoBlockEnabled=false` → OTA no ar → ligar
`autoBlockEnabled`. O app antigo, recebendo o 403, marcaria os pedidos da fila como falhos.

**Contrato:** `docs/billing/contrato-licenca-de-uso-v1.md` e
`docs/billing/aditivo-contratual-v1.md` adaptam a minuta 1.6 dos Termos do BaiaCerta, com a
revisão jurídica de 04/10/2026. Onde o modelo serve, a redação é a revisada, palavra por
palavra; o que é novo leva a marca `[[REVISAR]]`.

Na versão 1.1-minuta (15/10/2026) voltou a meta de disponibilidade de 99,5 % de cada mês civil,
com crédito proporcional e teto de indenização, e o quadro-resumo passou a trazer o administrador
indicado pela Empresa, o único que aceita.

**O modelo só é publicado depois de três coisas:**

1. o advogado validar os trechos `[[REVISAR]]`;
2. os itens "bloqueia a publicação" do aviso de minuta estarem resolvidos;
3. um monitor de disponibilidade estar medindo a API e o painel, com histórico mensal, há
   algumas semanas. É ele que prova os 99,5 % e dá os minutos do crédito.

O próprio sistema recusa publicar um modelo com marca.

**Em produção — estado em 19/10/2026:**

- **API:** o 013 ao 018 estão na `main` desde 17/10/2026 (PRs #256 e #258). Em 18/10/2026, o
  teste de ponta a ponta contra Postgres real achou a corrida entre o aceite e a edição do
  contrato ou do aditivo (A1 a A3), e o conserto entrou com os achados menores (#261 na
  `staging`, #262 na `main`). Os scripts e o relatório estão em `apps/api/e2e-billing/`.
- **Render:** `TRUST_PROXY_HOPS` é 2 em produção e 3 no staging, que hiberna. As variáveis
  foram criadas à mão, porque o painel não lê o `render.yaml`. Nos dois, a 11ª senha errada dá
  429. Ver "IP do aceite" em `docs/billing/README.md`.
- **Desligado de propósito:**
  - `BILLING_JOBS_ENABLED=false`, que só liga depois do aceite do primeiro contrato;
  - `autoBlockEnabled=false`, que só liga depois que os aparelhos tiverem o OTA do 017.
- **App:** o OTA do 017 saiu em 17/10/2026 com runtime 1.1.1, que só o iOS tinha. O Android
  estava no build 22 (1.1.0) e não recebia OTA desde 05/10. Em 19/10/2026, ele recebeu o mesmo
  JS num OTA 1.1.0 só para Android. No mesmo dia, o build 23 (1.1.1, o primeiro com R8) foi
  para o teste interno da Play. Ver "Versões no ar" em `apps/mobile/docs/DEPLOY_CHECKLIST.md`.
  Para o Android, os dias de uso antes de ligar o bloqueio contam a partir de 19/10.
- **Site:** a landing do tipo de licença, os Termos, a Privacidade e o FAQ "Acesso suspenso"
  da Ajuda estão no ar desde 17/10/2026.

**Falta, nesta ordem:**

1. `WEB_URL` de produção no Render: hoje é `https://addere-web.vercel.app`, e o link do e-mail
   do contrato deve abrir em `https://admin.addere.com.br` (sem barra no fim).
2. O roteiro do R8 num aparelho Android com o build 23, antes de liberar o build para mais
   gente (`DEPLOY_CHECKLIST.md`, "Android: R8").
3. As três condições acima para publicar o modelo: advogado, itens que bloqueiam a publicação
   e monitor de disponibilidade.
4. Publicar o modelo e enviar o primeiro contrato. Depois do aceite,
   `BILLING_JOBS_ENABLED=true` no Render (`docs/billing/README.md`, "Como ligar").
5. Ligar `autoBlockEnabled` em Pacotes e regras, pela ordem de liberação.

Ficou de fora e está registrado: o "Próximo vencimento" na lista de Clientes (do 016). O
`build:web` do CI às vezes falha ao baixar a fonte do `next/font` do Google; rodar o job de
novo resolve, e fonte local acabaria com isso.

**Landing junto com o 014:** a `index.html` do site dizia que o ADMIN liga a Inteligência em
Configurações, o que fica falso com o 014. A correção foi publicada com o 014 em produção, em
17/10/2026. A razão social "GH ENGENHARIA LTDA - ME" e o nome completo do encarregado já entraram na
`master` do site em 15/10/2026.

**Convenções que valem para os seis planos** (alinhadas na revisão de 15/10/2026):

- Termos da competência M = o EFFECTIVE com `effectiveFrom` **estritamente anterior** às
  00:00 (São Paulo) do dia 1 de M: o que entra no mês, inclusive à meia-noite do dia 1, é
  cobrado a partir do mês seguinte.
- A situação do cliente sai de uma função só, `deriveClientStatus` (013), com a
  precedência: bloqueado por atraso (o motivo manual existe no enum, mas está reservado e
  desabilitado) → vencido → cancelado → bloqueado por empresa
  desativada → sem contrato → aguardando aceite → em carência (só com carência > 0) → em
  dia. Os nomes são os do 013 (`AWAITING_ACCEPTANCE`, `IN_GRACE`).
- Datas `@db.Date` e competências: só `formatBillingDate` e `formatCompetence` (013). O
  `formatDate` de `apps/web/src/lib/utils.ts` mostrava o dia anterior no Brasil; foi corrigido na
  branch `fix/web-formatdate-fuso`, mas a cobrança fica com os formatadores próprios.
- Dinheiro na tela: os formatadores que já existem. Dinheiro dentro de texto com hash
  (contrato, aditivo, declaração do pedido de licenças): só o `formatBrl` sem `Intl`.

### Fase 7 — correções da auditoria de 11/12/2026

A auditoria cobriu a API, o painel, o app e a infraestrutura, contra `38ad87e`
(`origin/staging`). A base estava verde: type-check limpo, 1706 testes na API,
311 no web e 263 no mobile. Os 30 planos (019 a 048) corrigem o que os testes
não pegam: dinheiro e pedido, permissões, sync com o Protheus, fila do app,
custo de IA e infraestrutura.

#### Pergunta de partida: "isso vai afetar outro cliente?"

- **Todo plano da série tem a seção "Impacto nos clientes"**, que diz:
  - quem muda e o que fica igual;
  - a compatibilidade com o app antigo e com a fila já gravada nos aparelhos;
  - a ordem de publicação;
  - como reverter.
- **O plano 019 vem primeiro.** Ele cria o `npm run impact:check -w @addere/api`,
  só de leitura, que roda no Shell do Render e imprime, empresa por empresa, os
  números de que cada plano depende, com `OK` ou `ATENÇÃO`.
  - Antes de publicar a API de um plano, rode
    `npm run impact:check -w @addere/api -- --section <NNN>` e cole a saída
    no PR.
- **Pré-checagem que bloqueia a publicação.** Não publique com `ATENÇÃO` sem
  combinar com o cliente:
  - **024:** vendedor sem código Protheus deixa de ver a carteira da empresa
    inteira;
  - **029:** empresa com mais de uma filial com código pode passar a ler
    estoque e preço de outra filial;
  - **035:** endpoint do Protheus sem IP público, ou que não resolve.
- **Pré-checagem que só informa** (ATENÇÃO não bloqueia):
  - **021:** lista os pedidos já gravados com preço corrompido, para revisar
    com cada cliente. O plano não conserta o passado;
  - **022:** pedidos no último dia do mês que já foram para o Protheus com o
    mês seguinte;
  - **023:** empresas com mais de um ADMIN e vendedores que já têm chave de
    administrador;
  - **025:** timeouts do envio ao Protheus;
  - **026:** pedidos duplicados que já existem;
  - **027:** quem está perto dos tetos de carga;
  - **028:** códigos de vendedor `eval` ou `*`;
  - **031:** volume de log a expurgar.

#### Ordem de execução e status

**Onda 0 — pré-requisito**

| Plano | Título | Prior. | Esforço | Risco | Depende de | Toca o app | Migration | Status |
|---|---|---|---|---|---|---|---|---|
| 019 | Impacto por empresa: script só de leitura para o Shell do Render | P1 | S | LOW | — | não | não | DONE |

**Onda 1 — dinheiro, pedido, segurança e custo (P1)**

| Plano | Título | Prior. | Esforço | Risco | Depende de | Toca o app | Migration | Status |
|---|---|---|---|---|---|---|---|---|
| 020 | Dependências sem vulnerabilidade crítica (mesma major) | P1 | S | LOW | — (sozinho e primeiro) | não | não | DONE (fastify: ver notas) |
| 021 | O carrinho grava o preço, a quantidade e o desconto que o vendedor vê | P1 | S | LOW | — | **sim**, OTA | não | DONE (falta o aparelho) |
| 022 | Pedido entra no Protheus com a data de São Paulo; meta pede o mês de SP | P1 | S | LOW | — | não | não | DONE |
| 023 | Só o SUPERADMIN mexe em administrador; vendedor não herda poder de ADMIN | P1 | M | HIGH | — | não (painel sim) | não | DONE |
| 024 | Cada vendedor vê só a própria carteira e os pedidos que pode ver | P1 | S | LOW | 019 | não | não | DONE |
| 025 | Pedido aceito pelo Protheus nunca volta a PENDING (e o envio ganha testes) | P1 | M | MED | — | não (painel sim) | não | DONE |
| 026 | Pedido reenviado pela fila do app não é criado duas vezes | P1 | M | MED | — | **sim**, OTA | **sim** | DONE |
| 027 | Carga do Protheus cortada no teto falha alto | P1 | M | MED | 019 | não | não | DONE |
| 028 | A IA respeita o teto e o orçamento; o eval fica com a Addere | P1 | M | LOW | 019 | não | não | DONE |
| 029 | Sync de produtos e clientes não perde alteração | P1 | M | MED | 027, 019 | não | não | DONE |
| 035 | O servidor só chama o Protheus em endereço público | P1 | M | MED | 019 | não | não | DONE |
| 048 | Monitor de disponibilidade, com o mês fechado por escrito | P1 | S | LOW | decisão do usuário | não | não | PARCIAL (falta o serviço) |

**Onda 2 — P2**

| Plano | Título | Prior. | Esforço | Risco | Depende de | Toca o app | Migration | Status |
|---|---|---|---|---|---|---|---|---|
| 030 | Nada se perde nem fica preso na fila do app | P2 | M | MED | 026 | **sim**, OTA | não | DONE (falta o aparelho) |
| 031 | Nada fica guardado além do prazo (logs, jobs, visitas) | P2 | S | LOW | — | não | não | DONE |
| 032 | Erro interno fica no log, não na tela | P2 | M | LOW | 019 (melhor depois do 024) | não | não | DONE |
| 033 | Tirar o `/help` e o `/uploads`, que ninguém chama | P2 | S | LOW | decisão do usuário | não | não | REJEITADO (11/12) |
| 034 | A CI aplica as migrations num Postgres de verdade | P2 | M | LOW | — | não | não | DONE |
| 036 | A busca do app funciona sem sinal; nada some depois do 500º | P2 | M | MED | 030 | **sim**, OTA (API antes) | não | DONE (falta o aparelho) |

**Onda 3 — P3**

| Plano | Título | Prior. | Esforço | Risco | Depende de | Toca o app | Migration | Status |
|---|---|---|---|---|---|---|---|---|
| 037 | Um "hoje" de São Paulo só, na API, no painel e no app | P3 | M | LOW | 022 | **sim**, OTA | não | DONE |
| 038 | Motor sem N+1, e jobs da Inteligência que não se atropelam | P3 | M | MED | — | não | **sim** | DONE |
| 039 | Um deploy por commit, migration num lugar só, fontes no repositório | P3 | S | MED | 034; decisão do usuário | não | não | PRONTO, fora do PR |
| 040 | Métricas e relatório do piloto saem do painel e vão para a API | P3 | M | MED | 032 | não | **sim** | DONE (flag desligada) |
| 041 | Painel no React 19.1.0, um React só no monorepo | P3 | M | MED | 040 | só `metro.config.js` | não | DONE |
| 042 | Prisma 5 → 6, com estudo do 7 | P3 | M | MED | 034 (recomendado) | não | não | DONE |
| 043 | O self-check cobra exatidão de contagens, dias e posições | P3 | S | MED | 019 | não | não | DONE (flag desligada) |
| 044 | Refresh token do painel só no cookie; script só com nonce | P3 | M | MED | — | não | não | DONE (flag desligada) |
| 045 | Índices para a carteira do vendedor e as vendas por data | P3 | S | LOW | 034 (recomendado) | não | **sim** | DONE |
| 047 | Testes do painel: refresh de sessão e um hook | P3 | M | LOW | — | não | não | DONE |
| 046 | Formatação igual em qualquer máquina; artefatos velhos fora do lint | P3 | S | LOW | **o último da série** | não | não | PARCIAL |

#### Notas da execução (11/12/2026, branch `fix/fase7-auditoria`)

Os planos foram executados em seis frentes paralelas e juntados numa branch só.
Na junção, a suíte inteira passou (API 2094, painel 335, app 311), assim como o
lint, os dois builds e todas as migrations num Postgres vazio, sem divergência
com o schema.

- **020:** o fastify 5.12 recusa o `trustProxy` numérico. Ele virou a função
  `(endereço, salto) => salto < TRUST_PROXY_HOPS`, que é o que o número fazia.
  A API só recebe tráfego pelo proxy do Render. O `@fastify/static` subiu para
  a 11, porque o `/help` fica. Sobram 2 críticas e 24 altas no
  `npm audit --omit=dev`, todas de ferramenta de desenvolvimento ou do CLI do
  Prisma 6.
- **023:** o papel e a empresa vêm do banco a cada requisição. O 403 do
  `requireCompanyAdmin` ganhou `code: 'NOT_COMPANY_ADMIN'`, e o painel
  recarrega com ele, como faz com o `NOT_DESIGNATED_ADMIN`.
- **033:** rejeitado pelo usuário. O `/help` fica, e a Central de Ajuda
  continua como direção de produto.
- **039:** os commits estão prontos na branch local `fase7/t5-deps-ci` (de
  `073ae2d` a `f04d81f`). Vão num PR próprio, depois deste e depois do passo 0
  do usuário (Auto-Deploy em Off).
- **040, 043 e 044:** entram desligados por flag. As flags são
  `PILOT_WEEKLY_REPORT_ENABLED`, `INTEL_SELFCHECK_STRICT_INTEGERS` e
  `AUTH_HIDE_REFRESH_FROM_BROWSER`. Ligar é passo do usuário, na ordem de cada
  plano.
- **046:** entrou a parte 1 (`.gitattributes`, ignores do ESLint e do
  Prettier). A reformatação e o `format:check` na CI esperam o PR #317 e o
  039. O `clean: true` do tsup espera confirmação.
- **048:** entrou o modelo do fechamento mensal. Faltam o serviço, os
  monitores e a data de início da medição.

#### Publicação do app

- **O 021 é urgente.** O bug mexe no preço gravado, então ele sai no primeiro
  OTA possível. Ele não depende de API nova.
- **026, 030, 036 e 037** podem ir juntos num OTA seguinte. Antes do OTA, a API
  do 026 (com a migration) e a do 036 precisam estar no ar.
- **Os campos novos do app são opcionais.** App antigo e item já na fila
  continuam funcionando.

#### Notas de dependência

- **019:** vem antes de **publicar** a API de qualquer plano da série. Não
  impede escrever o código.
  - O 027 e o 029 estendem seções do script do 019, no passo 0 de cada um.
  - O 035 reusa o `ip-class.ts` que o 019 cria.
- **020:** vai sozinho e primeiro. A suíte verde de hoje é a rede de
  segurança dele. Se o 033 entrar antes, o `@fastify/static` sai e não precisa
  subir de major.
- **027 → 029:** mesmos arquivos de sync (`fetchPaginated`, log).
- **026 → 030 → 036:** os três mexem no `syncHandlers` e no `startSyncListener`.
- **022 → 037:** o 037 absorve o formatador de São Paulo que o 022 cria.
- **032 → 040 → 041:**
  - o 032 fecha o cron do painel enquanto ele existe;
  - o 040 tira o piloto e o `@react-email` do painel;
  - o 041 sobe o React.
- **034 antes de 039, 042 e 045:** são os planos que dependem de migration
  validada na CI.
- **023 e 024:** mesma área (`users/`, `data-scope.ts`). Se o mesmo executor
  fizer os dois, o 023 vem primeiro.
- **046 por último:** formata cerca de 130 arquivos e conflita com qualquer
  branch aberta.
- **Migrations em 026, 038, 040 e 045.** Cada uma vai em commit separado,
  validada num Postgres descartável na porta 5433 ou acima. A 5432 é de outro
  projeto: não derrubar.

#### Decisões e ações que só o usuário toma

- **033:** decidido em 11/12/2026: o `/help` fica.
- **039:**
  - Auto-Deploy do Render em **Off** nos dois serviços, **antes** do merge;
  - conferir a `DATABASE_URL_DIRECT` nos dois serviços;
  - depois, apagar do GitHub os segredos com a URL do banco.
- **046:**
  - confirmar o apagamento dos artefatos de build antigos;
  - rodar só com as outras branches mergeadas.
- **048:**
  - escolher o serviço do monitor (recomendado: Sentry Uptime, a cada 1 min)
    e quem cria os monitores;
  - confirmar a remoção do `keep-alive.yml`.
  - **É o mais urgente da lista:** o contrato pede semanas de medição antes da
    primeira assinatura.
- **024 e 029:** combinar com cada cliente que a pré-checagem marcar com
  `ATENÇÃO`, antes do deploy.
- **032:** conferir no painel da Vercel se o `CRON_SECRET` existe em
  Production, sem copiar o valor. Se não existir, o relatório semanal dos
  pilotos já está parado hoje.
- **Fora de qualquer plano:** rotacionar no Neon a senha do banco que aparece
  em texto puro no `.claude/settings.json` (7 entradas em 11/12/2026; o
  arquivo está fora do git). Depois, trocar as entradas por padrões sem
  credencial.

#### Desdobramentos registrados nos planos, ainda sem plano próprio

- **030:**
  - API devolver o `clientId` que prevaleceu quando junta dois check-ins do
    mesmo dia. Hoje o resultado da segunda visita ainda se perde nesse caso;
  - "Refazer pedido" com o formulário preenchido a partir do item recusado.
- **036:** catálogo inteiro disponível sem sinal exige trocar o cache por
  `expo-sqlite`. É o mesmo backlog da fila.
- **037:** funções da cobrança com UTC−3 fixo, de propósito. Revisar se o
  horário de verão voltar.
- **024:** texto da tela vazia de Clientes para vendedor sem código. Precisa
  de OTA.
- **032:** o app deslogar só com 401/403 no refresh, e não com qualquer
  resposta do servidor. Precisa de OTA.
- **031:** reduzir o que se guarda da resposta do ERP no `ProtheusLog`.
- **033:** a tabela `help_reports` pode sair numa limpeza futura, com
  migration.

#### Direção do produto, sem plano (não são correções)

- **Feriados no motor:** `engine/business-days.ts:1` diz "Feriados = backlog".
  Hoje sai plano do dia em feriado, e os dias úteis da meta ficam errados.
- **Exportação dos dados da empresa:** o contrato promete a cópia em 15 dias
  depois do encerramento, e hoje isso é feito à mão.
- **Central de Ajuda no app e no painel:** é a alternativa ao 033. A API e a
  tabela existem; falta tela.

### Fase 8 — pedidos de vendedores no app (planejada em 11/12/2026)

Dois pedidos de vendedor em campo. As duas funções são **ligadas por empresa**,
no painel (aba nova "Aplicativo"), e nascem desligadas: no deploy, nenhuma
empresa muda.

| Plano | Título | Prior. | Esforço | Risco | Depende de | Toca o app | Migration | Status |
|---|---|---|---|---|---|---|---|---|
| 049 | Condição de pagamento com busca no app, ligada por empresa | P2 | M | LOW | — | **sim**, OTA | **sim** (coluna `appConfig`) | DONE (desligado por padrão) |
| 050 | Último preço faturado por cliente e produto, ligado por empresa | P2 | M | LOW | **049** | **sim**, OTA | **sim** (coluna `unitPrice` em `intel_sales_items`) | DONE (desligado por padrão) |

- **049 cria a base:** a coluna `Company.appConfig`, o `resolveAppConfig`, as
  rotas `/companies/:id/app-config` e `/companies/me/app-config` e a aba
  "Aplicativo". O 050 acrescenta a chave `lastPrice` no mesmo lugar.
- **050, decidido em 13/12:** configurável no painel; o app mostra o último
  preço e o vendedor escolhe usar num item ou em todos os itens do pedido (o
  carrinho não troca sozinho); a fonte é a nota fiscal de venda que a
  Inteligência já sincroniza (contrato SALES, `intel_sales_items`).
- **O que a nota ainda não guarda:** o preço unitário. O `valor` gravado hoje é
  o da consulta de cada empresa, e na referência é o `D2_VALBRUT` (com
  impostos). O 050 acrescenta ao SALES a coluna opcional `preco_unit`
  (`D2_PRCVEN`). Para a função ter dado, cada empresa: Inteligência ligada,
  consulta de vendas publicada de novo com `preco_unit` e Carga inicial (13
  meses). O painel avisa o que falta.
- **Ajuste de 14/12, depois do deploy:** a consulta de vendas da Rava lê os
  **pedidos** (SC5/SC6), não as notas: lá o `preco_unit` é o `C6_PRCVEN`, e o
  número que o app mostrava como "NF" era o do pedido. A API agora diz a origem
  (`documentKind`, pela coluna do `preco_unit` ou, sem ela, pela do `pedido`),
  e o app escreve "NF", "Pedido" ou "Doc.". Os textos do app e do painel
  deixaram de dizer "nota" e "faturado"; o painel mostra de onde sai o preço.
- **Fica para depois:** último preço só da filial do pedido (a nota
  sincronizada não guarda a filial).
- **Implementados em 14/12, num PR só para a `staging`** (o 050 depende do
  049). O que falta é do usuário: o roteiro no aparelho (passo 7 do 049 e
  passo 6 do 050), o OTA depois do deploy da API e, por empresa, ligar na aba
  "Aplicativo" (no 050, antes, acrescentar `D2_PRCVEN AS preco_unit` à
  consulta de vendas, publicar e rodar a Carga inicial).
- **Diferenças do plano:** a rota do último preço também ignora nota com
  preço unitário zero (o plano pedia só "não nulo"), e a aba Aplicativo tem um
  aviso a mais, para a consulta de vendas não publicada.

### O que funciona antes do build

As partes de painel da fase 2 entram em produção junto com a API, sem esperar o
app — e funcionam, com uma ressalva cada:

- **005**: o card da carteira da equipe no painel funciona inteiro. O bloco na
  home do gerente **no app** só aparece depois do build.
- **003**: o histórico da equipe no painel funciona inteiro. A tela do vendedor
  no app só depois do build.
- **004**: os dois blocos funcionam, mas **tudo conciliado por data** enquanto o
  app não gravar `Visit.orderId` — que é exatamente o que o rodapé de
  transparência da tela existe para dizer. Quando o build sair, a proporção
  conciliada por vínculo direto cresce sozinha.
- **006**: a API e a migration são inofensivas sozinhas. Sem o app enviando
  `source`, nenhuma visita implícita é criada e nada muda de comportamento. O
  valor do plano só chega com o build.

## Notas de dependência

A fase 1 está na `main` (`b7be724`), então as dependências que envolviam 007,
001 e 002 já estão satisfeitas. O que sobra, entre os quatro planos da fase 2:

- **006 antes de 004.** O 006 faz o app passar a gravar `Visit.orderId`, que é o
  vínculo de que o 004 depende. Nessa ordem, o passo 1 do 004 já estará feito
  (é o mesmo arquivo e a mesma mudança) e a conciliação por data dele cobre só
  o histórico anterior ao deploy.
- **006 antes de 003**, se possível. O 003 precisa saber exibir visita sem
  duração nem GPS (`source: 'ORDER'`). Na ordem inversa o 003 nasce certo mesmo
  assim — a regra está escrita nele —, só não tem como ser testada com dado real.
- **A API do 006 pode ir ao ar sozinha**, bem antes do build. Sem o app enviando
  `source`, o zod ignora o campo ausente e nada muda. O inverso não vale: app
  novo contra API velha faria o `source` ser descartado em silêncio e as visitas
  nasceriam como `CHECKIN`. Ordem obrigatória: migration → API → build.
- **003 e 005 são irmãos conceituais** e convém saírem na mesma janela: aplicam a
  mesma regra de escopo de equipe a dados diferentes, e os dois acrescentam rota
  sob `/intel/manager`. Quem executar o segundo deve ler o teste de posse escrito
  pelo primeiro antes de escrever o seu.
- **004 está desbloqueado**: ele depende da página `/inteligencia/resultado`, que
  o 001 criou e já está na `main`.
- **Todos os quatro tocam `apps/mobile`** — 006 e 004 só em código, sem tela nova;
  003 e 005 acrescentam tela. Por isso nenhum deles publica build: ver
  "Estratégia de entrega" no topo.
- **Resolvedor de escopo:** desde o 007 existe um só, em
  `apps/api/src/modules/users/data-scope.ts`. Qualquer plano que precise recortar
  por equipe importa `sellerWhere` de lá. Criar outro desfaz o 007 e é condição
  de PARADA.

## O que cada plano desbloqueia

- **007** acaba com a duplicidade de escopo de equipe e conserta um bug ativo:
  hoje um `ADMIN` que também receba `intel.manager` fica **sem nenhum cliente**
  na aba Clientes do app, enquanto continua vendo a empresa inteira no painel.
  É o único plano de risco HIGH da série, porque mexe em quem enxerga o quê.
- **006** fecha o buraco que inutiliza parte da medição: pedido feito sem o
  "Cheguei" não gera visita nenhuma hoje — o cooldown do motor não dispara, a
  aderência conta o dia como não trabalhado e a venda não aparece na positivação
  da visita. Por decisão de produto, fazer o pedido passa a valer como check-in.
- **001** responde "a Inteligência está vendendo mais?" com código que já existe
  e está testado. É o único plano sem backend nenhum.
- **002** é o primeiro uso de um dado qualitativo que o app **obriga** o vendedor
  a digitar e que nunca foi lido. Também corrige uma lacuna de retenção: o campo
  é texto livre e hoje não é expurgado.
- **005** corrige uma assimetria real: o núcleo do app já entrega ao gerente a
  carteira da equipe (`users/data-scope.ts`), mas a camada de Inteligência não —
  as rotas de carteira com sinais exigem código de vendedor, que o gerente não
  tem. Ele vê a equipe como lista de clientes, nunca como carteira com risco.
- **003** fecha o laço de confiança com quem está na rua, dos dois lados.
  Efeito colateral relevante: o `Visit` é o que alimenta o cooldown de 7 dias do
  motor — vendedor que não vê valor em registrar para de registrar, e aí o plano
  do dia para de rotacionar.
- **004** tira a medição do binário e põe em reais, e é o primeiro lugar onde o
  motor é cobrado pela própria projeção. **Revisado em 06/10/2026**: a checagem
  revelou que `Visit.orderId` nunca é preenchido pelo app, apesar de o backend
  aceitar o campo. O plano ganhou um passo 1 que conserta a origem e um passo 3
  que concilia o histórico por data, declarando na tela quanto foi inferido.

## Regras de produto confirmadas em 06/10/2026

Valem para todo plano desta série e para qualquer tela futura:

- **A unidade de apuração é o mês civil.** Nunca "30 dias" nem "90 dias": meses
  têm 28, 29, 30 ou 31 dias, e janela móvel não fecha com meta nenhuma. Toda
  data de período sai do calendário, nunca de `início + 30`.
- **A meta do vendedor é mensal** (`GoalSnapshot.period` é `YYYYMM`) e **a meta
  do gerente é a soma das metas dos vendedores ligados a ele**. Já implementado
  em `buildTeamGoal`, usado por `buildManagerHome`
  (`manager.service.ts:354-379`) — não reimplemente, reutilize.
- **A carteira do gerente é a de todos os vendedores ligados a ele**
  (`User.managerId`), mais a dele própria quando tiver código de vendedor.
- **Fazer o pedido vale como check-in**, sem perguntar nada ao vendedor.

## Regras comerciais confirmadas em 15/10/2026

Valem para os planos da Fase 6 e para qualquer tela futura de gestão comercial.

| Tema | Regra |
|---|---|
| Pacotes | 10, 20, 30 e Ilimitado. Todo contrato tem quantidade de licenças e valor total do pacote. No Ilimitado, a quantidade é digitada no contrato (ex.: 100). O preço de tabela só preenche o formulário; o valor é negociado por empresa. |
| Adicionais | Licença avulsa, uma a uma, com preço unitário negociado por empresa. |
| Tipo de licença | Por empresa: Padrão (sem Inteligência) ou Com Inteligência, cada um com seu preço. O contrato liga e desliga a Inteligência; o ADMIN não liga mais. |
| Quem consome licença | Usuário ativo com perfil vendedor ou gerente (`SALESPERSON`). ADMIN é grátis. Desativar libera a licença na hora. |
| Contrato | Contrato de Licença de Uso com quadro-resumo gerado do cadastro e condições gerais versionadas. Aceite eletrônico no painel pelo administrador indicado pela Empresa (impresso no quadro-resumo), com usuário, data e hora, IP, navegador e SHA-256 do texto congelado. |
| Antes do aceite | Nada começa: sem limite, sem mudança na Inteligência, sem cobrança. O início do contrato é a data do aceite. |
| Aditivos | Pacote, tipo, valor, reajuste ou nova versão das condições gerais só valem depois do aceite de um aditivo; até lá vale a versão anterior. Aumento de preço exige "vale a partir de" ≥ envio + 30 dias, e o cliente pode cancelar sem ônus; o aditivo marcado "a pedido da Empresa Contratante" (ex.: upgrade para Com Inteligência) vale no aceite. O pedido de licenças feito pelo ADMIN, com o preço exibido, vale como aceite, sem aditivo. |
| Cobrança | Manual: o sistema gera e registra a fatura, a Addere cobra por fora e o superadmin dá a baixa. |
| Ciclo | Mensal e pós-pago. A competência M é faturada no início de M+1 e vence no dia cadastrado por empresa, entre o dia 1 e o dia 10. |
| Mudança no mês | Vale para o limite na hora e entra na cobrança a partir da competência seguinte. O mês do aceite não é cobrado. |
| Carência | Opcional (0 = sem carência), em meses, contada depois do mês do aceite. |
| Atraso | A suspensão só acontece depois de um aviso com a data prevista, enviado com no mínimo 10 dias corridos de antecedência. O sistema garante esse prazo. A suspensão não apaga dados. O superadmin pode liberar até uma data. |
| Cancelamento | Sem fidelidade e sem multa. Vale no fim do mês, que é cobrado. A Addere rescinde com 30 dias de aviso. Depois do encerramento, o cliente tem 30 dias para pedir a cópia dos dados, entregue em até 15 dias. |
| Disponibilidade | 99,5 % de cada mês civil (§9.7 do contrato). Descumprida, crédito proporcional ao tempo fora, abatido na fatura da competência seguinte e lançado à mão como desconto; sem fatura seguinte, pago por Pix em 30 dias. Para quem não é consumidor, o crédito é o teto da indenização. Exige monitor de disponibilidade antes de publicar o contrato. |
| Piloto | Empresa em piloto fica sem contrato: sem limite e sem cobrança. |

Decisões tomadas por padrão no planejamento, aceitas na aprovação do plano:

1. Empresa sem contrato aceito continua como hoje. São as de teste, as em piloto e as em
   implantação.
2. O ADMIN de empresa bloqueada ainda entra no painel, mas só vê Contrato e Plano e cobrança.
   O login e o refresh nunca são bloqueados; o bloqueio é por rota (403 `COMPANY_BLOCKED`).
3. Empresa desativada (`active=false`) também tem o acesso bloqueado. Todas as empresas que
   existiam em 15/10/2026 eram de teste.
4. O bloqueio automático nasce desligado e só é ligado depois do OTA.
5. Redução de pacote não desativa ninguém: bloqueia novas ativações e mostra "acima do limite".
6. O mês do cancelamento é cobrado; para perdoar, use um desconto manual.
7. Os jobs da Inteligência pausam para empresa bloqueada e retomam com catch-up.
8. Quem opera o módulo é o papel SUPERADMIN atual, com histórico de quem fez cada ação.
9. Licença extra lançada pelo superadmin sem pedido do ADMIN gera aditivo.
10. Só o administrador indicado pela Empresa (um ADMIN dela, escolhido no contrato e impresso no
    quadro-resumo) aceita o contrato e os aditivos e pede licenças. Sem indicado, o envio é
    recusado. Revisto em 15/10/2026; antes, qualquer ADMIN podia aceitar.
11. Mexer no rascunho depois do envio cancela o documento enviado. Trocar o administrador
    indicado também.
12. O bloqueio manual está desabilitado (15/10/2026): o contrato só prevê suspensão por atraso,
    com o aviso de 10 dias. Nenhum caminho grava o motivo `MANUAL`.
13. As decisões D1 a D11 do plano 016 foram confirmadas como estão (15/10/2026).

## Pendências para a segunda etapa

Registradas em 15/10/2026, durante o planejamento da Fase 6. Ainda sem plano escrito.

**Funcionalidades deixadas de fora da primeira etapa:**

- **Gateway de pagamento** (boleto, PIX ou cartão automáticos). O modelo `Invoice` do 016 já
  deixa espaço para isso entrar sem refazer nada.
- **Emissão automática de NFS-e.**
- **Assinatura por plataforma** (Clicksign, D4Sign ou ZapSign), se um cliente exigir mais do que
  o aceite eletrônico.
- **Reajuste automático por índice.** Na primeira etapa, reajuste é um aditivo feito à mão.
- **Cálculo automático do crédito por indisponibilidade.** A meta de 99,5 % está no contrato
  desde 15/10/2026, e o crédito é lançado à mão (plano 016). Automatizar depende do histórico do
  monitor de disponibilidade.
- **Bloqueio manual** por violação ou risco à segurança. Está desabilitado; para voltar, precisa
  de cláusula nova no contrato, revisada pelo advogado.
- **Exportação dos dados de uma empresa** em formato legível por máquina, e rotina de eliminação
  30 dias depois do encerramento. Até lá, o contrato é cumprido por processo manual.
- **Cobrança por uso de IA.** `IntelLlmCall` já guarda os tokens por empresa.
- **Perfis internos da equipe Addere** (financeiro, suporte, comercial).
- **Portal de pagamento para o cliente.**

**Achados colaterais:**

- **Bug em produção: o "Novo usuário" do painel descartava os campos de vendedor — corrigido em
  28/10/2026** (`932ee69`). Os dois `createUser` divergentes (bcrypt 10 contra 12) continuam; o
  plano 023 unifica.
- **E-mails do Resend falham calados — corrigido em 15/10/2026** na branch
  `fix/recuperacao-senha-resend`. A recuperação de senha passa a responder 502 com "entre em
  contato com o suporte" quando o envio falha, e o app mostra essa mensagem (OTA depois da API).
  Os planos 016 e 017 tratam o mesmo `{ data, error }` nos e-mails de cobrança.
- **Datas sem hora um dia antes no painel — corrigido em 15/10/2026** na branch
  `fix/web-formatdate-fuso`. O `formatDate` lê o dia civil em UTC e a data com hora no horário de
  Brasília. O piloto, que mostrava o início, o fim e a legenda do gráfico um dia antes, passou a
  usá-lo.
- **`listCompanies` devolve a linha inteira da empresa**, inclusive o `passProtheus`
  criptografado. Continua aberto, com prioridade baixa: a rota é só do SUPERADMIN. O 032 trata o
  vazamento por mensagem de erro; este fica para quando alguém mexer na rota.
- **Segurança: um ADMIN do cliente cria e altera outros ADMINs — vai para o plano 023.** Correção
  da anotação antiga: o painel (`/users`) **não** dá 403; ele mostra Editar, Copiar e Desativar em
  todas as linhas, inclusive nas de ADMIN. Além das rotas `/companies/:id/users`, as rotas
  `/users` também deixam (só barram a promoção a ADMIN), e o "Copiar" não confere nada.
- **Segurança: credencial do banco em texto puro — continua aberta.** O `.claude/settings.json`
  do monorepo (fora do git) guarda, na allowlist de permissões, connection strings do Neon com a
  senha em texto puro (7 entradas em 11/12). Rotacionar a senha no Neon e trocar essas entradas
  por padrões sem credencial. Só o dono da conta faz.

## Achados considerados e descartados

- **Escrever o status `CLOSED` do plano no fim do dia** (hoje o valor existe no
  enum `PlanStatus` e nunca é escrito por nada): **decidido em 06/10/2026 — não
  fazer.** O dia não precisa ser fechado; a unidade que importa na operação é o
  **fim do mês**, que é como a meta já funciona (`GoalSnapshot.period` é
  `YYYYMM`). Fechar o dia acrescentaria ciclo de vida ao `VisitPlan` sem
  responder a nenhuma pergunta comercial. O que falta é conseguir olhar o que
  foi feito, e isso o plano 003 entrega sem tocar nesse ciclo.
- **Trocar o texto livre do motivo de não-venda por motivos pré-definidos no
  app**: melhoraria muito a agregação, mas quebra a comparabilidade com o
  histórico já coletado e muda a rotina de quem está na rua. A decisão fica
  melhor depois de olhar os dados reais que o plano 002 vai expor pela primeira
  vez. Não é "não", é "ainda não".
- **Declarar `@relation` entre `Visit` e `Order` no Prisma**: rejeitado de
  propósito. `Visit` é da camada de Inteligência e `Order` é do núcleo do app;
  o join manual em lote mantém os dois com ciclos de vida independentes e custa
  uma query a mais, não um N+1.
- **Aba nova no app para o histórico de visitas**: rejeitado. A barra já tem
  cinco itens e a tela é de consulta ocasional, não de uso diário — ela entra
  como irmã de `semana` dentro de Rota.
- **Regenerar o plano da semana na sexta-feira** (hoje `weekDays.length >= 2`
  impede, então na sexta o gerente vê o plano montado na quinta): é
  comportamento conhecido e defensável — com um dia útil restante não há semana
  para planejar. Fica registrado para não ser reauditado como bug.

Da auditoria de 11/12/2026:

- **Cache do app vazando entre usuários no mesmo aparelho**: não vaza. O login e o logout chamam
  `queryClient.clear()`.
- **Dois envios da fila offline ao mesmo tempo**: não acontece. A trava `isSyncing` é síncrona e
  segura a segunda chamada.
- **Deploy da API sem esperar a CI**: resolvido em 02/12 no painel do Render. O que sobra (Node 20
  no `deploy-api.yml`, Auto-Deploy) está no 039.
- **`@fastify/static` 11**: seria dispensado se o 033 removesse o `/help`. O 033 foi
  rejeitado, e a 11 entrou com o 020, sem mudança de opção nem de código.
- **zod 4, Next 16, majors do expo-router e do sharp**: fora do 020. Dão trabalho de migração sem
  vulnerabilidade crítica por trás; entram quando houver motivo próprio.
- **Índice parcial para a trava de jobs (038)**: rejeitado. O Prisma 5 não o representa, e a
  checagem de divergência do 034 acusaria para sempre, e a próxima migration gerada traria um
  `DROP INDEX` silencioso. Ficou a tabela `intel_job_locks`.
- **Cabeçalho `X-Addere-Client: web` no lugar do refresh no corpo (044)**: rejeitado. Sendo
  opcional, um script injetado faria o refresh sem ele e receberia o token do mesmo jeito. Ficou
  o `Origin`, atrás de uma flag.
