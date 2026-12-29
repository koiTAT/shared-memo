import Foundation
import CryptoKit

struct MemoFileService {
    static let documentName = "备忘录.txt"
    static let supportedDocumentExtensions: Set<String> = ["txt", "md"]

    let documentURL: URL
    let device: DeviceInfo
    let clock: () -> Date

    init(documentURL: URL, device: DeviceInfo = .iPhone, clock: @escaping () -> Date = Date.init) {
        self.documentURL = documentURL
        self.device = device
        self.clock = clock
    }

    var directoryURL: URL {
        documentURL.deletingLastPathComponent()
    }

    /// Locate the default `备忘录.txt` directly in the folder the user picked.
    static func resolveDocumentURL(in folder: URL) -> URL? {
        let candidate = folder.appendingPathComponent(documentName)
        return FileManager.default.fileExists(atPath: candidate.path) ? candidate : nil
    }

    static func displayPath(for url: URL) -> String {
        let marker = "com~apple~CloudDocs/"
        if let range = url.path.range(of: marker) {
            return "iCloud Drive/" + url.path[range.upperBound...]
        }
        return url.path
    }

    // MARK: - Multi-document discovery and creation

    static func isConflictCopyName(_ name: String) -> Bool {
        name.range(of: conflictPattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    static func documentDisplayName(for filename: String) -> String {
        (filename as NSString).deletingPathExtension
    }

    /// Return the folder the user picked when it contains at least one
    /// selectable file. Any folder name is accepted; no directory convention
    /// is required.
    static func resolveDocumentsFolder(in folder: URL) -> URL? {
        listFiles(in: folder).isEmpty ? nil : folder
    }

    /// Every top-level regular file except hidden files and conflict copies.
    /// Valid v3 `.txt` / `.md` files are `.memo`; other `.txt` / `.md` files are
    /// `.text`; `.docx` is previewable/importable; everything else is `.other`.
    static func listFiles(in folder: URL) -> [MemoDocumentInfo] {
        let fm = FileManager.default
        guard let entries = try? fm.contentsOfDirectory(
            at: folder,
            includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey],
            options: [.skipsHiddenFiles]
        ) else {
            return []
        }
        var files: [MemoDocumentInfo] = []
        for url in entries {
            let name = url.lastPathComponent
            guard !isConflictCopyName(name) else { continue }
            guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]),
                  values.isRegularFile == true else { continue }
            let size = values.fileSize ?? 0
            guard size <= 64 * 1024 * 1024 else { continue }
            let ext = url.pathExtension.lowercased()
            let displayName = documentDisplayName(for: name)
            let kind: MemoFileKind
            var title = displayName
            if supportedDocumentExtensions.contains(ext) {
                if size <= 8 * 1024 * 1024,
                   let data = try? Data(contentsOf: url),
                   let raw = String(data: data, encoding: .utf8),
                   let analysis = try? analyzeDocument(raw) {
                    kind = .memo
                    title = analysis.title
                } else {
                    kind = .text
                }
            } else if ext == "docx" {
                kind = .docx
            } else {
                kind = .other
            }
            files.append(MemoDocumentInfo(
                name: name,
                displayName: displayName,
                path: url.path,
                title: title,
                modifiedAt: values.contentModificationDate,
                kind: kind,
                size: size
            ))
        }
        let order: [MemoFileKind: Int] = [.memo: 0, .text: 1, .docx: 2, .other: 3]
        files.sort { lhs, rhs in
            if lhs.name == documentName { return rhs.name != documentName }
            if rhs.name == documentName { return false }
            let lk = order[lhs.kind] ?? 9
            let rk = order[rhs.kind] ?? 9
            if lk != rk { return lk < rk }
            return lhs.name.localizedStandardCompare(rhs.name) == .orderedAscending
        }
        return files
    }

    /// Valid v3 memo documents only (used for reminder scheduling and legacy
    /// callers that expect the multi-document memo list).
    static func listDocuments(in folder: URL) -> [MemoDocumentInfo] {
        listFiles(in: folder).filter { $0.kind == .memo }
    }

    static func fileURL(named name: String, in folder: URL) -> URL? {
        guard !name.isEmpty,
              name == (name as NSString).lastPathComponent,
              !name.contains("/"),
              !name.contains("\\"),
              !name.hasPrefix("."),
              !isConflictCopyName(name) else { return nil }
        let url = folder.appendingPathComponent(name)
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), !isDir.boolValue else { return nil }
        return url
    }

    /// A safe URL for an existing file or a not-yet-existing file (used when
    /// restoring a backup of a deleted document). Rejects directories.
    static func writableFileURL(named name: String, in folder: URL) -> URL? {
        guard !name.isEmpty,
              name == (name as NSString).lastPathComponent,
              !name.contains("/"),
              !name.contains("\\"),
              !name.hasPrefix("."),
              !isConflictCopyName(name) else { return nil }
        let url = folder.appendingPathComponent(name)
        var isDir: ObjCBool = false
        if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue { return nil }
        return url
    }

    /// Rename a file inside the authorized folder. Keeps the original extension
    /// when the user omits one; refuses to overwrite an existing file.
    static func renameFile(named oldName: String, to rawNewName: String, in folder: URL) throws -> String {
        guard let oldURL = fileURL(named: oldName, in: folder) else {
            throw MemoError.missingFile("找不到要重命名的文件：\(oldName)")
        }
        let trimmed = rawNewName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw MemoError.invalidInput("请输入新的文件名称。")
        }
        guard !trimmed.hasPrefix("."),
              !trimmed.contains("/"),
              !trimmed.contains("\\"),
              !trimmed.contains(":"),
              !trimmed.contains("\u{0000}") else {
            throw MemoError.invalidInput("文件名称不能包含 / \\ : 或以 . 开头。")
        }
        guard !isConflictCopyName(trimmed) else {
            throw MemoError.invalidInput("文件名称不能包含冲突副本标记。")
        }
        let oldExt = (oldName as NSString).pathExtension
        let newNS = trimmed as NSString
        let newExt = newNS.pathExtension
        let filename = newExt.isEmpty && !oldExt.isEmpty ? "\(trimmed).\(oldExt)" : trimmed
        guard filename.count <= 120 else {
            throw MemoError.invalidInput("文件名称不能超过 120 个字符。")
        }
        if filename == oldName { return oldName }
        let newURL = folder.appendingPathComponent(filename)
        guard !FileManager.default.fileExists(atPath: newURL.path) else {
            throw MemoError.invalidInput("同目录已有名为「\(filename)」的文件，未重命名。")
        }
        do {
            try FileManager.default.moveItem(at: oldURL, to: newURL)
            return filename
        } catch {
            throw MemoError.writeFailed("重命名失败：\(error.localizedDescription)")
        }
    }

    static func deleteFile(named name: String, in folder: URL) throws {
        guard let url = fileURL(named: name, in: folder) else {
            throw MemoError.missingFile("找不到要删除的文件：\(name)")
        }
        do {
            try FileManager.default.removeItem(at: url)
        } catch {
            throw MemoError.writeFailed("删除失败：\(error.localizedDescription)")
        }
    }

    static func documentURL(named name: String, in folder: URL) -> URL? {
        guard !name.isEmpty,
              name == (name as NSString).lastPathComponent,
              !name.contains("/"),
              !name.contains("\\"),
              !name.hasPrefix("."),
              supportedDocumentExtensions.contains((name as NSString).pathExtension.lowercased()),
              !isConflictCopyName(name) else { return nil }
        return fileURL(named: name, in: folder)
    }

    static func makeNewDocumentTemplate(title: String, device: DeviceInfo = .iPhone, now: Date = Date()) -> String {
        let stamp = formatLocalStamp(now)
        let date = formatLocalDate(now)
        return """
        # \(title)

        > 共享备忘录文档（v3）；同目录中的其他 .txt / .md 文件是独立文档，可在文档选择器切换。
        > 创建：\(stamp)｜设备：\(device.label)
        > 最后更新：\(date)　｜　文档版本：v3

        ## 一、基础规则（通用）

        - 本目录中的每份共享备忘录（.txt / .md）都是独立文档；在 App 或 DSH 插件顶部切换文档。每份文档各自维护编号、完成记录、变更日志和提醒，不跨文档混用编号。
        - 每份文档固定结构：一、基础规则（通用）；二、当前备忘记录（共 N 条）；三、用户对 AI 说的话（*）；四、已完成／已删除；五、变更日志（只追加）。
        - 写前先读：每次修改前重新读取当前文档最新版，并检查同目录下同名的冲突副本；不要拿旧副本整篇覆盖。
        - 新增记录另起编号；修改可在该条下追加「- 更新（日期）：…」；直接编辑会改写标题、正文要点和已有追加更新的文字（无撤销）；排序会移动整条记录；这些操作都会写入变更日志。
        - 编号 R1、R2… 稳定不变；新记录使用「R-日期-设备-序号」（设备码如 MAC / PC / IOS / AND）；不重排、不复用旧编号。
        - 完成：在「四、已完成／已删除」追加「编号｜完成｜时间｜设备｜标题」（标题为空时可省略「｜标题」），从第二节移除正文与追加更新；确认前提示不另存、无撤销。
        - 冲突取并集：两边都有新增 → 全部保留、按编号去重；同一编号状态冲突 → 以时间较新的操作为准并在日志留痕；绝不整份二选一。
        - 改动留痕：每次改动在「五、变更日志」追加：时间｜设备｜动作｜编号｜摘要。
        - 提醒：以「- 提醒：…」行保存在记录内，由 iPhone 本地通知调度；完成记录时自动取消。
        - 带（*）的语句是用户直接对 AI 说的话，记入第三节并优先回应；不带（*）的编号条目才是正式备忘记录。

        ## 二、当前备忘记录（共 0 条）

        （暂无）

        ## 三、用户对 AI 说的话（*）

        （暂无）

        ## 四、已完成／已删除

        （暂无）

        ## 五、变更日志（只追加）

        - \(stamp)｜\(device.label)｜创建｜—｜创建共享备忘录文档「\(title)」

        """
    }

    private static func normalizeNewDocumentName(_ rawName: String) throws -> (filename: String, stem: String) {
        let trimmed = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw MemoError.invalidInput("请输入文档名称。")
        }
        guard !trimmed.hasPrefix("."),
              !trimmed.contains("/"),
              !trimmed.contains("\\"),
              !trimmed.contains(":"),
              !trimmed.contains("\u{0000}") else {
            throw MemoError.invalidInput("文档名称不能包含 / \\ : 或以 . 开头。")
        }
        guard !isConflictCopyName(trimmed) else {
            throw MemoError.invalidInput("文档名称不能包含冲突副本标记。")
        }
        let nsName = trimmed as NSString
        let ext = nsName.pathExtension.lowercased()
        let hasSupportedExtension = ext == "txt" || ext == "md"
        let filename = hasSupportedExtension ? trimmed : trimmed + ".md"
        let stem = hasSupportedExtension ? nsName.deletingPathExtension : trimmed
        guard !stem.isEmpty, stem.count <= 80 else {
            throw MemoError.invalidInput("文档名称需为 1–80 个字符。")
        }
        return (filename, stem)
    }

    private static func normalizeDocumentTitle(_ title: String?, stem: String) throws -> String {
        let cleanTitle = (title ?? stem)
            .replacingOccurrences(of: "\r", with: " ")
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let finalTitle = cleanTitle.isEmpty ? stem : cleanTitle
        guard finalTitle.count <= 200 else {
            throw MemoError.invalidInput("文档标题不能超过 200 字。")
        }
        return finalTitle
    }

    static func createDocument(
        in folder: URL,
        named rawName: String,
        title: String? = nil,
        device: DeviceInfo = .iPhone,
        now: Date = Date()
    ) throws -> MemoDocumentInfo {
        let (filename, stem) = try normalizeNewDocumentName(rawName)
        let finalTitle = try normalizeDocumentTitle(title, stem: stem)
        let url = folder.appendingPathComponent(filename)
        guard !FileManager.default.fileExists(atPath: url.path) else {
            throw MemoError.invalidInput("同名文档已存在：\(filename)")
        }
        let template = makeNewDocumentTemplate(title: finalTitle, device: device, now: now)
        do {
            try template.write(to: url, atomically: true, encoding: .utf8)
        } catch {
            throw MemoError.writeFailed(error.localizedDescription)
        }
        return MemoDocumentInfo(
            name: filename,
            displayName: documentDisplayName(for: filename),
            path: url.path,
            title: finalTitle,
            modifiedAt: now
        )
    }

    /// Import extracted Word content as a new plain Markdown text file. The
    /// original `.docx` is never touched; the new file opens in the plain-text
    /// editor and does not get v3 record/reminder features.
    static func createImportedMarkdownDocument(
        in folder: URL,
        named rawName: String,
        content: String,
        title: String? = nil,
        now: Date = Date()
    ) throws -> MemoDocumentInfo {
        let (filename, stem) = try normalizeNewDocumentName(rawName)
        let finalTitle = try normalizeDocumentTitle(title, stem: stem)
        let body = content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else {
            throw MemoError.invalidInput("Word 文档里没有可导入的文字。")
        }
        let url = folder.appendingPathComponent(filename)
        guard !FileManager.default.fileExists(atPath: url.path) else {
            throw MemoError.invalidInput("同名文档已存在：\(filename)")
        }
        let text = "# \(finalTitle)\n\n> 从 Word 文档导入的纯文本；原 .docx 保留不动。\n\n\(body)\n"
        do {
            try text.write(to: url, atomically: true, encoding: .utf8)
        } catch {
            throw MemoError.writeFailed(error.localizedDescription)
        }
        return MemoDocumentInfo(
            name: filename,
            displayName: documentDisplayName(for: filename),
            path: url.path,
            title: finalTitle,
            modifiedAt: now,
            kind: .text,
            size: text.utf8.count
        )
    }

    /// Import extracted Word content as a new v3 memo document. Top-level
    /// headings become records, following lines become bullets, and every
    /// record gets an ID plus an `导入` log row. The source `.docx` is untouched.
    static func createImportedMemoDocument(
        in folder: URL,
        named rawName: String,
        title: String? = nil,
        sections: [ImportedSection],
        device: DeviceInfo = .iPhone,
        now: Date = Date()
    ) throws -> MemoDocumentInfo {
        let (filename, stem) = try normalizeNewDocumentName(rawName)
        let finalTitle = try normalizeDocumentTitle(title, stem: stem)
        let url = folder.appendingPathComponent(filename)
        guard !FileManager.default.fileExists(atPath: url.path) else {
            throw MemoError.invalidInput("同名文档已存在：\(filename)")
        }

        var chunks: [(title: String, lines: [String])] = []
        for section in sections {
            let lines = section.lines
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            guard !lines.isEmpty else { continue }
            var current: [String] = []
            var chars = 0
            var parts: [[String]] = []
            for line in lines {
                if !current.isEmpty && (current.count >= 180 || chars + line.count > 15_000) {
                    parts.append(current)
                    current = []
                    chars = 0
                }
                current.append(line)
                chars += line.count + 1
            }
            if !current.isEmpty { parts.append(current) }
            let cleanTitle = section.title
                .replacingOccurrences(of: "\r", with: " ")
                .replacingOccurrences(of: "\n", with: " ")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let baseTitle = cleanTitle.isEmpty ? "导入内容" : String(cleanTitle.prefix(100))
            for (index, part) in parts.enumerated() {
                chunks.append((index == 0 ? baseTitle : "\(baseTitle)（续）", part))
            }
        }
        guard !chunks.isEmpty else {
            throw MemoError.invalidInput("Word 文档里没有可导入的文字。")
        }

        let stamp = formatLocalStamp(now)
        let idDate = formatIDDate(now)
        var recordBlocks: [String] = []
        var logs: [String] = []
        for (index, chunk) in chunks.enumerated() {
            let id = "R-\(idDate)-\(device.id)-\(String(format: "%02d", index + 1))"
            let heading = "### \(id) — \(chunk.title)"
            let bullets = chunk.lines.map { line -> String in
                if line.range(of: #"^[-*]\s+"#, options: .regularExpression) != nil {
                    return line
                }
                return "- \(line)"
            }
            recordBlocks.append(([heading] + bullets).joined(separator: "\n"))
            logs.append("- \(stamp)｜\(device.label)｜导入｜\(id)｜\(chunk.title)")
        }

        let template = makeNewDocumentTemplate(title: finalTitle, device: device, now: now)
        let emptySection = "## 二、当前备忘记录（共 0 条）\n\n（暂无）\n"
        guard template.contains(emptySection) else {
            throw MemoError.invalidDocument("新文档模板结构异常，无法导入。")
        }
        let filledSection = "## 二、当前备忘记录（共 \(recordBlocks.count) 条）\n\n\(recordBlocks.joined(separator: "\n\n"))\n"
        var next = template.replacingOccurrences(of: emptySection, with: filledSection)
        if !next.hasSuffix("\n") { next += "\n" }
        next += logs.joined(separator: "\n") + "\n"

        let analysis: MemoAnalysis
        do {
            analysis = try analyzeDocument(next)
        } catch {
            throw MemoError.invalidInput("导入内容无法转换为有效的 v3 备忘录。")
        }
        guard analysis.snapshot().activeRecords.count == recordBlocks.count else {
            throw MemoError.invalidInput("导入内容无法转换为有效的 v3 备忘录。")
        }
        do {
            try next.write(to: url, atomically: true, encoding: .utf8)
        } catch {
            throw MemoError.writeFailed(error.localizedDescription)
        }
        return MemoDocumentInfo(
            name: filename,
            displayName: documentDisplayName(for: filename),
            path: url.path,
            title: finalTitle,
            modifiedAt: now,
            kind: .memo,
            size: next.utf8.count
        )
    }

    // MARK: - Reading and writing the single document

    private struct Snapshot {
        let raw: String
        let revision: String
        let modifiedAt: Date?
        let mode: Int?
    }

    private func sha256(_ text: String) -> String {
        let digest = SHA256.hash(data: Data(text.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    private func readSnapshot() throws -> Snapshot {
        let fm = FileManager.default
        guard fm.fileExists(atPath: documentURL.path) else {
            throw MemoError.missingFile(documentURL.path)
        }

        var coordinatorError: NSError?
        var coordinatedURL: URL?
        var readError: Error?
        var rawData: Data?
        let coordinator = NSFileCoordinator(filePresenter: nil)
        coordinator.coordinate(readingItemAt: documentURL, options: [], error: &coordinatorError) { url in
            coordinatedURL = url
            do {
                let values = try url.resourceValues(forKeys: [.fileSizeKey])
                if let size = values.fileSize, size > 8 * 1024 * 1024 {
                    readError = MemoError.readFailed("主文档超过 8 MiB，未读取。")
                    return
                }
                rawData = try Data(contentsOf: url)
            } catch {
                readError = error
            }
        }
        if let coordinatorError {
            throw MemoError.readFailed(coordinatorError.localizedDescription)
        }
        if let readError {
            if let memoError = readError as? MemoError { throw memoError }
            if (readError as NSError).code == NSFileReadNoSuchFileError {
                throw MemoError.missingFile(self.documentURL.path)
            }
            throw MemoError.readFailed(readError.localizedDescription)
        }
        guard let data = rawData, let raw = String(data: data, encoding: .utf8) else {
            throw MemoError.readFailed("文件不是有效的 UTF-8 文本。")
        }
        let finalURL = coordinatedURL ?? documentURL
        let values = try? finalURL.resourceValues(forKeys: [.contentModificationDateKey])
        return Snapshot(raw: raw, revision: sha256(raw), modifiedAt: values?.contentModificationDate, mode: nil)
    }

    private func writeAtomic(_ content: String) throws {
        var coordinatorError: NSError?
        var writeError: Error?
        let coordinator = NSFileCoordinator(filePresenter: nil)
        coordinator.coordinate(writingItemAt: documentURL, options: .forReplacing, error: &coordinatorError) { url in
            do {
                // `.atomic` creates a sibling temporary file and replaces the
                // document, so a reader never sees a half-written memo.
                try Data(content.utf8).write(to: url, options: .atomic)
            } catch {
                writeError = error
            }
        }
        if let coordinatorError {
            throw MemoError.writeFailed(coordinatorError.localizedDescription)
        }
        if let writeError {
            throw MemoError.writeFailed(writeError.localizedDescription)
        }
    }

    // MARK: - Conflict copies

    private static let conflictPattern = #"(?:conflict(?:ed)?(?:\s+copy)?|conflict\s+copy|冲突(?:副本|拷贝|版本)?)"#

    func scanConflictCopies() -> (copies: [ConflictCopy], token: String) {
        let fm = FileManager.default
        let base = documentURL.lastPathComponent
        let stem = (base as NSString).deletingPathExtension
        guard let entries = try? fm.contentsOfDirectory(
            at: directoryURL,
            includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey],
            options: [.skipsHiddenFiles]
        ) else {
            return ([], "")
        }
        var copies: [ConflictCopy] = []
        for url in entries {
            let name = url.lastPathComponent
            if name == base { continue }
            if !name.lowercased().contains(stem.lowercased()) { continue }
            guard name.range(of: Self.conflictPattern, options: [.regularExpression, .caseInsensitive]) != nil else { continue }
            guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]),
                  values.isRegularFile == true else { continue }
            let mtime = values.contentModificationDate ?? Date(timeIntervalSince1970: 0)
            let milliseconds = Int64((mtime.timeIntervalSince1970 * 1000).rounded())
            copies.append(ConflictCopy(
                name: name,
                path: url.path,
                size: values.fileSize ?? 0,
                modifiedAt: mtime,
                modifiedAtMilliseconds: milliseconds
            ))
        }
        copies.sort { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        guard !copies.isEmpty else { return ([], "") }
        let material = copies.map { "\($0.name)\u{0000}\($0.size)\u{0000}\($0.modifiedAtMilliseconds)" }.joined(separator: "\u{0001}")
        let token = String(sha256(material).prefix(32))
        return (copies, token)
    }

    private func conflictError(_ copies: [ConflictCopy], token: String) -> MemoError {
        .conflictCopies(copies: copies, token: token)
    }

    private func readConflictTexts(_ copies: [ConflictCopy]) -> [String] {
        var texts: [String] = []
        for copy in copies where copy.size <= 1024 * 1024 {
            if let data = try? Data(contentsOf: URL(fileURLWithPath: copy.path)),
               let text = String(data: data, encoding: .utf8) {
                texts.append(text)
            }
        }
        return texts
    }

    // MARK: - Public state and mutations

    private func makeState(
        snapshot: Snapshot,
        copies: [ConflictCopy],
        analysis: MemoAnalysis,
        now: Date
    ) -> MemoState {
        MemoState(
            documentURL: documentURL,
            path: documentURL.path,
            displayPath: Self.displayPath(for: documentURL),
            revision: snapshot.revision,
            modifiedAt: snapshot.modifiedAt,
            readAt: now,
            device: device,
            conflictCopies: copies,
            document: analysis.snapshot()
        )
    }

    func getState() throws -> MemoState {
        let now = clock()
        let snapshot = try readSnapshot()
        let conflicts = scanConflictCopies()
        let analysis = try analyzeDocument(snapshot.raw)
        return makeState(snapshot: snapshot, copies: conflicts.copies, analysis: analysis, now: now)
    }

    // MARK: - Plain text (.md / .txt that are not v3 memos)

    func readPlainTextDocument() throws -> PlainTextDocument {
        let snapshot = try readSnapshot()
        return PlainTextDocument(
            name: documentURL.lastPathComponent,
            path: documentURL.path,
            text: snapshot.raw,
            revision: snapshot.revision,
            modifiedAt: snapshot.modifiedAt
        )
    }

    func writePlainTextDocument(
        _ text: String,
        baseRevision: String?,
        ackToken: String? = nil
    ) throws -> PlainTextDocument {
        guard text.utf8.count <= 8 * 1024 * 1024 else {
            throw MemoError.invalidInput("文本文件超过 8 MiB，无法在 App 内保存。")
        }
        if text.contains("\u{0000}") {
            throw MemoError.invalidInput("内容包含无法保存的空字符。")
        }
        let snapshot = try readSnapshot()
        let conflicts = scanConflictCopies()
        if !conflicts.copies.isEmpty && ackToken != conflicts.token {
            throw conflictError(conflicts.copies, token: conflicts.token)
        }
        if let baseRevision, !baseRevision.isEmpty, baseRevision != snapshot.revision {
            throw MemoError.staleDocument
        }
        try writeAtomic(text)
        let after = try readSnapshot()
        guard after.raw == text else {
            throw MemoError.verificationFailed
        }
        return PlainTextDocument(
            name: documentURL.lastPathComponent,
            path: documentURL.path,
            text: after.raw,
            revision: after.revision,
            modifiedAt: after.modifiedAt
        )
    }

    func perform(action: MemoAction, baseRevision: String?, ackToken: String?) throws -> MemoMutationOutcome {
        for _ in 0..<3 {
            let snapshot = try readSnapshot()
            let conflicts = scanConflictCopies()
            if !conflicts.copies.isEmpty && ackToken != conflicts.token {
                throw conflictError(conflicts.copies, token: conflicts.token)
            }

            let analysis = try analyzeDocument(snapshot.raw)
            let rebased: Bool = {
                guard let baseRevision, !baseRevision.isEmpty else { return false }
                return baseRevision != snapshot.revision
            }()
            // Reordering and direct editing rewrite what the user is looking
            // at, so they must not be auto-replayed on a newer version the
            // user has not seen. Reload and ask them to review it first.
            switch action {
            case .reorder, .edit, .setAI:
                if rebased { throw MemoError.staleDocument }
            default:
                break
            }
            let now = clock()
            let plan = try planMutation(
                raw: snapshot.raw,
                action: action,
                options: MutationOptions(
                    now: now,
                    device: device,
                    rebased: rebased,
                    acknowledgedConflicts: !conflicts.copies.isEmpty,
                    reservedConflictTexts: readConflictTexts(conflicts.copies)
                )
            )

            // Completion deletes the record body. Never auto-replay it over a
            // newer version the user hasn't seen; reload and ask them to
            // confirm again. Add/update are safe to rebase because they append.
            if case .complete = action, plan.result.changed, rebased {
                throw MemoError.staleDocument
            }

            if !plan.result.changed {
                return MemoMutationOutcome(
                    result: plan.result,
                    state: makeState(snapshot: snapshot, copies: conflicts.copies, analysis: analysis, now: clock())
                )
            }

            // Narrow the race window: the revision and conflict-copy set must
            // still match right before replacement.
            let check = try readSnapshot()
            let checkConflicts = scanConflictCopies()
            if check.revision != snapshot.revision { continue }
            if !checkConflicts.copies.isEmpty && checkConflicts.token != ackToken {
                throw conflictError(checkConflicts.copies, token: checkConflicts.token)
            }

            try writeAtomic(plan.nextText)

            let after = try readSnapshot()
            let afterConflicts = scanConflictCopies()
            let afterAnalysis = try analyzeDocument(after.raw)
            guard after.raw == plan.nextText else {
                throw MemoError.verificationFailed
            }
            return MemoMutationOutcome(
                result: plan.result,
                state: makeState(snapshot: after, copies: afterConflicts.copies, analysis: afterAnalysis, now: clock())
            )
        }
        throw MemoError.writeRace
    }
}
