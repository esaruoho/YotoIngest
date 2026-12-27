# =============================================================================
# REPORT CARD: song folder -> level volume -> Yoto playlist
#
# WHAT THIS CARD SPAWNS:
#   codespace  - log.mjs audio.mjs api.mjs sync.mjs players.mjs yoto.mjs
#   thinkspace - yoto-sync.session.md
#   areaspace  - OWNS: the one chosen playlist, build/, backups/, state.json
#                MUST NOT TOUCH: original songs, other playlists, player settings
#
# RESULT: 2026-12-24, no git repo, so no commit and no PR. First real sync 2026-12-24 21:11: playlist Tomas (40odu), 6 songs, read back from Yoto.
# SESSION: yoto-sync.session.md
# WATCH: level render matchExisting buildChapters findPlaylist startLog uploadAudio login listen watch
# RESULT-LOG >>
# =============================================================================

Feature: Folder to Yoto card
  As a parent, I want songs dropped in a folder to reach the card at equal volume,
  So that no song is painfully louder than the others.

  @runtime-verified
  Scenario: Songs are levelled with fixed gain only
    # cite: level.mjs level ; audio.mjs render ; sync.mjs prepare
    Given the five real songs, from -25.0 to -8.8 LUFS
    When "./yoto level" runs
    Then all five measure -16.0 LUFS and the highest true peak is -1.7 dBTP

  @sim-verified
  Scenario: The existing playlist is updated in place
    # cite: sync.mjs sync, matchExisting, buildChapters ; fake server in test/sync.test.mjs
    Given a playlist holding known songs
    When the folder changes and sync runs
    Then the same card id is saved, titles, icons and cover are kept, and a backup exists

  @sim-verified
  Scenario: Songs are not dropped by accident
    # cite: sync.mjs sync, prepare
    Given an unknown song on the card, or an empty folder
    When sync runs without --replace
    Then nothing on the card changes

  @sim-verified
  Scenario: First run finds the playlist by its songs
    # cite: sync.mjs findPlaylist
    Given exactly one playlist matches the folder by song lengths
    When the first run looks for it
    Then it is chosen, and an ambiguous match falls back to inserting the card

  @runtime-verified
  Scenario: Real Yoto login, upload and playlist save
    # cite: api.mjs login, uploadAudio, savePlaylist
    Given a Client ID from dashboard.yoto.dev
    When "./yoto" runs
    Then the playlist on the real account holds the levelled songs

  @hw-untested
  Scenario: Inserting the card is seen by the Mac
    # cite: players.mjs listen ; yoto.mjs watch
    # scopes granted 2026-12-24, not tried yet
    Given "./yoto" is running and the player is on Wi-Fi
    When the card is inserted
    Then the Mac checks the folder and updates the playlist if needed

  @runtime-verified
  Scenario: Every run is logged
    # cite: log.mjs startLog, record ; yoto.mjs ask
    Given any "./yoto" command, including the one Yoto.command runs
    When it prints, asks, fails or is stopped
    Then logs/yoto.log holds the same text with timestamps, without one-time login values

  @partial
  Scenario: The player reports its own battery and charging state
    # cite: players.mjs askStatus, describeStatus ; yoto.mjs status
    # 2026-12-24, Mini 4 v1.0.34: online, volume limits and Green Button lists work; battery, charging, storage are never sent
    Given the player is on and on Wi-Fi
    When "./yoto status" runs
    Then battery, charging, storage and volume limits are shown, and missing values are not guessed

  @runtime-verified
  Scenario: Songs have their own picture and the playlist its own cover
    # cite: art.mjs applyArt ; api.mjs uploadIcon, uploadCover ; art/make_art.py ; test/art.test.mjs
    Given art/songs.json names an icon for a song
    When "./yoto art" runs
    Then the icon and cover are set, songs with a picture of their own keep it, and the old version is backed up

  @fixture-verified
  Scenario: A song Yoto already holds is not sent again
    # cite: api.mjs uploadAudio ; test/sync.test.mjs
    Given Yoto holds a file with the same sha256
    When the song is uploaded
    Then no audio is sent and the existing id is used

  @runtime-verified
  Scenario: Songs are equally loud as Yoto delivers them, not only as sent
    # cite: level.mjs level, even, plainForYoto ; test/sync.test.mjs
    # Measured on the 15 real songs downloaded back from Yoto, 2026-12-24.
    Given Yoto runs its own volume filter on every upload
    When a song's range or peaks would make that filter reshape it
    Then it is evened just enough beforehand, and the other songs keep one fixed gain
