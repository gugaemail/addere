// Eval de regressão do agente via CLI (E6):
//   npm run intel:eval -w @addere/api -- [--company <id>] [--model <id>]
// Requer DB acessível; sem ANTHROPIC_API_KEY os casos ficam SKIPPED.
// Carrega o .env como o server.ts faz — sem isso o schema de env recusa a
// partida e o comando documentado não roda fora de um shell já exportado.
import 'dotenv/config'
import { prisma } from '@addere/db'
import { LLM_MODEL_IDS } from '@addere/types'
import { env } from '../src/lib/env'
import { runEval } from '../src/modules/intelligence/eval/eval.service'

function argValue(flag: string): string | undefined {
  const at = process.argv.indexOf(flag)
  return at > -1 ? process.argv[at + 1] : undefined
}

async function main() {
  // --model roda o mesmo teste do "Rodar teste" da ficha de custo, mas imprime
  // o texto reprovado — o painel mostra só o motivo. Sem ele, o modelo da empresa
  const model = argValue('--model')
  if (model !== undefined && !(LLM_MODEL_IDS as readonly string[]).includes(model)) {
    throw new Error(`modelo desconhecido: ${model} — use um de: ${LLM_MODEL_IDS.join(', ')}`)
  }

  const companyId = argValue('--company')
  const company = companyId
    ? await prisma.company.findUniqueOrThrow({ where: { id: companyId } })
    : await prisma.company.findFirstOrThrow({ where: { active: true } })

  console.log(
    `[eval] empresa: ${company.name} · modelo: ${model ?? company.llmModel ?? env.INTEL_LLM_MODEL}`
  )
  const summary = await runEval(company, { model })
  // O que não passou de primeira, com a resposta reprovada — decide se o ajuste
  // é na regra do self-check ou no prompt
  for (const item of summary.notFirst) {
    console.log(`\n[eval] ${item.kind} ${item.status} → ${item.result}`)
    item.rejected.forEach((r, i) => {
      console.log(`  tentativa ${i + 1}: ${r.violations.join(' | ')}`)
      console.log(`    ${r.text.replace(/\n/g, ' / ')}`)
    })
  }

  // Placar por último: com os casos impressos antes, ele é o que fica na tela
  const ran = summary.total - summary.skipped
  const firstPct = ran > 0 ? Math.round((summary.passedFirst / ran) * 100) : 0
  console.log(`\n[eval] promptVersion=${summary.promptVersion}`)
  console.log(
    `[eval] total=${summary.total} pass=${summary.passed} (de primeira=${summary.passedFirst} = ${firstPct}%, ` +
      `na regeneração=${summary.passedRetry}) fail=${summary.failed} ` +
      `(bloqueado=${summary.blockedFailed}) skip=${summary.skipped}`
  )
  // Critério do plano 012: zero falha em BLOCKED e ≥ 90 % de primeira.
  // Tudo SKIPPED também reprova — não testou nada.
  console.log(`[eval] ${summary.approved ? 'APROVADO' : 'REPROVADO'}`)
  if (!summary.approved) process.exitCode = 1
}

main()
  .catch((err) => {
    console.error('[eval] FALHOU:', (err as Error).message)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
