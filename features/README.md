# yotoingest - Feature Reference

> **Generated** from the Gherkin report cards in this folder by `python3 print-card.py --readme`. Do not hand-edit — edit the `.feature` card and regenerate. Each entry below = one card: *what it does* (intent + behaviour scenarios) and *how it does it* (the procs/files the behaviour is cited to).

Each card is a triad: the `.feature` spec, a `.session.md` (the conversation that produced it), and a RESULT-LOG of what shipped.

## Contents

- [Yoto Mac app](#yoto-app) — `yoto-app.feature`
- [Folder to Yoto card](#yoto-sync) — `yoto-sync.feature`


<a id="yoto-app"></a>
## Yoto Mac app

`features/yoto-app.feature` · [session](yoto-app.session.md)

**What it does:** A native window for the player and playlists. Drag a song in, see it arrive on Yoto.

**Behaviour (13 scenarios):**

- Player and playlists are shown from the real account — `@runtime-verified`
- A dropped song is levelled, sent and read back
- Volume limits are changed without touching other settings
- Only one program updates the playlist
- A pasted YouTube link becomes a song on the card's playlist — `@runtime-verified`
- Links pasted shortly after each other go in as one update
- Songs are moved to a new order
- A song is added to another playlist
- Songs on their way show each step with a percentage
- An unfinished YouTube link survives closing the app
- The source of a YouTube song is a link in the list — `@runtime-verified`
- Songs are renamed — `@runtime-verified`
- A new playlist is created — `@runtime-verified`

**How it does it:** **Key procs:** `app/Yoto.swift`, `app/build.sh`, `bridge.mjs`, `youtube.mjs`, `watch.mjs`, `sync.mjs`, `api.mjs` · **Source files:** `app/Yoto.swift`

**Grade:** @runtime-verified ×5


<a id="yoto-sync"></a>
## Folder to Yoto card

`features/yoto-sync.feature` · [session](yoto-sync.session.md)

**What it does:** As a parent, I want songs dropped in a folder to reach the card at equal volume, So that no song is painfully louder than the others.

**Behaviour (11 scenarios):**

- Songs are levelled with fixed gain only — `@runtime-verified`
- The existing playlist is updated in place — `@sim-verified`
- Songs are not dropped by accident — `@sim-verified`
- First run finds the playlist by its songs — `@sim-verified`
- Real Yoto login, upload and playlist save — `@runtime-verified`
- Inserting the card is seen by the Mac — `@hw-untested`
- Every run is logged — `@runtime-verified`
- The player reports its own battery and charging state — `@partial`
- Songs have their own picture and the playlist its own cover — `@runtime-verified`
- A song Yoto already holds is not sent again
- Songs are equally loud as Yoto delivers them, not only as sent — `@runtime-verified`

**How it does it:** **Key procs:** `level`, `render`, `matchExisting`, `buildChapters`, `findPlaylist`, `startLog`, `uploadAudio`, `login`, `listen`, `watch` · **Source files:** `art/make_art.py`

**Grade:** @hw-untested ×1 · @partial ×1 · @runtime-verified ×5 · @sim-verified ×3

