import SwiftUI
import UIKit

private enum HomeAlert: Identifiable {
    case confirmComplete(MemoRecord)
    case conflict(MemoRecord, ConflictPrompt)
    case staleComplete
    case error(String)

    var id: String {
        switch self {
        case .confirmComplete(let record): return "confirm-\(record.id)"
        case .conflict(let record, let prompt): return "conflict-\(record.id)-\(prompt.id.uuidString)"
        case .staleComplete: return "stale"
        case .error(let message): return "error-\(message.hashValue)"
        }
    }
}

private enum HomeSheet: Identifiable {
    case editor(EditorMode)
    case info
    case reminder(MemoRecord)
    case reorder
    case edit(MemoRecord)
    case newDocument
    case editAI
    case quickAdd(String)

    var id: String {
        switch self {
        case .editor(let mode): return "editor-\(mode.id)"
        case .info: return "info"
        case .reminder(let record): return "reminder-\(record.id)"
        case .reorder: return "reorder"
        case .edit(let record): return "edit-\(record.id)"
        case .newDocument: return "new-document"
        case .editAI: return "edit-ai"
        case .quickAdd: return "quick-add"
        }
    }
}

private enum MemoViewFilter: String, CaseIterable, Identifiable {
    case all
    case reminders
    case completed
    case logs

    var id: String { rawValue }

    var title: String {
        switch self {
        case .all: return "全部"
        case .reminders: return "有提醒"
        case .completed: return "已完成"
        case .logs: return "变更日志"
        }
    }

    var icon: String {
        switch self {
        case .all: return "square.grid.2x2"
        case .reminders: return "bell"
        case .completed: return "checkmark.circle"
        case .logs: return "list.bullet.rectangle"
        }
    }
}

struct MemoHomeView: View {
    @ObservedObject var store: MemoStore

    @State private var sheet: HomeSheet?
    @State private var showLog = false
    @State private var activeAlert: HomeAlert?
    @State private var celebration: CompletionCelebration?
    @State private var searchText = ""
    @State private var viewFilter: MemoViewFilter = .all
    @State private var showAI = true

    var body: some View {
        if let file = store.selectedFile {
            switch file.kind {
            case .text:
                PlainTextDocumentScreen(store: store, file: file)
                    .id(file.name)
            case .docx, .other:
                FilePreviewScreen(store: store, file: file)
                    .id(file.name)
            case .memo:
                memoNavigation.overlay {
                    if let celebration {
                        CompletionCelebrationView(
                            recordID: celebration.recordID,
                            startedAt: celebration.startedAt
                        )
                        .id(celebration.id)
                        .transition(.opacity)
                    }
                }
            }
        } else {
            memoNavigation
        }
    }

    private var memoNavigation: some View {
        NavigationStack {
            Group {
                if let state = store.state {
                    content(state)
                } else if let error = store.loadError {
                    loadErrorView(error)
                } else {
                    loadingView
                }
            }
            .background(MemoTheme.background.ignoresSafeArea())
            .navigationTitle("共享备忘录")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    HStack(spacing: 14) {
                        if store.isLoading {
                            ProgressView()
                                .controlSize(.small)
                        } else {
                            Button {
                                store.reload(announce: true)
                            } label: {
                                Image(systemName: "arrow.clockwise")
                            }
                            .accessibilityLabel("重新读取当前文档")
                        }
                        Button {
                            sheet = .info
                        } label: {
                            Image(systemName: "info.circle")
                        }
                        .accessibilityLabel("关于与设置")
                        Button {
                            store.notice = nil
                            sheet = .editor(.add)
                        } label: {
                            Image(systemName: "plus")
                                .fontWeight(.semibold)
                        }
                        .accessibilityLabel("新增记录")
                        .accessibilityIdentifier("addRecordButton")
                    }
                }
            }
            .sheet(item: $sheet) { sheet in
                switch sheet {
                case .editor(let mode):
                    EditorSheetView(store: store, mode: mode)
                case .info:
                    InfoSheetView(store: store)
                case .reminder(let record):
                    ReminderEditorView(store: store, record: record)
                case .reorder:
                    ReorderSheetView(store: store)
                case .edit(let record):
                    EditRecordSheetView(store: store, record: record)
                case .newDocument:
                    NewDocumentSheetView(store: store)
                case .editAI:
                    EditAISectionSheetView(store: store, statements: store.state?.document.aiStatements ?? [])
                case .quickAdd(let text):
                    EditorSheetView(store: store, mode: .add, initialText: text)
                }
            }
            .alert(item: $activeAlert) { alert in
                makeAlert(alert)
            }
            .onChange(of: store.pendingQuickAddText) { _, _ in
                consumeQuickAddIfNeeded()
            }
            .task {
                consumeQuickAddIfNeeded()
            }
        }
    }

    private func consumeQuickAddIfNeeded() {
        guard let text = store.pendingQuickAddText else { return }
        store.pendingQuickAddText = nil
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        store.notice = nil
        sheet = .quickAdd(trimmed)
    }

    // MARK: - States

    private var loadingView: some View {
        VStack(spacing: 12) {
            ProgressView()
                .controlSize(.large)
            Text("正在读取文档…")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func loadErrorView(_ message: String) -> some View {
        return ScrollView {
            VStack(spacing: 16) {
                Image(systemName: "icloud.slash")
                    .font(.system(size: 40, weight: .medium))
                    .foregroundStyle(.orange)
                    .padding(.top, 36)
                Text("暂时无法读取文档")
                    .font(.title3.bold())
                Text(message)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                Text(store.folderDisplayPath)
                    .font(.caption2.monospaced())
                    .foregroundStyle(.tertiary)
                    .multilineTextAlignment(.center)
                    .textSelection(.enabled)

                VStack(spacing: 10) {
                    Button {
                        store.reload()
                    } label: {
                        Label("重新读取", systemImage: "arrow.clockwise")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.roundedRectangle(radius: 13))

                    Button(role: .destructive) {
                        store.resetFolder()
                    } label: {
                        Label("重新选择 iCloud 文件夹", systemImage: "folder.badge.gearshape")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.roundedRectangle(radius: 13))
                }
                .padding(.top, 4)

                Text("请确认 iCloud Drive 已开启，并在「文件」App 里能看到所选文件夹下的 .txt / .md 共享备忘录；若文件尚未下载到本机，请先在「文件」中打开一次。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 8)
            }
            .padding(20)
        }
    }

    // MARK: - Main content

    private func content(_ state: MemoState) -> some View {
        let query = trimmedQuery
        let active = visibleActiveRecords(state.document, query: query)
        let ai = visibleAIStatements(state.document, query: query)
        let completed = visibleCompletedEntries(state.document, query: query)
        let logs = visibleChangeLog(state.document, query: query)
        let isFiltering = !query.isEmpty || viewFilter != .all
        let hasMatches = !active.isEmpty || !ai.isEmpty || !completed.isEmpty || !logs.isEmpty

        return ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
                DocumentSelectorView(store: store, onNewDocument: {
                    store.notice = nil
                    sheet = .newDocument
                })

                if let notice = store.notice {
                    NoticeBanner(notice: notice) {
                        store.notice = nil
                    }
                }

                if !state.conflictCopies.isEmpty {
                    ConflictBanner(copies: state.conflictCopies)
                }

                statusLine(state)
                searchAndFilterBar

                if isFiltering && !hasMatches {
                    searchEmptyView
                } else {
                    if viewFilter == .all || viewFilter == .reminders {
                        if !active.isEmpty || (query.isEmpty && viewFilter == .all) {
                            currentSection(
                                records: active,
                                totalCount: state.document.activeRecords.count,
                                showReorder: query.isEmpty && viewFilter == .all
                            )
                        }
                    }

                    if viewFilter == .all && (!ai.isEmpty || query.isEmpty) {
                        aiSection(ai, totalCount: state.document.aiStatements.count)
                    }

                    if (viewFilter == .all || viewFilter == .completed), !completed.isEmpty {
                        completedSection(entries: completed, totalCount: state.document.completedEntries.count)
                    }

                    if (viewFilter == .all || viewFilter == .logs),
                       !logs.isEmpty || (query.isEmpty && viewFilter == .all) || viewFilter == .logs {
                        logSection(
                            entries: logs,
                            totalCount: state.document.changeLog.count,
                            forceExpanded: viewFilter == .logs
                        )
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 4)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .refreshable {
            store.reload(announce: true)
        }
    }

    private var trimmedQuery: String {
        searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    private func recordMatches(_ record: MemoRecord, _ query: String) -> Bool {
        if record.id.lowercased().contains(query) { return true }
        if record.title.lowercased().contains(query) { return true }
        if record.plainText.lowercased().contains(query) { return true }
        if record.updates.contains(where: { $0.text.lowercased().contains(query) || $0.date.contains(query) }) { return true }
        if let reminder = record.reminder, reminder.displayText.lowercased().contains(query) { return true }
        return false
    }

    private func visibleActiveRecords(_ doc: MemoDocumentSnapshot, query: String) -> [MemoRecord] {
        doc.activeRecords.filter { record in
            switch viewFilter {
            case .all: break
            case .reminders: if record.reminder == nil { return false }
            case .completed, .logs: return false
            }
            return query.isEmpty || recordMatches(record, query)
        }
    }

    private func visibleAIStatements(_ doc: MemoDocumentSnapshot, query: String) -> [MemoAIStatement] {
        guard viewFilter == .all else { return [] }
        return doc.aiStatements.filter { query.isEmpty || $0.text.lowercased().contains(query) }
    }

    private func visibleCompletedEntries(_ doc: MemoDocumentSnapshot, query: String) -> [CompletedEntry] {
        guard viewFilter == .all || viewFilter == .completed else { return [] }
        return doc.completedEntries.filter { entry in
            guard !query.isEmpty else { return true }
            if entry.id.lowercased().contains(query) || entry.title.lowercased().contains(query) { return true }
            if entry.raw.lowercased().contains(query) || entry.device.lowercased().contains(query) { return true }
            if let record = entry.record,
               record.plainText.lowercased().contains(query) || record.title.lowercased().contains(query) { return true }
            return false
        }
    }

    private func visibleChangeLog(_ doc: MemoDocumentSnapshot, query: String) -> [ChangeLogEntry] {
        guard viewFilter == .all || viewFilter == .logs else { return [] }
        return doc.changeLog.filter { entry in
            guard !query.isEmpty else { return true }
            return entry.raw.lowercased().contains(query)
                || entry.action.lowercased().contains(query)
                || entry.summary.lowercased().contains(query)
                || entry.device.lowercased().contains(query)
                || entry.target.lowercased().contains(query)
        }
    }

    private var searchAndFilterBar: some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                TextField("搜索记录、已完成、日志", text: $searchText)
                    .font(.subheadline)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityIdentifier("memoSearchField")
                if !searchText.isEmpty {
                    Button {
                        searchText = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("清除搜索")
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(MemoTheme.card)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .stroke(MemoTheme.hairline, lineWidth: 1)
            )

            Menu {
                ForEach(MemoViewFilter.allCases) { filter in
                    Button {
                        viewFilter = filter
                    } label: {
                        Label(filter.title, systemImage: viewFilter == filter ? "checkmark" : filter.icon)
                    }
                }
                if viewFilter != .all || !searchText.isEmpty {
                    Divider()
                    Button(role: .destructive) {
                        viewFilter = .all
                        searchText = ""
                    } label: {
                        Label("清除搜索与筛选", systemImage: "xmark")
                    }
                }
            } label: {
                Image(systemName: viewFilter == .all ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
                    .font(.title3)
                    .foregroundStyle(viewFilter == .all ? Color.secondary : MemoTheme.accent)
                    .frame(width: 38, height: 36)
                    .background(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .fill(MemoTheme.card)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(MemoTheme.hairline, lineWidth: 1)
                    )
            }
            .accessibilityIdentifier("memoFilterMenu")
            .accessibilityLabel("筛选：\(viewFilter.title)")
        }
    }

    private var searchEmptyView: some View {
        VStack(spacing: 10) {
            Image(systemName: "magnifyingglass")
                .font(.title2)
                .foregroundStyle(.secondary)
            Text("没有找到匹配内容")
                .font(.subheadline.weight(.medium))
            Text("可以换一个关键词，或清除搜索与筛选。")
                .font(.footnote)
                .foregroundStyle(.secondary)
            Button("清除搜索与筛选") {
                searchText = ""
                viewFilter = .all
            }
            .buttonStyle(.bordered)
            .font(.footnote)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 30)
    }

    private func statusLine(_ state: MemoState) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "icloud.fill")
                .font(.caption)
                .foregroundStyle(MemoTheme.accent)
            if let latest = state.document.changeLog.last(where: { $0.parsed }), !latest.time.isEmpty {
                Text("最后更新 \(latest.time) · \(latest.device)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            } else {
                Text("iCloud · 已连接")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 2)
    }

    @ViewBuilder
    private func currentSection(records: [MemoRecord], totalCount: Int, showReorder: Bool) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                SectionHeader(title: "当前记录", count: records.count)
                if showReorder && records.count > 1 {
                    Button {
                        store.notice = nil
                        sheet = .reorder
                    } label: {
                        Label("排序", systemImage: "arrow.up.arrow.down")
                            .font(.caption.weight(.medium))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(MemoTheme.accent)
                    .accessibilityLabel("调整记录顺序")
                    .accessibilityIdentifier("reorderButton")
                }
            }
            if records.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "tray")
                        .font(.title3)
                        .foregroundStyle(.secondary)
                    Text("还没有当前记录")
                        .font(.subheadline.weight(.medium))
                    Text("点右上角 + 新增一条。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 28)
            } else {
                ForEach(records) { record in
                    RecordCardView(
                        record: record,
                        onEdit: {
                            store.notice = nil
                            sheet = .edit(record)
                        },
                        onUpdate: {
                            store.notice = nil
                            sheet = .editor(.update(record))
                        },
                        onComplete: {
                            store.notice = nil
                            activeAlert = .confirmComplete(record)
                        },
                        onRemind: {
                            store.notice = nil
                            sheet = .reminder(record)
                        }
                    )
                }
            }
        }
    }

    @ViewBuilder
    private func aiSection(_ statements: [MemoAIStatement], totalCount: Int) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Button {
                    withAnimation(.easeInOut(duration: 0.18)) { showAI.toggle() }
                } label: {
                    HStack(spacing: 6) {
                        Text("对 AI 说的话")
                            .font(.headline)
                            .foregroundStyle(.primary)
                        Text("\(statements.count) 条")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Image(systemName: "chevron.down")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .rotationEffect(.degrees(showAI ? 180 : 0))
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("toggleAI")
                .accessibilityLabel(showAI ? "收起对 AI 说的话" : "展开对 AI 说的话")

                Spacer(minLength: 4)

                Button {
                    store.notice = nil
                    sheet = .editAI
                } label: {
                    Label("编辑", systemImage: "pencil")
                        .font(.caption.weight(.medium))
                }
                .buttonStyle(.plain)
                .foregroundStyle(MemoTheme.accent)
                .accessibilityIdentifier("editAIButton")
                .accessibilityLabel("编辑对 AI 说的话")
            }

            if showAI {
                if statements.isEmpty {
                    Text("还没有对 AI 说的话。点「编辑」添加。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .memoCard(padding: 12, radius: 12)
                } else {
                    ForEach(statements) { statement in
                        HStack(alignment: .top, spacing: 7) {
                            Text("•")
                                .font(.footnote.weight(.bold))
                                .foregroundStyle(MemoTheme.accent)
                                .padding(.top, 1)
                            Text(statement.text)
                                .font(.footnote)
                                .foregroundStyle(.primary)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .memoCard(padding: 12, radius: 12)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func completedSection(entries: [CompletedEntry], totalCount: Int) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            SectionHeader(title: "已完成记录", count: entries.count)
            ForEach(entries) { entry in
                CompletedCardView(entry: entry)
            }
        }
    }

    @ViewBuilder
    private func logSection(entries: [ChangeLogEntry], totalCount: Int, forceExpanded: Bool) -> some View {
        let expanded = showLog || forceExpanded
        VStack(alignment: .leading, spacing: 9) {
            Button {
                withAnimation(.easeInOut(duration: 0.18)) {
                    showLog.toggle()
                }
            } label: {
                HStack(spacing: 6) {
                    Text("变更日志")
                        .font(.headline)
                    Text("\(entries.count) 条")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.down")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .rotationEffect(.degrees(expanded ? 180 : 0))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("toggleLog")
            .accessibilityLabel(expanded ? "收起变更日志" : "展开变更日志")

            if expanded {
                ChangeLogListView(entries: entries)
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .padding(.top, 2)
    }

    // MARK: - Alerts

    private func makeAlert(_ alert: HomeAlert) -> Alert {
        switch alert {
        case .confirmComplete(let record):
            return Alert(
                title: Text("标记完成 \(record.id)？"),
                message: Text("正文和已有追加更新将一并从当前记录删除，不另存、无撤销；编号会保留在已完成记录和变更日志中，完成时间按确认时记录。"),
                primaryButton: .cancel(Text("取消")),
                secondaryButton: .destructive(Text("确认完成")) {
                    attemptComplete(record)
                }
            )
        case .conflict(let record, let prompt):
            return Alert(
                title: Text("发现冲突副本"),
                message: Text(prompt.message),
                primaryButton: .cancel(Text("取消")),
                secondaryButton: .default(Text("我已查看，继续写入")) {
                    attemptComplete(record, ackToken: prompt.token)
                }
            )
        case .staleComplete:
            return Alert(
                title: Text("文档已更新"),
                message: Text("在你确认前当前文档已有新版本，已重新读取。请核对最新内容后，再次点「标记完成」。"),
                dismissButton: .default(Text("知道了"))
            )
        case .error(let message):
            return Alert(
                title: Text("操作未完成"),
                message: Text(message),
                dismissButton: .default(Text("知道了"))
            )
        }
    }

    private func presentAlert(_ alert: HomeAlert) {
        DispatchQueue.main.async {
            activeAlert = alert
        }
    }

    private func attemptComplete(_ record: MemoRecord, ackToken: String? = nil) {
        switch store.complete(id: record.id, ackToken: ackToken) {
        case .success(let outcome):
            if outcome.result.changed {
                triggerCelebration(for: record.id)
            }
        case .failure(let error):
            switch error {
            case .conflictCopies(let copies, let token):
                presentAlert(.conflict(record, ConflictPrompt(
                    copies: copies,
                    token: token,
                    message: ConflictCopy.promptMessage(for: copies)
                )))
            case .staleDocument:
                presentAlert(.staleComplete)
            default:
                presentAlert(.error(error.errorDescription ?? "操作失败，请稍后重试。"))
            }
        }
    }

    private func triggerCelebration(for recordID: String) {
        let item = CompletionCelebration(recordID: recordID, startedAt: Date())
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        UIAccessibility.post(notification: .announcement, argument: "已完成 \(recordID)")
        withAnimation(.easeOut(duration: 0.18)) {
            celebration = item
        }
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 1_650_000_000)
            guard celebration?.id == item.id else { return }
            withAnimation(.easeOut(duration: 0.25)) {
                celebration = nil
            }
        }
    }
}
