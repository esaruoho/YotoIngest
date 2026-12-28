# WATCH: ship/build.sh ship/tools.sh ship/ytdlp.sh ship/private.py ship/opens.sh .github/workflows/check.yml youtube.mjs ship/README.txt app/Yoto.swift bridge.mjs watch.mjs cards.mjs
Feature: The app for other people
  One app that runs on a Mac that has nothing of ours: no project folder, Node, Homebrew or settings. Name: YotoIngest (called Mixcard until 0.2.0).

  @runtime-verified
  Scenario: Everything it needs is inside
    # cite: ship/build.sh ; ship/tools.sh ; app/Yoto.swift Model.start
    # 2026-12-26: the engine from the disk image passed test/ship.test.mjs with Homebrew, nvm, ~/work and ~/.config blocked.
    # Same Mac, so another Mac, another macOS version and a new user account are not tried.
    Given Homebrew, Node and the project folder cannot be read
    Then the app starts, makes a playlist, levels a song and adds it

  @runtime-verified
  Scenario: Nothing personal is inside
    # cite: ship/build.sh "Nothing personal may be inside"
    When the app is built
    Then it stops if a file holds the home folder, user name, songs folder, a song name or a playlist id
    And without a Developer ID it is signed without a name

  @fixture-verified
  Scenario: A new user
    # cite: bridge.mjs start ; app/Yoto.swift login, first ; test/ship.test.mjs. The real Yoto login page: not tried from this app.
    Given no login, no playlists and no internet at first
    Then it asks to connect, keeps trying, offers to make the first playlist, and never mentions a Terminal

  @fixture-verified
  Scenario: Known card codes come with the app
    # cite: cards.mjs withCodes, unseed ; bridge.mjs play ; test/ship.test.mjs
    # Whether other owners' cards have the same codes: not known.
    Given a card whose song lengths match a known card
    Then its songs start at once, and codes the player does not know are forgotten and read from the player

  @runtime-verified
  Scenario: A YouTube link becomes a song, with nothing installed
    # cite: youtube.mjs program, ALONE ; ship/ytdlp.sh ; ship/build.sh ; app/Yoto.swift
    # 2026-12-28: engine from the 0.3.0 disk image, Homebrew, nvm, ~/work and ~/.config blocked: two real songs and a real list of eight,
    # in order, to a pretend Yoto account. The paste box in this app's window: built, not seen or tried (the screen was locked).
    Given a link to one song or a whole playlist
    Then the yt-dlp inside the app downloads it, with the Node inside the app for YouTube's scripts

  @fixture-verified
  Scenario: YouTube changes and the yt-dlp inside is too old
    # cite: youtube.mjs newest, renew, fetchNewer ; test/ship.test.mjs. Not tried against the real download page: 2026.12.12 was the newest.
    When a download fails and yt-dlp has a newer version
    Then that version is fetched once, checked against its published checksum, and the song is tried again
    And a version with a wrong checksum is never run

  @todo
  Scenario: Other Macs open it without a warning
    # Needs the paid Apple Developer Program: a Developer ID certificate and a notarytool profile. ship/build.sh uses both when present.
    When it is downloaded on another Mac
    Then it opens with a double-click
