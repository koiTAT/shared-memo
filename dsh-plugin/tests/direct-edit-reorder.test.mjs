import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { MemoError, analyzeDocument, planMutation, publicDocument } from '../lib/memo.js'
import { createMemoService } from '../lib/service.js'
import { ACTION_OPERATIONS, createMemoWorkspace } from '../lib/workspace.js'
import { V3, makeTempDir, templateDoc, wPara, writeDoc, writeDocx } from './fixtures.mjs'

const NOW = new Date(2026, 11, 20, 12, 34, 0)
const LATER = new Date(2026, 11, 21, 9, 5, 0)
const OPTS = { now: NOW, platform: 'darwin' }
const LATER_OPTS = { now: LATER, platform: 'darwin' }

const WITH_REMINDER = V3.replace(
  '- 图待定，预算问题。',
  '- 图待定，预算问题。\n- 提醒：2026-12-25 复核预算',
)
// One existing single-line update followed by a continuation line on R2.
const WITH_UPDATE = planMutation(WITH_REMINDER, {
  op: 'update',
  id: 'R2',
  text: '预算改为 150 元\n补充说明',
}, OPTS).nextText

function isMemoError(code, status) {
  return (error) => error instanceof MemoError && error.code === code && error.status === status
}

function blockOf(text, id) {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => line === `### ${id}` || line.startsWith(`### ${id} `))
  assert.notEqual(start, -1, `block ${id} missing`)
  let end = start + 1
  while (end < lines.length && !/^#{2,3}\s/.test(lines[end])) end += 1
  while (end > start && lines[end - 1].trim() === '') end -= 1
  return lines.slice(start, end).join('\n')
}

function activeIds(text) {
  return analyzeDocument(text).activeRecords.map((record) => record.id)
}

function fixedService(filePath, now = NOW) {
  return createMemoService({
    filePath,
    platform: 'darwin',
    now: () => new Date(now.getTime()),
  })
}

test('public records expose editable bodyItems, updates and reminders separately from raw items', () => {
  const doc = analyzeDocument(WITH_UPDATE)
  const pub = publicDocument(doc)
  const r2 = pub.activeRecords.find((record) => record.id === 'R2')
  assert.deepEqual(r2.bodyItems, [
    '关于 示例项目的设置：目前看到的是一个 6 元左右空白的。',
    '图待定，预算问题。',
  ])
  assert.deepEqual(r2.updates, [{ date: '2026-12-20', text: '预算改为 150 元\n补充说明' }])
  assert.deepEqual(r2.reminders, ['提醒：2026-12-25 复核预算'])
  // The existing flat items array stays backward compatible.
  assert.deepEqual(r2.items.map((item) => item.text), [
    '关于 示例项目的设置：目前看到的是一个 6 元左右空白的。',
    '图待定，预算问题。',
    '提醒：2026-12-25 复核预算',
    '预算改为 150 元',
    '补充说明',
  ])
  const r1 = pub.activeRecords.find((record) => record.id === 'R1')
  assert.deepEqual(r1.bodyItems, ['示例记录一的内容。'])
  assert.deepEqual(r1.updates, [])
  assert.deepEqual(r1.reminders, [])
  // Completed-entry nested public records expose the same fields.
  const done = planMutation(WITH_UPDATE, { op: 'complete', id: 'R2' }, OPTS)
  const donePub = publicDocument(analyzeDocument(done.nextText))
  assert.deepEqual(donePub.activeRecords.map((record) => record.id), ['R1', 'R3'])
  assert.deepEqual(donePub.completedEntries[0].title, '示例项目')
})

test('direct_edit rewrites title, body items and update texts while preserving update dates, reminders and counts', () => {
  const plan = planMutation(WITH_UPDATE, {
    op: 'direct_edit',
    id: 'R2',
    title: '  预算复核（新）  ',
    body: '新的正文一\n- 新的正文二',
    updates: [{ date: '2026-12-20', text: '更新后的说明\n更新后的第二行' }],
    baseRevision: 'ignored-by-planner',
  }, LATER_OPTS)

  assert.equal(plan.changed, true)
  assert.deepEqual(plan.result, {
    op: 'direct_edit',
    id: 'R2',
    changed: true,
    rebased: false,
    time: '2026-12-21 09:05',
    device: 'Mac DSH',
    title: '预算复核（新）',
  })
  const expectedBlock = [
    '### R2 — 预算复核（新）',
    '- 新的正文一',
    '- 新的正文二',
    '- 更新（2026-12-20）：更新后的说明',
    '  - 更新后的第二行',
    '- 提醒：2026-12-25 复核预算',
  ].join('\n')
  assert.equal(blockOf(plan.nextText, 'R2'), expectedBlock)
  // Other record blocks are untouched.
  assert.equal(blockOf(plan.nextText, 'R1'), blockOf(WITH_UPDATE, 'R1'))
  assert.equal(blockOf(plan.nextText, 'R3'), blockOf(WITH_UPDATE, 'R3'))
  // Header date is refreshed, the records count heading is unchanged.
  assert.match(plan.nextText, /^> 最后更新：2026-12-21　｜　文档版本：v3$/m)
  assert.match(plan.nextText, /^## 二、当前备忘记录（共 3 条）$/m)
  // The change log keeps old rows and appends the direct-edit row.
  const doc = analyzeDocument(plan.nextText)
  assert.deepEqual(doc.counts, { current: 3, completed: 0, changeLog: 6, records: 3 })
  assert.equal(doc.changeLog.length, 6)
  assert.deepEqual(doc.changeLog.slice(0, 5).map((entry) => entry.raw), analyzeDocument(WITH_UPDATE).changeLog.map((entry) => entry.raw))
  assert.equal(doc.changeLog.at(-1).time, '2026-12-21 09:05')
  assert.equal(doc.changeLog.at(-1).device, 'Mac DSH')
  assert.equal(doc.changeLog.at(-1).action, '编辑')
  assert.equal(doc.changeLog.at(-1).target, 'R2')
  assert.equal(doc.changeLog.at(-1).summary, '直接编辑：预算复核（新） / 新的正文一 / 新的正文二')
  assert.match(plan.nextText, /\n- 2026-12-21 09:05｜Mac DSH｜编辑｜R2｜直接编辑：预算复核（新） \/ 新的正文一 \/ 新的正文二\n$/)
  // Parsed structure round-trips.
  const r2 = doc.activeRecords.find((record) => record.id === 'R2')
  assert.equal(r2.title, '预算复核（新）')
  assert.deepEqual(r2.items.map((item) => item.text), [
    '新的正文一',
    '新的正文二',
    '更新后的说明',
    '更新后的第二行',
    '提醒：2026-12-25 复核预算',
  ])
  const pub = publicDocument(doc).activeRecords.find((record) => record.id === 'R2')
  assert.deepEqual(pub.bodyItems, ['新的正文一', '新的正文二'])
  assert.deepEqual(pub.updates, [{ date: '2026-12-20', text: '更新后的说明\n更新后的第二行' }])
  assert.deepEqual(pub.reminders, ['提醒：2026-12-25 复核预算'])
  // Section III, IV, V boundaries stay intact.
  assert.match(plan.nextText, /## 三、用户对 AI 说的话（\*）\n\n- \*示例留言一（示例）/)
  assert.match(plan.nextText, /## 四、已完成／已删除\n\n（暂无）\n\n## 五、变更日志（只追加）/)
})

test('direct_edit is a no-op for unchanged content, preserves omitted updates, and handles reminders safely', () => {
  const sameTitle = '示例项目'
  const sameBody = '关于 示例项目的设置：目前看到的是一个 6 元左右空白的。\n图待定，预算问题。'
  const noChangeWithUpdates = planMutation(WITH_UPDATE, {
    op: 'direct_edit', id: 'R2', title: sameTitle, body: sameBody,
    updates: [{ date: '2026-12-20', text: '预算改为 150 元\n补充说明' }],
  }, LATER_OPTS)
  assert.equal(noChangeWithUpdates.changed, false)
  assert.equal(noChangeWithUpdates.nextText, WITH_UPDATE)
  assert.deepEqual(noChangeWithUpdates.result, {
    op: 'direct_edit', id: 'R2', changed: false, rebased: false, time: '2026-12-21 09:05', device: 'Mac DSH', title: sameTitle,
  })
  // Omitting updates leaves them untouched and still reports unchanged.
  const noChangeNoUpdates = planMutation(WITH_UPDATE, {
    op: 'direct_edit', id: 'R2', title: sameTitle, body: sameBody,
  }, LATER_OPTS)
  assert.equal(noChangeNoUpdates.changed, false)
  assert.equal(noChangeNoUpdates.nextText, WITH_UPDATE)

  // Changing only the title with updates omitted keeps the update lines and reminder verbatim.
  const titleOnly = planMutation(WITH_UPDATE, {
    op: 'direct_edit', id: 'R2', title: '仅改标题', body: sameBody,
  }, LATER_OPTS)
  assert.equal(titleOnly.changed, true)
  assert.equal(blockOf(titleOnly.nextText, 'R2'), [
    '### R2 — 仅改标题',
    `- ${sameBody.split('\n')[0]}`,
    `- ${sameBody.split('\n')[1]}`,
    '- 更新（2026-12-20）：预算改为 150 元',
    '  - 补充说明',
    '- 提醒：2026-12-25 复核预算',
  ].join('\n'))
  assert.match(titleOnly.nextText, /^> 最后更新：2026-12-21　｜　文档版本：v3$/m)
  assert.deepEqual(analyzeDocument(titleOnly.nextText).activeRecords.find((record) => record.id === 'R2').items.filter((item) => item.kind === 'update').map((item) => [item.date, item.text]), [['2026-12-20', '预算改为 150 元']])

  // Supplying an update as a plain string (or object without date/text alias) keeps the original date.
  const stringUpdates = planMutation(WITH_UPDATE, {
    op: 'direct_edit', id: 'R2', title: sameTitle, body: sameBody, updates: ['字符串更新'],
  }, LATER_OPTS)
  assert.equal(stringUpdates.changed, true)
  assert.match(blockOf(stringUpdates.nextText, 'R2'), /- 更新（2026-12-20）：字符串更新\n- 提醒：2026-12-25 复核预算$/)
  assert.equal(blockOf(stringUpdates.nextText, 'R2').includes('补充说明'), false)
  assert.deepEqual(publicDocument(analyzeDocument(stringUpdates.nextText)).activeRecords.find((record) => record.id === 'R2').updates, [{ date: '2026-12-20', text: '字符串更新' }])

  // A client that includes the existing reminder in body gets one preserved reminder, not a duplicate.
  const bodyWithReminder = planMutation(WITH_REMINDER, {
    op: 'direct_edit', id: 'R2', title: sameTitle, body: '正文替换\n提醒：2026-12-25 复核预算',
  }, LATER_OPTS)
  assert.equal(bodyWithReminder.changed, true)
  const block = blockOf(bodyWithReminder.nextText, 'R2')
  assert.equal((block.match(/提醒：2026-12-25 复核预算/g) || []).length, 1)
  assert.equal(block, ['### R2 — 示例项目', '- 正文替换', '- 提醒：2026-12-25 复核预算'].join('\n'))
  assert.deepEqual(analyzeDocument(bodyWithReminder.nextText).activeRecords.find((record) => record.id === 'R2').items.map((item) => item.text), ['正文替换', '提醒：2026-12-25 复核预算'])

  // An untitled record can stay untitled; its heading remains '### R1'.
  const untitled = planMutation(V3, { op: 'direct_edit', id: 'R1', title: '', body: '新正文' }, LATER_OPTS)
  assert.equal(untitled.changed, true)
  assert.equal(blockOf(untitled.nextText, 'R1'), '### R1\n- 新正文')
  assert.equal(analyzeDocument(untitled.nextText).activeRecords[0].title, '')
})

test('direct_edit validates title, body, updates, update dates and ids without throwing away old error semantics', () => {
  const base = { op: 'direct_edit', id: 'R2', title: '标题', body: '正文' }
  const throws = (patch, code, status = 400) => assert.throws(
    () => planMutation(WITH_UPDATE, { ...base, ...patch }, OPTS),
    (error) => error instanceof MemoError && error.code === code && error.status === status,
    JSON.stringify(patch).slice(0, 100),
  )

  // Title: must be a string, normalized to one line, max 120 chars (empty allowed).
  throws({ title: 123 }, 'invalid_title')
  throws({ title: null }, 'invalid_title')
  throws({ title: undefined }, 'invalid_title')
  throws({ title: '标'.repeat(121) }, 'invalid_title')
  const maxTitle = planMutation(V3, { ...base, title: '标'.repeat(120) }, OPTS)
  assert.equal(maxTitle.result.title, '标'.repeat(120))
  const normalizedTitle = planMutation(V3, { ...base, title: '  多行\n标题\t 测试  ' }, OPTS)
  assert.equal(normalizedTitle.result.title, '多行 标题 测试')

  // Body: non-empty text/array; same 20,000-char and 200-line caps as add/update.
  throws({ body: 42 }, 'text_required')
  throws({ body: ['ok', 42] }, 'text_required')
  throws({ body: '' }, 'text_required')
  throws({ body: '  \n \n' }, 'text_required')
  throws({ body: 'bad\u0000body' }, 'invalid_request')
  throws({ body: 'x'.repeat(20_001) }, 'text_too_long')
  throws({ body: Array.from({ length: 201 }, () => '行').join('\n') }, 'text_too_long')
  throws({ body: '更新（2026-12-20）：试图注入更新' }, 'invalid_request')
  throws({ body: '- 更新（2026-12-20）：试图注入更新' }, 'invalid_request')
  const maxBody = planMutation(V3, { ...base, body: Array.from({ length: 200 }, (_, index) => `第 ${index + 1} 行`).join('\n') }, OPTS)
  assert.equal(analyzeDocument(maxBody.nextText).activeRecords.find((record) => record.id === 'R2').items.length, 200)
  // A plain string array is accepted as an alternative to one-item-per-line text.
  const arrayBody = planMutation(V3, { ...base, body: ['数组一', '数组二'] }, OPTS)
  assert.deepEqual(publicDocument(analyzeDocument(arrayBody.nextText)).activeRecords.find((record) => record.id === 'R2').bodyItems, ['数组一', '数组二'])

  // Updates: optional null/omitted; when present it is an array matching existing updates one-to-one.
  assert.equal(planMutation(WITH_UPDATE, { ...base, updates: null }, OPTS).changed, true)
  throws({ updates: 'not-an-array' }, 'invalid_updates')
  throws({ updates: { 0: { date: '2026-12-20', text: 'x' } } }, 'invalid_updates')
  throws({ updates: [] }, 'invalid_updates')
  throws({ updates: [{ date: '2026-12-20', text: 'a' }, { date: '2026-12-20', text: 'b' }] }, 'invalid_updates')
  throws({ updates: [null] }, 'invalid_updates')
  throws({ updates: [42] }, 'invalid_updates')
  throws({ updates: [[]] }, 'invalid_updates')
  // Dates are validated and cannot be changed; a missing date keeps the original.
  throws({ updates: [{ date: '2026-13-40', text: 'x' }] }, 'invalid_update_date')
  throws({ updates: [{ date: '2026-02-30', text: 'x' }] }, 'invalid_update_date')
  throws({ updates: [{ date: '2026-1-1', text: 'x' }] }, 'invalid_update_date')
  throws({ updates: [{ date: 'not-a-date', text: 'x' }] }, 'invalid_update_date')
  throws({ updates: [{ date: '2026-12-21', text: 'x' }] }, 'invalid_update_date')
  throws({ updates: [{ date: 20261220, text: 'x' }] }, 'invalid_update_date')
  // Update texts obey the same limits as the update action.
  throws({ updates: [{ date: '2026-12-20' }] }, 'text_required')
  throws({ updates: [{ date: '2026-12-20', text: 42 }] }, 'text_required')
  throws({ updates: [{ date: '2026-12-20', text: '   ' }] }, 'text_required')
  throws({ updates: [{ date: '2026-12-20', text: 'bad\u0000' }] }, 'invalid_request')
  throws({ updates: [{ date: '2026-12-20', text: 'x'.repeat(20_001) }] }, 'text_too_long')
  throws({ updates: [{ date: '2026-12-20', text: Array.from({ length: 201 }, () => '行').join('\n') }] }, 'text_too_long')
  const noDate = planMutation(WITH_UPDATE, { ...base, updates: [{ text: '无日期更新' }] }, OPTS)
  assert.deepEqual(publicDocument(analyzeDocument(noDate.nextText)).activeRecords.find((record) => record.id === 'R2').updates, [{ date: '2026-12-20', text: '无日期更新' }])

  // Ids: malformed → invalid_request; unknown → 404; closed (including legacy body left in section II) → 409.
  throws({ id: 'bad id' }, 'invalid_request')
  throws({ id: '' }, 'invalid_request')
  throws({ id: 'R99' }, 'record_not_found', 404)
  const closed = planMutation(V3, { op: 'complete', id: 'R2' }, OPTS).nextText
  assert.throws(
    () => planMutation(closed, { ...base, id: 'R2' }, OPTS),
    (error) => error instanceof MemoError && error.code === 'record_closed' && error.status === 409 && error.details.id === 'R2',
  )
  const legacyClosed = V3.replace('（暂无）', '- R2｜完成｜2026-12-20 11:00｜Windows DSH')
  assert.throws(
    () => planMutation(legacyClosed, { ...base, id: 'R2' }, OPTS),
    (error) => error instanceof MemoError && error.code === 'record_closed' && error.status === 409,
  )
})

test('reorder moves complete record blocks, preserves all record content, count and updates the last-updated date', () => {
  const withFourth = planMutation(WITH_UPDATE, { op: 'add', text: '新增第四条' }, OPTS).nextText
  assert.deepEqual(activeIds(withFourth), ['R1', 'R2', 'R3', 'R-20261220-MAC-01'])
  const before = analyzeDocument(withFourth)
  assert.equal(before.counts.changeLog, 6)
  const beforeBlocks = Object.fromEntries(before.activeRecords.map((record) => [record.id, blockOf(withFourth, record.id)]))
  const newOrder = ['R3', 'R-20261220-MAC-01', 'R1', 'R2']
  const plan = planMutation(withFourth, { op: 'reorder', ids: newOrder }, LATER_OPTS)

  assert.equal(plan.changed, true)
  assert.deepEqual(plan.result, {
    op: 'reorder',
    changed: true,
    rebased: false,
    time: '2026-12-21 09:05',
    device: 'Mac DSH',
    order: newOrder,
  })
  assert.deepEqual(activeIds(plan.nextText), newOrder)
  for (const id of newOrder) {
    assert.equal(blockOf(plan.nextText, id), beforeBlocks[id], `block ${id} must move intact`)
  }
  // R2's body, update (with its date), continuation and reminder all moved with it.
  assert.equal(blockOf(plan.nextText, 'R2'), [
    '### R2 — 示例项目',
    '- 关于 示例项目的设置：目前看到的是一个 6 元左右空白的。',
    '- 图待定，预算问题。',
    '- 提醒：2026-12-25 复核预算',
    '- 更新（2026-12-20）：预算改为 150 元',
    '  - 补充说明',
  ].join('\n'))
  // Count heading unchanged; header date refreshed; logs appended in new-order wording.
  assert.match(plan.nextText, /^## 二、当前备忘记录（共 4 条）$/m)
  assert.match(plan.nextText, /^> 最后更新：2026-12-21　｜　文档版本：v3$/m)
  const after = analyzeDocument(plan.nextText)
  assert.deepEqual(after.counts, { current: 4, completed: 0, changeLog: 7, records: 4 })
  assert.deepEqual(after.changeLog.slice(0, 6).map((entry) => entry.raw), before.changeLog.map((entry) => entry.raw))
  assert.equal(after.changeLog.at(-1).action, '排序')
  assert.equal(after.changeLog.at(-1).target, '—')
  assert.equal(after.changeLog.at(-1).summary, '调整当前记录顺序：R3 / R-20261220-MAC-01 / R1 / R2')
  assert.match(plan.nextText, /\n- 2026-12-21 09:05｜Mac DSH｜排序｜—｜调整当前记录顺序：R3 \/ R-20261220-MAC-01 \/ R1 \/ R2\n$/)
  // Section III / IV / V boundaries and heading are intact.
  assert.match(plan.nextText, /\n\n## 三、用户对 AI 说的话（\*）\n\n- \*示例留言一（示例）/)
  assert.match(plan.nextText, /## 四、已完成／已删除\n\n（暂无）\n\n## 五、变更日志（只追加）\n\n- 2026-11-08 13:11｜Windows DSH｜创建｜—｜建立备忘录，记入 R1–R3\n/)

  // Same order is a pure no-op: no write, no log, no date refresh, no count change.
  const noop = planMutation(withFourth, { op: 'reorder', ids: ['R1', 'R2', 'R3', 'R-20261220-MAC-01'] }, LATER_OPTS)
  assert.equal(noop.changed, false)
  assert.equal(noop.nextText, withFourth)
  assert.deepEqual(noop.result, {
    op: 'reorder', changed: false, rebased: false, time: '2026-12-21 09:05', device: 'Mac DSH', order: ['R1', 'R2', 'R3', 'R-20261220-MAC-01'],
  })
  assert.match(noop.nextText, /^> 最后更新：2026-12-20　｜　文档版本：v3$/m)

  // A single active record has only one valid permutation (itself); omitting it is invalid.
  const singleRaw = templateDoc('单条').replace(
    '## 二、当前备忘记录（共 0 条）\n\n（暂无）',
    '## 二、当前备忘记录（共 1 条）\n\n### R1 — 唯一\n- 唯一内容',
  )
  const single = planMutation(singleRaw, { op: 'reorder', ids: ['R1'] }, OPTS)
  assert.equal(single.changed, false)
  assert.equal(single.nextText, singleRaw)
  assert.throws(
    () => planMutation(singleRaw, { op: 'reorder', ids: [] }, OPTS),
    (error) => error instanceof MemoError && error.code === 'invalid_ids' && error.status === 400,
  )
  const empty = planMutation(templateDoc('空'), { op: 'reorder', ids: [] }, OPTS)
  assert.equal(empty.changed, false)
  assert.equal(empty.nextText, templateDoc('空'))
  assert.throws(
    () => planMutation(templateDoc('空'), { op: 'reorder', ids: ['R1'] }, OPTS),
    (error) => error instanceof MemoError && error.code === 'invalid_ids' && error.status === 400,
  )
})

test('reorder keeps legacy completed blocks in place, handles closed ids, and rejects non-permutations', () => {
  // Active R1/R2/R3 reorder; R2 gets completed first, leaving legacy body in section II.
  const legacyClosed = V3.replace('（暂无）', '- R2｜完成｜2026-12-20 11:00｜Windows DSH')
  assert.deepEqual(activeIds(legacyClosed), ['R1', 'R3'])
  const plan = planMutation(legacyClosed, { op: 'reorder', ids: ['R3', 'R1'] }, OPTS)
  assert.equal(plan.changed, true)
  // Original blocks: [R1, R2(legacy completed), R3]. Active blocks swap around the untouched R2 slot.
  assert.deepEqual(plan.nextText.match(/^###\s+R.*$/gm), ['### R3 — 示例计划', '### R2 — 示例项目', '### R1'])
  assert.deepEqual(activeIds(plan.nextText), ['R3', 'R1'])
  assert.equal(blockOf(plan.nextText, 'R2'), blockOf(legacyClosed, 'R2'))
  assert.equal(plan.nextText.includes('- R2｜完成｜2026-12-20 11:00｜Windows DSH'), true)
  // A completed id cannot be included in a reorder permutation.
  assert.throws(
    () => planMutation(legacyClosed, { op: 'reorder', ids: ['R2', 'R3', 'R1'] }, OPTS),
    (error) => error instanceof MemoError && error.code === 'record_closed' && error.status === 409 && error.details.id === 'R2',
  )
  // Reordering only the active subset works after a normal completion as well.
  const completed = planMutation(V3, { op: 'complete', id: 'R2' }, OPTS).nextText
  assert.deepEqual(activeIds(completed), ['R1', 'R3'])
  const afterDone = planMutation(completed, { op: 'reorder', ids: ['R3', 'R1'] }, LATER_OPTS)
  assert.deepEqual(activeIds(afterDone.nextText), ['R3', 'R1'])
  assert.equal(blockOf(afterDone.nextText, 'R3'), blockOf(completed, 'R3'))
  assert.equal(afterDone.nextText.includes('- R2｜完成｜2026-12-20 12:34｜Mac DSH｜示例项目'), true)
  assert.deepEqual(analyzeDocument(afterDone.nextText).counts, { current: 2, completed: 1, changeLog: 6, records: 2 })

  const base = { op: 'reorder', ids: ['R1', 'R2', 'R3'] }
  const throws = (patch, code, status = 400) => assert.throws(
    () => planMutation(WITH_UPDATE, { ...base, ...patch }, OPTS),
    (error) => error instanceof MemoError && error.code === code && error.status === status,
    JSON.stringify(patch),
  )
  throws({ ids: undefined }, 'invalid_ids')
  throws({ ids: null }, 'invalid_ids')
  throws({ ids: 'R1,R2,R3' }, 'invalid_ids')
  throws({ ids: { 0: 'R1' } }, 'invalid_ids')
  throws({ ids: [1, 'R2', 'R3'] }, 'invalid_ids')
  throws({ ids: ['', 'R2', 'R3'] }, 'invalid_ids')
  throws({ ids: ['R1', 'R1', 'R3'] }, 'invalid_ids')
  throws({ ids: ['R1', 'R2'] }, 'invalid_ids')
  throws({ ids: ['R1', 'R2', 'R3', 'R4'] }, 'invalid_ids')
  throws({ ids: ['R1', 'R2', 'R99'] }, 'invalid_ids')
  throws({ ids: [' R1', 'R2', 'R3'] }, 'invalid_ids')
  throws({ ids: ['R-20261220-MAC-01', 'R2', 'R3'] }, 'invalid_ids')
  throws({ ids: ['R2', 'R2', 'R2'] }, 'invalid_ids')
  // Closed id is 409 even when the rest of the list is valid.
  assert.throws(
    () => planMutation(V3.replace('（暂无）', '- R2｜完成｜2026-12-20 11:00｜Windows DSH'), {
      op: 'reorder', ids: ['R2', 'R3', 'R1'],
    }, OPTS),
    (error) => error instanceof MemoError && error.code === 'record_closed' && error.status === 409,
  )
})

test('memo service gates direct_edit/reorder on stale revisions and conflict copies, with no-op writes staying silent', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memoPath = path.join(dir, '备忘录.txt')
  const otherPath = writeDoc(dir, 'other.md', 'KEEP\n')
  fs.writeFileSync(memoPath, WITH_UPDATE, 'utf8')
  const copyPath = path.join(dir, '备忘录 (conflicted copy).txt')
  const service = fixedService(memoPath, LATER)

  const initial = service.getState()
  assert.deepEqual(initial.document.activeRecords.find((record) => record.id === 'R2').updates, [{ date: '2026-12-20', text: '预算改为 150 元\n补充说明' }])
  assert.deepEqual(initial.document.activeRecords.find((record) => record.id === 'R2').reminders, ['提醒：2026-12-25 复核预算'])
  assert.deepEqual(initial.document.activeRecords.find((record) => record.id === 'R2').bodyItems, [
    '关于 示例项目的设置：目前看到的是一个 6 元左右空白的。',
    '图待定，预算问题。',
  ])

  // Direct-edit no-op: changed false, same revision, no log row, and even the header date stays untouched.
  const noopEdit = service.performAction({
    op: 'direct_edit', id: 'R2', title: '示例项目',
    body: '关于 示例项目的设置：目前看到的是一个 6 元左右空白的。\n图待定，预算问题。',
    baseRevision: initial.revision,
  })
  assert.equal(noopEdit.result.op, 'direct_edit')
  assert.equal(noopEdit.result.changed, false)
  assert.equal(noopEdit.state.revision, initial.revision)
  assert.equal(noopEdit.state.document.counts.changeLog, 5)
  assert.equal(fs.readFileSync(memoPath, 'utf8'), WITH_UPDATE)
  assert.match(fs.readFileSync(memoPath, 'utf8'), /^> 最后更新：2026-12-20　｜　文档版本：v3$/m)

  // Real direct edit: updates header date to the later clock, appends one log row, writes atomically.
  const edited = service.performAction({
    op: 'direct_edit', id: 'R2', title: '服务编辑标题', body: '服务正文一\n服务正文二',
    updates: [{ date: '2026-12-20', text: '服务更新文字' }], baseRevision: initial.revision,
  })
  assert.equal(edited.result.op, 'direct_edit')
  assert.equal(edited.result.changed, true)
  assert.equal(edited.result.title, '服务编辑标题')
  assert.equal(edited.state.document.changeLog.at(-1).action, '编辑')
  assert.equal(edited.state.document.changeLog.at(-1).target, 'R2')
  assert.equal(edited.state.document.changeLog.at(-1).summary, '直接编辑：服务编辑标题 / 服务正文一 / 服务正文二')
  assert.equal(edited.state.document.changeLog.at(-1).time, '2026-12-21 09:05')
  const afterEdit = fs.readFileSync(memoPath, 'utf8')
  assert.equal(blockOf(afterEdit, 'R2'), [
    '### R2 — 服务编辑标题',
    '- 服务正文一',
    '- 服务正文二',
    '- 更新（2026-12-20）：服务更新文字',
    '- 提醒：2026-12-25 复核预算',
  ].join('\n'))
  assert.match(afterEdit, /^> 最后更新：2026-12-21　｜　文档版本：v3$/m)
  assert.equal(edited.state.document.counts.changeLog, 6)
  const editRevision = edited.state.revision

  // Stale direct edit (changed or unchanged payload) is refused with 409 and never overwrites.
  assert.throws(
    () => service.performAction({ op: 'direct_edit', id: 'R2', title: '旧页面覆盖', body: '旧草稿', baseRevision: initial.revision }),
    (error) => error instanceof MemoError && error.code === 'document_changed' && error.status === 409 && error.details.path === memoPath,
  )
  assert.throws(
    () => service.performAction({ op: 'direct_edit', id: 'R2', title: '服务编辑标题', body: '服务正文一\n服务正文二', baseRevision: initial.revision }),
    (error) => error instanceof MemoError && error.code === 'document_changed' && error.status === 409,
  )
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterEdit)

  // Stale reorder is refused (even for the same order); a fresh revision succeeds.
  assert.throws(
    () => service.performAction({ op: 'reorder', ids: ['R3', 'R1', 'R2'], baseRevision: initial.revision }),
    (error) => error instanceof MemoError && error.code === 'document_changed' && error.status === 409 && error.details.path === memoPath,
  )
  assert.throws(
    () => service.performAction({ op: 'reorder', ids: ['R1', 'R2', 'R3'], baseRevision: initial.revision }),
    (error) => error instanceof MemoError && error.code === 'document_changed' && error.status === 409,
  )
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterEdit)
  const reordered = service.performAction({ op: 'reorder', ids: ['R3', 'R1', 'R2'], baseRevision: editRevision })
  assert.equal(reordered.result.op, 'reorder')
  assert.equal(reordered.result.changed, true)
  assert.deepEqual(reordered.result.order, ['R3', 'R1', 'R2'])
  assert.deepEqual(reordered.state.document.activeRecords.map((record) => record.id), ['R3', 'R1', 'R2'])
  assert.equal(reordered.state.document.changeLog.at(-1).action, '排序')
  assert.equal(reordered.state.document.changeLog.at(-1).target, '—')
  assert.equal(reordered.state.document.changeLog.at(-1).summary, '调整当前记录顺序：R3 / R1 / R2')
  assert.equal(reordered.state.document.counts.changeLog, 7)
  assert.equal(blockOf(fs.readFileSync(memoPath, 'utf8'), 'R2'), blockOf(afterEdit, 'R2'))
  const afterReorder = fs.readFileSync(memoPath, 'utf8')
  const reorderRevision = reordered.state.revision
  assert.throws(
    () => service.performAction({ op: 'reorder', ids: ['R2', 'R3', 'R1'], baseRevision: editRevision }),
    isMemoError('document_changed', 409),
  )
  assert.throws(
    () => service.performAction({ op: 'reorder', ids: ['R3', 'R1', 'R2'], baseRevision: editRevision }),
    isMemoError('document_changed', 409),
  )
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterReorder)

  // Same-order reorder is a silent no-op at the current revision.
  const noopReorder = service.performAction({ op: 'reorder', ids: ['R3', 'R1', 'R2'], baseRevision: reorderRevision })
  assert.equal(noopReorder.result.changed, false)
  assert.equal(noopReorder.state.revision, reorderRevision)
  assert.equal(noopReorder.state.document.counts.changeLog, 7)
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterReorder)

  // Conflict copies gate both actions behind the acknowledgement token; stale drafts stay rejected with a valid token.
  fs.writeFileSync(copyPath, WITH_UPDATE, 'utf8')
  const copyBefore = fs.readFileSync(copyPath, 'utf8')
  let conflict = null
  try {
    service.performAction({ op: 'direct_edit', id: 'R2', title: '冲突编辑', body: '冲突正文', baseRevision: reorderRevision })
  } catch (error) {
    conflict = error
  }
  assert.ok(conflict instanceof MemoError)
  assert.equal(conflict.code, 'conflict_copies')
  assert.equal(conflict.status, 409)
  assert.equal(conflict.details.conflictCopies.length, 1)
  assert.match(conflict.details.ackToken, /^[0-9a-f]{32}$/)
  const ackToken = conflict.details.ackToken
  assert.throws(
    () => service.performAction({ op: 'direct_edit', id: 'R2', title: '错令牌', body: 'x', baseRevision: reorderRevision, ackToken: 'wrong' }),
    isMemoError('conflict_copies', 409),
  )
  assert.throws(
    () => service.performAction({ op: 'direct_edit', id: 'R2', title: '旧版本带令牌', body: 'x', baseRevision: editRevision, ackToken }),
    isMemoError('document_changed', 409),
  )
  assert.throws(
    () => service.performAction({ op: 'reorder', ids: ['R2', 'R3', 'R1'], baseRevision: reorderRevision }),
    isMemoError('conflict_copies', 409),
  )
  assert.throws(
    () => service.performAction({ op: 'reorder', ids: ['R2', 'R3', 'R1'], baseRevision: editRevision, ackToken }),
    isMemoError('document_changed', 409),
  )
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterReorder)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), copyBefore)

  const confirmedEdit = service.performAction({
    op: 'direct_edit', id: 'R2', title: '冲突确认标题', body: '冲突确认正文', baseRevision: reorderRevision, ackToken,
  })
  assert.equal(confirmedEdit.result.changed, true)
  assert.match(confirmedEdit.state.document.changeLog.at(-1).summary, /直接编辑：冲突确认标题 \/ 冲突确认正文/)
  assert.match(confirmedEdit.state.document.changeLog.at(-1).summary, /存在冲突副本，已确认仅写入主文档/)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), copyBefore)
  const afterConfirmedEdit = fs.readFileSync(memoPath, 'utf8')
  assert.equal(blockOf(afterConfirmedEdit, 'R2'), [
    '### R2 — 冲突确认标题',
    '- 冲突确认正文',
    '- 更新（2026-12-20）：服务更新文字',
    '- 提醒：2026-12-25 复核预算',
  ].join('\n'))
  const confirmedReorder = service.performAction({
    op: 'reorder', ids: ['R2', 'R3', 'R1'], baseRevision: confirmedEdit.state.revision, ackToken,
  })
  assert.equal(confirmedReorder.result.changed, true)
  assert.deepEqual(confirmedReorder.state.document.activeRecords.map((record) => record.id), ['R2', 'R3', 'R1'])
  assert.match(confirmedReorder.state.document.changeLog.at(-1).summary, /调整当前记录顺序：R2 \/ R3 \/ R1/)
  assert.match(confirmedReorder.state.document.changeLog.at(-1).summary, /存在冲突副本，已确认仅写入主文档/)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), copyBefore)
  assert.equal(fs.readFileSync(otherPath, 'utf8'), 'KEEP\n')
  assert.deepEqual(fs.readdirSync(dir).sort(), ['other.md', '备忘录 (conflicted copy).txt', '备忘录.txt'].sort())
})

test('workspace action routing accepts direct_edit/reorder for memos and rejects other file kinds without writes', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  writeDoc(dir, '备忘录.txt', WITH_UPDATE)
  const notesPath = writeDoc(dir, 'notes.md', 'plain text\n')
  const docxPath = writeDocx(dir, 'plan.docx', wPara('标题', { style: 'Heading1' }) + wPara('正文'))
  const otherPath = writeDoc(dir, 'data.json', '{"a":1}\n')
  const docxBefore = fs.readFileSync(docxPath)
  const ws = createMemoWorkspace({ folderPath: dir }, { platform: 'darwin', now: () => new Date(LATER.getTime()) })
  assert.ok(ACTION_OPERATIONS.includes('direct_edit'))
  assert.ok(ACTION_OPERATIONS.includes('reorder'))

  const state0 = ws.getState()
  const pubR2 = state0.state.document.activeRecords.find((record) => record.id === 'R2')
  assert.deepEqual(pubR2.bodyItems, ['关于 示例项目的设置：目前看到的是一个 6 元左右空白的。', '图待定，预算问题。'])
  assert.deepEqual(pubR2.updates, [{ date: '2026-12-20', text: '预算改为 150 元\n补充说明' }])
  assert.deepEqual(pubR2.reminders, ['提醒：2026-12-25 复核预算'])

  const edited = ws.performAction({
    op: 'direct_edit', id: 'R2', title: '工作区编辑', body: '工作区正文', baseRevision: state0.state.revision,
  })
  assert.equal(edited.kind, 'memo')
  assert.equal(edited.result.op, 'direct_edit')
  assert.equal(edited.result.changed, true)
  assert.equal(edited.state.document.activeRecords.find((record) => record.id === 'R2').title, '工作区编辑')
  assert.deepEqual(edited.state.document.activeRecords.find((record) => record.id === 'R2').reminders, ['提醒：2026-12-25 复核预算'])
  assert.match(fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8'), /^> 最后更新：2026-12-21　｜　文档版本：v3$/m)

  const reordered = ws.performAction({ op: 'reorder', ids: ['R3', 'R1', 'R2'], baseRevision: edited.state.revision })
  assert.equal(reordered.result.op, 'reorder')
  assert.deepEqual(reordered.state.document.activeRecords.map((record) => record.id), ['R3', 'R1', 'R2'])
  const memoText = fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8')
  assert.match(memoText, /\n- 2026-12-21 09:05｜Mac DSH｜排序｜—｜调整当前记录顺序：R3 \/ R1 \/ R2\n$/)
  assert.match(memoText, /\n### R2 — 工作区编辑\n- 工作区正文\n- 更新（2026-12-20）：预算改为 150 元\n  - 补充说明\n- 提醒：2026-12-25 复核预算\n\n## 三、/)

  for (const op of ['direct_edit', 'reorder']) {
    for (const doc of ['notes.md', 'plan.docx', 'data.json']) {
      const action = op === 'direct_edit'
        ? { op, id: 'R2', title: 'x', body: 'y', baseRevision: 'r', document: doc }
        : { op, ids: ['R1'], baseRevision: 'r', document: doc }
      assert.throws(
        () => ws.performAction(action),
        doc === 'notes.md' ? isMemoError('invalid_operation', 400) : isMemoError('read_only_document', 409),
        `${op} on ${doc}`,
      )
    }
  }
  assert.throws(
    () => ws.performAction({ op: 'direct_edit', id: 'R2', title: 'x', body: 'y', baseRevision: 'r', document: 'missing.md' }),
    isMemoError('document_not_found', 404),
  )
  assert.throws(
    () => ws.performAction({ op: 'reorder', ids: ['R1'], baseRevision: 'r', document: '../escape.txt' }),
    isMemoError('invalid_document', 400),
  )
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'plain text\n')
  assert.equal(fs.readFileSync(docxPath).equals(docxBefore), true)
  assert.equal(fs.readFileSync(otherPath, 'utf8'), '{"a":1}\n')
  assert.equal(fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8'), memoText)
})

test('direct_edit and reorder preserve CRLF, BOM and missing trailing newlines while updating header/log', () => {
  const lfNoTrailing = WITH_REMINDER.replace(/\n$/, '')
  const crlf = WITH_REMINDER.replace(/\n/g, '\r\n')
  const crlfNoTrailing = lfNoTrailing.replace(/\n/g, '\r\n')
  const cases = [
    { label: 'LF trailing', raw: WITH_REMINDER, eol: '\n', trailing: true, bom: false },
    { label: 'CRLF trailing', raw: crlf, eol: '\r\n', trailing: true, bom: false },
    { label: 'LF no trailing', raw: lfNoTrailing, eol: '\n', trailing: false, bom: false },
    { label: 'CRLF no trailing', raw: crlfNoTrailing, eol: '\r\n', trailing: false, bom: false },
    { label: 'BOM CRLF no trailing', raw: '\uFEFF' + crlfNoTrailing, eol: '\r\n', trailing: false, bom: true },
  ]
  for (const item of cases) {
    const edited = planMutation(item.raw, {
      op: 'direct_edit', id: 'R2', title: '行尾测试', body: '甲一\n甲二',
    }, LATER_OPTS)
    assert.equal(edited.changed, true, item.label)
    const e = edited.nextText
    assert.equal(e.startsWith('\uFEFF'), item.bom, `${item.label}: BOM`)
    if (item.eol === '\r\n') {
      assert.equal(e.includes('\r\n'), true, `${item.label}: CRLF present`)
      assert.equal(e.replace(/\r\n/g, '').includes('\n'), false, `${item.label}: no bare LF`)
    } else {
      assert.equal(e.includes('\r'), false, `${item.label}: no CR`)
    }
    assert.equal(e.endsWith(item.eol), item.trailing, `${item.label}: trailing newline style`)
    assert.match(e, /最后更新：2026-12-21/, `${item.label}: header date refreshed`)
    assert.equal(analyzeDocument(e).activeRecords.find((record) => record.id === 'R2').title, '行尾测试')
    assert.ok(e.includes('直接编辑：行尾测试 / 甲一 / 甲二'))

    const reordered = planMutation(item.raw, { op: 'reorder', ids: ['R3', 'R2', 'R1'] }, LATER_OPTS)
    assert.equal(reordered.changed, true, item.label + ' reorder')
    const r = reordered.nextText
    assert.equal(r.startsWith('\uFEFF'), item.bom, `${item.label}: reorder BOM`)
    if (item.eol === '\r\n') {
      assert.equal(r.includes('\r\n'), true)
      assert.equal(r.replace(/\r\n/g, '').includes('\n'), false)
    } else {
      assert.equal(r.includes('\r'), false)
    }
    assert.equal(r.endsWith(item.eol), item.trailing, `${item.label}: reorder trailing newline style`)
    assert.deepEqual(analyzeDocument(r).activeRecords.map((record) => record.id), ['R3', 'R2', 'R1'], item.label)
    assert.ok(r.includes('调整当前记录顺序：R3 / R2 / R1'))
  }
})
