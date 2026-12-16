import CryptoKit
import Foundation

/// Each browser's connection to the app (check-ins), Reset All Data and Erase Everything,
/// through `SettingsBridge` files. Adding a browser here gives it every one of these.
enum SettingsBrowser: String, CaseIterable {
    case safari, chrome

    var name: String { self == .safari ? "Safari" : "Chrome" }
    var bundleID: String { self == .safari ? "com.apple.Safari" : "com.google.Chrome" }

    var bridge: SettingsBridge {
        switch self {
        case .chrome:
            return SettingsBridge.local("Chrome")
        case .safari:
            // The Safari extension is sandboxed, so its handler writes inside its container.
            let id = (Bundle.main.bundleIdentifier ?? "com.screenfry.ScreenFry") + ".Extension"
            return SettingsBridge(directory: FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent("Library/Containers/\(id)/Data/Library/Application Support/ScreenFry/Bridge/Safari", isDirectory: true))
        }
    }
}

enum SettingsTransfer {

    /// The browser's last check-in: proof ScreenFry runs there, its version, and whether a
    /// settings password is on.
    static func checkIn(_ browser: SettingsBrowser) -> (at: Date, version: String, passwordProtected: Bool)? {
        guard let record = SettingsBridge.read(browser.bridge.checkInURL),
              let at = (record["at"] as? String).flatMap({ ISO8601DateFormatter().date(from: $0) })
        else { return nil }
        return (at, record["version"] as? String ?? "", record["passwordProtected"] as? Bool ?? false)
    }

    /// ScreenFry's extension id in the browser, as it last reported it (Chrome checks in with
    /// it from 0.7.3).
    static func extensionId(_ browser: SettingsBrowser) -> String? {
        let id = SettingsBridge.read(browser.bridge.checkInURL)?["extensionId"] as? String
        return id?.isEmpty == false ? id : nil
    }

    /// Asks the browser's copy of ScreenFry to restore its defaults at its next check-in.
    static func queueReset(_ browser: SettingsBrowser) throws {
        let bridge = browser.bridge
        try FileManager.default.createDirectory(at: bridge.directory, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: bridge.resetResultURL)
        let request: [String: Any] = ["id": UUID().uuidString, "requestedAt": ISO8601DateFormatter().string(from: Date())]
        guard SettingsBridge.write(request, to: bridge.resetURL) else { throw CocoaError(.fileWriteUnknown) }
    }

    static func pendingReset(_ browser: SettingsBrowser) -> Bool {
        FileManager.default.fileExists(atPath: browser.bridge.resetURL.path)
    }

    static func lastResetResult(_ browser: SettingsBrowser) -> (ok: Bool, error: String?, at: Date?)? {
        guard let result = SettingsBridge.read(browser.bridge.resetResultURL) else { return nil }
        let at = (result["at"] as? String).flatMap { ISO8601DateFormatter().date(from: $0) }
        return (result["ok"] as? Bool ?? false, result["error"] as? String, at)
    }

    /// The id of the browser's ScreenFry storage, from its last check-in (1.0.6 on).
    static func storageId(_ browser: SettingsBrowser) -> String? {
        let id = SettingsBridge.read(browser.bridge.checkInURL)?["storageId"] as? String
        return id?.isEmpty == false ? id : nil
    }

    /// The browser's live setup as a share code, from its last check-in.
    static func setupCode(_ browser: SettingsBrowser) -> String? {
        let code = SettingsBridge.read(browser.bridge.checkInURL)?["setupCode"] as? String
        return code?.isEmpty == false ? code : nil
    }

    /// Sends a loadout (a share code) or a preset (its id) to the browser's copy of ScreenFry,
    /// applied at its next check-in.
    static func queueSetup(_ browser: SettingsBrowser, code: String? = nil, preset: String? = nil, name: String) throws {
        let bridge = browser.bridge
        try FileManager.default.createDirectory(at: bridge.directory, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: bridge.setupResultURL)
        var request: [String: Any] = [
            "id": UUID().uuidString, "name": name,
            "requestedAt": ISO8601DateFormatter().string(from: Date()),
        ]
        request["code"] = code
        request["preset"] = preset
        guard SettingsBridge.write(request, to: bridge.setupURL) else { throw CocoaError(.fileWriteUnknown) }
    }

    static func pendingSetup(_ browser: SettingsBrowser) -> String? {
        SettingsBridge.read(browser.bridge.setupURL)?["name"] as? String
    }

    static func lastSetupResult(_ browser: SettingsBrowser) -> (ok: Bool, waiting: Bool, error: String?, at: Date?)? {
        guard let result = SettingsBridge.read(browser.bridge.setupResultURL) else { return nil }
        let at = (result["at"] as? String).flatMap { ISO8601DateFormatter().date(from: $0) }
        return (result["ok"] as? Bool ?? false, result["waiting"] as? Bool ?? false, result["error"] as? String, at)
    }

    /// Asks the browser's copy of ScreenFry to erase everything it keeps (and, in Chrome, to
    /// remove itself) at its next check-in.
    static func requestErase(_ browser: SettingsBrowser) {
        let bridge = browser.bridge
        try? FileManager.default.createDirectory(at: bridge.directory, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: bridge.eraseSentURL)
        SettingsBridge.write(["requestedAt": ISO8601DateFormatter().string(from: Date())], to: bridge.eraseURL)
    }

    /// How recently a copy must have checked in for Erase Everything to wait for it. Copies
    /// check in about once a minute while the browser runs.
    static let activeCopyWindow: TimeInterval = 10 * 60

    /// Whether every copy of ScreenFry in the browser has been handed the erase request: each
    /// copy that checked in within `activeCopyWindow` before the request, or since. Chrome can
    /// run two (the unpacked one and the Web Store one), sharing this bridge.
    static func eraseSent(_ browser: SettingsBrowser) -> Bool { eraseSent(in: browser.bridge) }

    static func eraseSent(in bridge: SettingsBridge) -> Bool {
        guard let sent = SettingsBridge.read(bridge.eraseSentURL) else { return false }
        let sentTo = Set(sent["extensionIds"] as? [String] ?? [])
        let requested = (SettingsBridge.read(bridge.eraseURL)?["requestedAt"] as? String)
            .flatMap { ISO8601DateFormatter().date(from: $0) } ?? Date()
        return copies(in: bridge, since: requested.addingTimeInterval(-activeCopyWindow)).isSubset(of: sentTo)
    }

    /// The copies of ScreenFry (by extension id) that checked in through `bridge` after `date`.
    static func copies(in bridge: SettingsBridge, since date: Date) -> Set<String> {
        let copies = SettingsBridge.read(bridge.copiesURL) as? [String: String] ?? [:]
        return Set(copies.filter { _, at in ISO8601DateFormatter().date(from: at).map { $0 > date } ?? false }.keys)
    }
}

/// What the app knows about ScreenFry in Chrome, worked out from its last check-in. A check-in
/// only says what was true then: the copy that sent it may since have been turned off or removed.
enum ChromeState: Equatable {
    /// Up to date, or the Web Store's copy at whatever version the store has (Chrome updates
    /// that one by itself, and the store can be behind this app).
    case connected(version: String, fromStore: Bool)
    /// The ScreenFry folder's copy, which hasn't loaded this app's version yet.
    case updating
    /// Chrome is open, but ScreenFry there has gone quiet.
    case silent
    /// The folder's copy and the Web Store's are both running.
    case twoCopies

    /// How long Chrome can be open (and the Mac awake) without a check-in before ScreenFry
    /// counts as not running there. Check-ins come about once a minute.
    static let patience: TimeInterval = 5 * 60

    /// - Parameters:
    ///   - quietSince: when Chrome could last have been expected to start checking in (it was
    ///     opened, or the Mac woke), or nil while Chrome isn't running.
    ///   - copies: how many copies of ScreenFry checked in within the last few minutes.
    static func of(
        checkIn: (at: Date, version: String), fromStore: Bool, copies: Int,
        appVersion: String, quietSince: Date?, now: Date = Date()
    ) -> ChromeState {
        if let quietSince, now.timeIntervalSince(max(checkIn.at, quietSince)) > patience { return .silent }
        if copies > 1 { return .twoCopies }
        let version = checkIn.version.isEmpty ? appVersion : checkIn.version
        return fromStore || version == appVersion ? .connected(version: version, fromStore: fromStore) : .updating
    }
}

/// Chrome reaches the app through native messaging: it launches this binary with the
/// extension's origin as an argument, sends one length-prefixed JSON message on stdin and
/// reads one reply from stdout.
enum ChromeNativeHost {
    static let name = "com.screenfry.host"

    static func isLaunchedByChrome(_ arguments: [String]) -> Bool {
        arguments.dropFirst().contains { $0.hasPrefix("chrome-extension://") }
    }

    static func run() {
        // Chrome can close the pipe at any moment (for instance when ScreenFry reloads during
        // a check-in). Writing to a closed pipe must end this helper quietly: no SIGPIPE, and
        // the throwing FileHandle calls, since the older ones raise an exception that crashes
        // the process and shows a crash report.
        signal(SIGPIPE, SIG_IGN)
        let input = FileHandle.standardInput
        func read(_ count: Int) -> Data? {
            var data = Data()
            while data.count < count {
                guard let chunk = try? input.read(upToCount: count - data.count), !chunk.isEmpty else { return nil }
                data.append(chunk)
            }
            return data
        }
        guard let header = read(4) else { return }
        let length = header.withUnsafeBytes { Int(UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self))) }
        guard length > 0, length < 8 * 1024 * 1024, let body = read(length),
              let message = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
        else { return }
        let reply = SettingsBrowser.chrome.bridge.handle(message)
        guard let out = try? JSONSerialization.data(withJSONObject: reply) else { return }
        var size = UInt32(out.count).littleEndian
        var framed = Data(bytes: &size, count: 4)
        framed.append(out)
        try? FileHandle.standardOutput.write(contentsOf: framed)
    }

    /// Chrome's native messaging manifest for the current user.
    static var manifestURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Google/Chrome/NativeMessagingHosts/\(name).json")
    }

    /// Chrome names an unpacked extension after its folder path: the first 128 bits of the
    /// path's SHA-256, written with the letters a–p. ScreenFry's folder never moves.
    static func unpackedExtensionID(path: String) -> String {
        let letters = Array("abcdefghijklmnop")
        return SHA256.hash(data: Data(path.utf8)).prefix(16)
            .map { "\(letters[Int($0 >> 4)])\(letters[Int($0 & 0xF)])" }
            .joined()
    }

    /// ScreenFry's Chrome Web Store extension (an Unlisted item for now). Its ID is fixed by
    /// the store, so it's the same on every Mac.
    static let storeExtensionID = "epoooaclakcopjgkplhmbffbgcjhmdfe"

    /// The extensions allowed to talk to this app: the ScreenFry folder's unpacked copy and
    /// the Chrome Web Store copy (nothing else).
    static var allowedOrigins: [String] {
        [unpackedExtensionID(path: ChromeInstaller.folder.path), storeExtensionID]
            .map { "chrome-extension://\($0)/" }
    }

    /// Lets ScreenFry's own Chrome extensions talk to this app.
    static func register() throws {
        guard let executable = Bundle.main.executablePath else { return }
        let manifest: [String: Any] = [
            "name": name,
            "description": "ScreenFry check-ins, reset and erase",
            "path": executable,
            "type": "stdio",
            "allowed_origins": allowedOrigins,
        ]
        try FileManager.default.createDirectory(at: manifestURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let existing = SettingsBridge.read(manifestURL),
           NSDictionary(dictionary: existing).isEqual(to: manifest) { return }
        guard SettingsBridge.write(manifest, to: manifestURL) else { throw CocoaError(.fileWriteUnknown) }
    }
}
