import Foundation

struct DocxExtractedContent: Equatable {
    let title: String
    let sections: [ImportedSection]
    let plainText: String

    var previewLines: [String] {
        plainText.components(separatedBy: "\n").filter { !$0.isEmpty }
    }
}

/// Extracts readable text from a Word `.docx` using Foundation's built-in
/// Office Open XML importer. Complex Word formatting and table layouts are
/// flattened to plain lines; the original `.docx` is never modified.
enum DocxImporter {
    static func extract(from url: URL) throws -> DocxExtractedContent {
        let lines = try DocxTextExtractor.extractLines(from: url)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        guard let first = lines.first else {
            throw MemoError.invalidInput("Word 文档里没有可导入的文字。")
        }
        let title = String(first.prefix(200))
        let bodyLines = Array(lines.dropFirst())
        guard !bodyLines.isEmpty else {
            throw MemoError.invalidInput("Word 文档里没有可导入的正文。")
        }

        var preamble: [String] = []
        var sections: [ImportedSection] = []
        var currentTitle: String?
        var currentLines: [String] = []

        func flush() {
            if let heading = currentTitle, !currentLines.isEmpty {
                sections.append(ImportedSection(title: heading, lines: currentLines))
            }
            currentLines = []
        }

        for line in bodyLines {
            if isTopLevelHeading(line) {
                flush()
                currentTitle = cleanHeading(line)
            } else if currentTitle == nil {
                preamble.append(line)
            } else {
                currentLines.append(line)
            }
        }
        flush()

        if !preamble.isEmpty {
            sections.insert(ImportedSection(title: "概述", lines: preamble), at: 0)
        }
        if sections.isEmpty {
            sections = [ImportedSection(title: "正文", lines: bodyLines)]
        }

        return DocxExtractedContent(
            title: title,
            sections: sections,
            plainText: lines.joined(separator: "\n")
        )
    }

    static func markdownBody(for content: DocxExtractedContent) -> String {
        var lines = content.plainText.components(separatedBy: "\n")
        if let first = lines.first,
           first.trimmingCharacters(in: .whitespacesAndNewlines) == content.title {
            lines.removeFirst()
        }
        return lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func isTopLevelHeading(_ line: String) -> Bool {
        // A table's first cell may literally be "#"; table rows are joined
        // with full-width bars and must not be mistaken for Markdown headings.
        if line.contains("｜") { return false }
        if line.range(of: #"^#{1,6}\s+\S"#, options: .regularExpression) != nil { return true }
        if line.range(of: #"^[一二三四五六七八九十百]+、"#, options: .regularExpression) != nil { return true }
        if line.range(of: #"^第[一二三四五六七八九十百]+[章节部分]"#, options: .regularExpression) != nil { return true }
        return false
    }

    private static func cleanHeading(_ line: String) -> String {
        var text = line
            .replacingOccurrences(of: #"^#{1,6}\s+"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { text = "导入内容" }
        return String(text.prefix(100))
    }
}
