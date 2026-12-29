import Foundation

// Standalone core verification for the iPhone app. Run with:
// swiftc -swift-version 5 MemoPhone/MemoModels.swift MemoPhone/MemoDocument.swift \
//   MemoPhone/MemoFileService.swift MemoPhone/BackupCenter.swift MemoPhone/DocxTextExtractor.swift MemoPhone/DocxImporter.swift \
//   Tests/main.swift -o /tmp/memophone-core-tests && /tmp/memophone-core-tests

let v3Fixture = """
# 备忘录（共享版）

> 测试用备忘录。
> 最后更新：2026-12-20　｜　文档版本：v3

## 一、给协助记录者的说明

- **本文件是唯一主文档**。
- 编号 R1、R2、R3… 是稳定编号：删除某条后，其余条目的编号保持不变，不重新编号。
- 新记录用「R-日期-设备-序号」，例如 R-20261220-PC-01、R-20261220-MAC-01（现有 R1–R3 保留不变）。

### 多设备同步约定（2026-12-20 新增）

1. **写前先读**：每次修改前重新读取最新版，并检查同步盘里有没有冲突副本。
2. **只追加、不改旧行**：新记录另起编号；要修改就在该条下追加「更新（日期）：…」；完成不抹掉编号，在「四、已完成／已删除」追加「R2｜完成｜时间｜设备」。
3. **编号防撞**：新记录用「R-日期-设备-序号」，例如 R-20261220-PC-01、R-20261220-MAC-01。
4. **冲突取并集**：两边都有新增 → 全部保留、按编号去重。
5. **改动留痕**：每次改动在「五、变更日志」追加一行：时间｜设备｜动作｜编号｜摘要。

## 二、当前备忘记录（共 3 条）

### R1
- 示例记录一的内容。

### R2 — 示例项目
- 关于 示例项目的设置：目前看到的是一个 6 元左右空白的。
- 图待定，预算问题。

### R3 — 示例计划
- 关于示例计划的设计，其中包含配件、组件。
- 配件：预算先定在 100 左右。
- 组件：为定制组件类的。
- 由于有经验，项目与定制组件可以自己制作。

## 三、用户对 AI 说的话（*）

- *示例留言一（示例）
- *示例留言二（示例）

## 四、已完成／已删除

（暂无）

## 五、变更日志（只追加）

- 2026-11-08 13:11｜Windows DSH｜创建｜—｜建立备忘录，记入 R1–R3
- 2026-11-08 13:16｜Windows DSH｜规则｜—｜记入（*）规则与用户的两句（*）留言
- 2026-12-20 21:12｜Windows DSH｜整理｜—｜整理为共享版
- 2026-12-20 21:30｜Windows DSH｜规则｜—｜新增「多设备同步约定」与变更日志

"""

var passed = 0
var failed = 0

func check(_ condition: @autoclosure () throws -> Bool, _ message: String, file: StaticString = #file, line: UInt = #line) {
    do {
        if try condition() {
            passed += 1
        } else {
            failed += 1
            print("✗ \(message) (line \(line))")
        }
    } catch {
        failed += 1
        print("✗ \(message): threw \(error) (line \(line))")
    }
}

func expectThrows<T>(_ message: String, file: StaticString = #file, line: UInt = #line, _ body: () throws -> T, verify: (MemoError) -> Bool = { _ in true }) {
    do {
        _ = try body()
        failed += 1
        print("✗ \(message): did not throw (line \(line))")
    } catch let error as MemoError {
        if verify(error) { passed += 1 } else {
            failed += 1
            print("✗ \(message): unexpected MemoError \(error) (line \(line))")
        }
    } catch {
        failed += 1
        print("✗ \(message): unexpected error \(error) (line \(line))")
    }
}

func makeTempDir() -> URL {
    let url = FileManager.default.temporaryDirectory
        .appendingPathComponent("memophone-tests-\(UUID().uuidString)", isDirectory: true)
    try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

func makeDate(_ y: Int, _ m: Int, _ d: Int, _ h: Int, _ min: Int) -> Date {
    var components = DateComponents()
    components.year = y; components.month = m; components.day = d
    components.hour = h; components.minute = min
    components.timeZone = TimeZone.current
    return Calendar.current.date(from: components)!
}

let mac = DeviceInfo(id: "MAC", label: "Mac DSH")
let pc = DeviceInfo(id: "PC", label: "Windows DSH")
let fixedNow = makeDate(2026, 12, 20, 12, 34)

func writeFixture(_ dir: URL) -> URL {
    let file = dir.appendingPathComponent("备忘录.txt")
    try! v3Fixture.write(to: file, atomically: true, encoding: .utf8)
    return file
}

func testParsing() throws {
    let doc = try analyzeDocument(v3Fixture)
    check(doc.title == "备忘录（共享版）", "title parsed")
    check(doc.activeRecords.count == 3, "3 active records")
    check(doc.completedEntries.count == 0, "0 completed entries")
    check(doc.changeLog.count == 4, "4 change log rows")
    check(doc.records[0].id == "R1" && doc.records[0].title == "", "R1 has no title")
    check(doc.records[1].id == "R2" && doc.records[1].title == "示例项目", "R2 title parsed")
    check(doc.records[1].items.count == 2, "R2 has 2 bullet items")
    check(doc.records[2].items.count == 4, "R3 has 4 bullet items")
}

func testAdd() throws {
    let result = try planMutation(raw: v3Fixture, action: .add(text: "买新配件\n预算 120 元"), options: MutationOptions(now: fixedNow, device: mac))
    check(result.result.id == "R-20261220-MAC-01", "new id is R-20261220-MAC-01")
    check(result.result.changed, "add changed")
    let doc = try analyzeDocument(result.nextText)
    check(doc.counts.current == 4, "count updated to 4")
    check(result.nextText.contains("## 二、当前备忘记录（共 4 条）"), "records heading count 4")
    check(result.nextText.contains("### R-20261220-MAC-01\n- 买新配件\n- 预算 120 元"), "new record block appended")
    check(result.nextText.contains("- 2026-12-20 12:34｜Mac DSH｜新增｜R-20261220-MAC-01｜买新配件 / 预算 120 元"), "change log appended")
    check(doc.changeLog.count == 5, "change log count 5")
}

func testUpdate() throws {
    let result = try planMutation(raw: v3Fixture, action: .update(id: "R2", text: "预算改为 150 元"), options: MutationOptions(now: fixedNow, device: mac))
    check(result.result.id == "R2", "update target R2")
    check(result.nextText.contains("### R2 — 示例项目\n- 关于 示例项目的设置：目前看到的是一个 6 元左右空白的。\n- 图待定，预算问题。\n- 更新（2026-12-20）：预算改为 150 元"), "update line appended under R2")
    check(result.nextText.contains("- 2026-12-20 12:34｜Mac DSH｜更新｜R2｜追加更新：预算改为 150 元"), "update logged")
    let doc = try analyzeDocument(result.nextText)
    check(doc.records.first(where: { $0.id == "R2" })?.items.contains(where: { $0.kind == .update(date: "2026-12-20") && $0.text == "预算改为 150 元" }) == true, "update parsed back")
}

func testComplete() throws {
    let result = try planMutation(raw: v3Fixture, action: .complete(id: "R2"), options: MutationOptions(now: fixedNow, device: mac))
    let doc = try analyzeDocument(result.nextText)
    check(result.result.changed && !result.result.alreadyCompleted, "complete changed")
    check(doc.counts.current == 2, "2 active records after completion")
    check(doc.records.map(\.id) == ["R1", "R3"], "R2 removed without renumbering")
    check(result.nextText.contains("## 二、当前备忘记录（共 2 条）"), "count heading 2")
    check(result.nextText.contains("## 四、已完成／已删除\n\n- R2｜完成｜2026-12-20 12:34｜Mac DSH"), "completion row replaces placeholder")
    check(result.nextText.contains("- 2026-12-20 12:34｜Mac DSH｜完成｜R2｜标记为完成"), "completion logged")
    check(result.result.time == "2026-12-20 12:34" && result.result.deviceLabel == "Mac DSH", "completion result carries the recorded time and device")
    check(doc.completedEntries.first?.time == "2026-12-20 12:34" && doc.completedEntries.first?.device == "Mac DSH", "completed entry parses the recorded completion time")

    let again = try planMutation(raw: result.nextText, action: .complete(id: "R2"), options: MutationOptions(now: fixedNow, device: mac))
    check(!again.result.changed && again.result.alreadyCompleted, "second completion is a no-op")
    check(again.nextText == result.nextText, "second completion leaves document unchanged")

    expectThrows("update after completion is rejected", {
        try planMutation(raw: result.nextText, action: .update(id: "R2", text: "迟到更新"), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .recordClosed = $0 { return true }; return false })
}

func testStaleCompletionBlocked() throws {
    let dir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = writeFixture(dir)
    let clock = { fixedNow }
    let service = MemoFileService(documentURL: file, device: mac, clock: clock)
    let oldState = try service.getState()

    // Another device appends an update to R2 after this page read it.
    let remote = try planMutation(raw: v3Fixture, action: .update(id: "R2", text: "另一台设备刚补充的更新"), options: MutationOptions(now: makeDate(2026, 12, 20, 11, 10), device: pc))
    try remote.nextText.write(to: file, atomically: true, encoding: .utf8)

    expectThrows("stale complete throws staleDocument", {
        try service.perform(action: .complete(id: "R2"), baseRevision: oldState.revision, ackToken: nil)
    }, verify: { $0 == .staleDocument })
    check(try String(contentsOf: file, encoding: .utf8) == remote.nextText, "stale complete writes nothing and keeps remote update")

    let fresh = try service.getState()
    let done = try service.perform(action: .complete(id: "R2"), baseRevision: fresh.revision, ackToken: nil)
    check(done.result.changed && done.state.document.counts.current == 2, "fresh complete succeeds")
    check(done.state.document.completedEntries.first?.id == "R2", "R2 appears in completed")
}

func testRebaseAddAndUpdate() throws {
    let dir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = writeFixture(dir)
    let service = MemoFileService(documentURL: file, device: mac, clock: { fixedNow })
    let oldState = try service.getState()

    let remote = try planMutation(raw: v3Fixture, action: .add(text: "远端新增"), options: MutationOptions(now: makeDate(2026, 12, 20, 11, 0), device: pc))
    try remote.nextText.write(to: file, atomically: true, encoding: .utf8)

    let update = try service.perform(action: .update(id: "R2", text: "本机更新"), baseRevision: oldState.revision, ackToken: nil)
    check(update.result.rebased, "stale update is rebased")
    let text = try String(contentsOf: file, encoding: .utf8)
    check(text.contains("### R-20261220-PC-01\n- 远端新增"), "remote add preserved during rebase")
    check(text.contains("- 更新（2026-12-20）：本机更新"), "local update appended")
    check(text.contains("- 2026-12-20 12:34｜Mac DSH｜更新｜R2｜追加更新：本机更新（写入前已重读合并最新版）"), "rebase noted in log")

    // Competing Mac record takes MAC-01; our next add rebases and takes MAC-02.
    let competing = try planMutation(raw: text, action: .add(text: "另一台 Mac 的记录"), options: MutationOptions(now: makeDate(2026, 12, 20, 11, 30), device: mac))
    try competing.nextText.write(to: file, atomically: true, encoding: .utf8)
    let add = try service.perform(action: .add(text: "本机新增"), baseRevision: update.state.revision, ackToken: nil)
    check(add.result.rebased && add.result.id == "R-20261220-MAC-02", "rebased add avoids id collision")
    let finalText = try String(contentsOf: file, encoding: .utf8)
    check(finalText.contains("### R-20261220-MAC-01\n- 另一台 Mac 的记录"), "competing Mac record preserved")
    check(finalText.contains("### R-20261220-MAC-02\n- 本机新增"), "new Mac record added")
}

func testConflictCopies() throws {
    let dir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = writeFixture(dir)
    let copyURL = dir.appendingPathComponent("备忘录 (conflicted copy).txt")
    let copyText = try planMutation(raw: v3Fixture, action: .add(text: "副本里的记录"), options: MutationOptions(now: makeDate(2026, 12, 20, 11, 5), device: mac)).nextText
    try copyText.write(to: copyURL, atomically: true, encoding: .utf8)
    try "not a conflict copy".write(to: dir.appendingPathComponent("无关备份.txt"), atomically: true, encoding: .utf8)

    let service = MemoFileService(documentURL: file, device: mac, clock: { fixedNow })
    let state = try service.getState()
    check(state.conflictCopies.count == 1 && state.conflictCopies[0].name == "备忘录 (conflicted copy).txt", "conflict copy listed")
    check((service.scanConflictCopies().token).count == 32, "conflict token is 32 hex chars")

    var observedToken = ""
    expectThrows("write without conflict acknowledgement is rejected", {
        try service.perform(action: .add(text: "本机新增"), baseRevision: state.revision, ackToken: nil)
    }, verify: { error in
        if case .conflictCopies(let copies, let token) = error {
            observedToken = token
            return copies.count == 1 && !token.isEmpty
        }
        return false
    })
    check(try String(contentsOf: file, encoding: .utf8) == v3Fixture, "unacknowledged conflict write leaves master unchanged")
    check(try String(contentsOf: copyURL, encoding: .utf8) == copyText, "conflict copy untouched")

    let accepted = try service.perform(action: .add(text: "确认后新增"), baseRevision: state.revision, ackToken: observedToken)
    check(accepted.result.id == "R-20261220-MAC-02", "conflict copy id reserves MAC-01")
    check(accepted.state.conflictCopies.count == 1, "copy remains after write")
    check(try String(contentsOf: copyURL, encoding: .utf8) == copyText, "copy still untouched after write")
    check(try String(contentsOf: file, encoding: .utf8).contains("- 2026-12-20 12:34｜Mac DSH｜新增｜R-20261220-MAC-02｜确认后新增（存在冲突副本，已确认仅写入主文档）"), "acknowledgement noted in change log")
}

func testMissingAndInvalid() throws {
    let dir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = writeFixture(dir)
    let service = MemoFileService(documentURL: file, device: mac, clock: { fixedNow })

    expectThrows("empty add rejected", { try service.perform(action: .add(text: "  \n "), baseRevision: nil, ackToken: nil) }, verify: { if case .invalidInput = $0 { return true }; return false })
    expectThrows("unknown record rejected", { try service.perform(action: .update(id: "R99", text: "x"), baseRevision: nil, ackToken: nil) }, verify: { if case .recordNotFound = $0 { return true }; return false })
    try "# no sections".write(to: file, atomically: true, encoding: .utf8)
    expectThrows("incompatible structure rejected", { _ = try service.getState() }, verify: { if case .invalidDocument = $0 { return true }; return false })

    let missing = MemoFileService(documentURL: dir.appendingPathComponent("nope.txt"), device: mac, clock: { fixedNow })
    expectThrows("missing document rejected", { _ = try missing.getState() }, verify: { if case .missingFile = $0 { return true }; return false })
}

func testLineEndings() throws {
    let crlf = v3Fixture.replacingOccurrences(of: "\n", with: "\r\n")
    let result = try planMutation(raw: crlf, action: .add(text: "CRLF 记录"), options: MutationOptions(now: fixedNow, device: mac))
    check(!result.nextText.replacingOccurrences(of: "\r\n", with: "").contains("\n"), "CRLF preserved")
    check(result.nextText.hasSuffix("\r\n"), "trailing CRLF preserved")

    let noNewline = String(v3Fixture.dropLast())
    let second = try planMutation(raw: noNewline, action: .add(text: "无尾换行记录"), options: MutationOptions(now: fixedNow, device: mac))
    check(!second.nextText.hasSuffix("\n"), "missing trailing newline preserved")
}

func testReminders() throws {
    let once = MemoReminder(line: "- 提醒：2026-12-22 18:00（一次）")
    check(once != nil, "once reminder line parsed")
    check(once?.displayText == "2026-12-22 18:00（一次）", "once reminder display text")
    check(once?.lineText == "- 提醒：2026-12-22 18:00（一次）", "once reminder line round-trips")

    let daily = MemoReminder(rule: .daily(hour: 9, minute: 30))
    check(MemoReminder(line: "- 提醒：每天 09:30") == daily, "daily reminder parsed")
    let weekly = MemoReminder(rule: .weekly(weekday: 4, hour: 18, minute: 0))
    check(MemoReminder(line: "- 提醒：每周三 18:00") == weekly, "weekly reminder parsed")
    check(MemoReminder(line: "- 普通内容") == nil, "ordinary bullet is not a reminder")
    check(MemoReminder(line: "- 提醒： someday") == nil, "malformed reminder is not parsed")

    let set = try planMutation(raw: v3Fixture, action: .setReminder(id: "R2", reminder: daily), options: MutationOptions(now: fixedNow, device: mac))
    check(set.result.op == "reminder" && set.result.changed, "set reminder changed")
    check(set.nextText.contains("- 提醒：每天 09:30\n\n### R3"), "reminder line appended at end of R2 block")
    check(set.nextText.contains("- 2026-12-20 12:34｜Mac DSH｜提醒｜R2｜设置提醒：每天 09:30"), "set reminder logged")
    let afterSet = try analyzeDocument(set.nextText)
    let r2 = afterSet.records.first(where: { $0.id == "R2" })
    check(r2?.reminder == daily, "reminder parsed back from record")
    check(r2?.items.count == 2, "reminder line is not counted as ordinary item")
    check(afterSet.counts.current == 3 && afterSet.counts.changeLog == 5, "set reminder does not change record count")

    let updated = try planMutation(raw: set.nextText, action: .update(id: "R2", text: "预算改为 150 元"), options: MutationOptions(now: fixedNow, device: mac))
    let afterUpdate = try analyzeDocument(updated.nextText)
    let r2Updated = afterUpdate.records.first(where: { $0.id == "R2" })
    check(r2Updated?.reminder == daily, "reminder survives a later update")
    check(r2Updated?.items.last?.text == "预算改为 150 元", "new update is placed before the reminder line")
    check(updated.nextText.contains("- 更新（2026-12-20）：预算改为 150 元\n- 提醒：每天 09:30\n\n### R3"), "reminder stays at the bottom of the record")

    let replaced = try planMutation(raw: updated.nextText, action: .setReminder(id: "R2", reminder: weekly), options: MutationOptions(now: fixedNow, device: mac))
    let replacedDoc = try analyzeDocument(replaced.nextText)
    check(replacedDoc.records.first(where: { $0.id == "R2" })?.reminder == weekly, "reminder replaced")
    check(replaced.nextText.components(separatedBy: "- 提醒：").count - 1 == 1, "only one reminder line remains after replacement")
    check(replaced.nextText.contains("- 提醒：每周三 18:00"), "weekly reminder line written")

    let same = try planMutation(raw: replaced.nextText, action: .setReminder(id: "R2", reminder: weekly), options: MutationOptions(now: fixedNow, device: mac))
    check(!same.result.changed && same.nextText == replaced.nextText, "setting the same reminder is a no-op")

    let removed = try planMutation(raw: replaced.nextText, action: .setReminder(id: "R2", reminder: nil), options: MutationOptions(now: fixedNow, device: mac))
    check(removed.result.changed, "remove reminder changed")
    check(!removed.nextText.contains("- 提醒："), "reminder line removed")
    check(removed.nextText.contains("｜提醒｜R2｜移除提醒"), "remove reminder logged")
    check(try analyzeDocument(removed.nextText).records.first(where: { $0.id == "R2" })?.reminder == nil, "reminder cleared after removal")

    let past = MemoReminder(rule: .once(year: 2026, month: 12, day: 19, hour: 18, minute: 0))
    expectThrows("past one-time reminder rejected", {
        try planMutation(raw: v3Fixture, action: .setReminder(id: "R1", reminder: past), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    let invalidDate = MemoReminder(rule: .once(year: 2026, month: 2, day: 30, hour: 18, minute: 0))
    expectThrows("nonexistent date rejected", {
        try planMutation(raw: v3Fixture, action: .setReminder(id: "R1", reminder: invalidDate), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .invalidInput = $0 { return true }; return false })

    let completed = try planMutation(raw: set.nextText, action: .complete(id: "R2"), options: MutationOptions(now: fixedNow, device: mac))
    check(!completed.nextText.contains("- 提醒：每天 09:30"), "completing a record removes its reminder line")
    expectThrows("reminder on completed record rejected", {
        try planMutation(raw: completed.nextText, action: .setReminder(id: "R2", reminder: daily), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .recordClosed = $0 { return true }; return false })
}

func testReorder() throws {
    let reordered = try planMutation(raw: v3Fixture, action: .reorder(ids: ["R3", "R1", "R2"]), options: MutationOptions(now: fixedNow, device: mac))
    check(reordered.result.op == "reorder" && reordered.result.changed, "reorder changed")
    let doc = try analyzeDocument(reordered.nextText)
    check(doc.records.map(\.id) == ["R3", "R1", "R2"], "record blocks reordered")
    check(doc.activeRecords.map(\.id) == ["R3", "R1", "R2"], "active records reordered")
    check(doc.counts.current == 3 && doc.counts.changeLog == 5, "reorder keeps counts and appends one log")
    check(doc.records.first(where: { $0.id == "R3" })?.items.count == 4, "R3 content moved intact")
    check(doc.records.first(where: { $0.id == "R2" })?.title == "示例项目", "R2 title moved intact")
    check(reordered.nextText.contains("## 二、当前备忘记录（共 3 条）"), "record count heading unchanged")
    check(reordered.nextText.contains("- 2026-12-20 12:34｜Mac DSH｜排序｜—｜调整当前记录顺序：R3 / R1 / R2"), "reorder logged")
    check(reordered.nextText.contains("### R3 — 示例计划\n- 关于示例计划的设计，其中包含配件、组件。"), "R3 heading and first item contiguous after move")

    let same = try planMutation(raw: reordered.nextText, action: .reorder(ids: ["R3", "R1", "R2"]), options: MutationOptions(now: fixedNow, device: mac))
    check(!same.result.changed && same.nextText == reordered.nextText, "same order is a no-op")

    expectThrows("duplicate reorder ids rejected", {
        try planMutation(raw: v3Fixture, action: .reorder(ids: ["R1", "R1", "R2"]), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    expectThrows("missing reorder id rejected", {
        try planMutation(raw: v3Fixture, action: .reorder(ids: ["R1", "R2"]), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .invalidInput = $0 { return true }; return false })

    let daily = MemoReminder(rule: .daily(hour: 9, minute: 30))
    let withReminder = try planMutation(raw: v3Fixture, action: .setReminder(id: "R2", reminder: daily), options: MutationOptions(now: fixedNow, device: mac)).nextText
    let movedReminder = try planMutation(raw: withReminder, action: .reorder(ids: ["R2", "R3", "R1"]), options: MutationOptions(now: fixedNow, device: mac)).nextText
    let movedDoc = try analyzeDocument(movedReminder)
    check(movedDoc.records.first(where: { $0.id == "R2" })?.reminder == daily, "reminder moves with its record")
    check(movedReminder.contains("### R2 — 示例项目\n- 关于 示例项目的设置：目前看到的是一个 6 元左右空白的。\n- 图待定，预算问题。\n- 提醒：每天 09:30\n\n### R3"), "R2 block including reminder moved intact")

    let dir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = writeFixture(dir)
    let service = MemoFileService(documentURL: file, device: mac, clock: { fixedNow })
    let old = try service.getState()
    let remote = try planMutation(raw: v3Fixture, action: .add(text: "另一台新增"), options: MutationOptions(now: fixedNow, device: pc))
    try remote.nextText.write(to: file, atomically: true, encoding: .utf8)
    let before = try String(contentsOf: file, encoding: .utf8)
    expectThrows("stale reorder is blocked", {
        try service.perform(action: .reorder(ids: ["R2", "R1", "R3"]), baseRevision: old.revision, ackToken: nil)
    }, verify: { if case .staleDocument = $0 { return true }; return false })
    check(try String(contentsOf: file, encoding: .utf8) == before, "stale reorder leaves file unchanged")

    let fresh = try service.getState()
    let after = try service.perform(action: .reorder(ids: ["R2", "R1", "R3", "R-20261220-PC-01"]), baseRevision: fresh.revision, ackToken: nil)
    check(after.state.document.activeRecords.map(\.id) == ["R2", "R1", "R3", "R-20261220-PC-01"], "reorder succeeds after reload")
}

func testEdit() throws {
    let edited = try planMutation(
        raw: v3Fixture,
        action: .edit(id: "R2", title: "示例项目（更新）", body: "预算改为 150 元\n图待定", updates: nil),
        options: MutationOptions(now: fixedNow, device: mac)
    )
    check(edited.result.op == "edit" && edited.result.changed, "edit changed")
    let doc = try analyzeDocument(edited.nextText)
    let r2 = doc.records.first(where: { $0.id == "R2" })
    check(r2?.title == "示例项目（更新）", "title directly edited")
    check(r2.map { baseItemTexts($0) } == ["预算改为 150 元", "图待定"], "base body directly edited")
    check(!edited.nextText.contains("关于 示例项目的设置"), "old base body removed")
    check(doc.counts.current == 3 && doc.changeLog.count == 5, "edit keeps counts and appends one log")
    check(edited.nextText.contains("## 二、当前备忘记录（共 3 条）"), "record count heading unchanged after edit")
    check(edited.nextText.contains("- 2026-12-20 12:34｜Mac DSH｜编辑｜R2｜直接编辑：标题「示例项目（更新）」；正文：预算改为 150 元 / 图待定（直接改写原标题与正文，旧内容未另存）"), "edit logged with overwrite note")

    let noChange = try planMutation(
        raw: edited.nextText,
        action: .edit(id: "R2", title: "示例项目（更新）", body: "预算改为 150 元\n图待定", updates: nil),
        options: MutationOptions(now: fixedNow, device: mac)
    )
    check(!noChange.result.changed && noChange.nextText == edited.nextText, "identical edit is a no-op")

    let daily = MemoReminder(rule: .daily(hour: 9, minute: 30))
    let withReminder = try planMutation(raw: v3Fixture, action: .setReminder(id: "R2", reminder: daily), options: MutationOptions(now: fixedNow, device: mac)).nextText
    let withUpdate = try planMutation(raw: withReminder, action: .update(id: "R2", text: "预算改为 150 元"), options: MutationOptions(now: fixedNow, device: mac)).nextText
    let preserved = try planMutation(
        raw: withUpdate,
        action: .edit(id: "R2", title: "", body: "新正文 A\n新正文 B", updates: nil),
        options: MutationOptions(now: fixedNow, device: mac)
    )
    let preservedDoc = try analyzeDocument(preserved.nextText)
    let r2Preserved = preservedDoc.records.first(where: { $0.id == "R2" })
    check(r2Preserved?.title == "", "edit can clear title")
    check(r2Preserved.map { baseItemTexts($0) } == ["新正文 A", "新正文 B"], "base body replaced")
    check(r2Preserved?.items.contains(where: { $0.kind == .update(date: "2026-12-20") && $0.text == "预算改为 150 元" }) == true, "existing update preserved by edit")
    check(r2Preserved?.reminder == daily, "existing reminder preserved by edit")
    check(preserved.nextText.contains("- 更新（2026-12-20）：预算改为 150 元\n- 提醒：每天 09:30\n\n### R3"), "updates and reminder remain at bottom after edit")
    check(preserved.nextText.contains("### R2\n- 新正文 A\n- 新正文 B\n- 更新（2026-12-20）：预算改为 150 元"), "edited body comes before preserved update")
    check(r2Preserved?.updates.count == 1 && r2Preserved?.updates.first?.date == "2026-12-20" && r2Preserved?.updates.first?.text == "预算改为 150 元", "updates parsed as editable blocks")

    let editedUpdate = try planMutation(
        raw: withUpdate,
        action: .edit(id: "R2", title: "示例项目", body: "正文保留", updates: [MemoUpdate(date: "2026-12-20", text: "预算改为 180 元\n补充说明")]),
        options: MutationOptions(now: fixedNow, device: mac)
    )
    let editedUpdateDoc = try analyzeDocument(editedUpdate.nextText)
    let r2EditedUpdate = editedUpdateDoc.records.first(where: { $0.id == "R2" })
    check(r2EditedUpdate?.updates.count == 1 && r2EditedUpdate?.updates.first?.text == "预算改为 180 元\n补充说明", "update text and continuation edited")
    check(r2EditedUpdate?.updates.first?.date == "2026-12-20", "update date preserved during edit")
    check(r2EditedUpdate?.reminder == daily, "reminder preserved while editing update")
    check(editedUpdate.nextText.contains("- 更新（2026-12-20）：预算改为 180 元\n  - 补充说明\n- 提醒：每天 09:30"), "edited update rendered with continuation and reminder")
    check(editedUpdate.nextText.contains("｜直接编辑：标题「示例项目」；正文：正文保留；已改写追加更新（直接改写原标题、正文与追加更新，旧内容未另存）"), "update edit logged")
    expectThrows("empty update text rejected", {
        try planMutation(raw: withUpdate, action: .edit(id: "R2", title: "", body: "新正文", updates: [MemoUpdate(date: "2026-12-20", text: "  ")]), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    expectThrows("invalid update date rejected", {
        try planMutation(raw: withUpdate, action: .edit(id: "R2", title: "", body: "新正文", updates: [MemoUpdate(date: "20-12-2026", text: "改")]), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .invalidInput = $0 { return true }; return false })

    expectThrows("empty body edit rejected", {
        try planMutation(raw: v3Fixture, action: .edit(id: "R2", title: "x", body: "  \n ", updates: nil), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    expectThrows("overlong title edit rejected", {
        try planMutation(raw: v3Fixture, action: .edit(id: "R2", title: String(repeating: "长", count: 201), body: "正文", updates: nil), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    let completed = try planMutation(raw: v3Fixture, action: .complete(id: "R2"), options: MutationOptions(now: fixedNow, device: mac)).nextText
    expectThrows("edit on completed record rejected", {
        try planMutation(raw: completed, action: .edit(id: "R2", title: "x", body: "y", updates: nil), options: MutationOptions(now: fixedNow, device: mac))
    }, verify: { if case .recordClosed = $0 { return true }; return false })

    let dir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = writeFixture(dir)
    let service = MemoFileService(documentURL: file, device: mac, clock: { fixedNow })
    let old = try service.getState()
    let remote = try planMutation(raw: v3Fixture, action: .add(text: "另一台新增"), options: MutationOptions(now: fixedNow, device: pc))
    try remote.nextText.write(to: file, atomically: true, encoding: .utf8)
    let before = try String(contentsOf: file, encoding: .utf8)
    expectThrows("stale edit is blocked", {
        try service.perform(action: .edit(id: "R2", title: "本机标题", body: "本机正文", updates: nil), baseRevision: old.revision, ackToken: nil)
    }, verify: { if case .staleDocument = $0 { return true }; return false })
    check(try String(contentsOf: file, encoding: .utf8) == before, "stale edit leaves file unchanged")
    let fresh = try service.getState()
    let after = try service.perform(action: .edit(id: "R2", title: "本机标题", body: "本机正文", updates: nil), baseRevision: fresh.revision, ackToken: nil)
    check(after.state.document.activeRecords.first(where: { $0.id == "R2" })?.title == "本机标题", "edit succeeds after reload")
    check(after.state.document.activeRecords.contains(where: { $0.id == "R-20261220-PC-01" }), "remote add preserved by edit")
}

func testStaleAddWithoutRefresh() throws {
    let dir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = writeFixture(dir)
    let service = MemoFileService(documentURL: file, device: .iPhone, clock: { fixedNow })
    let old = try service.getState()

    // Another device adds a record after this iPhone read the document.
    let remote = try planMutation(
        raw: v3Fixture,
        action: .add(text: "远端新增"),
        options: MutationOptions(now: makeDate(2026, 12, 20, 11, 0), device: pc)
    )
    try remote.nextText.write(to: file, atomically: true, encoding: .utf8)

    // The iPhone creates a record without refreshing first, using its old revision.
    let local = try service.perform(action: .add(text: "iPhone 未刷新新增"), baseRevision: old.revision, ackToken: nil)
    check(local.result.rebased, "stale add is rebased on the freshly read document")
    check(local.result.id == "R-20261220-IOS-01", "stale add allocates IOS-01 without colliding with remote PC-01")
    let doc = try analyzeDocument(try String(contentsOf: file, encoding: .utf8))
    check(doc.activeRecords.map(\.id) == ["R1", "R2", "R3", "R-20261220-PC-01", "R-20261220-IOS-01"], "remote add preserved and local add appended")
    check(local.state.document.activeRecords.map(\.id) == doc.activeRecords.map(\.id), "returned state contains both remote and local records")
    check(doc.changeLog.contains(where: { $0.target == "R-20261220-PC-01" && $0.summary == "远端新增" }), "remote change log preserved")
    check(doc.changeLog.contains(where: { $0.target == "R-20261220-IOS-01" && $0.summary.contains("写入前已重读合并最新版") }), "local log notes the rebase")
}

func testMultiDocuments() throws {
    let root = makeTempDir()
    defer { try? FileManager.default.removeItem(at: root) }
    let folder = root.appendingPathComponent("SharedMemo", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let mainFile = folder.appendingPathComponent("备忘录.txt")
    try v3Fixture.write(to: mainFile, atomically: true, encoding: .utf8)

    let faq = try MemoFileService.createDocument(
        in: folder,
        named: "示例 FAQ",
        title: "示例常见问题（FAQ）",
        device: mac,
        now: fixedNow
    )
    check(faq.name == "示例 FAQ.md" && faq.displayName == "示例 FAQ", "new document gets .md filename and display name")
    let faqURL = URL(fileURLWithPath: faq.path)
    let faqRaw = try String(contentsOf: faqURL, encoding: .utf8)
    check(faqRaw.contains("# 示例常见问题（FAQ）"), "new document title written")
    check(faqRaw.contains("## 一、基础规则（通用）"), "new document has universal base rules")
    check(faqRaw.contains("## 二、当前备忘记录（共 0 条）"), "new document has empty active section")
    check(faqRaw.contains("## 五、变更日志（只追加）"), "new document has change log section")
    check(faqRaw.contains("｜Mac DSH｜创建｜—｜创建共享备忘录文档「示例常见问题（FAQ）」"), "new document creation is logged")
    let faqDoc = try analyzeDocument(faqRaw)
    check(faqDoc.activeRecords.isEmpty && faqDoc.completedEntries.isEmpty && faqDoc.changeLog.count == 1, "new document parses with 0 records and 1 creation log")

    try "# unrelated\n\nnot a memo".write(to: folder.appendingPathComponent("other.md"), atomically: true, encoding: .utf8)
    try "not v3".write(to: folder.appendingPathComponent("note.txt"), atomically: true, encoding: .utf8)
    try "conflict".write(to: folder.appendingPathComponent("备忘录 (conflicted copy).txt"), atomically: true, encoding: .utf8)

    let docs = MemoFileService.listDocuments(in: folder)
    check(docs.map(\.name) == ["备忘录.txt", "示例 FAQ.md"], "only valid v3 docs are discovered, main document first")
    check(docs.first(where: { $0.name == "示例 FAQ.md" })?.title == "示例常见问题（FAQ）", "document title exposed in discovery")
    check(MemoFileService.documentURL(named: "../evil.md", in: folder) == nil, "path traversal document URL rejected")

    expectThrows("duplicate document rejected", {
        try MemoFileService.createDocument(in: folder, named: "示例 FAQ", device: mac, now: fixedNow)
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    expectThrows("path traversal document creation rejected", {
        try MemoFileService.createDocument(in: folder, named: "../evil", device: mac, now: fixedNow)
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    expectThrows("empty document name rejected", {
        try MemoFileService.createDocument(in: folder, named: "   ", device: mac, now: fixedNow)
    }, verify: { if case .invalidInput = $0 { return true }; return false })

    let faqService = MemoFileService(documentURL: faqURL, device: .iPhone, clock: { fixedNow })
    let added = try faqService.perform(action: .add(text: "无线：音量控制器与普通键盘分开"), baseRevision: nil, ackToken: nil)
    check(added.result.id == "R-20261220-IOS-01", "FAQ document gets its own numbering")
    let faqAfter = try analyzeDocument(try String(contentsOf: faqURL, encoding: .utf8))
    check(faqAfter.activeRecords.count == 1 && faqAfter.changeLog.count == 2, "FAQ document records its own add and log")
    check(try String(contentsOf: mainFile, encoding: .utf8) == v3Fixture, "writing FAQ leaves main document untouched")
    let docsAfter = MemoFileService.listDocuments(in: folder)
    check(docsAfter.count == 2, "both documents remain discoverable")
}

func testAllFileDiscoveryAndPlainText() throws {
    let root = makeTempDir()
    defer { try? FileManager.default.removeItem(at: root) }
    let folder = root.appendingPathComponent("SharedMemo", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let mainFile = folder.appendingPathComponent("备忘录.txt")
    try v3Fixture.write(to: mainFile, atomically: true, encoding: .utf8)
    let notesFile = folder.appendingPathComponent("notes.md")
    try "# Notes\n\nhello plain text\n".write(to: notesFile, atomically: true, encoding: .utf8)
    try "dummy docx bytes".write(to: folder.appendingPathComponent("report.docx"), atomically: true, encoding: .utf8)
    try "key: value\n".write(to: folder.appendingPathComponent("config.yaml"), atomically: true, encoding: .utf8)
    try "secret".write(to: folder.appendingPathComponent(".hidden.md"), atomically: true, encoding: .utf8)

    let files = MemoFileService.listFiles(in: folder)
    check(files.map(\.name) == ["备忘录.txt", "notes.md", "report.docx", "config.yaml"], "all regular files discovered, grouped memo/text/docx/other, hidden and conflict copies skipped")
    check(files.first(where: { $0.name == "备忘录.txt" })?.kind == .memo, "valid v3 file classified as memo")
    check(files.first(where: { $0.name == "notes.md" })?.kind == .text, "non-v3 markdown classified as plain text")
    check(files.first(where: { $0.name == "report.docx" })?.kind == .docx, "docx classified as docx")
    check(files.first(where: { $0.name == "config.yaml" })?.kind == .other, "other file classified as other")
    check(MemoFileService.listDocuments(in: folder).map(\.name) == ["备忘录.txt"], "memo-only discovery still returns only valid v3 docs")
    check(MemoFileService.fileURL(named: "report.docx", in: folder) != nil, "fileURL accepts non-v3 file")
    check(MemoFileService.fileURL(named: "../evil.docx", in: folder) == nil, "fileURL rejects traversal")
    check(MemoFileService.fileURL(named: ".hidden.md", in: folder) == nil, "fileURL rejects hidden files")

    // A folder containing only non-memo files is still a valid selected folder.
    let plainOnly = root.appendingPathComponent("PlainOnly", isDirectory: true)
    try FileManager.default.createDirectory(at: plainOnly, withIntermediateDirectories: true)
    try "plain".write(to: plainOnly.appendingPathComponent("readme.md"), atomically: true, encoding: .utf8)
    check(MemoFileService.resolveDocumentsFolder(in: plainOnly)?.standardizedFileURL.path == plainOnly.standardizedFileURL.path, "folder with only plain files resolves as documents folder")

    let service = MemoFileService(documentURL: notesFile, device: .iPhone, clock: { fixedNow })
    let read = try service.readPlainTextDocument()
    check(read.text == "# Notes\n\nhello plain text\n", "plain text read returns raw file")
    check(!read.revision.isEmpty, "plain text read exposes revision")

    let saved = try service.writePlainTextDocument("# Notes\n\nupdated\n", baseRevision: read.revision)
    check(saved.text == "# Notes\n\nupdated\n", "plain text save returns updated content")
    check(try String(contentsOf: notesFile, encoding: .utf8) == "# Notes\n\nupdated\n", "plain text save writes original file")
    check(try String(contentsOf: mainFile, encoding: .utf8) == v3Fixture, "plain text save leaves v3 memo untouched")

    expectThrows("stale plain text save rejected", {
        try service.writePlainTextDocument("stale overwrite", baseRevision: read.revision)
    }, verify: { $0 == .staleDocument })
    check(try String(contentsOf: notesFile, encoding: .utf8) == "# Notes\n\nupdated\n", "stale plain text save did not overwrite file")

    try "conflict version".write(to: folder.appendingPathComponent("notes (conflicted copy).md"), atomically: true, encoding: .utf8)
    var conflictToken = ""
    expectThrows("plain text save requires conflict acknowledgement", {
        try service.writePlainTextDocument("# Notes\n\nconflict-approved\n", baseRevision: saved.revision)
    }, verify: { error in
        if case .conflictCopies(_, let token) = error { conflictToken = token; return true }
        return false
    })
    check(!conflictToken.isEmpty, "conflict prompt provides acknowledgement token")
    let approved = try service.writePlainTextDocument("# Notes\n\nconflict-approved\n", baseRevision: saved.revision, ackToken: conflictToken)
    check(approved.text == "# Notes\n\nconflict-approved\n", "plain text save succeeds after conflict acknowledgement")
}

func testDocxExtractionAndImport() throws {
    let fixtureURL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .appendingPathComponent("fixtures/sample.docx")
    guard FileManager.default.fileExists(atPath: fixtureURL.path) else {
        print("ℹ︎ docx fixture missing; skipping docx import checks")
        return
    }
    let root = makeTempDir()
    defer { try? FileManager.default.removeItem(at: root) }
    let folder = root.appendingPathComponent("SharedMemo", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let sourceURL = folder.appendingPathComponent("source.docx")
    try FileManager.default.copyItem(at: fixtureURL, to: sourceURL)
    let sourceBefore = try Data(contentsOf: sourceURL)

    let content = try DocxImporter.extract(from: sourceURL)
    check(content.title == "导入测试文档", "docx title extracted")
    check(content.sections.map(\.title) == ["概述", "一、第一段", "二、第二段"], "docx top-level headings become sections")
    check(content.sections[0].lines == ["副标题：用于核心测试"], "docx preamble becomes 概述 record")
    check(content.sections[1].lines.contains("第一条正文") && content.sections[1].lines.contains("第二条正文"), "docx paragraph lines preserved")
    check(content.sections[1].lines.contains("列A ｜ 列B") && content.sections[1].lines.contains("值1 ｜ 值2"), "docx table rows flattened with cell separators")
    check(content.sections[2].lines == ["结尾一行"], "docx second section lines extracted")
    check(content.plainText.contains("导入测试文档") && content.plainText.contains("值1 ｜ 值2"), "docx plain text assembled")

    let info = try MemoFileService.createImportedMemoDocument(
        in: folder,
        named: "导入测试",
        title: content.title,
        sections: content.sections,
        device: .iPhone,
        now: fixedNow
    )
    check(info.name == "导入测试.md" && info.kind == .memo, "docx import creates v3 markdown memo")
    let raw = try String(contentsOfFile: info.path, encoding: .utf8)
    let analysis = try analyzeDocument(raw)
    let snap = analysis.snapshot()
    check(snap.activeRecords.count == 3, "docx import creates one record per section")
    check(snap.activeRecords.map(\.id) == ["R-20261220-IOS-01", "R-20261220-IOS-02", "R-20261220-IOS-03"], "imported records get sequential IDs")
    check(snap.activeRecords[1].title == "一、第一段" && snap.activeRecords[1].items.count == 4, "imported record keeps heading title and bullets")
    check(snap.activeRecords[1].plainText.contains("列A ｜ 列B"), "imported record keeps flattened table row")
    check(snap.changeLog.count == 4, "docx import logs creation plus one 导入 row per record")
    check(snap.changeLog.filter { $0.action == "导入" }.count == 3, "docx import writes 导入 log rows")
    check(raw.contains("## 二、当前备忘记录（共 3 条）"), "docx import updates current record count")
    check(raw.contains("## 一、基础规则（通用）"), "docx import uses universal rules")
    check(try Data(contentsOf: sourceURL) == sourceBefore, "docx import leaves original docx untouched")
    check(MemoFileService.listFiles(in: folder).first(where: { $0.name == "source.docx" })?.kind == .docx, "original docx remains listed as docx")

    let md = try MemoFileService.createImportedMarkdownDocument(
        in: folder,
        named: "导入测试_纯文本",
        content: DocxImporter.markdownBody(for: content),
        title: content.title,
        now: fixedNow
    )
    check(md.name == "导入测试_纯文本.md" && md.kind == .text, "markdown import creates plain text document")
    let mdRaw = try String(contentsOfFile: md.path, encoding: .utf8)
    check(mdRaw.contains("# 导入测试文档") && mdRaw.contains("值1 ｜ 值2"), "markdown import contains extracted title and table text")
    check(MemoFileService.listFiles(in: folder).first(where: { $0.name == md.name })?.kind == .text, "markdown import is classified as plain text, not v3")

    expectThrows("duplicate docx import rejected", {
        try MemoFileService.createImportedMemoDocument(in: folder, named: "导入测试", title: "x", sections: content.sections, device: .iPhone, now: fixedNow)
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    expectThrows("docx import path traversal rejected", {
        try MemoFileService.createImportedMemoDocument(in: folder, named: "../evil", title: "x", sections: content.sections, device: .iPhone, now: fixedNow)
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    expectThrows("empty docx sections rejected", {
        try MemoFileService.createImportedMemoDocument(in: folder, named: "empty", title: "x", sections: [], device: .iPhone, now: fixedNow)
    }, verify: { if case .invalidInput = $0 { return true }; return false })

    // Oversized sections are split into continuation records.
    let many = ImportedSection(title: "长章节", lines: (1...185).map { "第\($0)行" })
    let split = try MemoFileService.createImportedMemoDocument(in: folder, named: "长章节导入", title: "长章节", sections: [many], device: .iPhone, now: fixedNow)
    let splitSnap = try analyzeDocument(try String(contentsOfFile: split.path, encoding: .utf8)).snapshot()
    check(splitSnap.activeRecords.count == 2 && splitSnap.activeRecords[1].title.hasSuffix("（续）"), "oversized docx section split into continuation record")
}

func testBackupCenter() throws {
    let dir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let center = BackupCenter(directoryURL: dir)
    let t0 = Date(timeIntervalSince1970: 1_700_000_000)
    let first = center.recordBackup(documentName: "A.txt", action: "新增", data: Data("version-1".utf8), at: t0)
    check(first != nil, "backup record returns entry")
    check(center.content(for: first!) == "version-1", "backup content can be read back")
    _ = center.recordBackup(documentName: "A.txt", action: "完成", data: Data("version-2".utf8), at: t0.addingTimeInterval(60))
    _ = center.recordBackup(documentName: "B.txt", action: "纯文本保存", data: Data("other".utf8), at: t0.addingTimeInterval(120))
    check(center.entries(for: "A.txt").count == 2, "backups are filtered per document")
    check(center.entries(for: "A.txt").first?.action == "完成", "newest backup first")
    check(center.latestEntry(for: "A.txt")?.byteCount == 9, "backup records byte count")
    check(center.entries(for: "B.txt").count == 1, "other document has its own backups")

    // Per-document cap: keep the newest 20 and remove older content files.
    for index in 0..<25 {
        _ = center.recordBackup(documentName: "A.txt", action: "第\(index)次", data: Data("v\(index)".utf8), at: t0.addingTimeInterval(Double(200 + index)))
    }
    let aEntries = center.entries(for: "A.txt")
    check(aEntries.count == BackupCenter.maxPerDocument, "per-document backup cap enforced")
    check(center.content(for: first!) == nil, "pruned backup content is removed")
    check(center.content(for: aEntries.first!) == "v24", "newest backup content kept")
    check(center.entries(for: "B.txt").count == 1, "pruning one document leaves others intact")

    // Same filename in different folders must not share history or restore scope.
    let scopedDir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: scopedDir) }
    let scoped = BackupCenter(directoryURL: scopedDir)
    _ = scoped.recordBackup(documentName: "A.txt", folderPath: "/one", action: "新增", data: Data("one".utf8))
    _ = scoped.recordBackup(documentName: "A.txt", folderPath: "/two", action: "新增", data: Data("two".utf8))
    check(scoped.entries(for: "A.txt", folderPath: "/one").count == 1, "backups are isolated by folder path")
    check(scoped.content(for: scoped.entries(for: "A.txt", folderPath: "/one").first!) == "one", "folder A backup content")
    check(scoped.content(for: scoped.entries(for: "A.txt", folderPath: "/two").first!) == "two", "folder B backup content")
    let scopedEntry = scoped.entries(for: "A.txt", folderPath: "/one").first!
    scoped.renameDocument(from: "A.txt", to: "Renamed.txt", folderPath: "/one")
    check(scoped.entries(for: "Renamed.txt", folderPath: "/one").first?.id == scopedEntry.id, "rename keeps folder scope")
    check(scoped.entries(for: "A.txt", folderPath: "/two").count == 1, "rename in one folder leaves other folder untouched")
}

func testAIStatementsAndCompletionTitle() throws {
    let parsed = try analyzeDocument(v3Fixture)
    check(parsed.snapshot().aiStatements.count == 2, "section III statements are parsed")
    check(parsed.snapshot().aiStatements.first?.text.hasPrefix("*示例留言一") == true, "AI statement text strips bullet")

    let edited = try planMutation(
        raw: v3Fixture,
        action: .setAI(text: "第一句对 AI 说的话\n- 第二句"),
        options: MutationOptions(now: fixedNow, device: mac)
    )
    check(edited.result.op == "ai" && edited.result.changed, "setAI changes section III")
    let editedDoc = try analyzeDocument(edited.nextText)
    check(editedDoc.snapshot().aiStatements.map(\.text) == ["第一句对 AI 说的话", "第二句"], "AI statements round-trip after edit")
    check(edited.nextText.contains("- 2026-12-20 12:34｜Mac DSH｜编辑｜第三节｜更新「用户对 AI 说的话」"), "AI section edit is logged")
    let unchanged = try planMutation(raw: edited.nextText, action: .setAI(text: "第一句对 AI 说的话\n- 第二句"), options: MutationOptions(now: fixedNow, device: mac))
    check(!unchanged.result.changed && unchanged.nextText == edited.nextText, "unchanged AI statements are a no-op")
    let cleared = try planMutation(raw: edited.nextText, action: .setAI(text: "   "), options: MutationOptions(now: fixedNow, device: mac))
    check(try analyzeDocument(cleared.nextText).snapshot().aiStatements.isEmpty, "empty AI section becomes placeholder")
    check(cleared.nextText.contains("## 三、用户对 AI 说的话（*）\n\n（暂无）"), "empty AI section keeps placeholder")

    let completion = try planMutation(raw: v3Fixture, action: .complete(id: "R2"), options: MutationOptions(now: fixedNow, device: mac))
    let completionDoc = try analyzeDocument(completion.nextText)
    check(completionDoc.completedEntries.first?.title == "示例项目", "completion line preserves the record title")
    check(completion.nextText.contains("- R2｜完成｜2026-12-20 12:34｜Mac DSH｜示例项目"), "completion row appends title after device")
    let legacy = try analyzeDocument(completion.nextText.replacingOccurrences(of: "｜示例项目", with: ""))
    check(legacy.completedEntries.first?.title == "" && legacy.completedEntries.first?.device == "Mac DSH", "legacy 4-column completion rows still parse")

    // File-service round trip for section III and stale protection.
    let dir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = writeFixture(dir)
    let service = MemoFileService(documentURL: file, device: .iPhone, clock: { fixedNow })
    let base = try service.getState().revision
    let outcome = try service.perform(action: .setAI(text: "通过文件服务保存"), baseRevision: base, ackToken: nil)
    check(outcome.state.document.aiStatements.map(\.text) == ["通过文件服务保存"], "file service saves AI statements")
    expectThrows("stale AI section edit is rejected", {
        try service.perform(action: .setAI(text: "旧版本写入"), baseRevision: base, ackToken: nil)
    }, verify: { $0 == .staleDocument })

    let later = fixedNow.addingTimeInterval(86_400)
    let nextDay = try planMutation(raw: v3Fixture, action: .add(text: "次日写入"), options: MutationOptions(now: later, device: mac))
    check(nextDay.nextText.contains("> 最后更新：2026-12-21　｜　文档版本：v3"), "header last-updated date follows the write date")
    let noHeader = try planMutation(raw: v3Fixture.replacingOccurrences(of: "> 最后更新：2026-12-20　｜　文档版本：v3\n", with: ""), action: .add(text: "无头部日期"), options: MutationOptions(now: later, device: mac))
    check(!noHeader.nextText.contains("> 最后更新："), "documents without a last-updated header are left unchanged")
}

func testRenameAndDeleteFiles() throws {
    let dir = makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }
    let a = dir.appendingPathComponent("备忘.txt")
    let b = dir.appendingPathComponent("其他.txt")
    try "A".write(to: a, atomically: true, encoding: .utf8)
    try "B".write(to: b, atomically: true, encoding: .utf8)

    let renamed = try MemoFileService.renameFile(named: "备忘.txt", to: "新名字", in: dir)
    check(renamed == "新名字.txt", "rename keeps the original extension when omitted")
    check(FileManager.default.fileExists(atPath: dir.appendingPathComponent("新名字.txt").path), "renamed file exists")
    check(!FileManager.default.fileExists(atPath: a.path), "old file name is gone after rename")
    expectThrows("rename refuses to overwrite", {
        _ = try MemoFileService.renameFile(named: "新名字.txt", to: "其他.txt", in: dir)
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    expectThrows("rename rejects path separators", {
        _ = try MemoFileService.renameFile(named: "新名字.txt", to: "子目录/坏名字", in: dir)
    }, verify: { if case .invalidInput = $0 { return true }; return false })
    let explicit = try MemoFileService.renameFile(named: "其他.txt", to: "其他.md", in: dir)
    check(explicit == "其他.md", "rename accepts an explicit new extension")

    let backups = BackupCenter(directoryURL: makeTempDir())
    let entry = backups.recordBackup(documentName: "新名字.txt", action: "新增", data: Data("old".utf8))!
    backups.renameDocument(from: "新名字.txt", to: "另一个名字.txt")
    check(backups.entries(for: "新名字.txt").isEmpty, "renamed backup leaves old document name")
    check(backups.entries(for: "另一个名字.txt").first?.id == entry.id, "renamed backup is reachable under new name")
    check(backups.content(for: entry) == "old", "renamed backup content is intact")

    try MemoFileService.deleteFile(named: "新名字.txt", in: dir)
    check(!FileManager.default.fileExists(atPath: dir.appendingPathComponent("新名字.txt").path), "delete removes the file")
    expectThrows("delete missing file fails cleanly", {
        try MemoFileService.deleteFile(named: "不存在.txt", in: dir)
    }, verify: { if case .missingFile = $0 { return true }; return false })

    let restoreURL = MemoFileService.writableFileURL(named: "已删除.txt", in: dir)
    check(restoreURL != nil && !FileManager.default.fileExists(atPath: restoreURL!.path), "writableFileURL allows recreating a deleted file")
    check(MemoFileService.writableFileURL(named: "../逃逸.txt", in: dir) == nil, "writableFileURL rejects path traversal")
    check(MemoFileService.writableFileURL(named: ".hidden", in: dir) == nil, "writableFileURL rejects hidden names")
}

do {
    try testParsing()
    try testAdd()
    try testUpdate()
    try testComplete()
    try testStaleCompletionBlocked()
    try testRebaseAddAndUpdate()
    try testConflictCopies()
    try testMissingAndInvalid()
    try testLineEndings()
    try testReminders()
    try testReorder()
    try testEdit()
    try testStaleAddWithoutRefresh()
    try testMultiDocuments()
    try testAllFileDiscoveryAndPlainText()
    try testDocxExtractionAndImport()
    try testBackupCenter()
    try testAIStatementsAndCompletionTitle()
    try testRenameAndDeleteFiles()
} catch {
    failed += 1
    print("✗ uncaught test error: \(error)")
}

print("\(passed) checks passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
