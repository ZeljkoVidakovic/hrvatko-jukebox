# Install Hrvatko Jukebox on Windows 11

The host is a Windows 11 PC on the same Wi-Fi as the phones. Nothing is stored in the cloud. The installer puts the program in `C:\Program Files\HrvatkoJukebox`. The database, artwork, radio icons, logs, and config stay in `%APPDATA%\HrvatkoJukebox` and are kept across upgrades and uninstall.

The installer is built with `pnpm package:win -- --iscc`, on Windows or on Linux (ISCC under Wine). Version 0.2.0 was compiled on Linux and its packaged host was started with the bundled Windows `node.exe` under Wine; it has not yet been run on a real Windows 11 PC. Screenshot slots below are empty on purpose.

## What you need

- Windows 11, 64-bit
- Administrator rights for the installer (firewall rules and Program Files)
- Inno Setup 6 if you are building the installer yourself
- A private Wi-Fi network, or the PC's mobile hotspot. Do not port-forward the jukebox to the internet.

Playback needs the bundled `mpv.exe`. The bridge and the radio relay need the bundled `ffmpeg.exe`. Both are GPL builds. See `packaging/windows/NOTICES.txt`.

## Build the installer (on Windows)

From the repository, with Node.js 24 and pnpm:

```bat
pnpm install
pnpm package:win
```

`pnpm package:win` builds the web app and the host, then stages `packaging\windows\staging\HrvatkoJukebox`. On Windows it also runs:

- `packaging\windows\fetch-node.ps1` — Node.js `v24.23.0` win-x64, checked against `https://nodejs.org/dist/v24.23.0/SHASUMS256.txt`
- `packaging\windows\fetch-mpv.ps1` — zhongfly `mpv-x86_64-20261205-git-fada47d158.7z`, checked against that release's `sha256.txt`
- `packaging\windows\fetch-ffmpeg.ps1` — BtbN `ffmpeg-n8.1.4-3-gdda796fddf-win64-gpl-8.1.zip`, checked against that release's `checksums.sha256`

If a checksum file cannot be downloaded, or does not list the pinned file, the script stops and deletes the download. The scripts do not contain a SHA-256 of their own. That check was **not** executed on the Linux machine that added these files.

To compile the installer in the same run, add `--iscc` (Inno Setup 6 must be installed; set `ISCC` to `ISCC.exe` if it is not in the default folder):

```bat
pnpm package:win -- --iscc
```

Inno Setup writes `packaging\windows\output\HrvatkoJukebox-Setup-<version>.exe`; the version comes from the root `package.json`.

### Building on Linux

`pnpm package:win -- --iscc` also works on Linux. It needs `unzip`, `7z` (p7zip), and Wine with Inno Setup 6 installed into the Wine prefix (`wine innosetup-6.x.exe /VERYSILENT /CURRENTUSER`). Instead of the PowerShell scripts it uses `scripts/fetch-win-deps.mjs`, which reads the same pins from `packaging/windows/pins.json` and applies the same fail-closed publisher-checksum check. Downloads are cached in `packaging/windows/.cache`.

Production dependencies are deployed from the lockfile into a flat (hoisted) `node_modules` with the win32/x64 optional packages selected (`@img/sharp-win32-x64`). `better-sqlite3` uses the N-API `win32-x64` prebuild that ships inside its npm package. The script fails if any dependency in the packaged tree does not resolve.

## Install

1. Run `HrvatkoJukebox-Setup-<version>.exe`. It is not code-signed, so Windows SmartScreen may say "Windows protected your PC": click **More info**, then **Run anyway**. Approve the administrator prompt.
2. "Create a desktop shortcut" is checked by default. The desktop and Start menu shortcuts run `open-jukebox.vbs`, which starts the host hidden and opens the address the host writes to `%APPDATA%\HrvatkoJukebox\host-url.txt` (so a fallback port or HTTPS still opens the right page).
3. Check "Start ... when I sign in to Windows" if this PC should start the jukebox at sign-in. That adds a Startup shortcut to `start-hidden.vbs`. The tray menu can turn this on or off later.
4. The installer adds one **Private**-profile firewall rule, `Hrvatko Jukebox`, for the bundled `node\node.exe`. It covers the web port (including a fallback port) and mDNS, and is removed on uninstall.
5. When setup finishes, leave "Start Hrvatko Jukebox and open it in the browser" checked. The first page asks for the admin password.

Choose an admin password on that page. There is no default password. Then open `http://localhost:8787/host` on the PC for the QR code.

The tray menu (Windows only, via the optional `systray2` helper) is:

- Open Hrvatko Jukebox (admin)
- Show QR code (opens `/host`)
- Open data folder
- Start with Windows
- Quit

Quit stops mpv and any ffmpeg relay. A second start exits if the first process still holds `%APPDATA%\HrvatkoJukebox\host.lock`. If the chosen port is busy, the host tries the next free port, up to 20, and stores the one it bound in the `listen_port` setting.

Logs rotate in `%APPDATA%\HrvatkoJukebox\logs` (about 5 MB, three older files).

<!-- Screenshot placeholder: Inno Setup wizard on the task page. Not captured. The installer was not run. -->

<!-- Screenshot placeholder: tray menu. Not captured. systray2 was not started on Linux. -->

<!-- Screenshot placeholder: phone joined from the QR code. Not captured. No Windows host was available. -->

## Day to day

Guest uploads go to `%USERPROFILE%\Music\HrvatkoJukebox\Uploads\<nickname>`. That folder is separate from Program Files so an upgrade does not wipe it.

To run from a console instead of the tray:

```bat
packaging\windows\staging\HrvatkoJukebox\hrvatko-jukebox.cmd
```

or, after install, the same `hrvatko-jukebox.cmd` in Program Files.

`pnpm reset-admin` from a development checkout clears the admin password. The installed copy does not add that command to the Start menu. Delete the `admin_password_hash` setting only if you know you are editing the right database, or run the reset script against `HJ_DATA_DIR=%APPDATA%\HrvatkoJukebox`.

## Keep the PC awake

`packaging\windows\keep-awake.ps1` calls `SetThreadExecutionState` so Windows does not sleep during a party. The installer does not run it. It was not executed here.

```bat
powershell -NoProfile -ExecutionPolicy Bypass -File C:\Program Files\HrvatkoJukebox\keep-awake.ps1
```

Press Enter in that window when the party is over.

## Troubleshooting

### The phone cannot open the QR address

The installer allows the app on **Private** networks only. Windows marks a new Wi-Fi as **Public** by default, and Public blocks these rules.

1. Settings → Network & internet → Wi-Fi → the connected network → Network profile → **Private**.
2. Confirm the rules exist: `netsh advfirewall firewall show rule name="Hrvatko Jukebox"`.
3. If the host logged a port other than 8787, add a Private TCP rule for that port or stop the program that owns 8787 and start the jukebox again.

### Phones on the same Wi-Fi still cannot connect

Many routers isolate wireless clients (AP isolation, guest Wi-Fi, "client isolation"). The phone can reach the internet and cannot reach the PC. Use the main LAN, or turn the PC into a mobile hotspot and join the phones to that hotspot.

### The address changes every party

Give the PC a DHCP reservation (a static lease) on the router, or set a static IPv4 on the PC in the same subnet. Pick that address in the host screen's IP list so the QR code stays stable. The app stores the choice as `chosen_lan_ip`.

### Bluetooth speaker

Pair the speaker in Windows Settings first. In the jukebox, pick the Stereo endpoint, not Hands-Free. The jukebox runs in the signed-in session on purpose. A Windows service would not see the user's Bluetooth endpoints.

### Tray icon missing

`systray2` is optional. If it did not load, the host still runs. Open `http://localhost:8787/host` directly. The log line is in `%APPDATA%\HrvatkoJukebox\logs\host.log`.

### HTTPS

Off by default. See `docs/TROUBLESHOOTING.md` after that option is enabled. The installer always opens `http://localhost:8787/setup`.
