import Foundation
import zlib

/// Minimal pure-Swift `.docx` text extractor. A `.docx` is a ZIP archive; we
/// locate `word/document.xml`, inflate it, and read paragraph/table text with
/// `XMLParser`. No third-party library or network access is needed.
enum DocxTextExtractor {
    static func extractLines(from url: URL) throws -> [String] {
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch {
            throw MemoError.readFailed("无法读取 Word 文件：\(error.localizedDescription)")
        }
        guard data.count <= 64 * 1024 * 1024 else {
            throw MemoError.readFailed("Word 文件超过 64 MiB，未读取。")
        }
        let xml = try extractDocumentXML(from: data)
        let parser = DocxXMLTextParser()
        let xmlParser = XMLParser(data: xml)
        xmlParser.delegate = parser
        xmlParser.shouldProcessNamespaces = false
        guard xmlParser.parse() else {
            let reason = xmlParser.parserError?.localizedDescription ?? "XML 解析失败"
            throw MemoError.readFailed("无法解析 Word 文档内容：\(reason)")
        }
        return parser.lines
    }

    // MARK: - ZIP container

    private static func extractDocumentXML(from data: Data) throws -> Data {
        guard let eocd = findEOCD(in: data) else {
            throw MemoError.readFailed("Word 文件不是有效的 .docx（ZIP 结构缺失）。")
        }
        let totalEntries = Int(readUInt16(data, eocd + 10))
        let centralOffset = Int(readUInt32(data, eocd + 16))
        guard centralOffset >= 0, centralOffset < data.count else {
            throw MemoError.readFailed("Word 文件 ZIP 目录损坏。")
        }
        var offset = centralOffset
        for _ in 0..<totalEntries {
            guard offset + 46 <= data.count, readUInt32(data, offset) == 0x02014b50 else {
                throw MemoError.readFailed("Word 文件 ZIP 目录损坏。")
            }
            let method = readUInt16(data, offset + 10)
            let compressedSize = Int(readUInt32(data, offset + 20))
            let uncompressedSize = Int(readUInt32(data, offset + 24))
            let nameLength = Int(readUInt16(data, offset + 28))
            let extraLength = Int(readUInt16(data, offset + 30))
            let commentLength = Int(readUInt16(data, offset + 32))
            let localOffset = Int(readUInt32(data, offset + 42))
            let nameStart = offset + 46
            guard nameStart + nameLength <= data.count else {
                throw MemoError.readFailed("Word 文件 ZIP 目录损坏。")
            }
            let nameData = data.subdata(in: nameStart..<(nameStart + nameLength))
            let name = String(data: nameData, encoding: .utf8) ?? ""
            if name == "word/document.xml" {
                guard localOffset + 30 <= data.count, readUInt32(data, localOffset) == 0x04034b50 else {
                    throw MemoError.readFailed("Word 文件 ZIP 本地条目损坏。")
                }
                let localNameLength = Int(readUInt16(data, localOffset + 26))
                let localExtraLength = Int(readUInt16(data, localOffset + 28))
                let dataStart = localOffset + 30 + localNameLength + localExtraLength
                guard dataStart >= 0, dataStart + compressedSize <= data.count else {
                    throw MemoError.readFailed("Word 文件 ZIP 数据损坏。")
                }
                let compressed = data.subdata(in: dataStart..<(dataStart + compressedSize))
                switch method {
                case 0:
                    return compressed
                case 8:
                    return try inflateRaw(compressed, expectedSize: uncompressedSize)
                default:
                    throw MemoError.readFailed("Word 文件使用了不支持的压缩方式（\(method)）。")
                }
            }
            offset = nameStart + nameLength + extraLength + commentLength
        }
        throw MemoError.readFailed("Word 文件中没有 word/document.xml。")
    }

    private static func findEOCD(in data: Data) -> Int? {
        let count = data.count
        guard count >= 22 else { return nil }
        let minimum = max(0, count - 22 - 65_535)
        var index = count - 22
        while index >= minimum {
            if readUInt32(data, index) == 0x06054b50 {
                return index
            }
            index -= 1
        }
        return nil
    }

    private static func readUInt16(_ data: Data, _ offset: Int) -> UInt16 {
        guard offset >= 0, offset + 2 <= data.count else { return 0 }
        return data.withUnsafeBytes { raw in
            let value = raw.loadUnaligned(fromByteOffset: offset, as: UInt16.self)
            return UInt16(littleEndian: value)
        }
    }

    private static func readUInt32(_ data: Data, _ offset: Int) -> UInt32 {
        guard offset >= 0, offset + 4 <= data.count else { return 0 }
        return data.withUnsafeBytes { raw in
            let value = raw.loadUnaligned(fromByteOffset: offset, as: UInt32.self)
            return UInt32(littleEndian: value)
        }
    }

    private static func inflateRaw(_ data: Data, expectedSize: Int) throws -> Data {
        guard !data.isEmpty else { return Data() }
        var stream = z_stream()
        let initResult = inflateInit2_(
            &stream,
            -MAX_WBITS,
            ZLIB_VERSION,
            Int32(MemoryLayout<z_stream>.size)
        )
        guard initResult == Z_OK else {
            throw MemoError.readFailed("无法解压 Word 文件（zlib 初始化失败）。")
        }
        defer { inflateEnd(&stream) }

        var output = Data()
        output.reserveCapacity(max(1024, min(expectedSize, 16 * 1024 * 1024)))
        let chunkSize = 64 * 1024
        var buffer = [UInt8](repeating: 0, count: chunkSize)

        let status: Int32 = data.withUnsafeBytes { raw in
            guard let base = raw.bindMemory(to: Bytef.self).baseAddress else { return Z_DATA_ERROR }
            stream.next_in = UnsafeMutablePointer(mutating: base)
            stream.avail_in = uInt(data.count)
            var result: Int32 = Z_OK
            while true {
                let produced: Int = buffer.withUnsafeMutableBytes { outRaw in
                    guard let outBase = outRaw.bindMemory(to: Bytef.self).baseAddress else { return 0 }
                    stream.next_out = outBase
                    stream.avail_out = uInt(chunkSize)
                    result = inflate(&stream, Z_NO_FLUSH)
                    return chunkSize - Int(stream.avail_out)
                }
                if produced > 0 {
                    output.append(buffer, count: produced)
                }
                if result == Z_STREAM_END { break }
                if result != Z_OK && result != Z_BUF_ERROR { break }
                if produced == 0 && stream.avail_in == 0 { break }
                if output.count > 32 * 1024 * 1024 { break }
            }
            return result
        }
        guard status == Z_STREAM_END else {
            throw MemoError.readFailed("无法解压 Word 文件（压缩数据异常）。")
        }
        return output
    }
}

/// XMLParser delegate that collects paragraphs and table rows in document
/// order. Table rows are flattened to `cell1 ｜ cell2 ｜ …` lines.
private final class DocxXMLTextParser: NSObject, XMLParserDelegate {
    var lines: [String] = []

    private var stack: [String] = []
    private var paragraphText = ""
    private var paragraphStyle = ""
    private var currentParagraphIsTitle = false
    private var inParagraph = false
    private var inTable = false
    private var inCell = false
    private var currentCellParagraphs: [String] = []
    private var currentRowCells: [String] = []

    private func localName(_ name: String) -> String {
        name.split(separator: ":").last.map(String.init) ?? name
    }

    func parser(
        _ parser: XMLParser,
        didStartElement elementName: String,
        namespaceURI: String?,
        qualifiedName qName: String?,
        attributes attributeDict: [String: String] = [:]
    ) {
        let name = localName(elementName)
        stack.append(name)
        switch name {
        case "p":
            inParagraph = true
            paragraphText = ""
            paragraphStyle = ""
            currentParagraphIsTitle = false
        case "pStyle":
            let value = attributeDict["w:val"] ?? attributeDict["val"] ?? ""
            paragraphStyle = value
            if value.lowercased() == "title" || value.contains("标题") {
                currentParagraphIsTitle = true
            }
        case "t":
            break
        case "tab":
            if inParagraph { paragraphText += "\t" }
        case "br", "cr":
            if inParagraph { paragraphText += "\n" }
        case "tbl":
            inTable = true
        case "tr":
            currentRowCells = []
        case "tc":
            inCell = true
            currentCellParagraphs = []
        default:
            break
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        if inParagraph, stack.last == "t" || stack.contains("t") {
            paragraphText += string
        }
    }

    func parser(
        _ parser: XMLParser,
        didEndElement elementName: String,
        namespaceURI: String?,
        qualifiedName qName: String?
    ) {
        let name = localName(elementName)
        if name == "p", inParagraph {
            let text = paragraphText.trimmingCharacters(in: .whitespacesAndNewlines)
            if inCell {
                if !text.isEmpty { currentCellParagraphs.append(text) }
            } else if !text.isEmpty {
                lines.append(renderParagraph(text, style: paragraphStyle, isTitle: currentParagraphIsTitle))
            }
            inParagraph = false
        } else if name == "tc" {
            let cellText = currentCellParagraphs.joined(separator: " / ")
            currentRowCells.append(cellText)
            inCell = false
            currentCellParagraphs = []
        } else if name == "tr" {
            let row = currentRowCells.filter { !$0.isEmpty }.joined(separator: " ｜ ")
            if !row.isEmpty { lines.append(row) }
            currentRowCells = []
        } else if name == "tbl" {
            inTable = false
        }
        if !stack.isEmpty { stack.removeLast() }
    }

    private func renderParagraph(_ text: String, style: String, isTitle: Bool) -> String {
        if isTitle { return text }
        let level = headingLevel(for: style)
        if level > 0 {
            return String(repeating: "#", count: level) + " " + text
        }
        return text
    }

    private func headingLevel(for style: String) -> Int {
        let value = style.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return 0 }
        let lower = value.lowercased()
        if lower.contains("heading") || value.contains("标题") {
            let digits = value.compactMap { $0.wholeNumberValue }
            if let last = digits.last, (1...6).contains(last) { return last }
            return 1
        }
        if ["1", "2", "3", "4", "5", "6"].contains(value), let level = Int(value) {
            return level
        }
        return 0
    }
}
