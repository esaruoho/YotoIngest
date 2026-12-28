# YotoIngest

[![Check](https://github.com/esaruoho/YotoIngest/actions/workflows/check.yml/badge.svg)](https://github.com/esaruoho/YotoIngest/actions/workflows/check.yml)

A Mac app that puts your own songs on a [Yoto](https://yotoplay.com) Make Your Own card, all equally loud.

Drag songs in, or paste a YouTube link. The app levels them, sends them to your Yoto account, and tells you when to put the card in the player.

## What it does

- **Equal loudness.** Every song ends up at -16 LUFS, without squashing it. Songs that already fit get one plain volume change.
- **Drag in** MP3, FLAC, M4A, WAV, AIFF, OGG or Opus. **Paste** a YouTube link to one song or a whole playlist.
- **Playlists.** Make, rename and delete them. Reorder, rename, move and remove songs, with Undo.
- **Your bought cards.** See their songs and start any of them on the player.
- **The player.** Play, pause, skip, day and night volume, sleep timer.

## What you need

- A Mac with Apple silicon and macOS 15 or newer
- A Yoto account, a Yoto player and a blank Make Your Own card

## Getting it

**[Download YotoIngest](https://github.com/esaruoho/YotoIngest/releases/latest)** and drag it to Applications. Nothing else needs installing.

The first time, macOS blocks it, because it is not signed with a paid Apple certificate. Go to System Settings >
Privacy & Security, scroll down and press **Open Anyway**. Then press Connect and sign in to Yoto, which may warn that the app is not verified.

### Building it yourself

1. Install Xcode, [Homebrew](https://brew.sh), Node 20.12 or newer, and Pillow for Python (`pip3 install pillow`).
2. Make an app at [dashboard.yoto.dev](https://dashboard.yoto.dev/): a public client with the callback address `http://127.0.0.1:8787/callback`.
   Which permissions to tick is in [PLAN.md](PLAN.md).
3. Put its ID in a file called `.env`:
   ```
   YOTO_CLIENT_ID=your-id
   YOTO_SCOPES=the permissions you ticked, with spaces between
   ```
4. Run `bash ship/build.sh`. The first time takes several minutes, as it builds ffmpeg. The app is then in `ship/dist`.

An app you build yourself opens without that block.

## When something goes wrong

| What you see | What to do |
|---|---|
| A new song is not on the player | Take the card out and put it in again while the player is on Wi-Fi. The player fetches changes only then. |
| "Cannot reach Yoto" | Nothing. It keeps trying and carries on when the internet is back. |
| A YouTube download fails | The app looks for a newer yt-dlp by itself and tries again. Private, live and over 60-minute videos cannot be added. |
| "The engine stopped" | Nothing. It starts again by itself and carries on with unfinished links. Drop unfinished files again. |
| A song is refused | One card holds 100 songs, 5 hours and 500 MB. One song may be 60 minutes and 100 MB. |

The log is in `~/Library/Application Support/YotoIngest/logs/yoto.log`. It has song names in it, so read it before sharing it in an
[issue](https://github.com/esaruoho/YotoIngest/issues).

## Privacy

Songs go only to your own Yoto account. Your login and settings stay on your Mac. The app has no server and collects nothing.

## For developers

| | |
|---|---|
| `app/Yoto.swift` | the window |
| `bridge.mjs` | the engine it talks to, one line of JSON at a time |
| `level.mjs`, `sync.mjs`, `youtube.mjs` | loudness, updating playlists, YouTube |
| `app/build.sh` | builds a version tied to this folder; it also follows a songs folder, set in `config.json` |
| `ship/build.sh` | builds the one with everything inside |
| [YOTO.md](YOTO.md) | what is known about Yoto's player, cards and API |
| [features/STATUS.md](features/STATUS.md) | what is proven, and what is not |

Tests need `ffmpeg` and `npm ci`, then `node --test test/*.test.mjs`. They use a pretend Yoto account and player, never a real one.
Every change is also built and opened on a clean Mac by GitHub.

## Fair use

Only use music you have the right to use. The app cannot read or copy the sound of bought cards.
Independent project, not made or endorsed by Yoto.

## Licence

The code is under the [MIT licence](LICENSE): use it, change it and share it, as long as the notice stays with it.
That does not cover pictures of other people's characters in `art/`, such as Ponyo, Totoro and Pokémon, or the names and marks of Yoto.
The built app also carries Node, ffmpeg, LAME and yt-dlp, each under its own licence, listed inside it in `Contents/Resources/Licenses`.
