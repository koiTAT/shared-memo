/**
 * Host-side file access for the shared memo.
 *
 * Every action reads the main document anew before planning. If another device
 * has changed it since the page loaded, the action is rebased onto the latest
 * text instead of overwriting it. Conflict copies next to the main document
 * are reported and require an explicit acknowledgement token before a write.
 * No database, index or backup file is kept.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import {
  MemoError,
  analyzeDocument,
  deviceForPlatform,
  planMutation,
  publicDocument,
} from './memo.js'

export const STATE_ROUTE = '/shared-memo/state'
export const ACTION_ROUTE = '/shared-memo/action'
export const DOCUMENTS_ROUTE = '/shared-memo/documents'
export const IMPORT_DOCX_ROUTE = '/shared-memo/import-docx'

export const MAX_READ_BYTES = 8 * 1024 * 1024
const MAX_CONFLICT_COPY_BYTES = 1024 * 1024
const WRITE_ATTEMPTS = 3
export const CONFLICT_PATTERN = /(?:conflict(?:ed)?(?:\s+copy)?|conflict\s+copy|冲突(?:副本|拷贝|版本)?)/i

/** The default master document for the platform named in the brief. */
export function defaultFilePath(platform = process.platform, home = os.homedir()) {
  if (platform === 'win32') return path.join(home, 'iCloudDrive', 'SharedMemo', '备忘录.txt')
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'SharedMemo', '备忘录.txt')
  }
  return path.join(home, 'iCloudDrive', 'SharedMemo', '备忘录.txt')
}

function expandUserPath(value, home, cwd) {
  let expanded = value
  if (expanded === '~') expanded = home
  else if (expanded.startsWith('~/') || expanded.startsWith('~\\')) expanded = path.join(home, expanded.slice(2))
  return path.resolve(cwd, expanded)
}

/** Resolve the configurable document path, expanding a leading ~ or ~/. */
export function resolveFilePath(config, options = {}) {
  const platform = options.platform ?? process.platform
  const home = options.home ?? os.homedir()
  const cwd = options.cwd ?? process.cwd()
  const override = typeof config?.filePath === 'string' ? config.filePath.trim() : ''
  if (override === '') return defaultFilePath(platform, home)
  return expandUserPath(override, home, cwd)
}

/**
 * Resolve the folder scanned for shared memo documents. `folderPath` sets it
 * directly; otherwise it is the directory of the configured (or default)
 * `filePath`, so existing `filePath` overrides keep working.
 */
export function resolveFolderPath(config, options = {}) {
  const home = options.home ?? os.homedir()
  const cwd = options.cwd ?? process.cwd()
  const override = typeof config?.folderPath === 'string' ? config.folderPath.trim() : ''
  if (override === '') return path.dirname(resolveFilePath(config, options))
  return expandUserPath(override, home, cwd)
}

export function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function withPath(error, filePath) {
  if (error instanceof MemoError) {
    error.details = { path: filePath, ...error.details }
    return error
  }
  return error
}

export function publicCopies(copies) {
  return copies.map((copy) => ({
    name: copy.name,
    path: copy.path,
    size: copy.size,
    modifiedAt: copy.modifiedAt,
  }))
}

/**
 * Find iCloud-style conflict copies next to the main document. Only sibling
 * files whose names carry the same document stem and a conflict marker count.
 * The scan is read-only and never reads or changes their contents.
 */
export function scanConflictCopies(filePath) {
  const dir = path.dirname(filePath)
  const base = path.basename(filePath)
  const stem = base.replace(/\.[^.]+$/, '')
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return { copies: [], token: '' }
  }
  const copies = []
  for (const entry of entries) {
    if (entry.name === base) continue
    if (!entry.name.toLowerCase().includes(stem.toLowerCase())) continue
    if (!CONFLICT_PATTERN.test(entry.name)) continue
    let stat
    try {
      stat = fs.statSync(path.join(dir, entry.name))
    } catch {
      continue
    }
    if (!stat.isFile()) continue
    copies.push({
      name: entry.name,
      path: path.join(dir, entry.name),
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      modifiedAt: stat.mtime.toISOString(),
    })
  }
  copies.sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN'))
  const material = copies.map((copy) => `${copy.name}\u0000${copy.size}\u0000${copy.mtimeMs}`).join('\u0001')
  return {
    copies,
    token: copies.length === 0 ? '' : createHash('sha256').update(material, 'utf8').digest('hex').slice(0, 32),
  }
}

function readSnapshot(filePath) {
  let stat
  try {
    stat = fs.statSync(filePath)
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new MemoError('missing_file', `找不到主文档：${filePath}`, 404, { path: filePath })
    }
    throw new MemoError('read_failed', `读取主文档失败：${error?.message ?? error}`, 500, { path: filePath })
  }
  if (!stat.isFile()) {
    throw new MemoError('read_failed', `主文档路径不是文件：${filePath}`, 422, { path: filePath })
  }
  if (stat.size > MAX_READ_BYTES) {
    throw new MemoError('read_failed', `主文档超过 ${Math.round(MAX_READ_BYTES / 1024 / 1024)} MiB，未读取。`, 422, { path: filePath })
  }
  let raw
  try {
    raw = fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    throw new MemoError('read_failed', `读取主文档失败：${error?.message ?? error}`, 500, { path: filePath })
  }
  return { raw, stat, revision: sha256(raw) }
}

function conflictError(copies, filePath) {
  return withPath(
    new MemoError(
      'conflict_copies',
      '主文档所在文件夹里存在冲突副本。请先查看副本，再确认是否继续写入主文档最新版。',
      409,
      { conflictCopies: publicCopies(copies.copies), ackToken: copies.token },
    ),
    filePath,
  )
}

export function writeAtomic(filePath, content, mode) {
  const dir = path.dirname(filePath)
  const base = path.basename(filePath)
  const tempPath = path.join(
    dir,
    `.${base}.dsh-shared-memo-${process.pid}-${Date.now()}-${randomBytes(5).toString('hex')}.tmp`,
  )
  const targetMode = ((typeof mode === 'number' ? mode : 0o600) & 0o777) || 0o600
  let fd = null
  try {
    fd = fs.openSync(tempPath, 'wx', targetMode)
    const buffer = Buffer.from(content, 'utf8')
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
    fs.renameSync(tempPath, filePath)
  } catch (error) {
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
    throw new MemoError('write_failed', `写入文档失败：${error?.message ?? error}`, 500, { path: filePath })
  }
}

function readConflictTexts(copies) {
  const texts = []
  for (const copy of copies) {
    if (copy.size > MAX_CONFLICT_COPY_BYTES) continue
    try {
      texts.push(fs.readFileSync(copy.path, 'utf8'))
    } catch {
      // A copy that disappeared or cannot be read simply reserves no ids.
    }
  }
  return texts
}

function makeState(snapshot, copies, analysis, filePath, now, platform) {
  const device = deviceForPlatform(platform)
  return {
    path: filePath,
    exists: true,
    revision: snapshot.revision,
    size: snapshot.stat.size,
    modifiedAt: snapshot.stat.mtime.toISOString(),
    readAt: now.toISOString(),
    device: { id: device.id, label: device.label },
    conflictCopies: publicCopies(copies.copies),
    document: publicDocument(analysis),
  }
}

/**
 * Create the file-backed service used by the route handlers and tests.
 * All methods are synchronous; Node runs each action to completion before the
 * next request callback, and every action re-reads the file first.
 */
export function createMemoService(options = {}) {
  const platform = options.platform ?? process.platform
  const filePath = options.filePath ?? defaultFilePath(platform)
  const clock = options.now ?? (() => new Date())

  function getState() {
    try {
      const snapshot = readSnapshot(filePath)
      const copies = scanConflictCopies(filePath)
      const analysis = analyzeDocument(snapshot.raw)
      return makeState(snapshot, copies, analysis, filePath, clock(), platform)
    } catch (error) {
      throw withPath(error, filePath)
    }
  }

  function performAction(action) {
    if (action === null || typeof action !== 'object' || Array.isArray(action)) {
      throw new MemoError('invalid_request', '请求格式无效。', 400, { path: filePath })
    }
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      let snapshot
      let copies
      try {
        snapshot = readSnapshot(filePath)
        copies = scanConflictCopies(filePath)
      } catch (error) {
        throw withPath(error, filePath)
      }
      if (copies.copies.length > 0 && action.ackToken !== copies.token) {
        throw conflictError(copies, filePath)
      }

      let analysis
      let plan
      try {
        analysis = analyzeDocument(snapshot.raw)
        const rebased = typeof action.baseRevision === 'string'
          && action.baseRevision.length > 0
          && action.baseRevision !== snapshot.revision
        plan = planMutation(snapshot.raw, action, {
          now: clock(),
          platform,
          rebased,
          acknowledgedConflicts: copies.copies.length > 0,
          reservedTexts: readConflictTexts(copies.copies),
        })
        // Completion removes the record body. Never auto-rebase it over a
        // newer version the user has not seen: doing so could silently delete
        // an update written by another device. Ask the page to reload and
        // confirm again instead. Add/update remain safe to rebase because
        // they only append new text.
        if (action.op === 'complete' && plan.changed && rebased) {
          throw new MemoError(
            'document_changed',
            '主文档在确认后已有新版本，可能有其他设备的更新；本次未完成任何修改，请重新读取并确认后再标记完成。',
            409,
            { path: filePath },
          )
        }
        // Section III is replaced as a whole, so a stale page must never
        // auto-replay it over newer statements: reject, reload and let the
        // user confirm against the latest text.
        if (action.op === 'set_ai' && plan.changed && rebased) {
          throw new MemoError(
            'document_changed',
            '主文档在编辑后已有新版本，可能有其他设备的更新；本次未修改第三节，请重新读取最新版后再保存。',
            409,
            { path: filePath },
          )
        }
        // Direct edits rewrite existing text and reordering replaces the
        // record block order as a whole. A page that has not seen the latest
        // version must never replay either over newer content: reject (even
        // when the payload itself would be a no-op), let the page reload,
        // and require an explicit retry.
        if ((action.op === 'direct_edit' || action.op === 'reorder') && rebased) {
          throw new MemoError(
            'document_changed',
            action.op === 'direct_edit'
              ? '主文档在打开直接编辑后已有新版本，可能有其他设备的更新；本次未修改记录，请重新读取最新版后再保存。'
              : '主文档在调整顺序后已有新版本，可能有其他设备的更新；本次未调整记录顺序，请重新读取最新版后再保存。',
            409,
            { path: filePath },
          )
        }
      } catch (error) {
        throw withPath(error, filePath)
      }

      if (!plan.changed) {
        return {
          result: plan.result,
          state: makeState(snapshot, copies, analysis, filePath, clock(), platform),
        }
      }

      // Narrow the race window: the revision and conflict-copy set must still
      // be the ones the plan was built from immediately before replacing.
      let check
      let checkCopies
      try {
        check = readSnapshot(filePath)
        checkCopies = scanConflictCopies(filePath)
      } catch (error) {
        throw withPath(error, filePath)
      }
      if (check.revision !== snapshot.revision) continue
      if (checkCopies.copies.length > 0 && checkCopies.token !== action.ackToken) {
        throw conflictError(checkCopies, filePath)
      }

      writeAtomic(filePath, plan.nextText, snapshot.stat.mode)

      let after
      let afterCopies
      let afterAnalysis
      try {
        after = readSnapshot(filePath)
        afterCopies = scanConflictCopies(filePath)
        afterAnalysis = analyzeDocument(after.raw)
      } catch (error) {
        throw withPath(
          error instanceof MemoError
            ? error
            : new MemoError('write_verification_failed', `写入后无法重新读取主文档：${error?.message ?? error}`, 500),
          filePath,
        )
      }
      if (after.raw !== plan.nextText) {
        throw new MemoError(
          'write_verification_failed',
          '写入后校验发现主文档内容与预期不一致，请重新读取确认。',
          500,
          { path: filePath },
        )
      }
      return {
        result: { ...plan.result, revision: after.revision },
        state: makeState(after, afterCopies, afterAnalysis, filePath, clock(), platform),
      }
    }
    throw new MemoError(
      'write_race',
      '主文档在写入瞬间仍在被其他程序修改，本次没有覆盖任何内容；请稍后重试。',
      409,
      { path: filePath },
    )
  }

  return { filePath, platform, getState, performAction }
}
