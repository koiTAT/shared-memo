import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MemoError,
  allocateRecordId,
  analyzeDocument,
  planMutation,
  publicDocument,
} from '../lib/memo.js'
import { V3, lineDiff, linesWithoutCount } from './fixtures.mjs'

const NOW = new Date(2026, 11, 20, 12, 34, 0)
const OPTS = { now: NOW, platform: 'darwin' }

test('parses v3 records, completed rows, change log and rule sections', () => {
  const doc = analyzeDocument(V3)
  assert.equal(doc.title, '备忘录（共享版）')
  assert.deepEqual(doc.records.map((record) => record.id), ['R1', 'R2', 'R3'])
  assert.equal(doc.records[1].title, '示例项目')
  assert.deepEqual(doc.records[1].items.map((item) => item.text), [
    '关于 示例项目的设置：目前看到的是一个 6 元左右空白的。',
    '图待定，预算问题。',
  ])
  assert.deepEqual(doc.counts, { current: 3, completed: 0, changeLog: 4, records: 3 })
  assert.equal(doc.completed.length, 0)
  assert.equal(doc.changeLog[0].time, '2026-11-08 13:11')
  assert.equal(doc.changeLog[0].device, 'Windows DSH')
  assert.equal(doc.changeLog[0].action, '创建')
  assert.equal(doc.changeLog[0].target, '—')
  assert.match(doc.changeLog[0].summary, /建立备忘录/)
  const pub = publicDocument(doc)
  assert.equal(pub.records[0].id, 'R1')
  assert.equal(pub._parsed, undefined)
})

test('add allocates R-date-device-serial, ignores rule examples, updates count, and otherwise only appends lines', () => {
  const plan = planMutation(V3, { op: 'add', text: '买新配件\n预算 120 元' }, OPTS)
  assert.equal(plan.changed, true)
  assert.equal(plan.result.id, 'R-20261220-MAC-01')
  const diff = lineDiff(linesWithoutCount(V3), linesWithoutCount(plan.nextText))
  assert.deepEqual(diff.removed, ['## 二、当前备忘记录（共 3 条）'])
  assert.deepEqual(diff.added, [
    '## 二、当前备忘记录（共 4 条）',
    '### R-20261220-MAC-01',
    '- 买新配件',
    '- 预算 120 元',
    '- 2026-12-20 12:34｜Mac DSH｜新增｜R-20261220-MAC-01｜买新配件 / 预算 120 元',
  ])
  const text = plan.nextText
  assert.match(text, /## 二、当前备忘记录（共 4 条）/)
  assert.match(text, /### R3 — 示例计划\n- 关于示例计划的设计，其中包含配件、组件。\n- 配件：预算先定在 100 左右。\n- 组件：为定制组件类的。\n- 由于有经验，项目与定制组件可以自己制作。\n\n### R-20261220-MAC-01\n- 买新配件\n- 预算 120 元\n\n## 三、/)
  assert.match(text, /- 2026-12-20 21:30｜Windows DSH｜规则｜—｜新增「多设备同步约定」与变更日志\n- 2026-12-20 12:34｜Mac DSH｜新增｜R-20261220-MAC-01｜买新配件 \/ 预算 120 元\n$/)
  const parsed = analyzeDocument(text)
  assert.equal(parsed.counts.current, 4)
  assert.equal(parsed.counts.changeLog, 5)
  assert.equal(parsed.changeLog.at(-1).target, 'R-20261220-MAC-01')
})

test('allocates unique serials and scans structured ids, not prose examples', () => {
  const first = planMutation(V3, { op: 'add', text: '第一条' }, OPTS)
  const second = planMutation(first.nextText, { op: 'add', text: '第二条' }, OPTS)
  assert.equal(first.result.id, 'R-20261220-MAC-01')
  assert.equal(second.result.id, 'R-20261220-MAC-02')

  const known = new Set(['R-20261220-MAC-01', 'R-20261220-MAC-07', 'R1'])
  assert.equal(allocateRecordId(known, NOW, 'MAC'), 'R-20261220-MAC-08')
  assert.equal(allocateRecordId(known, NOW, 'PC'), 'R-20261220-PC-01')
  // The fixture's rule text already mentions R-20261220-MAC-01, proving it was ignored.
  assert.equal(allocateRecordId(new Set(), NOW, 'MAC'), 'R-20261220-MAC-01')
})

test('update appends an update line under the target record without changing old lines', () => {
  const plan = planMutation(V3, { op: 'update', id: 'R2', text: '预算改为 150 元' }, OPTS)
  const diff = lineDiff(linesWithoutCount(V3), linesWithoutCount(plan.nextText))
  assert.deepEqual(diff.removed, [])
  assert.deepEqual(diff.added, [
    '- 更新（2026-12-20）：预算改为 150 元',
    '- 2026-12-20 12:34｜Mac DSH｜更新｜R2｜追加更新：预算改为 150 元',
  ])
  assert.match(plan.nextText, /### R2 — 示例项目\n- 关于 示例项目的设置：目前看到的是一个 6 元左右空白的。\n- 图待定，预算问题。\n- 更新（2026-12-20）：预算改为 150 元\n\n### R3/)
  const parsed = analyzeDocument(plan.nextText)
  assert.equal(parsed.records[1].items[2].kind, 'update')
  assert.equal(parsed.records[1].items[2].date, '2026-12-20')
  assert.equal(parsed.records[1].items[2].text, '预算改为 150 元')
  assert.equal(parsed.changeLog.at(-1).action, '更新')
})

test('update keeps multi-line content on continuation bullets', () => {
  const plan = planMutation(V3, { op: 'update', id: 'R1', text: '第一行\n第二行' }, OPTS)
  assert.match(plan.nextText, /### R1\n- 示例记录一的内容。\n- 更新（2026-12-20）：第一行\n  - 第二行\n\n### R2/)
  const doc = analyzeDocument(plan.nextText)
  assert.equal(doc.records[0].items.at(-1).text, '第二行')
})

test('complete removes the record from section II, keeps stable numbers, updates the count and appends section IV + log', () => {
  const plan = planMutation(V3, { op: 'complete', id: 'R2' }, OPTS)
  const diff = lineDiff(linesWithoutCount(V3), linesWithoutCount(plan.nextText))
  assert.deepEqual(diff.removed, [
    '## 二、当前备忘记录（共 3 条）',
    '### R2 — 示例项目',
    '- 关于 示例项目的设置：目前看到的是一个 6 元左右空白的。',
    '- 图待定，预算问题。',
    '（暂无）',
  ])
  assert.deepEqual(diff.added, [
    '## 二、当前备忘记录（共 2 条）',
    '- R2｜完成｜2026-12-20 12:34｜Mac DSH｜示例项目',
    '- 2026-12-20 12:34｜Mac DSH｜完成｜R2｜标记为完成',
  ])
  assert.match(plan.nextText, /## 二、当前备忘记录（共 2 条）\n\n### R1\n- 示例记录一的内容。\n\n### R3 — 示例计划\n/)
  assert.equal(plan.nextText.includes('### R2'), false)
  assert.match(plan.nextText, /## 四、已完成／已删除\n\n- R2｜完成｜2026-12-20 12:34｜Mac DSH｜示例项目\n\n## 五、/)
  const doc = analyzeDocument(plan.nextText)
  assert.deepEqual(doc.records.map((record) => record.id), ['R1', 'R3'])
  assert.deepEqual(doc.activeRecords.map((record) => record.id), ['R1', 'R3'])
  assert.equal(doc.completedEntries.length, 1)
  assert.equal(doc.completedEntries[0].id, 'R2')
  assert.equal(doc.completedEntries[0].status, '完成')
  assert.equal(doc.completedEntries[0].record, null)
  assert.equal(doc.completedEntries[0].title, '示例项目')
  assert.equal(plan.result.title, '示例项目')
  assert.equal(publicDocument(doc).completedEntries[0].title, '示例项目')
  assert.equal(doc.counts.current, 2)
  assert.equal(doc.counts.completed, 1)
  assert.equal(doc.counts.changeLog, 5)
  assert.equal(doc.changeLog.at(-1).action, '完成')
})

test('second completion on the same id is a no-op and a legacy duplicate completion record is deduplicated', () => {
  const once = planMutation(V3, { op: 'complete', id: 'R2' }, OPTS)
  const again = planMutation(once.nextText, { op: 'complete', id: 'R2' }, OPTS)
  assert.equal(again.changed, false)
  assert.equal(again.nextText, once.nextText)
  assert.equal(again.result.alreadyCompleted, true)

  const twice = planMutation(once.nextText, { op: 'complete', id: 'R1' }, OPTS)
  const doc = analyzeDocument(twice.nextText)
  assert.deepEqual(doc.records.map((record) => record.id), ['R3'])
  assert.deepEqual(doc.completedEntries.map((entry) => entry.id), ['R2', 'R1'])
  assert.match(twice.nextText, /## 二、当前备忘记录（共 1 条）\n\n### R3 — 示例计划\n/)
  assert.match(twice.nextText, /## 四、已完成／已删除\n\n- R2｜完成｜2026-12-20 12:34｜Mac DSH｜示例项目\n- R1｜完成｜2026-12-20 12:34｜Mac DSH\n\n## 五、/)
  assert.deepEqual(twice.nextText.match(/^- .*｜完成｜.*$/gm), [
    '- R2｜完成｜2026-12-20 12:34｜Mac DSH｜示例项目',
    '- R1｜完成｜2026-12-20 12:34｜Mac DSH',
    '- 2026-12-20 12:34｜Mac DSH｜完成｜R2｜标记为完成',
    '- 2026-12-20 12:34｜Mac DSH｜完成｜R1｜标记为完成',
  ])
  // A record completed while its body was still in section II (legacy docs) dedupes by id.
  const legacy = V3.replace('（暂无）', '- R2｜完成｜2026-12-20 11:00｜Windows DSH')
  const deduped = analyzeDocument(legacy)
  assert.equal(deduped.completedEntries.length, 1)
  assert.equal(deduped.completedEntries[0].record.title, '示例项目')
  assert.equal(deduped.completedEntries[0].title, '')
  assert.equal(deduped.activeRecords.some((record) => record.id === 'R2'), false)
})

test('Windows device uses PC ids and Windows DSH labels; rebased writes note the re-read merge', () => {
  const win = planMutation(V3, { op: 'add', text: 'Windows 记录' }, { now: NOW, platform: 'win32' })
  assert.equal(win.result.id, 'R-20261220-PC-01')
  assert.match(win.nextText, /### R-20261220-PC-01\n- Windows 记录/)
  assert.match(win.nextText, /- 2026-12-20 12:34｜Windows DSH｜新增｜R-20261220-PC-01｜Windows 记录/)

  const rebased = planMutation(V3, { op: 'update', id: 'R1', text: '并发时补充' }, {
    now: NOW,
    platform: 'darwin',
    rebased: true,
  })
  assert.match(rebased.nextText, /- 2026-12-20 12:34｜Mac DSH｜更新｜R1｜追加更新：并发时补充（写入前已重读合并最新版）/)
  assert.equal(rebased.result.rebased, true)
})

test('keeps CRLF line endings and a missing trailing newline intact where possible', () => {
  const crlf = V3.replace(/\n/g, '\r\n')
  const plan = planMutation(crlf, { op: 'add', text: 'CRLF 记录' }, OPTS)
  assert.ok(plan.nextText.includes('\r\n### R-20261220-MAC-01\r\n- CRLF 记录\r\n'))
  assert.equal(plan.nextText.replace(/\r\n/g, '').includes('\n'), false)
  assert.ok(plan.nextText.endsWith('\r\n'))

  const noTrailing = V3.replace(/\n$/, '')
  const plan2 = planMutation(noTrailing, { op: 'complete', id: 'R2' }, OPTS)
  assert.equal(plan2.nextText.endsWith('\n'), false)
  assert.ok(plan2.nextText.endsWith('｜标记为完成'))
})

test('rejects empty or huge content and unknown or malformed records', () => {
  assert.throws(() => planMutation(V3, { op: 'add', text: '  \n \n' }, OPTS), (error) => error instanceof MemoError && error.code === 'text_required')
  assert.throws(() => planMutation(V3, { op: 'update', id: 'R99', text: 'x' }, OPTS), (error) => error instanceof MemoError && error.code === 'record_not_found')
  assert.throws(() => planMutation(V3, { op: 'complete', id: 'R99' }, OPTS), (error) => error instanceof MemoError && error.code === 'record_not_found')
  assert.throws(() => planMutation(V3, { op: 'add', text: 'x'.repeat(20_001) }, OPTS), (error) => error instanceof MemoError && error.code === 'text_too_long')
  assert.throws(() => planMutation(V3, { op: 'update', id: 'bad id', text: 'x' }, OPTS), (error) => error instanceof MemoError && error.code === 'invalid_request')
})

test('refuses a document missing v3 sections instead of guessing', () => {
  const broken = V3.replace(/## 五、变更日志（只追加）[\s\S]*$/, '')
  assert.throws(
    () => planMutation(broken, { op: 'add', text: 'x' }, OPTS),
    (error) => error instanceof MemoError && error.code === 'incompatible' && /五、变更日志/.test(error.message),
  )
  assert.throws(() => analyzeDocument('# 空文档\n'), (error) => error.code === 'incompatible')
})

test('escapes log separators and truncates long summaries without touching stored content', () => {
  const long = '第一行包含｜分隔符，' + '很长的内容'.repeat(20)
  const plan = planMutation(V3, { op: 'add', text: long }, OPTS)
  const logTail = plan.nextText.split('\n').filter((line) => line.includes('｜新增｜')).at(-1)
  assert.ok(logTail.endsWith('…'))
  assert.equal((logTail.match(/｜/g) || []).length, 4)
  assert.match(plan.nextText, /- 第一行包含｜分隔符，很长的内容/)
  const doc = analyzeDocument(plan.nextText)
  assert.equal(doc.changeLog.at(-1).summary.endsWith('…'), true)
  assert.equal(doc.changeLog.at(-1).target, 'R-20261220-MAC-01')
})
