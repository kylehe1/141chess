# Developer notes

## Local development

Use Node.js 24, npm and Redis 7 or later. Start a private Redis service once. For example, with Docker:

```sh
docker run -d --name chess141-redis -p 127.0.0.1:6391:6379 -v chess141-data:/data redis:7-alpine redis-server --appendonly yes
npm ci
npm run dev
```

Alternatively run redis-server with --bind 127.0.0.1 --port 6391 --appendonly yes in a separate data directory. Use http://localhost:4173 and a separate browser profile or private window. Vite proxies /api to the same Node server used on Vercel, listening locally on port 4174.

The server defaults to redis://127.0.0.1:6391. Export REDIS_URL in the shell for an alternate Redis instance. Local commands do not need cloud credentials. Never put secrets in a VITE_ variable. Use npm run build then npm start to serve the built client with the game server locally.

## Verify

```sh
npm run check
npm run lint
npm test
npx playwright install chromium
npm run e2e
npm run build
```

Use a test Redis database. Socket tests spawn a disposable Node server on port 4287 and kill only that process. Browser tests start the development server when needed. Stop any local build preview first. Use BASE=https://your-deployment.example npx playwright test play.spec to exercise a deployed app. The optional BYPASS variable is for a trusted protected preview only. Traces may contain session data. Keep them private.

Tests cover independent fake-time clocks, special moves, automatic draws, flags, stale commands, last-seat contention, duplicate submissions, reconnection after process death, fully offline expiry, ten isolated browser contexts, promotion across reload, review and PGN re-import. The local seven-board visual fixture is excluded from the Vite build. Screenshots go to shots and failure traces to test-results.

## Server and persistence

- api/ws.ts handles the session handshake and WebSocket upgrades. Same-origin clients receive a 256-bit HttpOnly cookie, marked Secure on Vercel, lasting 30 days. Only its digest is stored in the room. Payloads are limited to 2 KiB and 15 messages per second per socket. Redis limits create attempts to 20 per minute and joins and resumes to 90 each per IP.
- The server reads Redis TIME and state together. It settles deadlines before validating the actor, round and move version. A Lua compare-and-set commits state, revision, a bounded stream of 64 revision markers and a pub/sub notification. Concurrent writes retry against fresh state. The latest 256 accepted game and lobby request digests suppress retries. Every update is an authorized snapshot. The host can give any opponent their own clock time, which stays with that seat across rematches; the rest use the room's opponent time. Every seat receives every board. Opponents see the other games as small view-only boards.
- The server schedules the closest deadline, rereads on wake, and never persists display ticks. If all instances stop, the next access adjudicates at the original deadline. Browser clocks interpolate server samples using performance.now(). A disconnect never pauses play. Closing the tab forfeits that player's unfinished games after 10 seconds, which leaves time for a refresh. A lost connection forfeits after 30 seconds. If the solo player leaves, every opponent still playing wins. If both players leave, the first to go loses. Players still gone at the rematch lose their seats. Lobby disconnects clear readiness. Heartbeats run every 10 seconds, presence expires after 30 seconds, and an absent host is replaced after 60 seconds by the first connected seat. Rooms expire after 24 hours without writes.
- chess.js reconstructs full games from SAN. Threefold repetition and 50 moves without a capture or pawn move end the game automatically. Timeout tests account for common mating-material exceptions, including a lone king, bishops on the same square color, and a knight facing only a king or queen. There is no exhaustive search for rare dead positions such as permanently locked pawn structures. This is casual chess without an anti-cheat service or tournament adjudicator.
- The renderer and default SVG pieces come from react-chessboard (MIT, Ryan Gregory). Icons come from Lucide. See public/notices.txt for third-party notices.

## Release and recovery

GitHub main deploys to the root of the chess141 Vercel project. Use a feature branch and PR. Require successful Verify and preview checks before merge. Vercel builds with npm run build and serves dist. vercel.json routes only /room/:code to the SPA. The Node WebSocket function has a 300-second Hobby limit. Clients open a replacement socket after 200 seconds, during a quiet second, and swap to it before the cutoff. If that fails they reconnect and resume. Check [WebSocket hosting](https://vercel.com/docs/functions/websockets) and [limits](https://vercel.com/docs/functions/limitations) before changing plans or runtimes.

Connect the Marketplace Redis integration to Preview and Production as REDIS_URL. The free database is shared, with distinct key prefixes for local, production and each preview branch. VERCEL_ENV, VERCEL_GIT_COMMIT_REF and VERCEL_URL are supplied by Vercel. Capacity and eviction depend on the Redis plan. Monitor memory, connections and Vercel function usage. Free resources have no guaranteed availability. Do not use this setup for paid tournaments.

After merge, confirm the deployment commit, load the public alias signed out, test invitations, a full game, reload, PGN and rematch, and inspect function logs. For rollback use Vercel Deployments → a known compatible production release → Instant Rollback, or vercel rollback with its deployment URL. Revert the offending Git commit through a PR. Rollback does not restore Redis. Preserve the room schema and key prefix for active games or drain games before incompatible migrations. Never flush the shared database.
