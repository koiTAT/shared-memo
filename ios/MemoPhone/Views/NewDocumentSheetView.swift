import SwiftUI

struct NewDocumentSheetView: View {
    @ObservedObject var store: MemoStore
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var title = ""
    @State private var errorMessage: String?
    @State private var isSaving = false

    private var trimmedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("文档名称，例如 示例 FAQ", text: $name)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("newDocumentNameField")
                    TextField("文档标题（可留空）", text: $title)
                        .accessibilityIdentifier("newDocumentTitleField")
                } header: {
                    Text("新文档")
                } footer: {
                    Text("名称默认保存为 .md；也可以输入 .txt。每个 .txt / .md 都是独立文档，拥有自己的编号、完成记录、变更日志和提醒。")
                }

                Section {
                    Text("新文档会自动带上通用基础规则和空白章节；创建后会切换到新文档。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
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
            .navigationTitle("新建文档")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                        .disabled(isSaving)
                        .accessibilityIdentifier("newDocumentCancelButton")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSaving ? "创建中…" : "创建") {
                        create()
                    }
                    .disabled(trimmedName.isEmpty || isSaving)
                    .accessibilityIdentifier("newDocumentSaveButton")
                }
            }
            .interactiveDismissDisabled(isSaving)
        }
    }

    private func create() {
        guard !isSaving, !trimmedName.isEmpty else { return }
        isSaving = true
        errorMessage = nil
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let result = store.createDocument(name: trimmedName, title: cleanTitle.isEmpty ? nil : cleanTitle)
        isSaving = false
        switch result {
        case .success:
            dismiss()
        case .failure(let error):
            errorMessage = error.errorDescription ?? "创建文档失败，请稍后重试。"
        }
    }
}
