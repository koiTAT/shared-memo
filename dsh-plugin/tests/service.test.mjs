import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  MemoError,
  analyzeDocument,
  planMutation,
} from '../lib/memo.js'
import {
  createMemoService,
  defaultFilePath,
  resolveFilePath,
  scanConflictCopies,
} from '../lib/service.js'
import { V3, makeTempDir } from './fixtures.mjs'

function putDoc(dir, text = V3, name = '备忘录.txt') {
  const file = path.join(dir, name)
  fs.writeFileSync(file, text, 'utf8')
  return file
}

function fixedService(filePath, when = new Date(2026, 11, 20, 12, 34, 0), platform = 'darwin') {
  return createMemoService({ filePath, platform, now: () => new Date(when.getTime()) })
}

test('default paths follow the brief and filePath override expands ~', () => {
  assert.equal(
    defaultFilePath('darwin', '/Users/test'),
    path.join('/Users/test', 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'SharedMemo', '备忘录.txt'),
  )
  assert.equal(defaultFilePath('win32', 'C:\\Users\\test'), path.join('C:\\Users\\test', 'iCloudDrive', 'SharedMemo', '备忘录.txt'))
  assert.equal(resolveFilePath(undefined, { platform: 'darwin', home: '/Users/test' }), defaultFilePath('darwin', '/Users/test'))
  assert.equal(resolveFilePath({ filePath: '' }, { platform: 'darwin', home: '/Users/test' }), defaultFilePath('darwin', '/Users/test'))
  assert.equal(resolveFilePath({ filePath: '~/notes/memo.txt' }, { platform: 'darwin', home: '/Users/test' }), '/Users/test/notes/memo.txt')
  assert.equal(resolveFilePath({ filePath: 'relative/memo.txt' }, { platform: 'darwin', cwd: '/work' }), '/work/relative/memo.txt')
  assert.equal(
    resolveFilePath({ filePath: '/custom/path/not-iCloud.txt' }, { platform: 'darwin', home: '/Users/test' }),
    '/custom/path/not-iCloud.txt',
  )
})

test('reads the latest document and writes add, update and complete directly to the one file', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = putDoc(dir)
  const service = fixedService(file)

  const initial = service.getState()
  assert.equal(initial.path, file)
  assert.equal(initial.exists, true)
  assert.equal(initial.device.id, 'MAC')
  assert.deepEqual(initial.document.counts, { current: 3, completed: 0, changeLog: 4, records: 3 })
  assert.equal(initial.conflictCopies.length, 0)
  assert.match(initial.revision, /^[0-9a-f]{64}$/)

  const add = service.performAction({ op: 'add', text: '新记录一\n第二行', baseRevision: initial.revision })
  assert.equal(add.result.op, 'add')
  assert.equal(add.result.id, 'R-20261220-MAC-01')
  assert.equal(add.result.rebased, false)
  assert.equal(add.state.document.counts.current, 4)
  assert.equal(add.state.document.changeLog.length, 5)
  let text = fs.readFileSync(file, 'utf8')
  assert.match(text, /## 二、当前备忘记录（共 4 条）/)
  assert.match(text, /### R-20261220-MAC-01\n- 新记录一\n- 第二行\n/)
  assert.match(text, /^- 2026-12-20 12:34｜Mac DSH｜新增｜R-20261220-MAC-01｜新记录一 \/ 第二行$/m)

  const update = service.performAction({ op: 'update', id: 'R2', text: '预算改为 150 元', baseRevision: add.state.revision })
  assert.equal(update.result.op, 'update')
  assert.equal(update.result.rebased, false)
  assert.equal(update.state.document.counts.current, 4)
  text = fs.readFileSync(file, 'utf8')
  assert.match(text, /### R2 — 示例项目\n- 关于 示例项目的设置：目前看到的是一个 6 元左右空白的。\n- 图待定，预算问题。\n- 更新（2026-12-20）：预算改为 150 元\n\n### R3/)
  assert.match(text, /^- 2026-12-20 12:34｜Mac DSH｜更新｜R2｜追加更新：预算改为 150 元$/m)

  const done = service.performAction({ op: 'complete', id: 'R2', baseRevision: update.state.revision })
  assert.equal(done.result.op, 'complete')
  assert.equal(done.result.changed, true)
  assert.equal(done.state.document.counts.current, 3)
  assert.equal(done.state.document.counts.completed, 1)
  assert.deepEqual(done.state.document.activeRecords.map((record) => record.id), ['R1', 'R3', 'R-20261220-MAC-01'])
  assert.deepEqual(done.state.document.completedEntries.map((entry) => entry.id), ['R2'])
  assert.equal(done.state.document.completedEntries[0].record, null)
  text = fs.readFileSync(file, 'utf8')
  assert.equal(text.includes('### R2'), false)
  assert.equal(text.includes('预算改为 150 元'), true) // still in the change log summary
  assert.match(text, /## 二、当前备忘记录（共 3 条）\n\n### R1\n/)
  assert.match(text, /### R3 — 示例计划\n- 关于示例计划的设计，其中包含配件、组件。\n- 配件：预算先定在 100 左右。\n- 组件：为定制组件类的。\n- 由于有经验，项目与定制组件可以自己制作。\n\n### R-20261220-MAC-01\n/)
  assert.match(text, /## 四、已完成／已删除\n\n- R2｜完成｜2026-12-20 12:34｜Mac DSH｜示例项目\n\n## 五、/)
  assert.match(text, /^- 2026-12-20 12:34｜Mac DSH｜完成｜R2｜标记为完成$/m)

  const doneAgain = service.performAction({ op: 'complete', id: 'R2', baseRevision: done.state.revision })
  assert.equal(doneAgain.result.alreadyCompleted, true)
  assert.equal(doneAgain.result.changed, false)
  assert.equal(fs.readFileSync(file, 'utf8'), text)
  assert.deepEqual(fs.readdirSync(dir), ['备忘录.txt'])

  assert.throws(
    () => service.performAction({ op: 'update', id: 'R2', text: '已完成后更新', baseRevision: doneAgain.state.revision }),
    (error) => error instanceof MemoError && error.code === 'record_closed' && error.status === 409,
  )
  assert.equal(fs.readFileSync(file, 'utf8'), text)
})

test('re-reads before writing: a stale page revision is rebased onto newer device changes without losing either side', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = putDoc(dir)
  const service = fixedService(file)
  const oldState = service.getState()

  // Another device writes a PC record after the page's last read.
  const remote = planMutation(V3, { op: 'add', text: '远端新增' }, {
    now: new Date(2026, 11, 20, 11, 0, 0),
    platform: 'win32',
  }).nextText
  fs.writeFileSync(file, remote, 'utf8')

  const update = service.performAction({
    op: 'update',
    id: 'R2',
    text: '本机更新',
    baseRevision: oldState.revision,
  })
  assert.equal(update.result.rebased, true)
  assert.equal(update.state.document.counts.current, 4)
  let text = fs.readFileSync(file, 'utf8')
  assert.match(text, /### R-20261220-PC-01\n- 远端新增\n/)
  assert.match(text, /### R2 — 示例项目[\s\S]*?- 更新（2026-12-20）：本机更新/)
  assert.match(text, /^- 2026-12-20 11:00｜Windows DSH｜新增｜R-20261220-PC-01｜远端新增$/m)
  assert.match(text, /^- 2026-12-20 12:34｜Mac DSH｜更新｜R2｜追加更新：本机更新（写入前已重读合并最新版）$/m)

  // A competing MAC add occupies MAC-01; the next add rebases and takes MAC-02.
  const current = fs.readFileSync(file, 'utf8')
  const competing = planMutation(current, { op: 'add', text: '另一台 Mac 的记录' }, {
    now: new Date(2026, 11, 20, 11, 30, 0),
    platform: 'darwin',
  }).nextText
  fs.writeFileSync(file, competing, 'utf8')
  const add = service.performAction({
    op: 'add',
    text: '本机新增',
    baseRevision: update.state.revision,
  })
  assert.equal(add.result.rebased, true)
  assert.equal(add.result.id, 'R-20261220-MAC-02')
  text = fs.readFileSync(file, 'utf8')
  assert.match(text, /### R-20261220-MAC-01\n- 另一台 Mac 的记录\n/)
  assert.match(text, /### R-20261220-MAC-02\n- 本机新增\n/)
  assert.match(text, /^- 2026-12-20 12:34｜Mac DSH｜新增｜R-20261220-MAC-02｜本机新增（写入前已重读合并最新版）$/m)
  const doc = analyzeDocument(text)
  assert.equal(doc.counts.current, 6)
  assert.equal(doc.changeLog.length, 8)
})

test('a stale completion is blocked instead of silently deleting an unseen update', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = putDoc(dir)
  const service = fixedService(file)
  const oldState = service.getState()

  // Another device appends an update to R2 after this page last read it.
  const remote = planMutation(V3, { op: 'update', id: 'R2', text: '另一台设备刚补充的更新' }, {
    now: new Date(2026, 11, 20, 11, 10, 0),
    platform: 'win32',
  }).nextText
  fs.writeFileSync(file, remote, 'utf8')

  assert.throws(
    () => service.performAction({ op: 'complete', id: 'R2', baseRevision: oldState.revision }),
    (error) => error instanceof MemoError && error.code === 'document_changed' && error.status === 409,
  )
  assert.equal(fs.readFileSync(file, 'utf8'), remote)
  assert.match(fs.readFileSync(file, 'utf8'), /更新（2026-12-20）：另一台设备刚补充的更新/)

  // After reloading, the same confirmation succeeds against the fresh revision.
  const fresh = service.getState()
  const done = service.performAction({ op: 'complete', id: 'R2', baseRevision: fresh.revision })
  assert.equal(done.result.changed, true)
  assert.equal(done.state.document.counts.current, 2)
  assert.equal(done.state.document.completedEntries[0].id, 'R2')
})

test('conflict copies are detected, prompt with an acknowledgement token, and never merged or overwritten blindly', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = putDoc(dir)
  const copyName = '备忘录 (conflicted copy).txt'
  const copyPath = path.join(dir, copyName)
  const copyText = planMutation(V3, { op: 'add', text: '副本里的记录' }, {
    now: new Date(2026, 11, 20, 11, 5, 0),
    platform: 'darwin',
  }).nextText // occupies R-20261220-MAC-01
  fs.writeFileSync(copyPath, copyText, 'utf8')
  fs.writeFileSync(path.join(dir, '无关备份.txt'), 'not a conflict copy', 'utf8')
  const service = fixedService(file)

  const state = service.getState()
  assert.equal(state.conflictCopies.length, 1)
  assert.equal(state.conflictCopies[0].name, copyName)
  assert.equal(state.conflictCopies[0].path, copyPath)
  assert.equal(scanConflictCopies(file).token.length, 32)

  let firstError = null
  try {
    service.performAction({ op: 'add', text: '主文档新增', baseRevision: state.revision })
  } catch (error) {
    firstError = error
  }
  assert.ok(firstError instanceof MemoError)
  assert.equal(firstError.code, 'conflict_copies')
  assert.equal(firstError.status, 409)
  assert.equal(firstError.details.conflictCopies.length, 1)
  assert.match(firstError.details.ackToken, /^[0-9a-f]{32}$/)
  assert.equal(fs.readFileSync(file, 'utf8'), V3)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), copyText)

  assert.throws(
    () => service.performAction({ op: 'add', text: '主文档新增', baseRevision: state.revision, ackToken: 'wrong-token' }),
    (error) => error.code === 'conflict_copies',
  )
  assert.equal(fs.readFileSync(file, 'utf8'), V3)

  const accepted = service.performAction({
    op: 'add',
    text: '主文档新增',
    baseRevision: state.revision,
    ackToken: firstError.details.ackToken,
  })
  assert.equal(accepted.result.id, 'R-20261220-MAC-02')
  assert.equal(accepted.state.conflictCopies.length, 1)
  assert.equal(accepted.state.conflictCopies[0].name, copyName)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), copyText)
  const text = fs.readFileSync(file, 'utf8')
  assert.match(text, /### R-20261220-MAC-02\n- 主文档新增\n/)
  assert.match(text, /^- 2026-12-20 12:34｜Mac DSH｜新增｜R-20261220-MAC-02｜主文档新增（存在冲突副本，已确认仅写入主文档）$/m)
  assert.equal(scanConflictCopies(file).copies.length, 1)
})

test('missing or incompatible files produce clear errors, write nothing, and create no replacement document', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const missing = path.join(dir, '备忘录.txt')
  const service = fixedService(missing)
  assert.throws(() => service.getState(), (error) => error.code === 'missing_file' && error.status === 404 && error.details.path === missing)
  assert.throws(() => service.performAction({ op: 'add', text: 'x' }), (error) => error.code === 'missing_file')
  assert.equal(fs.existsSync(missing), false)
  assert.deepEqual(fs.readdirSync(dir), [])

  const badFile = path.join(dir, 'bad.txt')
  fs.writeFileSync(badFile, '# 空文档\n', 'utf8')
  const badService = fixedService(badFile)
  assert.throws(() => badService.getState(), (error) => error.code === 'incompatible' && error.status === 422)
  assert.throws(() => badService.performAction({ op: 'add', text: 'x' }), (error) => error.code === 'incompatible')
  assert.equal(fs.readFileSync(badFile, 'utf8'), '# 空文档\n')
})

test('a read-only directory fails cleanly without changing the document', (t) => {
  const dir = makeTempDir()
  t.after(() => {
    try { fs.chmodSync(dir, 0o700) } catch { /* already restored */ }
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const file = putDoc(dir)
  fs.chmodSync(file, 0o600)
  fs.chmodSync(dir, 0o500)
  const service = fixedService(file)
  // Running as a user who can still write (for example root) skips the assertion.
  let writable = true
  try {
    fs.accessSync(dir, fs.constants.W_OK)
  } catch {
    writable = false
  }
  if (!writable) {
    assert.throws(
      () => service.performAction({ op: 'update', id: 'R1', text: '不能写入' }),
      (error) => error.code === 'write_failed' && error.status === 500,
    )
    assert.equal(fs.readFileSync(file, 'utf8'), V3)
    assert.deepEqual(fs.readdirSync(dir), ['备忘录.txt'])
  }
})
