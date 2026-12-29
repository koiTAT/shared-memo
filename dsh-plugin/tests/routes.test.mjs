import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { apply } from '../index.js'
import { analyzeDocument } from '../lib/memo.js'
import { V3, makeTempDir, templateDoc, wPara, wTable, writeDocx } from './fixtures.mjs'

function startHarness(config) {
  const routes = new Map()
  const disposers = []
  const ctx = {
    webServer: {
      register(route) {
        assert.equal(routes.has(route.path), false, 'route must be unique')
        routes.set(route.path, route)
        return () => { routes.delete(route.path) }
      },
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    logger: { info() {}, warn() {} },
  }
  apply(ctx, typeof config === 'string' ? { filePath: config } : config)
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname
    const route = routes.get(pathname)
    if (!route) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
      return
    }
    try {
      await route.handler(req, res)
    } catch (error) {
      if (!res.headersSent) res.writeHead(500)
      res.end(String(error))
    }
  })
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    while (disposers.length > 0) disposers.pop()()
  }
  return { routes, server, dispose }
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return `http://127.0.0.1:${address.port}`
}

async function postAction(base, body, extraHeaders = {}) {
  return fetch(base + '/shared-memo/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function postDocument(base, body, extraHeaders = {}) {
  return fetch(base + '/shared-memo/documents', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

test('registers authenticated routes and performs the full read/add/update/complete flow over HTTP', async (t) => {
  const dir = makeTempDir()
  const file = path.join(dir, '备忘录.txt')
  fs.writeFileSync(file, V3, 'utf8')
  const harness = startHarness(file)
  const base = await listen(harness.server)
  t.after(async () => {
    harness.dispose()
    await new Promise((resolve) => harness.server.close(resolve))
    fs.rmSync(dir, { recursive: true, force: true })
  })

  assert.deepEqual([...harness.routes.keys()].sort(), ['/shared-memo/action', '/shared-memo/documents', '/shared-memo/import-docx', '/shared-memo/state'])
  for (const route of harness.routes.values()) {
    assert.equal(route.kind, 'exact')
    assert.equal(route.auth, 'required')
  }

  let response = await fetch(base + '/shared-memo/state')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  let payload = await response.json()
  assert.equal(payload.ok, true)
  assert.deepEqual(payload.state.document.counts, { current: 3, completed: 0, changeLog: 4, records: 3 })
  assert.equal(payload.state.path, file)

  const add = await postAction(base, { op: 'add', text: 'HTTP 新增', baseRevision: payload.state.revision })
  assert.equal(add.status, 200)
  payload = await add.json()
  assert.equal(payload.ok, true)
  assert.match(payload.result.id, /^R-\d{8}-MAC-\d{2}$/)
  assert.equal(payload.state.document.counts.current, 4)
  let text = fs.readFileSync(file, 'utf8')
  assert.match(text, /## 二、当前备忘记录（共 4 条）/)
  assert.match(text, /### R-\d{8}-MAC-\d{2}\n- HTTP 新增\n/)

  const update = await postAction(base, { op: 'update', id: 'R2', text: 'HTTP 更新', baseRevision: payload.state.revision })
  assert.equal(update.status, 200)
  payload = await update.json()
  assert.equal(payload.state.document.activeRecords.find((record) => record.id === 'R2').items.at(-1).text, 'HTTP 更新')
  assert.equal(payload.state.document.changeLog.length, 6)

  const complete = await postAction(base, { op: 'complete', id: 'R2', baseRevision: payload.state.revision })
  assert.equal(complete.status, 200)
  payload = await complete.json()
  assert.equal(payload.result.op, 'complete')
  assert.equal(payload.state.document.counts.current, 3)
  assert.equal(payload.state.document.counts.completed, 1)
  assert.equal(payload.state.document.activeRecords.some((record) => record.id === 'R2'), false)
  assert.equal(payload.state.document.completedEntries[0].id, 'R2')
  text = fs.readFileSync(file, 'utf8')
  assert.equal(text.includes('### R2'), false)
  assert.match(text, /## 四、已完成／已删除\n\n- R2｜完成｜\d{4}-\d{2}-\d{2} \d{2}:\d{2}｜Mac DSH｜示例项目\n/)

  const again = await postAction(base, { op: 'complete', id: 'R2', baseRevision: payload.state.revision })
  const againPayload = await again.json()
  assert.equal(again.status, 200)
  assert.equal(againPayload.result.alreadyCompleted, true)
  assert.equal(fs.readFileSync(file, 'utf8'), text)

  // A conflict copy forces another write to wait for an acknowledgement.
  fs.writeFileSync(path.join(dir, '备忘录 (conflicted copy).txt'), V3, 'utf8')
  const blocked = await postAction(base, { op: 'add', text: '冲突确认后写入', baseRevision: againPayload.state.revision })
  assert.equal(blocked.status, 409)
  const blockedPayload = await blocked.json()
  assert.equal(blockedPayload.ok, false)
  assert.equal(blockedPayload.code, 'conflict_copies')
  assert.equal(blockedPayload.conflictCopies.length, 1)
  assert.match(blockedPayload.ackToken, /^[0-9a-f]{32}$/)
  assert.equal(fs.readFileSync(file, 'utf8'), text)

  const accepted = await postAction(base, {
    op: 'add',
    text: '冲突确认后写入',
    baseRevision: againPayload.state.revision,
    ackToken: blockedPayload.ackToken,
  })
  assert.equal(accepted.status, 200)
  const acceptedPayload = await accepted.json()
  assert.equal(acceptedPayload.state.document.counts.current, 4)
  assert.equal(acceptedPayload.state.conflictCopies.length, 1)
  assert.match(fs.readFileSync(file, 'utf8'), /- 冲突确认后写入/)

  // Unloading removes both routes without touching the document.
  const beforeUnload = fs.readFileSync(file, 'utf8')
  harness.dispose()
  assert.equal(harness.routes.size, 0)
  const afterUnload = await fetch(base + '/shared-memo/state')
  assert.equal(afterUnload.status, 404)
  assert.equal(fs.readFileSync(file, 'utf8'), beforeUnload)
})

test('returns precise HTTP errors without modifying the document', async (t) => {
  const dir = makeTempDir()
  const file = path.join(dir, '备忘录.txt')
  fs.writeFileSync(file, V3, 'utf8')
  const harness = startHarness(file)
  const base = await listen(harness.server)
  t.after(async () => {
    harness.dispose()
    await new Promise((resolve) => harness.server.close(resolve))
    fs.rmSync(dir, { recursive: true, force: true })
  })

  let response = await fetch(base + '/shared-memo/state', { method: 'POST' })
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'GET')

  response = await fetch(base + '/shared-memo/action')
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'POST')

  response = await fetch(base + '/shared-memo/action', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: JSON.stringify({ op: 'add', text: 'x' }),
  })
  assert.equal(response.status, 415)
  assert.equal((await response.json()).code, 'unsupported_media_type')

  response = await postAction(base, '{not json')
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'invalid_json')

  response = await postAction(base, { op: 'add', text: '' })
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'text_required')

  response = await postAction(base, { op: 'complete', id: 'R99' })
  assert.equal(response.status, 404)
  assert.equal((await response.json()).code, 'record_not_found')

  response = await postAction(base, { op: 'add', text: 'x'.repeat(20_001) })
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'text_too_long')

  response = await fetch(base + '/shared-memo/state')
  assert.equal(response.status, 200)
  assert.equal(fs.readFileSync(file, 'utf8'), V3)
  assert.deepEqual(fs.readdirSync(dir), ['备忘录.txt'])
})

test('reports a missing configured document as JSON 404', async (t) => {
  const dir = makeTempDir()
  const missing = path.join(dir, '不存在.txt')
  const harness = startHarness(missing)
  const base = await listen(harness.server)
  t.after(async () => {
    harness.dispose()
    await new Promise((resolve) => harness.server.close(resolve))
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const response = await fetch(base + '/shared-memo/state')
  assert.equal(response.status, 404)
  const payload = await response.json()
  assert.equal(payload.ok, false)
  assert.equal(payload.code, 'missing_file')
  assert.equal(payload.path, missing)
  assert.equal(fs.existsSync(missing), false)
})

test('multi-document state/action routes select per document, isolate writes, and create documents without overwriting', async (t) => {
  const dir = makeTempDir()
  const escapeName = `shm-route-escape-${process.pid}-${Date.now()}.md`
  const escapedPath = path.join(path.dirname(dir), escapeName)
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    try { fs.rmSync(escapedPath, { force: true }) } catch { /* ignore */ }
  })
  const memoFile = path.join(dir, '备忘录.txt')
  const faqFile = path.join(dir, '示例 FAQ.md')
  fs.writeFileSync(memoFile, V3, 'utf8')
  fs.writeFileSync(faqFile, templateDoc('示例 FAQ'), 'utf8')
  fs.writeFileSync(path.join(dir, 'broken.md'), '# broken\n', 'utf8')
  fs.writeFileSync(path.join(dir, '.hidden.md'), V3, 'utf8')

  const harness = startHarness({ folderPath: dir })
  const base = await listen(harness.server)
  t.after(async () => {
    harness.dispose()
    await new Promise((resolve) => harness.server.close(resolve))
  })

  assert.deepEqual([...harness.routes.keys()].sort(), ['/shared-memo/action', '/shared-memo/documents', '/shared-memo/import-docx', '/shared-memo/state'])
  for (const route of harness.routes.values()) {
    assert.equal(route.kind, 'exact')
    assert.equal(route.auth, 'required')
  }

  // State without a document: default is 备忘录.txt; list excludes invalid/hidden/conflict files.
  let response = await fetch(base + '/shared-memo/state')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  let payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.selected, '备忘录.txt')
  assert.equal(payload.selectedDocument.name, '备忘录.txt')
  assert.deepEqual(payload.documents.map((doc) => doc.name), ['备忘录.txt', '示例 FAQ.md', 'broken.md'])
  assert.equal(payload.state.name, '备忘录.txt')
  assert.equal(payload.state.displayName, '备忘录')
  assert.equal(payload.state.path, memoFile)
  assert.deepEqual(payload.state.document.counts, { current: 3, completed: 0, changeLog: 4, records: 3 })
  const memoRevision = payload.state.revision
  const memoInitial = fs.readFileSync(memoFile, 'utf8')
  const faqInitial = fs.readFileSync(faqFile, 'utf8')

  // State for an explicitly selected document.
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('示例 FAQ.md'))
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.selected, '示例 FAQ.md')
  assert.equal(payload.selectedDocument.displayName, '示例 FAQ')
  assert.equal(payload.state.path, faqFile)
  assert.equal(payload.state.name, '示例 FAQ.md')
  assert.equal(payload.state.document.title, '示例 FAQ')
  assert.deepEqual(payload.state.document.counts, { current: 0, completed: 0, changeLog: 1, records: 0 })
  assert.deepEqual(payload.documents.map((doc) => doc.name), ['备忘录.txt', '示例 FAQ.md', 'broken.md'])
  const faqRevision = payload.state.revision

  // Action with `document` targets only that document.
  let result = await postAction(base, {
    op: 'add', text: 'HTTP FAQ 新增', document: '示例 FAQ.md', baseRevision: faqRevision,
  })
  assert.equal(result.status, 200)
  payload = await result.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.selected, '示例 FAQ.md')
  assert.equal(payload.state.name, '示例 FAQ.md')
  assert.equal(payload.state.path, faqFile)
  assert.match(payload.result.id, /^R-\d{8}-MAC-\d{2}$/)
  const faqNewId = payload.result.id
  assert.equal(payload.state.document.counts.current, 1)
  assert.equal(payload.state.document.counts.changeLog, 2)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoInitial, '备忘录.txt must not change when acting on FAQ')
  assert.match(fs.readFileSync(faqFile, 'utf8'), new RegExp('### ' + faqNewId + '\\n- HTTP FAQ 新增'))
  const faqRevisionAfterAdd = payload.state.revision
  const faqAfterAdd = fs.readFileSync(faqFile, 'utf8')

  // Action without `document` keeps the legacy behaviour and targets the default document.
  result = await postAction(base, { op: 'add', text: 'HTTP 默认新增', baseRevision: memoRevision })
  assert.equal(result.status, 200)
  payload = await result.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.selected, '备忘录.txt')
  assert.equal(payload.state.name, '备忘录.txt')
  assert.equal(payload.state.path, memoFile)
  assert.match(payload.result.id, /^R-\d{8}-MAC-\d{2}$/)
  assert.equal(payload.state.document.counts.current, 4)
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterAdd, 'FAQ must not change when acting on 备忘录.txt')
  const memoRevisionAfterAdd = payload.state.revision
  const memoAfterAdd = fs.readFileSync(memoFile, 'utf8')
  assert.match(memoAfterAdd, /- HTTP 默认新增/)
  assert.equal(memoAfterAdd.includes('HTTP FAQ 新增'), false)

  // Update on FAQ only.
  result = await postAction(base, {
    op: 'update', id: faqNewId, text: 'HTTP FAQ 更新', document: '示例 FAQ.md', baseRevision: faqRevisionAfterAdd,
  })
  assert.equal(result.status, 200)
  payload = await result.json()
  assert.equal(payload.selected, '示例 FAQ.md')
  assert.equal(payload.result.rebased, false)
  assert.match(fs.readFileSync(faqFile, 'utf8'), /- 更新（\d{4}-\d{2}-\d{2}）：HTTP FAQ 更新/)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterAdd)
  const faqRevisionAfterUpdate = payload.state.revision
  const faqAfterUpdate = fs.readFileSync(faqFile, 'utf8')

  // Update on the default document only.
  result = await postAction(base, { op: 'update', id: 'R2', text: 'HTTP 默认更新', document: '备忘录.txt', baseRevision: memoRevisionAfterAdd })
  assert.equal(result.status, 200)
  payload = await result.json()
  assert.equal(payload.selected, '备忘录.txt')
  assert.match(fs.readFileSync(memoFile, 'utf8'), /- 更新（\d{4}-\d{2}-\d{2}）：HTTP 默认更新/)
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterUpdate)
  const memoRevisionAfterUpdate = payload.state.revision
  const memoAfterUpdate = fs.readFileSync(memoFile, 'utf8')

  // Complete on FAQ only.
  result = await postAction(base, { op: 'complete', id: faqNewId, document: '示例 FAQ.md', baseRevision: faqRevisionAfterUpdate })
  assert.equal(result.status, 200)
  payload = await result.json()
  assert.equal(payload.selected, '示例 FAQ.md')
  assert.equal(payload.state.document.counts.current, 0)
  assert.equal(payload.state.document.counts.completed, 1)
  assert.equal(payload.state.document.counts.changeLog, 4)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterUpdate)
  assert.match(fs.readFileSync(faqFile, 'utf8'), new RegExp('- ' + faqNewId + '｜完成｜'))
  const faqAfterComplete = fs.readFileSync(faqFile, 'utf8')

  // Complete on 备忘录.txt only.
  result = await postAction(base, { op: 'complete', id: 'R2', document: '备忘录.txt', baseRevision: memoRevisionAfterUpdate })
  assert.equal(result.status, 200)
  payload = await result.json()
  assert.equal(payload.selected, '备忘录.txt')
  assert.equal(payload.state.document.counts.current, 3)
  assert.equal(payload.state.document.counts.completed, 1)
  assert.equal(payload.state.document.counts.changeLog, 7)
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterComplete)
  const memoAfterComplete = fs.readFileSync(memoFile, 'utf8')
  assert.equal(memoAfterComplete.includes('### R2'), false)
  assert.match(memoAfterComplete, /- R2｜完成｜/)

  // The state route reflects each document's independent revision/counts.
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('备忘录.txt'))
  payload = await response.json()
  assert.equal(payload.selected, '备忘录.txt')
  assert.equal(payload.state.document.counts.current, 3)
  assert.equal(payload.state.document.counts.completed, 1)
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('示例 FAQ.md'))
  payload = await response.json()
  assert.equal(payload.selected, '示例 FAQ.md')
  assert.equal(payload.state.document.counts.current, 0)
  assert.equal(payload.state.document.counts.completed, 1)

  // Invalid or unknown document selection is a clean 400/404.
  for (const [query, status, code] of [
    ['?document=' + encodeURIComponent('missing.md'), 404, 'document_not_found'],
    ['?document=' + encodeURIComponent('../' + escapeName), 400, 'invalid_document'],
    ['?document=' + encodeURIComponent('..\\' + escapeName), 400, 'invalid_document'],
    ['?document=' + encodeURIComponent('.hidden.md'), 400, 'invalid_document'],
    ['?document=' + encodeURIComponent('备忘录 (conflicted copy).txt'), 400, 'invalid_document'],
    ['?document=' + encodeURIComponent('notes.json'), 404, 'document_not_found'],
    ['?document=', 400, 'invalid_document'],
  ]) {
    response = await fetch(base + '/shared-memo/state' + query)
    assert.equal(response.status, status, 'unexpected status for ' + query)
    const errorPayload = await response.json()
    assert.equal(errorPayload.ok, false)
    assert.equal(errorPayload.code, code, 'unexpected code for ' + query)
    assert.equal(typeof errorPayload.message, 'string')
    assert.ok(errorPayload.message.length > 0)
  }
  assert.equal(fs.existsSync(escapedPath), false)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterComplete)
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterComplete)

  // Non-v3 .md files remain selectable as plain-text documents.
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('broken.md'))
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.kind, 'text')
  assert.equal(payload.selected, 'broken.md')
  assert.equal(payload.document.kind, 'text')
  assert.equal(payload.text, '# broken\n')
  assert.equal(fs.readFileSync(path.join(dir, 'broken.md'), 'utf8'), '# broken\n')

  // Action with invalid/unknown/traversal document never writes.
  for (const [badDocument, status, code] of [
    ['../' + escapeName, 400, 'invalid_document'],
    ['/etc/passwd', 400, 'invalid_document'],
    ['', 400, 'invalid_document'],
    ['.hidden.md', 400, 'invalid_document'],
    ['broken.md', 400, 'invalid_operation'],
    ['missing.md', 404, 'document_not_found'],
    ['notes.json', 404, 'document_not_found'],
  ]) {
    const bad = await postAction(base, { op: 'add', text: '不应写入', document: badDocument })
    assert.equal(bad.status, status, 'unexpected action status for ' + JSON.stringify(badDocument))
    const badPayload = await bad.json()
    assert.equal(badPayload.ok, false)
    assert.equal(badPayload.code, code, 'unexpected action code for ' + JSON.stringify(badDocument))
  }
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterComplete)
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterComplete)

  // GET /shared-memo/documents returns the list (no document creation).
  response = await fetch(base + '/shared-memo/documents')
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.ok, true)
  assert.deepEqual(payload.documents.map((doc) => doc.name), ['备忘录.txt', '示例 FAQ.md', 'broken.md'])
  assert.equal(payload.selected, '备忘录.txt')

  // POST /shared-memo/documents creates a new document from the template.
  response = await postDocument(base, { name: 'Project Plan', title: '项目计划' })
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.document.name, 'Project Plan.md')
  assert.equal(payload.document.displayName, 'Project Plan')
  assert.equal(payload.document.title, '项目计划')
  assert.equal(payload.document.path, path.join(dir, 'Project Plan.md'))
  assert.equal(payload.selected, 'Project Plan.md')
  assert.equal(payload.selectedDocument.name, 'Project Plan.md')
  assert.deepEqual(payload.documents.map((doc) => doc.name), ['备忘录.txt', '示例 FAQ.md', 'Project Plan.md', 'broken.md'])
  const createdText = fs.readFileSync(path.join(dir, 'Project Plan.md'), 'utf8')
  assert.match(createdText, /^# 项目计划\n/)
  assert.match(createdText, /^> 创建：\d{4}-\d{2}-\d{2} \d{2}:\d{2}｜设备：(?:Mac|Windows|Linux) DSH$/m)
  assert.match(createdText, /^> 最后更新：\d{4}-\d{2}-\d{2}　｜　文档版本：v3$/m)
  assert.match(createdText, /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2}｜(?:Mac|Windows|Linux) DSH｜创建｜—｜创建共享备忘录文档「项目计划」$/m)
  assert.equal(analyzeDocument(createdText).title, '项目计划')
  assert.deepEqual(analyzeDocument(createdText).counts, { current: 0, completed: 0, changeLog: 1, records: 0 })
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterComplete)
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterComplete)

  // The new document can be selected and written through the existing routes.
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('Project Plan.md'))
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.selected, 'Project Plan.md')
  assert.equal(payload.state.path, path.join(dir, 'Project Plan.md'))
  assert.deepEqual(payload.state.document.counts, { current: 0, completed: 0, changeLog: 1, records: 0 })
  assert.deepEqual(payload.documents.map((doc) => doc.name), ['备忘录.txt', '示例 FAQ.md', 'Project Plan.md', 'broken.md'])
  result = await postAction(base, {
    op: 'add', text: '新文档第一条', document: 'Project Plan.md', baseRevision: payload.state.revision,
  })
  assert.equal(result.status, 200)
  payload = await result.json()
  assert.equal(payload.selected, 'Project Plan.md')
  assert.equal(payload.state.document.counts.current, 1)
  assert.equal(payload.state.document.counts.changeLog, 2)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterComplete)
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterComplete)
  // Default selection still prefers 备忘录.txt once it exists and is valid.
  response = await fetch(base + '/shared-memo/state')
  payload = await response.json()
  assert.equal(payload.selected, '备忘录.txt')

  // Never overwrites: exact and case-insensitive collisions are 409 and leave files untouched.
  const planText = fs.readFileSync(path.join(dir, 'Project Plan.md'), 'utf8')
  for (const collisionName of ['Project Plan.md', 'project plan.MD', '备忘录.txt', '示例 FAQ.md']) {
    response = await postDocument(base, { name: collisionName })
    assert.equal(response.status, 409, 'expected conflict for ' + collisionName)
    const collisionPayload = await response.json()
    assert.equal(collisionPayload.ok, false)
    assert.equal(collisionPayload.code, 'document_exists')
  }
  assert.equal(fs.readFileSync(path.join(dir, 'Project Plan.md'), 'utf8'), planText)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterComplete)
  assert.equal(fs.readFileSync(faqFile, 'utf8'), faqAfterComplete)

  // Creation validation: names, titles, traversal, content type, JSON and methods.
  const beforeInvalid = fs.readdirSync(dir).sort()
  for (const badName of ['', '   ', '../' + escapeName, '..\\' + escapeName, 'sub/' + escapeName, '.hidden.md', 'bad.json', 'bad.', '冲突副本.md', 'conflict copy.md', 'bad|name.md', 42, null]) {
    response = await postDocument(base, { name: badName })
    assert.equal(response.status, 400, 'expected 400 for name ' + JSON.stringify(badName))
    const badPayload = await response.json()
    assert.equal(badPayload.ok, false)
    assert.equal(badPayload.code, 'invalid_document_name', 'unexpected code for name ' + JSON.stringify(badName))
  }
  for (const badTitle of ['x'.repeat(121), 42, ['x']]) {
    response = await postDocument(base, { name: 'valid-name.md', title: badTitle })
    assert.equal(response.status, 400)
    const badPayload = await response.json()
    assert.equal(badPayload.code, 'invalid_title')
  }
  assert.equal(fs.existsSync(escapedPath), false)
  assert.equal(fs.existsSync(path.join(dir, 'valid-name.md')), false)
  assert.deepEqual(fs.readdirSync(dir).sort(), beforeInvalid)

  response = await postDocument(base, '{not json')
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'invalid_json')
  response = await postDocument(base, '[]')
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'invalid_request')
  response = await fetch(base + '/shared-memo/documents', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: JSON.stringify({ name: 'Nope.md' }),
  })
  assert.equal(response.status, 415)
  assert.equal((await response.json()).code, 'unsupported_media_type')
  response = await fetch(base + '/shared-memo/documents', { method: 'DELETE' })
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'GET, POST')
  assert.equal(fs.existsSync(path.join(dir, 'Nope.md')), false)

  // No temporary files remain after creation.
  assert.equal(
    fs.readdirSync(dir).some((name) => name.includes('.dsh-shared-memo-')),
    false,
  )

  // A conflict copy for 备忘录.txt is reported only for that document; writes to
  // 备忘录.txt wait for acknowledgement while FAQ remains writable.
  fs.writeFileSync(path.join(dir, '备忘录 (conflicted copy).txt'), V3, 'utf8')
  payload = await (await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('备忘录.txt'))).json()
  assert.equal(payload.state.conflictCopies.length, 1)
  assert.equal(payload.state.conflictCopies[0].name, '备忘录 (conflicted copy).txt')
  assert.deepEqual(payload.documents.map((doc) => doc.name), ['备忘录.txt', '示例 FAQ.md', 'Project Plan.md', 'broken.md'])
  payload = await (await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('示例 FAQ.md'))).json()
  assert.equal(payload.state.conflictCopies.length, 0)
  const blocked = await postAction(base, { op: 'add', text: '被冲突副本阻止', document: '备忘录.txt' })
  assert.equal(blocked.status, 409)
  const blockedPayload = await blocked.json()
  assert.equal(blockedPayload.ok, false)
  assert.equal(blockedPayload.code, 'conflict_copies')
  assert.equal(blockedPayload.conflictCopies.length, 1)
  assert.match(blockedPayload.ackToken, /^[0-9a-f]{32}$/)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterComplete)
  const faqAddWithMemoConflict = await postAction(base, {
    op: 'add', text: 'FAQ 不受备忘录冲突副本影响', document: '示例 FAQ.md', baseRevision: payload.state.revision,
  })
  assert.equal(faqAddWithMemoConflict.status, 200)
  const faqAddPayload = await faqAddWithMemoConflict.json()
  assert.equal(faqAddPayload.selected, '示例 FAQ.md')
  assert.match(fs.readFileSync(faqFile, 'utf8'), /- FAQ 不受备忘录冲突副本影响/)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoAfterComplete)
  assert.equal(harness.routes.size, 4)
})

test('handles folders without valid documents cleanly and lets the user create the first document', async (t) => {
  const dir = makeTempDir()
  const badDir = makeTempDir()
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(badDir, { recursive: true, force: true })
  })
  fs.writeFileSync(path.join(badDir, 'broken.md'), '# broken\n', 'utf8')

  let harness = startHarness({ folderPath: dir })
  let base = await listen(harness.server)
  try {
    let response = await fetch(base + '/shared-memo/state')
    assert.equal(response.status, 404)
    let payload = await response.json()
    assert.equal(payload.ok, false)
    assert.equal(payload.code, 'missing_file')
    assert.equal(typeof payload.message, 'string')
    assert.ok(payload.message.length > 0)
    assert.equal(payload.state, undefined)

    response = await fetch(base + '/shared-memo/documents')
    assert.equal(response.status, 200)
    payload = await response.json()
    assert.equal(payload.ok, true)
    assert.deepEqual(payload.documents, [])
    assert.equal(payload.selected, null)

    let action = await postAction(base, { op: 'add', text: '没有文档' })
    assert.equal(action.status, 404)
    payload = await action.json()
    assert.equal(payload.code, 'missing_file')
    assert.deepEqual(fs.readdirSync(dir), [])

    // Even with no valid docs, a new document can be created in the existing folder.
    response = await postDocument(base, { name: 'First Note' })
    assert.equal(response.status, 200)
    payload = await response.json()
    assert.equal(payload.ok, true)
    assert.equal(payload.document.name, 'First Note.md')
    assert.equal(payload.document.title, 'First Note')
    assert.deepEqual(payload.documents.map((doc) => doc.name), ['First Note.md'])

    response = await fetch(base + '/shared-memo/state')
    assert.equal(response.status, 200)
    payload = await response.json()
    assert.equal(payload.selected, 'First Note.md')
    assert.equal(payload.state.path, path.join(dir, 'First Note.md'))
    assert.deepEqual(payload.state.document.counts, { current: 0, completed: 0, changeLog: 1, records: 0 })

    action = await postAction(base, { op: 'add', text: '第一条', baseRevision: payload.state.revision })
    assert.equal(action.status, 200)
    payload = await action.json()
    assert.equal(payload.selected, 'First Note.md')
    assert.equal(payload.state.document.counts.current, 1)
  } finally {
    harness.dispose()
    await new Promise((resolve) => harness.server.close(resolve))
  }

  // A folder with only an invalid v3 file reports 422 incompatible and writes nothing.
  harness = startHarness({ folderPath: badDir })
  base = await listen(harness.server)
  try {
    let response = await fetch(base + '/shared-memo/state')
    assert.equal(response.status, 422)
    let payload = await response.json()
    assert.equal(payload.ok, false)
    assert.equal(payload.code, 'incompatible')
    assert.match(payload.message, /broken\.md/)
    assert.equal(fs.readFileSync(path.join(badDir, 'broken.md'), 'utf8'), '# broken\n')

    response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('broken.md'))
    assert.equal(response.status, 200)
    payload = await response.json()
    assert.equal(payload.ok, true)
    assert.equal(payload.kind, 'text')
    assert.equal(payload.text, '# broken\n')

    const action = await postAction(base, { op: 'add', text: '不应写入' })
    assert.equal(action.status, 422)
    payload = await action.json()
    assert.equal(payload.code, 'incompatible')
    assert.equal(fs.readFileSync(path.join(badDir, 'broken.md'), 'utf8'), '# broken\n')
    assert.deepEqual(fs.readdirSync(badDir), ['broken.md'])

    response = await fetch(base + '/shared-memo/documents')
    assert.equal(response.status, 200)
    payload = await response.json()
    assert.deepEqual(payload.documents.map((doc) => doc.name), ['broken.md'])
    assert.equal(payload.documents[0].kind, 'text')
    assert.equal(payload.selected, null)

    // Creating a valid document recovers the folder without touching the broken file.
    response = await postDocument(base, { name: 'Recovered' })
    assert.equal(response.status, 200)
    payload = await response.json()
    assert.equal(payload.document.name, 'Recovered.md')
    assert.deepEqual(payload.documents.map((doc) => doc.name), ['Recovered.md', 'broken.md'])
    response = await fetch(base + '/shared-memo/state')
    assert.equal(response.status, 200)
    payload = await response.json()
    assert.equal(payload.selected, 'Recovered.md')
    assert.equal(fs.readFileSync(path.join(badDir, 'broken.md'), 'utf8'), '# broken\n')
  } finally {
    harness.dispose()
    await new Promise((resolve) => harness.server.close(resolve))
  }
})

test('state route honors defaultDocument and legacy filePath config for initial selection', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, '备忘录.txt'), V3, 'utf8')
  fs.writeFileSync(path.join(dir, '示例 FAQ.md'), templateDoc('示例 FAQ'), 'utf8')

  async function withHarness(config, run) {
    const harness = startHarness(config)
    const base = await listen(harness.server)
    try {
      await run(base)
    } finally {
      harness.dispose()
      await new Promise((resolve) => harness.server.close(resolve))
    }
  }

  await withHarness({ folderPath: dir, defaultDocument: '示例 FAQ.md' }, async (base) => {
    const response = await fetch(base + '/shared-memo/state')
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.equal(payload.selected, '示例 FAQ.md')
    assert.equal(payload.state.path, path.join(dir, '示例 FAQ.md'))
    assert.deepEqual(payload.documents.map((doc) => doc.name), ['备忘录.txt', '示例 FAQ.md'])
    // Explicit document query still overrides the configured default.
    const explicit = await (await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('备忘录.txt'))).json()
    assert.equal(explicit.selected, '备忘录.txt')
  })

  await withHarness({ filePath: path.join(dir, '示例 FAQ.md') }, async (base) => {
    const response = await fetch(base + '/shared-memo/state')
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.equal(payload.selected, '示例 FAQ.md')
    assert.equal(payload.state.path, path.join(dir, '示例 FAQ.md'))
  })

  await withHarness({ folderPath: dir, defaultDocument: 'missing.md' }, async (base) => {
    const payload = await (await fetch(base + '/shared-memo/state')).json()
    assert.equal(payload.selected, '备忘录.txt')
  })
})


test('HTTP routes cover plain-text editing, DOCX preview/import and other-file previews', async (t) => {
  const dir = makeTempDir()
  const escapeName = `shm-import-http-${process.pid}-${Date.now()}.md`
  const escapePath = path.join(path.dirname(dir), escapeName)
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    try { fs.rmSync(escapePath, { force: true }) } catch { /* ignore */ }
  })
  const memoFile = path.join(dir, '备忘录.txt')
  const textFile = path.join(dir, 'notes.md')
  const docxFile = writeDocx(dir, '计划.docx', [
    wPara('项目计划', { style: 'Title' }),
    wPara('开场说明。'),
    wPara('一、背景', { style: 'Heading1' }),
    wPara('背景正文。'),
    wTable([['事项', '负责人'], ['设计', '小王']]),
  ].join(''))
  fs.writeFileSync(memoFile, V3, 'utf8')
  fs.writeFileSync(textFile, 'hello text\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'data.yaml'), 'k: v\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]))
  fs.writeFileSync(path.join(dir, 'bad.docx'), Buffer.from('not a zip'))
  const memoBefore = fs.readFileSync(memoFile, 'utf8')
  const docxBefore = fs.readFileSync(docxFile)

  const harness = startHarness({ folderPath: dir })
  const base = await listen(harness.server)
  t.after(async () => {
    harness.dispose()
    await new Promise((resolve) => harness.server.close(resolve))
  })

  assert.deepEqual([...harness.routes.keys()].sort(), ['/shared-memo/action', '/shared-memo/documents', '/shared-memo/import-docx', '/shared-memo/state'])
  for (const route of harness.routes.values()) {
    assert.equal(route.kind, 'exact')
    assert.equal(route.auth, 'required')
  }

  // Documents list classifies every top-level non-hidden, non-conflict file.
  let response = await fetch(base + '/shared-memo/documents')
  assert.equal(response.status, 200)
  let payload = await response.json()
  assert.equal(payload.ok, true)
  const kinds = Object.fromEntries(payload.documents.map((doc) => [doc.name, doc.kind]))
  assert.deepEqual(kinds, {
    '备忘录.txt': 'memo',
    'notes.md': 'text',
    '计划.docx': 'docx',
    'bad.docx': 'docx',
    'data.yaml': 'other',
    'image.png': 'other',
  })
  assert.equal(payload.selected, '备忘录.txt')

  // Plain-text state.
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('notes.md'))
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.kind, 'text')
  assert.equal(payload.selected, 'notes.md')
  assert.equal(payload.document.kind, 'text')
  assert.equal(payload.text, 'hello text\n')
  assert.match(payload.revision, /^[0-9a-f]{64}$/)
  assert.equal(payload.document.path, textFile)
  assert.equal(payload.modifiedAt, payload.document.modifiedAt)
  const textRevision = payload.revision

  // Save text through the action route; only that file changes.
  let action = await postAction(base, { op: 'save_text', document: 'notes.md', text: 'updated text\n', baseRevision: textRevision })
  assert.equal(action.status, 200)
  payload = await action.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.kind, 'text')
  assert.equal(payload.selected, 'notes.md')
  assert.equal(payload.result.op, 'save_text')
  assert.equal(payload.text, 'updated text\n')
  assert.equal(fs.readFileSync(textFile, 'utf8'), 'updated text\n')
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoBefore)
  const savedRevision = payload.revision
  assert.notEqual(savedRevision, textRevision)

  // Stale revision is rejected with 409 and never overwrites.
  fs.writeFileSync(textFile, 'external edit\n', 'utf8')
  action = await postAction(base, { op: 'save_text', document: 'notes.md', text: 'mine\n', baseRevision: savedRevision })
  assert.equal(action.status, 409)
  payload = await action.json()
  assert.equal(payload.ok, false)
  assert.equal(payload.code, 'revision_conflict')
  assert.equal(payload.path, textFile)
  assert.equal(fs.readFileSync(textFile, 'utf8'), 'external edit\n')
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('notes.md'))
  payload = await response.json()
  const externalRevision = payload.revision
  assert.equal(payload.text, 'external edit\n')

  // Conflict copies block until acknowledged; the copy itself is untouched.
  fs.writeFileSync(path.join(dir, 'notes (conflicted copy).md'), 'COPY', 'utf8')
  action = await postAction(base, { op: 'save_text', document: 'notes.md', text: 'mine\n', baseRevision: externalRevision })
  assert.equal(action.status, 409)
  payload = await action.json()
  assert.equal(payload.code, 'conflict_copies')
  assert.equal(payload.conflictCopies.length, 1)
  assert.match(payload.ackToken, /^[0-9a-f]{32}$/)
  assert.equal(fs.readFileSync(textFile, 'utf8'), 'external edit\n')
  action = await postAction(base, {
    op: 'save_text', document: 'notes.md', text: 'mine\n', baseRevision: externalRevision, ackToken: payload.ackToken,
  })
  assert.equal(action.status, 200)
  payload = await action.json()
  assert.equal(payload.text, 'mine\n')
  assert.equal(fs.readFileSync(textFile, 'utf8'), 'mine\n')
  assert.equal(fs.readFileSync(path.join(dir, 'notes (conflicted copy).md'), 'utf8'), 'COPY')

  // Wrong kinds and read-only files are clean 400/409 errors.
  action = await postAction(base, { op: 'add', document: 'notes.md', text: 'x', baseRevision: 'r' })
  assert.equal(action.status, 400)
  assert.equal((await action.json()).code, 'invalid_operation')
  action = await postAction(base, { op: 'save_text', document: '备忘录.txt', text: 'x', baseRevision: 'r' })
  assert.equal(action.status, 400)
  assert.equal((await action.json()).code, 'invalid_operation')
  for (const doc of ['计划.docx', 'data.yaml', 'image.png']) {
    action = await postAction(base, { op: 'save_text', document: doc, text: 'x', baseRevision: 'r' })
    assert.equal(action.status, 409)
    assert.equal((await action.json()).code, 'read_only_document')
    action = await postAction(base, { op: 'add', document: doc, text: 'x' })
    assert.equal(action.status, 409)
    assert.equal((await action.json()).code, 'read_only_document')
  }
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoBefore)
  assert.equal(fs.readFileSync(docxFile).equals(docxBefore), true)

  // DOCX preview state.
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('计划.docx'))
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.kind, 'docx')
  assert.equal(payload.document.kind, 'docx')
  assert.equal(payload.selected, '计划.docx')
  assert.equal(payload.title, '项目计划')
  assert.match(payload.text, /^# 项目计划\n\n开场说明。\n\n# 一、背景\n\n背景正文。\n\n\| 事项 \| 负责人 \|/)
  assert.equal(payload.truncated, false)
  assert.deepEqual(payload.counts, { headings: 2, paragraphs: 2, lists: 0, tableRows: 2 })

  // Other-file previews: UTF-8 text vs binary unsupported.
  response = await fetch(base + '/shared-memo/state?document=data.yaml')
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.kind, 'other')
  assert.equal(payload.readable, true)
  assert.equal(payload.text, 'k: v\n')
  response = await fetch(base + '/shared-memo/state?document=image.png')
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.kind, 'other')
  assert.equal(payload.readable, false)
  assert.equal(payload.reason, 'binary')
  response = await fetch(base + '/shared-memo/state?document=bad.docx')
  assert.equal(response.status, 422)
  payload = await response.json()
  assert.equal(payload.ok, false)
  assert.equal(payload.code, 'invalid_docx')

  // Import as a new v3 memo.
  response = await fetch(base + '/shared-memo/import-docx', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source: '计划.docx' }),
  })
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.kind, 'memo')
  assert.equal(payload.mode, 'memo')
  assert.equal(payload.source, '计划.docx')
  assert.equal(payload.document.name, '计划.md')
  assert.equal(payload.document.kind, 'memo')
  assert.equal(payload.document.title, '项目计划')
  assert.equal(payload.selected, '计划.md')
  assert.equal(payload.result.records, 2)
  assert.equal(fs.readFileSync(docxFile).equals(docxBefore), true, 'import must not touch the source docx')
  const importedFile = path.join(dir, '计划.md')
  const importedText = fs.readFileSync(importedFile, 'utf8')
  assert.match(importedText, /^# 项目计划\n\n> 共享备忘录文档（v3）/)
  assert.match(importedText, /## 二、当前备忘记录（共 2 条）/)
  assert.match(importedText, /### R-\d{8}-MAC-01 — 前言\n- 开场说明。\n\n### R-\d{8}-MAC-02 — 一、背景\n- 背景正文。\n- 事项 ｜ 负责人\n- 设计 ｜ 小王/)
  assert.match(importedText, /｜导入｜R-\d{8}-MAC-01｜从 计划\.docx 导入「前言」/)
  const importedAnalysis = analyzeDocument(importedText)
  assert.equal(importedAnalysis.counts.current, 2)
  assert.equal(importedAnalysis.changeLog.length, 3)

  // Imported memo is selectable/writable over the existing state/action routes.
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('计划.md'))
  payload = await response.json()
  assert.equal(payload.kind, 'memo')
  assert.equal(payload.state.document.counts.current, 2)
  action = await postAction(base, { op: 'add', text: '导入后再加一条', document: '计划.md', baseRevision: payload.state.revision })
  assert.equal(action.status, 200)
  assert.equal((await action.json()).state.document.counts.current, 3)

  // Duplicate target is rejected; Markdown mode creates a text document.
  response = await fetch(base + '/shared-memo/import-docx', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source: '计划.docx' }),
  })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'document_exists')
  response = await fetch(base + '/shared-memo/import-docx', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source: '计划.docx', mode: 'markdown', name: '计划-markdown.md', title: '自定义标题' }),
  })
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.kind, 'text')
  assert.equal(payload.mode, 'markdown')
  assert.equal(payload.document.name, '计划-markdown.md')
  const markdownText = fs.readFileSync(path.join(dir, '计划-markdown.md'), 'utf8')
  assert.match(markdownText, /^# 项目计划\n\n开场说明。/)
  assert.match(markdownText, /\n# 一、背景\n\n背景正文。/)
  assert.match(markdownText, /\| 事项 \| 负责人 \|/)
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('计划-markdown.md'))
  payload = await response.json()
  assert.equal(payload.kind, 'text')
  assert.equal(payload.text, markdownText)

  // Import validation and traversal safety.
  const importCalls = [
    [{ source: '计划.docx', mode: 'pdf' }, 400, 'invalid_import_mode'],
    [{ source: 'notes.md' }, 400, 'invalid_source'],
    [{ source: '../计划.docx' }, 400, 'invalid_document'],
    [{ source: 'missing.docx' }, 404, 'document_not_found'],
    [{ source: 'bad.docx' }, 422, 'invalid_docx'],
    [{ source: '计划.docx', name: '../' + escapeName }, 400, 'invalid_document_name'],
    [{ source: '计划.docx', name: '计划.docx' }, 400, 'invalid_document_name'],
  ]
  for (const [body, status, code] of importCalls) {
    response = await fetch(base + '/shared-memo/import-docx', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.equal(response.status, status, 'unexpected import status for ' + JSON.stringify(body))
    const errorPayload = await response.json()
    assert.equal(errorPayload.ok, false)
    assert.equal(errorPayload.code, code, 'unexpected import code for ' + JSON.stringify(body))
  }
  response = await fetch(base + '/shared-memo/import-docx', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source: '计划.docx', name: 'bad\u0000.md' }),
  })
  assert.equal(response.status, 400)
  response = await fetch(base + '/shared-memo/import-docx', { method: 'GET' })
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'POST')
  response = await fetch(base + '/shared-memo/import-docx', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: JSON.stringify({ source: '计划.docx' }),
  })
  assert.equal(response.status, 415)
  response = await fetch(base + '/shared-memo/import-docx', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{bad',
  })
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'invalid_json')
  response = await fetch(base + '/shared-memo/import-docx', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '[]',
  })
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'invalid_request')
  assert.equal(fs.existsSync(escapePath), false)
  assert.equal(fs.readFileSync(textFile, 'utf8'), 'mine\n')
  assert.equal(fs.readFileSync(docxFile).equals(docxBefore), true)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), memoBefore)
})

test('HTTP action route exposes AI statements and set_ai with bullet normalization, stale/conflict protection and change logs', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memoFile = path.join(dir, '备忘录.txt')
  const docxFile = writeDocx(dir, 'plan.docx', wPara('计划标题', { style: 'Heading1' }) + wPara('正文'))
  fs.writeFileSync(memoFile, V3, 'utf8')
  fs.writeFileSync(path.join(dir, 'notes.md'), 'plain\n', 'utf8')
  const textBefore = fs.readFileSync(path.join(dir, 'notes.md'), 'utf8')
  const docxBefore = fs.readFileSync(docxFile)
  const harness = startHarness({ folderPath: dir })
  const base = await listen(harness.server)
  t.after(async () => {
    harness.dispose()
    await new Promise((resolve) => harness.server.close(resolve))
  })

  let response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('备忘录.txt'))
  assert.equal(response.status, 200)
  let payload = await response.json()
  assert.equal(payload.ok, true)
  assert.deepEqual(payload.state.document.aiStatements, [
    '*示例留言一（示例）',
    '*示例留言二（示例）',
  ])
  assert.equal(payload.state.document.aiStatementEntries.length, 2)
  const initialRevision = payload.state.revision

  // Replace section III; bullets are added to lines missing them.
  let action = await postAction(base, {
    op: 'set_ai',
    document: '备忘录.txt',
    text: '*HTTP 新句\n第二句',
    baseRevision: initialRevision,
  })
  assert.equal(action.status, 200)
  payload = await action.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.kind, 'memo')
  assert.equal(payload.result.op, 'set_ai')
  assert.equal(payload.result.changed, true)
  assert.equal(payload.result.count, 2)
  assert.equal(payload.result.rebased, false)
  assert.deepEqual(payload.state.document.aiStatements, ['*HTTP 新句', '第二句'])
  assert.deepEqual(payload.state.document.counts, { current: 3, completed: 0, changeLog: 5, records: 3 })
  assert.equal(payload.state.document.changeLog.at(-1).action, '编辑')
  assert.equal(payload.state.document.changeLog.at(-1).target, '第三节')
  assert.equal(payload.state.document.changeLog.at(-1).summary, '更新「用户对 AI 说的话」')
  const afterFirst = fs.readFileSync(memoFile, 'utf8')
  assert.match(afterFirst, /## 三、用户对 AI 说的话（\*）\n\n- \*HTTP 新句\n- 第二句\n\n## 四、已完成／已删除/)
  assert.match(afterFirst, /\n- \d{4}-\d{2}-\d{2} \d{2}:\d{2}｜Mac DSH｜编辑｜第三节｜更新「用户对 AI 说的话」\n$/)
  assert.equal(payload.selected, '备忘录.txt')
  const firstRevision = payload.state.revision
  assert.notEqual(firstRevision, initialRevision)

  // Stale revision is a clean 409 with no auto-replay or write.
  action = await postAction(base, {
    op: 'set_ai',
    document: '备忘录.txt',
    text: '旧草稿覆盖',
    baseRevision: initialRevision,
  })
  assert.equal(action.status, 409)
  payload = await action.json()
  assert.equal(payload.ok, false)
  assert.equal(payload.code, 'document_changed')
  assert.equal(payload.path, memoFile)
  assert.equal(fs.readFileSync(memoFile, 'utf8'), afterFirst)

  // A freshly read revision can clear section III to the placeholder.
  action = await postAction(base, {
    op: 'set_ai',
    document: '备忘录.txt',
    text: ' \n ',
    baseRevision: firstRevision,
  })
  assert.equal(action.status, 200)
  payload = await action.json()
  assert.equal(payload.result.count, 0)
  assert.deepEqual(payload.state.document.aiStatements, [])
  assert.deepEqual(payload.state.document.aiStatementEntries, [])
  assert.equal(payload.state.document.counts.changeLog, 6)
  const afterClear = fs.readFileSync(memoFile, 'utf8')
  assert.match(afterClear, /## 三、用户对 AI 说的话（\*）\n\n（暂无）\n\n## 四、已完成／已删除\n\n（暂无）\n\n## 五、/)
  const clearedRevision = payload.state.revision

  // Input validation errors are JSON 4xx; neither file nor section changes.
  action = await postAction(base, { op: 'set_ai', document: '备忘录.txt', text: 42, baseRevision: clearedRevision })
  assert.equal(action.status, 400)
  assert.equal((await action.json()).code, 'text_required')
  action = await postAction(base, { op: 'set_ai', document: '备忘录.txt', text: 'bad\u0000text', baseRevision: clearedRevision })
  assert.equal(action.status, 400)
  assert.equal((await action.json()).code, 'invalid_request')
  assert.equal(fs.readFileSync(memoFile, 'utf8'), afterClear)

  // Conflict copies require an acknowledgement token; stale is still rejected
  // with the correct token, and the copy stays byte-for-byte untouched.
  fs.writeFileSync(path.join(dir, '备忘录 (conflicted copy).txt'), V3, 'utf8')
  const copyBefore = fs.readFileSync(path.join(dir, '备忘录 (conflicted copy).txt'), 'utf8')
  action = await postAction(base, {
    op: 'set_ai', document: '备忘录.txt', text: '*确认后才写入', baseRevision: clearedRevision,
  })
  assert.equal(action.status, 409)
  payload = await action.json()
  assert.equal(payload.code, 'conflict_copies')
  assert.equal(payload.conflictCopies.length, 1)
  assert.match(payload.ackToken, /^[0-9a-f]{32}$/)
  const ackToken = payload.ackToken
  assert.equal(fs.readFileSync(memoFile, 'utf8'), afterClear)
  action = await postAction(base, {
    op: 'set_ai', document: '备忘录.txt', text: '*旧版本带令牌', baseRevision: initialRevision, ackToken,
  })
  assert.equal(action.status, 409)
  assert.equal((await action.json()).code, 'document_changed')
  assert.equal(fs.readFileSync(memoFile, 'utf8'), afterClear)
  action = await postAction(base, {
    op: 'set_ai', document: '备忘录.txt', text: '*确认后才写入\n- 第二条', baseRevision: clearedRevision, ackToken,
  })
  assert.equal(action.status, 200)
  payload = await action.json()
  assert.equal(payload.result.count, 2)
  assert.deepEqual(payload.state.document.aiStatements, ['*确认后才写入', '第二条'])
  assert.equal(payload.state.document.counts.changeLog, 7)
  assert.match(payload.state.document.changeLog.at(-1).summary, /存在冲突副本，已确认仅写入主文档/)
  assert.equal(fs.readFileSync(path.join(dir, '备忘录 (conflicted copy).txt'), 'utf8'), copyBefore)
  assert.match(fs.readFileSync(memoFile, 'utf8'), /## 三、用户对 AI 说的话（\*）\n\n- \*确认后才写入\n- 第二条\n\n## 四、/)

  // Non-memo files stay read-only/unsupported for set_ai over HTTP.
  const latest = payload.state.revision
  action = await postAction(base, { op: 'set_ai', document: 'notes.md', text: 'x', baseRevision: latest })
  assert.equal(action.status, 400)
  assert.equal((await action.json()).code, 'invalid_operation')
  action = await postAction(base, { op: 'set_ai', document: 'plan.docx', text: 'x', baseRevision: latest })
  assert.equal(action.status, 409)
  assert.equal((await action.json()).code, 'read_only_document')
  assert.equal(fs.readFileSync(path.join(dir, 'notes.md'), 'utf8'), textBefore)
  assert.equal(fs.readFileSync(docxFile).equals(docxBefore), true)

  // State returns the latest AI statements for the page.
  response = await fetch(base + '/shared-memo/state?document=' + encodeURIComponent('备忘录.txt'))
  payload = await response.json()
  assert.deepEqual(payload.state.document.aiStatements, ['*确认后才写入', '第二条'])
})

function routeLocalDate(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

test('HTTP direct_edit and reorder rewrite/reorder records with validation, stale, closed and conflict protections', async (t) => {
  const dir = makeTempDir()
  const file = path.join(dir, '备忘录.txt')
  const notesPath = path.join(dir, 'notes.md')
  const dataPath = path.join(dir, 'data.json')
  fs.writeFileSync(file, V3.replace('- 图待定，预算问题。', '- 图待定，预算问题。\n- 提醒：2026-12-25 复核预算'), 'utf8')
  fs.writeFileSync(notesPath, 'notes stay\n', 'utf8')
  fs.writeFileSync(dataPath, '{"stay":true}\n', 'utf8')
  const harness = startHarness(file)
  const base = await listen(harness.server)
  t.after(async () => {
    harness.dispose()
    await new Promise((resolve) => harness.server.close(resolve))
    fs.rmSync(dir, { recursive: true, force: true })
  })

  let response = await fetch(base + '/shared-memo/state')
  let payload = await response.json()
  assert.equal(payload.ok, true)
  const rev0 = payload.state.revision
  const today = routeLocalDate()
  let r2 = payload.state.document.activeRecords.find((record) => record.id === 'R2')
  assert.deepEqual(r2.bodyItems, ['关于 示例项目的设置：目前看到的是一个 6 元左右空白的。', '图待定，预算问题。'])
  assert.deepEqual(r2.updates, [])
  assert.deepEqual(r2.reminders, ['提醒：2026-12-25 复核预算'])

  // Create one existing update through the normal update action.
  response = await postAction(base, { op: 'update', id: 'R2', text: '旧更新内容', baseRevision: rev0 })
  assert.equal(response.status, 200)
  payload = await response.json()
  const rev1 = payload.state.revision
  r2 = payload.state.document.activeRecords.find((record) => record.id === 'R2')
  assert.deepEqual(r2.updates, [{ date: today, text: '旧更新内容' }])

  // direct_edit over HTTP: rewrites title/body/update text, keeps reminder and update date, logs and refreshes header date.
  response = await postAction(base, {
    op: 'direct_edit', id: 'R2', title: 'HTTP 直接编辑', body: 'HTTP 正文一\nHTTP 正文二',
    updates: [{ date: today, text: 'HTTP 更新文字' }], baseRevision: rev1,
  })
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.result.op, 'direct_edit')
  assert.equal(payload.result.id, 'R2')
  assert.equal(payload.result.changed, true)
  assert.equal(payload.result.rebased, false)
  assert.equal(payload.result.title, 'HTTP 直接编辑')
  assert.match(payload.result.time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  const rev2 = payload.state.revision
  assert.notEqual(rev2, rev1)
  r2 = payload.state.document.activeRecords.find((record) => record.id === 'R2')
  assert.equal(r2.title, 'HTTP 直接编辑')
  assert.deepEqual(r2.bodyItems, ['HTTP 正文一', 'HTTP 正文二'])
  assert.deepEqual(r2.updates, [{ date: today, text: 'HTTP 更新文字' }])
  assert.deepEqual(r2.reminders, ['提醒：2026-12-25 复核预算'])
  assert.deepEqual(payload.state.document.counts, { current: 3, completed: 0, changeLog: 6, records: 3 })
  assert.equal(payload.state.document.changeLog.at(-1).action, '编辑')
  assert.equal(payload.state.document.changeLog.at(-1).target, 'R2')
  assert.equal(payload.state.document.changeLog.at(-1).summary, '直接编辑：HTTP 直接编辑 / HTTP 正文一 / HTTP 正文二')
  const editedFile = fs.readFileSync(file, 'utf8')
  const expectedR2Block = [
    '### R2 — HTTP 直接编辑',
    '- HTTP 正文一',
    '- HTTP 正文二',
    `- 更新（${today}）：HTTP 更新文字`,
    '- 提醒：2026-12-25 复核预算',
  ].join('\n')
  assert.ok(editedFile.includes(expectedR2Block))
  assert.ok(editedFile.includes(`> 最后更新：${today}　｜　文档版本：v3`))
  assert.match(editedFile, /\n- \d{4}-\d{2}-\d{2} \d{2}:\d{2}｜Mac DSH｜编辑｜R2｜直接编辑：HTTP 直接编辑 \/ HTTP 正文一 \/ HTTP 正文二\n$/)

  // Stale direct_edit is refused (409) and never replays, even when the payload is a no-op.
  for (const stale of [
    { op: 'direct_edit', id: 'R2', title: '过期覆盖', body: '过期正文', baseRevision: rev0 },
    {
      op: 'direct_edit', id: 'R2', title: 'HTTP 直接编辑', body: 'HTTP 正文一\nHTTP 正文二',
      updates: [{ date: today, text: 'HTTP 更新文字' }], baseRevision: rev0,
    },
  ]) {
    response = await postAction(base, stale)
    assert.equal(response.status, 409)
    payload = await response.json()
    assert.equal(payload.ok, false)
    assert.equal(payload.code, 'document_changed')
  }
  assert.equal(fs.readFileSync(file, 'utf8'), editedFile)

  // Validation and missing/closed ids fail with precise codes and leave the file untouched.
  const invalidActions = [
    [{ op: 'direct_edit', id: 'R2', title: '长'.repeat(121), body: 'x', baseRevision: rev2 }, 400, 'invalid_title'],
    [{ op: 'direct_edit', id: 'R2', title: 'x', body: 'x', updates: [{ date: '2001-01-01', text: 'y' }], baseRevision: rev2 }, 400, 'invalid_update_date'],
    [{ op: 'direct_edit', id: 'R2', title: 'x', body: 'x', updates: [{ date: '2026-13-99', text: 'y' }], baseRevision: rev2 }, 400, 'invalid_update_date'],
    [{ op: 'direct_edit', id: 'R2', title: 'x', body: 'x', updates: 'bad', baseRevision: rev2 }, 400, 'invalid_updates'],
    [{ op: 'direct_edit', id: 'R2', title: 'x', body: '', baseRevision: rev2 }, 400, 'text_required'],
    [{ op: 'direct_edit', id: 'R99', title: 'x', body: 'y', baseRevision: rev2 }, 404, 'record_not_found'],
    [{ op: 'reorder', ids: ['R3', 'R1'], baseRevision: rev2 }, 400, 'invalid_ids'],
    [{ op: 'reorder', ids: ['R3', 'R1', 'R2', 'R1'], baseRevision: rev2 }, 400, 'invalid_ids'],
    [{ op: 'reorder', ids: ['R3', 'R1', 'R99'], baseRevision: rev2 }, 400, 'invalid_ids'],
    [{ op: 'reorder', ids: 'R3,R1,R2', baseRevision: rev2 }, 400, 'invalid_ids'],
  ]
  for (const [action, status, code] of invalidActions) {
    response = await postAction(base, action)
    assert.equal(response.status, status, JSON.stringify(action))
    payload = await response.json()
    assert.equal(payload.code, code, JSON.stringify(action))
  }
  assert.equal(fs.readFileSync(file, 'utf8'), editedFile)

  // Same-content direct_edit and same-order reorder are no-op 200s with unchanged revision/file/log.
  response = await postAction(base, {
    op: 'direct_edit', id: 'R2', title: 'HTTP 直接编辑', body: 'HTTP 正文一\nHTTP 正文二',
    updates: [{ date: today, text: 'HTTP 更新文字' }], baseRevision: rev2,
  })
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.result.op, 'direct_edit')
  assert.equal(payload.result.changed, false)
  assert.equal(payload.state.revision, rev2)
  assert.equal(fs.readFileSync(file, 'utf8'), editedFile)

  // reorder: moves whole blocks, logs exact format, updates date, leaves counts unchanged.
  response = await postAction(base, { op: 'reorder', ids: ['R3', 'R1', 'R2'], baseRevision: rev2 })
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.result.op, 'reorder')
  assert.equal(payload.result.changed, true)
  assert.equal(payload.result.rebased, false)
  assert.deepEqual(payload.result.order, ['R3', 'R1', 'R2'])
  assert.match(payload.result.time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  const rev3 = payload.state.revision
  assert.deepEqual(payload.state.document.activeRecords.map((record) => record.id), ['R3', 'R1', 'R2'])
  assert.deepEqual(payload.state.document.counts, { current: 3, completed: 0, changeLog: 7, records: 3 })
  assert.equal(payload.state.document.changeLog.at(-1).action, '排序')
  assert.equal(payload.state.document.changeLog.at(-1).target, '—')
  assert.equal(payload.state.document.changeLog.at(-1).summary, '调整当前记录顺序：R3 / R1 / R2')
  const reorderedFile = fs.readFileSync(file, 'utf8')
  assert.deepEqual([...reorderedFile.matchAll(/^###\s+(R\d+)/gm)].map((match) => match[1]), ['R3', 'R1', 'R2'])
  assert.ok(reorderedFile.includes(expectedR2Block), 'R2 block incl. update and reminder moves intact')
  assert.ok(reorderedFile.includes(`> 最后更新：${today}　｜　文档版本：v3`))
  assert.match(reorderedFile, /\n- \d{4}-\d{2}-\d{2} \d{2}:\d{2}｜Mac DSH｜排序｜—｜调整当前记录顺序：R3 \/ R1 \/ R2\n$/)

  response = await postAction(base, { op: 'reorder', ids: ['R3', 'R1', 'R2'], baseRevision: rev3 })
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.result.op, 'reorder')
  assert.equal(payload.result.changed, false)
  assert.equal(payload.state.revision, rev3)
  assert.equal(fs.readFileSync(file, 'utf8'), reorderedFile)

  for (const stale of [
    { op: 'reorder', ids: ['R2', 'R3', 'R1'], baseRevision: rev2 },
    { op: 'reorder', ids: ['R3', 'R1', 'R2'], baseRevision: rev2 },
  ]) {
    response = await postAction(base, stale)
    assert.equal(response.status, 409)
    assert.equal((await response.json()).code, 'document_changed')
  }
  assert.equal(fs.readFileSync(file, 'utf8'), reorderedFile)

  // Completed records cannot be directly edited or included in a reorder permutation.
  response = await postAction(base, { op: 'complete', id: 'R1', baseRevision: rev3 })
  assert.equal(response.status, 200)
  payload = await response.json()
  const rev4 = payload.state.revision
  assert.deepEqual(payload.state.document.activeRecords.map((record) => record.id), ['R3', 'R2'])
  const completedFile = fs.readFileSync(file, 'utf8')
  response = await postAction(base, { op: 'direct_edit', id: 'R1', title: '已结束仍编辑', body: 'x', baseRevision: rev4 })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'record_closed')
  response = await postAction(base, { op: 'reorder', ids: ['R1', 'R3', 'R2'], baseRevision: rev4 })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'record_closed')
  assert.equal(fs.readFileSync(file, 'utf8'), completedFile)

  // Conflict copies: both new actions require the acknowledgement token; stale drafts stay refused even with it.
  const copyPath = path.join(dir, '备忘录 (conflicted copy).txt')
  fs.writeFileSync(copyPath, 'COPY stay\n', 'utf8')
  response = await postAction(base, { op: 'direct_edit', id: 'R2', title: '冲突HTTP', body: '冲突正文', baseRevision: rev4 })
  assert.equal(response.status, 409)
  payload = await response.json()
  assert.equal(payload.code, 'conflict_copies')
  const ackToken = payload.ackToken
  assert.match(ackToken, /^[0-9a-f]{32}$/)
  assert.equal(payload.conflictCopies.length, 1)
  response = await postAction(base, { op: 'reorder', ids: ['R2', 'R3'], baseRevision: rev4 })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'conflict_copies')
  response = await postAction(base, {
    op: 'direct_edit', id: 'R2', title: '旧版带令牌', body: 'x', baseRevision: rev3, ackToken,
  })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'document_changed')
  response = await postAction(base, { op: 'reorder', ids: ['R2', 'R3'], baseRevision: rev3, ackToken })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'document_changed')
  assert.equal(fs.readFileSync(file, 'utf8'), completedFile)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), 'COPY stay\n')

  response = await postAction(base, {
    op: 'direct_edit', id: 'R2', title: '冲突HTTP', body: '冲突正文', baseRevision: rev4, ackToken,
  })
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.result.changed, true)
  const rev5 = payload.state.revision
  r2 = payload.state.document.activeRecords.find((record) => record.id === 'R2')
  assert.equal(r2.title, '冲突HTTP')
  assert.deepEqual(r2.bodyItems, ['冲突正文'])
  assert.deepEqual(r2.updates, [{ date: today, text: 'HTTP 更新文字' }])
  assert.deepEqual(r2.reminders, ['提醒：2026-12-25 复核预算'])
  assert.match(payload.state.document.changeLog.at(-1).summary, /^直接编辑：冲突HTTP \/ 冲突正文（存在冲突副本，已确认仅写入主文档）$/)
  assert.match(fs.readFileSync(file, 'utf8'), /### R2 — 冲突HTTP\n- 冲突正文\n- 更新（\d{4}-\d{2}-\d{2}）：HTTP 更新文字\n- 提醒：2026-12-25 复核预算\n/)

  response = await postAction(base, { op: 'reorder', ids: ['R2', 'R3'], baseRevision: rev5, ackToken })
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.result.changed, true)
  assert.deepEqual(payload.result.order, ['R2', 'R3'])
  assert.deepEqual(payload.state.document.activeRecords.map((record) => record.id), ['R2', 'R3'])
  assert.match(payload.state.document.changeLog.at(-1).summary, /^调整当前记录顺序：R2 \/ R3（存在冲突副本，已确认仅写入主文档）$/)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), 'COPY stay\n')
  const finalText = fs.readFileSync(file, 'utf8')
  assert.deepEqual([...finalText.matchAll(/^###\s+(R\d+)/gm)].map((match) => match[1]), ['R2', 'R3'])
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'notes stay\n')
  assert.equal(fs.readFileSync(dataPath, 'utf8'), '{"stay":true}\n')

  // Both actions are memo-only over HTTP as well.
  response = await postAction(base, { op: 'direct_edit', document: 'notes.md', id: 'R1', title: 'x', body: 'y' })
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'invalid_operation')
  response = await postAction(base, { op: 'reorder', document: 'notes.md', ids: ['R1'] })
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'invalid_operation')
  response = await postAction(base, { op: 'direct_edit', document: 'data.json', id: 'R1', title: 'x', body: 'y' })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'read_only_document')
  response = await postAction(base, { op: 'reorder', document: 'data.json', ids: ['R1'] })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'read_only_document')
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'notes stay\n')
  assert.equal(fs.readFileSync(dataPath, 'utf8'), '{"stay":true}\n')
  assert.deepEqual(fs.readdirSync(dir).sort(), ['data.json', 'notes.md', '备忘录 (conflicted copy).txt', '备忘录.txt'].sort())
})
