# Skydive 与 Forge

核对 Windows x64 商店包 26.1215.4371.0 和 [Skydive 官方说明](https://developers.openai.com/codex/features/skydive)。

- Windows 桌面端可以从侧栏、任务栏或设置的快捷键打开 Skydive，默认快捷键为 Ctrl + Shift + Space。可用性取决于账户资格及功能推送。语音模式会使用麦克风和实时屏幕画面。
- 该包注册了 Skydive 应用入口，包含 `--open-skydive` 和 `codex://skydive` 唤起逻辑。后台伴随进程与原版宿主和应用身份有关，独立的 Forge 安装不能据此假设具有相同入口。
- 在[公开 app-server 协议](https://developers.openai.com/codex/app-server/)、该版本的接口定义及功能文档中，未找到向 Skydive 提交任务、取回结果或为它选择自定义 API 来源的公开方法。普通 Codex 会话、计算机使用工具和唤起界面都无法验证 Skydive 已接受任务。

因此本次未注册 Skydive 模型工具。后续支持需确认公开任务接口、授权方式与可验证的完成事件。
