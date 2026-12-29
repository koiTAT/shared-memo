import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { MemoError, analyzeDocument } from '../lib/memo.js'
import {
  DEFAULT_DOCUMENT_NAME,
  listDocuments,
  normalizeNewDocumentName,
  scanDocuments,
  validateDocumentRequest,
} from '../lib/documents.js'
import { createMemoWorkspace } from '../lib/workspace.js'
import { defaultFilePath, resolveFolderPath } from '../lib/service.js'
import { renderTemplate } from '../lib/template.js'
import { TEMPLATE_NOW, V3, makeTempDir, templateDoc, writeDoc } from './fixtures.mjs'

function isMemoError(code, status) {
  return (error) => error instanceof MemoError && error.code === code && error.status === status
}

function fixedWorkspace(config, options = {}) {
  return createMemoWorkspace(config, {
    platform: 'darwin',
    now: () => new Date(TEMPLATE_NOW.getTime()),
    ...options,
  })
}

test('lists every non-hidden top-level file, classifying memo/text/docx/other and skipping conflict copies, symlinks and dirs', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  writeDoc(dir, '备忘录.txt', V3)
  writeDoc(dir, '示例 FAQ.md', templateDoc('示例 FAQ'))
  writeDoc(dir, 'Note 10.md', templateDoc('Note 10'))
  writeDoc(dir, 'Note 2.md', templateDoc('Note 2'))
  writeDoc(dir, 'UPPER.TXT', templateDoc('UPPER'))
  writeDoc(dir, 'broken.md', '# broken\n')
  writeDoc(dir, 'empty.txt', '')
  writeDoc(dir, '.hidden.md', V3)
  writeDoc(dir, '备忘录 (conflicted copy).txt', V3)
  writeDoc(dir, '示例 FAQ 冲突副本.md', V3)
  writeDoc(dir, 'notes.json', V3)
  writeDoc(dir, 'picture.png', 'not a memo')
  writeDoc(dir, 'README', V3)
  fs.mkdirSync(path.join(dir, 'sub'))
  writeDoc(path.join(dir, 'sub'), 'nested.md', V3)
  fs.mkdirSync(path.join(dir, 'folder.md'))
  const huge = writeDoc(dir, 'huge.md', V3)
  fs.truncateSync(huge, 8 * 1024 * 1024 + 1)
  fs.symlinkSync(path.join(dir, '示例 FAQ.md'), path.join(dir, 'link.md'))

  const scan = scanDocuments(dir)
  assert.equal(scan.folderExists, true)
  assert.deepEqual(
    scan.documents.map((item) => item.name),
    [
      DEFAULT_DOCUMENT_NAME, '示例 FAQ.md', 'Note 2.md', 'Note 10.md', 'UPPER.TXT',
      'broken.md', 'empty.txt', 'huge.md',
      'notes.json', 'picture.png', 'README',
    ],
  )

  const memo = scan.documents[0]
  assert.deepEqual(Object.keys(memo).sort(), ['displayName', 'kind', 'modifiedAt', 'name', 'path', 'size', 'title'])
  assert.equal(memo.name, '备忘录.txt')
  assert.equal(memo.displayName, '备忘录')
  assert.equal(memo.kind, 'memo')
  assert.equal(memo.path, path.join(dir, '备忘录.txt'))
  assert.equal(memo.title, '备忘录（共享版）')
  assert.equal(memo.size, Buffer.byteLength(V3, 'utf8'))
  assert.equal(Number.isNaN(Date.parse(memo.modifiedAt)), false)
  assert.equal(memo.modifiedAt.endsWith('Z'), true)

  const byName = new Map(scan.documents.map((item) => [item.name, item]))
  for (const name of ['示例 FAQ.md', 'Note 2.md', 'Note 10.md', 'UPPER.TXT']) {
    assert.equal(byName.get(name).kind, 'memo', name + ' should be a memo')
  }
  for (const name of ['broken.md', 'empty.txt', 'huge.md']) {
    assert.equal(byName.get(name).kind, 'text', name + ' should be editable plain text')
  }
  assert.equal(byName.get('notes.json').kind, 'other')
  assert.equal(byName.get('picture.png').kind, 'other')
  assert.equal(byName.get('README').kind, 'other')
  assert.equal(byName.get('README').displayName, 'README')
  assert.equal(byName.get('picture.png').displayName, 'picture')
  assert.ok(byName.get('notes.json').size > 0)

  const faq = scan.documents.find((item) => item.name === '示例 FAQ.md')
  assert.equal(faq.displayName, '示例 FAQ')
  assert.equal(faq.title, '示例 FAQ')
  assert.equal(faq.path, path.join(dir, '示例 FAQ.md'))

  // `.txt` / `.md` files that do not parse as v3 stay listed as text and are
  // tracked in `invalid` (legacy diagnostics for "no valid memo" errors).
  assert.deepEqual(
    scan.invalid.map((item) => item.name).sort(),
    ['broken.md', 'empty.txt', 'huge.md'],
  )
  assert.equal(scan.invalid.find((item) => item.name === 'huge.md').code, 'too_large')
  for (const skipped of ['.hidden.md', '备忘录 (conflicted copy).txt', '示例 FAQ 冲突副本.md', 'link.md', 'folder.md', 'nested.md', 'sub/nested.md']) {
    assert.equal(scan.documents.some((item) => item.name === skipped), false, 'should skip ' + skipped)
    assert.equal(scan.invalid.some((item) => item.name === skipped), false, 'should not parse ' + skipped)
  }
  assert.deepEqual(listDocuments(dir), scan.documents)
})

test('resolves the folder from folderPath or filePath and selects the default document compatibly', (t) => {
  const dir = makeTempDir()
  const dirB = makeTempDir()
  const dirC = makeTempDir()
  const dirD = makeTempDir()
  t.after(() => {
    for (const d of [dir, dirB, dirC, dirD]) fs.rmSync(d, { recursive: true, force: true })
  })

  writeDoc(dir, '备忘录.txt', V3)
  writeDoc(dir, '示例 FAQ.md', templateDoc('示例 FAQ'))
  writeDoc(dir, 'Note 10.md', templateDoc('Note 10'))
  writeDoc(dir, 'Note 2.md', templateDoc('Note 2'))
  writeDoc(dirB, 'Note 10.md', templateDoc('Note 10'))
  writeDoc(dirB, 'Note 2.md', templateDoc('Note 2'))
  writeDoc(dirB, '示例 FAQ.md', templateDoc('示例 FAQ'))
  writeDoc(dirC, '备忘录.txt', '# broken\n')
  writeDoc(dirC, 'Note 10.md', templateDoc('Note 10'))
  writeDoc(dirC, 'Note 2.md', templateDoc('Note 2'))
  writeDoc(dirD, '示例 FAQ.md', templateDoc('示例 FAQ'))
  writeDoc(dirD, '备忘录.md', templateDoc('备忘录'))

  // Folder resolution: default directory, filePath dirname, folderPath, tilde.
  const defaultFile = defaultFilePath('darwin', '/Users/test')
  assert.equal(resolveFolderPath({}, { platform: 'darwin', home: '/Users/test' }), path.dirname(defaultFile))
  assert.equal(resolveFolderPath({ filePath: '/custom/path/memo.txt' }, { platform: 'darwin', home: '/Users/test' }), '/custom/path')
  assert.equal(resolveFolderPath({ folderPath: '~/notes' }, { platform: 'darwin', home: '/Users/test' }), '/Users/test/notes')
  assert.equal(resolveFolderPath({ folderPath: 'rel/dir' }, { platform: 'darwin', cwd: '/work' }), '/work/rel/dir')
  assert.equal(
    resolveFolderPath({ folderPath: '~/notes', filePath: '/custom/path/memo.txt' }, { platform: 'darwin', home: '/Users/test' }),
    '/Users/test/notes',
  )

  // Default selection: 备忘录.txt first when valid.
  let ws = fixedWorkspace({ folderPath: dir })
  let state = ws.getState()
  assert.equal(state.selected, '备忘录.txt')
  assert.equal(state.state.name, '备忘录.txt')
  assert.equal(state.state.displayName, '备忘录')
  assert.equal(state.state.path, path.join(dir, '备忘录.txt'))
  assert.equal(state.state.document.counts.current, 3)
  assert.deepEqual(state.documents.map((item) => item.name), ['备忘录.txt', '示例 FAQ.md', 'Note 2.md', 'Note 10.md'])

  // defaultDocument overrides the initial selection.
  ws = fixedWorkspace({ folderPath: dir, defaultDocument: '示例 FAQ.md' })
  state = ws.getState()
  assert.equal(state.selected, '示例 FAQ.md')
  assert.equal(state.state.path, path.join(dir, '示例 FAQ.md'))
  assert.equal(state.state.document.title, '示例 FAQ')
  // A bare display name is accepted as a convenience for defaultDocument.
  ws = fixedWorkspace({ folderPath: dir, defaultDocument: '示例 FAQ' })
  assert.equal(ws.getState().selected, '示例 FAQ.md')

  // Explicit legacy filePath derives the folder and remains the default file.
  ws = fixedWorkspace({ filePath: path.join(dir, '示例 FAQ.md') })
  state = ws.getState()
  assert.equal(ws.folderPath, dir)
  assert.equal(state.selected, '示例 FAQ.md')
  assert.equal(state.state.path, path.join(dir, '示例 FAQ.md'))

  // filePath basename missing in a folder with valid docs: fall back to 备忘录.txt.
  ws = fixedWorkspace({ folderPath: dir, filePath: path.join(dir, '不存在.md') })
  assert.equal(ws.getState().selected, '备忘录.txt')

  // Unusable/missing defaultDocument falls through to the standard preference chain.
  ws = fixedWorkspace({ folderPath: dir, defaultDocument: '../escape.md' })
  assert.equal(ws.getState().selected, '备忘录.txt')
  ws = fixedWorkspace({ folderPath: dir, defaultDocument: '不存在.md' })
  assert.equal(ws.getState().selected, '备忘录.txt')

  // No 备忘录.txt: first valid document in natural sorted order.
  ws = fixedWorkspace({ folderPath: dirB })
  state = ws.getState()
  assert.equal(state.selected, '示例 FAQ.md')
  assert.equal(state.state.path, path.join(dirB, '示例 FAQ.md'))

  // 备忘录.txt exists but is invalid: it is listed as plain text (still first
  // in the list) and the default selection picks the first valid memo.
  ws = fixedWorkspace({ folderPath: dirC })
  state = ws.getState()
  assert.equal(state.selected, 'Note 2.md')
  assert.equal(state.documents[0].name, '备忘录.txt')
  assert.equal(state.documents[0].kind, 'text')
  assert.equal(state.documents.some((item) => item.name === '备忘录.txt' && item.kind === 'memo'), false)

  // 备忘录.md alone falls back as the first valid document.
  ws = fixedWorkspace({ folderPath: dirD })
  assert.equal(ws.getState().selected, '备忘录.md')
})

test('reports clear errors when no valid documents exist and never writes on selection errors', (t) => {
  const empty = makeTempDir()
  const missingFolder = path.join(empty, 'nope')
  const badFolder = makeTempDir()
  const badCandidate = makeTempDir()
  t.after(() => {
    for (const d of [empty, badFolder, badCandidate]) fs.rmSync(d, { recursive: true, force: true })
  })
  writeDoc(badFolder, 'broken.md', '# broken\n')
  const brokenFile = writeDoc(badCandidate, '备忘录.txt', '# broken\n')

  let ws = fixedWorkspace({ folderPath: empty })
  assert.throws(() => ws.getState(), isMemoError('missing_file', 404))
  assert.throws(() => ws.performAction({ op: 'add', text: 'x' }), isMemoError('missing_file', 404))
  assert.deepEqual(ws.listDocuments(), { documents: [], selected: null })
  assert.deepEqual(fs.readdirSync(empty), [])

  ws = fixedWorkspace({ folderPath: missingFolder })
  assert.throws(() => ws.getState(), (error) => error instanceof MemoError && error.code === 'missing_file' && error.status === 404 && error.details.path === missingFolder)
  assert.deepEqual(ws.listDocuments(), { documents: [], selected: null })

  ws = fixedWorkspace({ folderPath: badFolder })
  assert.throws(
    () => ws.getState(),
    (error) => error instanceof MemoError && error.code === 'incompatible' && error.status === 422 && /broken\.md/.test(error.message),
  )
  const badList = ws.listDocuments()
  assert.equal(badList.selected, null)
  assert.equal(badList.documents.length, 1)
  assert.equal(badList.documents[0].name, 'broken.md')
  assert.equal(badList.documents[0].kind, 'text')
  const badTextState = ws.getState('broken.md')
  assert.equal(badTextState.kind, 'text')
  assert.equal(badTextState.text, '# broken\n')

  ws = fixedWorkspace({ folderPath: badCandidate })
  assert.throws(
    () => ws.getState(),
    (error) => error instanceof MemoError && error.code === 'incompatible' && error.status === 422 && error.details.path === brokenFile,
  )
  // Neither bad document nor empty folder was modified or replaced.
  assert.equal(fs.readFileSync(brokenFile, 'utf8'), '# broken\n')
  assert.deepEqual(fs.readdirSync(badFolder), ['broken.md'])
})

test('per-document isolation: add/update/complete and conflict copies only affect the selected document', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memoFile = writeDoc(dir, '备忘录.txt', V3)
  const faqFile = writeDoc(dir, '示例 FAQ.md', templateDoc('示例 FAQ'))
  const ws = fixedWorkspace({ folderPath: dir })

  const memoInitial = fs.readFileSync(memoFile, 'utf8')
  const faqInitial = fs.readFileSync(faqFile, 'utf8')
  const memoState = ws.getState('备忘录.txt')
  const faqState = ws.getState('示例 FAQ.md')
  assert.notEqual(memoState.state.revision, faqState.state.revision)
  assert.equal(memoState.selected, '备忘录.txt')
  assert.equal(faqState.selected, '示例 FAQ.md')
  assert.equal(memoState.state.document.counts.current, 3)
  assert.equal(faqState.state.document.counts.current, 0)
  assert.deepEqual(memoState.documents.map((item) => item.name), ['备忘录.txt', '示例 FAQ.md'])

  // Add in the FAQ document only.
  const faqAdd = ws.performAction({ op: 'add', text: 'FAQ 新记录', document: '示例 FAQ.md' })
  assert.equal(faqAdd.result.id, 'R-20261220-MAC-01')
  assert.equal(faqAdd.selected, '示例 FAQ.md')
  assert.equal(faqAdd.state.name, '示例 FAQ.md')
  assert.deepEqual(faqAdd.state.document.counts, { current: 1, completed: 0, changeLog: 2, records: 1 })
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoInitial)
  const faqAfterAdd = fs.readFileSync(faqFile, 'utf8')
  assert.match(faqAfterAdd, /### R-20261220-MAC-01\n- FAQ 新记录\n/)
  assert.equal(faqAfterAdd.includes('关于 示例项目'), false)

  // Default action (no document) targets 备忘录.txt; the new id sequence is
  // independent and starts at MAC-01 again.
  const memoAdd = ws.performAction({ op: 'add', text: '主文档新记录' })
  assert.equal(memoAdd.selected, '备忘录.txt')
  assert.equal(memoAdd.result.id, 'R-20261220-MAC-01')
  assert.deepEqual(memoAdd.state.document.counts, { current: 4, completed: 0, changeLog: 5, records: 4 })
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterAdd, 'FAQ file must not change when adding to 备忘录.txt')
  const memoAfterAdd = fs.readFileSync(memoFile, 'utf8')
  assert.equal(memoAfterAdd.includes('FAQ 新记录'), false)
  assert.match(memoAfterAdd, /### R-20261220-MAC-01\n- 主文档新记录\n/)

  // Update in FAQ only.
  const faqUpdate = ws.performAction({ op: 'update', id: 'R-20261220-MAC-01', text: 'FAQ 更新', document: '示例 FAQ.md' })
  assert.equal(faqUpdate.selected, '示例 FAQ.md')
  assert.equal(faqUpdate.result.rebased, false)
  assert.match(fs.readFileSync(faqFile, 'utf8'), /- 更新（2026-12-20）：FAQ 更新/)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterAdd)
  const faqAfterUpdate = fs.readFileSync(faqFile, 'utf8')

  // Update in 备忘录.txt only.
  const memoUpdate = ws.performAction({ op: 'update', id: 'R2', text: '主文档更新', document: '备忘录.txt' })
  assert.equal(memoUpdate.selected, '备忘录.txt')
  assert.match(fs.readFileSync(memoFile, 'utf8'), /- 更新（2026-12-20）：主文档更新/)
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterUpdate)
  const memoAfterUpdate = fs.readFileSync(memoFile, 'utf8')

  // Complete in FAQ only.
  const faqDone = ws.performAction({ op: 'complete', id: 'R-20261220-MAC-01', document: '示例 FAQ.md' })
  assert.equal(faqDone.selected, '示例 FAQ.md')
  assert.equal(faqDone.state.document.counts.current, 0)
  assert.equal(faqDone.state.document.counts.completed, 1)
  assert.equal(faqDone.state.document.counts.records, 0)
  assert.deepEqual(faqDone.state.document.completedEntries.map((entry) => entry.id), ['R-20261220-MAC-01'])
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterUpdate)
  const faqAfterDone = fs.readFileSync(faqFile, 'utf8')
  assert.match(faqAfterDone, /- R-20261220-MAC-01｜完成｜2026-12-20 12:34｜Mac DSH/)

  // Complete in 备忘录.txt only.
  const memoDone = ws.performAction({ op: 'complete', id: 'R2', document: '备忘录.txt' })
  assert.equal(memoDone.selected, '备忘录.txt')
  assert.equal(memoDone.state.document.counts.current, 3)
  assert.equal(memoDone.state.document.counts.completed, 1)
  assert.equal(memoDone.state.document.counts.changeLog, 7)
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterDone)
  const memoAfterDone = fs.readFileSync(memoFile, 'utf8')

  // A conflict copy for 备忘录.txt only blocks writes to that document.
  writeDoc(dir, '备忘录 (conflicted copy).txt', V3)
  assert.throws(
    () => ws.performAction({ op: 'add', text: '被冲突副本阻止', document: '备忘录.txt' }),
    isMemoError('conflict_copies', 409),
  )
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterDone)
  const faqUnaffected = ws.performAction({ op: 'add', text: 'FAQ 不受备忘录冲突副本影响', document: '示例 FAQ.md' })
  assert.equal(faqUnaffected.selected, '示例 FAQ.md')
  assert.equal(faqUnaffected.result.id, 'R-20261220-MAC-02')
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterDone)
  assert.match(fs.readFileSync(faqFile, 'utf8'), /### R-20261220-MAC-02\n- FAQ 不受备忘录冲突副本影响/)
  assert.deepEqual(ws.getState('备忘录.txt').documents.map((item) => item.name), ['备忘录.txt', '示例 FAQ.md'])

  // Unknown document on action is a clean 404; known docs remain readable.
  assert.throws(
    () => ws.performAction({ op: 'add', text: 'x', document: '不存在.md' }),
    isMemoError('document_not_found', 404),
  )
  assert.equal(ws.getState('示例 FAQ.md').state.document.counts.current, 1)
  assert.equal(ws.getState('备忘录.txt').state.conflictCopies.length, 1)
  assert.equal(fs.existsSync(path.join(dir, '不存在.md')), false)
})

test('document name validation rejects traversal, hidden, conflict-like and non-memo names', (t) => {
  const dir = makeTempDir()
  const escapeName = `shm-escape-${process.pid}-${Date.now()}.md`
  const parentEscape = path.join(path.dirname(dir), escapeName)
  const tmpEscape = path.join('/tmp', escapeName)
  const outsideName = `shm-outside-${process.pid}-${Date.now()}.md`
  const outsidePath = path.join(path.dirname(dir), outsideName)
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    for (const file of [parentEscape, tmpEscape, outsidePath]) {
      try { fs.rmSync(file, { force: true }) } catch { /* ignore */ }
    }
  })

  writeDoc(dir, '备忘录.txt', V3)
  writeDoc(dir, 'bad.md', '# bad\n')
  writeDoc(dir, '.hidden.md', V3)
  writeDoc(dir, '备忘录 (conflicted copy).txt', V3)
  writeDoc(dir, 'notes.json', V3)
  writeDoc(path.dirname(dir), outsideName, templateDoc('Outside'))
  const outsideBefore = fs.readFileSync(outsidePath, 'utf8')
  const ws = fixedWorkspace({ folderPath: dir })
  const before = fs.readdirSync(dir).sort()
  let memoBefore = fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8')

  // Request-side validation for state/action: any safe filename is allowed
  // now (notes.json / notes.txt.bak are previewable/unknown rather than invalid).
  for (const bad of ['', '   ', '.', '..', '../' + outsideName, '..\\' + outsideName, '/etc/passwd', '.hidden.md', '备忘录 (conflicted copy).txt', 'a/b.txt', 'a\\b.md', 'nul\u0000.md', 42, null, ['x']]) {
    assert.throws(
      () => ws.getState(bad),
      (error) => error instanceof MemoError && error.code === 'invalid_document' && error.status === 400,
      'state should reject document ' + JSON.stringify(bad),
    )
    assert.throws(
      () => ws.performAction({ op: 'add', text: 'x', document: bad }),
      (error) => error instanceof MemoError && error.code === 'invalid_document' && error.status === 400,
      'action should reject document ' + JSON.stringify(bad),
    )
  }
  // Safe but unknown files are 404, never read or written. Every other safe
  // existing file is selectable by kind.
  for (const unknown of ['unknown.md', outsideName, '不存在.txt', 'notes.txt.bak']) {
    assert.throws(() => ws.getState(unknown), isMemoError('document_not_found', 404), 'state should not find ' + unknown)
    assert.throws(
      () => ws.performAction({ op: 'add', text: 'x', document: unknown }),
      isMemoError('document_not_found', 404),
      'action should not find ' + unknown,
    )
  }
  const textPreviewState = ws.getState('bad.md')
  assert.equal(textPreviewState.kind, 'text')
  assert.equal(textPreviewState.text, '# bad\n')
  const otherPreviewState = ws.getState('notes.json')
  assert.equal(otherPreviewState.kind, 'other')
  assert.equal(otherPreviewState.readable, true)
  assert.equal(otherPreviewState.text, V3)
  assert.throws(
    () => ws.performAction({ op: 'add', text: 'x', document: 'bad.md' }),
    isMemoError('invalid_operation', 400),
  )
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'x', baseRevision: 'r', document: 'notes.json' }),
    isMemoError('read_only_document', 409),
  )
  // Non-object action bodies are invalid requests (not document lookups).
  for (const badAction of [null, undefined, [], 'add', 42]) {
    assert.throws(() => ws.performAction(badAction), isMemoError('invalid_request', 400))
  }
  assert.equal(fs.readFileSync(outsidePath, 'utf8'), outsideBefore)
  assert.equal(fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8'), memoBefore)
  assert.deepEqual(fs.readdirSync(dir).sort(), before)

  // Creation-side validation: traversal, hidden, conflict-like, non-memo and bad types.
  const invalidNames = [
    '', '   ', null, 123, ['x'], '.', '..',
    `../${escapeName}`, `..\\${escapeName}`, `sub/${escapeName}`, `/tmp/${escapeName}`,
    '.hidden.md', '..hidden', 'bad.json', 'bad.', 'bad.txt.bak', 'notes (conflicted copy).md',
    '笔记 冲突副本.md', 'conflict copy.md', 'bad|name.md', 'bad:name.md', 'bad?.md', 'bad*.md', 'bad<name>.md', 'bad"name.md',
    'CON.md', 'nul', 'COM1.txt', 'LPT9',
  ]
  for (const bad of invalidNames) {
    assert.throws(
      () => ws.createDocument({ name: bad }),
      (error) => error instanceof MemoError && error.code === 'invalid_document_name' && error.status === 400,
      'create should reject name ' + JSON.stringify(bad),
    )
  }
  assert.equal(fs.existsSync(parentEscape), false)
  assert.equal(fs.existsSync(tmpEscape), false)
  assert.equal(fs.existsSync(path.join(dir, 'sub')), false)
  assert.equal(fs.existsSync(path.join(dir, '.hidden.md')), true) // pre-existing hidden file untouched
  assert.deepEqual(fs.readdirSync(dir).sort(), before)

  // Direct validation helpers agree on edge cases and extension defaulting.
  assert.throws(() => normalizeNewDocumentName('../x.md'), isMemoError('invalid_document_name', 400))
  assert.throws(() => validateDocumentRequest('../x.md'), isMemoError('invalid_document', 400))
  assert.equal(normalizeNewDocumentName('  Grocery List  '), 'Grocery List.md')
  assert.equal(normalizeNewDocumentName('Notes.TXT'), 'Notes.TXT')
  assert.equal(normalizeNewDocumentName('v1.2 notes.md'), 'v1.2 notes.md')
  assert.throws(() => normalizeNewDocumentName('v1.2 notes'), isMemoError('invalid_document_name', 400))
  assert.throws(() => normalizeNewDocumentName('a'.repeat(240) + '.md'), isMemoError('invalid_document_name', 400))
  assert.equal(validateDocumentRequest('备忘录.txt'), '备忘录.txt')
  assert.equal(validateDocumentRequest('notes.json'), 'notes.json')
  assert.equal(validateDocumentRequest('report.docx'), 'report.docx')
  assert.throws(() => validateDocumentRequest('.hidden.md'), isMemoError('invalid_document', 400))
})

test('creates new documents from the universal template without overwriting and validates names/titles', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  writeDoc(dir, 'Keep.md', 'KEEP')
  writeDoc(dir, 'Other.txt', 'OTHER')
  fs.mkdirSync(path.join(dir, 'Folder.md'))
  const ws = fixedWorkspace({ folderPath: dir })

  // Existing files (any case), even invalid memo files or directories, are never overwritten.
  assert.throws(() => ws.createDocument({ name: 'Keep.md' }), isMemoError('document_exists', 409))
  assert.throws(() => ws.createDocument({ name: 'keep.MD' }), isMemoError('document_exists', 409))
  assert.throws(() => ws.createDocument({ name: 'Other.txt' }), isMemoError('document_exists', 409))
  assert.throws(() => ws.createDocument({ name: 'Folder.md' }), isMemoError('document_exists', 409))
  assert.equal(fs.readFileSync(path.join(dir, 'Keep.md'), 'utf8'), 'KEEP')
  assert.equal(fs.readFileSync(path.join(dir, 'Other.txt'), 'utf8'), 'OTHER')
  assert.equal(fs.statSync(path.join(dir, 'Folder.md')).isDirectory(), true)

  // Default extension is .md, default title is the filename stem.
  const first = ws.createDocument({ name: 'Grocery List' })
  assert.equal(first.document.name, 'Grocery List.md')
  assert.equal(first.document.displayName, 'Grocery List')
  assert.equal(first.document.title, 'Grocery List')
  assert.equal(first.document.path, path.join(dir, 'Grocery List.md'))
  assert.equal(first.selected, 'Grocery List.md')
  assert.equal(first.selectedDocument.name, 'Grocery List.md')
  assert.equal(Number.isNaN(Date.parse(first.document.modifiedAt)), false)
  const firstText = fs.readFileSync(first.document.path, 'utf8')
  const expectedFirst = renderTemplate({ title: 'Grocery List', now: TEMPLATE_NOW, platform: 'darwin' })
  assert.equal(firstText, expectedFirst)
  assert.deepEqual(analyzeDocument(firstText).counts, { current: 0, completed: 0, changeLog: 1, records: 0 })
  assert.deepEqual(first.documents.map((item) => item.name), ['Grocery List.md', 'Keep.md', 'Other.txt'])

  // Trimming, explicit .TXT, custom title sanitization and title in heading/log.
  const second = ws.createDocument({ name: '  项目计划.TXT  ', title: '  2026 项目计划\n（第一版）  ' })
  assert.equal(second.document.name, '项目计划.TXT')
  assert.equal(second.document.displayName, '项目计划')
  assert.equal(second.document.title, '2026 项目计划 （第一版）')
  const secondText = fs.readFileSync(second.document.path, 'utf8')
  assert.match(secondText, /^# 2026 项目计划 （第一版）\n/)
  assert.match(secondText, /^- 2026-12-20 12:34｜Mac DSH｜创建｜—｜创建共享备忘录文档「2026 项目计划 （第一版）」$/m)
  assert.equal(analyzeDocument(secondText).title, '2026 项目计划 （第一版）')
  assert.equal(analyzeDocument(secondText).counts.changeLog, 1)

  // Default title strips the real extension and handles blank titles.
  const third = ws.createDocument({ name: 'README.TXT' })
  assert.equal(third.document.title, 'README')
  assert.match(fs.readFileSync(third.document.path, 'utf8'), /^# README\n/)
  const fourth = ws.createDocument({ name: '空白标题.md', title: '   \n  ' })
  assert.equal(fourth.document.title, '空白标题')
  const fifth = ws.createDocument({ name: 'title-default.md', title: '' })
  assert.equal(fifth.document.title, 'title-default')
  assert.equal(fs.existsSync(path.join(dir, 'title-default.md')), true)

  // Title validation rejects non-strings and overlong titles without creating files.
  const beforeInvalidTitle = fs.readdirSync(dir).sort()
  assert.throws(() => ws.createDocument({ name: 'bad-title-1.md', title: 42 }), isMemoError('invalid_title', 400))
  assert.throws(() => ws.createDocument({ name: 'bad-title-2.md', title: 'a'.repeat(121) }), isMemoError('invalid_title', 400))
  assert.deepEqual(fs.readdirSync(dir).sort(), beforeInvalidTitle)

  // The refreshed document list contains every created valid document, sorted.
  assert.deepEqual(
    ws.listDocuments().documents.map((item) => item.name),
    ['空白标题.md', '项目计划.TXT', 'Grocery List.md', 'README.TXT', 'title-default.md', 'Keep.md', 'Other.txt'],
  )
  // No temporary/leftover files were left behind.
  assert.equal(fs.readdirSync(dir).some((name) => name.startsWith('.') || name.endsWith('.tmp')), false)

  // The newly created document is immediately selectable and writable.
  const state = ws.getState('Grocery List.md')
  assert.equal(state.selected, 'Grocery List.md')
  assert.equal(state.state.document.counts.changeLog, 1)
  const add = ws.performAction({ op: 'add', text: '牛奶', document: 'Grocery List.md' })
  assert.equal(add.result.id, 'R-20261220-MAC-01')
  assert.deepEqual(add.state.document.counts, { current: 1, completed: 0, changeLog: 2, records: 1 })
  assert.equal(fs.readdirSync(dir).some((name) => name.startsWith('.') || name.endsWith('.tmp')), false)

  // Missing/invalid folders are rejected cleanly; the plugin never creates folders.
  const missingDir = path.join(dir, 'missing-folder')
  const missingWs = fixedWorkspace({ folderPath: missingDir })
  assert.throws(() => missingWs.createDocument({ name: 'x' }), isMemoError('folder_missing', 404))
  assert.equal(fs.existsSync(missingDir), false)
  const fileAsFolder = fixedWorkspace({ folderPath: path.join(dir, 'Keep.md') })
  assert.throws(() => fileAsFolder.createDocument({ name: 'x' }), isMemoError('folder_invalid', 422))

  // Non-object bodies are rejected.
  for (const badBody of [null, [], 'x', 42]) {
    assert.throws(() => ws.createDocument(badBody), isMemoError('invalid_request', 400))
  }
})
