# Plano 048: Monitor de disponibilidade da API e do painel, com o mês fechado por escrito — o item que falta para publicar o contrato

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte — não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- docs/billing/ apps/api/src/app.ts .github/workflows/keep-alive.yml`
> Se o item 3 de `docs/billing/README.md:28-30` já não diz "pendente", alguém
> já instalou um monitor: leia o que está registrado lá e reporte, em vez de
> criar outro.

## Status

- **Prioridade**: P1 — é um dos dois itens que ainda impedem publicar o
  contrato (`docs/billing/README.md:21-31`). Sem contrato, não há cobrança. O
  próprio aviso do contrato pede "medir algumas semanas antes de assinar o
  primeiro contrato": cada semana sem monitor atrasa a primeira assinatura.
- **Esforço**: S
- **Risco**: LOW — o monitor só faz um `GET` por minuto em `/health` e
  `/login`. Nada no código muda.
- **Depende de**: decisão do usuário sobre o serviço e a conta (passo 0)
- **Categoria**: infra / negócio
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não
- **Migration**: não

## Por que isso importa

O contrato (`docs/billing/contrato-licenca-de-uso-v1.md`) promete o seguinte:

- **§9.7:** "no mínimo, **99,5% de cada mês civil**", sem contar as janelas
  de manutenção comunicadas e as hipóteses do §9.1;
- **§9.8:** abaixo disso, a Empresa recebe crédito proporcional aos minutos
  fora do ar, abatido na fatura seguinte;
- **§9.10:** sem fatura seguinte, o crédito é pago por Pix.

Sem medir, a Addere não tem como provar a meta nem calcular o crédito.

99,5% de um mês de 30 dias são **216 minutos** fora do ar permitidos (cerca de
223 num mês de 31). É pouco: um deploy que falha e uma queda do banco num
mesmo mês já chegam perto.

Hoje só existe o `keep-alive.yml`, que dá um `curl` a cada 14 minutos, não
guarda nada e engole o erro (`|| echo "API warming up"`).

## Estado atual

- **`docs/billing/README.md:21-31`**, os itens que bloqueiam a publicação:

  ```
  3. o monitor de disponibilidade da API e do painel no ar, com histórico
     mensal, medindo há algumas semanas (ver "Disponibilidade e crédito") —
     **pendente**;
  ```

- **`docs/billing/README.md:103-119`**, "Disponibilidade e crédito (§9.7 a
  §9.10)":

  ```
  - **Monitor:** ainda não existe. O keep-alive do GitHub Actions a cada 14
    minutos não mede nem guarda histórico. Antes do primeiro contrato, um monitor
    externo precisa checar a API (`/health`) e o painel e guardar o histórico por
    mês civil, em horário de Brasília. Registrar aqui qual é o serviço e onde
    fica o histórico quando ele entrar.
  - **Fechar o mês:** no dia 1, somar os minutos fora do ar do mês anterior, sem
    as janelas de manutenção comunicadas antes e sem as hipóteses do §9.1.
    Disponibilidade = 1 − (minutos fora ÷ minutos do mês).
  - **Crédito:** abaixo de 99,5 %, crédito = minutos fora ÷ minutos do mês ×
    valor mensal da licença daquele mês. Lançado à mão como item `DISCOUNT`
    "Crédito por indisponibilidade" na fatura da competência seguinte (plano
    016), com os minutos na descrição.
  ```

- **Contrato:**
  - aviso no topo, item 3 (`contrato-licenca-de-uso-v1.md:77-82`): a API roda
    no plano `starter` do Render, "sem compromisso de disponibilidade do
    próprio Render";
  - §9.1 (linha 455): exclui falha de internet ou energia da Empresa, do ERP
    dela e dos endpoints de integração mantidos por ela, e caso fortuito;
  - §9.7 a §9.10: linhas 467 a 473.
- **`GET /health`** (`apps/api/src/app.ts:86-107`): não exige login e faz
  `SELECT 1` no banco. Devolve 200 com `{ status: 'ok', db: 'ok', … }` ou
  **503** com `db: 'unreachable'`.
  - Banco fora conta como API fora: sem banco, nada funciona;
  - `/health` **não** chama o Protheus, então falha do ERP do cliente (§9.1)
    não aparece como queda. É o comportamento certo.
- **URLs de produção:**
  - API: `https://api.addere.com.br` (`apps/mobile/eas.json:31`);
  - painel: `https://admin.addere.com.br` (`apps/api/src/lib/web-url.ts:6`,
    `apps/api/src/plugins/cors.ts:9`);
  - em 2026-12-11: `/health` → 200 em 0,85 s; `/login` do painel → 200 em
    0,56 s.
- **`.github/workflows/keep-alive.yml`:**

  ```yaml
  on:
    schedule:
      - cron: '*/14 * * * *'
    workflow_dispatch:
  # ...
        - name: Ping API Health
          run: curl --fail --silent "${{ secrets.API_URL }}/health" || echo "API warming up"
  ```

  O comentário de `app.ts:86-88` diz que o keep-alive é "pré-requisito dos
  jobs noturnos da Inteligência". Isso vem do tempo em que o serviço dormia.
  No plano `starter` do Render, ele não dorme.
- **Sentry:** já está em uso na API (`apps/api/src/lib/sentry.ts`), só para
  erros (`tracesSampleRate: 0`). Um monitor de uptime do Sentry não gasta
  cota de tracing.

## Impacto nos clientes

- **Quem é afetado:** nenhuma empresa vê diferença. O monitor faz 1 `GET` por
  minuto em `/health`, que é um `SELECT 1`, e em `/login` do painel, que é
  estático. É desprezível ao lado do tráfego normal.
- **Efeito de negócio:** é a medição que vai valer para **todas** as empresas
  com contrato. O número de cada mês sai daqui; o crédito de cada cliente
  também.
- **Pré-checagem do 019:** não se aplica. Nenhum dado de cliente é lido.
- **Ordem de publicação:**
  1. criar os monitores;
  2. merge da documentação;
  3. o usuário decide **quando** dar o item 3 por "feito": depois de "algumas
     semanas", segundo o próprio contrato. Sugestão: 4 semanas com o registro
     preenchido.
- **Como reverter:** pausar ou apagar os monitores; reverter o commit de
  documentação.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| A API responde | `curl -s -o /dev/null -w "%{http_code}\n" --max-time 20 https://api.addere.com.br/health` | `200` |
| O painel responde | `curl -s -o /dev/null -w "%{http_code}\n" --max-time 20 https://admin.addere.com.br/login` | `200` |
| Formatação da doc | `npx prettier --check --end-of-line auto docs/billing/README.md` | sem aviso (ou ignorado, se o 046 já entrou) |

## Escopo

**Dentro do escopo:**
- A configuração dos dois monitores no serviço escolhido. É conta externa:
  quem cria é o usuário, ou o executor **com autorização explícita** do
  operador (passo 0).
- `docs/billing/disponibilidade/MODELO.md` (criar)
- `docs/billing/disponibilidade/<AAAA-MM do mês corrente>.md` (criar, com o
  início da medição)
- `docs/billing/README.md`: o item 3 da lista e a seção "Disponibilidade e
  crédito"

**Fora do escopo** (NÃO toque):
- `docs/billing/contrato-licenca-de-uso-v1.md`: é o texto jurídico. O aviso
  do topo só muda quando o usuário der o item por resolvido.
- `apps/api/src/app.ts` e o `/health`: o endpoint já serve.
- **Apagar o `keep-alive.yml`:** só com confirmação do usuário (passo 4).
- Página pública de status: é decisão de produto, à parte.
- Calcular ou lançar crédito: é processo do fim do mês (plano 016), não deste
  plano.

## Fluxo de git

- Branch: `advisor/048-monitor-de-disponibilidade`, a partir de
  `origin/staging`.
- Commits em português, ex.:
  `docs(billing): monitor de disponibilidade no ar e modelo do fechamento mensal`.
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 0: o serviço e quem cria

Procure em `plans/README.md` a decisão do usuário. Se não houver, pergunte e
espere (PARADA). A recomendação é, nesta ordem:

1. **Sentry Uptime Monitoring:**
   - a conta já existe e já alerta erro da API;
   - checa a cada 1 minuto;
   - só abre incidente depois de falhas seguidas, configurável.

   Antes de decidir, confira no Sentry (Settings → Subscription) quantos
   monitores de uptime o plano atual inclui e o custo de cada um a mais.
   São 2 monitores.
2. **Better Stack Uptime:** plano gratuito com monitores de 3 minutos e
   página de status. Os de 1 minuto são pagos.
3. **UptimeRobot:** confira se o plano gratuito permite uso comercial antes
   de escolher. O intervalo gratuito é de 5 minutos.

O intervalo importa: com checagem a cada 5 minutos, cada queda é medida com
até 5 minutos de erro, numa margem de 216 minutos por mês. **Use 1 minuto.**

Registre também quem cria:

- o usuário, pelo painel do serviço;
- ou o executor, pelo conector ou pela API do serviço, **só** com
  autorização escrita do operador nesta sessão.

**Verificar**: o serviço e quem cria estão registrados.

### Passo 1: os dois monitores

Configuração, a mesma nos dois:

| Campo | API | Painel |
|---|---|---|
| Nome | `addere-api-producao` | `addere-painel-producao` |
| URL | `https://api.addere.com.br/health` | `https://admin.addere.com.br/login` |
| Método | `GET` | `GET` |
| Sucesso | status 200 | status 200 |
| Intervalo | 1 minuto | 1 minuto |
| Tempo limite | 10 s | 10 s |
| Abre incidente | 3 falhas seguidas (se o serviço permitir) | idem |
| Fecha incidente | 1 sucesso | idem |
| Alerta | e-mail do usuário (o mesmo dos alertas do Sentry) | idem |

- Não monitore o staging para o contrato. Se quiser, crie um terceiro
  monitor, separado e com outro nome, que não entra no fechamento.
- **Não** coloque cabeçalho, token nem credencial nos monitores: as duas URLs
  são públicas.

**Verificar**:
- os dois comandos `curl` da tabela dão `200`;
- no painel do serviço, os dois monitores aparecem "Up", com a primeira
  checagem registrada. Anote a **data e hora de início** (horário de
  Brasília).

### Passo 2: o modelo do fechamento mensal

Crie `docs/billing/disponibilidade/MODELO.md` com:

1. **Cabeçalho:**
   - mês (AAAA-MM), total de minutos do mês (43.200 para 30 dias, 44.640 para
     31, 40.320 para 28, 41.760 para 29);
   - meta: 99,5%; minutos permitidos = total × 0,005.
2. **Fonte:** serviço, nomes dos monitores, intervalo e o link do painel do
   serviço. Só o endereço; nunca token nem convite.
3. **Tabela de incidentes** (horário de Brasília):
   - monitor;
   - início;
   - fim;
   - minutos;
   - causa (do Sentry ou do Render);
   - se é exclusão do §9.1 (sim/não, e por quê);
   - se cai numa janela de manutenção comunicada (sim/não).
4. **Janelas de manutenção comunicadas:** data, início, fim e onde está a
   prova da comunicação (por exemplo, "e-mail de DD/MM para os administradores
   indicados"). Só vale janela comunicada **antes**.
5. **Cálculo:**
   - minutos fora = **união** dos intervalos fora da API e do painel, menos
     exclusões e janelas. Um minuto em que os dois caem conta uma vez;
   - disponibilidade = 1 − (minutos fora ÷ minutos do mês), com 3 casas
     decimais em porcentagem.
6. **Resultado:**
   - cumpriu ou não cumpriu;
   - se não cumpriu: "crédito = minutos fora ÷ minutos do mês × valor mensal da
     licença de cada empresa", com o lembrete de lançar o `DISCOUNT` "Crédito
     por indisponibilidade" na fatura da competência seguinte (plano 016), com
     os minutos na descrição;
   - para contrato encerrado, o §9.10 (Pix em até 30 dias).
7. **Fechado por / em:** quem fechou e a data (até o dia 5 do mês seguinte).

Depois, copie o modelo para `docs/billing/disponibilidade/<AAAA-MM>.md`, com o
mês corrente, e preencha o cabeçalho e a fonte, com a observação "medição
iniciada em DD/MM/AAAA HH:MM; minutos antes disso não medidos". Esse primeiro
mês é parcial e não vale para crédito, porque ainda não há contrato
publicado.

**Verificar**: `ls docs/billing/disponibilidade` → `MODELO.md` e o arquivo do
mês.

### Passo 3: o `docs/billing/README.md`

- **Item 3 da lista** (linhas 28–30): troque "— **pendente**" por
  "— **medindo desde DD/MM/AAAA** (serviço: <nome>; histórico em
  `docs/billing/disponibilidade/`). Dar por feito depois de algumas semanas
  de medição, a critério do dono do produto."
- **Seção "Disponibilidade e crédito",** item "Monitor" (linhas 105–109):
  troque o texto por:
  - o serviço;
  - os dois monitores e as URLs;
  - o intervalo de 1 minuto;
  - a regra de 3 falhas para abrir;
  - onde fica o histórico: no serviço, pelo tempo que o plano dele guarda, e
    em `docs/billing/disponibilidade/AAAA-MM.md`, para sempre;
  - quem recebe o alerta.
- **Item "Fechar o mês"** (linhas 110–112): acrescente "usando
  `docs/billing/disponibilidade/MODELO.md`; o arquivo do mês é o registro que
  vale se a Empresa questionar o crédito".

**Verificar**:
- `grep -n "pendente" docs/billing/README.md` não mostra mais o item 3. O
  item 1 continua pendente, e isso está certo;
- `grep -n "disponibilidade/" docs/billing/README.md` → pelo menos 2 linhas.

### Passo 4 (só com confirmação): o keep-alive

Com o monitor de 1 minuto no ar, o `keep-alive.yml` fica redundante: ele não
mede, e o serviço `starter` não dorme. Tirar o arquivo é **apagar arquivo**:

- se `plans/README.md` não registrar a confirmação do usuário, **não**
  apague. Registre na linha do 048: "keep-alive.yml redundante; apagar quando
  o usuário confirmar";
- com a confirmação:
  - `git rm .github/workflows/keep-alive.yml`;
  - no `app.ts:86-88`, troque "e pelo keep-alive (pré-requisito dos jobs
    noturnos da Inteligência)" por "e pelo monitor de disponibilidade (plano
    048)";
  - o segredo `API_URL` do GitHub pode ser apagado pelo usuário depois.

**Verificar** (com a confirmação):
`grep -rn "keep-alive" .github apps/api/src docs` → só registros históricos,
se houver.

## Plano de testes

- **Não há teste automatizado:** a prova é o monitor registrando.
- **Teste de alerta, com o usuário de acordo:** pause e retome o monitor do
  painel, ou aponte um terceiro monitor temporário para uma URL que devolve
  404. Confirme que o e-mail de alerta chega. Depois, apague o monitor
  temporário. **Não** derrube a API nem o painel de verdade para testar.

## Critérios de conclusão

- [ ] Passo 0: serviço e responsável registrados
- [ ] Dois monitores "Up", de 1 minuto, nas duas URLs de produção
- [ ] O alerta chega (teste do plano de testes)
- [ ] `docs/billing/disponibilidade/MODELO.md` e o arquivo do mês corrente existem
- [ ] `docs/billing/README.md`: item 3 "medindo desde …" e seção "Monitor" reescrita
- [ ] `git diff --stat origin/staging -- docs/billing/contrato-licenca-de-uso-v1.md` → vazio
- [ ] Linha do 048 atualizada em `plans/README.md`, com a data de início da
      medição e a sugestão de rever o item 3 depois de 4 semanas

## Condições de PARADA

- Não há decisão registrada sobre o serviço ou sobre quem cria os monitores.
- O serviço escolhido não permite checagem de 1 minuto no plano que o usuário
  aceita pagar. Reporte as opções: 3 ou 5 minutos com a margem de erro de
  cada, ou outro serviço.
- Alguma das URLs não devolve 200 no passo 1 (`/health` com 503 indica banco
  inacessível). Reporte na hora ao usuário: é uma queda real.
- O serviço pede para instalar agente, script ou SDK novo na API ou no
  painel. Este plano não muda código; isso seria outro plano.
- Para criar o monitor, seria preciso colar token, senha ou chave em algum
  arquivo do repositório.

## Notas de manutenção

- **Todo dia 1 (até o dia 5):** copie o `MODELO.md`, preencha com os
  incidentes do mês anterior e faça o commit. Sem esse arquivo, o crédito do
  §9.8 fica sem prova, para os dois lados.
- **Janela de manutenção** só vale se comunicada **antes** (§9.7). Comunique
  por e-mail aos administradores indicados e anote no arquivo do mês.
- **Se o domínio da API ou do painel mudar,** atualize os monitores no mesmo
  dia. Uma queda não medida não pode ser provada nem contestada.
- **Deploy no Render:** com o `healthCheckPath: /health`, o Render só troca a
  versão quando a nova responde. Deploy normal não deveria gerar incidente; se
  gerar, é sinal para investigar.
- **Plano `starter` do Render:** sem compromisso de disponibilidade (aviso do
  contrato). Se os primeiros meses ficarem perto de 99,5%, reveja o plano de
  hospedagem antes de assinar contratos maiores.
