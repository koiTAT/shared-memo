import SwiftUI

private enum PlainTextAlert: Identifiable {
    case discardSwitch(MemoDocumentInfo)
    case conflict(ConflictPrompt)
    case stale
    case reloadConfirm
    case mustSave
    case error(String)

    var id: String {
        switch self {
        case .discardSwitch(let doc): return "discard-\(doc.name)"
        case .conflict(let prompt): return "conflict-\(prompt.id.uuidString)"
        case .stale: return "stale"
        case .reloadConfirm: return "reload"
        case .mustSave: return "must-save"
        case .error(let message): return "error-\(message.hashValue)"
        }
    }
}

/// Simple raw-text editor for `.txt` / `.md` files that are not v3 memos.
/// It edits the original file directly, with stale-write and conflict-copy
/// protection, but deliberately does not add v3 records/IDs/logs/reminders.
struct PlainTextDocumentScreen: View {
    @ObservedObject var store: MemoStore
    let file: MemoDocumentInfo

    @State private var text: String
    @State private var didInitialize = false
    @State private var isSaving = false
    @State private var showNewDocument = false
    @State private var showBackups = false
    @State private var activeAlert: PlainTextAlert?
    @State private var pendingSwitch: MemoDocumentInfo?

    init(store: MemoStore, file: MemoDocumentInfo) {
        self.store = store
        self.file = file
        _text = State(initialValue: store.plainTextDocument?.name == file.name ? (store.plainTextDocument?.text ?? "") : "")
    }

    private var loadedDoc: PlainTextDocument? {
        guard let doc = store.plainTextDocument, doc.name == file.name else { return nil }
        return doc
    }

    private var isDirty: Bool {
        guard let loadedDoc else { return false }
        return text != loadedDoc.text
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 10) {
                DocumentSelectorView(
                    store: store,
                    onSelect: { doc in
                        guard doc.name != file.name else { return }
                        if isDirty {
                            pendingSwitch = doc
                            activeAlert = .discardSwitch(doc)
                        } else {
                            store.notice = nil
                            store.selectDocument(name: doc.name)
                        }
                    },
                    onNewDocument: {
                        if isDirty {
                            activeAlert = .mustSave
                        } else {
                            showNewDocument = true
                        }
                    }
                )
                .padding(.horizontal, 16)
                .padding(.top, 4)

                if let notice = store.notice {
                    NoticeBanner(notice: notice) { store.notice = nil }
                        .padding(.horizontal, 16)
                }

                if let loadedDoc {
                    editor(loadedDoc)
                        .onAppear {
                            if !didInitialize {
                                text = loadedDoc.text
                                didInitialize = true
                            }
                        }
                } else if let error = store.loadError {
                    VStack(spacing: 12) {
                        Image(systemName: "exclamationmark.triangle")
                            .font(.title2)
                            .foregroundStyle(.orange)
                        Text(error)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                        Button("重新读取") { store.reload(announce: true) }
                            .buttonStyle(.bordered)
                    }
                    .padding(24)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ProgressView("正在读取文本…")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .background(MemoTheme.background.ignoresSafeArea())
            .navigationTitle("纯文本编辑")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        showBackups = true
                    } label: {
                        Image(systemName: "clock.arrow.circlepath")
                    }
                    .accessibilityLabel("历史备份")
                    .accessibilityIdentifier("plainTextBackupsButton")

                    Button {
                        if isDirty {
                            activeAlert = .reloadConfirm
                        } else {
                            performReload()
                        }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .accessibilityLabel("重新读取当前文件")
                    .accessibilityIdentifier("plainTextReloadButton")

                    Button(isSaving ? "保存中…" : "保存") {
                        save()
                    }
                    .disabled(!isDirty || isSaving || loadedDoc == nil)
                    .accessibilityIdentifier("plainTextSaveButton")
                }
            }
            .sheet(isPresented: $showNewDocument) {
                NewDocumentSheetView(store: store)
            }
            .sheet(isPresented: $showBackups) {
                BackupHistorySheet(store: store, documentName: file.name, onRestored: {
                    if let doc = store.plainTextDocument, doc.name == file.name {
                        text = doc.text
                        didInitialize = true
                    }
                })
            }
            .alert(item: $activeAlert) { alert in
                makeAlert(alert)
            }
        }
    }

    private func editor(_ doc: PlainTextDocument) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "info.circle")
                    .font(.caption)
                Text("普通文本文件：直接编辑原文件；不参与 v3 记录、编号、日志和提醒。")
                    .font(.caption)
            }
            .foregroundStyle(.secondary)
            .padding(.horizontal, 16)

            TextEditor(text: $text)
                .font(.body)
                .scrollContentBackground(.hidden)
                .padding(8)
                .background(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(MemoTheme.card)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(MemoTheme.hairline, lineWidth: 1)
                )
                .padding(.horizontal, 16)
                .accessibilityIdentifier("plainTextEditor")

            HStack {
                Text("\(text.count) 字 · \(text.components(separatedBy: "\n").count) 行")
                Spacer()
                if isDirty {
                    Text("未保存")
                        .foregroundStyle(.orange)
                } else {
                    Text("已保存")
                        .foregroundStyle(.secondary)
                }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .padding(.horizontal, 18)
            .padding(.bottom, 6)
        }
    }

    private func save(ackToken: String? = nil) {
        guard !isSaving, loadedDoc != nil else { return }
        isSaving = true
        let result = store.savePlainText(text: text, ackToken: ackToken)
        isSaving = false
        switch result {
        case .success(let updated):
            text = updated.text
            didInitialize = true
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

    private func performReload() {
        store.reload(announce: true)
        if let doc = store.plainTextDocument, doc.name == file.name {
            text = doc.text
            didInitialize = true
        }
    }

    private func makeAlert(_ alert: PlainTextAlert) -> Alert {
        switch alert {
        case .discardSwitch(let doc):
            return Alert(
                title: Text("有未保存的修改"),
                message: Text("切换到「\(doc.displayName)」会丢失当前未保存的文本。"),
                primaryButton: .cancel(Text("继续编辑")),
                secondaryButton: .destructive(Text("放弃并切换")) {
                    store.notice = nil
                    store.selectDocument(name: doc.name)
                }
            )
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
                title: Text("文件已更新"),
                message: Text("在你编辑期间，这个文本文件已有新版本；本次没有覆盖它。已重新读取最新内容，请核对后再修改。"),
                dismissButton: .default(Text("重新读取")) {
                    if let doc = store.plainTextDocument, doc.name == file.name {
                        text = doc.text
                        didInitialize = true
                    }
                }
            )
        case .reloadConfirm:
            return Alert(
                title: Text("重新读取？"),
                message: Text("重新读取会丢弃当前未保存的修改。"),
                primaryButton: .cancel(Text("取消")),
                secondaryButton: .destructive(Text("丢弃并重新读取")) {
                    performReload()
                }
            )
        case .mustSave:
            return Alert(
                title: Text("有未保存的修改"),
                message: Text("请先保存或放弃当前修改，再新建文档。"),
                dismissButton: .default(Text("知道了"))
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
