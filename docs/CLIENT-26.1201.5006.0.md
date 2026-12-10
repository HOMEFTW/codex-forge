# 官方客户端 26.1201.5006.0 适配

Forge 0.9.6 适配 Windows x64 Codex `26.1201.5006.0`，官方更新清单同时报告内部发行版 `26.1201.41126`。Forge API 保持 7。

## 官方版本与适配器

- 2026-12-09 重新查询 OpenAI Windows Store 更新清单，当前条目为 `26.1201.5006.0`，产品 ID `9PLM9XGG6VKS`，包身份 `OpenAI.Codex`。
- 适配器固定包大小 `727816422` 字节、SHA-256 `e0c287fb14ba150802b63814d632e6cd5288b362dddbd5b85c9d4317ebe22bff`，并固定主程序、EXE、`app.asar`、`webview.asar` 与补丁目标摘要。
- 本机已验证的隔离客户端可运行 `codex.exe debug models --bundled`。官方目录把 Sol 与 Astra 都列为可选模型，并声明 `low / medium / high / xhigh / max / ultra`，Ultra 对应 `multi_agent_version=v2`、`multi_agent_reasoning_effort=xhigh`。
- `dec08` 适配继续使用新版独立 `webview.asar`、原生标题服务、原生审批入口及网页会话绑定。适配器对源摘要进行校验，更新后的归档成员摘要仍保持启用。

## 验收

具体构建、原生标题和审批链路、Ultra 传递、隔离客户端完整性与测试范围见[验证记录](VALIDATION.md)。Forge 发行包只分发 Forge 文件，首次准备客户端时由本机获取并核验官方包。
