import SwiftUI

struct RecordItemsView: View {
    let items: [MemoItem]

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            ForEach(items) { item in
                switch item.kind {
                case .item:
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Circle()
                            .fill(MemoTheme.accent.opacity(0.7))
                            .frame(width: 4.5, height: 4.5)
                            .alignmentGuide(.firstTextBaseline) { $0[.bottom] + 0.5 }
                        Text(item.text)
                            .font(.subheadline)
                            .foregroundStyle(.primary)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                case .update(let date):
                    HStack(alignment: .top, spacing: 7) {
                        Image(systemName: "arrow.turn.down.right")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(MemoTheme.accent)
                            .padding(.top, 2)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("更新 · \(date)")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(MemoTheme.accent)
                            Text(item.text)
                                .font(.subheadline)
                                .foregroundStyle(.primary)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.leading, 1)
                }
            }
        }
    }
}

struct RecordCardView: View {
    let record: MemoRecord
    let onEdit: () -> Void
    let onUpdate: () -> Void
    let onComplete: () -> Void
    let onRemind: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(record.id)
                    .font(.caption.monospaced().weight(.semibold))
                    .foregroundStyle(MemoTheme.accent)
                if !record.title.isEmpty {
                    Text(record.title)
                        .font(.headline)
                        .foregroundStyle(.primary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                Button(action: onRemind) {
                    Image(systemName: record.reminder == nil ? "bell" : "bell.fill")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(record.reminder == nil ? Color.secondary : Color.orange)
                        .padding(.leading, 8)
                        .padding(.vertical, 4)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(record.reminder == nil ? "为 \(record.id) 设置提醒" : "修改 \(record.id) 的提醒")
                .accessibilityIdentifier("remind-\(record.id)")
            }

            RecordItemsView(items: record.items)

            if let reminder = record.reminder {
                let expired = reminder.isExpired()
                Button(action: onRemind) {
                    HStack(spacing: 6) {
                        Image(systemName: "bell.fill")
                            .font(.caption2)
                        Text(reminder.displayText)
                            .font(.caption.weight(.medium))
                        if expired {
                            Text("已过期")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(expired ? Color.secondary : Color.orange)
                    .padding(.vertical, 2)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("提醒：\(reminder.displayText)")
                .accessibilityIdentifier("reminderLine-\(record.id)")
            }

            HStack(spacing: 18) {
                Button(action: onEdit) {
                    Label("编辑", systemImage: "pencil")
                        .font(.footnote.weight(.medium))
                        .padding(.vertical, 6)
                }
                .buttonStyle(.borderless)
                .tint(.secondary)
                .accessibilityLabel("编辑 \(record.id)")
                .accessibilityIdentifier("edit-\(record.id)")

                Button(action: onUpdate) {
                    Label("追加更新", systemImage: "plus.bubble")
                        .font(.footnote.weight(.medium))
                        .padding(.vertical, 6)
                }
                .buttonStyle(.borderless)
                .tint(MemoTheme.accent)
                .accessibilityLabel("追加更新到 \(record.id)")
                .accessibilityIdentifier("update-\(record.id)")

                Button(role: .destructive, action: onComplete) {
                    Label("标记完成", systemImage: "checkmark.circle")
                        .font(.footnote.weight(.medium))
                        .padding(.vertical, 6)
                }
                .buttonStyle(.borderless)
                .tint(.red)
                .accessibilityLabel("标记 \(record.id) 完成")
                .accessibilityIdentifier("complete-\(record.id)")

                Spacer(minLength: 0)
            }
            .padding(.top, 1)
        }
        .memoCard(padding: 14, radius: 14)
    }
}

struct CompletedCardView: View {
    let entry: CompletedEntry

    var body: some View {
        if !entry.parsed {
            Text(entry.raw.isEmpty ? "—" : entry.raw)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .memoCard(padding: 12, radius: 12)
        } else {
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(entry.id.isEmpty ? "—" : entry.id)
                        .font(.caption.monospaced().weight(.semibold))
                        .foregroundStyle(.secondary)
                    let displayTitle: String = {
                        if let recordTitle = entry.record?.title, !recordTitle.isEmpty { return recordTitle }
                        return entry.title
                    }()
                    if !displayTitle.isEmpty {
                        Text(displayTitle)
                            .font(.subheadline.weight(.medium))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 4)
                    Text(entry.status.isEmpty ? "已结束" : entry.status)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(entry.status == "完成" ? .green : .secondary)
                }
                if !entry.time.isEmpty || !entry.device.isEmpty {
                    let timeLabel = entry.time.isEmpty ? "" : "完成时间：\(entry.time)"
                    Text([timeLabel, entry.device].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("completedTime-\(entry.id)")
                }
            }
            .memoCard(padding: 12, radius: 12)
        }
    }
}

struct ChangeLogListView: View {
    let entries: [ChangeLogEntry]
    @State private var showAll = false

    private var newestFirst: [ChangeLogEntry] {
        Array(entries.reversed())
    }

    var body: some View {
        let ordered = newestFirst
        let visible = showAll ? ordered : Array(ordered.prefix(6))
        VStack(alignment: .leading, spacing: 0) {
            if ordered.isEmpty {
                Text("还没有变更日志。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                ForEach(Array(visible.enumerated()), id: \.element.id) { index, entry in
                    logRow(entry)
                    if index < visible.count - 1 {
                        Divider()
                            .padding(.vertical, 9)
                    }
                }
                if ordered.count > 6 {
                    Button {
                        withAnimation(.easeInOut(duration: 0.2)) { showAll.toggle() }
                    } label: {
                        Text(showAll ? "收起变更日志" : "显示全部 \(ordered.count) 条")
                            .font(.footnote.weight(.medium))
                            .frame(maxWidth: .infinity)
                            .padding(.top, 10)
                            .padding(.bottom, 2)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(MemoTheme.accent)
                }
            }
        }
        .memoCard(padding: 12, radius: 12)
    }

    @ViewBuilder
    private func logRow(_ entry: ChangeLogEntry) -> some View {
        if !entry.parsed {
            Text(entry.raw.isEmpty ? "—" : entry.raw)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(entry.time)
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                    if !entry.device.isEmpty {
                        Text("· \(entry.device)")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 4)
                    if !entry.action.isEmpty {
                        Text(entry.action)
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(MemoTheme.accent)
                    }
                }
                if !entry.summary.isEmpty {
                    Text(entry.summary)
                        .font(.footnote)
                        .foregroundStyle(.primary)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                if !entry.target.isEmpty, entry.target != "—" {
                    Text(entry.target)
                        .font(.caption2.monospaced())
                        .foregroundStyle(.tertiary)
                }
            }
        }
    }
}
