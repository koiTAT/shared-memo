import SwiftUI
import UIKit

struct RootView: View {
    @ObservedObject var store: MemoStore

    var body: some View {
        Group {
            if store.folderURL == nil {
                OnboardingView(store: store)
            } else {
                MemoHomeView(store: store)
            }
        }
        .tint(MemoTheme.accent)
        .onAppear {
            #if DEBUG
            if ProcessInfo.processInfo.environment["SHAREDMEMO_TEST_FOLDER"] != nil {
                UIApplication.shared.isIdleTimerDisabled = true
            }
            #endif
        }
        .task {
            _ = ReminderCenter.shared
            store.bootstrap()
            store.flushPendingNotificationNotice()
            #if DEBUG
            if let raw = ProcessInfo.processInfo.environment["SHAREDMEMO_TEST_DEEPLINK"],
               let url = URL(string: raw) {
                store.handleDeepLink(url)
            }
            if let seconds = ProcessInfo.processInfo.environment["SHAREDMEMO_TEST_NOTIFICATION_SECONDS"].flatMap(Double.init),
               seconds > 0,
               let state = store.state,
               let record = state.document.activeRecords.first,
               let documentName = store.selectedDocumentName {
                print("DEBUG_NOTIFY_HOOK seconds=\(seconds) record=\(record.id) doc=\(documentName)")
                Task {
                    await ReminderCenter.shared.scheduleDebugNotification(
                        documentName: documentName,
                        record: record,
                        seconds: seconds
                    )
                }
            }
            if ProcessInfo.processInfo.environment["SHAREDMEMO_TEST_BG_REFRESH"] == "1",
               let folder = store.documentsDirectoryURL {
                Task { @MainActor in
                    // Let the normal bootstrap sync settle, then simulate:
                    // 1) this iPhone scheduled R1's reminder; 2) another device
                    // completed R1 in the file; 3) headless refresh reconciles.
                    try? await Task.sleep(nanoseconds: 800_000_000)
                    await ReminderCenter.shared.clearAll()
                    if let state = store.state {
                        _ = await ReminderCenter.shared.syncAll(documents: [
                            (name: "备忘录.txt", records: state.document.activeRecords),
                        ])
                    }
                    if let url = MemoFileService.documentURL(named: "备忘录.txt", in: folder) {
                        let service = MemoFileService(documentURL: url, device: .iPhone)
                        _ = try? service.perform(action: .complete(id: "R1"), baseRevision: nil, ackToken: nil)
                    }
                    let result = await BackgroundRefreshManager.shared.performRefresh(folder: folder)
                    store.notice = Notice(
                        kind: result.success ? .info : .error,
                        message: "后台刷新测试：待触发 \(result.beforePending)→\(result.afterPending) 条"
                    )
                }
            }
            #endif
        }
        .onOpenURL { url in
            store.handleDeepLink(url)
        }
    }
}
