# 共享备忘录

左侧栏的「共享备忘录」入口打开一个主区域页面，直接读写 iCloud Drive 共享文件夹里的**全部顶层文件**。页面顶部选择器按「备忘录文档 / 纯文本 / Word 文档 / 其他文件」分组列出每个非隐藏、非冲突副本的普通文件，并按类型提供不同视图：

- **memo**：结构有效的 v3 `.txt` / `.md` 共享备忘录，提供完整记录、编号、完成（完成行保留标题）、直接编辑、排序当前记录、第三节「对 AI 说的话」折叠查看/编辑、变更日志、本地搜索筛选、冲突保护与空闲自动刷新/同步状态功能；
- **text**：其他 `.txt` / `.md` 文件，按原始 UTF-8 纯文本读写（无 v3 记录/编号/日志）；
- **docx**：Word `.docx`，只读预览（服务端纯 JS 解包提取），可导入为新的 v3 共享备忘录或 Markdown 纯文本文件；
- **other**：其余文件，UTF-8 文本类提供只读预览，二进制/非 UTF-8 明确提示「此类型暂不支持预览」。

页面是这些文件的一个视图，不是第二份存储：不建立数据库、不建索引、不把备忘录正文/草稿/文本内容写入浏览器本地存储，也不改动其他文件。浏览器只会在 `localStorage` 中记住所选文件名（`sharedMemo.selectedDocument`）。

## 打开与使用

1. **切换或新建文件**：页面顶部（标题右侧）显示当前文件类型图标、文件名与下拉按钮。点击后按「备忘录文档 / 纯文本 / Word 文档 / 其他文件」分组列出文件夹里的所有文件，当前文件带勾选标记，底部有「新建文档…」。选择另一份文件会请求 `GET /shared-memo/state?document=<文件名>` 并按类型切换整页：备忘录显示记录视图，纯文本显示编辑器，`.docx` 显示只读预览与「导入为共享备忘录…」按钮，其他文件显示只读预览或暂不支持提示。选择结果只把文件名写入 `localStorage` 的 `sharedMemo.selectedDocument`。下次打开页面会优先恢复该文件；若它已被删除或改名，则自动回退到默认备忘录文档。新建文档仍用通用 v3 模板创建一份新的共享备忘录（`.md` / `.txt`）。
2. **新增记录**（仅 v3 备忘录）：在当前记录区点击「新增记录」，填写内容并保存。内容按行保存为要点，宿主自动分配新编号 `R-日期-设备-序号`（Mac 为 `MAC`，Windows 为 `PC`），追加到**当前文档**第二节末尾，更新标题里的「共 N 条」，并在第五节追加一行日志。不同文档各自从 `01` 开始编号，互不混用。
3. **追加更新**（仅 v3 备忘录）：在一条当前记录上点击「追加更新」，填写内容。保存时在该条下追加 `- 更新（日期）：…`，原有记录行不被改写，并在第五节追加一行日志。
4. **标记完成**（仅 v3 备忘录）：在一条当前记录上点击「标记完成」，确认提示会紧挨记录标题出现（取消按钮默认获得焦点）。提示会明确说明：正文和已有追加更新会一并删除、不另存、无撤销，只剩完成行与日志摘要。确认后，按 v3 的字面规则，完成会：
   - 从第二节移除该条记录（含该条已有的追加更新行）；
   - 更新第二节标题里的「共 N 条」，其余记录编号不变；
   - 在第四节追加一行 `- 编号｜完成｜时间｜设备`；若该记录有非空标题，再追加第五列 `｜标题`，即 `- 编号｜完成｜时间｜设备｜标题`（标题中的 `｜`/`|` 清理为 ` / `、换行/制表符清理为空格），保留编号与标题供追溯；无标题时仍为四列，旧版四列完成行继续兼容解析且 `title` 为空串；
   - 在第五节追加一行日志。
   页面会隐藏不再处于第二节的已完成条目的正文；第四节保留编号、状态、时间与设备，并显示 `entry.record?.title || entry.title`（新版使用完成行保留的标题；旧文档中若正文仍在第二节则使用其记录标题；旧版四列行无标题则不显示标题）。第五节保留本次改动的摘要。
5. 右上角「返回会话」回到当前对话；点击左侧栏其他会话也会正常离开本页。
6. **草稿与切换保护**：正在填写新增或追加更新草稿、正在编辑纯文本文件、排序模式中有未保存顺序调整、直接编辑对话框有未保存修改、或「对 AI 说的话」编辑对话框有未保存修改时，如果尝试切换文件、新建文档或重新读取，页面会保留未保存内容并明确提示先保存、取消或「放弃修改」（直接编辑/排序分别提示先保存或取消）。切换成功后，旧文件的冲突提示、确认框、展开的表单、文本草稿、直接编辑/AI 编辑对话框、排序模式与错误信息会全部清空（搜索/筛选与第三节展开状态也重置）。保存失败时错误显示在当前表单/编辑器/对话框旁，同时保留顶部提示。纯文本文件编辑区还显示字符数/行数、「未保存」标记，并支持 Ctrl/Cmd+S 保存。
7. **编辑「对 AI 说的话」**（仅 v3 备忘录）：可折叠的第三节区显示所有语句与条数；点击「编辑」在对话框中逐行修改并保存。保存只替换第三节内容（自动补 `- `，留空写回 `（暂无）`）并追加 `编辑｜第三节` 日志；过期版本被拒绝且不自动重放，冲突副本仍需确认；详见下文。
8. **本地搜索与筛选**（仅 v3 备忘录）：工具栏搜索框与「全部 / 有提醒 / 已完成 / 变更日志」筛选按钮只影响当前页面的显示，不写文件也不写本地存储；文件选择器内也可按文件名/显示名/标题搜索文件。详见下文。
9. **直接编辑记录**（仅 v3 备忘录）：每条当前记录新增「编辑」按钮，打开模态对话框预填标题、正文要点（每行一条）与已有追加更新的文字（更新日期只读显示、不可修改）；对话框醒目标明会覆盖旧文字、不另存备份且无撤销，提醒行自动保留。保存后原位改写该记录、追加 `编辑｜<编号>｜直接编辑：…` 日志并刷新「最后更新」日期；内容未变化则不写入。过期返回 409、冲突副本仍需确认，草稿与模态输入受保护。详见下文。
10. **排序当前记录**（仅 v3 备忘录）：「排序」按钮进入排序模式（当前记录为 0/1 条或搜索/筛选生效时禁用）；每条当前记录提供上移/下移按钮（首条上移、末条下移禁用）与位置提示，可「保存顺序」或「取消排序」。只移动整条活动记录（标题、正文、追加更新与提醒一起移动），不改编号与计数；保存后追加 `排序｜—｜调整当前记录顺序：…` 日志并刷新「最后更新」日期；顺序未变化则不写入。过期返回 409、冲突副本仍需确认，未保存排序受切换保护。详见下文。
11. **自动刷新与同步状态**：窗口重新聚焦、回到前台（`visibilitychange` / `pageshow`）或页面可见且空闲时约每 12 秒静默读取最新版；有未保存草稿、打开的表单/对话框、正在排序或写操作进行中时完全跳过，不覆盖本地输入。页脚显示「已同步 · 更新于 HH:mm」，不写入本地存储。详见下文。

## 对 AI 说的话（第三节）

- **显示**：v3 备忘录视图显示可折叠的「对 AI 说的话」区，默认展开；标题旁显示条数，折叠按钮带 `aria-expanded` / `aria-controls`，折叠后只保留标题、条数与「编辑」。
- **解析**：`state.document.aiStatements` 为第三节的语句文本数组（每个非空行一条；`- ` 等列表标记只剥离一层；`（暂无）` / `(暂无)` 占位与空白行忽略）；`state.document.aiStatementEntries` 为 `{ text, raw }` 数组供需要原始行的调用方使用。第三节是**可选章节**：不存在或为占位时 `aiStatements: []`，v3 解析不会因此报错；`counts` 仍只统计记录/完成/日志。
- **编辑**：点击「编辑」打开对话框，textarea 预填当前语句（每行一条，不带 `- `）；保存 `POST /shared-memo/action`，body `{ document, op: 'set_ai', text, baseRevision, ackToken? }`。`text` 每行 trim 后保存为要点，缺少 `- ` 自动补；已带 `- ` / `* ` 等列表标记保留；空串或仅空白行写回 `（暂无）`；非字符串 `400 text_required`、含 NUL `400 invalid_request`、超过 20,000 字 `400 text_too_long`、超过 200 行 `400 text_too_long`。
- **写入效果**：只替换第三节内容；记录、完成行、计数与其他章节不变；第五节追加 `- 时间｜设备｜编辑｜第三节｜更新「用户对 AI 说的话」`。结果 `result` 为 `{ op: 'set_ai', changed: true, rebased: false, time, count, device }`，`count` 为本次写回的语句数（清空时 0）。若旧文档缺少第三节，`set_ai` 会在第二、四节之间插入 `## 三、用户对 AI 说的话（*）`；BOM、CRLF、无末尾换行等原有风格保留。
- **过期与冲突**：`baseRevision` 过时 → `409 document_changed`；**绝不自动重放或覆盖**，文件保持不变。客户端保留对话框草稿、内联显示过期错误、通过一次静默重读更新页面最新版（包括新冲突副本提示）；用户核对后可再次保存或取消。存在同名冲突副本时按统一规则先 `409 conflict_copies` 要求确认（`ackToken`）；带正确令牌但过期的草稿仍被 409 拒绝；确认成功也只改主文档第三节并追加确认备注，副本不变。其他保存失败（校验/只读/网络等）显示在对话框内，不关闭对话框、不丢草稿。
- **草稿保护**：编辑对话框是模态的；有未保存修改时 `hasUnsavedDraft` 也会阻止切换/新建/重读并给出提示；取消明确放弃草稿。收起/展开不影响草稿。保存成功/切换文件后清空对话框、错误、搜索/筛选与展开状态。
- **范围**：只对 `memo` 有效；纯文本 `set_ai` → `400 invalid_operation`，docx/other → `409 read_only_document`。**不提供备份/恢复功能**（由 App 侧自行实现；插件只做当前文件的原位替换与日志）。

## 直接编辑记录（`direct_edit`，仅 v3 备忘录）

- **调用契约**：`POST /shared-memo/action`，body `{ document?, op: 'direct_edit', id, title, body, updates?, baseRevision, ackToken? }`。`document` 省略时为主文档；`id` 必须是所选备忘录最新版中的活动当前记录编号（已完成/已结束的编号不能直接编辑）。`baseRevision` 是客户端打开编辑时看到的 `state.revision`；`ackToken` 仅在确认同名冲突副本后提供。
- **`title`**：必填字符串（可为空串）；换行/制表符折叠为空格、去首尾空白并去掉控制字符；最多 120 字（按 `Array.from` 字符计）。缺失、非字符串或超长 → `400 invalid_title`。空标题写为 `### <id>`（不写破折号）；非空写为 `### <id> — <title>`。
- **`body`**：必填，字符串（每行一个要点）或字符串数组。使用与新增/追加更新相同的内容规范化：去空行/首尾空白、空内容拒绝（`400 text_required`）、NUL 拒绝（`400 invalid_request`）、超过 20,000 字或 200 行拒绝（`400 text_too_long`）。每个要点保存为 `- <text>`；输入行前的一个 `- ` / `* ` 标记会被剥掉，保存为规范形式。含「更新（日期）：…」样式的正文行被拒绝（`400 invalid_request`，追加更新的文字只能通过 `updates` 改写）；「提醒：…」样式的行单独识别为提醒（见下）。
- **`updates?`**：省略或 `null` 表示完全保留该条已有追加更新的原始行与日期。提供时必须是数组，且长度/顺序与已有追加更新一一对应（不能新增、删除或重排，否则 `400 invalid_updates`）；每项可以是字符串（改写文字、沿用原日期）或 `{ date?, text }`。若给 `date`，必须是有效的 `YYYY-MM-DD` 真实日历日期并等于该位置原更新日期，否则 `400 invalid_update_date`（更新日期不可修改；缺省日期沿用原日期）。文字必须是非空字符串并遵守同样 20,000 字 / 200 行 / NUL 规则（`text_required` / `text_too_long` / `invalid_request`）；多行文字首行写 `- 更新（<原日期>）：<首行>`，后续行写 `  - <行>`。
- **提醒**：`body` 省略提醒行时，原有 `提醒：…` 行按原样保留；若 `body` 中包含 `提醒：…` 行，则这些行成为该条新的提醒（规范化为 `- 提醒：…`），不会重复。正文、标题、更新文字与提醒都未变化时为**无操作**：返回 `changed:false`，文件逐字节不变（不追加日志、不改表头日期、不产生新修订）。
- **写入效果**：只替换第二节中该编号的整块记录，按新标题、正文要点、追加更新、提醒的顺序重写该块；其余记录、节标题、第四/五节及文件换行风格保持（CRLF/BOM/无末尾换行沿用 `splitLines`/`joinLines`），`共 N 条` 与记录/完成计数不变。实际改动会在第五节追加一行 `- 时间｜设备｜编辑｜<id>｜直接编辑：<摘要>`（摘要把新标题与正文要点用 ` / ` 连接，并用 `summarize(…, 54)` 截断；日志条数相应 +1），并把表头 `> 最后更新：YYYY-MM-DD` 刷新为操作当天日期。成功结果 `result` 为 `{ op: 'direct_edit', id, changed: true, rebased: false, time, device, title }`（`title` 为清理后的新标题）。
- **校验、缺失与已结束**：`id` 格式非法 → `400 invalid_request`；最新版找不到且不在已完成行 → `404 record_not_found`；该编号已出现在第四节（包括旧文档正文仍留在第二节的已结束记录）→ `409 record_closed`。非法标题/正文/更新/日期均在写入前拒绝，不产生任何文件变化。
- **过期与冲突**：打开编辑后主文档若已有新版本（`baseRevision` 与最新 `revision` 不一致），无论负载是否无操作都返回 `409 document_changed`，不规划、不自动重放、不覆盖；存在同名冲突副本时先按统一规则返回 `409 conflict_copies`（带副本列表与 `ackToken`）；带正确令牌但 `baseRevision` 过期仍被 `document_changed` 拒绝；确认成功只写主文档并在日志摘要备注确认，副本不变。客户端保存失败时在对话框内联显示原因并保留草稿；过期、记录已结束或文件不兼容时同时静默重读最新版（页面更新但不丢草稿），用户核对后重新保存或取消。
- **客户端界面**：活动记录操作区「编辑」打开模态对话框：标题输入框、正文要点文本域（每行一条）、已有更新的只读日期标签与可改文字文本域、即将保留的提醒行列表；顶部警告说明会覆盖旧内容、不另存备份、无撤销、更新日期不可改、提醒行保留。支持取消、保存（`Ctrl/Cmd+S`）、`Escape`/遮罩取消、Tab 焦点圈定、`aria-modal` 与错误 `role="alert"`。成功关闭并提示已直接编辑；无操作提示「内容没有变化，未写入记录。」；校验错误内联显示且不关闭、不丢草稿；有未保存修改时切换文件/新建/重读被阻止并提示，取消即放弃草稿。已完成条目没有直接编辑入口。
- **范围**：仅 `memo`；纯文本 `400 invalid_operation`，docx/other `409 read_only_document`。旧标题/正文/更新文字被改写后不另存（**不提供备份/恢复**，由 App 侧处理）。

## 排序当前记录（`reorder`，仅 v3 备忘录）

- **调用契约**：`POST /shared-memo/action`，body `{ document?, op: 'reorder', ids: [...], baseRevision, ackToken? }`。`ids` 必填且必须是字符串数组，恰好为所选备忘录最新版中**全部活动当前记录编号的一个排列**：不能遗漏、不能多余、不能重复、不能含空串或未知编号（`400 invalid_ids`）；包含已完成/已结束编号时返回 `409 record_closed`（即使列表其余部分有效）。`baseRevision` / `ackToken` 语义同直接编辑。
- **移动规则**：只移动第二节中的活动顶层记录块；整块（`###` 标题、正文要点、追加更新及续行、提醒）一起移动，记录内容逐字不变。已完成记录（包括旧版仍留在第二节的已结束块）停留在原位置；各记录编号、`共 N 条`、记录/完成/日志计数（本次新增日志前）不变，不新增/删除记录，不改第四/五节与说明条款；CRLF/BOM/无末尾换行保持。只有顺序与最新版当前活动顺序不同才写文件：追加 `- 时间｜设备｜排序｜—｜调整当前记录顺序：A / B / C`（按 `ids` 顺序用 ` / ` 连接）并刷新表头 `> 最后更新` 日期；结果 `result` 为 `{ op: 'reorder', changed: true, rebased: false, time, device, order: [...] }`。
- **无操作**：`ids` 与最新版当前活动记录顺序相同（包括 0 条记录的 `[]`，或 1 条记录只能是 `[该编号]`）→ `changed:false`、文件逐字节不变、不追加日志、不改表头日期。1 条记录传 `[]` 或 0 条记录传非空数组均返回 `400 invalid_ids`。
- **过期与冲突**：`baseRevision` 过期一律 `409 document_changed`（即使排序请求是无操作），不自动重放/覆盖；冲突副本先 `409 conflict_copies`，带令牌但仍过期仍返回 `document_changed`；确认成功只写主文档、副本不变并在日志摘要末尾标注确认备注。写入前仍会重读并再次校验版本与副本，原子替换后回读校验。
- **客户端界面**：「排序」按钮只在当前有 2 条及以上活动记录且没有搜索词/筛选时可用（0/1 条、搜索/筛选生效时禁用）。点击进入排序模式：隐藏「新增记录」，搜索框与筛选按钮禁用，每条当前记录显示位置（`第 n / N 条`）与「上移」/「下移」按钮（首条上移、末条下移禁用；带 `aria-label` 如 `上移记录 R2`），不再显示编辑/追加更新/标记完成；提供「保存顺序」/「取消排序」。点击「保存顺序」总会向服务端提交 `ids` 与 `baseRevision`：顺序未变时服务端返回 `changed:false`（不写入、不记日志），客户端退出模式并提示「顺序没有变化，未写入记录。」；顺序已变则保存成功并提示。取消丢弃草稿并恢复原顺序、不发请求。过期 409 时在排序区显示内联错误、保留草稿与模式、静默重载最新版（即使未移动的保存也会被拒绝）；冲突确认对话框同样适用。有未保存顺序调整时切换文件/新建/重读被阻止并提示。
- **范围**：仅 `memo`；纯文本 `400 invalid_operation`，docx/other `409 read_only_document`；不提供删除、插入、跨文档排序或备份。

## 自动刷新、空闲轮询与同步状态

- **触发条件**：除页面挂载时的初始读取外，`window` 的 `focus` / `pageshow`、`document` 的 `visibilitychange`（变为可见）各触发一次静默读取；同时以 `setInterval(..., 12000)` 每 12 秒尝试一次（测试验证间隔在 10–15 秒范围内并在卸载时清空定时器）。
- **空闲闸门**：只有页面可见（`!document.hidden`）、初始加载完成、没有进行中的操作（`busy / loading / switching / refreshing / creatingDoc / importing`）、没有打开或填写中的表单/对话框（新增、追加更新、完成确认、新建文档、导入、AI 编辑对话框、直接编辑对话框）、文本草稿未修改、AI 草稿未修改、直接编辑未保存修改、排序模式或未保存排序、冲突确认提示不存在时，才发起自动读取；同一时刻最多一个自动读取请求。被闸门挡住时不发请求、不清草稿、不改输入，也不排队；关闭或取消后下一次触发恢复刷新。
- **静默刷新行为**：调用与初次加载相同的读取函数（`silent: true`），不显示加载态；若内容指纹变化，顶部显示既有提示「检测到文件已更新，已重新读取最新版。」，无变化不打扰。自动刷新只读，不写文件、不写日志、不改变选择。直接编辑/排序/完成/AI 编辑遇到过期或冲突时也复用这次静默重读来更新页面（保留各自草稿/错误提示并抑制重复提示）。网络失败只更新错误状态，不会清除任何草稿。
- **手动重读保护**：直接编辑对话框打开时点击「重新读取」/刷新不会重读（有草稿给出提示，无草稿静默忽略）；排序模式中重读被阻止并提示先保存或取消排序；文本、新增/更新、AI 对话框原有保护保持一致。
- **同步状态**：页脚保留原有「读取于 HH:mm:ss · 设备」，并新增较弱化的 `.shm-sync-status`（`aria-live="polite"`）显示 `已同步 · 更新于 HH:mm`，时间来自最近一次成功读取/写入响应的 `readAt`（仅内存状态，失败不伪造）；其 `title` 说明自动刷新条件。**不持久化**同步时间、草稿或轮询，本地存储仍只有 `localStorage['sharedMemo.selectedDocument']`。

## 本地搜索与筛选（仅界面状态）

- **备忘录工具栏**：搜索输入框（`type="search"`）+ 四个筛选按钮 `全部` / `有提醒` / `已完成` / `变更日志`（`aria-pressed` 标注当前选择）+ 条件生效时的「清除搜索与筛选」。搜索/筛选状态只存在于页面组件内存（`useState`），不写入 `localStorage` / `sessionStorage` / URL，也不发额外网络请求；切换文件时重置。
- **搜索范围**（大小写不敏感子串匹配；空搜索词匹配全部）：当前记录（`id`、标题、正文、各要点/追加更新行及其日期、`提醒：` 行）、对 AI 说的话（文字均可）、已完成记录（`id`、保留的 `title`、状态、时间、设备、原始行，以及旧文档仍在第二节的 `record` 标题/正文）、变更日志（时间、设备、动作、目标编号、摘要、原始行）。
- **筛选含义**：
  - `全部`：显示全部四个区域（对 AI 说的话、当前记录、已完成记录、变更日志），搜索词分别过滤各区域；
  - `有提醒`：只显示当前记录中含 `提醒：` / `提醒:` 要点的记录（再按搜索词过滤），其他区域隐藏；
  - `已完成`：只显示已完成记录（可按包括保留标题在内的字段搜索）；
  - `变更日志`：只显示变更日志行（可按时间/设备/动作/目标/摘要搜索）。
- **计数与空状态**：条件生效时显示摘要 `找到 {total} 条匹配：当前记录 {records} · 对 AI 说的话 {ai} · 已完成 {completed} · 变更日志 {logs}`；每个显示中的区域标题显示过滤后的条数。若可见匹配总数为 0，显示「没有符合搜索或筛选条件的内容。」和清除按钮；否则某区域为 0 时在该区域显示对应空提示。顶部统计卡仍显示整份文档的总数（不随筛选变化）。
- **文件选择器搜索**：下拉菜单顶部提供「搜索文件…（名称或标题）」输入框，按 `name` / `displayName` / `title` 不区分大小写过滤全部文件，仍按 备忘录文档 / 纯文本 / Word 文档 / 其他文件 分组，保留组图标、文件类型图标、勾选与「新建文档…」入口；无匹配时显示「没有匹配的文件。」并只保留新建入口；输入框内清除按钮、`Escape` 关闭菜单或选中文件后都会重置查询。查询只存在于 `DocumentSelector` 组件本地状态，不持久化。

## 文件发现、分类、排序与默认选择

- **发现范围**：只扫描配置文件夹的**顶层**常规文件（lstat 判定普通文件，不跟随符号链接、不含目录）。跳过隐藏文件（`.` 开头）与 iCloud 冲突副本（名称含 `conflicted copy` / `conflict copy` / `冲突副本` / `冲突拷贝` 等）。不再按扩展名过滤列表：所有其余文件都在 `documents` 中。
- **分类**：
  - `memo`：`.txt` / `.md`（大小写不敏感），大小 ≤ 8 MiB，且通过 `analyzeDocument` 解析为 v3 共享版结构；
  - `text`：其他所有 `.txt` / `.md`（包括结构无效、超过 8 MiB、非 UTF-8 的文件；它们仍会列出，读取/保存时给出清晰错误）；
  - `docx`：`.docx`（大小写不敏感）；
  - `other`：其余一切文件。
- **元数据**：每项为 `{ name, displayName, kind, title, path, size, modifiedAt }`。`displayName` 是去掉最后一个扩展名的文件名；`title` 对 `memo` 取文档首个 `#` 标题（无则回退 `displayName`），其余类型为 `displayName`（docx 预览状态另返回提取标题）。`size` 为字节数，`modifiedAt` 为 ISO 时间。
- **排序**：`备忘录.txt` 永远最前；其余按 `memo → text → docx → other` 分组，组内按本地化自然顺序（数字按数值比较，例如 `Note 2.md` 在 `Note 10.md` 前）。选择器按相同分组展示并带类型图标。
- **默认选择**（未指定 `document` 时，保持旧的 v3 备忘录行为）：`defaultDocument` 配置（若有效）→ 显式配置的 `filePath` 文件名（若有效）→ `备忘录.txt`（若有效）→ 排序后的第一份有效 v3 备忘录。**默认永远不会自动选中 `text` / `docx` / `other`**，它们需由选择器或 `document` 显式指定。
- **没有有效 v3 备忘录时**：`GET /state` 不带 `document` 仍返回清晰错误（空文件夹/只有 docx/other → `404 missing_file`；文件夹里存在无效 `.txt/.md` → `422 incompatible` 并列出文件名）。但 `GET /documents` 仍会列出全部文件，客户端也会在错误页加载该列表，因此仍可显式选择纯文本、Word 或其他文件，或新建文档。
- **非法/未知文件名**：`document` 含路径分隔符、控制字符、以 `.` 开头（隐藏）或含冲突副本标记时返回 `400 invalid_document`；安全但不在文件夹中的名字返回 `404 document_not_found`。宿主绝不跟随 `../` 或绝对路径读取文件夹之外的内容。
- **隔离**：每份 v3 备忘录使用独立的单文件服务与修订号（`revision` 为该文件内容的 SHA-256）。在文档 A 中新增/更新/完成只改写 A；文本保存只改写选中文本文件；依赖图不跨文件。冲突副本按同名主干匹配（`备忘录 (conflicted copy).txt` 只影响 `备忘录.txt`）。

## 纯文本文件编辑（`kind: 'text'`）

- 读取：`GET /shared-memo/state?document=<文件名>` 返回 `kind: 'text'` 及原始 `text`、`revision`（文件字节/UTF-8 文本的 SHA-256）、`size`、`modifiedAt`、`conflictCopies`、`readAt`、`device`、`document`、`documents`、`selected`、`selectedDocument`。文本必须是不含 NUL、可原样 UTF-8 往返编码的内容；否则返回 `422 text_not_utf8`（或超过 8 MiB 时 `422 file_too_large`）。
- 保存：`POST /shared-memo/action`，body `{ document, op: 'save_text', text, baseRevision, ackToken? }`。
  - **写前重读**：保存前重新读取文件与 SHA-256；若 `baseRevision` 与最新 `revision` 不一致，返回 `409 revision_conflict`（不写入、不覆盖最新版，提示用户重新读取）；缺少 `baseRevision` 返回 `400 revision_required`。
  - **冲突副本**：保存前扫描同名冲突副本；存在副本且 `ackToken` 不匹配时返回 `409 conflict_copies`（带 `conflictCopies` 与 `ackToken`）；客户端弹出与备忘录一致的确认对话框，确认后带 `ackToken` 重试。确认只写当前文件最新版，不合并/覆盖/删除副本。
  - **原子写入**：再次校验 revision 与副本，在同目录写临时文件并 `fsync`，原子替换原文件，写后回读校验。保留原文件权限位；原文件内容不会被追加任何 v3 标记或日志。
  - 成功返回 `{ ok: true, kind: 'text', result: { op: 'save_text', changed: true, name, revision, time, device }, document, text, revision, size, modifiedAt, conflictCopies, readAt, device, documents, selected, selectedDocument }`。
  - 纯文本文件不接受 `add` / `update` / `complete`（`400 invalid_operation`）；v3 备忘录不接受 `save_text`（`400 invalid_operation`）；docx/other 为只读（`409 read_only_document`）。
- 客户端：纯文本文件显示专用编辑器（等宽文本域、字符/行数、「未保存」徽标、保存/放弃修改/重新读取）。有未保存修改时阻止切换文件/新建文档/重新读取并提示；`revision_conflict` 时在编辑器内联显示错误并给出「重新读取最新版（放弃修改）」按钮（保存按钮禁用，不覆盖最新版）；冲突副本仍走统一确认框。

## Word `.docx` 预览与导入

**纯 JS 解析（`lib/docx.js`）**，不依赖外部包、不联网、Windows 同样可用：读取 ZIP 中央目录（含基础 ZIP64）、用 Node 内置 `zlib` 解压 `word/document.xml`（仅方法 0/8；拒绝加密/损坏/缺少该条目/超过限制的文件），再解析 WordprocessingML。

- **提取块**：按文档顺序生成 `heading`（`level`、`text`）、`paragraph`、`list`、`tableRow`（`cells`、`text`）。标题来源：Word 段落样式（`Title` 视为文档标题；`Heading1`–`Heading6`、`标题1`–`标题6`、样式 id `1`–`6`）、`w:outlineLvl`，以及保守的文本启发式：Markdown `#`…`######`、`一、…`、`第X章/节/部分/篇`、`（一）…`、`1. …`、`1.1 …` 等（长度 ≤ 120 且不以句末标点/列表符号开头）。列表来自 `w:numPr` 或 `- ` / `* ` / `• `。表格逐行扁平化：每个 `w:tr` 生成一个 `tableRow`，单元格以 ` ｜ ` 连接，预览中渲染为 Markdown 表格行。
- **只读预览状态**：`GET /state?document=<文件名>.docx` 返回 `kind: 'docx'`、`document`、`title`（提取到的标题或文件名）、`text`（Markdown 风格预览：标题 `#`、列表 `- `、表格 `| … |`）、`truncated`、`counts`（`headings/paragraphs/lists/tableRows`）、`characterCount`、`size`、`modifiedAt`、`readAt`、`device`、`documents`、`selected`、`selectedDocument`。预览文本超过 256K 字符时截断并设 `truncated: true`。非法 docx 返回 `422 invalid_docx`；超过 32 MiB（或内部 XML 超过 64 MiB 解压后）返回 `422 file_too_large`。
- **导入路由**：`POST /shared-memo/import-docx`，body `{ source, name?, title?, mode? }`。
  - `source` 必须是当前文件夹中已存在的 `.docx` 文件名；路径穿越/隐藏/冲突名 → `400 invalid_document`；缺失 → `404 document_not_found`；非 `.docx`（例如 `.md`、`.doc`）→ `400 invalid_source`；损坏/加密 `.docx` → `422 invalid_docx`。原 `.docx` 永远只读、不会被修改。
  - `mode` 省略或 `'memo'`（默认）：新建 v3 共享备忘录；`mode:'markdown'`：新建纯文本 `.md`（分类为 `text`，可用纯文本编辑器编辑）；其他值 → `400 invalid_import_mode`。
  - 目标文件名 `name` 可选：默认 `来源文件名去掉 .docx + .md`；可显式改名，规则同新建文档（只允许 `.txt/.md`，默认 `.md`，拒绝路径分隔符、隐藏名、冲突副本名、保留设备名等，`400 invalid_document_name`）。目标已存在（含大小写不敏感碰撞）→ `409 document_exists`；绝不覆盖原 `.docx` 或已有目标。
  - `title` 可选（≤120 字）：默认取提取到的文档标题（Word `Title`、首个一级标题，否则目标文件名去扩展名）；用于新备忘录的 `#` 标题、创建日志与导入记录标题（Markdown 模式仅在原文没有一级标题时用于顶部 `#` 标题）。
- **memo 导入转换规则**：
  - 通用 v3 模板创建新文档（含创建日志），并更新第二节 `共 N 条`；
  - 取文档中出现的最小标题层级作为"顶级标题"（排除 Word `Title` 段）；这些标题成为记录标题 `### R-… — 标题`；
  - 每个顶级标题之后的内容——段落、列表项、更深的标题、表格行——逐行成为要点 `- …`（表格行单元格以 ` ｜ ` 连接）；
  - 第一个顶级标题之前的内容成为一个独立的 `前言` 记录；Word `Title` 段作为文档标题，不单独生成记录；
  - 空标题也生成一条无要点记录；过长章节会按**每个记录最多 60 行、最多 8,000 字符、单条要点最多 2,000 字符**拆分，续段标题加 `（续）`、`（续 2）`… 后缀；超长单行按 2,000 字符切分；
  - 每条记录按 `R-日期-设备-序号` 分配稳定编号（日期取导入当天本地日期，设备码 Mac `MAC` / Windows `PC`）；`共 N 条` 更新为记录总数；第五节保留模板的创建日志，并为每条记录追加一行 `- 时间｜设备｜导入｜编号｜从 <source> 导入「<标题>」：<n> 条要点`（无标题/空内容也可导入为 0 记录文档，仅保留创建日志）。
- **markdown 模式**：由提取块生成 Markdown 文本（标题 `#`、段落、`- ` 列表、`| 单元格 |` 表格行），保存为新的 `.md` 文本文件（`kind: 'text'`）；若原文没有一级标题，则在顶部加 `# <title>`。不写 v3 记录、编号或变更日志。
- **返回**：成功导入返回 `{ ok: true, kind, mode, source, result: { op: 'import_docx', mode, source, name, title, records, … }, document, documents, selected, selectedDocument }`，客户端随后通过 `state` 路由切换到新文件。

## 其他文件（`kind: 'other'`）

- 列表照常列出（图标/分组为「其他文件」）。
- 选中时 `GET /state?document=<文件名>` 返回 `kind: 'other'`、`document`、`readable`、`reason`、`text`、`truncated`、`size`、`modifiedAt`、`readAt`、`device`、`documents`、`selected`、`selectedDocument`。
- 只读预览最多读取前 256 KiB：若字节是有效 UTF-8 且不含 NUL（`.yaml/.yml/.json/.py/.sh/.csv/.log` 等文本类），`readable: true`，`text` 为内容（截断时 `truncated: true`、`reason: 'truncated'`）；二进制或非 UTF-8 时 `readable: false`，`reason: 'binary'` 或 `'not_utf8'`，`text: ''`。客户端对前者显示只读 `pre` 预览，对后者显示元数据与「此类型暂不支持预览」。
- `other`、`docx` 以及一切非 `text` 文件都不能通过插件修改；对其调用 `save_text` 或 `add/update/complete` 返回 `409 read_only_document`。插件不提供删除、改名或移动接口。

## 通用 v3 模板与新建文档

`lib/template.js` 保存与 iPhone App 共用的通用 v3 模板。新建文档写入标题（`# {title}`）、创建时间/设备、最后更新日期与版本 `v3`、第一节「基础规则（通用）」、第二节「当前备忘记录（共 0 条）」、第三节「用户对 AI 说的话（*）」、第四节「已完成／已删除」、第五节「变更日志（只追加）」及一行创建日志。第二节至第四节的空内容以「（暂无）」占位。

`POST /shared-memo/documents`（body `{ name, title? }`）：

- `name` 必填，去掉首尾空白后不能为空；不能包含 `/`、`\`、控制字符或 `< > : " | ? *`；不能以 `.` 开头（隐藏文件）、不能以 `.` 结尾、不能包含冲突副本标记，也不能使用 Windows 保留设备名（`CON`、`PRN`、`AUX`、`NUL`、`COM1`–`COM9`、`LPT1`–`LPT9`）；只能是 `.txt` / `.md`，没有扩展名时自动补 `.md`，其他扩展名（如 `.json`、`foo.bar`）一律拒绝（`400 invalid_document_name`）。
- `title` 可选；非字符串或超过 120 字返回 `400 invalid_title`；换行/制表符折叠为空格，空白时回退为文件名去掉扩展名的部分。
- 目标文件夹必须已存在且是目录（`404 folder_missing` / `422 folder_invalid`，不会自动创建文件夹）。
- 先写同目录临时文件并 `fsync`，再用硬链接原子落位（不支持硬链接的文件系统回退到 `O_EXCL` 独占创建），因此不会覆盖已有文件；同目录同名（含大小写不敏感冲突）返回 `409 document_exists`。写入后回读校验，并从磁盘重新扫描文件列表。

## 默认路径与配置

- macOS：`~/Library/Mobile Documents/com~apple~CloudDocs/SharedMemo/备忘录.txt`
- Windows：`~/iCloudDrive/SharedMemo/备忘录.txt`
- 其他系统：`~/iCloudDrive/SharedMemo/备忘录.txt`

默认情况下，扫描文件夹是上述默认文件所在目录（或 `filePath` 所在目录）。在该插件的配置行中支持以下配置（路径均支持 `~/` 开头，`folderPath` 也支持 `~`）：

| 配置项 | 作用 |
| --- | --- |
| `folderPath` | 指定要扫描的共享备忘录文件夹。设置后以该文件夹为准。 |
| `filePath` | 旧的单文档覆盖：指定文件路径，文件夹取其所在目录；该文件名在文件夹中有效时也作为默认文档。 |
| `defaultDocument` | 可选，初始/默认选中的文档文件名（例如 `示例 FAQ.md`）；也可只写不带扩展名的显示名（例如 `示例 FAQ`，同名时取排序在前者）。无效或不存在时按默认顺序回退。 |

例如在 profile 的 `cordis.patch.yml` 中按行 id 覆盖配置：

```yaml
- id: '@dsh-local/view-33e72814-d211-4097-ae6f-f967f3897a04:shared-memo'
  config:
    folderPath: '~/Library/Mobile Documents/com~apple~CloudDocs/SharedMemo'
    defaultDocument: '备忘录.txt'
```

旧的单文档写法仍然有效（文件夹自动取其所在目录）：

```yaml
- id: '@dsh-local/view-33e72814-d211-4097-ae6f-f967f3897a04:shared-memo'
  config:
    filePath: '~/Library/Mobile Documents/com~apple~CloudDocs/SharedMemo/备忘录.txt'
```

插件只读写文件夹里的文件（读预览、编辑已选文本、写 v3 备忘录/新文档/导入目标），并只读扫描同目录下的同名冲突副本；不会创建或修改其他文件。

## 路由与 API

宿主通过 `index.js` 注册四条精确匹配的同源路由，全部 `auth: 'required'`（需登录会话）：

| 方法与路径 | 说明 |
| --- | --- |
| `GET /shared-memo/state[?document=<文件名>]` | kind-aware 状态：不带 `document` 时为默认 v3 备忘录（保持旧行为）；显式 `document` 可为任意文件。返回 `{ ok: true, kind, document, documents, selected, selectedDocument, ... }`。 |
| `POST /shared-memo/action` | 对选中文档执行 `add` / `update` / `complete` / `set_ai` / `direct_edit` / `reorder`（v3 备忘录）或 `save_text`（纯文本）；body 可带 `document`，省略时用默认备忘录。`set_ai`、`direct_edit`、`reorder` 见上文各节。 |
| `POST /shared-memo/documents` | 请求体 `{ name, title? }` 新建 v3 备忘录；返回 `{ ok: true, document, documents, selected, selectedDocument }`。 |
| `POST /shared-memo/import-docx` | 请求体 `{ source, name?, title?, mode? }` 导入 `.docx`；返回 `{ ok: true, kind, mode, source, result, document, documents, selected, selectedDocument }`。 |
| `GET /shared-memo/documents` | 只读返回 `{ ok: true, documents, selected }`（文件夹中全部可选文件；无有效 v3 备忘录时 `selected: null`）。 |

**状态响应（按 `kind`）**：

- `memo`：`{ ok: true, kind: 'memo', state, document, documents, selected, selectedDocument }`。`state` 保持旧结构（`path/exists/revision/size/modifiedAt/readAt/device/conflictCopies/document`，并含 `name`/`displayName`）；`state.document` 含 `title/records/activeRecords/completedEntries/changeLog/counts`，并新增 `aiStatements`（字符串数组）与 `aiStatementEntries`（`{ text, raw }`）。`records` / `activeRecords` 的每条公开记录为 `{ id, title, items, plainText, bodyItems, updates, reminders }`：`bodyItems` 是正文要点字符串数组，`updates` 是 `{ date, text }` 数组（保留每条的更新日期，多行文字以 `\n` 连接），`reminders` 是提醒行字符串数组；`items` 仍是向后兼容的扁平解析列表（含 `kind: 'update'` 项与续行），`plainText` 为原始块文本。`completedEntries` 每项含 `title`（完成行第五列；旧四列行为空串）与 `record`（旧文档中若第二节仍有正文则为带上述结构化字段的公开记录，否则 `null`）；`document` 是当前文件的元数据。
- `text`：`{ ok: true, kind: 'text', document, text, revision, size, modifiedAt, conflictCopies, readAt, device, documents, selected, selectedDocument }`。
- `docx`：`{ ok: true, kind: 'docx', document, title, text, truncated, counts, characterCount, size, modifiedAt, readAt, device, documents, selected, selectedDocument }`。
- `other`：`{ ok: true, kind: 'other', document, readable, reason, text, truncated, size, modifiedAt, readAt, device, documents, selected, selectedDocument }`。

说明：

- `documents` 为全部可选文件元数据（`name/displayName/kind/title/path/size/modifiedAt`）；`selected` 为当前文件名；`selectedDocument` 为同一文件的元数据对象。
- 所有 `POST` 请求必须使用 `application/json`（否则 `415 unsupported_media_type`）；`action` 路由请求体上限 24 MiB（允许保存最多 8 MiB 的纯文本 JSON 编码；`save_text` 文本本身仍限制 8 MiB），其余路由 64 KiB；超过返回 `413 payload_too_large`。JSON 无效返回 `400 invalid_json`。
- 写操作前宿主都会重新读取该文件最新版；`baseRevision`、`ackToken` 只对所选文件生效。v3 备忘录动作响应为 `{ ok: true, kind: 'memo', result, state, document, documents, selected, selectedDocument }`；`save_text` 响应见上文纯文本小节。
- `complete` 的 `result` 含 `title`（写入完成行的清理后标题；空串表示未写标题列）；`set_ai` 的 `result` 为 `{ op: 'set_ai', changed: true, rebased: false, time, count, device }`；`direct_edit` 为 `{ op: 'direct_edit', id, changed, rebased: false, time, device, title }`；`reorder` 为 `{ op: 'reorder', changed, rebased: false, time, device, order }`。`set_ai`、`complete`、`direct_edit`、`reorder` 在 `baseRevision` 过时时返回 `409 document_changed` 且不写入（`direct_edit` / `reorder` 即使负载为无操作也拒绝）；`direct_edit` / `reorder` 的无操作成功为 200，`changed:false` 且文件完全不变。`save_text` 仍用 `revision_conflict`。
- 常见错误：`invalid_document`（400，文件名非法/路径穿越）、`document_not_found`（404，未知/已删除文件）、`missing_file`（404，无可用备忘录/文件夹缺失）、`incompatible`（422，不是 v3 备忘录）、`text_not_utf8`（422）、`file_too_large`（422）、`invalid_text`（400）、`revision_required`（400）、`revision_conflict`（409，文本基准版本过期）、`conflict_copies`（409，需确认冲突副本）、`document_changed`（409，过时的完成确认 / `set_ai` 整节编辑 / `direct_edit` / `reorder`）、`document_exists`（409，新建/导入重名）、`record_not_found`（404，`record_closed` 之外的未知直接编辑编号）、`record_closed`（409，直接编辑或排序引用已完成/已结束记录编号）、`text_required`（400，缺少/非字符串正文或更新文字）、`text_too_long`（400，超过 20,000 字或 200 行）、`invalid_title`（400，直接编辑标题非字符串或超过 120 字；新建标题问题同码）、`invalid_updates`（400，`updates` 非数组、长度不匹配或条目格式无效）、`invalid_update_date`（400，更新日期格式/日历无效或试图改日期）、`invalid_ids`（400，`reorder` 的 `ids` 非数组/重复/遗漏/多余/非字符串）、`invalid_document_name` / `invalid_source` / `invalid_import_mode`（400）、`invalid_docx`（422）、`invalid_operation`（400，文件类型不支持该操作，含纯文本的 `set_ai`/`direct_edit`/`reorder`）、`read_only_document`（409，只读文件，含 docx/other 的 `set_ai`/`direct_edit`/`reorder`）、`folder_missing`（404）、`folder_invalid`（422）。

## 多设备同步约定的落实

以下规则**按 v3 备忘录独立执行**；纯文本保存同样写前重读并检查冲突副本：

1. **写前重读**：重新从磁盘读取当前文件最新内容；页面发送的 `baseRevision` 只用于判断页面看到的是否已经过时。
2. **页面过时时不覆盖**：如果当前文档在页面加载后被其他设备改过（或写入前一刻被改），**新增和追加更新**会基于最新版重新规划并合并（对应约定中的「冲突取并集」）：保留对方的全部新增与改动，再把本次新增/更新追加到最新版；结果中 `rebased` 为 true，页面会明确提示，变更日志摘要末尾注明「写入前已重读合并最新版」。
   **标记完成不自动重放**：完成会删除该条正文，如果 `baseRevision` 已过时，宿主返回 `document_changed`（409），不写入任何内容；页面随即重读最新版并保留确认区，让用户核对（包括该条的新更新）后再次确认，避免静默删掉另一台设备刚写入的内容。若该编号已在最新版完成，重复完成仍按编号去重，不重复写入。
   **纯文本保存**在 `baseRevision` 过时时返回 `revision_conflict`（409）并拒绝写入，客户端提示并让用户显式重新读取最新版。
   **编辑第三节不自动重放**：`set_ai` 整段替换第三节，`baseRevision` 过时时返回 `document_changed`（409）且不写入；客户端保留草稿、内联提示并重读最新版，用户核对后再次保存才会基于新版本写入。冲突副本仍须先确认令牌，过期草稿不会因带令牌而自动覆盖。
   **直接编辑与排序不自动重放**：`direct_edit` 会改写已有标题/正文/更新文字，`reorder` 会移动整条记录，二者都要求 `baseRevision` 精确匹配最新版；过期（包括内容无变化的无操作请求）一律返回 `document_changed`（409），不规划、不写入、不自动重放。客户端保留模态草稿或排序模式，内联显示过期错误，并通过一次静默重读展示最新版（含其他设备刚写入的更新/新顺序参考）；用户核对后重新保存或取消。冲突副本仍须先确认 `ackToken`；令牌正确但版本过期仍返回 409，确认成功也只写主文档。
3. **稳定编号与防撞**：新增编号由 `R-日期-设备-序号` 组成，只参考**该文档**的结构化记录、完成行、变更日志目标以及该文档同名冲突副本中的已有编号；规则段落里的示例编号（如 `R-20261220-MAC-01`）不会占用序号。既有 `R1`–`R3` 永不变更，完成或新增后其他编号保持不变。完成后的旧编号只保留在第四节完成行和日志里，不会被复用。不同文档可以使用相同的编号（互不影响）。
4. **按编号去重**：读取完成记录时按编号去重（同一编号以最后一行为准；若最后一行是旧版无标题四列行，则沿用此前同编号行的非空标题）；同一编号已经在最新版中标记完成时，再次标记完成不会重复写入，只返回“已完成”的提示，保留最新版已有的完成行（含其保留标题）；旧版四列完成行解析为 `title: ''`，新行第五列 `title` 与设备/时间列分离。
5. **冲突副本提示**：写入前扫描当前文件同目录下的同级文件，匹配同名主干且包含 `conflicted copy` / `冲突副本` 等标记的文件（例如 `备忘录 (conflicted copy).txt`）。发现副本时页面显示警告并列出副本的完整路径；任何写入（含纯文本保存与导入目标写入前的同名扫描）都会先返回 409 并要求用户查看副本后显式确认（确认令牌随副本列表与修改时间变化，副本变化会重新提示；每次实际写入前都会再次确认）。确认后也只修改当前文件最新版，不会把副本内容合并进主文档，也不会覆盖、改名或删除副本（仅以只读方式扫描副本，并在新增编号时参考其中的已有编号以避免撞号）。只影响同名主干的文件，不影响其他文档的写入。
6. **改动留痕**：v3 备忘录每次实际改动都在当前文档第五节末尾追加一行 `时间｜设备｜动作｜编号｜摘要`。新增 `新增`、追加更新 `更新`、完成 `完成`、`set_ai` 为 `编辑｜第三节｜更新「用户对 AI 说的话」`；直接编辑追加 `编辑｜<编号>｜直接编辑：<摘要>`，排序追加 `排序｜—｜调整当前记录顺序：<编号 / 编号 / …>`。一次操作对应一行；无操作（如直接编辑内容未变、排序顺序未变）不追加日志、不改表头日期；冲突副本确认或重读合并会以括号备注写在该行摘要末尾。实际改动的 v3 动作（新增/更新/完成/`set_ai`/`direct_edit`/`reorder`）都会把现有表头 `> 最后更新：YYYY-MM-DD` 刷新为操作当天日期。纯文本保存不写日志（不是 v3 文档）；DOCX 导入为新备忘录时按规则写入创建日志与每条记录的 `导入` 日志。
7. **原子替换**：写前再次校验当前文档版本与冲突副本列表，再把新文本写入同目录临时文件并原子替换当前文档；写入后重新读取并校验文本一致，最后删除临时文件。不会拿旧副本整篇覆盖。新建文档/导入同样先写临时文件再原子落位且绝不覆盖。`direct_edit` / `reorder` 沿用同一原子写入、写前重读与冲突确认流程；不另建备份文件。

## 浏览器本地存储

- 只使用一个键：`localStorage['sharedMemo.selectedDocument']`，值是当前选中文件的文件名。
- 不保存备忘录正文、草稿、AI 编辑草稿、文本编辑内容、记录、变更日志、冲突确认、搜索词、筛选选择或任何其他内容到 `localStorage` / `sessionStorage` / IndexedDB；搜索/筛选只是组件内存状态。
- 浏览器禁用本地存储或处于隐私模式时读写异常会被忽略：选择器仍可在当前页面内切换，只是刷新后不记住选择。

## 边界与限制

- v3 备忘录仅支持包含「二、当前备忘记录」「四、已完成／已删除」「五、变更日志」章节的共享版结构。结构不符时拒绝写入并在页面说明缺失章节，避免误改；这类 `.txt/.md` 仍会作为 `text` 列出，可显式选择后按纯文本编辑。
- **完成即移除正文**：完成一条记录后，第二节不再保留该条正文，只在第四节保留 `编号｜完成｜时间｜设备`（有标题时追加 `｜标题` 第五列；无标题或旧版四列行无第五列）；页面“已完成记录”显示编号、保留标题（旧文档第二节仍有该条时取 `record?.title || entry.title`）、状态、时间与设备（旧文档中若第二节仍有该条，仍会一并展示其正文）。完成前的确认提示会明确说明。标题只清理为单行（`｜`/`|` → ` / `），没有备份或恢复副本。
- **计数与表头日期**：v3 标题中的「共 N 条」由插件在新增/完成/DOCX 导入时更新为实际条数；`direct_edit` / `reorder` / `update` / `set_ai` 不改计数。任何实际改动 v3 文档的操作（新增、追加更新、完成、`set_ai`、`direct_edit`、`reorder`）都会把现有表头 `> 最后更新：YYYY-MM-DD` 刷新为操作当天本地日期；「文档版本」、说明条款与第一/三/四节内容不会因此被改写。无操作（`changed:false`）不刷新日期、不追加日志、不改文件。
- **第三节与模板说明**：解析时第三节为可选；`set_ai` 只改该节内容并在缺失时插入标准标题。`lib/template.js` 的通用模板保持逐字不变（仍写第三节 `（暂无）` 占位与四列完成行规则示例）；实际完成行按本插件的新五列格式写入。
- **搜索/草稿**：搜索与筛选不改变文件或任何持久化状态；新增/更新/完成确认、AI 编辑、直接编辑、排序草稿与同步时间都只存在组件内存。有未保存草稿、打开对话框或正在排序时自动刷新会跳过、切换/新建/重读会被阻止；用户取消或保存成功后草稿即从内存释放，切换成功也会清空全部对话框/草稿/搜索/筛选/排序模式。`set_ai` 与 `direct_edit` 不提供撤销、备份或恢复；需要保留旧文字请由 App 侧或用户自行处理。
- **不自动合并冲突副本**：副本需要用户自行比对/处理；本插件只提示并确保后续写入不覆盖副本。
- v3 备忘录：单文件 ≤ 8 MiB；新增/更新/`set_ai`/直接编辑正文（全部要点合计）最多 20,000 字符、200 行；直接编辑标题单行最多 120 字符；`updates` 条数必须与已有追加更新完全一致，每条更新文字同样最多 20,000 字符、200 行，更新日期必须是有效真实日期且不可修改；排序 `ids` 必须与当前活动记录一一对应且不重复；单次请求体上限 24 MiB（文本保存），其他请求 64 KiB。
- **自动刷新节流**：空闲轮询约每 12 秒一次，仅当页面可见、没有进行中的操作、打开的表单/对话框或草稿时执行；不同浏览器可能对后台标签页定时器节流或暂停，此时回到前台会由 `visibilitychange` / `focus` / `pageshow` 补一次静默读取。被跳过的轮询不排队、不写入、不丢草稿；不保证实时同步或跨设备即时到达，写入仍由写前重读、`baseRevision` 和冲突确认保护。
- 纯文本文件：读取/保存上限 8 MiB；必须是无 NUL 的有效 UTF-8（保存时验证可往返编码）；保留原始字节与换行/BOM；无 v3 记录/编号/日志/提醒。
- DOCX：文件 ≤ 32 MiB；`word/document.xml` 解压后 ≤ 64 MiB；仅支持未加密的 ZIP（存储/deflate）格式；预览文本最多 256K 字符（超出截断）；复杂版式（文本框、图片、批注、修订删除内容、嵌套表等）不保证还原。导入的备忘录记录按 60 行 / 8,000 字符拆分，单条要点 ≤ 2,000 字符。
- 其他文件预览：仅前 256 KiB；无效 UTF-8/含 NUL 不预览；只读，不解析为备忘录，不提供编辑。
- 文件夹不存在/不可读、文件无读取权限或被占用时，页面给出清晰错误；插件不会自动创建文件夹，也不提供删除/改名/移动。
- 从桌面端或移动端同时做跨设备写入时，最终以文件系统的原子替换结果为准；网络同步延迟、iCloud 自身的冲突副本生成仍可能出现，因此写入前的重读、合并与提示不能替代同步盘自身的冲突处理。
- 标记完成不提供“撤销/恢复”按钮，且正文和追加更新不另存；如需恢复，请按同步约定手工编辑对应文档。
- 新建/导入目标文件默认权限 `0600`（遵循 umask/文件系统）。

## 安装、停用与卸载

- 本包为可独立移除的 DSH 界面插件：Host 行注册四条需登录的同源路由（`/shared-memo/state`、`/shared-memo/action`、`/shared-memo/documents`、`/shared-memo/import-docx`），Client 行分别向 `main` 与 `sidebar.panellist` 注册主页面和左侧栏入口，使用同一 id `shared-memo`。
- 停用或卸载只移除本插件注册的路由、样式、字典、左侧栏入口和主页面；不会删除任何文件、记录、完成行、日志、纯文本内容、DOCX、AI 语句或冲突副本。`set_ai` / `direct_edit` / `reorder` 复用既有 action 路由，没有新增路由、服务端后台任务或持久化；搜索筛选、模态草稿、排序模式、同步时间与页面定时器随页面销毁（卸载时清理 interval 并中止在途读取）。若卸载时本页正被选中，会尝试用当前 `layout` 服务回到会话，且不会改动其他页面选择。
- 不注册工具、不添加模型请求、不创建服务端后台任务或离线同步；自动刷新只是页面挂载期间在前台可见且空闲时的只读静默读取，卸载时清理定时器。

## 验证

- `tests/features.test.mjs`：可选第三节 `aiStatements`/`aiStatementEntries` 解析、旧四列与新五列完成行（含标题清理与去重）、`set_ai` 归一点/清空/插入缺失第三节/CRLF/BOM/校验、服务层 `set_ai` 过期 409 不重放与冲突副本令牌、工作区按文件类型拒绝与 `ACTION_OPERATIONS`。
- `tests/direct-edit-reorder.test.mjs`：`publicDocument` 的 `bodyItems`/`updates`/`reminders` 结构化字段；`direct_edit` 标题/正文/更新文字改写、更新日期与提醒保留、日期不可改、标题 120 字与正文/更新 20,000 字/200 行/空值/NUL/注入更新样式行校验、未知/非法/已完成编号、无操作逐字节不变、省略/提供 `updates`、正文携带提醒不重复；`reorder` 整块移动（含更新续行与提醒）、计数/编号/其他章节不变、表头日期与日志精确格式、无操作、0/1 条与旧版已结束块留位、非法排列/重复/未知/已结束编号；两者对 LF/CRLF/BOM/无末尾换行的保持；服务层修订过期 409（含无操作）与冲突副本令牌/错令牌/令牌+过期、不覆盖副本、无额外备份文件；工作区类型路由与纯文本/docx/other 拒绝。
- `tests/memo.test.mjs`：v3 解析、编号、只追加更新、完成移除正文与计数/完成行（含保留标题）/日志、CRLF、异常结构与输入。
- `tests/service.test.mjs`：写前重读与并发合并、过时完成保护、冲突副本确认令牌、去重、无数据库/多余文件、默认与覆盖路径。
- `tests/routes.test.mjs`：真实 HTTP 路由的读写、错误码、冲突确认、多文档选择/隔离、新建文档、纯文本读取/保存/过期版本/冲突确认、DOCX 预览/导入（memo 与 markdown）、其他文件预览、路径穿越拒绝、`set_ai` 的路由级保存/校验/过期/冲突确认/日志、`direct_edit`/`reorder` 的 HTTP 级保存/无操作/校验/过期/已结束/冲突扫描与令牌/计数/日志/整块移动/其他文件不受影响/纯文本与只读类型拒绝、卸载清理。
- `tests/template.test.mjs`：通用 v3 模板逐字内容、占位符替换、可解析性与 Windows/设备标签。
- `tests/documents.test.mjs`：全部文件发现/过滤/分类/排序/默认选择、多文档隔离、新建文档校验/模板/不覆盖/路径穿越、文件夹异常处理。
- `tests/files.test.mjs`：纯文本读取/保存/过期版本/冲突确认/错误类型、非 UTF-8/二进制/超大文本、其他文件只读预览/截断/不支持、DOCX 状态预览与只读保护、文件夹中无 v3 备忘录时的显式选择。
- `tests/docx.test.mjs`：纯 JS DOCX/ZIP 解包提取（标题/列表/表格/实体/换行/outline）、损坏与缺件错误、导入为 v3 备忘录的结构/编号/日志/计数/前言/拆分、Markdown 模式、默认与自定义名称标题、不覆盖与路径安全。
- `tests/client.test.mjs`：轻量 Hooks/DOM 运行时（含假窗口/文档事件与假定时器）驱动真实 `client.js` 与宿主路由：初始恢复、分组选择器与类型图标、文件搜索、草稿/文本修改阻止切换、纯文本保存/放弃/过期重读/冲突确认、DOCX 预览与导入对话框（Markdown 与 memo、重名/路径错误）、其他文件预览/不支持提示、错误页显式选择、冲突提示与表单清空、AI 语句折叠/编辑/校验/过期/冲突/草稿保护/清空、备忘录搜索与筛选/计数/空状态/完成行标题显示、文件搜索分组图标、直接编辑模态预填（标题/正文/已有更新日期只读+文字可改/提醒保留/覆盖警告）/无操作/校验内联/过期保留草稿并重载/冲突确认/切换保护/保存后日志与日期、排序模式上下移/边界禁用/保存/取消/无操作/切换保护/过期内联重载/0 与 1 条禁用、可见性/focus/pageshow/12 秒轮询静默刷新与同步状态/表单草稿与模态不被覆盖/卸载清空定时器、仅写入选中文档名到本地存储。
- `tests/package.test.mjs`：包清单、patch、导出、图标、本地化（含直接编辑/排序/同步元数据）、README（含新契约与示例）与静态检查（含仅允许 `sharedMemo.selectedDocument` 本地存储偏好、CSS 仅 `--dsw-alias-*` 令牌）。

运行方式（使用本机 DSH 的 Electron Node）：

```sh
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --test tests/*.test.mjs
```
