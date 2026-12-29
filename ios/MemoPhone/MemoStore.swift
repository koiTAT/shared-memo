import Foundation
import SwiftUI

@MainActor
final class MemoStore: ObservableObject {
    static weak var shared: MemoStore?

    @Published private(set) var folderURL: URL?
    @Published private(set) var state: MemoState?
    @Published private(set) var documents: [MemoDocumentInfo] = []
    @Published private(set) var selectedDocumentName: String?
    @Published private(set) var plainTextDocument: PlainTextDocument?
    @Published private(set) var isLoading = false
    @Published private(set) var loadError: String?
    @Published private(set) var favoriteNames: Set<String> = []
    @Published private(set) var recentNames: [String] = []
    @Published var pendingQuickAddText: String?
    @Published var notice: Notice?
    @Published var selectionError: String?

    private let defaults: UserDefaults
    private static let bookmarkKey = "sharedMemo.folderBookmark.v1"
    private static let selectedDocumentKey = "sharedMemo.selectedDocumentName.v1"
    private static let favoriteNamesKey = "sharedMemo.favoriteNames.v1"
    private static let recentNamesKey = "sharedMemo.recentNames.v1"
    private var isAccessingFolder = false
    private var isTestSeam = false
    private var pendingNotificationNotice: Notice?

    init(defaults: UserDefaults = .standard) {
        #if DEBUG
        // UI-test seam: point the app at a disposable folder inside its own
        // sandbox instead of the user's real iCloud memos. Only compiled into
        // Debug builds and only active when the environment variable is set.
        // Each disposable folder gets its own defaults and starts with clean
        // favorites/recent/selected state so tests stay independent.
        if let testFolder = ProcessInfo.processInfo.environment["SHAREDMEMO_TEST_FOLDER"],
           !testFolder.isEmpty,
           let suite = UserDefaults(suiteName: "sharedMemo.uiTest.\(testFolder)"),
           let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
            self.defaults = suite
            Self.shared = self
            favoriteNames = []
            recentNames = []
            suite.removeObject(forKey: Self.favoriteNamesKey)
            suite.removeObject(forKey: Self.recentNamesKey)
            suite.removeObject(forKey: Self.selectedDocumentKey)
            folderURL = documents.appendingPathComponent(testFolder, isDirectory: true)
            isTestSeam = true
            return
        }
        #endif
        self.defaults = defaults
        Self.shared = self
        favoriteNames = Set(defaults.stringArray(forKey: Self.favoriteNamesKey) ?? [])
        recentNames = defaults.stringArray(forKey: Self.recentNamesKey) ?? []
        restoreBookmark()
    }

    // MARK: - Folder access

    private func restoreBookmark() {
        guard let data = defaults.data(forKey: Self.bookmarkKey) else { return }
        var stale = false
        guard let url = try? URL(
            resolvingBookmarkData: data,
            options: [.withoutUI],
            relativeTo: nil,
            bookmarkDataIsStale: &stale
        ) else {
            defaults.removeObject(forKey: Self.bookmarkKey)
            return
        }
        let started = url.startAccessingSecurityScopedResource()
        guard MemoFileService.resolveDocumentsFolder(in: url) != nil else {
            if started { url.stopAccessingSecurityScopedResource() }
            return
        }
        folderURL = url
        isAccessingFolder = started
        if stale {
            try? saveBookmark(for: url)
        }
    }

    private func saveBookmark(for url: URL) throws {
        let data: Data
        do {
            data = try url.bookmarkData(
                options: [.minimalBookmark],
                includingResourceValuesForKeys: nil,
                relativeTo: nil
            )
        } catch {
            throw MemoError.bookmarkFailed(error.localizedDescription)
        }
        defaults.set(data, forKey: Self.bookmarkKey)
    }

    var documentsDirectoryURL: URL? {
        guard let folderURL else { return nil }
        return MemoFileService.resolveDocumentsFolder(in: folderURL) ?? folderURL
    }

    private var folderPath: String? {
        documentsDirectoryURL?.standardizedFileURL.path
    }

    var selectedDocument: MemoDocumentInfo? {
        documents.first(where: { $0.name == selectedDocumentName })
    }

    var selectedFile: MemoDocumentInfo? { selectedDocument }

    var selectedDocumentDisplayName: String {
        selectedDocument?.displayName
            ?? selectedDocumentName.map { MemoFileService.documentDisplayName(for: $0) }
            ?? "未选择文档"
    }

    func isFavorite(_ name: String) -> Bool {
        favoriteNames.contains(name)
    }

    func toggleFavorite(_ name: String) {
        if favoriteNames.contains(name) {
            favoriteNames.remove(name)
        } else {
            favoriteNames.insert(name)
        }
        defaults.set(Array(favoriteNames), forKey: Self.favoriteNamesKey)
    }

    func recordRecent(_ name: String) {
        guard !name.isEmpty else { return }
        var updated = recentNames.filter { $0 != name }
        updated.insert(name, at: 0)
        updated = Array(updated.prefix(8))
        guard updated != recentNames else { return }
        recentNames = updated
        defaults.set(updated, forKey: Self.recentNamesKey)
    }

    var favoriteDocuments: [MemoDocumentInfo] {
        documents.filter { favoriteNames.contains($0.name) }
    }

    var recentDocuments: [MemoDocumentInfo] {
        recentNames.compactMap { name in documents.first(where: { $0.name == name }) }
    }

    /// Handle `sharedmemo://add?text=...` links from Shortcuts, widgets, or
    /// the share extension. The home view consumes pendingQuickAddText and
    /// opens the add editor pre-filled.
    func handleDeepLink(_ url: URL) {
        guard url.scheme?.lowercased() == "sharedmemo",
              url.host?.lowercased() == "add" else { return }
        let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let text = components?.queryItems?.first(where: { $0.name == "text" })?.value ?? ""
        if selectedFile?.kind != .memo,
           let main = documents.first(where: { $0.name == MemoFileService.documentName && $0.kind == .memo })
            ?? documents.first(where: { $0.kind == .memo }) {
            selectDocument(name: main.name)
        }
        pendingQuickAddText = text
    }

    /// Notification actions can run while the app is backgrounded. UIKit does
    /// not allow us to drive SwiftUI/state restoration updates in that state,
    /// so completion results are queued and shown once the app is active.
    func flushPendingNotificationNotice() {
        guard let pending = pendingNotificationNotice else { return }
        pendingNotificationNotice = nil
        notice = pending
    }

    func selectFolder(_ url: URL) {
        selectionError = nil
        let started = url.startAccessingSecurityScopedResource()
        guard MemoFileService.resolveDocumentsFolder(in: url) != nil else {
            if started { url.stopAccessingSecurityScopedResource() }
            selectionError = "在所选文件夹里没有找到可读取的文件。请选择一个包含 .txt / .md / .docx 的 iCloud Drive 文件夹（例如「共享备忘录」）。"
            return
        }
        do {
            try saveBookmark(for: url)
        } catch {
            if started { url.stopAccessingSecurityScopedResource() }
            selectionError = (error as? MemoError)?.errorDescription ?? error.localizedDescription
            return
        }
        if isAccessingFolder, let old = folderURL, old != url {
            old.stopAccessingSecurityScopedResource()
        }
        folderURL = url
        isAccessingFolder = started
        state = nil
        plainTextDocument = nil
        documents = []
        selectedDocumentName = nil
        defaults.removeObject(forKey: Self.selectedDocumentKey)
        loadError = nil
        notice = nil
        Task { await ReminderCenter.shared.clearAll() }
        reload()
    }

    func resetFolder() {
        if isAccessingFolder, let folderURL {
            folderURL.stopAccessingSecurityScopedResource()
        }
        defaults.removeObject(forKey: Self.bookmarkKey)
        defaults.removeObject(forKey: Self.selectedDocumentKey)
        folderURL = nil
        isAccessingFolder = false
        state = nil
        plainTextDocument = nil
        documents = []
        selectedDocumentName = nil
        loadError = nil
        notice = nil
        selectionError = nil
        Task { await ReminderCenter.shared.clearAll() }
    }

    private func makeService() throws -> MemoFileService {
        guard let folder = documentsDirectoryURL,
              let name = selectedDocumentName,
              let documentURL = MemoFileService.fileURL(named: name, in: folder) else {
            throw MemoError.missingFile("尚未选择文件")
        }
        return MemoFileService(documentURL: documentURL, device: .iPhone)
    }

    var folderDisplayPath: String {
        guard let folder = documentsDirectoryURL else { return "—" }
        return MemoFileService.displayPath(for: folder)
    }

    // MARK: - Loading and document switching

    func bootstrap() {
        guard folderURL != nil, state == nil, plainTextDocument == nil, documents.isEmpty, !isLoading else { return }
        reload()
    }

    func reload(announce: Bool = false) {
        guard let folder = documentsDirectoryURL else { return }
        isLoading = true
        defer { isLoading = false }

        let docs = MemoFileService.listFiles(in: folder)
        documents = docs
        guard !docs.isEmpty else {
            selectedDocumentName = nil
            state = nil
            plainTextDocument = nil
            loadError = "所选文件夹里没有可读取的文件。"
            return
        }

        let saved = defaults.string(forKey: Self.selectedDocumentKey)
        let preferred = selectedDocumentName ?? saved
        let chosen = docs.first(where: { $0.name == preferred })?.name
            ?? docs.first(where: { $0.name == MemoFileService.documentName })?.name
            ?? docs.first(where: { $0.kind == .memo })?.name
            ?? docs[0].name
        selectedDocumentName = chosen
        recordRecent(chosen)

        guard let chosenFile = docs.first(where: { $0.name == chosen }),
              let url = MemoFileService.fileURL(named: chosen, in: folder) else {
            state = nil
            plainTextDocument = nil
            loadError = "找不到文档：\(chosen)"
            return
        }
        let displayName = chosenFile.displayName
        switch chosenFile.kind {
        case .memo:
            plainTextDocument = nil
            do {
                let fresh = try MemoFileService(documentURL: url, device: .iPhone).getState()
                state = fresh
                loadError = nil
                Task { await syncReminders() }
                if announce {
                    notice = Notice(kind: .info, message: "已重新读取「\(displayName)」（\(Self.clock(fresh.readAt))）。")
                }
            } catch let error as MemoError {
                state = nil
                loadError = error.errorDescription ?? "读取文档失败。"
            } catch {
                state = nil
                loadError = "读取文档失败：\(error.localizedDescription)"
            }
        case .text:
            state = nil
            do {
                let fresh = try MemoFileService(documentURL: url, device: .iPhone).readPlainTextDocument()
                plainTextDocument = fresh
                loadError = nil
                if announce {
                    notice = Notice(kind: .info, message: "已重新读取「\(displayName)」。")
                }
            } catch let error as MemoError {
                plainTextDocument = nil
                loadError = error.errorDescription ?? "读取文本失败。"
            } catch {
                plainTextDocument = nil
                loadError = "读取文本失败：\(error.localizedDescription)"
            }
        case .docx, .other:
            state = nil
            plainTextDocument = nil
            loadError = nil
            if announce {
                notice = Notice(kind: .info, message: "已打开「\(displayName)」。")
            }
        }
    }

    func selectDocument(name: String) {
        guard documents.contains(where: { $0.name == name }) else { return }
        selectedDocumentName = name
        if !isTestSeam {
            defaults.set(name, forKey: Self.selectedDocumentKey)
        }
        state = nil
        plainTextDocument = nil
        loadError = nil
        notice = nil
        reload()
    }

    func createDocument(name: String, title: String? = nil) -> Result<MemoDocumentInfo, MemoError> {
        do {
            guard let folder = documentsDirectoryURL else {
                throw MemoError.missingFile("尚未选择共享备忘录文件夹")
            }
            let info = try MemoFileService.createDocument(in: folder, named: name, title: title, device: .iPhone)
            documents = MemoFileService.listFiles(in: folder)
            selectedDocumentName = info.name
            if !isTestSeam {
                defaults.set(info.name, forKey: Self.selectedDocumentKey)
            }
            state = nil
            plainTextDocument = nil
            loadError = nil
            notice = nil
            reload()
            return .success(info)
        } catch let error as MemoError {
            return .failure(error)
        } catch {
            return .failure(.writeFailed(error.localizedDescription))
        }
    }

    enum ImportMode: String, CaseIterable, Identifiable {
        case memo
        case markdown

        var id: String { rawValue }

        var title: String {
            switch self {
            case .memo: return "v3 备忘录"
            case .markdown: return "Markdown 纯文本"
            }
        }
    }

    func importDocument(
        source: MemoDocumentInfo,
        name: String,
        title: String,
        mode: ImportMode,
        content: DocxExtractedContent
    ) -> Result<MemoDocumentInfo, MemoError> {
        do {
            guard let folder = documentsDirectoryURL else {
                throw MemoError.missingFile("尚未选择共享备忘录文件夹")
            }
            let info: MemoDocumentInfo
            switch mode {
            case .memo:
                info = try MemoFileService.createImportedMemoDocument(
                    in: folder,
                    named: name,
                    title: title,
                    sections: content.sections,
                    device: .iPhone
                )
            case .markdown:
                info = try MemoFileService.createImportedMarkdownDocument(
                    in: folder,
                    named: name,
                    content: DocxImporter.markdownBody(for: content),
                    title: title
                )
            }
            documents = MemoFileService.listFiles(in: folder)
            selectedDocumentName = info.name
            if !isTestSeam {
                defaults.set(info.name, forKey: Self.selectedDocumentKey)
            }
            state = nil
            plainTextDocument = nil
            loadError = nil
            notice = Notice(kind: .success, message: "已从「\(source.displayName)」导入为「\(info.displayName)」。原文件保留不动。")
            reload()
            return .success(info)
        } catch let error as MemoError {
            return .failure(error)
        } catch {
            return .failure(.writeFailed(error.localizedDescription))
        }
    }

    func savePlainText(text: String, ackToken: String? = nil) -> Result<PlainTextDocument, MemoError> {
        do {
            let service = try makeService()
            let beforeData = try? Data(contentsOf: service.documentURL)
            let updated = try service.writePlainTextDocument(
                text,
                baseRevision: plainTextDocument?.revision,
                ackToken: ackToken
            )
            if let beforeData, let name = selectedDocumentName, beforeData != Data(updated.text.utf8) {
                _ = BackupCenter.shared.recordBackup(documentName: name, folderPath: folderPath, action: "纯文本保存", data: beforeData)
            }
            plainTextDocument = updated
            loadError = nil
            notice = Notice(kind: .success, message: "已保存「\(selectedDocumentDisplayName)」。")
            return .success(updated)
        } catch let error as MemoError {
            if case .staleDocument = error {
                reload()
            } else if case .conflictCopies = error {
                reload()
            }
            return .failure(error)
        } catch {
            return .failure(.writeFailed(error.localizedDescription))
        }
    }

    // MARK: - Mutations

    func add(text: String, ackToken: String? = nil) -> Result<MemoMutationOutcome, MemoError> {
        perform(.add(text: text), ackToken: ackToken)
    }

    func update(id: String, text: String, ackToken: String? = nil) -> Result<MemoMutationOutcome, MemoError> {
        perform(.update(id: id, text: text), ackToken: ackToken)
    }

    func complete(id: String, ackToken: String? = nil) -> Result<MemoMutationOutcome, MemoError> {
        perform(.complete(id: id), ackToken: ackToken)
    }

    func reorder(ids: [String], ackToken: String? = nil) -> Result<MemoMutationOutcome, MemoError> {
        perform(.reorder(ids: ids), ackToken: ackToken)
    }

    func edit(id: String, title: String, body: String, updates: [MemoUpdate]? = nil, ackToken: String? = nil) -> Result<MemoMutationOutcome, MemoError> {
        perform(.edit(id: id, title: title, body: body, updates: updates), ackToken: ackToken)
    }

    func updateAIStatements(text: String, ackToken: String? = nil) -> Result<MemoMutationOutcome, MemoError> {
        perform(.setAI(text: text), ackToken: ackToken)
    }

    func backups(for documentName: String? = nil) -> [BackupEntry] {
        BackupCenter.shared.entries(for: documentName ?? selectedDocumentName, folderPath: folderPath)
    }

    /// All backups belonging to the currently authorized folder, including
    /// snapshots of files that were later deleted.
    func allBackups() -> [BackupEntry] {
        BackupCenter.shared.entries(for: nil, folderPath: folderPath)
    }

    /// Restore a local pre-write snapshot. The current content is backed up
    /// first, then the snapshot replaces the file and the store reloads it.
    func restoreBackup(_ entry: BackupEntry) -> Result<Void, MemoError> {
        do {
            guard let folder = documentsDirectoryURL else {
                throw MemoError.missingFile("尚未选择共享备忘录文件夹。")
            }
            if let entryFolder = entry.folderPath, entryFolder != folderPath {
                throw MemoError.invalidInput("这份备份属于另一个文件夹，不能恢复到当前文件夹。")
            }
            guard let url = MemoFileService.writableFileURL(named: entry.documentName, in: folder) else {
                throw MemoError.missingFile("无法恢复文件：\(entry.documentName)")
            }
            guard let content = BackupCenter.shared.content(for: entry) else {
                throw MemoError.readFailed("备份内容无法读取。")
            }
            let currentData = try? Data(contentsOf: url)
            if let currentData, currentData != Data(content.utf8) {
                _ = BackupCenter.shared.recordBackup(documentName: entry.documentName, folderPath: folderPath, action: "恢复前自动备份", data: currentData)
            }
            do {
                try Data(content.utf8).write(to: url, options: .atomic)
            } catch {
                throw MemoError.writeFailed(error.localizedDescription)
            }
            selectedDocumentName = entry.documentName
            if !isTestSeam {
                defaults.set(entry.documentName, forKey: Self.selectedDocumentKey)
            }
            state = nil
            plainTextDocument = nil
            loadError = nil
            notice = nil
            reload()
            if let loadError {
                return .failure(.invalidDocument(loadError))
            }
            notice = Notice(
                kind: .success,
                message: "已恢复「\(selectedDocumentDisplayName)」到 \(Self.stamp(entry.createdAt)) 的备份；恢复前的版本也已自动备份。"
            )
            return .success(())
        } catch let error as MemoError {
            return .failure(error)
        } catch {
            return .failure(.writeFailed(error.localizedDescription))
        }
    }

    func renameSelectedFile(to newName: String) -> Result<MemoDocumentInfo, MemoError> {
        guard let folder = documentsDirectoryURL, let oldName = selectedDocumentName else {
            return .failure(.missingFile("当前没有选中的文件。"))
        }
        do {
            let finalName = try MemoFileService.renameFile(named: oldName, to: newName, in: folder)
            BackupCenter.shared.renameDocument(from: oldName, to: finalName, folderPath: folderPath)
            if favoriteNames.contains(oldName) {
                favoriteNames.remove(oldName)
                favoriteNames.insert(finalName)
                defaults.set(Array(favoriteNames), forKey: Self.favoriteNamesKey)
            }
            recentNames = recentNames.map { $0 == oldName ? finalName : $0 }
            defaults.set(recentNames, forKey: Self.recentNamesKey)
            documents = MemoFileService.listFiles(in: folder)
            selectedDocumentName = finalName
            if !isTestSeam {
                defaults.set(finalName, forKey: Self.selectedDocumentKey)
            }
            state = nil
            plainTextDocument = nil
            loadError = nil
            reload()
            guard let info = documents.first(where: { $0.name == finalName }) else {
                return .failure(.missingFile("重命名后找不到文件：\(finalName)"))
            }
            notice = Notice(kind: .success, message: "已重命名为「\(info.displayName)」，历史备份已一并关联。")
            return .success(info)
        } catch let error as MemoError {
            return .failure(error)
        } catch {
            return .failure(.writeFailed(error.localizedDescription))
        }
    }

    func deleteSelectedFile() -> Result<Void, MemoError> {
        guard let folder = documentsDirectoryURL, let name = selectedDocumentName else {
            return .failure(.missingFile("当前没有选中的文件。"))
        }
        let displayName = selectedDocumentDisplayName
        do {
            if let url = MemoFileService.fileURL(named: name, in: folder),
               let data = try? Data(contentsOf: url), !data.isEmpty {
                _ = BackupCenter.shared.recordBackup(documentName: name, folderPath: folderPath, action: "删除前自动备份", data: data)
            }
            try MemoFileService.deleteFile(named: name, in: folder)
            if favoriteNames.remove(name) != nil {
                defaults.set(Array(favoriteNames), forKey: Self.favoriteNamesKey)
            }
            recentNames.removeAll { $0 == name }
            defaults.set(recentNames, forKey: Self.recentNamesKey)
            documents = MemoFileService.listFiles(in: folder)
            selectedDocumentName = nil
            if !isTestSeam {
                defaults.removeObject(forKey: Self.selectedDocumentKey)
            }
            state = nil
            plainTextDocument = nil
            loadError = nil
            reload()
            notice = Notice(kind: .success, message: "已删除「\(displayName)」；删除前的备份已保留在本机历史备份中。")
            return .success(())
        } catch let error as MemoError {
            return .failure(error)
        } catch {
            return .failure(.writeFailed(error.localizedDescription))
        }
    }

    /// Complete a record from a notification action without requiring the
    /// document to be selected first. Writes still go through the same v3
    /// planner and stale/conflict protection as the in-app button.
    func completeFromNotification(documentName: String, recordID: String) async {
        let appIsActive = UIApplication.shared.applicationState == .active
        guard let folder = documentsDirectoryURL,
              let url = MemoFileService.fileURL(named: documentName, in: folder) else {
            let failure = Notice(kind: .error, message: "从通知完成 \(recordID) 失败：找不到文件 \(documentName)。")
            if appIsActive { notice = failure } else { pendingNotificationNotice = failure }
            return
        }
        do {
            let service = MemoFileService(documentURL: url, device: .iPhone)
            let before = try? Data(contentsOf: url)
            let outcome = try service.perform(action: .complete(id: recordID), baseRevision: nil, ackToken: nil)
            if outcome.result.changed, let before {
                _ = BackupCenter.shared.recordBackup(documentName: documentName, folderPath: folderPath, action: "完成（通知）", data: before)
            }
            let success = Notice(
                kind: .success,
                message: "已从通知完成 \(recordID)（完成时间 \(outcome.result.time)）。"
            )
            if appIsActive {
                notice = success
                if selectedDocumentName == nil || selectedDocumentName == documentName {
                    reload()
                }
                await syncReminders()
            } else {
                pendingNotificationNotice = success
            }
        } catch let error as MemoError {
            let failure = Notice(
                kind: .error,
                message: "从通知完成 \(recordID) 失败：\(error.errorDescription ?? "请打开 App 处理。")"
            )
            if appIsActive {
                notice = failure
                if selectedDocumentName == documentName {
                    reload()
                }
                await syncReminders()
            } else {
                pendingNotificationNotice = failure
            }
        } catch {
            let failure = Notice(kind: .error, message: "从通知完成 \(recordID) 失败：\(error.localizedDescription)")
            if appIsActive { notice = failure } else { pendingNotificationNotice = failure }
        }
    }

    /// Request notification permission when a reminder is being saved, then
    /// write the reminder line into the memo and reschedule local notifications.
    func setReminder(recordID: String, reminder: MemoReminder?, ackToken: String? = nil) async -> Result<MemoMutationOutcome, MemoError> {
        if reminder != nil {
            let authorized = await ReminderCenter.shared.ensureAuthorized()
            guard authorized else { return .failure(.notificationsDenied) }
        }
        let result = perform(.setReminder(id: recordID, reminder: reminder), ackToken: ackToken)
        switch result {
        case .success(let outcome):
            if outcome.result.changed {
                if let reminder {
                    notice = Notice(kind: .success, message: "已为 \(recordID) 设置提醒：\(reminder.displayText)，并写入变更日志。")
                } else {
                    notice = Notice(kind: .success, message: "已移除 \(recordID) 的提醒，并写入变更日志。")
                }
            } else {
                notice = Notice(kind: .info, message: reminder == nil ? "\(recordID) 原本就没有提醒。" : "提醒没有变化。")
            }
            await syncReminders()
            return .success(outcome)
        case .failure(let error):
            await syncReminders()
            return .failure(error)
        }
    }

    /// Sync local notifications for every memo document in the folder so that
    /// switching documents never cancels reminders belonging to another one.
    private func syncReminders() async {
        guard let folder = documentsDirectoryURL else { return }
        let docs = MemoFileService.listDocuments(in: folder)
        guard !docs.isEmpty else { return }
        var payload: [(name: String, records: [MemoRecord])] = []
        for doc in docs {
            if doc.name == selectedDocumentName, let state {
                payload.append((doc.name, state.document.activeRecords))
            } else if let url = MemoFileService.documentURL(named: doc.name, in: folder),
                      let docState = try? MemoFileService(documentURL: url, device: .iPhone).getState() {
                payload.append((doc.name, docState.document.activeRecords))
            }
        }
        if let failure = await ReminderCenter.shared.syncAll(documents: payload) {
            notice = Notice(kind: .warning, message: "提醒已写入文档，但系统未能调度通知：\(failure)")
        }
    }

    private func refreshStateAfterFailure() {
        if let service = try? makeService(), let fresh = try? service.getState() {
            state = fresh
            Task { await syncReminders() }
        }
    }

    private func perform(_ action: MemoAction, ackToken: String?) -> Result<MemoMutationOutcome, MemoError> {
        do {
            let service = try makeService()
            let beforeData = try? Data(contentsOf: service.documentURL)
            let outcome = try service.perform(
                action: action,
                baseRevision: state?.revision,
                ackToken: ackToken
            )
            if outcome.result.changed, let beforeData, let name = selectedDocumentName {
                _ = BackupCenter.shared.recordBackup(
                    documentName: name,
                    folderPath: folderPath,
                    action: Self.backupActionLabel(for: outcome.result.op),
                    data: beforeData
                )
            }
            state = outcome.state
            loadError = nil
            notice = successNotice(for: outcome.result)
            Task { await syncReminders() }
            return .success(outcome)
        } catch let error as MemoError {
            switch error {
            case .staleDocument, .conflictCopies, .recordNotFound, .recordClosed:
                refreshStateAfterFailure()
            default:
                break
            }
            return .failure(error)
        } catch {
            return .failure(.writeFailed(error.localizedDescription))
        }
    }

    private func successNotice(for result: MemoMutationResult) -> Notice {
        switch result.op {
        case "add":
            if result.rebased {
                return Notice(kind: .success, message: "文档已有新版本；已重读合并后新增 \(result.id)，更新「共 N 条」并写入变更日志。")
            }
            return Notice(kind: .success, message: "已新增 \(result.id)，更新「共 N 条」并追加变更日志。")
        case "update":
            if result.rebased {
                return Notice(kind: .success, message: "文档已有新版本；已重读合并后向 \(result.id) 追加更新，并写入变更日志。")
            }
            return Notice(kind: .success, message: "已向 \(result.id) 追加更新，并追加变更日志。")
        case "complete":
            if result.alreadyCompleted {
                return Notice(kind: .info, message: "\(result.id) 已在最新文档中标记完成，无需重复写入。")
            }
            return Notice(kind: .success, message: "已将 \(result.id) 标记完成（完成时间 \(result.time)）：从第二节移出，保留完成行与变更日志。")
        case "reorder":
            if !result.changed {
                return Notice(kind: .info, message: "记录顺序没有变化。")
            }
            return Notice(kind: .success, message: "已调整记录顺序，并写入变更日志。")
        case "edit":
            if !result.changed {
                return Notice(kind: .info, message: "\(result.id) 的标题和正文没有变化。")
            }
            return Notice(kind: .success, message: "已更新 \(result.id) 的内容，并写入变更日志。")
        case "ai":
            if !result.changed {
                return Notice(kind: .info, message: "「对 AI 说的话」没有变化。")
            }
            return Notice(kind: .success, message: "已更新「对 AI 说的话（*）」，并写入变更日志。")
        default:
            return Notice(kind: .success, message: "已保存。")
        }
    }

    private static func backupActionLabel(for op: String) -> String {
        switch op {
        case "add": return "新增"
        case "update": return "追加更新"
        case "complete": return "完成"
        case "reorder": return "排序"
        case "edit": return "直接编辑"
        case "reminder": return "提醒"
        case "ai": return "编辑对 AI 说的话"
        default: return "修改"
        }
    }

    static func clock(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "zh_CN")
        formatter.dateFormat = "HH:mm:ss"
        return formatter.string(from: date)
    }

    static func stamp(_ date: Date?) -> String {
        guard let date else { return "—" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "zh_CN")
        formatter.dateFormat = "M月d日 HH:mm"
        return formatter.string(from: date)
    }
}
