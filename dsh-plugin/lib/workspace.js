/**
 * Workspace over one shared memo folder, supporting every file kind.
 *
 * Files are selected by filename. Selection metadata is `{ name, displayName,
 * kind, title, path, size, modifiedAt }` where `kind` is one of:
 *   memo  - valid v3 `.txt` / `.md`; full add/update/complete features
 *   text  - any other `.txt` / `.md`; raw UTF-8 editing via `save_text`
 *   docx  - Word `.docx`; read-only preview + `importDocx`
 *   other - everything else; bounded read-only preview when text-like
 *
 * With no `document` supplied, the default remains a valid v3 memo and the
 * legacy preference chain is preserved:
 *   defaultDocument -> configured filePath basename -> 备忘录.txt -> first memo
 * If no valid memo exists, state/action without a document return a clean
 * error just like before, while any explicitly requested file can still be
 * read/edited/imported. `GET /shared-memo/documents` always lists every file.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  MemoError,
  analyzeDocument,
  deviceForPlatform,
  formatLocalStamp,
} from './memo.js'
import {
  MAX_READ_BYTES,
  createMemoService,
  publicCopies,
  resolveFilePath,
  resolveFolderPath,
  scanConflictCopies,
} from './service.js'
import {
  DEFAULT_DOCUMENT_NAME,
  createDocumentFile,
  createDocumentFromContent,
  displayNameOf,
  normalizeDocumentTitle,
  normalizeNewDocumentName,
  scanDocuments,
  validateDocumentRequest,
} from './documents.js'
import { extractDocx } from './docx.js'
import { readOtherPreview, readTextSnapshot, saveTextFile } from './files.js'
import {
  IMPORT_MODES,
  buildImportedMarkdownText,
  buildImportedMemoText,
  defaultImportTitle,
} from './import.js'

export const ACTION_OPERATIONS = ['add', 'update', 'complete', 'set_ai', 'direct_edit', 'reorder', 'save_text']

/** Resolve and sanitize workspace configuration (folder, legacy file path, default document). */
export function resolveWorkspaceConfig(config, options = {}) {
  const platform = options.platform ?? process.platform
  const filePath = resolveFilePath(config, options)
  const folderPath = resolveFolderPath(config, options)
  const explicitFilePath = typeof config?.filePath === 'string' && config.filePath.trim() !== ''
  const rawDefault = typeof config?.defaultDocument === 'string' ? config.defaultDocument.trim() : ''
  let defaultDocument = ''
  if (rawDefault !== '') {
    try {
      validateDocumentRequest(rawDefault)
      defaultDocument = rawDefault
    } catch {
      // Convenience: a bare file stem (no dot, no path/conflict marker) may be
      // configured instead of the full filename; it matches `displayName`.
      if (!rawDefault.includes('.') && !/[\/\\\u0000-\u001f\u007f]/.test(rawDefault)) {
        try {
          validateDocumentRequest(rawDefault + '.md')
          defaultDocument = rawDefault
        } catch {
          defaultDocument = ''
        }
      } else {
        // An unusable defaultDocument config is ignored; selection falls through.
        defaultDocument = ''
      }
    }
  }
  return { platform, filePath, folderPath, explicitFilePath, defaultDocument }
}

function replaceDocument(documents, updated) {
  return documents.map((item) => (item.name === updated.name ? updated : item))
}

function folderMissingError(folderPath) {
  return new MemoError(
    'missing_file',
    `找不到共享备忘录文件夹：${folderPath}。请确认 iCloud Drive 已同步，或在插件配置中设置 folderPath / filePath。`,
    404,
    { path: folderPath, folderPath },
  )
}

function deviceInfo(platform) {
  const device = deviceForPlatform(platform)
  return { id: device.id, label: device.label }
}

export function createMemoWorkspace(config = {}, options = {}) {
  const resolved = resolveWorkspaceConfig(config, options)
  const platform = options.platform ?? resolved.platform
  const clock = options.now ?? (() => new Date())
  const folderPath = resolved.folderPath
  const services = new Map()

  function preferredNames() {
    const names = []
    if (resolved.defaultDocument !== '') names.push(resolved.defaultDocument)
    if (resolved.explicitFilePath) names.push(path.basename(resolved.filePath))
    names.push(DEFAULT_DOCUMENT_NAME)
    return [...new Set(names)]
  }

  // The implicit/default selection always stays a valid v3 memo; text/docx/
  // other files must be selected explicitly (or restored from the preference).
  function pickDefault(documents) {
    const memos = documents.filter((item) => item.kind === 'memo')
    for (const name of preferredNames()) {
      const found = memos.find((item) => item.name === name || item.displayName === name)
      if (found !== undefined) return found
    }
    return memos.length > 0 ? memos[0] : null
  }

  function noValidDocumentsError(scanResult) {
    if (!scanResult.folderExists) return folderMissingError(folderPath)
    const preferred = preferredNames()
    const preferredName = preferred[0] ?? DEFAULT_DOCUMENT_NAME
    const candidateName = /\.(?:txt|md)$/i.test(preferredName) ? preferredName : `${preferredName}.md`
    const candidatePath = path.join(folderPath, candidateName)
    // If the preferred file exists but is not valid v3 (for example a broken
    // legacy document), surface its precise incompatible/read error and path.
    let stat = null
    try {
      stat = fs.statSync(candidatePath)
    } catch {
      stat = null
    }
    if (stat !== null && stat.isFile()) {
      if (stat.size > MAX_READ_BYTES) {
        return new MemoError(
          'read_failed',
          `主文档超过 ${Math.round(MAX_READ_BYTES / 1024 / 1024)} MiB，未读取。`,
          422,
          { path: candidatePath },
        )
      }
      let raw
      try {
        raw = fs.readFileSync(candidatePath, 'utf8')
      } catch (error) {
        return new MemoError('read_failed', `读取主文档失败：${error?.message ?? error}`, 500, { path: candidatePath })
      }
      try {
        analyzeDocument(raw)
      } catch (error) {
        if (error instanceof MemoError) {
          error.details = { path: candidatePath, ...error.details }
          return error
        }
        return error
      }
    }
    if (scanResult.invalid.length > 0) {
      const names = scanResult.invalid.map((item) => item.name).join('、')
      return new MemoError(
        'incompatible',
        `共享备忘录文件夹中没有可用的 v3 文档；以下文件无法解析：${names}。未写入任何内容。`,
        422,
        { path: folderPath, folderPath, invalidDocuments: scanResult.invalid },
      )
    }
    return new MemoError(
      'missing_file',
      `找不到可用的共享备忘录文档（文件夹：${folderPath}）。请确认 iCloud Drive 已同步，或新建/恢复一份 v3 共享备忘录文档。`,
      404,
      { path: candidatePath, folderPath },
    )
  }

  function selectDocument(requestedName) {
    // Validate the requested filename before touching the folder at all: a
    // traversal attempt or hidden/conflict name is always a 400.
    if (requestedName !== undefined) validateDocumentRequest(requestedName)
    const scanResult = scanDocuments(folderPath)
    if (requestedName !== undefined) {
      if (!scanResult.folderExists) throw folderMissingError(folderPath)
      const found = scanResult.documents.find((item) => item.name === requestedName)
      if (found === undefined) {
        throw new MemoError(
          'document_not_found',
          `找不到文件「${requestedName}」：它不存在、是隐藏文件或冲突副本，或已被改名/删除。`,
          404,
          { document: requestedName, path: path.join(folderPath, requestedName) },
        )
      }
      return { document: found, documents: scanResult.documents }
    }
    const selected = pickDefault(scanResult.documents)
    if (selected === null) throw noValidDocumentsError(scanResult)
    return { document: selected, documents: scanResult.documents }
  }

  function serviceFor(document) {
    let service = services.get(document.name)
    if (service === undefined || service.filePath !== document.path) {
      service = createMemoService({ filePath: document.path, platform, now: clock })
      services.set(document.name, service)
    }
    return service
  }

  function decorateState(state, document) {
    return { ...state, name: document.name, displayName: document.displayName }
  }

  function memoStatePayload(document, documents) {
    const state = serviceFor(document).getState()
    const updated = {
      ...document,
      kind: 'memo',
      title: state.document && typeof state.document.title === 'string' && state.document.title.trim() !== ''
        ? state.document.title
        : document.title,
      size: state.size,
      modifiedAt: state.modifiedAt,
    }
    return {
      kind: 'memo',
      state: decorateState(state, updated),
      document: updated,
      documents: replaceDocument(documents, updated),
      selected: updated.name,
      selectedDocument: updated,
    }
  }

  function textStatePayload(document, snapshot, copies, documents, readAt) {
    const updated = {
      ...document,
      kind: 'text',
      size: snapshot.size,
      modifiedAt: snapshot.modifiedAt,
    }
    return {
      kind: 'text',
      document: updated,
      text: snapshot.text,
      revision: snapshot.revision,
      size: snapshot.size,
      modifiedAt: snapshot.modifiedAt,
      conflictCopies: publicCopies(copies.copies),
      readAt,
      device: deviceInfo(platform),
      documents: replaceDocument(documents, updated),
      selected: updated.name,
      selectedDocument: updated,
    }
  }

  function docxStatePayload(document, documents, readAt) {
    const extracted = extractDocx(document.path)
    const updated = {
      ...document,
      kind: 'docx',
      title: extracted.title || document.title || document.displayName,
      size: extracted.size,
      modifiedAt: extracted.modifiedAt,
    }
    return {
      kind: 'docx',
      document: updated,
      title: updated.title,
      text: extracted.text,
      truncated: extracted.truncated,
      counts: extracted.counts,
      characterCount: extracted.characterCount,
      size: updated.size,
      modifiedAt: updated.modifiedAt,
      readAt,
      device: deviceInfo(platform),
      documents: replaceDocument(documents, updated),
      selected: updated.name,
      selectedDocument: updated,
    }
  }

  function otherStatePayload(document, documents, readAt) {
    const preview = readOtherPreview(document.path)
    const updated = {
      ...document,
      kind: 'other',
      size: preview.size,
      modifiedAt: preview.modifiedAt,
    }
    return {
      kind: 'other',
      document: updated,
      readable: preview.readable,
      reason: preview.reason,
      text: preview.text,
      truncated: preview.truncated,
      size: updated.size,
      modifiedAt: updated.modifiedAt,
      readAt,
      device: deviceInfo(platform),
      documents: replaceDocument(documents, updated),
      selected: updated.name,
      selectedDocument: updated,
    }
  }

  /** State for one file (or the default v3 memo); includes the full file list. */
  function getState(requestedName) {
    const { document, documents } = selectDocument(requestedName)
    const readAt = clock().toISOString()
    if (document.kind === 'memo') return memoStatePayload(document, documents)
    if (document.kind === 'text') {
      const snapshot = readTextSnapshot(document.path)
      const copies = scanConflictCopies(document.path)
      return textStatePayload(document, snapshot, copies, documents, readAt)
    }
    if (document.kind === 'docx') return docxStatePayload(document, documents, readAt)
    return otherStatePayload(document, documents, readAt)
  }

  /** Perform add/update/complete/set_ai/direct_edit/reorder on a memo, or save_text on a plain-text file. */
  function performAction(action) {
    if (action === null || typeof action !== 'object' || Array.isArray(action)) {
      throw new MemoError('invalid_request', '请求格式无效。', 400)
    }
    const hasDocument = Object.prototype.hasOwnProperty.call(action, 'document') && action.document !== undefined
    const requestedName = hasDocument ? action.document : undefined
    // `document` selects the target file and is not part of the action body.
    const { document: _selectedDocument, ...actionBody } = action
    const { document, documents } = selectDocument(requestedName)
    if (!ACTION_OPERATIONS.includes(actionBody.op)) {
      throw new MemoError('invalid_request', '未知操作。', 400)
    }

    if (actionBody.op === 'save_text') {
      if (document.kind !== 'text') {
        if (document.kind === 'memo') {
          throw new MemoError(
            'invalid_operation',
            'v3 备忘录文档不能使用 save_text；请使用 add / update / complete / set_ai / direct_edit / reorder 操作。',
            400,
            { kind: document.kind, path: document.path },
          )
        }
        throw new MemoError(
          'read_only_document',
          '该文件只读（Word 文档或其他文件），不能保存文本。',
          409,
          { kind: document.kind, path: document.path },
        )
      }
      const now = clock()
      const saved = saveTextFile(document.path, actionBody)
      const updated = {
        ...document,
        kind: 'text',
        size: saved.size,
        modifiedAt: saved.modifiedAt,
      }
      const device = deviceForPlatform(platform)
      return {
        kind: 'text',
        result: {
          op: 'save_text',
          changed: true,
          name: document.name,
          revision: saved.revision,
          time: formatLocalStamp(now),
          device: device.label,
        },
        document: updated,
        text: saved.text,
        revision: saved.revision,
        size: saved.size,
        modifiedAt: saved.modifiedAt,
        conflictCopies: saved.conflictCopies,
        readAt: now.toISOString(),
        device: deviceInfo(platform),
        documents: replaceDocument(documents, updated),
        selected: updated.name,
        selectedDocument: updated,
      }
    }

    if (document.kind !== 'memo') {
      if (document.kind === 'text') {
        throw new MemoError(
          'invalid_operation',
          '纯文本文件不支持 add / update / complete / set_ai / direct_edit / reorder；请使用 save_text 保存文本。',
          400,
          { kind: 'text', path: document.path },
        )
      }
      throw new MemoError(
        'read_only_document',
        '该文件只读（Word 文档或其他文件），不能执行备忘录操作。',
        409,
        { kind: document.kind, path: document.path },
      )
    }

    const outcome = serviceFor(document).performAction(actionBody)
    const updated = {
      ...document,
      kind: 'memo',
      title: outcome.state.document && typeof outcome.state.document.title === 'string' && outcome.state.document.title.trim() !== ''
        ? outcome.state.document.title
        : document.title,
      size: outcome.state.size,
      modifiedAt: outcome.state.modifiedAt,
    }
    return {
      kind: 'memo',
      result: outcome.result,
      state: decorateState(outcome.state, updated),
      document: updated,
      documents: replaceDocument(documents, updated),
      selected: updated.name,
      selectedDocument: updated,
    }
  }

  /** Create a new v3 memo from the universal template; never overwrites. */
  function createDocument(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new MemoError('invalid_request', '请求格式无效。', 400)
    }
    const created = createDocumentFile(folderPath, {
      name: body.name,
      title: body.title,
      now: clock(),
      platform,
    })
    return {
      kind: created.document.kind,
      document: created.document,
      documents: created.documents,
      selected: created.document.name,
      selectedDocument: created.document,
    }
  }

  function resolveImportTarget(body, sourceDocument) {
    let rawName
    if (body.name === undefined || body.name === null) {
      rawName = `${sourceDocument.displayName}.md`
    } else if (typeof body.name === 'string') {
      const trimmed = body.name.trim()
      rawName = trimmed === '' ? `${sourceDocument.displayName}.md` : trimmed
    } else {
      throw new MemoError('invalid_document_name', '文档名必须是文本。', 400)
    }
    const finalName = normalizeNewDocumentName(rawName)
    const targetStem = displayNameOf(finalName)
    return { finalName, targetStem }
  }

  /** Extract a .docx and create a new v3 memo or Markdown text document. */
  function importDocx(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new MemoError('invalid_request', '请求格式无效。', 400)
    }
    const mode = body.mode === undefined || body.mode === null || body.mode === '' ? 'memo' : body.mode
    if (!IMPORT_MODES.includes(mode)) {
      throw new MemoError('invalid_import_mode', '导入模式只支持 memo 或 markdown。', 400)
    }
    if (typeof body.source !== 'string' || body.source.trim() === '') {
      throw new MemoError('invalid_source', '请提供要导入的 .docx 文件名。', 400)
    }
    const sourceName = body.source
    validateDocumentRequest(sourceName)
    if (!/\.docx$/i.test(sourceName)) {
      throw new MemoError('invalid_source', '只能导入 .docx 文件。', 400, { source: sourceName })
    }
    const scanResult = scanDocuments(folderPath)
    if (!scanResult.folderExists) throw folderMissingError(folderPath)
    const sourceDocument = scanResult.documents.find((item) => item.name === sourceName)
    if (sourceDocument === undefined) {
      throw new MemoError(
        'document_not_found',
        `找不到源文件「${sourceName}」：它不存在、是隐藏文件或冲突副本，或已被改名/删除。`,
        404,
        { document: sourceName, path: path.join(folderPath, sourceName) },
      )
    }
    if (sourceDocument.kind !== 'docx') {
      throw new MemoError(
        'invalid_source',
        `源文件「${sourceName}」不是 .docx 文档，不能导入。`,
        400,
        { source: sourceName, kind: sourceDocument.kind },
      )
    }

    const extracted = extractDocx(sourceDocument.path)
    const { finalName, targetStem } = resolveImportTarget(body, sourceDocument)
    const defaultTitle = defaultImportTitle(extracted.blocks, targetStem) || targetStem
    const title = normalizeDocumentTitle(body.title, defaultTitle)
    const now = clock()

    if (mode === 'markdown') {
      const built = buildImportedMarkdownText({ title, blocks: extracted.blocks })
      const created = createDocumentFromContent(folderPath, { name: finalName, content: built.text })
      return {
        kind: created.document.kind,
        mode,
        source: sourceName,
        result: {
          op: 'import_docx',
          mode,
          source: sourceName,
          name: created.document.name,
          title: built.title,
          records: 0,
        },
        document: created.document,
        documents: created.documents,
        selected: created.document.name,
        selectedDocument: created.document,
      }
    }

    const built = buildImportedMemoText({
      title,
      now: now instanceof Date ? now : new Date(),
      platform,
      blocks: extracted.blocks,
      sourceName,
    })
    const created = createDocumentFromContent(folderPath, { name: finalName, content: built.text })
    return {
      kind: created.document.kind,
      mode: 'memo',
      source: sourceName,
      result: {
        op: 'import_docx',
        mode: 'memo',
        source: sourceName,
        name: created.document.name,
        title: built.title,
        records: built.recordCount,
        recordTitles: built.recordTitles,
      },
      document: created.document,
      documents: created.documents,
      selected: created.document.name,
      selectedDocument: created.document,
    }
  }

  /** Read-only list of every selectable file (empty when the folder has none). */
  function listDocuments() {
    const scanResult = scanDocuments(folderPath)
    const selected = pickDefault(scanResult.documents)
    return {
      documents: scanResult.documents,
      selected: selected === null ? null : selected.name,
    }
  }

  return {
    platform,
    folderPath,
    filePath: resolved.filePath,
    config: resolved,
    getState,
    performAction,
    createDocument,
    importDocx,
    listDocuments,
    scanDocuments: () => scanDocuments(folderPath),
  }
}
