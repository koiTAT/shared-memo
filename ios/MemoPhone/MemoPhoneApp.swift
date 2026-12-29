import SwiftUI
import UIKit

@main
struct MemoPhoneApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var store = MemoStore()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        #if DEBUG
        if ProcessInfo.processInfo.environment["SHAREDMEMO_TEST_RESET_BG_STATUS"] == "1" {
            BackgroundRefreshManager.clearLastRunForTesting()
        }
        if ProcessInfo.processInfo.environment["SHAREDMEMO_TEST_FOLDER"] != nil {
            UIApplication.shared.isIdleTimerDisabled = true
        }
        #endif
    }

    var body: some Scene {
        WindowGroup {
            RootView(store: store)
                .onChange(of: scenePhase) { _, phase in
                    if phase == .background {
                        BackgroundRefreshManager.shared.scheduleNext()
                        return
                    }
                    guard phase == .active, store.folderURL != nil else { return }
                    store.reload()
                    store.flushPendingNotificationNotice()
                }
        }
    }
}
