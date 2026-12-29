import SwiftUI
import UniformTypeIdentifiers

struct OnboardingView: View {
    @ObservedObject var store: MemoStore
    @State private var showPicker = false

    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                Spacer(minLength: 28)

                ZStack {
                    RoundedRectangle(cornerRadius: 30, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [MemoTheme.accent.opacity(0.24), MemoTheme.accent.opacity(0.08)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                        .frame(width: 108, height: 108)
                    Image(systemName: "note.text")
                        .font(.system(size: 46, weight: .semibold))
                        .foregroundStyle(MemoTheme.accent)
                }
                .accessibilityHidden(true)

                VStack(spacing: 8) {
                    Text("共享备忘录")
                        .font(.largeTitle.bold())
                    Text("直接从 iPhone 编辑 iCloud 里的共享备忘录")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }

                VStack(alignment: .leading, spacing: 16) {
                    stepRow(
                        number: "1",
                        title: "备忘录已经在 iCloud",
                        detail: "在「文件」App 的 iCloud Drive 里准备一个文件夹，放入一份符合 v3 结构的 .txt / .md 文档（例如 备忘录.txt）。"
                    )
                    stepRow(
                        number: "2",
                        title: "选择并授权这个文件夹",
                        detail: "点下方按钮，在「文件」里进入存放备忘录的文件夹，再点右上角「打开」。只需要授权一次。"
                    )
                    stepRow(
                        number: "3",
                        title: "之后直接编辑",
                        detail: "主屏图标打开就是当前文件；v3 备忘录支持记录、日志和提醒，普通文本可直接编辑，Word 文档可只读预览并导入。"
                    )
                }
                .memoCard(padding: 18, radius: 18)

                if let error = store.selectionError {
                    HStack(alignment: .top, spacing: 8) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .foregroundStyle(.red)
                        Text(error)
                            .font(.footnote)
                            .foregroundStyle(.primary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(Color.red.opacity(0.1))
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .stroke(Color.red.opacity(0.25), lineWidth: 1)
                    )
                }

                Button {
                    showPicker = true
                } label: {
                    Label("选择 iCloud 文件夹", systemImage: "folder.badge.plus")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 15)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.roundedRectangle(radius: 15))
                .controlSize(.large)

                Text("App 只读写你选择的文件夹中的文档，并只读扫描同目录的冲突副本。不建立数据库，也不会上传到其他位置。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 6)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 32)
        }
        .background(MemoTheme.background.ignoresSafeArea())
        .fileImporter(
            isPresented: $showPicker,
            allowedContentTypes: [.folder],
            allowsMultipleSelection: false
        ) { result in
            switch result {
            case .success(let urls):
                if let url = urls.first {
                    Task { @MainActor in
                        store.selectFolder(url)
                    }
                }
            case .failure(let error):
                Task { @MainActor in
                    store.selectionError = "没有完成文件夹选择：\(error.localizedDescription)"
                }
            }
        }
    }

    private func stepRow(number: String, title: String, detail: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text(number)
                .font(.subheadline.bold())
                .foregroundStyle(MemoTheme.accent)
                .frame(width: 26, height: 26)
                .background(Circle().fill(MemoTheme.accent.opacity(0.13)))
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                Text(detail)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
