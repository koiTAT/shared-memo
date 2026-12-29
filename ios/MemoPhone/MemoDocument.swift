import Foundation

// MARK: - Shared v3 document engine
//
// This is a Foundation-only port of the DSH plugin's `lib/memo.js` planner.
// The iCloud document is the only store. Mutations insert new lines into the
// freshly read text instead of re-serialising existing records. The only old
// lines replaced are the empty-state "（暂无）" marker under the completed
// section and a record's own reminder line when that reminder is changed or
// removed. Completion removes the record from section II and updates its
// "共 N 条" count, matching the v3 convention.

private let recordsHeadingPattern = "当前备忘记录"
private let completedHeadingPattern = "已完成"
private let changeLogHeadingPattern = "变更日志"
private let recordCountPattern = #"([（(]\s*共\s*)(\d+)(\s*条\s*[）)])"#
private let emptyMarkerPattern = #"^[（(]\s*暂无\s*[）)]$"#
private let maxTextLength = 20_000
private let maxContentLines = 200

struct LineDoc {
    var bom = ""
    var eol = "\n"
    var lines: [String] = []
    var trailingNewline = false

    init(_ raw: String) {
        var body = raw
        if body.hasPrefix("\u{FEFF}") {
            bom = "\u{FEFF}"
            body.removeFirst()
        }
        if body.contains("\r\n") {
            eol = "\r\n"
        } else if body.contains("\r") {
            eol = "\r"
        }
        trailingNewline = body.hasSuffix("\r\n") || body.hasSuffix("\n") || body.hasSuffix("\r")
        if trailingNewline {
            body.removeLast(eol.count)
        }
        // Matches JS: "".split(...) === [""]; "\n".split(...) after pop === [""].
        lines = body.components(separatedBy: eol)
    }

    func render() -> String {
        bom + lines.joined(separator: eol) + (trailingNewline ? eol : "")
    }
}

struct DocumentSection {
    let key: String
    let headingIndex: Int
    let contentStart: Int
    let end: Int
}

struct RecordInternal {
    let id: String
    let title: String
    let headingIndex: Int
    let endIndex: Int
    let rawLines: [String]
    var items: [MemoItem]
    let plainText: String
    let reminder: MemoReminder?
    let updates: [MemoUpdate]
}

struct CompletedInternal {
    let id: String
    let status: String
    let time: String
    let device: String
    let title: String
    let raw: String
    let parsed: Bool
}

struct ChangeLogInternal {
    let time: String
    let device: String
    let action: String
    let target: String
    let summary: String
    let raw: String
    let parsed: Bool
}

struct MemoAnalysis {
    let title: String
    let records: [RecordInternal]
    let activeRecords: [RecordInternal]
    let aiStatements: [MemoAIStatement]
    let completed: [CompletedInternal]
    let completedEntries: [CompletedEntry]
    let changeLog: [ChangeLogInternal]
    let counts: MemoCounts
    let parsed: LineDoc
    let sections: [String: DocumentSection]

    func snapshot() -> MemoDocumentSnapshot {
        let publicRecords = records.map(Self.publicRecord)
        let activeRecords = activeRecords.map(Self.publicRecord)
        return MemoDocumentSnapshot(
            title: title,
            records: publicRecords,
            activeRecords: activeRecords,
            aiStatements: aiStatements,
            completedEntries: completedEntries,
            changeLog: changeLog.map {
                ChangeLogEntry(
                    time: $0.time,
                    device: $0.device,
                    action: $0.action,
                    target: $0.target,
                    summary: $0.summary,
                    raw: $0.raw,
                    parsed: $0.parsed
                )
            },
            counts: counts
        )
    }

    private static func publicRecord(_ record: RecordInternal) -> MemoRecord {
        MemoRecord(id: record.id, title: record.title, items: record.items, plainText: record.plainText, reminder: record.reminder, updates: record.updates)
    }
}

struct PlannedMutation {
    let nextText: String
    let result: MemoMutationResult
}

struct MutationOptions {
    var now: Date = Date()
    var device: DeviceInfo = .iPhone
    var rebased: Bool = false
    var acknowledgedConflicts: Bool = false
    var reservedConflictTexts: [String] = []
}

// MARK: - Small helpers

private func pad2(_ value: Int) -> String {
    String(format: "%02d", value)
}

func formatLocalDate(_ date: Date) -> String {
    let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
    return "\(c.year ?? 0)-\(pad2(c.month ?? 0))-\(pad2(c.day ?? 0))"
}

func formatIDDate(_ date: Date) -> String {
    let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
    return "\(c.year ?? 0)\(pad2(c.month ?? 0))\(pad2(c.day ?? 0))"
}

func formatLocalStamp(_ date: Date) -> String {
    let c = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: date)
    return "\(c.year ?? 0)-\(pad2(c.month ?? 0))-\(pad2(c.day ?? 0)) \(pad2(c.hour ?? 0)):\(pad2(c.minute ?? 0))"
}

private func regexFirstMatch(_ text: String, pattern: String, options: NSRegularExpression.Options = []) -> NSTextCheckingResult? {
    guard let regex = try? NSRegularExpression(pattern: pattern, options: options) else { return nil }
    return regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
}

private func capture(_ text: String, _ result: NSTextCheckingResult, _ index: Int) -> String? {
    guard index < result.numberOfRanges, let range = Range(result.range(at: index), in: text) else { return nil }
    return String(text[range])
}

private func matches(_ pattern: String, _ text: String) -> Bool {
    regexFirstMatch(text, pattern: pattern) != nil
}

private func splitBars(_ value: String) -> [String] {
    var parts: [String] = []
    var current = ""
    for character in value {
        if character == "｜" || character == "|" {
            parts.append(current.trimmingCharacters(in: .whitespaces))
            current = ""
        } else {
            current.append(character)
        }
    }
    parts.append(current.trimmingCharacters(in: .whitespaces))
    return parts
}

private func isLevel2Heading(_ line: String) -> Bool {
    line.hasPrefix("##") && !line.hasPrefix("###")
}

// MARK: - Parsing

func findSections(_ lines: [String]) throws -> [String: DocumentSection] {
    var headings: [(index: Int, text: String)] = []
    for (index, line) in lines.enumerated() where isLevel2Heading(line) {
        let text = String(line.dropFirst(2)).trimmingCharacters(in: .whitespaces)
        headings.append((index, text))
    }

    let definitions: [(String, String, String)] = [
        ("records", recordsHeadingPattern, "二、当前备忘记录"),
        ("completed", completedHeadingPattern, "四、已完成／已删除"),
        ("changeLog", changeLogHeadingPattern, "五、变更日志"),
    ]
    var sections: [String: DocumentSection] = [:]
    var missing: [String] = []
    for (key, pattern, displayName) in definitions {
        guard let heading = headings.first(where: { $0.text.contains(pattern) }) else {
            missing.append(displayName)
            continue
        }
        let following = headings.first(where: { $0.index > heading.index })
        sections[key] = DocumentSection(
            key: key,
            headingIndex: heading.index,
            contentStart: heading.index + 1,
            end: following?.index ?? lines.count
        )
    }
    if !missing.isEmpty {
        throw MemoError.invalidDocument(
            "主文档结构不是当前支持的 v3 共享版格式，缺少章节：\(missing.joined(separator: "、"))。未写入任何内容。"
        )
    }
    if let heading = headings.first(where: {
        $0.text.contains("用户对 AI 说的话") || $0.text.contains("用户对AI说的话")
    }) {
        let following = headings.first(where: { $0.index > heading.index })
        sections["ai"] = DocumentSection(
            key: "ai",
            headingIndex: heading.index,
            contentStart: heading.index + 1,
            end: following?.index ?? lines.count
        )
    }
    return sections
}

private func parseAIStatements(_ lines: [String], section: DocumentSection) -> [MemoAIStatement] {
    var statements: [MemoAIStatement] = []
    for index in section.contentStart..<section.end {
        let trimmed = lines[index].trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty || matches(emptyMarkerPattern, trimmed) { continue }
        let text = trimmed.replacingOccurrences(of: #"^[-*]\s+"#, with: "", options: .regularExpression)
        statements.append(MemoAIStatement(id: "ai-\(index)", text: text, raw: trimmed))
    }
    return statements
}

private func parseItemsAndReminder(_ rawLines: [String]) -> (items: [MemoItem], reminder: MemoReminder?) {
    var reminder: MemoReminder?
    var items: [MemoItem] = []
    for raw in rawLines {
        if reminder == nil, let parsedReminder = MemoReminder(line: raw) {
            reminder = parsedReminder
            continue
        }
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        if let result = regexFirstMatch(
            trimmed,
            pattern: #"^[-*]\s*更新[（(](\d{4}-\d{2}-\d{2})[）)]\s*[：:]\s*(.*)$"#
        ) {
            items.append(MemoItem(kind: .update(date: capture(trimmed, result, 1) ?? ""), text: capture(trimmed, result, 2) ?? ""))
            continue
        }
        if let result = regexFirstMatch(raw, pattern: #"^\s*[-*]\s+(.*)$"#) {
            items.append(MemoItem(kind: .item, text: capture(raw, result, 1) ?? ""))
            continue
        }
        items.append(MemoItem(kind: .item, text: trimmed))
    }
    return (items, reminder)
}

private func parseUpdateBlocks(_ rawLines: [String]) -> [MemoUpdate] {
    let headerPattern = #"^[-*]\s*更新[（(](\d{4}-\d{2}-\d{2})[）)]\s*[：:]\s*(.*)$"#
    var updates: [MemoUpdate] = []
    var currentDate: String?
    var currentLines: [String] = []

    func flush() {
        guard let date = currentDate, !currentLines.isEmpty else {
            currentDate = nil
            currentLines = []
            return
        }
        updates.append(MemoUpdate(date: date, text: currentLines.joined(separator: "\n")))
        currentDate = nil
        currentLines = []
    }

    for raw in rawLines {
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        if let result = regexFirstMatch(trimmed, pattern: headerPattern) {
            flush()
            currentDate = capture(trimmed, result, 1) ?? ""
            currentLines = [capture(trimmed, result, 2) ?? ""]
            continue
        }
        if currentDate != nil {
            if MemoReminder(line: raw) != nil {
                flush()
                continue
            }
            if let result = regexFirstMatch(raw, pattern: #"^\s+[-*]\s+(.*)$"#) {
                currentLines.append(capture(raw, result, 1) ?? "")
                continue
            }
            flush()
        }
    }
    flush()
    return updates
}

private func parseRecords(_ lines: [String], section: DocumentSection) -> [RecordInternal] {
    var records: [RecordInternal] = []
    var currentID: String?
    var currentTitle = ""
    var currentHeadingIndex = 0
    var currentRawLines: [String] = []

    func flush(endIndex: Int) {
        guard let id = currentID else { return }
        let parsed = parseItemsAndReminder(currentRawLines)
        let items = parsed.items
        let updates = parseUpdateBlocks(currentRawLines)
        let plain = items.map(\.text).joined(separator: " / ")
        records.append(RecordInternal(
            id: id,
            title: currentTitle,
            headingIndex: currentHeadingIndex,
            endIndex: endIndex,
            rawLines: currentRawLines,
            items: items,
            plainText: plain,
            reminder: parsed.reminder,
            updates: updates
        ))
    }

    for index in section.contentStart..<section.end {
        let line = lines[index]
        if let result = regexFirstMatch(line, pattern: #"^###\s+(.+?)\s*$"#) {
            flush(endIndex: index)
            let headingText = capture(line, result, 1) ?? ""
            let idResult = regexFirstMatch(headingText, pattern: #"^(R[^\s—–:：]+)"#)
            let id: String
            if let idResult, let matched = capture(headingText, idResult, 1), !matched.isEmpty {
                id = matched
            } else {
                id = headingText.components(separatedBy: .whitespaces).first ?? headingText
            }
            let remainder = String(headingText.dropFirst(id.count))
                .trimmingCharacters(in: .whitespaces)
                .replacingOccurrences(of: #"^(?:—|–|-|：|:|·)\s*"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
            currentID = id
            currentTitle = remainder
            currentHeadingIndex = index
            currentRawLines = []
        } else if currentID != nil {
            if !line.trimmingCharacters(in: .whitespaces).isEmpty {
                currentRawLines.append(line)
            }
        }
    }
    flush(endIndex: section.end)
    return records
}

private func parseCompleted(_ lines: [String], section: DocumentSection) -> [CompletedInternal] {
    var entries: [CompletedInternal] = []
    for index in section.contentStart..<section.end {
        let trimmed = lines[index].trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty || matches(emptyMarkerPattern, trimmed) { continue }
        let content = trimmed.replacingOccurrences(of: #"^[-*]\s+"#, with: "", options: .regularExpression)
        let parts = splitBars(content)
        if parts.count >= 2 {
            entries.append(CompletedInternal(
                id: parts[0],
                status: parts[1],
                time: parts.count > 2 ? parts[2] : "",
                device: parts.count > 3 ? parts[3] : "",
                title: parts.count > 4 ? parts[4...].joined(separator: "｜") : "",
                raw: trimmed,
                parsed: true
            ))
        } else {
            entries.append(CompletedInternal(id: parts.first ?? "", status: "", time: "", device: "", title: "", raw: trimmed, parsed: false))
        }
    }
    return entries
}

private func parseChangeLog(_ lines: [String], section: DocumentSection) -> [ChangeLogInternal] {
    var entries: [ChangeLogInternal] = []
    for index in section.contentStart..<section.end {
        let trimmed = lines[index].trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty { continue }
        let content = trimmed.replacingOccurrences(of: #"^[-*]\s+"#, with: "", options: .regularExpression)
        var parts = splitBars(content)
        if parts.count < 5 {
            // splitBars treats both bar characters; recompute only for ASCII bar if needed.
            let asciiParts = content.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
            if asciiParts.count >= 5 { parts = asciiParts }
        }
        if parts.count >= 5 {
            entries.append(ChangeLogInternal(
                time: parts[0],
                device: parts[1],
                action: parts[2],
                target: parts[3],
                summary: parts[4...].joined(separator: "｜"),
                raw: trimmed,
                parsed: true
            ))
        } else {
            entries.append(ChangeLogInternal(time: "", device: "", action: "", target: "", summary: trimmed, raw: trimmed, parsed: false))
        }
    }
    return entries
}

private func dedupeCompleted(_ entries: [CompletedInternal]) -> [CompletedInternal] {
    var result: [CompletedInternal] = []
    var indexByID: [String: Int] = [:]
    var unparsedIndex = 0
    for entry in entries {
        if entry.parsed, !entry.id.isEmpty {
            if let existing = indexByID[entry.id] {
                result[existing] = entry
            } else {
                indexByID[entry.id] = result.count
                result.append(entry)
            }
        } else {
            result.append(entry)
            unparsedIndex += 1
        }
    }
    _ = unparsedIndex
    return result
}

func analyzeDocument(_ raw: String) throws -> MemoAnalysis {
    let parsed = LineDoc(raw)
    let sections = try findSections(parsed.lines)
    guard let recordsSection = sections["records"],
          let completedSection = sections["completed"],
          let changeLogSection = sections["changeLog"] else {
        throw MemoError.invalidDocument("主文档结构不是当前支持的 v3 共享版格式，未写入任何内容。")
    }
    let title: String
    if let result = regexFirstMatch(parsed.lines.joined(separator: "\n"), pattern: #"(?m)^#\s+(.+?)\s*$"#) {
        title = capture(parsed.lines.joined(separator: "\n"), result, 1) ?? ""
    } else {
        title = ""
    }
    let records = parseRecords(parsed.lines, section: recordsSection)
    let completed = dedupeCompleted(parseCompleted(parsed.lines, section: completedSection))
    let changeLog = parseChangeLog(parsed.lines, section: changeLogSection)
    let aiStatements = sections["ai"].map { parseAIStatements(parsed.lines, section: $0) } ?? []
    let terminalIDs = Set(completed.filter(\.parsed).map(\.id))
    let activeRecords = records.filter { !terminalIDs.contains($0.id) }

    let completedEntries = completed.map { entry -> CompletedEntry in
        let record: RecordInternal? = entry.parsed ? records.first(where: { $0.id == entry.id }) : nil
        let publicRecord = record.map { r in
            MemoRecord(id: r.id, title: r.title, items: r.items, plainText: r.plainText, reminder: r.reminder, updates: r.updates)
        }
        return CompletedEntry(
            id: entry.id,
            title: entry.title,
            status: entry.status,
            time: entry.time,
            device: entry.device,
            raw: entry.raw,
            parsed: entry.parsed,
            record: publicRecord
        )
    }
    return MemoAnalysis(
        title: title,
        records: records,
        activeRecords: activeRecords,
        aiStatements: aiStatements,
        completed: completed,
        completedEntries: completedEntries,
        changeLog: changeLog,
        counts: MemoCounts(
            current: activeRecords.count,
            completed: completedEntries.count,
            changeLog: changeLog.count,
            records: records.count
        ),
        parsed: parsed,
        sections: sections
    )
}

// MARK: - Text mutation primitives

private func appendBlockToSectionText(
    _ raw: String,
    sectionKey: String,
    blockLines: [String],
    leadingBlank: Bool = true
) throws -> String {
    let parsed = LineDoc(raw)
    let sections = try findSections(parsed.lines)
    guard let section = sections[sectionKey] else {
        throw MemoError.invalidDocument("缺少写入章节：\(sectionKey)")
    }
    var lines = parsed.lines
    var lastContent = section.end - 1
    while lastContent >= section.contentStart && lines[lastContent].trimmingCharacters(in: .whitespaces).isEmpty {
        lastContent -= 1
    }
    let hasContent = lastContent >= section.contentStart
    let trailingBlanks = hasContent ? section.end - (lastContent + 1) : section.end - section.contentStart
    var insertion: [String] = []
    if !hasContent {
        insertion.append("")
        insertion.append(contentsOf: blockLines)
        if trailingBlanks == 0 && section.end < lines.count { insertion.append("") }
    } else {
        if leadingBlank { insertion.append("") }
        insertion.append(contentsOf: blockLines)
        if trailingBlanks == 0 && section.end < lines.count { insertion.append("") }
    }
    lines.insert(contentsOf: insertion, at: lastContent + 1)
    var next = parsed
    next.lines = lines
    return next.render()
}

private func updateRecordsCount(_ raw: String, count: Int) throws -> String {
    let parsed = LineDoc(raw)
    let sections = try findSections(parsed.lines)
    guard let section = sections["records"] else { return raw }
    let heading = parsed.lines[section.headingIndex]
    guard let regex = try? NSRegularExpression(pattern: recordCountPattern) else { return raw }
    let range = NSRange(heading.startIndex..., in: heading)
    let replaced = regex.stringByReplacingMatches(in: heading, range: range, withTemplate: "$1\(count)$3")
    var lines = parsed.lines
    lines[section.headingIndex] = replaced
    var next = parsed
    next.lines = lines
    return next.render()
}

private func removeRecordFromText(_ raw: String, record: RecordInternal, newCount: Int) throws -> String {
    let parsed = LineDoc(raw)
    var lines = parsed.lines
    lines.removeSubrange(record.headingIndex..<record.endIndex)
    var next = parsed
    next.lines = lines
    return try updateRecordsCount(next.render(), count: newCount)
}

private func appendCompletion(_ raw: String, completionLine: String) throws -> String {
    let parsed = LineDoc(raw)
    let sections = try findSections(parsed.lines)
    guard let section = sections["completed"] else { return raw }
    let content = Array(parsed.lines[section.contentStart..<section.end])
    let nonblank = content.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    let onlyPlaceholders = !nonblank.isEmpty && nonblank.allSatisfy { matches(emptyMarkerPattern, $0.trimmingCharacters(in: .whitespaces)) }
    if !onlyPlaceholders {
        return try appendBlockToSectionText(raw, sectionKey: "completed", blockLines: [completionLine], leadingBlank: false)
    }

    var replaced = false
    var lines: [String] = []
    for (index, line) in parsed.lines.enumerated() {
        let inSection = index >= section.contentStart && index < section.end
        if inSection && matches(emptyMarkerPattern, line.trimmingCharacters(in: .whitespaces)) {
            if !replaced {
                lines.append(completionLine)
                replaced = true
            }
            continue
        }
        lines.append(line)
    }
    var next = parsed
    next.lines = lines
    return next.render()
}

private func replaceSectionContent(_ raw: String, sectionKey: String, contentLines: [String]) throws -> String {
    let parsed = LineDoc(raw)
    let sections = try findSections(parsed.lines)
    guard let section = sections[sectionKey] else {
        throw MemoError.invalidDocument("缺少章节：\(sectionKey)")
    }
    var lines = parsed.lines
    var replacement: [String] = [""] + contentLines
    if section.end < lines.count {
        replacement.append("")
    }
    lines.replaceSubrange(section.contentStart..<section.end, with: replacement)
    var next = parsed
    next.lines = lines
    return next.render()
}

private func appendUpdate(_ raw: String, analysis: MemoAnalysis, record: RecordInternal, updateLines: [String]) -> String {
    let parsed = analysis.parsed
    var lines = parsed.lines
    var lastContent = record.endIndex - 1
    while lastContent >= record.headingIndex {
        let line = lines[lastContent]
        if line.trimmingCharacters(in: .whitespaces).isEmpty || MemoReminder(line: line) != nil {
            lastContent -= 1
        } else {
            break
        }
    }
    lines.insert(contentsOf: updateLines, at: lastContent + 1)
    var next = parsed
    next.lines = lines
    return next.render()
}

/// Replace/remove reminder lines inside one record block. The reminder line is
/// kept after the record's ordinary content so appended updates remain grouped
/// with the content they belong to.
private func setReminderInText(_ raw: String, record: RecordInternal, reminder: MemoReminder?) -> String {
    let parsed = LineDoc(raw)
    var lines = parsed.lines
    var block = Array(lines[record.headingIndex..<record.endIndex])
    block.removeAll { MemoReminder(line: $0) != nil }
    if let reminder {
        var insertAt = block.count
        while insertAt > 0 && block[insertAt - 1].trimmingCharacters(in: .whitespaces).isEmpty {
            insertAt -= 1
        }
        block.insert(reminder.lineText, at: insertAt)
    }
    lines.replaceSubrange(record.headingIndex..<record.endIndex, with: block)
    var next = parsed
    next.lines = lines
    return next.render()
}

/// Reorder whole record blocks in section II without touching any line inside
/// a block. Record IDs stay stable; only the order of blocks changes.
private func reorderRecordBlocks(_ raw: String, analysis: MemoAnalysis, ids: [String]) -> String {
    let records = analysis.records
    guard let start = records.first?.headingIndex, let end = records.last?.endIndex else { return raw }
    let parsed = analysis.parsed
    var lines = parsed.lines
    let blocks = records.map { Array(lines[$0.headingIndex..<$0.endIndex]) }
    var indexByID: [String: Int] = [:]
    for (index, record) in records.enumerated() {
        indexByID[record.id] = index
    }
    let reordered = ids.compactMap { indexByID[$0] }.flatMap { blocks[$0] }
    lines.replaceSubrange(start..<end, with: reordered)
    var next = parsed
    next.lines = lines
    return next.render()
}

private let maxTitleLength = 200

private func isUpdateHeaderLine(_ raw: String) -> Bool {
    let trimmed = raw.trimmingCharacters(in: .whitespaces)
    return matches(#"^[-*]\s*更新[（(]\d{4}-\d{2}-\d{2}[）)]\s*[：:]"#, trimmed)
}

/// Base items are the ordinary bullets before the first appended update.
/// Update sub-bullets after that point belong to the update and are preserved
/// verbatim when the record is edited.
func baseItemTexts(_ record: RecordInternal) -> [String] {
    var texts: [String] = []
    for item in record.items {
        if case .update = item.kind { break }
        if case .item = item.kind { texts.append(item.text) }
    }
    return texts
}

private func normalizeTitle(_ value: String) throws -> String {
    if value.contains("\u{0000}") {
        throw MemoError.invalidInput("标题包含无法保存的空字符。")
    }
    let cleaned = value
        .replacingOccurrences(of: "\r\n", with: "\n")
        .replacingOccurrences(of: "\r", with: "\n")
        .components(separatedBy: "\n")
        .map { $0.trimmingCharacters(in: .whitespaces) }
        .filter { !$0.isEmpty }
        .joined(separator: " ")
        .trimmingCharacters(in: .whitespaces)
    if cleaned.count > maxTitleLength {
        throw MemoError.invalidInput("标题不能超过 \(maxTitleLength) 字。")
    }
    return cleaned
}

private func normalizedUpdateEdits(_ updates: [MemoUpdate]) throws -> [MemoUpdate] {
    var result: [MemoUpdate] = []
    for update in updates {
        let date = update.date.trimmingCharacters(in: .whitespaces)
        guard matches(#"^\d{4}-\d{2}-\d{2}$"#, date) else {
            throw MemoError.invalidInput("追加更新日期无效。")
        }
        let lines = update.text
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .components(separatedBy: "\n")
            .map { line in
                line.replacingOccurrences(of: #"^\s*[-*]\s+"#, with: "", options: .regularExpression)
                    .trimmingCharacters(in: .whitespaces)
            }
            .filter { !$0.isEmpty }
        let text = lines.joined(separator: "\n")
        if text.isEmpty {
            throw MemoError.invalidInput("追加更新内容不能为空。")
        }
        if text.count > maxTextLength {
            throw MemoError.textTooLong
        }
        result.append(MemoUpdate(date: date, text: text))
    }
    return result
}

private func updateBlockLines(_ updates: [MemoUpdate]) -> [String] {
    var lines: [String] = []
    for update in updates {
        let parts = update.text.components(separatedBy: "\n")
        guard let first = parts.first else { continue }
        lines.append("- 更新（\(update.date)）：\(first)")
        for continuation in parts.dropFirst() {
            lines.append("  - \(continuation)")
        }
    }
    return lines
}

private func editRecordInText(
    _ raw: String,
    record: RecordInternal,
    title: String,
    bodyLines: [String],
    updates: [MemoUpdate]?
) -> String {
    let parsed = LineDoc(raw)
    var lines = parsed.lines
    let block = Array(lines[record.headingIndex..<record.endIndex])
    var tailLines: [String] = []
    var reminderLine: String?
    var inUpdates = false
    for rawLine in block.dropFirst() {
        if rawLine.trimmingCharacters(in: .whitespaces).isEmpty { continue }
        if MemoReminder(line: rawLine) != nil {
            reminderLine = rawLine
            continue
        }
        if isUpdateHeaderLine(rawLine) { inUpdates = true }
        if inUpdates { tailLines.append(rawLine) }
    }
    var trailingBlanks = 0
    for line in block.reversed() {
        if line.trimmingCharacters(in: .whitespaces).isEmpty {
            trailingBlanks += 1
        } else {
            break
        }
    }
    let heading = title.isEmpty ? "### \(record.id)" : "### \(record.id) — \(title)"
    let bullets = bodyLines.map { matches(#"^[-*]\s+"#, $0) ? $0 : "- \($0)" }
    let tail = updates.map(updateBlockLines) ?? tailLines
    var newBlock = [heading] + bullets + tail
    if let reminderLine { newBlock.append(reminderLine) }
    if trailingBlanks > 0 {
        newBlock.append(contentsOf: Array(repeating: "", count: trailingBlanks))
    }
    lines.replaceSubrange(record.headingIndex..<record.endIndex, with: newBlock)
    var next = parsed
    next.lines = lines
    return next.render()
}

// MARK: - Planning

private func normalizeContentLines(_ value: String) throws -> [String] {
    if value.contains("\u{0000}") {
        throw MemoError.invalidInput("内容包含无法保存的空字符。")
    }
    if value.count > maxTextLength {
        throw MemoError.textTooLong
    }
    let normalized = value
        .replacingOccurrences(of: "\r\n", with: "\n")
        .replacingOccurrences(of: "\r", with: "\n")
    let lines = normalized
        .components(separatedBy: "\n")
        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        .filter { !$0.isEmpty }
    if lines.isEmpty {
        throw MemoError.invalidInput("请输入非空内容。")
    }
    if lines.count > maxContentLines {
        throw MemoError.textTooLong
    }
    return lines
}

private func summarize(_ text: String, max: Int = 54) -> String {
    let flattened = text
        .replacingOccurrences(of: "\r\n", with: "\n")
        .replacingOccurrences(of: "\r", with: "\n")
        .components(separatedBy: "\n")
        .map { line in
            line.replacingOccurrences(of: #"^\s*(?:[-*]|\d+[.)])\s+"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
        }
        .filter { !$0.isEmpty }
        .joined(separator: " / ")
        .replacingOccurrences(of: "｜", with: " / ")
        .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespaces)
    let characters = Array(flattened)
    return characters.count > max ? String(characters.prefix(max)) + "…" : flattened
}

private func assertID(_ value: String) throws -> String {
    guard matches(#"^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$"#, value) else {
        throw MemoError.invalidInput("记录编号无效。")
    }
    return value
}

private func collectKnownIDs(_ analysis: MemoAnalysis, into known: inout Set<String>) {
    for record in analysis.records { known.insert(record.id) }
    for entry in analysis.completed where entry.parsed && !entry.id.isEmpty { known.insert(entry.id) }
    for entry in analysis.changeLog where entry.parsed && !entry.target.isEmpty && entry.target != "—" {
        known.insert(entry.target)
    }
}

func allocateRecordID(knownIDs: Set<String>, now: Date, deviceID: String) -> String {
    let date = formatIDDate(now)
    var highest = 0
    let regex = try? NSRegularExpression(pattern: "^R-\(date)-\(NSRegularExpression.escapedPattern(for: deviceID))-(\\d+)$")
    for id in knownIDs {
        let range = NSRange(id.startIndex..., in: id)
        if let result = regex?.firstMatch(in: id, range: range), let number = capture(id, result, 1), let value = Int(number) {
            highest = max(highest, value)
        }
    }
    return "R-\(date)-\(deviceID)-\(String(format: "%02d", highest + 1))"
}

private func makeLogLine(
    now: Date,
    device: DeviceInfo,
    action: String,
    target: String,
    summary: String,
    notes: [String]
) -> String {
    let suffix = notes.isEmpty ? "" : "（\(notes.joined(separator: "；"))）"
    let clean = (summary + suffix)
        .replacingOccurrences(of: "｜", with: " / ")
        .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespaces)
    return "- \(formatLocalStamp(now))｜\(device.label)｜\(action)｜\(target)｜\(clean)"
}

func planMutation(raw: String, action: MemoAction, options: MutationOptions = MutationOptions()) throws -> PlannedMutation {
    let outcome = try planMutationCore(raw: raw, action: action, options: options)
    guard outcome.result.changed else { return outcome }
    let next = updateLastUpdatedDate(outcome.nextText, now: options.now)
    return PlannedMutation(nextText: next, result: outcome.result)
}

/// Keep the human-readable header date in sync with the latest write. Only
/// touches an existing `> 最后更新：YYYY-MM-DD` line; documents without one are
/// left unchanged.
func updateLastUpdatedDate(_ raw: String, now: Date) -> String {
    let date = formatLocalDate(now)
    let pattern = #"(?m)^(>\s*最后更新：)\d{4}-\d{2}-\d{2}"#
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return raw }
    let range = NSRange(raw.startIndex..., in: raw)
    guard regex.firstMatch(in: raw, range: range) != nil else { return raw }
    return regex.stringByReplacingMatches(in: raw, range: range, withTemplate: "$1\(date)")
}

private func planMutationCore(raw: String, action: MemoAction, options: MutationOptions = MutationOptions()) throws -> PlannedMutation {
    let now = options.now
    let device = options.device
    var notes: [String] = []
    if options.rebased { notes.append("写入前已重读合并最新版") }
    if options.acknowledgedConflicts { notes.append("存在冲突副本，已确认仅写入主文档") }

    let analysis = try analyzeDocument(raw)

    switch action {
    case .add(let text):
        let contentLines = try normalizeContentLines(text)
        var knownIDs = Set<String>()
        collectKnownIDs(analysis, into: &knownIDs)
        for reserved in options.reservedConflictTexts {
            if let reservedAnalysis = try? analyzeDocument(reserved) {
                collectKnownIDs(reservedAnalysis, into: &knownIDs)
            }
        }
        let id = allocateRecordID(knownIDs: knownIDs, now: now, deviceID: device.id)
        let block = ["### \(id)"] + contentLines.map { line in
            matches(#"^[-*]\s+"#, line) ? line : "- \(line)"
        }
        let withRecord = try appendBlockToSectionText(raw, sectionKey: "records", blockLines: block)
        let withCount = try updateRecordsCount(withRecord, count: analysis.records.count + 1)
        let logLine = makeLogLine(
            now: now, device: device, action: "新增", target: id,
            summary: summarize(contentLines.joined(separator: "\n")), notes: notes
        )
        let next = try appendBlockToSectionText(withCount, sectionKey: "changeLog", blockLines: [logLine], leadingBlank: false)
        return PlannedMutation(
            nextText: next,
            result: MemoMutationResult(
                op: "add", id: id, changed: true, alreadyCompleted: false,
                rebased: options.rebased, time: formatLocalStamp(now), deviceLabel: device.label
            )
        )

    case .update(let id, let text):
        let safeID = try assertID(id)
        let contentLines = try normalizeContentLines(text)
        guard let record = analysis.records.first(where: { $0.id == safeID }) else {
            if let terminal = analysis.completed.first(where: { $0.parsed && $0.id == safeID }) {
                throw MemoError.recordClosed(safeID, terminal.status.isEmpty ? "已结束" : terminal.status)
            }
            throw MemoError.recordNotFound(safeID)
        }
        let date = formatLocalDate(now)
        let updateLines = ["- 更新（\(date)）：\(contentLines[0])"] + contentLines.dropFirst().map { "  - \($0)" }
        let withUpdate = appendUpdate(raw, analysis: analysis, record: record, updateLines: updateLines)
        let logLine = makeLogLine(
            now: now, device: device, action: "更新", target: safeID,
            summary: "追加更新：\(summarize(contentLines.joined(separator: "\n")))", notes: notes
        )
        let next = try appendBlockToSectionText(withUpdate, sectionKey: "changeLog", blockLines: [logLine], leadingBlank: false)
        return PlannedMutation(
            nextText: next,
            result: MemoMutationResult(
                op: "update", id: safeID, changed: true, alreadyCompleted: false,
                rebased: options.rebased, time: formatLocalStamp(now), deviceLabel: device.label
            )
        )

    case .complete(let id):
        let safeID = try assertID(id)
        let terminal = analysis.completed.first(where: { $0.parsed && $0.id == safeID })
        if let terminal {
            if terminal.status == "完成" {
                return PlannedMutation(
                    nextText: raw,
                    result: MemoMutationResult(
                        op: "complete", id: safeID, changed: false, alreadyCompleted: true,
                        rebased: options.rebased, time: terminal.time, deviceLabel: terminal.device
                    )
                )
            }
            throw MemoError.recordClosed(safeID, terminal.status.isEmpty ? "已结束" : terminal.status)
        }
        guard let record = analysis.records.first(where: { $0.id == safeID }) else {
            throw MemoError.recordNotFound(safeID)
        }
        let stamp = formatLocalStamp(now)
        let titleField = record.title
            .replacingOccurrences(of: "｜", with: "/")
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let completionLine = titleField.isEmpty
            ? "- \(safeID)｜完成｜\(stamp)｜\(device.label)"
            : "- \(safeID)｜完成｜\(stamp)｜\(device.label)｜\(titleField)"
        let withoutRecord = try removeRecordFromText(raw, record: record, newCount: analysis.records.count - 1)
        let withCompletion = try appendCompletion(withoutRecord, completionLine: completionLine)
        let logLine = makeLogLine(
            now: now, device: device, action: "完成", target: safeID,
            summary: "标记为完成", notes: notes
        )
        let next = try appendBlockToSectionText(withCompletion, sectionKey: "changeLog", blockLines: [logLine], leadingBlank: false)
        return PlannedMutation(
            nextText: next,
            result: MemoMutationResult(
                op: "complete", id: safeID, changed: true, alreadyCompleted: false,
                rebased: options.rebased, time: stamp, deviceLabel: device.label
            )
        )

    case .setReminder(let id, let reminder):
        let safeID = try assertID(id)
        guard let record = analysis.records.first(where: { $0.id == safeID }) else {
            if let terminal = analysis.completed.first(where: { $0.parsed && $0.id == safeID }) {
                throw MemoError.recordClosed(safeID, terminal.status.isEmpty ? "已结束" : terminal.status)
            }
            throw MemoError.recordNotFound(safeID)
        }
        if record.reminder == reminder {
            return PlannedMutation(
                nextText: raw,
                result: MemoMutationResult(
                    op: "reminder", id: safeID, changed: false, alreadyCompleted: false,
                    rebased: options.rebased, time: formatLocalStamp(now), deviceLabel: device.label
                )
            )
        }
        if let reminder {
            try reminder.validate(now: now)
        }
        let withReminder = setReminderInText(raw, record: record, reminder: reminder)
        let summary = reminder.map { "设置提醒：\($0.displayText)" } ?? "移除提醒"
        let logLine = makeLogLine(
            now: now, device: device, action: "提醒", target: safeID,
            summary: summary, notes: notes
        )
        let next = try appendBlockToSectionText(withReminder, sectionKey: "changeLog", blockLines: [logLine], leadingBlank: false)
        return PlannedMutation(
            nextText: next,
            result: MemoMutationResult(
                op: "reminder", id: safeID, changed: true, alreadyCompleted: false,
                rebased: options.rebased, time: formatLocalStamp(now), deviceLabel: device.label
            )
        )

    case .reorder(let ids):
        guard analysis.records.count == analysis.activeRecords.count else {
            throw MemoError.invalidInput("主文档第二节里仍有已完成的旧记录，暂时不能调整顺序。")
        }
        let currentIDs = analysis.records.map(\.id)
        guard ids.count == currentIDs.count, Set(ids) == Set(currentIDs) else {
            throw MemoError.invalidInput("记录列表与最新主文档不一致，请重新读取后再调整顺序。")
        }
        if ids == currentIDs {
            return PlannedMutation(
                nextText: raw,
                result: MemoMutationResult(
                    op: "reorder", id: currentIDs.first ?? "", changed: false, alreadyCompleted: false,
                    rebased: options.rebased, time: formatLocalStamp(now), deviceLabel: device.label
                )
            )
        }
        let reordered = reorderRecordBlocks(raw, analysis: analysis, ids: ids)
        let logLine = makeLogLine(
            now: now, device: device, action: "排序", target: "—",
            summary: "调整当前记录顺序：\(ids.joined(separator: " / "))", notes: notes
        )
        let next = try appendBlockToSectionText(reordered, sectionKey: "changeLog", blockLines: [logLine], leadingBlank: false)
        return PlannedMutation(
            nextText: next,
            result: MemoMutationResult(
                op: "reorder", id: currentIDs.first ?? "", changed: true, alreadyCompleted: false,
                rebased: options.rebased, time: formatLocalStamp(now), deviceLabel: device.label
            )
        )

    case .edit(let id, let title, let body, let updates):
        let safeID = try assertID(id)
        guard let record = analysis.records.first(where: { $0.id == safeID }) else {
            if let terminal = analysis.completed.first(where: { $0.parsed && $0.id == safeID }) {
                throw MemoError.recordClosed(safeID, terminal.status.isEmpty ? "已结束" : terminal.status)
            }
            throw MemoError.recordNotFound(safeID)
        }
        let cleanTitle = try normalizeTitle(title)
        let contentLines = try normalizeContentLines(body)
        let normalizedUpdates: [MemoUpdate]? = try updates.map { try normalizedUpdateEdits($0) }
        let updatesChanged: Bool = {
            guard let normalizedUpdates else { return false }
            return normalizedUpdates.map { "\($0.date)\u{0000}\($0.text)" }
                != record.updates.map { "\($0.date)\u{0000}\($0.text)" }
        }()
        if record.title == cleanTitle && baseItemTexts(record) == contentLines && !updatesChanged {
            return PlannedMutation(
                nextText: raw,
                result: MemoMutationResult(
                    op: "edit", id: safeID, changed: false, alreadyCompleted: false,
                    rebased: options.rebased, time: formatLocalStamp(now), deviceLabel: device.label
                )
            )
        }
        let edited = editRecordInText(
            raw,
            record: record,
            title: cleanTitle,
            bodyLines: contentLines,
            updates: updatesChanged ? normalizedUpdates : nil
        )
        let titlePart = cleanTitle.isEmpty ? "无标题" : "标题「\(summarize(cleanTitle, max: 24))」"
        let bodyPart = summarize(contentLines.joined(separator: "\n"), max: 40)
        let updatePart = updatesChanged ? "；已改写追加更新" : ""
        var editNotes = notes
        editNotes.append(updatesChanged ? "直接改写原标题、正文与追加更新，旧内容未另存" : "直接改写原标题与正文，旧内容未另存")
        let logLine = makeLogLine(
            now: now, device: device, action: "编辑", target: safeID,
            summary: "直接编辑：\(titlePart)；正文：\(bodyPart)\(updatePart)", notes: editNotes
        )
        let next = try appendBlockToSectionText(edited, sectionKey: "changeLog", blockLines: [logLine], leadingBlank: false)
        return PlannedMutation(
            nextText: next,
            result: MemoMutationResult(
                op: "edit", id: safeID, changed: true, alreadyCompleted: false,
                rebased: options.rebased, time: formatLocalStamp(now), deviceLabel: device.label
            )
        )

    case .setAI(let text):
        guard let aiSection = analysis.sections["ai"] else {
            throw MemoError.invalidInput("当前文档没有「三、用户对 AI 说的话（*）」章节。")
        }
        if text.contains("\u{0000}") {
            throw MemoError.invalidInput("内容包含无法保存的空字符。")
        }
        if text.count > 20_000 {
            throw MemoError.textTooLong
        }
        let normalized = text
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        let inputLines = normalized
            .components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        if inputLines.count > 200 {
            throw MemoError.textTooLong
        }
        let contentLines: [String] = inputLines.isEmpty
            ? ["（暂无）"]
            : inputLines.map { line in
                if line.range(of: #"^[-*]\s+"#, options: .regularExpression) != nil { return line }
                return "- \(line)"
            }
        let existingLines = Array(analysis.parsed.lines[aiSection.contentStart..<aiSection.end])
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        if existingLines == contentLines {
            return PlannedMutation(
                nextText: raw,
                result: MemoMutationResult(
                    op: "ai", id: "第三节", changed: false, alreadyCompleted: false,
                    rebased: options.rebased, time: formatLocalStamp(now), deviceLabel: device.label
                )
            )
        }
        let replaced = try replaceSectionContent(raw, sectionKey: "ai", contentLines: contentLines)
        let logLine = makeLogLine(
            now: now, device: device, action: "编辑", target: "第三节",
            summary: "更新「用户对 AI 说的话」", notes: notes
        )
        let next = try appendBlockToSectionText(replaced, sectionKey: "changeLog", blockLines: [logLine], leadingBlank: false)
        return PlannedMutation(
            nextText: next,
            result: MemoMutationResult(
                op: "ai", id: "第三节", changed: true, alreadyCompleted: false,
                rebased: options.rebased, time: formatLocalStamp(now), deviceLabel: device.label
            )
        )
    }
}
