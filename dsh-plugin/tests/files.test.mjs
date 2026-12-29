import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { MemoError, analyzeDocument, formatLocalStamp } from '../lib/memo.js'
import { MAX_READ_BYTES } from '../lib/service.js'
import { MAX_OTHER_PREVIEW_BYTES } from '../lib/files.js'
import { createMemoWorkspace } from '../lib/workspace.js'
import {
  TEMPLATE_NOW,
  V3,
  makeTempDir,
  templateDoc,
  wPara,
  writeDoc,
  writeDocx,
} from './fixtures.mjs'

function isMemoError(code, status) {
  return (error) => error instanceof MemoError && error.code === code && error.status === status
}

function fixedWorkspace(dir) {
  return createMemoWorkspace({ folderPath: dir }, {
    platform: 'darwin',
    now: () => new Date(TEMPLATE_NOW.getTime()),
  })
}

test('plain-text files are readable and editable via save_text with exact raw UTF-8 bytes', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const notesPath = path.join(dir, 'notes.txt')
  const original = '\uFEFF第一行\r\nsecond line\r\n尾部无换行'
  fs.writeFileSync(notesPath, original, 'utf8')
  const memoPath = writeDoc(dir, '备忘录.txt', V3)
  const memoBefore = fs.readFileSync(memoPath, 'utf8')
  const ws = fixedWorkspace(dir)

  const state = ws.getState('notes.txt')
  assert.equal(state.kind, 'text')
  assert.equal(state.selected, 'notes.txt')
  assert.equal(state.selectedDocument.kind, 'text')
  assert.equal(state.document.name, 'notes.txt')
  assert.equal(state.document.kind, 'text')
  assert.equal(state.document.displayName, 'notes')
  assert.equal(state.document.path, notesPath)
  assert.equal(state.document.size, Buffer.byteLength(original, 'utf8'))
  assert.equal(state.text, original)
  assert.match(state.revision, /^[0-9a-f]{64}$/)
  assert.equal(state.size, Buffer.byteLength(original, 'utf8'))
  assert.equal(state.modifiedAt, state.document.modifiedAt)
  assert.deepEqual(state.conflictCopies, [])
  assert.equal(state.readAt, TEMPLATE_NOW.toISOString())
  assert.equal(state.device.id, 'MAC')
  assert.equal(state.device.label, 'Mac DSH')
  assert.deepEqual(state.documents.map((item) => item.name), ['备忘录.txt', 'notes.txt'])
  assert.equal(state.documents[1].kind, 'text')

  const nextText = '改为新内容\n保留 LF\n'
  const saved = ws.performAction({ op: 'save_text', text: nextText, baseRevision: state.revision, document: 'notes.txt' })
  assert.equal(saved.kind, 'text')
  assert.equal(saved.result.op, 'save_text')
  assert.equal(saved.result.changed, true)
  assert.equal(saved.result.name, 'notes.txt')
  assert.equal(saved.result.time, formatLocalStamp(TEMPLATE_NOW))
  assert.equal(saved.result.device, 'Mac DSH')
  assert.equal(saved.selected, 'notes.txt')
  assert.equal(saved.text, nextText)
  assert.equal(saved.revision, saved.result.revision)
  assert.notEqual(saved.revision, state.revision)
  assert.equal(fs.readFileSync(notesPath, 'utf8'), nextText)
  assert.equal(fs.readFileSync(notesPath).toString('utf8'), nextText)
  assert.equal(saved.document.kind, 'text')
  assert.equal(saved.size, Buffer.byteLength(nextText, 'utf8'))
  assert.deepEqual(saved.documents.map((item) => item.name), ['备忘录.txt', 'notes.txt'])
  assert.equal(fs.readFileSync(memoPath, 'utf8'), memoBefore, 'text save must not touch other files')
  assert.equal(analyzeDocument(fs.readFileSync(memoPath, 'utf8')).counts.current, 3)

  // Saving an empty string is a valid plain-text edit.
  const emptied = ws.performAction({ op: 'save_text', text: '', baseRevision: saved.revision, document: 'notes.txt' })
  assert.equal(emptied.text, '')
  assert.equal(fs.readFileSync(notesPath).length, 0)
  assert.equal(ws.getState('notes.txt').text, '')
  assert.equal(ws.getState('notes.txt').revision, emptied.revision)
})

test('save_text rejects stale revisions, malformed input and wrong file kinds without writing', (t) => {
  const dir = makeTempDir()
  const escapeName = `shm-text-escape-${process.pid}-${Date.now()}.md`
  const escapePath = path.join(path.dirname(dir), escapeName)
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    try { fs.rmSync(escapePath, { force: true }) } catch { /* ignore */ }
  })
  const notesPath = writeDoc(dir, 'notes.md', 'one')
  const memoPath = writeDoc(dir, 'memo.txt', V3)
  const docxPath = writeDocx(dir, 'doc.docx', wPara('标题', { style: 'Heading1' }) + wPara('正文'))
  const otherPath = writeDoc(dir, 'data.json', '{"a":1}\n')
  const memoBefore = fs.readFileSync(memoPath, 'utf8')
  const docxBefore = fs.readFileSync(docxPath)
  const otherBefore = fs.readFileSync(otherPath, 'utf8')
  const ws = fixedWorkspace(dir)

  const initial = ws.getState('notes.md')
  assert.equal(initial.kind, 'text')
  assert.equal(initial.text, 'one')

  // External edit makes the page revision stale: refuse, never overwrite.
  fs.writeFileSync(notesPath, 'external edit', 'utf8')
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'mine', baseRevision: initial.revision, document: 'notes.md' }),
    (error) => error instanceof MemoError
      && error.code === 'revision_conflict'
      && error.status === 409
      && error.details.path === notesPath
      && typeof error.details.currentRevision === 'string',
  )
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'external edit')

  const fresh = ws.getState('notes.md')
  assert.equal(fresh.text, 'external edit')
  assert.notEqual(fresh.revision, initial.revision)

  // Required revision and basic text validation.
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'x', document: 'notes.md' }),
    isMemoError('revision_required', 400),
  )
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'x', baseRevision: '', document: 'notes.md' }),
    isMemoError('revision_required', 400),
  )
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 42, baseRevision: fresh.revision, document: 'notes.md' }),
    isMemoError('invalid_text', 400),
  )
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'bad\u0000text', baseRevision: fresh.revision, document: 'notes.md' }),
    isMemoError('invalid_text', 400),
  )
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'x'.repeat(MAX_READ_BYTES + 1), baseRevision: fresh.revision, document: 'notes.md' }),
    isMemoError('file_too_large', 422),
  )
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'external edit')

  // Conflict copy acknowledgement flow for text saves.
  fs.writeFileSync(path.join(dir, 'notes (conflicted copy).md'), 'COPY', 'utf8')
  const withCopy = ws.getState('notes.md')
  assert.equal(withCopy.kind, 'text')
  assert.equal(withCopy.conflictCopies.length, 1)
  assert.equal(withCopy.conflictCopies[0].name, 'notes (conflicted copy).md')

  let conflictError = null
  try {
    ws.performAction({ op: 'save_text', text: 'mine', baseRevision: withCopy.revision, document: 'notes.md' })
  } catch (error) {
    conflictError = error
  }
  assert.ok(conflictError instanceof MemoError)
  assert.equal(conflictError.code, 'conflict_copies')
  assert.equal(conflictError.status, 409)
  assert.equal(conflictError.details.conflictCopies.length, 1)
  assert.match(conflictError.details.ackToken, /^[0-9a-f]{32}$/)
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'external edit')
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'mine', baseRevision: withCopy.revision, ackToken: 'wrong', document: 'notes.md' }),
    isMemoError('conflict_copies', 409),
  )
  const accepted = ws.performAction({
    op: 'save_text', text: 'mine', baseRevision: withCopy.revision, ackToken: conflictError.details.ackToken, document: 'notes.md',
  })
  assert.equal(accepted.kind, 'text')
  assert.equal(accepted.text, 'mine')
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'mine')
  assert.equal(fs.readFileSync(path.join(dir, 'notes (conflicted copy).md'), 'utf8'), 'COPY')
  assert.equal(accepted.conflictCopies.length, 1)

  // A stale revision is still rejected even with the right ack token.
  assert.throws(
    () => ws.performAction({
      op: 'save_text', text: 'stale', baseRevision: withCopy.revision, ackToken: conflictError.details.ackToken, document: 'notes.md',
    }),
    isMemoError('revision_conflict', 409),
  )
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'mine')

  // Wrong file kinds / operations fail cleanly and never write.
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'x', baseRevision: 'r', document: 'memo.txt' }),
    isMemoError('invalid_operation', 400),
  )
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'x', baseRevision: 'r', document: 'doc.docx' }),
    isMemoError('read_only_document', 409),
  )
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'x', baseRevision: 'r', document: 'data.json' }),
    isMemoError('read_only_document', 409),
  )
  assert.throws(
    () => ws.performAction({ op: 'add', text: 'x', document: 'notes.md' }),
    isMemoError('invalid_operation', 400),
  )
  assert.throws(
    () => ws.performAction({ op: 'add', text: 'x', document: 'doc.docx' }),
    isMemoError('read_only_document', 409),
  )
  assert.throws(
    () => ws.performAction({ op: 'add', text: 'x', document: 'data.json' }),
    isMemoError('read_only_document', 409),
  )
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'x', baseRevision: 'r', document: 'unknown.md' }),
    isMemoError('document_not_found', 404),
  )
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'x', baseRevision: 'r', document: '../' + escapeName }),
    isMemoError('invalid_document', 400),
  )
  assert.equal(fs.existsSync(escapePath), false)
  assert.equal(fs.readFileSync(memoPath, 'utf8'), memoBefore)
  assert.equal(fs.readFileSync(docxPath).equals(docxBefore), true)
  assert.equal(fs.readFileSync(otherPath, 'utf8'), otherBefore)
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'mine')
})

test('non-UTF-8, binary and oversized .txt/.md files stay listed as text but fail cleanly on read/save', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const latinPath = path.join(dir, 'latin.txt')
  const bytes = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]) // "café" in Latin-1, invalid UTF-8
  fs.writeFileSync(latinPath, bytes)
  const latinBefore = Buffer.from(bytes)
  const nulPath = path.join(dir, 'binary.md')
  const nulBytes = Buffer.from('abc\u0000def', 'utf8')
  fs.writeFileSync(nulPath, nulBytes)
  const nulBefore = Buffer.from(nulBytes)
  const hugePath = path.join(dir, 'huge.txt')
  fs.writeFileSync(hugePath, 'a', 'utf8')
  fs.truncateSync(hugePath, MAX_READ_BYTES + 1)
  const ws = fixedWorkspace(dir)

  const listing = ws.listDocuments()
  assert.deepEqual(listing.documents.map((item) => [item.name, item.kind]), [
    ['binary.md', 'text'],
    ['huge.txt', 'text'],
    ['latin.txt', 'text'],
  ])
  assert.equal(listing.selected, null)

  for (const name of ['latin.txt', 'binary.md']) {
    assert.throws(() => ws.getState(name), isMemoError('text_not_utf8', 422))
    assert.throws(
      () => ws.performAction({ op: 'save_text', text: 'x', baseRevision: 'r', document: name }),
      isMemoError('text_not_utf8', 422),
    )
  }
  assert.equal(fs.readFileSync(latinPath).equals(latinBefore), true)
  assert.equal(fs.readFileSync(nulPath).equals(nulBefore), true)

  assert.throws(() => ws.getState('huge.txt'), isMemoError('file_too_large', 422))
  assert.throws(
    () => ws.performAction({ op: 'save_text', text: 'x', baseRevision: 'r', document: 'huge.txt' }),
    isMemoError('file_too_large', 422),
  )
  assert.equal(fs.statSync(hugePath).size, MAX_READ_BYTES + 1)
})

test('other files get bounded UTF-8 previews or an explicit unsupported state; docx state is read-only preview', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  writeDoc(dir, 'config.yaml', 'name: demo\nitems:\n  - one\n  - two\n')
  writeDoc(dir, 'empty.log', '')
  writeDoc(dir, 'data.json', '{"ok":true}\n')
  const bigLines = Array.from({ length: 20000 }, (_, index) => `row-${index},value-${index}`).join('\n') + '\n'
  writeDoc(dir, 'big.csv', bigLines)
  fs.writeFileSync(path.join(dir, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02]))
  fs.writeFileSync(path.join(dir, 'legacy.bin'), Buffer.from([0x63, 0xff, 0xfe, 0x0a]))
  const docxPath = writeDocx(dir, 'notes.docx', wPara('预览标题', { style: 'Heading1' }) + wPara('预览正文'))
  const badDocxPath = path.join(dir, 'bad.docx')
  fs.writeFileSync(badDocxPath, Buffer.from('not a zip'))
  const docxBefore = fs.readFileSync(docxPath)
  const ws = fixedWorkspace(dir)

  const yaml = ws.getState('config.yaml')
  assert.equal(yaml.kind, 'other')
  assert.equal(yaml.readable, true)
  assert.equal(yaml.reason, null)
  assert.equal(yaml.text, 'name: demo\nitems:\n  - one\n  - two\n')
  assert.equal(yaml.truncated, false)
  assert.equal(yaml.document.kind, 'other')
  assert.equal(yaml.document.displayName, 'config')
  assert.equal(yaml.selected, 'config.yaml')
  assert.equal(yaml.size, Buffer.byteLength(yaml.text, 'utf8'))
  assert.equal(yaml.readAt, TEMPLATE_NOW.toISOString())
  assert.equal(yaml.device.label, 'Mac DSH')

  const json = ws.getState('data.json')
  assert.equal(json.kind, 'other')
  assert.equal(json.readable, true)
  assert.equal(json.text, '{"ok":true}\n')

  const empty = ws.getState('empty.log')
  assert.equal(empty.kind, 'other')
  assert.equal(empty.readable, true)
  assert.equal(empty.text, '')
  assert.equal(empty.truncated, false)

  const big = ws.getState('big.csv')
  assert.equal(big.kind, 'other')
  assert.equal(big.readable, true)
  assert.equal(big.truncated, true)
  assert.equal(big.reason, 'truncated')
  assert.ok(big.text.length > 200000 && big.text.length <= MAX_OTHER_PREVIEW_BYTES)
  assert.ok(big.text.startsWith('row-0,value-0\nrow-1'))
  assert.equal(big.document.size, Buffer.byteLength(bigLines, 'utf8'))

  const image = ws.getState('image.png')
  assert.equal(image.kind, 'other')
  assert.equal(image.readable, false)
  assert.equal(image.reason, 'binary')
  assert.equal(image.text, '')
  assert.equal(image.document.kind, 'other')

  const legacy = ws.getState('legacy.bin')
  assert.equal(legacy.kind, 'other')
  assert.equal(legacy.readable, false)
  assert.equal(legacy.reason, 'not_utf8')
  assert.equal(legacy.text, '')

  const docx = ws.getState('notes.docx')
  assert.equal(docx.kind, 'docx')
  assert.equal(docx.document.kind, 'docx')
  assert.equal(docx.document.name, 'notes.docx')
  assert.equal(docx.title, '预览标题')
  assert.equal(docx.text, '# 预览标题\n\n预览正文')
  assert.equal(docx.truncated, false)
  assert.deepEqual(docx.counts, { headings: 1, paragraphs: 1, lists: 0, tableRows: 0 })
  assert.equal(docx.selected, 'notes.docx')
  assert.equal(docx.readAt, TEMPLATE_NOW.toISOString())
  assert.equal(docx.device.label, 'Mac DSH')
  assert.equal(fs.readFileSync(docxPath).equals(docxBefore), true)

  assert.throws(() => ws.getState('bad.docx'), isMemoError('invalid_docx', 422))
  for (const name of ['notes.docx', 'bad.docx', 'config.yaml', 'image.png']) {
    assert.throws(
      () => ws.performAction({ op: 'add', text: 'x', document: name }),
      isMemoError('read_only_document', 409),
      name + ' must stay read-only',
    )
    assert.throws(
      () => ws.performAction({ op: 'save_text', text: 'x', baseRevision: 'r', document: name }),
      isMemoError('read_only_document', 409),
      name + ' must stay read-only',
    )
  }
  assert.equal(fs.readFileSync(docxPath).equals(docxBefore), true)
  assert.equal(fs.readFileSync(badDocxPath, 'utf8'), 'not a zip')
  assert.equal(fs.readFileSync(path.join(dir, 'config.yaml'), 'utf8'), 'name: demo\nitems:\n  - one\n  - two\n')

  // With no valid memo in the folder, default selection errors but explicit
  // text/docx/other files remain selectable and listed.
  const noMemoDir = makeTempDir()
  t.after(() => fs.rmSync(noMemoDir, { recursive: true, force: true }))
  writeDocx(noMemoDir, 'only.docx', wPara('仅文档', { style: 'Heading1' }))
  writeDoc(noMemoDir, 'only.yaml', 'a: 1\n')
  const noMemoWs = fixedWorkspace(noMemoDir)
  assert.throws(() => noMemoWs.getState(), isMemoError('missing_file', 404))
  const noMemoState = noMemoWs.getState('only.yaml')
  assert.equal(noMemoState.kind, 'other')
  assert.equal(noMemoState.readable, true)
  assert.equal(noMemoWs.getState('only.docx').kind, 'docx')
  assert.deepEqual(noMemoWs.listDocuments().documents.map((item) => [item.name, item.kind]), [
    ['only.docx', 'docx'],
    ['only.yaml', 'other'],
  ])
})
