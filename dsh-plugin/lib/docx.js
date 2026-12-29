/**
 * Pure-JS reader for Word `.docx` files.
 *
 * A .docx is a ZIP archive whose `word/document.xml` is WordprocessingML. This
 * module reads the ZIP central directory, inflates `word/document.xml` with
 * Node's built-in `zlib` (no external packages or network) and converts the
 * XML into ordered blocks:
 *
 *   { type: 'heading', level, text }
 *   { type: 'paragraph', text }
 *   { type: 'list', text }
 *   { type: 'tableRow', cells, text }
 *
 * Headings come from Word styles / outline levels and from conservative text
 * heuristics (Markdown `#`, `一、…`, `第X章`, `1. …`). Lists come from word
 * numbering or bullet prefixes; tables are flattened row by row. The preview
 * is a read-only Markdown-like rendering of those blocks.
 */
import fs from 'node:fs'
import zlib from 'node:zlib'
import { MemoError } from './memo.js'

export const MAX_DOCX_BYTES = 32 * 1024 * 1024
export const MAX_DOCX_XML_BYTES = 64 * 1024 * 1024
export const MAX_DOCX_PREVIEW_CHARS = 256 * 1024

function invalidDocx(message, filePath) {
  return new MemoError('invalid_docx', message, 422, filePath ? { path: filePath } : {})
}

// ---------- ZIP ----------

function findEndOfCentralDirectory(buffer) {
  if (buffer.length < 22) return -1
  const minimum = Math.max(0, buffer.length - 22 - 0xffff)
  for (let index = buffer.length - 22; index >= minimum; index -= 1) {
    if (buffer.readUInt32LE(index) !== 0x06054b50) continue
    const commentLength = buffer.readUInt16LE(index + 20)
    if (index + 22 + commentLength === buffer.length) return index
  }
  return -1
}

function parseZip64Extra(extra, entry) {
  let offset = 0
  while (offset + 4 <= extra.length) {
    const headerId = extra.readUInt16LE(offset)
    const size = extra.readUInt16LE(offset + 2)
    const body = extra.subarray(offset + 4, Math.min(extra.length, offset + 4 + size))
    if (headerId === 0x0001) {
      let cursor = 0
      if (entry.uncompSize === 0xffffffff && cursor + 8 <= body.length) {
        entry.uncompSize = Number(body.readBigUInt64LE(cursor))
        cursor += 8
      }
      if (entry.compSize === 0xffffffff && cursor + 8 <= body.length) {
        entry.compSize = Number(body.readBigUInt64LE(cursor))
        cursor += 8
      }
      if (entry.localOffset === 0xffffffff && cursor + 8 <= body.length) {
        entry.localOffset = Number(body.readBigUInt64LE(cursor))
        cursor += 8
      }
    }
    offset += 4 + size
  }
}

function readZipEntries(buffer) {
  const eocd = findEndOfCentralDirectory(buffer)
  if (eocd < 0) throw invalidDocx('不是有效的 .docx（ZIP）文件。')
  let entryCount = buffer.readUInt16LE(eocd + 10)
  let centralSize = buffer.readUInt32LE(eocd + 12)
  let centralOffset = buffer.readUInt32LE(eocd + 16)
  if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    const locatorOffset = eocd - 20
    if (locatorOffset < 0 || buffer.readUInt32LE(locatorOffset) !== 0x07064b50) {
      throw invalidDocx('不支持或损坏的 ZIP64 .docx 文件。')
    }
    const zip64Offset = Number(buffer.readBigUInt64LE(locatorOffset + 8))
    if (
      zip64Offset < 0
      || zip64Offset + 56 > buffer.length
      || buffer.readUInt32LE(zip64Offset) !== 0x06064b50
    ) {
      throw invalidDocx('ZIP64 中央目录损坏。')
    }
    entryCount = Number(buffer.readBigUInt64LE(zip64Offset + 32))
    centralSize = Number(buffer.readBigUInt64LE(zip64Offset + 40))
    centralOffset = Number(buffer.readBigUInt64LE(zip64Offset + 48))
  }
  if (centralOffset < 0 || centralSize < 0 || centralOffset + centralSize > buffer.length) {
    throw invalidDocx('ZIP 中央目录损坏。')
  }

  const entries = new Map()
  let cursor = centralOffset
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw invalidDocx('ZIP 中央目录损坏。')
    }
    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const entry = {
      name: buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8'),
      flags,
      method,
      compSize: buffer.readUInt32LE(cursor + 20),
      uncompSize: buffer.readUInt32LE(cursor + 24),
      localOffset: buffer.readUInt32LE(cursor + 42),
    }
    const extraStart = cursor + 46 + nameLength
    if (extraStart + extraLength > buffer.length) throw invalidDocx('ZIP 中央目录损坏。')
    const extra = buffer.subarray(extraStart, extraStart + extraLength)
    if (entry.compSize === 0xffffffff || entry.uncompSize === 0xffffffff || entry.localOffset === 0xffffffff) {
      parseZip64Extra(extra, entry)
    }
    entries.set(entry.name.replace(/^\/+/, ''), entry)
    cursor = extraStart + extraLength + commentLength
  }
  return entries
}

function readZipEntry(buffer, entry) {
  if (entry.flags & 0x0001) throw invalidDocx('该 .docx 已加密，无法读取。')
  if (!Number.isFinite(entry.uncompSize) || entry.uncompSize < 0) throw invalidDocx('ZIP 条目大小无效。')
  if (entry.uncompSize > MAX_DOCX_XML_BYTES) {
    throw new MemoError(
      'file_too_large',
      `DOCX 内部 XML 超过 ${Math.round(MAX_DOCX_XML_BYTES / 1024 / 1024)} MiB 上限，未读取。`,
      422,
    )
  }
  const localOffset = entry.localOffset
  if (localOffset < 0 || localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
    throw invalidDocx('ZIP 本地文件头损坏。')
  }
  const nameLength = buffer.readUInt16LE(localOffset + 26)
  const extraLength = buffer.readUInt16LE(localOffset + 28)
  const dataStart = localOffset + 30 + nameLength + extraLength
  const dataEnd = dataStart + entry.compSize
  if (dataStart < 0 || dataEnd > buffer.length || entry.compSize < 0) throw invalidDocx('ZIP 文件数据被截断。')
  const compressed = buffer.subarray(dataStart, dataEnd)
  let result
  if (entry.method === 0) {
    result = Buffer.from(compressed)
  } else if (entry.method === 8) {
    try {
      result = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_DOCX_XML_BYTES })
    } catch (error) {
      if (error && (error.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|larger than/i.test(String(error.message)))) {
        throw new MemoError(
          'file_too_large',
          `DOCX 内部 XML 解压后超过 ${Math.round(MAX_DOCX_XML_BYTES / 1024 / 1024)} MiB 上限，未读取。`,
          422,
        )
      }
      throw invalidDocx('无法解压 DOCX 内容，文件可能已损坏。')
    }
  } else {
    throw invalidDocx(`不支持的 ZIP 压缩方式：${entry.method}。`)
  }
  if (result.length !== entry.uncompSize) throw invalidDocx('ZIP 条目解压后大小与记录不一致。')
  return result
}

// ---------- XML ----------

function decodeXmlEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (whole, entity) => {
    if (entity === 'amp') return '&'
    if (entity === 'lt') return '<'
    if (entity === 'gt') return '>'
    if (entity === 'quot') return '"'
    if (entity === 'apos') return "'"
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X'
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10)
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code)
        } catch {
          return whole
        }
      }
    }
    return whole
  })
}

function parseXml(xml) {
  const root = { name: '#root', attrs: {}, children: [] }
  const stack = [root]
  const pattern = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/\s*([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g
  let match
  while ((match = pattern.exec(xml)) !== null) {
    if (match[1] !== undefined) {
      stack[stack.length - 1].children.push(match[1])
      continue
    }
    if (match[2] !== undefined) {
      let index = stack.length - 1
      while (index > 0 && stack[index].name !== match[2]) index -= 1
      if (index > 0) stack.length = index
      continue
    }
    if (match[3] !== undefined) {
      const attributes = {}
      const attributePattern = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
      let attributeMatch
      while ((attributeMatch = attributePattern.exec(match[4] || '')) !== null) {
        attributes[attributeMatch[1]] = decodeXmlEntities(attributeMatch[2] !== undefined ? attributeMatch[2] : attributeMatch[3])
      }
      const node = { name: match[3], attrs: attributes, children: [] }
      stack[stack.length - 1].children.push(node)
      if (match[5] !== '/') stack.push(node)
      continue
    }
    if (match[6] !== undefined) {
      stack[stack.length - 1].children.push(decodeXmlEntities(match[6]))
    }
  }
  return root
}

function localName(node) {
  const name = node && node.name ? node.name : ''
  const colon = name.lastIndexOf(':')
  return colon >= 0 ? name.slice(colon + 1) : name
}

function attr(node, local) {
  if (!node || !node.attrs) return undefined
  for (const [key, value] of Object.entries(node.attrs)) {
    const colon = key.lastIndexOf(':')
    if ((colon >= 0 ? key.slice(colon + 1) : key) === local) return value
  }
  return undefined
}

function elementChildren(node) {
  return node.children.filter((child) => typeof child === 'object' && child !== null)
}

function findChild(node, local) {
  return elementChildren(node).find((child) => localName(child) === local) || null
}

function findFirstDescendant(node, local) {
  for (const child of elementChildren(node)) {
    if (localName(child) === local) return child
    const found = findFirstDescendant(child, local)
    if (found) return found
  }
  return null
}

// ---------- WordprocessingML extraction ----------

function textContent(node) {
  let result = ''
  for (const child of node.children) {
    if (typeof child === 'string') result += child
    else result += textContent(child)
  }
  return result
}

function collectParagraphParts(node, out) {
  for (const child of node.children) {
    if (typeof child === 'string') continue
    const name = localName(child)
    if (name === 't') {
      out.push(textContent(child))
      continue
    }
    if (name === 'tab') {
      out.push('\t')
      continue
    }
    if (name === 'br' || name === 'cr') {
      out.push('\n')
      continue
    }
    if (name === 'noBreakHyphen') {
      out.push('-')
      continue
    }
    if (name === 'softHyphen' || name === 'instrText' || name === 'delText' || name === 'del' || name === 'pPr' || name === 'rPr') {
      continue
    }
    collectParagraphParts(child, out)
  }
}

function cleanText(value) {
  return String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\u00a0/g, ' ')
}

function paragraphInfo(paragraph) {
  const props = findChild(paragraph, 'pPr')
  let style = ''
  let outlineLevel = 0
  let isList = false
  let isTitle = false
  if (props) {
    const styleNode = findChild(props, 'pStyle')
    if (styleNode) style = attr(styleNode, 'val') || ''
    isTitle = /^(?:title|标题|documenttitle)$/i.test(style.trim())
    const outline = findChild(props, 'outlineLvl')
    if (outline) {
      const value = Number(attr(outline, 'val'))
      if (Number.isInteger(value) && value >= 0 && value <= 8) outlineLevel = Math.min(value + 1, 6)
    }
    if (findChild(props, 'numPr')) isList = true
  }
  return { style, outlineLevel, isList, isTitle }
}

function explicitHeadingLevel(style, outlineLevel) {
  if (outlineLevel) return outlineLevel
  if (!style) return 0
  const value = style.trim()
  if (/^(?:title|标题|documenttitle)$/i.test(value)) return 1
  if (/^(?:subtitle|副标题)$/i.test(value)) return 2
  let match = /^(?:heading|标题)\s*([1-6])$/i.exec(value) || /^heading([1-6])$/i.exec(value)
  if (match) return Number(match[1])
  match = /^([1-6])$/.exec(value)
  if (match) return Number(match[1])
  return 0
}

function stripBulletPrefix(line) {
  const match = /^\s*[-*•·]\s+(.*)$/.exec(line)
  return match ? match[1].trim() : line.trim()
}

/**
 * Infer heading structure from a plain paragraph line. Returns
 * `{ level, text }` or `null`. `#` prefixes are stripped from the title.
 */
export function inferHeading(line) {
  const text = String(line).trim()
  if (text === '' || text.includes('\n')) return null
  let match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(text)
  if (match) return { level: match[1].length, text: match[2].trim() }
  if (text.length > 120 || /[。；;.!?！？]$/.test(text) || /^[-*•·]\s/.test(text)) return null
  if (/^[一二三四五六七八九十百零〇]+[、.．]\s*\S/.test(text)) return { level: 1, text }
  if (/^第[一二三四五六七八九十百零〇\d]+[章节编部分篇]\s*\S/.test(text)) return { level: 1, text }
  if (/^[（(][一二三四五六七八九十百零〇\d]+[）)]\s*\S/.test(text)) return { level: 2, text }
  match = /^(\d+(?:\.\d+){1,3})[、.．)]?\s+\S/.exec(text)
  if (match) return { level: Math.min(match[1].split('.').length, 6), text }
  if (/^\d{1,2}[、.．)]\s*\S/.test(text)) return { level: 1, text }
  if (/^\d{1,2}\s+\S/.test(text) && text.length <= 80) return { level: 1, text }
  return null
}

function paragraphToBlocks(paragraph) {
  const info = paragraphInfo(paragraph)
  const parts = []
  collectParagraphParts(paragraph, parts)
  const raw = cleanText(parts.join('')).replace(/\r\n?/g, '\n').replace(/\u000b/g, '\n')
  const lines = raw.split('\n').map((line) => line.replace(/[ \t]+$/g, '').trim()).filter((line) => line !== '')
  if (lines.length === 0) return []

  const explicit = explicitHeadingLevel(info.style, info.outlineLevel)
  const blocks = []
  if (info.isList) {
    for (const line of lines) {
      const text = stripBulletPrefix(line)
      if (text !== '') blocks.push({ type: 'list', text })
    }
    return blocks
  }
  if (explicit) {
    lines.forEach((line, index) => {
      if (index === 0) {
        const block = { type: 'heading', level: explicit, text: line }
        if (info.isTitle) block.isTitle = true
        blocks.push(block)
      }
      else blocks.push({ type: 'paragraph', text: line })
    })
    return blocks
  }
  for (const line of lines) {
    if (/^\s*[-*•·]\s+/.test(line)) {
      const text = stripBulletPrefix(line)
      if (text !== '') blocks.push({ type: 'list', text })
      continue
    }
    const inferred = inferHeading(line)
    if (inferred) blocks.push({ type: 'heading', level: inferred.level, text: inferred.text })
    else blocks.push({ type: 'paragraph', text: line })
  }
  return blocks
}

function paragraphPlainText(paragraph) {
  const parts = []
  collectParagraphParts(paragraph, parts)
  return cleanText(parts.join('')).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function collectRows(node, rows) {
  for (const child of elementChildren(node)) {
    const name = localName(child)
    if (name === 'tr') rows.push(child)
    else if (name === 'sdt' || name === 'sdtContent' || name === 'customXml' || name === 'tbl') collectRows(child, rows)
  }
}

function collectCellParagraphs(node, paragraphs) {
  for (const child of elementChildren(node)) {
    const name = localName(child)
    if (name === 'p') paragraphs.push(child)
    else if (name === 'tbl') continue
    else if (name === 'sdt' || name === 'sdtContent' || name === 'customXml') collectCellParagraphs(child, paragraphs)
  }
}

function tableToBlocks(table) {
  const rows = []
  collectRows(table, rows)
  const blocks = []
  for (const row of rows) {
    const cells = []
    for (const cell of elementChildren(row)) {
      if (localName(cell) !== 'tc') continue
      const paragraphs = []
      collectCellParagraphs(cell, paragraphs)
      const text = paragraphs.map(paragraphPlainText).filter(Boolean).join(' ').trim()
      cells.push(text)
    }
    if (cells.length === 0) continue
    if (cells.every((cell) => cell === '')) continue
    blocks.push({ type: 'tableRow', cells, text: cells.join(' ｜ ') })
  }
  return blocks
}

function collectBlocks(node, blocks) {
  for (const child of elementChildren(node)) {
    const name = localName(child)
    if (name === 'p') {
      blocks.push(...paragraphToBlocks(child))
      continue
    }
    if (name === 'tbl') {
      blocks.push(...tableToBlocks(child))
      continue
    }
    if (['sectPr', 'tblPr', 'tblGrid', 'trPr', 'tcPr', 'pPr', 'rPr', 'drawing', 'pict', 'object'].includes(name)) {
      continue
    }
    collectBlocks(child, blocks)
  }
}

/** Render extracted blocks as Markdown (also used for the read-only preview). */
export function docxBlocksToMarkdown(blocks) {
  const lines = []
  for (const block of blocks) {
    if (block.type === 'heading') {
      const level = Math.min(Math.max(block.level || 1, 1), 6)
      lines.push(`${'#'.repeat(level)} ${String(block.text).replace(/\s+/g, ' ').trim()}`)
    } else if (block.type === 'list') {
      lines.push(`- ${String(block.text).replace(/\s+/g, ' ').trim()}`)
    } else if (block.type === 'tableRow') {
      const cells = (block.cells || []).map((cell) => String(cell).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim())
      lines.push(`| ${cells.join(' | ')} |`)
    } else if (block.type === 'paragraph') {
      const text = cleanText(block.text).trim()
      if (text !== '') lines.push(text)
    }
  }
  return lines.join('\n\n')
}

function extractDocTitle(blocks) {
  const first = blocks[0]
  const titleBlock = blocks.find((block) => block.type === 'heading' && block.isTitle === true)
  if (titleBlock) return titleBlock.text
  if (first && first.type === 'heading' && first.level === 1) return first.text
  const heading = blocks.find((block) => block.type === 'heading')
  return heading ? heading.text : ''
}

function summarizeBlocks(blocks) {
  let headings = 0
  let paragraphs = 0
  let lists = 0
  let tableRows = 0
  for (const block of blocks) {
    if (block.type === 'heading') headings += 1
    else if (block.type === 'paragraph') paragraphs += 1
    else if (block.type === 'list') lists += 1
    else if (block.type === 'tableRow') tableRows += 1
  }
  return { headings, paragraphs, lists, tableRows }
}

/**
 * Extract structured blocks from a `.docx` buffer.
 * @returns {{blocks: Array, text: string, title: string, truncated: boolean, counts: object}}
 */
export function extractDocxBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer)
  if (buffer.length > MAX_DOCX_BYTES) {
    throw new MemoError(
      'file_too_large',
      `DOCX 文件超过 ${Math.round(MAX_DOCX_BYTES / 1024 / 1024)} MiB 上限，无法读取。`,
      422,
    )
  }
  const entries = readZipEntries(buffer)
  const documentEntry = entries.get('word/document.xml')
  if (documentEntry === undefined) {
    throw invalidDocx('找不到 word/document.xml；该文件可能已加密或不是 Word .docx 文档。')
  }
  let xmlBuffer
  try {
    xmlBuffer = readZipEntry(buffer, documentEntry)
  } catch (error) {
    if (error instanceof MemoError) throw error
    throw invalidDocx('读取 word/document.xml 失败。')
  }
  let xml = xmlBuffer.toString('utf8')
  if (xml.charCodeAt(0) === 0xfeff) xml = xml.slice(1)
  if (xml.trim() === '') throw invalidDocx('word/document.xml 为空，无法导入。')

  const root = parseXml(xml)
  const documentNode = findFirstDescendant(root, 'document')
  if (!documentNode) throw invalidDocx('word/document.xml 缺少 w:document 根节点。')
  const bodyNode = findFirstDescendant(documentNode, 'body')
  if (!bodyNode) throw invalidDocx('word/document.xml 缺少 w:body 节点。')

  const blocks = []
  collectBlocks(bodyNode, blocks)
  const counts = summarizeBlocks(blocks)
  const fullText = docxBlocksToMarkdown(blocks)
  let text = fullText
  let truncated = false
  if (fullText.length > MAX_DOCX_PREVIEW_CHARS) {
    text = fullText.slice(0, MAX_DOCX_PREVIEW_CHARS)
    truncated = true
  }
  return {
    blocks,
    text,
    title: extractDocTitle(blocks),
    truncated,
    counts,
    characterCount: fullText.length,
  }
}

/** Read and extract a `.docx` file from disk. */
export function extractDocx(filePath) {
  let stat
  try {
    stat = fs.statSync(filePath)
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new MemoError('missing_file', `找不到 DOCX 文件：${filePath}`, 404, { path: filePath })
    }
    throw new MemoError('read_failed', `读取 DOCX 文件失败：${error?.message ?? error}`, 500, { path: filePath })
  }
  if (!stat.isFile()) throw new MemoError('read_failed', `DOCX 路径不是文件：${filePath}`, 422, { path: filePath })
  if (stat.size > MAX_DOCX_BYTES) {
    throw new MemoError(
      'file_too_large',
      `DOCX 文件超过 ${Math.round(MAX_DOCX_BYTES / 1024 / 1024)} MiB 上限，无法读取。`,
      422,
      { path: filePath },
    )
  }
  let buffer
  try {
    buffer = fs.readFileSync(filePath)
  } catch (error) {
    throw new MemoError('read_failed', `读取 DOCX 文件失败：${error?.message ?? error}`, 500, { path: filePath })
  }
  try {
    const result = extractDocxBuffer(buffer)
    return {
      ...result,
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
    }
  } catch (error) {
    if (error instanceof MemoError) {
      error.details = { path: filePath, ...error.details }
      throw error
    }
    throw invalidDocx(`解析 DOCX 失败：${error?.message ?? error}`, filePath)
  }
}
