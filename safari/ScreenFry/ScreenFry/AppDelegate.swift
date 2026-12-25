import AppKit
import ServiceManagement
import SafariServices
import UniformTypeIdentifiers
#if canImport(Sparkle)
import Sparkle
#endif

/// ScreenFry's Mac app. It ships the Safari extension inside itself, keeps the Chrome
/// extension folder current, walks the user through turning both on, and updates everything
/// together (see docs/DISTRIBUTION.md).
@main
enum ScreenFryApp {
    static func main() {
        // Chrome launches this binary as ScreenFry's native messaging host (settings export
        // and import); answer its one message and exit without starting the app.
        if ChromeNativeHost.isLaunchedByChrome(CommandLine.arguments) {
            ChromeNativeHost.run()
            return
        }
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { app.run() }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    private static let ember = NSColor(srgbRed: 244 / 255, green: 98 / 255, blue: 31 / 255, alpha: 1)
    private static let chromeBundleID = "com.google.Chrome"

    private var window: NSWindow!
    private let safariDot = NSView()
    private let safariStatus = NSTextField(labelWithString: "Checking Safari…")
    private let chromeDot = NSView()
    private let chromeStatus = NSTextField(labelWithString: "")
    /// Open ScreenFry's settings page in each browser, shown once ScreenFry runs there.
    private lazy var safariOpenButton = openSettingsButton(tag: 0)
    private lazy var chromeOpenButton = openSettingsButton(tag: 1)
    /// Shown only while ScreenFry in Chrome hasn't picked up an update: quits and reopens Chrome.
    private lazy var chromeRestartButton: NSButton = {
        let b = button("Restart Chrome", #selector(restartChrome(_:)), primary: false)
        b.controlSize = .regular
        if #available(macOS 26.0, *) { b.borderShape = .capsule }
        b.isHidden = true
        b.toolTip = "Quit and reopen Chrome so ScreenFry there finishes updating."
        return b
    }()
    private var chromeDropAccepted = false
    private var chromePreparationError: String?
    private lazy var chromeConfirmation = NSButton(checkboxWithTitle: "ScreenFry appears in Chrome’s Extensions page", target: self, action: #selector(confirmChromeSetup(_:)))
    private static let chromeConfirmedKey = "chromeSetupConfirmedByUser"
    /// Set to false in project.yml when the public Safari distribution is ready.
    private static var showsSafariDeveloperSetup: Bool {
        Bundle.main.object(forInfoDictionaryKey: "ScreenFryShowSafariDeveloperSetup") as? Bool ?? true
    }
    private let notice = NSTextField(wrappingLabelWithString: "")
    private lazy var ejectButton: NSButton = {
        let b = button("Eject Installer", #selector(ejectInstaller(_:)), primary: false)
        // A rounded square, not a pill (Samir's request).
        if #available(macOS 26.0, *) { b.borderShape = .roundedRectangle }
        return b
    }()
    private var installerVolume: URL?
    private var transferStatus: [SettingsBrowser: NSTextField] = [:]
    /// Restore Previous Setup, per browser: shown when its ScreenFry storage was wiped.
    private var restoreRows: [SettingsBrowser: NSView] = [:]
    private var safariGuardTimer: Timer?
    /// This Mac's loadouts, sent to every browser.
    private lazy var loadoutsPanel = AppLoadoutsPanel(browsers: transferBrowsers, window: window)
    /// Presets for every browser, at the top right of the Loadouts card.
    private lazy var presetsButton: NSButton = {
        let b = NSButton(title: "Presets…", target: self, action: #selector(openPresets(_:)))
        b.bezelStyle = .rounded
        b.toolTip = "Ready-made setups for every browser"
        return b
    }()
    /// A fresh install offers the presets once, the first time the window opens.
    private var offerPresetsOnShow = false
    /// Safari's setup steps, folded away once ScreenFry is on in Safari.
    private let safariSteps = NSStackView()
    private lazy var safariStepsToggle: NSButton = {
        let b = NSButton(title: "Show setup steps", target: self, action: #selector(toggleSafariSteps(_:)))
        b.bezelStyle = .inline
        b.isHidden = true
        return b
    }()
    private var safariStepsShownByUser = false
    /// Chrome's setup steps, folded away once ScreenFry in Chrome has checked in.
    private let chromeSteps = NSStackView()
    private lazy var chromeStepsToggle: NSButton = {
        let b = NSButton(title: "Show setup steps", target: self, action: #selector(toggleChromeSteps(_:)))
        b.bezelStyle = .inline
        return b
    }()
    private var chromeStepsShownByUser = false
    private var transferTimer: Timer?
    private var extensionIdentifier: String { (Bundle.main.bundleIdentifier ?? "com.screenfry.ScreenFry") + ".Extension" }
    private var version: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }

    #if canImport(Sparkle)
    /// In-app updates from GitHub Releases. They stay off until a signing key is configured
    /// (SUPublicEDKey), so an unconfigured build can never install an unverified download.
    private lazy var updater = SPUStandardUpdaterController(
        startingUpdater: Self.updatesConfigured, updaterDelegate: self, userDriverDelegate: self)
    #endif
    /// A copy built for testing under its own bundle ID (ending ".uitest").
    static var isTestCopy: Bool { Bundle.main.bundleIdentifier?.hasSuffix(".uitest") == true }
    private static var updatesConfigured: Bool {
        let key = Bundle.main.infoDictionary?["SUPublicEDKey"] as? String ?? ""
        return !key.isEmpty
    }

    /// Started by logging in (or reopened by an automatic update): menu bar only, no window.
    private var launchedAtLogin = false
    /// Reopened by an automatic update (see `installPendingUpdate`).
    private var relaunchedAfterUpdate = false
    /// Sparkle is checking or downloading in the background without a window of its own.
    fileprivate var silentUpdateRunning = false
    /// A background check was skipped because ScreenFry was in use (see `updater(_:mayPerform:)`).
    fileprivate var skippedCheck = false
    private var reopenWindowBehind = false
    /// A downloaded update waiting to install (see `installPendingUpdate`).
    fileprivate var pendingInstall: (() -> Void)?
    private var menuBar: MenuBarItem?

    func applicationWillFinishLaunching(_ notification: Notification) {
        // Reopened by an automatic update counts like starting at login: menu bar only.
        let afterUpdate = UserDefaults.standard.bool(forKey: Self.relaunchedAfterUpdateKey)
        UserDefaults.standard.removeObject(forKey: Self.relaunchedAfterUpdateKey)
        relaunchedAfterUpdate = afterUpdate
        // Updated while its window sat open behind other apps: reopen it there, without taking
        // the focus from what you're doing.
        reopenWindowBehind = UserDefaults.standard.bool(forKey: Self.reopenWindowBehindKey)
        UserDefaults.standard.removeObject(forKey: Self.reopenWindowBehindKey)
        if reopenWindowBehind { relaunchedAfterUpdate = true }
        launchedAtLogin = LoginItem.launchedAtLogin() || afterUpdate
        // Set the Dock icon from a bundled image as well as the asset catalog, so a stale
        // LaunchServices icon cache can never leave the Dock showing the generic placeholder.
        if let url = Bundle.main.url(forResource: "BrandIcon", withExtension: "png"),
           let image = NSImage(contentsOf: url) {
            NSApp.applicationIconImage = image
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        if runningFromDiskImage() { return }
        // Anything left by an earlier version means this is an update, not a fresh install:
        // the presets are offered only on a fresh install.
        let d = UserDefaults.standard
        let existingInstall = d.object(forKey: Self.lastRunVersionKey) != nil
            || d.object(forKey: "loginItemTurnedOnByDefault") != nil
            || d.object(forKey: Self.chromeConfirmedKey) != nil
            || AppLoadouts.all().contains { $0 != nil }
            || SettingsBrowser.allCases.contains { SettingsTransfer.checkIn($0) != nil }
        offerPresetsOnShow = AppPresets.shouldOffer(existingInstall: existingInstall)
        // What's new is for people updating; a fresh install starts with it all.
        if !existingInstall { WeeklyReportIntro.markSeen() }
        #if canImport(Sparkle)
        _ = updater
        #endif
        buildWindow()
        // The menu bar icon keeps ScreenFry running (and checking for updates) after its
        // window closes; it starts at login unless that's turned off.
        menuBar = MenuBarItem(
            onOpen: { [weak self] in self?.showMainWindow() },
            onCheckForUpdates: { [weak self] in self?.checkForUpdates(nil) },
            updateMode: { [weak self] in self?.updateMode?.rawValue },
            onSetUpdateMode: { [weak self] in self?.setUpdateMode(UpdateMode(rawValue: $0) ?? .check) },
            onToggleLogin: { [weak self] in self?.toggleLogin(nil) },
            betaState: { Self.updatesConfigured ? BetaChannel.enabled : nil },
            onToggleBeta: { [weak self] in self?.toggleBeta(nil) })
        LoginItem.turnOnByDefaultOnce()
        #if canImport(Sparkle)
        if Self.updatesConfigured {
            // Just updated (in the background or from Sparkle's window): look again straight
            // away, so a version released since the one downloaded follows now, not an hour later.
            let lastRun = UserDefaults.standard.string(forKey: Self.lastRunVersionKey)
            UserDefaults.standard.set(AppVersion.display, forKey: Self.lastRunVersionKey)
            if lastRun != nil, lastRun != AppVersion.display {
                // Just updated (by itself, from Sparkle's window or by switching lanes): say so,
                // with what's new. A background update doesn't take the focus.
                // After a background update, wait until ScreenFry has stepped back (it hides
                // itself when macOS brings it forward on reopening), so this stays on screen.
                let quietly = relaunchedAfterUpdate
                DispatchQueue.main.asyncAfter(deadline: .now() + (quietly ? 2.5 : 1)) {
                    UpdatedWindow.show(quietly: quietly)
                }
            }
            if relaunchedAfterUpdate || (lastRun != nil && lastRun != AppVersion.display) {
                DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
                    self?.updater.updater.checkForUpdatesInBackground()
                }
            }
        }
        #endif
        loginBox.state = LoginItem.isEnabled ? .on : .off
        if launchedAtLogin { NSApp.setActivationPolicy(.accessory) }
        // Test copies (docs/TESTING.md) leave the real ScreenFry's Chrome setup alone.
        if !Self.isTestCopy {
            installChromeExtension()
            warnAboutOtherCopies()
        }
        refreshState()
        guardSafariExtension()
        // Other copies of ScreenFry can get registered at any time (an installer disk opened,
        // a build), so look again every few minutes.
        safariGuardTimer = Timer.scheduledTimer(withTimeInterval: 600, repeats: true) { [weak self] _ in
            self?.guardSafariExtension()
        }
        // Browsers check in about once a minute; keep their status current.
        transferTimer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in
            if let self { AppPresets.deliver(to: self.transferBrowsers) }
            self?.refreshTransferStatus()
            self?.refreshChromeStatus()
            self?.showUpdateState()
        }
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        if stepBackUntil.map({ Date() < $0 }) == true {
            stepBackUntil = nil
            // Hiding hands the focus back to the app you were using (deactivate alone doesn't
            // on current macOS). An open window comes back when you open ScreenFry.
            NSApp.hide(nil)
            return
        }
        refreshState()
    }

    /// macOS brings an app to the front when an update reopens it, a moment after it starts.
    /// A background update shouldn't take you away from what you're doing, so step back then.
    /// With a window, ScreenFry reopens hidden; it shows again when you open ScreenFry.
    private var stepBackUntil: Date?
    private func stepBackAfterRelaunch() {
        stepBackUntil = Date().addingTimeInterval(5)
        if NSApp.isActive { applicationDidBecomeActive(Notification(name: NSApplication.didBecomeActiveNotification)) }
    }

    /// You switched to another app: an update that waited while you used ScreenFry goes ahead.
    func applicationDidResignActive(_ notification: Notification) {
        installPendingUpdate()
        if skippedCheck { checkSkippedUpdates() }
    }
    /// Closing the window keeps ScreenFry in the menu bar (and out of the Dock).
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    /// Opening ScreenFry again (Finder, Spotlight, the Dock) shows its window.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showMainWindow()
        return true
    }

    private func showMainWindow() {
        guard let window else { return }
        NSApp.setActivationPolicy(.regular)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        refreshState()
        offerPresetsIfNew()
        introduceWeeklyReports()
    }

    /// Once, after the update that brought weekly reports: a short sheet that opens the
    /// report in a browser that has checked in.
    private func introduceWeeklyReports() {
        guard !WeeklyReportIntro.seen, !offerPresetsOnShow, window?.isVisible == true else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self, let window = self.window, window.isVisible else { return }
            // "ScreenFry updated" is up: one pop-up at a time, this one after it closes.
            if UpdatedWindow.isVisible {
                UpdatedWindow.onClose = { [weak self] in self?.introduceWeeklyReports() }
                return
            }
            let connected = self.transferBrowsers.filter { SettingsTransfer.checkIn($0) != nil }
            WeeklyReportIntro.show(over: window, browsers: connected) { [weak self] browser in
                self?.openScreenFryPage("report", in: browser)
            }
        }
    }

    // MARK: Presets

    /// The one-time presets offer on a fresh install, once the window is up.
    private func offerPresetsIfNew() {
        guard offerPresetsOnShow, window?.isVisible == true else { return }
        offerPresetsOnShow = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in self?.showPresets(first: true) }
    }

    @objc private func openPresets(_ sender: Any?) {
        if sender is NSMenuItem { showMainWindow() }
        showPresets(first: false)
    }

    private func showPresets(first: Bool) {
        guard let window else { return }
        PresetsSheet.show(
            over: window, browsers: transferBrowsers, first: first,
            onChosen: { [weak self] in self?.loadoutsPanel.refresh() },
            onSkipped: { [weak self] first in if first { self?.explainWherePresetsAre() } })
    }

    /// After ✕ on the first offer: the presets are always one click away.
    private func explainWherePresetsAre() {
        guard let window else { return }
        let alert = NSAlert()
        alert.messageText = "No problem"
        alert.informativeText = "The presets are always here if you change your mind: Presets…, at the top right of the Loadouts section in this window. ScreenFry’s settings in each browser have them too (Websites → Presets)."
        alert.addButton(withTitle: "OK, Thanks")
        alert.addButton(withTitle: "Show Me Where")
        alert.beginSheetModal(for: window) { [weak self] answer in
            if answer == .alertSecondButtonReturn { self?.pointAtPresets() }
        }
    }

    /// Scrolls to the Presets button and points at it for a few seconds.
    private func pointAtPresets() {
        let button = presetsButton
        button.scrollToVisible(button.bounds.insetBy(dx: 0, dy: -80))
        let label = NSTextField(labelWithString: "Presets are always here.")
        label.font = .systemFont(ofSize: 13, weight: .semibold)
        let content = NSViewController()
        let box = NSView()
        label.translatesAutoresizingMaskIntoConstraints = false
        box.addSubview(label)
        NSLayoutConstraint.activate([
            label.topAnchor.constraint(equalTo: box.topAnchor, constant: 10),
            label.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -10),
            label.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 14),
            label.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -14),
        ])
        content.view = box
        let popover = NSPopover()
        popover.contentViewController = content
        popover.behavior = .transient
        // After the scroll settles, so the arrow lands on the button.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .maxY)
            button.bezelColor = Self.ember
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
                popover.close()
                button.bezelColor = nil
            }
        }
    }

    /// "Start at login", in the window and the menu bar menu.
    private lazy var loginBox: NSButton = {
        let b = NSButton(checkboxWithTitle: "Start at login", target: self, action: #selector(toggleLogin(_:)))
        b.font = .systemFont(ofSize: 11)
        b.toolTip = "Start ScreenFry in the menu bar when you log in, so it can check for updates."
        return b
    }()

    @objc private func toggleLogin(_ sender: Any?) {
        let on = !LoginItem.isEnabled
        do {
            try LoginItem.set(on)
        } catch {
            if on, SMAppService.mainApp.status == .requiresApproval {
                SMAppService.openSystemSettingsLoginItems()
            } else {
                showAlert("Couldn’t change Start at Login", error.localizedDescription)
            }
        }
        loginBox.state = LoginItem.isEnabled ? .on : .off
    }



    // MARK: Install checks

    /// Opened straight from the download (or quarantined in place)? Safari would register the
    /// extension from a temporary location, so ask the user to drag the app to Applications.
    private func runningFromDiskImage() -> Bool {
        let path = Bundle.main.bundlePath
        guard path.hasPrefix("/Volumes/") || path.contains("/AppTranslocation/") else { return false }
        let alert = NSAlert()
        alert.messageText = "Move ScreenFry to Applications first"
        alert.informativeText = "Drag ScreenFry into the Applications folder in the download window, then open it from Applications."
        alert.addButton(withTitle: "Quit")
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
        NSApp.terminate(nil)
        return true
    }

    /// Two installed copies register two Safari extensions with the same identity, which makes
    /// Safari flaky. The installer disk image left mounted counts too (Safari can register the
    /// extension inside it), but it is not a real install: offer to eject it instead.
    private func warnAboutOtherCopies() {
        guard let id = Bundle.main.bundleIdentifier else { return }
        let others = NSWorkspace.shared.urlsForApplications(withBundleIdentifier: id).filter {
            $0.standardizedFileURL != Bundle.main.bundleURL.standardizedFileURL
                && FileManager.default.fileExists(atPath: $0.path)
                && !$0.path.contains("/DerivedData/") && !$0.path.contains("/Build/Products/")
                && !$0.path.contains("/.Trash/")
        }
        if let installer = others.first(where: { $0.path.hasPrefix("/Volumes/") }) {
            installerVolume = URL(fileURLWithPath: "/Volumes").appendingPathComponent(installer.pathComponents[2])
            ejectButton.isHidden = false
            // Only say what's known: a ScreenFry disk image is mounted. It may be one you haven't
            // installed from yet, so don't claim it's finished or which version it holds.
            notice.stringValue = "A ScreenFry installer disk is still mounted. Eject it when you’re done with it."
            notice.isHidden = false
        } else if let other = others.first {
            notice.stringValue = "Another copy of ScreenFry is installed at \(other.deletingLastPathComponent().path). Keep only one: move the other copy to the Trash."
            notice.isHidden = false
        }
    }

    @objc private func ejectInstaller(_ sender: Any?) {
        guard let volume = installerVolume else { return }
        do {
            try NSWorkspace.shared.unmountAndEjectDevice(at: volume)
            notice.isHidden = true
            ejectButton.isHidden = true
        } catch {
            notice.stringValue = "Couldn’t eject the installer (\(error.localizedDescription)). Eject “ScreenFry” in Finder’s sidebar."
        }
    }

    private func installChromeExtension() {
        do {
            try ChromeInstaller.sync()
        } catch {
            chromePreparationError = error.localizedDescription
        }
        guard chromeIsInstalled else { return }
        do {
            try ChromeNativeHost.register()
        } catch {
            NSLog("ScreenFry: couldn’t register Chrome settings transfer: \(error.localizedDescription)")
        }
    }

    private var chromeIsInstalled: Bool {
        NSWorkspace.shared.urlForApplication(withBundleIdentifier: Self.chromeBundleID) != nil
    }

    /// Browsers that can have ScreenFry settings on this Mac.
    private var transferBrowsers: [SettingsBrowser] {
        SettingsBrowser.allCases.filter { $0 != .chrome || chromeIsInstalled }
    }

    // MARK: Window

    private func buildWindow() {
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 560, height: 700),
            styleMask: [.titled, .closable, .miniaturizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "ScreenFry"
        // Closed windows are kept, so the menu bar icon can show this one again.
        window.isReleasedWhenClosed = false
        NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) { [weak self] _ in
            // Only the menu bar icon is left: no Dock icon until the window opens again.
            NSApp.setActivationPolicy(.accessory)
            // After it has closed: updates download in the background again, and one that
            // was waiting for the window installs now.
            DispatchQueue.main.async {
                self?.installPendingUpdate()
                self?.checkSkippedUpdates()
            }
        }
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = true

        let logo = NSImageView()
        logo.image = NSApp.applicationIconImage
        logo.imageScaling = .scaleProportionallyUpOrDown
        logo.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            logo.widthAnchor.constraint(equalToConstant: 64),
            logo.heightAnchor.constraint(equalToConstant: 64),
        ])
        let title = NSTextField(labelWithString: "ScreenFry")
        title.font = .systemFont(ofSize: 26, weight: .bold)
        let subtitle = NSTextField(labelWithString: "Version \(AppVersion.display) · Less feed. More day.")
        subtitle.font = .systemFont(ofSize: 13)
        subtitle.textColor = .secondaryLabelColor
        let titles = NSStackView(views: [title, subtitle])
        titles.orientation = .vertical
        titles.alignment = .leading
        titles.spacing = 2
        let updateButton = NSButton(title: "Check for Updates…", target: self, action: #selector(checkForUpdates(_:)))
        updateButton.bezelStyle = .rounded
        if !Self.updatesConfigured {
            updateButton.toolTip = "Open ScreenFry releases to check for a newer download."
        }
        // The window's About button opens ScreenFry's web page; ScreenFry → About ScreenFry
        // still shows the About window.
        let about = NSButton(title: "About", target: self, action: #selector(openWebsite(_:)))
        about.bezelStyle = .rounded
        about.bezelColor = Self.ember
        about.toolTip = "About ScreenFry"
        let spacer = NSView()
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        // What's New: this version's changes, beside About.
        let whatsNew = NSButton(title: "What’s New", target: self, action: #selector(openWhatsNew(_:)))
        whatsNew.bezelStyle = .rounded
        whatsNew.toolTip = "What changed in ScreenFry \(AppVersion.display)"
        let header = NSStackView(views: [logo, titles, spacer, whatsNew, about])
        header.orientation = .horizontal
        header.alignment = .centerY
        header.spacing = 14

        notice.font = .systemFont(ofSize: 12, weight: .medium)
        notice.textColor = .systemOrange
        notice.isHidden = true
        notice.preferredMaxLayoutWidth = 360

        var safariStepRows: [NSView] = [
            stepRow(1, "Open Safari’s settings."),
            button("Open Safari Settings", #selector(openSafariSettings(_:)), primary: true),
        ]
        if Self.showsSafariDeveloperSetup {
            safariStepRows.append(stepRow(2, "In Advanced, turn on “Show features for web developers”. Open the Developer tab, then turn on “Allow unsigned extensions”. Repeat after restarting Safari.", bold: "Show features for web developers"))
        }
        let enableStep = Self.showsSafariDeveloperSetup ? 3 : 2
        safariStepRows += [
            stepRow(enableStep, "Go to Extensions and check the box beside ScreenFry."),
            stepRow(enableStep + 1, "When the website-access popup appears, check “Remember for other websites”, then press “Always Allow”.", bold: "Remember for other websites"),
            helperLabel("Already enabled? In Edit Websites, set Other Websites to Allow. Optional: turn on Allow in Private Browsing."),
        ]
        safariSteps.orientation = .vertical
        safariSteps.alignment = .leading
        safariSteps.spacing = 10
        safariStepRows.forEach { safariSteps.addArrangedSubview($0) }
        safariStepRows.forEach { row in
            if row is NSStackView || row is NSTextField {
                row.widthAnchor.constraint(equalTo: safariSteps.widthAnchor).isActive = true
            }
        }
        let safariRows: [NSView] = [safariStepsToggle, safariSteps] + transferRows(.safari)
        let safari = card(title: "Safari", dot: safariDot, status: safariStatus, rows: safariRows, accessory: safariOpenButton)

        let chromeInstalled = chromeIsInstalled
        var chromeRows: [NSView] = []
        if chromeInstalled {
            let tile = DragTile(folder: ChromeInstaller.folder)
            tile.onDropAccepted = { [weak self] in
                self?.chromeDropAccepted = true
                self?.refreshState()
            }
            chromeConfirmation.state = UserDefaults.standard.bool(forKey: Self.chromeConfirmedKey) ? .on : .off
            let steps: [NSView] = [
                stepRow(1, "Open the Extensions page.", action: button("Open Chrome Extensions", #selector(openChromeExtensions(_:)), primary: true)),
                stepRow(2, "Turn on Developer mode (top-right switch on that page).", bold: "top-right switch"),
                developerModeScreenshots(),
                stepRow(3, "Drag this tile onto the Extensions page. Or click it to show the folder, then select that folder with Load unpacked."),
                tile,
                chromeConfirmation,
                helperLabel("Pin ScreenFry from Chrome’s puzzle-piece menu. Once ScreenFry runs in Chrome it checks in with this app, and this card shows it’s connected."),
            ]
            chromeSteps.orientation = .vertical
            chromeSteps.alignment = .leading
            chromeSteps.spacing = 10
            steps.forEach { chromeSteps.addArrangedSubview($0) }
            steps.forEach { row in
                if row is NSStackView || row is DragTile || row is NSTextField {
                    row.widthAnchor.constraint(equalTo: chromeSteps.widthAnchor).isActive = true
                }
            }
            chromeRows = [chromeStepsToggle, chromeSteps] + transferRows(.chrome)
        } else {
            chromeRows = [helperLabel("Google Chrome isn’t installed. Install it, then reopen ScreenFry to set it up.")]
        }
        let chromeButtons = NSStackView(views: [chromeRestartButton, chromeOpenButton])
        chromeButtons.spacing = 8
        let chrome = card(title: "Chrome", dot: chromeDot, status: chromeStatus, rows: chromeRows, accessory: chromeInstalled ? chromeButtons : nil)

        let request = NSButton(title: "Browser not listed here? Press here to request a new one.", target: self, action: #selector(requestBrowser(_:)))
        request.isBordered = false
        request.alignment = .left
        let requestText = NSMutableAttributedString(string: request.title, attributes: [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: NSColor.secondaryLabelColor])
        requestText.addAttributes([.underlineStyle: NSUnderlineStyle.single.rawValue, .foregroundColor: NSColor.linkColor], range: (request.title as NSString).range(of: "Press here"))
        request.attributedTitle = requestText
        request.toolTip = "Open a browser request on GitHub (you review and submit it)."
        let loadouts = card(
            title: "Loadouts",
            dot: NSView(),
            status: NSTextField(labelWithString: "For every browser"),
            rows: loadoutsPanel.makeRows(button: { self.button($0, $1, primary: $2) }, helper: { self.helperLabel($0) }),
            accessory: presetsButton)
        let updates = Self.updatesConfigured ? updatesCard() : nil
        let browsers = NSStackView(views: [safari, chrome, loadouts] + (updates.map { [$0] } ?? []) + [request])
        browsers.orientation = .vertical
        browsers.alignment = .leading
        browsers.spacing = 14
        browsers.edgeInsets = NSEdgeInsets(top: 14, left: 14, bottom: 14, right: 14)
        browsers.wantsLayer = true
        browsers.layer?.cornerRadius = 16
        browsers.layer?.backgroundColor = NSColor.quaternaryLabelColor.withAlphaComponent(0.08).cgColor
        safari.widthAnchor.constraint(equalTo: browsers.widthAnchor, constant: -28).isActive = true
        chrome.widthAnchor.constraint(equalTo: safari.widthAnchor).isActive = true
        loadouts.widthAnchor.constraint(equalTo: safari.widthAnchor).isActive = true
        updates?.widthAnchor.constraint(equalTo: safari.widthAnchor).isActive = true

        ejectButton.isHidden = true
        let noticeRow = NSStackView(views: [notice, ejectButton])
        noticeRow.orientation = .horizontal
        noticeRow.alignment = .centerY
        noticeRow.spacing = 10
        let uninstallButton = NSButton(title: "Uninstall…", target: self, action: #selector(uninstall(_:)))
        uninstallButton.bezelStyle = .inline
        let resetAll = NSButton(title: "Reset All Data…", target: self, action: #selector(resetAllData(_:)))
        resetAll.bezelStyle = .inline
        resetAll.toolTip = "Restore ScreenFry’s defaults in every browser: settings, loadouts, usage and settings passwords."
        // Bottom right: updates, and whether ScreenFry installs them and starts at login.
        let options = NSStackView(views: [loginBox])
        options.orientation = .vertical
        options.alignment = .leading
        options.spacing = 2
        let footerSpacer = NSView()
        footerSpacer.setContentHuggingPriority(NSLayoutConstraint.Priority(1), for: .horizontal)
        let footer = NSStackView(views: [uninstallButton, resetAll, footerSpacer, options] + (Self.updatesConfigured ? [] : [updateButton]))
        footer.orientation = .horizontal
        footer.distribution = .fill
        footer.alignment = .centerY
        footer.spacing = 10
        let stack = NSStackView(views: [header, noticeRow, browsers, footer])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        let content = window.contentView!
        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        scroll.drawsBackground = false
        scroll.translatesAutoresizingMaskIntoConstraints = false
        let document = FlippedSetupView()
        document.translatesAutoresizingMaskIntoConstraints = false
        scroll.documentView = document
        content.addSubview(scroll)
        document.addSubview(stack)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: content.topAnchor, constant: 32),
            scroll.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            document.widthAnchor.constraint(equalTo: scroll.contentView.widthAnchor),
            stack.topAnchor.constraint(equalTo: document.topAnchor, constant: 12),
            stack.leadingAnchor.constraint(equalTo: document.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: document.trailingAnchor, constant: -24),
            stack.bottomAnchor.constraint(equalTo: document.bottomAnchor, constant: -24),
            header.widthAnchor.constraint(equalTo: stack.widthAnchor),
            footer.widthAnchor.constraint(equalTo: stack.widthAnchor),
            browsers.widthAnchor.constraint(equalTo: stack.widthAnchor),
        ])
        let availableHeight = (NSScreen.main?.visibleFrame.height ?? 900) - 60
        window.setContentSize(NSSize(width: 660, height: min(900, availableHeight)))
        window.center()
        if reopenWindowBehind {
            window.orderBack(nil)
            stepBackAfterRelaunch()
            return
        }
        // Started at login (or reopened by a background update): only the menu bar icon.
        guard !launchedAtLogin else {
            if relaunchedAfterUpdate { stepBackAfterRelaunch() }
            return
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        offerPresetsIfNew()
        introduceWeeklyReports()
    }

    /// A rounded section with a title, status dot, numbered steps and buttons.
    private func card(title: String, dot: NSView, status: NSTextField, rows: [NSView], accessory: NSView? = nil) -> NSView {
        let box = NSView()
        box.wantsLayer = true
        box.layer?.cornerRadius = 14
        box.layer?.backgroundColor = NSColor.quaternaryLabelColor.withAlphaComponent(0.08).cgColor
        box.translatesAutoresizingMaskIntoConstraints = false

        let heading = NSTextField(labelWithString: title)
        heading.font = .systemFont(ofSize: 17, weight: .semibold)
        dot.wantsLayer = true
        dot.layer?.cornerRadius = 4
        dot.layer?.backgroundColor = NSColor.tertiaryLabelColor.cgColor
        dot.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([dot.widthAnchor.constraint(equalToConstant: 8), dot.heightAnchor.constraint(equalToConstant: 8)])
        status.font = .systemFont(ofSize: 12, weight: .medium)
        // One line that shortens with "…" rather than widening the window when the card also
        // has buttons; longer guidance goes in the card's note line.
        status.lineBreakMode = .byTruncatingTail
        status.maximumNumberOfLines = 1
        status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        status.textColor = .secondaryLabelColor
        let statusRow = NSStackView(views: [dot, status])
        statusRow.spacing = 6
        statusRow.alignment = .centerY
        // The spacer takes the slack so the accessory button sits at the right edge.
        let spacer = NSView()
        spacer.setContentHuggingPriority(NSLayoutConstraint.Priority(1), for: .horizontal)
        spacer.setContentCompressionResistancePriority(NSLayoutConstraint.Priority(1), for: .horizontal)
        let top = NSStackView(views: [heading, statusRow, spacer] + (accessory.map { [$0] } ?? []))
        top.orientation = .horizontal
        top.distribution = .fill
        top.alignment = .centerY
        top.spacing = 12

        let stack = NSStackView(views: [top] + rows)
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 10
        rows.forEach { row in
            if row is NSStackView || row is DragTile || row is NSTextField || row is NSBox {
                row.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
            }
        }
        top.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        stack.translatesAutoresizingMaskIntoConstraints = false
        box.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: box.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 18),
            stack.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -18),
            stack.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -16),
        ])
        return box
    }

    private func button(_ title: String, _ action: Selector, primary: Bool) -> NSButton {
        let b = NSButton(title: title, target: self, action: action)
        b.bezelStyle = .rounded
        b.controlSize = .large
        if primary { b.bezelColor = Self.ember }
        return b
    }

    private func helperLabel(_ text: String) -> NSTextField {
        let label = NSTextField(wrappingLabelWithString: text)
        label.font = .systemFont(ofSize: 11)
        label.textColor = .secondaryLabelColor
        label.preferredMaxLayoutWidth = 540
        return label
    }

    /// Developer mode off → on, as Chrome shows it. Both pictures open Chrome's Extensions page.
    private func developerModeScreenshots() -> NSView {
        func screenshot(_ name: String, caption: String) -> NSButton {
            let b = NSButton(image: NSImage(named: name) ?? NSImage(), target: self, action: #selector(openChromeExtensions(_:)))
            b.isBordered = false
            b.imageScaling = .scaleProportionallyUpOrDown
            b.toolTip = "Open Chrome’s Extensions page"
            b.setAccessibilityLabel("Chrome Extensions: Developer mode \(caption.lowercased()). Opens Chrome’s Extensions page.")
            b.wantsLayer = true
            b.layer?.cornerRadius = 8
            b.layer?.borderWidth = 1
            b.layer?.borderColor = NSColor.separatorColor.cgColor
            b.layer?.masksToBounds = true
            b.translatesAutoresizingMaskIntoConstraints = false
            // Sized to the picture itself, so the border hugs it with no grey margins.
            let size = b.image?.size ?? NSSize(width: 340, height: 112)
            let height: CGFloat = 60
            b.imageScaling = .scaleAxesIndependently
            b.widthAnchor.constraint(equalToConstant: (height * size.width / max(size.height, 1)).rounded()).isActive = true
            b.heightAnchor.constraint(equalToConstant: height).isActive = true
            return b
        }
        let arrow = NSImageView()
        let config = NSImage.SymbolConfiguration(pointSize: 30, weight: .semibold)
            .applying(.init(paletteColors: [.white, Self.ember]))
        arrow.image = NSImage(systemSymbolName: "arrow.right.circle.fill", accessibilityDescription: "then")?
            .withSymbolConfiguration(config)
        arrow.shadow = {
            let shadow = NSShadow()
            shadow.shadowColor = Self.ember.withAlphaComponent(0.35)
            shadow.shadowBlurRadius = 6
            shadow.shadowOffset = NSSize(width: 0, height: -1)
            return shadow
        }()
        let grid = NSGridView(views: [
            [screenshot("ChromeDeveloperModeOff", caption: "Before: off"), arrow, screenshot("ChromeDeveloperModeOn", caption: "After: on")],
            [helperLabel("Before: off"), NSGridCell.emptyContentView, helperLabel("After: on")],
        ])
        grid.columnSpacing = 14
        grid.rowSpacing = 4
        grid.column(at: 1).xPlacement = .center
        grid.row(at: 0).yPlacement = .center
        return grid
    }

    private func stepRow(_ number: Int, _ text: String, bold: String? = nil, action: NSView? = nil) -> NSView {
        let badge = NSTextField(labelWithString: "\(number)")
        badge.font = .systemFont(ofSize: 11, weight: .bold)
        badge.textColor = .white
        badge.alignment = .center
        let circle = NSView()
        circle.wantsLayer = true
        circle.layer?.cornerRadius = 10
        circle.layer?.backgroundColor = Self.ember.cgColor
        circle.translatesAutoresizingMaskIntoConstraints = false
        badge.translatesAutoresizingMaskIntoConstraints = false
        circle.addSubview(badge)
        NSLayoutConstraint.activate([
            circle.widthAnchor.constraint(equalToConstant: 20),
            circle.heightAnchor.constraint(equalToConstant: 20),
            badge.centerXAnchor.constraint(equalTo: circle.centerXAnchor),
            badge.centerYAnchor.constraint(equalTo: circle.centerYAnchor),
        ])
        let label = NSTextField(wrappingLabelWithString: text)
        label.font = .systemFont(ofSize: 13)
        label.preferredMaxLayoutWidth = 440
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        if let bold {
            let styled = NSMutableAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.labelColor])
            styled.addAttribute(.font, value: NSFont.systemFont(ofSize: 13, weight: .bold), range: (text as NSString).range(of: bold))
            label.attributedStringValue = styled
        }
        let row = NSStackView(views: [circle, label])
        if let action { row.addArrangedSubview(action) }
        row.orientation = .horizontal
        row.alignment = .top
        row.spacing = 10
        return row
    }

    // MARK: State

    /// A successful file drop is not proof of installation. Keep user confirmation explicit.
    private func refreshState() {
        refreshTransferStatus()
        refreshChromeStatus()
        refreshSafariStatus()
    }

    private func refreshChromeStatus() {
        let chromeCheckIn = SettingsTransfer.checkIn(.chrome)
        chromeSteps.isHidden = chromeCheckIn != nil && !chromeStepsShownByUser
        chromeStepsToggle.isHidden = chromeCheckIn == nil
        let state = chromeState()
        // A quiet copy may be gone, and Chrome shows its settings address as blocked then.
        chromeOpenButton.isHidden = state == nil || state == .silent
        chromeRestartButton.isHidden = state != .updating
        chromeStepsToggle.title = chromeSteps.isHidden ? "Show setup steps" : "Hide setup steps"
        if let error = chromePreparationError {
            chromeStatus.stringValue = "Couldn’t prepare Chrome: \(error)"
            chromeDot.layer?.backgroundColor = NSColor.systemOrange.cgColor
        } else if let state {
            // Proof from Chrome itself. An app update lands once Chrome runs: the extension
            // reloads when it sees the new build (Chrome must be open for that).
            switch state {
            case .connected(let running, _):
                chromeStatus.stringValue = "Connected · ScreenFry \(running)"
                chromeDot.layer?.backgroundColor = NSColor.systemGreen.cgColor
            case .updating:
                chromeStatus.stringValue = "Updating to \(version)"
                chromeDot.layer?.backgroundColor = NSColor.systemOrange.cgColor
            case .silent:
                chromeStatus.stringValue = "Not running in Chrome"
                chromeDot.layer?.backgroundColor = NSColor.systemOrange.cgColor
            case .twoCopies:
                chromeStatus.stringValue = "Two copies running"
                chromeDot.layer?.backgroundColor = NSColor.systemOrange.cgColor
            }
        } else if UserDefaults.standard.bool(forKey: Self.chromeConfirmedKey) {
            chromeStatus.stringValue = "Setup confirmed by you"
            chromeDot.layer?.backgroundColor = NSColor.systemGreen.cgColor
        } else if chromeDropAccepted {
            chromeStatus.stringValue = "Folder dropped — confirm below"
            chromeDot.layer?.backgroundColor = NSColor.systemOrange.cgColor
        } else if ChromeInstaller.installedVersion != nil {
            chromeStatus.stringValue = "Ready to add to Chrome"
            chromeDot.layer?.backgroundColor = Self.ember.cgColor
        }
    }

    /// How ScreenFry in Chrome is doing, or nil if it has never checked in.
    private func chromeState() -> ChromeState? {
        guard let checkIn = SettingsTransfer.checkIn(.chrome) else { return nil }
        // Chrome can't check in while it's closed or the Mac sleeps, so quiet counts from when
        // it last could.
        let opened = Self.usersChrome().map { $0.launchDate ?? .distantPast }.min()
        return ChromeState.of(
            checkIn: (checkIn.at, checkIn.version),
            fromStore: SettingsTransfer.extensionId(.chrome) == ChromeNativeHost.storeExtensionID,
            copies: SettingsTransfer.copies(in: SettingsBrowser.chrome.bridge, since: Date().addingTimeInterval(-3 * 60)).count,
            appVersion: version,
            quietSince: opened.map { max($0, Self.lastWake) })
    }

    /// When the Mac last woke from sleep (the distant past if it hasn't slept since starting).
    private static var lastWake: Date {
        var time = timeval()
        var size = MemoryLayout<timeval>.size
        guard sysctlbyname("kern.waketime", &time, &size, nil, 0) == 0, time.tv_sec > 0 else { return .distantPast }
        return Date(timeIntervalSince1970: TimeInterval(time.tv_sec))
    }

    private func refreshSafariStatus() {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionIdentifier) { [weak self] state, error in
            DispatchQueue.main.async {
                guard let self else { return }
                self.safariOpenButton.isHidden = state?.isEnabled != true
                // Once ScreenFry is on, its setup steps fold away behind "Show setup steps".
                let on = state?.isEnabled == true
                self.safariSteps.isHidden = on && !self.safariStepsShownByUser
                self.safariStepsToggle.isHidden = !on
                self.safariStepsToggle.title = self.safariSteps.isHidden ? "Show setup steps" : "Hide setup steps"
                if let state {
                    // Safari's own check-in says which ScreenFry it runs (it updates with the app,
                    // once Safari reopens).
                    let running = SettingsTransfer.checkIn(.safari).map { $0.version.isEmpty ? self.version : $0.version }
                    self.safariStatus.stringValue = state.isEnabled
                        ? "On in Safari · ScreenFry \(running ?? self.version)"
                        : "Turned off — follow the steps below"
                    self.safariDot.layer?.backgroundColor = (state.isEnabled ? NSColor.systemGreen : Self.ember).cgColor
                } else {
                    self.safariStatus.stringValue = "Finish setup in Safari"
                    self.safariDot.layer?.backgroundColor = NSColor.tertiaryLabelColor.cgColor
                    if let error { NSLog("ScreenFry: Safari status unavailable: \(error.localizedDescription)") }
                }
            }
        }
    }

    // MARK: Actions

    /// "Restart Chrome": after a warning about tabs, quit Chrome as ⌘Q would and open it again,
    /// so ScreenFry there loads the new version.
    @objc private func restartChrome(_ sender: Any?) {
        let alert = NSAlert()
        alert.messageText = "Restart Chrome?"
        alert.informativeText = "Chrome quits and opens again so ScreenFry there can finish updating. Unless Chrome is set to continue where you left off (Settings → On startup), your open tabs will close."
        alert.addButton(withTitle: "Restart Chrome")
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Open Chrome’s Startup Setting")
        switch alert.runModal() {
        case .alertFirstButtonReturn: break
        case .alertThirdButtonReturn:
            openChromePage("chrome://settings/onStartup")
            return
        default: return
        }
        // Only the Chrome the user runs: tools such as password helpers run their own copies of
        // Chrome under the same identifier that never quit, and waiting on those left Chrome
        // closed with a "didn't quit" warning.
        let running = Self.usersChrome()
        guard let chromeApp = running.first?.bundleURL
            ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: Self.chromeBundleID) else { return }
        running.forEach { $0.terminate() }
        chromeRestartButton.isEnabled = false
        chromeRestartButton.title = "Restarting…"
        let started = Date()
        Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] timer in
            guard let self else { return timer.invalidate() }
            let stillOpen = running.contains { !$0.isTerminated }
            if stillOpen, Date().timeIntervalSince(started) < 20 { return }
            timer.invalidate()
            self.chromeRestartButton.isEnabled = true
            self.chromeRestartButton.title = "Restart Chrome"
            if stillOpen {
                // Chrome is probably asking something first (unsaved forms, downloads).
                self.showAlert("Chrome didn’t quit", "Chrome may be asking you something first. Answer it, or quit Chrome yourself and open it again.")
                return
            }
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = true
            NSWorkspace.shared.openApplication(at: chromeApp, configuration: configuration) { _, error in
                if let error { NSLog("ScreenFry: unable to reopen Chrome: \(error.localizedDescription)") }
            }
        }
    }

    /// The Chrome windows the user works in, leaving out copies other tools run in the
    /// background (apw, the Apple Passwords command line, keeps one open for days).
    private static func usersChrome() -> [NSRunningApplication] {
        NSRunningApplication.runningApplications(withBundleIdentifier: chromeBundleID).filter(isUsersBrowser)
    }

    /// Whether a running browser is the user's own: a normal app, not started headless or with
    /// remote control turned on, as automation tools start theirs. Such a copy can still count
    /// as a normal app (it did after a wake from sleep), so how it was started decides.
    private static func isUsersBrowser(_ app: NSRunningApplication) -> Bool {
        guard app.activationPolicy == .regular else { return false }
        guard let arguments = processArguments(app.processIdentifier) else { return true }
        return !arguments.contains { $0.hasPrefix("--headless") || $0.hasPrefix("--remote-debugging") }
    }

    /// A process's launch arguments (after its path), or nil when macOS won't say.
    private static func processArguments(_ pid: pid_t) -> [String]? {
        var mib: [Int32] = [CTL_KERN, KERN_PROCARGS2, pid]
        var size = 0
        guard sysctl(&mib, 3, nil, &size, nil, 0) == 0, size > MemoryLayout<Int32>.size else { return nil }
        var buffer = [UInt8](repeating: 0, count: size)
        guard sysctl(&mib, 3, &buffer, &size, nil, 0) == 0 else { return nil }
        // Layout: argc, the executable path, padding NULs, then argc NUL-terminated arguments.
        let argc = buffer.withUnsafeBytes { Int($0.load(as: Int32.self)) }
        var i = MemoryLayout<Int32>.size
        while i < size, buffer[i] != 0 { i += 1 }
        while i < size, buffer[i] == 0 { i += 1 }
        var arguments: [String] = []
        while i < size, arguments.count < argc {
            let start = i
            while i < size, buffer[i] != 0 { i += 1 }
            arguments.append(String(decoding: buffer[start..<i], as: UTF8.self))
            i += 1
        }
        return Array(arguments.dropFirst())
    }

    /// Opens a chrome:// page (and copies its address, as Chrome may decline outside requests).
    private func openChromePage(_ address: String) {
        guard let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: Self.chromeBundleID),
              let page = URL(string: address) else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(address, forType: .string)
        NSWorkspace.shared.open([page], withApplicationAt: chrome, configuration: NSWorkspace.OpenConfiguration()) { _, _ in }
    }

    private func openSettingsButton(tag: Int) -> NSButton {
        let b = button("Open ScreenFry Settings", #selector(openScreenFrySettings(_:)), primary: true)
        b.controlSize = .regular
        // A pill, not a square (Samir's request).
        if #available(macOS 26.0, *) { b.borderShape = .capsule }
        b.tag = tag
        b.isHidden = true
        b.toolTip = "Opens ScreenFry’s settings page in this browser."
        return b
    }

    /// Chrome opens ScreenFry's settings page by its own address (its id, as reported at
    /// check-in or worked out from the folder Chrome loads it from). Safari's extension
    /// address changes per install, so Safari gets an address that never loads (`.invalid` is
    /// reserved) and ScreenFry there swaps the tab for its settings page.
    @objc private func openScreenFrySettings(_ sender: NSButton) {
        openScreenFryPage("settings", in: sender.tag == 1 ? .chrome : .safari)
    }

    /// Opens a section of ScreenFry's settings page (`settings`, `report`…) in that browser.
    private func openScreenFryPage(_ page: String, in browser: SettingsBrowser) {
        let chrome = browser == .chrome
        let bundleID = chrome ? Self.chromeBundleID : "com.apple.Safari"
        let address = chrome
            ? "chrome-extension://\(SettingsTransfer.extensionId(.chrome) ?? ChromeInstaller.unpackedExtensionId)/dashboard.html#\(page)"
            : "https://open.screenfry.invalid/\(page)"
        guard let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID),
              let page = URL(string: address) else { return }
        NSWorkspace.shared.open([page], withApplicationAt: app, configuration: NSWorkspace.OpenConfiguration()) { _, error in
            if let error { NSLog("ScreenFry: unable to open settings: \(error.localizedDescription)") }
        }
    }

    @objc private func openSafariSettings(_ sender: Any?) {
        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionIdentifier) { error in
            if let error { NSLog("ScreenFry: unable to open Safari settings: \(error.localizedDescription)") }
        }
    }

    @objc private func openChromeExtensions(_ sender: Any?) {
        guard let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: Self.chromeBundleID),
              let page = URL(string: "chrome://extensions") else { return }
        // Also copy the address, in case Chrome declines to open an internal page from outside.
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString("chrome://extensions", forType: .string)
        NSWorkspace.shared.open([page], withApplicationAt: chrome, configuration: NSWorkspace.OpenConfiguration()) { _, error in
            if let error { NSLog("ScreenFry: unable to open Chrome: \(error.localizedDescription)") }
        }
    }

    @objc private func openWebsite(_ sender: Any?) {
        NSWorkspace.shared.open(URL(string: "https://bhron.org/screenfry")!)
    }

    @objc private func showAbout(_ sender: Any?) {
        guard let window, window.attachedSheet == nil else { return }
        AboutWindow.show(on: window, version: AppVersion.display, ember: Self.ember)
    }

    @objc private func toggleSafariSteps(_ sender: Any?) {
        safariStepsShownByUser = safariSteps.isHidden
        safariSteps.isHidden.toggle()
        safariStepsToggle.title = safariSteps.isHidden ? "Show setup steps" : "Hide setup steps"
    }

    @objc private func toggleChromeSteps(_ sender: Any?) {
        chromeStepsShownByUser = chromeSteps.isHidden
        refreshState()
    }

    @objc private func confirmChromeSetup(_ sender: NSButton) {
        UserDefaults.standard.set(sender.state == .on, forKey: Self.chromeConfirmedKey)
        refreshState()
    }

    @objc private func requestBrowser(_ sender: Any?) {
        var url = URLComponents(string: "https://github.com/Bhron-LLC/ScreenFry/issues/new")!
        url.queryItems = [URLQueryItem(name: "title", value: "Browser request: "), URLQueryItem(name: "body", value: "Which browser would you like ScreenFry to support?\n\nBrowser:\nOperating system:\n")]
        if let url = url.url { NSWorkspace.shared.open(url) }
    }

    // MARK: Updates (the Updates card, and the same choices in the menus)

    /// Automatic updates: Off (never checks by itself), Check (checks hourly and offers each new
    /// version with Sparkle's installer), or Install (downloads and installs by itself while
    /// you're not using ScreenFry, then shows what changed). One choice, so checking and
    /// installing automatically can never both be on.
    enum UpdateMode: Int { case off, check, install }

    var updateMode: UpdateMode? {
        #if canImport(Sparkle)
        guard Self.updatesConfigured else { return nil }
        let u = updater.updater
        return !u.automaticallyChecksForUpdates ? .off : u.automaticallyDownloadsUpdates ? .install : .check
        #else
        return nil
        #endif
    }

    private lazy var modeControl: NSSegmentedControl = {
        let c = NSSegmentedControl(labels: ["Off", "Check", "Install"], trackingMode: .selectOne, target: self, action: #selector(modeChanged(_:)))
        c.setToolTip("Never check by itself; Check for Updates still works.", forSegment: 0)
        c.setToolTip("Check every hour and offer each new version to install.", forSegment: 1)
        c.setToolTip("Install new versions by itself while you're not using ScreenFry, then show what changed.", forSegment: 2)
        return c
    }()
    private lazy var channelControl: NSSegmentedControl = {
        let c = NSSegmentedControl(labels: ["Stable", "Beta"], trackingMode: .selectOne, target: self, action: #selector(channelChanged(_:)))
        c.setToolTip("ScreenFry's released versions.", forSegment: 0)
        c.setToolTip("Experimental beta features, still being built. They can have bugs.", forSegment: 1)
        return c
    }()
    private lazy var lastCheckedLabel: NSTextField = {
        let l = NSTextField(labelWithString: "")
        l.font = .systemFont(ofSize: 12)
        l.textColor = .secondaryLabelColor
        // Hug its text so the spacer, not the label, takes the room (Check Now sits at the right).
        l.setContentHuggingPriority(.defaultHigh, for: .horizontal)
        l.lineBreakMode = .byTruncatingTail
        return l
    }()
    private var modeMenuItems: [NSMenuItem] = []
    private var channelMenuItems: [NSMenuItem] = []

    /// The Updates card: channel, automatic updates, when it last checked, and Check Now.
    private func updatesCard() -> NSView {
        func row(_ title: String, _ control: NSView) -> NSStackView {
            let label = NSTextField(labelWithString: title)
            label.font = .systemFont(ofSize: 13)
            let spacer = NSView()
            spacer.setContentHuggingPriority(NSLayoutConstraint.Priority(1), for: .horizontal)
            let r = NSStackView(views: [label, spacer, control])
            r.orientation = .horizontal
            r.alignment = .centerY
            return r
        }
        func divider() -> NSBox {
            let b = NSBox()
            b.boxType = .separator
            return b
        }
        let checkNow = NSButton(title: "Check Now", target: self, action: #selector(checkForUpdates(_:)))
        checkNow.bezelStyle = .rounded
        let links = NSStackView(views: [linkButton("Report a Bug", #selector(reportBug(_:)))])
        links.spacing = 14
        let version = NSTextField(labelWithString: "ScreenFry \(AppVersion.display) (\(AppVersion.build))")
        version.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        version.textColor = .secondaryLabelColor
        // "Last checked …" on the left, Check Now on the right.
        let checkSpacer = NSView()
        checkSpacer.setContentHuggingPriority(NSLayoutConstraint.Priority(1), for: .horizontal)
        let checkRow = NSStackView(views: [lastCheckedLabel, checkSpacer, checkNow])
        checkRow.orientation = .horizontal
        checkRow.alignment = .centerY
        let rows: [NSView] = [
            row("Update channel", channelControl), divider(),
            row("Automatic updates", modeControl), divider(),
            checkRow, links,
        ]
        showUpdateState()
        return card(title: "Updates", dot: NSView(), status: version, rows: rows)
    }

    private func linkButton(_ title: String, _ action: Selector) -> NSButton {
        let b = NSButton(title: title, target: self, action: action)
        b.isBordered = false
        b.attributedTitle = NSAttributedString(string: title, attributes: [
            .font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: NSColor.linkColor,
        ])
        return b
    }

    /// Shows the current choices everywhere: the card, the menu bar menu and the app menu.
    func showUpdateState() {
        confirmInstallChosenElsewhere()
        guard let mode = updateMode else { return }
        modeControl.selectedSegment = mode.rawValue
        channelControl.selectedSegment = BetaChannel.enabled ? 1 : 0
        for item in modeMenuItems { item.state = item.tag == mode.rawValue ? .on : .off }
        for item in channelMenuItems { item.state = (item.tag == 1) == BetaChannel.enabled ? .on : .off }
        #if canImport(Sparkle)
        lastCheckedLabel.stringValue = updater.updater.lastUpdateCheckDate.map {
            "Last checked " + $0.formatted(.relative(presentation: .named)) + " (" + $0.formatted(date: .omitted, time: .shortened) + ")"
        } ?? "Not checked yet"
        #endif
    }

    @objc private func modeChanged(_ sender: Any?) {
        let picked = (sender as? NSSegmentedControl)?.selectedSegment ?? (sender as? NSMenuItem)?.tag ?? 0
        setUpdateMode(UpdateMode(rawValue: picked) ?? .check)
    }

    /// Installing by itself asks first (a second step, so it's never turned on by accident).
    func setUpdateMode(_ mode: UpdateMode) {
        #if canImport(Sparkle)
        guard Self.updatesConfigured, let current = updateMode else { return }
        if mode == .install, current != .install {
            let alert = NSAlert()
            alert.messageText = "Install updates automatically?"
            alert.informativeText = "ScreenFry will download each new version and install it by itself, while you're not using ScreenFry, then show you what changed. You can still check and install by hand any time."
            alert.addButton(withTitle: "Install Automatically")
            alert.addButton(withTitle: "Cancel")
            if alert.runModal() != .alertFirstButtonReturn {
                showUpdateState()
                return
            }
        }
        updater.updater.automaticallyChecksForUpdates = mode != .off
        updater.updater.automaticallyDownloadsUpdates = mode == .install
        UserDefaults.standard.set(mode.rawValue, forKey: Self.confirmedModeKey)
        #endif
        showUpdateState()
    }

    static let confirmedModeKey = "confirmedUpdateMode"
    private var askingAboutInstall = false

    /// Sparkle's update window has its own "Automatically download and install updates" box,
    /// which turns installing on without ScreenFry's "are you sure". When that happened, ask now
    /// (once its window is done); "Cancel" goes back to Check.
    private func confirmInstallChosenElsewhere() {
        #if canImport(Sparkle)
        let d = UserDefaults.standard
        guard Self.updatesConfigured, let mode = updateMode else { return }
        if d.object(forKey: Self.confirmedModeKey) == nil {
            // Before 1.0.4 there was nothing to confirm: keep what was chosen.
            d.set(mode.rawValue, forKey: Self.confirmedModeKey)
            return
        }
        guard mode == .install, d.integer(forKey: Self.confirmedModeKey) != UpdateMode.install.rawValue,
              !askingAboutInstall, !updater.updater.sessionInProgress
        else { return }
        askingAboutInstall = true
        defer { askingAboutInstall = false }
        // Back to Check while asking; "Install Automatically" turns it on through the usual path.
        updater.updater.automaticallyDownloadsUpdates = false
        d.set(UpdateMode.check.rawValue, forKey: Self.confirmedModeKey)
        setUpdateMode(.install)
        #endif
    }

    @objc private func channelChanged(_ sender: Any?) {
        let beta = ((sender as? NSSegmentedControl)?.selectedSegment ?? (sender as? NSMenuItem)?.tag ?? 0) == 1
        if beta != BetaChannel.enabled { toggleBeta(nil) }
        showUpdateState()
    }

    @objc private func openWhatsNew(_ sender: Any?) {
        NSWorkspace.shared.open(Self.changelogURL)
    }

    static var changelogURL: URL {
        let branch = AppVersion.beta == nil ? "main" : "dev/next"
        let anchor = AppVersion.beta == nil ? "#" + AppVersion.base.replacingOccurrences(of: ".", with: "") : ""
        return URL(string: "https://github.com/Bhron-LLC/ScreenFry/blob/\(branch)/CHANGELOG.md\(anchor)")!
    }

    @objc private func reportBug(_ sender: Any?) {
        var url = URLComponents(string: "https://github.com/Bhron-LLC/ScreenFry/issues/new")!
        url.queryItems = [
            URLQueryItem(name: "title", value: "Bug: "),
            URLQueryItem(name: "body", value: "What happened?\n\nWhat did you expect?\n\nScreenFry \(AppVersion.display) (\(AppVersion.build)), macOS \(ProcessInfo.processInfo.operatingSystemVersionString)\n"),
        ]
        if let url = url.url { NSWorkspace.shared.open(url) }
    }

    private func showBetaState() { showUpdateState() }

    /// A submenu of choices, one ticked (each item's tag is its choice).
    static func choiceMenu(_ title: String, _ choices: [String], target: AnyObject, action: Selector) -> (NSMenuItem, [NSMenuItem]) {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        let menu = NSMenu(title: title)
        let items = choices.enumerated().map { i, choice in
            let entry = NSMenuItem(title: choice, action: action, keyEquivalent: "")
            entry.target = target
            entry.tag = i
            menu.addItem(entry)
            return entry
        }
        item.submenu = menu
        return (item, items)
    }

    @objc private func toggleBeta(_ sender: Any?) {
        #if canImport(Sparkle)
        guard Self.updatesConfigured else { return }
        if BetaChannel.enabled { leaveBeta() } else { joinBeta() }
        #endif
        showUpdateState()
    }

    #if canImport(Sparkle)
    private func joinBeta() {
        let alert = NSAlert()
        alert.messageText = "Turn on experimental beta features?"
        alert.informativeText = BetaChannel.warning
        alert.addButton(withTitle: "Turn On and Install the Beta")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        UserDefaults.standard.set(true, forKey: BetaChannel.enabledKey)
        switchLane(toBeta: true)
    }

    private func leaveBeta() {
        // Not on a beta build (none had come yet): nothing to undo.
        guard AppVersion.beta != nil else {
            UserDefaults.standard.set(false, forKey: BetaChannel.enabledKey)
            return
        }
        let alert = NSAlert()
        alert.messageText = "Turn off experimental beta features?"
        alert.informativeText = "ScreenFry goes back to the stable version, \(AppVersion.base) without the beta features (or a newer stable version if there is one), and restarts. Your settings are kept."
        alert.addButton(withTitle: "Go Back to Stable")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        UserDefaults.standard.set(false, forKey: BetaChannel.enabledKey)
        switchLane(toBeta: false)
    }

    /// Installs the newest beta, or the newest stable version, right away (see LaneSwitcher).
    private func switchLane(toBeta: Bool) {
        guard let feed = updater.updater.feedURL else { return }
        let progress = SwitchProgress(toBeta ? "Looking for the beta…" : "Looking for the stable version…")
        FeedItem.load(feed) { [weak self] result in
            guard let self else { return }
            let target = (try? result.get()).flatMap { FeedItem.newest($0, beta: toBeta) }
            guard let target else {
                progress.close()
                if toBeta {
                    self.showAlert("No beta yet", "Beta features are on. ScreenFry installs the first beta as soon as there is one.")
                } else {
                    self.switchFailed(toBeta: false, SwitchError("The stable version couldn't be found in the update feed."))
                }
                return
            }
            // Joining a beta that's no newer than this copy: nothing to install.
            if toBeta, BuildNumber(target.version).main < BuildNumber(AppVersion.build).main {
                progress.close()
                self.showAlert("Beta features are on", "The current beta is older than this version of ScreenFry, so the next beta comes with the next update.")
                return
            }
            let name = toBeta ? "ScreenFry \(target.display) (beta)" : "ScreenFry \(target.display) (stable)"
            progress.update("Downloading \(name)…", fraction: 0)
            LaneSwitcher.install(target, progress: { fraction in
                if let fraction {
                    progress.update("Downloading \(name)… \(Int(fraction * 100))%", fraction: fraction)
                } else {
                    progress.update("Checking and installing \(name)…", fraction: nil)
                }
            }) { error in
                progress.close()
                if let error {
                    self.switchFailed(toBeta: toBeta, error)
                } else {
                    // ScreenFry quits; the swap reopens it as the new version.
                    UserDefaults.standard.set(AppVersion.display, forKey: Self.lastRunVersionKey)
                    UpdatedWindow.remember(version: target.display, notes: target.notes, beta: target.isBeta)
                    NSApp.terminate(nil)
                }
            }
        }
    }

    private func switchFailed(toBeta: Bool, _ error: Error) {
        if toBeta {
            showAlert("Couldn't install the beta now", "\(error.localizedDescription) Beta features stay on, so ScreenFry installs the beta with its next update check.")
        } else {
            // Still on the beta: keep the box checked so turning it off again retries.
            UserDefaults.standard.set(true, forKey: BetaChannel.enabledKey)
            showBetaState()
            showAlert("Couldn't go back to the stable version", "\(error.localizedDescription) Turn off beta features again to retry.")
        }
    }
    #endif

    @objc private func closeToMenuBar(_ sender: Any?) {
        for window in NSApp.windows where window.isVisible && window.styleMask.contains(.closable) {
            window.close()
        }
        NSApp.setActivationPolicy(.accessory)
    }

    @objc private func checkForUpdates(_ sender: Any?) {
        guard Self.updatesConfigured else {
            NSWorkspace.shared.open(URL(string: "https://github.com/Bhron-LLC/ScreenFry/releases")!)
            return
        }
        #if canImport(Sparkle)
        // An update already downloaded in the background: install it now (Sparkle won't start
        // another check while it waits). ScreenFry reopens on the new version.
        if pendingInstall != nil {
            installPendingUpdate(force: true)
            return
        }
        // A background download is running with nothing to show; it installs on its own.
        if silentUpdateRunning, !updater.updater.canCheckForUpdates {
            showAlert("ScreenFry is already updating",
                      "It's downloading the newest version now and will install it in a moment.")
            return
        }
        // Sparkle's window: what's new, a download bar, then Install and Relaunch. It brings
        // forward an update it is already showing. In the menu bar (no window) ScreenFry isn't
        // the active app, so its "Checking…" and "You're up to date" windows could open behind
        // other apps and the check look endless: bring ScreenFry forward first.
        NSApp.activate(ignoringOtherApps: true)
        updater.checkForUpdates(sender)
        #endif
    }

    // MARK: Browser connection

    /// The bottom of a browser card: whether ScreenFry there has connected, and any reset.
    private func transferRows(_ browser: SettingsBrowser) -> [NSView] {
        let separator = NSBox()
        separator.boxType = .separator
        let status = helperLabel("")
        transferStatus[browser] = status
        let restore = button("Restore Previous Setup", #selector(restorePreviousSetup(_:)), primary: true)
        let dismiss = button("Not Now", #selector(dismissPreviousSetup(_:)), primary: false)
        restore.tag = SettingsBrowser.allCases.firstIndex(of: browser) ?? 0
        dismiss.tag = restore.tag
        let row = NSStackView(views: [restore, dismiss])
        row.spacing = 8
        row.isHidden = true
        restoreRows[browser] = row
        return [separator, status, row]
    }

    // MARK: Safari safety

    /// Keeps Safari on this app's copy of the ScreenFry extension (see SafariExtensionGuard),
    /// and says so when it had been moved to another copy.
    private func guardSafariExtension() {
        guard !Self.isTestCopy else { return }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard SafariExtensionGuard.claim() else { return }
            DispatchQueue.main.async {
                guard let self else { return }
                self.notice.stringValue = "Safari was using another copy of ScreenFry (a test build or an old copy), which can turn ScreenFry off there. It’s back on this one: if ScreenFry is off in Safari, turn it on again in Safari Settings → Extensions."
                self.notice.isHidden = false
            }
        }
    }

    @objc private func restorePreviousSetup(_ sender: NSButton) {
        let browser = SettingsBrowser.allCases[sender.tag]
        guard let lost = SetupKeeper.lost(browser) else { return }
        do {
            try SettingsTransfer.queueSetup(browser, code: lost.code, name: "your previous setup")
            SetupKeeper.forget(browser)
        } catch {
            showAlert("Couldn’t restore it", "ScreenFry couldn’t write the request for \(browser.name).")
        }
        refreshTransferStatus()
    }

    @objc private func dismissPreviousSetup(_ sender: NSButton) {
        SetupKeeper.forget(SettingsBrowser.allCases[sender.tag])
        refreshTransferStatus()
    }

    private func refreshTransferStatus() {
        loadoutsPanel.refresh()
        let relative = RelativeDateTimeFormatter()
        relative.unitsStyle = .full
        func ago(_ date: Date) -> String {
            Date().timeIntervalSince(date) < 60 ? "just now" : relative.localizedString(for: date, relativeTo: Date())
        }
        for (browser, label) in transferStatus {
            SetupKeeper.observe(browser)
            var lines: [String] = []
            if let checkIn = SettingsTransfer.checkIn(browser) {
                lines.append("ScreenFry in \(browser.name) last checked in \(ago(checkIn.at)).")
                switch browser == .chrome ? chromeState() : nil {
                case .updating:
                    lines.append("Updating to \(version): open/restart Chrome to complete. Restart Chrome above does it for you.")
                case .silent:
                    lines.append("It may be turned off, removed or in another Chrome profile. Turn it on at chrome://extensions, or add it again with the setup steps.")
                case .twoCopies:
                    lines.append("The Chrome Web Store’s copy and this app’s copy are both on, each with its own settings and time. Keep one and remove the other at chrome://extensions.")
                case .connected(_, fromStore: true):
                    lines.append("It’s the Chrome Web Store’s copy, so Chrome updates it when the store has a newer version.")
                default: break
                }
            } else {
                lines.append("Not connected yet. Open \(browser.name) with ScreenFry turned on; it checks in with this app about once a minute.")
            }
            if SettingsTransfer.pendingReset(browser) {
                lines.append("Reset waiting: ScreenFry in \(browser.name) restores its defaults the next time it checks in.")
            } else if let result = SettingsTransfer.lastResetResult(browser), let at = result.at,
                      Date().timeIntervalSince(at) < 3600 {
                lines.append(result.ok
                    ? "Reset to defaults \(ago(at))."
                    : "\(browser.name) didn’t reset: \(result.error ?? "unknown error")")
            }
            let lost = SetupKeeper.lost(browser)
            if let lost {
                lines.append("ScreenFry in \(browser.name) started over with empty storage, so its settings were lost. Restore the setup it had \(ago(lost.at))? It applies the next time ScreenFry there checks in.")
            }
            restoreRows[browser]?.isHidden = lost == nil
            label.stringValue = lines.joined(separator: " ")
        }
    }

    // MARK: Reset

    /// Restores ScreenFry's defaults in every connected browser, through each browser's own
    /// copy (only it can change its storage). A browser with a settings password refuses, so
    /// the password keeps protecting it: reset that one from its own Settings page instead.
    @objc private func resetAllData(_ sender: Any?) {
        let connected = transferBrowsers.filter { SettingsTransfer.checkIn($0) != nil }
        guard !connected.isEmpty else {
            showAlert("Nothing to reset yet", "No browser has connected to ScreenFry on this Mac. Open a browser with ScreenFry turned on, wait a minute, then try again.")
            return
        }
        let protected = connected.filter { SettingsTransfer.checkIn($0)?.passwordProtected == true }
        let names = connected.map(\.name).joined(separator: " and ")
        let confirm = NSAlert()
        confirm.messageText = "Reset ScreenFry in \(names)?"
        var detail = "Every website setting, window, limit, feed switch, goal and loadout (in the browsers and on this Mac), all usage and any settings password are erased, as if ScreenFry were just installed. This can’t be undone. Copy a share code first if you want to keep a setup."
        if !protected.isEmpty {
            detail += "\n\n\(protected.map(\.name).joined(separator: " and ")) has a settings password, so it won’t reset from here. Use Restore defaults in ScreenFry’s Settings there; it asks for the password."
        }
        confirm.informativeText = detail
        confirm.addButton(withTitle: "Reset All Data")
        confirm.addButton(withTitle: "Cancel")
        confirm.buttons[0].hasDestructiveAction = true
        guard confirm.runModal() == .alertFirstButtonReturn else { return }
        // This Mac's own loadouts go too, and presets still waiting for a browser.
        AppLoadouts.clear()
        AppPresets.clearPending()
        SetupKeeper.clear()
        loadoutsPanel.refresh()
        var failures: [String] = []
        for browser in connected {
            do {
                try SettingsTransfer.queueReset(browser)
            } catch {
                failures.append("\(browser.name): \(error.localizedDescription)")
            }
        }
        refreshTransferStatus()
        if !failures.isEmpty { showAlert("Couldn’t ask for a reset", failures.joined(separator: "\n")) }
    }

    private func showAlert(_ title: String, _ message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.runModal()
    }

    // MARK: Uninstall

    @objc private func uninstall(_ sender: Any?) {
        let alert = NSAlert()
        alert.messageText = "Uninstall ScreenFry?"
        alert.informativeText = """
        Keep Settings removes the app and its extensions’ files. Safari and Chrome keep \
        ScreenFry’s settings (and Safari keeps it switched on), so reinstalling picks them \
        up again.

        Erase Everything removes every trace: ScreenFry in Safari and Chrome first wipes \
        its settings, windows, usage and password (each browser is opened in the background \
        if it’s closed, and Chrome also removes the extension). You then switch ScreenFry off \
        in Safari’s settings, the one thing only you can do, and ScreenFry’s files and \
        preferences on this Mac are deleted.
        """
        alert.addButton(withTitle: "Keep Settings")
        alert.addButton(withTitle: "Erase Everything")
        alert.addButton(withTitle: "Cancel")
        alert.buttons[1].hasDestructiveAction = true
        let choice = alert.runModal()
        guard choice != .alertThirdButtonReturn else { return }
        guard choice == .alertSecondButtonReturn else {
            performUninstall(erase: false, erased: [])
            return
        }
        // Only ScreenFry inside each browser can clear that browser's storage, so ask every
        // browser it has connected from.
        let connected = transferBrowsers.filter { SettingsTransfer.checkIn($0) != nil }
        guard !connected.isEmpty else {
            finishErase(erased: [])
            return
        }
        eraseInBrowsers(connected) { [weak self] erased in
            guard let self else { return }
            let missing = connected.filter { !erased.contains($0) }
            guard !missing.isEmpty else { return self.finishErase(erased: erased) }
            let names = missing.map(\.name).joined(separator: " and ")
            let ask = NSAlert()
            ask.messageText = "\(names) didn’t answer"
            ask.informativeText = "ScreenFry’s settings in \(names) are only cleared by ScreenFry there, and it didn’t check in. Open \(names) with ScreenFry turned on and try again, or uninstall anyway and use Restore defaults in ScreenFry’s Settings there first next time."
            ask.addButton(withTitle: "Try Again")
            ask.addButton(withTitle: "Uninstall Anyway")
            ask.addButton(withTitle: "Cancel")
            switch ask.runModal() {
            case .alertFirstButtonReturn: self.uninstallEraseRetry(erased: erased, remaining: missing)
            case .alertSecondButtonReturn: self.finishErase(erased: erased)
            default: break
            }
        }
    }

    private func uninstallEraseRetry(erased: Set<SettingsBrowser>, remaining: [SettingsBrowser]) {
        // A second try uninstalls either way; the closing note says what was left.
        eraseInBrowsers(remaining) { [weak self] more in
            self?.finishErase(erased: erased.union(more))
        }
    }

    /// Hands each browser's ScreenFry the request to erase itself, starting a closed browser in
    /// the background so it checks in, then waits (up to a minute and a half) for each to pick
    /// it up. Chrome also removes the extension, so nothing stays on its Extensions page.
    private func eraseInBrowsers(_ browsers: [SettingsBrowser], _ done: @escaping (Set<SettingsBrowser>) -> Void) {
        for browser in browsers {
            SettingsTransfer.requestErase(browser)
            // Copies of a browser that other tools drive don't count: they never load ScreenFry.
            if !NSRunningApplication.runningApplications(withBundleIdentifier: browser.bundleID)
                .contains(where: Self.isUsersBrowser),
               let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: browser.bundleID) {
                let configuration = NSWorkspace.OpenConfiguration()
                configuration.activates = false
                configuration.hides = true
                NSWorkspace.shared.openApplication(at: app, configuration: configuration) { _, _ in }
            }
        }
        let names = browsers.map(\.name).joined(separator: " and ")
        let progress = NSAlert()
        progress.messageText = "Erasing ScreenFry in \(names)…"
        progress.informativeText = "ScreenFry in each browser wipes its settings the next time it checks in, within about a minute."
        let spinner = NSProgressIndicator(frame: NSRect(x: 0, y: 0, width: 24, height: 24))
        spinner.style = .spinning
        spinner.startAnimation(nil)
        progress.accessoryView = spinner
        progress.addButton(withTitle: "Skip")
        let started = Date()
        let answered = { Set(browsers.filter(SettingsTransfer.eraseSent)) }
        let timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] timer in
            guard let self else { return }
            if answered().count == browsers.count {
                timer.invalidate()
                // Give each browser a moment to finish before the app goes away.
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.window.endSheet(progress.window) }
            } else if Date().timeIntervalSince(started) > 90 {
                timer.invalidate()
                self.window.endSheet(progress.window)
            }
        }
        progress.beginSheetModal(for: window) { _ in
            timer.invalidate()
            done(answered())
        }
    }

    /// Erase Everything's last step before deleting files. Safari remembers which extensions
    /// were switched on, even after their app is deleted, in a folder no app may change, so
    /// a reinstall would start switched on. Only the user can switch it off: open Safari's
    /// Extensions settings and carry on by itself the moment ScreenFry is off. When Safari
    /// can't say (it sometimes doesn't answer), the step is shown anyway, and finishing while
    /// ScreenFry is still on asks first instead of passing silently.
    private func finishErase(erased: Set<SettingsBrowser>) {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionIdentifier) { [weak self] state, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                if state?.isEnabled == false { return self.performUninstall(erase: true, erased: erased) }
                self.openSafariSettings(nil)
                let progress = NSAlert()
                progress.messageText = "Last step: turn ScreenFry off in Safari"
                progress.informativeText = "Safari remembers which extensions you switched on, even after an app is deleted, and only you can change that. In Safari’s Extensions settings, uncheck ScreenFry. Uninstalling carries on by itself once it’s off, so a future install starts switched off."
                let spinner = NSProgressIndicator(frame: NSRect(x: 0, y: 0, width: 24, height: 24))
                spinner.style = .spinning
                spinner.startAnimation(nil)
                progress.accessoryView = spinner
                progress.addButton(withTitle: "Open Safari Settings")
                progress.addButton(withTitle: "Done")
                var finished = false
                let timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] timer in
                    guard let self else { return timer.invalidate() }
                    SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: self.extensionIdentifier) { state, _ in
                        DispatchQueue.main.async {
                            guard state?.isEnabled == false, !finished else { return }
                            finished = true
                            timer.invalidate()
                            self.window.endSheet(progress.window, returnCode: .alertSecondButtonReturn)
                        }
                    }
                }
                func show() {
                    progress.beginSheetModal(for: self.window) { [weak self] response in
                        guard let self else { return }
                        if response == .alertFirstButtonReturn {
                            // Reopen the settings and keep waiting.
                            self.openSafariSettings(nil)
                            DispatchQueue.main.async { show() }
                            return
                        }
                        if finished { return self.performUninstall(erase: true, erased: erased) }
                        // "Done" while Safari still has ScreenFry on (or won't say): check first.
                        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: self.extensionIdentifier) { state, _ in
                            DispatchQueue.main.async {
                                if state?.isEnabled == false {
                                    finished = true
                                    timer.invalidate()
                                    return self.performUninstall(erase: true, erased: erased)
                                }
                                let warn = NSAlert()
                                warn.messageText = state == nil
                                    ? "Is ScreenFry unchecked in Safari?"
                                    : "ScreenFry is still on in Safari"
                                warn.informativeText = "If it stays checked, Safari remembers it, and installing ScreenFry again starts with it already switched on."
                                warn.addButton(withTitle: "Go Back")
                                warn.addButton(withTitle: "Uninstall Anyway")
                                if warn.runModal() == .alertSecondButtonReturn {
                                    finished = true
                                    timer.invalidate()
                                    self.performUninstall(erase: true, erased: erased)
                                } else {
                                    show()
                                }
                            }
                        }
                    }
                }
                show()
            }
        }
    }

    private func performUninstall(erase: Bool, erased: Set<SettingsBrowser>) {
        // No more starting at login or menu bar icon once it's gone.
        try? LoginItem.set(false)
        menuBar?.remove()
        let fm = FileManager.default
        let home = fm.homeDirectoryForCurrentUser
        let id = Bundle.main.bundleIdentifier ?? "com.screenfry.ScreenFry"
        // Unregister the Safari extension first so Safari drops it right away.
        if let appex = Bundle.main.builtInPlugInsURL?.appendingPathComponent("ScreenFry Extension.appex") {
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/usr/bin/pluginkit")
            task.arguments = ["-r", appex.path]
            try? task.run()
            task.waitUntilExit()
        }
        var paths = [
            ChromeInstaller.folder.deletingLastPathComponent(), // Application Support/ScreenFry
            ChromeNativeHost.manifestURL,
        ]
        if erase {
            paths += [
                home.appendingPathComponent("Library/Caches/\(id)"),
                home.appendingPathComponent("Library/HTTPStorages/\(id)"),
                home.appendingPathComponent("Library/Saved Application State/\(id).savedState"),
                SettingsBrowser.safari.bridge.directory.deletingLastPathComponent(), // Safari's settings handoff
                // macOS may keep these extension folders; remove what it allows.
                home.appendingPathComponent("Library/Containers/\(extensionIdentifier)"),
                home.appendingPathComponent("Library/Application Scripts/\(extensionIdentifier)"),
            ]
            // Clearing the domain leaves an empty preferences file behind; remove it too.
            UserDefaults.standard.removePersistentDomain(forName: id)
            CFPreferencesAppSynchronize(id as CFString)
            paths.append(home.appendingPathComponent("Library/Preferences/\(id).plist"))
            // An installer disk still mounted would keep a copy of the app (and its Safari
            // extension) visible to macOS.
            for volume in fm.mountedVolumeURLs(includingResourceValuesForKeys: nil, options: [.skipHiddenVolumes]) ?? []
            where volume.path.hasPrefix("/Volumes/")
                && fm.fileExists(atPath: volume.appendingPathComponent("ScreenFry.app").path)
                && !Bundle.main.bundlePath.hasPrefix(volume.path + "/") {
                try? NSWorkspace.shared.unmountAndEjectDevice(at: volume)
            }
        }
        for path in paths where fm.fileExists(atPath: path.path) {
            try? fm.removeItem(at: path)
        }
        let chromeLeft = erase && !erased.contains(.chrome) && chromeIsInstalled
        if chromeLeft { openChromeExtensions(nil) }
        let erasedNames = erased.map(\.name).sorted().joined(separator: " and ")
        // macOS protects the Safari extension's own folder from every app; only Finder can
        // move it. Show it so the user can drag it to the Trash.
        let container = home.appendingPathComponent("Library/Containers/\(extensionIdentifier)")
        let containerLeft = erase && fm.fileExists(atPath: container.path)
        if containerLeft { NSWorkspace.shared.activateFileViewerSelecting([container]) }
        NSWorkspace.shared.recycle([Bundle.main.bundleURL]) { _, error in
            DispatchQueue.main.async {
                let done = NSAlert()
                let finder = containerLeft
                    ? " One last step: drag the selected “\(container.lastPathComponent)” folder in Finder to the Trash. macOS only lets you remove that one yourself."
                    : ""
                if let error {
                    done.messageText = "Almost done"
                    done.informativeText = "ScreenFry’s data was removed, but the app couldn’t move itself to the Trash (\(error.localizedDescription)). Drag ScreenFry from Applications to the Trash.\(finder)"
                } else {
                    done.messageText = containerLeft ? "Almost done" : "ScreenFry is uninstalled"
                    done.informativeText = !erase
                        ? "Reinstall any time; Safari and Chrome keep your ScreenFry settings."
                        : chromeLeft
                            ? "If ScreenFry is still on Chrome’s Extensions page, click Remove to delete its settings there.\(finder)"
                            : "ScreenFry was removed from this Mac\(erased.isEmpty ? "" : ", and its settings were wiped in \(erasedNames)").\(finder)"
                }
                done.runModal()
                NSApp.terminate(nil)
            }
        }
    }

    private func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.autoenablesItems = false
        let aboutItem = NSMenuItem(title: "About ScreenFry", action: #selector(showAbout(_:)), keyEquivalent: "")
        aboutItem.target = self
        appMenu.addItem(aboutItem)
        let update = NSMenuItem(title: "Check for Updates…", action: #selector(checkForUpdates(_:)), keyEquivalent: "")
        update.target = self
        appMenu.addItem(update)
        if Self.updatesConfigured {
            let (modeItem, modeItems) = Self.choiceMenu("Automatic Updates", ["Off", "Check for Updates", "Install Automatically"], target: self, action: #selector(modeChanged(_:)))
            appMenu.addItem(modeItem)
            let (channelItem, channelItems) = Self.choiceMenu("Update Channel", ["Stable", "Beta (Experimental)"], target: self, action: #selector(channelChanged(_:)))
            appMenu.addItem(channelItem)
            modeMenuItems = modeItems
            channelMenuItems = channelItems
            showUpdateState()
        }
        appMenu.addItem(.separator())
        let uninstallItem = NSMenuItem(title: "Uninstall ScreenFry…", action: #selector(uninstall(_:)), keyEquivalent: "")
        uninstallItem.target = self
        appMenu.addItem(uninstallItem)
        appMenu.addItem(.separator())
        // ⌘Q only closes the window: ScreenFry keeps running in the menu bar for updates (like
        // Karabiner's settings). Quitting for real is the menu bar icon's Quit, or this item.
        let close = NSMenuItem(title: "Close to Menu Bar", action: #selector(closeToMenuBar(_:)), keyEquivalent: "q")
        close.target = self
        appMenu.addItem(close)
        let quit = NSMenuItem(title: "Quit ScreenFry Completely", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
        appMenu.addItem(quit)
        appItem.submenu = appMenu
        // ⌘W closes the window in front, like its close button (the main window goes to the
        // menu bar).
        let fileItem = NSMenuItem()
        main.addItem(fileItem)
        let file = NSMenu(title: "File")
        file.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        fileItem.submenu = file
        let editItem = NSMenuItem()
        main.addItem(editItem)
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editItem.submenu = edit
        NSApp.mainMenu = main
    }
}

/// The "Installing…" panel while switching between beta and stable: what's happening, and a
/// bar that fills as the new version downloads (moving stripes while it's checked and unpacked).
private final class SwitchProgress {
    private let panel: NSPanel
    private let label = NSTextField(labelWithString: "")
    private let bar = NSProgressIndicator()

    init(_ text: String) {
        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 380, height: 104), styleMask: [.titled], backing: .buffered, defer: false)
        panel.title = "ScreenFry"
        label.stringValue = text
        label.font = .systemFont(ofSize: 13)
        label.lineBreakMode = .byTruncatingTail
        bar.style = .bar
        bar.minValue = 0
        bar.maxValue = 1
        bar.isIndeterminate = true
        bar.startAnimation(nil)
        let stack = NSStackView(views: [label, bar])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        panel.contentView?.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: panel.contentView!.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: panel.contentView!.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: panel.contentView!.trailingAnchor, constant: -20),
            bar.widthAnchor.constraint(equalTo: stack.widthAnchor),
            label.widthAnchor.constraint(equalTo: stack.widthAnchor),
        ])
        panel.center()
        panel.makeKeyAndOrderFront(nil)
    }

    /// Updates the text and the bar: a share done (0–1), or nil for moving stripes.
    func update(_ text: String, fraction: Double? = nil) {
        label.stringValue = text
        if let fraction {
            bar.isIndeterminate = false
            bar.doubleValue = fraction
        } else {
            bar.isIndeterminate = true
            bar.startAnimation(nil)
        }
    }

    func close() { panel.close() }
}

private final class FlippedSetupView: NSView {
    override var isFlipped: Bool { true }
}

extension AppDelegate {
    static let relaunchedAfterUpdateKey = "relaunchedAfterUpdate"

    static let lastRunVersionKey = "lastRunVersion"

    /// Installs a downloaded update now, unless the window is open (then when it closes, or
    /// when you click Update, which forces it and reopens ScreenFry with its window).
    func installPendingUpdate(force: Bool = false) {
        guard let install = pendingInstall, force || !inUse else { return }
        pendingInstall = nil
        let windowOpen = window?.isVisible == true
        if !force {
            // Reopen as it was: in the menu bar, or with the window behind your other apps.
            UserDefaults.standard.set(true, forKey: windowOpen ? Self.reopenWindowBehindKey : Self.relaunchedAfterUpdateKey)
        }
        install()
    }

    static let reopenWindowBehindKey = "reopenWindowBehindAfterUpdate"

    /// You're using ScreenFry: its window is open and it's the app in front. Background
    /// updates wait for that to end, so it never restarts under you.
    var inUse: Bool { window?.isVisible == true && NSApp.isActive }

    /// The window closed: look for an update now, since background checks wait while it's
    /// open (see `updater(_:mayPerform:)`). With automatic installs on, it installs right away.
    func checkSkippedUpdates() {
        #if canImport(Sparkle)
        guard Self.updatesConfigured, updater.updater.automaticallyDownloadsUpdates,
              updater.updater.canCheckForUpdates else { return }
        skippedCheck = false
        updater.updater.checkForUpdatesInBackground()
        #endif
    }
}

#if canImport(Sparkle)
/// Update notices: when Sparkle finds a newer version, the menu bar icon turns orange and its
/// menu offers the update. A check you start yourself still shows Sparkle's window; a
/// scheduled one only does when ScreenFry is in front ("gentle reminders"), since ScreenFry
/// mostly lives in the menu bar.
extension AppDelegate: SPUUpdaterDelegate, SPUStandardUserDriverDelegate {
    func updater(_ updater: SPUUpdater, didFindValidUpdate item: SUAppcastItem) {
        DispatchQueue.main.async { self.menuBar?.showUpdate(item.displayVersionString, beta: item.channel == "beta") }
    }

    /// Beta builds are tagged "beta" in the feed; only people with betas on see them.
    func allowedChannels(for updater: SPUUpdater) -> Set<String> {
        BetaChannel.enabled ? ["beta"] : []
    }

    func bestValidUpdate(in appcast: SUAppcast, for updater: SPUUpdater) -> SUAppcastItem? {
        BetaChannel.bestItem(in: appcast.items, hostBuild: AppVersion.build)
    }

    func standardUserDriverRequestsVersionDisplayer() -> SUVersionDisplay? {
        BetaVersionDisplay()
    }

    func updaterDidNotFindUpdate(_ updater: SPUUpdater) {
        DispatchQueue.main.async { self.menuBar?.showUpdate(nil) }
    }

    var supportsGentleScheduledUpdateReminders: Bool { true }

    /// With automatic installs on, a background check downloads and installs without asking,
    /// so it waits while you're using ScreenFry (window open and in front): it never restarts
    /// under you, and never sits on a downloaded update, which would stop it noticing newer
    /// ones. Switching to another app or closing the window checks straight away; a window left
    /// open behind other apps doesn't hold updates back. Check for Updates always works.
    func updater(_ updater: SPUUpdater, mayPerform updateCheck: SPUUpdateCheck) throws {
        let silent = updateCheck == .updatesInBackground && updater.automaticallyDownloadsUpdates
        if silent, inUse {
            skippedCheck = true
            throw NSError(domain: "ScreenFry", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "Waiting until ScreenFry isn't in use before updating in the background.",
            ])
        }
        silentUpdateRunning = silent
    }

    func updater(_ updater: SPUUpdater, didFinishUpdateCycleFor updateCheck: SPUUpdateCheck, error: Error?) {
        silentUpdateRunning = false
        DispatchQueue.main.async { self.showUpdateState() }
    }

    /// Remembers what's new in the version about to install, for the window that shows it after.
    func updater(_ updater: SPUUpdater, willInstallUpdate item: SUAppcastItem) {
        UpdatedWindow.remember(version: item.displayVersionString, notes: item.itemDescription, beta: item.channel == "beta")
    }

    /// "Install updates automatically": Sparkle has downloaded an update and would install it
    /// when ScreenFry quits, which a menu bar app hardly ever does. Install it now instead
    /// (ScreenFry closes, updates and reopens in the menu bar), or as soon as its window closes
    /// if it's open, so it never restarts while you're using it.
    func updater(
        _ updater: SPUUpdater,
        willInstallUpdateOnQuit item: SUAppcastItem,
        immediateInstallationBlock immediateInstallHandler: @escaping () -> Void
    ) -> Bool {
        DispatchQueue.main.async {
            self.pendingInstall = immediateInstallHandler
            self.menuBar?.showUpdate(item.displayVersionString, beta: item.channel == "beta")
            self.installPendingUpdate()
        }
        return true
    }

    func standardUserDriverShouldHandleShowingScheduledUpdate(
        _ update: SUAppcastItem, andInImmediateFocus immediateFocus: Bool
    ) -> Bool {
        immediateFocus
    }
}
#endif
