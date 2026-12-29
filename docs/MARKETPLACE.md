# DSH 插件市场提交状态

DSH 官方插件市场（`dshmarket` / 自定义插件索引）的目录来自 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)。插件不是直接向市场后台上传，而是向该仓库提交一条 `data/plugins/*.yml` 条目 PR。

## 本次提交

- **PR**：https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/27789
- **分支**：`koiTAT:add-koitat-shared-memo-entry`（在 fork `koiTAT/awesome-dsh-plugin` 上）
- **条目文件**：`data/plugins/koiTAT__shared-memo--dsh-plugin.yml`
- **检查状态（2026-12-29）**：`PR check` workflow 通过（success）；`Submission gate` 唯一失败项是仓库年龄 `0.0 days old (needs 1)`，其余条目格式/`dsh.bundle` 检查通过。GitHub 提示该检查会**自动重跑**，约 24 小时后自行清除，无需重开/重推 PR（仓库创建于 2026-12-29 04:02 UTC，预计 2026-12-30 04:02 UTC 后达标）。
- **PR 状态**：open，等待仓库年龄门槛自动清除后由维护者审核/合并
- **仓库 topic**：`dsh-plugin` 已添加

> PR 合并前不会出现在市场里；合并后 `awesome-dsh-plugin.com` / `dshmarket` / 索引会在下一次自动刷新时收录（通常约一天内）。状态以 PR 页面为准。

条目内容：

```yaml
url: https://github.com/koiTAT/shared-memo/tree/main/dsh-plugin
name: 'koiTAT/shared-memo#dsh-plugin'
category: ui
description:
  en: 'DSH sidebar page for browsing and editing v3 text memos in a chosen iCloud Drive folder, with records, direct editing, reordering, search, conflict protection, DOCX preview/import, plain-text editing and read-only previews.'
  zh: 'DSH 左侧栏的共享备忘录页面：直接读写所选 iCloud Drive 文件夹里的 v3 文本备忘录，支持记录新增、追加更新、完成、直接编辑、排序、搜索、冲突保护、DOCX 预览/导入、纯文本编辑与只读预览。'
```

## 在 DSH 中安装

市场收录后，可以在 DSH 的插件页面（`dshmarket` 或 插件 → 发现 → 索引源）搜索 `shared-memo` 或 `共享备忘录` 安装。也可以不等市场，直接在本仓库的 `dsh-plugin/` 上按 [dsh-plugin/README.md](../dsh-plugin/README.md) 的说明配置。

- 插件依赖 DSH 的本地插件 API；不同 DSH 版本若出现兼容问题，请按 DSH 插件开发文档适配 `package.json` / `cordis.patch.yml`。
- 插件本身不联网、不读取真实备忘录以外的数据；所有功能都在你指定的文件夹内进行。
- 安装后需要在插件配置里把 `folderPath` 指向你的 iCloud Drive 文件夹（默认 `SharedMemo`，可用 `folderPath` / `filePath` 覆盖）。
