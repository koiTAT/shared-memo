import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { MemoError, analyzeDocument, planMutation, publicDocument } from '../lib/memo.js'
import { createMemoService } from '../lib/service.js'
import { ACTION_OPERATIONS, createMemoWorkspace } from '../lib/workspace.js'
import { V3, lineDiff, linesWithoutCount, makeTempDir, wPara, writeDoc, writeDocx } from './fixtures.mjs'

const NOW = new Date(2026, 11, 20, 12, 34, 0)
const OPTS = { now: NOW, platform: 'darwin' }

function isMemoError(code, status) {
  return (error) => error instanceof MemoError && error.code === code && error.status === status
}

function withoutSectionThree(raw) {
  return raw.replace(/## 三、用户对 AI 说的话（\*）\n\n[\s\S]*?\n\n## 四、/, '## 四、')
}

function fixedService(filePath) {
  return createMemoService({
    filePath,
    platform: 'darwin',
    now: () => new Date(2026, 11, 20, 12, 34, 0),
  })
}

test('parses optional section III AI statements, legacy 4-column and new 5-column completion rows', () => {
  const doc = analyzeDocument(V3)
  assert.deepEqual(doc.aiStatements, [
    '*示例留言一（示例）',
    '*示例留言二（示例）',
  ])
  assert.deepEqual(doc.aiStatementEntries, [
    { text: '*示例留言一（示例）', raw: '- *示例留言一（示例）' },
    { text: '*示例留言二（示例）', raw: '- *示例留言二（示例）' },
  ])
  // Section III does not change the required v3 counts.
  assert.deepEqual(doc.counts, { current: 3, completed: 0, changeLog: 4, records: 3 })
  const pub = publicDocument(doc)
  assert.deepEqual(pub.aiStatements, doc.aiStatements)
  assert.deepEqual(pub.aiStatementEntries, doc.aiStatementEntries)

  // Placeholder (fullwidth or halfwidth) parses as no statements.
  const placeholder = V3.replace(
    /## 三、用户对 AI 说的话（\*）\n\n[\s\S]*?\n\n## 四、/,
    '## 三、用户对 AI 说的话（*）\n\n（暂无）\n\n## 四、',
  )
  assert.notEqual(placeholder, V3)
  const empty = analyzeDocument(placeholder)
  assert.deepEqual(empty.aiStatements, [])
  assert.deepEqual(empty.aiStatementEntries, [])
  assert.deepEqual(empty.counts, doc.counts)
  const halfwidth = placeholder.replace('（暂无）', '(暂无)')
  assert.deepEqual(analyzeDocument(halfwidth).aiStatements, [])

  // Section III is optional: old documents without it still parse.
  const noAi = withoutSectionThree(V3)
  assert.equal(noAi.includes('用户对 AI 说的话'), false)
  const legacyNoAi = analyzeDocument(noAi)
  assert.deepEqual(legacyNoAi.aiStatements, [])
  assert.deepEqual(legacyNoAi.aiStatementEntries, [])
  assert.deepEqual(legacyNoAi.records.map((record) => record.id), ['R1', 'R2', 'R3'])
  assert.deepEqual(legacyNoAi.counts, doc.counts)
  assert.deepEqual(publicDocument(legacyNoAi).aiStatements, [])

  // Bullet lines lose only the list marker; plain lines still parse as statements.
  const rawStatements = V3.replace(
    /## 三、用户对 AI 说的话（\*）\n\n[\s\S]*?\n\n## 四、/,
    '## 三、用户对 AI 说的话（*）\n\n*没有横线的语句\n- 普通要点\n- *带星号要点\n\n## 四、',
  )
  const parsedStatements = analyzeDocument(rawStatements)
  assert.deepEqual(parsedStatements.aiStatements, ['*没有横线的语句', '普通要点', '*带星号要点'])
  assert.deepEqual(parsedStatements.aiStatementEntries.map((entry) => entry.raw), [
    '*没有横线的语句',
    '- 普通要点',
    '- *带星号要点',
  ])

  // Legacy rows: four columns, no title. New rows: fifth title column.
  const rows = V3.replace('（暂无）', [
    '- R2｜完成｜2026-12-20 11:00｜Windows DSH',
    '- R3｜完成｜2026-12-20 12:00｜Mac DSH｜示例计划',
  ].join('\n'))
  const withRows = analyzeDocument(rows)
  assert.deepEqual(withRows.completedEntries.map((entry) => entry.id), ['R2', 'R3'])
  assert.deepEqual(withRows.completedEntries.map((entry) => entry.title), ['', '示例计划'])
  assert.equal(withRows.completedEntries[0].time, '2026-12-20 11:00')
  assert.equal(withRows.completedEntries[0].device, 'Windows DSH')
  assert.equal(withRows.completedEntries[0].parsed, true)
  // Legacy duplicate rows may still have their body in section II.
  assert.equal(withRows.completedEntries[0].record.id, 'R2')
  assert.equal(withRows.completedEntries[0].record.title, '示例项目')
  assert.equal(withRows.completedEntries[1].time, '2026-12-20 12:00')
  assert.equal(withRows.completedEntries[1].device, 'Mac DSH')
  assert.equal(withRows.completedEntries[1].title, '示例计划')
  assert.equal(withRows.completedEntries[1].record.title, '示例计划')
  assert.deepEqual(publicDocument(withRows).completedEntries.map((entry) => entry.title), ['', '示例计划'])
  assert.deepEqual(withRows.activeRecords.map((record) => record.id), ['R1'])

  // ASCII pipe separators are accepted by the same legacy parser.
  const asciiRows = V3.replace('（暂无）', '- R9 | 完成 | 2026-12-20 12:00 | Mac DSH | 标题 | 附注')
  const ascii = analyzeDocument(asciiRows).completedEntries[0]
  assert.equal(ascii.id, 'R9')
  assert.equal(ascii.status, '完成')
  assert.equal(ascii.device, 'Mac DSH')
  assert.equal(ascii.title, '标题｜附注')

  // Duplicate rows for one id stay deduplicated: the latest row wins.
  const duplicated = V3.replace('（暂无）', [
    '- R2｜完成｜2026-12-20 11:00｜Windows DSH',
    '- R2｜完成｜2026-12-20 12:34｜Mac DSH｜示例项目',
  ].join('\n'))
  const deduped = analyzeDocument(duplicated)
  assert.equal(deduped.completedEntries.length, 1)
  assert.equal(deduped.completedEntries[0].title, '示例项目')
  assert.equal(deduped.completedEntries[0].time, '2026-12-20 12:34')
  assert.equal(deduped.completedEntries[0].device, 'Mac DSH')
  assert.equal(deduped.activeRecords.some((record) => record.id === 'R2'), false)

  // If a legacy (title-less) row is appended after a titled row for the same
  // id, the latest time/device still win but the known title is preserved.
  const legacyAfterTitle = V3.replace('（暂无）', [
    '- R2｜完成｜2026-12-20 12:34｜Mac DSH｜示例项目',
    '- R2｜完成｜2026-12-20 13:00｜Windows DSH',
  ].join('\n'))
  const merged = analyzeDocument(legacyAfterTitle).completedEntries
  assert.equal(merged.length, 1)
  assert.equal(merged[0].title, '示例项目')
  assert.equal(merged[0].time, '2026-12-20 13:00')
  assert.equal(merged[0].device, 'Windows DSH')
  const pubMerged = publicDocument(analyzeDocument(legacyAfterTitle)).completedEntries[0]
  assert.equal(pubMerged.title, '示例项目')
  assert.equal(pubMerged.time, '2026-12-20 13:00')
})

test('complete appends a sanitized title only when the record has one; legacy rows remain accepted', () => {
  const titled = planMutation(V3, { op: 'complete', id: 'R2' }, OPTS)
  assert.equal(titled.result.title, '示例项目')
  assert.match(titled.nextText, /## 四、已完成／已删除\n\n- R2｜完成｜2026-12-20 12:34｜Mac DSH｜示例项目\n\n## 五、/)
  const parsedTitled = analyzeDocument(titled.nextText)
  const entry = parsedTitled.completedEntries[0]
  assert.equal(entry.id, 'R2')
  assert.equal(entry.status, '完成')
  assert.equal(entry.time, '2026-12-20 12:34')
  assert.equal(entry.device, 'Mac DSH')
  assert.equal(entry.title, '示例项目')
  assert.equal(entry.record, null)
  assert.equal(publicDocument(parsedTitled).completedEntries[0].title, '示例项目')

  // R1 has no title: keep the legacy four-column row with no trailing separator.
  const untitled = planMutation(V3, { op: 'complete', id: 'R1' }, OPTS)
  assert.equal(untitled.result.title, '')
  assert.match(untitled.nextText, /## 四、已完成／已删除\n\n- R1｜完成｜2026-12-20 12:34｜Mac DSH\n\n## 五、/)
  assert.equal(untitled.nextText.includes('｜Mac DSH｜\n'), false)
  const parsedUntitled = analyzeDocument(untitled.nextText)
  assert.equal(parsedUntitled.completedEntries[0].title, '')
  assert.equal(parsedUntitled.completedEntries[0].device, 'Mac DSH')

  // Titles containing the separator are sanitized so columns stay unambiguous.
  const piped = V3.replace('### R3 — 示例计划', '### R3 — 周边｜设计 | 补充')
  const completedPiped = planMutation(piped, { op: 'complete', id: 'R3' }, OPTS)
  assert.equal(completedPiped.result.title, '周边 / 设计 / 补充')
  const row = completedPiped.nextText.split('\n').find((line) => line.startsWith('- R3｜完成｜'))
  assert.equal(row, '- R3｜完成｜2026-12-20 12:34｜Mac DSH｜周边 / 设计 / 补充')
  assert.equal((row.match(/｜/g) || []).length, 4)
  const parsedPiped = analyzeDocument(completedPiped.nextText).completedEntries[0]
  assert.equal(parsedPiped.id, 'R3')
  assert.equal(parsedPiped.device, 'Mac DSH')
  assert.equal(parsedPiped.title, '周边 / 设计 / 补充')

  // Completing again is still a no-op and reports the stored title.
  const again = planMutation(titled.nextText, { op: 'complete', id: 'R2' }, OPTS)
  assert.equal(again.changed, false)
  assert.equal(again.result.alreadyCompleted, true)
  assert.equal(again.result.title, '示例项目')
  assert.equal(again.nextText, titled.nextText)
})

test('set_ai replaces section III with normalized bullets, appends an 编辑 log row, and clears to placeholder', () => {
  const plan = planMutation(V3, { op: 'set_ai', text: '*新句子一\n第二句\n- 已有要点' }, OPTS)
  assert.equal(plan.changed, true)
  assert.equal(plan.result.op, 'set_ai')
  assert.equal(plan.result.changed, true)
  assert.equal(plan.result.rebased, false)
  assert.equal(plan.result.count, 3)
  assert.equal(plan.result.time, '2026-12-20 12:34')
  assert.equal(plan.result.device, 'Mac DSH')
  const diff = lineDiff(linesWithoutCount(V3), linesWithoutCount(plan.nextText))
  assert.deepEqual(diff.removed, [
    '- *示例留言一（示例）',
    '- *示例留言二（示例）',
  ])
  assert.deepEqual(diff.added, [
    '- *新句子一',
    '- 第二句',
    '- 已有要点',
    '- 2026-12-20 12:34｜Mac DSH｜编辑｜第三节｜更新「用户对 AI 说的话」',
  ])
  assert.match(plan.nextText, /## 三、用户对 AI 说的话（\*）\n\n- \*新句子一\n- 第二句\n- 已有要点\n\n## 四、已完成／已删除\n\n（暂无）\n\n## 五、/)
  const doc = analyzeDocument(plan.nextText)
  assert.deepEqual(doc.aiStatements, ['*新句子一', '第二句', '已有要点'])
  assert.deepEqual(doc.aiStatementEntries.map((entry) => entry.raw), ['- *新句子一', '- 第二句', '- 已有要点'])
  assert.deepEqual(doc.counts, { current: 3, completed: 0, changeLog: 5, records: 3 })
  assert.deepEqual(doc.records, analyzeDocument(V3).records, 'section III edits must not alter records')
  assert.deepEqual(doc.completed, [], 'section III edits must not alter completed rows')
  assert.equal(doc.changeLog.length, 5)
  assert.equal(doc.changeLog.at(-1).time, '2026-12-20 12:34')
  assert.equal(doc.changeLog.at(-1).device, 'Mac DSH')
  assert.equal(doc.changeLog.at(-1).action, '编辑')
  assert.equal(doc.changeLog.at(-1).target, '第三节')
  assert.equal(doc.changeLog.at(-1).summary, '更新「用户对 AI 说的话」')

  // Existing bullets are preserved; missing bullets are prefixed with "- ".
  const normalized = planMutation(V3, { op: 'set_ai', text: '- *甲\n*乙\n  丙  \n\n\n- 丁' }, OPTS)
  assert.match(normalized.nextText, /## 三、用户对 AI 说的话（\*）\n\n- \*甲\n- \*乙\n- 丙\n- 丁\n\n## 四、/)
  assert.deepEqual(analyzeDocument(normalized.nextText).aiStatements, ['*甲', '*乙', '丙', '丁'])
  // Lines with a bare asterisk (no space) are statement text, so a bullet is added.
  assert.match(planMutation(V3, { op: 'set_ai', text: '*无空格' }, OPTS).nextText, /\n- \*无空格\n/)

  // Empty or whitespace-only input clears section III to the placeholder and logs the edit.
  for (const clearedText of ['', '  \n\t \n']) {
    const cleared = planMutation(V3, { op: 'set_ai', text: clearedText }, OPTS)
    assert.equal(cleared.result.count, 0)
    assert.match(cleared.nextText, /## 三、用户对 AI 说的话（\*）\n\n（暂无）\n\n## 四、已完成／已删除\n\n（暂无）\n\n## 五、/)
    assert.deepEqual(analyzeDocument(cleared.nextText).aiStatements, [])
    assert.match(cleared.nextText, /\n- 2026-12-20 12:34｜Mac DSH｜编辑｜第三节｜更新「用户对 AI 说的话」\n$/)
    assert.equal(analyzeDocument(cleared.nextText).counts.changeLog, 5)
  }
})

test('set_ai inserts a missing section III, preserves CRLF/BOM, and validates input', () => {
  const noAi = withoutSectionThree(V3)
  assert.equal(noAi.includes('用户对 AI 说的话'), false)
  const inserted = planMutation(noAi, { op: 'set_ai', text: '第一条补充\n- 第二条补充' }, OPTS)
  assert.equal((inserted.nextText.match(/## 三、用户对 AI 说的话（\*）/g) || []).length, 1)
  assert.match(
    inserted.nextText,
    /- 由于有经验，项目与定制组件可以自己制作。\n\n## 三、用户对 AI 说的话（\*）\n\n- 第一条补充\n- 第二条补充\n\n## 四、已完成／已删除\n\n（暂无）\n\n## 五、/,
  )
  const parsed = analyzeDocument(inserted.nextText)
  assert.deepEqual(parsed.aiStatements, ['第一条补充', '第二条补充'])
  assert.deepEqual(parsed.records.map((record) => record.id), ['R1', 'R2', 'R3'])
  assert.equal(parsed.counts.changeLog, 5)
  assert.equal(parsed.changeLog.at(-1).action, '编辑')
  assert.equal(parsed.changeLog.at(-1).target, '第三节')
  // A second edit now updates the newly inserted section in place.
  const again = planMutation(inserted.nextText, { op: 'set_ai', text: '只留一条' }, OPTS)
  assert.equal((again.nextText.match(/## 三、用户对 AI 说的话（\*）/g) || []).length, 1)
  assert.deepEqual(analyzeDocument(again.nextText).aiStatements, ['只留一条'])
  assert.equal(analyzeDocument(again.nextText).counts.changeLog, 6)

  // CRLF + BOM style is preserved by the section replacement.
  const crlf = '\uFEFF' + V3.replace(/\n/g, '\r\n')
  const crlfPlan = planMutation(crlf, { op: 'set_ai', text: '第一句\n第二句' }, OPTS)
  assert.equal(crlfPlan.nextText.charCodeAt(0), 0xFEFF)
  assert.ok(crlfPlan.nextText.includes('## 三、用户对 AI 说的话（*）\r\n\r\n- 第一句\r\n- 第二句\r\n\r\n## 四、'))
  assert.equal(crlfPlan.nextText.replace(/\r\n/g, '').includes('\n'), false)
  assert.deepEqual(analyzeDocument(crlfPlan.nextText).aiStatements, ['第一句', '第二句'])

  // Missing trailing newline in the source is preserved.
  const noTrailing = planMutation(V3.replace(/\n$/, ''), { op: 'set_ai', text: '没有末尾换行' }, OPTS)
  assert.equal(noTrailing.nextText.endsWith('\n'), false)
  assert.equal(analyzeDocument(noTrailing.nextText).aiStatements[0], '没有末尾换行')

  assert.throws(() => planMutation(V3, { op: 'set_ai', text: 42 }, OPTS), isMemoError('text_required', 400))
  assert.throws(() => planMutation(V3, { op: 'set_ai', text: null }, OPTS), isMemoError('text_required', 400))
  assert.throws(() => planMutation(V3, { op: 'set_ai', text: 'bad\u0000text' }, OPTS), isMemoError('invalid_request', 400))
  assert.throws(() => planMutation(V3, { op: 'set_ai', text: 'x'.repeat(20_001) }, OPTS), isMemoError('text_too_long', 400))
  assert.throws(
    () => planMutation(V3, { op: 'set_ai', text: Array.from({ length: 201 }, () => 'x').join('\n') }, OPTS),
    isMemoError('text_too_long', 400),
  )
  // 200 lines is the allowed maximum.
  const maxLines = planMutation(V3, { op: 'set_ai', text: Array.from({ length: 200 }, (_, index) => `line ${index + 1}`).join('\n') }, OPTS)
  assert.equal(analyzeDocument(maxLines.nextText).aiStatements.length, 200)
})

test('memo service set_ai rejects stale revisions and conflict copies without auto-replay, then applies explicit retries', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memoPath = path.join(dir, '备忘录.txt')
  const otherPath = writeDoc(dir, 'other.md', 'KEEP OTHER FILE\n')
  const faqPath = writeDoc(dir, '示例 FAQ.md', '# FAQ\n- existing\n')
  fs.writeFileSync(memoPath, V3, 'utf8')
  const copyPath = path.join(dir, '备忘录 (conflicted copy).txt')
  const service = fixedService(memoPath)

  const initial = service.getState()
  assert.deepEqual(initial.document.aiStatements, [
    '*示例留言一（示例）',
    '*示例留言二（示例）',
  ])

  const first = service.performAction({ op: 'set_ai', text: '*服务层新句\n第二句', baseRevision: initial.revision })
  assert.equal(first.result.op, 'set_ai')
  assert.equal(first.result.changed, true)
  assert.equal(first.result.count, 2)
  assert.equal(first.result.rebased, false)
  assert.deepEqual(first.state.document.aiStatements, ['*服务层新句', '第二句'])
  assert.deepEqual(first.state.document.counts, { current: 3, completed: 0, changeLog: 5, records: 3 })
  assert.equal(first.state.document.changeLog.at(-1).action, '编辑')
  assert.equal(first.state.document.changeLog.at(-1).target, '第三节')
  assert.equal(first.state.document.changeLog.at(-1).summary, '更新「用户对 AI 说的话」')
  const firstText = fs.readFileSync(memoPath, 'utf8')
  assert.match(firstText, /## 三、用户对 AI 说的话（\*）\n\n- \*服务层新句\n- 第二句\n\n## 四、/)
  assert.match(firstText, /- 2026-12-20 12:34｜Mac DSH｜编辑｜第三节｜更新「用户对 AI 说的话」\n$/)
  assert.equal(fs.readFileSync(otherPath, 'utf8'), 'KEEP OTHER FILE\n')
  assert.equal(fs.readFileSync(faqPath, 'utf8'), '# FAQ\n- existing\n')

  // A stale baseRevision (a page that did not see the first edit) is refused:
  // no auto-replay, no write, no extra log row.
  let staleError = null
  try {
    service.performAction({ op: 'set_ai', text: '旧页面草稿覆盖', baseRevision: initial.revision })
  } catch (error) {
    staleError = error
  }
  assert.ok(staleError instanceof MemoError)
  assert.equal(staleError.code, 'document_changed')
  assert.equal(staleError.status, 409)
  assert.equal(staleError.details.path, memoPath)
  assert.equal(fs.readFileSync(memoPath, 'utf8'), firstText, 'stale set_ai must not overwrite the newer text')
  assert.deepEqual(service.getState().document.aiStatements, ['*服务层新句', '第二句'])
  assert.equal(service.getState().document.counts.changeLog, 5)

  // Conflict copy: write requires the acknowledgement token; stale revision
  // is still rejected even when the token is correct.
  fs.writeFileSync(copyPath, V3, 'utf8')
  const copyBefore = fs.readFileSync(copyPath, 'utf8')
  const latest = service.getState()
  assert.equal(latest.conflictCopies.length, 1)
  let conflictError = null
  try {
    service.performAction({ op: 'set_ai', text: '*确认前', baseRevision: latest.revision })
  } catch (error) {
    conflictError = error
  }
  assert.ok(conflictError instanceof MemoError)
  assert.equal(conflictError.code, 'conflict_copies')
  assert.equal(conflictError.status, 409)
  assert.equal(conflictError.details.conflictCopies.length, 1)
  assert.match(conflictError.details.ackToken, /^[0-9a-f]{32}$/)
  assert.equal(fs.readFileSync(memoPath, 'utf8'), firstText)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), copyBefore)

  assert.throws(
    () => service.performAction({ op: 'set_ai', text: '*错误令牌', baseRevision: latest.revision, ackToken: 'wrong' }),
    isMemoError('conflict_copies', 409),
  )
  assert.throws(
    () => service.performAction({ op: 'set_ai', text: '*旧版本', baseRevision: initial.revision, ackToken: conflictError.details.ackToken }),
    isMemoError('document_changed', 409),
  )
  assert.equal(fs.readFileSync(memoPath, 'utf8'), firstText)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), copyBefore)

  const confirmed = service.performAction({
    op: 'set_ai',
    text: '*确认后第一句\n- 确认后第二句',
    baseRevision: latest.revision,
    ackToken: conflictError.details.ackToken,
  })
  assert.deepEqual(confirmed.state.document.aiStatements, ['*确认后第一句', '确认后第二句'])
  assert.equal(confirmed.state.document.counts.changeLog, 6)
  assert.equal(confirmed.state.document.changeLog.at(-1).action, '编辑')
  assert.equal(confirmed.state.document.changeLog.at(-1).target, '第三节')
  assert.match(confirmed.state.document.changeLog.at(-1).summary, /更新「用户对 AI 说的话」/)
  assert.match(confirmed.state.document.changeLog.at(-1).summary, /存在冲突副本，已确认仅写入主文档/)
  const confirmedText = fs.readFileSync(memoPath, 'utf8')
  assert.match(confirmedText, /## 三、用户对 AI 说的话（\*）\n\n- \*确认后第一句\n- 确认后第二句\n\n## 四、/)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), copyBefore, 'the conflict copy must never be modified or merged')
  assert.equal(fs.readFileSync(otherPath, 'utf8'), 'KEEP OTHER FILE\n')
  assert.equal(service.getState().document.aiStatements.length, 2)

  // Empty input clears to the placeholder; only section III + log change.
  fs.unlinkSync(copyPath)
  const cleared = service.performAction({ op: 'set_ai', text: '  \n ', baseRevision: confirmed.state.revision })
  assert.equal(cleared.result.count, 0)
  assert.deepEqual(cleared.state.document.aiStatements, [])
  assert.deepEqual(cleared.state.document.aiStatementEntries, [])
  assert.equal(cleared.state.document.counts.changeLog, 7)
  const clearedText = fs.readFileSync(memoPath, 'utf8')
  assert.match(clearedText, /## 三、用户对 AI 说的话（\*）\n\n（暂无）\n\n## 四、已完成／已删除\n\n（暂无）\n\n## 五、/)
  assert.equal(clearedStateRecords(clearedText), 3)
  assert.equal(fs.readdirSync(dir).sort().join(','), ['示例 FAQ.md', 'other.md', '备忘录.txt'].sort().join(','))
  assert.equal(fs.existsSync(copyPath), false)
})

function clearedStateRecords(text) {
  return analyzeDocument(text).records.length
}

test('action routing accepts set_ai for memos and rejects it for text/docx/other files without writes', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  writeDoc(dir, '备忘录.txt', V3)
  const notesPath = writeDoc(dir, 'notes.md', 'plain text\n')
  const docxPath = writeDocx(dir, 'plan.docx', wPara('标题', { style: 'Heading1' }) + wPara('正文'))
  const otherPath = writeDoc(dir, 'data.json', '{"a":1}\n')
  const docxBefore = fs.readFileSync(docxPath)
  const ws = createMemoWorkspace({ folderPath: dir }, { platform: 'darwin', now: () => new Date(2026, 11, 20, 12, 34, 0) })

  assert.ok(ACTION_OPERATIONS.includes('set_ai'))
  const state0 = ws.getState()
  assert.deepEqual(state0.state.document.aiStatements, [
    '*示例留言一（示例）',
    '*示例留言二（示例）',
  ])
  const updated = ws.performAction({ op: 'set_ai', text: '工作区新句\n第二句', baseRevision: state0.state.revision })
  assert.equal(updated.kind, 'memo')
  assert.equal(updated.result.op, 'set_ai')
  assert.equal(updated.result.count, 2)
  assert.equal(updated.selected, '备忘录.txt')
  assert.deepEqual(updated.state.document.aiStatements, ['工作区新句', '第二句'])
  assert.equal(updated.state.document.changeLog.at(-1).target, '第三节')
  assert.deepEqual(ws.getState().state.document.aiStatements, ['工作区新句', '第二句'])
  const memoText = fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8')
  assert.match(memoText, /## 三、用户对 AI 说的话（\*）\n\n- 工作区新句\n- 第二句\n\n## 四、/)

  assert.throws(
    () => ws.performAction({ op: 'set_ai', text: 'x', baseRevision: 'r', document: 'notes.md' }),
    isMemoError('invalid_operation', 400),
  )
  for (const name of ['plan.docx', 'data.json']) {
    assert.throws(
      () => ws.performAction({ op: 'set_ai', text: 'x', baseRevision: 'r', document: name }),
      isMemoError('read_only_document', 409),
      name + ' must stay read-only for set_ai',
    )
  }
  assert.throws(
    () => ws.performAction({ op: 'set_ai', text: 'x', baseRevision: 'r', document: 'missing.md' }),
    isMemoError('document_not_found', 404),
  )
  assert.throws(
    () => ws.performAction({ op: 'set_ai', text: 'x', baseRevision: 'r', document: '../escape.txt' }),
    isMemoError('invalid_document', 400),
  )
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'plain text\n')
  assert.equal(fs.readFileSync(docxPath).equals(docxBefore), true)
  assert.equal(fs.readFileSync(otherPath, 'utf8'), '{"a":1}\n')
  assert.equal(fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8'), memoText)
})

test('every changed mutation refreshes an existing last-updated header date', () => {
  const later = new Date(2026, 11, 21, 9, 5, 0)
  const plan = planMutation(V3, { op: 'add', text: '次日新增' }, { now: later, platform: 'darwin' })
  assert.match(plan.nextText, /^> 最后更新：2026-12-21　｜　文档版本：v3$/m)
  assert.equal(plan.changed, true)
})
