import SwiftUI

struct EditRecordSheetView: View {
    @ObservedObject var store: MemoStore
    let record: MemoRecord

    @Environment(\.dismiss) private var dismiss
    @State private var title: String
    @State private var bodyText: String
    @State private var updates: [MemoUpdate]
    @State private var isSaving = false
    @State private var errorMessage: String?
    @State private var activeAlert: EditAlert?
    @FocusState private var bodyFocused: Bool

    private enum EditAlert: Identifiable {
        case confirm
        case conflict(ConflictPrompt)
        case stale
        case error(String)

        var id: String {
            switch self {
            case .confirm: return "confirm"
            case .conflict(let prompt): return "conflict-\(prompt.id.uuidString)"
            case .stale: return "stale"
            case .error(let message): return "error-\(message.hashValue)"
            }
        }
    }

    init(store: MemoStore, record: MemoRecord) {
        self.store = store
        self.record = record
        _title = State(initialValue: record.title)
        _bodyText = State(initialValue: Self.baseTexts(record).joined(separator: "\n"))
        _updates = State(initialValue: record.updates)
    }

    private static func baseTexts(_ record: MemoRecord) -> [String] {
        var texts: [String] = []
        for item in record.items {
            if case .update = item.kind { break }
            if case .item = item.kind { texts.append(item.text) }
        }
        return texts
    }

    private var trimmedBody: String {
        bodyText.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var hasUnsavedChanges: Bool {
        title.trimmingCharacters(in: .whitespacesAndNewlines) != record.title
            || bodyText.trimmingCharacters(in: .whitespacesAndNewlines) != Self.baseTexts(record).joined(separator: "\n")
            || updates.map { "\($0.date)\u{0000}\($0.text)" } != record.updates.map { "\($0.date)\u{0000}\($0.text)" }
    }

    private var canSave: Bool {
        !trimmedBody.isEmpty
            && bodyText.count <= 20000
            && title.count <= 200
            && updates.allSatisfy { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 8) {
                        IDPill(text: record.id, tint: MemoTheme.accent)
                        Text("直接编辑记录内容")
                            .font(.subheadline.weight(.semibold))
                    }

                    Text("会直接改写当前记录的标题、正文要点和已有追加更新；更新日期不变，提醒会保留。旧内容不另存、无撤销。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)

                    VStack(alignment: .leading, spacing: 6) {
                        Text("标题")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        TextField("标题（可留空）", text: $title)
                            .font(.body)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 11)
                            .background(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .fill(MemoTheme.card)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .stroke(MemoTheme.hairline, lineWidth: 1)
                            )
                            .accessibilityIdentifier("editTitleField")
                        HStack {
                            Text("留空则只显示编号")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Spacer()
                            Text("\(title.count) / 200")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(title.count > 200 ? .red : .secondary)
                        }
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("正文要点")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        ZStack(alignment: .topLeading) {
                            TextEditor(text: $bodyText)
                                .focused($bodyFocused)
                                .accessibilityIdentifier("editBodyEditor")
                                .font(.body)
                                .scrollContentBackground(.hidden)
                                .padding(10)
                                .frame(minHeight: 200, maxHeight: 330)
                                .background(
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .fill(MemoTheme.card)
                                )
                                .overlay(
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .stroke(bodyFocused ? MemoTheme.accent.opacity(0.7) : MemoTheme.hairline, lineWidth: bodyFocused ? 1.5 : 1)
                                )
                            if bodyText.isEmpty {
                                Text("每行一条要点；不要写提醒或更新行，它们由各自功能维护。")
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
                            Text("\(bodyText.count) / 20000")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(bodyText.count > 20000 ? .red : .secondary)
                        }
                    }

                    if !updates.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            HStack(alignment: .firstTextBaseline) {
                                Text("追加更新")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                Spacer()
                                Text("\(updates.count) 条 · 日期保持不变")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            ForEach(updates.indices, id: \.self) { index in
                                VStack(alignment: .leading, spacing: 5) {
                                    Text("更新 · \(updates[index].date)")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(MemoTheme.accent)
                                    TextField("更新内容", text: $updates[index].text, axis: .vertical)
                                        .font(.body)
                                        .lineLimit(1...6)
                                        .padding(10)
                                        .background(
                                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                                .fill(MemoTheme.card)
                                        )
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                                .stroke(
                                                    updates[index].text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                                        ? Color.red.opacity(0.6)
                                                        : MemoTheme.hairline,
                                                    lineWidth: 1
                                                )
                                        )
                                        .accessibilityIdentifier("editUpdateEditor-\(index)")
                                    if updates[index].text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                        Text("更新内容不能为空")
                                            .font(.caption)
                                            .foregroundStyle(.red)
                                    }
                                }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .memoCard(padding: 12, radius: 12)
                    }

                    if let reminder = record.reminder {
                        Label("提醒会保留：\(reminder.displayText)", systemImage: "bell.fill")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 2)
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
            .navigationTitle("编辑记录")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                        .disabled(isSaving)
                        .accessibilityIdentifier("editCancelButton")
                }
                ToolbarItem(placement: .confirmationAction) {
                    if isSaving {
                        ProgressView()
                    } else {
                        Button("保存") { activeAlert = .confirm }
                            .fontWeight(.semibold)
                            .disabled(!canSave)
                            .accessibilityIdentifier("editSaveButton")
                    }
                }
            }
            .interactiveDismissDisabled(isSaving || hasUnsavedChanges)
            .alert(item: $activeAlert) { alert in
                makeAlert(alert)
            }
        }
    }

    private func makeAlert(_ alert: EditAlert) -> Alert {
        switch alert {
        case .confirm:
            return Alert(
                title: Text("直接编辑 \(record.id)？"),
                message: Text("标题、正文和已有追加更新将被改写，旧内容不另存、无撤销；提醒会保留。"),
                primaryButton: .cancel(Text("取消")),
                secondaryButton: .destructive(Text("确认改写")) {
                    performSave()
                }
            )
        case .conflict(let prompt):
            return Alert(
                title: Text("发现冲突副本"),
                message: Text(prompt.message),
                primaryButton: .cancel(Text("取消")),
                secondaryButton: .default(Text("我已查看，继续写入")) {
                    performSave(ackToken: prompt.token)
                }
            )
        case .stale:
            return Alert(
                title: Text("文档已更新"),
                message: Text("在你编辑期间当前文档已有新版本，已重新读取最新内容并填入编辑框。请核对后再修改并保存。"),
                dismissButton: .default(Text("知道了"))
            )
        case .error(let message):
            return Alert(
                title: Text("编辑未完成"),
                message: Text(message),
                dismissButton: .default(Text("知道了"))
            )
        }
    }

    private func performSave(ackToken: String? = nil) {
        guard !isSaving, canSave else { return }
        isSaving = true
        errorMessage = nil
        let result = store.edit(id: record.id, title: title, body: bodyText, updates: updates, ackToken: ackToken)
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
                if let latest = store.state?.document.activeRecords.first(where: { $0.id == record.id }) {
                    title = latest.title
                    bodyText = Self.baseTexts(latest).joined(separator: "\n")
                    updates = latest.updates
                    activeAlert = .stale
                } else {
                    activeAlert = .error("这条记录已在最新文档里完成或不存在，无法继续编辑。")
                }
            default:
                activeAlert = .error(error.errorDescription ?? "保存失败，请稍后重试。")
            }
        }
    }
}
