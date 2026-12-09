# Hrvatko Jukebox

A LAN jukebox for one Windows 11 PC. Phones join with a QR code. Nothing is stored in the cloud, and there is no default admin password.

## Run it on Windows

Install Node.js 24 and pnpm 10. From this folder:

```bat
pnpm install
pnpm dev
```

The host listens on port 8787. Open `http://localhost:8787` on the PC when the web app has been built, or `http://localhost:5173` while `pnpm dev` is running. Choose an admin password and Party mode so guests can add songs. The QR code for phones is on `http://localhost:8787/host`. Playback needs `mpv` on `PATH` or `MPV_PATH`. The output bridge and the radio relay also need `ffmpeg` or `FFMPEG_PATH`.

The UI language picker offers English, Hrvatski, Français, Deutsch, and Polski. It is stored in the browser as `hj.lang`. The original jukebox screens are written in English and Croatian; the other three languages fall back to English there. Staff and party strings exist in all five. See [docs/TRANSLATION_REVIEW.md](docs/TRANSLATION_REVIEW.md).

Staff sign in at `/staff` by choosing a name and a PIN. Guests pick a username and a 6-digit PIN from the QR, then stay signed in on that phone. Songs come from the music folders you add and from files a guest uploads into their own folder. Guests order from the menu, pick a table on the floor plan, and buy song tokens. An admin can set a price to move a queued song up one place, and the charge lands on that guest's or table's tab. Open `/tv` on a bar television. Add `?screen=queue`, `menu`, `sponsors`, or `mixed` when several TVs should show different layouts. Totals are a staff record, not a fiscal receipt. See [docs/STAFF_GUIDE.md](docs/STAFF_GUIDE.md) and [docs/FISCALIZATION.md](docs/FISCALIZATION.md).

To install it so the PC does not need a developer checkout, build the Windows installer. That step needs Windows and was not done in this checkout. See [docs/INSTALL_WINDOWS.md](docs/INSTALL_WINDOWS.md). Fixes for Wi-Fi and firewall problems are in [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md). Checks that need the real PC, a phone, or a speaker are listed in [docs/MANUAL_TESTS.md](docs/MANUAL_TESTS.md). The HTTP API is outlined in [docs/API.md](docs/API.md).

## Develop

Node.js 24 and pnpm 10.

```bash
pnpm install
pnpm dev
```

The host listens on port 8787. The web app runs on port 5173 and proxies `/api` and `/ws` to the host. While developing, the QR code points at port 5173 until `apps/web/dist` exists; after `pnpm build` the host serves that UI itself.

TypeScript is 6.0.3. npm's newest compiler is 7.0.2, and typescript-eslint 8.74 rejects 7.x (`>=4.8.4 <6.1.0`).

On Windows the data directory is `%APPDATA%\HrvatkoJukebox` and uploads go to `%USERPROFILE%\Music\HrvatkoJukebox\Uploads`. On Linux those are `$XDG_DATA_HOME/HrvatkoJukebox` (or `~/.local/share/HrvatkoJukebox`) and `~/Music/HrvatkoJukebox/Uploads`. `HJ_DATA_DIR` and `HJ_UPLOADS_DIR` override both.

Playback needs `mpv` on `PATH` or `MPV_PATH`. From the bridge and radio work onward, `ffmpeg` or `FFMPEG_PATH` is also used.

`pnpm reset-admin` clears the admin password. Open `http://localhost:8787` on the host computer to choose a new one.

## Windows installer

`pnpm package:win -- --iscc` builds the host and the web app, stages `packaging/windows/staging/HrvatkoJukebox` with portable Node, mpv, and ffmpeg (each checked against its publisher's checksum file), and compiles `packaging/windows/output/HrvatkoJukebox-Setup-<version>.exe` with Inno Setup 6. It runs on Windows, or on Linux with Wine. Details are in [docs/INSTALL_WINDOWS.md](docs/INSTALL_WINDOWS.md).
