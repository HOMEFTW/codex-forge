# Codeg 技能包

Codex Forge 的可选独立插件。提供四组 37 项技能、237 个参考资源，可分别为 Codex、Claude Code、Grok Build 和 DSH 启用。

## 安装

此插件 0.2.1 支持 Codex Forge 0.9.x 和 0.10.x，使用 Forge API 7，支持桌面与网页面板。

在「插件管理 → 插件市场」点击安装 Codeg 技能包，即可使用随客户端附带的离线包；也可导入 `Codeg-Skills-0.2.1.zip` 或 `.forge-plugin.json`。审阅权限并启用后，点击左侧的层叠图标，或在网页插件列表打开，选择智能体并勾选需要的技能。首次安装默认停用，技能也默认关闭。

Forge 客户端附带未安装的离线 ZIP，首次启动不会加载其中的面板或技能。插件停用或卸载后，左栏入口和模型技能工具关闭，协作提示也不再注入这些技能。重新安装并启用后可继续使用原有按智能体保存的选择；旧内置版的偏好保留在 `fast-canvas/skills/enabled.json`。

## 使用与更新

支持名称/用途搜索、分组筛选、启用状态、正文预览及完整参考文件。管理面板可以预览未启用的技能；模型工具只读取已启用的技能。资源路径与 SHA-256 校验继续生效。

同 ID 的新版 ZIP 可使用 Forge 已有的覆盖安装机制升级。可从 [Forge 发布页](https://github.com/HOMEFTW/codex-forge/releases) 下载可选插件附件，目前使用手动导入覆盖升级。已有安装也可手动导入随包新版 ZIP，保留技能选择。

技能来自 Codeg `bed8931485d2de6ab65c83e182fbd4a79c72e12b` 和 OfficeCLI `06ab520135a5289d0556d3e47fc2d42523f86547`，原始许可、来源和校验清单均包含在 `bundled-skills`。OfficeCLI、Python 或第三方服务按技能需要自行配置。启用技能不会额外授予执行脚本、安装软件或发送消息的权限。

## 本地构建

在 Forge 仓库执行 `npm run build:codeg-skills`，产物在 `dist/codeg-skills/`；维护者用 `node scripts/update-offline-marketplace.mjs dist/codeg-skills/Codeg-Skills-0.2.1.zip` 更新内置市场的冻结包和摘要。普通 `npm run build` 会携带已冻结的离线包，启动时不自动安装。
