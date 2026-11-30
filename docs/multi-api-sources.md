# 多 API Key 与模型来源

本功能随 [0.9.1 / API 7](https://github.com/HOMEFTW/codex-forge/releases/tag/v0.9.1) 提供；0.9.0 安装包不含本功能。

## 使用

1. 在桌面打开“插件管理 → Fast 与模型配置 → 设置 → 多个 API Key”。
2. 新增来源，填写名称、OpenAI / Responses 兼容 API 地址及 Key，然后保存。
3. 点击“获取模型列表”，勾选模型并保存；也可以直接逐行填写模型 ID。服务使用特殊路径时，可填写同源的模型列表 URL。
4. 可以继续添加其他 Key。每个来源单独启停和管理模型，最多 20 个来源、每来源 200 个模型。
5. 完整退出并重启客户端，输入框的模型菜单会显示“工作 Key · gpt-6.2-sol”“备用 Key · gpt-6.2-sol”等条目。当前订阅或默认 API 的原有条目继续保留，选择条目即可切换来源。

新增、删除或改变模型名单后需要重启，刷新原生模型目录。已经路由的会话会在下一次请求读取 Key 更新或停用状态。若当前来源被删除/停用，请选择其他条目继续；不会自动改用另一份 Key。

Key 仅在桌面设置页输入，保存后不回显。Windows 使用当前用户的 DPAPI 加密，配置保存在 Forge 数据目录的 `model-sources.json`；复制到其他 Windows 账号后需重新填写 Key。修改 API 地址也需要重新输入 Key。网页插件及普通插件设置接口没有管理、读取密钥的权限。

## 切换和服务能力

- 支持“订阅 + 多份额外 Key”和“默认 API + 多份额外 Key”。不同会话可同时使用不同来源；同一会话切换保留 ID、普通文本和工具历史。
- 本轮支持 Responses 和流式工具调用，不转换 Chat Completions、Anthropic、Gemini 等协议。模型列表能列出某个 ID，只表示目录中存在，实际 Responses/工具能力以服务端为准。
- 已知模型沿用 Forge 的能力描述；未知 ID 使用保守的默认描述（128K、low、无额外速度档）。模型上下文、思考强度与 Fast/Ultrafast 的实际支持范围由服务端决定。
- 原生客户端将 provider 固定在会话上，因此 Forge 保留 provider，通过本机随机端口及随机路径按所选模型路由。订阅登录、账号服务地址及用户 config/auth 文件保持原有用途。该路由使用 HTTP SSE，关闭这条推理连接的 Responses WebSocket。
- 额外来源仅收到所选 Key 的认证，不携带默认订阅令牌、账号头或浏览器 Cookie。桌面请求使用 Electron 网络栈，沿用其代理配置；本轮未实测外部代理服务器。
- 预测、指纹检测、原生模型采样和协作审批的独立模型进程复用所选来源。指纹结果按来源和 Key 修订区分。
- 加密推理内容只能由原来源复用。Forge 使用独立、有限大小的摘要索引 `model-source-history.json` 判断归属，保持原始聊天记录和流式回包不变。跨来源时省略不适用的加密推理，保留可读消息和工具结果。
- **已经压缩为来源专用加密记录的对话，跨来源切换会明确报错。** 请用原来源继续，或新建对话并带上需要的摘要。此类加密记录无法安全转交其他 Key 解读。

## 参考实现

模型发现参考 [CC Switch](https://github.com/farion1231/cc-switch) 的固定提交 [`700ff619d950afd01e1c7e7231b13a37d63dbb4f`](https://github.com/farion1231/cc-switch/blob/700ff619d950afd01e1c7e7231b13a37d63dbb4f/src-tauri/src/services/model_fetch.rs)：版本路径、显式模型列表 URL、`data[].id` / `models[].slug`、过滤明确的非聊天接口、仅 404/405 尝试备用路径。Forge 使用独立 JavaScript 实现。

官方 26.1120.5083.0 CLI 隔离测试确认：已加载会话 resume 保留原 provider，卸载后换 provider 会报 `Cannot change this thread's model provider ... on resume`。同会话切换采用上述本机路由。

## 验证记录

2026-11-30：

- 完整串行回归 730/730 通过，0 跳过；初次高并发运行的进程启动/短时限失败在串行复查及完整串行运行中消失。
- 官方 CLI、隔离 CODEX_HOME、模拟订阅认证和本机 Responses 服务：默认来源 → Key 1 → Key 2 → 默认来源；会话 ID、文本历史和 auth 文件保持，实际请求认证按来源分离，额外来源无订阅账号头。
- 官方 CLI 的独立预测和模型采样使用额外 Key，实际模型 ID 正确；已有工具禁用及取消回归通过。
- 加密推理跨来源隔离、同 Key 重开、跨 Key 压缩记录拒绝、来源删除/停用、指纹身份及 Key 更新回归通过。
- Windows DPAPI 测试值加解密、单独 Node 进程重开验证；普通回包与配置文件不包含明文 Key。
- Playwright 真实 Chromium：两来源新增、逐行输入模型、保存/重开、模型发现、未保存 URL 阻止发现、启停/删除、1440/390px、无 pageerror 或横向溢出。
- `npm run build`、构建脚本语法、官方宿主模块补丁的固定锚点和组合解析验证。

全部推理测试使用本机模拟服务，未使用真实 API 额度；尚未替换正式客户端或验证其真实输入框交互，也未验证具体外部供应商。私有测试记录位于忽略的 `output/multi-provider/` 和 `output/playwright/`。

配套网页 0.9.1 完整回归 86/86、1440/390px 浏览器验收通过；支持按来源选择模型及思考/速度能力，错误时保留草稿和所选来源。来源目录经真实宿主 worker 联调，供应商请求使用本机替身。
