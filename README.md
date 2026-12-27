# YotoIngest

A Mac app that puts your own songs on a Yoto Make Your Own card, all equally loud.

- `app/Yoto.swift` the window, `bridge.mjs` the engine it talks to
- `app/build.sh` builds Yoto.app for this Mac; `ship/build.sh` builds the one for others
- `node --test test/*.test.mjs` runs the tests, all on a pretend account and player
- `YOTO.md` what is known about Yoto, `PLAN.md` what is next, `features/STATUS.md` what is proven

Not in here: the login, `.env`, the songs, and settings that belong to one Mac (see `.gitignore`).
Independent project. Not made or endorsed by Yoto.
