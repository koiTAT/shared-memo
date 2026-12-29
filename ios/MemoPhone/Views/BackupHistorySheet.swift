import SwiftUI

struct BackupHistorySheet: View {
    @ObservedObject var store: MemoStore
    /// nil means all backups for the current folder, including deleted files.
    let documentName: String?
    var onRestored: (() -> Void)?

    @Environment(\.dismiss) private var dismiss
    @State private var entries: [BackupEntry] = []
    @State private var pendingEntry: BackupEntry?
    @State private var errorMessage: String?

    private var displayName: String {
        guard let documentName else { return "全部备份" }
        return store.documents.first(where: { $0.name == documentName })?.displayName
            ?? MemoFileService.documentDisplayName(for: documentName)
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("每次修改前会自动保存旧版本，仅保存在本机 App 沙盒里（不在 iCloud 文件夹），每份文件保留最近 \(BackupCenter.maxPerDocument) 份。恢复前也会先备份当前版本。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                if entries.isEmpty {
                    Section {
                        ContentUnavailableView(
                            "还没有历史备份",
                            systemImage: "clock.arrow.circlepath",
                            description: Text(documentName == nil ? "对当前文件夹里的文件做一次修改或保存后，旧版本会自动出现在这里。" : "对「\(displayName)」做一次修改或保存后，旧版本会自动出现在这里。")
                        )
                    }
                } else {
                    Section(documentName == nil ? "当前文件夹的全部备份（含已删除文件）" : "「\(displayName)」的备份") {
                        ForEach(entries) { entry in
                            Button {
                                pendingEntry = entry
                            } label: {
                                HStack(alignment: .top, spacing: 10) {
                                    Image(systemName: "clock.arrow.circlepath")
                                        .foregroundStyle(MemoTheme.accent)
                                        .padding(.top, 2)
                                    VStack(alignment: .leading, spacing: 3) {
                                        if documentName == nil {
                                            Text(MemoFileService.documentDisplayName(for: entry.documentName))
                                                .font(.subheadline.weight(.semibold))
                                                .foregroundStyle(.primary)
                                        }
                                        Text(MemoStore.stamp(entry.createdAt))
                                            .font(.subheadline.weight(.medium))
                                            .foregroundStyle(.primary)
                                        Text("\(documentName == nil ? "\(entry.documentName) · " : "")\(entry.action) · \(ByteCountFormatter.string(fromByteCount: Int64(entry.byteCount), countStyle: .file))")
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer(minLength: 4)
                                    Text("恢复")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(MemoTheme.accent)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("backupRow-\(entry.id)")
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
            .navigationTitle("历史备份")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
            .onAppear { reloadEntries() }
            .alert(item: $pendingEntry) { entry in
                Alert(
                    title: Text("恢复这份备份？"),
                    message: Text("将把「\(entry.documentName)」恢复为 \(MemoStore.stamp(entry.createdAt))（\(entry.action)）的内容。当前内容会先自动备份，恢复后会重新读取文件；若文件已被删除则会重新创建。此操作可在历史备份中再次恢复。"),
                    primaryButton: .cancel(Text("取消")),
                    secondaryButton: .destructive(Text("恢复")) {
                        restore(entry)
                    }
                )
            }
        }
    }

    private func reloadEntries() {
        if let documentName {
            entries = store.backups(for: documentName)
        } else {
            entries = store.allBackups()
        }
    }

    private func restore(_ entry: BackupEntry) {
        errorMessage = nil
        switch store.restoreBackup(entry) {
        case .success:
            reloadEntries()
            onRestored?()
            dismiss()
        case .failure(let error):
            errorMessage = error.errorDescription ?? "恢复失败。"
            reloadEntries()
        }
    }
}
