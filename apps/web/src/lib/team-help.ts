// Dicas do (i) da tela Equipe em campo — testadas em __tests__/team-help.test.ts.
// Os textos descrevem as regras da API; mudou lá, muda aqui:
// - status: computeCustomerSignal e computeDegradedSignal (engine/signals.ts e
//   engine/degraded.ts), com os padrões de DEFAULT_INTEL_PARAMETERS;
// - números do vendedor: buildTeamReport (manager/team.ts) e loadPortfolio
//   (manager/manager.service.ts).
// As premissas mudam por empresa e por segmento, e o gerente nem sempre tem
// acesso a elas: por isso os textos citam só o valor padrão, lido dos próprios
// defaults do motor.
import { DEFAULT_INTEL_PARAMETERS, type CustomerStatus } from '@addere/types'

const P = DEFAULT_INTEL_PARAMETERS
// 2 → "2"; 1.5 → "1,5"
const factor = (n: number) => String(n).replace('.', ',')

export const PORTFOLIO_STATUS_HELP: Record<CustomerStatus, string> = {
  ON_CYCLE:
    'Compra no ritmo de sempre: a última compra ainda está dentro do ciclo dele, o intervalo típico entre os pedidos dos últimos 12 meses.',
  LATE: 'Já passou do ciclo de compra dele, mas ainda não chegou a risco. Bom momento para um contato.',
  AT_RISK: `Está muito além do ciclo de compra ou há muitos dias sem comprar (o padrão é ${factor(P.risk_factor)} vezes o ciclo ou ${P.risk_days} dias). Pode ser perdido se ninguém agir.`,
  INACTIVE: `Sem compra há mais tempo que o limite de cliente ativo das Premissas (o padrão é ${P.active_days} dias).`,
  NEW: `Nunca comprou ou tem poucos pedidos nos últimos 12 meses (o padrão é menos de ${P.cycle_min_orders}), então ainda não dá para calcular o ciclo de compra.`,
  BLOCKED:
    'Bloqueado no cadastro do Protheus, com título vencido ou com o limite de crédito estourado. Este status vale acima de todos os outros.',
}

export type TeamMetric =
  'planned' | 'done' | 'adherence' | 'visitPositivation' | 'portfolioPositivation'

export const TEAM_METRIC_HELP: Record<TeamMetric, string> = {
  planned:
    'Visitas do plano do dia, somadas no período escolhido (Hoje, Semana ou Mês). As que o vendedor tirou do plano não contam.',
  done: 'Visitas registradas no período, pela chegada ou pelo pedido, incluindo as feitas fora do plano.',
  adherence:
    'Visitas realizadas divididas pelas previstas. Pode passar de 100% quando o vendedor visita clientes fora do plano.',
  visitPositivation:
    'Das visitas com resultado registrado, quantas terminaram em pedido. Visita ainda sem resultado não entra na conta.',
  portfolioPositivation:
    'Dos clientes ativos da carteira, quantos já compraram no mês. Conta o mês inteiro mesmo quando o período escolhido é Hoje ou Semana.',
}
