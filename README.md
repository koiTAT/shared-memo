# 共享备忘录（Shared Memo）

一个Personal-use（自用）的 v3 文本备忘录工具：**iPhone 原生 SwiftUI App + DeepSeek Harness（DSH）插件**，直接读写 iCloud Drive 中的一个文件夹，不建立数据库、不上传数据、不需要服务器。

> 这是一个**自用工具 + 二次开发参考实现**，不是通用笔记 App，也不是 App Store 产品。请先阅读[适用性](#适用性谁适合用)再决定是否使用。

## 仓库里有什么

- `ios/`：iPhone App（SwiftUI，iOS 17+），包含：
  - v3 备忘录的解析、写入、冲突保护与本地备份；
  - 多文档、任意文本/Word 文档浏览与导入、搜索/筛选、收藏/最近；
  - 本地提醒（一次/每天/每周）、通知上的「标记完成 / 稍后 10 分钟」；
  - 快捷指令（App Intents）、分享扩展、Widget、`sharedmemo://` URL scheme；
  - 后台刷新（`BGAppRefreshTask`，系统机会性调度）。
- `dsh-plugin/`：DSH 左侧栏「共享备忘录」页面，读写同一个文件夹；详细设计与接口见 [dsh-plugin/README.md](dsh-plugin/README.md)。
- `ios/fixtures/`：**合成 demo 数据**（虚构内容），用于本地试跑和自动化测试。仓库不包含任何真实备忘录数据。
- `docs/`：架构、v3 文本格式与测试说明。
- `scripts/seed_ui_tests.sh`：把合成 fixture 写入真机 App 沙盒的 UI 测试辅助脚本（需要自备设备 UDID）。
- `scripts/ios_local_install.sh`：**可选的自动化本地安装脚本**（自动识别 Team/设备、构建、签发并安装到 iPhone；支持 `--dry-run`、`--build-only`、`--launch`），详见 [docs/INSTALL_IOS.md](docs/INSTALL_IOS.md)。

## 功能概览

- **数据格式**：每个有效 v3 `.txt` / `.md` 是一个独立文档；其他 `.txt` / `.md` 按纯文本编辑；`.docx` 可只读预览并导入为新的 v3 或 Markdown 文档；其他文件可只读预览文本。
- **v3 备忘录**：当前记录、追加更新、标记完成（写入完成时间，可选保留标题）、变更日志、直接编辑、排序、第三节「对 AI 说的话」编辑、搜索与筛选、提醒行。
- **安全写入**：写前重新读取并校验 `baseRevision`；发现同名冲突副本时要求确认；不自动合并、不自动覆盖、不自动重放过期操作；App 侧每次修改前保存本机自动备份。
- **多端**：iOS App 与 DSH 插件操作同一批 iCloud 文件；插件不建立副本。提醒只在 iPhone 上响；后台刷新由 iOS 决定时机，不是实时推送。
- **快捷新增**：App Intent、分享扩展、Widget、`sharedmemo://add?text=...` 深链。

## 适用性：谁适合用

**适合**

- 愿意自己用 Xcode 构建并安装到 iPhone 的开发者/折腾者；
- 用 iCloud Drive 管理文本文件、接受 v3 结构的人；
- 想参考 SwiftUI + 本地通知 + DSH 插件的实现，做二次开发的人。

**不适合 / 需要知道的前提**

- **没有上架 App Store**，也没有 TestFlight 链接；别人需要自己构建，或由维护者另行分发。
- **免费 Apple 账号签名约 7 天会过期**：过期后 App 无法启动，需要重新构建/安装或使用付费 Apple Developer Program。这是 Apple 的限制，不是许可证问题。
- 只提供 **iPhone** 客户端；没有 Android、Windows 原生客户端。DSH 插件运行在 DSH 桌面环境，且依赖其插件 API，版本不匹配时可能需要适配。
- **界面目前为中文**；提醒、通知、后台刷新主要面向 iPhone；没有多人协作、权限控制、实时推送或服务器端同步。
- 数据完全依赖 iCloud Drive；**没有额外的端到端加密**。不要把密码、密钥等高度敏感信息存进备忘录。
- 多条记录同时被不同设备修改时，只做冲突副本提示/确认，**不自动合并**；请先备份并了解冲突处理规则。
- v3 文档是文本协议，不是通用数据库；损坏/不兼容的文档会被拒绝写入，不会自动修复。

### 关于文件夹名称

公开版**不要求**特定文件夹名称：在 iPhone 的「文件」App 里选择任意包含文档的 iCloud Drive 文件夹即可；DSH 插件用 `folderPath` / `filePath` 配置指向同一个文件夹。

> 作者最初自用时把 iCloud 文件夹命名为 `DSH——Daily/Daily`，主文档为 `备忘录.txt`。这只是历史习惯；公开版已经去掉该依赖，保留这个说明只是方便理解旧截图/旧配置。`备忘录.txt` 仍是 App 与插件默认优先查找的主文档名，也可以使用其他名称或通过 `defaultDocument` 指定。

## 快速开始

### 1. 准备 iCloud 文件夹

把 `ios/fixtures/demo/` 里的合成 demo 复制到 iCloud Drive 的任意文件夹（例如 `SharedMemo/`）：

- `备忘录.txt`：v3 主文档（虚构示例）；
- `示例 FAQ.md`：另一份 v3 文档；
- `Plain Notes.md`、`config.yaml`、`sample.docx`：用于体验纯文本/其他文件/Word 预览导入。

也可以按 [docs/V3_FORMAT.md](docs/V3_FORMAT.md) 自己写一份。首次使用建议先用 demo，确认流程后再放入真实数据。

### 2. 构建并安装 iPhone App

环境：macOS、Xcode（iOS 17+ SDK）、Apple ID（免费 Personal Team 也可）。

**想省事可以用可选的自动化脚本**（推荐先 `--dry-run` 看计划）：

```bash
scripts/ios_local_install.sh --bundle-id com.yourname.sharedmemo --launch
```

自动识别 Team/设备、生成临时工程（不修改仓库源码）、`-allowProvisioningUpdates` 构建、`devicectl` 安装，并在免费签名临近过期时刷新描述文件。完整参数、手动 Xcode 步骤与故障排查见 [docs/INSTALL_IOS.md](docs/INSTALL_IOS.md)。以下仍是手动方式：

```bash
brew install xcodegen            # 或者使用你已有的 XcodeGen
cd ios
xcodegen generate                # 由 project.yml 生成 MemoPhone.xcodeproj
open MemoPhone.xcodeproj
```

在 Xcode 中：

1. 选中 `MemoPhone` target → Signing & Capabilities → 选择你的 Team；
2. 把 bundle identifier（当前为占位 `com.example.sharedmemo`，扩展为 `.share` / `.widget`，测试 target 为 `.uitests`）改成你自己的唯一反向域名；同时建议在 `ios/project.yml` 里改好后再 `xcodegen generate`；
3. 连接并选择你的 iPhone，运行/Run，或 Archive 后通过 `xcrun devicectl device install app --device <UDID> <path-to-SharedMemo.app>` 安装；
4. 打开 App → 选择你准备好的 iCloud Drive 文件夹 → 允许通知（要使用提醒时）。

免费签名约 7 天到期，需要重新运行安装；付费账号可延长有效期。**本仓库不包含自动续签脚本、证书、描述文件或任何签名材料。**

命令行编译检查（不需要签名）：

```bash
cd ios
xcodegen generate
xcodebuild build-for-testing \
  -project MemoPhone.xcodeproj -scheme MemoPhone -configuration Debug \
  -destination 'generic/platform=iOS' -derivedDataPath /tmp/sharedmemo-derived \
  CODE_SIGNING_ALLOWED=NO
```

### 3. 启用 DSH 插件（可选）

`dsh-plugin/` 是一个 DSH 本地插件。将整个目录交给 DSH 的插件管理器/本地插件目录，然后在插件配置里指定 `folderPath`（macOS 默认指向 `~/Library/Mobile Documents/com~apple~CloudDocs/SharedMemo/备忘录.txt`，可用 `~/` 或绝对路径覆盖）：

```yaml
- id: '@dsh-local/view-33e72814-d211-4097-ae6f-f967f3897a04:shared-memo'
  config:
    folderPath: '~/Library/Mobile Documents/com~apple~CloudDocs/SharedMemo'
    defaultDocument: '备忘录.txt'
```

> 包名/行 id 是该插件原本的本地标识；如果你在 DSH 里用不同的包名或本地插件 id 安装，请相应调整 `package.json` 与 `cordis.patch.yml`。不同 DSH 版本的本地插件接口可能不同，安装前请参考 DSH 的插件文档。

更完整的安装、接口、配置和设计见 [dsh-plugin/README.md](dsh-plugin/README.md)。

**DSH 插件市场**：已向 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提交条目 PR [#27789](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/27789)（CI 通过，等待审核/合并；合并后市场通常一天内自动收录）。状态与条目内容见 [docs/MARKETPLACE.md](docs/MARKETPLACE.md)。

### 4. 运行测试

**核心引擎（243 项检查，纯 Swift，不需要真机）**

```bash
cd ios
swiftc -swift-version 5 -O \
  MemoPhone/MemoModels.swift MemoPhone/MemoDocument.swift \
  MemoPhone/MemoFileService.swift MemoPhone/BackupCenter.swift \
  MemoPhone/DocxTextExtractor.swift MemoPhone/DocxImporter.swift \
  Tests/main.swift -o /tmp/sharedmemo-core-tests
/tmp/sharedmemo-core-tests
```

**DSH 插件（84 项测试，Node.js 22+）**

```bash
cd dsh-plugin
node --test tests/*.test.mjs
```

（在没有独立 Node、只有 DSH 桌面端的环境里，也可以用 DSH 内置 Node 运行：`ELECTRON_RUN_AS_NODE=1 "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" --test tests/*.test.mjs`。）

**iPhone UI 测试（12 个测试，可选，需真机与自己的签名）**

UI 测试使用 App 沙盒内的 `Documents/UITest*` 一次性文件夹和合成 fixture，不碰你的真实 iCloud 文档。它们是作者在真机上验证过的开发者测试，但依赖系统通知、锁屏状态和真机环境，不适合作为稳定的 CI 必需项。

```bash
# 1) 用 Xcode 构建并运行一次 Debug 版（需要你自己的 Team/设备）
# 2) 给真机写入合成 fixture（把 UDID 换成你的设备）：
DEVICE_UDID=<your-iphone-udid> BUNDLE_ID=com.example.sharedmemo scripts/seed_ui_tests.sh
# 3) 运行全部 UI 测试（需要设备解锁、屏幕常亮；部分测试涉及通知中心/真实通知）
cd ios
xcodebuild test -project MemoPhone.xcodeproj -scheme MemoPhone \
  -configuration Debug -destination 'platform=iOS,id=<your-iphone-udid>' \
  -derivedDataPath /tmp/sharedmemo-derived -allowProvisioningUpdates \
  -only-testing:MemoPhoneUITests/MemoUITests
```

测试会使用真实系统通知（通知动作测试），建议在不受打扰的设备上运行；详见 [docs/TESTING.md](docs/TESTING.md)。

## 安全与隐私摘要

- **不联网、不埋点**：iOS App 源码中无 `URLSession`/WebSocket/第三方统计 SDK；DSH 插件只使用 DSH 同源本地接口，所有路由 `auth: 'required'`，没有第三方 npm 依赖。
- **数据位置**：只读/写你选择或配置的 iCloud Drive 文件夹；App 自动备份留在 App 沙盒的 `Application Support/SharedMemoBackups/`，不写入 iCloud。
- **通知**：本地通知内容可能显示在锁屏/通知中心；iPhone 后台刷新是机会性调度，不保证实时。
- **非端到端加密**：数据保护依赖 Apple iCloud/设备本身；请自行备份。
- 详细边界与漏洞报告方式见 [SECURITY.md](SECURITY.md)、[PRIVACY.md](PRIVACY.md)。

## 已知限制（节选）

- 无服务器推送：其他设备完成后，iPhone 旧通知要等重新打开 App 或 iOS 执行后台刷新才会取消；
- 提醒只在 iPhone 响、每条记录仅一个提醒；后台刷新不保证时机；
- 冲突不自动合并、追加更新不能删除、单条内部要点顺序不可调；
- Widget 是静态快捷入口（不显示实时条数）；分享扩展目前只接收文本/链接；
- Word 只支持 `.docx` 预览/导入，复杂格式会转纯文本要点；
- 旧版 iCloud 冲突副本、加密/损坏文件等会被保守拒绝；
- UI 测试和部分演示需要真机；仓库不提供预编译 App、签名或 App Store 分发。

## 文档

- [docs/V3_FORMAT.md](docs/V3_FORMAT.md)：v3 文本结构、编号、完成行、提醒、日志与示例；
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)：App 与插件架构、写入/冲突/提醒/后台刷新流程；
- [docs/MARKETPLACE.md](docs/MARKETPLACE.md)：DSH 插件市场条目 PR 与安装状态；
- [docs/INSTALL_IOS.md](docs/INSTALL_IOS.md)：iPhone 手动 Xcode 与自动化本地安装（可选）说明；
- [docs/TESTING.md](docs/TESTING.md)：核心、插件、UI 测试说明与合成 fixture；
- [dsh-plugin/README.md](dsh-plugin/README.md)：插件接口、配置与详细行为；
- [SECURITY.md](SECURITY.md)、[PRIVACY.md](PRIVACY.md)；
- [CHANGELOG.md](CHANGELOG.md)：公开版整理记录。

## 许可

[MIT](LICENSE) © 2026 Shared Memo contributors。

本项目是个人工具的公开参考快照：仅备份**软件本体与脱敏内容**，不包含任何真实备忘录数据；使用前请自行备份你的数据，风险自担。
