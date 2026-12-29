import SwiftUI

struct FileSearchSheet: View {
    @ObservedObject var store: MemoStore
    let onSelect: (MemoDocumentInfo) -> Void
    var onNewDocument: (() -> Void)?

    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private var trimmedQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    private var filtered: [MemoDocumentInfo] {
        let q = trimmedQuery
        guard !q.isEmpty else { return store.documents }
        return store.documents.filter { doc in
            doc.name.lowercased().contains(q)
                || doc.displayName.lowercased().contains(q)
                || doc.title.lowercased().contains(q)
        }
    }

    private func subtitle(for doc: MemoDocumentInfo) -> String {
        var parts = [doc.kind.sectionTitle]
        if let size = doc.size {
            parts.append(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))
        }
        if let date = doc.modifiedAt {
            parts.append(MemoStore.stamp(date))
        }
        return parts.joined(separator: " · ")
    }

    private var quickFavorites: [MemoDocumentInfo] {
        store.favoriteDocuments.filter { doc in filtered.contains(where: { $0.name == doc.name }) }
    }

    private var quickRecent: [MemoDocumentInfo] {
        Array(store.recentDocuments.filter {
            $0.name != store.selectedDocumentName && !store.isFavorite($0.name)
        }.prefix(5))
    }

    @ViewBuilder
    private func fileRow(_ doc: MemoDocumentInfo, icon: String? = nil) -> some View {
        HStack(spacing: 6) {
            Button {
                onSelect(doc)
                dismiss()
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: icon ?? doc.kind.iconName)
                        .foregroundStyle(MemoTheme.accent)
                        .frame(width: 22)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(doc.displayName)
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        Text(subtitle(for: doc))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    if doc.name == store.selectedDocumentName {
                        Image(systemName: "checkmark")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(MemoTheme.accent)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("fileSearchRow-\(doc.name)")

            Button {
                store.toggleFavorite(doc.name)
            } label: {
                Image(systemName: store.isFavorite(doc.name) ? "star.fill" : "star")
                    .font(.subheadline)
                    .foregroundStyle(store.isFavorite(doc.name) ? Color.yellow : Color.secondary)
                    .frame(width: 34, height: 34)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityIdentifier("favoriteToggle-\(doc.name)")
            .accessibilityLabel(store.isFavorite(doc.name) ? "取消收藏 \(doc.displayName)" : "收藏 \(doc.displayName)")
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if filtered.isEmpty {
                    ContentUnavailableView(
                        "没有匹配的文件",
                        systemImage: "magnifyingglass",
                        description: Text("试试其他文件名或标题，或点「新建文档…」。")
                    )
                } else {
                    if trimmedQuery.isEmpty && !quickFavorites.isEmpty {
                        Section("收藏") {
                            ForEach(quickFavorites) { doc in
                                fileRow(doc, icon: "star.fill")
                            }
                        }
                    }
                    if trimmedQuery.isEmpty && !quickRecent.isEmpty {
                        Section("最近打开") {
                            ForEach(quickRecent) { doc in
                                fileRow(doc, icon: "clock")
                            }
                        }
                    }
                    let quickNames = Set(
                        (trimmedQuery.isEmpty ? quickFavorites.map(\.name) + quickRecent.map(\.name) : [])
                    )
                    ForEach(MemoFileKind.allCases, id: \.self) { kind in
                        let items = filtered.filter { $0.kind == kind && !quickNames.contains($0.name) }
                        if !items.isEmpty {
                            Section(kind.sectionTitle) {
                                ForEach(items) { doc in
                                    fileRow(doc)
                                }
                            }
                        }
                    }
                }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "搜索文件名或标题")
            .navigationTitle("搜索文件")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
                if let onNewDocument {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("新建文档…") {
                            dismiss()
                            onNewDocument()
                        }
                    }
                }
            }
        }
    }
}
