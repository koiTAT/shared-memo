import Foundation
import BackgroundTasks
import UIKit

struct BackgroundRefreshResult {
    let success: Bool
    let documents: Int
    let beforePending: Int
    let afterPending: Int
    let message: String?
}

/// Handles iOS BGAppRefreshTask: re-reads all v3 documents headlessly and
/// reconciles pending local notifications. This lets an iPhone cancel stale
/// reminders after another device completes/deletes a record, even when the
/// app has not been opened. iOS decides the exact execution time; this is a
/// best-effort improvement, not real-time push.
@MainActor
final class BackgroundRefreshManager {
    static let shared = BackgroundRefreshManager()
    static let taskIdentifier = "com.example.sharedmemo.refresh"
    private static let bookmarkKey = "sharedMemo.folderBookmark.v1"
    private static let lastRunKey = "sharedMemo.lastBackgroundRefresh.v1"
    private var didRegister = false

    private init() {}

    func register() {
        guard !didRegister else { return }
        didRegister = BGTaskScheduler.shared.register(
            forTaskWithIdentifier: Self.taskIdentifier,
            using: nil
        ) { task in
            guard let refreshTask = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            Task { @MainActor in
                BackgroundRefreshManager.shared.handle(refreshTask)
            }
        }
        #if DEBUG
        print("BG_REFRESH register=\(didRegister)")
        #endif
        scheduleNext()
    }

    func scheduleNext() {
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.taskIdentifier)
        let request = BGAppRefreshTaskRequest(identifier: Self.taskIdentifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
            #if DEBUG
            print("BG_REFRESH submit=ok")
            #endif
        } catch {
            #if DEBUG
            print("BG_REFRESH submit=failed \(error.localizedDescription)")
            #endif
        }
    }

    private func handle(_ task: BGAppRefreshTask) {
        scheduleNext()
        let work = Task { @MainActor in
            let result = await self.performRefresh()
            self.record(result)
            if !Task.isCancelled {
                task.setTaskCompleted(success: result.success)
            }
        }
        task.expirationHandler = {
            work.cancel()
            task.setTaskCompleted(success: false)
        }
    }

    /// Headless refresh; never mutates SwiftUI state. Reads all v3 docs from
    /// the saved iCloud bookmark (or an explicit folder for debug tests) and
    /// brings pending notifications in line with their current reminders.
    func performRefresh(folder explicitFolder: URL? = nil) async -> BackgroundRefreshResult {
        let before = await ReminderCenter.shared.pendingCount()
        guard let access = Self.resolveFolder(explicitFolder: explicitFolder) else {
            return BackgroundRefreshResult(
                success: false, documents: 0,
                beforePending: before, afterPending: before,
                message: "未找到共享备忘录文件夹"
            )
        }
        defer {
            if access.started { access.url.stopAccessingSecurityScopedResource() }
        }
        let docs = MemoFileService.listDocuments(in: access.folder)
        guard !docs.isEmpty else {
            return BackgroundRefreshResult(
                success: false, documents: 0,
                beforePending: before, afterPending: before,
                message: "未找到 v3 文档"
            )
        }
        var payload: [(name: String, records: [MemoRecord])] = []
        for doc in docs {
            guard let url = MemoFileService.documentURL(named: doc.name, in: access.folder),
                  let state = try? MemoFileService(documentURL: url, device: .iPhone).getState() else {
                continue
            }
            payload.append((doc.name, state.document.activeRecords))
        }
        guard !payload.isEmpty else {
            return BackgroundRefreshResult(
                success: false, documents: 0,
                beforePending: before, afterPending: before,
                message: "没有可读取的 v3 文档"
            )
        }
        let failure = await ReminderCenter.shared.syncAll(documents: payload)
        let after = await ReminderCenter.shared.pendingCount()
        let result = BackgroundRefreshResult(
            success: failure == nil,
            documents: payload.count,
            beforePending: before,
            afterPending: after,
            message: failure
        )
        return result
    }

    private func record(_ result: BackgroundRefreshResult) {
        var info: [String: Any] = [
            "time": Date().timeIntervalSince1970,
            "documents": result.documents,
            "beforePending": result.beforePending,
            "afterPending": result.afterPending,
            "success": result.success,
        ]
        if let message = result.message { info["message"] = message }
        UserDefaults.standard.set(info, forKey: Self.lastRunKey)
    }

    static var lastRunDescription: String {
        guard let info = UserDefaults.standard.dictionary(forKey: lastRunKey),
              let time = info["time"] as? TimeInterval else {
            return "尚未运行"
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "zh_CN")
        formatter.dateFormat = "HH:mm"
        let stamp = formatter.string(from: Date(timeIntervalSince1970: time))
        let before = info["beforePending"] as? Int ?? 0
        let after = info["afterPending"] as? Int ?? 0
        let docs = info["documents"] as? Int ?? 0
        if info["success"] as? Bool == false {
            return "\(stamp) 失败 · \(info["message"] as? String ?? "请打开 App 手动同步")"
        }
        return "\(stamp) · 待触发 \(before)→\(after) · 文档 \(docs)"
    }

    #if DEBUG
    /// Explicit test-folder refreshes must not overwrite the real app's
    /// "last background refresh" status shown in the info sheet.
    static func clearLastRunForTesting() {
        UserDefaults.standard.removeObject(forKey: lastRunKey)
    }
    #endif

    private struct FolderAccess {
        let url: URL
        let folder: URL
        let started: Bool
    }

    private static func resolveFolder(explicitFolder: URL?) -> FolderAccess? {
        if let explicitFolder {
            let started = explicitFolder.startAccessingSecurityScopedResource()
            let folder = MemoFileService.resolveDocumentsFolder(in: explicitFolder) ?? explicitFolder
            return FolderAccess(url: explicitFolder, folder: folder, started: started)
        }
        guard let data = UserDefaults.standard.data(forKey: bookmarkKey) else { return nil }
        var stale = false
        guard let url = try? URL(
            resolvingBookmarkData: data,
            options: [.withoutUI],
            relativeTo: nil,
            bookmarkDataIsStale: &stale
        ) else { return nil }
        let started = url.startAccessingSecurityScopedResource()
        guard let folder = MemoFileService.resolveDocumentsFolder(in: url) else {
            if started { url.stopAccessingSecurityScopedResource() }
            return nil
        }
        return FolderAccess(url: url, folder: folder, started: started)
    }
}

@MainActor
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        BackgroundRefreshManager.shared.register()
        return true
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        BackgroundRefreshManager.shared.scheduleNext()
    }
}
