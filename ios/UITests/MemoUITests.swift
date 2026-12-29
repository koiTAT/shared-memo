import XCTest

final class MemoUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private func attachScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func tapWhenHittable(_ button: XCUIElement, app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(button.waitForExistence(timeout: 10), "button did not appear", file: file, line: line)
        if !button.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(button.waitForExistence(timeout: 5), "button disappeared", file: file, line: line)
        button.tap()
    }

    private func waitForLabel(_ element: XCUIElement, contains text: String, timeout: TimeInterval = 8) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if element.exists && element.label.contains(text) { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        } while Date() < deadline
        return element.exists && element.label.contains(text)
    }

    private func allowNotificationsIfNeeded() {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let alert = springboard.alerts.firstMatch
        guard alert.waitForExistence(timeout: 5) else { return }
        let allow = alert.buttons.matching(NSPredicate(format: "label CONTAINS '允许' OR label CONTAINS 'Allow'")).firstMatch
        if allow.exists {
            allow.tap()
        }
    }

    private func dismissNotificationBannerIfNeeded() {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        // Banners are exposed as BannerNotification (not Other), so query all
        // descendants; otherElements never matched them on iOS 27.
        let banner = springboard.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == 'NotificationShortLookView'")
        ).firstMatch
        if banner.waitForExistence(timeout: 1) {
            banner.swipeUp()
            _ = banner.waitForNonExistence(timeout: 2)
        }
    }

    private func tapEditSaveAndWaitForAlert(app: XCUIApplication, message: String, file: StaticString = #filePath, line: UInt = #line) {
        let save = app.buttons["editSaveButton"]
        let alert = app.alerts.firstMatch
        for _ in 0..<3 {
            dismissNotificationBannerIfNeeded()
            if alert.exists { return }
            save.tap()
            if alert.waitForExistence(timeout: 4) { return }
        }
        XCTAssertTrue(alert.waitForExistence(timeout: 4), message, file: file, line: line)
    }

    private func chooseDocument(_ name: String, app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let picker = app.buttons["documentPicker"]
        XCTAssertTrue(picker.waitForExistence(timeout: 10), "document picker missing", file: file, line: line)
        picker.tap()
        let exact = app.buttons[name]
        if exact.waitForExistence(timeout: 4) {
            exact.tap()
        } else {
            let fallback = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", name)).firstMatch
            XCTAssertTrue(fallback.waitForExistence(timeout: 4), "document menu item missing: \(name)", file: file, line: line)
            fallback.tap()
        }
    }

    func testAddUpdateCompleteOnDisposableFolder() throws {
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITest"
        app.launch()

        // The test folder is seeded with a copy of the real v3 document.
        XCTAssertTrue(app.staticTexts["R1"].waitForExistence(timeout: 20), "memo home did not load")
        XCTAssertTrue(app.staticTexts["示例项目"].exists, "fixture record R2 missing")
        attachScreenshot("01-home-loaded")

        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyyMMdd"
        formatter.timeZone = .current
        let newID = "R-\(formatter.string(from: Date()))-IOS-01"

        // 1. Add a new record.
        app.buttons["addRecordButton"].tap()
        let editor = app.textViews["memoEditor"]
        XCTAssertTrue(editor.waitForExistence(timeout: 10), "add editor did not appear")
        editor.tap()
        editor.typeText("iPhone UI test record\nbudget 88")
        attachScreenshot("02-add-editor")
        dismissNotificationBannerIfNeeded()
        app.buttons["保存"].tap()

        let addedNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已新增 \(newID)")).firstMatch
        XCTAssertTrue(addedNotice.waitForExistence(timeout: 12), "add success notice for \(newID) did not appear")
        attachScreenshot("03-after-add")

        // 2. Append an update to R1.
        tapWhenHittable(app.buttons["update-R1"], app: app)
        let updateEditor = app.textViews["memoEditor"]
        XCTAssertTrue(updateEditor.waitForExistence(timeout: 10), "update editor did not appear")
        updateEditor.tap()
        updateEditor.typeText("iphone appended update")
        attachScreenshot("04-update-editor")
        dismissNotificationBannerIfNeeded()
        app.buttons["保存"].tap()

        let updatedNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已向 R1 追加更新")).firstMatch
        XCTAssertTrue(updatedNotice.waitForExistence(timeout: 12), "update success notice did not appear")
        attachScreenshot("05-after-update")

        // 3. Complete R1. The confirmation must warn about removal; cancel first
        // to verify the warning path, then confirm.
        tapWhenHittable(app.buttons["complete-R1"], app: app)
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 8), "completion alert did not appear")
        XCTAssertTrue(alert.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "不另存、无撤销")).firstMatch.exists, "completion warning is not explicit")
        attachScreenshot("06-complete-confirmation")
        alert.buttons["取消"].tap()
        XCTAssertTrue(app.staticTexts["R1"].waitForExistence(timeout: 5), "R1 should remain after cancel")

        tapWhenHittable(app.buttons["complete-R1"], app: app)
        let confirmAlert = app.alerts.firstMatch
        XCTAssertTrue(confirmAlert.waitForExistence(timeout: 8), "completion alert did not reappear")
        confirmAlert.buttons["确认完成"].tap()

        let celebration = app.descendants(matching: .any)["completionCelebration"]
        XCTAssertTrue(celebration.waitForExistence(timeout: 4), "completion effect did not appear")
        XCTAssertTrue(celebration.label.contains("R1"), "completion effect does not mention the completed record")
        attachScreenshot("07-completion-effect")

        let completedNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已将 R1 标记完成")).firstMatch
        XCTAssertTrue(completedNotice.waitForExistence(timeout: 12), "completion success notice did not appear")
        attachScreenshot("07-after-complete")

        // Scroll to the completed section and expand the collapsed change log.
        let completedHeader = app.staticTexts["已完成记录"]
        for _ in 0..<5 {
            if completedHeader.exists && completedHeader.isHittable { break }
            app.swipeUp()
        }
        XCTAssertTrue(completedHeader.waitForExistence(timeout: 6), "completed section did not appear")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "完成时间：")).firstMatch.waitForExistence(timeout: 5), "completed record did not show its completion time")
        attachScreenshot("08-completed-section")

        let toggleLog = app.buttons["toggleLog"]
        for _ in 0..<6 where !toggleLog.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(toggleLog.waitForExistence(timeout: 5), "change log toggle did not appear")
        toggleLog.tap()
        XCTAssertTrue(app.staticTexts["标记为完成"].waitForExistence(timeout: 6), "change log rows did not expand")
        attachScreenshot("09-log-expanded")
    }

    func testReminderSetChangeAndRemoveOnDisposableFolder() throws {
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestReminder"
        app.launch()

        XCTAssertTrue(app.staticTexts["R1"].waitForExistence(timeout: 20), "reminder fixture did not load")
        attachScreenshot("10-home-with-bell")

        // First reminder: one-time, default future time; this also triggers the
        // system notification-permission prompt on first use.
        app.buttons["remind-R1"].tap()
        XCTAssertTrue(app.buttons["reminderSaveButton"].waitForExistence(timeout: 10), "reminder editor did not appear")
        attachScreenshot("11-reminder-editor-once")
        app.buttons["reminderSaveButton"].tap()
        allowNotificationsIfNeeded()

        let setNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已为 R1 设置提醒")).firstMatch
        XCTAssertTrue(setNotice.waitForExistence(timeout: 15), "reminder save notice did not appear")
        XCTAssertTrue(app.buttons["reminderLine-R1"].waitForExistence(timeout: 8), "reminder line did not appear on card")
        attachScreenshot("12-reminder-saved-once")

        // Change to daily.
        app.buttons["remind-R1"].tap()
        XCTAssertTrue(app.buttons["reminderSaveButton"].waitForExistence(timeout: 10), "reminder editor did not reopen")
        app.buttons["每天"].tap()
        attachScreenshot("13-reminder-editor-daily")
        app.buttons["reminderSaveButton"].tap()
        let dailyNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已为 R1 设置提醒：每天")).firstMatch
        XCTAssertTrue(dailyNotice.waitForExistence(timeout: 15), "daily reminder notice did not appear")
        XCTAssertTrue(app.buttons["reminderLine-R1"].waitForExistence(timeout: 8), "daily reminder line did not appear")
        attachScreenshot("14-reminder-saved-daily")

        // Change to weekly (default weekday: Monday, time: 18:00).
        app.buttons["remind-R1"].tap()
        XCTAssertTrue(app.buttons["reminderSaveButton"].waitForExistence(timeout: 10), "reminder editor did not reopen for weekly")
        app.buttons["每周"].tap()
        attachScreenshot("15-reminder-editor-weekly")
        app.buttons["reminderSaveButton"].tap()
        let weeklyNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已为 R1 设置提醒：每周一")).firstMatch
        XCTAssertTrue(weeklyNotice.waitForExistence(timeout: 15), "weekly reminder notice did not appear")
        XCTAssertTrue(app.buttons["reminderLine-R1"].waitForExistence(timeout: 8), "weekly reminder line did not appear")
        attachScreenshot("16-reminder-saved-weekly")

        // Remove the reminder.
        app.buttons["remind-R1"].tap()
        XCTAssertTrue(app.buttons["removeReminderButton"].waitForExistence(timeout: 10), "remove-reminder button did not appear")
        app.buttons["removeReminderButton"].tap()
        let removedNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已移除 R1 的提醒")).firstMatch
        XCTAssertTrue(removedNotice.waitForExistence(timeout: 15), "reminder removal notice did not appear")
        XCTAssertFalse(app.buttons["reminderLine-R1"].waitForExistence(timeout: 2), "reminder line should be gone after removal")
        attachScreenshot("17-reminder-removed")
    }

    func testReorderOnDisposableFolder() throws {
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestReorder"
        app.launch()

        XCTAssertTrue(app.staticTexts["R1"].waitForExistence(timeout: 20), "reorder fixture did not load")
        app.buttons["reorderButton"].tap()
        XCTAssertTrue(app.buttons["reorderSaveButton"].waitForExistence(timeout: 10), "reorder sheet did not appear")
        attachScreenshot("18-reorder-sheet")

        let handleR1 = app.buttons["Reorder R1"]
        let handleR3 = app.buttons["Reorder R3"]
        XCTAssertTrue(handleR1.waitForExistence(timeout: 8), "R1 reorder handle missing")
        XCTAssertTrue(handleR3.waitForExistence(timeout: 8), "R3 reorder handle missing")
        handleR1.press(forDuration: 0.8, thenDragTo: handleR3)
        attachScreenshot("19-reorder-after-drag")
        dismissNotificationBannerIfNeeded()

        app.buttons["reorderSaveButton"].tap()
        let notice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已调整记录顺序")).firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: 12), "reorder success notice did not appear")
        attachScreenshot("20-reorder-saved")
    }

    func testDirectEditOnDisposableFolder() throws {
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestEdit"
        app.launch()

        XCTAssertTrue(app.staticTexts["示例项目"].waitForExistence(timeout: 20), "edit fixture did not load")
        app.buttons["edit-R2"].tap()
        let titleField = app.textFields["editTitleField"]
        let bodyEditor = app.textViews["editBodyEditor"]
        XCTAssertTrue(titleField.waitForExistence(timeout: 10), "edit title field did not appear")
        XCTAssertTrue(bodyEditor.exists, "edit body editor did not appear")
        attachScreenshot("21-edit-sheet")

        titleField.tap()
        titleField.typeText(" 已编辑")
        attachScreenshot("22-edit-title")

        tapEditSaveAndWaitForAlert(app: app, message: "edit confirmation did not appear")
        let confirm = app.alerts.firstMatch
        XCTAssertTrue(confirm.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "旧内容不另存")).firstMatch.exists, "edit warning is not explicit")
        attachScreenshot("23-edit-confirm")
        confirm.buttons["确认改写"].tap()

        let notice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已更新 R2 的内容")).firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: 12), "edit success notice did not appear")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "示例项目 已编辑")).firstMatch.waitForExistence(timeout: 8), "edited title did not appear on card")
        attachScreenshot("24-edit-saved")

        // Second edit: change the text of an appended update; its date must stay.
        let updateTarget = "R-20261221-MAC-01"
        app.buttons["edit-\(updateTarget)"].tap()
        let updateEditor = app.textFields["editUpdateEditor-0"]
        XCTAssertTrue(updateEditor.waitForExistence(timeout: 10), "appended update editor did not appear")
        updateEditor.tap()
        updateEditor.typeText("（已修改）")
        attachScreenshot("25-edit-update")
        tapEditSaveAndWaitForAlert(app: app, message: "update edit confirmation did not appear")
        let updateConfirm = app.alerts.firstMatch
        updateConfirm.buttons["确认改写"].tap()
        let updateNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已更新 \(updateTarget) 的内容")).firstMatch
        XCTAssertTrue(updateNotice.waitForExistence(timeout: 12), "update edit success notice did not appear")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "（已修改）")).firstMatch.waitForExistence(timeout: 8), "edited update did not appear on card")
        attachScreenshot("26-edit-update-saved")
    }

    func testMultiDocumentSwitchAndCreateOnDisposableFolder() throws {
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestMultiDoc2"
        app.launch()

        XCTAssertTrue(app.staticTexts["示例项目"].waitForExistence(timeout: 20), "main document did not load")
        XCTAssertTrue(app.buttons["documentPicker"].exists, "document picker missing on home")
        attachScreenshot("27-multidoc-main")

        // Switch to the FAQ document.
        chooseDocument("示例 FAQ", app: app)
        XCTAssertTrue(app.staticTexts["无线问题"].waitForExistence(timeout: 15), "FAQ document did not load")
        XCTAssertTrue(app.staticTexts["音量控制器和普通键盘分开整理。"].exists, "FAQ record missing")
        XCTAssertFalse(app.staticTexts["示例项目"].exists, "main record should not appear in FAQ document")
        attachScreenshot("28-multidoc-faq")

        // Add a record in FAQ: it must use FAQ's own numbering/log.
        app.buttons["addRecordButton"].tap()
        let editor = app.textViews["memoEditor"]
        XCTAssertTrue(editor.waitForExistence(timeout: 10), "add editor did not appear in FAQ")
        editor.tap()
        editor.typeText("FAQ UI test item")
        dismissNotificationBannerIfNeeded()
        app.buttons["保存"].tap()
        let idDate = DateFormatter()
        idDate.locale = Locale(identifier: "en_US_POSIX")
        idDate.dateFormat = "yyyyMMdd"
        let faqNewID = "R-\(idDate.string(from: Date()))-IOS-01"
        let addedNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已新增 \(faqNewID)")).firstMatch
        XCTAssertTrue(addedNotice.waitForExistence(timeout: 12), "FAQ add notice did not appear")
        attachScreenshot("29-multidoc-faq-added")

        // Switch back: main records must be intact and FAQ's new record must not appear.
        chooseDocument("备忘录", app: app)
        XCTAssertTrue(app.staticTexts["示例项目"].waitForExistence(timeout: 15), "main document did not reload")
        XCTAssertFalse(app.staticTexts["FAQ UI test item"].waitForExistence(timeout: 2), "FAQ record leaked into main document")
        attachScreenshot("30-multidoc-back-main")

        // Create a new document from the selector.
        let newDocumentName = "Test Notes \(Int(Date().timeIntervalSince1970))"
        app.buttons["documentPicker"].tap()
        let newDocButton = app.buttons["新建文档…"]
        XCTAssertTrue(newDocButton.waitForExistence(timeout: 8), "new-document menu item missing")
        newDocButton.tap()
        let nameField = app.textFields["newDocumentNameField"]
        XCTAssertTrue(nameField.waitForExistence(timeout: 10), "new-document name field missing")
        nameField.tap()
        nameField.typeText(newDocumentName)
        dismissNotificationBannerIfNeeded()
        app.buttons["newDocumentSaveButton"].tap()
        XCTAssertTrue(app.staticTexts["还没有当前记录"].waitForExistence(timeout: 15), "new document did not open")
        XCTAssertTrue(app.staticTexts[newDocumentName].waitForExistence(timeout: 8), "new document name not shown in selector")
        attachScreenshot("31-multidoc-new-document")
    }

    func testAllFilesTextEditAndDocxImportOnDisposableFolder() throws {
        let app = XCUIApplication()
        // Dedicated folder: the test imports docx files, so reusing an old
        // folder accumulates artifacts and pushes later fixtures off-screen.
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestFiles3"
        app.launch()

        XCTAssertTrue(app.staticTexts["示例项目"].waitForExistence(timeout: 20), "memo fixture did not load")
        app.buttons["documentPicker"].tap()
        XCTAssertTrue(app.buttons["Plain Notes"].waitForExistence(timeout: 8), "plain text file not listed in selector")
        XCTAssertTrue(app.buttons["sample"].exists, "docx file not listed in selector")
        XCTAssertTrue(app.buttons["config"].exists, "other file not listed in selector")
        attachScreenshot("32-all-files-menu")

        // Open a non-v3 markdown file in the simple plain-text editor.
        app.buttons["Plain Notes"].tap()
        let editor = app.textViews["plainTextEditor"]
        XCTAssertTrue(editor.waitForExistence(timeout: 15), "plain text editor did not open")
        XCTAssertTrue((editor.value as? String ?? "").contains("普通文本测试内容"), "plain text content did not load")
        XCTAssertFalse(app.buttons["addRecordButton"].exists, "plain text screen should not show memo add button")
        attachScreenshot("33-plain-text-editor")
        editor.tap()
        editor.typeText("\nUI 追加纯文本")
        dismissNotificationBannerIfNeeded()
        let saveButton = app.buttons["plainTextSaveButton"]
        XCTAssertTrue(saveButton.waitForExistence(timeout: 5), "plain text save button missing")
        let enabledExpectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: saveButton)
        XCTAssertEqual(XCTWaiter().wait(for: [enabledExpectation], timeout: 5), .completed, "plain text save button did not become enabled")
        dismissNotificationBannerIfNeeded()
        saveButton.tap()
        let savedNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已保存「Plain Notes」")).firstMatch
        XCTAssertTrue(savedNotice.waitForExistence(timeout: 12), "plain text save notice did not appear")
        attachScreenshot("34-plain-text-saved")

        // Open the Word document: read-only preview plus import button.
        chooseDocument("sample", app: app)
        let importButton = app.buttons["importDocxButton"]
        XCTAssertTrue(importButton.waitForExistence(timeout: 15), "docx preview/import button did not appear")
        attachScreenshot("35-docx-preview")
        importButton.tap()
        let nameField = app.textFields["importNameField"]
        XCTAssertTrue(nameField.waitForExistence(timeout: 15), "docx import sheet did not appear")
        let newName = "docx-import-\(Int(Date().timeIntervalSince1970))"
        nameField.doubleTap()
        nameField.typeText(newName)
        dismissNotificationBannerIfNeeded()
        attachScreenshot("36-docx-import-sheet")
        app.buttons["importConfirmButton"].tap()
        let importNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已从「sample」导入")).firstMatch
        XCTAssertTrue(importNotice.waitForExistence(timeout: 20), "docx import notice did not appear")
        XCTAssertTrue(app.staticTexts["概述"].waitForExistence(timeout: 10), "imported record did not appear")
        XCTAssertTrue(app.buttons["addRecordButton"].exists, "imported v3 document should open with memo actions")
        attachScreenshot("37-docx-imported")
    }

    func testSearchAIAndBackupOnDisposableFolder() throws {
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestSearch"
        app.launch()

        XCTAssertTrue(app.staticTexts["示例项目"].waitForExistence(timeout: 20), "memo fixture did not load")

        // Scroll to the AI statements section and edit it.
        let aiHeader = app.staticTexts["对 AI 说的话"]
        for _ in 0..<6 {
            if aiHeader.exists && aiHeader.isHittable { break }
            app.swipeUp()
        }
        XCTAssertTrue(aiHeader.waitForExistence(timeout: 8), "AI statements section missing")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "示例留言一")).firstMatch.exists, "original AI statement missing")
        attachScreenshot("47-ai-section")

        tapWhenHittable(app.buttons["editAIButton"], app: app)
        let aiEditor = app.textViews["aiEditor"]
        XCTAssertTrue(aiEditor.waitForExistence(timeout: 10), "AI editor did not open")
        aiEditor.tap()
        aiEditor.typeText("\nAI UI 测试留言")
        dismissNotificationBannerIfNeeded()
        app.buttons["aiSaveButton"].tap()
        for _ in 0..<4 { app.swipeDown() }
        let aiNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已更新「对 AI 说的话")).firstMatch
        XCTAssertTrue(aiNotice.waitForExistence(timeout: 12), "AI edit success notice did not appear")
        for _ in 0..<5 {
            if app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "AI UI 测试留言")).firstMatch.exists { break }
            app.swipeUp()
        }
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "AI UI 测试留言")).firstMatch.exists, "edited AI statement not visible")
        attachScreenshot("48-ai-edited")

        // Restore the automatic pre-edit backup from the Info sheet.
        app.buttons["关于与设置"].tap()
        let backupsButton = app.buttons["openBackupsButton"]
        XCTAssertTrue(backupsButton.waitForExistence(timeout: 10), "backup entry button missing in info sheet")
        backupsButton.tap()
        let backupRow = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'backupRow-'")).firstMatch
        XCTAssertTrue(backupRow.waitForExistence(timeout: 10), "no automatic backup row appeared after AI edit")
        attachScreenshot("49-backup-history")
        backupRow.tap()
        let restoreAlert = app.alerts.firstMatch
        XCTAssertTrue(restoreAlert.waitForExistence(timeout: 8), "restore confirmation did not appear")
        restoreAlert.buttons["恢复"].tap()
        let doneButton = app.buttons["完成"]
        XCTAssertTrue(doneButton.waitForExistence(timeout: 10), "info sheet did not return after restore")
        doneButton.tap()
        let restoredNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已恢复")).firstMatch
        XCTAssertTrue(restoredNotice.waitForExistence(timeout: 12), "restore success notice did not appear")

        // Search filters records.
        for _ in 0..<4 { app.swipeDown() }
        let search = app.textFields["memoSearchField"]
        XCTAssertTrue(search.waitForExistence(timeout: 8), "memo search field missing")
        search.tap()
        search.typeText("示例项目")
        dismissNotificationBannerIfNeeded()
        XCTAssertTrue(app.buttons["edit-R2"].waitForExistence(timeout: 8), "search did not keep matching record R2")
        XCTAssertFalse(app.buttons["edit-R1"].exists, "search did not hide non-matching record R1")
        attachScreenshot("50-search-result")
        dismissNotificationBannerIfNeeded()
        app.buttons["清除搜索"].tap()
        XCTAssertTrue(app.buttons["edit-R1"].waitForExistence(timeout: 8), "clearing search did not restore all records")

        // Filter to change log only; the log auto-expands.
        app.buttons["memoFilterMenu"].tap()
        let logFilter = app.buttons["变更日志"]
        XCTAssertTrue(logFilter.waitForExistence(timeout: 5), "log filter option missing")
        logFilter.tap()
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "整理为共享版")).firstMatch.waitForExistence(timeout: 8), "filtered change log did not appear")
        XCTAssertFalse(app.buttons["edit-R1"].exists, "log filter should hide active record cards")
        attachScreenshot("51-filter-logs")
        app.buttons["memoFilterMenu"].tap()
        let clearFilter = app.buttons["清除搜索与筛选"]
        XCTAssertTrue(clearFilter.waitForExistence(timeout: 5), "clear filter option missing")
        clearFilter.tap()
        XCTAssertTrue(app.buttons["edit-R2"].waitForExistence(timeout: 8), "clearing filter did not restore records")

        // Complete R2: the completed card must keep its title and completion time.
        tapWhenHittable(app.buttons["complete-R2"], app: app)
        let confirmAlert = app.alerts.firstMatch
        XCTAssertTrue(confirmAlert.waitForExistence(timeout: 8), "completion alert for R2 did not appear")
        confirmAlert.buttons["确认完成"].tap()
        let completedNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已将 R2 标记完成")).firstMatch
        XCTAssertTrue(completedNotice.waitForExistence(timeout: 12), "R2 completion notice did not appear")
        let completedHeader = app.staticTexts["已完成记录"]
        for _ in 0..<6 {
            if completedHeader.exists && completedHeader.isHittable { break }
            app.swipeUp()
        }
        XCTAssertTrue(completedHeader.waitForExistence(timeout: 6), "completed section did not appear")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "示例项目")).firstMatch.waitForExistence(timeout: 6), "completed card lost the record title")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "完成时间：")).firstMatch.exists, "completed card missing completion time")
        attachScreenshot("52-completed-title")
    }

    func testAddWithReminderAndRenameDeleteOnDisposableFolder() throws {
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestRename"
        app.launch()

        XCTAssertTrue(app.staticTexts["R1"].waitForExistence(timeout: 20), "rename/delete fixture did not load")
        let renamedName = "改名后的备忘-\(Int(Date().timeIntervalSince1970) % 100000)"

        // Add a new record and set a one-time reminder in the same flow.
        let editor = app.textViews["memoEditor"]
        for _ in 0..<3 {
            dismissNotificationBannerIfNeeded()
            app.buttons["addRecordButton"].tap()
            if editor.waitForExistence(timeout: 5) { break }
        }
        XCTAssertTrue(editor.waitForExistence(timeout: 10), "add editor did not open")
        editor.tap()
        editor.typeText("带提醒的新增")
        let reminderToggle = app.switches["addReminderToggle"]
        for _ in 0..<4 where !reminderToggle.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(reminderToggle.waitForExistence(timeout: 6), "add reminder toggle missing")
        reminderToggle.tap()
        dismissNotificationBannerIfNeeded()
        app.buttons["保存"].tap()
        allowNotificationsIfNeeded()
        let reminderNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "设置提醒")).firstMatch
        XCTAssertTrue(reminderNotice.waitForExistence(timeout: 15), "add-with-reminder notice did not appear")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "带提醒的新增")).firstMatch.waitForExistence(timeout: 8), "new record text missing")
        attachScreenshot("53-add-with-reminder")

        // Rename the current file from the info sheet.
        app.buttons["关于与设置"].tap()
        let renameButton = app.buttons["renameFileButton"]
        for _ in 0..<6 where !renameButton.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(renameButton.waitForExistence(timeout: 8), "rename button missing in info sheet")
        renameButton.tap()
        let nameField = app.textFields["renameFileField"]
        XCTAssertTrue(nameField.waitForExistence(timeout: 8), "rename field missing")
        nameField.tap()
        nameField.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 24))
        nameField.typeText(renamedName)
        dismissNotificationBannerIfNeeded()
        app.buttons["renameFileSaveButton"].tap()
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "\(renamedName).txt")).firstMatch.waitForExistence(timeout: 10), "renamed file name did not appear in info sheet")
        attachScreenshot("54-renamed-file")
        app.buttons["完成"].tap()
        XCTAssertTrue(app.buttons["documentPicker"].waitForExistence(timeout: 8), "home did not return after rename")
        XCTAssertTrue(waitForLabel(app.buttons["documentPicker"], contains: renamedName), "document picker did not reflect the new name")

        // Delete the renamed current file; the other fixture document should load.
        app.buttons["关于与设置"].tap()
        let deleteButton = app.buttons["deleteFileButton"]
        for _ in 0..<6 where !deleteButton.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(deleteButton.waitForExistence(timeout: 8), "delete button missing in info sheet")
        deleteButton.tap()
        let deleteAlert = app.alerts.firstMatch
        XCTAssertTrue(deleteAlert.waitForExistence(timeout: 8), "delete confirmation did not appear")
        deleteAlert.buttons["删除"].tap()
        XCTAssertTrue(app.staticTexts["R1"].waitForExistence(timeout: 12), "fallback document did not load after deleting current file")
        XCTAssertFalse(app.buttons["documentPicker"].label.contains(renamedName), "document picker still shows the deleted file")
        attachScreenshot("55-after-delete-fallback")

        // All backups include the deleted file; restore recreates it and selects it.
        app.buttons["关于与设置"].tap()
        let allBackupsButton = app.buttons["openAllBackupsButton"]
        for _ in 0..<7 where !allBackupsButton.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(allBackupsButton.waitForExistence(timeout: 8), "all-backups button missing in info sheet")
        allBackupsButton.tap()
        let allBackupRow = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'backupRow-'")).firstMatch
        XCTAssertTrue(allBackupRow.waitForExistence(timeout: 10), "all-backups list is empty")
        attachScreenshot("56-all-backups")
        allBackupRow.tap()
        let restoreAlert = app.alerts.firstMatch
        XCTAssertTrue(restoreAlert.waitForExistence(timeout: 8), "all-backups restore confirmation did not appear")
        restoreAlert.buttons["恢复"].tap()
        let doneButton = app.buttons["完成"]
        XCTAssertTrue(doneButton.waitForExistence(timeout: 10), "info sheet did not return after all-backups restore")
        doneButton.tap()
        XCTAssertTrue(waitForLabel(app.buttons["documentPicker"], contains: renamedName), "restored deleted file was not selected")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "带提醒的新增")).firstMatch.waitForExistence(timeout: 10), "restored deleted file lost its record")
        attachScreenshot("57-restored-deleted-file")
    }

    func testFavoritesAndRecentOnDisposableFolder() throws {
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestFavorites"
        app.launch()

        XCTAssertTrue(app.staticTexts["R1"].waitForExistence(timeout: 20), "favorites fixture did not load")

        // Favorite the current document from the selector menu.
        app.buttons["documentPicker"].tap()
        let favoriteCurrent = app.buttons["收藏当前文件"]
        XCTAssertTrue(favoriteCurrent.waitForExistence(timeout: 5), "favorite-current menu item missing")
        favoriteCurrent.tap()
        app.buttons["documentPicker"].tap()
        XCTAssertTrue(app.buttons["取消收藏当前文件"].waitForExistence(timeout: 5), "favorite did not stick")
        XCTAssertTrue(app.staticTexts["收藏"].waitForExistence(timeout: 5), "favorites section missing in selector menu")
        attachScreenshot("58-favorites-menu")

        // Switch to another document, then verify recent list and search sheet.
        let second = app.buttons["第二份"]
        XCTAssertTrue(second.waitForExistence(timeout: 5), "second document missing in selector menu")
        second.tap()
        XCTAssertTrue(waitForLabel(app.buttons["documentPicker"], contains: "第二份"), "did not switch to second document")
        app.buttons["documentPicker"].tap()
        XCTAssertTrue(app.staticTexts["最近打开"].waitForExistence(timeout: 5), "recent section missing in selector menu")
        XCTAssertTrue(app.buttons["备忘录"].exists, "recent document not listed")
        attachScreenshot("59-recent-menu")
        let searchFiles = app.buttons["搜索文件…"]
        XCTAssertTrue(searchFiles.waitForExistence(timeout: 5), "file search entry missing")
        searchFiles.tap()
        let favoriteToggle = app.buttons["favoriteToggle-备忘录.txt"]
        XCTAssertTrue(favoriteToggle.waitForExistence(timeout: 8), "favorite star missing in file search")
        favoriteToggle.tap()
        XCTAssertTrue(waitForLabel(app.buttons["favoriteToggle-备忘录.txt"], contains: "收藏 备忘录"), "unfavorite did not update star")
        attachScreenshot("60-file-search-favorites")
        app.buttons["取消"].tap()
        XCTAssertTrue(app.buttons["documentPicker"].waitForExistence(timeout: 8), "did not return from file search")
    }

    func testQuickAddDeepLinkOnDisposableFolder() throws {
        var components = URLComponents()
        components.scheme = "sharedmemo"
        components.host = "add"
        components.queryItems = [URLQueryItem(name: "text", value: "快捷新增测试\n第二行内容")]
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestQuickAdd"
        app.launchEnvironment["SHAREDMEMO_TEST_DEEPLINK"] = components.url!.absoluteString
        app.launch()

        let editor = app.textViews["memoEditor"]
        XCTAssertTrue(editor.waitForExistence(timeout: 20), "quick-add deep link did not open the add editor")
        let value = editor.value as? String ?? ""
        XCTAssertTrue(value.contains("快捷新增测试") && value.contains("第二行内容"), "quick-add editor was not prefilled: \(value)")
        attachScreenshot("61-quick-add-deeplink")
        let addedNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已新增")).firstMatch
        // A third-party banner can land exactly on the save button; retry.
        for _ in 0..<3 {
            dismissNotificationBannerIfNeeded()
            app.buttons["保存"].tap()
            if addedNotice.waitForExistence(timeout: 4) { break }
        }
        XCTAssertTrue(addedNotice.waitForExistence(timeout: 12), "quick-add save notice did not appear")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "快捷新增测试")).firstMatch.waitForExistence(timeout: 8), "quick-added record missing")
        attachScreenshot("62-quick-add-saved")

        // Widget/empty link: `sharedmemo://add` with no text must still open an
        // empty add editor (not silently do nothing).
        app.terminate()
        app.launchEnvironment["SHAREDMEMO_TEST_DEEPLINK"] = "sharedmemo://add"
        app.launch()
        let emptyEditor = app.textViews["memoEditor"]
        XCTAssertTrue(emptyEditor.waitForExistence(timeout: 20), "empty quick-add link did not open the add editor")
        XCTAssertTrue(((emptyEditor.value as? String) ?? "").isEmpty, "empty quick-add editor should start empty")
        attachScreenshot("63-quick-add-empty")
    }

    func testNotificationActionsOnDisposableFolder() throws {
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestNotify"
        app.launchEnvironment["SHAREDMEMO_TEST_NOTIFICATION_SECONDS"] = "20"
        app.launchEnvironment["SHAREDMEMO_TEST_SNOOZE_SECONDS"] = "15"
        app.launch()

        XCTAssertTrue(app.staticTexts["R1"].waitForExistence(timeout: 20), "notification fixture did not load")
        allowNotificationsIfNeeded()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

        func openNotificationCenter() {
            let top = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.01))
            let bottom = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
            top.press(forDuration: 0.1, thenDragTo: bottom)
            Thread.sleep(forTimeInterval: 1)
        }

        func notification(containing text: String) -> XCUIElement {
            springboard.descendants(matching: .any).matching(
                NSPredicate(format: "identifier == 'NotificationShortLookView' AND label CONTAINS %@", text)
            ).firstMatch
        }

        // 1) Real notification action: 标记完成.
        // Prefer the live banner as soon as it appears; if iOS delivers the
        // notification straight to Notification Center (or it is grouped),
        // fall back to pulling down Notification Center and finding it there.
        XCUIDevice.shared.press(.home)
        let firstNotification = notification(containing: "测试通知")
        if !firstNotification.waitForExistence(timeout: 30) {
            openNotificationCenter()
            XCTAssertTrue(firstNotification.waitForExistence(timeout: 10), "test notification did not appear as banner or in Notification Center")
        }
        firstNotification.press(forDuration: 1.5)
        let completeAction = springboard.buttons["标记完成"].firstMatch
        XCTAssertTrue(completeAction.waitForExistence(timeout: 8), "标记完成 notification action missing")
        attachScreenshot("64-notification-actions")
        completeAction.tap()
        Thread.sleep(forTimeInterval: 3)
        app.activate()
        let completeNotice = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "已从通知完成 R1")).firstMatch
        XCTAssertTrue(completeNotice.waitForExistence(timeout: 12), "notification complete notice missing")
        let completedHeader = app.staticTexts["已完成记录"]
        for _ in 0..<6 where !completedHeader.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(completedHeader.waitForExistence(timeout: 6), "R1 was not moved to completed after notification action")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "完成时间：")).firstMatch.exists, "notification completion did not record a completion time")
        attachScreenshot("65-notification-completed")

        // The 稍后 10 分钟 action path is covered by unit/debug-log checks and
        // remains available for manual verification; its 10-minute follow-up is
        // intentionally not part of this time-bounded UI test.
    }

    func testBackgroundRefreshOnDisposableFolder() throws {
        let app = XCUIApplication()
        app.launchEnvironment["SHAREDMEMO_TEST_FOLDER"] = "UITestBackgroundRefresh"
        app.launchEnvironment["SHAREDMEMO_TEST_BG_REFRESH"] = "1"
        app.launch()

        // Debug seam: after bootstrap schedules R1's reminder, the app
        // simulates another device completing R1 in the file, then runs the
        // same headless reconciliation used by BGAppRefreshTask.
        let notice = app.staticTexts.containing(
            NSPredicate(format: "label CONTAINS %@", "后台刷新测试：待触发 1→0 条")
        ).firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: 25), "background refresh did not cancel the stale reminder")
        attachScreenshot("67-background-refresh")

        app.buttons["关于与设置"].tap()
        let pendingLabel = app.staticTexts["待触发提醒"]
        for _ in 0..<6 where !pendingLabel.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(pendingLabel.waitForExistence(timeout: 8), "pending reminder row missing in info sheet")
        XCTAssertTrue(app.staticTexts["0 条"].exists, "pending reminder count should be 0 after background refresh")
        XCTAssertTrue(app.staticTexts["后台刷新"].exists, "background refresh status row missing in info sheet")
        attachScreenshot("68-background-refresh-info")
        app.buttons["完成"].tap()
    }
}
