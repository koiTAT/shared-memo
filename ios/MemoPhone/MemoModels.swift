import Foundation

/// The fixed identity the iPhone app writes to the shared v3 document.
struct DeviceInfo: Equatable {
    let id: String
    let label: String

    static let iPhone = DeviceInfo(id: "IOS", label: "iPhone")
}

struct MemoItem: Identifiable, Equatable {
    enum Kind: Equatable {
        case item
        case update(date: String)
    }

    let id = UUID()
    let kind: Kind
    let text: String
}

/// An appended update block inside a record. `text` is the editable text;
/// continuation lines are stored with `\n` and rendered as indented bullets.
struct MemoUpdate: Identifiable, Equatable {
    let id: UUID
    let date: String
    var text: String

    init(id: UUID = UUID(), date: String, text: String) {
        self.id = id
        self.date = date
        self.text = text
    }
}

/// A structured reminder line stored inside a record:
/// `- 提醒：2026-12-22 18:00（一次）`
/// `- 提醒：每天 18:00`
/// `- 提醒：每周三 18:00`
///
/// The line lives in the memo itself so Mac and Windows DSH can see it; the
/// iPhone app is responsible for scheduling the actual local notification.
struct MemoReminder: Equatable, Codable {
    enum Rule: Equatable, Codable {
        case once(year: Int, month: Int, day: Int, hour: Int, minute: Int)
        case daily(hour: Int, minute: Int)
        case weekly(weekday: Int, hour: Int, minute: Int)
    }

    let rule: Rule

    static let weekdayNames = ["日", "一", "二", "三", "四", "五", "六"]

    init(rule: Rule) {
        self.rule = rule
    }

    /// Parse a bullet line. Returns nil for ordinary content lines so callers
    /// can safely treat non-reminder lines as normal items.
    init?(line raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        guard let contentMatch = Self.match(trimmed, #"^[-*]\s+(.+)$"#),
              let content = contentMatch.first else { return nil }
        let text = content.trimmingCharacters(in: .whitespaces)
        guard let bodyMatch = Self.match(text, #"^提醒\s*[：:]\s*(.+)$"#),
              let body = bodyMatch.first else { return nil }

        if let m = Self.match(body, #"^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})(?:\s*[（(]\s*一次\s*[）)])?$"#),
           m.count == 5,
           let year = Int(m[0]), let month = Int(m[1]), let day = Int(m[2]),
           let hour = Int(m[3]), let minute = Int(m[4]),
           (1...12).contains(month), (1...31).contains(day),
           (0...23).contains(hour), (0...59).contains(minute) {
            self.rule = .once(year: year, month: month, day: day, hour: hour, minute: minute)
            return
        }
        if let m = Self.match(body, #"^每天\s*(\d{1,2}):(\d{2})$"#),
           m.count == 2,
           let hour = Int(m[0]), let minute = Int(m[1]),
           (0...23).contains(hour), (0...59).contains(minute) {
            self.rule = .daily(hour: hour, minute: minute)
            return
        }
        if let m = Self.match(body, #"^每周([一二三四五六日天])\s*(\d{1,2}):(\d{2})$"#),
           m.count == 3,
           let weekday = Self.weekdayNumber(m[0]),
           let hour = Int(m[1]), let minute = Int(m[2]),
           (0...23).contains(hour), (0...59).contains(minute) {
            self.rule = .weekly(weekday: weekday, hour: hour, minute: minute)
            return
        }
        return nil
    }

    var displayText: String {
        switch rule {
        case .once(let year, let month, let day, let hour, let minute):
            return "\(year)-\(Self.pad(month))-\(Self.pad(day)) \(Self.pad(hour)):\(Self.pad(minute))（一次）"
        case .daily(let hour, let minute):
            return "每天 \(Self.pad(hour)):\(Self.pad(minute))"
        case .weekly(let weekday, let hour, let minute):
            return "每周\(weekdayLabel(weekday)) \(Self.pad(hour)):\(Self.pad(minute))"
        }
    }

    var lineText: String {
        "- 提醒：\(displayText)"
    }

    var isRepeating: Bool {
        switch rule {
        case .once: return false
        case .daily, .weekly: return true
        }
    }

    var triggerComponents: DateComponents {
        switch rule {
        case .once(let year, let month, let day, let hour, let minute):
            return DateComponents(year: year, month: month, day: day, hour: hour, minute: minute)
        case .daily(let hour, let minute):
            return DateComponents(hour: hour, minute: minute)
        case .weekly(let weekday, let hour, let minute):
            return DateComponents(hour: hour, minute: minute, weekday: weekday)
        }
    }

    func oneTimeDate(calendar: Calendar = .current) -> Date? {
        guard case .once = rule else { return nil }
        return calendar.date(from: triggerComponents)
    }

    func isExpired(now: Date = Date(), calendar: Calendar = .current) -> Bool {
        guard let date = oneTimeDate(calendar: calendar) else { return false }
        return date <= now
    }

    func validate(now: Date = Date(), calendar: Calendar = .current) throws {
        switch rule {
        case .once(let year, let month, let day, let hour, let minute):
            guard (1...12).contains(month), (1...31).contains(day),
                  (0...23).contains(hour), (0...59).contains(minute),
                  let date = calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute)) else {
                throw MemoError.invalidInput("提醒时间无效，请重新选择。")
            }
            let checked = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
            guard checked.year == year, checked.month == month, checked.day == day,
                  checked.hour == hour, checked.minute == minute else {
                throw MemoError.invalidInput("提醒日期不存在，请重新选择。")
            }
            guard date > now else {
                throw MemoError.invalidInput("一次性提醒时间必须晚于当前时间。")
            }
        case .daily(let hour, let minute):
            guard (0...23).contains(hour), (0...59).contains(minute) else {
                throw MemoError.invalidInput("每天提醒时间无效。")
            }
        case .weekly(let weekday, let hour, let minute):
            guard (1...7).contains(weekday), (0...23).contains(hour), (0...59).contains(minute) else {
                throw MemoError.invalidInput("每周提醒时间无效。")
            }
        }
    }

    func weekdayLabel(_ weekday: Int) -> String {
        guard (1...7).contains(weekday) else { return "—" }
        return Self.weekdayNames[weekday - 1]
    }

    private static func weekdayNumber(_ label: String) -> Int? {
        if label == "日" || label == "天" { return 1 }
        return weekdayNames.firstIndex(of: label).map { $0 + 1 }
    }

    private static func pad(_ value: Int) -> String {
        String(format: "%02d", value)
    }

    private static func match(_ text: String, _ pattern: String) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
        let fullRange = NSRange(text.startIndex..., in: text)
        guard let result = regex.firstMatch(in: text, range: fullRange) else { return nil }
        var captures: [String] = []
        if result.numberOfRanges > 1 {
            for index in 1..<result.numberOfRanges {
                guard let range = Range(result.range(at: index), in: text) else { return nil }
                captures.append(String(text[range]))
            }
        }
        return captures
    }
}

struct MemoRecord: Identifiable, Equatable {
    let id: String
    let title: String
    let items: [MemoItem]
    let plainText: String
    let reminder: MemoReminder?
    let updates: [MemoUpdate]

    init(id: String, title: String, items: [MemoItem], plainText: String, reminder: MemoReminder? = nil, updates: [MemoUpdate] = []) {
        self.id = id
        self.title = title
        self.items = items
        self.plainText = plainText
        self.reminder = reminder
        self.updates = updates
    }

    var displayTitle: String {
        title.isEmpty ? id : title
    }
}

struct CompletedEntry: Identifiable, Equatable {
    let key = UUID()
    let id: String
    let title: String
    let status: String
    let time: String
    let device: String
    let raw: String
    let parsed: Bool
    let record: MemoRecord?

    var stableID: UUID { key }
}

struct MemoAIStatement: Identifiable, Equatable {
    let id: String
    let text: String
    let raw: String
}

struct ChangeLogEntry: Identifiable, Equatable {
    let key = UUID()
    let time: String
    let device: String
    let action: String
    let target: String
    let summary: String
    let raw: String
    let parsed: Bool

    var id: UUID { key }
}

struct MemoCounts: Equatable {
    let current: Int
    let completed: Int
    let changeLog: Int
    let records: Int
}

struct MemoDocumentSnapshot: Equatable {
    let title: String
    let records: [MemoRecord]
    let activeRecords: [MemoRecord]
    let aiStatements: [MemoAIStatement]
    let completedEntries: [CompletedEntry]
    let changeLog: [ChangeLogEntry]
    let counts: MemoCounts

    static let empty = MemoDocumentSnapshot(
        title: "",
        records: [],
        activeRecords: [],
        aiStatements: [],
        completedEntries: [],
        changeLog: [],
        counts: MemoCounts(current: 0, completed: 0, changeLog: 0, records: 0)
    )
}

struct ConflictCopy: Identifiable, Hashable {
    let name: String
    let path: String
    let size: Int
    let modifiedAt: Date
    let modifiedAtMilliseconds: Int64

    var id: String { path }
}

enum MemoFileKind: String, CaseIterable, Equatable {
    case memo
    case text
    case docx
    case other

    var sectionTitle: String {
        switch self {
        case .memo: return "共享备忘录"
        case .text: return "文本文件"
        case .docx: return "Word 文档"
        case .other: return "其他文件"
        }
    }

    var iconName: String {
        switch self {
        case .memo: return "doc.text.fill"
        case .text: return "doc.plaintext"
        case .docx: return "doc.richtext"
        case .other: return "doc"
        }
    }
}

struct MemoDocumentInfo: Identifiable, Equatable {
    let name: String
    let displayName: String
    let path: String
    let title: String
    let modifiedAt: Date?
    let kind: MemoFileKind
    let size: Int?

    var id: String { name }

    init(
        name: String,
        displayName: String,
        path: String,
        title: String,
        modifiedAt: Date?,
        kind: MemoFileKind = .memo,
        size: Int? = nil
    ) {
        self.name = name
        self.displayName = displayName
        self.path = path
        self.title = title
        self.modifiedAt = modifiedAt
        self.kind = kind
        self.size = size
    }
}

/// A non-v3 `.txt` / `.md` file opened in the simple plain-text editor.
struct PlainTextDocument: Equatable {
    let name: String
    let path: String
    let text: String
    let revision: String
    let modifiedAt: Date?
}

struct ImportedSection: Equatable {
    let title: String
    let lines: [String]
}

struct MemoState: Equatable {
    let documentURL: URL
    let path: String
    let displayPath: String
    let revision: String
    let modifiedAt: Date?
    let readAt: Date
    let device: DeviceInfo
    let conflictCopies: [ConflictCopy]
    let document: MemoDocumentSnapshot
}

enum MemoAction: Equatable {
    case add(text: String)
    case update(id: String, text: String)
    case complete(id: String)
    case setReminder(id: String, reminder: MemoReminder?)
    case reorder(ids: [String])
    case edit(id: String, title: String, body: String, updates: [MemoUpdate]?)
    case setAI(text: String)

    var operationName: String {
        switch self {
        case .add: return "add"
        case .update: return "update"
        case .complete: return "complete"
        case .setReminder: return "reminder"
        case .reorder: return "reorder"
        case .edit: return "edit"
        case .setAI: return "ai"
        }
    }
}

struct MemoMutationResult: Equatable {
    let op: String
    let id: String
    let changed: Bool
    let alreadyCompleted: Bool
    let rebased: Bool
    let time: String
    let deviceLabel: String
}

struct MemoMutationOutcome: Equatable {
    let result: MemoMutationResult
    let state: MemoState
}

struct ConflictPrompt: Identifiable, Equatable {
    let id = UUID()
    let copies: [ConflictCopy]
    let token: String
    let message: String
}

struct Notice: Identifiable, Equatable {
    enum Kind: Equatable {
        case success
        case info
        case warning
        case error
    }

    let id = UUID()
    let kind: Kind
    let message: String
}

enum MemoError: Error, LocalizedError, Equatable {
    case missingFile(String)
    case readFailed(String)
    case invalidDocument(String)
    case writeFailed(String)
    case invalidInput(String)
    case textTooLong
    case recordNotFound(String)
    case recordClosed(String, String)
    case staleDocument
    case conflictCopies(copies: [ConflictCopy], token: String)
    case writeRace
    case verificationFailed
    case bookmarkFailed(String)
    case notificationsDenied
    case reminderScheduleFailed(String)

    var errorDescription: String? {
        switch self {
        case .missingFile(let path):
            return "找不到文件：\(path)。请确认 iCloud Drive 已同步，且所选文件夹仍然存在。"
        case .readFailed(let reason):
            return "读取文件失败：\(reason)"
        case .invalidDocument(let reason):
            return reason
        case .writeFailed(let reason):
            return "写入文件失败：\(reason)。没有覆盖旧版本。"
        case .invalidInput(let reason):
            return reason
        case .textTooLong:
            return "内容超过 20,000 字或 200 行上限，请缩短后重试。"
        case .recordNotFound(let id):
            return "记录 \(id) 在最新文档里已不存在，请重新读取后再试。"
        case .recordClosed(let id, let status):
            return "记录 \(id) 在最新主文档里已是「\(status)」状态，未写入新内容。"
        case .staleDocument:
            return "文件在确认后已有新版本，可能有其他设备的更新；本次未完成任何修改，请核对最新版后再次确认。"
        case .conflictCopies:
            return "发现冲突副本，需要先查看并确认。"
        case .writeRace:
            return "文件正在被其他程序频繁修改，本次没有写入；请稍后重试。"
        case .verificationFailed:
            return "写入后校验失败，请重新读取文件确认内容。"
        case .bookmarkFailed(let reason):
            return "无法保存文件夹授权：\(reason)"
        case .notificationsDenied:
            return "通知权限未开启。请到 iPhone「设置 → 通知 → 共享备忘录」允许通知，然后再试。"
        case .reminderScheduleFailed(let reason):
            return "提醒已写入主文档，但系统未能调度通知：\(reason)"
        }
    }
}

extension ConflictCopy {
    /// The text shown in the conflict-confirmation alert.
    static func promptMessage(for copies: [ConflictCopy]) -> String {
        let list = copies.map { "• \($0.path)" }.joined(separator: "\n")
        return "当前文件所在文件夹里存在以下冲突副本：\n\(list)\n\n继续写入只会修改当前文件最新版，不会合并、覆盖或删除这些副本。请确认已查看副本内容，避免遗漏另一台设备的修改。"
    }
}
