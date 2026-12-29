import SwiftUI

private enum AIEditAlert: Identifiable {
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

struct EditAISectionSheetView: View {
    @ObservedObject var store: MemoStore
    let statements: [MemoAIStatement]
    @Environment(\.dismiss) private var dismiss

    @State private var text: String
    @State private var isSaving = false
    @State private var activeAlert: AIEditAlert?

    init(store: MemoStore, statements: [MemoAIStatement]) {
        self.store = store
        self.statements = statements
        _text = State(initialValue: statements.map(\.text).joined(separator: "\n"))
    }

    private var lineCount: Int {
        text.components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .count
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("每行一条，保存后会替换「三、用户对 AI 说的话（*）」的内容，并写入变更日志；留空则恢复为「（暂无）」。旧版本会自动备份。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)

                    TextEditor(text: $text)
                        .font(.body)
                        .scrollContentBackground(.hidden)
                        .padding(8)
                        .frame(minHeight: 300)
                        .background(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(MemoTheme.card)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .stroke(MemoTheme.hairline, lineWidth: 1)
                        )
                        .accessibilityIdentifier("aiEditor")

                    Text("\(text.count) 字 · \(lineCount) 条")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .padding(16)
            }
            .background(MemoTheme.background.ignoresSafeArea())
            .navigationTitle("编辑对 AI 说的话")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                        .disabled(isSaving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSaving ? "保存中…" : "保存") {
                        save()
                    }
                    .disabled(isSaving)
                    .accessibilityIdentifier("aiSaveButton")
                }
            }
            .interactiveDismissDisabled(isSaving)
            .alert(item: $activeAlert) { alert in
                makeAlert(alert)
            }
        }
    }

    private func save(ackToken: String? = nil) {
        guard !isSaving else { return }
        isSaving = true
        let result = store.updateAIStatements(text: text, ackToken: ackToken)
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
                activeAlert = .stale
            default:
                activeAlert = .error(error.errorDescription ?? "保存失败。")
            }
        }
    }

    private func makeAlert(_ alert: AIEditAlert) -> Alert {
        switch alert {
        case .conflict(let prompt):
            return Alert(
                title: Text("发现冲突副本"),
                message: Text(prompt.message),
                primaryButton: .cancel(Text("取消")),
                secondaryButton: .default(Text("继续保存")) {
                    save(ackToken: prompt.token)
                }
            )
        case .stale:
            return Alert(
                title: Text("文档已更新"),
                message: Text("在你编辑期间当前文档已有新版本，本次没有写入。已重新读取最新内容，请核对后再保存。"),
                dismissButton: .default(Text("重新读取")) {
                    let latest = store.state?.document.aiStatements.map(\.text).joined(separator: "\n") ?? ""
                    text = latest
                }
            )
        case .error(let message):
            return Alert(
                title: Text("无法保存"),
                message: Text(message),
                dismissButton: .default(Text("知道了"))
            )
        }
    }
}
