import AppIntents
import Foundation

enum SharedMemoQuickAddError: LocalizedError {
    case notConfigured
    case noDocument
    case empty
    case failed(String)

    var errorDescription: String? {
        switch self {
        case .notConfigured:
            return "请先打开共享备忘录，完成 iCloud 文件夹授权。"
        case .noDocument:
            return "当前文件夹里没有可用的 v3 共享备忘录文档。"
        case .empty:
            return "内容不能为空。"
        case .failed(let message):
            return message
        }
    }
}

/// Shared append implementation used by Shortcuts/App Intents. It follows the
/// same v3 planner and pre-write backup rules as the in-app add button.
enum SharedMemoQuickAdd {
    struct Outcome {
        let id: String
        let documentName: String
        let time: String
    }

    static func add(text: String) throws -> Outcome {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw SharedMemoQuickAddError.empty }

        let defaults = UserDefaults.standard
        guard let data = defaults.data(forKey: "sharedMemo.folderBookmark.v1") else {
            throw SharedMemoQuickAddError.notConfigured
        }
        var stale = false
        let folderURL: URL
        do {
            folderURL = try URL(
                resolvingBookmarkData: data,
                options: [.withoutUI],
                relativeTo: nil,
                bookmarkDataIsStale: &stale
            )
        } catch {
            throw SharedMemoQuickAddError.notConfigured
        }
        let started = folderURL.startAccessingSecurityScopedResource()
        defer { if started { folderURL.stopAccessingSecurityScopedResource() } }
        guard let folder = MemoFileService.resolveDocumentsFolder(in: folderURL) else {
            throw SharedMemoQuickAddError.notConfigured
        }
        let docs = MemoFileService.listDocuments(in: folder)
        let saved = defaults.string(forKey: "sharedMemo.selectedDocumentName.v1")
        let chosen = docs.first(where: { $0.name == saved })?.name
            ?? docs.first(where: { $0.name == MemoFileService.documentName })?.name
            ?? docs.first?.name
        guard let chosen, let fileURL = MemoFileService.fileURL(named: chosen, in: folder) else {
            throw SharedMemoQuickAddError.noDocument
        }
        do {
            let service = MemoFileService(documentURL: fileURL, device: .iPhone)
            let before = try? Data(contentsOf: fileURL)
            let outcome = try service.perform(action: .add(text: trimmed), baseRevision: nil, ackToken: nil)
            if outcome.result.changed, let before {
                _ = BackupCenter.shared.recordBackup(
                    documentName: chosen,
                    folderPath: folder.standardizedFileURL.path,
                    action: "快捷指令新增",
                    data: before
                )
            }
            return Outcome(id: outcome.result.id, documentName: chosen, time: outcome.result.time)
        } catch let error as MemoError {
            throw SharedMemoQuickAddError.failed(error.errorDescription ?? "写入失败。")
        }
    }
}

struct AddToSharedMemoIntent: AppIntent {
    static var title: LocalizedStringResource = "添加到共享备忘录"
    static var description: IntentDescription = IntentDescription("在当前共享备忘录文档中追加一条新记录，不需要先打开 App。")
    static var openAppWhenRun: Bool = false

    @Parameter(title: "内容", requestValueDialog: "要记下什么？")
    var text: String

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let outcome = try SharedMemoQuickAdd.add(text: text)
        let displayName = MemoFileService.documentDisplayName(for: outcome.documentName)
        return .result(dialog: "已添加到「\(displayName)」：\(outcome.id)")
    }
}

struct SharedMemoShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddToSharedMemoIntent(),
            phrases: [
                "用 \(.applicationName) 记一条",
                "添加到 \(.applicationName)",
            ],
            shortTitle: "快速新增",
            systemImageName: "note.text"
        )
    }
}
