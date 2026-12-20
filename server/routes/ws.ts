import type { GameRoom } from '../game/durable-room'
import { exports as workerExports } from 'cloudflare:workers'
import { defineHandler } from 'nitro'
import { normalizeRoomId, ROOM_QUERY_PARAM } from '../../shared/game'

type GameRooms = Pick<DurableObjectNamespace<GameRoom>, 'getByName'>

// The config points at a built Worker, so cf cannot infer the loopback export.
function isGameRooms(value: unknown): value is GameRooms {
  return value !== null
    && (typeof value === 'object' || typeof value === 'function')
    && 'getByName' in value
    && typeof value.getByName === 'function'
}

export default defineHandler(({ req, url }) => {
  const roomId = normalizeRoomId(url.searchParams.get(ROOM_QUERY_PARAM))
  if (!roomId)
    return new Response('A valid room ID is required.', { status: 400 })

  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket')
    return new Response('A WebSocket upgrade is required.', { status: 426 })

  const rooms = workerExports.GameRoom
  if (!isGameRooms(rooms))
    return new Response('Game rooms are unavailable.', { status: 503 })

  // Nitro's Cloudflare adapter passes the original Workers Request through to the handler.
  return rooms.getByName(roomId).fetch(req as Request)
})
