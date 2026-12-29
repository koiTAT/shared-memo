# Changelog

## 2026-12-29 — Public sanitized snapshot

- 创建公开脱敏副本（`ios/` + `dsh-plugin/` + 文档/合成 fixtures）。
- 移除真实备忘录内容、真实截图、设备 UDID、个人 Team ID、个人路径、个人默认文件夹约定与个人签名脚本。
- 文件夹选择改为通用逻辑：iOS App 接受任意包含可选文件的文件夹，不再要求 `DSH——Daily/Daily`；DSH 插件默认路径改为通用的 `SharedMemo` 并继续支持 `folderPath` / `filePath` 配置。
- 新增合成 demo 数据：`ios/fixtures/demo/`、`ios/fixtures/demo-reminder/`，以及 `scripts/seed_ui_tests.sh`。
- 新增 MIT `LICENSE`、`SECURITY.md`、`PRIVACY.md`、`README.md`、`docs/`（V3 格式、架构、测试）与 `.gitignore`。
- 公开副本测试：核心 243 项通过；DSH 插件 84/84 通过；iOS 通用构建通过（不签名）。
- 说明：作者自用原始环境最初使用 `DSH——Daily/Daily` 文件夹；公开版不再依赖该名称，仅作为历史说明保留在 README。

## 2026-12-29 — Optional local iOS installer

- 新增 `scripts/ios_local_install.sh`：可选的 iPhone 本地自动安装流程（自动识别 Team ID / 设备、按 `--bundle-id` 在临时副本替换 bundle id、`xcodegen`、自动签发、`xcodebuild`、`devicectl` 安装、可选 `--launch`、临期描述文件缓存刷新、`--dry-run` / `--build-only`）。
- 新增 `docs/INSTALL_IOS.md`：手动 Xcode 与自动脚本两种路径、免费签名续期与故障排查。
- README 增补自动化安装入口；未改变默认的手动安装方式。

## 2026-12-29 — DSH 插件市场条目

- 仓库添加 `dsh-plugin` topic；提交 [awesome-dsh-plugin PR #27789](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/27789)，新增 `data/plugins/koiTAT__shared-memo--dsh-plugin.yml`（monorepo 子目录条目 `koiTAT/shared-memo#dsh-plugin`，分类 `ui`）。
- `PR check` 通过；`Submission gate` 仅因仓库刚创建（<1 天）未通过，GitHub 会在约 24 小时后自动重跑清除（无需重推/重开 PR）；之后等待维护者审核/合并，合并后市场自动收录（通常约一天内）。详情见 `docs/MARKETPLACE.md`。

## 原始个人开发版（未公开数据）

- 2026-12-21 至 2026-12-24：iOS App 与 DSH 插件从零实现，并完成 12 项真机 UI 测试、244 项核心检查与 84 项插件测试；
- 功能包括：v3 多文档、直接编辑/排序、提醒与通知动作、自动备份/恢复、收藏/最近、搜索、DOCX 导入、快捷指令/分享/Widget、后台刷新等。
- 原始工作区及其真实备忘录、截图、签名与定时任务不包含在本公开仓库中。
