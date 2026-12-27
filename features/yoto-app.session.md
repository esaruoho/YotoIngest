# Session: yoto-sync

## How to get back
- Transcript: [open](file:///Users/esaruoho/.claude/projects/-Users-esaruoho-work-yotoingest/361583f0-8fa2-489b-a3a4-8d98199b7b21.jsonl)
- Session ID: `361583f0-8fa2-489b-a3a4-8d98199b7b21`
- Resume: `claude --resume 361583f0-8fa2-489b-a3a4-8d98199b7b21`
- Transcript timestamps when written: 2026-12-24T18:54:51Z to 2026-12-24T19:01:03Z (session still open)
- Bundled snapshot: yoto-sync.transcript.jsonl, yoto-sync.transcript.md

## What was asked
1. Equal volume across songs, no peaks, no brickwalling.
2. An open-and-shut flow: flick the card, the playlist updates. Two-way link, maybe over USB-C.
3. "You need to streamline this even better." The card in use is the rewritten Yoto welcome card.

## What was decided
- Fixed gain per song to -16 LUFS. A limiter and Yoto's own loudnorm were rejected.
- The card is a link to a playlist, so the playlist is updated in place and never re-linked.
- USB: Yoto's docs describe no USB data access. No Yoto was visible on USB when checked, though
  it is unknown whether it was plugged in. The two-way link uses Yoto's MQTT service.
- The first version had separate commands. It became one launcher, Yoto.command.

## Not done
- Card-insert detection is untested (needs three more scopes). Playback on the player is not confirmed yet.

## First real login (2026-12-24)
- The first logins failed with access_denied: offline_access, family:devices:view and
  family:devices:control were not ticked for the app. The tool had asked for them anyway.
- Claude first blamed a tab opened too early. That was wrong; the page's error details gave the real cause.
- Claude's own background login also held port 8787 and blocked Esa's run. It was stopped.
- With only user:content:manage the login succeeded, but reading a playlist gave 403: user:content:view and
  family:library:view must be requested by name. The tool now asks for those three.
- Details: "Yoto app setup and permissions" in PLAN.md.
- 21:11: first real sync succeeded. Playlist Tomas went from 4 original songs to 6 levelled ones, checked by reading it back.
- Esa asked for runs to be logged so Claude can read them without pasting. Added logs/yoto.log.
- Esa asked for the full Yoto architecture and API, and whether songs survive switching off. Written up in YOTO.md.
  Esa objected to "almost certainly" charging, so ./yoto status was added to ask the player itself.
- Esa corrected the "not available until wifi" cause: it was the Green Button after a restart, on a Mini 4th gen. YOTO.md fixed.
- 21:54: the four extra permissions were granted. The Mini 4 confirms status requests but sends no battery or storage figures.
- Raw research sources saved in research/.
- 22:06: song pictures and cover set on Tomas with `./yoto art`; uploads now send the file's hash; labels in art/labels.pdf.

- 22:15 to 22:25: Esa asked for the Swift app instead of Yoto.command. Built Yoto.app (SwiftUI) on the tested engine; 17 tests pass.
- 22:27 to 22:42: guitar picture taken back after the player got stuck on that song; YouTube links added; Meidän meri, Espresso Macchiato and Totoro are on Tomas.
