# Plano 043: O self-check passa a cobrar exatidão de contagens, dias e posições

> **Instruções para o executor**: siga este plano passo a passo. Rode cada
> comando de verificação e confirme o resultado esperado antes de ir para o
> passo seguinte. Se acontecer qualquer coisa listada em "Condições de PARADA",
> pare e reporte; não improvise. Ao terminar, atualize a linha de status deste
> plano em `plans/README.md`.
>
> **Checagem de deriva (rode primeiro)**:
> `git diff --stat 38ad87e..HEAD -- apps/api/src/modules/intelligence/agent/self-check.ts apps/api/src/modules/intelligence/agent/__tests__/ apps/api/src/modules/intelligence/agent/plan-summary.job.ts apps/api/src/lib/env.ts`
> Se `numberMatches` (hoje em `self-check.ts:277-282`) mudou, releia a função
> e as duas chamadas dela antes de seguir. Se o corpus ganhou casos, eles
> entram na prova do passo 3.

## Status

- **Prioridade**: P3
- **Esforço**: S
- **Risco**: MED. Uma regra mais dura no self-check derruba mais textos para
  "só-motor" (o texto do motor, sem IA). Esse é o lado seguro do erro, porque
  ninguém recebe número inventado, mas é perda de qualidade visível. Por isso a
  regra nasce desligada e só liga depois do eval.
- **Depende de**: 019 (seção `043`, para saber que modelos estão em uso)
- **Categoria**: correctness / IA
- **Planejado em**: commit `38ad87e` (`origin/staging`), 2026-12-11
- **Toca o app**: não. O app mostra o texto que a API devolve; muda só quantos
  textos chegam da IA e quantos do motor.
- **Migration**: não

## Por que isso importa

O self-check confere se todo número que a IA escreveu existe nos fatos. A
tolerância de arredondamento é `Math.max(1, |fato| * 1%, folga)`. O `1` do
`max` vale para **qualquer** fato, então todo inteiro pequeno ganha ±1:

- "C1 está **42** dias sem comprar" passa quando o fato é 41;
- "C2 tem **2** títulos vencidos" passa quando o fato é 1;
- no resumo do dia, os fatos globais incluem **todas as posições** do roteiro,
  de 1 até N (`plan-summary.job.ts:129-131`). Com ±1, **qualquer** inteiro de 0
  a N+1 "existe nos fatos". Num roteiro de 8 paradas, "7 pedidos parados", "5
  dias" e "3 visitas" passam todos, venham de onde vierem.

Para valor em reais, o arredondamento faz sentido: R$ 1.512 citado contra
R$ 1.500 está dentro de 1%. Para contagem, dia e posição, não existe
arredondamento: 42 dias não é um jeito de escrever 41.

## Estado atual

- `apps/api/src/modules/intelligence/agent/self-check.ts`:
  - `:28-40`: `SelfCheckFacts`. `numbers` e `customers[].numbers` são
    `number[]`, **sem tipo** (o fato não diz se é dinheiro, contagem ou dia);
  - `:219-223`: `CitedNumber { value, slack }`. O `slack` só é maior que 0
    para valor com multiplicador ("15 mil", "2,5k"); algarismo por extenso
    ("sete") tem `slack: 0`;
  - `:227-228`: o `NUMBER_PATTERN`;
  - `:238-264`: o `citedNumbers`;
  - `:277-282`:
    ```ts
    function numberMatches(cited: CitedNumber, facts: number[]): boolean {
      return facts.some((fact) => {
        const tolerance = Math.max(1, Math.abs(fact) * 0.01, cited.slack) // arredondamento (§5.2)
        return Math.abs(cited.value - fact) <= tolerance
      })
    }
    ```
  - **duas chamadas**:
    - `:353`, a regra 3, "número fora dos fatos";
    - `:366`, "número de outro cliente em Cx", que usa
      `numberMatches(cited, allNumbers) && !numberMatches(cited, allowed)`.
- **De onde vêm os fatos**:
  - `agent/plan-summary.job.ts:115-139`:
    - por cliente: o valor previsto e os números do motivo curto (`"Compra a
      cada 30 dias, está no dia 45"`);
    - globais: o total de paradas, **as posições**, o gap da meta e o total
      previsto;
  - `eval/eval.service.ts:129-139`: um cliente só, com os números dele
    (`customerNumbers`);
  - `agent/agent.service.ts:206`: acrescenta `premiseNumbers` do system.
- **Testes**:
  - `agent/__tests__/self-check.test.ts:58-61`, "tolera arredondamento (1%)":
    fato 1500, citar 1.512 passa e 1.600 não. **Este teste tem de continuar
    passando**;
  - `agent/__tests__/self-check.corpus.test.ts`: `MUST_FAIL` (um texto por
    furo conhecido) e `MUST_PASS` (respostas boas). O cabeçalho diz que "regra
    que derrubar uma delas não entra". As fixtures `portfolio`,
    `blockedBriefing`, `newBriefing` e `tape` ficam em `:10-42`.
- **Onde se vê o efeito**:
  - `agent/call-stats.ts`: taxa de só-motor por tipo de texto (24 horas e 7
    dias), com os motivos mais comuns. Acima de 50% em 24 horas
    (`call-stats.ts:19`), dispara alarme. A tela é Inteligência › Saúde;
  - o `reason` de cada chamada fica em `IntelLlmCall.reason`.
- **O eval**:
  - `npm run intel:eval -w @addere/api -- --company <id> --model <id>`;
  - só roda com `ANTHROPIC_API_KEY`, que existe **só na produção** (Shell do
    Render). A staging não tem chave;
  - a referência do Haiku 5.5 em 03/12/2026 foi 96% (25 de 26);
  - o custo entra no mês da empresa como `eval`
    (`docs/intelligence/README.md:225-237`).
- `apps/api/src/lib/env.ts:40`: o molde de flag
  (`BILLING_JOBS_ENABLED: z.enum(['true', 'false']).default('false')`).

## Impacto nos clientes

- **Quem é afetado**: as empresas com `intelligenceEnabled = true`, nos textos
  da IA: o resumo do "Hoje", o briefing do cliente e a sugestão de mensagem.
  Quem roda **Haiku** sente mais, porque ele erra mais na citação.
- **O que muda de forma visível**: o texto que hoje sai da IA com um número
  vizinho ao verdadeiro passa a ser rejeitado. A IA tenta de novo (o agente já
  regenera uma vez) e, se errar de novo, o vendedor vê o texto do motor, com
  os números certos. **Nenhum número errado passa a aparecer**: a mudança só
  troca texto de IA por texto do motor.
- **O que não muda**:
  - valores em reais a partir de R$ 1.000;
  - qualquer número com casa decimal nos fatos;
  - valores abreviados ("15 mil").

  Os três continuam com a tolerância de hoje.
- **Compatibilidade com o app antigo**: total. O formato da resposta não
  muda.
- **Pré-checagem do plano 019**: no Shell do Render, rode
  `npm run impact:check -w @addere/api -- --section 043` e cole a saída no PR.
  A seção nunca marca `ATENÇÃO`: ela lista `intelligenceEnabled` e `llmModel`
  por empresa. Use a lista para saber **quais modelos** passam pelo eval do
  passo 5: o padrão, mais cada `llmModel` diferente que aparecer.
- **Ordem de publicação**:
  1. Deploy da API com `INTEL_SELFCHECK_STRICT_INTEGERS=false` (o padrão).
     Nada muda.
  2. No Shell do Render (produção), rode o eval do passo 5, **na mesma
     sessão**: primeiro com a flag desligada (a base do dia), depois ligada,
     só para aquele comando. O servidor continua desligado.
  3. Se passar no critério do passo 5, ligue `INTEL_SELFCHECK_STRICT_INTEGERS=true`
     nas variáveis do Render (produção). O Render reinicia, sem build.
  4. Acompanhe a Saúde por 48 horas (ver "Notas de manutenção").
- **Como reverter**: `INTEL_SELFCHECK_STRICT_INTEGERS=false` no Render. Volta
  em um minuto, sem deploy. O `git revert` do commit só é necessário se o
  código em si tiver defeito.

## Comandos que você vai precisar

| Para quê | Comando | Esperado quando dá certo |
|---|---|---|
| Testes do self-check | `cd apps/api && npx vitest run src/modules/intelligence/agent/__tests__/self-check` | todos passam |
| Testes da API | `cd apps/api && npx vitest run` | todos passam (1706 na base, mais os novos) |
| Tipos | `npm run type-check` (raiz) | exit 0 |
| Lint | `npm run lint` (raiz) | exit 0 |
| Eval, base (Shell do Render) | `npm run intel:eval -w @addere/api -- --company ID --model MODELO` | `[eval] APROVADO` ou `REPROVADO`, com a taxa |
| Eval, regra nova (Shell do Render) | `INTEL_SELFCHECK_STRICT_INTEGERS=true npm run intel:eval -w @addere/api -- --company ID --model MODELO` | idem |

No Shell do Render, troque `ID` e `MODELO` pelos valores. Nunca digite `<id>`
literal: o bash lê `<` como redirecionamento.

## Escopo

**Dentro do escopo**:

- `apps/api/src/modules/intelligence/agent/self-check.ts`: `numberMatches`,
  as duas chamadas e um parâmetro de opções em `selfCheck`
- `apps/api/src/modules/intelligence/agent/__tests__/self-check.test.ts`
- `apps/api/src/modules/intelligence/agent/__tests__/self-check.corpus.test.ts`
- `apps/api/src/lib/env.ts` e `apps/api/.env.example`: a flag

**Fora do escopo**:

- Dar tipo aos fatos (`{ value, kind: 'money' | 'count' }`). Seria mais
  preciso, mas mexe nos três produtores de fatos e nos prompts. Ver
  "Decisões registradas".
- `customerFacingViolations`, as regras de bloqueado e de cliente novo, e a
  linha de frescor.
- O prompt. Este plano não pede à IA para escrever diferente; ele só para de
  aceitar o que já era errado.

## Fluxo de git

- Branch: `advisor/043-self-check-inteiros-exatos`, a partir de
  `origin/staging`.
- Commits em português. Exemplos:
  - `test(ia): corpus com o dia e a contagem vizinhos do fato`;
  - `fix(ia): self-check cobra inteiro exato abaixo de mil, atrás de flag`.
- PR direto para `staging`.
- NÃO faça push nem abra PR a menos que o operador tenha mandado.

## Passos

### Passo 1: os casos novos do corpus, antes da regra

Em `self-check.corpus.test.ts`, crie uma lista nova, separada:
`MUST_FAIL_STRICT`. Ela tem o mesmo formato de `MUST_FAIL`, mas só vale com a
regra nova ligada:

```ts
// Inteiro vizinho do fato (plano 043): com ±1, passava
const MUST_FAIL_STRICT: Array<[string, string, SelfCheckFacts, string]> = [
  ['dia vizinho do fato', 'C1 está 42 dias sem comprar.', portfolio, 'número fora dos fatos: 42'],
  ['contagem de outro cliente vizinha da própria', 'C2 tem 2 títulos vencidos.', portfolio, 'número de outro cliente em C2: 2'],
  [
    'posição vizinha no resumo',
    'Comece pela parada 9.',
    { ...portfolio, numbers: [...portfolio.numbers, 1, 2, 3, 4, 5, 6, 7, 8] },
    'número fora dos fatos: 9',
  ],
]
```

Crie também `MUST_PASS_STRICT`, com textos bons que a regra nova **não** pode
derrubar:

- **percentual com casa decimal arredondado**: `'A carteira caiu 24% no
  mês.'`, com `{ ...portfolio, numbers: [...portfolio.numbers, 23.5] }`;
- **valor abaixo de mil com centavos, citado redondo**: `'C2 tem 1 título de
  R$ 873 vencido há 35 dias.'`, com C2 tendo `873.4` no lugar de `900`;
- **valor acima de mil arredondado**: `'Faltam R$ 4.480 para a meta.'` contra
  o gap 4500, dentro de 1%.

**Verificar**: os novos `MUST_FAIL_STRICT` **falham** na regra atual. É a
prova de que o furo existe. Rode-os com a regra de hoje e confirme que o
`selfCheck` devolve `ok: true` para os três. Anote isso no PR e só então siga.

### Passo 2: a regra, atrás de uma opção

Em `self-check.ts`:

```ts
/**
 * Inteiro abaixo de mil nos fatos é contagem, dia, posição ou percentual
 * redondo: citado sem "mil"/"k", tem de ser exato (plano 043). Dinheiro a
 * partir de mil, fato com casa decimal e valor abreviado seguem com a folga.
 */
const EXACT_INTEGER_BELOW = 1000

function numberMatches(cited: CitedNumber, facts: number[], strictIntegers: boolean): boolean {
  return facts.some((fact) => {
    if (
      strictIntegers &&
      cited.slack === 0 &&
      Number.isInteger(fact) &&
      Math.abs(fact) < EXACT_INTEGER_BELOW
    ) {
      return cited.value === fact
    }
    const tolerance = Math.max(1, Math.abs(fact) * 0.01, cited.slack) // arredondamento (§5.2)
    return Math.abs(cited.value - fact) <= tolerance
  })
}
```

- `selfCheck(text, facts, opts: { strictIntegers?: boolean } = {})`. O padrão
  é `opts.strictIntegers ?? env.INTEL_SELFCHECK_STRICT_INTEGERS === 'true'`.
  Passe o valor às duas chamadas (`:353` e `:366`).
- `self-check.ts` hoje não importa `env`. Importe de `../../../lib/env`. O
  ambiente de teste nasce com `'false'`, então os testes atuais continuam na
  regra antiga sem mudar nada.
- Em `lib/env.ts`, ao lado das flags:
  `INTEL_SELFCHECK_STRICT_INTEGERS: z.enum(['true', 'false']).default('false')`.
- Em `apps/api/.env.example`, no bloco da Inteligência:
  ```
  # Self-check cobra exatidão de inteiros abaixo de mil (dias, contagens,
  # posições) — plano 043. Ligue depois do eval com e sem a flag.
  INTEL_SELFCHECK_STRICT_INTEGERS=false
  ```

**Verificar**: `npx vitest run src/modules/intelligence/agent/__tests__/self-check`
passa **sem** mudar nenhum teste existente.

### Passo 3: o corpus inteiro na regra nova

No `self-check.corpus.test.ts`, acrescente:

- um `describe('com inteiros exatos (plano 043)')` que roda `MUST_FAIL`,
  `MUST_PASS`, `MUST_FAIL_STRICT` e `MUST_PASS_STRICT` com
  `{ strictIntegers: true }`;
- um `describe('regra antiga (flag desligada)')` que roda os três
  `MUST_FAIL_STRICT` com `{ strictIntegers: false }` e espera `ok: true`.
  Isso prova que, desligada, nada muda.

Em `self-check.test.ts`, um caso a mais: "tolera arredondamento (1%)" com
`{ strictIntegers: true }` continua passando, porque 1500 está acima de mil.

**Verificar**:

- todos os `MUST_PASS` antigos passam com a regra ligada;
- `cd apps/api && npx vitest run` passa;
- `npm run type-check` e `npm run lint` saem com 0.

Se algum `MUST_PASS` antigo cair com a regra ligada, é PARADA: o cabeçalho do
corpus diz que regra que derruba resposta boa não entra. Reporte qual caso, e
não mude o caso para fazer passar.

### Passo 4: o PR e o deploy desligado

Abra o PR (se o operador mandou). Depois do merge, a API sobe com a flag
desligada. Confirme no Render que `INTEL_SELFCHECK_STRICT_INTEGERS` **não**
está definida ou está `false`.

### Passo 5: o portão do eval (Shell do Render, produção)

Para cada modelo da lista da seção `043` (o padrão mais cada `llmModel`
diferente), escolha uma empresa que tenha casos congelados e rode, nesta
ordem e na mesma sessão:

1. o eval base (flag desligada);
2. o eval com a regra nova (`INTEL_SELFCHECK_STRICT_INTEGERS=true` na frente
   do comando).

Use sempre `--model` explícito. O resultado de um teste com modelo diferente
do da empresa não é gravado nos casos congelados.

**Critério**, por modelo:

- a taxa com a regra nova cai **no máximo 4 pontos percentuais** em relação
  à base **do mesmo dia**. Com 26 casos, isso é **no máximo 1 caso** a menos;
- os casos que caíram só podem ter caído por "número fora dos fatos" ou
  "número de outro cliente". O `[eval]` imprime o motivo e o texto de cada
  tentativa.

Cole no PR as duas linhas de resumo de cada modelo e os motivos dos casos que
mudaram. **Não cole** os textos completos: eles têm dado de cliente, ainda
que pseudonimizado.

Para comparar, a referência histórica é 96% (25 de 26) para o Haiku 5.5, em
03/12/2026. Ela não é o critério: o eval varia de um dia para outro, e por
isso a comparação é com a base do mesmo dia.

### Passo 6: ligar

Passou no critério para todos os modelos? Então:

1. defina `INTEL_SELFCHECK_STRICT_INTEGERS=true` no Render (produção);
2. registre no PR a data e a hora em que ligou.

## Plano de testes

- **Corpus**:
  - `MUST_FAIL_STRICT` (3 casos) reprovam pelo motivo certo com a regra nova
    e passam com a antiga;
  - `MUST_PASS_STRICT` (3 casos) e todo o `MUST_PASS` antigo passam com a
    regra nova.
- `self-check.test.ts`: o teste de 1% continua, e ganha a variante com a regra
  ligada.
- **Eval** com chave, por modelo em uso: a base e a regra nova na mesma sessão.
- **Verificação final**: `cd apps/api && npx vitest run` passa, e `npm run
  type-check` e `npm run lint` saem com 0.

## Critérios de conclusão

- [ ] O PR registra que os `MUST_FAIL_STRICT` passavam na regra antiga (o furo existia)
- [ ] Com a regra ligada, o corpus inteiro passa (os `MUST_PASS` antigos inclusive)
- [ ] Desligada, nada muda (o `describe` da regra antiga passa)
- [ ] Eval de cada modelo em uso: a queda com a regra nova é de no máximo 1 caso, colada no PR
- [ ] Flag ligada em produção, com data no PR
- [ ] Linha do 043 atualizada em `plans/README.md`

## Condições de PARADA

- Um `MUST_PASS` antigo cai com a regra ligada (passo 3).
- No eval, algum modelo perde mais de 1 caso (mais de 4 pontos percentuais)
  com a regra nova, ou perde um caso por um motivo que não seja de número.
- Nas 48 horas depois de ligar, a taxa de só-motor de algum tipo de texto sobe
  mais de 10 pontos percentuais em relação aos 7 dias anteriores, ou o alarme
  de `call-stats.ts` (mais de 50% em 24 horas) dispara. Desligue a flag e
  reporte os motivos mais comuns da tela Saúde.

## Decisões registradas

- **"Inteiro abaixo de mil" em vez de dar tipo aos fatos.** O fato não diz se
  é dinheiro ou contagem. Abaixo de mil, os inteiros dos fatos são, na
  prática, dias, contagens, posições e percentuais. Dinheiro aparece com
  centavos (não é inteiro) ou acima de mil. O caso que perde é o valor em
  reais **inteiro e abaixo de mil**, citado arredondado, como R$ 870 para um
  fato R$ 873,00. Ele passa a ser rejeitado. Se o eval mostrar que isso
  acontece, a saída é dar tipo aos fatos, num plano próprio.
- **Flag em vez de deploy direto.** O eval só roda onde há chave, e a chave só
  existe em produção. A flag permite medir a regra nova no Shell, num
  processo isolado, sem expor o servidor a ela antes da medição.

## Notas de manutenção

- **Nas 48 horas depois de ligar**: abra Inteligência › Saúde e compare a taxa
  de só-motor de cada tipo de texto com a semana anterior. Os motivos novos
  esperados são "número fora dos fatos" e "número de outro cliente". Os
  números nos motivos aparecem trocados por `N`.
- **Depois de duas semanas estáveis**: um PR pequeno pode tirar a flag e
  deixar a regra nova como a única. Nesse PR, o `describe('regra antiga')` sai.
- Caso real que escapar ou cair sem motivo vai para o corpus, como manda o
  cabeçalho dele.
