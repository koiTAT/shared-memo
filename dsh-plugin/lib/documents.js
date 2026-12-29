/**
 * Folder discovery, file classification and document creation for the shared
 * memo folder.
 *
 * The selector lists every top-level regular non-hidden file (conflict copies
 * are skipped) and classifies it:
 *   memo  - valid v3 `.txt` / `.md` document (full record features)
 *   text  - any other `.txt` / `.md` file (plain-text editing)
 *   docx  - Word `.docx` (read-only preview + import)
 *   other - everything else (read-only preview / unsupported message)
 *
 * Memo detection is strictly read-only: only files <= 8 MiB that parse as v3
 * count as `memo`; any other `.txt`/`.md` becomes `text` regardless of size.
 * Creation writes a new file atomically and never overwrites an existing one.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { MemoError, analyzeDocument } from './memo.js'
import { CONFLICT_PATTERN, MAX_READ_BYTES } from './service.js'
import { MAX_TITLE_LENGTH, normalizeTitle, renderTemplate } from './template.js'

export const DEFAULT_DOCUMENT_NAME = '备忘录.txt'
export const DOCUMENT_KINDS = ['memo', 'text', 'docx', 'other']

const MEMO_EXTENSION = /\.(?:txt|md)$/i
const DOCX_EXTENSION = /\.docx$/i
const UNSAFE_PATH_CHARS = /[\/\\\u0000-\u001f\u007f]/
const WINDOWS_RESERVED_CHARS = /[<>:"|?*]/
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const MAX_DOCUMENT_NAME_BYTES = 240

const KIND_RANK = { memo: 0, text: 1, docx: 2, other: 3 }
const documentCollator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })

/** Filename without its final extension (`.txt`, `.md`, `.docx`, ...). */
export function displayNameOf(name) {
  return String(name).replace(/\.[^.]+$/, '')
}

/**
 * Validate a filename coming from a state query / action / import body. Any
 * safe top-level file can be selected now, regardless of extension: no path
 * separators, no control characters, no hidden names and no conflict-copy
 * names. Unknown-but-safe names are handled by the caller as a 404 lookup.
 */
export function validateDocumentRequest(name) {
  if (typeof name !== 'string') {
    throw new MemoError('invalid_document', '文件名必须是文本。', 400)
  }
  if (name === '' || name.trim() === '') {
    throw new MemoError('invalid_document', '文件名不能为空。', 400)
  }
  if (name === '.' || name === '..') {
    throw new MemoError('invalid_document', '文件名无效。', 400)
  }
  if (UNSAFE_PATH_CHARS.test(name)) {
    throw new MemoError('invalid_document', '文件名不能包含路径分隔符或控制字符。', 400)
  }
  if (name.startsWith('.')) {
    throw new MemoError('invalid_document', '隐藏文件不能被打开。', 400)
  }
  if (CONFLICT_PATTERN.test(name)) {
    throw new MemoError('invalid_document', '冲突副本不能作为文档打开。', 400)
  }
  return name
}

/**
 * Normalize the name for a brand-new document. Extension defaults to `.md`
 * when omitted; non-`.txt`/`.md` extensions, hidden names, conflict-like names,
 * path separators and traversal attempts are rejected.
 */
export function normalizeNewDocumentName(rawName) {
  if (typeof rawName !== 'string') {
    throw new MemoError('invalid_document_name', '文档名必须是文本。', 400)
  }
  let name = rawName.trim()
  if (name === '') {
    throw new MemoError('invalid_document_name', '请输入文档名。', 400)
  }
  if (name === '.' || name === '..') {
    throw new MemoError('invalid_document_name', '文档名无效。', 400)
  }
  if (UNSAFE_PATH_CHARS.test(name)) {
    throw new MemoError('invalid_document_name', '文档名不能包含路径分隔符或控制字符。', 400)
  }
  if (WINDOWS_RESERVED_CHARS.test(name)) {
    throw new MemoError('invalid_document_name', '文档名不能包含 < > : " | ? * 等字符。', 400)
  }
  if (name.startsWith('.')) {
    throw new MemoError('invalid_document_name', '文档名不能以 . 开头（不能是隐藏文件）。', 400)
  }
  if (CONFLICT_PATTERN.test(name)) {
    throw new MemoError('invalid_document_name', '文档名不能包含冲突副本标记（conflicted copy / 冲突副本 等）。', 400)
  }
  if (WINDOWS_RESERVED_NAME.test(name)) {
    throw new MemoError('invalid_document_name', '文档名不能使用系统保留名称（CON、PRN、AUX、NUL、COM1–9、LPT1–9）。', 400)
  }
  if (name.endsWith('.')) {
    throw new MemoError('invalid_document_name', '文档名不能以句点结尾。', 400)
  }
  if (!MEMO_EXTENSION.test(name)) {
    if (name.includes('.')) {
      throw new MemoError('invalid_document_name', '只支持创建 .txt 或 .md 文档。', 400)
    }
    name += '.md'
  }
  if (Buffer.byteLength(name, 'utf8') > MAX_DOCUMENT_NAME_BYTES) {
    throw new MemoError('invalid_document_name', '文档名过长，请缩短后重试。', 400)
  }
  return name
}

/** Normalize/validate an editable document title (used by create and import). */
export function normalizeDocumentTitle(value, fallback) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'string') {
    throw new MemoError('invalid_title', '文档标题必须是文本。', 400)
  }
  try {
    return normalizeTitle(value, fallback)
  } catch (error) {
    if (error && error.code === 'title_too_long') {
      throw new MemoError('invalid_title', `文档标题超过 ${MAX_TITLE_LENGTH} 字上限，请缩短后重试。`, 400)
    }
    throw new MemoError('invalid_title', '文档标题无效。', 400)
  }
}

/**
 * Sort `备忘录.txt` first, then by kind group (memo, text, docx, other) and
 * natural/localized filename order inside each group.
 */
export function compareDocuments(left, right) {
  if (left.name === right.name) return 0
  if (left.name === DEFAULT_DOCUMENT_NAME) return -1
  if (right.name === DEFAULT_DOCUMENT_NAME) return 1
  const rankLeft = KIND_RANK[left.kind] ?? 99
  const rankRight = KIND_RANK[right.kind] ?? 99
  if (rankLeft !== rankRight) return rankLeft - rankRight
  const localized = documentCollator.compare(left.name, right.name)
  if (localized !== 0) return localized
  return left.name < right.name ? -1 : 1
}

/**
 * Scan the folder for every selectable file.
 * @returns {{folderExists: boolean, documents: Array<{name: string, displayName: string, kind: 'memo'|'text'|'docx'|'other', title: string, path: string, size: number, modifiedAt: string}>, invalid: Array<{name: string, code: string}>}}
 *   `invalid` only tracks `.txt` / `.md` files that are not valid v3 memos; it
 *   preserves the legacy "no valid memo" diagnostics while those files remain
 *   selectable/editable as plain `text` documents.
 */
export function scanDocuments(folderPath) {
  let entries
  try {
    entries = fs.readdirSync(folderPath, { withFileTypes: true })
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      return { folderExists: false, documents: [], invalid: [] }
    }
    throw new MemoError('read_failed', `无法读取共享备忘录文件夹：${folderPath}（${error?.message ?? error}）`, 500, { path: folderPath })
  }

  const documents = []
  const invalid = []
  for (const entry of entries) {
    const name = entry.name
    // Hidden files (dotfiles) are never listed.
    if (name.startsWith('.')) continue
    // iCloud conflict copies are reported by the per-file conflict scan,
    // never listed as independent documents.
    if (CONFLICT_PATTERN.test(name)) continue

    const fullPath = path.join(folderPath, name)
    let stat
    try {
      // lstat so symlinks are not followed; only regular top-level files count.
      stat = fs.lstatSync(fullPath)
    } catch {
      continue
    }
    if (!stat.isFile()) continue

    const displayName = displayNameOf(name)
    const modifiedAt = stat.mtime.toISOString()
    let kind
    let title = displayName

    if (MEMO_EXTENSION.test(name)) {
      kind = 'text'
      if (stat.size > MAX_READ_BYTES) {
        invalid.push({ name, code: 'too_large' })
      } else {
        let raw = null
        let readFailed = false
        try {
          raw = fs.readFileSync(fullPath, 'utf8')
        } catch {
          readFailed = true
        }
        if (readFailed) {
          invalid.push({ name, code: 'read_failed' })
        } else {
          try {
            const analysis = analyzeDocument(raw)
            kind = 'memo'
            title = typeof analysis.title === 'string' && analysis.title.trim() !== ''
              ? analysis.title.trim()
              : displayName
          } catch (error) {
            invalid.push({ name, code: error instanceof MemoError ? error.code : 'incompatible' })
          }
        }
      }
    } else if (DOCX_EXTENSION.test(name)) {
      kind = 'docx'
    } else {
      kind = 'other'
    }

    documents.push({
      name,
      displayName,
      kind,
      title,
      path: fullPath,
      size: stat.size,
      modifiedAt,
    })
  }

  documents.sort(compareDocuments)
  return { folderExists: true, documents, invalid }
}

/** Sorted metadata for every selectable file in the folder. */
export function listDocuments(folderPath) {
  return scanDocuments(folderPath).documents
}

function assertFolder(folderPath) {
  let folderStat
  try {
    folderStat = fs.statSync(folderPath)
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      throw new MemoError(
        'folder_missing',
        `找不到共享备忘录文件夹：${folderPath}。请确认 iCloud Drive 已同步，并在插件配置中设置 folderPath / filePath。`,
        404,
        { path: folderPath },
      )
    }
    throw new MemoError('read_failed', `无法访问共享备忘录文件夹：${folderPath}（${error?.message ?? error}）`, 500, { path: folderPath })
  }
  if (!folderStat.isDirectory()) {
    throw new MemoError('folder_invalid', `共享备忘录文件夹路径不是目录：${folderPath}`, 422, { path: folderPath })
  }
}

function assertNewTargetAvailable(folderPath, name, targetPath) {
  if (path.dirname(path.resolve(targetPath)) !== path.resolve(folderPath) || path.basename(targetPath) !== name) {
    throw new MemoError('invalid_document_name', '文档名无效。', 400)
  }
  let entries
  try {
    entries = fs.readdirSync(folderPath)
  } catch (error) {
    throw new MemoError('read_failed', `无法读取共享备忘录文件夹：${folderPath}（${error?.message ?? error}）`, 500, { path: folderPath })
  }
  const lowerName = name.toLowerCase()
  if (entries.some((entry) => entry.toLowerCase() === lowerName) || fs.existsSync(targetPath)) {
    throw new MemoError('document_exists', `同名文档已存在：${name}。未覆盖已有文件。`, 409, { path: targetPath, document: name })
  }
}

function writeNewFileAtomic(targetPath, content, mode = 0o600) {
  const dir = path.dirname(targetPath)
  const base = path.basename(targetPath)
  const tempPath = path.join(
    dir,
    `.${base}.dsh-shared-memo-new-${process.pid}-${Date.now()}-${randomBytes(5).toString('hex')}.tmp`,
  )
  const targetMode = ((typeof mode === 'number' ? mode : 0o600) & 0o777) || 0o600
  const buffer = Buffer.from(content, 'utf8')
  let fd = null

  const existsError = () => new MemoError(
    'document_exists',
    `同名文档已存在：${base}。未覆盖已有文件。`,
    409,
    { path: targetPath, document: base },
  )

  try {
    fd = fs.openSync(tempPath, 'wx', targetMode)
    let offset = 0
    while (offset < buffer.length) offset += fs.writeSync(fd, buffer, offset, buffer.length - offset)
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = null
    try {
      fs.chmodSync(tempPath, targetMode)
    } catch {
      // Keep the mode supplied at creation when chmod is unavailable.
    }

    try {
      // Hard-link the fully written temp file into place: atomic and never
      // overwrites an existing target.
      fs.linkSync(tempPath, targetPath)
    } catch (error) {
      if (error?.code === 'EEXIST') throw existsError()
      const linkUnavailable = error && ['EPERM', 'EACCES', 'EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].includes(error.code)
      if (!linkUnavailable) throw error
      // Filesystems without hard links: exclusive create still never overwrites.
      let direct = null
      let createdTarget = false
      try {
        direct = fs.openSync(targetPath, 'wx', targetMode)
        createdTarget = true
        let directOffset = 0
        while (directOffset < buffer.length) {
          directOffset += fs.writeSync(direct, buffer, directOffset, buffer.length - directOffset)
        }
        fs.fsyncSync(direct)
        fs.closeSync(direct)
        direct = null
        try {
          fs.chmodSync(targetPath, targetMode)
        } catch {
          // Keep the creation mode.
        }
      } catch (fallbackError) {
        if (direct !== null) {
          try {
            fs.closeSync(direct)
          } catch {
            // Already closed by the failed write.
          }
        }
        if (fallbackError?.code === 'EEXIST') throw existsError()
        if (createdTarget) {
          try {
            fs.unlinkSync(targetPath)
          } catch {
            // Best-effort cleanup of our own partial file.
          }
        }
        throw fallbackError
      }
    }
  } catch (error) {
    if (error instanceof MemoError) throw error
    throw new MemoError('write_failed', `创建文档失败：${error?.message ?? error}`, 500, { path: targetPath })
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        // Already closed by the failed write.
      }
    }
    try {
      fs.unlinkSync(tempPath)
    } catch {
      // The temp file was never created or has already moved.
    }
  }
}

/**
 * Create a brand-new file with exact content, never overwriting an existing
 * target. Used for template documents and DOCX imports (memo or Markdown).
 */
export function createDocumentFromContent(folderPath, options = {}) {
  assertFolder(folderPath)
  const name = normalizeNewDocumentName(options.name)
  const targetPath = path.join(folderPath, name)
  assertNewTargetAvailable(folderPath, name, targetPath)

  if (typeof options.content !== 'string') {
    throw new MemoError('invalid_request', '新建文档缺少文本内容。', 400)
  }
  const content = options.content
  writeNewFileAtomic(targetPath, content)

  let written
  try {
    written = fs.readFileSync(targetPath, 'utf8')
  } catch (error) {
    throw new MemoError('write_verification_failed', `创建文档后无法重新读取：${error?.message ?? error}`, 500, { path: targetPath })
  }
  if (written !== content) {
    try {
      fs.unlinkSync(targetPath)
    } catch {
      // Best-effort removal of the mismatched new file.
    }
    throw new MemoError('write_verification_failed', '创建文档后校验发现内容与预期不一致，已移除本次新建的文件。', 500, { path: targetPath })
  }

  const after = scanDocuments(folderPath)
  let document = after.documents.find((item) => item.name === name)
  if (document === undefined) {
    // The file was written and verified; if a concurrent edit made it
    // unclassifiable before the refresh scan, still report useful metadata.
    const displayName = displayNameOf(name)
    let kind = 'other'
    let title = displayName
    if (MEMO_EXTENSION.test(name)) {
      kind = 'text'
      try {
        const analysis = analyzeDocument(content)
        kind = 'memo'
        title = typeof analysis.title === 'string' && analysis.title.trim() !== '' ? analysis.title.trim() : displayName
      } catch {
        kind = 'text'
      }
    } else if (DOCX_EXTENSION.test(name)) {
      kind = 'docx'
    }
    document = {
      name,
      displayName,
      kind,
      title,
      path: targetPath,
      size: Buffer.byteLength(content, 'utf8'),
      modifiedAt: new Date().toISOString(),
    }
  }
  return { document, documents: after.documents }
}

/**
 * Create a new v3 memo document from the universal template. Never overwrites
 * existing names (including case-only collisions).
 */
export function createDocumentFile(folderPath, options = {}) {
  assertFolder(folderPath)
  const name = normalizeNewDocumentName(options.name)
  const displayName = displayNameOf(name)
  const title = normalizeDocumentTitle(options.title, displayName)
  const targetPath = path.join(folderPath, name)
  assertNewTargetAvailable(folderPath, name, targetPath)

  const now = options.now instanceof Date ? options.now : new Date()
  const platform = options.platform ?? process.platform
  const content = renderTemplate({ title, now, platform })
  try {
    analyzeDocument(content)
  } catch (error) {
    throw new MemoError('template_invalid', `无法生成有效的 v3 文档模板：${error?.message ?? error}`, 500, { path: targetPath })
  }
  return createDocumentFromContent(folderPath, { name, content })
}
