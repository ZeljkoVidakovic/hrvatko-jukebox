# HTTP API

The host is a LAN Fastify server. Default port 8787 (`HJ_PORT` or `PORT`). If that port is busy at startup, the process tries the next ports (up to 20) and stores the one it bound as `listen_port`.

Auth on each route is one of:

- **public** — no token
- **user** — guest token or admin token (`Authorization: Bearer`)
- **admin** — admin token. A guest token is 403. No token is 401.
- **localhost** — only from the machine running the host

Bodies are JSON unless noted. Errors are `{ error: { code, message, details? } }`.

WebSocket `/ws` authenticates with the first message `{ type: 'auth', userToken, adminToken }`. `/ws/bridge` is the output-bridge socket.

HTTPS is off unless `https_enabled` is set and the process was started with the normal `start()` path. Tests call `buildServer()` without that flag, so they stay on HTTP. When HTTPS is on, the certificate is self-signed and includes the LAN addresses. The Android app does not trust it automatically (`docs/ANDROID.md`).

## Public and join

| Method | Path | Auth |
|---|---|---|
| GET | `/api/hello` | public |
| GET | `/api/health` | public |
| GET | `/api/time` | public |
| POST | `/api/setup` | localhost. `{ password, musicPath? }` |
| POST | `/api/join` | public. `{ joinToken, nickname }` → `{ userToken, user }` |
| GET | `/api/me` | user |
| POST | `/api/me/nickname` | user |
| GET | `/host` | localhost. QR page |
| POST | `/host/ip` | localhost |

## Library

| Method | Path | Auth |
|---|---|---|
| GET | `/api/library/search?q&limit&offset` | user |
| GET | `/api/library/tracks` | user |
| GET | `/api/library/artists` | user |
| GET | `/api/library/albums` | user |
| GET | `/api/library/albums/:id/tracks` | user |
| GET | `/api/library/random?limit` | user |
| GET | `/api/library/roots` | user |
| GET | `/api/library/folders?rootId&dir` | user |
| GET | `/api/art/:artHash` | public |
| GET | `/api/admin/library/roots` | admin |
| POST | `/api/admin/library/roots` | admin. `{ path, label? }` |
| DELETE | `/api/admin/library/roots/:id` | admin |
| POST | `/api/admin/library/rescan` | admin |
| GET | `/api/admin/library/scan` | admin |
| GET | `/api/admin/fs/browse` | admin |

## Queue

`GET /api/queue` (user) returns `{ rev, nowPlaying, items, playback }`. Each item has `auto: boolean`. Auto items are admin shuffle-play and are removed when a person adds a song.

| Method | Path | Auth |
|---|---|---|
| POST | `/api/queue` | user. `{ trackId }` |
| POST | `/api/admin/queue` | admin. `{ trackIds, position: 'end'\|'next' }` |
| DELETE | `/api/admin/queue/:itemId` | admin |
| POST | `/api/admin/queue/:itemId/move` | admin. `{ afterItemId }` |
| POST | `/api/admin/queue/clear` | admin |

## Player

| Method | Path | Auth |
|---|---|---|
| GET | `/api/admin/player` | admin |
| POST | `/api/admin/player/play` | admin |
| POST | `/api/admin/player/pause` | admin |
| POST | `/api/admin/player/next` | admin |
| POST | `/api/admin/player/previous` | admin. Uses `play_history`. The interrupted song waits at the front. If there is no history, the current song seeks to the start. |
| POST | `/api/admin/player/seek` | admin. `{ positionMs }` |
| POST | `/api/admin/player/volume` | admin. `{ volume }` |

While the output mode is `host` and mpv is running, the next queued file can be prefetched with `loadfile append`. The playlist stays at two entries. The prefetched row stays `queued` until it starts. Tests disable mpv unless they opt in, so that path is guarded.

## Output and bridge

| Method | Path | Auth |
|---|---|---|
| GET | `/api/outputs` | user |
| PUT | `/api/admin/outputs` | admin. `{ name }` |
| PUT | `/api/admin/output-mode` | admin. `{ mode: 'host'\|'bridge'\|'clients' }` |
| POST | `/api/admin/outputs/refresh` | admin |
| POST | `/api/admin/outputs/test` | admin |
| GET | `/api/admin/bridge` | admin |
| POST | `/api/admin/bridge/claim` | admin |
| POST | `/api/admin/bridge/release` | admin |

## Stream and uploads

| Method | Path | Auth |
|---|---|---|
| GET | `/api/stream-token/:trackId` | user |
| GET | `/api/stream/:trackId?st&transcode` | public with a signed `st` token, or a bearer. Supports `Range`. |
| POST | `/api/uploads` | user. multipart file |
| GET | `/api/me/uploads` | user |
| GET | `/api/admin/upload-folders` | admin |
| PATCH | `/api/admin/upload-folders/:id` | admin |
| DELETE | `/api/admin/upload-folders/:id` | admin |
| DELETE | `/api/admin/uploads/:trackId` | admin |

## Admin

| Method | Path | Auth |
|---|---|---|
| POST | `/api/admin/login` | public. Rate limited. |
| POST | `/api/admin/logout` | admin |
| POST | `/api/admin/password` | admin |
| GET | `/api/admin/audit` | admin |
| GET | `/api/admin/party` | admin |
| GET | `/api/admin/settings` | admin |
| PATCH | `/api/admin/settings` | admin |
| GET | `/api/admin/users` | admin |
| POST | `/api/admin/users/:id/ban` | admin |
| POST | `/api/admin/users/:id/unban` | admin |
| POST | `/api/admin/users/:id/rename` | admin |
| POST | `/api/admin/users/:id/clear-queue` | admin |
| POST | `/api/admin/party/rotate-token` | admin |
| POST | `/api/admin/party/lock` | admin |
| POST | `/api/admin/party/unlock` | admin |
| POST | `/api/admin/party/end` | admin |
| POST | `/api/admin/party/start` | admin |
| GET | `/api/admin/qr` | admin |

Settings that matter for this pass: `autoplayWhenEmpty` (`off` or `shuffle_library`), `radioWeeklyRefetch`, `httpsEnabled`, `listenPort` is stored by the server rather than patched from the client.

## Radio

| Method | Path | Auth |
|---|---|---|
| GET | `/api/radio/now` | user |
| GET | `/api/radio/icon/:stationId` | user |
| GET | `/api/live/radio.mp3` | public relay |
| GET | `/api/admin/radio/sources` | admin |
| POST | `/api/admin/radio/sources` | admin |
| PATCH | `/api/admin/radio/sources/:id` | admin |
| DELETE | `/api/admin/radio/sources/:id` | admin |
| POST | `/api/admin/radio/sources/:id/refetch` | admin |
| POST | `/api/admin/radio/refetch-all` | admin |
| GET | `/api/admin/radio/stations` | admin |
| GET | `/api/admin/radio/facets` | admin |
| POST | `/api/admin/radio/stations` | admin. Manual station. |
| PUT | `/api/admin/radio/favorites/:stationId` | admin |
| DELETE | `/api/admin/radio/favorites/:stationId` | admin |
| POST | `/api/admin/radio/play` | admin. `{ stationId }` |
| POST | `/api/admin/radio/stop` | admin |

If `radio_weekly_refetch` is on, startup refetches enabled sources when the last weekly check is missing or at least seven days old. The test suite checks that decision and does not call Radio Browser for it.
