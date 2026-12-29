# 隐私说明

## 本项目不收集什么

- 没有账号、服务器、埋点、分析 SDK、崩溃上报或广告；
- iOS App 不向任何外部网络发送数据；
- DSH 插件只在本地 DSH 进程内读写文件，不联网；
- 公开仓库不包含任何真实备忘录数据；`ios/fixtures/` 与插件测试中的内容全部是虚构示例。

## 数据保存在哪里

| 数据 | 位置 | 说明 |
| --- | --- | --- |
| 备忘录/文本/Word 等文件 | 你选择的 iCloud Drive 文件夹 | 由 iCloud 在你的设备间同步；受 Apple 账号与设备加密保护 |
| 自动备份 | App 沙盒 `Application Support/SharedMemoBackups/` | 仅本机，不在 iCloud；每份文档保留最近 20 份旧版本，可能包含正文；卸载 App 或清除数据会丢失 |
| 通知 | iOS 本地通知 | 内容可能显示在锁屏/通知中心；不使用远程推送 |
| 所选文件名/收藏/最近 | App 的 `UserDefaults` | 只存 UI 状态，不存正文；插件只在浏览器 `localStorage` 存 `sharedMemo.selectedDocument` |
| Debug 日志 | `Documents/debug-notify.log`（仅 Debug 构建） | 仅记录通知动作/通知调度调试信息，用于开发测试；Release 构建不写入 |

## 你拥有的控制

- 可以随时在 App 的 `i` 页面查看自动备份并恢复；删除当前文件前会先备份；
- 可以在系统设置里关闭通知；也可以在 App/插件里移除提醒行；
- 可以更换所选文件夹或移除 App 数据；iCloud 文件由你在「文件」App 中管理；
- 本仓库为源码快照，你可以自行审计、修改和自部署。

## 不要上传到公开仓库的内容

请勿把你自己的真实备忘录、截图、设备 UDID、Team ID、个人路径、签名材料、iCloud 链接或包含私人信息的测试夹具提交到公开仓库。若基于本项目二次开发，请使用合成数据编写测试与截图。

## 第三方

- Apple iCloud Drive / iOS 系统负责存储与通知；
- DSH（DeepSeek Harness）只作为插件的宿主运行环境；
- 项目不包含第三方 npm 依赖；XcodeGen 如需使用由你自行安装（不随本仓库分发）。
