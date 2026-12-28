# WATCH: app/Yoto.swift app/build.sh bridge.mjs cards.mjs youtube.mjs watch.mjs sync.mjs api.mjs
Feature: Yoto Mac app
  A native window for the player and playlists. Drag a song in, see it arrive on Yoto.

  @runtime-verified
  Scenario: Player and playlists are shown from the real account
    # cite: bridge.mjs overview, playlist ; app/Yoto.swift PlayerView, PlaylistView
    Given the Mac is connected to Yoto
    When the app opens
    Then it shows songs, pictures, cover, volume limits and Green Button lists, and says what the player does not report

  @fixture-verified
  Scenario: A dropped song is levelled, sent and read back
    # cite: bridge.mjs add ; sync.mjs addDirect ; test/app.test.mjs
    # Seen in the app against a pretend account, through the Dock icon. Dragging into the window by hand: not tried yet.
    Given a playlist is open
    When a song file is dropped
    Then it says "On Yoto" only after the playlist read back from Yoto lists it

  @fixture-verified
  Scenario: Songs can be removed, playlists renamed and deleted, and changes undone
    # cite: bridge.mjs remove, undo, rename_, erase ; sync.mjs write, removeDirect, putBack, renamePlaylist ; app/Yoto.swift songMenu, PlaylistMenu ; test/manage.test.mjs
    # Remove, put back, rename and delete were also run on the real account, 2026-12-27, on a playlist made for it. In the window only Undo was pressed.
    Given a playlist in the window
    When a song is removed from the folder playlist, its file goes to the Trash and the song leaves the card's playlist
    And Undo brings back the song with its name, picture and place, and the file, also after a restart
    And quick changes are kept in the order they were made
    Then a playlist can be renamed, and deleted after a question, but never the one linked to the folder

  @fixture-verified
  Scenario: One bad thing never keeps the other songs from the card
    # cite: sync.mjs prepare, matchExisting, keepStrangers ; watch.mjs go ; bridge.mjs add, soon, stillOn ; test/stuck.test.mjs
    # Four real faults until 2026-12-27, each shown by a test that fails on the old code. Not yet seen on the real account.
    Given a linked playlist
    When a new file is damaged, it is left out by name and the other songs still go to Yoto
    And when a song was added on the phone, it stays in its place
    And when Yoto cannot be reached, the update is tried again without help
    Then a player that was switched off stops showing a song within about two minutes

  @fixture-verified
  Scenario: The progress bar is light on the processor
    # cite: app/Yoto.swift Seconds, Still, SongPlace, NowPlaying
    # Measured 2026-12-27, old and new side by side on pretend players: playing 31% -> 1.9% of a core, paused 21.5% -> 0.1%.
    # Before: four updates a second, also when paused, each making macOS lay out the title bar again.
    Given a song is shown in the title bar
    When it plays, the time and slider move once a second
    Then nothing is updated while it is paused or the window is hidden
    And the title bar is not laid out again when the slider moves

  @fixture-verified
  Scenario: The app says how to get a new song onto the player
    # cite: bridge.mjs fresh, nowLoaded, play ; cards.mjs songAt ; app/Yoto.swift PlaylistView ; test/player.test.mjs
    # Real player, 2026-12-26: song 16 started remotely played song 1 four times; putting the card in loaded it.
    # The notice was seen in a window on a pretend account. Not tried yet with the real player.
    Given a song was added to a playlist
    When the player has not been heard playing it
    Then the playlist says to put its card in, until the new song is heard or Done is pressed
    And pressing Play on that song stops the player and says the same, instead of playing song 1

  @fixture-verified
  Scenario: Volume limits are changed without touching other settings
    # cite: api.mjs changeDevice ; bridge.mjs volume
    # Real player: saving the same values back left every setting identical (2026-12-24). A different value: fixture only.
    When a volume slider is moved
    Then all settings are sent back with only the two limits changed, and compared afterwards

  @fixture-verified
  Scenario: Only one program updates the playlist
    # cite: watch.mjs takeLock
    Given Yoto.command is running
    When the app opens
    Then it asks to close that window, refuses drops, and continues by itself afterwards

  @runtime-verified
  Scenario: A pasted YouTube link becomes a song on the card's playlist
    # cite: youtube.mjs videoId, download ; bridge.mjs addLinks ; test/app.test.mjs
    # Real: three links on 2026-12-24, sent to the running app. Pasted by hand by Esa later the same evening.
    Given yt-dlp is installed
    When a link to one video is pasted
    Then it is downloaded as mp3 with the ymp3 options, put in the songs folder, levelled, sent and read back

  @fixture-verified
  Scenario: Links pasted shortly after each other go in as one update
    # cite: bridge.mjs addLinks, settle
    Given a download is still running
    When another link is pasted
    Then the playlist is saved once, with both songs, their titles and pictures

  @fixture-verified
  Scenario: Songs are moved to a new order
    # cite: app/Yoto.swift move ; bridge.mjs order ; sync.mjs inOrder, reorderDirect ; test/app.test.mjs
    When songs are dragged up or down
    Then several moves become one saved update, file names stay the same, and later songs go to the end

  @fixture-verified
  Scenario: A song is added to another playlist
    # cite: app/Yoto.swift PlaylistRow, carry, copy ; bridge.mjs copy ; sync.mjs copyDirect ; api.mjs trackSound
    # The engine is tested. The dragging itself has not been tried by hand.
    When a song is dragged onto a playlist in the sidebar, or "Add to Playlist" is chosen from its menu
    Then the other playlist gets it with the same title and picture, and the first playlist keeps it

  @fixture-verified
  Scenario: Songs on their way show each step with a percentage
    # cite: app/Yoto.swift DropRow, ProgressLabel ; bridge.mjs step ; api.mjs put
    When a song is added
    Then it is a row at the end of the list: Downloading, Making the MP3, Levelling, Uploading, Yoto is converting it

  @fixture-verified
  Scenario: An unfinished YouTube link survives closing the app
    # cite: bridge.mjs pending
    Given the app is closed during a download
    When it opens again
    Then it carries on with that link by itself

  @runtime-verified
  Scenario: The source of a YouTube song is a link in the list
    # cite: bridge.mjs playlist, sources
    Then songs that came from YouTube have a clickable link in their own column

  @runtime-verified
  Scenario: Songs are renamed
    # cite: app/Yoto.swift rename ; bridge.mjs edit ; sync.mjs saveEdit, editDirect
    # Two real songs renamed through the saved-edits file. The Rename window itself: not tried by hand.
    When "Rename…" is chosen from a song's menu
    Then the new name is saved on Yoto together with other changes made in the same few seconds, and later updates keep it

  @runtime-verified
  Scenario: A new playlist is created
    # cite: app/Yoto.swift create ; bridge.mjs create ; sync.mjs createPlaylist
    # Real account: an empty playlist was created, read back and deleted. The button itself: not tried by hand.
    When "New Playlist" is pressed and named
    Then it exists on Yoto and opens in the window

  @runtime-verified
  Scenario: Bought cards are listed with their songs
    # cite: cards.mjs myCards, findPage, songList ; app/Yoto.swift CardView, AllCardSongs ; test/app.test.mjs
    # Real account 2026-12-25: 12 cards, 168 tracks, each shop page confirmed by its cover picture.
    When the app opens
    Then "My Cards" shows each bought card, and "All Card Songs" lists and searches every song on them

  @runtime-verified
  Scenario: A bought card or one of its songs is started on the player
    # cite: bridge.mjs play, stop, heard ; players.mjs command ; cards.mjs startOrder, songAt, learn ; test/app.test.mjs
    # Real player 2026-12-25, no card inserted: Mindful Piano song 3, ABBA Gold, and stop. The other ten cards: not tried.
    Given the player is on
    When Play is pressed
    Then the player starts it, and the app says so only after the player has reported it

  @runtime-verified
  Scenario: Any song on a card with its own codes can be started
    # cite: find.mjs findSong ; cards.mjs teach, learn ; bridge.mjs play ; learn.mjs ; test/app.test.mjs
    # Real player 2026-12-25: rolling from one ABBA Gold song to the next gave T36, T34, T32. ABBA codes are now all stored.
    # learn.mjs read all codes of Adventure, Dance, Calm, Magic, Draw Along and Bluey; Bluey song 7 then started from the app.
    # Let's Move waits after each chapter: turned to by hand on the player 2026-12-26, all 7 stored. The search started from the app's own Play button: not tried.
    Given a card whose songs are not numbered 01, 02, 03
    When Play is pressed on a song whose code is not known yet
    Then the app finds it by letting the player roll through the songs before it, and remembers every code

  @runtime-verified
  Scenario: The player bar in the title bar
    # cite: app/Yoto.swift NowPlaying ; bridge.mjs press, skip, play, heard, hold ; test/player.test.mjs
    # Real app and player 2026-12-25 20:42: Play, Pause, resume, Next, Stop pressed. Previous and dragging the slider: not tried.
    When something plays on the player
    Then every page shows the song, its card, the time and the controls at the top

  @fixture-verified
  Scenario: A press shows at once, also when the player was paused
    # cite: bridge.mjs play, press ; app/Yoto.swift PlayIcon ; test/player.test.mjs ; test/fake-player.mjs
    # Written after Esa's report at 22:33. Only tried on a pretend player with the real one's habits.
    Given the player is paused, playing or silent
    When a song picture, a double-clicked card song or "Play on Player" is pressed
    Then the bar shows that song within a moment, a whole card starts from its first song, and no other song shows in between

  @runtime-verified
  Scenario: Day and night settings of the player
    # cite: app/Yoto.swift PlayerView ; bridge.mjs settings ; api.mjs changeDevice ; test/app.test.mjs
    # Real account 2026-12-25: Green Button order changed with the app's buttons, read back, and put back. Times, volume and
    # brightness: tested on the pretend account. Whether the player's button follows: not seen.
    When a start time, volume, brightness or Green Button list is changed
    Then it is saved by itself, read back from Yoto, and everything else stays as it was

  @runtime-verified
  Scenario: Sounds and radio from the library
    # cite: cards.mjs myCards ; app/Yoto.swift CardLink, CardView
    # Real app and player 2026-12-25 23:09: Train Journey started. The others: not tried.
    When the app opens
    Then soundscapes, radio and podcasts in the family library have their own section and a Play button

  @fixture-verified
  Scenario: The app is opened while the internet is down
    Given Yoto.app opens before the Mac is online
    Then it says once that it cannot reach the player, and tries again every 10 seconds
    And when the internet is back it listens to the player and sends the folder again
    # watch.mjs start of the listener; test/player.test.mjs "opened without internet"

  @runtime-verified
  Scenario: A link to a whole YouTube playlist
    # cite: youtube.mjs listId, readList ; bridge.mjs addList, take, addSome ; sync.mjs orderLast ; test/playlist.test.mjs
    # Real YouTube lists through the real window 2026-12-26; uploads went to a pretend Yoto account. Not tried: 100 songs to the real Yoto.
    Given a link to a YouTube playlist is pasted or dropped
    Then every song is added in YouTube's order, three downloads at a time, with an update after every ten songs
    And private, live and over 60 minute videos are skipped, and the window says how many
    When the songs do not all fit on one card, or the link is to one song inside a playlist
    Then the app asks: add what fits, make new playlists, or just this song

  @fixture-verified
  Scenario: Nothing waits for ever
    # cite: api.mjs json, late ; audio.mjs LIMIT, run ; test/stuck.test.mjs. Both tests fail on the code before 2026-12-28.
    Given Yoto does not answer, or a song never finishes converting
    Then a lost answer is asked for once more, a silent one is given up after a minute, a song after 15 minutes, and the next song goes on

  @fixture-verified
  Scenario: The engine starts again by itself
    # cite: app/Yoto.swift Model.start terminationHandler ; ship/opens.sh. The window was not looked at. Carrying on with links: not tried after a crash.
    When the engine stops
    Then it starts again after two seconds and carries on with unfinished links; after a fourth stop within five minutes it asks

  @built
  Scenario: A crash while saving leaves the old file whole
    # cite: bridge.mjs store
    Then unfinished links, sources and Undo are written beside the old file first
