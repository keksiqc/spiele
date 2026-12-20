import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

/** Nuxt builds the application first; this packages its Worker and public assets. */
export default defineConfig({
  plugins: [
    cloudflare(),
  ],
  publicDir: '.output/public',
})
