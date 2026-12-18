// Reading aloud by the phone itself: whole chapters, a verse at a time, with
// the screen off, on the lock screen and in Control Centre, and from the
// buttons of headphones, a car or a watch.
//
// Only what iOS has of its own is used: AVSpeechSynthesizer for the voice,
// the audio session (playback, spoken audio) to go on in the background,
// MPNowPlayingInfoCenter for what is shown and MPRemoteCommandCenter for the
// buttons. No library. The app declares background audio (Info.ios.plist).
//
// The page hands over a window of chapters (the one before, the one being
// read, and the next few when reading goes on), keyed by their place in the
// canon. iOS holds the page still while the app is in the background, so next
// and previous move within the window by themselves. Whatever happens is told
// to the page on the channel given to `read`: verse, chapter, state, error.
//
// The page's own speechSynthesis still lists the voices and tries them out;
// a voice's voiceURI there is its identifier here.
import AVFoundation
import MediaPlayer
import Tauri
import UIKit
import WebKit

struct VerseArg: Decodable {
    let n: Int
    let text: String
    let title: String
}

struct ChapterArg: Decodable {
    let book: Int
    let chapter: Int
    let album: String
    let artist: String
    let intro: String
    let verses: [VerseArg]
    let art: String
}

class ReadArgs: Decodable {
    let chapters: [ChapterArg]
    let book: Int
    let chapter: Int
    let at: Int
    let voice: String?
    let lang: String?
    let rate: Double
    let end: String
    let stopAt: Double
    let stopAtChapterEnd: Bool
    let onEvent: Channel
}

struct QueueArgs: Decodable {
    let chapters: [ChapterArg]
}

struct ControlArgs: Decodable {
    let action: String
    let at: Int?
}

struct TuneArgs: Decodable {
    let rate: Double?
    let end: String?
    let stopAt: Double?
    let stopAtChapterEnd: Bool?
}

private final class Chapter {
    let book: Int
    let chapter: Int
    let album: String
    let artist: String
    let intro: String
    let verses: [VerseArg]
    var art: UIImage?
    /// Where each verse starts, in letters, and the chapter's length.
    let starts: [Int]
    let letters: Int

    init(_ c: ChapterArg, art: UIImage?) {
        book = c.book
        chapter = c.chapter
        album = c.album
        artist = c.artist
        intro = c.intro
        verses = c.verses
        self.art = art
        var total = 0
        var list: [Int] = []
        for v in c.verses {
            list.append(total)
            total += v.text.count
        }
        starts = list
        letters = total
    }
}

class SpeechPlugin: Plugin, AVSpeechSynthesizerDelegate {
    private lazy var synth: AVSpeechSynthesizer = {
        let s = AVSpeechSynthesizer()
        s.delegate = self
        return s
    }()

    private var chapters: [Int: Chapter] = [:]
    private var channel: Channel?
    private var key = 0
    private var at = 0
    private var introFirst = false
    private var state = "stopped"
    private var voice: String?
    private var lang: String?
    private var rate = 1.0
    private var end = "stop"
    private var stopAt = 0.0
    private var stopAtChapterEnd = false

    /// The utterance being spoken; what any other reports is not news.
    private var speaking: AVSpeechUtterance?
    private var speakingIntro = false

    /// Letters a second, as this voice has been reading: a first guess, then measured.
    private var pace = 14.0
    private var verseBegan = Date()
    private var pausedByInterruption = false
    private var sleepTimer: Timer?
    private var commandsReady = false
    private var watching: [NSObjectProtocol] = []

    private func keyOf(_ book: Int, _ chapter: Int) -> Int { book * 1000 + chapter }

    // MARK: - what the page asks

    @objc public func read(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(ReadArgs.self)
        DispatchQueue.main.async {
            self.stopQuietly()
            self.channel = args.onEvent
            self.chapters = [:]
            self.take(args.chapters)
            guard let first = self.chapters[self.keyOf(args.book, args.chapter)] else {
                invoke.reject("read: the chapter to read was not handed over")
                return
            }
            self.key = self.keyOf(first.book, first.chapter)
            self.at = max(0, min(args.at, first.verses.count - 1))
            self.introFirst = false
            self.voice = args.voice
            self.lang = args.lang
            self.rate = args.rate
            self.end = args.end
            self.stopAt = args.stopAt
            self.stopAtChapterEnd = args.stopAtChapterEnd
            do {
                try self.start()
            } catch {
                invoke.reject("read: the audio session could not start (\(error.localizedDescription))")
                return
            }
            self.tell(["type": "chapter", "book": first.book, "chapter": first.chapter])
            self.speakHere()
            invoke.resolve()
        }
    }

    @objc public func queue(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(QueueArgs.self)
        DispatchQueue.main.async {
            self.take(args.chapters)
            invoke.resolve()
        }
    }

    @objc public func control(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(ControlArgs.self)
        DispatchQueue.main.async {
            switch args.action {
            case "pause": self.pause()
            case "resume": self.resume()
            case "stop": self.stop("user")
            case "next": self.move(1)
            case "previous": self.move(-1)
            case "verse": self.verse(args.at ?? 0)
            default:
                invoke.reject("control: no action \(args.action)")
                return
            }
            invoke.resolve()
        }
    }

    @objc public func tune(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(TuneArgs.self)
        DispatchQueue.main.async {
            if let end = args.end { self.end = end }
            if let stopAtChapterEnd = args.stopAtChapterEnd { self.stopAtChapterEnd = stopAtChapterEnd }
            if let stopAt = args.stopAt {
                self.stopAt = stopAt
                self.scheduleSleep()
            }
            if let rate = args.rate, rate != self.rate {
                self.pace *= rate / self.rate
                self.rate = rate
                if self.state == "playing" { self.speakHere() }
            }
            invoke.resolve()
        }
    }

    // MARK: - the chapters held

    private func take(_ list: [ChapterArg]) {
        for c in list {
            let art = c.art.isEmpty ? nil : Data(base64Encoded: c.art).flatMap { UIImage(data: $0) }
            let k = keyOf(c.book, c.chapter)
            if let had = chapters[k], c.verses.isEmpty {
                if let art = art { had.art = art }
                continue
            }
            chapters[k] = Chapter(c, art: art ?? chapters[k]?.art)
        }
        if state != "stopped" { show() }
    }

    private func higherKey(_ k: Int) -> Int? { chapters.keys.filter { $0 > k }.min() }
    private func lowerKey(_ k: Int) -> Int? { chapters.keys.filter { $0 < k }.max() }

    /// The chapters well behind the reading are let go.
    private func prune() {
        guard let before = lowerKey(key) else { return }
        for k in chapters.keys where k < before { chapters.removeValue(forKey: k) }
    }

    // MARK: - reading

    private func speakHere() {
        guard let chapter = chapters[key] else { return stop("window") }
        if stopAt > 0 && Date().timeIntervalSince1970 * 1000 >= stopAt { return stop("sleep") }
        setState("playing")
        let text: String
        quiet()
        if introFirst && !chapter.intro.isEmpty {
            text = chapter.intro
            speakingIntro = true
        } else {
            introFirst = false
            speakingIntro = false
            if chapter.verses.isEmpty { return chapterEnded() }
            text = chapter.verses[at].text
            verseBegan = Date()
            tell(["type": "verse", "book": chapter.book, "chapter": chapter.chapter, "at": at])
        }
        let utterance = AVSpeechUtterance(string: text)
        if let id = voice, !id.isEmpty, let chosen = AVSpeechSynthesisVoice(identifier: id) {
            utterance.voice = chosen
        } else if let lang = lang, !lang.isEmpty {
            utterance.voice = AVSpeechSynthesisVoice(language: lang)
        }
        utterance.rate = engineRate(rate)
        speaking = utterance
        show()
        synth.speak(utterance)
    }

    /// The page's rate (1 is the voice's own) as AVSpeechUtterance's, as Safari maps it.
    private func engineRate(_ r: Double) -> Float {
        let normal = Double(AVSpeechUtteranceDefaultSpeechRate)
        let fastest = Double(AVSpeechUtteranceMaximumSpeechRate)
        let value = r <= 1 ? normal * r : normal + (r - 1) * (fastest - normal) / 3
        return Float(max(Double(AVSpeechUtteranceMinimumSpeechRate), min(fastest, value)))
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { self.finished(utterance) }
    }

    private func finished(_ utterance: AVSpeechUtterance) {
        guard utterance === speaking, state == "playing" else { return }
        speaking = nil
        if speakingIntro {
            introFirst = false
            speakHere()
            return
        }
        guard let chapter = chapters[key] else { return stop("window") }
        // How fast this voice reads, for the bar.
        let seconds = Date().timeIntervalSince(verseBegan)
        let letters = at < chapter.verses.count ? chapter.verses[at].text.count : 0
        if seconds > 0.3 && letters > 8 { pace = max(4, min(40, pace * 0.6 + (Double(letters) / seconds) * 0.4)) }
        at += 1
        if at >= chapter.verses.count { chapterEnded() } else { speakHere() }
    }

    private func chapterEnded() {
        if stopAtChapterEnd { return stop("sleep") }
        switch end {
        case "stop":
            stop("ended")
        case "again":
            at = 0
            introFirst = false
            speakHere()
        default:
            guard let next = higherKey(key) else { return stop("window") }
            enter(next)
            speakHere()
        }
    }

    private func enter(_ next: Int) {
        key = next
        at = 0
        introFirst = true
        prune()
        if let c = chapters[key] { tell(["type": "chapter", "book": c.book, "chapter": c.chapter]) }
    }

    private func quiet() {
        speaking = nil
        if synth.isSpeaking || synth.isPaused { synth.stopSpeaking(at: .immediate) }
    }

    private func pause() {
        guard state == "playing" else { return }
        // iOS can stop mid-sentence and carry on from the same word.
        synth.pauseSpeaking(at: .word)
        setState("paused")
        show()
    }

    private func resume() {
        guard state == "paused" else { return }
        if synth.isPaused && speaking != nil {
            try? AVAudioSession.sharedInstance().setActive(true)
            synth.continueSpeaking()
            setState("playing")
            show()
        } else {
            speakHere()
        }
    }

    private func verse(_ index: Int) {
        guard state != "stopped", let chapter = chapters[key] else { return }
        at = max(0, min(index, chapter.verses.count - 1))
        introFirst = false
        speakHere()
    }

    /// Next: the chapter after. Previous: this chapter's start, or the one before once at its start.
    private func move(_ by: Int) {
        guard state != "stopped" else { return }
        if by > 0 {
            if let next = higherKey(key) { enter(next) }
        } else if at >= 2 {
            at = 0
            introFirst = false
        } else if let before = lowerKey(key) {
            enter(before)
        } else {
            at = 0
        }
        speakHere()
    }

    private func fail(_ why: String) {
        tell(["type": "error", "message": why])
        stop("error")
    }

    private func stop(_ why: String) {
        guard state != "stopped" else { return }
        quiet()
        setState("stopped", why)
        finish()
    }

    /// Stopped for a new reading: nothing told.
    private func stopQuietly() {
        guard state != "stopped" else { return }
        quiet()
        state = "stopped"
        finish()
    }

    private func setState(_ now: String, _ why: String? = nil) {
        if now == state && why == nil { return }
        state = now
        var event: JsonObject = ["type": "state", "state": now]
        if let why = why { event["why"] = why }
        tell(event)
    }

    private func tell(_ event: JsonObject) {
        channel?.send(event)
    }

    // MARK: - the system's player

    private func start() throws {
        let audio = AVAudioSession.sharedInstance()
        try audio.setCategory(.playback, mode: .spokenAudio, options: [])
        try audio.setActive(true)
        synth.usesApplicationAudioSession = true
        if !commandsReady {
            commandsReady = true
            let commands = MPRemoteCommandCenter.shared()
            commands.playCommand.addTarget { [weak self] _ in self?.resume(); return .success }
            commands.pauseCommand.addTarget { [weak self] _ in self?.pause(); return .success }
            commands.togglePlayPauseCommand.addTarget { [weak self] _ in
                guard let self = self else { return .commandFailed }
                if self.state == "playing" { self.pause() } else { self.resume() }
                return .success
            }
            commands.stopCommand.addTarget { [weak self] _ in self?.stop("user"); return .success }
            commands.nextTrackCommand.addTarget { [weak self] _ in self?.move(1); return .success }
            commands.previousTrackCommand.addTarget { [weak self] _ in self?.move(-1); return .success }
            commands.changePlaybackPositionCommand.addTarget { [weak self] event in
                guard let self = self, let seek = event as? MPChangePlaybackPositionCommandEvent, let c = self.chapters[self.key] else { return .commandFailed }
                let letter = seek.positionTime * self.pace
                var i = 0
                while i + 1 < c.starts.count && Double(c.starts[i + 1]) <= letter { i += 1 }
                self.verse(i)
                return .success
            }
            // Seconds back and on mean nothing to a voice reading verses; next and previous show instead.
            commands.skipForwardCommand.isEnabled = false
            commands.skipBackwardCommand.isEnabled = false
            commands.seekForwardCommand.isEnabled = false
            commands.seekBackwardCommand.isEnabled = false
        }
        if watching.isEmpty {
            let center = NotificationCenter.default
            // A call or an alarm: pause, and carry on after when iOS says so.
            watching.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
                guard let self = self, let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                      let kind = AVAudioSession.InterruptionType(rawValue: raw) else { return }
                if kind == .began {
                    if self.state == "playing" { self.pausedByInterruption = true; self.pause() }
                } else if self.pausedByInterruption {
                    self.pausedByInterruption = false
                    let options = (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt).map { AVAudioSession.InterruptionOptions(rawValue: $0) }
                    if options?.contains(.shouldResume) == true { self.resume() }
                }
            })
            // Headphones pulled out: stop talking to the room.
            watching.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
                guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                      AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
                self?.pause()
            })
        }
        setCommandsEnabled(true)
        scheduleSleep()
    }

    private func setCommandsEnabled(_ on: Bool) {
        let commands = MPRemoteCommandCenter.shared()
        for command in [commands.playCommand, commands.pauseCommand, commands.togglePlayPauseCommand, commands.stopCommand,
                        commands.nextTrackCommand, commands.previousTrackCommand, commands.changePlaybackPositionCommand] {
            command.isEnabled = on
        }
    }

    private func scheduleSleep() {
        sleepTimer?.invalidate()
        sleepTimer = nil
        guard stopAt > 0 else { return }
        let wait = max(0, stopAt / 1000 - Date().timeIntervalSince1970) + 0.5
        sleepTimer = Timer.scheduledTimer(withTimeInterval: wait, repeats: false) { [weak self] _ in
            guard let self = self, self.state != "stopped" else { return }
            self.stop("sleep")
        }
    }

    private func finish() {
        sleepTimer?.invalidate()
        sleepTimer = nil
        pausedByInterruption = false
        setCommandsEnabled(false)
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// The lock screen and Control Centre: what is read, the chapter's art, the bar.
    private func show() {
        guard let c = chapters[key] else { return }
        let title = at < c.verses.count ? c.verses[at].title : c.album
        let duration = max(1, Double(c.letters) / pace)
        let position = min(duration, Double(at < c.starts.count ? c.starts[at] : c.letters) / pace)
        let playing = state == "playing"
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: c.artist,
            MPMediaItemPropertyAlbumTitle: c.album,
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
        ]
        if let art = c.art {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: art.size) { _ in art }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }
}

@_cdecl("init_plugin_lai_speech")
public func initPlugin() -> Plugin {
    return SpeechPlugin()
}
