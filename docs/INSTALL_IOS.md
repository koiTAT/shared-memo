# iPhone 本地安装：手动 Xcode / 自动化脚本（可选）

本项目提供两条安装路径，任选其一：

| 方式 | 适合 | 需要 |
| --- | --- | --- |
| A. Xcode 手动 | 想改代码、调试、使用 Xcode 界面 | macOS + Xcode + Apple ID |
| B. 自动脚本（可选） | 只想快速构建并装到自己的 iPhone | macOS + Xcode + 已登录 Apple ID + 已连接 iPhone；自定义 bundle id 时需要 `xcodegen` |

两种方式都需要你自己的 Apple 签名；仓库不包含证书、描述文件或预编译 App。免费 Apple 账号通常 **7 天过期**，到期后重跑安装流程即可。

## 前置条件

1. macOS 已安装 Xcode（含 iOS SDK），并至少打开过一次以完成组件安装；
2. Xcode → Settings → Accounts 已登录你的 Apple ID（免费 Personal Team 也可以）；
3. iPhone 用数据线连接 Mac、解锁并选择「信任此电脑」；
4. 为 App 选一个**唯一的 bundle id**，例如 `com.yourname.sharedmemo`，不要直接用示例的 `com.example.sharedmemo`；
5. 如果使用自动脚本并自定义 bundle id：`brew install xcodegen`（或把 `XCODEGEN=/path/to/xcodegen` 传给脚本）。

脚本会自动检测 Team ID 与第一个可用的 iPhone；也可以手动指定：

```bash
# 查看设备
xcrun devicectl list devices
```

## 方式 B：自动安装脚本

```bash
# 预览将执行什么（不构建、不安装；可自动探测 Team/设备）
scripts/ios_local_install.sh --bundle-id com.yourname.sharedmemo --dry-run

# 构建 + 安装到已连接的 iPhone（不自动打开 App）
scripts/ios_local_install.sh --bundle-id com.yourname.sharedmemo

# 构建 + 安装 + 启动 App
scripts/ios_local_install.sh --bundle-id com.yourname.sharedmemo --launch

# 只构建，不安装
scripts/ios_local_install.sh --bundle-id com.yourname.sharedmemo --build-only

# 明确指定 Team / 设备 / 输出目录
scripts/ios_local_install.sh \
  --team-id <YOUR_TEAM_ID> \
  --bundle-id com.yourname.sharedmemo \
  --device <YOUR_IPHONE_UDID> \
  --derived-data /tmp/sharedmemo-derived \
  --launch
```

`--help` 可查看全部选项。

### 脚本做了什么

1. **自动识别 Team ID**：从本机 `Apple Development` 证书提取；找不到时提示你先在 Xcode 登录 Apple ID 或传入 `--team-id`；
2. **自动识别 iPhone**：从 `xcrun devicectl list devices` 选第一个 `available` 的 iPhone；
3. **在临时目录生成工程**：复制 `ios/` 的源码与 `project.yml`，把 `com.example.sharedmemo` 替换成你传入的 `--bundle-id`（扩展自动变为 `<bundle-id>.share` / `.widget`），运行 `xcodegen`；不会修改仓库里的源文件；
   - 如果使用默认 bundle id 且本机没有 `xcodegen`，则直接用仓库里已生成的 `MemoPhone.xcodeproj`；
4. **重新签发描述文件**：如果现有构建里的 `embedded.mobileprovision` 剩余 ≤5 天，会把对应旧缓存移到 `/tmp/provisioning-profile-backup-<UUID>-<时间>.mobileprovision`，再让 Xcode 通过 `-allowProvisioningUpdates` 向上游申请新描述文件；
5. **构建**：`xcodebuild build -scheme MemoPhone -destination 'generic/platform=iOS' -allowProvisioningUpdates -allowProvisioningDeviceRegistration DEVELOPMENT_TEAM=<team>`，日志写入 `<derived-data>/ios-install-build.log`；
6. **安装**：`xcrun devicectl device install app --device <UDID> <derived-data>/Build/Products/Debug-iphoneos/SharedMemo.app`；`--launch` 时再调用 `devicectl device process launch`；
7. 打印描述文件到期时间（UTC）。到期前重跑同一条命令即可续签并覆盖安装。

### 免费签名 / 续签

免费 Apple ID 的 App 大约 7 天后启动会失败；**重跑同一条命令**即可重新签发并覆盖安装，不需要卸载旧 App（应用数据保留）。你也可以把这条命令放进自己的 `cron` / `launchd` / 快捷指令里每周运行一次，但请自行确保届时 iPhone 在线、解锁、已连接 Mac。

> 注意：把自动续签放进定时任务属于可选项；如果不确定，手动每周运行一次更安全，避免后台任务误操作设备。

### 可选与常见问题

- **失败：找不到可用 iPhone** — 解锁手机，重新插线/信任，确认 `xcrun devicectl list devices` 中状态为 `available`，再试或 `--device` 指定 UDID。
- **失败：设备未解锁 / 无法建立连接** — 解锁 iPhone 并保持亮屏；首次构建时可能需要设备注册（`-allowProvisioningDeviceRegistration` 已启用）。
- **失败：bundle id 冲突** — 换一个更唯一的反向域名；不要与其他人共用 `com.example.sharedmemo`。
- **构建成功但旧描述文件没更新** — 脚本会自动移走 ≤5 天到期的旧缓存；如果仍不续期，可 `--force-profile-refresh`，或删除 `--derived-data` 目录后重跑。
- **只构建验证** — `--build-only` 不会安装到手机，适合检查环境是否已配好。
- **不想用脚本** — 使用下面的方式 A 即可；脚本不会改变仓库源码或 Xcode 工程文件。

## 方式 A：Xcode 手动安装

```bash
cd ios
xcodegen generate          # 如果已安装 XcodeGen；仓库也带有生成的工程
open MemoPhone.xcodeproj
```

1. 选中 `MemoPhone` target → Signing & Capabilities → 选择你的 Team；
2. 把 bundle identifier（当前占位 `com.example.sharedmemo`；扩展为 `.share` / `.widget`，测试为 `.uitests`）改成你自己的唯一反向域名；也可以先在 `ios/project.yml` 改好再 `xcodegen generate`；
3. 连接并选择你的 iPhone → Run（⌘R）；
4. 首次安装后到 iPhone「设置 → 通用 → VPN 与设备管理」信任你的开发者证书（如有提示）；首次打开允许通知（若要使用提醒）。

命令行等价写法（不做自动签名时需先在工程中设置好 Team）：

```bash
cd ios
xcodegen generate
xcodebuild build-for-testing \
  -project MemoPhone.xcodeproj -scheme MemoPhone -configuration Debug \
  -destination 'generic/platform=iOS' -derivedDataPath /tmp/sharedmemo-derived \
  -allowProvisioningUpdates
```

## 安全提醒

- 只在你自己的设备与 Apple ID 上构建；不要把 `~/Library/MobileDevice/Provisioning Profiles`、证书、`.p12` 或 Apple ID 会话交给别人；
- 脚本只在 `$TMPDIR` 与传入的 derived data 目录工作，会上移走你的旧 provisioning profile 缓存到 `/tmp/provisioning-profile-backup-*`（仅当它即将到期或你要求强制刷新）；
- 安装到手机意味着该 App 可读写你选择的 iCloud 文件夹；请只在信任本机与设备的情况下运行。

## 验证状态

- `scripts/ios_local_install.sh --dry-run`：已在本机验证自动识别 Team、设备与生成临时工程；
- `--build-only`：已使用自定义测试 bundle id（一个自定义测试 bundle id）完成真实构建与 Xcode 自动签发，并输出描述文件到期时间；未安装到测试机（避免留下重复 App）；
- 安装步骤本身使用与 Xcode `Run` 相同的 `xcrun devicectl device install app` 路径；原始项目的真机安装已验证过该命令。
- 仓库不包含任何真实 Team ID、UDID 或证书；上述测试值只存在于本次开发者本机环境，不在仓库中。
