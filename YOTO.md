# How Yoto works: architecture, features and API

Written 2026-12-24 from all 28 Yoto developer guides, all 26 API reference pages, the relevant Yoto support
articles (105 downloaded, about 30 read) and independent teardowns. Marks used below:
**[Yoto]** stated by Yoto. **[Teardown]** found by people who opened one. **[Seen]** checked on our own account
or Mac. **[Inferred]** our conclusion, not confirmed.

## 1. The short version
- The **card** is a key. It holds a small identifier, no audio. [Yoto]
- The **songs** live in the Yoto cloud, and the player keeps its own **copy in built-in storage**. [Yoto]
- **First play needs Wi-Fi. After the download it plays with no internet.** [Yoto] The storage is flash memory,
  so switching the player off does not erase it. [Teardown]
- **Changing a playlist means the player must download the changed songs once.** [Yoto: leave it charging, online and idle]

## 2. The parts and what each one does
```
 Mac: tomakselle folder -> yotoingest (levels volume)
            | internet: upload, REST API
            v
 YOTO CLOUD  account > family > library > playlist (cardId) > chapters > tracks > audio file (sha256)
            |                                   ^
            | Wi-Fi only                        | same cardId
            v                                   |
 PLAYER  built-in storage <---- looks up ---- NFC reader <---- CARD (identifier only)
            |
            v
         speaker / headphones / Bluetooth headphones
```
| Part | Holds | Changed by |
|---|---|---|
| Card (NFC) | An identifier. Compatible blank cards have 48 bytes of memory [Teardown]. One 13 MB playlist would need about 290,000 of them | "Link to a card" in the Yoto app, once |
| Cloud playlist | Titles, order, icons, and which audio files to play | The app, my.yotoplay.com, or our tool |
| Player storage | Downloaded audio | The player itself, over Wi-Fi |
| Yoto app | Settings, linking, download status | You |

What happens when a card goes in:
1. The NFC reader reads the identifier.
2. Audio already in storage: it plays from the player, no internet needed. [Yoto]
3. Not in storage, online: it streams, and downloads in the background. A blue cloud shows on the icon. [Yoto]
4. Not in storage, offline: blue cloud with green waves, meaning "connect to Wi-Fi to play it the first time". [Yoto]

## 3. When is a new download needed?
| Situation | Download again? |
|---|---|
| Switched off and on, battery empty | No |
| Card taken out and put back | No |
| Taken abroad, no Wi-Fi | No, if it finished downloading before |
| Playlist changed (by us or in the app) | Yes, for the new or changed songs |
| Storage full | Only for the least-played audio it removed |
| User/factory reset | Yes, everything [Yoto: a reset deletes all downloads] |
| Radio, podcasts, Yoto Daily, streaming tracks | Always need internet; never stored |

**Why the player said "not available until Wi-Fi" (2026-12-24):** Esa had switched it off and on and pressed the
**Green Button**. That does not play the card. With the clock showing it plays the first title of the current list: by default
Yoto Daily by day and Yoto Sleep Radio at night. [Yoto] Radio always streams, so offline it cannot play.
But at 21:56 the player's day list held only "Tomas". [Seen] If that was already so when the button was pressed, the button did
play Tomas, and the cause was that the levelled songs from 21:11 had not finished downloading. When the list was set is not
known. The app's Audio Download Status settles it. The night list (from 22:30) holds 5rJ03 and 2jYlS, not Tomas. [Seen]

**Getting a changed playlist onto the player (2026-12-26):** put the real card in while the player is on Wi-Fi. [Yoto: "take your
card out of the player and reinsert it to play your new playlist"] Ponyo was added as song 16, but the player still had 15 songs.
Starting song 16 remotely, without the card, failed four times: the player started song 1 instead. A remote reboot did not help.
Then the Tomas card went in and song 16 loaded. [Seen, once] So a remote start did not fetch the new list.
"On Yoto" in our app means only that Yoto's servers have the song. The app now says to put the card in after a song is added.
On an own playlist every song reports track "01"; only the chapter number tells them apart. [Seen]

## 4. Storage and hardware
**Ours is a Yoto Mini 4th gen: 64 GB**, about 1,000 hours of speech. No public teardown of it was found. Adafruit's and the
microSD findings below are from earlier Minis, on a different hardware platform, so they do not tell us what is inside ours.
| Model | Storage [Yoto] | How to recognise it |
|---|---|---|
| Player / Mini 4th gen | 64 GB | Green Button on the right side. Mini serial contains M3; Player says Model YP5 |
| Player 3rd gen | 32 GB | Small grey power button on the side, USB-C below it. Model YP004 |
| Mini 2024 and 2021-2023 | 16 or 32 GB | Two orange dials. 16 GB if the serial starts with 5 or lower and does not end in -H, -H7 or -U |
| Player 2nd gen | 16 GB | Flat front, magnetic dock, no USB-C |

- Yes, there is memory inside: a **microSD card** in an original Mini and in the 2nd gen Player [Teardown, Yoto],
  **eMMC** (soldered flash) in the Mini that Adafruit opened. [Teardown] It is not reachable from outside.
- Files on one Mini's microSD had no extension, sat in one folder per card, and played as MP3. [Teardown, one report]
  Swapping files there by hand is untested, breaks four plastic tabs, and is not something Yoto documents for the Mini.
- Adafruit's Mini: ESP32 processor (Wi-Fi, 8 MB program flash), CR95HF NFC reader, ES8156 audio converter, AW88194 amplifier,
  PCF8563 clock, SGM41513 battery charger, TCAL6416 for buttons and charge detection. [Teardown]
- **USB-C carries power only on that Mini:** it has no USB-to-serial chip, and the ESP32 has no USB of its own. [Teardown]
  Our Mac agrees: about 5.5 W going out, no data device. [Seen] On our 4th gen Mini only the Mac's side has been checked.

## 5. Offline and travel
Works offline: every fully downloaded card, volume, track buttons, wired headphones.
Needs internet: first plays, changed playlists, radio, podcasts, Yoto Daily, settings changes, playing from the app, our tool's updates.
Yoto also lists the day-and-night clock as not usable offline.

Before a trip:
1. Finish all playlist changes. Do not change the playlist afterwards.
2. Player on Wi-Fi and charging. Play each card for a few seconds, take it out, leave it overnight.
3. Yoto app > Settings > player > Audio Download Status: every title downloaded.
4. Set volume limits and day/night times.
5. Put the playlist in the Green Button lists, day and night (Yoto app > Settings > player > Day/Night mode).
6. **Real test:** disconnect the player (Yoto app > Settings > player > Manage Wi-Fi), switch it off and on, and play every card.

New songs while away: the Mac uploads over any internet, then the player needs Wi-Fi once.
- Phone hotspot is Yoto's documented way. iPhone: Maximize Compatibility on. Add it at home; the player remembers 10 networks.
- 3rd gen and older need 2.4 GHz and no special characters in the network name or password. 4th gen also takes 5 GHz.
- Hotel Wi-Fi with a login page: the player has no browser, so expect it not to work. [Inferred]

## 6. Player features
- **Controls:** left dial volume / previous track, right dial browse / next track, hold to rewind or fast-forward.
  Short press on power shows the battery.
- **Quick access without a card:** Green Button (4th gen), up to 20 titles each for day and night. Older players have two
  right-button shortcuts, for day and for night.
- **Day and night mode:** separate volume limit (0 to 16), brightness, light colour and shortcuts, switching at set times.
- **Alarms, sleep timer, battery saver, auto power-off.** The nightlight is on the large Player, not the Mini.
- **Bluetooth:** headphones on most models; speaker mode on 3rd gen and earlier Minis (4th gen: promised later).
- **Cards:** 100 tracks, 5 hours, 500 MB; each track 60 min and 100 MB. Relinking overwrites a card.
- **Library:** everything in the library downloads to every player on the account, if it fits. [Yoto]
- **Software updates** install by themselves over Wi-Fi when the player is idle.

## 7. The API
Three ways in, all through Yoto's cloud. There is no documented local, USB or Bluetooth interface.
- **Login:** OAuth2 with PKCE in the browser. (Device-code login is deprecated.)
- **REST** at `https://api.yotoplay.com`
- **MQTT** (live messages to and from a player that is online)

### REST endpoints
| What | Call | Permission |
|---|---|---|
| List own playlists | GET /content/mine | user:content:view |
| Read a playlist | GET /content/{cardId} | user:content:view + family:library:view [Seen] |
| Create or update a playlist | POST /content | user:content:manage |
| Delete a playlist | DELETE /content/{cardId} (cannot be restored) | user:content:manage |
| Get an audio upload address | GET /media/transcode/audio/uploadUrl | user:content:manage |
| Check conversion | GET /media/upload/{id}/transcoded | in the upload guide only |
| Upload a cover | POST /media/coverImage/user/me/upload | user:content:manage |
| Public icons, own icons | GET /media/displayIcons/user/yoto, .../user/me | user:icons:manage |
| Upload an icon (16x16, animated GIF too) | POST /media/displayIcons/user/me/upload | user:icons:manage |
| List players | GET /device-v2/devices/mine | family:devices:view |
| Read / change player settings | GET, PUT /device-v2/{id}/config | family:devices:manage |
| Change button shortcuts (beta) | PUT /device-v2/{id}/shortcuts | family:devices:manage |
| Send a command | POST /device-v2/{id}/command/status | family:devices:control |
| Player status (deprecated, use MQTT) | GET /device-v2/{id}/status | family:device-status:view |
| Library groups: list, read, create, change, delete | /card/family/library/groups[/{id}] | family:library:view / manage |
| Family pictures: list, read, upload | /media/family/images[/{id}] | family:library:view / manage |

### Settings that can be changed (PUT config)
Name, maxVolumeLimit, nightMaxVolumeLimit, dayTime, nightTime, ambientColour, nightAmbientColour, day/night display
brightness, dim brightness and timeout, shutdownTimeout, clockFace, hourFormat, locale, repeatAll, alarms, bluetoothEnabled,
btHeadphonesEnabled, headphonesVolumeLimited, day/night Yoto Daily and Radio shortcuts, volumeLevel.

### MQTT commands (family:devices:control)
Volume; light colour; sleep timer; reboot; start (card, chapter, track, position), stop, pause, resume; Bluetooth on, off,
connect, disconnect, forget; show an icon; ask for status or events.

### What a player reports
- **Status:** batteryLevel, charging, freeDisk, activeCard, cardInserted, playingStatus, headphones, bluetoothHp, volume,
  userVolume, fwVersion, productType, light sensor, nightlight, day/night.
- **Events:** card, chapter, track, position, playing/paused/stopped, volume, sleep timer, source (card, remote, button, bt).
- The deprecated REST status also lists powerSource (2 = USB-C), networkSsid, wifiStrength, temperature, background download.

### What our Mini 4 really answers (firmware v1.0.34, checked 2026-12-24) [Seen]
- Works: online or not, all settings, volume limits, Green Button lists, playback events, whether a command was received.
- Does not work: battery, charging, free storage. Asked three ways (MQTT `command/status/request`, MQTT `command/status`
  with a requestId, REST `command/status`). Each time it answers OK, and in 50 seconds sends nothing on `data/status` or
  `status/full`. The deprecated GET status needs `family:device-status:view`, which the dashboard does not offer.
- Extra settings not in Yoto's docs: dayShortcutList and nightShortcutList (Green Button), daySoundsOff, nightSoundsOff,
  systemVolume, pauseVolumeDown, pausePowerButton, showDiagnostics.
- Worth retrying after a player software update, or asking Yoto's developer Discord.

### What a playlist can do
Chapters and tracks, an icon each, cover, shuffle (all, some, or a random selection), what happens at the end of a track
(next, repeat, stop), resume position, tracks streamed from a web address, icons from a web address (not on 4th gen yet).

### What the API cannot do
- Put audio on a player without that player being on Wi-Fi.
- Write or link an NFC card. Use the Yoto app or the player.
- List which songs have finished downloading. Only the app shows it.
- Reach a player that is off or offline. No battery reading then either.
- Give access to the audio of bought Yoto cards.
- Rules: fair use, no published rate limit, no reverse engineering of the API or getting around limits.

## 8. What we have, and what we could add
| Idea | State |
|---|---|
| Folder to levelled playlist, automatic | Working |
| `./yoto status`: online, volume limits, Green Button lists | Working. Battery, charging and storage are not sent by our Mini 4 |
| Notice the card being inserted | Built, permission granted, not tried yet |
| Set day and night volume limits | Possible, not built |
| Travel check: battery, storage, limits, playlist unchanged | Possible, except the download list |
| Native Mac app: players, playlists, drag in songs, live progress | Possible, proposed. "On the player" cannot be confirmed per song through the documented API |
| Own icon per song, cover, printed label: `python3 art/make_art.py`, then `./yoto art` | Working, on Tomas since 2026-12-24 |
| Shuffle, sleep timer, play/pause from the Mac | Possible, not built |
| Home Assistant | Built into it since 2026.6 |

All permissions the tool needs were granted on 2026-12-24.

## 9. Still unknown
- What is inside a 4th gen Mini, and whether its USB-C can carry data.
- Whether an offline player still plays the old version of a playlist changed since its last connection.
- The exact bytes on a Yoto card. Yoto does not document them.

## 10. Six community projects (read 2026-12-24)
| Project | What it is | Use for us |
|---|---|---|
| radlinsky/agentic_yoto_playlists (MIT) | Scripts and instructions for an AI agent: folder, YouTube or archive.org to playlist | The most useful: icons, covers, printable card labels |
| bperkinspdx/yoto-mcp-server | Lets an AI assistant upload MP3s and add tracks | Nothing beyond our tool. No levelling, MP3 only. README says MIT, but there is no licence file |
| adafruit/Adafruit_CircuitPython_YotoPlayer (MIT) | Library for own software on the player: screen, knobs, sound, card reader, charger | Older models only |
| circuitpython.org yoto_mini_2024 | CircuitPython 11.0.1 for the Mini 2024: ESP32, 8 MB flash, 8 MB PSRAM | Not our Mini |
| circuitpython.org yoto_player_v3 | The same for the big Player, 3rd gen | Not our Mini |
| JpTiger/yotolike (MIT) | Home-made player: Raspberry Pi Zero 2 W, RC522 reader, 3D-printed case | Separate project, does not use Yoto |

What they add:
- **Our Mini 4 has no CircuitPython build.** CircuitPython's source holds two Yoto boards, the two above. Do not flash either on ours.
- **The hardware can measure charging.** Adafruit reads the SGM41513 charger chip directly on the older players. So the missing
  figures on our Mini 4 are probably a software matter, but its hardware is not documented.
- **Icons:** 16x16 PNG, transparent background; pure black does not show. Needs `user:icons:manage` (granted 2026-12-24).
- **Cover:** upload the image, then set `metadata.cover.imageL` to the returned address. `user:content:manage` covers it. [Yoto]
- **Description:** at most 500 characters, according to that project.
- **Printed label:** 48 mm square fits a card; print at 100%.
- **Upload link accepts `sha256` and `filename`.** With the hash, Yoto can say it already holds the file, so nothing is re-sent. Our tool sends it since 2026-12-24.
- That project copies a login token out of the browser and it lasts about a day. Our login renews itself.

## 11. How the player reads a card
**What Adafruit's code shows** [their cr95hf.py, for the Mini 2024]:
1. The reader chip is a CR95HF, a separate radio chip wired to the processor by a serial line (57600 baud, pins IO32 and IO33).
2. The code wakes it with a run of zero bytes, sends an echo and expects 0x55 back, then sets it to ISO 14443-A, the 13.56 MHz card standard.
3. It calls out "any card there?" (WUPA, then REQA). A card answers with two bytes (ATQA).
4. The card gives its serial number (UID) in one or two rounds: 4 bytes, or 7 when the first byte is 0x88, "more follows".
5. The card also returns a type byte (SAK). 0x00 means the MIFARE Ultralight/NTAG family.
6. It stops there. **It never reads the card's memory**, so it does not show how Yoto's own software finds the playlist.
It has to keep asking: there is no "card inserted" signal in this code.

**What the card must hold** [inferred]: community instructions make a blank card work by copying the *data* of a linked Yoto card
onto it with a phone (TagWriter, Copy Tag). A copy like that does not change the blank's serial number. So the player must go by the
data in the card's memory, not by the serial number alone. Working blanks are MIFARE Ultralight EV1 with 48 bytes; that guide
warns against the 128-byte version. The exact data is not published. A phone app such as NXP TagWriter could show ours.

**Changing pictures (2026-12-24):** after one song's picture was swapped twice in 7 minutes, the player searched about 10 seconds on
that song and jumped to another. The audio and the picture on Yoto were fine. Restoring the old picture and reinserting the card fixed it;
which of the two helped is unknown. So: make changes in one update, and test every song on Wi-Fi afterwards.

## 12. How the API really behaves
From agentic_yoto_playlists ("P": they report it) and our own runs ("Seen").
| Behaviour | Source |
|---|---|
| POST /content replaces the whole playlist. Read it, change it, send all of it back; a partial send would lose the rest | P, and how our tool works |
| With `cardId` it updates in place and the card stays linked; without it, a new playlist is made | P, Seen |
| References need the `#`: `yoto:#<id>`, for songs and icons | P, Seen |
| Pictures go as the raw file with Content-Type image/png. Yoto's guide shows a form upload for icons instead | P, Seen |
| Icon answer: `displayIcon.mediaId`. Cover answer: `coverImage.mediaUrl`, stored in `metadata.cover.imageL` | P, Seen |
| Cover is cropped to 638 x 1011 (the card's shape); `coverType=myo` gives 520 x 400 or 400 x 520, the docs table is unclear | Yoto docs |
| `autoConvert=true` darkens icons brighter than two thirds. Animated GIFs need `autoConvert=false` | Yoto docs |
| The same icon uploaded twice gives the same id, so repeating is harmless | P, Yoto docs |
| A new playlist's tracks may come back with `display: null`, not missing | P |
| Creating a playlist sometimes doubles its songs: read it back and count | P. We always read back; not seen here |
| Transcoding answers 202 until ready, then 200 | P |
| Songs with the default icon carry the id `aUm9i3ex...`, meaning "no picture chosen" | P, Seen |
| File names in addresses must be URL-encoded (spaces, accents) | P |
| "manage" does not include "view": both must be asked for | Seen |

## 13. Yoto changes the volume too (measured 2026-12-24) [Seen]

- Yoto runs its own `loudnorm` filter on every upload: target -16 LUFS, peak -2 dBTP, range (LRA) 7, `linear=true`.
- `loudnorm=false` did not stop it. Tried with it on the poll, on both calls, and without it, and with MP3, Opus and FLAC: same filter each time.
- Songs sent at exactly -16 came back between -16 and -14.1. Seven of eleven were within 0.1; The show must go on was 1.9 louder.
- Reason, confirmed by running the same filter here (all 15 songs matched Yoto's result within 0.1): `linear` only holds when a song's range (LRA) is at most 7 and its peak, at -16 LUFS, is at most -2 dBTP. Otherwise ffmpeg reshapes the song as it plays and lands up to 1.9 dB too loud.
- **The fix (`level.mjs`):** songs that pass get one fixed gain. The others get the least levelling that makes them pass: a slow ride over seconds (at most 6 dB) and soft 0.1 s dips at the highest peaks. Yoto then applies one plain volume change to them.
- A song too wide even for that still gets the right volume, and the log says Yoto may change it.
- Yoto measures with `ebur128`, not with loudnorm's own meter. On Jumppalaulu they gave a range of 7.9 and 6.0, so the first fix missed it.
- Mono songs: Yoto counts them 3 dB louder than plain ebur128 does. `level.mjs` allows for it.

## 14. Purchased cards (checked 2026-12-25)

- `GET /card/family/library` lists every card in the family library with its title and pictures. [Seen]
- Esa's 12 bought cards are all there (`reason: instant-access-add`, 2026-12-08): ABBA Gold, Bluey: The Beach, Disney Pixar
  Storybook Collection, 5-Minute Sleepy Stories, Mindful Piano, Row Your Boat, Let's Move, Draw Along, Yoto Classical
  Adventure / Calm / Dance / Magic. The others in the library are Tomas and seven free or added Yoto titles.
- `GET /content/{cardId}` answers 403 "Access to card forbidden" for all of them; only our own playlist opens. So their
  track lists and audio addresses are closed to this app. We do not work around that block. [Seen]
- The card itself holds an identifier, no songs and no song addresses, so an NFC reader does not give the audio either.
- Yoto's purchase terms (UK page): do not "modify, alter, reproduce, copy or resell any Products".
- Song lists: Yoto's public shop pages (uk.yotoplay.com/products/...) print every track with number, length and picture. The app
  accepts a page only if it shows the same cover picture as the card. All 12 matched: 168 tracks, 12 h 46 min. That is more than
  one playlist may hold (100 tracks, 5 hours). Kept in `cards.json`. [Seen]
- Remote start works for bought cards with no card inserted: `device/{id}/command/card/start` with `https://yoto.io/{cardId}`,
  `chapterKey` and `trackKey`. Without `trackKey` the player resumes that card. Mindful Piano song 3 and ABBA Gold were started. [Seen]
- The Mini 4 sends no confirmation and no titles, only `chapterKey`, `trackKey`, `position` and `trackLength`. Numbers are 01, 02, ...
  on Mindful Piano, Row Your Boat, Disney Pixar and Sleepy Stories. The other eight cards have their own codes. ABBA Gold counts
  down in twos, T38 to T2 (T38-T30, T20 and T2 seen; the rest follow the pattern). The four Classical cards, Bluey, Draw Along
  and Let's Move have random codes. Neither the shop page nor the library gives them; only the player does. Why: not known. [Seen]
- Finding a code: start the known song 15 s (or 7%) before its end; the player rolls into the next song and reports its code.
  `find.mjs` does this when Play is pressed, about 30 s per unknown song. `node learn.mjs` reads all that are missing. [Seen]
- All codes of seven of the eight odd cards were read this way 2026-12-25. Let's Move stops and waits after each chapter, so it
  cannot roll on; Esa turned to its other chapters on the player 2026-12-26 and the app learned each by its length. All 12 cards are
  complete. [Seen]
- `secondsIn` is ignored when that card is already on: send `card/stop` first. In the last seconds of a song it may be refused.
  The first report after a song change still carries the old song's length. [Seen]
- Day and night can be set through `PUT /device-v2/{id}/config`: `dayTime`, `nightTime`, volume limits, `dayDisplayBrightness`,
  `nightDisplayBrightness`, `dayShortcutList` / `nightShortcutList` (Green Button, card ids in order), `shutdownTimeout`. A new
  Green Button order was saved, read back and put back 2026-12-25. Yoto's `shortcuts` follows by itself. [Seen]
- Soundscapes (Train Journey, Dinosaur Island), radio and podcasts are library titles too, category `sfx`, `radio`, `podcast`.
  Contents are closed (403). Only titles added to the library in the Yoto app are listed; no list of all sounds is documented. [Seen]
- `card/start` is ignored while the player is paused (22:33, and earlier the same evening): send `card/stop` first. [Seen]
- `card/pause` and `card/resume` work, and the player reports `paused` / `playing`. [Seen]
- Without inserting a card: the Green Button on 4th generation players, up to 20 titles for day and 20 for night, chosen in the
  Yoto app from the library. Adding a title there also downloads it to the player. [Yoto]
- Download progress: Yoto app > Settings > the player > Audio Download Status. [Yoto]
- Shared NFC card copies online: people describe copying the link of their own playlist to cheap blank tags. A copied link is only
  a pointer and still needs Yoto's servers for the first download. We do not use other people's card links.

## Sources
Local copies of everything are in `research/`: 28 developer guides, 26 API pages, 105 support articles, 7 teardown and
community pages, 6 community projects in `research/projects/` (Adafruit's hardware guide and pin details, microSD replacement, firmware dump, NFC cards).
- https://yoto.dev/llms.txt (all guides) and https://yoto.dev/api/
- https://support.yotoplay.com/en_gb/does-my-yoto-need-to-be-online-to-play-content-rkmbFFj7fg
- https://support.yotoplay.com/en_gb/playing-your-first-yoto-card-HygA_FiXze
- https://support.yotoplay.com/en_gb/how-much-content-can-my-yoto-store-for-offline-listening-SJNFKiQGe
- https://support.yotoplay.com/en_gb/what-do-the-icons-on-my-yoto-display-mean-BJIZtKomGx
- https://support.yotoplay.com/en_gb/can-i-reuse-a-make-your-own-card-ByInOFoQGg
- https://support.yotoplay.com/en_gb/how-to-prepare-your-yoto-for-a-holiday-BJKJtKiXGe
- https://learn.adafruit.com/hacking-the-yoto-music-players
- https://maxelman.com/yoto-mini-teardown-sd-fail-card-replacement/
- https://yackorder.org/yoto/guides/choosing_a_3rd_party_nfc_card/
- https://github.com/cdnninja/yoto_api
