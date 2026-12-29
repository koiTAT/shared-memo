/**
 * Universal v3 template for a newly created shared memo document.
 *
 * Every document in the folder is an independent memo with the same generic
 * rules. The template is the exact contract shared with the iPhone app: it is
 * a plain v3 document that `analyzeDocument` parses with zero active records
 * and one creation row in the append-only change log.
 */
import {
  deviceForPlatform,
  formatLocalDate,
  formatLocalStamp,
} from './memo.js'

export const MAX_TITLE_LENGTH = 120

/** Normalize a user-supplied title: single line, trimmed, length-capped. */
export function normalizeTitle(value, fallback = '未命名文档') {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'string') {
    throw new TypeError('title must be a string')
  }
  const cleaned = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned === '') return fallback
  if (Array.from(cleaned).length > MAX_TITLE_LENGTH) {
    const error = new RangeError(`title exceeds ${MAX_TITLE_LENGTH} characters`)
    error.code = 'title_too_long'
    throw error
  }
  return cleaned
}

/** Render the universal v3 document with `{title}`, `{stamp}`, `{date}`, `{device}` filled in. */
export function renderTemplate(options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const platform = options.platform ?? process.platform
  const device = typeof options.device === 'string' && options.device.trim() !== ''
    ? options.device.trim()
    : deviceForPlatform(platform).label
  const title = normalizeTitle(options.title, '未命名文档')
  const stamp = formatLocalStamp(now)
  const date = formatLocalDate(now)

  return `# ${title}

> 共享备忘录文档（v3）；同目录中的其他 .txt / .md 文件是独立文档，可在文档选择器切换。
> 创建：${stamp}｜设备：${device}
> 最后更新：${date}　｜　文档版本：v3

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

- ${stamp}｜${device}｜创建｜—｜创建共享备忘录文档「${title}」
`
}
