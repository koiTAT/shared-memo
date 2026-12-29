import SwiftUI

enum EditorMode: Identifiable {
    case add
    case update(MemoRecord)

    var id: String {
        switch self {
        case .add: return "add"
        case .update(let record): return "update-\(record.id)"
        }
    }

    var title: String {
        switch self {
        case .add: return "新增记录"
        case .update(let record): return "追加更新 \(record.id)"
        }
    }

    var placeholder: String {
        switch self {
        case .add: return "写下要记住的内容；换行会保存为多条要点。"
        case .update: return "补充、更正或说明进展；原记录不会被改写。"
        }
    }
}

struct EditorSheetView: View {
    @ObservedObject var store: MemoStore
    let mode: EditorMode

    @Environment(\.dismiss) private var dismiss
    @State private var text: String
    @State private var errorMessage: String?
    @State private var conflictPrompt: ConflictPrompt?
    @State private var isSaving = false
    @State private var alsoRemind = false
    @State private var reminderDate = Date().addingTimeInterval(3600)
    @FocusState private var editorFocused: Bool

    init(store: MemoStore, mode: EditorMode, initialText: String = "") {
        self.store = store
        self.mode = mode
        _text = State(initialValue: initialText)
    }

    private var trimmed: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var hint: String {
        switch mode {
        case .add:
            return "保存后自动分配编号并写入变更日志。"
        case .update(let record):
            return "只在 \(record.id) 下追加一行更新，不改写旧内容。"
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if case .update(let record) = mode {
                        updateTarget(record)
                    }

                    Text(hint)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)

                    if case .add = mode {
                        VStack(alignment: .leading, spacing: 8) {
                            Toggle(isOn: $alsoRemind) {
                                Label("保存后设置一次提醒", systemImage: "bell")
                                    .font(.subheadline)
                            }
                            .accessibilityIdentifier("addReminderToggle")
                            if alsoRemind {
                                DatePicker(
                                    "提醒时间",
                                    selection: $reminderDate,
                                    in: Date()...,
                                    displayedComponents: [.date, .hourAndMinute]
                                )
                                .accessibilityIdentifier("addReminderDatePicker")
                                Text("保存记录后会请求通知权限并写入「- 提醒：…」行；若通知权限未开启，记录仍会保存。")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .memoCard(padding: 12, radius: 12)
                    }

                    ZStack(alignment: .topLeading) {
                        TextEditor(text: $text)
                            .focused($editorFocused)
                            .accessibilityIdentifier("memoEditor")
                            .font(.body)
                            .scrollContentBackground(.hidden)
                            .padding(10)
                            .frame(minHeight: 190, maxHeight: 330)
                            .background(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .fill(MemoTheme.card)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .stroke(editorFocused ? MemoTheme.accent.opacity(0.7) : MemoTheme.hairline, lineWidth: editorFocused ? 1.5 : 1)
                            )
                        if text.isEmpty {
                            Text(mode.placeholder)
                                .font(.body)
                                .foregroundStyle(Color(uiColor: .placeholderText))
                                .padding(.horizontal, 15)
                                .padding(.top, 18)
                                .allowsHitTesting(false)
                        }
                    }

                    HStack {
                        Text("换行会保存为多条要点")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text("\(text.count) / 20000")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(text.count > 20000 ? .red : .secondary)
                    }

                    if let errorMessage {
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundStyle(.red)
                            Text(errorMessage)
                                .font(.footnote)
                                .foregroundStyle(.primary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(Color.red.opacity(0.1))
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .stroke(Color.red.opacity(0.25), lineWidth: 1)
                        )
                    }
                }
                .padding(16)
                .padding(.bottom, 12)
            }
            .background(MemoTheme.background.ignoresSafeArea())
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(mode.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                        .disabled(isSaving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if isSaving {
                        ProgressView()
                    } else {
                        Button("保存") { attempt() }
                            .fontWeight(.semibold)
                            .disabled(trimmed.isEmpty || text.count > 20000)
                    }
                }
            }
            .interactiveDismissDisabled(isSaving || !trimmed.isEmpty)
            .onAppear {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                    editorFocused = true
                }
            }
            .alert(item: $conflictPrompt) { prompt in
                Alert(
                    title: Text("发现冲突副本"),
                    message: Text(prompt.message),
                    primaryButton: .cancel(Text("取消")),
                    secondaryButton: .default(Text("我已查看，继续写入")) {
                        attempt(ackToken: prompt.token)
                    }
                )
            }
        }
    }

    @ViewBuilder
    private func updateTarget(_ record: MemoRecord) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                IDPill(text: record.id, tint: MemoTheme.accent)
                if !record.title.isEmpty {
                    Text(record.title)
                        .font(.subheadline.weight(.semibold))
                }
            }
            if !record.plainText.isEmpty {
                Text(record.plainText)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .memoCard(padding: 12, radius: 12)
    }

    private func attempt(ackToken: String? = nil) {
        guard !isSaving, !trimmed.isEmpty, text.count <= 20000 else { return }
        isSaving = true
        errorMessage = nil
        let result: Result<MemoMutationOutcome, MemoError>
        switch mode {
        case .add:
            result = store.add(text: text, ackToken: ackToken)
        case .update(let record):
            result = store.update(id: record.id, text: text, ackToken: ackToken)
        }
        switch result {
        case .success(let outcome):
            if case .add = mode, alsoRemind {
                let components = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: reminderDate)
                let reminder = MemoReminder(rule: .once(
                    year: components.year ?? 0,
                    month: components.month ?? 0,
                    day: components.day ?? 0,
                    hour: components.hour ?? 0,
                    minute: components.minute ?? 0
                ))
                Task { @MainActor in
                    let reminderResult = await store.setReminder(recordID: outcome.result.id, reminder: reminder)
                    isSaving = false
                    if case .failure(let error) = reminderResult {
                        store.notice = Notice(
                            kind: .warning,
                            message: "已新增 \(outcome.result.id)，但提醒设置失败：\(error.errorDescription ?? "请稍后重试。")"
                        )
                    }
                    dismiss()
                }
                return
            }
            isSaving = false
            dismiss()
        case .failure(let error):
            isSaving = false
            if case .conflictCopies(let copies, let token) = error {
                conflictPrompt = ConflictPrompt(
                    copies: copies,
                    token: token,
                    message: ConflictCopy.promptMessage(for: copies)
                )
            } else {
                errorMessage = error.errorDescription ?? "操作失败，请稍后重试。"
            }
        }
    }
}
