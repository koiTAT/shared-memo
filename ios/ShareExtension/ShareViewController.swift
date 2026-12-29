import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController, UITextViewDelegate {
    private let titleLabel = UILabel()
    private let hintLabel = UILabel()
    private let textView = UITextView()
    private let cancelButton = UIButton(type: .system)
    private let addButton = UIButton(type: .system)

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemGroupedBackground
        configureViews()
        loadSharedText()
    }

    private func configureViews() {
        titleLabel.text = "添加到共享备忘录"
        titleLabel.font = .preferredFont(forTextStyle: .headline)
        titleLabel.textAlignment = .center

        hintLabel.text = "确认或修改内容后点「添加」；会打开共享备忘录并预填到新增记录编辑框，确认后保存。"
        hintLabel.font = .preferredFont(forTextStyle: .footnote)
        hintLabel.textColor = .secondaryLabel
        hintLabel.numberOfLines = 0

        textView.font = .preferredFont(forTextStyle: .body)
        textView.layer.cornerRadius = 12
        textView.layer.borderWidth = 1
        textView.layer.borderColor = UIColor.separator.cgColor
        textView.textContainerInset = UIEdgeInsets(top: 12, left: 8, bottom: 12, right: 8)
        textView.delegate = self
        textView.accessibilityIdentifier = "shareTextEditor"

        cancelButton.setTitle("取消", for: .normal)
        cancelButton.titleLabel?.font = .preferredFont(forTextStyle: .body)
        cancelButton.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)

        addButton.setTitle("添加到共享备忘录", for: .normal)
        addButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        addButton.backgroundColor = .systemGreen
        addButton.setTitleColor(.white, for: .normal)
        addButton.layer.cornerRadius = 12
        addButton.contentEdgeInsets = UIEdgeInsets(top: 12, left: 16, bottom: 12, right: 16)
        addButton.addTarget(self, action: #selector(addTapped), for: .touchUpInside)
        addButton.accessibilityIdentifier = "shareAddButton"

        let buttonRow = UIStackView(arrangedSubviews: [cancelButton, addButton])
        buttonRow.axis = .horizontal
        buttonRow.spacing = 12
        buttonRow.distribution = .fillEqually

        let stack = UIStackView(arrangedSubviews: [titleLabel, hintLabel, textView, buttonRow])
        stack.axis = .vertical
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -20),
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 24),
            textView.heightAnchor.constraint(greaterThanOrEqualToConstant: 220),
        ])
    }

    private func loadSharedText() {
        guard let items = extensionContext?.inputItems as? [NSExtensionItem] else { return }
        let group = DispatchGroup()
        var loaded: String?
        let lock = NSLock()

        func accept(_ value: String?) {
            guard let value, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
            lock.lock()
            if loaded == nil { loaded = value }
            lock.unlock()
        }

        for item in items {
            if let attributed = item.attributedContentText?.string { accept(attributed) }
            for attachment in item.attachments ?? [] {
                if attachment.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                    group.enter()
                    attachment.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { data, _ in
                        defer { group.leave() }
                        if let url = data as? URL { accept(url.absoluteString) }
                        else if let string = data as? String { accept(string) }
                    }
                } else if attachment.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    group.enter()
                    attachment.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { data, _ in
                        defer { group.leave() }
                        if let string = data as? String { accept(string) }
                        else if let attributed = data as? NSAttributedString { accept(attributed.string) }
                        else if let data = data as? Data, let string = String(data: data, encoding: .utf8) { accept(string) }
                    }
                }
            }
        }
        group.notify(queue: .main) { [weak self] in
            guard let self, self.textView.text.isEmpty, let loaded else { return }
            self.textView.text = loaded
        }
    }

    @objc private func cancelTapped() {
        extensionContext?.cancelRequest(withError: NSError(domain: "SharedMemoShare", code: NSUserCancelledError))
    }

    @objc private func addTapped() {
        let text = textView.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            let alert = UIAlertController(title: "内容为空", message: "请先输入要记下的内容。", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "好", style: .default))
            present(alert, animated: true)
            return
        }
        var components = URLComponents()
        components.scheme = "sharedmemo"
        components.host = "add"
        components.queryItems = [URLQueryItem(name: "text", value: text)]
        guard let url = components.url else { return }
        // Fallback if the containing app cannot be opened directly from a
        // share extension: the text is already on the pasteboard.
        UIPasteboard.general.string = text
        extensionContext?.open(url) { [weak self] success in
            DispatchQueue.main.async {
                guard let self else { return }
                if success {
                    self.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
                } else {
                    let alert = UIAlertController(
                        title: "内容已复制",
                        message: "系统没有允许从分享面板直接打开 App。请打开共享备忘录，点右上角「+」后粘贴内容。",
                        preferredStyle: .alert
                    )
                    alert.addAction(UIAlertAction(title: "好", style: .default))
                    self.present(alert, animated: true)
                }
            }
        }
    }
}
