import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeDocument } from '../lib/memo.js'
import { MAX_TITLE_LENGTH, normalizeTitle, renderTemplate } from '../lib/template.js'
import { TEMPLATE_NOW } from './fixtures.mjs'

// Independent copy of the universal v3 template contract shared with the app.
const EXPECTED = `# 示例 FAQ

> 共享备忘录文档（v3）；同目录中的其他 .txt / .md 文件是独立文档，可在文档选择器切换。
> 创建：2026-12-20 12:34｜设备：Mac DSH
> 最后更新：2026-12-20　｜　文档版本：v3

## 一、基础规则（通用）

- 本目录中的每份共享备忘录（.txt / .md）都是独立文档；在 App 或 DSH 插件顶部切换文档。每份文档各自维护编号、完成记录、变更日志和提醒，不跨文档混用编号。
- 每份文档固定结构：一、基础规则（通用）；二、当前备忘记录（共 N 条）；三、用户对 AI 说的话（*）；四、已完成／已删除；五、变更日志（只追加）。
- 写前先读：每次修改前重新读取当前文档最新版，并检查同目录下同名的冲突副本；不要拿旧副本整篇覆盖。
- 新增记录另起编号；修改可在该条下追加「- 更新（日期）：…」；直接编辑会改写标题、正文要点和已有追加更新的文字（无撤销）；排序会移动整条记录；这些操作都会写入变更日志。
- 编号 R1、R2… 稳定不变；新记录使用「R-日期-设备-序号」（设备码如 MAC / PC / IOS / AND）；不重排、不复用旧编号。
- 完成：在「四、已完成／已删除」追加「编号｜完成｜时间｜设备」，从第二节移除正文与追加更新；确认前提示不另存、无撤销。
- 冲突取并集：两边都有新增 → 全部保留、按编号去重；同一编号状态冲突 → 以时间较新的操作为准并在日志留痕；绝不整份二选一。
- 改动留痕：每次改动在「五、变更日志」追加：时间｜设备｜动作｜编号｜摘要。
- 提醒：以「- 提醒：…」行保存在记录内，由 iPhone 本地通知调度；完成记录时自动取消。
- 带（*）的语句是用户直接对 AI 说的话，记入第三节并优先回应；不带（*）的编号条目才是正式备忘记录。

## 二、当前备忘记录（共 0 条）

（暂无）

## 三、用户对 AI 说的话（*）

（暂无）

## 四、已完成／已删除

（暂无）

## 五、变更日志（只追加）

- 2026-12-20 12:34｜Mac DSH｜创建｜—｜创建共享备忘录文档「示例 FAQ」
`

test('renders the exact universal v3 template with title, stamp, date and device filled in', () => {
  const text = renderTemplate({ title: '示例 FAQ', now: TEMPLATE_NOW, platform: 'darwin' })
  assert.equal(text, EXPECTED)
  assert.equal(text.includes('{title}'), false)
  assert.equal(text.includes('{stamp}'), false)
  assert.equal(text.includes('{date}'), false)
  assert.equal(text.includes('{device}'), false)
  assert.equal(text.endsWith('\n'), true)
  assert.equal(text.includes('\r'), false)

  const doc = analyzeDocument(text)
  assert.equal(doc.title, '示例 FAQ')
  assert.deepEqual(doc.counts, { current: 0, completed: 0, changeLog: 1, records: 0 })
  assert.deepEqual(doc.records, [])
  assert.deepEqual(doc.completedEntries, [])
  assert.equal(doc.changeLog.length, 1)
  assert.equal(doc.changeLog[0].time, '2026-12-20 12:34')
  assert.equal(doc.changeLog[0].device, 'Mac DSH')
  assert.equal(doc.changeLog[0].action, '创建')
  assert.equal(doc.changeLog[0].target, '—')
  assert.equal(doc.changeLog[0].summary, '创建共享备忘录文档「示例 FAQ」')
})

test('uses the Windows device label and supports filling the template for other platforms', () => {
  const text = renderTemplate({ title: 'Windows 项目', now: TEMPLATE_NOW, platform: 'win32' })
  assert.match(text, /^# Windows 项目\n/)
  assert.match(text, /^> 创建：2026-12-20 12:34｜设备：Windows DSH$/m)
  assert.match(text, /^> 最后更新：2026-12-20　｜　文档版本：v3$/m)
  assert.match(text, /^- 2026-12-20 12:34｜Windows DSH｜创建｜—｜创建共享备忘录文档「Windows 项目」$/m)
  assert.deepEqual(analyzeDocument(text).counts, { current: 0, completed: 0, changeLog: 1, records: 0 })

  const padded = renderTemplate({ title: '  padded  ', now: TEMPLATE_NOW, platform: 'darwin' })
  assert.match(padded, /^# padded\n/)
  assert.equal(analyzeDocument(padded).title, 'padded')
})

test('normalizeTitle collapses line breaks/whitespace, falls back for blanks and caps length', () => {
  assert.equal(normalizeTitle('  项目\n计划\t 第一版  ', 'fallback'), '项目 计划 第一版')
  assert.equal(normalizeTitle('   ', 'fallback'), 'fallback')
  assert.equal(normalizeTitle(undefined, 'fallback'), 'fallback')
  assert.equal(normalizeTitle(null, 'fallback'), 'fallback')
  assert.equal(normalizeTitle('a'.repeat(MAX_TITLE_LENGTH), 'fallback'), 'a'.repeat(MAX_TITLE_LENGTH))
  assert.throws(() => normalizeTitle('a'.repeat(MAX_TITLE_LENGTH + 1), 'fallback'), (error) => error.code === 'title_too_long')
  assert.throws(() => normalizeTitle(123, 'fallback'), TypeError)
  assert.equal(normalizeTitle('\u0000\u0007', 'fallback'), 'fallback')
})
