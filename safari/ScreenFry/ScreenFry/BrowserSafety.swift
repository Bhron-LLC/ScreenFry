import AppKit

/// Safari runs one copy of an extension per identifier, picked by macOS from every app on the
/// Mac that carries it. A development build, an old copy in the Trash or one on an installer
/// disk carries ScreenFry's extension too, and when macOS picks that copy, Safari treats
/// ScreenFry as a different extension: it turns it off and starts it with empty storage.
/// The installed app keeps Safari on its own copy (Samir's ScreenFry kept switching off).
enum SafariExtensionGuard {
    private static let lsregister = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
    private static let extensionName = "ScreenFry Extension.appex"

    static var extensionID: String { (Bundle.main.bundleIdentifier ?? "com.screenfry.ScreenFry") + ".Extension" }

    private static var ownExtension: URL? {
        Bundle.main.builtInPlugInsURL?.appendingPathComponent(extensionName).standardizedFileURL
    }

    /// Only the installed app guards Safari: never a test copy, a build, a copy elsewhere or a
    /// sandboxed edition (which can't run these tools).
    static var applies: Bool {
        Bundle.main.bundlePath.hasPrefix("/Applications/")
            && ProcessInfo.processInfo.environment["APP_SANDBOX_CONTAINER_ID"] == nil
            && !(Bundle.main.bundleIdentifier ?? "").hasSuffix(".uitest")
            && ownExtension.map { FileManager.default.fileExists(atPath: $0.path) } == true
    }

    /// Where the copies macOS offers Safari live (normally just this app's).
    static func registeredPaths() -> [String] {
        let output = run("/usr/bin/pluginkit", ["-m", "-A", "-vvv", "-i", extensionID])
        return output.split(separator: "\n").compactMap { line in
            let text = line.trimmingCharacters(in: .whitespaces)
            guard text.hasPrefix("Path = ") else { return nil }
            return URL(fileURLWithPath: String(text.dropFirst(7))).standardizedFileURL.path
        }
    }

    /// Unregisters every other copy of ScreenFry (its files stay where they are) and makes sure
    /// this app's extension is the one registered. Returns true when Safari had been offered
    /// another copy, so ScreenFry may have been turned off there. Runs tools: call it off the
    /// main thread.
    @discardableResult
    static func claim() -> Bool {
        guard applies, let own = ownExtension?.path else { return false }
        let ownApp = Bundle.main.bundleURL.standardizedFileURL.path
        let registered = registeredPaths()
        let taken = registered.contains { $0 != own }
        var others = Set<String>()
        if let id = Bundle.main.bundleIdentifier {
            for url in NSWorkspace.shared.urlsForApplications(withBundleIdentifier: id) {
                others.insert(url.standardizedFileURL.path)
            }
        }
        for path in registered where path != own {
            if let range = path.range(of: ".app/Contents/PlugIns/") {
                others.insert(String(path[..<range.lowerBound]) + ".app")
            } else {
                run("/usr/bin/pluginkit", ["-r", path])
            }
        }
        others.remove(ownApp)
        for app in others {
            run("/usr/bin/pluginkit", ["-r", app + "/Contents/PlugIns/" + extensionName])
            run(lsregister, ["-u", app])
        }
        if taken || !registered.contains(own) {
            run(lsregister, ["-f", ownApp])
            run("/usr/bin/pluginkit", ["-a", own])
        }
        return taken
    }

    @discardableResult
    private static func run(_ tool: String, _ arguments: [String]) -> String {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: tool)
        process.arguments = arguments
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return "" }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return String(data: data, encoding: .utf8) ?? ""
    }
}

/// Keeps each browser's last setup, so one whose ScreenFry storage was wiped (Safari starting
/// the extension fresh, or ScreenFry removed and added again) can get it back. Each browser's
/// ScreenFry reports an id for its storage with every check-in; restoring defaults inside
/// ScreenFry keeps it, so it never asks to undo that. Several Chrome profiles share one check-in
/// file with an id each, so a new id counts as a wipe only when the storage before it never
/// checks in again for 10 minutes; ids seen before are never new again.
enum SetupKeeper {
    private static let storagesKey = "setupStorages"
    private static let candidatesKey = "setupWipeCandidates"
    private static let wipedKey = "wipedSetups"
    static var wait: TimeInterval = 600

    struct Lost {
        let code: String
        let at: Date
    }

    private typealias Table = [String: [String: Any]]

    /// Notes the browser's current storage and setup, and whether a storage seems to have been
    /// replaced by an empty one.
    static func observe(_ browser: SettingsBrowser) {
        guard let id = SettingsTransfer.storageId(browser), !id.isEmpty,
              let code = SettingsTransfer.setupCode(browser) else { return }
        let d = UserDefaults.standard
        let key = browser.rawValue
        let now = Date()
        var all = d.dictionary(forKey: storagesKey) as? [String: Table] ?? [:]
        var storages = all[key] ?? [:]
        var candidates = d.dictionary(forKey: candidatesKey) as? Table ?? [:]

        if storages[id] == nil, let latest = storages.max(by: { seen($0.value) < seen($1.value) }),
           let latestCode = latest.value["code"] as? String {
            candidates[key] = ["oldId": latest.key, "code": latestCode, "at": seen(latest.value), "since": now]
        }
        if let candidate = candidates[key], let oldId = candidate["oldId"] as? String {
            if id == oldId {
                // The earlier storage still checks in: another profile, not a wipe.
                candidates[key] = nil
            } else if let since = candidate["since"] as? Date, now.timeIntervalSince(since) >= wait {
                candidates[key] = nil
                if let oldCode = candidate["code"] as? String, oldCode != code {
                    var wiped = d.dictionary(forKey: wipedKey) as? Table ?? [:]
                    wiped[key] = ["code": oldCode, "at": candidate["at"] as? Date ?? since, "oldId": oldId]
                    d.set(wiped, forKey: wipedKey)
                }
            }
        }
        d.set(candidates, forKey: candidatesKey)
        // The storage thought wiped checked in again after all: nothing to restore.
        if var wiped = d.dictionary(forKey: wipedKey) as? Table, wiped[key]?["oldId"] as? String == id {
            wiped[key] = nil
            d.set(wiped, forKey: wipedKey)
        }

        let current = storages[id]
        if current?["code"] as? String != code || now.timeIntervalSince(seen(current ?? [:])) > 30 {
            storages[id] = ["code": code, "at": now]
            // Remember the 10 most recently seen storages.
            if storages.count > 10 {
                for old in storages.sorted(by: { seen($0.value) > seen($1.value) }).dropFirst(10) {
                    storages[old.key] = nil
                }
            }
            all[key] = storages
            d.set(all, forKey: storagesKey)
        }
    }

    private static func seen(_ entry: [String: Any]) -> Date { entry["at"] as? Date ?? .distantPast }

    /// The setup the browser had before its storage was wiped, until restored or dismissed.
    static func lost(_ browser: SettingsBrowser) -> Lost? {
        let wiped = UserDefaults.standard.dictionary(forKey: wipedKey) as? [String: [String: Any]] ?? [:]
        guard let entry = wiped[browser.rawValue], let code = entry["code"] as? String else { return nil }
        return Lost(code: code, at: entry["at"] as? Date ?? Date())
    }

    static func forget(_ browser: SettingsBrowser) {
        var wiped = UserDefaults.standard.dictionary(forKey: wipedKey) as? [String: [String: Any]] ?? [:]
        wiped[browser.rawValue] = nil
        UserDefaults.standard.set(wiped, forKey: wipedKey)
    }

    /// Reset All Data and Uninstall: nothing to give back.
    static func clear() {
        UserDefaults.standard.removeObject(forKey: storagesKey)
        UserDefaults.standard.removeObject(forKey: candidatesKey)
        UserDefaults.standard.removeObject(forKey: wipedKey)
    }
}
