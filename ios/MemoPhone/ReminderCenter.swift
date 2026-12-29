import Foundation
import UserNotifications
import CryptoKit

#if DEBUG
private func debugNotifyLog(_ message: String) {
    let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("debug-notify.log")
    let line = "\(Date()) \(message)\n"
    if let data = line.data(using: .utf8) {
        if FileManager.default.fileExists(atPath: url.path),
           let handle = try? FileHandle(forWritingTo: url) {
            handle.seekToEndOfFile()
            handle.write(data)
            try? handle.close()
        } else {
            try? data.write(to: url, options: .atomic)
        }
    }
}
#endif


final class MemoNotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    static let shared = MemoNotificationDelegate()


    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        #if DEBUG
        let debugRecord = info["recordID"] as? String ?? "nil"
        let debugDocument = info["documentName"] as? String ?? "nil"
        debugNotifyLog("didReceive action=\(response.actionIdentifier) record=\(debugRecord) doc=\(debugDocument)")
        #endif
        guard let documentName = info["documentName"] as? String,
              let recordID = info["recordID"] as? String else {
            completionHandler()
            return
        }
        let actionID = response.actionIdentifier
        let notificationTitle = response.notification.request.content.title
        Task { @MainActor in
            switch actionID {
            case ReminderCenter.completeActionID:
                await MemoStore.shared?.completeFromNotification(documentName: documentName, recordID: recordID)
            case ReminderCenter.snoozeActionID:
                #if DEBUG
                let seconds = ProcessInfo.processInfo.environment["SHAREDMEMO_TEST_SNOOZE_SECONDS"].flatMap(Double.init) ?? 600
                #else
                let seconds: TimeInterval = 600
                #endif
                await ReminderCenter.shared.snooze(documentName: documentName, recordID: recordID, title: notificationTitle, seconds: seconds)
            default:
                break
            }
            completionHandler()
        }
    }
}

/// Schedules local notifications for structured reminder lines in the memo.
/// Local notifications need no server or account and are delivered by iOS even
/// when the app is not running. Repeating reminders use calendar triggers.
@MainActor
final class ReminderCenter {
    static let shared = ReminderCenter()
    static let identifierPrefix = "sharedmemo.reminder."
    static let snoozePrefix = "sharedmemo.snooze."
    static let categoryIdentifier = "sharedmemo.reminder.category"
    static let completeActionID = "sharedmemo.action.complete"
    static let snoozeActionID = "sharedmemo.action.snooze"

    private let center = UNUserNotificationCenter.current()

    private init() {
        center.delegate = MemoNotificationDelegate.shared
        let complete = UNNotificationAction(
            identifier: Self.completeActionID,
            title: "标记完成",
            options: []
        )
        let snooze = UNNotificationAction(
            identifier: Self.snoozeActionID,
            title: "稍后 10 分钟",
            options: []
        )
        let category = UNNotificationCategory(
            identifier: Self.categoryIdentifier,
            actions: [complete, snooze],
            intentIdentifiers: [],
            options: []
        )
        center.setNotificationCategories([category])
    }

    private func isUsable(_ status: UNAuthorizationStatus) -> Bool {
        switch status {
        case .authorized, .provisional, .ephemeral: return true
        default: return false
        }
    }

    func authorizationStatus() async -> UNAuthorizationStatus {
        await center.notificationSettings().authorizationStatus
    }

    /// Ask for notification permission when the user explicitly saves a
    /// reminder. Returns false when permission was denied.
    func ensureAuthorized() async -> Bool {
        let settings = await center.notificationSettings()
        if isUsable(settings.authorizationStatus) { return true }
        if settings.authorizationStatus == .denied { return false }
        do {
            return try await center.requestAuthorization(options: [.alert, .sound, .badge])
        } catch {
            return false
        }
    }

    private static func documentKey(_ documentName: String) -> String {
        let digest = SHA256.hash(data: Data(documentName.utf8))
        return digest.prefix(8).map { String(format: "%02x", $0) }.joined()
    }

    func notificationID(documentName: String, recordID: String) -> String {
        "\(Self.identifierPrefix)\(Self.documentKey(documentName)).\(recordID)"
    }

    /// Bring pending notifications in line with all active memo documents.
    /// Each document's notification IDs are namespaced by filename so the same
    /// record ID (e.g. R1) in two documents cannot collide. If permission is
    /// not granted, this returns without prompting; the reminder lines remain
    /// in the memos and will be scheduled once permission is given. Returns a
    /// user-facing error string if adding a notification failed.
    func syncAll(documents: [(name: String, records: [MemoRecord])]) async -> String? {
        guard isUsable(await authorizationStatus()) else { return nil }

        struct Desired {
            let id: String
            let documentName: String
            let record: MemoRecord
            let reminder: MemoReminder
            let signature: String
        }
        var desired: [Desired] = []
        for document in documents {
            for record in document.records {
                guard let reminder = record.reminder, !reminder.isExpired() else { continue }
                desired.append(Desired(
                    id: notificationID(documentName: document.name, recordID: record.id),
                    documentName: document.name,
                    record: record,
                    reminder: reminder,
                    signature: Self.signature(documentName: document.name, record: record, reminder: reminder)
                ))
            }
        }

        let pending = await center.pendingNotificationRequests()
        let pendingIDs = Set(pending.map(\.identifier))
        let desiredIDs = Set(desired.map(\.id))
        let activeSnoozePrefixes = documents.flatMap { document in
            document.records.map { record in
                "\(Self.snoozePrefix)\(Self.documentKey(document.name)).\(record.id)."
            }
        }

        let stale = pendingIDs.filter { $0.hasPrefix(Self.identifierPrefix) && !desiredIDs.contains($0) }
        if !stale.isEmpty {
            center.removePendingNotificationRequests(withIdentifiers: Array(stale))
        }
        // A snoozed follow-up belongs to an active record; once that record is
        // completed or removed, cancel its pending snooze too.
        let staleSnoozes = pendingIDs.filter { id in
            id.hasPrefix(Self.snoozePrefix) && !activeSnoozePrefixes.contains(where: { id.hasPrefix($0) })
        }
        if !staleSnoozes.isEmpty {
            center.removePendingNotificationRequests(withIdentifiers: Array(staleSnoozes))
        }

        let pendingByID = Dictionary(uniqueKeysWithValues: pending.map { ($0.identifier, $0) })
        var failures: [String] = []
        for item in desired {
            if let existing = pendingByID[item.id],
               (existing.content.userInfo["signature"] as? String) == item.signature {
                continue
            }
            center.removePendingNotificationRequests(withIdentifiers: [item.id])
            let request = makeRequest(
                documentName: item.documentName,
                record: item.record,
                reminder: item.reminder,
                signature: item.signature
            )
            do {
                try await center.add(request)
            } catch {
                failures.append("\(item.record.id)：\(error.localizedDescription)")
            }
        }
        return failures.isEmpty ? nil : failures.joined(separator: "；")
    }

    func clearAll() async {
        let pending = await center.pendingNotificationRequests()
        let ids = pending.map(\.identifier).filter {
            $0.hasPrefix(Self.identifierPrefix) || $0.hasPrefix(Self.snoozePrefix)
        }
        if !ids.isEmpty {
            center.removePendingNotificationRequests(withIdentifiers: ids)
        }
    }

    func pendingCount() async -> Int {
        await center.pendingNotificationRequests().count
    }

    /// Schedule a one-off follow-up notification without changing the memo.
    func snooze(documentName: String, recordID: String, title: String, seconds: TimeInterval = 600) async {
        #if DEBUG
        debugNotifyLog("snooze start record=\(recordID) seconds=\(seconds)")
        #endif
        let content = UNMutableNotificationContent()
        content.title = "稍后提醒 · \(MemoFileService.documentDisplayName(for: documentName))"
        content.subtitle = recordID
        content.body = title.isEmpty ? "这条记录还在等你。" : title
        content.sound = .default
        content.categoryIdentifier = Self.categoryIdentifier
        content.userInfo = [
            "recordID": recordID,
            "documentName": documentName,
            "signature": "snooze",
        ]
        let prefix = "\(Self.snoozePrefix)\(Self.documentKey(documentName)).\(recordID)."
        let pending = await center.pendingNotificationRequests()
        let old = pending.map(\.identifier).filter { $0.hasPrefix(prefix) }
        if !old.isEmpty {
            center.removePendingNotificationRequests(withIdentifiers: old)
        }
        let request = UNNotificationRequest(
            identifier: "\(prefix)\(Int(Date().timeIntervalSince1970))",
            content: content,
            trigger: UNTimeIntervalNotificationTrigger(timeInterval: max(1, seconds), repeats: false)
        )
        do {
            try await center.add(request)
            #if DEBUG
            debugNotifyLog("snooze added \(request.identifier)")
            #endif
        } catch {
            #if DEBUG
            debugNotifyLog("snooze failed \(error.localizedDescription)")
            #endif
        }
    }

    #if DEBUG
    /// UI-test seam: schedule a real category notification shortly so the
    /// notification action path can be exercised end-to-end on device.
    func scheduleDebugNotification(documentName: String, record: MemoRecord, seconds: TimeInterval) async {
        #if DEBUG
        debugNotifyLog("scheduleDebug start record=\(record.id) doc=\(documentName) seconds=\(seconds)")
        #endif
        let status = await authorizationStatus()
        print("DEBUG_NOTIFY_STATUS raw=\(status.rawValue)")
        let ok = await ensureAuthorized()
        print("DEBUG_NOTIFY_AUTH ok=\(ok)")
        #if DEBUG
        debugNotifyLog("scheduleDebug status=\(status.rawValue) authorized=\(ok)")
        #endif
        guard ok else { return }
        let content = UNMutableNotificationContent()
        let documentDisplayName = MemoFileService.documentDisplayName(for: documentName)
        content.title = "\(documentDisplayName) · \(record.title.isEmpty ? record.id : record.title)"
        content.subtitle = "\(record.id) · 测试通知"
        let detail = record.plainText.trimmingCharacters(in: .whitespacesAndNewlines)
        content.body = detail.isEmpty ? "到时间看看这条备忘。" : String(detail.prefix(180))
        content.sound = .default
        content.categoryIdentifier = Self.categoryIdentifier
        content.userInfo = [
            "recordID": record.id,
            "documentName": documentName,
            "signature": "debug-test",
        ]
        let request = UNNotificationRequest(
            identifier: "sharedmemo.debug.\(record.id).\(Int(Date().timeIntervalSince1970))",
            content: content,
            trigger: UNTimeIntervalNotificationTrigger(timeInterval: max(1, seconds), repeats: false)
        )
        do {
            try await center.add(request)
            print("DEBUG_NOTIFY_ADDED \(request.identifier)")
            #if DEBUG
            debugNotifyLog("scheduleDebug added \(request.identifier)")
            #endif
        } catch {
            print("DEBUG_NOTIFY_ADD_FAILED \(error.localizedDescription)")
            #if DEBUG
            debugNotifyLog("scheduleDebug addFailed \(error.localizedDescription)")
            #endif
        }
    }
    #endif

    private func makeRequest(documentName: String, record: MemoRecord, reminder: MemoReminder, signature: String) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        let documentDisplayName = MemoFileService.documentDisplayName(for: documentName)
        content.title = "\(documentDisplayName) · \(record.title.isEmpty ? record.id : record.title)"
        content.subtitle = "\(record.id) · \(reminder.displayText)"
        let detail = record.plainText.trimmingCharacters(in: .whitespacesAndNewlines)
        content.body = detail.isEmpty ? "到时间看看这条备忘。" : String(detail.prefix(180))
        content.sound = .default
        content.categoryIdentifier = Self.categoryIdentifier
        content.userInfo = [
            "recordID": record.id,
            "documentName": documentName,
            "signature": signature,
        ]
        let trigger = UNCalendarNotificationTrigger(
            dateMatching: reminder.triggerComponents,
            repeats: reminder.isRepeating
        )
        return UNNotificationRequest(
            identifier: notificationID(documentName: documentName, recordID: record.id),
            content: content,
            trigger: trigger
        )
    }

    private static func signature(documentName: String, record: MemoRecord, reminder: MemoReminder) -> String {
        "\(documentName)|\(reminder.lineText)|\(record.title)|\(record.plainText)"
    }
}
