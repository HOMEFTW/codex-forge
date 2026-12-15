# Codex Forge

Codex Forge 是面向 Windows Codex 客户端的第三方插件宿主，将模型配置、信息统计、记忆管理、画布、待办和智能体协作集中到原生界面中。它为内置及独立插件提供统一的安装管理、设置入口、会话输出和版本兼容检查。

当前源码版本 **0.10.9 / Forge API 8**，适配官方客户端 **26.1212.2500.0（Windows x64，MSIX 身份版本）**。Fast 插件提供 [GPT-6.3 Astra 模型与档位](docs/MODELS-6.3.md)。本项目提供第三方插件 API，与 OpenAI 官方客户端独立维护。

左侧栏「新聊天」下方的「Codex Forge插件」汇集已启用的插件入口。点击展开，选择图标或名称打开面板，按 Esc 收起。打开「插件管理」后，仍可使用这个菜单。信息统计小窗显示在左下角「设置」上方，新聊天尚无对话 ID 时自动隐藏。

Fast 默认开启 GPT-6.3 Astra 视频按需读取。可在桌面输入框拖入、粘贴或添加单个视频，也可单独发送 `#视频 总结内容` 后选文件。若客户端只传递普通附件路径，Forge 会先显示文件与目标来源，请确认后再读取。

Forge 优先请求 `video_read`。来源明确拒绝该协议时，Forge 会改用普通函数工具 `forge_video_read`，让模型选择时段和帧率，由本机 FFmpeg 解码并发送画面和可用音频。兼容模式需要来源支持函数调用和图片输入。回复中会注明模式和音频降级情况。多轮读取可能产生额外费用。FFmpeg 可通过 PATH、进程或 Windows 用户环境变量 `CODEX_FORGE_FFMPEG` 指定。支持 Files API 和服务端视频读取的来源可在 Fast 设置中切换到整段上传，结束后尝试删除远端文件。

[下载安装包](https://github.com/HOMEFTW/codex-forge/releases/latest) · [更新日志与版本索引](docs/CHANGELOG.md) · [从零开发插件](docs/PLUGIN-DEVELOPMENT-ZERO-TO-ONE.md) · [API 参考](docs/PLUGIN-API.md)

[Forge API 8](docs/API-8-AGENT-SESSIONS.md) 提供模型与智能体目录、结构化只读采样、插件专属会话和工具、房间协作及独立持久化目录；既有 API 1–7 协议继续兼容，插件仍需声明目标 Forge 版本。

支持[多个 API Key 与模型来源](docs/multi-api-sources.md)，可组合订阅或默认 API 与额外 Responses Key，并在客户端或配套网页按来源选择模型。0.9.4 支持为每个额外来源的每个模型单独设置上下文大小，留空跟随默认值。

0.9.3 修复网页新建对话自动命名：首条消息被后端接受后，客户端在后台生成并保存短标题，网页和桌面同步显示。现有网页与中转服务可继续使用，安装新版客户端并完整重启后生效。

0.10.0 新增[多智能体聊天室](docs/AGENT-ROOM.md)。在网页侧栏「归档」下方直接打开与桌面共用的房间界面；默认 Key 与额外 API Key 的 Codex 成员都可在网页逐项审批。插件默认停用，首次使用需在桌面审阅并启用。

0.10.1 的[信息统计](docs/INFORMATION-STATS.md)支持按额外 Key 独立统计和检测，新增在线更新指纹库。安装包下载仍指向已经发布的 0.10.0。

| 下载 0.10.0 | 用途 |
| --- | --- |
| [Windows MSI](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.0/Codex-Forge-0.10.0-Windows.msi) | 推荐用于首次安装及已有安装版升级。 |
| [便携 ZIP](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.0/Codex-Forge-0.10.0-Windows-Portable.zip) | 解压后运行，无需 MSI 安装。 |
| [独立更新器](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.0/Codex-Forge-0.10.0-Updater.exe) | 可选备用工具，选择已有 Forge 安装目录后检查、下载或修复。 |
| [Codeg 技能包 0.2.1](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.0/Codeg-Skills-0.2.1.zip) | 可选独立插件，也可在内置市场离线安装。 |
| [星枢 Nexus 0.4.1](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.0/Nexus-0.4.1.zip) | 可选独立插件，也可在内置市场离线安装。 |
| [智能体 MCP 连接器 1.0.0](https://github.com/HOMEFTW/codex-forge/releases/download/v0.9.6/codex-forge-agent-connector-1.0.0.tgz) | 可选独立包；客户端已内置连接器，可在智能体协作页面配置接入。 |

[SHA-256 校验文件](https://github.com/HOMEFTW/codex-forge/releases/download/v0.10.0/SHA256SUMS.txt) · [完整发布说明](https://github.com/HOMEFTW/codex-forge/releases/tag/v0.10.0) · [配套网页包](https://github.com/HOMEFTW/codex-forge-web/releases/tag/v0.10.0)

Forge API 7 提供网页插件注册、受控面板与接口调用，以及复用桌面设置的网页草稿预测，详见 [API 7 契约](docs/API-7-WEB-PLUGINS.md)。Forge API 6 提供受权限控制的远程聊天接口，内置网页聊天插件复用正在运行的桌面连接。详见 [API 6 契约与升级](docs/API-6-REMOTE-CHAT.md)。已有 API 5 提供插件市场、多来源目录、公共业务服务、会话与模型接口、可信 Node 后端、工具、钩子、流式取消、后台任务、界面插槽、主题及快捷键。详见 [API 5 迁移](docs/API-5-MIGRATION.md)、[SDK](docs/API-5-SDK.md) 与 [实现和验收](docs/API-5-IMPLEMENTATION.md)。API 1–6 的既有协议继续兼容，插件作者仍需声明覆盖目标 Forge 版本的兼容范围。

## 主要功能

| 功能 | 说明 |
| --- | --- |
| 插件市场 | 安装包附带新版星枢和 Codeg 离线包，点击即可安装。支持团队或社区 HTTPS 目录，校验身份、摘要与兼容性，审阅权限后启用。 |
| API 7 网页插件 | 已启用并审阅的插件可注册网页面板；内置页面复用，方法按目标插件原权限校验，跨浏览器隔离与取消。 |
| API 6 远程聊天 | 全局 Node 后端读取历史、发送/追加/停止、动态模型与速度、后台事件和人工请求；[接口契约](docs/API-6-REMOTE-CHAT.md)。 |
| API 5 开发接口 | 公共业务服务、会话与模型、可信 Node 后端、跨插件服务与 MCP 工具、钩子、流式取消、后台/定时任务、7 类界面插槽和受权 IO；[开发与迁移](docs/API-5-MIGRATION.md)。 |
| Fast 与模型配置 | 支持多个 Responses API Key，按来源选择模型、逐模型配置思考档位；“帮我审批”沿用当前模型和 Key。控制模型显示及默认速度，支持 [GPT-6.2-Sol / Astra](docs/MODELS-6.2.md)、GPT-6.1-Terra、Fast 和独立 Ultrafast。保存配置并完整重启后生效，实际能力取决于服务商。 |
| Sol 独立 500K 上下文 | 0.9.4 起 GPT-6.2-Sol 默认使用 500K，移除插件开关；旧版关闭设置自动失效。额外 API 来源可逐模型自定义窗口，未自定义时沿用默认及服务商声明的更低上限；保留 GPT-6.1-Sol 独立窗口。客户端预留 5% 时 500K 可用 475,000 tokens，实际长输入能力取决于服务商。 |
| 信息统计 | 左栏显示 Agent 速度与模型指纹；右侧提供 Token、上下文、配置变更和检测历史。使用 lm-detector 参考库与离线评分器，保留手动检测，支持默认关闭的空闲自动检测和同配置 24 小时缓存；收录范围、共享类别与思考强度差异见[检测说明](docs/INFORMATION-STATS.md)。 |
| 自动提示词预测 | 当前本地回合完成后，使用该对话实际模型和提供方的 low 档预测下一句；空输入框显示灰字，Tab 写入草稿，Esc 关闭，由用户自行发送。Pro 原生预测开启时自动暂停本插件，关闭后恢复；可在插件设置中关闭或调整提示词，调用可能消耗额度。 |
| 记忆管理 | 搜索双记忆目录，按来源、分类和时间筛选；支持自定义备注编辑、重命名、删除、草稿保留与冲突保护。 |
| 中文界面 | 启用原生语言设置，沿用官方中文资源并补充新版桌面文本；可切换其他语言。 |
| 插件、浏览器与电脑操作 | 原生插件、内置/外部浏览器和 Windows 电脑操作分别配置，保留账号策略和操作授权；Windows 电脑操作使用官方运行时。 |
| 独立更新器 | 作为可选备用入口，常规升级失败时切换；支持 HTTP 代理、续传、SHA-256 校验、增量回退以及 MSI / 便携升级。 |
| 无限画布 | 管理节点、连线、图片和分组，支持缩放、撤销、重做与恢复；按对话记住所选画布，启动首页和新对话保持空白，模型更新只打开所属对话的画布。 |
| 待办清单 | 管理个人及会话待办，支持状态、排序、计划、延后、重试和删除恢复。 |
| 网页聊天 | 内置插件，审阅权限后启用；经配置的 HTTPS/WSS 中转连接桌面现有聊天。未配置时不联网。 |
| 多智能体聊天室 | API 8 内置插件，默认停用。按独立职位组织方案讨论或执行派单，实时查看回报和待审批动作。详见 [多智能体聊天室](docs/AGENT-ROOM.md)。 |
| 智能体协作 | 对接 Claude Code、Grok Build 和 DSH；提供[外部智能体 MCP 连接器](docs/AGENT-CONNECTOR.md)，按会话授权读取内容、发送消息和追加指令，默认关闭。 |
| 分级审批 | 沿用 CLI 原生审批，并支持在协作面板配置 Codex 审核及人工处理流程。 |

原生工具栏提供 **帮助 → 升级 → 插件管理**。插件面板使用原生右侧标签页，设置集中在 **客户端设置 → Codex Forge 插件设置**。

## 插件管理与扩展

在“插件管理 → 插件市场”搜索插件并安装，可添加或移除 HTTPS 市场目录；安装前验证发布身份、兼容范围、大小和 SHA-256，安装后保持停用，审阅权限再启用。也可在“插件管理”中直接导入 **ZIP、7z 或 `.forge-plugin.json`**，也可以从本地插件目录安装。首次安装后审阅权限并启用；已有同 ID 插件可直接导入新版或同版本修订包覆盖升级，重启后生效，保留设置和数据，权限变化需重新启用。插件可在左侧栏等位置注册入口及专用图标。

插件管理支持启停、卸载以及 GitHub / 私有 HTTPS 服务器更新；安装和更新时检查 Forge、API 与依赖兼容性；Codex 版本限制可选，显式声明时仍校验。兼容版本在插件卡片中默认折叠。新增权限需要重新启用，内置插件随 Forge 更新。“升级”入口会检查官方客户端与 Forge 的发布，并匹配经过验证的版本组合。

**[Codeg 技能包](extensions/codeg-skills/README.md) 为可选独立插件**。0.10.0 安装包附带 Codeg 0.2.1 / API 7 的离线 ZIP，可在插件市场点击安装，审阅权限后启用；随包存放时不会自动安装或加载。它提供四组 37 项技能与 237 个参考资源，分别为各智能体勾选；旧版选择保留。停用或卸载后，左栏入口、模型技能工具及协作技能提示一起关闭。开发者执行 `npm run build:codeg-skills` 生成独立安装包。旧版 Forge 用户可从历史发行下载兼容版本。

独立插件的左栏按钮沿用内置按钮的悬停过渡、展开与折叠布局，并遵循系统减少动态效果的设置。

**[星枢 Nexus](https://github.com/HOMEFTW/codex-forge-nexus) 是可选独立插件。** Forge 0.10.0 附带支持 0.9.x 与 0.10.x 的 Nexus 0.4.1，安装后需审阅并启用。已启用旧版 Nexus 的用户可以先覆盖导入 0.4.1，保留插件数据。使用见 [Nexus 说明](docs/NEXUS.md)；离线包维护见[离线市场说明](docs/OFFLINE-MARKETPLACE.md)。插件开发参考 [开发教程](docs/PLUGIN-DEVELOPMENT-ZERO-TO-ONE.md)、[API 参考](docs/PLUGIN-API.md)、[API 7 契约](docs/API-7-WEB-PLUGINS.md) 与 [更新协议](docs/UPDATES.md)。

## 网页聊天与自行部署

使用手机或电脑浏览器继续桌面上的聊天，支持历史分页、流式回复、模型与思考强度、Fast / Ultrafast、发送与停止、人工审批，以及工具、文件差异、计划、图片、HTML / Mermaid 等内容展示。桌面 Forge 保持运行，网页通过自己部署的 HTTPS/WSS 中转访问它；模型请求使用桌面已有配置。

网页“传输文件”支持向本机上传文件、加入聊天草稿，以及下载已完成的传输文件和聊天中引用的文件。单文件最大 64 MiB，按 256 KiB 分块传输；文件保存在配对目录旁的专用 `transfers` 目录，同名文件分别保存。锁定按钮可立即隐藏聊天并撤销当前网页登录，使用原口令解锁；本机任务继续运行。

网页与中转源码：[HOMEFTW/codex-forge-web](https://github.com/HOMEFTW/codex-forge-web)。**[README 完整部署教程](https://github.com/HOMEFTW/codex-forge-web#部署教程)** 包含 Linux / Node.js 22、systemd、Nginx、HTTPS、配对、更新和备份，按以下顺序操作：

1. 在自己的服务器构建网页与中转，生成独立的网页访问口令和设备连接令牌。
2. 配置 HTTPS 和 WSS，并按教程启用证书自动续期。
3. 在 Forge 的插件管理中审阅并启用内置“网页聊天”，填写自己的 HTTPS 地址和设备令牌，点击“保存并连接”。
4. 浏览器访问该地址，输入网页访问口令；后续可在网页“设置 → 修改访问口令”中改密。

网页聊天默认停用，未配置时不联网。配对信息保存在本机 `%CODEX_HOME%/forge-web/connection.json`（缺省 `%USERPROFILE%/.codex/forge-web/connection.json`）；服务端保存口令哈希。网页访问口令和设备令牌用途不同，请按教程分别保管。停用该插件即可停止远程访问。

## 安装与启动

1. 从上方下载 MSI 或便携 ZIP，可对照 `SHA256SUMS.txt` 校验。
2. 双击 MSI 或使用 `msiexec /i` 安装。默认安装在 `%LOCALAPPDATA%\Programs\Codex Forge`，Windows Installer 负责升级和卸载；桌面快捷方式可通过 `CREATEDESKTOPSHORTCUT=0` 关闭。
3. 安装完成后，准备程序从 OpenAI 官方 HTTPS 地址下载该 Forge 版本适配的 Codex MSIX（约 1 GiB），检查大小、SHA-256、签名、产品身份、版本及架构，再在本地应用 Forge 适配器。
4. 准备成功后运行 **CodexForge.exe**。请先退出其他使用相同配置的 Codex 客户端。

**MSI 和便携 ZIP 只包含 Forge，不包含官方客户端、Node、MSIX 或用户凭据。** 首次准备需要网络和约 7 GB 临时可用空间。下载支持续传；准备失败后再次启动 Forge 可重试，日志位于安装目录的 `forge-prepare.log`。安装阶段不下载官方客户端，启动 `CodexForge.exe` 后才开始准备。

从 0.9.x 或更早版本首次升级到 **0.10.0 / API 8**，请使用新版 MSI、便携 ZIP 或本页的新版独立更新器。旧更新器只能读取较低 API 的清单。升级前确认已启用的独立插件声明支持 0.10.0；安装后完整重启，原网页配对和数据继续保留。

**默认升级流程保持不变：检查 Codex 与 Forge 更新 → 下载并校验 → 安装已验证版本。** 检查、下载或安装失败时，显示原因并切换独立更新器；也可从“升级 → 备用方式”手动打开。没有匹配版本、安装成功或用户取消安装时不会自动切换。独立更新器安装前需要完整退出客户端。

0.10.x 使用 API 8，并兼容 API 1–7 插件的既有公共操作。旧插件可保留 API 声明，由作者验证并将 Forge 范围包含目标版本；网页面板注册至少需要 API 7 和 `web.register`。仅使用公共 API 时可省略 `compatibility.codex`，由宿主承担官方客户端适配。显式的版本范围、权限、能力和依赖仍严格校验。

独立更新器为安装目录内的 `CodexForgeUpdater.exe`，开始菜单也有入口；单独下载的更新器可选择现有 Forge 安装目录。[使用与恢复说明](docs/UPDATER.md)。Ultrafast 在模型目录已支持时自动显示；自定义服务可在 Fast 插件中填写支持该档位的模型 ID。

发行包使用 MSI 和便携 ZIP。**发行包的 Forge EXE 与 MSI 未进行 Authenticode 签名**，Windows 可能显示未知发布者。`SHA256SUMS.txt` 用于核对下载文件完整性，不替代发布者签名；签名和 Defender 声誉验证尚未完成。

如需移除当前运行的 Forge，可在项目目录执行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uninstall-current-forge.ps1 -WhatIf` 先预览，再去掉 `-WhatIf` 执行。脚本只清理 Forge 安装目录、快捷方式和启动项，保留 `%CODEX_HOME%` 用户数据。

升级成功切换 `current.json` 后，准备程序保留前一客户端供恢复，并清理更早的 Forge 管理客户端目录和旧版 MSIX 缓存，以释放官方客户端占用的空间。当前正在运行的旧客户端会跳过本次删除，退出后再次启动 Forge 会继续清理；不带 Forge 安装清单的目录不会触碰。

GitHub 仓库与 Release 已公开，无需登录即可查看源码、下载安装包。客户端通过匿名 HTTPS 读取 GitHub 更新清单；网络或服务访问失败时会显示更新不可用，不会显示成“已是最新版”。

旧“Codex客户端功能增强部署包”停留在 r4-p3。**不提供 r 系列原地升级**，从 r 系列迁移请完整安装 Forge；原有配置和数据继续从同一 `CODEX_HOME` 读取。

## 开发与构建

需要 Windows x64、Node.js 22+（支持 `import.meta.dirname`）、.NET Framework 4.8 C# 编译器和 WiX Toolset 7。构建器默认查找 `D:\Code\.tools\nuget-packages\wixtoolset.sdk\7.0.0\tools\net472\x64\wix.exe`，也可设置 `WIX_EXE`。

```powershell
npm ci
npm run build
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-launcher.ps1
node scripts/run-tests.mjs
node scripts/build-installer.mjs
```

安装器输出到 `release/dist/`，包含 per-user MSI、Portable ZIP、独立更新器 EXE、`SHA256SUMS.txt` 和 `codex-forge-release.json`。常规流程下载 MSI 并交给 Windows Installer；备用独立更新器还支持直接校验安装便携 ZIP。`release/forge-only/payload/forge-payload.json` 记录 Forge 文件摘要；构建器拒绝官方 EXE、ASAR、Node 和 MSIX 混入安装包。

需要本地开发客户端时，先自行下载并核验适配清单指定的官方 MSIX，将 `app/` 安全解包（路径 URI 解码一次），再执行：

```powershell
node release/forge-only/payload/scripts/build-client.mjs D:/path/to/verified-official/app D:/Code/codex-forge/release/package-full
node scripts/verify-install.mjs release/package-full
```

构建器验证原始 ASAR 和 EXE 的固定 SHA-256，精确匹配适配锚点，重算 ASAR 成员、块和 EXE 中的头摘要。保留原生完整性检查、fuses、sandbox、contextIsolation 和 webSecurity。修改后的客户端 EXE 不再具有有效的原始签名。`release/package-full` 仅供本地开发，**不得作为本项目的 Release 附件**。

[插件清单 Schema](sdk/plugin.schema.json) · [TypeScript SDK](sdk/index.d.ts) · [可运行示例](examples/hello-forge) · [验证范围](docs/VALIDATION.md)

## 数据与来源

Forge 数据默认在 `%CODEX_HOME%/forge`（缺省 `%USERPROFILE%/.codex/forge`）；画布、待办、协作与技能数据在 `%CODEX_HOME%/fast-canvas`。Forge 不复制账号、密钥、历史或第三方 CLI 配置到安装包，卸载不会删除 `.codex` 数据。

客户端本地化、速度档位、电脑操作及独立更新器的设计参考 [CodexDesktop-Rebuild](https://github.com/AnLifeX/CodexDesktop-Rebuild)（调研提交 `46b7c54`），按 Forge 的轻量分发结构独立实现。

本项目参考 [DSH](https://github.com/deepseek-ai/deepseek-harness) 的宿主/客户端边界及 UI 贡献点，以及 [Codeg](https://github.com/spacering-net/codeg) 的配置、ACP 能力探测和技能组织。技能来源、固定提交与许可证见 [CODEG-SKILLS-NOTICES.md](CODEG-SKILLS-NOTICES.md)。Forge 原创代码使用 MIT；第三方资源遵循各自许可证。Codex 是 OpenAI 的产品，本项目不是官方插件 API，也不重新分发官方客户端。

[DSH 源码对照](docs/DEEPSEEK-HARNESS-MAPPING.md) 记录 Forge 的参考实现与边界；历史功能变更统一见 [更新日志](docs/CHANGELOG.md)。
