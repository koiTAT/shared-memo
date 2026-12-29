import SwiftUI

struct DocxImportSheetView: View {
    @ObservedObject var store: MemoStore
    let source: MemoDocumentInfo
    @Environment(\.dismiss) private var dismiss

    @State private var extracted: DocxExtractedContent?
    @State private var loadError: String?
    @State private var name: String
    @State private var title: String
    @State private var mode: MemoStore.ImportMode = .memo
    @State private var errorMessage: String?
    @State private var isImporting = false

    init(store: MemoStore, source: MemoDocumentInfo) {
        self.store = store
        self.source = source
        _name = State(initialValue: source.displayName)
        _title = State(initialValue: source.displayName)
    }

    private var trimmedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("源文件", value: source.name)
                    if let extracted {
                        LabeledContent("标题", value: extracted.title)
                        LabeledContent("拆分为", value: "\(extracted.sections.count) 个部分")
                    }
                } header: {
                    Text("Word 文档")
                } footer: {
                    Text("只读提取文字、标题和表格内容；原 .docx 保留不动，不会被改写。")
                }

                if let extracted {
                    Section {
                        Picker("导入格式", selection: $mode) {
                            ForEach(MemoStore.ImportMode.allCases) { item in
                                Text(item.title).tag(item)
                            }
                        }
                        .pickerStyle(.segmented)
                        .accessibilityIdentifier("importModePicker")
                    } header: {
                        Text("导入为")
                    } footer: {
                        Text(mode == .memo
                             ? "按标题拆成多条记录，自动编号并写入「导入」日志；表格与复杂格式会转为纯文本要点，可在 App 中继续编辑、排序、设提醒。"
                             : "保存为普通 .md 文本文件，可在纯文本编辑器中修改；不会生成 v3 记录、编号、日志或提醒。")
                    }

                    Section {
                        TextField("新文档名称（默认 .md）", text: $name)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .accessibilityIdentifier("importNameField")
                        TextField("文档标题（可留空）", text: $title)
                            .accessibilityIdentifier("importTitleField")
                    } header: {
                        Text("新文档")
                    }

                    Section {
                        ScrollView {
                            Text(extracted.previewLines.prefix(40).joined(separator: "\n"))
                                .font(.caption.monospaced())
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .textSelection(.enabled)
                        }
                        .frame(maxHeight: 220)
                    } header: {
                        Text("文字预览（前 40 行）")
                    } footer: {
                        Text("表格的单元格会按纯文本逐行保留；复杂排版会丢失。")
                    }
                } else if let loadError {
                    Section {
                        Label(loadError, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }
                } else {
                    Section {
                        HStack(spacing: 10) {
                            ProgressView()
                            Text("正在解析 Word 文档…")
                                .foregroundStyle(.secondary)
                        }
                    }
                }

                if let errorMessage {
                    Section {
                        Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }
                }
            }
            .environment(\.locale, Locale(identifier: "zh_CN"))
            .navigationTitle("导入 Word 文档")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                        .disabled(isImporting)
                        .accessibilityIdentifier("importCancelButton")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isImporting ? "导入中…" : "导入") {
                        performImport()
                    }
                    .disabled(extracted == nil || trimmedName.isEmpty || isImporting)
                    .accessibilityIdentifier("importConfirmButton")
                }
            }
            .interactiveDismissDisabled(isImporting)
            .task {
                prepare()
            }
        }
    }

    private func prepare() {
        guard extracted == nil, loadError == nil else { return }
        do {
            let content = try DocxImporter.extract(from: URL(fileURLWithPath: source.path))
            extracted = content
            title = content.title
            errorMessage = nil
        } catch let error as MemoError {
            loadError = error.errorDescription ?? "无法解析 Word 文档。"
        } catch {
            loadError = "无法解析 Word 文档：\(error.localizedDescription)"
        }
    }

    private func performImport() {
        guard !isImporting, let extracted, !trimmedName.isEmpty else { return }
        isImporting = true
        errorMessage = nil
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let result = store.importDocument(
            source: source,
            name: trimmedName,
            title: cleanTitle.isEmpty ? source.displayName : cleanTitle,
            mode: mode,
            content: extracted
        )
        isImporting = false
        switch result {
        case .success:
            dismiss()
        case .failure(let error):
            errorMessage = error.errorDescription ?? "导入失败，请稍后重试。"
        }
    }
}
