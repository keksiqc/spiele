import { env } from 'cloudflare:workers'
import { defineHandler } from 'nitro'
import { normalizeRoomId, ROOM_QUERY_PARAM } from '../../shared/game'

export default defineHandler(({ req, url }) => {
  const roomId = normalizeRoomId(url.searchParams.get(ROOM_QUERY_PARAM))
  if (!roomId)
    return new Response('A valid room ID is required.', { status: 400 })

  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket')
    return new Response('A WebSocket upgrade is required.', { status: 426 })

  // Nitro's Cloudflare adapter passes the original Workers Request through to the handler.
  return env.GAME_ROOMS.getByName(roomId).fetch(req as Request)
})
