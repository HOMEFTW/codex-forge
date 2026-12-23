# Codex Forge

在 Windows 版 Codex 里切换模型来源、查看每轮用量、管理记忆，或让多个智能体一起审阅项目。配上自托管的 [Forge Web](https://github.com/HOMEFTW/codex-forge-web)，还可以从手机继续同一条对话。

**[下载 Windows x64 安装包](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.16/Codex-Forge-0.10.16-Windows.msi)** · [便携版](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.16/Codex-Forge-0.10.16-Windows-Portable.zip) · [更新日志](docs/CHANGELOG.md) · [开发插件](docs/PLUGIN-DEVELOPMENT-ZERO-TO-ONE.md)

**Forge 0.10.16** · Forge API 8 · 适配 Codex 26.1218.5643.0（Windows x64）

> Forge 是独立维护的第三方项目。安装包只分发 Forge。首次启动时，准备程序从 OpenAI 或微软商店下载指定版本的官方客户端，校验后在本机生成适配副本。

## 安装与启动

| 使用场景 | 选择 |
| --- | --- |
| 首次安装或升级安装版 | 运行 [MSI](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.16/Codex-Forge-0.10.16-Windows.msi)，默认安装到 `%LOCALAPPDATA%\Programs\Codex Forge` |
| 希望自己选择存放目录 | 将 [便携 ZIP](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.16/Codex-Forge-0.10.16-Windows-Portable.zip) 完整解压到可写目录，保留其中的 `portable.ini` |
| 已安装，常规升级失败 | 下载 [独立更新器](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.16/Codex-Forge-0.10.16-Updater.exe)，选择已有安装目录。[恢复说明](docs/UPDATER.md) |

1. 保存手头的任务，退出共用同一份 Codex 配置的客户端。首次准备需要联网，建议预留约 7 GB 空间。
2. 安装或解压后启动 **CodexForge.exe**。等待下载和校验完成。下载中断可重新启动，准备日志在安装目录的 `forge-prepare.log`。
3. 打开左栏「新聊天」下方的 **Codex Forge插件**，点击插件名称进入面板。要启用更多功能，打开工具栏的 **插件管理**，先查看权限，再启用需要的插件。

**下载校验**　Forge 的 MSI 和 EXE 尚未进行 Authenticode 签名，Windows 可能显示未知发布者。可在下载目录执行下方命令，与 [SHA256SUMS.txt](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.16/SHA256SUMS.txt) 中的同名文件核对。哈希用于检查文件完整性。准备程序会单独验证官方 MSIX 的签名、身份、版本、架构和摘要，适配后的客户端副本不再具有原始有效签名。

```powershell
Get-FileHash .\Codex-Forge-0.10.16-Windows.msi -Algorithm SHA256
```

## 从哪里开始

| 想做什么 | 在 Forge 中怎么做 |
| --- | --- |
| 切换模型、API Key 或思考强度 | 在「Fast 与模型配置」里添加来源，设置模型、思考档位、上下文和速度。[多来源指南](docs/multi-api-sources.md) |
| 查看用量和响应速度 | 打开「信息统计」查看 Token、上下文、速度和检测记录。进入已有会话后，小窗显示在「设置」上方。[模型指纹说明](docs/INFORMATION-STATS.md) |
| 让几个模型一起做项目 | 在「多智能体聊天室」选择房间目录和成员。讨论时主持人汇总意见，执行时可分配任务、查看回报和处理审批。[房间指南](docs/AGENT-ROOM.md) |
| 接入外部智能体 | 在「智能体协作」连接 Claude Code、Grok Build 或 DSH，并按会话授权。[连接器说明](docs/AGENT-CONNECTOR.md) |
| 整理工作 | 用「无限画布」组织节点和图片，用「待办清单」跟进任务，用「记忆管理」搜索和编辑备注 |
| 在手机上接着聊 | 启用「网页聊天」，连接自己部署的中转服务。[配对与部署](https://github.com/HOMEFTW/codex-forge-web#部署教程) |

### 配置自己的模型

进入「插件管理 → Fast 与模型配置 → 设置 → 多个 API Key」，添加兼容 Responses 的地址和 Key，获取模型列表或手动填写模型 ID。保存后完整退出并重新启动 Forge，再从输入框的模型菜单选择来源。同名模型可以分别使用不同的 Key。

0.10.10 起，额外来源中的 Gemini 等第三方模型通过标准函数调用请求 `exec_command`，可在会话权限内读取项目。网关需要支持函数调用和结果回传。默认来源与 GPT 系列沿用原来的工具配置。模型显示在列表里，只说明它可供选择，工具、速度和输入类型还取决于服务商。

### 让模型看视频

使用 [GPT-6.3 Astra](docs/MODELS-6.3.md) 时，可拖入、粘贴或添加一段视频。也可从网页文件管理添加“本机文件”视频链接。将视频和问题放在同一条消息中发送，在桌面确认文件和接收方即可。单独发送 `#视频 总结内容` 会打开文件选择器。

Forge 优先请求 `video_read`。明确要求原生读取或指定 `video_read` 时，来源拒绝协议会直接提示。其他视频请求在来源明确拒绝原生协议时可切换到兼容模式。按需读取使用本机 FFmpeg 解码并发送模型选定时段的画面及可用音频。将 FFmpeg 加入 `PATH`，或把 Windows 用户变量 `CODEX_FORGE_FFMPEG` 设为可执行文件的完整路径。兼容模式需要来源支持图片输入和函数调用。

> 多轮视频读取、模型检测、提示词预测和模型审批都可能消耗额度。处理私有项目时，请先核对所选来源、房间工作目录和插件权限。

## 插件管理与扩展

在「插件管理 → 插件市场」可以离线安装 [星枢 Nexus 0.4.2](docs/NEXUS.md) 和 [Codeg 技能包](extensions/codeg-skills/README.md)。前者用于访问 Obsidian 笔记库，后者用于给智能体选择技能。两者随包提供，按需安装和启用。已安装旧版星枢时，从「插件管理」导入 [Nexus-0.4.2.zip](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.16/Nexus-0.4.2.zip) 并重启 Forge，即可使用暖纸与暖炭墨主题。

也可以添加 HTTPS 市场，或导入 ZIP、7z、`.forge-plugin.json` 和本地插件目录。更新已有插件时核对发布者、兼容范围及新增权限。内置插件随 Forge 一起升级。

## 升级、数据与排查

- **日常升级**　从工具栏打开「升级」，选择与官方客户端匹配的版本。使用 0.9.x 或更早版本时，建议直接使用当前安装包或新版独立更新器。升级后完整重启。
- **找不到插件**　在「插件管理」检查启用状态及待审阅权限。独立插件还需声明支持当前 Forge 版本。
- **新聊天没有统计小窗**　首条消息生成会话 ID 后再查看「设置」上方。新聊天页会暂时隐藏小窗。
- **备份与卸载**　默认数据目录为 `%USERPROFILE%\.codex`，自定义时以 `CODEX_HOME` 为准。备份时留意其中的 `forge`、`fast-canvas` 和 `forge-web`。通过 Windows 卸载安装版会保留用户数据。

## 开发与构建

**开发插件**　从 [最小示例](examples/hello-forge) 开始，配合 [清单 Schema](sdk/plugin.schema.json)、[TypeScript SDK](sdk/index.d.ts) 和 [API 参考](docs/PLUGIN-API.md)。API 8 兼容 API 1–7 的既有公共操作，插件仍需声明支持的 Forge 版本。

| 扩展方向 | 文档 |
| --- | --- |
| 后端、业务接口与任务 | [API 5 后端](docs/API-5-BACKENDS.md) · [SDK](docs/API-5-SDK.md) |
| 远程会话与网页面板 | [API 6 远程聊天](docs/API-6-REMOTE-CHAT.md) · [API 7 网页插件](docs/API-7-WEB-PLUGINS.md) |
| 智能体会话、模型采样与房间工具 | [API 8 智能体会话](docs/API-8-AGENT-SESSIONS.md) |

<details>
<summary>从源码构建 Windows 安装包</summary>

准备 Windows x64、Node.js 22 或更新版本、.NET Framework 4.8 的 C# 编译器和 WiX Toolset 7。将 `WIX_EXE` 指向本机的 `wix.exe`，在仓库根目录执行以下命令。

```powershell
npm ci
npm run build
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-launcher.ps1
npm test
node scripts/build-installer.mjs
```

打包产物位于 `release/dist/`。原生集成测试需要 `FORGE_NATIVE_CODEX`，视频测试需要 `CODEX_FORGE_FFMPEG`。要验证安装包内的构建脚本，还需设置 `FORGE_RELEASE_PAYLOAD` 和 `FORGE_NATIVE_APP` 后重跑测试。查看测试汇总中的跳过项。[验证说明](docs/VALIDATION.md)

本地开发客户端使用[适配清单](adapters/26.1218.5643.0.json)指定的官方 MSIX。核验并解包后，将下面的第一个路径替换为解包得到的 `app` 目录。解包时对每个条目路径做一次 URI 解码。

```powershell
node release/forge-only/payload/scripts/build-client.mjs D:/verified/app release/package-full
node scripts/verify-install.mjs release/package-full
```

`release/package-full` 含官方客户端，仅供本地验证。发布时只分发 `release/dist/` 中的 Forge 文件。

</details>

## 许可与致谢

Forge 原创代码采用 [MIT](LICENSE) 许可。Codex 是 OpenAI 的产品。项目参考了 [CodexDesktop-Rebuild](https://github.com/AnLifeX/CodexDesktop-Rebuild)、[DSH](https://github.com/deepseek-ai/deepseek-harness) 和 [Codeg](https://github.com/spacering-net/codeg)。第三方资源遵循各自许可，详见 [技能来源与许可](CODEG-SKILLS-NOTICES.md) 和 [DSH 实现对照](docs/DEEPSEEK-HARNESS-MAPPING.md)。
