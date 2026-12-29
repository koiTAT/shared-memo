import SwiftUI

struct RenameFileSheet: View {
    @ObservedObject var store: MemoStore
    @Environment(\.dismiss) private var dismiss

    @State private var name: String
    @State private var errorMessage: String?
    @State private var isSaving = false
    @FocusState private var focused: Bool

    init(store: MemoStore) {
        self.store = store
        _name = State(initialValue: store.selectedDocumentName ?? "")
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("新的文件名称", text: $name)
                        .focused($focused)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("renameFileField")
                    Text("保留原扩展名；若省略扩展名，会自动沿用当前文件的扩展名。不会覆盖同目录已有文件。")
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
            .navigationTitle("重命名文件")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                        .disabled(isSaving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSaving ? "保存中…" : "保存") { save() }
                        .disabled(isSaving || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .accessibilityIdentifier("renameFileSaveButton")
                }
            }
            .onAppear { focused = true }
        }
    }

    private func save() {
        guard !isSaving else { return }
        isSaving = true
        errorMessage = nil
        let result = store.renameSelectedFile(to: name)
        isSaving = false
        switch result {
        case .success:
            dismiss()
        case .failure(let error):
            errorMessage = error.errorDescription ?? "重命名失败。"
        }
    }
}
