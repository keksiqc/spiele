import type { ClientMessage, RoomErrorCode, RoundResult, ServerMessage } from '#shared/game'
import { useWebSocket } from '@vueuse/core'
import { computed, onBeforeUnmount, readonly, shallowRef } from 'vue'
import { limitAnswer, normalizeRoomId, parseServerMessage, roomSocketPath } from '#shared/game'

type RoomErrorKey
  = | 'errors.unreadableResponse'
    | 'errors.invalidResponse'
    | 'errors.connectionFailed'
    | `errors.server.${RoomErrorCode}`

export interface GameRoomCallbacks {
  onConnected?: () => void
  onDisconnected?: () => void
  onError?: (key: RoomErrorKey) => void
  onMessage?: (message: ServerMessage) => void
}

function decodeMessage(data: unknown): string | null {
  if (typeof data === 'string')
    return data
  if (data instanceof ArrayBuffer)
    return new TextDecoder().decode(data)
  return null
}

export function useGameRoom(callbacks: GameRoomCallbacks = {}) {
  const roomId = shallowRef('')
  const round = shallowRef<Extract<ServerMessage, { type: 'newCategory' }>>()
  const myInput = shallowRef('')
  const partnerInput = shallowRef('')
  const partnerRevealed = shallowRef(false)
  const revealed = shallowRef(false)
  const revealSent = shallowRef(false)
  const streak = shallowRef(0)
  const socketUrl = shallowRef<string | undefined>()

  function resetAnswers() {
    myInput.value = ''
    partnerInput.value = ''
    partnerRevealed.value = false
    revealed.value = false
    revealSent.value = false
  }

  function clearRoom() {
    round.value = undefined
    resetAnswers()
    streak.value = 0
  }

  function handleMessage(data: unknown) {
    const text = decodeMessage(data)
    if (!text) {
      callbacks.onError?.('errors.unreadableResponse')
      return
    }

    let rawMessage: unknown
    try {
      rawMessage = JSON.parse(text)
    }
    catch {
      callbacks.onError?.('errors.invalidResponse')
      return
    }

    const message = parseServerMessage(rawMessage)
    if (!message) {
      callbacks.onError?.('errors.invalidResponse')
      return
    }

    switch (message.type) {
      case 'peerRevealed':
        // This only means the other player is ready. The answers stay
        // hidden until the server confirms that every player revealed.
        partnerRevealed.value = true
        break
      case 'streak':
        streak.value = message.value
        break
      case 'resetStreak':
        streak.value = 0
        break
      case 'newCategory': {
        const firstRound = !round.value
        round.value = message
        resetAnswers()
        if (firstRound)
          callbacks.onConnected?.()
        break
      }
      case 'allRevealed':
        partnerInput.value = message.value
        partnerRevealed.value = false
        revealed.value = true
        break
      case 'error':
        if (message.value === 'roomFull')
          leave()
        callbacks.onError?.(`errors.server.${message.value}`)
        break
    }

    callbacks.onMessage?.(message)
  }

  const {
    status: socketStatus,
    ws: socket,
    open: openSocket,
    close: closeSocketConnection,
    send: sendRaw,
  } = useWebSocket(socketUrl, {
    immediate: false,
    autoConnect: false,
    autoClose: false,
    autoReconnect: false,
    onMessage: (_currentSocket, event) => handleMessage(event.data),
    onError: (currentSocket) => {
      if (socket.value === currentSocket)
        callbacks.onError?.('errors.connectionFailed')
    },
    onDisconnected: (disconnectedSocket) => {
      if (socket.value === disconnectedSocket && round.value)
        callbacks.onDisconnected?.()
    },
  })

  const joined = computed(() => !!roomId.value)
  const connected = computed(() => socketStatus.value === 'OPEN' && !!round.value)
  const connecting = computed(() => socketStatus.value === 'CONNECTING' || (socketStatus.value === 'OPEN' && !round.value))
  const currentCategory = computed(() => round.value?.value ?? '')
  const inputLocked = computed(() => revealSent.value || revealed.value)
  const canReveal = computed(() => connected.value && !inputLocked.value)
  const canResolve = computed(() => connected.value && revealed.value)

  function closeSocket() {
    closeSocketConnection(1000, 'Client disconnected')
    socketUrl.value = undefined
  }

  function send(message: ClientMessage): boolean {
    return sendRaw(JSON.stringify(message), false)
  }

  function join(rawRoomId: unknown): string | null {
    if (!import.meta.client)
      return null

    const normalizedRoomId = normalizeRoomId(rawRoomId)
    if (!normalizedRoomId)
      return null

    closeSocket()
    clearRoom()
    roomId.value = normalizedRoomId

    const url = new URL(roomSocketPath(normalizedRoomId), window.location.href)
    url.protocol = url.protocol === 'https:'
      ? 'wss:'
      : 'ws:'
    socketUrl.value = url.href
    openSocket()

    return normalizedRoomId
  }

  function leave() {
    closeSocket()
    roomId.value = ''
    clearRoom()
  }

  function updateInput(value: string) {
    myInput.value = limitAnswer(value)
  }

  function reveal() {
    if (!round.value || !canReveal.value)
      return
    if (send({ type: 'reveal', roundId: round.value.roundId, value: myInput.value }))
      revealSent.value = true
  }

  function resolveRound(result: RoundResult): boolean {
    return !!round.value && canResolve.value && send({ type: 'resolveRound', roundId: round.value.roundId, result })
  }

  function nextCategory(): boolean {
    return !!round.value && send({ type: 'newCategory', roundId: round.value.roundId })
  }

  onBeforeUnmount(closeSocket)

  return {
    roomId: readonly(roomId),
    joined,
    connecting,
    connected,
    currentCategory,
    myInput: readonly(myInput),
    partnerInput: readonly(partnerInput),
    partnerRevealed: readonly(partnerRevealed),
    revealed: readonly(revealed),
    revealSent: readonly(revealSent),
    streak: readonly(streak),
    inputLocked,
    canReveal,
    canResolve,
    join,
    leave,
    updateInput,
    reveal,
    resolveRound,
    nextCategory,
  }
}
