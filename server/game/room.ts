import type { ClientMessage, ServerMessage } from '../../shared/game'
import { clampStreak } from '../../shared/game'
import { nextCategory } from './categories'

const MAX_PLAYERS = 2

interface RoomPlayer {
  id: string
  input: string
  revealed: boolean
}

export interface RoomState {
  roundId: string
  currentCategory: string
  usedCategories: string[]
  players: RoomPlayer[]
  streak: number
}

export interface RoomUpdate {
  room: RoomState | undefined
  deliveries: RoomDelivery[]
}

interface RoomDelivery {
  to: 'sender' | 'others' | 'everyone'
  message: ServerMessage
}

function deliver(to: RoomDelivery['to'], message: ServerMessage): RoomDelivery {
  return { to, message }
}

function emptyPlayer(id: string): RoomPlayer {
  return { id, input: '', revealed: false }
}

function startRound(room: Omit<RoomState, 'roundId'>): RoomState {
  return {
    ...room,
    roundId: crypto.randomUUID(),
    players: room.players.map(player => emptyPlayer(player.id)),
  }
}

function advanceRound(room: Omit<RoomState, 'roundId' | 'currentCategory'>): RoomState {
  const { category, usedCategories } = nextCategory(room.usedCategories)
  return startRound({ ...room, currentCategory: category, usedCategories })
}

function announceRound(room: RoomState, to: RoomDelivery['to'] = 'everyone'): RoomDelivery {
  return deliver(to, { type: 'newCategory', roundId: room.roundId, value: room.currentCategory })
}

export function joinRoom(room: RoomState | undefined, playerId: string, connectedIds: ReadonlySet<string>): RoomUpdate | undefined {
  const players = room?.players.filter(player => connectedIds.has(player.id)) ?? []
  if (players.length >= MAX_PLAYERS)
    return

  players.push(emptyPlayer(playerId))
  const nextRoom = room && players.length > 1
    ? startRound({ ...room, players })
    : advanceRound({ usedCategories: [], players, streak: 0 })

  return {
    room: nextRoom,
    deliveries: [
      announceRound(nextRoom),
      deliver('sender', { type: 'streak', value: nextRoom.streak, initial: true }),
    ],
  }
}

export function leaveRoom(room: RoomState, playerId: string): RoomUpdate | undefined {
  const players = room.players.filter(player => player.id !== playerId)
  if (players.length === room.players.length)
    return
  if (players.length === 0)
    return { room: undefined, deliveries: [] }

  const nextRoom = startRound({ ...room, players })
  return {
    room: nextRoom,
    deliveries: [
      announceRound(nextRoom, 'others'),
    ],
  }
}

export function applyRoomCommand(room: RoomState, playerId: string, command: ClientMessage): RoomUpdate | undefined {
  const player = room.players.find(player => player.id === playerId)
  if (!player)
    return
  if ('roundId' in command && command.roundId !== undefined && command.roundId !== room.roundId)
    return

  switch (command.type) {
    case 'newCategory': {
      const nextRoom = advanceRound(room)
      return {
        room: nextRoom,
        deliveries: [
          announceRound(nextRoom),
        ],
      }
    }
    case 'reveal': {
      if (player.revealed)
        return

      const partner = room.players.find(player => player.id !== playerId)
      const nextRoom = {
        ...room,
        players: room.players.map(player => player.id === playerId
          ? { ...player, input: command.value, revealed: true }
          : player),
      }
      return {
        room: nextRoom,
        deliveries: partner?.revealed
          ? [
              deliver('sender', { type: 'allRevealed', value: partner.input }),
              deliver('others', { type: 'allRevealed', value: command.value }),
            ]
          : [
              deliver('others', { type: 'peerRevealed' }),
            ],
      }
    }
    case 'resolveRound': {
      if (room.players.length !== MAX_PLAYERS || !room.players.every(player => player.revealed))
        return

      const correct = command.result === 'correct'
      const streak = correct
        ? clampStreak(room.streak + 1)
        : 0
      const score: ServerMessage = correct
        ? { type: 'streak', value: streak }
        : { type: 'resetStreak' }
      const nextRoom = advanceRound({ ...room, streak })
      return {
        room: nextRoom,
        deliveries: [
          deliver('everyone', score),
          announceRound(nextRoom),
        ],
      }
    }
    case 'streak':
      return {
        room: { ...room, streak: command.value },
        deliveries: [
          deliver('others', command),
        ],
      }
    case 'resetStreak':
      return {
        room: { ...room, streak: 0 },
        deliveries: [
          deliver('others', command),
        ],
      }
  }
}
