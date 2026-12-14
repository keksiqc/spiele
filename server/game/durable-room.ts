import type { Message, Peer } from 'crossws'
import type { RoomErrorCode, ServerMessage } from '../../shared/game'
import type { RoomState, RoomUpdate } from './room'
import { DurableObject } from 'cloudflare:workers'
import crossws from 'crossws/adapters/cloudflare'
import { MAX_MESSAGE_BYTES, parseClientMessage } from '../../shared/game'
import { applyRoomCommand, joinRoom, leaveRoom } from './room'

const TOPIC = 'game'
const STORAGE_KEY = 'room'

function sendError(peer: Peer, value: RoomErrorCode) {
  peer.send({ type: 'error', value } satisfies ServerMessage)
}

/** Each normalized room code routes to its own object and SQLite storage. */
export class GameRoom extends DurableObject<Env> {
  private readonly ws = crossws({
    hooks: {
      open: peer => this.open(peer),
      message: (peer, message) => this.message(peer, message),
      close: peer => this.leave(peer),
      error: (peer, error) => {
        console.warn(JSON.stringify({ event: 'room_socket_error', peer: peer.id, message: error.message }))
        this.leave(peer)
        peer.close(1011, 'WebSocket error')
      },
    },
  })

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.ws.handleDurableInit(this, ctx, env)
  }

  override fetch(request: Request) {
    return this.ws.handleDurableUpgrade(this, request)
  }

  override webSocketMessage(client: WebSocket, message: string | ArrayBuffer) {
    return this.ws.handleDurableMessage(this, client, message)
  }

  override webSocketClose(client: WebSocket, code: number, reason: string, wasClean: boolean) {
    client.close()
    return this.ws.handleDurableClose(this, client, code, reason, wasClean)
  }

  override webSocketError(client: WebSocket) {
    client.close(1011, 'WebSocket error')
    return this.ws.handleDurableClose(this, client, 1011, 'WebSocket error', false)
  }

  private readRoom() {
    return this.ctx.storage.kv.get<RoomState>(STORAGE_KEY)
  }

  private apply(peer: Peer, update: RoomUpdate) {
    // Keep the read, write, and notifications in one event turn.
    const { room, deliveries } = update
    if (room)
      this.ctx.storage.kv.put(STORAGE_KEY, room)
    else
      this.ctx.storage.kv.delete(STORAGE_KEY)

    for (const { to, message } of deliveries) {
      if (to !== 'others')
        peer.send(message)
      if (to !== 'sender')
        peer.publish(TOPIC, message)
    }
  }

  private open(peer: Peer) {
    const connectedIds = new Set([...peer.peers]
      .filter(peer => peer.websocket.readyState === WebSocket.OPEN)
      .map(peer => peer.id))
    const update = joinRoom(this.readRoom(), peer.id, connectedIds)
    if (!update) {
      sendError(peer, 'roomFull')
      peer.close(1008, 'Room is full')
      return
    }

    peer.subscribe(TOPIC)
    this.apply(peer, update)
  }

  private message(peer: Peer, message: Message) {
    if (message.uint8Array().byteLength > MAX_MESSAGE_BYTES) {
      sendError(peer, 'messageTooLarge')
      return
    }

    let rawMessage: unknown
    try {
      rawMessage = message.json<unknown>()
    }
    catch {
      sendError(peer, 'invalidJson')
      return
    }

    const command = parseClientMessage(rawMessage)
    if (!command) {
      sendError(peer, 'unknownCommand')
      return
    }

    const room = this.readRoom()
    const update = room && applyRoomCommand(room, peer.id, command)
    if (update)
      this.apply(peer, update)
  }

  private leave(peer: Peer) {
    const room = this.readRoom()
    const update = room && leaveRoom(room, peer.id)
    if (update)
      this.apply(peer, update)
  }
}
