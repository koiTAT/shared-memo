/**
 * Plain-text editing and read-only previews for non-memo files.
 *
 * `text` files are edited as raw UTF-8 with an optimistic revision check:
 * every save re-reads the file, refuses a stale `baseRevision`, honors the
 * same conflict-copy acknowledgement token as memos, and writes atomically.
 * No v3 parsing, IDs, records or change log are involved for these files.
 *
 * `other` files get a bounded read-only preview when they look like UTF-8
 * text; binary or non-UTF-8 files are only reported as unsupported.
 */
import fs from 'node:fs'
import path from 'node:path'
import { MemoError } from './memo.js'
import {
  MAX_READ_BYTES,
  publicCopies,
  scanConflictCopies,
  sha256,
  writeAtomic,
} from './service.js'

export const MAX_TEXT_BYTES = MAX_READ_BYTES
export const MAX_OTHER_PREVIEW_BYTES = 256 * 1024
const WRITE_ATTEMPTS = 3

function fileStat(filePath, label = '文件') {
  let stat
  try {
    stat = fs.statSync(filePath)
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new MemoError('missing_file', `找不到${label}：${filePath}`, 404, { path: filePath })
    }
    throw new MemoError('read_failed', `读取${label}失败：${error?.message ?? error}`, 500, { path: filePath })
  }
  if (!stat.isFile()) {
    throw new MemoError('read_failed', `${label}路径不是文件：${filePath}`, 422, { path: filePath })
  }
  return stat
}

function decodeUtf8Strict(buffer, filePath) {
  if (buffer.includes(0)) {
    throw new MemoError('text_not_utf8', '该文件包含二进制内容（空字符），不能作为纯文本编辑。', 422, { path: filePath })
  }
  const text = buffer.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(buffer)) {
    throw new MemoError('text_not_utf8', '该文件不是有效的 UTF-8 文本，不能作为纯文本编辑。', 422, { path: filePath })
  }
  return text
}

/** Read the current plain-text snapshot (exact bytes, revision and stat). */
export function readTextSnapshot(filePath) {
  const stat = fileStat(filePath, '文本文件')
  if (stat.size > MAX_TEXT_BYTES) {
    throw new MemoError(
      'file_too_large',
      `文本文件超过 ${Math.round(MAX_TEXT_BYTES / 1024 / 1024)} MiB 上限，无法读取或编辑。`,
      422,
      { path: filePath },
    )
  }
  let buffer
  try {
    buffer = fs.readFileSync(filePath)
  } catch (error) {
    throw new MemoError('read_failed', `读取文本文件失败：${error?.message ?? error}`, 500, { path: filePath })
  }
  const text = decodeUtf8Strict(buffer, filePath)
  return {
    text,
    revision: sha256(text),
    stat,
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
  }
}

function textConflictError(copies, filePath) {
  return new MemoError(
    'conflict_copies',
    '该文件所在文件夹里存在同名冲突副本。请先查看副本，再确认是否继续保存当前文件最新版。',
    409,
    {
      path: filePath,
      conflictCopies: publicCopies(copies.copies),
      ackToken: copies.token,
    },
  )
}

function revisionConflictError(snapshot, filePath) {
  return new MemoError(
    'revision_conflict',
    '文件在读取后已被其他设备或程序修改，本次没有保存，也没有覆盖最新版。请重新读取最新版后再保存。',
    409,
    {
      path: filePath,
      revision: snapshot.revision,
      currentRevision: snapshot.revision,
      modifiedAt: snapshot.modifiedAt,
    },
  )
}

/**
 * Save raw UTF-8 text to an existing text file.
 * Requires `action.text` and `action.baseRevision`; honors `action.ackToken`
 * for conflict copies. Returns the refreshed snapshot and revision.
 */
export function saveTextFile(filePath, action, options = {}) {
  const text = action.text
  if (typeof text !== 'string') {
    throw new MemoError('invalid_text', '保存文本需要提供字符串内容。', 400, { path: filePath })
  }
  if (text.includes('\u0000')) {
    throw new MemoError('invalid_text', '文本内容不能包含空字符。', 400, { path: filePath })
  }
  const buffer = Buffer.from(text, 'utf8')
  if (buffer.toString('utf8') !== text) {
    throw new MemoError('invalid_text', '文本内容包含无法编码的字符。', 400, { path: filePath })
  }
  if (buffer.length > MAX_TEXT_BYTES) {
    throw new MemoError(
      'file_too_large',
      `文本超过 ${Math.round(MAX_TEXT_BYTES / 1024 / 1024)} MiB 上限，未保存。`,
      422,
      { path: filePath },
    )
  }
  const baseRevision = action.baseRevision
  if (typeof baseRevision !== 'string' || baseRevision.trim() === '') {
    throw new MemoError('revision_required', '保存文本前必须提供 baseRevision；请先重新读取文件。', 400, { path: filePath })
  }
  const ackToken = typeof action.ackToken === 'string' ? action.ackToken : ''

  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
    let snapshot
    let copies
    try {
      snapshot = readTextSnapshot(filePath)
      copies = scanConflictCopies(filePath)
    } catch (error) {
      if (error instanceof MemoError) throw error
      throw new MemoError('read_failed', `读取文本文件失败：${error?.message ?? error}`, 500, { path: filePath })
    }
    if (copies.copies.length > 0 && ackToken !== copies.token) {
      throw textConflictError(copies, filePath)
    }
    if (snapshot.revision !== baseRevision) {
      throw revisionConflictError(snapshot, filePath)
    }

    // Narrow the race window: re-read immediately before replacing.
    let check
    let checkCopies
    try {
      check = readTextSnapshot(filePath)
      checkCopies = scanConflictCopies(filePath)
    } catch (error) {
      if (error instanceof MemoError) throw error
      throw new MemoError('read_failed', `读取文本文件失败：${error?.message ?? error}`, 500, { path: filePath })
    }
    if (check.revision !== snapshot.revision) continue
    if (checkCopies.copies.length > 0 && checkCopies.token !== ackToken) {
      throw textConflictError(checkCopies, filePath)
    }

    writeAtomic(filePath, text, snapshot.stat.mode)

    let after
    try {
      after = readTextSnapshot(filePath)
    } catch (error) {
      throw new MemoError(
        'write_verification_failed',
        `写入后无法重新读取文本文件：${error?.message ?? error}`,
        500,
        { path: filePath },
      )
    }
    if (after.text !== text) {
      throw new MemoError(
        'write_verification_failed',
        '写入后校验发现文本文件内容与预期不一致，请重新读取确认。',
        500,
        { path: filePath },
      )
    }
    return {
      text: after.text,
      revision: after.revision,
      size: after.size,
      modifiedAt: after.modifiedAt,
      conflictCopies: publicCopies(checkCopies.copies),
      snapshot: after,
    }
  }
  throw new MemoError('write_race', '文件在写入瞬间仍在被其他程序修改，本次没有保存；请稍后重试。', 409, { path: filePath })
}

function tryDecodeUtf8Prefix(buffer, truncated) {
  let candidate = buffer
  let text = candidate.toString('utf8')
  if (Buffer.from(text, 'utf8').equals(candidate)) return text
  if (!truncated) return null
  // A preview truncated at a fixed byte boundary may cut a multi-byte UTF-8
  // sequence; trim up to three trailing bytes and retry.
  for (let trim = 1; trim <= 3 && trim <= candidate.length; trim += 1) {
    candidate = buffer.subarray(0, buffer.length - trim)
    text = candidate.toString('utf8')
    if (Buffer.from(text, 'utf8').equals(candidate)) return text
  }
  return null
}

/**
 * Bounded read-only preview for `other` files. Text-like (valid UTF-8, no NUL)
 * files return readable text (possibly truncated with `truncated: true`);
 * binary or non-UTF-8 files return `readable: false` with a reason.
 */
export function readOtherPreview(filePath, options = {}) {
  const maxBytes = options.maxBytes ?? MAX_OTHER_PREVIEW_BYTES
  const stat = fileStat(filePath, '文件')
  const size = stat.size
  const modifiedAt = stat.mtime.toISOString()
  if (size === 0) {
    return { readable: true, reason: null, text: '', truncated: false, size, modifiedAt }
  }
  const readBytes = Math.min(size, maxBytes)
  let buffer = Buffer.alloc(readBytes)
  let fd = null
  try {
    fd = fs.openSync(filePath, 'r')
    let offset = 0
    while (offset < readBytes) {
      const count = fs.readSync(fd, buffer, offset, readBytes - offset, offset)
      if (count <= 0) break
      offset += count
    }
    if (offset < readBytes) buffer = buffer.subarray(0, offset)
  } catch (error) {
    throw new MemoError('read_failed', `读取文件失败：${error?.message ?? error}`, 500, { path: filePath })
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        // Already closed by the failed read.
      }
    }
  }
  if (buffer.includes(0)) {
    return { readable: false, reason: 'binary', text: '', truncated: false, size, modifiedAt }
  }
  const truncated = size > maxBytes
  const text = tryDecodeUtf8Prefix(buffer, truncated)
  if (text === null) {
    return { readable: false, reason: 'not_utf8', text: '', truncated: false, size, modifiedAt }
  }
  return { readable: true, reason: truncated ? 'truncated' : null, text, truncated, size, modifiedAt }
}

export { fileStat as statRegularFile }
