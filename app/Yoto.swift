// REPORT-CARD >> features/yoto-app.feature
// The Yoto window. All Yoto work is done by the engine (bridge.mjs), started here as a helper
// process: one JSON object per line in each direction.
import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct Song: Decodable, Identifiable { let url: String; var title: String; let seconds: Int; let icon, link: String?; var id: String { url } }
struct Playlist: Decodable, Identifiable { let id, title: String; let cover: String?; let linked: Bool; var songs: [Song]?; var fresh: Int? }
struct CardSong: Decodable { let title: String; let seconds: Int; let icon: String? }
struct Card: Decodable, Identifiable { let id, title: String; let author, cover, page, kind: String?; let songs: [CardSong]? }
struct Title: Decodable, Identifiable, Equatable { let id, title: String }
struct Mode: Decodable, Equatable {
    var time: String; var volume: Int; var brightness: Int?; var button: [Title]
    var asked: [String: Any] {
        var o: [String: Any] = ["time": time, "volume": volume, "button": button.map(\.id)]
        if let brightness { o["brightness"] = brightness }
        return o
    }
}
struct Player: Decodable, Identifiable, Equatable {
    let id, name, model, software: String
    let online, headphoneLimit: Bool
    var day, night: Mode
    var offAfter: Int
}
struct Playing { let card, status, track, title, icon: String?; let index, position, length: Int?; let at = Date(); var running: Bool { status == "playing" || status == "starting" } }
struct Message: Decodable {
    let type: String
    var url, step: String?
    var percent, index, position, seconds: Int?
    var text, file, state, name, id, title, cover, card, status, track, cardTitle, icon: String?
    var linked, one: Bool?
    var count, fits, fresh, lists: Int?
    var songs: [Song]?
    var links: [String]?
    var playlists: [Playlist]?
    var players: [Player]?
    var cards: [Card]?
}
struct Progress: Equatable { var step: String; var percent: Int? }
struct Drop: Identifiable {
    let id = UUID(); let file, list: String
    var state = "waiting", text = ""
    var title: String?, url: String?, progress: Progress?, from: String?
    var name: String { title ?? (file.hasPrefix("http") ? (file.contains("list=") ? "YouTube playlist" : "YouTube song") : ((file as NSString).lastPathComponent as NSString).deletingPathExtension) }
}
struct Ask: Identifiable { // a YouTube playlist that needs an answer first
    let id, list, title: String; let count, fits, fresh, lists, seconds: Int; let one: Bool
    var words: String {
        var w = one ? ["This song is part of a playlist with \(count) songs, \(time(seconds))."] : ["\(count) songs, \(time(seconds))."]
        if fresh < count { w.append("\(count - fresh) of them are already here.") }
        if fits < fresh { w.append(fits == 0 ? "There is no room left here." : "Only \(fits) more fit here.") ; w.append("A card holds 100 songs or 5 hours.") }
        return w.joined(separator: " ")
    }
}
struct Line: Identifiable { let id = UUID(); let at = Date(); let text: String; let bad: Bool }

// The app for others (ship/build.sh) carries everything inside and has no songs folder. The one built here uses the project folder.
let shipped = Bundle.main.object(forInfoDictionaryKey: "Shipped") as? Bool ?? false
let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "Yoto"

@MainActor @Observable final class Model {
    var playlists: [Playlist] = []
    var players: [Player] = []
    var playersSeen = 0
    var cards: [Card] = []
    var open: [String: Playlist] = [:]
    var playing: [String: Playing] = [:]
    var drops: [Drop] = []
    var asks: [Ask] = []
    var lines: [Line] = []
    var sending: [String: Progress] = [:] // older songs that need a new copy, by address
    var ticks: [String: String] = [:] // songs added while this window was open
    var choice: String?
    var needsLogin = false
    var loggingIn = false
    var ready = false
    var stopped = false
    var undoable: String? // the last change to a playlist
    var renaming: Playlist?
    var deleting: Playlist?
    @ObservationIgnored private var engine: Process?
    @ObservationIgnored private var stops: [Date] = [] // when the engine stopped by itself
    @ObservationIgnored private var input: FileHandle?
    @ObservationIgnored private var buffer = Data()
    @ObservationIgnored private var waiting: [String] = []

    func start() {
        signal(SIGPIPE, SIG_IGN) // writing to an engine that just stopped must not close the window
        guard engine == nil, let info = Bundle.main.infoDictionary else { return }
        let inside = Bundle.main.bundleURL.appending(path: "Contents")
        let helpers = inside.appending(path: "Helpers").path(percentEncoded: false)
        guard let home = shipped ? inside.appending(path: "Resources/engine").path(percentEncoded: false) : info["YotoProject"] as? String,
              let node = shipped ? helpers + "/node" : info["YotoNode"] as? String else { return }
        let p = Process(), toEngine = Pipe(), fromEngine = Pipe()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = [home + "/yoto.mjs", "app"]
        p.currentDirectoryURL = URL(fileURLWithPath: home)
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = (shipped ? helpers : "/opt/homebrew/bin:/usr/local/bin") + ":" + (env["PATH"] ?? "/usr/bin:/bin")
        if shipped {
            let data = URL.applicationSupportDirectory.appending(path: appName).path(percentEncoded: false)
            for (k, v) in ["YOTO_SHIPPED": "1", "YOTO_ROOT": data, "YOTO_AUTH_DIR": data + "/login",
                           "YOTO_CLIENT_ID": info["YotoClientID"] as? String ?? "", "YOTO_SCOPES": info["YotoScopes"] as? String ?? ""] where env[k] == nil { env[k] = v }
        }
        p.environment = env
        p.standardInput = toEngine; p.standardOutput = fromEngine; p.standardError = FileHandle.nullDevice
        fromEngine.fileHandleForReading.readabilityHandler = { h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; return }
            Task { @MainActor in self.receive(d) }
        }
        p.terminationHandler = { _ in Task { @MainActor in
            self.engine = nil; self.input = nil; self.ready = false; self.buffer = Data(); self.asks = []
            self.drops.removeAll { $0.file.hasPrefix("http") && ($0.state == "waiting" || $0.state == "working") } // the next start carries on with these
            self.failDrops("The engine stopped before this was finished.")
            self.stops = self.stops.filter { $0.timeIntervalSinceNow > -300 } + [Date()]
            if self.stops.count > 3 { self.stopped = true; return self.note("The engine keeps stopping. Press Start again.", bad: true) }
            self.note("The engine stopped. Starting it again.", bad: true)
            try? await Task.sleep(for: .seconds(2)); self.start()
        } }
        do {
            try p.run()
            engine = p; input = toEngine.fileHandleForWriting; stopped = false
            send(["do": "start"])
        } catch { stopped = true; note("Could not start: \(error.localizedDescription)", bad: true) }
    }
    func quit() { try? input?.close(); engine?.terminationHandler = nil; engine?.terminate() }

    private func send(_ o: [String: Any]) {
        guard let d = try? JSONSerialization.data(withJSONObject: o) else { return }
        try? input?.write(contentsOf: d + Data([10]))
    }
    private func note(_ text: String, bad: Bool = false) {
        lines.append(Line(text: text, bad: bad)); if lines.count > 200 { lines.removeFirst(lines.count - 200) }
    }
    private func failDrops(_ why: String) {
        for i in drops.indices where drops[i].state == "waiting" || drops[i].state == "working" { drops[i].state = "failed"; drops[i].text = why }
    }
    private func receive(_ d: Data) {
        buffer.append(d)
        while let nl = buffer.firstIndex(of: 10) {
            let line = buffer[buffer.startIndex..<nl]; buffer.removeSubrange(buffer.startIndex...nl)
            if let m = try? JSONDecoder().decode(Message.self, from: line) { handle(m) }
        }
    }
    private func handle(_ m: Message) {
        switch m.type {
        case "login": needsLogin = true
        case "ready":
            needsLogin = false; loggingIn = false; ready = true
            if choice == nil, UserDefaults.standard.string(forKey: "show") == "player" { choice = players.first?.id } // open Yoto.app --args -show player (or all-cards, or a card id)
            else if choice == nil, let s = UserDefaults.standard.string(forKey: "show") { choice = s }
            if choice == nil { choice = (playlists.first { $0.linked } ?? playlists.first)?.id }
            if let c = choice { show(c) }
            if !waiting.isEmpty { let w = waiting; waiting = []; add(w) }
        case "playlists": playlists = m.playlists ?? []
        case "players": players = m.players ?? []; playersSeen += 1
        case "cards": cards = m.cards ?? []
        case "playlist":
            if let id = m.id {
                sending = [:]
                for d in drops where d.list == id && (d.state == "there" || d.state == "already") {
                    if let u = d.url { ticks[u] = d.state == "there" ? "On Yoto" : "Was already here" }
                }
                drops.removeAll { $0.list == id && ($0.state == "there" || $0.state == "already") } // now a normal row
                open[id] = Playlist(id: id, title: m.title ?? "", cover: m.cover, linked: m.linked ?? false, songs: m.songs, fresh: m.fresh)
            }
        case "loaded": // the player has the new songs, or Done was pressed
            if let id = m.id { open[id]?.fresh = m.fresh; if m.fresh == 0 { for s in open[id]?.songs ?? [] { ticks[s.url] = nil } } }
        case "progress":
            let p = Progress(step: m.step ?? "", percent: m.percent)
            if let f = m.file, let i = drops.lastIndex(where: { $0.file == f }) { drops[i].progress = p } else if let u = m.url { sending[u] = p }
        case "playing": if let id = m.id { playing[id] = Playing(card: m.card, status: m.status, track: m.track, title: m.cardTitle, icon: m.icon, index: m.index, position: m.position, length: m.seconds) }
        case "file":
            if let i = drops.lastIndex(where: { $0.file == m.file }) { drops[i].state = m.state ?? ""; drops[i].text = m.text ?? ""; if let n = m.name { drops[i].title = n }; if let u = m.url { drops[i].url = u }; drops[i].progress = nil }
        case "undo": undoable = m.text
        case "deleted": if let id = m.id { open[id] = nil; playlists.removeAll { $0.id == id }; if choice == id { choice = (playlists.first { $0.linked } ?? playlists.first)?.id } }
        case "created": if let id = m.id { choice = id }
        case "ask": if let f = m.file, let l = m.id { asks.append(Ask(id: f, list: l, title: m.title ?? "", count: m.count ?? 0, fits: m.fits ?? 0, fresh: m.fresh ?? 0, lists: m.lists ?? 1, seconds: m.seconds ?? 0, one: m.one ?? false)) }
        case "list": // a playlist link gives way to its songs
            drops.removeAll { $0.file == m.file }
            let new = m.songs ?? []; drops.removeAll { d in new.contains { $0.url == d.file } }
            drops += new.map { Drop(file: $0.url, list: m.id ?? "", title: $0.title) }
        case "resume": drops += (m.links ?? []).map { Drop(file: $0, list: m.id ?? "", text: "Carrying on where it stopped") }
        case "log": note(m.text ?? "")
        case "error": loggingIn = false; note(m.text ?? "", bad: true)
        default: break
        }
    }
    func play(_ id: String, _ index: Int = 0, url: String? = nil) {
        var o: [String: Any] = ["do": "play", "id": id, "index": index]
        if let url { o["url"] = url }
        send(o)
    }
    func playOrPause() {
        if let p = now { press(p.running ? "pause" : "resume") }
        else if let c = cards.first(where: { $0.id == choice }) ?? (choice == "all-cards" ? bought.first : nil) { play(c.id) }
        else if let l = playlists.first(where: { $0.id == choice }) ?? playlists.first { play(l.id) }
    }
    func row(_ id: String, _ at: Int) -> Playing? { now.flatMap { $0.card == id && $0.index == at ? $0 : nil } }
    func seek(_ p: Playing, to: Double) { if let c = p.card, let i = p.index { send(["do": "play", "id": c, "index": i, "seconds": Int(to)]) } }
    func press(_ what: String) { send(["do": what]) }
    func gotIt(_ id: String) { send(["do": "loaded", "id": id]) }
    func skip(_ by: Int) { send(["do": "skip", "by": by]) }
    var now: Playing? { players.lazy.filter(\.online).compactMap { self.playing[$0.id] }.first { $0.card != nil } }
    func stopPlayer() { send(["do": "stop"]) }
    var playerOn: Bool { players.contains { $0.online } }
    func login() { loggingIn = true; send(["do": "login"]) }
    func refresh() { guard ready else { return }; send(["do": "refresh"]); if let c = choice { show(c) } }
    func show(_ id: String) { if playlists.contains(where: { $0.id == id }) { send(["do": "playlist", "id": id]) } }
    func save(_ p: Player, was: Player) { // only what changed
        var o: [String: Any] = ["do": "settings", "id": p.id]
        if p.day != was.day { o["day"] = p.day.asked }
        if p.night != was.night { o["night"] = p.night.asked }
        if p.offAfter != was.offAfter { o["offAfter"] = p.offAfter }
        if o.count > 2 { note("Saving player settings"); send(o) }
    }
    var bought: [Card] { cards.filter { $0.kind != "sound" } }
    var sounds: [Card] { cards.filter { $0.kind == "sound" } }
    func cover(_ id: String) -> URL? { (playlists.first { $0.id == id }?.cover ?? cards.first { $0.id == id }?.cover).flatMap(URL.init(string:)) }
    func move(_ id: String, from: IndexSet, to: Int) {
        guard var p = open[id], var s = p.songs else { return }
        s.move(fromOffsets: from, toOffset: to)
        p.songs = s; open[id] = p
        note("New order: sending in a moment")
        send(["do": "order", "id": id, "urls": s.map(\.url)])
    }
    func rename(_ id: String, _ url: String, to title: String) {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, var p = open[id], var s = p.songs, s.contains(where: { $0.url == url && $0.title != t }) else { return }
        for i in s.indices where s[i].url == url { s[i].title = t }
        p.songs = s; open[id] = p
        note("New name: sending in a moment")
        send(["do": "rename", "id": id, "url": url, "title": t])
    }
    func remove(_ id: String, _ s: Song) {
        guard ready, let i = open[id]?.songs?.firstIndex(where: { $0.url == s.url }) else { return }
        open[id]?.songs?.remove(at: i)
        note("Removing \(s.title)"); send(["do": "remove", "id": id, "url": s.url])
    }
    func undo() { guard ready, let u = undoable else { return }; note("Undoing: \(u)"); send(["do": "undo"]) }
    func rename(_ p: Playlist, to title: String) {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard ready, !t.isEmpty, t != p.title else { return }
        note("Renaming \(p.title)"); send(["do": "title", "id": p.id, "title": t])
    }
    func delete(_ p: Playlist) { note("Deleting \(p.title)"); send(["do": "delete", "id": p.id]) }
    func create(_ title: String) {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard ready, !t.isEmpty else { return }
        note("Creating \(t)"); send(["do": "create", "title": t])
    }
    // Songs carried between playlists: "yotosong|from|address". The first playlist keeps its copy.
    func carry(_ s: Song, from: String) -> String { "yotosong|\(from)|\(s.url)" }
    func dropped(_ items: [String], on to: String) -> Bool {
        var any = false
        for p in items.map({ $0.split(separator: "|", maxSplits: 2).map(String.init) }) where p.count == 3 && p[0] == "yotosong" && p[1] != to {
            copy(p[2], from: p[1], to: to); any = true
        }
        return any
    }
    func copy(_ url: String, from: String, to: String) {
        guard ready, let s = open[from]?.songs?.first(where: { $0.url == url }), let target = playlists.first(where: { $0.id == to }) else { return }
        // Into the folder playlist a YouTube song comes fresh from YouTube, which sounds better than Yoto's copy.
        if target.linked, let l = s.link { add([l], to: to); return }
        drops.removeAll { $0.file == url }
        drops.append(Drop(file: url, list: to, title: s.title, from: from))
        note("Adding \(s.title) to \(target.title)")
        send(["do": "copy", "from": from, "to": to, "url": url])
    }
    func answer(_ a: Ask, _ how: String) { asks.removeAll { $0.id == a.id }; send(["do": "take", "file": a.id, "how": how]) }
    func retry(_ d: Drop) { if let f = d.from { copy(d.file, from: f, to: d.list) } else { add([d.file], to: d.list) } }
    func add(_ files: [String], to: String? = nil) {
        guard !files.isEmpty else { return }
        guard ready else { waiting += files; return }
        let target = playlists.first { $0.id == to ?? choice } ?? playlists.first { $0.linked }
        guard let target else { note("Choose a playlist first.", bad: true); return }
        if to == nil { choice = target.id }
        drops.removeAll { files.contains($0.file) }
        drops += files.map { Drop(file: $0, list: target.id) }
        let links = files.filter { $0.hasPrefix("http") }, paths = files.filter { !$0.hasPrefix("http") }
        if !paths.isEmpty { send(["do": "add", "id": target.id, "files": paths]) }
        if !links.isEmpty { send(["do": "links", "id": target.id, "links": links]) }
    }
}

struct Pixel: View { // 16x16 song pictures: keep the pixels sharp
    let url: String?; let size: CGFloat
    var body: some View {
        AsyncImage(url: url.flatMap(URL.init(string:))) { $0.resizable().interpolation(.none).scaledToFit() }
            placeholder: { Image(systemName: "music.note").foregroundStyle(.secondary) }
            .padding(size * 0.1).frame(width: size, height: size).background(.black, in: .rect(cornerRadius: size * 0.18))
    }
}

struct ProgressLabel: View { // step, bar and percentage
    let progress: Progress
    var body: some View {
        HStack(spacing: 10) {
            Text(progress.step).foregroundStyle(.secondary)
            if let p = progress.percent {
                ProgressView(value: Double(min(p, 100)), total: 100).frame(width: 130)
                Text("\(p)%").monospacedDigit().frame(width: 44, alignment: .trailing)
            } else { ProgressView().controlSize(.small) }
        }
    }
}

extension View {
    // Every row: same height, same margins, one full-width line. The system's own lines start at whatever text they find.
    func songRow() -> some View {
        frame(height: 58).frame(maxWidth: .infinity).contentShape(.rect)
            .overlay(alignment: .bottom) { Divider() }
            .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12)).listRowSeparator(.hidden)
    }
}

struct Row: Identifiable { let id: String; let at: Int; let song: Song } // the id stays with the song when it moves
func rows(_ songs: [Song]) -> [Row] {
    var seen: [String: Int] = [:]
    return songs.enumerated().map { i, s in seen[s.url, default: 0] += 1; return Row(id: "\(s.url) \(seen[s.url]!)", at: i, song: s) }
}

struct DropRow: View { // a song on its way, shown where it will land: at the end of the list
    @Environment(Model.self) var model
    let drop: Drop
    var body: some View {
        HStack(spacing: 14) {
            Color.clear.frame(width: 24, height: 1)
            Image(systemName: drop.state == "failed" ? "exclamationmark.triangle.fill" : "arrow.down.circle")
                .font(.title2).foregroundStyle(drop.state == "failed" ? .red : .yellow)
                .frame(width: 44, height: 44).background(.black, in: .rect(cornerRadius: 8))
            Text(drop.name).lineLimit(1).truncationMode(.middle).foregroundStyle(.secondary)
            Spacer()
            if drop.state == "failed" {
                Text(drop.text).foregroundStyle(.red).lineLimit(2).textSelection(.enabled)
                Button("Try Again") { model.retry(drop) }
                Button("Dismiss", systemImage: "xmark") { model.drops.removeAll { $0.id == drop.id } }.labelStyle(.iconOnly).buttonStyle(.borderless)
            } else { ProgressLabel(progress: drop.progress ?? Progress(step: drop.text.isEmpty ? "Waiting for its turn" : drop.text, percent: nil)) }
        }.songRow()
    }
}

struct PlaylistView: View {
    @Environment(Model.self) var model
    let id: String
    @State private var over = false
    @State private var link = ""
    @State private var renaming: Row?
    @State private var newName = ""
    @FocusState private var typing: Bool
    var drops: [Drop] { model.drops.filter { $0.list == id } }
    var list: Playlist? { model.open[id] ?? model.playlists.first { $0.id == id } }
    @ViewBuilder func songMenu(_ row: Row) -> some View {
        let i = row.at, s = row.song
        Button("Rename…") { newName = s.title; renaming = row }
        Divider()
        Button("Move to Top") { model.move(id, from: [i], to: 0) }.disabled(i == 0)
        Button("Move Up") { model.move(id, from: [i], to: i - 1) }.disabled(i == 0)
        Button("Move Down") { model.move(id, from: [i], to: i + 2) }.disabled(i + 1 >= (list?.songs?.count ?? 0))
        Menu("Add to Playlist") {
            ForEach(model.playlists.filter { $0.id != id }) { p in Button(p.title) { model.copy(s.url, from: id, to: p.id) } }
        }
        Divider()
        Button("Remove from Playlist", role: .destructive) { model.remove(id, s) }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 18) {
                AsyncImage(url: list?.cover.flatMap(URL.init(string:))) { $0.resizable().scaledToFit() }
                    placeholder: { RoundedRectangle(cornerRadius: 10).fill(.quaternary) }
                    .frame(width: 88, height: 140).clipShape(.rect(cornerRadius: 10))
                VStack(alignment: .leading, spacing: 6) {
                    Text(list?.title ?? "").font(.largeTitle.bold())
                    if let s = list?.songs {
                        Text("\(s.count) \(s.count == 1 ? "song" : "songs"), \(time(s.reduce(0) { $0 + $1.seconds }))").foregroundStyle(.secondary)
                    }
                    Text(list?.linked == true ? "Linked to your songs folder. Add or delete songs there and this playlist follows."
                                              : "Songs you drop here are added to the end.").foregroundStyle(.secondary)
                    HStack {
                        Button("Play on Player", systemImage: "play.fill") { model.play(id) }.disabled(!model.playerOn || list?.songs?.isEmpty != false)
                        if let p = model.playlists.first(where: { $0.id == id }) {
                            Menu { PlaylistMenu(list: p) } label: { Image(systemName: "ellipsis") }.menuIndicator(.hidden).fixedSize().accessibilityLabel("More for \(p.title)")
                        }
                        if !model.playerOn { Text("The player is off").foregroundStyle(.secondary) }
                    }.padding(.top, 4)
                }
            }.padding(.horizontal, 28).padding(.vertical, 20)
            if let n = list?.fresh, n > 0 { // the player fetches a changed playlist when its card goes in
                HStack(spacing: 14) {
                    Image(systemName: "rectangle.portrait.and.arrow.right").rotationEffect(.degrees(90)).font(.title2).foregroundStyle(.yellow)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Put the \(list?.title ?? "") card in to get \(n == 1 ? "the new song" : "the \(n) new songs")").font(.headline)
                        Text("The player must be on Wi-Fi. If the card is already in, take it out and put it back.").foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                    Button("Done") { model.gotIt(id) }.help("Hide this. It also goes away when the player is heard playing a new song.")
                }.padding(14).background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 10)).padding(.horizontal, 28).padding(.bottom, 14)
            }
            ScrollViewReader { scroller in
            List {
                ForEach(rows(list?.songs ?? [])) { row in
                    let i = row.at, s = row.song
                    HStack(spacing: 14) {
                        Text("\(i + 1)").monospacedDigit().foregroundStyle(.secondary).frame(width: 24, alignment: .trailing)
                        PlayIcon(id: id, at: i, title: s.title, icon: s.icon, url: s.url)
                        Text(s.title).lineLimit(1).truncationMode(.tail).help(s.title).foregroundStyle(model.row(id, i) == nil ? Color.primary : .accentColor)
                        Spacer(minLength: 0)
                        if let p = model.sending[s.url] { ProgressLabel(progress: p) }
                        else if let t = model.ticks[s.url] { Label(t, systemImage: "checkmark.circle.fill").foregroundStyle(.green) }
                        Group {
                            if let l = s.link.flatMap(URL.init(string:)) {
                                Link(destination: l) { HStack(spacing: 5) { Image(systemName: "play.rectangle.fill"); Text("YouTube") }.font(.callout) }.help(l.absoluteString)
                            }
                        }.frame(width: 84, alignment: .leading)
                        Text(time(s.seconds)).monospacedDigit().foregroundStyle(.secondary).frame(width: 52, alignment: .trailing)
                        Menu { songMenu(row) } label: { Image(systemName: "ellipsis") }.menuStyle(.borderlessButton).menuIndicator(.hidden).frame(width: 20)
                            .foregroundStyle(.secondary).accessibilityLabel("More for \(s.title)")
                        Image(systemName: "line.3.horizontal").foregroundStyle(.tertiary).accessibilityHidden(true)
                    }.songRow()
                    .itemProvider { NSItemProvider(object: model.carry(s, from: id) as NSString) } // works together with onMove
                    .contextMenu { songMenu(row) }
                }.onMove { model.move(id, from: $0, to: $1) }
                ForEach(drops) { DropRow(drop: $0).id($0.id) }
            }.scrollContentBackground(.hidden)
            .overlay { if list?.songs?.isEmpty == true && drops.isEmpty {
                ContentUnavailableView("No songs yet", systemImage: "music.note", description: Text("Paste a YouTube link below, or drag songs here."))
            } }
            .alert("Rename song", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }), presenting: renaming) { row in
                TextField("Name", text: $newName)
                Button("Rename") { model.rename(id, row.song.url, to: newName) }
                Button("Cancel", role: .cancel) {}
            }
            .onChange(of: drops.count) { old, new in if new > old, let d = drops.last { withAnimation { scroller.scrollTo(d.id, anchor: .bottom) } } }
            }
            HStack {
                TextField("Paste a YouTube link: one song or a whole playlist", text: $link).textFieldStyle(.roundedBorder).focused($typing).onSubmit(send)
                Button("Add", action: send).disabled(link.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }.controlSize(.large).padding(.horizontal, 28).padding(.top, 10)
            Label("Or drag songs into this window: MP3, FLAC, M4A, WAV and more", systemImage: "square.and.arrow.down")
                .foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(12)
        }
        .overlay { if over {
            RoundedRectangle(cornerRadius: 16).strokeBorder(.yellow, style: .init(lineWidth: 4, dash: [12, 8]))
                .background(.black.opacity(0.55)).overlay { Text("Drop to add to \(list?.title ?? "")").font(.title.bold()) }.padding(8)
        } }
        .dropDestination(for: URL.self) { urls, _ in
            let items = urls.map { $0.isFileURL ? $0.path(percentEncoded: false) : $0.absoluteString }
            model.add(items); return !items.isEmpty
        } isTargeted: { over = $0 }
        .onAppear { typing = true }
        .alert(model.asks.first?.title ?? "", isPresented: Binding(get: { !model.asks.isEmpty }, set: { _ in }), presenting: model.asks.first) { a in
            let to = model.playlists.first { $0.id == a.list }?.title ?? "this playlist"
            if a.fits > 0 { Button(a.fits == 1 ? "Add 1 Song to \(to)" : "Add \(a.fits) Songs to \(to)") { model.answer(a, "add") } }
            Button(a.lists == 1 ? "Make a New Playlist" : "Make \(a.lists) New Playlists") { model.answer(a, "new") }
            if a.one { Button("Add Just This Song") { model.answer(a, "one") } }
            Button("Cancel", role: .cancel) { model.answer(a, "cancel") }
        } message: { a in Text(a.words) }
        // A pasted link starts by itself; a typed one waits for Return.
        .onChange(of: link) { old, new in if new.count > old.count + 10, new.contains("youtu") { send() } }
    }
    func send() {
        let links = link.split(whereSeparator: \.isWhitespace).map(String.init)
        link = ""
        model.add(links.map { $0.hasPrefix("http") ? $0 : "https://" + $0 })
    }
}
func time(_ s: Int) -> String { s >= 3600 ? "\(s / 3600) h \(s % 3600 / 60) min" : String(format: "%d:%02d", s / 60, s % 60) }

struct PlayerView: View { // changes save themselves a moment after the last one
    @Environment(Model.self) var model
    let player: Player
    @State private var draft: Player
    @State private var saving: Task<Void, Never>?
    init(player: Player) { self.player = player; _draft = State(initialValue: player) }
    var body: some View {
        Form {
            Section {
                mode($draft.day)
            } header: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(player.name).font(.largeTitle.bold()).foregroundStyle(.primary)
                    Text("\(player.model) · \(player.online ? "Online" : "Offline")").font(.body).foregroundStyle(.secondary)
                    Label("Day", systemImage: "sun.max.fill").font(.title3.bold()).foregroundStyle(.primary).padding(.top, 18)
                }.padding(.bottom, 4)
            }
            Section { button($draft.day.button) } header: { Text("Green Button by day") } footer: { hint }
            Section { mode($draft.night) } header: { Label("Night", systemImage: "moon.fill").font(.title3.bold()).foregroundStyle(.primary).padding(.top, 10) }
            Section { button($draft.night.button) } header: { Text("Green Button by night") } footer: { hint }
            Section {
                Picker("Turns itself off after", selection: $draft.offAfter) {
                    ForEach(Array(Set([0, 900, 1800, 3600, 7200, player.offAfter])).sorted(), id: \.self) { Text($0 == 0 ? "Never" : "\($0 / 60) minutes").tag($0) }
                }
                LabeledContent("Headphone volume limit", value: player.headphoneLimit ? "On" : "Off")
                LabeledContent("Player software", value: player.software)
            } header: { Text("Player") } footer: {
                Text("Battery level and finished downloads are only shown in the Yoto app.").font(.callout).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .formStyle(.grouped)
        .onChange(of: draft) { _, now in
            saving?.cancel(); saving = nil
            guard now != player else { return }
            saving = Task { try? await Task.sleep(for: .seconds(1)); if !Task.isCancelled { saving = nil; model.save(now, was: player) } }
        }
        .onChange(of: model.playersSeen) { if saving == nil { draft = player } }
        .onDisappear { if saving != nil { saving?.cancel(); model.save(draft, was: player) } }
    }
    var hint: some View {
        Text("One press plays the first title. Turn the button to choose another. Up to 20.").font(.callout).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
    }
    @ViewBuilder func mode(_ m: Binding<Mode>) -> some View {
        DatePicker("Starts at", selection: Binding(get: { clock(m.wrappedValue.time) }, set: { m.wrappedValue.time = clock($0) }), displayedComponents: .hourAndMinute)
            .environment(\.locale, Locale(identifier: "en_GB"))
        slider("Maximum volume", Binding(get: { Double(m.wrappedValue.volume) }, set: { m.wrappedValue.volume = Int($0.rounded()) }), 16, "\(m.wrappedValue.volume) of 16")
        if let b = m.wrappedValue.brightness {
            slider("Screen brightness", Binding(get: { Double(b) }, set: { m.wrappedValue.brightness = Int(($0 / 5).rounded()) * 5 }), 100, "\(b)%")
        }
    }
    func slider(_ name: String, _ v: Binding<Double>, _ most: Double, _ text: String) -> some View {
        LabeledContent(name) { HStack(spacing: 12) {
            Slider(value: v, in: 0...most).labelsHidden().frame(width: 220).accessibilityLabel(name)
            Text(text).monospacedDigit().foregroundStyle(.secondary).frame(width: 60, alignment: .trailing)
        } }
    }
    @ViewBuilder func button(_ list: Binding<[Title]>) -> some View {
        let now = list.wrappedValue
        ForEach(Array(now.enumerated()), id: \.element.id) { i, t in
            HStack(spacing: 12) {
                Text("\(i + 1)").monospacedDigit().foregroundStyle(.secondary).frame(width: 18, alignment: .trailing)
                AsyncImage(url: model.cover(t.id)) { $0.resizable().scaledToFill() } placeholder: { Rectangle().fill(.quaternary) }
                    .frame(width: 24, height: 38).clipShape(.rect(cornerRadius: 4))
                Text(t.title).lineLimit(1)
                Spacer()
                Button("Move \(t.title) up", systemImage: "arrow.up") { list.wrappedValue.swapAt(i, i - 1) }.disabled(i == 0).help("Move up")
                Button("Move \(t.title) down", systemImage: "arrow.down") { list.wrappedValue.swapAt(i, i + 1) }.disabled(i == now.count - 1).help("Move down")
                Button("Remove \(t.title)", systemImage: "minus.circle") { list.wrappedValue.remove(at: i) }.help("Remove")
            }.labelStyle(.iconOnly).buttonStyle(.borderless)
        }
        Menu {
            let free = { (id: String) in !now.contains { $0.id == id } }
            Section("Playlists") { ForEach(model.playlists.filter { free($0.id) }) { p in Button(p.title) { list.wrappedValue.append(Title(id: p.id, title: p.title)) } } }
            Section("Sounds & Radio") { ForEach(model.sounds.filter { free($0.id) }) { c in Button(c.title) { list.wrappedValue.append(Title(id: c.id, title: c.title)) } } }
            Section("My Cards") { ForEach(model.bought.filter { free($0.id) }) { c in Button(c.title) { list.wrappedValue.append(Title(id: c.id, title: c.title)) } } }
        } label: { Label("Add a Title", systemImage: "plus") }.menuStyle(.borderlessButton).fixedSize().disabled(now.count >= 20)
    }
    func clock(_ t: String) -> Date { let p = t.split(separator: ":").compactMap { Int($0) }; return Calendar.current.date(bySettingHour: p.first ?? 0, minute: p.last ?? 0, second: 0, of: Date()) ?? Date() }
    func clock(_ d: Date) -> String { let c = Calendar.current.dateComponents([.hour, .minute], from: d); return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0) }
}

struct PlayIcon: View { // a song picture that is also its play button
    @Environment(Model.self) var model
    let id: String; let at: Int; let title: String; let icon: String?
    var url: String? = nil
    @State private var over = false
    var body: some View {
        let p = model.row(id, at), running = p?.running == true
        Button { p == nil ? model.play(id, at, url: url) : model.playOrPause() } label: {
            Pixel(url: icon, size: 44).overlay {
                if (over && model.playerOn) || p != nil {
                    ZStack { Color.black.opacity(0.55)
                        if p?.status == "starting" { ProgressView().controlSize(.small) }
                        else { Image(systemName: running ? (over ? "pause.fill" : "speaker.wave.2.fill") : "play.fill").font(.title3).foregroundStyle(.white) }
                    }.clipShape(.rect(cornerRadius: 8))
                }
            }.contentShape(.rect)
        }.buttonStyle(.plain).disabled(!model.playerOn).onHover { over = $0 }
            .help(running ? "Pause" : "Play on the player").accessibilityLabel("\(running ? "Pause" : "Play") \(title)")
    }
}

struct CardSongRow: View {
    @Environment(Model.self) var model
    let card: Card; let at: Int; let song: CardSong
    var body: some View {
        HStack(spacing: 14) {
            Text("\(at + 1)").monospacedDigit().foregroundStyle(.secondary).frame(width: 24, alignment: .trailing)
            PlayIcon(id: card.id, at: at, title: song.title, icon: song.icon)
            Text(song.title).lineLimit(1).truncationMode(.tail).help(song.title).foregroundStyle(model.row(card.id, at) == nil ? Color.primary : .accentColor)
            Spacer(minLength: 0)
            Text(time(song.seconds)).monospacedDigit().foregroundStyle(.secondary).frame(width: 52, alignment: .trailing)
        }.songRow().contentShape(.rect).onTapGesture(count: 2) { if model.playerOn { model.play(card.id, at) } }
    }
}

struct CardView: View { // one bought card
    @Environment(Model.self) var model
    let card: Card
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 18) {
                AsyncImage(url: card.cover.flatMap(URL.init(string:))) { $0.resizable().scaledToFit() }
                    placeholder: { RoundedRectangle(cornerRadius: 10).fill(.quaternary) }
                    .frame(width: 88, height: 140).clipShape(.rect(cornerRadius: 10))
                VStack(alignment: .leading, spacing: 6) {
                    Text(card.title).font(.largeTitle.bold()).lineLimit(2)
                    Text([card.author, card.songs.map { "\($0.count) tracks, \(time($0.reduce(0) { $0 + $1.seconds }))" }].compactMap { $0 }.joined(separator: " · ")).foregroundStyle(.secondary)
                    HStack {
                        Button("Play on Player", systemImage: "play.fill") { model.play(card.id) }.disabled(!model.playerOn)
                        if !model.playerOn { Text("The player is off").foregroundStyle(.secondary) }
                    }.padding(.top, 4)
                }
            }.padding(.horizontal, 28).padding(.vertical, 20)
            List { ForEach(Array((card.songs ?? []).enumerated()), id: \.offset) { i, s in CardSongRow(card: card, at: i, song: s) } }
                .scrollContentBackground(.hidden)
                .overlay { if card.songs == nil {
                    if card.kind == "sound" { ContentUnavailableView("Plays as one title", systemImage: "waveform", description: Text("Yoto does not share what is inside. To hear it at bedtime without a card, add it to the Green Button on the player's page.")) }
                    else { ContentUnavailableView("No track list", systemImage: "music.note.list", description: Text("Yoto's shop has no matching page for this card.")) }
                } }
        }
    }
}

struct AllCardSongs: View { // every song on every bought card
    @Environment(Model.self) var model
    @State private var find = ""
    var body: some View {
        let all = model.bought.map { c in (c, Array((c.songs ?? []).enumerated()).filter {
            find.isEmpty || $0.element.title.localizedStandardContains(find) || c.title.localizedStandardContains(find) }) }.filter { !$0.1.isEmpty }
        let count = all.reduce(0) { $0 + $1.1.count }, seconds = all.reduce(0) { $0 + $1.1.reduce(0) { $0 + $1.element.seconds } }
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                Text("All Card Songs").font(.largeTitle.bold())
                Text("\(count) tracks on \(all.count) cards, \(time(seconds))").foregroundStyle(.secondary)
                TextField("Find a song or card", text: $find).textFieldStyle(.roundedBorder).controlSize(.large).padding(.top, 6)
            }.padding(.horizontal, 28).padding(.vertical, 20)
            List {
                ForEach(all, id: \.0.id) { c, songs in
                    HStack { Text(c.title).font(.title3.bold()); Spacer(); Text("\(songs.count)").foregroundStyle(.secondary) }.songRow()
                    ForEach(songs, id: \.offset) { i, s in CardSongRow(card: c, at: i, song: s) }
                }
            }.scrollContentBackground(.hidden)
        }
    }
}

struct Seconds: TimelineSchedule { // once a second, in step with the player's last report, and only while there is something to count
    let since: Date, on: Bool
    func entries(from start: Date, mode: TimelineScheduleMode) -> [Date] {
        let gone = max(0, Int(start.timeIntervalSince(since)))
        return [start] + (on && gone < 12 ? (gone + 1...12).map { since.addingTimeInterval(Double($0) + 0.01) } : [])
    }
}

struct Still<Content: View>: NSViewRepresentable { // what moves in here never makes macOS lay out the title bar again
    @ViewBuilder let content: Content
    func makeNSView(context: Context) -> NSHostingView<Content> { let v = NSHostingView(rootView: content); v.sizingOptions = []; return v }
    func updateNSView(_ v: NSHostingView<Content>, context: Context) { v.rootView = content }
    func sizeThatFits(_ size: ProposedViewSize, nsView: NSHostingView<Content>, context: Context) -> CGSize? { size.replacingUnspecifiedDimensions(by: CGSize(width: 200, height: 14)) }
}

struct SongPlace: View { // the time and the slider
    @Environment(Model.self) var model
    let p: Playing; let visible: Bool
    @State private var drag: Double?
    func place(_ now: Date) -> Double { // the player reports every 5 seconds; count on in between
        let run = p.status == "playing" ? min(max(0, now.timeIntervalSince(p.at)), 12) : 0
        return max(0, min(Double(p.position ?? 0) + run, Double(p.length ?? 0)))
    }
    var body: some View {
        TimelineView(Seconds(since: p.at, on: visible && p.status == "playing")) { t in
            let at = drag ?? place(t.date), length = Double(max(p.length ?? 0, 1))
            HStack(spacing: 8) {
                Group {
                    if p.status == "starting" { ProgressView().controlSize(.mini).accessibilityLabel("Starting") } else { Text(time(Int(at))) }
                }.frame(width: 40, alignment: .trailing)
                Slider(value: Binding(get: { min(at, length) }, set: { drag = $0 }), in: 0...length) { editing in
                    if !editing, let d = drag { model.seek(p, to: d); drag = nil }
                }.controlSize(.mini).disabled(p.index == nil).accessibilityLabel("Place in the song")
                Text(p.length.map { time($0) } ?? "").frame(width: 40, alignment: .leading)
            }.font(.caption).monospacedDigit().foregroundStyle(.secondary)
        }
    }
}

struct NowPlaying: View { // in the title bar, on every page
    @Environment(Model.self) var model
    let width: CGFloat
    @State private var visible = true
    var body: some View {
        let p = model.now, playing = p?.running == true
        HStack(spacing: 14) {
            HStack(spacing: 12) {
                Button("Previous", systemImage: "backward.fill") { model.skip(-1) }.disabled(p?.index == nil)
                Button(playing ? "Pause" : "Play", systemImage: playing ? "pause.fill" : "play.fill") { model.playOrPause() }
                    .font(.title2).frame(width: 26).disabled(!model.playerOn)
                Button("Next", systemImage: "forward.fill") { model.skip(1) }.disabled(p?.index == nil)
                Button("Stop", systemImage: "stop.fill") { model.stopPlayer() }.disabled(p == nil)
            }.labelStyle(.iconOnly).buttonStyle(.borderless)
            HStack(spacing: 10) {
                if let p {
                    Pixel(url: p.icon, size: 30)
                    VStack(spacing: 1) {
                        HStack(spacing: 5) {
                            Text(p.track ?? "Playing").fontWeight(.semibold).layoutPriority(1)
                            if let t = p.title, t != p.track { Text(t).foregroundStyle(.secondary) }
                        }.lineLimit(1).truncationMode(.tail)
                        Still { SongPlace(p: p, visible: visible).environment(model) }.frame(height: 14)
                    }
                } else { Text(model.playerOn ? "Nothing playing" : model.ready ? "The player is off" : "").foregroundStyle(.secondary).frame(maxWidth: .infinity) }
            }.padding(.horizontal, 8).frame(width: width, height: 38).background(.black.opacity(0.25), in: .rect(cornerRadius: 8))
        }.onReceive(NotificationCenter.default.publisher(for: NSApplication.didChangeOcclusionStateNotification)) { _ in visible = NSApp.occlusionState.contains(.visible) }
    }
}

struct CardLink: View { // in the sidebar
    @Environment(Model.self) var model
    let card: Card; let symbol: String
    var body: some View {
        HStack { Label(card.title, systemImage: symbol).lineLimit(1).help(card.title); Spacer(minLength: 0)
            if model.now?.card == card.id { Image(systemName: "speaker.wave.2.fill").foregroundStyle(.secondary).accessibilityLabel("On the player") } }
    }
}

struct PlaylistMenu: View { // for a whole playlist; the questions are asked by the window
    @Environment(Model.self) var model
    let list: Playlist
    var body: some View {
        Button("Rename Playlist…") { model.renaming = list }
        Button("Delete Playlist…", role: .destructive) { model.deleting = list }.disabled(list.linked)
    }
}

struct PlaylistRow: View { // in the sidebar; songs can be dropped on it
    @Environment(Model.self) var model
    let list: Playlist
    @State private var over = false
    var body: some View {
        Label(list.title, systemImage: list.linked ? "folder.fill" : "music.note.list")
            .frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
            .background(over ? Color.yellow.opacity(0.35) : .clear, in: .rect(cornerRadius: 6))
            .dropDestination(for: String.self) { items, _ in model.dropped(items, on: list.id) } isTargeted: { over = $0 }
            .contextMenu { PlaylistMenu(list: list) }
    }
}

struct Root: View {
    @Environment(Model.self) var model
    @State private var creating = false
    @State private var newName = ""
    @State private var newTitle = ""
    @State private var wide: CGFloat = 700 // the part right of the sidebar
    var body: some View {
        @Bindable var model = model
        NavigationSplitView {
            List(selection: $model.choice) {
                Section("Players") { ForEach(model.players) { p in
                    HStack { Label(p.name, systemImage: "hifispeaker.fill"); Spacer()
                        Circle().fill(p.online ? .green : .gray).frame(width: 8, height: 8).accessibilityLabel(p.online ? "Online" : "Offline") }
                        .tag(p.id)
                } }
                Section("Playlists") { ForEach(model.playlists) { PlaylistRow(list: $0).tag($0.id) } }
                if !model.sounds.isEmpty { Section("Sounds & Radio") { ForEach(model.sounds) { c in CardLink(card: c, symbol: "waveform").tag(c.id) } } }
                if !model.bought.isEmpty { Section("My Cards") {
                    Label("All Card Songs", systemImage: "square.stack.fill").tag("all-cards")
                    ForEach(model.bought) { c in CardLink(card: c, symbol: "rectangle.portrait.fill").tag(c.id) }
                } }
            }
            .safeAreaInset(edge: .bottom, alignment: .leading, spacing: 0) {
                Button { newName = ""; creating = true } label: { Label("New Playlist", systemImage: "plus") }
                    .buttonStyle(.borderless).disabled(!model.ready).padding(.horizontal, 16).padding(.vertical, 10)
            }
            .alert("New playlist", isPresented: $creating) {
                TextField("Name", text: $newName)
                Button("Create") { model.create(newName) }
                Button("Cancel", role: .cancel) {}
            }
            .navigationSplitViewColumnWidth(min: 200, ideal: 250)
        } detail: {
            VStack(spacing: 0) {
                Group {
                    if model.needsLogin { login }
                    else if let p = model.players.first(where: { $0.id == model.choice }) { PlayerView(player: p).id(p.id) }
                    else if model.choice == "all-cards" { AllCardSongs() }
                    else if let c = model.cards.first(where: { $0.id == model.choice }) { CardView(card: c).id(c.id) }
                    else if let c = model.choice { PlaylistView(id: c) }
                    else if model.ready { first }
                    else if !model.stopped { ProgressView("Connecting to Yoto") }
                    else { ContentUnavailableView("Not running", systemImage: "exclamationmark.triangle") }
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
                Divider()
                HStack {
                    if let l = model.lines.last {
                        Text(l.at, style: .time).foregroundStyle(.secondary)
                        Text(l.text).foregroundStyle(l.bad ? .red : .primary).lineLimit(2).textSelection(.enabled)
                    } else { Text(model.ready ? "Connected" : model.needsLogin ? "Not connected" : "Starting").foregroundStyle(.secondary) }
                    Spacer()
                    if model.stopped { Button("Start again") { model.start() } }
                }.font(.callout).padding(.horizontal, 16).padding(.vertical, 9)
            }.onGeometryChange(for: CGFloat.self) { $0.size.width } action: { wide = $0 }
        }
        .toolbar(removing: .title)
        .toolbar {
            ToolbarItem(placement: .principal) { NowPlaying(width: min(max(wide - 310, 240), 560)) }
            ToolbarItem(placement: .primaryAction) {
                Button("Undo", systemImage: "arrow.uturn.backward") { model.undo() }.disabled(model.undoable == nil).help(model.undoable.map { "Undo: \($0)" } ?? "Nothing to undo")
            }
            ToolbarItem(placement: .primaryAction) { Button("Refresh", systemImage: "arrow.clockwise") { model.refresh() } }
        }
        .onChange(of: model.choice) { _, c in if let c { model.show(c) } }
        .onChange(of: model.renaming?.id) { if let r = model.renaming { newTitle = r.title } }
        .alert("Rename playlist", isPresented: Binding(get: { model.renaming != nil }, set: { if !$0 { model.renaming = nil } }), presenting: model.renaming) { p in
            TextField("Name", text: $newTitle)
            Button("Rename") { model.rename(p, to: newTitle) }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Delete \(model.deleting?.title ?? "")?", isPresented: Binding(get: { model.deleting != nil }, set: { if !$0 { model.deleting = nil } }), presenting: model.deleting) { p in
            Button("Delete Playlist", role: .destructive) { model.delete(p) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text("This cannot be undone. A card linked to this playlist stops playing it.") }
        .frame(minWidth: 760, minHeight: 560)
    }
    var first: some View { // an account without playlists
        ContentUnavailableView {
            Label("Make your first playlist", systemImage: "music.note.list")
        } description: { Text("Name it, then drag songs in. To play it from a card, link the playlist to a blank Make Your Own card in the Yoto app on your phone.") } actions: {
            Button("New Playlist") { newName = ""; creating = true }
        }
    }
    var login: some View {
        ContentUnavailableView {
            Label("Connect to Yoto", systemImage: "person.crop.circle.badge.checkmark")
        } description: {
            Text("A Yoto page opens in your browser. Sign in with your Yoto account and press Accept.")
            if shipped { Text("Yoto may warn that this app is not verified. \(appName) is made by an independent developer, not by Yoto.") }
        } actions: {
            Button(model.loggingIn ? "Waiting for the browser" : "Connect") { model.login() }.disabled(model.loggingIn)
        }
    }
}

@MainActor final class Delegate: NSObject, NSApplicationDelegate {
    static let model = Model()
    func applicationDidFinishLaunching(_ n: Notification) { NSApp.appearance = NSAppearance(named: .darkAqua); Self.model.start() }
    func application(_ a: NSApplication, open urls: [URL]) { Self.model.add(urls.map { $0.isFileURL ? $0.path(percentEncoded: false) : $0.absoluteString }) } // dropped on the Dock icon
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ n: Notification) { Self.model.quit() }
}

@main struct YotoApp: App {
    @NSApplicationDelegateAdaptor(Delegate.self) var delegate
    var body: some Scene {
        Window(appName, id: "main") { Root().environment(Delegate.model).preferredColorScheme(.dark) }
            .defaultSize(width: 960, height: 720)
            .windowToolbarStyle(.unified(showsTitle: false))
            .handlesExternalEvents(matching: [])
            .commands { CommandGroup(replacing: .undoRedo) { // while typing, Command-Z belongs to the text
                Button("Undo") {
                    if let t = NSApp.keyWindow?.firstResponder as? NSTextView { t.undoManager?.undo() } else { Delegate.model.undo() }
                }.keyboardShortcut("z")
            } }
    }
}
