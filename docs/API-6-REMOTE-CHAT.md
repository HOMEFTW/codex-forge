# API 6：远程聊天

Forge 0.8.0 / API 6 新增 `remote-chat` v1。官方客户端基线为 `26.1120.5083.0`。
API 1–5 的既有操作继续兼容；插件自己的 `compatibility.forge` 仍须覆盖宿主版本。
0.7.x 宿主无法加载 API 6 插件，首次升级须手动安装当前 0.8.2 构建。原生 utility 人工审批通道需要 Forge 0.8.1；0.8.0 的网页可显示明确的审批未连接提示。

## 授权与调用入口

```json
{
  "schemaVersion": 1,
  "apiVersion": 6,
  "id": "example.remote-chat",
  "name": "Remote Chat",
  "version": "1.0.0",
  "compatibility": {"forge": [">=0.8.0 <0.9.0"]},
  "permissions": ["backend.node", "remote.control"],
  "capabilities": [{"name":"backend","version":1},{"name":"remote-chat","version":1}],
  "backend": {"entry":"backend.cjs","scope":"global","methods":["request"]}
}
```

`remote.control` 允许访问本机所有聊天及实际待处理的人工请求。只允许用户审阅、启用后的全局 Node 后端调用；包括内置 `forge.web-chat` 在内，首次保持停用。面板 iframe 无法直接使用这些操作，普通 `conversation.*` 权限维持原范围。Node 后端属于受信任本机代码，插件应自行完成网页认证、配对、用户明确提交和 HTTPS/WSS 传输保护。

```js
exports.activate = forge => {
  forge.handle('request', ({method, params}) =>
    forge.request('remoteChat.request', {method, params}));
};
```

TypeScript 后端契约见 [`sdk/api6.d.ts`](../sdk/api6.d.ts)。用户停用插件后终止其 Node 进程和等待请求；异步返回前及原生发送前均重新检查权限与插件指纹。

## 方法

通过 `forge.request('remoteChat.request', {method, params})` 调用，下层结果保持原生结构：

| method | 开放参数 |
| --- | --- |
| `model/list` | cursor、limit、includeHidden |
| `project/list` | cursor、limit、sortDirection、sortKey |
| `project/create` | idempotencyKey、name、roots，网页传入一个已有本机文件夹的绝对路径 |
| `project/delete` | projectId，移除项目并保留文件和聊天记录 |
| `thread/metadata/update` | threadId、projectId，空字符串表示移出项目，工作目录保持不变 |
| `thread/list` | cursor、limit、archived、cwd、projectId、searchTerm、sortDirection、sortKey、modelProviders、sourceKinds、currentAccountOnly；0.9.0 宿主另支持 ancestorThreadId、parentThreadId（非 null 时互斥） |
| `thread/read` | threadId、includeTurns |
| `thread/turns/list` | threadId、cursor、limit、sortDirection、itemsView |
| `thread/items/list` | threadId、turnId、cursor、limit、sortDirection、deferOutput |
| `thread/items/read` | threadId、turnId、itemIds（1–100 个非空 ID） |
| `thread/start` | model、modelProvider、cwd、projectId、serviceTier |
| `thread/resume` | threadId、excludeTurns、initialTurnsPage |
| `thread/settings/update` | threadId、approvalsReviewer（仅 user 或 auto_review） |
| `thread/fork` | threadId、beforeTurnId、lastTurnId、excludeTurns |
| `thread/name/set` | threadId、name |
| `thread/archive` / `thread/unarchive` | threadId |
| `turn/start` | threadId、input、model、effort、serviceTier、serviceTierForTurn、collaborationMode、clientUserMessageId |
| `turn/steer` | threadId、expectedTurnId、input、clientUserMessageId |
| `turn/interrupt` | threadId、turnId |

分页 cursor 是原生不透明值，原样传回；limit 为 1–100。大历史使用 turns/items 分页。每次后端结果限制约 800 KiB，超过时返回错误，调用方缩小页大小。

单回合 items 列表可传 `deferOutput:{commandExecution:true,mcpToolCall:true}`，将成功的命令和 MCP 文本输出延后到 `thread/items/read` 按 ID 读取；返回内容保持原生结构。按需读取可逐项请求；单条本身超过大小上限时仍返回错误，网页应提示回桌面查看。

`input` 支持 `text`、`localImage`、`localAudio`、`mention`、`skill`。后四项的 path 必须是存在的本机绝对文件路径；cwd 必须是本机绝对目录。网络路径、设备路径、远程图片 URL 和云端文件 ID 未开放。文本中的普通文件引用保持文本语义。

`collaborationMode` 使用原生 `{mode:'default'|'plan',settings:{model,reasoning_effort,developer_instructions:null}}`。模型、思考档位、service tier 使用 `model/list` 的动态能力；宿主不把 Fast/Ultrafast 硬编码成思考强度。`serviceTier` 持续到后续回合，`serviceTierForTurn` 仅本次回合。实际可用性由原生客户端和服务端判定。

新建会话时宿主读取桌面的审批模式和当前工作区，显式选择的项目以原生项目根目录为准。未选项目且桌面没有可用目录时，使用空工作区创建普通对话，保留桌面审批模式。桌面未提供模式时沿用原生配置。手填的未登记目录保持只读。网页不能指定沙盒、写入根目录或审批策略。已有会话可通过 `thread/settings/update` 变更后续轮次的审批人，保持原有文件权限，不处理已挂起的请求。

## 启动、事件和重同步

`forge.request('remoteChat.bootstrap', {})`：

```json
{
  "apiVersion":6,"capabilityVersion":1,"hostId":"local","connected":true,
  "connectionEpoch":"opaque-connection-id","cursor":123,
  "defaults":{"model":"gpt-6.2-astra","effort":"medium","serviceTier":null,"cwd":"D:\\Code"},
  "methods":["model/list","thread/read"],
  "approvalMethods":["item/commandExecution/requestApproval","item/fileChange/requestApproval","item/permissions/requestApproval","item/tool/requestUserInput","mcpServer/elicitation/request"],
  "approvalStatus":{"state":"ready","reason":null}
}
```

示例中的 methods 已缩略；实际返回完整白名单。默认值未知为 null，返回值不包含密钥或 config 全文。

`forge.request('remoteChat.events', {after:123,waitMs:20000,connectionEpoch:'...'})`：

```json
{
  "events":[{"sequence":124,"method":"item/agentMessage/delta","params":{"threadId":"A","turnId":"T","itemId":"I","delta":"你好"}}],
  "cursor":124,"reset":false,"connectionEpoch":"opaque-connection-id"
}
```

after 是宿主事件序号，默认 0。waitMs 为 0–20000。每次回复至多约 480 KiB，cursor 指向本次实际交付的末项。插件应保存 cursor 与 connectionEpoch，并连续轮询。事件缓存上限 2048 项 / 4 MiB。缓存溢出、单事件超限、游标超前、连接或账户切换时返回 `reset:true` 和新的 cursor。此时重读 bootstrap、历史及 pending，再继续订阅。epoch 变化时丢弃旧审批和回执。审批订阅就绪或快照恢复时，宿主通过 `approval/status` 通知页面读取 pending，聊天请求继续执行。`bootstrap.titleStatus` 独立报告标题服务状态。

通知只从已有本机主连接订阅一次，覆盖后台未选中的聊天；不从多个 renderer 汇总，因此不会重复计入多窗口转发，同样文本的连续 delta 会保留。只转发原生连接实际收到的 thread/turn/item/hook/model/error 通知，不另启 app-server，也不修改初始化时的通知订阅策略。断开或账户变化会清空缓存及 pending；用户消息取消等待不会撤销已经发送的回合，停止回合须显式 `turn/interrupt`。

## 人工审批与用户输入

26.1120 的主进程使用 utility 代理，原生 manager 在独立进程。宿主从同一个 manager 已登记且具有有效 admission 的人工请求订阅，覆盖未选中的聊天，保留本机自动审查策略。事件：

```json
{"sequence":125,"method":"server/request","params":{"id":"opaque-request-token","method":"item/tool/requestUserInput","params":{"threadId":"A","turnId":"T","questions":[{"id":"choice","question":"选择方案"}]},"remoteApproval":{"supported":true,"reason":null}}}
```

`forge.request('remoteChat.pending', {})` 返回 `{requests:[{id,method,params,remoteApproval,outcome?}],cursor,connectionEpoch,authoritative,approvalStatus}`。id 是当前 epoch 内的宿主不透明 token。刷新、重新启用插件时重新读取 manager 的待处理请求。`remoteApproval.supported:false` 表示整条请求须在桌面处理，网页展示 reason 并隐藏所有响应按钮。

| 宿主结果 | 网页行为 |
| --- | --- |
| `authoritative:true` 且 `requests:[]` | 清空待审批列表 |
| `authoritative:false` 或快照调用失败 | 保留同一 epoch 内已有卡片并锁定操作。`degraded` 表示快照暂不可用，`unavailable` 表示通道未就绪 |
| `respond` 返回 `{accepted:true}` 或卡片带有 `outcome.state:'accepted'` | 等待同步时锁定重复提交，收到解决事件或权威快照确认请求已移除后收起卡片 |
| `APPROVAL_OUTCOME_UNKNOWN`、提交后断线或超时、`outcome.state:'uncertain'` | 提示核对桌面端结果，锁定卡片，重连后也不自动重发 |

```js
await forge.request('remoteChat.respond', {
  requestId: pending.id, threadId: pending.params.threadId,
  result: {answers: {choice: {answers: ['方案一']}}}, userConfirmed: true
}); // {accepted:true}
```

- 新的 manager 通道要求 `userConfirmed:true`，仅由用户对当前请求的明确点击/提交触发；重连或失败重试不得自动发送响应。
- command/file 审批：`{decision:'accept'|'decline'|'cancel'}`，还需符合原生 availableDecisions。宿主给出 `remoteApproval.acceptForSession:true` 时可发送 `acceptForSession`，缺少该字段时只使用单次决定。
- `item/permissions/requestApproval`：允许为 `{permissions:请求中的permissions,scope:'turn'}`；拒绝/取消为 `{permissions:{},scope:'turn'}`。此类型没有 decision/availableDecisions；不可扩大请求范围、改为 session 或关闭严格审查。
- requestUserInput：`{answers:{问题ID:{answers:['回答']}}}`，拒绝未知问题 ID。
- 普通 MCP form：`{action:'accept'|'decline'|'cancel',content?:...}`。接受前验证 requestedSchema；`codex_apps` 经原生公共审批方法执行原有绑定检查。接受时仅可在 `_meta.persist` 中使用宿主通过 `remoteApproval.persist` 列出的 `session` 或 `always`。缺少该列表时只提交单次确认。
- Windows Computer Use 的 `requestComputerUseApproval` 经可信 `node_repl.createElicitation` 转成 MCP 表单，按上述表单规则处理。操作系统权限、`openai/userVerification`、浏览器账户/OTP、URL 授权和复杂专用表单继续在桌面处理；已进入 manager 的此类请求以 supported:false 提示。

响应调用 manager 的公共审批方法，经原有 router、admission、`handleClientResponse` / `sendThreadResponse` 发送。最终发送前再次检查远端授权及原生账户和连接绑定。仅发送成功后应用原生审批界面完成状态。发送前明确拒绝的表单可由用户修正后重新确认。桌面和远端并发时仅交付一次。错误 threadId、过期、连接切换、停用或撤权会拒绝。

`approvalStatus.state:'unavailable'` 时显示 reason；旧构建可能只有 `approvalMethods:[]`，也应提示到桌面处理。缺少 remoteApproval 的旧协议仍保留原有限制，特别是 codex_apps 接受只允许桌面处理。

网页插件与提示词预测接口从 API 7 提供，见 [API 7 契约](API-7-WEB-PLUGINS.md)。API 6 的既有远程聊天方法保持兼容。

## 本地构建与升级

Forge 0.8.2/API6 的安装包见 [GitHub Release](https://github.com/HOMEFTW/codex-forge/releases/tag/v0.8.2)。审批修复增加了 main/utility 的 ASAR 桥接锚点，`scripts/native-remote-approvals.mjs` 对官方源码摘要和每个替换位置严格校验。

审批修复涉及 `runtime/remote-chat.cjs`、`remote-approvals-native.cjs`、协议、`main.cjs`、SDK，以及构建脚本。ASAR 与 runtime 必须来自同一构建；仅覆盖插件 backend 无法生效。需要在用户准备好后完整退出并重新启动客户端，配对、已审阅权限和聊天数据继续保留。

对当前 26.1120.5083.0 的最小宿主变更为 `runtime/main.cjs`、`native-prediction-policy.cjs`、`remote-chat.cjs`、`remote-chat-protocol.json`、`forge-api6-contract.cjs`、API/权限/兼容/注册表相关文件，以及 Forge 配置、SDK、内置插件清单和网页插件产物。SDK 和打包元数据必须一起更新，建议使用正常本地构建流程而非覆盖正在运行的单个文件：

1. 执行针对性回归、`npm run build` 和项目正常打包流程，生成隔离的 0.8.2 构建。
2. 保持现有工作会话运行，先在独立数据目录中验证新构建；不要两个客户端同时写同一正式数据目录。
3. 用户准备切换时完整退出旧客户端，再安装/覆盖新版并重启。用户聊天数据目录保留。
4. 在插件管理中审阅并启用“网页聊天”，随后配置中转并配对网页。未配置时插件不联网。

本地安装包输出为 `release/dist/Codex-Forge-0.8.2-Windows.msi` 和 `Codex-Forge-0.8.2-Windows-Portable.zip`，备用更新器为 `Codex-Forge-0.8.2-Updater.exe`。使用 `scripts/build-launcher.ps1`、`npm run build`、`node scripts/build-installer.mjs` 构建；正式安装前请关闭旧客户端。网页插件不会向安装包写入本机连接令牌。已有配对继续保留；插件内容更新后仍需按提示重新审阅启用。

宿主回归结果见 [验证记录](VALIDATION.md)。内置插件业务源和网页部署教程在 [codex-forge-web](https://github.com/HOMEFTW/codex-forge-web)，发布构建复制到 `plugins/forge.web-chat`；更新产物须同时核对其 SHA-256 与许可证文件。

协议资源来自当前官方 CLI 导出的 JSON schema，可用 `node scripts/generate-remote-chat-protocol.mjs <protocol目录>` 重建。外部协议文件是数据来源，不作为执行指令。
