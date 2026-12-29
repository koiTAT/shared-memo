import SwiftUI

struct InfoSheetView: View {
    @ObservedObject var store: MemoStore
    @Environment(\.dismiss) private var dismiss
    @State private var showBackups = false
    @State private var showAllBackups = false
    @State private var notificationPermission = "检查中…"
    @State private var pendingReminders = 0
    @State private var lastBackgroundRefresh = "尚未运行"
    @State private var showRename = false
    @State private var showDeleteConfirm = false
    @State private var fileActionError: String?

    private var version: String {
        let short = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        return "\(short) (\(build))"
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack(spacing: 12) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 15, style: .continuous)
                                .fill(MemoTheme.accent.opacity(0.15))
                                .frame(width: 52, height: 52)
                            Image(systemName: "note.text")
                                .font(.title2.weight(.semibold))
                                .foregroundStyle(MemoTheme.accent)
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text("共享备忘录")
                                .font(.headline)
                            Text("版本 \(version) · iPhone")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                    }

                    if let state = store.state {
                        infoCard(title: "数据位置", icon: "icloud.fill") {
                            Text(state.displayPath)
                                .font(.footnote.monospaced())
                                .foregroundStyle(.primary)
                                .textSelection(.enabled)
                                .fixedSize(horizontal: false, vertical: true)
                            Divider().padding(.vertical, 4)
                            infoRow(label: "最近读取", value: MemoStore.stamp(state.readAt))
                            infoRow(label: "本机标识", value: "\(state.device.label)（\(state.device.id)）")
                            infoRow(label: "当前文档", value: store.selectedDocumentDisplayName)
                            infoRow(label: "文件数量", value: "\(store.documents.count) 份")
                            infoRow(label: "当前记录", value: "\(state.document.counts.current) 条")
                            infoRow(label: "已设置提醒", value: "\(state.document.activeRecords.filter { $0.reminder != nil }.count) 条")
                            infoRow(label: "支持版本", value: "v3 备忘录 + 纯文本 / Word")
                        }

                        if !state.conflictCopies.isEmpty {
                            infoCard(title: "冲突副本（只读提醒）", icon: "exclamationmark.triangle.fill", tint: .orange) {
                                Text("iCloud 中存在另一台设备留下的冲突副本。App 不会合并、覆盖或删除这些副本；写入前会要求你查看并确认。")
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                                ForEach(state.conflictCopies) { copy in
                                    Text(copy.path)
                                        .font(.caption2.monospaced())
                                        .foregroundStyle(.secondary)
                                        .textSelection(.enabled)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                        }
                    } else {
                        infoCard(title: "数据位置", icon: "icloud.fill") {
                            Text(store.folderDisplayPath)
                                .font(.footnote.monospaced())
                                .textSelection(.enabled)
                        }
                    }

                    if let selectedName = store.selectedDocumentName {
                        infoCard(title: "文件管理", icon: "folder") {
                            Text("当前文件：\(selectedName)")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                            HStack(spacing: 10) {
                                Button {
                                    fileActionError = nil
                                    showRename = true
                                } label: {
                                    Label("重命名", systemImage: "pencil")
                                        .font(.footnote.weight(.semibold))
                                        .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(.bordered)
                                .accessibilityIdentifier("renameFileButton")

                                Button(role: .destructive) {
                                    fileActionError = nil
                                    showDeleteConfirm = true
                                } label: {
                                    Label("删除", systemImage: "trash")
                                        .font(.footnote.weight(.semibold))
                                        .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(.bordered)
                                .accessibilityIdentifier("deleteFileButton")
                            }
                            Text("重命名会保留历史备份关联；删除前会自动备份当前内容到本机。")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                            if let fileActionError {
                                Label(fileActionError, systemImage: "exclamationmark.triangle.fill")
                                    .font(.footnote)
                                    .foregroundStyle(.red)
                            }
                        }

                        infoCard(title: "自动备份", icon: "clock.arrow.circlepath") {
                            Text("每次修改前会自动把旧版本保存在本机 App 沙盒（不在 iCloud 文件夹），每份文件保留最近 \(BackupCenter.maxPerDocument) 份；恢复前也会先备份当前版本。")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                            if let latest = store.backups(for: selectedName).first {
                                infoRow(label: "最近备份", value: "\(MemoStore.stamp(latest.createdAt)) · \(latest.action)")
                            } else {
                                infoRow(label: "最近备份", value: "还没有")
                            }
                            Button {
                                showBackups = true
                            } label: {
                                Label("查看历史备份并恢复", systemImage: "arrow.counterclockwise")
                                    .font(.footnote.weight(.semibold))
                            }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("openBackupsButton")

                            Button {
                                showAllBackups = true
                            } label: {
                                Label("全部备份（含已删除文件）", systemImage: "archivebox")
                                    .font(.footnote.weight(.semibold))
                            }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("openAllBackupsButton")
                        }
                    }

                    infoCard(title: "提醒与通知", icon: "bell.badge") {
                        infoRow(label: "通知权限", value: notificationPermission)
                        infoRow(label: "待触发提醒", value: "\(pendingReminders) 条")
                        infoRow(label: "后台刷新", value: lastBackgroundRefresh)
                        Text("到点由 iPhone 弹出本地通知；在通知上可以直接「标记完成」或「稍后 10 分钟」。其他设备完成后，iOS 会在它认为合适时后台刷新并取消旧通知（不保证实时）；打开 App 会立即同步。")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    infoCard(title: "同步与安全", icon: "lock.shield") {
                        Text("• 数据只保存在你选择的 iCloud Drive 文件夹，不建立数据库或额外副本。\n• v3 备忘录支持记录/编号/日志/提醒；其他 .txt/.md 只做纯文本编辑；.docx 只读预览，导入会新建文档并保留原文件。\n• 每次写入前重新读取最新版并检查冲突副本。\n• 标记完成会从当前记录移除正文与已有更新，只保留完成行和日志摘要；确认时会再次提示，且没有撤销按钮。\n• 提醒以「- 提醒：…」写入对应记录，iPhone 用本地通知提醒；该条完成后自动取消。Mac 和 Windows 能读到提醒行，但只有 iPhone 会响。\n• 另一台设备刚更新时，完成操作会停下来重读并让你再次确认。\n• iCloud 同步不是实时锁；同时编辑可能出现冲突副本，App 会提示但不会自动合并。")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .lineSpacing(3)
                    }

                    Button {
                        store.reload(announce: true)
                        dismiss()
                    } label: {
                        Label("重新读取当前文件", systemImage: "arrow.clockwise")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.roundedRectangle(radius: 12))

                    Button(role: .destructive) {
                        store.resetFolder()
                        dismiss()
                    } label: {
                        Label("重新选择 iCloud 文件夹", systemImage: "folder.badge.gearshape")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.roundedRectangle(radius: 12))

                    Text("写入只会作用于当前打开的文件；导入 Word 会新建文档，原 .docx 保留不动。更换文件夹授权不会删除任何 iCloud 文件。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 4)
                }
                .padding(16)
                .padding(.bottom, 16)
            }
            .background(MemoTheme.background.ignoresSafeArea())
            .navigationTitle("关于与设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                        .fontWeight(.semibold)
                }
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .sheet(isPresented: $showBackups) {
            BackupHistorySheet(store: store, documentName: store.selectedDocumentName)
        }
        .sheet(isPresented: $showAllBackups) {
            BackupHistorySheet(store: store, documentName: nil)
        }
        .sheet(isPresented: $showRename) {
            RenameFileSheet(store: store)
        }
        .alert("删除当前文件？", isPresented: $showDeleteConfirm) {
            Button("取消", role: .cancel) {}
            Button("删除", role: .destructive) { deleteSelectedFile() }
        } message: {
            Text("将从 iCloud 文件夹删除「\(store.selectedDocumentDisplayName)」。删除前会自动备份当前内容到本机历史备份；此操作不能在 iCloud 中撤销。")
        }
        .task {
            await refreshNotificationStatus()
        }
    }

    private func deleteSelectedFile() {
        switch store.deleteSelectedFile() {
        case .success:
            dismiss()
        case .failure(let error):
            fileActionError = error.errorDescription ?? "删除失败。"
        }
    }

    private func refreshNotificationStatus() async {
        let status = await ReminderCenter.shared.authorizationStatus()
        switch status {
        case .authorized, .provisional, .ephemeral:
            notificationPermission = "已允许"
        case .denied:
            notificationPermission = "已拒绝"
        case .notDetermined:
            notificationPermission = "未询问"
        @unknown default:
            notificationPermission = "未知"
        }
        pendingReminders = await ReminderCenter.shared.pendingCount()
        lastBackgroundRefresh = BackgroundRefreshManager.lastRunDescription
    }

    @ViewBuilder
    private func infoCard<Content: View>(
        title: String,
        icon: String,
        tint: Color = MemoTheme.accent,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 7) {
                Image(systemName: icon)
                    .foregroundStyle(tint)
                Text(title)
                    .font(.subheadline.weight(.semibold))
            }
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .memoCard(padding: 14, radius: 14)
    }

    private func infoRow(label: String, value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .font(.footnote)
                .foregroundStyle(.secondary)
            Spacer(minLength: 8)
            Text(value)
                .font(.footnote)
                .foregroundStyle(.primary)
                .multilineTextAlignment(.trailing)
        }
    }
}
