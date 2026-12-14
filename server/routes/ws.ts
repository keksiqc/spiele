import { env } from 'cloudflare:workers'
import { defineHandler } from 'nitro'
import { roomIdFromUrl } from '../game/room'

export default defineHandler(({ req }) => {
  const roomId = roomIdFromUrl(req.url)
  if (!roomId)
    return new Response('A valid room ID is required.', { status: 400 })

  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket')
    return new Response('A WebSocket upgrade is required.', { status: 426 })

  return env.GAME_ROOMS.getByName(roomId).fetch(req)
})
