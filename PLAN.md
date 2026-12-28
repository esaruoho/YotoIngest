# Yoto ingest (updated 2026-12-24)

## The Mac app (since 2026-12-24)
Open `Yoto.app` in this folder (drag it to the Dock to keep it there). It replaces Yoto.command. Close the Yoto.command window first.
- Drop songs on a playlist, or on the Dock icon. "On Yoto" means the playlist was read back from Yoto and lists the song.
  It does not mean the player has downloaded it; the Yoto app's Audio Download Status shows that.
- Paste a YouTube link in the box at the bottom: it starts by itself. Same options as `ymp3`. A link to a playlist adds all its songs, in order; it asks first when they do not all fit (100 songs or 5 hours a card) or when the link is to one song inside a playlist. Up to 60 minutes per song.
- Short titles go in `config.json` (titles), pictures in `art/songs.json`. The key is the file name or the YouTube id.
- Tomas is linked to the songs folder: dropped songs are copied there. Deleting a song there removes it from the playlist.
- Rebuild after changing `app/Yoto.swift`: `./app/build.sh`. The app needs this folder, node and ffmpeg to stay in place.
- Try it safely on a pretend account: `node test/fake-yoto.mjs` prints the settings to start it with.


How Yoto itself works, and everything the API offers: `YOTO.md`.

Double-click `Yoto.command`. First run: log in, find the playlist, sync. After that it watches the folder.

- Songs: iCloud Drive/tomakselle. File name order is play order. Originals are never modified.
- Volume: every song at -16 LUFS. One fixed gain where possible; otherwise gentle levelling, so Yoto's own filter leaves the song alone (YOTO.md section 13).
- Card: only a link to a playlist. The playlist is updated in place, so it stays linked.
- Link to the player: Wi-Fi through Yoto's service (MQTT). No USB data access is documented.
- Nicer titles for new songs: `titles` in `config.json`. Songs already on the card keep their titles.
- Each playlist change saves the previous version in `backups/`.
- The app's Client ID is in `.env` (`YOTO_CLIENT_ID`).
- Log of every run: `logs/yoto.log` (older: `logs/yoto.previous.log`). Read this first when something goes wrong.
- Yoto login is stored in `~/.config/yotoingest/auth.json`, readable only by this user.

Tested: real login, upload and playlist update (Tomas, 6 songs, 2026-12-24 21:11); 13 tests against a fake server.
Not tested yet: playback on the player, card-insert detection.

Docs: https://yoto.dev/myo/uploading-to-cards/ , https://yoto.dev/players-mqtt/connecting-to-players/ ,
https://yoto.dev/authentication/headless-cli-auth/ , https://yoto.dev/api/content/createOrUpdateContent

## Yoto app setup and permissions (scopes)

App: YotoIngest, at https://dashboard.yoto.dev/ . Type: Public Client. No client secret needed.
Callback URL, exactly: `http://127.0.0.1:8787/callback`

| Scope | Ticked for the app (2026-12-24) | What the tool needs it for |
|---|---|---|
| `user:content:manage` | yes | Required: upload songs and update the playlist |
| `user:content:view` | yes, automatically | Required: read the playlist. Must be asked for by name |
| `family:library:view` | yes, through `family:library:manage` | Required: read the playlist. Must be asked for by name |
| `family:library:manage` | yes | Keep ticked: it is what brings in `family:library:view` |
| `offline_access` | yes (added later the same evening) | Staying logged in. Without it: log in again when the login expires |
| `family:devices:view` | yes (added later) | Listing the players |
| `family:devices:control` | yes (added later) | Live messages from the player: battery, charging, card being inserted |
| `user:icons:manage` | yes (added later) | Uploading song pictures |
| `family:devices:manage` | yes (added later) | Reading and changing player settings, such as volume limits |

All are on since 21:54 on 2026-12-24, through `YOTO_SCOPES` in `.env`. The steps below are for next time.

### The error (2026-12-24, 21:07)
The browser showed "Oops!, something went wrong". Under "See details for this error":

> access_denied: The application requested access to scopes that have not been pre-approved:
> offline_access, family:devices:view, family:devices:control. Please contact the application provider.

- Cause: the tool asked for scopes the app did not have. Yoto then refuses the whole login, not just the extra scopes.
- The error appears only in the browser. Yoto does not call back, so the tool just keeps waiting.
- It appears only when the browser is already logged in to Yoto. A logged-out test shows a normal login page.
- Fix: the tool now asks only for scopes the app has.

### Second error, after a successful login (2026-12-24)
> Yoto GET /content/40odu failed (403): User does not have required scope(s): 'user:content:view', 'family:library:view'

- Cause: Yoto's docs say `user:content:manage` includes `user:content:view`, but the API refused it.
  Both view scopes have to be in the login request.
- Fix: the tool asks for all three, and logs in again by itself when its scope list changes.

### Turning them on
Edit the existing YotoIngest app, not `applications/new`: a new app has a different Client ID. The Scopes box scrolls;
the device scopes are below `user:content:manage`. No approval from Yoto is needed for personal use.
1. Tick them in the dashboard and save. Do this first, or the login is refused again.
2. Add to `.env`: `YOTO_SCOPES="user:content:manage user:content:view family:library:view offline_access family:devices:view family:devices:control family:devices:manage"`
3. Close the Yoto window and open `Yoto.command`. It logs in again by itself.

### Other login errors
| Details shown in the browser | Meaning |
|---|---|
| `invalid_request: Unknown client` | Wrong Client ID in `.env` |
| `unauthorized_client: Callback URL mismatch` | The callback URL in the dashboard is not exactly the one above |
| "This app is not verified by Yoto" | Normal for a private app. Accept |

## Travel, offline use, USB and settings (checked 2026-12-24)
- The card is a key, not storage. The first play needs Wi-Fi; after the download it plays offline.
- Songs cannot reach the player through the NFC card or, as sold, over USB. Its only documented way in is Wi-Fi.
- USB-C at 21:42: the Mac supplied about 5.5 W (5.2 V, 1.07 A) on port 3, but no USB data device appeared.
  Assumed to be the Yoto; nothing else was identified on that port. Adafruit's teardown of a Yoto Mini found
  no USB-serial chip, so its processor is not reachable over the socket. Newer models may differ.
- Before a trip: sync, insert the card, take it out, leave the player on, charging and online overnight.
  Check in the Yoto app (Settings > player > Audio Download Status), then test with Wi-Fi off.
- Abroad: use a phone hotspot (iPhone: turn on Maximize Compatibility). Add it to the player at home; it stores
  up to 10 networks. Hotel Wi-Fi with a login page will probably not work, as the player has no browser.
- Max volume: `maxVolumeLimit` (day) and `nightMaxVolumeLimit` (night), 0 to 16, with `dayTime` and `nightTime`.
  The API can read and set them with scope `family:devices:manage`. The player must be online. Not built yet.
- Sources: https://support.yotoplay.com/en_gb/playing-your-first-yoto-card-HygA_FiXze ,
  https://support.yotoplay.com/en_gb/how-to-use-your-phone-as-a-wi-fi-hotspot-for-yoto-ryjRuFo7Mg ,
  https://learn.adafruit.com/hacking-the-yoto-music-players , https://yoto.dev/api/devices/updateDeviceConfig

## Idea: YotoIngest for others, with shared card codes (2026-12-25, not started)
- Share only: card id, song number, chapter and track code, length, when and by how many people it was confirmed. No audio, no
  addresses, no accounts, nothing about a child or a player. Titles and pictures are Yoto's: each app fetches those itself.
- Ship the known cards inside the app. Look up an unknown card in the shared list; if missing, the app reads it and offers to share.
- Trust: compare the code and song length with what the player reports on first play; a wrong entry is dropped and read again.
- Size: a public file on GitHub, changes by pull request or a small form, is enough to begin with. No server.
- Not known: whether the codes are the same for every owner and region (needs a second account), and what the player does when
  told to start a card the family does not own. The app should only offer cards in the user's own library either way.
- Yoto's rules (research/developer-docs): unverified apps may be shared, also paid ones; the consent page then shows a warning and the
  developer's email. Verification comes after real use. API terms forbid reverse engineering the API and give no right to
  Yoto's content or marks. Ask developers@yotoplay.com about the shared codes before publishing.
- Work for a public version: Node, ffmpeg and yt-dlp are taken from this Mac; signing and notarising; own name and icon; the
  YouTube import is included since 0.3.0 (Esa's decision, 2026-12-28); first-run help.

## What Yoto.app needs from this Mac (checked 2026-12-26)
Not standalone yet: the app is the window; the work is done by the project folder next to it.
- The folder `~/work/yotoingest` at exactly this path: the engine (`*.mjs`, `node_modules`), `.env` (Yoto client id), `config.json`, `cards.json`.
- Node, at the exact path it had when the app was built (nvm v20.19.5). Removing that version stops the app until `app/build.sh` runs again.
- `ffmpeg` and `ffprobe` (Homebrew): loudness and MP3. `yt-dlp` (Homebrew, with `deno`): YouTube links only.
- The Yoto login in `~/.config/yotoingest/`, the songs folder in iCloud, internet, macOS 15, an Apple Silicon Mac.
- Only for building: Xcode's Swift, Python with Pillow.
To make it standalone: put Node, the engine, ffmpeg and ffprobe inside the app; keep settings in Application Support; let the user
choose the songs folder; sign with a Developer ID and notarize. All but the folder and the certificate is done in the app for others, below.

## The app for others: state (2026-12-28)
Build: `ship/build.sh` -> `ship/dist/YotoIngest-0.3.0.dmg` (85 MB). `ship/tools.sh` builds ffmpeg (LGPL) and fetches Node first; once.
Different from Yoto.app: no songs folder, its own yt-dlp for YouTube, own data in Application Support, known card codes inside, own name.
Before sharing:
1. Apple Developer Program, about 99 USD a year: create a "Developer ID Application" certificate, then
   `xcrun notarytool store-credentials yotoingest`, then `NOTARY=yotoingest ship/build.sh`.
2. The name YotoIngest is fine for friends. Yoto is a trademark, so ask Yoto before selling it under that name. To change it: `NAME=... ID=... ship/build.sh`.
3. Yoto: ask developers@yotoplay.com about sharing card codes and about verification. The consent page shows the developer's email.
4. Try it on another Mac, with another Yoto account. This also shows whether card codes are the same for everyone.
