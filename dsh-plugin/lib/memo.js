/**
 * Pure parsing and planning for the v3 shared memo document.
 *
 * The document is the only store. Mutations never re-serialize existing text:
 * they insert new lines into the freshly read text, leaving every old record,
 * completion row, log row and heading untouched. The only pre-existing line
 * that may be replaced is the empty-state marker "（暂无）" under the completion
 * section, when the first completion is added.
 */

const RECORDS_HEADING = /当前备忘记录/
const COMPLETED_HEADING = /已完成/
const CHANGE_LOG_HEADING = /变更日志/
const AI_HEADING = /用户对\s*AI\s*说的话/i
const EMPTY_MARKER = /^[（(]\s*暂无\s*[）)]$/
const RECORDS_COUNT = /([（(]\s*共\s*)(\d+)(\s*条\s*[）)])/
const MAX_TEXT_LENGTH = 20_000
const MAX_RECORD_TITLE_LENGTH = 120
const UPDATE_START = /^[-*]\s*更新[（(](\d{4}-\d{2}-\d{2})[）)]\s*[：:]\s*(.*)$/
const UPDATE_TEXT_START = /^更新[（(]\d{4}-\d{2}-\d{2}[）)]\s*[：:]/
const REMINDER_LINE = /^提醒\s*[：:]/

export class MemoError extends Error {
  constructor(code, message, status = 400, details = {}) {
    super(message)
    this.name = 'MemoError'
    this.code = code
    this.status = status
    this.details = details
  }
}

const pad2 = (value) => String(value).padStart(2, '0')

/** Local calendar date, e.g. 2026-12-21. */
export function formatLocalDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** Local date compacted for a record id, e.g. 20261221. */
export function formatIdDate(date) {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`
}

/** Local minute stamp used by completion rows and the change log. */
export function formatLocalStamp(date) {
  return `${formatLocalDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** The stable device token and human label used by ids and log rows. */
export function deviceForPlatform(platform = process.platform) {
  if (platform === 'darwin') return { id: 'MAC', label: 'Mac DSH' }
  if (platform === 'win32') return { id: 'PC', label: 'Windows DSH' }
  return { id: 'PC', label: 'Linux DSH' }
}

function splitLines(raw) {
  let bom = ''
  let body = raw
  if (body.charCodeAt(0) === 0xFEFF) {
    bom = '\uFEFF'
    body = body.slice(1)
  }
  let eol = '\n'
  if (body.includes('\r\n')) eol = '\r\n'
  else if (body.includes('\r')) eol = '\r'
  const trailingNewline = body.endsWith('\r\n') || body.endsWith('\n') || body.endsWith('\r')
  const lines = body.split(/\r\n|\n|\r/)
  if (trailingNewline) lines.pop()
  return { bom, eol, lines, trailingNewline }
}

function joinLines({ bom, eol, lines, trailingNewline }) {
  return bom + lines.join(eol) + (trailingNewline ? eol : '')
}

function findSections(lines) {
  const headings = []
  for (let index = 0; index < lines.length; index += 1) {
    if (/^##(?!#)\s*/.test(lines[index])) {
      headings.push({ index, text: lines[index].replace(/^##\s*/, '').trim() })
    }
  }
  const definitions = [
    ['records', RECORDS_HEADING, '二、当前备忘记录'],
    ['completed', COMPLETED_HEADING, '四、已完成／已删除'],
    ['changeLog', CHANGE_LOG_HEADING, '五、变更日志'],
  ]
  const sections = {}
  const missing = []
  for (const [key, pattern, name] of definitions) {
    const heading = headings.find((item) => pattern.test(item.text))
    if (heading === undefined) {
      missing.push(name)
      continue
    }
    const following = headings.find((item) => item.index > heading.index)
    sections[key] = {
      key,
      headingIndex: heading.index,
      contentStart: heading.index + 1,
      end: following === undefined ? lines.length : following.index,
    }
  }
  // Section III is optional: legacy documents may omit it or keep the
  // placeholder. It is parsed independently of the required v3 sections.
  const aiHeading = headings.find((item) => AI_HEADING.test(item.text))
  if (aiHeading !== undefined) {
    const following = headings.find((item) => item.index > aiHeading.index)
    sections.ai = {
      key: 'ai',
      headingIndex: aiHeading.index,
      contentStart: aiHeading.index + 1,
      end: following === undefined ? lines.length : following.index,
    }
  }
  if (missing.length > 0) {
    throw new MemoError(
      'incompatible',
      `主文档结构不是当前支持的 v3 共享版格式，缺少章节：${missing.join('、')}。未写入任何内容。`,
      422,
    )
  }
  return { sections, headings }
}

function parseRecordItems(rawLines) {
  return rawLines.map((raw) => {
    const trimmed = raw.trim()
    const update = /^[-*]\s*更新[（(](\d{4}-\d{2}-\d{2})[）)]\s*[：:]\s*(.*)$/.exec(trimmed)
    if (update !== null) return { kind: 'update', date: update[1], text: update[2] }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(raw)
    return { kind: 'item', text: bullet === null ? trimmed : bullet[1] }
  })
}

function parseRecords(lines, section) {
  const records = []
  let current = null
  const flush = (endIndex) => {
    if (current === null) return
    current.endIndex = endIndex
    current.plainText = current.items.map((item) => item.text).join(' / ')
    records.push(current)
    current = null
  }
  for (let index = section.contentStart; index < section.end; index += 1) {
    const line = lines[index]
    const heading = /^###\s+(.+?)\s*$/.exec(line)
    if (heading !== null) {
      flush(index)
      const headingText = heading[1]
      const idMatch = /^(R[^\s—–:：]+)/.exec(headingText) ?? /^([^\s—–:：]+)/.exec(headingText)
      const id = idMatch === null ? headingText : idMatch[1]
      let title = headingText.slice(id.length).trim().replace(/^(?:—|–|-|：|:|·)\s*/, '').trim()
      current = {
        id,
        title,
        headingLine: line,
        headingIndex: index,
        endIndex: section.end,
        rawLines: [],
        items: [],
        plainText: '',
      }
    } else if (current !== null) {
      if (line.trim() !== '') current.rawLines.push(line)
    }
  }
  flush(section.end)
  for (const record of records) {
    record.items = parseRecordItems(record.rawLines)
  }
  return records
}

/**
 * Split one record block into editable body items, existing updates and
 * preserved reminder lines. Existing updates keep their date and any
 * continuation lines (`  - ...`) that belong to the update; reminders are
 * never included in the editable body.
 */
function parseRecordDetails(record) {
  const bodyItems = []
  const updates = []
  const reminders = []
  let currentUpdate = null
  for (const rawLine of record.rawLines) {
    const trimmed = rawLine.trim()
    if (currentUpdate !== null && /^\s+[-*]\s+/.test(rawLine)) {
      const continuation = /^\s+[-*]\s+(.*)$/.exec(rawLine)
      const text = (continuation === null ? trimmed : continuation[1]).trim()
      currentUpdate.text = currentUpdate.text === '' ? text : `${currentUpdate.text}\n${text}`
      currentUpdate.rawLines.push(rawLine)
      continue
    }
    currentUpdate = null
    const update = UPDATE_START.exec(trimmed)
    if (update !== null) {
      currentUpdate = { date: update[1], text: update[2].trim(), rawLines: [rawLine] }
      updates.push(currentUpdate)
      continue
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(rawLine)
    const text = (bullet === null ? trimmed : bullet[1]).trim()
    if (REMINDER_LINE.test(text)) reminders.push({ text, raw: rawLine })
    else bodyItems.push({ text, raw: rawLine })
  }
  return { bodyItems, updates, reminders }
}

function parseCompleted(lines, section) {
  const entries = []
  for (let index = section.contentStart; index < section.end; index += 1) {
    const trimmed = lines[index].trim()
    if (trimmed === '' || EMPTY_MARKER.test(trimmed)) continue
    const content = trimmed.replace(/^[-*]\s+/, '')
    const parts = content.split(/[｜|]/).map((part) => part.trim())
    if (parts.length >= 2) {
      // Legacy rows are `id｜status｜time｜device` (no title). New rows append
      // the record title as a fifth column: `id｜status｜time｜device｜title`.
      const title = parts.length >= 5 ? parts.slice(4).join('｜').trim() : ''
      entries.push({
        id: parts[0],
        status: parts[1],
        time: parts[2] ?? '',
        device: parts[3] ?? '',
        title,
        raw: trimmed,
        parsed: true,
      })
    } else {
      entries.push({ id: parts[0] ?? '', status: '', time: '', device: '', title: '', raw: trimmed, parsed: false })
    }
  }
  return entries
}

function parseAiStatements(lines, section) {
  if (section === undefined) return []
  const entries = []
  for (let index = section.contentStart; index < section.end; index += 1) {
    const rawLine = lines[index].trim()
    if (rawLine === '' || EMPTY_MARKER.test(rawLine)) continue
    const bullet = /^[-*•·]\s+(.*)$/.exec(rawLine)
    const text = (bullet === null ? rawLine : bullet[1]).trim()
    if (text === '' || EMPTY_MARKER.test(text)) continue
    entries.push({ text, raw: rawLine })
  }
  return entries
}

function parseChangeLog(lines, section) {
  const entries = []
  for (let index = section.contentStart; index < section.end; index += 1) {
    const trimmed = lines[index].trim()
    if (trimmed === '') continue
    const content = trimmed.replace(/^[-*]\s+/, '')
    let parts = content.split('｜').map((part) => part.trim())
    if (parts.length < 5) parts = content.split('|').map((part) => part.trim())
    if (parts.length >= 5) {
      entries.push({
        time: parts[0],
        device: parts[1],
        action: parts[2],
        target: parts[3],
        summary: parts.slice(4).join('｜'),
        raw: trimmed,
        parsed: true,
      })
    } else {
      entries.push({ time: '', device: '', action: '', target: '', summary: trimmed, raw: trimmed, parsed: false })
    }
  }
  return entries
}

function dedupeById(entries) {
  const byId = new Map()
  for (const entry of entries) {
    if (entry.parsed && entry.id !== '') {
      const previous = byId.get(entry.id)
      // The latest row wins (time/device/status). If that latest row came
      // from a legacy client that omits the title column, keep the title from
      // the earlier row for the same id instead of losing it.
      if (previous !== undefined && previous.title && !entry.title) {
        byId.set(entry.id, { ...entry, title: previous.title })
      } else {
        byId.set(entry.id, entry)
      }
    } else if (!entry.parsed) byId.set(Symbol('unparsed'), entry)
  }
  return [...byId.values()]
}

/**
 * Parse the live document (including line indices used by planners).
 * Throws MemoError('incompatible') when a v3 section is absent.
 */
export function analyzeDocument(raw) {
  const parsed = splitLines(raw)
  const { sections } = findSections(parsed.lines)
  const titleMatch = parsed.lines.map((line) => /^#\s+(.+?)\s*$/.exec(line)).find(Boolean)
  const records = parseRecords(parsed.lines, sections.records)
  const rawCompleted = parseCompleted(parsed.lines, sections.completed)
  const completed = dedupeById(rawCompleted)
  const changeLog = parseChangeLog(parsed.lines, sections.changeLog)
  const aiStatementEntries = parseAiStatements(parsed.lines, sections.ai)
  const terminalIds = new Set(completed.filter((entry) => entry.parsed).map((entry) => entry.id))
  const activeRecords = records.filter((record) => !terminalIds.has(record.id))
  const completedEntries = completed.map((entry) => ({
    ...entry,
    record: entry.parsed ? records.find((record) => record.id === entry.id) ?? null : null,
  }))
  return {
    title: titleMatch === null ? '' : titleMatch[1],
    records,
    activeRecords,
    completed,
    completedEntries,
    changeLog,
    aiStatements: aiStatementEntries.map((entry) => entry.text),
    aiStatementEntries,
    terminalIds,
    counts: {
      current: activeRecords.length,
      completed: completedEntries.length,
      changeLog: changeLog.length,
      records: records.length,
    },
    _parsed: parsed,
    _sections: sections,
  }
}

/** The JSON-safe part of an analysis, as sent to the page. */
export function publicDocument(analysis) {
  const publicRecord = (record) => {
    const details = parseRecordDetails(record)
    return {
      id: record.id,
      title: record.title,
      items: record.items,
      plainText: record.plainText,
      bodyItems: details.bodyItems.map((item) => item.text),
      updates: details.updates.map((update) => ({ date: update.date, text: update.text })),
      reminders: details.reminders.map((reminder) => reminder.text),
    }
  }
  return {
    title: analysis.title,
    records: analysis.records.map(publicRecord),
    activeRecords: analysis.activeRecords.map(publicRecord),
    completedEntries: analysis.completedEntries.map((entry) => ({
      id: entry.id,
      status: entry.status,
      time: entry.time,
      device: entry.device,
      title: typeof entry.title === 'string' ? entry.title : '',
      raw: entry.raw,
      parsed: entry.parsed,
      record: entry.record === null ? null : publicRecord(entry.record),
    })),
    changeLog: analysis.changeLog,
    aiStatements: [...analysis.aiStatements],
    aiStatementEntries: analysis.aiStatementEntries.map((entry) => ({ text: entry.text, raw: entry.raw })),
    counts: analysis.counts,
  }
}

/** All record ids visible in structured positions (not rule examples). */
function collectKnownIds(analysis, knownIds) {
  for (const record of analysis.records) knownIds.add(record.id)
  for (const entry of analysis.completed) if (entry.parsed && entry.id !== '') knownIds.add(entry.id)
  for (const entry of analysis.changeLog) {
    if (entry.parsed && entry.target !== '' && entry.target !== '—') knownIds.add(entry.target)
  }
}

/**
 * The next free id for this device and local calendar day.
 * Rule examples and prose mentions do not reserve a serial; structured
 * records, completion rows, log targets and pending conflict copies do.
 */
export function allocateRecordId(knownIds, now, deviceId) {
  const date = formatIdDate(now)
  let highest = 0
  for (const id of knownIds) {
    const match = new RegExp(`^R-${date}-${deviceId}-(\\d+)$`).exec(id)
    if (match !== null) highest = Math.max(highest, Number(match[1]))
  }
  return `R-${date}-${deviceId}-${String(highest + 1).padStart(2, '0')}`
}

function normalizeContentLines(value) {
  if (typeof value !== 'string') {
    throw new MemoError('text_required', '请输入内容。', 400)
  }
  if (value.includes('\u0000')) {
    throw new MemoError('invalid_request', '内容包含无法保存的空字符。', 400)
  }
  if (value.length > MAX_TEXT_LENGTH) {
    throw new MemoError('text_too_long', `内容超过 ${MAX_TEXT_LENGTH} 字上限，请缩短后重试。`, 400)
  }
  const lines = value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  if (lines.length === 0) {
    throw new MemoError('text_required', '请输入非空内容。', 400)
  }
  if (lines.length > 200) {
    throw new MemoError('text_too_long', '一次最多保存 200 行，请缩短后重试。', 400)
  }
  return lines
}

function normalizeAiLines(value) {
  if (typeof value !== 'string') {
    throw new MemoError('text_required', '请输入要保存的对 AI 说的话。', 400)
  }
  if (value.includes('\u0000')) {
    throw new MemoError('invalid_request', '内容包含无法保存的空字符。', 400)
  }
  if (value.length > MAX_TEXT_LENGTH) {
    throw new MemoError('text_too_long', `内容超过 ${MAX_TEXT_LENGTH} 字上限，请缩短后重试。`, 400)
  }
  const lines = value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  if (lines.length > 200) {
    throw new MemoError('text_too_long', '一次最多保存 200 行，请缩短后重试。', 400)
  }
  return lines.map((line) => (/^[-*•·]\s+/.test(line) ? line : `- ${line}`))
}

/** Keep a record title safe inside one `｜`-separated completion column. */
function sanitizeCompletionTitle(value) {
  if (typeof value !== 'string') return ''
  return value
    .replace(/[｜|]/g, ' / ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isValidDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const check = new Date(Date.UTC(year, month - 1, day))
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
}

/** Normalize a direct-edit record title to one trimmed line (≤120 chars, empty allowed). */
function normalizeDirectEditTitle(value) {
  if (typeof value !== 'string') {
    throw new MemoError('invalid_title', '记录标题必须是文本（可以是空字符串）。', 400)
  }
  const cleaned = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (Array.from(cleaned).length > MAX_RECORD_TITLE_LENGTH) {
    throw new MemoError('invalid_title', `记录标题超过 ${MAX_RECORD_TITLE_LENGTH} 字上限，请缩短后重试。`, 400)
  }
  return cleaned
}

/**
 * Normalize the direct-edit body. Body items are one per line; a leading
 * `- `/`* ` marker is accepted and stripped so the stored form stays canonical.
 * Reminder-like lines are separated out; update-like lines are rejected so
 * existing update dates can never be smuggled in through the body.
 */
function normalizeDirectEditBody(value) {
  let source = value
  if (Array.isArray(value)) {
    if (!value.every((line) => typeof line === 'string')) {
      throw new MemoError('text_required', '正文要点必须是文本行。', 400)
    }
    source = value.join('\n')
  }
  const lines = normalizeContentLines(source)
  const bodyItems = []
  const reminderLines = []
  for (const line of lines) {
    const bullet = /^[-*•·]\s+(.*)$/.exec(line)
    const text = (bullet === null ? line : bullet[1]).trim()
    if (UPDATE_TEXT_START.test(text)) {
      throw new MemoError('invalid_request', '正文不能包含“更新（日期）：…”格式的行；请编辑对应的更新文字，更新日期不可修改。', 400)
    }
    if (REMINDER_LINE.test(text)) reminderLines.push(`- ${text}`)
    else if (text !== '') bodyItems.push(text)
  }
  return { bodyItems, reminderLines }
}

/**
 * Normalize direct-edit updates. `null`/`undefined` means "leave existing
 * updates untouched". When provided, the array must correspond one-to-one with
 * the existing updates in order; only text may change and dates stay original.
 */
function normalizeDirectEditUpdates(value, existingUpdates) {
  if (value === undefined || value === null) return null
  if (!Array.isArray(value)) {
    throw new MemoError('invalid_updates', 'updates 必须是数组；省略表示不改动已有追加更新。', 400)
  }
  if (value.length !== existingUpdates.length) {
    throw new MemoError(
      'invalid_updates',
      `只能改写已有追加更新的文字，不能新增或删除更新（当前有 ${existingUpdates.length} 条）。`,
      400,
    )
  }
  return value.map((entry, index) => {
    const existing = existingUpdates[index]
    let rawText
    if (typeof entry === 'string') {
      rawText = entry
    } else if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
      if (entry.date !== undefined && entry.date !== null && entry.date !== '') {
        if (!isValidDateOnly(entry.date)) {
          throw new MemoError('invalid_update_date', `第 ${index + 1} 条追加更新的日期无效：必须是有效的 YYYY-MM-DD。`, 400)
        }
        if (entry.date !== existing.date) {
          throw new MemoError(
            'invalid_update_date',
            `第 ${index + 1} 条追加更新的日期不可修改（原日期：${existing.date}）。`,
            400,
          )
        }
      }
      if (typeof entry.text === 'string') rawText = entry.text
      else if (typeof entry.content === 'string') rawText = entry.content
      else if (typeof entry.value === 'string') rawText = entry.value
      else rawText = undefined
    } else {
      throw new MemoError('invalid_updates', `第 ${index + 1} 条追加更新格式无效。`, 400)
    }
    if (typeof rawText !== 'string') {
      throw new MemoError('text_required', `第 ${index + 1} 条追加更新的文字必须是文本。`, 400)
    }
    const lines = normalizeContentLines(rawText)
    return { date: existing.date, text: lines.join('\n'), lines }
  })
}

function summarize(text, max = 54) {
  const flattened = String(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim())
    .filter(Boolean)
    .join(' / ')
    .replace(/｜/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = Array.from(flattened)
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : flattened
}

function assertId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value)) {
    throw new MemoError('invalid_request', '记录编号无效。', 400)
  }
  return value
}

function appendBlockToSectionText(raw, sectionKey, blockLines, options = {}) {
  const leadingBlank = options.leadingBlank !== false
  const parsed = splitLines(raw)
  const { sections } = findSections(parsed.lines)
  const section = sections[sectionKey]
  const lines = [...parsed.lines]
  let lastContent = section.end - 1
  while (lastContent >= section.contentStart && lines[lastContent].trim() === '') lastContent -= 1
  const hasContent = lastContent >= section.contentStart
  const trailingBlanks = hasContent ? section.end - (lastContent + 1) : section.end - section.contentStart
  const insertion = []
  if (!hasContent) {
    // Keep a blank after the section heading, and leave any old trailing
    // blank lines after the newly added block.
    insertion.push('', ...blockLines)
    if (trailingBlanks === 0 && section.end < lines.length) insertion.push('')
  } else {
    if (leadingBlank) insertion.push('')
    insertion.push(...blockLines)
    // At EOF there is no following heading to separate from. When the section
    // had trailing blank lines, those old lines stay after the new block.
    if (trailingBlanks === 0 && section.end < lines.length) insertion.push('')
  }
  lines.splice(lastContent + 1, 0, ...insertion)
  return joinLines({ ...parsed, lines })
}

function updateRecordsCount(raw, count) {
  const parsed = splitLines(raw)
  const { sections } = findSections(parsed.lines)
  const headingIndex = sections.records.headingIndex
  const heading = parsed.lines[headingIndex]
  if (!RECORDS_COUNT.test(heading)) return raw
  const lines = [...parsed.lines]
  lines[headingIndex] = heading.replace(RECORDS_COUNT, (_whole, before, _old, after) => `${before}${count}${after}`)
  return joinLines({ ...parsed, lines })
}

function removeRecordFromText(raw, record, newCount) {
  const parsed = splitLines(raw)
  const lines = [...parsed.lines]
  lines.splice(record.headingIndex, record.endIndex - record.headingIndex)
  return updateRecordsCount(joinLines({ ...parsed, lines }), newCount)
}

function appendCompletion(raw, completionLine) {
  const parsed = splitLines(raw)
  const { sections } = findSections(parsed.lines)
  const section = sections.completed
  const content = parsed.lines.slice(section.contentStart, section.end)
  const nonblank = content.filter((line) => line.trim() !== '')
  const onlyPlaceholders = nonblank.length > 0 && nonblank.every((line) => EMPTY_MARKER.test(line.trim()))
  if (!onlyPlaceholders) return appendBlockToSectionText(raw, 'completed', [completionLine], { leadingBlank: false })

  let replaced = false
  const lines = []
  for (let index = 0; index < parsed.lines.length; index += 1) {
    const inSection = index >= section.contentStart && index < section.end
    if (inSection && EMPTY_MARKER.test(parsed.lines[index].trim())) {
      if (!replaced) {
        lines.push(completionLine)
        replaced = true
      }
      continue
    }
    lines.push(parsed.lines[index])
  }
  return joinLines({ ...parsed, lines })
}

function replaceAiSectionText(raw, contentLines) {
  const parsed = splitLines(raw)
  const { sections } = findSections(parsed.lines)
  const lines = [...parsed.lines]
  const section = sections.ai
  if (section !== undefined) {
    const insertion = ['', ...contentLines]
    if (section.end < lines.length) insertion.push('')
    lines.splice(section.contentStart, section.end - section.contentStart, ...insertion)
  } else {
    // Section III is optional in old v3 documents. Insert a fresh section
    // between section II and section IV without touching either one.
    const insertAt = sections.completed.headingIndex
    const block = []
    if (insertAt > 0 && lines[insertAt - 1].trim() !== '') block.push('')
    block.push('## 三、用户对 AI 说的话（*）', '', ...contentLines, '')
    lines.splice(insertAt, 0, ...block)
  }
  return joinLines({ ...parsed, lines })
}

function appendUpdate(raw, analysis, record, updateLines) {
  const parsed = analysis._parsed
  const lines = [...parsed.lines]
  let lastContent = record.endIndex - 1
  while (lastContent >= record.headingIndex && lines[lastContent].trim() === '') lastContent -= 1
  lines.splice(lastContent + 1, 0, ...updateLines)
  return joinLines({ ...parsed, lines })
}

/** Replace one record's heading/content lines in place, keeping its trailing blank lines. */
function replaceRecordBlock(raw, record, blockLines) {
  const parsed = splitLines(raw)
  const lines = [...parsed.lines]
  let lastContent = record.endIndex - 1
  while (lastContent > record.headingIndex && lines[lastContent].trim() === '') lastContent -= 1
  lines.splice(record.headingIndex, lastContent - record.headingIndex + 1, ...blockLines)
  return joinLines({ ...parsed, lines })
}

function makeLogLine(now, device, action, target, summary, notes) {
  const suffix = notes.length === 0 ? '' : `（${notes.join('；')}）`
  const cleanSummary = `${summary}${suffix}`.replace(/｜/g, ' / ').replace(/\s+/g, ' ').trim()
  return `- ${formatLocalStamp(now)}｜${device.label}｜${action}｜${target}｜${cleanSummary}`
}

/**
 * Plan one mutation against the freshly read text.
 *
 * @param {string} raw - current document text.
 * @param {{op: string, text?: string, id?: string}} action
 * @param {{now?: Date, platform?: string, rebased?: boolean, acknowledgedConflicts?: boolean, reservedTexts?: string[]}} [options]
 * @returns {{nextText: string, changed: boolean, result: object}}
 */
function planMutationCore(raw, action, options = {}) {
  const now = options.now ?? new Date()
  const device = deviceForPlatform(options.platform ?? process.platform)
  const rebased = options.rebased === true
  const acknowledged = options.acknowledgedConflicts === true
  const notes = []
  if (rebased) notes.push('写入前已重读合并最新版')
  if (acknowledged) notes.push('存在冲突副本，已确认仅写入主文档')

  if (action === null || typeof action !== 'object') {
    throw new MemoError('invalid_request', '请求格式无效。', 400)
  }
  const op = action.op
  if (op !== 'add' && op !== 'update' && op !== 'complete' && op !== 'set_ai' && op !== 'direct_edit' && op !== 'reorder') {
    throw new MemoError('invalid_request', '未知操作。', 400)
  }

  const analysis = analyzeDocument(raw)

  if (op === 'set_ai') {
    const aiLines = normalizeAiLines(action.text)
    const replacement = aiLines.length === 0 ? ['（暂无）'] : aiLines
    const withAi = replaceAiSectionText(raw, replacement)
    const stamp = formatLocalStamp(now)
    const logLine = makeLogLine(now, device, '编辑', '第三节', '更新「用户对 AI 说的话」', notes)
    const nextText = appendBlockToSectionText(withAi, 'changeLog', [logLine], { leadingBlank: false })
    return {
      nextText,
      changed: true,
      result: {
        op,
        changed: true,
        rebased: false,
        time: stamp,
        count: aiLines.length,
        device: device.label,
      },
    }
  }

  if (op === 'direct_edit') {
    const id = assertId(action.id)
    const terminal = analysis.completed.find((entry) => entry.parsed && entry.id === id)
    if (terminal !== undefined) {
      throw new MemoError(
        'record_closed',
        `记录 ${id} 在最新主文档中已是「${terminal.status || '已结束'}」，不能直接编辑；请重新读取后再试。`,
        409,
        { id, status: terminal.status },
      )
    }
    const record = analysis.activeRecords.find((item) => item.id === id)
    if (record === undefined) {
      throw new MemoError('record_not_found', `记录 ${id} 在最新主文档中不存在，请重新读取后再试。`, 404, { id })
    }
    const title = normalizeDirectEditTitle(action.title)
    const body = normalizeDirectEditBody(action.body)
    const details = parseRecordDetails(record)
    const updates = normalizeDirectEditUpdates(action.updates, details.updates)
    const stamp = formatLocalStamp(now)

    const existingBodyTexts = details.bodyItems.map((item) => item.text)
    const existingUpdateTexts = details.updates.map((update) => update.text)
    const existingReminderTexts = details.reminders.map((reminder) => reminder.text)
    const titleEqual = title === record.title
    const bodyEqual = existingBodyTexts.length === body.bodyItems.length
      && existingBodyTexts.every((text, index) => text === body.bodyItems[index])
    const updatesEqual = updates === null
      || (updates.length === existingUpdateTexts.length
        && updates.every((update, index) => update.text === existingUpdateTexts[index]))
    // Body lines that look like reminders may be supplied by clients that
    // include reminders in their editable body; if supplied they replace the
    // existing reminder rows, otherwise existing reminder lines are preserved.
    const providedReminderTexts = body.reminderLines.map((line) => line.replace(/^- /, ''))
    const remindersEqual = body.reminderLines.length === 0
      || (providedReminderTexts.length === existingReminderTexts.length
        && providedReminderTexts.every((text, index) => text === existingReminderTexts[index]))
    if (titleEqual && bodyEqual && updatesEqual && remindersEqual) {
      return {
        nextText: raw,
        changed: false,
        result: {
          op,
          id,
          changed: false,
          rebased: false,
          time: stamp,
          device: device.label,
          title,
        },
      }
    }

    const blockLines = [
      title === '' ? `### ${record.id}` : `### ${record.id} — ${title}`,
      ...body.bodyItems.map((text) => `- ${text}`),
    ]
    if (updates !== null) {
      for (const update of updates) {
        blockLines.push(`- 更新（${update.date}）：${update.lines[0]}`)
        for (const line of update.lines.slice(1)) blockLines.push(`  - ${line}`)
      }
    } else {
      for (const update of details.updates) blockLines.push(...update.rawLines)
    }
    if (body.reminderLines.length > 0) blockLines.push(...body.reminderLines)
    else for (const reminder of details.reminders) blockLines.push(reminder.raw)

    const replaced = replaceRecordBlock(raw, record, blockLines)
    const summaryText = summarize([title, ...body.bodyItems].filter(Boolean).join(' / '), 54)
    const logLine = makeLogLine(now, device, '编辑', id, `直接编辑：${summaryText}`, notes)
    const nextText = appendBlockToSectionText(replaced, 'changeLog', [logLine], { leadingBlank: false })
    return {
      nextText,
      changed: true,
      result: {
        op,
        id,
        changed: true,
        rebased: false,
        time: stamp,
        device: device.label,
        title,
      },
    }
  }

  if (op === 'reorder') {
    const activeIds = analysis.activeRecords.map((record) => record.id)
    const ids = action.ids
    if (!Array.isArray(ids)) {
      throw new MemoError('invalid_ids', '排序请求必须提供当前记录编号数组 ids。', 400)
    }
    if (ids.some((id) => typeof id !== 'string' || id === '')) {
      throw new MemoError('invalid_ids', '记录编号列表格式无效：每项必须是非空字符串。', 400)
    }
    if (new Set(ids).size !== ids.length) {
      throw new MemoError('invalid_ids', '记录编号不能重复。', 400)
    }
    const activeSet = new Set(activeIds)
    for (const id of ids) {
      if (activeSet.has(id)) continue
      const terminal = analysis.completed.find((entry) => entry.parsed && entry.id === id)
      if (terminal !== undefined) {
        throw new MemoError(
          'record_closed',
          `记录 ${id} 在最新主文档中已是「${terminal.status || '已结束'}」，不在当前记录中，不能参与排序。`,
          409,
          { id, status: terminal.status },
        )
      }
      throw new MemoError('invalid_ids', `排序列表包含无效或非当前活动的记录编号：${id}。`, 400, { id })
    }
    if (ids.length !== activeIds.length) {
      throw new MemoError('invalid_ids', '排序列表必须恰好包含当前全部活动记录（不能遗漏或增加）。', 400)
    }
    const stamp = formatLocalStamp(now)
    const unchanged = ids.every((id, index) => id === activeIds[index])
    if (unchanged) {
      return {
        nextText: raw,
        changed: false,
        result: {
          op,
          changed: false,
          rebased: false,
          time: stamp,
          device: device.label,
          order: [...activeIds],
        },
      }
    }
    const byId = new Map(analysis.activeRecords.map((record) => [record.id, record]))
    const reorderedActive = ids.map((id) => byId.get(id))
    const parsed = analysis._parsed
    const lines = parsed.lines
    const section = analysis._sections.records
    const firstHeadingIndex = analysis.records.length > 0 ? analysis.records[0].headingIndex : section.end
    const prefix = lines.slice(section.contentStart, firstHeadingIndex)
    let activeCursor = 0
    const chunks = []
    for (const record of analysis.records) {
      if (analysis.terminalIds.has(record.id)) {
        // Legacy completed blocks still sitting in section II stay in their
        // original slot; only active record blocks move.
        chunks.push(...lines.slice(record.headingIndex, record.endIndex))
        continue
      }
      const replacement = reorderedActive[activeCursor]
      activeCursor += 1
      if (replacement === undefined) {
        throw new MemoError('invalid_ids', '排序列表与当前活动记录不一致。', 400)
      }
      chunks.push(...lines.slice(replacement.headingIndex, replacement.endIndex))
    }
    if (activeCursor !== reorderedActive.length) {
      throw new MemoError('invalid_ids', '排序列表与当前活动记录不一致。', 400)
    }
    const newLines = [
      ...lines.slice(0, section.contentStart),
      ...prefix,
      ...chunks,
      ...lines.slice(section.end),
    ]
    const reorderedRaw = joinLines({ ...parsed, lines: newLines })
    const logLine = makeLogLine(now, device, '排序', '—', `调整当前记录顺序：${ids.join(' / ')}`, notes)
    const nextText = appendBlockToSectionText(reorderedRaw, 'changeLog', [logLine], { leadingBlank: false })
    return {
      nextText,
      changed: true,
      result: {
        op,
        changed: true,
        rebased: false,
        time: stamp,
        device: device.label,
        order: [...ids],
      },
    }
  }

  if (op === 'add') {
    const contentLines = normalizeContentLines(action.text)
    const knownIds = new Set()
    collectKnownIds(analysis, knownIds)
    for (const reserved of options.reservedTexts ?? []) {
      try {
        collectKnownIds(analyzeDocument(reserved), knownIds)
      } catch {
        // A damaged conflict copy does not block id allocation; all ids in the
        // main document still reserve their serials.
      }
    }
    const id = allocateRecordId(knownIds, now, device.id)
    const block = [`### ${id}`, ...contentLines.map((line) => (/^[-*]\s+/.test(line) ? line : `- ${line}`))]
    const withRecord = appendBlockToSectionText(raw, 'records', block)
    const withCount = updateRecordsCount(withRecord, analysis.records.length + 1)
    const logLine = makeLogLine(now, device, '新增', id, summarize(contentLines.join('\n')), notes)
    const nextText = appendBlockToSectionText(withCount, 'changeLog', [logLine], { leadingBlank: false })
    return {
      nextText,
      changed: true,
      result: {
        op,
        id,
        changed: true,
        rebased,
        time: formatLocalStamp(now),
        device: device.label,
      },
    }
  }

  const id = assertId(action.id)

  if (op === 'update') {
    const contentLines = normalizeContentLines(action.text)
    const record = analysis.records.find((item) => item.id === id)
    if (record === undefined) {
      const terminal = analysis.completed.find((entry) => entry.parsed && entry.id === id)
      if (terminal !== undefined) {
        throw new MemoError(
          'record_closed',
          `记录 ${id} 在最新主文档中已是「${terminal.status || '已结束'}」，不再是当前记录；未追加更新，请重新读取后再试。`,
          409,
          { id, status: terminal.status },
        )
      }
      throw new MemoError('record_not_found', `记录 ${id} 在最新主文档中不存在，请重新读取后再试。`, 404, { id })
    }
    const date = formatLocalDate(now)
    const updateLines = [
      `- 更新（${date}）：${contentLines[0]}`,
      ...contentLines.slice(1).map((line) => `  - ${line}`),
    ]
    const withUpdate = appendUpdate(raw, analysis, record, updateLines)
    const logLine = makeLogLine(now, device, '更新', id, `追加更新：${summarize(contentLines.join('\n'))}`, notes)
    const nextText = appendBlockToSectionText(withUpdate, 'changeLog', [logLine], { leadingBlank: false })
    return {
      nextText,
      changed: true,
      result: {
        op,
        id,
        changed: true,
        rebased,
        time: formatLocalStamp(now),
        device: device.label,
      },
    }
  }

  // op === 'complete'
  // v3 says that completing a record removes it from section II, keeps every
  // other number stable, updates the "共 N 条" count, and appends the
  // completion row to section IV. The change log keeps the full audit trail.
  const record = analysis.records.find((item) => item.id === id)
  const terminal = analysis.completed.find((entry) => entry.parsed && entry.id === id)
  if (terminal !== undefined) {
    if (terminal.status === '完成') {
      return {
        nextText: raw,
        changed: false,
        result: {
          op,
          id,
          changed: false,
          rebased,
          alreadyCompleted: true,
          time: terminal.time,
          device: terminal.device,
          title: sanitizeCompletionTitle(terminal.title),
        },
      }
    }
    throw new MemoError(
      'record_closed',
      `记录 ${id} 在最新主文档中已是「${terminal.status || '已结束'}」状态，未写入新的完成记录。`,
      409,
      { id, status: terminal.status },
    )
  }
  if (record === undefined) {
    throw new MemoError('record_not_found', `记录 ${id} 在最新主文档中不存在，请重新读取后再试。`, 404, { id })
  }
  const stamp = formatLocalStamp(now)
  const completionTitle = sanitizeCompletionTitle(record.title)
  const completionLine = `- ${id}｜完成｜${stamp}｜${device.label}${completionTitle === '' ? '' : `｜${completionTitle}`}`
  const withoutRecord = removeRecordFromText(raw, record, analysis.records.length - 1)
  const withCompletion = appendCompletion(withoutRecord, completionLine)
  const logLine = makeLogLine(now, device, '完成', id, '标记为完成', notes)
  const nextText = appendBlockToSectionText(withCompletion, 'changeLog', [logLine], { leadingBlank: false })
  return {
    nextText,
    changed: true,
    result: {
      op,
      id,
      changed: true,
      rebased,
      time: stamp,
      device: device.label,
      title: completionTitle,
    },
  }
}

/** Wrap the planner so every real write also refreshes an existing header date. */
export function planMutation(raw, action, options = {}) {
  const plan = planMutationCore(raw, action, options)
  if (!plan.changed) return plan
  const now = options.now ?? new Date()
  return { ...plan, nextText: updateLastUpdatedDate(plan.nextText, now) }
}

function updateLastUpdatedDate(raw, now) {
  const date = formatLocalDate(now)
  return raw.replace(/^(>[ \t]*最后更新：)\d{4}-\d{2}-\d{2}/m, `$1${date}`)
}

/** Exposed for tests and the state serializer. */
export const memoConstants = {
  EMPTY_MARKER,
  MAX_TEXT_LENGTH,
}
