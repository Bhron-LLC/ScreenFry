import Foundation

/// The download keeps its existing Chrome setup; the App Store edition uses the Web Store.
enum Flavor: String {
    case developer
    case appStore = "appstore"
    static let current = Flavor(rawValue: Bundle.main.object(forInfoDictionaryKey: "ScreenFryChannel") as? String ?? "") ?? .developer
    var usesChromeWebStore: Bool { self == .appStore }
    static let chromeWebStoreURL = URL(string: "https://chromewebstore.google.com/detail/\(ChromeNativeHost.storeExtensionID)")!
}

/// The App Sandbox redirects homeDirectoryForCurrentUser into the app's container.
enum Home {
    static var real: URL {
        if let dir = getpwuid(getuid())?.pointee.pw_dir {
            return URL(fileURLWithPath: String(cString: dir), isDirectory: true)
        }
        return FileManager.default.homeDirectoryForCurrentUser
    }
}
