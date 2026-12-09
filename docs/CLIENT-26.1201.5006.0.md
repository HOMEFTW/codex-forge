# Codex Forge 0.9.7 · 官方客户端 26.1201.5006.0

2026-12-09 复核[官方更新清单](https://persistent.oaistatic.com/codex-app-prod/windows-store-update.json)：Windows x64 构建为 `26.1201.5006.0`，内部发行版为 `26.1201.41126`。Codex Forge 0.9.7 使用 API 7，沿用已经完成核验的官方客户端适配基线。

## 适配内容

- 使用经 OpenAI 签名、OpenAI.Codex 身份、x64 架构和固定摘要核验的官方包，保留 `dec08` 适配器及历史适配器。
- 更新原生工作区、设置页、搜索、简体中文、浏览器、电脑操作、预测、模型来源、网页审批和标题服务入口，继续验证主程序及前端两个 ASAR 归档的完整性。
- 网页审批依据原生 `availableDecisions` 和 `_meta.persist` 显示并处理会话或始终允许选项；网页 API 通过 `remoteChat.usageSnapshot` 提供最近收到的原生 tokenUsage 通知。
- 新标题模块将 MCP 禁用配置移动到 `getThreadDefaults`。适配保留原生推理、模型目录和只读工具规则，使用扁平配置字段关闭指定 MCP 服务器。
- 原始桌面 `SfJD` 首条消息回调与网页入口调用同一客户端元数据生成路径。验证一次生成、原生写入、`thread/read` / `thread/list` 读回、既有标题通知以及手动改名竞争。
- 网页会话补齐 MCP 身份绑定及旧空闲会话重新加载。新增显式选择的结构化报告、PNG/JPEG 输出，见[工具结果契约](MCP-TOOL-RESULTS.md)。
- Forge 0.9.7 忽略失效的桌面默认工作目录；网页遇到缺失的显式路径时提示用户修改目录，并保留草稿。新审批请求会将审批卡片底部滚入当前视口。

## 验证范围

- 前端补丁摘要与语法检查、设置出口 hook 顺序和插件链接、原生订阅类生命周期测试沿用已核验的 `dec08` 适配记录。
- `node --test --test-concurrency=1 --test-reporter=tap tests/*.test.cjs`：789 通过、0 失败、10 项按环境跳过。受影响的 API6 与 0.9.7 元数据专项为 25/25 通过。
- 真实原生引擎、实际插件 worker/MCP 进程和 localhost Responses 替身验证报告、图片、网页/桌面身份及旧会话恢复；真实标题生成函数、桌面首条消息回调、条件标题写入器与本机引擎验证标题链路。外部登录和付费模型未用于这些测试。
- 网页构建与 101 项网页回归通过，3 项真实 CLI/原生 app-server 集成依赖按环境跳过；Playwright 在 1280 px 桌面和 390 px 手机视口、长聊天历史中验证审批卡片滚动和失效目录提示。
- `runtime/information-detector.cjs` 无法由标准构建命令覆盖；独立生成物与仓库文件逐字节一致，跳过此重复生成步骤后 UI 载荷构建成功。启动器编译成功；受限宿主不支持嵌套 WinForms 启动检查。
- `node scripts/build-installer.mjs` 生成 MSI 和 Portable ZIP。MSI 的 328 项导出文件及 Portable ZIP 的 329 个文件分别逐项与暂存源 SHA-256 一致；Forge 载荷 324 个文件，官方客户端文件数为 0。

适配候选位置和早期适配证据记录在工作区 `output/native-1201/`；0.9.7 打包审计与完整测试日志记录在 `output/release-097/`。
