# Manual tests

Automated tests cover the queue, auth, uploads, bridge protocol, and radio parsers on this machine. They do not play audio, they do not install the Windows package, and they do not install the APK. Nothing below was executed here.

Run these on the Windows 11 PC, with the phone and the speaker you actually use.

## Installer

- [ ] On a clean Windows 11 VM, run `HrvatkoJukebox-Setup-0.3.0.exe`.
- [ ] The tray icon appears. Open admin and Show QR code work. Quit stops the process.
- [ ] A phone on the same Private Wi-Fi opens the join page with no extra firewall click.
- [ ] Uninstall removes the two firewall rules and leaves `%APPDATA%\HrvatkoJukebox` in place.
- [ ] Start with Windows launches `start-hidden.vbs` at sign-in, with no console window.

`pnpm package:win -- --iscc` on Linux (Wine) builds the Setup exe with checksum-verified Node, mpv, and ffmpeg. The installer still needs a manual run on a real Windows 11 PC.

## Playback and outputs

- [ ] Add three songs from two browsers. They play in order on the PC's default output. The UI updates live.
- [ ] Kill mpv. The host starts it again and continues.
- [ ] JBL 720 on AUX and over Bluetooth: switch while a song plays. Pick Stereo, not Hands-Free.
- [ ] Turn the speaker off mid-song. Playback pauses. Turn it on. It resumes if `output_on_loss` is `wait`.
- [ ] Gapless: two files in a row do not reload with `replace` while the next one was prefetched. Skipping still starts the next song immediately.

## Party

- [ ] Scan the QR with a phone camera. The join page opens.
- [ ] With a limit of 1, the guest can add again when their song starts, and not before.
- [ ] A new install is in Party mode, so a guest can add a song before anyone changes settings.
- [ ] Admin can remove a song, move it up or down, and play it next from the queue list.
- [ ] With a skip price set, a guest pays once per step and the charge shows on the tab and in the end-of-party report.
- [ ] With autoplay set to shuffle library, a random track starts on an empty queue and disappears when someone adds a song.

## Uploads and listen here

- [ ] Listen on this device stays within about a second of the host.
- [ ] An mp3 uploaded from the phone appears in `Uploads/<nickname>/`, is visible to someone else, and can be queued.

## Bridge and radio

- [ ] Pixel 6 as the bridge plays to the JBL 720 over Bluetooth for 30 minutes with the screen off.
- [ ] Handover to a laptop tab. Toggle the phone's Wi-Fi. The queue is still there.
- [ ] After a Radio Browser fetch, Croatian stations are listed. Play one (ICY title), send it to the bridge, then go back to the queue at the saved position.
- [ ] Refetch keeps favourites. An offline station retries and shows a notice.
- [ ] Weekly refetch, if enabled, does not run again on every restart inside the same week.

## Bar, tokens, and the TV

- [ ] A guest orders more than is in stock and checkout is blocked. Staff record a smaller delivered amount. The tab and the stock match what was delivered.
- [ ] Before an upload, the guest searches the library and sees a warning when the song is already there, then can still keep a copy in their own folder.
- [ ] Croatia is the default radio country. Choosing more than one country and refetching lists stations from each.
- [ ] `/tv` on a 1080p or 4K screen shows now playing, the queue, the join QR code, and rotating specials without anyone touching it.
- [ ] The end-of-party report lists who owes what. The page says it is not a fiscal receipt.

## HTTPS

- [ ] Turn on HTTPS in admin settings and restart. The certificate includes the PC's LAN address.
- [ ] A browser can continue past the warning.
- [ ] Confirm the APK does not accept that certificate until you change Android trust. The app does not do that for you.

## Load and scan

- [ ] A library of about 20k files scans.
- [ ] About 10 phones, or a small load script, can add songs together without duplicating a limit slot.
