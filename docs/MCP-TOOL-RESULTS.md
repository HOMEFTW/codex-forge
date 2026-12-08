# API7：结构化工具报告与图片

## 声明方式

插件需声明 API7、`backend.node`、`tools.register` 权限，以及必需能力：

```json
"capabilities": [{"name":"mcp-tool-results","version":1}]
```

在 `contributes.tools` 和 `forge.tools.register` 的同一工具定义中都指定 `resultFormat: "mcp"`。旧插件可继续省略该字段，返回值仍按原先的 JSON 文本处理。能力声明使旧宿主在安装审阅时明确指出缺少能力。

```js
const definition = {
  name: 'example.preview.report',
  description: '返回当前会话的检查报告',
  inputSchema: {type:'object', properties:{}, additionalProperties:false},
  outputSchema: {
    type:'object', properties:{threadId:{type:'string'}, ok:{type:'boolean'}},
    required:['threadId','ok'], additionalProperties:false
  },
  resultFormat: 'mcp'
};
forge.tools.register(definition, (args, {context}) => ({
  structuredContent: {threadId:context.threadId, ok:true}
}));
```

工具的会话作用域默认是 `session`，处理器从宿主提供的 `context.threadId` 获取身份。内容版本可由后端对实际输入计算 `sourceHash`；当前后端没有可信回合 ID。

## 报告、图片和错误

- `structuredContent` 必须为对象。声明 `outputSchema` 时，它校验这份报告，并在 MCP 工具目录中公布。宿主自动附加一份 JSON 文本，兼容只消费文本的客户端。
- `content` 可包含 `{type:'text',text}` 或 `{type:'image',mimeType,data}`。图片接受 `image/png`、`image/jpeg` 的内嵌 base64，宿主验证编码、尺寸和实际解码结果。
- 图片工具可以省略 `outputSchema`，返回 `{content:[{type:'image',mimeType:'image/png',data:base64}]}`。
- 每次最多一张图片、文件最大 256 KiB、尺寸最大 1024×1024。整个 MCP 结果（含 base64 和报告文本副本）最大 400 KiB。
- 错误可返回 `{isError:true,content:[{type:'text',text:'检查失败'}]}`。
- MCP `2025-06-18` 保留原生 `structuredContent` 和目录 `outputSchema`。协商更早协议时保留报告文本和图片块。

### 已验证的原生引擎行为

Codex `26.1201.5006.0` 能在历史结果中同时保存报告和图片；同次返回两者时，发送给模型的工具结果会优先采用 `structuredContent`，图片没有进入该次模型输入。

需要模型观察图片时，请提供独立的报告工具和图片工具：报告工具返回 `structuredContent`，图片工具返回 `content.image`，省略 `structuredContent` 和 `outputSchema`。该路径已用真实原生引擎验证，下一次模型请求包含真正的 `input_image`。

## 网页消费契约

继续消费现有 `item/completed` 的 `params.item.type === "mcpToolCall"`，以及历史的 `thread/items/list`、`thread/items/read`：

```js
item.result.structuredContent  // 报告对象
item.result.content           // text/image 内容块；图片使用 data、mimeType
```

网页已有对应渲染分支。新增能力不引入新的网页事件。面板数据更新仍可用已有 `web.publish` 发版本号或 hash，面板再用声明的后端方法读取报告；图片不放入 64 KiB 的 `web.publish` 通知。

## 会话绑定

宿主为网页 `thread/start`、`thread/resume`、`thread/fork` 注入私有 MCP 令牌，并在原生返回后绑定其 thread ID/cwd。浏览器继续使用原有参数格式。

Codex `26.1201.5006.0` 的桌面会话由独立宿主进程创建，也在共享原生请求准备和响应边界完成同样绑定。桌面预热、内部 start/resume/fork 均覆盖；已有网页/渲染器令牌继续由原入口完成，不重复签发。身份文件只在本机 MCP 进程与宿主之间共享。

网页可直接打开正在运行的会话，当前回合继续执行。尚未确认绑定的旧会话空闲时，宿主会尝试解除订阅并重新加载。原生引擎可能忽略已加载会话的 resume 配置，因此宿主等 MCP 进程实际收到新令牌后才确认绑定；未确认时，下次打开空闲会话仍可重试。

## 本地验收

```powershell
node --test tests/mcp-tool-results.test.cjs tests/remote-chat-context.test.cjs
$env:FORGE_NATIVE_CODEX='D:\Code\.tools\forge-1208\client\app\resources\codex.exe'
node --test tests/api7-results-native.test.cjs tests/dec08-titles-native.test.cjs
```

所有原生专项使用独立 CODEX_HOME 和 localhost 模型替身。
