import SwiftUI
import QuickLook

/// Read-only preview for `.docx` and other non-memo files using the system
/// QuickLook controller. `.docx` files additionally offer "导入为新备忘录".
struct FilePreviewScreen: View {
    @ObservedObject var store: MemoStore
    let file: MemoDocumentInfo

    @State private var showNewDocument = false
    @State private var showImport = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                DocumentSelectorView(
                    store: store,
                    onNewDocument: { showNewDocument = true }
                )
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 8)

                if file.kind == .docx {
                    HStack(spacing: 8) {
                        Image(systemName: "eye")
                            .font(.caption)
                        Text("只读预览 · 原 .docx 不会被修改")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer(minLength: 4)
                        Button {
                            showImport = true
                        } label: {
                            Label("导入为新备忘录", systemImage: "square.and.arrow.down")
                                .font(.caption.weight(.semibold))
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                        .accessibilityIdentifier("importDocxButton")
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                } else {
                    HStack(spacing: 8) {
                        Image(systemName: "eye")
                            .font(.caption)
                        Text("只读预览 · 此类型暂不支持在 App 内编辑")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                }

                QuickLookPreview(url: URL(fileURLWithPath: file.path))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .background(MemoTheme.background.ignoresSafeArea())
            .navigationTitle(file.displayName)
            .navigationBarTitleDisplayMode(.inline)
            .sheet(isPresented: $showNewDocument) {
                NewDocumentSheetView(store: store)
            }
            .sheet(isPresented: $showImport) {
                DocxImportSheetView(store: store, source: file)
            }
        }
    }
}

struct QuickLookPreview: UIViewControllerRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator {
        Coordinator(url: url)
    }

    func makeUIViewController(context: Context) -> QLPreviewController {
        let controller = QLPreviewController()
        controller.dataSource = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: QLPreviewController, context: Context) {
        if context.coordinator.url != url {
            context.coordinator.url = url
            controller.reloadData()
        }
    }

    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        var url: URL

        init(url: URL) {
            self.url = url
        }

        func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
            1
        }

        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
            url as NSURL
        }
    }
}
