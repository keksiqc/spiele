const MIN_ROOM_ID_LENGTH = 4
export const MAX_ROOM_ID_LENGTH = 12
export const MAX_INPUT_LENGTH = 120
export const MAX_MESSAGE_BYTES = 16 * 1024
export const MAX_STREAK = 5
export const ROOM_QUERY_PARAM = 'room'

const serverErrorCodes = [
  'roomFull',
  'messageTooLarge',
  'invalidJson',
  'unknownCommand',
] as const
export type RoomErrorCode = typeof serverErrorCodes[number]
export type RoundResult = 'correct' | 'wrong'

type Fields = Record<string, unknown>
type MessageParsers = Record<string, (fields: Fields) => object | null>
type ParsedMessage<Parsers extends MessageParsers> = {
  [Type in keyof Parsers]: { type: Type } & NonNullable<ReturnType<Parsers[Type]>>
}[keyof Parsers]

function parseMessage<Parsers extends MessageParsers>(parsers: Parsers, value: unknown): ParsedMessage<Parsers> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null

  const fields = value as Fields
  const { type } = fields
  if (typeof type !== 'string' || !Object.hasOwn(parsers, type))
    return null

  const parsed = parsers[type]?.(fields)
  return parsed
    ? { ...parsed, type } as ParsedMessage<Parsers>
    : null
}

export function normalizeRoomId(value: unknown): string | null {
  if (typeof value !== 'string')
    return null

  const normalized = value.trim().toUpperCase()
  if (normalized.length < MIN_ROOM_ID_LENGTH || normalized.length > MAX_ROOM_ID_LENGTH)
    return null
  return /^[A-Z0-9]+$/.test(normalized)
    ? normalized
    : null
}

export function roomSocketPath(roomId: string): string {
  return `/ws?${new URLSearchParams({ [ROOM_QUERY_PARAM]: roomId })}`
}

export function createRoomId(): string {
  // The 32 characters divide evenly into the 256 possible byte values.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  return Array.from(bytes, byte => alphabet.charAt(byte % alphabet.length)).join('')
}

export function limitAnswer(value: string): string {
  return value.slice(0, MAX_INPUT_LENGTH)
}

export function clampStreak(value: number): number {
  return Math.min(MAX_STREAK, Math.max(0, Math.trunc(value)))
}

function parseStreak({ value }: Fields) {
  return typeof value === 'number' && Number.isFinite(value)
    ? {
        value: clampStreak(value),
      }
    : null
}

function noFields() {
  return {}
}

const clientMessages = {
  newCategory({ roundId }: Fields) {
    if (roundId === undefined)
      return {}
    return typeof roundId === 'string'
      ? { roundId }
      : null
  },
  reveal({ roundId, value }: Fields) {
    return typeof roundId === 'string' && typeof value === 'string'
      ? {
          roundId,
          value: limitAnswer(value),
        }
      : null
  },
  resolveRound({ roundId, result }: Fields): { roundId: string, result: RoundResult } | null {
    return typeof roundId === 'string' && (result === 'correct' || result === 'wrong')
      ? { roundId, result }
      : null
  },
  // Legacy clients send the new streak and advance in separate messages.
  streak: parseStreak,
  resetStreak: noFields,
}

const serverMessages = {
  peerRevealed: noFields,
  streak(fields: Fields): { value: number, initial?: true } | null {
    const streak = parseStreak(fields)
    return streak && fields.initial === true
      ? { ...streak, initial: true }
      : streak
  },
  resetStreak: noFields,
  newCategory({ roundId, value }: Fields) {
    return typeof roundId === 'string' && typeof value === 'string'
      ? { roundId, value }
      : null
  },
  allRevealed({ value }: Fields) {
    return typeof value === 'string'
      ? {
          value: limitAnswer(value),
        }
      : null
  },
  error({ value }: Fields) {
    const code = serverErrorCodes.find(code => code === value)
    return code
      ? { value: code }
      : null
  },
}

export type ClientMessage = ParsedMessage<typeof clientMessages>
export type ServerMessage = ParsedMessage<typeof serverMessages>

export function parseClientMessage(value: unknown): ClientMessage | null {
  return parseMessage(clientMessages, value)
}

export function parseServerMessage(value: unknown): ServerMessage | null {
  return parseMessage(serverMessages, value)
}
