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

```bash
pnpm install
pnpm run dev
```

This compiles Nuxt and starts a local Cloudflare preview with Vite, usually at `http://localhost:4173`. Local rooms use local Durable Object storage, not production storage. Rebuild and restart after changing source, or run `pnpm run preview` to serve an existing build.

## Verification

```bash
pnpm run lint
pnpm run typecheck
pnpm run test
pnpm run test:integration
```

The integration suite serves the packaged Worker and static assets from `.cloudflare/output` using Miniflare. It exercises room isolation, capacity, reveals, disconnects, and WebSocket recovery after hibernation.

## Deployment

`pnpm run build` runs Nuxt first, then Cloudflare's Vite plugin packages the generated Worker and assets. Use the package scripts rather than bare `cf build`: when the CLI detects Nuxt, it only runs the Nuxt build.

After signing in with `pnpm exec cf auth login`, run `pnpm run deploy` for production or `pnpm run deploy:preview` for a branch preview. Both commands use the project's locked `cf` CLI.

For Workers Builds, clear the separate build command and use these deploy commands, which already build the project:

| Branch setting          | Deploy command            |
| ----------------------- | ------------------------- |
| Production              | `pnpm run deploy`         |
| Non-production previews | `pnpm run deploy:preview` |

[cloudflare.config.ts](cloudflare.config.ts) keeps the existing `spiele` Worker and SQLite-backed `GameRoom` class. The Worker accesses rooms through its own exports, so each Cloudflare preview gets its own namespace without pointing at production. After editing the config, regenerate runtime types with `pnpm run cf:types`.
