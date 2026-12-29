# 测试说明

本仓库的所有测试数据都是**虚构的合成内容**（`ios/fixtures/`、插件 `tests/fixtures.mjs`），不包含真实备忘录。请保持这一点：为二次开发补测试时，也请使用虚构数据与合成截图。

## 1. 核心引擎（Swift，243 项检查）

覆盖：v3 解析/规划、编号与日志、追加更新/完成/直接编辑/排序/提醒/第三节、stale 与冲突副本保护、CRLF/BOM、缺失/异常文档、多文档隔离、任意文件发现、纯文本保存、DOCX 提取与导入、本地备份/删除/恢复、完成标题兼容、重读合并等。

```bash
cd ios
swiftc -swift-version 5 -O \
  MemoPhone/MemoModels.swift MemoPhone/MemoDocument.swift \
  MemoPhone/MemoFileService.swift MemoPhone/BackupCenter.swift \
  MemoPhone/DocxTextExtractor.swift MemoPhone/DocxImporter.swift \
  Tests/main.swift -o /tmp/sharedmemo-core-tests
/tmp/sharedmemo-core-tests
```

最近一次在公开脱敏副本中运行：`243 checks passed, 0 failed`。

依赖：macOS + Swift 工具链（随 Xcode 安装）。测试只在临时目录写入，不访问 iCloud。

## 2. DSH 插件（Node.js，84 项测试）

覆盖：解析、新增/更新/完成、直接编辑/排序、`set_ai`、冲突/过期保护、多文档隔离、纯文本保存、DOCX 预览/导入、文件扫描安全、路由鉴权与错误码、客户端交互（DOM 级测试）等。

```bash
cd dsh-plugin
node --test tests/*.test.mjs
```

若无独立 Node，也可用 DSH 内置运行时（macOS）：

```bash
cd dsh-plugin
ELECTRON_RUN_AS_NODE=1 "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" --test tests/*.test.mjs
```

最近一次在公开脱敏副本中运行：**84 tests, 84 pass, 0 fail**（Node 24 / DSH 内置运行时）。

## 3. iPhone UI 测试（12 项，真机、可选）

`ios/UITests/MemoUITests.swift` 是开发者真机测试，不是 CI 必过项。它通过 `SHAREDMEMO_TEST_FOLDER` 环境变量把 App 指向沙盒中的一次性 `Documents/UITest*` 文件夹，用 `ios/fixtures/` 的合成数据填充；**不会读取或修改真实 iCloud 文档**。

> 注意：UI 测试会使用真实本地通知/通知中心，并可能清理 App 的待触发通知；请仅在测试设备上运行。公开脱敏副本已编译通过（`CODE_SIGNING_ALLOWED=NO`）、核心与插件测试通过；由于需要你自己的 Apple 签名与真机，**12 项 UI 测试未在公开副本上重跑**（原始开发版曾 12 项全绿）。

步骤：

1. 用你的 Team 构建并运行一次 Debug 版（见根 README 快速开始）；
2. 把合成 fixture 写入真机 App 容器：

```bash
DEVICE_UDID=<你的设备 UDID> BUNDLE_ID=com.example.sharedmemo scripts/seed_ui_tests.sh
```

（`BUNDLE_ID` 改成你在 `project.yml` 里设置的 App bundle id；设备需解锁。）

3. 运行全部或单项：

```bash
cd ios
xcodebuild test -project MemoPhone.xcodeproj -scheme MemoPhone \
  -configuration Debug -destination 'platform=iOS,id=<你的设备 UDID>' \
  -derivedDataPath /tmp/sharedmemo-derived -allowProvisioningUpdates \
  -only-testing:MemoPhoneUITests/MemoUITests
```

12 项测试涵盖：

1. 新增 → 追加更新 → 完成（取消一次再确认）→ 完成时间/日志；
2. 新建时设提醒 + 重命名/删除当前文件 + 全部备份恢复；
3. 全文件选择、纯文本编辑、DOCX 预览与导入；
4. 后台刷新（模拟另一设备完成 R1，待触发提醒 1→0）；
5. 直接编辑（标题/正文/已有更新文字，日期不变）；
6. 收藏与最近打开、文件搜索；
7. 多文档切换、新建文档；
8. 通知动作真实点击（通知中心长按 →「标记完成」→ 已完成）；
9. 快捷新增深链（`sharedmemo://add?text=...` 预填、保存；空链接打开空编辑框）；
10. 提醒设置/修改/移除（一次、每天、每周、移除）；
11. 排序；
12. 搜索/筛选、第三节编辑、自动备份/恢复、完成标题。

**真机环境提示**

- 运行期间手机需要解锁并保持屏幕常亮；
- 第三方 App 的通知横幅、系统弹窗或锁屏会挡住按钮导致测试偶发失败；测试代码已做横幅识别/重试，但真机环境仍可能不稳定；
- 测试使用 App 沙盒临时目录，结束后可忽略 `UITest*` 目录；如需清理可重装 App；
- 测试会触发通知动作与后台刷新逻辑；完整 12 项全绿在原始开发机上耗时约 405.79 秒（2026-12-24），仅作参考，不代表在所有环境都同样稳定。

## 4. 构建检查

```bash
cd ios
xcodegen generate
xcodebuild build-for-testing -project MemoPhone.xcodeproj -scheme MemoPhone \
  -configuration Debug -destination 'generic/platform=iOS' \
  -derivedDataPath /tmp/sharedmemo-derived CODE_SIGNING_ALLOWED=NO
```

公开脱敏副本已通过编译检查（仅有一个既有的 `UIButton.contentEdgeInsets` 弃用警告）。

## 5. 发布前自查（维护者）

- `git ls-files` 中不应出现真实备忘录、真实截图、设备 UDID、Team ID、个人路径、签名材料、schedule id、私有域名；
- 运行 `grep`/`gitleaks` 扫描敏感词；
- 新截图/新测试必须使用合成数据，并确认通知中心、侧边栏和系统界面不泄露其他信息。
