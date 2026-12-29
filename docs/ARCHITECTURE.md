# 架构说明

## 总览

```text
iCloud Drive 中的任意文件夹（用户选择/配置）
  ├─ 备忘录.txt / 其他 v3 .md/.txt  ← 解析为带记录、日志、提醒的文档
  ├─ 其他 .txt/.md                  ← 纯文本编辑
  ├─ .docx                          ← 只读预览 / 导入为新文档
  └─ 其他文本文件                    ← 只读预览

iPhone App（SwiftUI）  ── 直接读写 ──┐
                                      ├─ 同一份 iCloud 文件；无中间数据库/服务器
DSH 插件（Node.js）    ── 直接读写 ──┘
```

- 没有单独的后端服务、数据库、账号系统或遥测。
- iOS App 与 DSH 插件各自维护本地解析/写入逻辑，但共用同一套 v3 文件协议（见 [V3_FORMAT.md](V3_FORMAT.md)）。插件 `lib/template.js` 与 App 的新建模板保持一致。

## iPhone App（`ios/`）

| 模块 | 职责 |
| --- | --- |
| `MemoModels.swift` / `MemoDocument.swift` | v3 文档模型、解析与规划（新增/更新/完成/编辑/排序/提醒/第三节等）及规范化 |
| `MemoFileService.swift` | 按文件名解析路径、文档发现/创建/重命名/删除、读写与冲突副本扫描、v3 与普通文本/Word 区分 |
| `BackupCenter.swift` | 本机自动备份：按「文件夹路径 + 文件名」隔离，每份保留最近 20 份；恢复前先备份当前版本；重命名时关联备份 |
| `MemoStore.swift` | `@MainActor` 状态与操作入口：选择文件夹书签、多文档切换、写前重读/冲突/过期保护、备份调用、提醒同步 |
| `ReminderCenter.swift` | 通知权限、本地通知调度、通知分类「标记完成 / 稍后 10 分钟」、通知代理；根据所有文档的提醒行做增量同步 |
| `BackgroundRefreshManager.swift` + `AppDelegate` | `BGAppRefreshTask`：后台无 UI 状态读取全部 v3 文档并 `syncAll` 提醒，配合设置页「后台刷新」状态 |
| `QuickActions.swift` | 快捷指令 App Intent、分享扩展/Widget 深链写入入口；URL scheme `sharedmemo://add?text=...` |
| `RootView.swift` / `Views/*` | SwiftUI 首页、文档选择、编辑弹层、设置/备份/恢复、完成特效、搜索/筛选等 |
| `ShareExtension/` | 系统分享面板的文本/链接扩展，预填到新增编辑框（失败则复制文本兜底） |
| `SharedMemoWidget/` | 静态快捷新增 Widget（不读取实时数据） |

### 写入流程（v3）

1. 操作前重新读取当前文件，计算 `baseRevision` 并扫描同目录冲突副本；
2. 在纯函数式规划器中生成新文本（不直接改 UI 状态）；
3. 写前把旧版本交给 `BackupCenter`（仅 App 侧）；
4. 原子写入并回读校验；更新内存状态、提示、变更日志；
5. 触发提醒同步（非阻塞）或后台刷新状态更新；
6. 遇 stale/冲突/记录不存在等错误时，按操作类型决定：安全操作（新增/追加更新）可重读合并；破坏性操作（完成/直接编辑/排序/第三节编辑）拒绝并提示用户重新确认；绝不静默覆盖。

### 通知与后台刷新

- 提醒以文本行存在备忘录中，iPhone 本地通知是它的投影；只有 iPhone 调度通知；
- 通知 ID 按文档名 + 记录 ID 命名空间隔离；内容签名变化才重排；
- 完成/删除记录会取消对应提醒与「稍后」通知；
- 后台刷新（`com.example.sharedmemo.refresh`）由 iOS 决定执行时机：读取所有 v3 文档并调用同一个 `ReminderCenter.syncAll`，取消其他设备已完成记录的旧通知。它不是实时推送，不保证在某个时刻运行；App 回到前台会立即重读/同步；
- 所有「同步/后台刷新」都不写入 iCloud 正文，只更新本地通知与本地状态。

### 快捷入口与深链

- `sharedmemo://add?text=...`：切到/使用当前 v3 文档并打开预填新增编辑器；**不会自动保存**；
- 快捷指令「添加到共享备忘录」：用户运行快捷指令后直接追加并写前备份；
- 分享扩展：文本/链接 → 预填编辑框（通过深链）；若系统不允许扩展打开宿主 App，则复制到剪贴板并提示手动粘贴；
- Widget：静态入口，仅打开新增编辑框；
- 测试专用环境变量与调试钩子只在 `#if DEBUG` 编译，Release 不包含；测试说明见 [TESTING.md](TESTING.md)。

## DSH 插件（`dsh-plugin/`）

- 纯 ESM，无第三方依赖；`index.js` 在 DSH 现有 Web 服务器上注册 4 条本地路由，全部 `auth: 'required'`：
  - `GET /shared-memo/state?document=<filename>`（缺省按默认文档链选择）
  - `POST /shared-memo/action`（`add` / `update` / `complete` / `set_ai` / `direct_edit` / `reorder` / `save_text`）
  - `GET|POST /shared-memo/documents`（列表/新建 v3 文档）
  - `POST /shared-memo/import-docx`
- `lib/workspace.js`：工作区与文件类型路由（memo/text/docx/other）、默认文档选择；
- `lib/memo.js` / `lib/service.js` / `lib/files.js`：解析、规划、原子写入、冲突/过期保护、纯文本保存；
- `lib/docx.js`：纯 JS 读取 ZIP/DOCX 文本（无外部依赖、不联网）；
- `lib/template.js`：与 App 共用的 v3 新建模板；
- `client.js`：DSH 左侧栏入口与主页面（React 组件，经 DSH 的客户端 API 挂载）；只使用同源 `fetch`；`localStorage` 仅保存所选文件名；
- 行为、配置项与详细接口测试说明见 [dsh-plugin/README.md](../dsh-plugin/README.md)。

### 插件安全模型

- 依赖 DSH 自身的 Web 鉴权；每个路由显式 `auth: 'required'`，且只注册精确路径；
- 只接受 JSON 请求（`application/json`），有请求体上限；
- 文件名/路径校验拒绝路径分隔符、隐藏文件、冲突副本；目录扫描不跟随符号链接、只列顶层普通文件；
- 不执行子进程、不动态求值、不请求外部网络；
- 只读写配置目录内的文件；不会把正文写入浏览器本地存储或发送到其他地方（页面渲染由 React 转义）。

## 数据与备份边界

- **唯一数据源**：用户 iCloud Drive 中的文件；App/插件不维护独立数据库；
- **App 自动备份**：只存在 App 沙盒，不在 iCloud，卸载 App 会丢失；每份文档最近 20 份；
- **iCloud 冲突副本**：只检测、提示与确认，不自动合并/删除；
- **插件不做备份**（只做原文件写入与日志）；如需恢复使用 App 侧备份或你自己的文件版本；
- **无端到端加密**：依赖 Apple iCloud/设备保护；详见 [PRIVACY.md](../PRIVACY.md)。

## 测试与验证

- 核心：`ios/Tests/main.swift`（243 项检查），全部合成 fixture；
- 插件：`dsh-plugin/tests/*.test.mjs`（84 项）；
- 真机 UI：`ios/UITests/MemoUITests.swift`（12 项，需自备真机/签名，可选）；
- 详见 [TESTING.md](TESTING.md)。
