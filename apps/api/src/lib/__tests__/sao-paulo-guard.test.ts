// Teste-guarda do plano 037: dia, mês ou hora de São Paulo saem de
// @addere/types (SAO_PAULO_TZ, saoPaulo*, zonedParts) — no app, via
// src/utils/calendar.ts. Literal de fuso ou '-03:00' fixo em código da API,
// do painel, do app ou dos tipos falha aqui, apontando arquivo:linha.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

// apps/api/src/lib/__tests__ → raiz do monorepo (5 níveis)
const ROOT = resolve(__dirname, '../../../../..')

const SCANNED = [
  'apps/api/src',
  'apps/web/src',
  'apps/mobile/src',
  'apps/mobile/app',
  'packages/types/src',
]
const SKIPPED_DIRS = new Set(['node_modules', '.next', '__tests__'])
const ALLOWED = new Set([join('packages', 'types', 'src', 'sao-paulo.ts')])

const PATTERNS = [/['"`]America\/Sao_Paulo['"`]/, /-03:00['"`]/]

function sourceFiles(dir: string): string[] {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  const files: string[] = []
  for (const name of entries) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (!SKIPPED_DIRS.has(name)) files.push(...sourceFiles(full))
    } else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) {
      files.push(full)
    }
  }
  return files
}

function findTimeZoneLiterals(root: string): string[] {
  const hits: string[] = []
  for (const base of SCANNED) {
    for (const file of sourceFiles(join(root, base))) {
      const rel = relative(root, file)
      if (ALLOWED.has(rel)) continue
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (PATTERNS.some((p) => p.test(line))) {
            hits.push(`${rel.split(sep).join('/')}:${i + 1}`)
          }
        })
    }
  }
  return hits
}

describe('fuso de São Paulo num lugar só', () => {
  it('a raiz do monorepo é a pasta certa', () => {
    expect(statSync(join(ROOT, 'packages', 'types', 'src', 'sao-paulo.ts')).isFile()).toBe(true)
  })

  it('nenhum literal de fuso fora de packages/types/src/sao-paulo.ts', () => {
    const hits = findTimeZoneLiterals(ROOT)
    expect(
      hits,
      `Use SAO_PAULO_TZ / saoPaulo* de @addere/types (plano 037):\n${hits.join('\n')}`
    ).toEqual([])
  })
})
