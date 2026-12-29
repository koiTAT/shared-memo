import SwiftUI

struct ReorderSheetView: View {
    @ObservedObject var store: MemoStore
    @Environment(\.dismiss) private var dismiss

    @State private var ordered: [MemoRecord]
    @State private var isSaving = false
    @State private var activeAlert: ReorderAlert?

    private enum ReorderAlert: Identifiable {
        case conflict(ConflictPrompt)
        case stale
        case error(String)

        var id: String {
            switch self {
            case .conflict(let prompt): return "conflict-\(prompt.id.uuidString)"
            case .stale: return "stale"
            case .error(let message): return "error-\(message.hashValue)"
            }
        }
    }

    init(store: MemoStore) {
        self.store = store
        let records = store.state?.document.activeRecords ?? []
        _ordered = State(initialValue: records)
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(ordered) { record in
                        row(record)
                    }
                    .onMove { source, destination in
                        ordered.move(fromOffsets: source, toOffset: destination)
                    }
                } header: {
                    Text("拖动右侧 ≡ 调整顺序")
                } footer: {
                    Text("编号不会改变；保存后追加一条「排序」变更日志。提醒会随记录一起移动。")
                }
            }
            .listStyle(.insetGrouped)
            .environment(\.editMode, .constant(.active))
            .navigationTitle("调整记录顺序")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                        .disabled(isSaving)
                        .accessibilityIdentifier("reorderCancelButton")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSaving ? "保存中…" : "保存") {
                        save()
                    }
                    .disabled(isSaving)
                    .accessibilityIdentifier("reorderSaveButton")
                }
            }
            .interactiveDismissDisabled(isSaving)
            .alert(item: $activeAlert) { alert in
                makeAlert(alert)
            }
        }
    }

    private func row(_ record: MemoRecord) -> some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(record.id)
                        .font(.caption.monospaced().weight(.semibold))
                        .foregroundStyle(MemoTheme.accent)
                    if !record.title.isEmpty {
                        Text(record.title)
                            .font(.subheadline.weight(.medium))
                            .lineLimit(2)
                    }
                }
                Text(subtitle(record))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4)
        .accessibilityIdentifier("reorderRow-\(record.id)")
    }

    private func subtitle(_ record: MemoRecord) -> String {
        let content = record.plainText.isEmpty ? "（无正文）" : record.plainText
        if let reminder = record.reminder {
            return "⏰ \(reminder.displayText) · \(content)"
        }
        return content
    }

    private func save(ackToken: String? = nil) {
        guard !isSaving else { return }
        let ids = ordered.map(\.id)
        let currentIDs = store.state?.document.activeRecords.map(\.id) ?? []
        if ids == currentIDs {
            dismiss()
            return
        }
        isSaving = true
        let result = store.reorder(ids: ids, ackToken: ackToken)
        isSaving = false
        switch result {
        case .success:
            dismiss()
        case .failure(let error):
            switch error {
            case .conflictCopies(let copies, let token):
                activeAlert = .conflict(ConflictPrompt(
                    copies: copies,
                    token: token,
                    message: ConflictCopy.promptMessage(for: copies)
                ))
            case .staleDocument:
                ordered = store.state?.document.activeRecords ?? ordered
                activeAlert = .stale
            default:
                activeAlert = .error(error.errorDescription ?? "调整顺序失败，请稍后重试。")
            }
        }
    }

    private func makeAlert(_ alert: ReorderAlert) -> Alert {
        switch alert {
        case .conflict(let prompt):
            return Alert(
                title: Text("发现冲突副本"),
                message: Text(prompt.message),
                primaryButton: .cancel(Text("取消")),
                secondaryButton: .default(Text("我已查看，继续写入")) {
                    save(ackToken: prompt.token)
                }
            )
        case .stale:
            return Alert(
                title: Text("文档已更新"),
                message: Text("在你调整顺序期间当前文档已有新版本，已重新读取最新顺序。请核对后重新调整并保存。"),
                dismissButton: .default(Text("知道了"))
            )
        case .error(let message):
            return Alert(
                title: Text("调整顺序未完成"),
                message: Text(message),
                dismissButton: .default(Text("知道了"))
            )
        }
    }
}
