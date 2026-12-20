import type { ClientMessage, ServerMessage } from '../shared/game'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAX_MESSAGE_BYTES, parseServerMessage, roomSocketPath } from '../shared/game'

/** Miniflare is supplied by Wrangler; these tests run the actual Nuxt build. */
const modulesRoot = resolve('.output/server')
const mf = new Miniflare({
  workers: [
    {
      config: {
        name: 'spiele',
        compatibilityDate: '2026-09-07',
        compatibilityFlags: ['nodejs_compat'],
        assets: {
          directory: resolve('.output/public'),
          hasUserWorker: true,
        },
        manifest: {
          mainModule: 'index.mjs',
          modulesRoot,
          modules: Object.fromEntries(readdirSync(modulesRoot, { recursive: true })
            .filter((file): file is string => typeof file === 'string' && file.endsWith('.mjs'))
            .map(file => [
              file,
              {
                type: 'esm',
                contents: readFileSync(resolve(modulesRoot, file), 'utf8'),
              },
            ])),
        },
        exports: {
          GameRoom: { type: 'durable-object', storage: 'sqlite' },
        },
        env: {
          ASSETS: { type: 'assets' },
          GAME_ROOMS: { type: 'durable-object', worker: 'spiele', exportName: 'GameRoom' },
        },
      },
    },
  ],
  unsafeInspectDurableObjects: true,
})

beforeAll(async () => {
  await mf.ready
})
afterAll(async () => {
  await mf.dispose()
})

async function connect(room: string) {
  const response = await mf.dispatchFetch(`https://game.test${roomSocketPath(room)}`, {
    headers: { Upgrade: 'websocket' },
  })
  expect(response.status).toBe(101)
  const socket = response.webSocket!
  const messages: ServerMessage[] = []
  socket.addEventListener('message', (event) => {
    const message = parseServerMessage(JSON.parse(String(event.data)))
    if (!message)
      throw new Error(`Unexpected room message: ${event.data}`)
    messages.push(message)
  })
  socket.accept()

  return {
    socket,
    messages,
    send: (message: ClientMessage) => socket.send(JSON.stringify(message)),
    async next<T extends ServerMessage['type']>(type: T) {
      await expect.poll(() => messages.some(message => message.type === type)).toBe(true)
      return messages.splice(messages.findIndex(message => message.type === type), 1)[0] as Extract<ServerMessage, { type: T }>
    },
  }
}

async function join(room: string) {
  const player = await connect(room)
  const category = await player.next('newCategory')
  const streak = await player.next('streak')
  return { ...player, category, streak }
}

describe('cloudflare game rooms', () => {
  it('validates upgrades and continues serving normal HTTP routes', async () => {
    const missingRoom = await mf.dispatchFetch('https://game.test/ws')
    expect(missingRoom.status).toBe(400)
    expect(await missingRoom.text()).toBe('A valid room ID is required.')
    expect((await mf.dispatchFetch('https://game.test/ws?room=bad')).status).toBe(400)
    const missingUpgrade = await mf.dispatchFetch('https://game.test/ws?room=AB12')
    expect(missingUpgrade.status).toBe(426)
    expect(await missingUpgrade.text()).toBe('A WebSocket upgrade is required.')
    expect(await (await mf.dispatchFetch('https://game.test/health')).json()).toEqual({ status: 'ok' })
    expect(await (await mf.dispatchFetch('https://game.test/metrics')).json()).toEqual({
      roomState: 'durable-object',
      websocketMode: 'crossws-cloudflare',
    })
  })

  it('serves the game page and the compiled client assets referenced by it', async () => {
    const page = await mf.dispatchFetch('https://game.test/assoziationsspiel')
    expect(page.status).toBe(200)
    const html = await page.text()
    const entry = /<script type="module" src="(\/_nuxt\/[^"]+\.js)"/.exec(html)?.[1]
    const stylesheet = /<link rel="stylesheet" href="(\/_nuxt\/[^"]+\.css)"/.exec(html)?.[1]
    expect(entry).toBeDefined()
    expect(stylesheet).toBeDefined()

    const [js, css] = await Promise.all([
      mf.dispatchFetch(`https://game.test${entry}`),
      mf.dispatchFetch(`https://game.test${stylesheet}`),
    ])
    expect(js.status).toBe(200)
    expect(js.headers.get('content-type')).toMatch(/javascript/)
    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toContain('text/css')
  })

  it('shares normalized rooms, rejects a third player, and isolates other rooms', async () => {
    const alice = await join('ab12')
    const bob = await join('AB12')
    expect(bob.category.value).toBe(alice.category.value)
    const category = await alice.next('newCategory')
    expect(bob.category).toEqual(category)

    const rejected = await connect('AB12')
    expect(await rejected.next('error')).toEqual({ type: 'error', value: 'roomFull' })

    const other = await join('CD34')
    alice.send({ type: 'reveal', roundId: category.roundId, value: 'cat' })
    await bob.next('peerRevealed')
    bob.send({ type: 'reveal', roundId: category.roundId, value: 'dog' })
    await bob.next('allRevealed')
    alice.send({ type: 'newCategory' })
    expect(await alice.next('newCategory')).toEqual(await bob.next('newCategory'))
    expect(other.messages).toEqual([])
    alice.socket.close()
    bob.socket.close()
    other.socket.close()
  })

  it('keeps answers private until both players submit and ignores stale or duplicate submissions', async () => {
    const alice = await join('REVEAL')
    alice.send({ type: 'reveal', roundId: alice.category.roundId, value: 'solo answer' })
    // A subsequent command acts as a barrier for the preceding reveal.
    alice.send({ type: 'newCategory' })
    const soloRound = await alice.next('newCategory')
    expect(alice.messages).toEqual([])

    const bob = await join('REVEAL')
    const { roundId } = await alice.next('newCategory')
    alice.send({ type: 'reveal', roundId: soloRound.roundId, value: 'stale answer' })
    alice.send({ type: 'reveal', roundId, value: 'cat' })
    alice.send({ type: 'reveal', roundId, value: 'duplicate answer' })
    alice.send({ type: 'streak', value: 1 })
    expect(await bob.next('peerRevealed')).toEqual({ type: 'peerRevealed' })
    await bob.next('streak')
    expect(bob.messages).toEqual([])

    bob.send({ type: 'reveal', roundId, value: 'dog' })
    expect(await alice.next('allRevealed')).toEqual({ type: 'allRevealed', value: 'dog' })
    expect(await bob.next('allRevealed')).toEqual({ type: 'allRevealed', value: 'cat' })
    alice.send({ type: 'reveal', roundId, value: 'late duplicate' })
    alice.send({ type: 'newCategory' })
    const nextRound = await alice.next('newCategory')
    await bob.next('newCategory')
    expect(alice.messages).toEqual([])
    expect(bob.messages).toEqual([])

    alice.send({ type: 'reveal', roundId: nextRound.roundId, value: '' })
    await bob.next('peerRevealed')
    bob.send({ type: 'reveal', roundId: nextRound.roundId, value: 'pear' })
    expect(await alice.next('allRevealed')).toEqual({ type: 'allRevealed', value: 'pear' })
    expect(await bob.next('allRevealed')).toEqual({ type: 'allRevealed', value: '' })
    alice.socket.close()
    bob.socket.close()
  })

  it('restores membership, category history, reveal state, and topics after hibernation', async () => {
    const alice = await join('SLEEP')
    const bob = await join('SLEEP')
    const { roundId } = await alice.next('newCategory')
    alice.send({ type: 'reveal', roundId, value: 'cat' })
    await bob.next('peerRevealed')

    await mf.unsafeEvictDurableObject('spiele', 'GameRoom', { name: 'SLEEP', webSockets: 'hibernate' })

    bob.send({ type: 'reveal', roundId, value: 'dog' })
    expect(await alice.next('allRevealed')).toEqual({ type: 'allRevealed', value: 'dog' })
    expect(await bob.next('allRevealed')).toEqual({ type: 'allRevealed', value: 'cat' })
    bob.send({ type: 'resolveRound', roundId, result: 'correct' })
    expect(await bob.next('streak')).toEqual({ type: 'streak', value: 1 })
    expect(await alice.next('streak')).toEqual({ type: 'streak', value: 1 })
    const category = await alice.next('newCategory')
    expect(category).toEqual(await bob.next('newCategory'))
    expect(category.value).not.toBe(alice.category.value)
    const rejected = await connect('SLEEP')
    expect(await rejected.next('error')).toEqual({ type: 'error', value: 'roomFull' })
    alice.socket.close()
    bob.socket.close()
  })

  it('scores a revealed round once and ignores stale scores and skips', async () => {
    const alice = await join('SCORE')
    const bob = await join('SCORE')
    const { roundId } = await alice.next('newCategory')

    alice.send({ type: 'resolveRound', roundId, result: 'correct' })
    alice.send({ type: 'reveal', roundId, value: 'cat' })
    await bob.next('peerRevealed')
    expect(bob.messages).toEqual([])
    bob.send({ type: 'reveal', roundId, value: 'cat' })
    await alice.next('allRevealed')
    await bob.next('allRevealed')

    alice.send({ type: 'resolveRound', roundId, result: 'correct' })
    bob.send({ type: 'resolveRound', roundId, result: 'correct' })
    expect(await alice.next('streak')).toEqual({ type: 'streak', value: 1 })
    expect(await bob.next('streak')).toEqual({ type: 'streak', value: 1 })
    const nextRound = await alice.next('newCategory')
    expect(await bob.next('newCategory')).toEqual(nextRound)
    expect(nextRound.roundId).not.toBe(roundId)

    bob.send({ type: 'resolveRound', roundId, result: 'wrong' })
    bob.send({ type: 'newCategory', roundId })
    bob.send({ type: 'reveal', roundId: nextRound.roundId, value: 'cat' })
    await alice.next('peerRevealed')
    alice.send({ type: 'reveal', roundId: nextRound.roundId, value: 'dog' })
    await alice.next('allRevealed')
    await bob.next('allRevealed')
    expect(alice.messages).toEqual([])
    expect(bob.messages).toEqual([])

    alice.send({ type: 'resolveRound', roundId: nextRound.roundId, result: 'wrong' })
    await alice.next('resetStreak')
    await bob.next('resetStreak')
    expect(await alice.next('newCategory')).toEqual(await bob.next('newCategory'))
    alice.socket.close()
    bob.socket.close()
  })

  it('frees departed slots and clears an empty room', async () => {
    const alice = await join('LEAVE')
    const bob = await join('LEAVE')
    await alice.next('newCategory')
    alice.send({ type: 'streak', value: 4 })
    await bob.next('streak')
    bob.socket.close()
    await alice.next('newCategory')

    const replacement = await join('LEAVE')
    expect(replacement.category.value).toBe(alice.category.value)
    await alice.next('newCategory')
    replacement.socket.close()
    await alice.next('newCategory')
    await new Promise<void>((resolve) => {
      alice.socket.addEventListener('close', () => resolve(), { once: true })
      alice.socket.close()
    })

    const fresh = await join('LEAVE')
    expect(fresh.streak).toEqual({ type: 'streak', value: 0, initial: true })
    fresh.socket.close()
  })

  it('rejects malformed and oversized commands without breaking the connection', async () => {
    const alice = await join('VALID')
    alice.socket.send('{')
    expect(await alice.next('error')).toEqual({ type: 'error', value: 'invalidJson' })
    alice.socket.send('{"type":"unknown"}')
    expect(await alice.next('error')).toEqual({ type: 'error', value: 'unknownCommand' })
    alice.socket.send('x'.repeat(MAX_MESSAGE_BYTES + 1))
    expect(await alice.next('error')).toEqual({ type: 'error', value: 'messageTooLarge' })
    alice.send({ type: 'newCategory' })
    await alice.next('newCategory')
    alice.socket.close()
  })
})
