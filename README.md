# spiele.keksi.dev

A two-player association game built with Nuxt 4, Nitro 3, and Cloudflare Durable Objects.

Each room code selects one `GameRoom` Durable Object. The object owns its sockets and stores game state in SQLite-backed storage. CrossWS, included with Nitro, handles WebSocket subscriptions and hibernation. Hibernation lets an idle object sleep while players stay connected.

Category history, membership, reveal status, and streak survive hibernation. Both players must reveal before the answers become visible. Joining or leaving resets the current round with the same category. The room clears its state when the last player leaves.

## Room WebSocket API

Connect to `/ws?room=AB12` and send JSON messages. [shared/game.ts](shared/game.ts) defines the message types, runtime validation, and limits. The server sends `newCategory` with the current `roundId` and `streak` with `initial: true` when a player joins.

- Send `reveal` with `roundId` and `value`. The server sends `peerRevealed` to the partner after the first answer. After the second answer, it sends each player the partner's answer in `allRevealed`.
- Send `resolveRound` with `roundId` and a `result` of `correct` or `wrong` after both players reveal. The server sends `streak` or `resetStreak`, then sends `newCategory` to both players.
- Send `newCategory` with `roundId` to skip the current round and keep the streak.

The server ignores commands for earlier rounds and scores each round at most once through `resolveRound`. Older clients can still send `streak`, `resetStreak`, and `newCategory` without a round ID.

Edit [server/game/room.ts](server/game/room.ts) to change room rules. The Durable Object stores each change before it sends the resulting messages.

## Development

Install dependencies with pnpm.

```bash
pnpm i
```

Start the game in the local Cloudflare runtime:

```bash
pnpm run dev
```

This command builds Nuxt and starts Wrangler, usually at `http://localhost:8787`. It uses local Durable Objects and storage. It does not connect to production rooms.

This workflow serves a production build without hot reload. After editing the source, rebuild Nuxt in another terminal:

```bash
pnpm run build
```

Wrangler reloads the changed build. To preview an existing build, run `pnpm run preview`.

## Verification

Run the source checks and unit tests:

```bash
pnpm run lint
pnpm run typecheck
pnpm run test
```

Run the game against the local Cloudflare runtime:

```bash
pnpm run test:integration
```

This command builds Nuxt and uses the simulator included with Wrangler. Tests cover room isolation, capacity, reveal coordination, disconnects, validation, and recovery after forced hibernation.

## Deployment

Sign in to Cloudflare and deploy:

```bash
pnpx wrangler login
pnpm run deploy
```

The configuration in `wrangler.jsonc` binds `GAME_ROOMS` to the `GameRoom` export from `server/server.ts` and creates its SQLite-backed namespace. Nitro routes `/ws` to the object for the normalized room code. Cloudflare serves the static assets.

To validate the deployment bundle without publishing it, run:

```bash
pnpm run build
pnpx wrangler deploy --dry-run
```

After changing Cloudflare bindings, regenerate the types with `pnpm run cf:types`. The install preparation step also generates these types.
