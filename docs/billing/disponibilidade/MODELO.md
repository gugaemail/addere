# Disponibilidade — AAAA-MM

> Modelo do fechamento mensal da disponibilidade (§9.7 a §9.10 do contrato).
> Todo dia 1, até o dia 5, copie este arquivo para
> `docs/billing/disponibilidade/<AAAA-MM>.md` com o mês anterior, preencha e
> faça o commit. O arquivo do mês é o registro que vale se a Empresa questionar
> o crédito. Todos os horários são de Brasília.

## 1. Cabeçalho

| Campo                | Valor                                         |
| -------------------- | --------------------------------------------- |
| Mês                  | [AAAA-MM]                                     |
| Total de minutos     | [43.200 / 44.640 / 40.320 / 41.760]           |
| Meta                 | 99,5 % (§9.7)                                 |
| Minutos permitidos   | [total × 0,005] (216 em 30 dias, 223 em 31)   |
| Observação de início | [só no primeiro mês: "medição iniciada em …"] |

Total de minutos: 43.200 para 30 dias, 44.640 para 31, 40.320 para 28 e
41.760 para 29.

## 2. Fonte

| Campo     | Valor                                                          |
| --------- | -------------------------------------------------------------- |
| Serviço   | [nome do serviço de monitoramento]                             |
| Monitores | `addere-api-producao` (`https://api.addere.com.br/health`)     |
|           | `addere-painel-producao` (`https://admin.addere.com.br/login`) |
| Intervalo | [1 minuto]                                                     |
| Painel    | [endereço do painel do serviço]                                |

Só o endereço do painel: nunca token, senha nem link de convite.

## 3. Incidentes

| Monitor | Início (DD/MM HH:MM) | Fim (DD/MM HH:MM) | Minutos | Causa (Sentry ou Render) | Exclusão do §9.1? (sim/não, e por quê) | Em janela comunicada? (sim/não) |
| ------- | -------------------- | ----------------- | ------- | ------------------------ | -------------------------------------- | ------------------------------- |
|         |                      |                   |         |                          |                                        |                                 |

O §9.1 exclui falha de internet, rede ou energia da própria Empresa, dos
aparelhos dela, do ERP dela e dos endpoints de integração mantidos por ela, e
caso fortuito ou força maior. O `/health` não chama o Protheus: queda do ERP
do cliente não aparece aqui.

## 4. Janelas de manutenção comunicadas

| Data | Início | Fim | Prova da comunicação (ex.: "e-mail de DD/MM para os administradores indicados") |
| ---- | ------ | --- | ------------------------------------------------------------------------------- |
|      |        |     |                                                                                 |

Só vale janela comunicada **antes** de começar (§9.7).

## 5. Cálculo

- Minutos fora = **união** dos intervalos fora da API e do painel, menos as
  exclusões do §9.1 e as janelas comunicadas. Um minuto em que os dois caem
  conta uma vez.
- Disponibilidade = 1 − (minutos fora ÷ minutos do mês), em porcentagem com 3
  casas decimais.

| Campo           | Valor      |
| --------------- | ---------- |
| Minutos fora    | [n]        |
| Disponibilidade | [99,xxx %] |

## 6. Resultado

- [ ] Cumpriu a meta de 99,5 %.
- [ ] Não cumpriu. Crédito de cada empresa = minutos fora ÷ minutos do mês ×
      valor mensal da licença dela naquele mês (§9.8). Lançar à mão como item
      `DISCOUNT` "Crédito por indisponibilidade" na fatura da competência
      seguinte (plano 016), com os minutos na descrição.
- [ ] Contrato encerrado sem fatura seguinte: pagar o crédito por Pix, para
      conta de titularidade da Empresa, em até 30 dias do encerramento
      (§9.10), e guardar o comprovante.

## 7. Fechamento

| Fechado por | Fechado em (até o dia 5 do mês seguinte) |
| ----------- | ---------------------------------------- |
|             |                                          |
