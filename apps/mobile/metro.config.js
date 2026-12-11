const { getDefaultConfig } = require('expo/metro-config')
const path = require('path')

const projectRoot = __dirname
const workspaceRoot = path.resolve(projectRoot, '../..')

const config = getDefaultConfig(projectRoot)

// Observa todo o monorepo
config.watchFolders = [workspaceRoot]

// Resolve pacotes primeiro em apps/mobile/node_modules, depois na raiz
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
]

// Força `react` a sempre resolver para o React do app, mesmo quando o require
// vem de dentro de root/node_modules (ex: react-native). extraNodeModules não tem
// prioridade sobre a hierarquia de node_modules para arquivos dentro de
// root/node_modules; resolveRequest garante interceptação total.
//
// NÃO REMOVA sem repetir a prova abaixo. Até o plano 041 havia dois Reacts no
// monorepo (18.3.1 do painel na raiz e 19.1.0 do app em apps/mobile), e sem este
// bloco o require de dentro do react-native resolvia para o 18 e o app quebrava
// em runtime, não no type-check. Desde o 041 painel e app estão na mesma 19.1.0
// exata e o npm deixa uma cópia só, na raiz: o bloco ficou como rede de proteção
// para o dia em que as versões se separarem de novo.
//
// Prova: em 11/12/2026 (plano 041) o bundle exportado contém uma única versão de
// React, a 19.1.0. Para reconferir depois de mexer aqui ou no React:
//   npx expo export --platform android --output-dir <dir>
//   grep -a -o -F 18.3.1 <dir>/_expo/static/js/android/*.hbc   # tem de vir vazio
//   grep -a -c -F 19.1.0 <dir>/_expo/static/js/android/*.hbc   # maior que 0
//
// O React que o Node resolveria a partir do app: apps/mobile/node_modules
// enquanto o mobile tiver cópia própria, ou o da raiz quando o npm deduplicar
// (plano 041: painel e app na mesma 19.1.0). Caminho fixo quebrava o bundle
// no dia em que a pasta local sumisse.
const localReact = path.dirname(require.resolve('react/package.json', { paths: [projectRoot] }))

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'react' || moduleName.startsWith('react/')) {
    const subPath = moduleName === 'react' ? 'index.js' : moduleName.slice('react/'.length)
    return {
      filePath: path.join(localReact, subPath + (subPath.endsWith('.js') ? '' : '.js')),
      type: 'sourceFile',
    }
  }
  return context.resolveRequest(context, moduleName, platform)
}

module.exports = config
