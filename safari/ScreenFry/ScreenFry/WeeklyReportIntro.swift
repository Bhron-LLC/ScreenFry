import AppKit

/// A one-time sheet introducing weekly reports, the first time the window opens after the
/// update that brought them (a fresh install skips it). The app never sees usage, so the
/// report itself opens in a browser's ScreenFry settings, where the time is counted.
enum WeeklyReportIntro {
    static let seenKey = "announcementWeeklyReportSeen"
    private static var sheet: NSWindow?
    private static var actions: Actions?

    static var seen: Bool { UserDefaults.standard.bool(forKey: seenKey) }
    static func markSeen() { UserDefaults.standard.set(true, forKey: seenKey) }

    /// `browsers`: those ScreenFry has checked in from, so the report has somewhere to open.
    static func show(over window: NSWindow, browsers: [SettingsBrowser], open: @escaping (SettingsBrowser) -> Void) {
        guard !seen, window.attachedSheet == nil else { return }
        markSeen()

        let bars = BarsView()
        bars.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([bars.widthAnchor.constraint(equalToConstant: 92), bars.heightAnchor.constraint(equalToConstant: 46)])

        let tag = NSTextField(labelWithString: "NEW")
        tag.font = .systemFont(ofSize: 10, weight: .bold)
        tag.textColor = BarsView.ember
        let title = NSTextField(labelWithString: "Your week, in perspective")
        title.font = .systemFont(ofSize: 17, weight: .semibold)
        let body = NSTextField(wrappingLabelWithString: "Hey, we’re introducing weekly summaries of your screen time.")
        body.font = .systemFont(ofSize: 13)
        body.alignment = .center
        let fine = NSTextField(wrappingLabelWithString: browsers.isEmpty
            ? "Each browser keeps its own report in ScreenFry’s settings, built from the time it already counts."
            : "It lives in ScreenFry’s settings in each browser. Your time never leaves the browser, not even for this app.")
        fine.font = .systemFont(ofSize: 11.5)
        fine.textColor = .secondaryLabelColor
        fine.alignment = .center
        [body, fine].forEach { $0.preferredMaxLayoutWidth = 280 }

        let handler = Actions(browsers: browsers, open: open)
        actions = handler
        var buttons: [NSButton] = browsers.enumerated().map { index, browser in
            let b = NSButton(title: browsers.count == 1 ? "See My Week" : "See My Week in \(browser.name)",
                             target: handler, action: #selector(Actions.openBrowser(_:)))
            b.tag = index
            b.bezelStyle = .rounded
            b.controlSize = .large
            if index == 0 { b.keyEquivalent = "\r" }
            return b
        }
        let later = NSButton(title: browsers.isEmpty ? "OK" : "Later", target: handler, action: #selector(Actions.close))
        later.bezelStyle = browsers.isEmpty ? .rounded : .inline
        later.isBordered = browsers.isEmpty
        later.controlSize = browsers.isEmpty ? .large : .regular
        later.keyEquivalent = browsers.isEmpty ? "\r" : "\u{1b}"
        if !browsers.isEmpty { later.contentTintColor = .secondaryLabelColor }
        buttons.append(later)
        buttons.forEach { b in
            b.translatesAutoresizingMaskIntoConstraints = false
            b.widthAnchor.constraint(equalToConstant: 260).isActive = true
        }

        let stack = NSStackView(views: [bars, tag, title, body, fine] + buttons)
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 6
        stack.setCustomSpacing(14, after: bars)
        stack.setCustomSpacing(4, after: tag)
        stack.setCustomSpacing(16, after: fine)
        stack.edgeInsets = NSEdgeInsets(top: 26, left: 30, bottom: 18, right: 30)
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.widthAnchor.constraint(equalToConstant: 340).isActive = true

        let sheet = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 340, height: 300), styleMask: [.titled], backing: .buffered, defer: false)
        sheet.contentView = stack
        sheet.setContentSize(stack.fittingSize)
        self.sheet = sheet
        window.beginSheet(sheet)
    }

    private final class Actions: NSObject {
        let browsers: [SettingsBrowser]
        let open: (SettingsBrowser) -> Void
        init(browsers: [SettingsBrowser], open: @escaping (SettingsBrowser) -> Void) {
            self.browsers = browsers
            self.open = open
        }
        @objc func openBrowser(_ sender: NSButton) {
            open(browsers[sender.tag])
            close()
        }
        @objc func close() {
            guard let sheet = WeeklyReportIntro.sheet else { return }
            sheet.sheetParent?.endSheet(sheet)
            WeeklyReportIntro.sheet = nil
            WeeklyReportIntro.actions = nil
        }
    }

    /// Seven small ember bars: a week at a glance.
    private final class BarsView: NSView {
        static let ember = NSColor(srgbRed: 0.957, green: 0.384, blue: 0.122, alpha: 1)
        override func draw(_ dirtyRect: NSRect) {
            let heights: [CGFloat] = [0.35, 0.6, 0.45, 0.85, 0.55, 1, 0.7]
            let gap: CGFloat = 5
            let width = (bounds.width - gap * 6) / 7
            for (i, h) in heights.enumerated() {
                let rect = NSRect(x: CGFloat(i) * (width + gap), y: 0, width: width, height: bounds.height * h)
                Self.ember.withAlphaComponent(i % 2 == 0 ? 0.55 : 1).setFill()
                NSBezierPath(roundedRect: rect, xRadius: 3, yRadius: 3).fill()
            }
        }
    }
}
