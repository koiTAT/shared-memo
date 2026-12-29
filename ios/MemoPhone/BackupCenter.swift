import Foundation

struct BackupEntry: Codable, Identifiable, Equatable {
    let id: String
    let documentName: String
    let folderPath: String?
    let action: String
    let createdAt: Date
    let byteCount: Int
}

/// Local, automatic pre-write snapshots. Backups live in the app's sandbox
/// (Application Support), never in the iCloud folder, and are capped per
/// document so they stay small.
final class BackupCenter {
    static let shared = BackupCenter()
    static let maxPerDocument = 20

    let directoryURL: URL
    private var indexURL: URL { directoryURL.appendingPathComponent("index.json") }
    private var cache: [BackupEntry]?

    init(directoryURL: URL? = nil) {
        if let directoryURL {
            self.directoryURL = directoryURL
        } else {
            let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
                ?? URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
            self.directoryURL = base.appendingPathComponent("SharedMemoBackups", isDirectory: true)
        }
        try? FileManager.default.createDirectory(at: self.directoryURL, withIntermediateDirectories: true)
    }

    private func contentURL(for id: String) -> URL {
        directoryURL.appendingPathComponent("\(id).bak")
    }

    private func loadIndex() -> [BackupEntry] {
        if let cache { return cache }
        guard let data = try? Data(contentsOf: indexURL),
              let entries = try? JSONDecoder().decode([BackupEntry].self, from: data) else {
            cache = []
            return []
        }
        cache = entries
        return entries
    }

    private func saveIndex(_ entries: [BackupEntry]) {
        cache = entries
        if let data = try? JSONEncoder().encode(entries) {
            try? data.write(to: indexURL, options: .atomic)
        }
    }

    /// Save the current bytes before a write. Returns nil only if the backup
    /// file could not be written; the caller's write should still proceed.
    @discardableResult
    func recordBackup(documentName: String, folderPath: String? = nil, action: String, data: Data, at date: Date = Date()) -> BackupEntry? {
        let entry = BackupEntry(
            id: UUID().uuidString,
            documentName: documentName,
            folderPath: folderPath,
            action: action,
            createdAt: date,
            byteCount: data.count
        )
        do {
            try data.write(to: contentURL(for: entry.id), options: .atomic)
        } catch {
            return nil
        }
        var entries = loadIndex()
        entries.append(entry)
        entries = pruned(entries)
        saveIndex(entries)
        return entry
    }

    private func pruned(_ entries: [BackupEntry]) -> [BackupEntry] {
        var keep: [BackupEntry] = []
        var counts: [String: Int] = [:]
        for entry in entries.sorted(by: { $0.createdAt > $1.createdAt }) {
            let scope = "\(entry.folderPath ?? "")\u{0000}\(entry.documentName)"
            let count = counts[scope, default: 0]
            if count < Self.maxPerDocument {
                keep.append(entry)
                counts[scope] = count + 1
            }
        }
        let keepIDs = Set(keep.map(\.id))
        let allIDs = Set(entries.map(\.id))
        for id in allIDs.subtracting(keepIDs) {
            try? FileManager.default.removeItem(at: contentURL(for: id))
        }
        return keep.sorted(by: { $0.createdAt > $1.createdAt })
    }

    func entries(for documentName: String? = nil, folderPath: String? = nil) -> [BackupEntry] {
        let entries = loadIndex().sorted(by: { $0.createdAt > $1.createdAt })
        return entries.filter { entry in
            if let documentName, entry.documentName != documentName { return false }
            if let folderPath, let entryFolder = entry.folderPath, entryFolder != folderPath { return false }
            return true
        }
    }

    func latestEntry(for documentName: String, folderPath: String? = nil) -> BackupEntry? {
        entries(for: documentName, folderPath: folderPath).first
    }

    /// Keep backup history reachable after a file is renamed.
    func renameDocument(from oldName: String, to newName: String, folderPath: String? = nil) {
        guard oldName != newName else { return }
        let entries = loadIndex().map { entry -> BackupEntry in
            guard entry.documentName == oldName else { return entry }
            if let folderPath, let entryFolder = entry.folderPath, entryFolder != folderPath { return entry }
            return BackupEntry(
                id: entry.id,
                documentName: newName,
                folderPath: entry.folderPath,
                action: entry.action,
                createdAt: entry.createdAt,
                byteCount: entry.byteCount
            )
        }
        saveIndex(entries)
    }

    func content(for entry: BackupEntry) -> String? {
        guard let data = try? Data(contentsOf: contentURL(for: entry.id)) else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
