import SwiftUI

/// Shared file/document selector used by the memo home, plain-text editor and
/// file preview screens. Lists every file in the current folder, grouped by
/// kind; valid v3 memos remain first.
struct DocumentSelectorView: View {
    @ObservedObject var store: MemoStore
    var onSelect: ((MemoDocumentInfo) -> Void)?
    var onNewDocument: (() -> Void)?
    @State private var showFileSearch = false

    private var currentKind: MemoFileKind {
        store.selectedFile?.kind ?? .memo
    }

    private var quickFavorites: [MemoDocumentInfo] {
        store.favoriteDocuments
    }

    private var quickRecent: [MemoDocumentInfo] {
        Array(store.recentDocuments.filter { $0.name != store.selectedDocumentName }.prefix(5))
    }

    private var quickNames: Set<String> {
        Set(quickFavorites.map(\.name) + quickRecent.map(\.name))
    }

    var body: some View {
        Menu {
            Button {
                showFileSearch = true
            } label: {
                Label("搜索文件…", systemImage: "magnifyingglass")
            }
            Button {
                onNewDocument?()
            } label: {
                Label("新建文档…", systemImage: "plus.square.on.square")
            }
            Divider()
            if let current = store.selectedDocument {
                Button {
                    store.toggleFavorite(current.name)
                } label: {
                    Label(
                        store.isFavorite(current.name) ? "取消收藏当前文件" : "收藏当前文件",
                        systemImage: store.isFavorite(current.name) ? "star.slash" : "star"
                    )
                }
                Divider()
            }
            if !quickFavorites.isEmpty {
                Section("收藏") {
                    ForEach(quickFavorites) { doc in
                        Button {
                            choose(doc)
                        } label: {
                            Label(
                                doc.displayName,
                                systemImage: doc.name == store.selectedDocumentName ? "checkmark" : "star.fill"
                            )
                        }
                    }
                }
            }
            if !quickRecent.isEmpty {
                Section("最近打开") {
                    ForEach(quickRecent) { doc in
                        Button {
                            choose(doc)
                        } label: {
                            Label(doc.displayName, systemImage: "clock")
                        }
                    }
                }
            }
            ForEach(MemoFileKind.allCases, id: \.self) { kind in
                let items = store.documents.filter { $0.kind == kind && !quickNames.contains($0.name) }
                if !items.isEmpty {
                    Section(kind.sectionTitle) {
                        ForEach(items) { doc in
                            Button {
                                choose(doc)
                            } label: {
                                Label(
                                    doc.displayName,
                                    systemImage: doc.name == store.selectedDocumentName ? "checkmark" : kind.iconName
                                )
                            }
                        }
                    }
                }
            }
        } label: {
            HStack(spacing: 8) {
                Image(systemName: currentKind.iconName)
                    .font(.footnote)
                    .foregroundStyle(MemoTheme.accent)
                Text(store.selectedDocumentDisplayName)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                if let name = store.selectedDocumentName, store.isFavorite(name) {
                    Image(systemName: "star.fill")
                        .font(.caption2)
                        .foregroundStyle(.yellow)
                }
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer(minLength: 4)
                Text("切换文件")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(MemoTheme.card)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(MemoTheme.hairline, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel("切换文件，当前 \(store.selectedDocumentDisplayName)")
        .accessibilityIdentifier("documentPicker")
        .sheet(isPresented: $showFileSearch) {
            FileSearchSheet(
                store: store,
                onSelect: { doc in
                    choose(doc)
                },
                onNewDocument: onNewDocument
            )
        }
    }

    private func choose(_ doc: MemoDocumentInfo) {
        if let onSelect {
            onSelect(doc)
        } else {
            guard doc.name != store.selectedDocumentName else { return }
            store.notice = nil
            store.selectDocument(name: doc.name)
        }
    }
}
