const path = require('path')

// Jest do app (até o plano 041 ficava no package.json). O `react` é o que o
// Node resolve a partir do app, como no metro.config.js: apps/mobile/node_modules
// enquanto o mobile tiver cópia própria, ou o da raiz quando o npm deduplicar
// (plano 041: painel e app na mesma 19.1.0). O caminho fixo
// `<rootDir>/node_modules/react` deixou de existir com a deduplicação. O mapa
// explícito também vence o que o jest-expo deriva do `paths` do tsconfig, que
// aponta `react` para o @types/react.
const localReact = path.dirname(require.resolve('react/package.json', { paths: [__dirname] }))

module.exports = {
  preset: 'jest-expo',
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|@sentry/.*|native-base|react-native-svg|zustand)',
  ],
  moduleNameMapper: {
    '^react$': localReact,
    '^react/(.*)$': `${localReact}/$1`,
    '^@addere/types$': '<rootDir>/../../packages/types/src/index.ts',
  },
}
