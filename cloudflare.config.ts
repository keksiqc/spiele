import { bindings, defineConfig, exports as workerExports } from 'cf/config'

export default defineConfig({
  worker: {
    name: 'spiele',
    entrypoint: './.output/server/index.mjs',
    compatibilityDate: '2026-09-07',
    compatibilityFlags: ['nodejs_compat'],
    env: {
      ASSETS: bindings.assets(),
    },
    exports: {
      GameRoom: workerExports.durableObject({ storage: 'sqlite' }),
    },
    observability: {
      enabled: true,
    },
  },
})
