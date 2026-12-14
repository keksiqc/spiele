import { defineEventHandler } from 'nuxt/server'

export default defineEventHandler(() => ({
  roomState: 'durable-object',
  websocketMode: 'crossws-cloudflare',
}))
