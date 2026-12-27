# Session: shippable-app

## How to get back
- Transcript: [open](file:///Users/esaruoho/.claude/projects/-Users-esaruoho-work-yotoingest/361583f0-8fa2-489b-a3a4-8d98199b7b21.jsonl)
- Session ID: `361583f0-8fa2-489b-a3a4-8d98199b7b21`
- Resume: `claude --resume 361583f0-8fa2-489b-a3a4-8d98199b7b21`
- Built 2026-12-26, 17:36 to 17:50 local time

## What was asked
1. "how standalone is this app, i mean, what does it need from my computer, for it to work?"
2. "make this into a shippable app?"

## What was decided
- A separate build; Esa's own Yoto.app stays as it was. No songs folder and no YouTube in the app for others.
- ffmpeg is built from source without GPL parts, so it may be passed on. Known card codes are included; codes that fail are forgotten.
- Mixcard is a working name chosen by Claude.

## Result
- direct work in the folder, no git repository, no PR. Files: ship/, test/ship.test.mjs, app/icon.py, app/Yoto.swift, bridge.mjs,
  watch.mjs, cards.mjs, sync.mjs, api.mjs. Output: ship/dist/Mixcard-0.1.0.dmg. Not published anywhere.
