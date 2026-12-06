# Troubleshooting

These are the usual reasons a phone cannot join, or playback stops. The Windows installer itself was not run on the machine that wrote this file. Steps that need a Windows 11 PC, a speaker, or a phone are still for you to check. See also `docs/INSTALL_WINDOWS.md` and `docs/MANUAL_TESTS.md`.

## The phone cannot open the address

The installer allows inbound traffic on **Private** networks only: TCP 8787 and UDP 5353 (mDNS). Windows marks a new Wi-Fi as **Public**, and Public does not match those rules.

1. Settings → Network & internet → the connected network → Network profile → **Private**.
2. `netsh advfirewall firewall show rule name="Hrvatko Jukebox"` should list the TCP rule.
3. The host log is `%APPDATA%\HrvatkoJukebox\logs\host.log`. If port 8787 was busy, the host tries the next free port (up to 20) and stores it as `listen_port`. The firewall rule stays on 8787, so a shifted port needs its own Private rule, or stop whatever owns 8787 and start the jukebox again.

## Same Wi-Fi, still no connection

Guest Wi-Fi and many home routers isolate wireless clients (AP isolation). The phone can reach the internet and cannot reach the PC. Use the main LAN, or turn the PC into a hotspot and join the phones to that.

A VPN on the phone or the PC can hide the LAN address. Disconnect it while you test.

## The QR address changes

Give the PC a DHCP reservation, or set a static IPv4 in the same subnet as the phones. On `http://localhost:8787/host`, pick that address so the QR code stays on it. The choice is the `chosen_lan_ip` setting.

## Bluetooth or AUX

Pair the speaker in Windows first. In the jukebox, pick the Stereo endpoint, not Hands-Free. The app runs in the signed-in user session on purpose. A Windows service would not see that user's audio devices.

If the speaker disappears mid-song, the host pauses and can resume when the same device returns (`output_on_loss`).

## Nothing is playing on the PC

`mpv` has to be installed for a development checkout (`MPV_PATH` or `PATH`). The Windows package looks for `bin\mpv.exe` because `start-hidden.vbs` sets `MPV_PATH`. `ffmpeg` is only required for the output bridge transcode and the radio relay.

The tray exists only on Windows, and only if the optional `systray2` package loaded. Without it, open `http://localhost:8787/host`. A second start exits while `%APPDATA%\HrvatkoJukebox\host.lock` belongs to a live process.

## Radio

Refetch is admin-only and talks to the source you configured (Radio Browser by default). It does not call Radio Garden. Favourites stay if a refetch fails. Weekly refetch runs only when `radio_weekly_refetch` is on, and at most once every seven days, including after a restart. It was not pointed at the real Radio Browser from the test suite.

## HTTPS

Leave this off unless you need it. With `https_enabled`, the host writes a self-signed certificate under the data directory's `certs` folder. The certificate names `localhost`, `127.0.0.1`, and the LAN addresses it saw at generation time. Browsers show a warning; you have to accept it. Phones will too.

The Android app does not trust that certificate. See `docs/ANDROID.md`. Join links switch to `https://` when the setting is on. Tests keep using plain HTTP; the certificate is not generated unless the process is asked to serve HTTPS and the setting is on.

## Uploads and the queue

Guest uploads go to `%USERPROFILE%\Music\HrvatkoJukebox\Uploads\<nickname>`, not into Program Files. A full disk, a file that is not audio, or a queue limit returns an error and keeps the file only when the upload itself succeeded. The playing song does not count toward a guest's limit. Autoplay tracks (`autoplay_when_empty` = `shuffle_library`) are removed when a person adds a song.

## Logs

`%APPDATA%\HrvatkoJukebox\logs\host.log` rotates at about 5 MB and keeps three older files. mpv writes `mpv.log` in the same folder. The logs must not contain tokens or passwords.
