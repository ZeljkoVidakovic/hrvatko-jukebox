# Hrvatko Jukebox — Architecture & Build Plan

> Self-hosted jukebox: one PC (the **host**) stores/plays the music and serves a web UI; guests scan a QR code with their phone and add songs to a shared queue; an **admin** (password) controls everything. Audio can come out of the host's AUX or Bluetooth speaker (e.g. the JBL 720), through the admin's phone/laptop acting as an output bridge, or on a guest's own device. The admin can also switch to internet radio.
>
> **How to use this file with Cursor:** put it in an empty repo as `docs/PLAN.md`, add the `AGENTS.md` from §20, then work through the phases in §17 one at a time using the prompts in §21. Do not ask the agent to "build everything" in one go.
>
> Owner context: Zeljko, Croatia. Host PC: **Windows 11** (the only supported/tested host OS; avoid gratuitous Windows-only hacks so a port stays possible, but don't spend effort on other OSes). Phone: **Google Pixel 6 (Android)**. Speaker: **JBL 720**, which accepts both **Bluetooth** and **AUX (3.5 mm)** input — both are first-class output paths (§11).
>
> **Naming:** product/display name **Hrvatko Jukebox** · repo & root package `hrvatko-jukebox` · workspace packages `@hrvatko-jukebox/shared`, `@hrvatko-jukebox/host`, `@hrvatko-jukebox/web` · Android app id `com.hrvatko.jukebox` (APK label "Hrvatko Jukebox") · Windows install dir `%ProgramFiles%\HrvatkoJukebox`, data `%APPDATA%\HrvatkoJukebox`, uploads `%USERPROFILE%\Music\HrvatkoJukebox\Uploads` · installer `HrvatkoJukebox-Setup-<version>.exe` · firewall rule "Hrvatko Jukebox" · mDNS `_hrvatko-jukebox._tcp`.

---

## 1. Goals, non-goals, use cases

### Goals
1. Install on a PC → it plays music from folders on that PC through a chosen audio output.
2. Anyone on the same network opens the web UI (any browser) or the Android app, by scanning a QR code on the host.
3. Shared queue; every connected person can add songs; only the admin can remove/reorder/skip/change settings.
4. Admin sets a **per-user queue limit** (e.g. 1). A slot returns when that user's song has played.
5. Admin picks the **output**: AUX/wired, Bluetooth speaker paired to the PC, an **admin output bridge** (admin's phone/laptop plays the host's stream into its own Bluetooth/AUX — for PCs without Bluetooth), or "play on this device" (phone/laptop browser).
6. Guests pick songs from the host's library (browse/search/folders) **or** upload their own; uploads land in a per-user folder (`Uploads/<nickname>/`) that everyone can browse.
7. Zero cloud, zero accounts; internet needed only for radio.
8. **Admin-only internet radio**: switch from queue to a radio station; stations come from configured, refetchable radio sources (§11A).

### Non-goals (v1)
Streaming-service integration (Spotify/YouTube), internet access/remote control outside the LAN, multi-room sync, iOS app (iOS users still use the web UI), DRM'd files, importing stations from proprietary radio apps (e.g. Radio Garden — see §11A.1).

### Two usage modes (a single setting, `partyMode`)
| Mode | Behaviour |
|---|---|
| `personal` | Only admin can add. Guests (if any) see the queue read-only. Default after install: "just play my music on my JBL". |
| `party` | Guests join via QR and add songs within the per-user limit. |
| (`locked`) | Party running but new joins disabled (QR token rejected). Toggle, not a separate mode. |

---

## 2. Key decisions (summary)

| Topic | Decision | Why (one line) |
|---|---|---|
| Host runtime | **Node.js 24 LTS + TypeScript** (ESM) | One language for host, web, shared types; Capacitor 9 itself needs Node ≥ 24; easy for AI agents. |
| HTTP/WS | **Fastify 5** + `@fastify/websocket` + `@fastify/static` + `@fastify/multipart` | Fast, typed, schema validation, WebSocket plugin maintained. |
| DB | **SQLite** via `better-sqlite3` (WAL mode) | Single file, no server, synchronous API makes queue transactions atomic and simple. |
| Audio playback | **mpv** child process controlled over its **JSON IPC** | Plays everything, device selection built in (`--audio-device`, runtime `audio-device-list`), gapless, ReplayGain, tiny, excellent on Windows (WASAPI). |
| Web UI | **React 19 + Vite + TypeScript + Tailwind**, mobile-first, installable as PWA where possible | Most Cursor-friendly stack. |
| Realtime | **WebSocket** (server → clients broadcasts), REST for mutations | Simple mental model; REST is easy to test & rate-limit. |
| Android | **Capacitor** wrapper around the *same* web UI + ML Kit QR scanner plugin | One UI codebase; real APK; native QR scan, file picker, remembers host. Native Kotlin is overkill. |
| Contributing files | **Upload to host into `Uploads/<nickname>/`**, indexed and browsable by all (not stream from client) | Reliable when phones sleep/leave; host plays with mpv; see §10. |
| Admin auth | Password set at first run (localhost only), `scrypt`/Argon2id hash, opaque bearer session tokens | No default password; simple. |
| Queue limit | Count = user's songs still **waiting** (`queued`); slot returns the moment their song **starts playing** | Owner's explicit rule (§6). |
| Guest identity | Server-issued opaque **user token** stored on device (+ nickname) | Needed for per-user limits; honest about its limits (§9). |
| No-Bluetooth fallback | **Admin output bridge**: one admin phone (APK, native foreground media service) or laptop (browser tab) plays the host's stream into its own BT/AUX; host stays the brain | Works with any PC; phone browsers alone are unreliable with screen off (§11.5). |
| Transcode/relay | **ffmpeg** (bundled) | Radio relay to bridge/listeners as one MP3 stream; transcoding formats browsers/phones can't play. |
| Radio source | **Radio Browser** (community, open, documented API) + M3U/PLS URL + custom JSON URL + manual entry; stored in SQLite, "Refetch all" | Legit public directory; the attached Radio Garden app uses a proprietary backend (§11A.1). |
| Packaging | **Inno Setup installer**: portable Node + built app + mpv + ffmpeg + firewall rule + tray + autostart | Works without the user installing Node. Runs in the *user session*, not as a Windows service (§15). |

### Verified facts (checked while writing this plan)
- mpv option `--audio-device=<name>` exists; devices are listed with `--audio-device=help` or via the `audio-device-list` property; name is of the form `<ao>/<device>` (e.g. `wasapi/{guid}`), default `auto`. (mpv `options.rst`)
- mpv JSON IPC is enabled with `--input-ipc-server=<path>`; on Windows the path is a **named pipe** (`\\.\pipe\mpvsocket`). (mpv `ipc.rst`)
- npm versions seen on 2026‑12‑05: fastify 5.12, @fastify/websocket 11.3, better-sqlite3 13.2 (needs Node ≥ 22), music-metadata 13.0 (**ESM-only**), @capacitor/core & android 9.1 (CLI needs Node ≥ 24), @capacitor-mlkit/barcode-scanning 8.2 (peer `@capacitor/core >= 8`), @capacitor/barcode-scanner 4.0 (peer `>= 9`; alternative), @capacitor/preferences 8, bonjour-service 1.4, qrcode 1.5, systray2 2.1, vite 8, react 19, zod 4. mpv latest release v0.42.0.
- Radio Browser API is live: `https://all.api.radio-browser.info/json/servers` returned a server list (de1.api.radio-browser.info) and `/json/stations/search?countrycode=HR&hidebroken=true&order=clickcount&reverse=true` returned Croatian stations with fields `stationuuid, name, url, url_resolved, homepage, favicon, tags, country, countrycode, language, codec, bitrate, hls, lastcheckok, votes`.
- The attached XAPK is **Radio Garden 4.0.2** (`com.jonathanpuckey.radiogarden`, version code 6194392): its only visible backend is `radio.garden/api/...`, a proprietary, undocumented API; no Radio Browser usage found. Not used (§11A.1).
- **Agent instruction:** at scaffold time run `npm view <pkg> version` and use what's current; do not pin to numbers in this document blindly. If a plugin's peer range conflicts with the installed Capacitor major, pick the other QR plugin.

---

## 3. System architecture

```mermaid
flowchart LR
  subgraph Clients["Clients (same LAN / hotspot)"]
    B1["Browser (phone/laptop)\nReact web UI"]
    APK["Android APK (Capacitor)\nsame UI + QR scan + file picker"]
    HB["Host browser /host\n(QR screen, admin)"]
    BR["Admin output bridge\n(phone APK native service\nor laptop browser tab)"]
  end
  NET["Internet:\nRadio Browser API +\nstation streams"]

  subgraph Host["Host PC (Windows-first)"]
    direction TB
    TRAY["Tray launcher\n(systray2)"]
    API["Fastify server\nREST + WebSocket + static web UI"]
    subgraph Core["Core services (in-process)"]
      QS["QueueService\n(rules, limits, fairness)"]
      PS["PlayerService\n(mpv controller)"]
      LS["LibraryService\n(scan, watch, metadata, art)"]
      AS["AuthService\n(admin pw, sessions, users)"]
      OS["OutputService\n(device list/select)"]
      US["UploadService"]
      NS["NetService\n(LAN IP pick, mDNS, QR)"]
      RS["RadioService\n(sources, refetch, play)"]
      BS["BridgeService\n(single admin bridge)"]
    end
    FF["ffmpeg\n(radio relay / transcode)"]
    DB[("SQLite\nhrvatko-jukebox.db")]
    FS[("Music folders\n+ Uploads/<nickname>/\n+ data/art")]
    MPV["mpv.exe\n--idle --no-video\n--input-ipc-server"]
  end

  SPK1["AUX / 3.5mm\nWASAPI endpoint"]
  SPK2["Bluetooth speaker (JBL)\nWASAPI endpoint after OS pairing"]
  SPK3["JBL 720 via bridge's\nBluetooth / AUX"]

  B1 & APK & HB -- "HTTP :8787 + WS /ws" --> API
  API --> QS & PS & LS & AS & OS & US & NS
  QS & LS & AS & US --> DB
  LS & US --> FS
  PS -- "JSON IPC (named pipe)" --> MPV
  MPV --> SPK1 & SPK2
  MPV -. reads files .-> FS
  B1 -. "'Listen on this device':\nGET /api/stream/:id (Range)" .-> API
  TRAY --> API
  API --> RS & BS
  RS -- "fetch station lists" --> NET
  MPV -. "radio stream (host output)" .-> NET
  FF -. "radio stream (bridge/listeners)" .-> NET
  BR -- "WS /ws/bridge (control)\n+ HTTP audio (track Range / radio relay)" --> API
  BR --> SPK3
```

**Process model:** one Node process (host) + one child `mpv` process (+ short-lived `ffmpeg` processes for radio relay/transcoding). The web UI is a static bundle served by the host (so web, host and API versions always match). The APK ships the same bundle but talks to a configurable host URL (§12).

---

## 4. Components

| Component | Responsibility | Notes |
|---|---|---|
| `QueueService` | Single source of truth for queue; enforces rules; emits events | All mutations in one SQLite transaction; emits `queue.updated` with a monotonically increasing `rev`. |
| `PlayerService` | Starts/supervises mpv, loads next track, observes `time-pos`, `duration`, `pause`, `end-file`; exposes play/pause/seek/skip/volume | Restarts mpv if it dies; replays current position. |
| `OutputService` | Lists endpoints from mpv's `audio-device-list`, sets `audio-device`, persists choice, falls back when device vanishes | §11. |
| `LibraryService` | Scans root folders, reads tags (`music-metadata`), extracts cover art, full-text search, watches folders (`chokidar`) | §8. |
| `AuthService` | First-run admin password, login, session tokens, guest join, ban | §9. |
| `UploadService` | Receives files from clients into the user's upload folder, validates, dedupes, indexes; manages per-user folders (rename/delete) | §10. |
| `NetService` | Chooses LAN IPv4 address(es), builds join URL, QR PNG/SVG, optional mDNS advert | §13. |
| `BridgeService` | Admin output bridge: claim/handover/release, `/ws/bridge` control channel, heartbeat, reconciliation of bridge-reported events | §11.5. |
| `RadioService` | Radio sources (adapters: Radio Browser, M3U/PLS, JSON, manual), refetch, station search/favorites, radio mode, ICY now-playing | §11A. |
| `LiveRelay` / `Transcoder` | ffmpeg wrappers: one shared radio relay stream (fan-out to N listeners), per-request transcode for unsupported track formats | §11.4, §11.5, §11A. |
| `SettingsService` | Typed key/value settings in DB with defaults, broadcasts changes | |
| `AuditLog` | Records admin actions (remove, skip, kick, settings) | Small table; shown to admin. |
| Web UI | Pages: Join, Now Playing/Queue, Library/Search, Folders, Upload, Radio (admin), Output/Bridge (admin), Admin panel, Host screen (QR) | §14. |
| Tray launcher | Starts host hidden, tray menu (Open admin, Show QR, Open data folder, Start with Windows, Quit) | Phase 10. |

---

## 5. Data model (SQLite)

Use plain SQL migrations (`apps/host/src/db/migrations/0001_init.sql`, …) applied at startup; `PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;`. IDs: `INTEGER PRIMARY KEY` for tracks/queue, **random 128‑bit hex** (`crypto.randomUUID()`) for users/parties. Times are epoch milliseconds (INTEGER).

```sql
-- key/value settings, JSON-encoded values
settings(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)
-- keys: host_id, admin_password_hash, party_mode, per_user_limit (null|int),
--       allow_guest_uploads (bool, default TRUE), max_upload_mb (default 100), max_uploads_per_user (default 50, null=unlimited),
--       guest_upload_quota_mb (default 1000), uploads_root_path (default %USERPROFILE%\Music\HrvatkoJukebox\Uploads),
--       allow_duplicates (bool), replay_cooldown_min, queue_mode ('fifo'|'fair'),
--       output_device_name, output_device_desc, output_mode ('host'|'bridge'|'clients'), volume,
--       on_bridge_lost ('pause'|'host'), bridge_lost_timeout_s (60), bridge_resume_window_min (10),
--       player_mode ('queue'|'radio'), current_station_id, radio_auto_return ('off'|'queue_len'), radio_auto_return_n,
--       autoplay_when_empty ('off'|'shuffle_library'), join_locked (bool), listen_port, admin_lan_access (bool)

library_roots(
  id INTEGER PK, path TEXT UNIQUE NOT NULL, label TEXT,
  kind TEXT CHECK(kind IN ('folder','uploads')) NOT NULL,   -- exactly one 'uploads' root, label "Uploads"
  enabled INTEGER NOT NULL DEFAULT 1, last_scan_at INTEGER, last_scan_status TEXT)

tracks(
  id INTEGER PK, root_id INTEGER NOT NULL REFERENCES library_roots(id) ON DELETE CASCADE,
  rel_path TEXT NOT NULL, rel_dir TEXT NOT NULL,      -- rel_dir = parent folder of rel_path ('' = root), for Browse by folder
  size INTEGER NOT NULL, mtime_ms INTEGER NOT NULL,
  sha256 TEXT,                         -- filled for uploads (dedupe); optional for folders
  title TEXT, artist TEXT, album TEXT, album_artist TEXT,
  track_no INTEGER, disc_no INTEGER, year INTEGER, genre TEXT,
  duration_ms INTEGER, codec TEXT, bitrate INTEGER,
  art_hash TEXT,                       -- file name in data/art/<hash>.jpg (null = none)
  uploaded_by TEXT REFERENCES users(id),
  added_at INTEGER NOT NULL, missing INTEGER NOT NULL DEFAULT 0,
  UNIQUE(root_id, rel_path))
CREATE INDEX idx_tracks_dir ON tracks(root_id, rel_dir);
-- FTS5 virtual table tracks_fts(title, artist, album, genre, rel_path) kept in sync by triggers.

users(
  id TEXT PK, nickname TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,   -- sha256 of opaque token
  created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL,
  banned INTEGER NOT NULL DEFAULT 0, user_agent TEXT, last_ip TEXT)

parties(                                -- one 'active' row at a time; history is optional
  id TEXT PK, name TEXT, join_token TEXT NOT NULL UNIQUE, status TEXT CHECK(status IN ('active','ended')),
  created_at INTEGER NOT NULL, ended_at INTEGER)

admin_sessions(
  token_hash TEXT PK, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  last_ip TEXT, user_agent TEXT)         -- admin is a *capability*, not a separate user type

queue_items(
  id INTEGER PK, party_id TEXT NOT NULL REFERENCES parties(id),
  track_id INTEGER NOT NULL REFERENCES tracks(id),
  user_id TEXT REFERENCES users(id),     -- NULL = added by host/admin without a user identity
  added_by_admin INTEGER NOT NULL DEFAULT 0,
  sort_key REAL NOT NULL,                -- ordering; reorder = new key between neighbours (renumber when gaps < 1e-6)
  status TEXT NOT NULL CHECK(status IN ('queued','playing','played','skipped','removed')),
  added_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER)
CREATE INDEX idx_queue_active ON queue_items(party_id, status, sort_key);
CREATE INDEX idx_queue_user ON queue_items(party_id, user_id, status);

play_history(id INTEGER PK, party_id TEXT, track_id INTEGER, user_id TEXT, played_at INTEGER, completed INTEGER)

upload_folders(                          -- one per uploading user, inside the 'uploads' root
  id INTEGER PK, user_id TEXT UNIQUE REFERENCES users(id),
  folder_name TEXT NOT NULL UNIQUE COLLATE NOCASE,   -- sanitised on-disk name, e.g. 'Ana', 'Ana (2)'
  created_at INTEGER NOT NULL, renamed_at INTEGER)
uploads(id INTEGER PK, user_id TEXT, folder_id INTEGER REFERENCES upload_folders(id), track_id INTEGER,
        original_name TEXT, size INTEGER, sha256 TEXT, created_at INTEGER)

radio_sources(
  id INTEGER PK, name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('radio_browser','m3u','pls','json','manual')),
  config TEXT NOT NULL,                 -- JSON, see §11A.2
  enabled INTEGER NOT NULL DEFAULT 1, is_builtin INTEGER NOT NULL DEFAULT 0,
  last_fetched_at INTEGER, last_status TEXT CHECK(last_status IN ('never','ok','error')) DEFAULT 'never',
  last_error TEXT, station_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)

radio_stations(
  id INTEGER PK, source_id INTEGER NOT NULL REFERENCES radio_sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,            -- Radio Browser stationuuid, else sha1(stream_url)
  name TEXT NOT NULL, stream_url TEXT NOT NULL, url_resolved TEXT, homepage TEXT,
  favicon_url TEXT, favicon_file TEXT,  -- cached copy in data/radio-icons/
  codec TEXT, bitrate INTEGER, is_hls INTEGER NOT NULL DEFAULT 0,
  country TEXT, countrycode TEXT, language TEXT, tags TEXT, votes INTEGER, last_check_ok INTEGER,
  missing INTEGER NOT NULL DEFAULT 0,   -- not returned by the last refetch (kept if favorite)
  last_fetched_at INTEGER NOT NULL,
  UNIQUE(source_id, external_id))
-- FTS5 radio_stations_fts(name, tags, country, language) with triggers; indexes on (countrycode), (source_id)

radio_favorites(source_id INTEGER NOT NULL, external_id TEXT NOT NULL, added_at INTEGER NOT NULL,
  PRIMARY KEY(source_id, external_id))  -- keyed by external id so favorites survive refetch

radio_history(id INTEGER PK, station_id INTEGER, started_at INTEGER, ended_at INTEGER)

audit_log(id INTEGER PK, at INTEGER NOT NULL, actor TEXT, action TEXT NOT NULL, detail TEXT)
```

Artwork and radio icons are stored as files in `data/art/` and `data/radio-icons/`, not in the DB. Bridge state is in memory (plus the settings above); claims/handovers go to `audit_log`.

---

## 6. Queue & fairness rules (the heart of the app)

### 6.1 Definitions
- **Pending item** = `queue_items` row of the current party with `status = 'queued'` (waiting, not yet started) and `added_by_admin = 0`.
- **User's usage** = number of their pending items. The **currently playing song does not count.**
- **Slot returns** the moment the user's song **starts playing** (status `queued → playing`). With limit 1: user adds song A → can't add another while A is waiting → as soon as A starts, they may queue B (which will play after everything already waiting).
- Anything else that takes an item out of `queued` (admin remove, party end) also frees the slot — it falls out of the count automatically. There is no separate "refund" bookkeeping: usage is always derived from status.
- **Limit** `per_user_limit`: `null` = unlimited, `0` = guests cannot add, `N≥1` = max waiting songs per guest. Admin is exempt, always (admin-added items have `added_by_admin = 1` and never count).

### 6.2 Add-to-queue algorithm (one transaction, `BEGIN IMMEDIATE`)
```
addToQueue(actor, trackId):
  if party_mode == 'personal' and !actor.isAdmin -> 403 GUESTS_CANNOT_ADD
  if actor.user.banned -> 403 BANNED
  track = tracks[trackId]; if !track or track.missing -> 404
  if !actor.isAdmin:
     if per_user_limit != null:
        used = count(queue_items where party=current and user_id=actor.user and status='queued' and added_by_admin=0)
        if used >= per_user_limit -> 409 LIMIT_REACHED {limit, used}
     if !allow_duplicates and exists(item with same track_id and status in ('queued','playing')) -> 409 ALREADY_QUEUED
     if replay_cooldown_min > 0 and track played within cooldown -> 409 PLAYED_RECENTLY
     rate limit: max 10 add requests / minute / user -> 429
  insert item (added_by_admin = actor.isAdmin) with sort_key = (queue_mode=='fifo') ? max(sort_key)+1 : fairPosition(user)
  if nothing is playing -> PlayerService.playNext()
  broadcast queue.updated + quota.updated(actor.user)
```
Because SQLite + `better-sqlite3` serialise writers, two simultaneous adds from the same user cannot both slip past the limit.
Note: if the queue is empty, the added song starts immediately → the user's usage is back to 0 at once. That is intended.

### 6.3 Ordering modes
- `fifo` (default): append to end. Admin can drag to reorder, or "Play next".
- `fair` (round-robin): each user's *n*-th waiting song is placed after every other user's *n*-th song; admin-added items go to the end unless "Play next". Implement as a pure function `fairPosition(queue, userId)` with unit tests — it computes the sort_key; it never rewrites other items. Recommended at big parties because "slot returns on start" lets fast users re-queue quickly.

### 6.4 State machine for an item
```
queued ──start──▶ playing ──eof──▶ played        slot returned at "start" (queued → playing)
   │                 └─admin skip──▶ skipped     no quota effect (slot already returned)
   └─admin remove──▶ removed                     slot returned (item no longer queued)
playing ──mpv error/file missing──▶ skipped      no quota effect; continue with next
```
Every transition out of `queued` broadcasts `quota.updated` to the owning user.

### 6.5 Edge cases (must have tests)
1. Limit 1: add A → second add blocked (`LIMIT_REACHED`) → A starts playing → add B allowed → while B waits, add C blocked.
2. Admin removes a user's *waiting* song → slot returned immediately; user sees "your song was removed by the admin".
3. Admin skips/removes the *currently playing* item → next song starts; no quota change for the skipped song's owner.
4. Limit lowered below a user's current usage → existing items stay; user can't add until usage < new limit. Limit raised/removed → effective immediately; broadcast `quota.updated` to everyone.
5. Admin reorders → no quota effect (only status matters).
6. Track file deleted/unreadable at play time → mark `skipped`, `tracks.missing=1`, notify admin, play next.
7. Same song added by two users → blocked unless `allow_duplicates` (applies to waiting **and** currently playing); message says who has it queued.
8. Queue empty → player idles; next add starts playback immediately (user's usage returns to 0 at once). Optional `autoplay_when_empty='shuffle_library'` plays random tracks as admin/auto items (`added_by_admin=1`, flagged `auto`), dropped as soon as a human adds something.
9. Host app restarts mid-party → item with `status='playing'` stays `playing` and is resumed at its last saved position (saved every 5 s), so its owner's slot is **not** taken back. Queued items keep their order. Party and users persist.
10. User clears browser data / uses another device → new identity (can't be fully prevented; see §9). Admin sees list of users and can ban/rename.
11. Banned user's waiting songs: kept by default, with an admin action "remove all from this user".
12. Party ended by admin: waiting items → `removed`, join token rotated, new party row on "Start new party".
13. Two admins (two tabs) reorder simultaneously → reorder API takes `{ itemId, afterItemId|null }` (ids, not indexes) and returns the new state with `rev`. The `playing` item can't be reordered.
14. Upload + "add to queue after upload" while at the limit → file is still uploaded into the user's folder; the queue add returns `LIMIT_REACHED` and the UI offers "queue it later".
15. Concurrent double-add from the same user (two tabs) at limit-1 → exactly one succeeds.
16. **Radio mode**: the queue is paused (the interrupted song stays `playing`, position saved; its owner's slot was already returned). Guests can still add songs within their limit, but because no song starts during radio, users at their limit stay blocked until the admin returns to the queue (UI says so). Returning resumes the interrupted song at its saved position.
17. **Bridge mode**: an item becomes `playing` (slot returned) when the **bridge reports `started`**, not when the host sends it; `played` when the bridge reports `ended`. If the bridge is unreachable, statuses freeze until it reconnects and replays its buffered events (§11.5.5).

### 6.6 Anti-abuse basics
- Join requires valid `join_token`; admin can rotate it (old QR stops working; existing users keep their tokens) or lock joins.
- Nickname: 1–24 chars, trimmed, unique case-insensitively (a second "Ana" becomes `Ana (2)` — same rule as upload folders, §10.3).
- Per-user rate limits on add/search/upload (token bucket, in memory). Global body-size limits.
- Max users connected (default 100) and max WS connections per user (3).
- Admin: ban/unban, rename, "remove all from user", "kick" (invalidate token).
- Optional later: "party passcode" typed at join (in addition to QR token).

---

## 7. Playback engine (mpv)

### 7.1 Why mpv
Plays practically every audio format, supports device selection by name, hot-switching the device at runtime (`set_property audio-device`), ReplayGain, gapless playlists, JSON IPC on Windows named pipes and Unix sockets, no GUI needed (`--no-video --idle`). Alternatives considered:
- **libVLC** (`vlc` / bindings): also device-capable but Node bindings are poor.
- **Node audio libs** (`naudiodon`/PortAudio, `speaker`): you must decode yourself (ffmpeg), handle gapless/seek, and native build pain on Windows.
- **Play in the host's browser** (a Chromium tab outputs audio): can't pick OS endpoints reliably (`setSinkId` is gated by permission & browser support) — rejected for the main path, but it *is* the "play on this device" mode.

### 7.2 Launch arguments
```
mpv --idle=yes --no-video --no-terminal --force-window=no --audio-display=no
    --input-ipc-server=\\.\pipe\hrvatko-jukebox-mpv
    --audio-device=<saved device name or auto>
    --volume=<saved> --replaygain=track --gapless-audio=yes --keep-open=no
    --msg-level=all=warn --log-file=<data>/logs/mpv.log
```
`PlayerService` spawns this, then connects to the named pipe with `net.connect('\\\\.\\pipe\\hrvatko-jukebox-mpv')` (Node supports Windows named pipes natively). Protocol: newline-delimited JSON.

### 7.3 IPC calls used
```jsonc
{"command":["loadfile","D:\\Music\\a.flac","replace"],"request_id":1}
{"command":["set_property","pause",true]}
{"command":["seek",30,"absolute"]}
{"command":["set_property","volume",70]}
{"command":["set_property","audio-device","wasapi/{0.0.0.00000000}.{guid}"]}
{"command":["get_property","audio-device-list"]}   // -> [{"name":"auto","description":"Autoselect device"}, {"name":"wasapi/...","description":"Speakers (Realtek...)"}]
{"command":["observe_property",1,"time-pos"]} // also duration, pause, idle-active, audio-device
// events: {"event":"end-file","reason":"eof"|"stop"|"error"|"quit"}, {"event":"file-loaded"}, {"event":"property-change",...}
```
Resolve every request by `request_id` with a timeout (3 s). Reconnect with backoff if the pipe closes; respawn mpv if the process exits.

### 7.4 Track-advance logic
1. On `end-file reason=eof` → mark current item `played`, write `play_history`, pick next `queued` by `sort_key`, `loadfile … replace`, mark `playing`, broadcast.
2. `reason=error` → mark `skipped` without penalty, try next.
3. `reason=stop` triggered by our own skip/replace → ignore (use a "expecting stop" flag).
4. MVP uses `replace` (tiny gap). **Phase 11**: prefetch the next item with `loadfile … append` for true gapless (keep playlist in sync: mpv playlist length ≤ 2).
5. Position for clients: `time-pos` is observed; the server broadcasts a `playback.tick` once per second (and immediately on pause/seek/track change).

### 7.4a Radio in mpv (host output)
- `loadfile <url_resolved|stream_url> replace`; mpv handles Icecast/Shoutcast (ICY), HLS and playlist URLs (.m3u/.pls) through its built-in demuxers.
- Now-playing: `observe_property` on `metadata` (keys `icy-title`, `icy-name`) and `media-title`; broadcast `radio.nowPlaying` on change.
- Start mpv additionally with `--ytdl=no` and keep `--load-unsafe-playlists` off; **only `http:`/`https:` station URLs are ever passed to mpv** (validated server-side) so a malicious playlist can't make mpv open local files or other protocols.
- Errors (`end-file reason=error`) → retry with backoff 2/5/10/30 s; after 5 failures notice `STATION_OFFLINE` and stop (stay in radio mode).

### 7.5 File paths
Store `root.path + rel_path`; use `path.join`, never string concat. On Windows pass absolute paths with backslashes; Node `spawn` with args array (no shell) to avoid quoting problems with spaces/unicode (Croatian characters č ć š đ ž must work — add a test fixture with such file names).

---

## 8. Library scanning, metadata & search

- **Roots**: admin adds/removes folders (`POST /api/admin/library/roots {path,label}`). The server validates that the path exists and is a directory. Network shares (`\\NAS\Music`) and USB drives are allowed; offline roots mark tracks `missing=1` rather than deleting rows.
- **Folder picker for the admin:** because the browser can't give real paths, the host exposes `GET /api/admin/fs/browse?path=` (admin-only, lists drives/directories on the *host*) and the UI shows a tree picker. Also accepted: paste a path.
- **Scan**: walk recursively, extensions allowlist `mp3 flac m4a aac ogg oga opus wav wma aiff alac`. Incremental: skip files whose `(size, mtime_ms)` unchanged. Run in a worker (`worker_threads`) or chunked async loop so the API stays responsive; progress is broadcast (`library.scan.progress`).
- **Tags & art**: `music-metadata` (`parseFile(path, {skipPostHeaders:true})`; ESM-only → project is `"type":"module"`). Extract the first embedded picture → write `data/art/<sha1>.jpg` (store original bytes; optionally downscale to 512px with `sharp` later). Fallback: `cover.jpg|folder.jpg|front.jpg` in the folder. Missing title → filename without extension; artist → parent folder name guess.
- **Watching**: `chokidar` per root with debounce; also a manual "Rescan" button. (Watching UNC shares is unreliable → fall back to periodic rescan.)
- **Browse by folder**: every root is shown as a top-level folder (e.g. "Music (D:\Music)", "Uploads"); `GET /api/library/folders?rootId=&dir=` returns `{ subfolders:[{name, trackCount}], tracks:[...] }` built from `tracks.rel_dir` (no disk access per request). The **Uploads** root contains one subfolder per uploader (`Uploads/Ana/`, `Uploads/Marko/`…), visible to **all** users. Breadcrumb navigation; "Add folder to queue" for admin only.
- **Search**: SQLite **FTS5** over title/artist/album/genre/path with prefix queries (`term*`) and diacritics-insensitive tokenizer (`tokenize='unicode61 remove_diacritics 2'`) so "cesarica" finds "Cesarić". Endpoints: `GET /api/library/search?q=&limit=&offset=`, `/api/library/artists`, `/albums`, `/albums/:id/tracks`, `/random`.
- Large libraries (50k+ tracks): paginate everything, UI uses virtualised lists.

---

## 9. Authentication, identity & roles

### 9.1 Roles
| Role | How obtained | Can |
|---|---|---|
| **Guest** | Join via QR/URL with `join_token` + nickname → receives `userToken` | Browse, search, add to queue within limit, upload (if allowed), listen-on-this-device, see queue |
| **Admin** | From any joined (or host-local) client: tap **Admin** → enter password → receives `adminToken` | Everything: remove, reorder, add unlimited, skip, pause, volume, outputs, library roots, limits, ban, rotate QR, end party |

Admin is a *capability* attached to a session, so the admin's own songs are attributed to their user but exempt from limits.

### 9.2 First run
On first launch there is no admin password. The **setup wizard is only reachable from localhost** (`req.ip` is `127.0.0.1`/`::1`) at `http://localhost:8787/setup`: set password (min 8 chars; show a "generate passphrase" button), choose first music folder, pick output. Until set, all `/api/admin/*` return `409 SETUP_REQUIRED` and `/setup` from non-local IPs return 403. Password reset: CLI `pnpm reset-admin` (installed build: `hrvatko-jukebox.cmd reset-admin`) (needs local file access) that clears `admin_password_hash`.

### 9.3 Password hashing and sessions
- Hash: **Argon2id** (`argon2` npm package has prebuilt binaries) *or* Node's built-in `crypto.scrypt` (N=2^15, r=8, p=1, 16-byte salt) to avoid any native dependency. **Recommendation:** use built-in scrypt; store as `scrypt$N$r$p$saltB64$hashB64`; compare with `timingSafeEqual`.
- `POST /api/admin/login {password}` → `{adminToken, expiresAt}`. Token = 32 random bytes base64url; DB stores only `sha256(token)`. TTL 12 h sliding (configurable); `POST /api/admin/logout` deletes it; "log out all admins" in settings.
- **Brute-force protection:** max 5 failures / 5 min per IP (and 20 / hour global) → 429 with `Retry-After`; constant-time compare; log failures in `audit_log`.
- **Transport of tokens:** `Authorization: Bearer <token>` header for REST; WebSocket authenticates with the first message `{"type":"auth","userToken":"…","adminToken":"…"}` (not in the URL → doesn't leak into logs). Stored in `localStorage` (web) / `@capacitor/preferences` (APK). Bearer headers (not cookies) → no CSRF problem.
- Guests' `userToken`: 32 random bytes, hashed in DB, long-lived (30 d).

### 9.4 Identifying users — honest limits
Identity = `userToken` stored on the device (+ nickname). That is enough for friendly party limits, but a guest who clears storage or opens a private tab becomes a new person and gets a fresh quota. Mitigations: (a) admin can lock joins after people have arrived, (b) QR token can be rotated, (c) admin sees the user list (nickname, last seen, device UA, queued count) and bans abusers, (d) optional "party passcode". Do **not** use IP/MAC addresses for identity (changing/shared/random MACs on phones).
Because browsers scope storage per origin (`http://IP:PORT`), a changing host IP creates a new identity → recommend a DHCP reservation/static IP for the PC; the APK stores the identity per `hostId` (not per IP) to survive IP changes.

### 9.5 Local-only admin option
Setting `admin_lan_access=false` makes `/api/admin/login` accept only requests from localhost (the host PC's own browser). Safest for large parties on shared Wi‑Fi, but the admin then can't use their phone. Default is `true` (admin can log in from any device on the LAN). The LAN is plain HTTP, so see §16 for the sniffing risk.

---

## 10. Choosing or contributing music

Guests have two ways to get a song into the queue:
1. **Pick from the host library** — browse by folder / artist / album, or search, then **Add**. Includes every user's upload folder.
2. **Upload their own** — the file goes into **their named folder** on the host, is indexed, and can then be queued (and browsed/queued by everyone else too).

### 10.1 Why upload (vs. streaming from the client)
| | A. **Upload to host** (chosen) | B. Stream from client |
|---|---|---|
| Reliability | High: after upload the phone can sleep/leave | Low: mobile browsers suspend tabs, Wi‑Fi roams, screen-off kills the stream mid-song |
| Playback | Native file for mpv → gapless, seek, all codecs | Client would have to run a server/WebRTC — not possible from a plain browser |
| Shared browsing | Song stays in `Uploads/<nickname>/` for everyone | Disappears when the device leaves |
| Cost | Disk space + a few seconds of upload | None |
| Complexity | **Low** | **High** |

### 10.2 Folder layout
```
<uploads_root>                       default: %USERPROFILE%\Music\HrvatkoJukebox\Uploads  (admin can change)
├─ Ana\
│   ├─ Oliver Dragojević - Cesarica.mp3
│   └─ ...
├─ Marko\
└─ Ana (2)\                          second user who also chose "Ana"
```
- The uploads root is registered as a library root with `kind='uploads'` (label "Uploads"). It lives in the user's Music folder (not hidden in `%APPDATA%`) so Zeljko can find/keep the files in Explorer.
- Admin can change `uploads_root_path` (e.g. to a bigger drive); the app offers to move existing folders.

### 10.3 Folder naming & collisions
- The folder is created on the user's **first** upload and bound to their **user id** (`upload_folders.user_id`), not to the nickname string. Later nickname changes don't move files (admin can rename the folder).
- `folder_name` = sanitised nickname: Unicode NFC; keep letters (incl. č ć š đ ž), digits, space, `-`, `_`, `.`; replace others with `_`; collapse spaces; trim trailing dots/spaces (Windows rule); max 40 chars; reject Windows reserved names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`) by appending `_`; empty result → `Guest`.
- Collision (case-insensitive, Windows filesystem is case-insensitive): append ` (2)`, ` (3)`… — enforced by `UNIQUE COLLATE NOCASE` + retry inside a transaction.
- File names inside the folder: sanitised original name (same rules, max 120 chars, keep extension); if the name exists → ` (2)` suffix. Dedupe by SHA‑256 **within the user's folder** (same file uploaded twice by the same user → returns existing track). The same file uploaded by two different users is stored in both folders (each user "owns" their copy; simpler mental model).
- Users never send paths; the server decides the folder.

### 10.4 Upload flow
1. Client UI: **Upload** tab → `<input type="file" accept="audio/*" multiple>` (also `webkitdirectory` on desktop browsers). On the Pixel (Chrome or the APK WebView) this opens the Android file picker (local storage, Downloads, Drive).
2. For each file: `POST /api/uploads` (multipart, one file per request, streamed). Progress via `XMLHttpRequest.upload.onprogress`. 2 uploads in parallel.
3. Host: check `allow_guest_uploads`, per-user count/size quotas and free disk (refuse if < 1 GB free) → `@fastify/multipart` with `limits.fileSize = max_upload_mb` → write to `<uploads_root>\.tmp\<uuid>` while hashing → sniff with `music-metadata` (reject non-audio regardless of extension, reject if no duration) → dedupe → move into `<uploads_root>\<folder_name>\<file>` → insert `tracks` (`uploaded_by`, `rel_dir = folder_name`) and `uploads` → respond `{trackId}` and broadcast `library.updated`.
4. Checkbox "Add to queue after upload" (default on) → normal `POST /api/queue`, subject to the per-user limit (if at the limit the upload still succeeds; §6.5 #14).
5. Guard rails: extension allowlist, rate limit, temp files deleted on abort/startup, chokidar ignores `.tmp`.

### 10.5 Upload settings (admin) & defaults
| Setting | Default | Notes |
|---|---|---|
| `allow_guest_uploads` | **ON** | Core feature per owner; admin can switch off (e.g. huge public party). Admin can always upload. |
| `max_upload_mb` | 100 | Per file. |
| `max_uploads_per_user` | 50 | Files per user folder; `null` = unlimited. |
| `guest_upload_quota_mb` | 1000 | Total per user folder. |
| `uploads_root_path` | `%USERPROFILE%\Music\HrvatkoJukebox\Uploads` | |

Uploads persist across parties (they're part of the shared library); no auto-delete.

### 10.6 Admin folder management
Admin → **Uploads** panel: list of user folders (name, owner nickname, file count, size, last upload) with actions **Rename folder** (renames on disk + updates `rel_path`/`rel_dir` in one transaction; queued items keep working because they reference track ids), **Delete folder** (removes files + tracks; any *waiting* queue items for those tracks become `removed`; the currently playing track finishes first), **Delete single file**, **Set per-user override quota** (optional). All actions go to `audit_log`.

### 10.7 Admin's own extra music
Admin can also add more host folders (Library → Folders: any local drive, USB drive or `\\NAS\share`), or copy music to the host. Uploading from the phone works for the admin too (lands in the admin's own folder).

---

## 11. Output device handling

### 11.1 How it works on Windows 11
- Windows exposes every playback destination as an **audio endpoint** (WASAPI): the headphone/line-out jack (`Speakers`/`Headphones (Realtek…)`), HDMI/DisplayPort, USB DACs, and **Bluetooth speakers once paired and connected**.
- The app doesn't pair Bluetooth itself. mpv lists endpoints in `audio-device-list`; the app shows them, and `set_property audio-device <name>` switches output **live** (verify empirically — fallback: restart mpv and seek back to `time-pos`).

### 11.1a Two ways to use the JBL 720
| | **AUX (3.5 mm cable)** | **Bluetooth** |
|---|---|---|
| Setup | Cable from the PC's headphone/line-out jack (desktop: green rear jack or front headphone jack; laptop: combo jack) to the JBL's AUX-in. In the app pick the `Speakers`/`Headphones (Realtek…)` endpoint (name depends on the sound card). | Once: Windows 11 **Settings → Bluetooth & devices → Add device → Bluetooth**, put the JBL in pairing mode. Afterwards turn the JBL on → Windows connects it → endpoint `Speakers (JBL …)` appears → pick it in the app. |
| Quality | Analog, uncompressed; depends on the PC's sound output (cheap onboard audio can hiss or hum — a ground-loop isolator fixes hum) | Compressed codec (typically SBC or AAC on Windows 11) — fine for parties, slightly below wired |
| Latency | ~0 | ~100–300 ms (irrelevant for a jukebox; only noticeable vs. "listen on this device") |
| Range / reliability | Cable length; never drops | ~10 m, walls/bodies reduce it; can drop when the speaker auto-sleeps or someone's phone grabs it |
| Volume | Set Windows volume high, control in app; JBL volume as the master | Windows/BT absolute volume may link PC and speaker volume |

Bluetooth gotchas to show as help text in the Output panel:
- A speaker can appear as **two** endpoints: *Stereo* (A2DP, good) and *Hands-Free* (HFP, phone quality). Pick the stereo one; the app labels "Hands-Free" endpoints with a warning.
- If the JBL is connected to a phone, disconnect it there first (or the PC can't connect).
- If the PC has no Bluetooth: a USB Bluetooth 5.x dongle, or use AUX.
- Turning the speaker off removes the endpoint → app pauses and waits (§11.3).

### 11.2 Output modes
| Mode (`output_mode`) | Meaning |
|---|---|
| `host` (default) | mpv on the host plays to the selected endpoint (`auto` = Windows default device). |
| `bridge` | mpv stays idle; **one admin device** (phone APK or laptop browser) is the speaker: it plays the host's stream into its own Bluetooth/AUX (e.g. the JBL 720), host stays in charge of queue/radio — §11.5. For PCs without Bluetooth or when the speaker is far from the PC. |
| `clients` | mpv is paused/muted; each client that has "Listen on this device" on plays the stream in its own browser/app — see §11.4. Useful for "personal" use from a phone with headphones, or a silent disco. |

"Listen on this device" is also a per-client toggle available *while* `host` mode is active (guest listens along with their headphones, no effect on others).

### 11.3 OutputService behaviour
- `GET /api/outputs` → `{ mode, current: {name, description}, devices: [{name, description, isDefault, kind: 'bluetooth'|'aux'|'hdmi'|'usb'|'unknown'}] }`. `kind` is a **heuristic from the description string** ("bluetooth", "jbl", "hands-free", "hdmi", "realtek"); never rely on it for logic.
- `PUT /api/admin/outputs {name}` → `set_property audio-device`; verify by reading back the `audio-device` property; persist `name` **and** `description`.
- Refresh: poll `audio-device-list` every 5 s while the admin panel is open (and on demand with a "Refresh" button) and broadcast `outputs.updated` if changed. If hot-plug turns out not to refresh in mpv's list on some drivers, restart mpv (position preserved) when the admin presses Refresh.
- On boot: match saved device by `name`, else by `description`, else fall back to `auto` and raise an admin notice "JBL not found — using default device".
- If the selected device disappears mid-play: mpv may error or switch; the service listens for `audio-device` property changes/`end-file` errors, pauses playback, notifies "Output lost", and (setting) either waits for reconnect or falls back to default. Default: **pause and wait**, auto-resume when the same device returns.
- Volume: mpv `volume` (0–100, app-level) is controlled in the UI (admin; optionally guests via a "guests can change volume" setting off by default). Tell the user to leave Windows' system volume and the JBL's own volume high enough; mpv volume is relative to it.

### 11.4 "Play on this device" (browser/phone output)
- `GET /api/stream/:trackId` → serves the original file with **HTTP Range** support (`206`), correct `Content-Type`, `Accept-Ranges: bytes`, `Cache-Control: private, max-age=3600`; auth by `Authorization` (for `fetch`) **or** short-lived signed query token `?st=` (needed because `<audio src>` can't send headers; token = HMAC(trackId, userId, expiry 1 h)).
- Client has an `<audio>` element + Media Session API (lock-screen controls, artwork). When the user toggles "Listen on this device" the client plays the current track at the server's position, and follows track changes.
- **Sync:** server messages carry `{ trackId, positionMs, serverTimeMs, state }`. Client computes `target = positionMs + (Date.now() - serverTimeMs - clockOffset)`; if |`audio.currentTime*1000 − target`| > 700 ms → seek; otherwise leave. Estimate `clockOffset` with a few `GET /api/time` round trips (NTP-style, take lowest RTT). Don't promise tight sync (±0.3–0.7 s is realistic) — this is for listening along, not multi-room.
- Formats: browsers play mp3/aac/m4a/ogg/opus/wav/flac. For others (wma, aiff, alac) `GET /api/stream/:trackId?transcode=1` pipes through **ffmpeg** to MP3 320 kbps (no Range/seek; seeking restarts with `-ss`). Implemented with the bridge in Phase 8; until then the UI shows "host only".
- Radio for listeners: `GET /api/live/radio.mp3` (shared relay, §11.5.3).
- Autoplay policies: mobile browsers need a user gesture for the first `audio.play()`; the toggle button is that gesture.
- Android APK: WebView plays the same stream for casual listening; reliable screen-off playback uses the native BridgePlayer plugin (§12.3), which "Listen on this device" can reuse.

### 11.5 Admin output bridge (PC without Bluetooth, or speaker far from the PC)
The admin's phone or laptop connects to the speaker (JBL 720 via its own Bluetooth, or AUX cable from the phone/laptop jack) and plays what the host tells it. The host keeps the library, queue, limits and radio; the bridge is just a remote speaker.

#### 11.5.1 How audio gets to the bridge (chosen design)
| Content | Transport | Why |
|---|---|---|
| Queue tracks | **Per-track HTTP Range playback**: host sends `load {itemId, url:/api/stream/:id?st=…, startMs}` plus the **next** item for prefetch; bridge plays files natively | No transcoding, original quality, instant seek, gapless-ish with prefetch, survives short network hiccups (track is buffered) |
| Unsupported formats (wma/aiff/alac) | Same, with `?transcode=1` (ffmpeg → MP3 320) | Phones/ExoPlayer can't decode some |
| Radio | **Host relay** `GET /api/live/radio.mp3`: host reads the station once (ICY-aware reader → ffmpeg → MP3 192 kbps chunked HTTP), fans out to the bridge and any listeners | One upstream connection, one codec the phone always plays, HLS/odd codecs handled on the host, ICY title parsed on the host; adds ~2–5 s latency (irrelevant) |

Rejected: one continuous "live" transcoded stream for everything (simpler client, but a constant ffmpeg process, lossy re-encode of every track, seek/skip latency and drift) — kept only for radio.

#### 11.5.2 Control protocol (`/ws/bridge`, admin-authenticated)
Host → bridge: `load {itemId, url, startMs, meta}`, `prefetch {itemId, url, meta}`, `pause`, `resume`, `seek {ms}`, `volume {0-100}`, `radio {url, meta}`, `stop`, `revoked`.
Bridge → host: `hello {deviceName, platform:'android-native'|'browser', capabilities:{codecs[]}}`, `state {itemId|radio, positionMs, state, bufferedMs}` every 2 s (doubles as heartbeat), `started {itemId, atMs}`, `ended {itemId, atMs}`, `error {itemId, code}`, `localPause`/`localResume` (user pressed the notification controls — treated as admin pause/resume).
The bridge is the **clock** in bridge mode: queue status transitions follow its `started`/`ended` events (§6.5 #17). With the prefetched next item the bridge can advance on its own if the socket drops; events are buffered with timestamps and replayed on reconnect.

#### 11.5.3 Phone vs laptop as bridge — screen-off reality
- **Android APK (recommended for phones):** native `BridgePlayer` plugin (§12.3): Media3 ExoPlayer inside a `MediaSessionService` running as a **foreground service** (`mediaPlayback` type) with media notification, wake + Wi‑Fi lock (`setWakeMode(C.WAKE_MODE_NETWORK)`), and its **own** OkHttp WebSocket to `/ws/bridge`, so playback and control keep working with the screen off even if the WebView is suspended. Ask the user to exempt the app from battery optimisation (Settings link in the app).
- **Android Chrome tab (fallback):** an `<audio>` element usually keeps playing the current track with the screen off, but timers are throttled, the WebSocket can be dropped after a few minutes, and starting the next track from background JS is unreliable. The Screen Wake Lock API needs HTTPS, so it's unavailable on the plain-HTTP LAN. → Supported as "best effort, keep the screen on"; the UI warns.
- **Laptop browser tab (Chrome/Edge):** reliable while the tab stays open and the laptop doesn't sleep (audio-playing tabs aren't throttled; exclude the site from Edge "sleeping tabs"; power plan "never sleep when plugged in"). Uses the same JS bridge client as the Android Chrome fallback.

#### 11.5.4 Single bridge, claim & handover
- Only **one active bridge**. Admin taps **"Use this device as speaker"** → `POST /api/admin/bridge/claim {deviceName}` → `{bridgeToken}`; device opens `/ws/bridge`. `output_mode` becomes `bridge`.
- If another bridge is active, the claim requires `force:true` (UI: "Move output from Ana's phone to this laptop?"). Host sends `revoked` to the old one (it stops immediately), then `load` to the new one at the old bridge's last reported position + elapsed time. Small gap (~1 s), no double audio.
- `POST /api/admin/bridge/release` (or switching `output_mode` to `host`) → bridge gets `stop`; host mpv resumes the current item at the same position on its selected device.

#### 11.5.5 Disconnects
- No `state` for **15 s** → bridge status `unreachable`: host shows a warning to admins, **freezes** queue advancement (doesn't start anything elsewhere, doesn't change statuses/slots). The bridge, meanwhile, keeps playing what it has buffered (current + prefetched next) and reconnects with backoff; if it can't reach the host for `bridge_lost_timeout_s` (60 s) it finishes the current track and pauses.
- After 60 s unreachable, the host applies `on_bridge_lost`: `pause` (default — playback state paused at the last known position; when the same bridge reconnects within `bridge_resume_window_min` (10 min) it is told to resume) or `host` (switch `output_mode` to `host` and continue on the PC's selected output).
- On reconnect the bridge sends `hello` + buffered `started/ended` events; the host reconciles (marks items `playing`/`played` with the reported times, returns slots, picks the correct next item) and sends a fresh `load`/`prefetch`.

---

## 11A. Internet radio (admin-only)

### 11A.1 About the attached app (Radio Garden) — why it isn't the source
The attached XAPK is **Radio Garden 4.0.2** (`com.jonathanpuckey.radiogarden`). It loads stations from Radio Garden's own **proprietary, undocumented** backend (`radio.garden/api/…`); there is no public API or licence to reuse its station directory, and reverse-engineering or scraping it out of the app would breach its terms. So Hrvatko Jukebox does **not** fetch from Radio Garden. Instead the default source is **Radio Browser** (radio-browser.info): a community-maintained, open directory with a documented, free API, tens of thousands of stations including the Croatian ones (e.g. Otvoreni radio, Extra FM appear in a live HR query). Any specific Radio Garden favourite that's missing can be added as a manual station using the stream URL published on the station's own website, or via the station's official M3U/PLS link.

### 11A.2 Radio sources (pluggable adapters)
Interface: `fetch(config, ctx) → Promise<StationInput[]>` with `ctx` providing an HTTP client (20 s timeout, 10 MB max body, `User-Agent: HrvatkoJukebox/<version>`).
| Type | `config` | Behaviour |
|---|---|---|
| `radio_browser` | `{countrycode?:'HR', tag?, language?, name?, order:'votes'\|'clickcount'\|'name', limit:500 (max 5000), hidebroken:true}` | Discover servers via `GET https://all.api.radio-browser.info/json/servers` (fallback: DNS lookup of `all.api.radio-browser.info`), pick one at random, `GET /json/stations/search?...`; map `stationuuid→external_id, url_resolved/url, favicon, tags, country, countrycode, language, codec, bitrate, hls, lastcheckok, votes`. When a station is played, call `/json/url/{stationuuid}` (click counting, as the API docs ask) — fire-and-forget. |
| `m3u` | `{url}` | Parse `#EXTM3U` / `#EXTINF:-1 tvg-logo="…" group-title="…",Name` + URL lines. |
| `pls` | `{url}` | Parse `FileN=` / `TitleN=`. |
| `json` | `{url, itemsPath:'stations', map:{name:'title', streamUrl:'url', favicon?, country?, tags?, codec?, bitrate?}}` | For any public JSON list the admin trusts. |
| `manual` | `{}` | "My stations": admin types name + stream URL (+ optional icon/tags). Never refetched. |
All station URLs must be `http:`/`https:`; others are dropped during fetch.

Seeded on first run: **"Radio Browser — Hrvatska"** (`countrycode:'HR', order:'votes', limit:500`), **"Radio Browser — Top 500 world"**, **"My stations"** (manual).

### 11A.3 Refetch
- **Per source:** `POST /api/admin/radio/sources/:id/refetch`. **All:** `POST /api/admin/radio/refetch-all` runs enabled non-manual sources sequentially, progress via WS `radio.fetch.progress`.
- Upsert inside one transaction per source: new → insert; existing (`source_id, external_id`) → update fields; not returned → `missing=1` (hidden from lists unless favourite; un-hidden if it comes back). Errors leave the previous station list intact and set `last_status='error', last_error`.
- Favorites live in `radio_favorites` keyed by `(source_id, external_id)` so they survive refetch. Favicons are downloaded lazily, size-limited (512 KB, image types only), cached in `data/radio-icons/`, served by `GET /api/radio/icon/:stationId` (avoids mixed content and leaking guest IPs to third parties).
- Optional (Phase 11): weekly automatic refetch.

### 11A.4 Admin UI & search
**Radio** tab (admin only): Sources (list with status/count/last fetched, Add source wizard, Refetch, **Refetch all**, enable/disable, delete) and Stations (FTS search on name/tags; filters: country (default Croatia), tag, codec, min bitrate, source, favourites only; play button; ★ favourite; add manual station). Guests only see a read-only "📻 Radio: <station> — <ICY title>" banner.

### 11A.5 Radio mode & the queue
- `player_mode`: `queue` (default) | `radio`. `POST /api/admin/radio/play {stationId}` → if a queue item is playing, pause it and save its position (it stays `playing`), set `player_mode='radio'`, start the station on the current output (host mpv §7.4a; bridge/listeners via the relay §11.5.1), write `radio_history`, broadcast `player.mode` + `radio.nowPlaying`.
- Switching station while in radio mode just replaces the stream.
- `POST /api/admin/radio/stop` → back to queue: resume the interrupted item at its saved position (mpv `loadfile` then `seek` after `file-loaded`), or start the next queued item.
- Guests keep browsing and adding during radio (§6.5 #16). Optional `radio_auto_return='queue_len'`: automatically return when ≥ N songs are waiting (default off).
- Only admin endpoints control radio; guest `skip`/`add` never touch it.
- Bandwidth: a 128 kbps station ≈ 58 MB/hour on the host's internet (matters on a phone hotspot); guests and the bridge get it over the LAN from the host, so they need no internet.

---

## 12. Android client (APK)

### 12.1 Recommendation: Capacitor wrapper (+ PWA where possible)
| Option | Verdict |
|---|---|
| **PWA only** | Works, but **installability and service workers need a secure context (HTTPS)** which a plain-HTTP LAN IP isn't. Also no in-app QR scanner or saved hosts. Keep as "just open the URL" fallback. |
| **Capacitor** (WebView app) | **Recommended.** Reuses the React app; native plugins for QR scan (`@capacitor-mlkit/barcode-scanning`) and storage (`@capacitor/preferences`); builds a real APK; Pixel 6 fine. |
| Native Kotlin/Compose | Best audio-in-background story but doubles the UI work. Not for v1. |
| React Native / Flutter | Rewrite of UI; no benefit here. |

Note: the Pixel's built-in camera/Google Lens already opens an `http://…/join?...` QR in Chrome, so the APK is a convenience, not a requirement for guests.

### 12.2 App behaviour
- Bundles the compiled web UI (`apps/web/dist` → `apps/android/www`). Runs the same code with `API_BASE` set at runtime: web build uses `location.origin`; APK uses the stored host URL.
- **First launch:** "Scan QR" (camera permission) → parse `http://IP:PORT/join?t=TOKEN&h=HOSTID` → verify with `GET /api/hello` (returns `{hostId, name, version, partyMode}`) → store `{hostId, lastUrl, userToken, nickname}` in Preferences → open the main UI. Manual entry of a URL as fallback. Support a list of saved hosts (his home PC vs. a party).
- **Reconnect:** try `lastUrl`; if it fails, try mDNS discovery (optional plugin) or prompt to rescan the QR.
- **Cleartext HTTP:** the app talks to `http://192.168.x.y`, so set Capacitor `server.androidScheme: 'http'`/`cleartext: true` and the Android manifest `usesCleartextTraffic="true"` (Network Security Config can't whitelist CIDR ranges; it can whitelist domains only). Document why.
- **CORS:** because the APK's page origin differs from the host's, the host enables CORS for `capacitor://localhost`, `http://localhost`, `https://localhost` (the Capacitor origins) and same-origin requests. No cookies are used, so `Authorization` headers + permissive-but-not-wildcard origin list is fine.
- **File picking:** `<input type="file" multiple accept="audio/*">` works in the Capacitor WebView; if it proves flaky on Android 13+, add `@capawesome/capacitor-file-picker`.
- Android 17 / newer may add a "local network" runtime permission; **test on the Pixel 6** and add the declared permission if connections to the LAN get blocked.
- **Bridge mode:** "Use this phone as speaker" button for admins (§11.5) backed by the native BridgePlayer plugin (§12.3).
- **Build:** `pnpm --filter web build` → `npx cap sync android` → open in Android Studio or `cd apps/android/android && ./gradlew assembleDebug` → `app-debug.apk`; install by sideload (enable "install unknown apps"). Release: generate a keystore (`keytool`), `assembleRelease` + sign; keep the keystore **outside** the repo. Needs JDK 21 and Android SDK (Android Studio installs both).

### 12.3 Native `BridgePlayer` plugin (local Capacitor plugin, Kotlin)
- Lives in `apps/android/plugins/bridge-player/`. Uses **AndroidX Media3** (`media3-exoplayer`, `media3-session`): `MediaSessionService` + ExoPlayer, foreground service type `mediaPlayback`, media notification with play/pause, `setWakeMode(C.WAKE_MODE_NETWORK)`.
- Manifest: `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `POST_NOTIFICATIONS` (runtime prompt on Android 13+), `WAKE_LOCK`, `INTERNET`; service declared with `android:foregroundServiceType="mediaPlayback"`.
- Owns its control connection: OkHttp WebSocket to `/ws/bridge` with the bridge token (independent of the WebView), implements the §11.5.2 protocol, buffers events while offline.
- JS API: `start({hostUrl, bridgeToken, deviceName})`, `stop()`, `getStatus()`, events `status`, `error`. Also usable for "Listen on this device" with the screen off.
- Plays track URLs (Range) and the radio relay; ExoPlayer handles MP3/AAC/FLAC/Ogg/Opus/WAV natively.
- Battery: in-app button opening the "ignore battery optimisations" settings screen; docs explain Pixel's Adaptive Battery.

---

## 13. Network & LAN considerations

- **Bind** `0.0.0.0:8787` (configurable, with fallback to the next free port; persisted). `localhost` always works for the host UI.
- **Pick the right IP for the QR.** Enumerate `os.networkInterfaces()`, keep IPv4 private ranges (`10/8`, `172.16/12`, `192.168/16`), **drop virtual adapters** (names/descriptions with `vEthernet`, `WSL`, `VMware`, `VirtualBox`, `Hyper-V`, `Docker`, `Tailscale`, `ZeroTier`, `Loopback`, 169.254.x.x), prefer Wi‑Fi/Ethernet with a default gateway. If more than one candidate remains, the host screen shows a dropdown and remembers the choice.
- **Windows Firewall:** first run of an unsigned Node/exe triggers the "Allow access" prompt, and only *Private networks* is ticked by default. Installer (admin) adds an inbound rule for TCP 8787 (and UDP 5353 for mDNS) on the *Private* profile: `netsh advfirewall firewall add rule name="Hrvatko Jukebox" dir=in action=allow protocol=TCP localport=8787 profile=private`. If the user's Wi‑Fi is classified **Public**, the rule won't apply → host screen warns "Set your network to Private" with a how-to. Add a **self-test**: host UI "Test from phone" shows a URL; plus `/api/hello` reachability checks from the browser on the PC using the LAN IP.
- **Same Wi‑Fi required.** Guest Wi‑Fi/hotspots with **client/AP isolation** block device-to-device traffic — the most common reason "the QR doesn't connect". Show this in the troubleshooting section of the host screen.
- **Hotspot options (no router, e.g. outdoors):** Windows *Mobile hotspot* (host is typically `192.168.137.1`) or the Pixel's hotspot (PC joins the phone's Wi‑Fi; note host then loses internet only if the phone has no data — irrelevant). Both work because the app is LAN-only; NetService must handle `192.168.137.x` and re-detect IP changes (poll every 10 s; if changed, update QR and broadcast `host.addressChanged`).
- **mDNS (optional):** advertise `_hrvatko-jukebox._tcp` and hostname `hrvatko-jukebox.local` with `bonjour-service`. Use it for APK auto-discovery, **not** as the QR target (browsers on Windows 11 and some Android versions resolve `.local` inconsistently, and some networks block multicast). QR always encodes the IP.
- **Internet (radio only):** the host needs internet for radio sources and station streams; everything else is LAN-only. Outbound HTTPS to `*.api.radio-browser.info` and the station hosts.
- **Bridge on the LAN:** the bridge device must be on the same Wi‑Fi; on a hotspot the Pixel can be both hotspot and bridge.
- **IP changes:** DHCP lease changes break old QR codes/bookmarks. README tip: reserve the PC's IP in the router.
- **Keep the PC awake:** Windows normally stays awake while audio is playing, but an idle *paused* party can sleep. README tip: Power plan → never sleep when plugged in. Optional (Phase 10): the tray launcher calls `SetThreadExecutionState` through a small PowerShell/.NET helper while a party is active.

---

## 14. API outline

Base: `/api`. JSON, `Authorization: Bearer <token>` (user or admin). Errors: `{ "error": { "code": "LIMIT_REACHED", "message": "...", "details": {...} } }` with proper HTTP status. Validate every body with `zod` schemas that live in `packages/shared` and are used by both server and client.

### 14.1 Public / join
| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/hello` | none | `{hostId, name, version, partyMode, joinLocked, setupRequired}` (used by APK to verify host) |
| `GET /api/time` | none | `{ now }` for clock offset |
| `POST /api/join` `{joinToken, nickname}` | none | → `{userToken, user:{id,nickname}, settingsPublic}`; 403 if locked/invalid token |
| `POST /api/me/nickname` `{nickname}` | user | rename |
| `GET /api/me` | user | `{user, isAdmin, quota:{limit, used, remaining}, uploadFolder}` (`used` = songs waiting, excludes playing) |

### 14.2 Library (user)
`GET /api/library/search?q=` · `GET /api/library/roots` (top-level folders incl. "Uploads") · `GET /api/library/folders?rootId=&dir=` (Browse by folder) · `GET /api/library/tracks?sort=&offset=&limit=` · `GET /api/library/artists` · `GET /api/library/albums` · `GET /api/library/albums/:id` · `GET /api/art/:artHash` (cacheable, `immutable`) · `GET /api/stream/:trackId` (see §11.4).

### 14.3 Queue
| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/queue` | user | `{ rev, nowPlaying, items:[{id, track, addedBy:{id,nickname}, status}], playback }` |
| `POST /api/queue` `{trackId}` | user | add (limits apply) → 201 item / 409 `LIMIT_REACHED`, `ALREADY_QUEUED`, `PLAYED_RECENTLY` / 403 `GUESTS_CANNOT_ADD` |
| `POST /api/admin/queue` `{trackIds[], position:'end'\|'next'}` | admin | add many, unlimited |
| `DELETE /api/admin/queue/:itemId` | admin | remove |
| `POST /api/admin/queue/:itemId/move` `{afterItemId\|null}` | admin | reorder |
| `POST /api/admin/queue/clear` | admin | clear queued items |
| `POST /api/admin/queue/shuffle` | admin | shuffle queued items |

### 14.4 Playback / output (admin)
`POST /api/admin/player/play|pause|next|previous?` · `POST /api/admin/player/seek {positionMs}` · `POST /api/admin/player/volume {volume}` · `GET /api/outputs` (user-readable) · `PUT /api/admin/outputs {name}` · `PUT /api/admin/output-mode {mode: host|bridge|clients}`.
(Unlike the queue, **"previous"** is optional; implement via `play_history`.)

### 14.5 Admin & settings
`POST /api/admin/login` · `POST /api/admin/logout` · `POST /api/admin/password {old,new}` · `GET|PATCH /api/admin/settings` (per-user limit, party mode, uploads, duplicates, queue mode, autoplay…) · `GET /api/admin/users` · `POST /api/admin/users/:id/ban|unban|rename|clear-queue` · `GET /api/admin/audit` · `POST /api/admin/party/rotate-token` · `POST /api/admin/party/lock|unlock` · `POST /api/admin/party/end` · `POST /api/admin/party/start`.

### 14.6 Library admin / uploads / QR
`GET|POST|DELETE /api/admin/library/roots` · `POST /api/admin/library/rescan` · `GET /api/admin/fs/browse?path=` · `POST /api/uploads` (user; multipart → into caller's folder) · `GET /api/me/uploads` (my folder, quota used) · `GET /api/admin/upload-folders` · `PATCH /api/admin/upload-folders/:id {folderName}` (rename) · `DELETE /api/admin/upload-folders/:id` · `DELETE /api/admin/uploads/:trackId` · `GET /api/admin/qr` → `{ url, svg, candidates:[ip…], chosen }` (also available localhost-only at `/host`).

### 14.6a Output bridge (admin)
`GET /api/admin/bridge` → `{status:'none'|'active'|'unreachable', deviceName, platform, lastSeen}` · `POST /api/admin/bridge/claim {deviceName, force?}` → `{bridgeToken}` (409 `BRIDGE_ACTIVE` without `force`) · `POST /api/admin/bridge/release` · WebSocket `/ws/bridge` (first message `{"type":"auth","bridgeToken":"…"}`; protocol §11.5.2) · `GET /api/stream/:trackId?transcode=1`.

### 14.6b Radio
| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/radio/now` | user | `{playerMode, station:{id,name,iconUrl}, icyTitle}` |
| `GET /api/radio/icon/:stationId` | user | cached favicon |
| `GET /api/live/radio.mp3?st=` | user / bridge | shared relay of the current station (MP3) |
| `GET /api/admin/radio/sources` · `POST` `{name,type,config}` · `PATCH/DELETE /:id` | admin | manage sources |
| `POST /api/admin/radio/sources/:id/refetch` · `POST /api/admin/radio/refetch-all` | admin | refetch (async; progress over WS) |
| `GET /api/admin/radio/stations?q=&country=&tag=&codec=&minBitrate=&sourceId=&favorites=&offset=&limit=` | admin | search/filter |
| `GET /api/admin/radio/facets` | admin | countries/tags/codecs with counts |
| `POST /api/admin/radio/stations` `{name, streamUrl, iconUrl?, tags?}` | admin | manual station (into "My stations") |
| `PUT/DELETE /api/admin/radio/favorites/:stationId` | admin | favourite |
| `POST /api/admin/radio/play {stationId}` · `POST /api/admin/radio/stop` | admin | radio mode on/off (§11A.5) |

### 14.7 WebSocket `/ws`
Client first sends `{"type":"auth","userToken":"…","adminToken":"…?"}`; server replies `{"type":"ready","rev":n}` followed by a full snapshot. Server → client events (each includes `rev` where relevant; if a client sees a gap it re-fetches `GET /api/queue`):
```
state.snapshot   {queue, playback, settingsPublic, outputs, quota}
queue.updated    {rev, items[], nowPlaying}
playback.tick    {trackId, itemId, positionMs, durationMs, state:'playing'|'paused'|'idle', serverTimeMs}
settings.updated {settingsPublic}            // admin-only fields stripped for guests
quota.updated    {limit, used, remaining, uploads:{files, mb, maxFiles, maxMb}}    // per-user, targeted
outputs.updated  {mode, current, devices}
users.updated    {...}                       // admin only
library.scan.progress {root, scanned, total}
library.updated  {rootId, dir}               // new upload / folder renamed / deleted
notice           {level, code, message}      // e.g. OUTPUT_LOST, YOUR_SONG_REMOVED
host.addressChanged {url}
player.mode      {mode:'queue'|'radio'}
radio.nowPlaying {stationId, name, iconUrl, icyTitle, state}
radio.fetch.progress {sourceId, status, stationCount, error?}   // admin only
bridge.status    {status, deviceName, platform, lastSeen}       // admin only (guests see outputs.updated label)
```
Heartbeat: server ping every 20 s, drop dead sockets. Client auto-reconnects with backoff and resyncs.

---

## 15. Packaging & installation (PC)

### 15.1 Dev run
`pnpm install && pnpm dev` (starts host with tsx watch + Vite). Needs `mpv` on PATH or `MPV_PATH`; from Phase 8 also `ffmpeg` on PATH or `FFMPEG_PATH`.

### 15.2 Runtime layout (Windows)
```
%ProgramFiles%\HrvatkoJukebox\                (installed, read-only)
  node\node.exe                             (portable Node 24 LTS)
  app\host\dist\...  app\web\dist\...  app\node_modules (production, incl. better-sqlite3 prebuilt .node)
  bin\mpv.exe  (+ required DLLs, if the chosen build isn't static)
  bin\ffmpeg.exe
  start-hidden.vbs   hrvatko-jukebox.cmd
%APPDATA%\HrvatkoJukebox\                     (user data; survives upgrades)
  hrvatko-jukebox.db  art\  radio-icons\  logs\  config.json
%USERPROFILE%\Music\HrvatkoJukebox\Uploads\<nickname>\   (guest uploads, browsable library root)
```
Path resolution comes from a single `paths.ts` (`%APPDATA%\HrvatkoJukebox` for data, `%USERPROFILE%\Music\HrvatkoJukebox\Uploads` for uploads; both overridable by env vars for tests).

### 15.3 Installer
- **Inno Setup** script in `packaging/windows/hrvatko-jukebox.iss` (free, scriptable, AI-friendly), output `HrvatkoJukebox-Setup-<version>.exe`, app name "Hrvatko Jukebox". Tasks: "Start with Windows" (adds shortcut to the user's Startup folder running `start-hidden.vbs`, which launches `node.exe app\host\dist\main.js` with window style 0), "Create desktop shortcut", firewall rule via `[Run]` `netsh` (Private profile), uninstaller removes the rule.
- **mpv:** download an official Windows build listed on mpv.io (shinchiro/zhongfly builds) at CI/package time (`packaging/windows/fetch-mpv.ps1`, pinned zhongfly file name) and bundle `mpv.exe`. The script reads that release's `sha256.txt` and refuses the download if the checksum file cannot be fetched. It does not embed a hash. mpv is GPL/LGPL depending on the build: ship its license text and a link to the source in the installer/About page.
- **ffmpeg:** fetch a static Windows GPL build (BtbN, pinned file name) via `fetch-ffmpeg.ps1`, verified against that release's `checksums.sha256`, same fail-closed rule. Portable Node uses `nodejs.org` `SHASUMS256.txt` the same way.
- **Tray:** `systray2` (small Go helper binary bundled by the package) running inside the host process: menu *Open Hrvatko Jukebox (admin)*, *Show QR code*, *Open data folder*, *Start with Windows ✓*, *Quit*. Fallback if systray2 proves flaky: ship a tiny Electron-less PowerShell/.NET `NotifyIcon` helper, or skip the tray and rely on the `/host` page.
- **Not a Windows service:** services run in session 0, can't reliably use the logged-in user's audio endpoints/Bluetooth connection. It must run in the user session.
- **Alternatives considered:** Electron shell (heavier ~150 MB but gives tray, window, auto-update for free); `pkg`/Node SEA single exe (native `better-sqlite3` addon makes it awkward). Choose the Inno + portable Node route; revisit Electron only if the tray proves painful.
- **Updates:** manual re-install in v1 (data in `%APPDATA%` is preserved; DB migrations run on boot). Auto-update is out of scope.

### 15.4 Host screen (`/host`, localhost-only)
Large QR + URL, LAN-IP dropdown, connection test result, connected users count, "Lock joins", output quick-switch, now playing — designed to be put full screen on a laptop or TV at a party.

---

## 16. Security

- **Threat model:** friendly-but-curious guests on a LAN (and an occasional mischievous one); not hostile internet attackers. The server is **never** exposed to the internet (docs say: don't port-forward).
- No default admin password; setup localhost-only; scrypt/Argon2id hash; login rate-limit; opaque, hashed, expiring tokens; audit log.
- Plain HTTP on LAN → a sniffer on the same Wi‑Fi could capture the admin password/tokens. Mitigations: `admin_lan_access=false` option; WPA2/3 password-protected Wi‑Fi for parties; Phase 11 optional **self-signed HTTPS** (generate cert with the host's IP SAN; browsers show a warning; APK pins/accepts it) — documented as optional.
- Authorisation checks in **one place** (Fastify `preHandler` hooks: `requireUser`, `requireAdmin`), with a test that enumerates all `/api/admin/*` routes and asserts a guest token gets 403 and no token gets 401.
- Input validation: `zod` on every body/query; path traversal impossible because clients only ever send **track IDs**, never paths (except the admin `fs/browse`, which is admin-only and read-only).
- Uploads: size/count/type quotas, sniffing, sanitised folder + file names (server chooses the folder), stored under the uploads root, never executed, `Content-Disposition: attachment` not needed since only `/api/stream` serves by ID with `X-Content-Type-Options: nosniff`.
- Static/XSS: React escapes by default; nicknames/tags rendered as text only; strict CSP (`default-src 'self'; img-src 'self' data:; media-src 'self' blob:`).
- CORS: allowlist (Capacitor origins + same origin). Helmet-style headers (`@fastify/helmet`).
- **Outbound fetches (radio):** admin-only; `http(s)` only; timeouts and size caps; never pass non-http(s) URLs to mpv/ffmpeg (`--ytdl=no`, ffmpeg `-protocol_whitelist http,https,tcp,tls,crypto,hls` style restriction); icons only image types ≤ 512 KB.
- **Bridge:** claim requires an admin session; bridge token is separate, revocable, single active; `/ws/bridge` rejects anything else.
- **Third-party apps:** don't extract or call proprietary APIs found in other apps (Radio Garden); only public directories/streams.
- Don't log tokens/passwords. Logs rotated.
- Keep `data/` outside the app dir; DB file readable only by the user.

---

## 17. Phased roadmap

**MVP = Phases 0–3** (host + web UI + queue + admin + local playback). Each phase ends with a working, committed, tested state. **Don't start phase N+1 until phase N's acceptance checklist passes.**

| # | Phase | Deliverable | Acceptance (summary) |
|---|---|---|---|
| 0 | Repo & tooling | pnpm monorepo, TS, lint, test, CI, `AGENTS.md`, dev scripts | `pnpm dev`, `pnpm test`, `pnpm lint` all green; health endpoint |
| 1 | Library | Roots, scanner, tags, art, FTS search, Browse by folder, API + UI | Scan a folder of mixed formats incl. Croatian filenames; search by partial/diacritic-less text |
| 2 | Playback + queue core | mpv controller, queue service, REST + WS, web UI (Now Playing, Queue, Search, Add) on host default device | Add songs from two browsers → plays in order via mpv; UI live-updates; restart-recovery |
| 3 | Identity + admin | Join/nickname, user tokens, first-run admin setup, admin login, guest/admin permissions, remove/reorder/skip/pause/volume | Guest cannot call admin routes (tests); admin can remove/reorder/skip; password flow works |
| **— MVP complete —** | | | Use daily as a personal player on the PC's default output |
| 4 | QR + network + party settings | NetService, QR, `/host` screen, party modes, token rotate/lock, **per-user limit (slot returns on song start) & fairness rules**, quotas in UI | QR from Pixel opens join page; limit-1 scenario test passes (§6.5 #1) |
| 5 | Output devices | OutputService + UI, Bluetooth/AUX selection, loss/fallback handling | Switch live between two endpoints; JBL on/off handled; settings persisted |
| 6 | Listen on this device + uploads | `/api/stream` with Range, synced `<audio>` client, uploads into per-user folders, admin folder management, quotas | Phone plays along in sync ±1 s; an mp3 uploaded from the phone lands in `Uploads/<nickname>/`, is browsable by everyone and can be queued |
| 7 | Android APK | Capacitor project, in-app QR scanner, saved hosts, build scripts | Debug APK installs on Pixel 6, scans QR, joins, adds a song, uploads a file |
| 8 | Admin output bridge | BridgeService, `/ws/bridge`, claim/handover/release, disconnect handling, JS bridge client (laptop/Chrome), native BridgePlayer plugin (APK foreground service), ffmpeg transcode | Pixel 6 APK as bridge plays to the JBL 720 over Bluetooth for 30 min with the screen off; handover to a laptop; Wi‑Fi off/on recovers |
| 9 | Internet radio | Radio sources/adapters, refetch (per source + all), stations search/favourites/manual, radio mode with queue pause/resume, ICY now-playing, relay for bridge/listeners | Croatian stations listed after first fetch; play/return-to-queue works on host, bridge and listeners; refetch keeps favourites |
| 10 | Windows installer & tray | Inno installer, portable Node, bundled mpv + ffmpeg, firewall rule, autostart, tray | Clean Windows 11 VM: install → icon in tray → phone connects without manual firewall steps |
| 11 | Polish | Gapless prefetch, autoplay when empty, play history/"previous", optional HTTPS, i18n (Croatian/English), weekly radio refetch, README/docs | Feature-by-feature checklist |

---

## 18. Repository structure

```
hrvatko-jukebox/
├─ AGENTS.md                      # rules for AI agents (see §20)
├─ README.md                      # user-facing: install, QR, firewall, troubleshooting
├─ docs/
│  ├─ PLAN.md                     # this file
│  ├─ API.md                      # generated/updated from shared schemas
│  └─ TROUBLESHOOTING.md
├─ package.json  pnpm-workspace.yaml  tsconfig.base.json  eslint.config.js  .editorconfig
├─ packages/
│  └─ shared/                     # types, zod schemas, constants, error codes, WS message types
│     └─ src/{schemas.ts, events.ts, errors.ts, limits.ts}
├─ apps/
│  ├─ host/                       # Node/Fastify backend
│  │  ├─ src/
│  │  │  ├─ main.ts               # boot: paths, db, services, server, tray hook
│  │  │  ├─ paths.ts  config.ts  logger.ts
│  │  │  ├─ db/{index.ts, migrations/*.sql}
│  │  │  ├─ http/{server.ts, hooks/auth.ts, routes/{public,library,queue,player,outputs,admin,uploads,stream,host,radio,bridge}.ts, ws.ts, ws-bridge.ts}
│  │  │  ├─ services/{queue,player,mpv-ipc,output,library,scanner,metadata,auth,upload,net,settings,audit,bridge,radio,live-relay,transcode,icy}.ts
│  │  │  ├─ radio-sources/{index,radio-browser,m3u,pls,json,manual}.ts
│  │  │  ├─ queue/fair.ts         # pure functions: fairPosition, limits
│  │  │  └─ util/{rate-limit.ts, sanitize.ts, hash.ts}
│  │  └─ test/{unit,integration}/ + fixtures/audio/*.mp3|flac|m4a (tiny, generated)
│  ├─ web/                        # React + Vite UI
│  │  └─ src/{api/, state/, pages/{Join,Player,Library,Folders,Upload,Radio,Output,Admin,Host}, bridge/ (JS bridge client), components/, hooks/, i18n/}
│  └─ android/                    # Capacitor shell (capacitor.config.ts, android/ generated, scripts/)
│     └─ plugins/bridge-player/   # local Kotlin plugin: Media3 foreground playback + bridge WebSocket
├─ packaging/
│  └─ windows/{hrvatko-jukebox.iss, start-hidden.vbs, fetch-mpv.ps1, fetch-ffmpeg.ps1, build-installer.ps1}
├─ scripts/{dev.ts, gen-fixtures.ts (uses ffmpeg to create test audio), fake-mpv.ts, fake-bridge.ts, fake-radio-server.ts (serves M3U/PLS/JSON fixtures + an ICY test stream)}
└─ .github/workflows/ci.yml       # lint + typecheck + test on windows-latest
```
`scripts/fake-mpv.ts` is a stub that speaks the mpv JSON IPC (loadfile → emits `file-loaded` then `end-file eof` after N ms) so queue/player logic is testable in CI without audio hardware.

---

## 19. Testing plan

| Level | What | Tools |
|---|---|---|
| Unit | `fairPosition`, limit calculation, state machine transitions, scrypt hash/verify, filename sanitiser, device-kind heuristic, LAN IP filter, signed stream tokens, M3U/PLS/JSON/Radio Browser parsers, URL scheme filter, ICY metadata parser | vitest |
| Integration (host) | Fastify `inject` + in-memory SQLite: add/limit flows (§6.5 every edge case), auth matrix for all routes, uploads (valid, oversize, fake mp3, duplicate, count/size quota), folder naming (collisions, reserved names, diacritics), admin folder rename/delete, browse-by-folder, search with diacritics, WS events, radio refetch (upsert/missing/favourites survive/error keeps old list), radio mode pause/resume with guests adding, bridge claim/force handover/unreachable/reconcile buffered events (fake-bridge) | vitest + `ws` client, fake-mpv, fake-bridge, fake-radio-server |
| Player | Real mpv in CI optional (`--ao=null`): load file → `end-file` → next; device list property parses; kill mpv → respawn | vitest, `mpv --ao=null` |
| E2E (web) | Two browser contexts: guest adds up to limit, 2nd add blocked, admin removes/reorders; QR join flow | Playwright |
| Manual hardware checklist | Windows 11 PC: JBL 720 via AUX cable; pair JBL 720 over Bluetooth in Windows 11 → appears in list → switch between AUX and Bluetooth; turn JBL off mid-song → pause + notice; turn on → resume; Windows firewall on a fresh Windows 11 VM; Pixel 6 over Wi‑Fi and over PC hotspot; radio: Croatian stations (ICY title shown), an HLS station, an offline station (retry → notice); large library (20k files) scan time; 10 phones simultaneously adding songs (use a `k6`/script load test of 50 virtual users) | checklist in `docs/MANUAL_TESTS.md` |
| Android | Debug APK smoke test; QR scan; upload from Files app; **bridge with screen off 30+ min** to the JBL 720 over Bluetooth and over AUX; notification controls; Wi‑Fi drop/recover; Chrome-tab bridge warning | manual + Android Studio logs |
| Security | Auth matrix test, login brute-force test, upload fuzz (zero-byte, huge, wrong extension, path-traversal names), CSP check | vitest, manual |

CI: lint + typecheck + unit + integration on a `windows-latest` runner.

---

## 20. `AGENTS.md` / Cursor rules (copy into the repo root; also fine as `.cursor/rules/project.mdc` with `alwaysApply: true`)

```md
# Hrvatko Jukebox — rules for AI agents
- Names: product "Hrvatko Jukebox", packages @hrvatko-jukebox/*, Android id com.hrvatko.jukebox, Windows folders HrvatkoJukebox. Never use other project names.
- Read docs/PLAN.md before changing anything. The plan's decisions are binding; propose changes to the plan before deviating.
- Work phase by phase. Do only the phase I name. Don't add features from later phases.
- Target: Windows 11 host only. TypeScript strict, ESM only ("type":"module"), Node 24. Package manager: pnpm. No `any` without a comment.
- Shared request/response/WS types and zod schemas live in packages/shared and are used by both host and web.
- All DB writes that touch queue/limits go through QueueService inside a single better-sqlite3 transaction.
- Never build file paths from client input. Clients send track IDs only.
- Every new route needs: zod validation, auth hook (requireUser/requireAdmin), an integration test.
- Windows 11: use path.join, spawn with arg arrays (no shell), treat file names case-insensitively, test with non-ASCII names (č ć š đ ž).
- Queue limit rule: a user's usage = their songs with status 'queued' (the playing song does NOT count). Always derive it from status; never store counters.
- Uploads go only into the uploader's folder Uploads/<sanitised nickname>/ chosen by the server.
- Radio: only public, legitimate directories (Radio Browser, M3U/PLS/JSON URLs the admin adds, manual entries). Never extract or call proprietary APIs from third-party apps. Only http(s) URLs may reach mpv/ffmpeg.
- Output bridge: at most one active bridge; in bridge mode queue status changes come from bridge started/ended events.
- Don't hard-code port/paths; use config.ts and paths.ts.
- After each task: run `pnpm lint && pnpm typecheck && pnpm test` and fix failures; give me a short summary and manual test steps.
- Before adding a dependency, check it's maintained (`npm view <pkg>`), prefer built-ins.
```

---

## 21. Ready-to-paste prompts for Cursor (one per phase)

> Paste each prompt into Cursor **Agent** mode in a fresh chat, with `@docs/PLAN.md` and `@AGENTS.md` attached. Review the diff, run the acceptance checks, commit, then move on.

### Prompt 0 — Repo & tooling
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 0 only. The project is "Hrvatko Jukebox" (repo/root package hrvatko-jukebox, workspace packages @hrvatko-jukebox/shared, @hrvatko-jukebox/host, @hrvatko-jukebox/web; see the Naming note at the top of the plan). Create the monorepo described in §18: pnpm workspace with packages/shared, apps/host (Fastify 5 + TypeScript, ESM, tsx for dev, GET /api/hello returning {hostId,name,version,partyMode,joinLocked,setupRequired}), apps/web (Vite + React + TypeScript + Tailwind, a placeholder page that calls /api/hello and shows the result; dev proxy to the host), shared tsconfig, ESLint + Prettier, vitest for host and shared, a GitHub Actions workflow running lint/typecheck/test on windows-latest. Add root scripts: dev (host+web concurrently), build, lint, typecheck, test. Host config: port 8787 by default via config.ts; data directory via paths.ts (%APPDATA%\HrvatkoJukebox, uploads root %USERPROFILE%\Music\HrvatkoJukebox\Uploads, both overridable via env vars). Run `npm view` for each dependency to use current versions. Include a short README with dev instructions. Don't implement anything beyond Phase 0. When done, run all scripts and tell me how to start it on Windows.
```

### Prompt 1 — Library
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 1 (Library) per §5, §8 and §14.2/14.6. 
- SQLite via better-sqlite3 with a migration runner and migration 0001 containing settings, library_roots, tracks (with rel_dir column + index; FTS5 table with triggers, tokenize 'unicode61 remove_diacritics 2').
- LibraryService + scanner: recursive incremental scan with allowed extensions, music-metadata tags (title, artist, album, albumArtist, track/disc, year, genre, duration, codec, bitrate), embedded cover art saved to data/art/<hash>.jpg with folder-image fallback, missing-file marking, chokidar watcher with debounce.
- Routes: admin-less for now (auth comes in Phase 3, but structure routes under /api/admin/* with a TEMPORARY requireAdmin hook that allows localhost only): roots CRUD, rescan, fs/browse; public: library search/tracks/artists/albums, art, roots and folders (Browse by folder via rel_dir).
- Web UI: Library page with search box, virtualised list of tracks, a Folders view (top-level roots → subfolders → tracks, breadcrumbs), and a simple Admin→Library section to add a folder path and trigger a rescan with progress.
- Tests: generate tiny fixture audio files (script using ffmpeg if available; otherwise commit small fixtures) including file names with č ć š đ ž; test scan, incremental rescan, search without diacritics (e.g. 'cesaric' finds 'Cesarić'), folder browsing.
Acceptance: scanning a folder with mp3/flac/m4a fills the DB; search is instant; tests pass.
```

### Prompt 2 — Playback engine + queue core + MVP UI
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 2 per §6, §7, §14.3 and §14.7.
- mpv-ipc.ts: spawn mpv with the arguments from §7.2 (binary from MPV_PATH or PATH), connect via net.connect to the named pipe \\.\pipe\hrvatko-jukebox-mpv, newline-delimited JSON, request_id promise map with timeout, observe time-pos/duration/pause/idle-active, emit end-file/file-loaded events, auto-respawn with backoff.
- scripts/fake-mpv.ts implementing the same IPC for tests (configurable track duration) and a PLAYER_BIN override so tests use it.
- PlayerService (play/pause/next/seek/volume, track-advance logic from §7.4, restart recovery from §6.5 #9) and QueueService with migrations for parties, users (a single implicit 'host' user for now), queue_items, play_history. Implement the state machine in §6.4 and the reorder API by itemId/afterItemId. For now every client may add; no limits yet.
- REST: /api/queue (GET, POST), /api/admin/queue/* and /api/admin/player/* (TEMP: localhost-only guard like Phase 1). WebSocket /ws with snapshot + queue.updated + playback.tick (1/s), reconnect-safe (rev numbers).
- Web UI (mobile-first): Now Playing bar (art, title, progress, play/pause/next, volume), Queue page (live), Search/Library page with 'Add' buttons. Zustand store fed by WS with automatic reconnect.
- Tests: queue service unit/integration with fake-mpv (ordering, advance on eof, skip on error, restart recovery, concurrent adds).
Acceptance: with real mpv installed, add 3 songs from two browser tabs → they play in order on the PC's default output; UI updates live; killing mpv recovers; `pnpm test` green.
```

### Prompt 3 — Identity + admin (completes MVP)
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 3 per §9 and §14.1/14.5 (no QR or limits yet).
- Migrations: users, admin_sessions, audit_log, parties (one active party with join_token created at first boot).
- AuthService: first-run setup wizard route (/setup page, accessible from localhost only) to set the admin password (scrypt via node:crypto, format scrypt$N$r$p$salt$hash, timingSafeEqual), choose first music folder; POST /api/join {joinToken,nickname} → opaque userToken (store sha256); POST /api/admin/login (rate limited: 5 failures/5 min/IP) → adminToken (12h sliding), logout, change password; CLI `pnpm reset-admin`.
- Fastify hooks requireUser / requireAdmin replacing all temporary localhost guards; WS auth via first message; WS events filtered by role.
- Web UI: Join screen (nickname; stored token in localStorage), top-bar Admin button → password dialog → admin mode UI shows remove/reorder (drag-and-drop) / skip / pause / volume / library folders; guests see none of these. Show who added each song.
- Tests: an auth matrix test that enumerates every route and asserts guest→403, anonymous→401; login brute-force lockout; token hashing; admin password setup only from localhost.
Acceptance: guest can add songs but cannot remove/skip/reorder (UI and API); admin can; restart keeps users and queue. This completes the MVP — also write the README section 'Run it on Windows'.
```

### Prompt 4 — QR, network, party settings, limits & fairness
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 4 per §1 (partyMode), §6 (entire section), §13 and §15.4.
- NetService: choose LAN IPv4 (filter virtual adapters, prefer default-gateway interface, allow admin override in settings), poll for changes every 10 s, emit host.addressChanged.
- QR: GET /api/admin/qr and a localhost-only /host page: big QR (use the `qrcode` package, SVG) encoding http://IP:PORT/join?t=<join_token>&h=<hostId>, IP dropdown, copyable URL, reachability hints (Private network profile, AP isolation), connected user count, lock/unlock joins, rotate token, end/start party.
- Join page reads ?t= and ?h= from the URL, auto-joins after nickname entry.
- Settings: per_user_limit (null|0..N; usage = user's songs with status 'queued', the playing song does NOT count, so the slot returns when their song starts), allow_duplicates, replay_cooldown_min, queue_mode fifo|fair, party_mode personal|party. Implement addToQueue exactly as in §6.2 inside BEGIN IMMEDIATE, plus the 'fair' ordering as a pure function in queue/fair.ts.
- Quota: GET /api/me returns {limit, used, remaining}; WS quota.updated targeted per user when anything changes; UI shows 'Your songs: 1/1' and disables Add with a clear message.
- Admin UI: Settings panel for all of the above, users list (nickname, queued count, last seen) with ban/unban/rename/clear queue, audit log view.
- Tests: write an explicit test for every edge case in §6.5 (limit 1: add A → 2nd add blocked; A STARTS playing → can add B; admin removing a waiting song frees the slot; skipping the playing song has no quota effect; restart keeps the playing item playing; limit lowered; limit null; personal mode; duplicate; concurrent double-add race).
Acceptance: scanning the QR with a Pixel camera opens the join page in Chrome; with limit 1 a guest can queue again as soon as their song starts playing (two browsers, end-to-end).
```

### Prompt 5 — Output devices
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 5 per §11.1–11.3.
- OutputService on top of mpv IPC: read property audio-device-list, classify with a heuristic `kind` (bluetooth/aux/hdmi/usb/unknown; flag 'Hands-Free' devices), set_property audio-device, read back to verify, persist name+description in settings, restore at boot (match by name, then description, else 'auto' + admin notice).
- Refresh: poll every 5 s while an admin client is connected; broadcast outputs.updated on change; manual 'Refresh' endpoint that restarts mpv (preserving position) if the list looks stale.
- Handle device loss: pause + notice OUTPUT_LOST, auto-resume when the same device returns (setting output_on_loss: 'wait'|'default').
- API: GET /api/outputs, PUT /api/admin/outputs, PUT /api/admin/output-mode (host|bridge|clients — only 'host' is implemented now; 'clients' comes in Phase 6 and 'bridge' in Phase 8: expose the enum, reject unimplemented values with a clear error and UI message).
- Admin UI: Output panel with device list (icons per kind), current device, help text for both JBL 720 paths (AUX cable to the headphone/line-out jack; Bluetooth paired in Windows 11 Settings → Bluetooth & devices, pick the Stereo entry, not Hands-Free) with the short tradeoff table from §11.1a, and a 'Play test sound' button (plays a short bundled tone through the chosen device via mpv).
- Extend fake-mpv to simulate an audio-device-list with hot-plug; tests for restore/fallback/loss/resume.
Acceptance: on my Windows 11 PC I can switch between the AUX output (JBL 720 on cable) and the JBL 720 over Bluetooth while a song plays; turning the JBL off pauses with a notice; turning it on resumes.
```

### Prompt 6 — Listen on this device + uploads
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 6 per §10 and §11.4.
Part A — Streaming: GET /api/stream/:trackId with correct HTTP Range handling (206/416), Content-Type from extension, nosniff, auth via Bearer or short-lived HMAC signed ?st= token (GET /api/stream-token/:trackId). Web client: 'Listen on this device' toggle (user gesture) using an <audio> element + Media Session API (title/artist/artwork), follows track changes, syncs with playback.tick (clock-offset estimation via /api/time, seek if drift > 700 ms). Show 'host only' for formats the browser can't decode (canPlayType). Implement output_mode 'clients' properly: when set, mpv stays paused and queue advance is driven by the host timer using track duration (the host is the clock), so clients play along.
Part B — Uploads per §10: migration for upload_folders + uploads; the 'uploads' library root at uploads_root_path; POST /api/uploads (multipart, one file per request, streamed to <root>\.tmp while hashing sha256, size limit, music-metadata sniff, dedupe within the user's folder) saving into Uploads/<sanitised nickname>/ created on first upload and bound to the user id (sanitising + ' (2)' collision rules + Windows reserved names exactly as §10.3), free disk check, count/size quotas, rate limit, broadcast library.updated. Settings (§10.5): allow_guest_uploads default ON, max_upload_mb, max_uploads_per_user, guest_upload_quota_mb, uploads_root_path. UI: Upload tab (multi-select + folder on desktop) with per-file progress, quota display and an 'add to queue after upload' checkbox (respecting the queue limit; §6.5 #14); uploaded folders appear in the Folders view for everyone; Admin → Uploads panel with rename folder / delete folder / delete file (§10.6).
Tests: range requests, token expiry, upload happy path/oversize/not-audio/duplicate/count+size quota, folder name collisions (case-insensitive), reserved names, diacritics, path-traversal names, admin rename/delete folder with queued items.
Acceptance: a phone listens along in sync (±1 s); an mp3 uploaded from the phone appears in Uploads/<nickname>/, is visible in the Folders view on another device, and can be queued.
```

### Prompt 7 — Android APK (Capacitor)
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 7 per §12.
- apps/android: Capacitor app id com.hrvatko.jukebox, app name "Hrvatko Jukebox" (current major; check `npm view @capacitor/core version`) project wrapping apps/web/dist. Add @capacitor/preferences and a QR scanner plugin (@capacitor-mlkit/barcode-scanning; if its peer range conflicts with the Capacitor major use @capacitor/barcode-scanner).
- Refactor apps/web so API base URL is runtime-configurable (web: location.origin; APK: stored host URL), tokens stored via a storage adapter (localStorage vs Preferences) keyed by hostId.
- APK flow: Welcome screen → 'Scan QR' → parse /join?t=&h= URL → GET /api/hello to verify → join → main UI. Manual URL entry fallback; saved hosts list; reconnect to last URL; 'Forget host'.
- Host CORS allowlist for capacitor://localhost, http://localhost, https://localhost; cleartext HTTP enabled in Capacitor config and AndroidManifest (usesCleartextTraffic) with a comment explaining why.
- Scripts: `pnpm android:sync`, `pnpm android:debug` (assembleDebug), docs in docs/ANDROID.md including JDK/Android Studio setup on Windows, sideloading to a Pixel 6, signing a release build with a keystore stored outside the repo.
- Verify file picker (<input type=file multiple accept=audio/*>) works from the WebView; if not, add @capawesome/capacitor-file-picker.
Acceptance: debug APK installs on Pixel 6, scans the host QR, joins, adds a song, uploads a file from the phone into its Uploads/<nickname>/ folder.
```

### Prompt 8 — Admin output bridge
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 8 per §11.5, §12.3, §14.6a and §6.5 #17.
- Host: BridgeService with claim/force-handover/release, bridge tokens, /ws/bridge protocol exactly as §11.5.2, heartbeat via `state` every 2 s, unreachable after 15 s, on_bridge_lost (pause|host) after bridge_lost_timeout_s, resume window, reconciliation of buffered started/ended events. In bridge mode mpv idles and queue transitions follow bridge events. Transcoder: /api/stream/:trackId?transcode=1 via ffmpeg (FFMPEG_PATH or PATH) for formats the bridge reports it can't decode.
- Web: Admin → Output panel gets 'Use this device as speaker' / 'Stop being speaker', bridge status, handover confirmation. JS bridge client (apps/web/src/bridge) for laptop browsers and Android Chrome (best effort, show the screen-off warning from §11.5.3), using <audio> with prefetch of the next item.
- Android: local Capacitor plugin apps/android/plugins/bridge-player in Kotlin using AndroidX Media3 (MediaSessionService + ExoPlayer, foreground service type mediaPlayback, notification controls, WAKE_MODE_NETWORK, POST_NOTIFICATIONS request) with its own OkHttp WebSocket to /ws/bridge; JS API start/stop/getStatus + events; battery-optimisation settings shortcut. The web UI uses the plugin when running inside the APK.
- scripts/fake-bridge.ts for tests; tests for claim, forced handover (old gets revoked), unreachable → pause/host fallback, reconnect with buffered events (slots returned correctly), transcode route.
Acceptance: Pixel 6 APK as bridge plays the queue to the JBL 720 over Bluetooth for 30 min with the screen off and advances tracks; handover to a laptop tab works; toggling Wi‑Fi on the phone recovers without losing queue state.
```

### Prompt 9 — Internet radio
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 9 per §11A, §7.4a, §5 (radio tables), §14.6b and §6.5 #16.
- Migrations: radio_sources, radio_stations (+FTS5), radio_favorites, radio_history; seed the three default sources from §11A.2.
- Adapters in apps/host/src/radio-sources: radio_browser (server discovery via all.api.radio-browser.info/json/servers with DNS fallback, random server, descriptive User-Agent, /json/stations/search with config filters, click count via /json/url/{uuid} on play), m3u, pls, json (itemsPath + field map), manual. Drop non-http(s) URLs. HTTP client with 20 s timeout and 10 MB cap.
- Refetch per source and 'Refetch all' (sequential, WS radio.fetch.progress), upsert/missing logic, favourites survive, errors keep previous list.
- Radio mode: /api/admin/radio/play|stop, player_mode, pause/resume of the interrupted queue item at its saved position, mpv playback with --ytdl=no, ICY now-playing via observed metadata, retry/backoff and STATION_OFFLINE notice. LiveRelay: one shared ICY-aware reader → ffmpeg → MP3 192k chunked stream at /api/live/radio.mp3 for bridge and listeners (start on first listener, stop when none).
- Favicons cached in data/radio-icons via /api/radio/icon/:id (image types, ≤ 512 KB).
- Web: admin Radio tab (Sources: list/add wizard/refetch/refetch all/enable/delete; Stations: search, filters country (default Croatia)/tag/codec/bitrate/source/favourites, play, ★, add manual station); guest read-only radio banner; queue UI explains limits are frozen during radio.
- scripts/fake-radio-server.ts serving fixture M3U/PLS/JSON/Radio-Browser-like JSON and an ICY test stream; tests per §19.
Do NOT use or reverse-engineer the Radio Garden API (see §11A.1).
Acceptance: after first run, 'Radio Browser — Hrvatska' lists Croatian stations; admin plays one on the host (ICY title shown), switches output to the bridge and it continues via the relay; 'Back to queue' resumes the paused song; 'Refetch all' keeps favourites.
```

### Prompt 10 — Windows installer & tray
```
@docs/PLAN.md @AGENTS.md
Implement PHASE 10 per §15.
- Production build pipeline `pnpm package:win`: build web + host, `pnpm deploy --prod` (or equivalent) into a staging dir with production node_modules (including better-sqlite3's prebuilt binary for Windows x64), bundle portable Node 24 (downloaded by scripts with checksum), bundle mpv.exe via packaging/windows/fetch-mpv.ps1 and ffmpeg.exe via packaging/windows/fetch-ffmpeg.ps1 (pinned versions + SHA-256), include licenses.
- Inno Setup script packaging/windows/hrvatko-jukebox.iss: install to Program Files, data stays in %APPDATA%\HrvatkoJukebox, optional 'Start with Windows' (Startup shortcut → start-hidden.vbs launching node hidden), desktop shortcut, firewall rule (TCP 8787 + UDP 5353, Private profile) added on install and removed on uninstall, launch after install opens http://localhost:8787/setup.
- Tray: systray2 menu (Open admin, Show QR code (opens /host), Open data folder, Start with Windows toggle, Quit), single-instance lock, graceful shutdown (stops mpv and any ffmpeg relay/transcode processes).
- Logging to %APPDATA%\HrvatkoJukebox\logs with rotation. Handle port-in-use by choosing the next free port and persisting it.
- docs/INSTALL_WINDOWS.md (Windows 11) with screenshots placeholders and troubleshooting (Public vs Private network, AP isolation, static IP).
Acceptance: on a clean Windows 11 VM, running the installer results in a tray icon, the setup page, and a phone on the same Wi‑Fi can connect without manual firewall changes.
```

### Prompt 11 — Polish (split into separate chats per bullet)
```
@docs/PLAN.md @AGENTS.md
Implement ONE of the following (I'll name which): (a) gapless prefetch with loadfile append (keep mpv playlist ≤ 2, keep DB state consistent); (b) autoplay_when_empty='shuffle_library' with auto items dropped when a human adds a song; (c) play history + 'previous'; (d) optional self-signed HTTPS (cert with LAN IP SAN, setting to enable, APK accepts it); (e) Croatian + English i18n for the whole UI; (f) optional weekly auto-refetch of radio sources; (g) README, screenshots, and docs/TROUBLESHOOTING.md. Include tests and update docs/PLAN.md if a decision changes.
```

---

## 22. Open questions for Zeljko

Resolved: host is Windows 11; the slot returns when the song starts playing; guests can browse the library or upload into their own folder (everyone sees every folder); the JBL 720 is used via Bluetooth or AUX; without PC Bluetooth the admin's phone/laptop acts as the output bridge; radio is admin-only with Radio Browser as the default source; project name is Hrvatko Jukebox.

Still open:
1. **Does the PC have Bluetooth?** If not, use AUX from the PC or the phone/laptop bridge — which would you normally use as the bridge, the Pixel 6 or a laptop?
2. **Is the host PC always on / the same PC for parties?** Decides whether autostart + a static IP/DHCP reservation matter.
3. **Party network:** home Wi‑Fi (check AP isolation), or the Windows/phone hotspot outdoors?
4. **Upload quotas:** are the defaults fine (100 MB per file, 50 files and 1 GB per user, uploads on by default)? Should uploads be kept forever or cleaned up after a party?
5. **iPhone guests?** Covered by the web UI only; no iOS app planned.
6. **Language:** Croatian UI strings as well as English?
7. **Music formats:** any WMA/ALAC/AIFF? (Fine on the host; need ffmpeg transcoding for "play on this device".)
8. **Radio favourites:** which stations do you usually play in Radio Garden? We can pre-add them (from Radio Browser or their official stream URLs) as favourites.
9. **Distribution:** only for you, or something you may share (affects mpv/GPL notices and installer polish)?
