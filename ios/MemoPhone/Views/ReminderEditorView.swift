import SwiftUI
import UIKit

struct ReminderEditorView: View {
    @ObservedObject var store: MemoStore
    let record: MemoRecord

    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    private enum Mode: String, CaseIterable, Identifiable {
        case once = "一次"
        case daily = "每天"
        case weekly = "每周"

        var id: String { rawValue }
    }

    private enum ConflictAction {
        case save
        case remove
    }

    @State private var mode: Mode
    @State private var onceDate: Date
    @State private var time: Date
    @State private var weekday: Int
    @State private var isSaving = false
    @State private var errorMessage: String?
    @State private var needsNotificationPermission = false
    @State private var conflictPrompt: ConflictPrompt?
    @State private var pendingConflict: ConflictAction = .save

    private let weekdayOptions: [(value: Int, label: String)] = [
        (2, "周一"), (3, "周二"), (4, "周三"), (5, "周四"),
        (6, "周五"), (7, "周六"), (1, "周日"),
    ]

    init(store: MemoStore, record: MemoRecord) {
        self.store = store
        self.record = record
        let now = Date()
        let calendar = Calendar.current
        let defaultOnce = calendar.date(byAdding: .hour, value: 1, to: now) ?? now.addingTimeInterval(3600)
        var initialMode: Mode = .once
        var initialOnce = defaultOnce
        var initialTime = Self.dateForTime(hour: 18, minute: 0)
        var initialWeekday = 2
        if let reminder = record.reminder {
            switch reminder.rule {
            case .once(let year, let month, let day, let hour, let minute):
                initialMode = .once
                if let date = calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute)) {
                    initialOnce = date > now ? date : defaultOnce
                }
            case .daily(let hour, let minute):
                initialMode = .daily
                initialTime = Self.dateForTime(hour: hour, minute: minute)
            case .weekly(let weekday, let hour, let minute):
                initialMode = .weekly
                initialWeekday = weekday
                initialTime = Self.dateForTime(hour: hour, minute: minute)
            }
        }
        _mode = State(initialValue: initialMode)
        _onceDate = State(initialValue: initialOnce)
        _time = State(initialValue: initialTime)
        _weekday = State(initialValue: initialWeekday)
    }

    var body: some View {
        NavigationStack {
            Form {
                modeSection
                timeSection
                errorSection
                removeSection
                footnoteSection
            }
            .environment(\.locale, Locale(identifier: "zh_CN"))
            .navigationTitle("提醒 · \(record.id)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                        .disabled(isSaving)
                        .accessibilityIdentifier("reminderCancelButton")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSaving ? "保存中…" : "保存") {
                        Task { await save() }
                    }
                    .disabled(isSaving)
                    .accessibilityIdentifier("reminderSaveButton")
                }
            }
            .interactiveDismissDisabled(isSaving)
            .alert(item: $conflictPrompt) { prompt in
                Alert(
                    title: Text("发现冲突副本"),
                    message: Text(prompt.message),
                    primaryButton: .cancel(Text("取消")),
                    secondaryButton: .default(Text("我已查看，继续写入")) {
                        Task {
                            switch pendingConflict {
                            case .save: await save(ackToken: prompt.token)
                            case .remove: await removeReminder(ackToken: prompt.token)
                            }
                        }
                    }
                )
            }
        }
    }

    private var modeSection: some View {
        Section {
            Picker("提醒方式", selection: $mode) {
                ForEach(Mode.allCases) { item in
                    Text(item.rawValue).tag(item)
                }
            }
            .pickerStyle(.segmented)
        } header: {
            Text("提醒方式")
        } footer: {
            Text("提醒时间会以「- 提醒：…」写入当前记录，Mac 和 Windows 上也能看到这一行。")
        }
    }

    @ViewBuilder
    private var timeSection: some View {
        Section {
            switch mode {
            case .once:
                DatePicker("日期与时间", selection: $onceDate, in: Date()..., displayedComponents: [.date, .hourAndMinute])
            case .daily:
                DatePicker("每天提醒时间", selection: $time, displayedComponents: .hourAndMinute)
            case .weekly:
                Picker("星期", selection: $weekday) {
                    ForEach(weekdayOptions, id: \.value) { item in
                        Text(item.label).tag(item.value)
                    }
                }
                DatePicker("提醒时间", selection: $time, displayedComponents: .hourAndMinute)
            }
        } header: {
            Text("时间")
        } footer: {
            timeFooter
        }
    }

    @ViewBuilder
    private var timeFooter: some View {
        switch mode {
        case .once:
            EmptyView()
        case .daily:
            Text("每天到这个时间提醒一次。")
        case .weekly:
            Text("每周的这一天到这个时间提醒一次。")
        }
    }

    @ViewBuilder
    private var errorSection: some View {
        if let errorMessage {
            Section {
                Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .foregroundStyle(.red)
                if needsNotificationPermission {
                    Button("打开系统设置") {
                        if let url = URL(string: UIApplication.openSettingsURLString) {
                            openURL(url)
                        }
                    }
                    .accessibilityIdentifier("openNotificationSettingsButton")
                }
            }
        }
    }

    @ViewBuilder
    private var removeSection: some View {
        if record.reminder != nil {
            Section {
                Button(role: .destructive) {
                    Task { await removeReminder() }
                } label: {
                    Label("移除提醒", systemImage: "trash")
                }
                .disabled(isSaving)
                .accessibilityIdentifier("removeReminderButton")
            }
        }
    }

    private var footnoteSection: some View {
        Section {
            Text("提醒只在 iPhone 上响。到点点击通知会打开共享备忘录；这条记录被标记完成后，提醒会自动取消。")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
    }

    private static func dateForTime(hour: Int, minute: Int) -> Date {
        let calendar = Calendar.current
        var components = calendar.dateComponents([.year, .month, .day], from: Date())
        components.hour = hour
        components.minute = minute
        components.second = 0
        return calendar.date(from: components) ?? Date()
    }

    private func makeReminder() -> MemoReminder {
        let calendar = Calendar.current
        switch mode {
        case .once:
            let c = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: onceDate)
            return MemoReminder(rule: .once(
                year: c.year ?? 0, month: c.month ?? 0, day: c.day ?? 0,
                hour: c.hour ?? 0, minute: c.minute ?? 0
            ))
        case .daily:
            let c = calendar.dateComponents([.hour, .minute], from: time)
            return MemoReminder(rule: .daily(hour: c.hour ?? 0, minute: c.minute ?? 0))
        case .weekly:
            let c = calendar.dateComponents([.hour, .minute], from: time)
            return MemoReminder(rule: .weekly(weekday: weekday, hour: c.hour ?? 0, minute: c.minute ?? 0))
        }
    }

    private func save(ackToken: String? = nil) async {
        guard !isSaving else { return }
        isSaving = true
        errorMessage = nil
        needsNotificationPermission = false
        let reminder = makeReminder()
        let result = await store.setReminder(recordID: record.id, reminder: reminder, ackToken: ackToken)
        isSaving = false
        switch result {
        case .success:
            dismiss()
        case .failure(let error):
            if case .conflictCopies(let copies, let token) = error {
                pendingConflict = .save
                conflictPrompt = ConflictPrompt(copies: copies, token: token, message: ConflictCopy.promptMessage(for: copies))
            } else {
                errorMessage = error.errorDescription ?? "保存提醒失败，请稍后重试。"
                if case .notificationsDenied = error { needsNotificationPermission = true }
            }
        }
    }

    private func removeReminder(ackToken: String? = nil) async {
        guard !isSaving else { return }
        isSaving = true
        errorMessage = nil
        needsNotificationPermission = false
        let result = await store.setReminder(recordID: record.id, reminder: nil, ackToken: ackToken)
        isSaving = false
        switch result {
        case .success:
            dismiss()
        case .failure(let error):
            if case .conflictCopies(let copies, let token) = error {
                pendingConflict = .remove
                conflictPrompt = ConflictPrompt(copies: copies, token: token, message: ConflictCopy.promptMessage(for: copies))
            } else {
                errorMessage = error.errorDescription ?? "移除提醒失败，请稍后重试。"
            }
        }
    }
}
