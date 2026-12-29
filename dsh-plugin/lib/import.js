/**
 * Turn extracted DOCX blocks into either:
 *   - a new v3 shared memo (universal template + imported records + logs), or
 *   - a plain Markdown text document (`mode: 'markdown'`).
 *
 * Memo conversion rules:
 *   - "top-level" headings (the minimum explicit/inferred heading level in the
 *     document, e.g. Word Heading 1, `# …`, `一、…`, `第X章`, `1. …`) become
 *     record titles (`### R-… — title`);
 *   - all following content lines (paragraphs, list items, deeper headings,
 *     flattened table rows) become bullets under their record;
 *   - content before the first top-level heading becomes a separate `前言`
 *     record;
 *   - oversized sections are split into continuation records whose titles get
 *     `（续）`, `（续 2）`, … suffixes, with the same char/line limits below;
 *   - IDs use `R-日期-设备-序号`; section II's `共 N 条` is updated; the
 *     template's creation log stays first and one `导入` log row is appended
 *     per record.
 */
import {
  MemoError,
  allocateRecordId,
  analyzeDocument,
  deviceForPlatform,
  formatLocalStamp,
} from './memo.js'
import { docxBlocksToMarkdown } from './docx.js'
import { normalizeTitle, renderTemplate } from './template.js'

export const IMPORT_MODES = ['memo', 'markdown']
export const PREAMBLE_RECORD_TITLE = '前言'
export const IMPORT_LIMITS = {
  maxRecordLines: 60,
  maxRecordChars: 8000,
  maxBulletChars: 2000,
}

function cleanTitleText(value, fallback = '未命名章节') {
  let title = String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  title = title.replace(/^#+\s*/, '').trim()
  if (title === '') title = fallback
  const chars = Array.from(title)
  if (chars.length > 120) title = `${chars.slice(0, 119).join('')}…`
  return title
}

function continuationTitle(base, index) {
  if (index === 0) return base
  if (index === 1) return `${base}（续）`
  return `${base}（续 ${index}）`
}

function splitLines(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^[-*•·]\s+/, '').replace(/[ \t]+$/g, '').trim())
    .filter((line) => line !== '')
}

function blockLines(block) {
  if (block.type === 'tableRow') {
    const cells = Array.isArray(block.cells) ? block.cells : []
    const joined = cells
      .map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim())
      .join(' ｜ ')
      .trim()
    return joined === '' ? [] : [joined]
  }
  if (block.type === 'heading') return [cleanTitleText(block.text)]
  if (block.type === 'paragraph' || block.type === 'list') return splitLines(block.text)
  return []
}

function buildSections(blocks) {
  // A Word "Title" paragraph is the document title, not a record section.
  const usableBlocks = blocks.filter((block) => !(block.type === 'heading' && block.isTitle === true))
  const headingLevels = usableBlocks
    .filter((block) => block.type === 'heading' && Number.isInteger(block.level) && block.level > 0)
    .map((block) => block.level)
  const recordLevel = headingLevels.length > 0 ? Math.min(...headingLevels) : Infinity

  const sections = []
  const preamble = []
  let current = null
  for (const block of usableBlocks) {
    if (block.type === 'heading' && block.level === recordLevel) {
      if (current !== null) sections.push(current)
      current = { title: cleanTitleText(block.text), lines: [] }
      continue
    }
    const lines = blockLines(block)
    if (lines.length === 0) continue
    if (current === null) preamble.push(...lines)
    else current.lines.push(...lines)
  }
  if (current !== null) sections.push(current)
  if (preamble.length > 0) sections.unshift({ title: PREAMBLE_RECORD_TITLE, lines: preamble })
  return sections
}

function splitLongLine(line, maxChars) {
  if (line.length <= maxChars) return [line]
  const chunks = []
  let current = ''
  for (const char of Array.from(line)) {
    if (current !== '' && current.length + char.length > maxChars) {
      chunks.push(current.trim())
      current = ''
    }
    current += char
  }
  if (current.trim() !== '') chunks.push(current.trim())
  return chunks.filter((chunk) => chunk !== '')
}

function chunkSections(sections) {
  const chunks = []
  for (const section of sections) {
    const lines = []
    for (const raw of section.lines) {
      for (const piece of splitLongLine(raw, IMPORT_LIMITS.maxBulletChars)) {
        if (piece !== '') lines.push(piece)
      }
    }
    if (lines.length === 0) {
      // A heading with no following content still becomes one (bullet-less) record.
      chunks.push({ title: section.title, lines: [] })
      continue
    }
    let index = 0
    let currentLines = []
    let currentChars = 0
    const flush = () => {
      if (currentLines.length === 0) return
      chunks.push({ title: continuationTitle(section.title, index), lines: currentLines })
      index += 1
      currentLines = []
      currentChars = 0
    }
    for (const line of lines) {
      if (
        currentLines.length > 0
        && (currentLines.length >= IMPORT_LIMITS.maxRecordLines
          || currentChars + line.length > IMPORT_LIMITS.maxRecordChars)
      ) {
        flush()
      }
      currentLines.push(line)
      currentChars += line.length
    }
    flush()
  }
  return chunks
}

function sanitizeLogField(value) {
  return String(value ?? '')
    .replace(/｜/g, ' / ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Build the full v3 memo text for a DOCX import.
 * @param {{title: string, now: Date, platform?: string, blocks: Array, sourceName: string}} options
 */
export function buildImportedMemoText(options) {
  const title = normalizeTitle(options.title, '导入文档')
  const now = options.now instanceof Date ? options.now : new Date()
  const platform = options.platform ?? process.platform
  const blocks = Array.isArray(options.blocks) ? options.blocks : []
  const sourceName = sanitizeLogField(options.sourceName)
  const device = deviceForPlatform(platform)
  const stamp = formatLocalStamp(now)

  const chunks = chunkSections(buildSections(blocks))
  let text = renderTemplate({ title, now, platform })

  if (chunks.length === 0) {
    return { text, title, recordCount: 0, recordTitles: [] }
  }

  const knownIds = new Set()
  const records = chunks.map((chunk) => {
    const id = allocateRecordId(knownIds, now, device.id)
    knownIds.add(id)
    return { id, title: chunk.title, lines: chunk.lines }
  })

  const recordBlocks = records.map((record) => {
    const heading = `### ${record.id} — ${record.title}`
    if (record.lines.length === 0) return heading
    return `${heading}\n${record.lines.map((line) => `- ${line}`).join('\n')}`
  }).join('\n\n')

  const recordSectionPattern = /(## 二、当前备忘记录（共 )0( 条）\n\n)（暂无）\n/
  if (!recordSectionPattern.test(text)) {
    throw new MemoError('import_failed', '通用 v3 模板缺少「当前备忘记录」占位区，无法导入。', 500)
  }
  text = text.replace(
    recordSectionPattern,
    (_whole, before, after) => `${before}${records.length}${after}${recordBlocks}\n`,
  )

  const logs = records.map((record) => {
    const summary = sanitizeLogField(
      `从 ${sourceName} 导入「${record.title}」：${record.lines.length} 条要点`,
    )
    return `- ${stamp}｜${device.label}｜导入｜${record.id}｜${summary}`
  })
  text += `${logs.join('\n')}\n`

  const analysis = analyzeDocument(text)
  if (analysis.counts.current !== records.length || analysis.changeLog.length !== records.length + 1) {
    throw new MemoError('import_failed', '导入后结构校验失败：记录数或变更日志数与预期不一致。', 500)
  }
  return {
    text,
    title,
    recordCount: records.length,
    recordTitles: records.map((record) => record.title),
  }
}

/**
 * Build a plain Markdown document for `mode: 'markdown'` imports. If the DOCX
 * content itself does not start with a level-1 heading, `# {title}` is added
 * at the top.
 */
export function buildImportedMarkdownText(options) {
  const title = normalizeTitle(options.title, '导入文档')
  const blocks = Array.isArray(options.blocks) ? options.blocks : []
  let body = docxBlocksToMarkdown(blocks).trimEnd()
  const first = blocks[0]
  const startsWithH1 = first !== undefined && first.type === 'heading' && first.level === 1
  if (body === '') return { text: `# ${title}\n`, title }
  if (!startsWithH1) body = `# ${title}\n\n${body}`
  return { text: `${body}\n`, title }
}

/** Default import document title from extracted blocks or a filename stem. */
export function defaultImportTitle(blocks, fallback) {
  if (Array.isArray(blocks)) {
    const titleBlock = blocks.find((block) => block.type === 'heading' && block.isTitle === true)
    if (titleBlock) return cleanTitleText(titleBlock.text)
    const first = blocks[0]
    if (first && first.type === 'heading' && first.level === 1 && String(first.text || '').trim() !== '') {
      return cleanTitleText(first.text)
    }
    const heading = blocks.find((block) => block.type === 'heading' && String(block.text || '').trim() !== '')
    if (heading) return cleanTitleText(heading.text)
  }
  return fallback
}
