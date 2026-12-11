# API 7：网页插件与预测

## 0.9.1 多 API 来源模型

`remoteChat.request` 的 `model/list` 继续返回原生分页、模型标识及思考/速度能力。额外来源条目追加可选 `modelSource: {id, name, model}`：`id` 是来源 ID，`name` 为完整来源名，`model` 为仅用于展示的原模型 ID；默认来源不带该字段。同名来源应按 ID 区分，名称可以包含“ · ”。

选择模型时，`thread/start`、`turn/start` 和 `collaborationMode.settings.model` 必须原样传条目的 `model`（`forge-source/<来源ID>/<base64url模型ID>`），不要发送 `modelSource.model`。来源地址、Key、密文及凭据状态不返回网页；新增/管理 Key 仍在桌面进行。已删除或停用来源的陈旧条目不自动切换其他 Key。缺少可选字段的旧宿主继续使用原目录，不增加方法、权限或 API 版本。

```json
{"id":"forge-source/aaaaaaaaaaaaaaaaaaaaaaaa/Z3B0LTYuMi1zb2w","model":"forge-source/aaaaaaaaaaaaaaaaaaaaaaaa/Z3B0LTYuMi1zb2w","displayName":"工作 · Key · gpt-6.2-sol","modelSource":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","name":"工作 · Key","model":"gpt-6.2-sol"}}
```

Forge 0.9.0 / API 7 将现有插件面板提供给已配对的网页。API 1–6 原有调用、存储与兼容规则保留；声明 API 7 或更高且宿主支持的插件可登记网页面板。网页入口通过已审阅、已启用的内置 `forge.web-chat` global Node backend 代理。普通插件的权限仍由自身清单决定。

## 插件注册

在 API 7 插件清单中添加 `web.register` 权限及 `web-plugins` v1 能力。`contributes.web` 引用同一插件已有的面板、backend.methods 和 contributes.events；未登记的资源/方法/事件不可调用。

```json
{
  "apiVersion": 7,
  "permissions": ["panels", "backend.node", "events", "web.register"],
  "capabilities": [{"name":"panels","version":1},{"name":"backend","version":1},{"name":"events","version":1},{"name":"web-plugins","version":1}],
  "backend": {"entry":"backend.cjs","scope":"global","methods":["query"]},
  "contributes": {
    "panels": [{"id":"main","title":"My plugin","entry":"panel.html"}],
    "events": [{"name":"plugin.example.notes.changed"}],
    "web": {"panels":["main"],"methods":["query"],"events":["plugin.example.notes.changed"]}
  }
}
```

这是清单片段，ID/名称/版本/compatibility 等仍需按 schema 提供。独立插件增加权限或改变内容后，沿用桌面的重新审阅流程。网页不会替用户启用或授权插件。

完整示例位于 [examples/web-panel](../examples/web-panel/plugin.json)，演示同一 HTML/SDK 在桌面与网页运行、自身存储、注册后端方法及事件。

默认 iframe API 为 metadata/context/capabilities、settings.get/snapshot/set、storage.get/set/delete、canvas/todos/skills/memory/statistics/collaboration.request、nexus.request、backend.call、events.emit。每项继续检查目标插件自身权限与能力，写设置另需 settings.write。`backend.call` 仅允许 web.methods；`nexus.request` 保留既有 vault 及读写范围。其他桌面 SDK 操作返回 DESKTOP_ONLY。网页没有通用 IPC、shell、credentials、任意模型采样或本机路径读取接口。

后端通过 `forge.request('web.publish',{name,value})` 发布已登记事件。iframe 通过原有 `CodexForge.events.emit` 发布同名事件。事件只到同一插件面板；带聊天上下文的事件只到同一聊天。停用、重新审阅、连接重置或关闭会撤销旧句柄。

## 桥接口

`forge.request('remoteChat.plugins', args)` 仅供内置网页连接器调用。所有操作带 `clientId`；relay 为浏览器分配不可伪造身份，connector 覆盖浏览器提交的身份。SDK 类型见 [api7.d.ts](../sdk/api7.d.ts)。

| action | 附加参数 | 返回 |
|---|---|---|
| list | 无 | `{version:1,plugins:[{id,name,version,enabled,reviewed,sidebar,reasons,panels,methods}]}` |
| open | pluginId,panelId,threadId（string 或 null） | `{handle,pluginId,panelId,threadId,bridge,context,resource,methods,limitations}` |
| resource | handle,offset（默认0） | `{name,mime,size,sha256,offset,nextOffset,data}` |
| call | handle,method,args（对象），`requestId`（支持取消的 SDK 面板可选） | 原方法结果 |
| close | 可选 handle | `{closed:true}`；省略 handle 释放此浏览器全部面板 |
| room.open | 无；只打开已审阅并启用的内置多智能体聊天室 | 附带 `nativeRoom:true` 的面板句柄、校验资源和房间方法白名单 |
| room.call | handle,method,args（对象），可选 requestId | 房间后端方法的结果，或 `rpc.cancel` 的取消结果 |
| approval.read | handle,roomId,approvalId（仅 `roomApprovals === 1` 的句柄） | 当前原生请求详情和一次性 `ticket` |
| approval.respond | handle,roomId,approvalId,ticket,decision（`accept` 或 `decline`）,userConfirmed（`true`） | `{accepted:boolean}` |

`panels` 的条目为 `{id,title,bridge:'fastCanvas'|'sdk',limitations:string[]}`。`sidebar` 表示原插件是否登记侧栏入口，开发者工具和网页聊天为 false；仍可从统一插件列表打开。

`open.context` 与 SDK 的 `capabilities.get` 区分插件 `apiVersion` 和宿主 `hostApiVersion`；网页传输协议版本独立于两者。更新后的 SDK 面板 `open` 返回 `events` 事件白名单和 `cancellable: true`。浏览器可为 `call` 设置面板内唯一的正整数 `requestId`，然后以 `method: 'rpc.cancel'`、`args: {requestId}` 取消同浏览器同面板的在途调用。旧宿主未声明支持时不发送此增量字段。后端收到的可信调用上下文含 `source: 'web'`，不能由面板参数替换。

`resource` 为 `{name:'index.html',mime:'text/html',size,sha256}`。固定每块最多 262144 字节，data 为 base64。网页累计到 nextOffset===size，核验完整 SHA-256 后才挂载。单个完整 HTML 最多 8 MiB。宿主只生成对应已声明面板的 HTML；内置页面内联安装包中的 app.js/app.css，普通面板内联既有 SDK，插件作者须将自身脚本/样式打包到 panel.html，与桌面当前资源规则一致。没有外部路径参数。

`context={threadId,generation:0,apiVersion:7,hostApiVersion:7}`；没有读取聊天权限时 threadId 为 null。open 绑定聊天且从原生 thread/read 获取可信 cwd。网页切换聊天时关闭旧句柄再打开；任意请求不能覆盖此绑定。每次资源和业务调用均重查目标启用/权限/指纹、网页声明以及连接器 worker 生命周期。

`bootstrap.webPlugins={version:1,state:'ready'|'unavailable'}`。通过既有 remoteChat.events 接收：

```js
{method:'webPlugins/changed',params:{version:1}} // 重新 list
{method:'webPlugins/event',params:{clientId,handle,event:{type:'refresh'}}} // fastCanvas
{method:'webPlugins/event',params:{clientId,handle,event:{name:'plugin.example.notes.changed',value:{},metadata:{sourcePluginId:'example.notes',threadId:'A'}}}} // SDK
{method:'webPlugins/invalidated',params:{clientId,handle,reason:'插件内容已变化'}}
```

connector 对 event/invalidated 按 clientId 定向，frame 父页同时核对窗口来源和句柄。fastCanvas 使用 `{fastCanvasEvent:event}`，SDK 使用 `{forgePluginEvent:event}`。close/mode 可在网页本地处理。iframe 置于独立 HTTP 文档：opaque sandbox `allow-scripts allow-forms allow-modals`，不含 allow-same-origin；CSP 禁止 connect/frame/object/base/form-action，资源仅内联脚本/样式与 data 图片。表单事件 preventDefault 后经桥执行，原生 confirm 已在隔离 Chromium 验证可用。

SDK `panels.close({id})` 由网页父页仅在 id 与当前 panelId 一致时处理，回复后关闭当前 frame 并释放宿主句柄。静态网页 frame 暂未建立与目标权限绑定的 Worker 策略；不开放 blob Worker，星枢 DataviewJS 在网页显示桌面运行提示，普通笔记与图谱照常使用。

`roomApprovals: 1` 仅由 API 8 宿主为已审阅的内置多智能体聊天室主面板返回。iframe 只可请求网页父页面打开审阅界面，决定由父页面的用户操作提交，两项 action 都不经过 iframe SDK。宿主核对浏览器、句柄、房间、原生待审批请求和已展示的内容；详情变化、对应任务停止或面板关闭后旧确认失效。命令与文件操作只允许单次许可，权限申请只限当前回合并保留逐次审查。外部智能体授权、审批以及插件审阅仍由桌面处理。

网页主导航使用 `room.open` 在会话区复用聊天室的同一份插件页面，仍通过 `resource` 校验并在 iframe 中隔离。此句柄不绑定普通聊天；`room.call` 仅接受 `rooms`、`catalog`、`configure`、`read`、`events`、`post`、`control`、`addGoal` 和取消操作，不接受通用 `call`。旧的 `open` 和 `call` 路径保留兼容。

浏览器锁定、断线、退出、切换及设备 WSS 断线时关闭对应句柄，在途后端调用收到 abort。close 幂等。资源/面板不写入浏览器持久缓存；账号口令、设备令牌和配对配置不进入面板描述或状态。

## 内置页面能力

| 插件 | 网页界面和调用 | 本机处理项 |
|---|---|---|
| 无限画布 | 原 ReactFlow 页面；list/read/create/apply/delete/restore/asset、面板自身 selection | 本机附件选择、文件夹打开 |
| 待办 | 原看板；todo_read/todo_apply，绑定聊天或 personal | 无新增桌面依赖 |
| 记忆 | 原目录/搜索/编辑/新建/重命名/删除；memory 公共 API | 保留原路径和修订约束 |
| 信息统计 | 原统计/指纹页面；statistics 公共 API | 实际采样沿用本机账户与设置 |
| 智能体协作 | 原任务页；脱敏 bootstrap、thread/list/read/run/cancel/wait/resume_delegation；保留已授权任务限制 | CLI 检测、配置、首次协作授权与连接器授权 |
| Fast 与模型配置 | 原设置页面；同插件 settings/saveSettings/fastModels | 需要重启的设置沿用原规则 |
| 浏览器与电脑操作 | 原设置页面 | 浏览器/CU 在本机执行，系统授权仍在本机 |
| 提示词预测 | 原设置页面；下述网页草稿预测 | 原生预测优先、账户与额度规则保留 |
| 开发者工具 | 宿主/插件状态摘要 | DOM 检查、eval；不登记左侧图标 |
| 网页聊天 | 脱敏连接状态 | 配对/令牌配置；不登记左侧图标 |

fastCanvas 通用方法 bootstrap/forge/list/mode/close；forge 只允许本插件 snapshot/settings/saveSettings/fastModels。打开其他插件管理页、安装插件、修改授权或调用桌面专用方法均由宿主拒绝。页面会显示具体桌面处理原因。

## 单次主屏幕截图

仅 API7 的内置 `forge.web-chat` global 后端可声明 `desktop.capture` 权限及 `desktop-screenshot` v1 能力。用户在桌面重新审阅启用后，网页连接器可使用 `forge.request('remoteChat.screenshot',{userConfirmed:true})`。普通插件、renderer 和其他全局后端均无此入口。

每次用户点击“获取截屏”只调用一次；参数仅接受 `userConfirmed:true`，没有屏幕 ID、路径、频率或自动重试选项。`bootstrap.desktopScreenshot={version:1,state:'ready'|'unavailable',reason:null|string}` 根据调用方权限、连接与本机截图服务投影状态。ready 表示接口已就绪，实际操作仍可能因系统屏幕访问权限失败，网页应呈现错误并等待用户再次点击。

返回 `{mime:'image/jpeg',data:base64,width,height,capturedAt:ISO字符串,displayName}`。宿主通过 Electron desktopCapturer 单次获取屏幕缩略图并按主显示器 display_id 匹配，最长边 1920、JPEG 原始字节不超过 512KiB。JPEG 不落盘、不加入事件队列或历史；网页可以临时预览、放大，由用户选择下载。并发请求直接拒绝；取消、停用、更换 worker 或连接变化后丢弃迟到结果。关闭预览、锁定或断线时网页回收内存中的图片，禁止自动采样。

## 子代理列表

0.9.0 在既有 `remoteChat.request` 的 `thread/list` 参数中开放官方 `ancestorThreadId` 和 `parentThreadId`。前者查询所有层级的派生后代（不含祖先自身），后者仅查询直接子代理；两者非 null 时互斥。继续使用原生 cursor 分页，limit 为 1–100；不增加方法或权限。

```js
await forge.request('remoteChat.request', {
  method: 'thread/list',
  params: {ancestorThreadId: threadId, sourceKinds: ['subAgentThreadSpawn'], limit: 100, cursor: null}
});
```

## 网页草稿预测

原有 PromptPredictionHost 共享桌面与网页同回合采样；bootstrap.promptPrediction 和 remoteChat.prediction 属于 API 7，API 6 正式版没有此方法。详细协议见本文件下方；不增加 llm.call 权限或模型、提示词、provider、effort 参数。

## 本地加载

当前实现不修改原生 ASAR 注入锚点；版本、runtime、SDK/UI 和新网页 connector 必须一起构建。加载新宿主需要完整退出后重启，单独重载网页插件无法替换已载入的宿主模块。安装使用 [0.9.0 配套包](https://github.com/HOMEFTW/codex-forge/releases/tag/v0.9.0)，保留旧安装目录与用户数据以便回退；本轮验证未替换正式客户端。

## 网页提示词预测（API 7）

此桥复用内置提示词预测宿主及设置：原生 Pro 预测优先、当前聊天实际模型/提供方/服务档、固定 low 思考、无工具的隔离采样。只有已审阅、启用的内置 `forge.web-chat` 全局 Node 后端可调用 `remoteChat.prediction`；仍要求 `backend.node` 与 `remote.control`。其他全局后端和 renderer 无此入口，不增加 `llm.call` 或可选模型/提示词参数。已发布的 0.8.2 安装包尚未含此增量，客户端应检测能力字段。

`bootstrap.promptPrediction` 为：

```json
{"version":1,"state":"ready","reason":null,"maxChars":320,"timeoutMs":30000}
```

state 为 `ready`、`disabled`（插件或设置停用）、`paused`（原生预测优先/原生状态尚未确认）或 `unavailable`（连接未就绪）；设置未知时 maxChars/timeoutMs 为 null。只含所需状态，未公开预测偏好全文、账户细节、原始输出或诊断路径。旧宿主缺少此字段时不发预测请求。

```js
// clientId 必须由受信任中转为每条已认证浏览器 WS 生成。
// connector 覆盖浏览器提供的同名参数，不能让浏览器借用其他连接身份。
await forge.request('remoteChat.prediction', {action:'context',clientId,threadId:'A'});
const state = await forge.request('remoteChat.prediction', {action:'status',clientId});
// 只有收到 offer 且可见、草稿为空、无附件、未组词时 ready。
await forge.request('remoteChat.prediction', {
  action:'ready',clientId,threadId:state.threadId,
  ticket:state.ticket,generation:state.generation,expectedText:''
});
```

| action | 参数（除 action/clientId） | 返回 |
| --- | --- | --- |
| context | threadId:string 或 null | 当前快照；只注册/切换视图，不补采样历史 |
| status | 无 | 只读快照，不启动采样 |
| ready | threadId、ticket、generation、expectedText | 等待预测结束后的快照 |
| accept | 同 ready | `{clientId,threadId,sourceTurnId,ticket,generation,text,expectedText}`，只用于填可编辑草稿 |
| dismiss | threadId、ticket、generation | 清除自身建议/参与资格后的快照 |
| close | 无 | `{closed:true}`，幂等释放浏览器视图 |

参数严格按表检查；expectedText 只允许不超过 64 字的空白文本。票据由宿主在可信完成事件后发出，绑定视图、聊天、回合与 generation；不接受调用方指定 sourceTurnId、model、provider、effort 或 prompt。最多同时保留 32 个远端视图。

快照为 `{clientId,threadId,generation,phase,ticket,sourceTurnId,text,error}`，phase 为 idle/offer/pending/suggestion/accepted/error；无值的 ticket、sourceTurnId、text、error 为 null。error 仅含 code/message。`remoteChat.events` 中 `promptPrediction/update` 的 params 为该快照，`promptPrediction/status` 为上述能力状态。connector 必须按 clientId 将 update 只投递给对应浏览器；状态广播可发给所有浏览器。客户端同时检查自己当前的聊天、票据、草稿和可见性，丢弃迟到结果。

同回合桌面和网页共享一次采样：已有参与者可加入尚未完成的任务，已经得到 offer 的视图也可读取完成缓存。单个网页 dismiss/close 不停止其他参与者；最后一个参与者取消时终止后台采样。空建议、失败、超时或取消后不重复采样该回合。设置、原生策略、账户/连接或新回合变化会使旧结果失效。context/刷新/重连/历史加载本身不补发旧 offer。

Tab/手机点击才执行 accept 并填入草稿，随后仍由用户发送。输入、IME、附件、Esc、切换、隐藏或锁定时取消参与；关闭浏览器 WS 时中转发送受信任的 browser/closed，connector 调用 close。设备 WSS 断线/stop 时 close 该连接全部视图，worker 退出则宿主中止在途 ready。事件 reset 后重读 bootstrap 并重新 context；不重放旧票据或 ready。传输超时需覆盖插件最大 120 秒预测时间。

宿主增量涉及 main 初始化、API 7 方法表、后端权限路由、RemoteChat、新增 `runtime/remote-prediction.cjs` 和共享预测宿主；SDK 为 `sdk/api7.d.ts`。需要完整重启一次宿主才能加载内存中的新实现，单独重载网页插件不足。本增量不修改 ASAR 原生锚点；正式部署时须连同配套网页插件、payload 摘要及安装收据走正常更新。验证范围见 [验收记录](VALIDATION.md)，发布操作未改变本机正式安装、配对与运行状态。
