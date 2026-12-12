import Foundation

// The app and upload extension exchange only short-lived WebRTC negotiation data.
enum Shared {
    static let bundle = (Bundle.main.bundleIdentifier ?? "").replacingOccurrences(of: ".broadcast", with: "")
    static let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group." + bundle)
    static func put(_ name: String, _ value: String) throws {
        guard let dir = folder else { throw CocoaError(.fileNoSuchFile) }
        try Data(value.utf8).write(to: dir.appendingPathComponent(name), options: [.atomic,.completeFileProtection])
    }
    static func take(_ name: String) -> String? {
        guard let file = folder?.appendingPathComponent(name),
              let data = try? Data(contentsOf: file) else { return nil }
        try? FileManager.default.removeItem(at: file)
        return String(data: data, encoding: .utf8)
    }
}
