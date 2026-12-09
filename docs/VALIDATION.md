# Forge 验证记录

## 0.9.7 / API 7 修复与打包（2026-12-09）

- `node --test --test-concurrency=1 --test-reporter=tap tests/*.test.cjs`：**789 通过、0 失败、10 跳过**。跳过项依赖真实官方 CLI、原生桌面客户端或原生采样会话；全部逐项记录在 `output/release-097/forge-tests-serialized.tap`。两个最相关专项 `node --test tests/release-api5.test.cjs tests/api6-remote-chat.test.cjs`：**25/25 通过**。
- 新建会话的 stale 默认 cwd 回归覆盖 bootstrap 返回 null、新建请求省略失效默认路径、其他显式无效目录仍拒绝。网页将“本机路径不存在”映射为可操作提示并保留草稿。普通 Markdown PDF 链接通过模拟浏览器流程原样送入 `turn/start`。
- 网页构建成功；网页 `npm test`：**101 通过、0 失败、3 跳过**。Playwright 在 1280 px 桌面和 390 px 手机视口、超过 2,000 px 的长聊天历史中确认审批卡片底部进入可视区。
- 标准 `npm run build` 无法覆盖已生成的 `runtime/information-detector.cjs`（Windows 返回 `Access is denied`）。在 `output/release-097/` 独立重新生成后，与受跟踪文件逐字节一致；跳过重复生成步骤构建 UI 载荷成功。C# 启动器通过 `scripts/build-launcher.ps1` 编译；嵌套 WinForms 启动检查因宿主返回 `0xC0000142` 按测试既有规则跳过。
- `node scripts/build-installer.mjs` 生成 MSI `12,742,916` 字节（SHA-256 `13be377749bf75e221097f3a0e8ab35e04ac33b7404315660fdb9b57cb11ea4b`）和便携 ZIP `18,712,904` 字节（SHA-256 `0bd1ccb14da5a7ac36b3f9fe19759bd287651606594110a7f0c169170b31bb64`）。负载为 324 个 Forge 文件，官方客户端文件数为 0。WiX 导出的 MSI **328/328** 个文件与暂存源 SHA-256 一致；便携包 **329/329** 个文件与暂存源一致。
- 6 个分发包的 SHA-256 清单已生成。Codeg 技能 ZIP 的 289 个解压文件与本地封装目录一致；星枢包沿用相同 SHA-256 的上一版包；连接器 TGZ 解出的 4 个文件与当前 connector 目录逐项一致。对应 `dist/` 写入/重建操作被 Windows 拒绝覆盖，因此复用这些已核验的未变包。
- 0.9.6 MSI、便携 ZIP 和附加包已备份到 `release/archive/v0.9.6-before-0.9.7-20261209/`。本轮未安装或重启客户端，也未部署网页服务器。

## 0.9.5 审批桥接恢复修订候选（2026-12-08）

- 将审批桥接打开/订阅与首次待审批快照读取分开处理。首次快照失败不再撤销已建立的订阅；后续 `bootstrap` 再次请求快照，订阅仍可接收新的原生审批事件。
- `node --check runtime/remote-chat.cjs` 通过；信息检测器生成结果与源码逐字一致，复用已验证生成文件后 UI 载荷构建通过。`node scripts/build-installer.mjs` 生成 MSI `12,742,916` 字节、便携 ZIP `18,711,666` 字节；摘要分别为 `eb8cde77f482b5c4245b3693f5df1fd73fb84c2392e909a080984be1ed7f8d38`、`6b9ab17270003d3d22d02e2381b1748959222d43e1e4b677ad0d19b7556d49ad`。7 个分发资产的 SHA-256 清单已重算。
- 本次未运行 Node 测试或原生审批集成；下方 782 项全量、71 项影响范围与 2 项原生专项结果对应热修前代码。热修包尚未安装或在正式客户端实测，未提交、推送或发布 GitHub Release。原 0.9.5 包备份于 `release/archive/v0.9.5-before-approval-recovery-20261208/`。

## 0.9.5 / 26.1201.5006.0 本地适配与打包（2026-12-08）

- 官方更新清单确认 `26.1201.5006.0` / release `26.1201.41126`；固定包的 OpenAI 签名、OpenAI.Codex 身份、x64 架构、727,816,422 字节及 SHA-256 均通过 `check-adapter-package.ps1` 核验。新增 `dec08` 适配，Forge 升至 0.9.5 / API7。
- 最新全量串行回归：782 通过、0 失败、10 项按需集成测试跳过。随后最终受影响范围 71 项通过、0 失败、0 跳过；针对最终 runtime 的两个原生专项另行通过。日志在 `output/native-1201/{full-suite-ui-fix,affected-final,native-final}.log`；较早的 775 项结果保留在 `full-suite-final.log`。
- `api7-results-native.test.cjs` 使用候选包内 runtime、真实原生引擎、实际 worker/MCP 进程、独立 CODEX_HOME 和本机模型替身：网页/桌面身份、旧会话空闲重载、运行回合保持、报告字段、PNG/JPEG 真实模型图片输入通过。报告/图片同次混合结果会被原生引擎优先转为结构化报告，模型图片输入采用独立图片工具；见 [工具结果契约](MCP-TOOL-RESULTS.md)。
- `dec08-titles-native.test.cjs` 执行本版原始桌面 `SfJD` 首条消息回调、元数据生成函数、原生条件标题写入器，并通过本机原生引擎验证桌面/网页标题生成、仅一次、读回、既有事件及手动改名竞争。模型请求全部指向 localhost。
- 候选 `D:\Code\.tools\forge-1208\client` 的 3,007 个文件、两个 ASAR 的 15,213 个成员与 15,216 个完整性块、EXE 内嵌头部摘要全部通过。完整性检查继续启用。
- 隔离候选启动成功；完整桌面 UI 在隔离登录配置下停留在启动页，正式登录后的界面及双端图片截图未验收。工作区较长候选路径存在启动退出的对照记录，未修改的程序副本也出现该现象，交付采用已验证的专用目录；正式安装目录启动尚待验证。
- `scripts/build-launcher.ps1` 成功编译启动器与准备程序，文件版本均为 `0.9.5.0`。`npm run build` 因系统拒绝覆盖已生成的 `runtime/information-detector.cjs` 未能直接运行；独立构建副本与源代码生成结果逐字一致，复用该文件后 UI 载荷构建成功。
- `node scripts/build-installer.mjs` 生成 MSI `12,742,916` 字节、便携 ZIP `18,711,041` 字节；清单摘要分别为 `4c4b6979fd017dab3c6d3efcadcf698d7359ef14ff0b65a9abfd92f76866535e`、`077856c6d1ca31288c4da7e1fa551b4bf689767bacd7d8e85b7f4b8e22cd2c49`。Forge 载荷为 324 个文件，官方客户端文件数为 0；MSI 暂存和便携 ZIP 不含 C# 独立更新器。统一 `SHA256SUMS.txt` 覆盖 7 个分发资产。
- 本地安装包与校验清单位于 `release/dist/`；未提交、推送或发布 GitHub Release，未正式安装或重启客户端，也未执行公网部署。原先未跟踪的 `compatibility/`、`scripts/check-adapter-package.ps1` 保留。

## 0.9.4 网页人工审批订阅修复（2026-12-04，同版本修订）

- 正式 0.9.4 / Codex `26.1123.13983.0` 的 ASAR 审批入口已注入，runtime 与源码逐字一致。故障来自 `native-dec03-main.mjs` 将 `RD` 当作订阅类；该版本 `RD` 实际是请求判定函数。通过已核验官方模块的真实生成入口复现 `TypeError: lease.subscribe is not a function`，随后改用同一原生 control 的 `watchWait/subscribeAuthChanges` 使用的 `li`。未修改网页接口、审批权限或原生风险策略。
- 新增该版本 SHA 固定的 manager/router/公开审批动作/RPC 夹具，执行实际注入的 `openForgeRemoteApprovals`；沿用旧版夹具时原先跳过了这个符号绑定，因此未捕获此次适配回归。修复后定向 **57/57 通过，0 失败、0 跳过**，其中新版原生审批 **13 项**：显式人工确认、执行绑定、请求/账户身份、权限范围、最终发送撤权、回合过期、断线及桌面并发、真实 control/RPC 订阅，以及初始化从 unavailable 转 ready 并恢复已有待请求。命令：`FORGE_NATIVE_HOST_MODULE=<已核验新版 app-server-host.js> node --test --test-concurrency=2 tests/api6*.test.cjs tests/dec03-adapter.test.cjs tests/integration/api6-native-approvals.cjs`。
- 本地修复候选只更新 `app.asar`、匹配头部摘要的 `ChatGPT.exe` 及 `forge-install.json`；ASAR **691 个成员、689 个完整性块**核对通过，仅一个原生成员变化。独立副本上的只读预检、应用、回退、源文件摘要不符拒绝 **4 项**通过，临时副本已删除。记录在忽略目录 `output/approval-094/`。
- 用户明确授权后，备份并成组替换正式客户端三个文件、完整重启；安装后摘要一致，配对配置和插件权限逐字未变。2026-12-04 11:18 香港时间，通过既有生产 HTTPS/WSS 只读核验：API7、`approvalStatus.state=ready`、五种人工审批方法齐全、pending 为空。未发模型请求或审批响应，用户也确认网页审批连接正常。备份及结果保存在 `output/approval-094/backup-installed-20261204-111508-191`、`production-install-status.json`、`production-verification.json`。
- 按用户要求保持 0.9.4/API7，重新打包修订安装包；网页接口及静态资源无需更新。此安装动作验证的是精确修复文件应用，后续新 MSI 的覆盖行为按其独立包审计记录说明。

## 0.9.4 / API 7 发布核验（2026-12-04）

- 发布沿用下方逐模型上下文实现的串行全量 **766/766**，以及原生窗口与 1440px/390px 浏览器验收。本轮发布收尾只同步文档和网页插件清单，未重跑无变化的全量测试。
- 从网页仓库待提交树生成独立干净源码快照，排除工作区中另一项服务器运行端工作；构建成功，真实 Forge Registry/CSP 与 SDK 面板回归 **2/2** 通过。网页清单与宿主内置清单均为 0.9.4/API7，权限不变；后台、面板及第三方声明与既有冻结产物逐字一致。隔离依赖链接的构建路径标签通过保留链接路径的构建选项校正后核验。
- 最终 MSI、Portable ZIP、更新器与附加插件的逐文件/摘要核验另存本地 `output/release-094/`；发布不执行正式安装、重启、配对修改或公网部署。原生长输入测试使用本机替身，远端服务商的实际长输入能力仍需其服务支持。

## 0.9.4 / API 7 额外来源逐模型上下文（2026-12-04，本地候选）

- 在 Fast 与模型配置的“多个 API Key → 逐模型设置”新增上下文大小（tokens）。配置按来源 ID 和模型 ID 保存；显式值只覆盖相应 alias 的窗口与最大窗口，保留原生预留比例及思考档位。留空恢复默认，旧配置无需迁移，删除模型清理其上下文配置。默认来源的 Sol 500K 保持。
- 新增持久化、不同 Key/模型隔离、空值恢复、非法值拒绝、旧字段兼容及真实 UI 事件测试，先确认旧实现四项失败，再完成实现。定向 **26/26** 通过；最终 `node --test --test-concurrency=1 tests/*.test.cjs` **766/766 通过，0 失败、0 跳过**。修正一处审核模型测试的整份目录期望，使其保留本版本既有 Sol 默认 500K；审核模型与权限断言不变。日志为本地 `output/source-context-094/full-tests.log`。
- 官方 `26.1123.13983.0` CLI 与 localhost Responses 模拟服务验证默认 API、模拟订阅两条路径：同一会话默认→Key A→Key B→默认，配置窗口分别为 500K/200K/1M/500K，原生报告可用窗口分别为 475K/190K/950K/475K；模型、认证、聊天历史和原 auth 文件检查通过。非 GPT 模型设置 300K 后报告 285K 可用，medium/high 思考档位仍按选择发送。全部模型请求使用隔离本机替身。
- 真实 Chromium 使用当前 React 设置组件与真实 ModelSources 存储接口，验证两 Key、两个模型、保存/刷新重开、错误小数不发送、留空恢复、移除模型清理及已有思考档位保留。1440px/390px 均无横向溢出，手机编辑保存通过，pageerror 为空。记录为本地 `output/source-context-094/browser-verification.log` 与 `output/playwright/source-context-094-*.png`。
- UI 构建成功，版本保持 0.9.4/API7；本轮只更新本地源码与候选安装包。正式账号、配对、运行客户端及公网服务未改，未使用真实计费额度；具体供应商对长输入的实际接受能力仍由服务商决定。

## 0.9.4 / API 7 默认 Sol 500K（2026-12-04，本地候选）

- GPT-6.2-Sol 的 500K 窗口改为默认行为，Fast 设置页与清单移除旧开关。读取旧 `sol62Context500k` 字段时忽略其值，下次保存删除该字段，其他设置继续保留和验证；只读设置不会改写用户文件。默认来源及额外 API 来源的同名模型保持一致，较低的服务商最大窗口仍优先。
- 模型目录、Fast UI、多来源、原生路由及 API 7 网页插件定向 **46/46** 通过；注册表、旧 API 后端/服务、组合、覆盖升级及预测清单 **75/75** 通过，均无失败或跳过。两组共 **121 项**，不将此前新客户端适配的全量结果计入本轮。日志位于本地 `output/sol62-default-094/targeted-tests.log`、`registry-tests.log`。
- 使用已核验的 `26.1123.13983.0` 官方 CLI、隔离 CODEX_HOME 和 localhost 模拟服务，默认 API / 模拟订阅分别验证默认来源→Key 1→Key 2→默认来源：各回合原生报告 **475,000** 可用 tokens，对应 500,000 的配置窗口和既有 5% 预留。
- `probe-fast-context.mjs` 在同一会话验证 4 个本地模拟回合：6.2-Sol Fast→标准→旧 6-Sol Fast→6.2-Sol Fast；三个 6.2-Sol 回合均为 475,000，旧 6-Sol 保持 258,400。请求均无认证头，没有调用正式模型。记录为本地 `output/sol62-default-094/native-speed-context.json`。
- `npm run build` 成功；构建后的模型目录/注册表与源码逐字一致，Fast 清单无旧开关字段，UI 包含默认窗口说明。实际正式客户端尚未替换或重启，安装本轮候选包并完整重启后生效。

## 0.9.3 / API 7 网页自动命名（2026-11-30）

- 复用当前官方基线 `26.1120.5083.0`；宿主在网页首轮被接受后异步调用原生标题服务。定向 **29/29** 通过，覆盖一次触发、首轮失败重试、现有会话、缓存加载、网页/桌面手动改名、账户与权限变化、空结果回退，以及审批订阅就绪重同步期间保留命名任务。
- `scripts/check-remote-thread-titles.cjs` 使用现有网页 relay/connector、已安装 Codex CLI、官方 RPC 库和原生 `setThreadTitle`，在隔离配置及本机 Responses 模拟服务中验证网页新建、标题生成/保存、列表读取和改名通知。普通回复及标题各请求一次本机模型替身。会话缓存的读取由隔离测试适配层提供，正式 utility 的完整缓存实现未在运行中的生产客户端执行。
- 原生主进程/utility 补丁经固定官方模块 SHA-256 和唯一锚点校验；生成的 ASAR 完成语法及注入点检查。运行中的客户端和正式网页保持本次验证前状态；更新客户端并完整重启后生效。
- 初次高并发全量有一项既有 150ms 采样测试超时；并发 2 时既有多来源订阅测试出现一次完成事件等待超时，该测试单独复测通过。最终时序补丁后的串行全量 **748/748 通过，0 失败、0 跳过**。命令为 `node --test --test-concurrency=1 tests/*.test.cjs`，隔离后端由 `FORGE_NATIVE_CODEX` 指向已安装 CLI；记录见本地 `output/release-093/tests-release-final.log`。
- 仓库 `tests/UpdaterTests.cs` 的独立更新器夹具仍以 API 6 为成功条件，当前更新器使用 API 7，原命令因夹具期望过时失败。本次在 `output/release-093/UpdaterTests-API7.cs` 独立副本修正接受版本、插件范围和未来版本断言，**61 项** 通过。生产更新器逻辑沿用既有 API 7 行为。

## 0.9.0 / API 7 网页插件与预测（2026-11-30）

- 截图与离线市场最终集成后的 `node --test --test-concurrency=2 tests/*.test.cjs`：**716/716 通过，0 跳过**。设置 `FORGE_NATIVE_CODEX` 为已核验官方客户端，仅在隔离 CODEX_HOME 和本地模型替身中运行；正式账户、客户端、配对与公网服务未修改。日志为本地 `output/api7-preview/offline-final-all-tests.log`。
- API 7 覆盖网页登记/清单、所有内置资源、真实 manager/worker 调用、分块摘要、跨浏览器隔离、目标插件权限、未登记方法拒绝、停用/内容变化/关闭撤销、后台聊天原始通知。后续补画布聊天选择、SDK 示例与设置页 context 后，受影响的宿主/SDK/集成/预测 **37/37** 通过；这些与全量存在重叠，不相加。
- 网页会话已在隔离 Chromium 打开全部 10 个内置页面；发现并修正设置 snapshot 缺少 context 导致 Fast/预测/浏览器设置页崩溃，复测通过。独立 iframe 的 forms/modals/CSP、第三方 SDK 和完整业务往返由配套网页验证记录补充。
- 官方 `thread/list` 的 ancestorThreadId/parentThreadId 过滤已同步生成器与协议 schema。定向回归先复现未声明字段错误，修复后远程聊天套件 **16/16** 通过，包含真实 manager/worker 到连接方法的参数/cursor 转发、两种过滤互斥、null、ID 与分页边界。该检查使用隔离连接夹具，不读取生产聊天。
- 截图版 0.9.0/API7 网页 connector 四文件按交接 SHA256 集成（backend `8a7fae0a00e363d3eb32b887a4031e148dd56e06af190a7d69f973fc288bc8e5`）；清单增加 desktop.capture，保留 web.register，移除 sidebar，未增加 settings.write。前阶段真实 worker/连接器生命周期/文件传输/远程聊天/预测/API7 面板定向 **42/42** 通过，不含 SDK 类型检查；最终 SDK 类型检查包含在上述 716 项全量中。
- 截图/SDK/权限/API7 组合 **33/33** 通过，截图专项 6 项覆盖显式点击、权限、主屏匹配、JPEG 大小、并发/取消及 worker 撤销。网页会话全量 **70/70**，11 个插件页面及 360px、预测、子代理、右栏和合成 JPEG 预览/下载经 Chromium 验证；合成图片用于展示测试。
- 真实屏幕采集尚未验证：隔离 Owl 最小应用与完整客户端在截图业务脚本执行前退出（沙箱内 DLL 初始化失败，沙箱外 0x80000003），未生成截图。接口在 Electron API 不可用时返回 unavailable，实际采集错误会传回网页；这不构成 Windows 实屏采集通过的证据。
- 离线市场专项 **17/17** 通过，包括相同大小错误摘要、身份/兼容/来源/路径检查、取消与提交前撤权。真实 Codeg 0.2.0、星枢 0.4.0 ZIP 禁网安装及 API7 worker 面板/业务调用 **2/2** 通过，均包含在上述全量中。Chromium 实际点击两项安装后均显示“已安装”，registry 为 enabled=false/reviewed=false，390px 无横溢出；只有临时插件目录被写入。普通沙箱内 7-Zip 子进程初始化失败，改用可启动子进程的隔离执行环境后验收通过，归档校验未放宽。
- 星枢冻结发行件由其仓库完成 **22/22** 和真实网页/桌面 SDK+CSP 预览验收；网页 DataviewJS 显示桌面运行提示。配套网页最终追加回归 **78/78**，Guardian 只读查看、后台状态、通信方向、过程折叠及 SDK 当前面板关闭均通过隔离浏览器验证；这些属于配套仓库的证据，不与宿主测试数相加。
- 版本/适配器/SDK/schema/兼容/更新器升为 0.9.0/API7；API1–6 保留。启动器、准备程序、独立更新器在全新隔离构建目录编译，三个 EXE 文件版本均为 0.9.0.0。现有 dist 独立更新器文件写入曾被系统拒绝，改用隔离输出完成构建，未停止任何正式进程。
- 首轮高并发全量存在旧测试版本上限、SDK字面量断言和子进程超时/管道问题；更新当前宿主的测试夹具并以并发2重跑后全量通过。未放宽宿主兼容检查以迁就测试。

- 在 API 7 中增加仅限已审阅内置 `forge.web-chat` 全局 Node 后端的 `remoteChat.prediction`，沿用 `remote.control` 与提示词预测插件设置；不接受任意模型、提示词或提供方。新增 bootstrap 状态及按浏览器身份的预测事件。
- 桌面和网页通过同一个 `PromptPredictionHost` 共享每回合一次采样。单个参与界面取消后其他界面继续；全部取消则中止。网页刷新、历史加载和切换只注册视图，不补采样旧回合。原生优先、固定 low、无工具及源回合验证保持。
- 预测器/采样器/原生策略/桌面输入/RemoteChat/SDK 相关 **94/94** 通过，0 跳过；SDK 包含 API 6 TypeScript 严格检查。补桌面晚加入网页任务后，受影响的宿主和远程预测 **27/27** 通过，包含新增 12 项远程回归。
- 使用真实 `ForgeAPI5`、`ForgeBackendManager` 与 Node worker 验证：context RPC 已返回后仍可接收完成事件并预测；只允许内置网页插件；renderer、其他内置及独立全局后端被拒绝；取消、停用、worker 更换及重新启用清理旧视图。官方原生连接方法夹具负责源上下文读取，模型采样为可控本地替身；没有使用生产账号或收费模型。
- 覆盖桌面/两个浏览器共用采样、单方离开、全部离开、迟到读取、断线、空/非法建议、缓存、输入草稿和伪造票据拒绝、设置与原生优先导致失效。远端只投影精简状态，不返回原始输出、历史诊断或本地记录路径。
- 本增量无需新的 ASAR 锚点，正式加载需完整重启宿主以更换 main 中的实例。本轮实现与验证使用 0.9.0 / API 7；正式安装、配对和正在运行的客户端未改变。

## 0.8.2 / API 6 文件传输验证（2026-11-29）

- 内置网页后端加入文件传输及强制退出后的未完成文件恢复清理。API、权限及官方客户端基线不变；网页业务实现与公网部署由网页仓库维护。
- 真实 ForgeBackendManager/worker 与 loopback WebSocket 定向回归 **5/5** 通过：面板 CSP、后台调用生命周期、配对重读、仅重载目标 worker，以及 1 MiB + 7 字节文件分块上传下载逐字/摘要一致、取消、重连清理、真实强制退出后恢复清理、重载后完成文件继续可读。未调用模型。
- 正式 0.8.1 以同版后端热更新先行验证；主客户端进程保持，目标 worker 已更换，正常管理界面重新审阅原权限并启用，配对和其他插件状态未变。完整性检查覆盖 2,980 个安装文件、15,532 个 ASAR 成员和 15,535 个块。该记录不代表已安装 0.8.2 发行包。
- 升版后的版本/适配器/十个内置插件、包导入和真实网页 worker 回归 **16/16** 通过；UI 构建成功，启动器/准备程序/独立更新器编译成功，更新器 **59 项断言** 通过。本轮按影响范围验证，复用此前未变动的原生审批证据。
- 网页会话统一完成隔离浏览器与真实中转回归，并于香港时间 10:33 完成生产验收：HTTPS 登录→正式中转→新插件，700,031 个随机字节上传/下载 SHA 一致、列表读取和部分上传取消通过，本轮测试文件已精确清理，模型请求数为 0。公网 9 个静态资源摘要及 TLS/CSP 核验一致。

## 0.8.1 / API 6 发布验证（2026-11-28）

- 版本升级为 0.8.1，API 保持 6，官方客户端基线保持 `26.1120.5083.0`。本次包含下方已完成的原生人工审批修复与两个初始化时序回归；完整 680 项、审批专项 33 项和网页隔离联通 1 项的证据按实际测试范围复用。
- 升版后的版本/适配器/十个内置插件、包导入及网页插件回归 **16/16** 通过，启动器和准备程序重新编译成功，独立更新器 **59 项断言通过**。API/权限保持现有边界。
- README 下载链接、更新日志、内置更新页和 API 6 文档同步新版；更新内容保存在版本索引中。发行 MSI / Portable ZIP 与新客户端按清单核验，正式客户端安装和 CU 人工审批仍未实测。

## 0.8.0 / API 6 网页人工审批修复（2026-11-28，本地未发布）

- 修复 26.1120 主进程 utility 代理缺少 `dispatchServerRequest` 导致审批通道未连接的问题；新增同一原生 manager/router 的 RPC 桥，保留公共审批方法、执行绑定、账户及最终发送前的授权检查。覆盖 Windows Computer Use 的 MCP 表单与 `item/permissions/requestApproval`，每次响应要求用户明确确认。
- 真实官方源码按 SHA 固定，隔离执行 manager、router、admission、schema 与官方 RPC；相关 33 项回归通过，0 跳过。覆盖后台请求、逐次确认、错误会话、越权/持久授权拒绝、桌面并发、账户/连接变化、发送失败恢复，以及初始化期间 unavailable → reset → ready 与已有 pending 恢复。未启动生产账户或发送模型请求。
- 最终完整单元测试使用已核验原生 CLI、并发 4，**680/680 通过，0 失败、0 跳过**；结果保存在 `output/remote-approval-unit-tests-final.log`。网页仓库的 `tests/approval-integration.test.cjs` 通过真实 relay、插件、RemoteChat、官方 RPC 与上述 manager/router 联通回归，1/1 通过。
- UI 构建、同版 MSI / Portable ZIP 与隔离完整客户端已生成；原发布件保存在 `release/archives/v0.8.0-before-remote-approval-fix`。本轮需同时部署 ASAR 与配套 runtime，再完整重启客户端。配对文件和已审阅插件权限保持原样。
- 本轮未安装 MSI、未替换或重启正式客户端；生产 CU 人工审批尚无实际待处理请求可验收。包内容、摘要与同版本覆盖元数据的最终核验见 `output/remote-approval-fix-080/package-audit.json`。

## 0.8.0 / API 6 正式发布验证（2026-11-27）

- 设置 `FORGE_NATIVE_CODEX` 指向已核验的 `26.1120.5083.0` CLI，执行 `node --test --test-concurrency=4 --test-reporter=tap tests/*.test.cjs`：**676 项通过，0 失败、0 跳过**。记录：`output/release-080-tests.tap`。原生用例连接本地模拟模型，未发送付费模型请求。
- 启动器、准备程序、独立更新器编译成功；PowerShell 7 执行 `scripts/test-updater.ps1`：**59 项断言通过**。旧 Windows PowerShell 解析该 UTF-8 脚本失败，本次用 PowerShell 7 完成验证。
- 本次发布包含下列面板、后台生命周期和附件引用修复；源码与网页项目分别发布，主页提供通用自部署教程。旧的本地验收及热更新记录按当时状态保留。
- 公开发布前仅将插件地址示例改为 `https://chat.example.com`，权限清单逐字不变；UI 重建后内置网页聊天 **4/4** 回归通过。最终 backend SHA-256 为 `36b785712e907cb09837c8238d3d1e15de86b7aa8af7597a1af192275d25b880`，panel 为 `bfecb1db2d13d8303deaa3b017e6c41adb739cc25194b2a9910b2b59cb2b0487`；其余两文件与热更新记录相同。
- 发布包以 Forge-only MSI / Portable ZIP 分发，按 payload 清单解包逐项核对；真实隔离 Electron 与正式连接验收沿用下方已完成证据。本轮打包发布保持正在运行的客户端、配对文件及云端部署不变。

## 0.8.0 网页附件引用及正式热更新（2026-11-27，本地未发布）

- 接入网页项目冻结 backend `84e49156a6e39df8dd059bd3660d8fff76485b170528862ebd9e42a9eda078e0`，扩展逐条原生消息引用核对：visualize HTML、imageGeneration.savedPath 与 code-comment 文件；fileId 不作为本机路径。panel、manifest、许可证及权限保持逐字一致。
- `npm run build` 成功，源码与构建输出 backend 摘要一致。本轮 34 项相关用例取得通过结果：API 5 后端 15 项、API 6 远程聊天 15 项、内置网页聊天 4 项；新增隔离重载用例的夹具修正后，内置插件套件 4/4 重跑通过。覆盖真实 worker、configure/reconnect 的后台上下文、配对重读、权限及消息代理。
- 新增重载回归验证：内容指纹变化撤销旧审阅并停止旧 worker，按原清单重新审阅启用后新 worker 启动；配对文件逐字不变，陪测插件 PID 不变。测试首次发现宿主既有的不同后端注册同名方法会触发 `CONTRIBUTION_CONFLICT`，本轮未修改该独立问题，陪测使用唯一方法名。
- 用户授权后只热更新已安装网页聊天 backend，同时更新安装 payload 中的同一文件及对应摘要/收据；旧文件已备份。通过真实插件管理界面执行重新加载、启用。主进程保持 PID 31532，目标 worker 从 15596 更换为 32596；其他插件启用/审阅状态与配对配置保持不变，未退出或重启客户端。
- 273 个 payload 文件摘要通过；完整安装校验通过 2,979 个文件、15,532 个 ASAR 成员和 15,535 个完整性块。记录和恢复文件：`output/installed-web-attachments-20261127/result.json`、同目录 `integrity.json` 与四份原文件备份。源码验证与生产更新均保持 Forge 0.8.0 / API 6。
- 公网连接验收由网页项目统一执行，本会话未重复请求公网或模型。本轮未生成整包、提交、推送或发布；此前 MSI/便携 ZIP 尚未包含此附件扩展。

## 0.8.0 网页聊天面板修订（2026-11-27，本地未发布）

- 在独立用户目录运行与安装版相同的 Electron/ASAR，复现保存无响应：Chromium 报 `Blocked form submission ... 'allow-forms' permission is not set`，合法输入也未落盘。面板改为普通按钮直接保存，保留字段校验和输入框 Enter 操作；宿主 iframe 仍仅 `allow-scripts`，CSP 不变。
- 修复启动后外部写入配对配置时，重连仍沿用旧配置的问题；损坏文件会明确报错并清除内存中的旧配置。另以真实 `ForgeBackendManager`/worker 和 loopback WebSocket 复现 `STALE_CONTEXT`：保存调用返回后，后台事件仍继承已结束的调用身份。连接入口现绑定激活时的生命周期，宿主过期上下文检查保持严格。
- 内置 HTML 面板恢复清单声明的左侧入口；旧 `builtinPage` 保留现有原生按钮，避免重复注册。图标、折叠布局、重新挂载及停用移除均覆盖回归。
- **29 项针对性测试通过，0 失败、0 跳过**，含真实 worker 配置重读、configure/reconnect 后持续接收事件及网页请求、API 6 权限/审批/原生适配、旧 API 预加载及菜单隔离。记录：`output/api6-panel-targeted-tests.txt`。网页项目独立报告完整 13 项通过，包含原生链路及新增面板/异步上下文回归。
- 真实隔离客户端验证点击保存、回车保存、断开清除、外部落盘后重连，以及左栏入口复用面板；脚本和消息桥正常，未发生 CSP 表单拦截。测试仅用隔离配置、localhost 和模拟模型；没有使用正式配对令牌或付费模型。
- 保持 **Forge 0.8.0 / API 6 / Codex 26.1120.5083.0**。原本地安装包保存在 `release/archives/v0.8.0-before-panel-fix`；修订包仅本地构建，未提交、推送或发布，未替换或重启正式客户端。插件文件更新后需重新审阅启用，随后点“重新连接”读取已有配对配置。

## 0.8.0 / API 6 远程聊天（2026-11-27，本地未发布）

- 官方客户端基线保持 `26.1120.5083.0`。宿主复用现有连接与注入点；原生方法夹具的来源摘要已与本地官方模块核对。覆盖真实 Node worker → API 6 → 原生连接方法、后台未选中聊天的事件、分页/延后输出、权限撤销、取消、连接更换和审批竞争。
- `node --test --test-concurrency=4 tests/*.test.cjs`：**673 项，672 通过、0 失败、1 跳过**。跳过项为需要环境开关的原有 MCP 连接器真实模型测试。首轮默认并发出现采样超时与启动器子进程退出，两项独立复测通过；最终全量以并发 4 通过。记录：`output/api6-final-tests.txt`、`output/api6-targeted-recheck.txt`。
- C# 更新器 **59 项断言通过**，含 API 6 目标清单及 API 1–6 插件兼容。回归发现并修复更新器遗留的 API 5 上限；记录：`output/api6-updater-tests.txt`。UI、启动器、准备程序与独立更新器构建通过；API 5/6 TypeScript 夹具通过严格类型检查。
- `forge.web-chat` 四个交接文件逐项核对 SHA-256，纳入第十个内置插件及默认组合；首次停用、审阅启用、真实 worker 无配置时不联网、停用退出、实际 `pluginResponse` 与原 CSP 加载均通过。插件包含 ws MIT 许可证。
- 网页协作项目独立报告 **8/8** 端到端测试通过，源码用例已核对：真实 Codex app-server 配合本地模拟模型、原生连接方法夹具、插件和中转，覆盖历史、模型/思考强度/Fast→标准、追加、停止、问答和按需读取。浏览器验证与公网部署由网页项目负责；该测试未连接正式用户会话，未验证付费模型实际加速。
- 本轮只生成本地构建。正式客户端保持运行，未执行真实 MSI 安装/卸载或正式数据目录切换。安装包内容与摘要验收记录为 `output/api6-package-audit.json`；API 契约、人工请求支持范围与升级步骤见 [API 6 文档](API-6-REMOTE-CHAT.md)。

## 0.7.6 / Codex 26.1120.5083.0（2026-11-25）

- 官方 x64 MSIX 的 OpenAI 签名有效，包身份、版本、架构、大小及 SHA-256 已核对；原始 ASAR、EXE、31 个前端工厂、预测模块和电脑操作入口分别绑定摘要。新版补丁保持旧适配器独立，加入账号状态、工作区、设置与 Windows CUA 变量变化的回归。
- 全量 **654 项通过，0 失败、0 跳过**，包括真实 app-server 与本地模拟模型的 MCP 连接器测试；C# 更新器 **51 项断言通过**。UI、启动器、准备程序与独立更新器编译成功。首轮升版检查发现插件更新日志字段和旧版本断言未同步，修正后完整重跑通过。记录：`output/release-076-full-tests-result.json`、`output/release-076-full-tests.tap`、`output/release-076-updater-tests.log`。
- 新版真实隔离客户端完成 **48 个操作步骤，页面脚本错误 0**：冷启动七个入口、插件设置直达、500K 保存重开、模型显示、设置搜索与悬停、无结果和原生设置、Sol 三档速度、Astra/Terra 切换，以及创建对话时切到新聊天、反复切换旧新聊天、面板展开/退出/关闭/重开。模型按钮会随窗格宽度收起文字，完整视图退出按钮已改名，按新版实际控件完成验收。记录：`output/nov25-ui-verification.json`；截图：`output/playwright/nov25/new-chat-fixed.png`。
- 新版真实 Codex 引擎对 localhost 模拟模型完成 6 次请求，500K 关闭/开启分别报告 258,400 / 475,000 可用 tokens，各覆盖 Standard、Fast 与 Ultrafast；请求无认证头。原生 MCP 发现 9 个 Forge 工具。记录：`output/nov25-native-258400-gpt-6.2-sol.json`、`output/nov25-native-475000-gpt-6.2-sol.json`、`output/nov25-native-mcp.json`。
- 隔离构建完整性检查通过：2,972 个文件、15,532 个 ASAR 成员、15,535 个完整性块及 EXE 内嵌摘要，记录：`output/nov25-client-integrity.json`。发行包审计、最终发行载荷构建和 GitHub 回下载记录分别保存为 `output/release-076-package-audit.json`、`output/release-076-client-integrity.json`、`output/release-076-github-verification.json`。
- Forge API 保持 5，第三方插件兼容范围保持其作者声明。实际远端模型费用、加速效果、Pro 原生预测服务及真实 MSI 安装/卸载未实测；本次发布不替换本机正在使用的客户端。

## 新聊天入口修复（2026-11-24，本地未发布）

- 在真实隔离客户端复现：创建对话后立即进入新聊天，后台旧对话继续渲染，导致全局打开请求落到隐藏页面；请求返回成功，但当前页面没有可见面板。通过 React 布局挂载与清理跟踪实际显示的页面，显式指定作用域的关闭与模式请求仍可定位原面板。
- 两项新增回归在修复前失败、修复后通过；相关原生标签页、预加载、画布会话及历代适配器共 **89 项通过，0 失败、0 跳过**。旧适配器测试补齐布局生命周期模拟，保留原断言。日志：`output/new-chat-regression.log`。
- `npm run build` 通过。使用官方 `26.1117.4957.0` 原包构建隔离客户端，验证 **35 个操作步骤**：冷启动、创建对话时进入新聊天、已有对话、再次进入新聊天分别覆盖 7 个侧栏/工具栏入口，另覆盖三轮新旧对话切换、完整视图进入/退出及面板关闭/重开；检查实际可见 iframe 及页面内容，观察期间 `pageerror` 为 0。记录：`output/new-chat-ui-verification.json`。
- 隔离客户端完整性检查通过：3,156 个文件、15,519 个 ASAR 成员、15,528 个完整性块及 EXE 内嵌摘要；记录：`output/new-chat-client-integrity.json`。Forge 保持 0.7.5 / API 5，本次未发布、未替换正式客户端；旧客户端适配器覆盖自动化夹具，真实界面验收使用上述官方版本。

## 0.7.5 同版本修订 / 内置 MCP 安装引导（2026-11-24）

- `npm run build` 通过，内置连接器与桥接模块已复制到客户端扩展构建目录，逐字节与源码一致。安装命令使用页面返回的实际 Node、脚本和 Forge 数据路径，无需 npm 下载。
- 连接器安装、会话桥接与协作服务共 34 项针对性测试通过。再用客户端自带 Node.js 运行其中 14 项及真实 app-server 的本地模拟模型测试，共 15 项通过、无跳过；覆盖安装后的 stdio MCP、读取/发送/追加指令、授权撤销，以及中文、空格、单引号和 `$` 路径。日志：`output/mcp-setup-bundled-tests.log`。
- JSON 配置合并保留其他设置，原文件逐字节备份，相同配置重复安装保持不变；损坏或不支持的配置、缺失参数均拒绝写入。安装不会创建或开启宿主访问授权。
- Playwright 隔离页面验证 390 / 1024 像素宽度、安装命令和提示词复制、手动配置展开、空路径提示及剪贴板兼容复制；浏览器错误 0。Windows 剪贴板的 CRLF 按换行等价核验，内容完整。记录：`output/mcp-setup-verification.json`，截图：`output/playwright/mcp-setup-narrow.png`、`output/playwright/mcp-setup-wide.png`。
- 本次同版本修订复用上述通过的功能验证以及初版 0.7.5 的 634 项全量回归、51 项 C# 更新器断言；更新前附件按 GitHub 摘要核验后保留在 `release/archive/v0.7.5-before-mcp-setup-*`。新 MSI / ZIP 逐文件核验与远端回下载记录分别为 `output/release-075-refresh-package-audit.json`、`output/release-075-refresh-github-verification.json`。
- Forge 版本保持 0.7.5、API 保持 5；正式客户端和其他智能体的真实配置保持原状。真实 MSI 安装/卸载未实测。

## 0.7.5 / 独立技能包与功能修复（2026-11-24）

- 官方客户端基线保持 `26.1117.4957.0`，API 保持 5。配置、所有适配器、9 个内置插件、组合包和 C# 程序版本同步为 0.7.5；Codeg 独立插件为 0.1.0，要求 Forge >=0.7.5。
- 全量 **634 项通过，0 失败、0 跳过**。发布测试以 4 个文件并发运行；修正旧适配器测试中已拆除的内置技能页，改为验证独立插件页面。原生连接器测试在结束时正常关闭 app-server，释放临时目录。结果记录于 `output/forge-tests-result.json` 和 `output/forge-tests.tap`。
- C# 更新器 **51 项断言通过**，包括已确认损坏的 `.partial` 清理并重新下载，以及正常断点续传。启动器、准备程序和独立更新器编译通过。
- 隔离 MCP 验证安装前、安装后默认停用、启用、停用和卸载后的技能工具行为，验证真实 ZIP / JSON 包导入、37 项技能与 283 个资源文件的摘要、旧启用偏好保留及资源修改后的拒绝读取。
- 浏览器复用真实宿主预加载脚本、SDK 和 API 5 服务，验证技能预览、智能体设置隔离、111 个 Morph PPT 文件、关闭重开、插件启停；宽侧栏与折叠侧栏的按钮尺寸、悬停过渡一致，减少动态效果和画布停用后的独立按钮显示通过。画布按会话恢复、启动与新会话空白、切换前保存亦已验证。
- 外部连接器使用隔离 CODEX_HOME、真实 app-server 和本地模拟模型，验证发送、追加指令、完整历史读回与过期回合拒绝。两轮缺陷回归覆盖多日志统计、画布大小恢复、通道首帧、闰日 cron、快捷键规范化、Ultrafast 多行编辑及点号备注。
- 发行包核验记录于 `output/release-075-package-audit.json`，隔离客户端完整性记录于 `output/release-075-client-integrity.json`，远端附件回下载记录于 `output/release-075-github-verification.json`。仅分发 Forge 及可选独立附件，正式客户端未替换；真实 MSI 安装/卸载、真实提供商模型费用与速度未实测。星枢独立仓库的本地发行修复不在此次 Forge 发布中替换其线上附件。

## 0.7.4 / Codex 26.1117.4957.0（2026-11-23）

- 官方包摘要、ASAR 与 EXE 摘要复核一致，Authenticode 签名有效。独立 `nov23` 适配器及所有新增补丁的原始字节和语法检查通过。
- `node output/run-nov23-tests.mjs`：601 项全量回归通过，无失败或跳过。沙箱下曾出现 7-Zip 子进程启动失败；相同测试集在正常用户环境全部通过，没有降低断言。
- 隔离 UI 共覆盖 21 项不同交互。完整入口和设置验收：`output/playwright/nov23/run-XKLGKo/result.json`；模型与速度：`output/playwright/nov23/run-zabYA7/result.json`。其中重复检查的侧栏入口只计一次。修复并回归了新版详细设置搜索不认识 Forge 栏目而触发的错误页。
- 复用当天对同一官方包的 6 次 localhost 请求及 MCP 工具发现结果：`output/nov23-client-compatibility.json`。实际服务商长输入、速度与计费，真实 Pro 预测和电脑/浏览器操作，以及正式安装/卸载未实测。本机正式客户端保持不变。
- 升为 0.7.4 后，UI、启动器、准备程序和更新器编译通过；220 项定向回归和 45 项更新器断言通过。0.7.3 的五个附件按 SHA-256 比对后保留在 `release/archive/v0.7.3`。发行包与客户端完整性核验报告为 `output/release-074-package-audit.json`、`output/release-074-client-integrity.json`；GitHub 回下载校验报告为 `output/release-074-github-verification.json`。

## 0.7.3 指纹库与 6.2-Sol 可选 500K（2026-11-19）

- 升版后 UI、启动器、准备程序和独立更新器编译成功。21 个测试文件共 209 项定向回归全部通过，无失败或跳过；独立更新器另通过 45 项断言。0.7.2 的五个发布附件均已归档并比对 SHA-256。
- lm-detector 固定到 `33fb43f26670be0ed7817ab13e5c4c4731ccb76a`。下载文件按上游 Git blob 校验，原始参考集摘要与库内摘要一致；6 个评分源码/许可证文件及 6 个运行时构建文件通过摘要或字节比对。按上游 SDK 的输入预处理，构建后的离线评分器在 13 个上游一致性用例中的判定、候选顺序、得分和概率与预期相符。
- 54 项信息统计及集成测试通过，包括两组 6.2 参考回答分别命中、不同推理档位不标红、共享旧类别、旧结果失效及上游 #40 弱信号的部分样本。参考样例不是独立准确率评测。
- 18 项模型目录、原生速度与功能回归通过，`npm run build` 成功。隔离 Edge 中渲染真实 Fast 设置组件并连接测试注册表，验证 500K 开关默认关闭、保存、重开保持、取消及 Astra 窗口不变。真实 `26.1111.2228.0` Codex 引擎分别读取开启和关闭的目录，在 Standard、Fast 和 Ultrafast 下共完成 6 次 localhost 模拟请求；测试目录报告可用窗口分别为 475,000 和 258,400。未向真实提供商发送长输入。
- 微软商店美区及港区商品目录的 x64 包均为 `OpenAI.Codex_26.1111.2228.0_x64__2p2nqsd0c76g0`。OpenAI 更新清单列出 `26.1111.9664.0`，但其固定下载地址仍为 404；0.7.3 保持现有客户端基线与 Forge API 5。

## 0.7.2 发布准备（2026-11-18）

- 将下方已验证的 GPT-6.2-Sol / Astra 模型支持纳入 0.7.2；API 保持 5，官方客户端基线保持 `26.1111.2228.0`。同步配置、适配器、内置插件、启动器与版本标识，更新 README 下载入口和版本索引。
- 复用模型功能阶段 588 项全量回归、8 项隔离界面检查及 6 次本机模拟请求；升版后执行 `node output/run-release-072-tests.mjs`，**207 项通过、0 失败、0 跳过**。更新器测试 **45 项断言通过**；UI、启动器、准备程序和独立更新器编译成功。沙箱曾拒绝覆盖旧更新器并阻止测试程序启动，正常用户环境编译及执行相同测试后通过。
- 旧 0.7.1 五件套按字节保存至 `release/archive/v0.7.1`。本次重建 MSI、便携 ZIP、独立更新器、发行清单与校验文件；包内容及源码摘要、客户端完整性、GitHub 附件回下载核验分别记录于 `output/release-072-package-audit.json`、`output/release-072-client-integrity.json`、`output/release-072-github-verification.json`。
- 真实服务商速度、计费、长上下文请求及 MSI 安装/卸载未实测；发布不替换或重启正式客户端。新官方构建 `26.1111.9265.0` 尚未取得安装包，不列为已适配版本。

## GPT-6.2 模型支持（2026-11-18，本地改动）

- Forge 保持 0.7.1 / API 5，客户端基线仍为 `26.1111.2228.0`。新增 Sol / Astra 模型条目、Fast / Ultrafast 和模型显示控制，保留已有服务商描述及 6.1-Sol 独立 500K 设置；使用与限制见[模型说明](MODELS-6.2.md)。尚未提交、发布或替换正式客户端。
- `node output/run-nov18-model-tests.mjs`：**588 项通过、0 失败、0 跳过**；报告为 `output/nov18-model-full-tests-result.json` 与 `output/nov18-model-full-tests.tap`，收尾核对 176 个源码摘要均与测试记录一致。沙箱首次执行时有 8 项因 7-Zip / WinForms 子进程环境失败、1 项跳过；同一完整测试集在正常用户环境复核全部通过，未放宽断言。`npm run build` 成功。
- 真实 Codex CLI 连接 localhost Responses 模拟服务，两个模型各验证 Standard、Fast、Ultrafast，共 **6 次本机请求**；模型 ID、`priority` / `ultrafast` 参数、medium 推理档位和默认可用窗口 258,400 均符合预期。请求不含 Authorization，不调用远端模型。证据为 `output/nov18-native-gpt-6.2-sol.json`、`output/nov18-native-gpt-6.2-astra.json`。
- 真实隔离客户端 **8 项界面检查通过，观察期间渲染错误 0**：Astra Ultrafast、Sol 选择及三档速度、设置页模型与档位标签、隐藏设置重开后保留，以及完整重启后 Astra 从原生菜单消失且 Sol 仍可选。证据为 `output/nov18-model-ui.json` 与 `output/playwright/nov18/` 截图；使用合成配置与本地模拟服务。
- 本轮源码构建的隔离客户端通过 **4,107 个文件、20,057 个 ASAR 成员、20,095 个完整性块**及 EXE 内嵌摘要检查，未关闭完整性保护。证据为 `output/nov18-model-client-integrity.json`。该目录用于验证，没有生成新的正式安装包。
- 验收后正常退出隔离客户端，停止本轮模拟服务，检查进程与目录链接后清理合成配置，释放 323,541,918 字节（约 309 MiB）；报告、截图及验证构建保留。证据为 `output/nov18-model-cleanup.json`。
- 官方清单的新构建 `26.1111.9265.0` 暂未取得安装包，按用户确认先完成模型支持，未声称新版客户端已适配。真实服务商速度、计费、账号权限及长上下文请求未测试；当前指纹库未收录两个新模型，不复用旧模型身份。

## 0.7.1 发布准备（2026-11-16）

- 将已验证的 `26.1111.2228.0` 适配纳入 0.7.1，API 保持 5；同步配置、适配器、内置插件、启动器和客户端版本标识，README 更新下载入口，历史日志及第三方插件范围不改写。
- 复用下方 585 项全量回归、45 项更新器断言与 30 项隔离界面检查；升版后 174 项定向回归及 45 项更新器断言通过，UI、启动器、准备程序和独立更新器编译成功。Node 报告为 `output/release-071-targeted-tests-result.json`；更新器运行 `output/Release071UpdaterTests.exe output`，退出码 0。
- 重新生成 MSI、便携 ZIP、独立更新器与清单；核对载荷、版本、升级标识、大小、SHA-256 和源码一致性，并使用正式载荷生成隔离客户端检查完整性。包审计、客户端校验与远端附件回下载结果分别记录于 `output/release-071-package-audit.json`、`output/release-071-client-integrity.json`、`output/release-071-github-verification.json`。
- MSI 真实安装/卸载、真实服务商速度与计费仍未测试；发布不替换或重启正式客户端。

## 26.1111.2228.0 本地适配（2026-11-16）

Forge 0.7.0 / API 5 保持不变，新增 `nov16` 适配器。585 项 Node 回归、45 项更新器断言、构建、客户端完整性检查及 30 项隔离界面检查通过。已发布 v0.7.0 附件和正式客户端未改动；详细范围、证据和限制见[客户端适配记录](CLIENT-26.1111.2228.0.md)。

## 0.7.0 正式发布准备（2026-11-13）

- 用户已授权提交、推送和发布。README 下载入口更新为 v0.7.0 的 MSI、便携 ZIP、独立更新器和校验文件；明确旧更新器首次迁移 API 5 的方式，以及独立插件仍需声明覆盖 0.7.0 的兼容范围。
- 产品代码沿用下方已通过的 572 项全量回归、16 项定向检查、45 项更新器断言和 14+5 项隔离界面验收。发布阶段只调整 README、更新日志和验证记录，不重复未受影响的测试。
- 文档更新后重新构建发行五件套，重新核对 MSI/ZIP 载荷、版本、升级标识、大小、SHA-256 和源码一致性。发布准备审计为 `output/api5-release-package-audit.json`；远端发布及附件回下载核验以 `output/api5-github-verification.json` 为准。
- MSI 真实安装/卸载、真实远端模型和账号计费行为仍未测试；发布过程不替换或重启正式客户端。

## 0.7.0 / API 5 本地验收（2026-11-12）

- 40 项新增权限、37 项能力、6 类钩子和 7 个命名插槽；API 1–4 真实历史 SDK、显式兼容范围、TypeScript 消费和公共 wire 方法与 Schema 对照通过。业务服务复用原实现，新增权限不自动授予旧插件。
- 最终完整 Node 回归 **572 项通过、0 失败、0 跳过**：`node scripts/run-tests.mjs`，证据 `output/forge-tests.tap`、`output/forge-tests-result.json` 与 `output/api5-final-full-run.log`。覆盖真实子进程、取消/背压、工具/模型/服务、后台与时区计划、市场安装和拒绝路径、权限审阅/扩权、文件身份/修订、网络来源、DPAPI、原生发送接缝和退出等待。随后插槽的已验收标记和界面配色样式只做对应定向检查。
- C# 更新器 **45 项断言通过**：`pwsh -File scripts/test-updater.ps1`，证据 `output/api5-updater-tests.log`。启动器、准备程序、独立更新器及 UI 构建成功。Windows PowerShell 5 按本机旧编码解析该测试脚本时失败，使用 PowerShell 7 执行原测试脚本后通过；未修改断言或跳过测试。
- 真实 Codex CLI `26.1106.6628.0` 连接 localhost Responses 模拟服务，3 次请求验证流式正文、usage、无工具声明、工具尝试终止、取消后 HTTP 连接关闭和无持久会话；不含凭据或远端模型调用。命令 `node scripts/check-api5-native.mjs <verified-codex.exe>`，证据 `output/api5-native-cli.json`。
- 真实隔离客户端的 **14 项交互检查通过、渲染错误 0**。包括市场搜索/空结果、可信管理启用、首页全局后端/服务、快捷键、7 类插槽、原生发送钩子改写真实请求、Code Mode → MCP → 后端工具执行及匹配卡片、历史/提供方/双向通道/文件/配置重载/日志、原生主题应用与恢复、对话切换投影刷新和停用清理。证据 `output/playwright/api5/verification-1794487884545.json` 与同目录截图；复用同一源码下已通过的前段检查，后段记录由 `continue.mjs` 完成。模型服务为 localhost 夹具。
- 隔离冷启动发现该官方构建未链接 `electron_browser_safe_storage`；改为可选获取原生加密，Windows 缺少该模块时使用当前用户 DPAPI。中文凭据加密/解密的真实 Windows 往返通过。未使用明文存储回退。
- 本次仅本地实现、验证和打包；没有提交、推送、发布或替换正式客户端。旧 0.6.3 五件套按字节保存到 `release/archive/v0.6.3`。MSI 实际安装/卸载、真实远端提供商及账号计费行为未验证。DSH 服务端二进制/闭源原生 agent loop 不属于 Forge 公共扩展契约。

## 0.6.3 整合发行验证（2026-11-12）

- Forge 统一为 0.6.3，API 保持 4，官方客户端基线保持 `26.1106.6628.0`；整合下方信息统计更新和预测输入框伸缩修复。保留 API 1–3 兼容与独立插件可省略 Codex 版本限制。
- 最终整合源码运行 `node scripts/run-tests.mjs`：**462 项通过、0 失败、0 跳过**，证据为 `output/release-063-tests-result.json` 与 `output/release-063-tests.tap`。首轮兼容性测试因目标版本固定为 0.6.2 而正确触发禁止降级；改用当前配置版本后完整回归通过，未改变更新器行为。
- `npm run build` 和 C# 启动器、准备程序、更新器编译通过；`scripts/test-updater.ps1` 的 **44 项断言通过**。源码与构建文件摘要按最终载荷复核。
- 信息统计复用已核对的 10 项 React/Playwright 交互与布局验收，控制台错误 0；真实 CLI + localhost 模拟服务验证保留当前 high 档位、三次隔离挑战及父回合继续运行。仅使用模拟响应，不代表真实远端归因准确率。
- 预测预加载源码仍与原生键盘验收摘要 `f7206d7210b088971c269ed0e4b2e9b56a11145560179f789f10168fcff54bea` 一致。实际 Windows Esc 清除并收缩至 40px，Tab 单次接受为可编辑草稿且不发送，粘贴输入移除灰字并保留新草稿；原生 `turn/start=0`。长中文、连续英文、换行、窄宽度重排、最大高度滚动与短建议收缩已有原生编辑器证据。报告为 `output/prompt-prediction-layout-keyboard-ui.json` 与 `output/prompt-prediction-layout-native.json`。
- 发行验收以 `output/release-063-package-audit.json`、`output/release-063-client-integrity.json`、`output/release-063-source-audit.json` 和 `output/release-063-github-verification.json` 为准：核对 MSI/ZIP 载荷、ASAR 成员与块、EXE 内嵌摘要以及远端附件回下载摘要；发布包不使用含合成 IPC 的 keyboard-stage 测试客户端。
- 没有替换或重启正式客户端。真实远端指纹准确率、真实 Pro 服务、物理 IME 与 MSI 实际安装/卸载未在本轮执行；原生键盘验收使用隔离客户端和合成预测响应。

## 信息统计：lm-detector 与自动指纹（2026-11-12，本地改动）

- Forge 仍为 0.6.2 / API 4；本轮未提交、打包发布或替换当前客户端。参考库切换到 lm-detector `a7e9d3056e019827904dd50722c20b4a0c896738` 的 69 类/15 家族/2,560 条回答及配套冻结评分器。
- `node scripts/run-tests.mjs`：最终 **462 项通过、0 失败、0 跳过**。本次专用报告为 `output/information-v2-full-tests-result.json` 与 `output/information-v2-full-tests.tap`。覆盖自动默认关闭、空闲条件、跨聊天/重启缓存、配置隔离、取消/冷却、手动重试、共享类别、旧历史、畸形缓存、思考强度差异和既有宿主回归。
- `npm run build` 成功；12 个相关运行文件/数据与 `dist/fast-extension` 逐字节一致，6 份固定上游源码摘要一致。69 类 JSON SHA-256 为 `a6e8d6291b50e7cf25744b5fbad46460ed4cc0b94e156bb2719a9d714684b635`，二进制评分器 SHA-256 为 `8c7d48ea242026d123baa7cfbbe377701ac8d6899e6796f319ce555d3ae06b6c`。
- `scripts/check-information-probe.mjs` 使用当前已安装版本的真实 `codex.exe` 与独立 CODEX_HOME、localhost Responses 模拟服务：验证固定三条挑战、原 high 档位、渠道摘要一致、工具关闭、项目指令/父聊天历史未泄漏、父回合保持运行。共 5 次本机无认证请求（2 次父聊天、3 次采样），远端模型请求为 0。证据：`output/information-probe-fresh-session.json`。
- Chrome/Playwright 使用真实 React 面板、隔离插件设置与真实 InformationStats 服务，10 项交互/布局检查通过：手动检测、共享类别、开关持久化、缓存复用、自动新档位、xhigh 隐藏概率且不标红、可比较条件疑似不一致、关闭后停止自动、保留手动、280 像素无横向溢出。另核对 360/960 像素、深浅主题与全宽显示，控制台错误 0；参考回答由测试提供，不调用真实模型。证据：`output/playwright/information-v2/verification.json` 及同目录截图。
- 参考回答固定样例仅用于功能回归，不是独立识别准确率评测。未验证真实远端模型的归因准确率、实际账号额度或当前运行客户端的安装升级。自动检测默认关闭；操作说明见 `docs/INFORMATION-STATS.md`。

## 0.6.2 提示词预测修复打包（2026-11-12）

- 版本统一到 0.6.2 / API 4，官方基线保持 `26.1106.6628.0`。保留 API 1–3 兼容从 0.6.1 开始的边界、独立插件可省略官方版本限制和现有权限规则。
- 合入预测对话已完成的后台完成/新聊天绑定修复、迟到事件去重、按聊天诊断、主动空建议/校验失败分类和原文按回合归档。打包前核对三个修复运行模块及其回归文件与交接摘要一致，未重写其业务逻辑。后台只记录元数据，回到对应空草稿聊天时恢复未尝试的预测；失败或取消不重采样。
- 0.6.2 完整 Node 回归 **439 项通过、0 失败、0 跳过**：`output/release-062-tests-result.json`、`output/release-062-tests.tap`。使用现有测试驱动，仅将日志目标改到本版本专属文件；预测、API 1–3、安装覆盖、原生适配和发行一致性用例均执行。C# 更新器 **44 项断言通过**，日志为 `output/release-062-updater-tests.log`。
- UI、启动器、准备程序与独立更新器构建成功。MSI / ZIP 按文件与构建目录比较，检查载荷摘要、版本、UpgradeCode、发行文件大小及 SHA-256；不含官方客户端或凭据。证据：`output/release-062-package-audit.json`。0.6.1 正式五件套按字节保留在 `release/archive/v0.6.1`。
- 正式载荷对已验证官方包生成隔离客户端，并通过文件、ASAR 成员/块及 EXE 内嵌摘要检查，证据：`output/release-062-client-integrity.json`。复用已释放的隔离客户端目录，不启动或替换用户正式客户端。
- 修复对话的只读交接证据显示无旧 rendererBridge 的正常回合产生 suggestion（4,039 ms），后续输出归档模块已重启加载；它不等于独立观察到灰字，也不等于后台/新聊天场景的现场验收。此次打包不发起真实模型请求，不重启正式客户端；后台时序和原文归档由回归测试验证。真实 Pro 服务、物理输入法和 MSI 实际安装/卸载未在本轮执行。
- 上述打包阶段完成本地源码提交和安装包；后续用户授权发布 0.6.2，更新 README 下载链接并重新打包，复用摘要未变化的已测产品代码。发布包审计为 `output/release-062-package-audit-publish.json`，远端附件回下载校验为 `output/release-062-github-verification.json`。

## 0.6.1 本地构建验收（2026-11-12）

- 官方基线为 Windows x64 MSIX `26.1106.6628.0`，内部发行版 `26.1106.51428`。官方包大小 1,057,680,859 字节，SHA-256 为 `785189c1960a47db3c241b9bb84c4a4979c26b79329af5c0019afb016f1e56a3`；身份、发布者及有效签名已经检查。新增 `nov12` 适配器绑定官方 ASAR、EXE、27 个前端工厂和原生模块摘要；仍保持完整性检查与 fuses。
- API 保持 4，从本版开始兼容 API 1–3。使用 v0.2.0、v0.3.4、v0.5.2 的原始 SDK 夹具验证当前宿主的存储、设置、面板、命令、输入框、事件、权限、停用及覆盖升级。API 1 字符串错误兼容；API/上下文返回插件声明值并另提供 hostApiVersion。显式 Forge、Codex 范围仍校验，未知 API 拒绝，0.6.0 不会被误判为支持旧 API。
- `compatibility.codex` 可省略，省略时由宿主承担官方适配。安装、启用、覆盖和官方基线变化保留插件设置、存储及授权；无效的 null/空数组仍拒绝。隔离新版 Electron 中实际启用并打开 API 1、2、3 测试插件，存储、设置、上下文和未授权拒绝通过；13 张插件卡片的兼容信息默认折叠，内置版本展开/折叠以及“由 Forge 适配”显示通过。证据：`output/playwright/forge061/legacy-compatibility.json`。
- Node 全量回归 **430 项通过、0 失败、0 跳过**，证据为 `output/release-061-tests-result.json` 和 `output/release-061-tests.tap`。标准脚本写已有报告遇到 EPERM，使用同一测试脚本、仅更改输出文件名执行；未跳过测试。C# 更新器 **44 项断言通过**，UI、启动器、准备程序和更新器构建通过。
- 新版 CLI + localhost 模拟分别验证自动标题与预测：标题原错误复现、修复后生成/持久化/通知、后台禁用 MCP 且普通聊天保留；预测使用同模型 low、工具尝试终止、取消、源历史不变及新增源回合为 0。两组共 6 次本机模拟请求，未使用真实认证。证据：`output/release-061-metadata.json`、`output/release-061-prediction-cli.json`。
- 新版隔离桌面冷启动首次进入设置之前，六个侧栏入口均可打开；完整视图及退出、搜索无匹配/重开/Forge 设置跳转、工具栏插件管理均通过。Fast/Ultrafast 默认配置保存后重开通过。预测九项真实编辑器交互通过，无渲染错误；灰字、Tab 不发送、Esc、草稿保护、CDP 组词、原生装饰模拟、切换聊天、启停和原生账号/设置接缝均覆盖。证据位于 `output/playwright/forge061/`，导航记录为 `output/playwright/nov12-navigation-result.json`。
- UI 预测源回合经 localhost 渲染器 RPC 创建，不把它当作无旧桥路径的独立证明；该路径由宿主回归及本次合入、用户已确认的真实管理连接修复支持。隔离配置缺少模型缓存并有 Windows 设置提示，没有为测试更改系统设置；实际模型菜单切换和普通界面发送不计入此次 UI 验收。真实 Pro 服务、物理中文输入法、远端提供商速度/额度、500K 输入和 MSI 安装/卸载未实测。
- 发行五件套只含 Forge。MSI/ZIP 逐文件与构建目录、载荷清单、大小、摘要、UpgradeCode 及安全文件列表审计见 `output/release-061-package-audit.json`；正式载荷生成的隔离客户端校验见 `output/release-061-client-integrity-final.json`。此前 0.6.0 发行文件保留在本地归档。
- 上述开发验收阶段仅处理本地源码、验证和打包；后续用户授权发布，更新 README 下载链接并重新打包核对，复用未变化的已测产品源码。发布包审计为 `output/release-061-package-audit-publish.json`，远端附件校验为 `output/release-061-github-verification.json`。未替换或重启用户正式客户端，未修改真实账号、会话、个人配置或独立星枢工程。

## 0.6.0 发布验收（2026-11-11）

- 最终运行时新增可信原生账号/预测设置接缝：Pro 家族原生开关打开时暂停 Forge，关闭恢复未尝试的当前回合；账号变化取消、订阅未知等待、插件停用优先。数据仅来自原生服务，不向渲染器提供订阅伪造入口，不修改真实账号或用户设置。
- `node scripts/run-tests.mjs`：**398 项通过、0 失败、0 跳过**，日志为 `output/release-060-tests.log` 与 `output/forge-tests.tap`。其中原生策略与预测宿主/preload 定向回归 20 项；原生模块摘要、唯一补丁锚点及语法校验通过。教程创建、安装、设置、命令、打包与卸载示例检查通过。
- UI 构建通过，C# 编译和 32 项更新器校验复用未变更源码的验证结果。原生 Pro 策略联动使用受控账号夹具，未调用真实订阅服务或计费模型。
- 新构建原生客户端的 **9 项交互检查通过，渲染错误为 0**：保留下方八项灰字/草稿/键盘/启停检查，并通过 Electron 隔离上下文读取宿主状态，确认真实原生账号与设置接缝已经运行，非 Pro 账号在原生预测开关开启时仍可使用 Forge 预测。报告为 `output/playwright/prediction-060-native-ui.json`；新客户端含 4,088 个文件，ASAR SHA-256 为 `8ca4f7fc711fd1553962ad2122b8c3de9c1c94a6f437e3120488d1f4a9f6b45e`。
- Pro、Pro Lite、Pro Max 的开关切换、账号变化、取消、迟到结果、未知订阅和插件停用优先使用受控主进程账号夹具验证；这不代表已调用真实 Pro 服务。界面复验曾因 Playwright `fill('')` 未同步原生草稿而超时，改用真实 Ctrl+A / Backspace 并确认空草稿后通过，没有因此修改产品代码。物理中文输入法、真实远端模型及 MSI 安装/卸载仍未实测。
- 发布前核对已测试的 140 个源码/测试文件与本地构建摘要，未发现漂移；独立插件由各自项目迁移。未替换或重启用户当前客户端，未修改真实账号、个人会话或独立插件数据。

## 0.6.0 / API 4 开发阶段验证（2026-11-11）

- Forge、SDK、schema、八个适配器、十个内置插件、示例及 C# 启动器/准备程序/更新器版本统一到 0.6.0 / API 4；官方客户端目标保持 `26.1103.7773.0`。API 1/2/3 清单可读取，数据保留但拒绝启用；公共 Nexus v1 接口保留。
- `node scripts/run-tests.mjs`：**385 项通过、0 失败、0 跳过**。覆盖可信完成事件、一次采样、原请求 ID 取消、迟到响应、窗口隔离、空草稿授权、Tab/Esc/IME 与原生预测优先。随后仅更新文档、已有插件日志、SDK 注释和版本测试命名；受影响发行一致性及类型检查 **7 项通过**。补充相同设置不取消采样、修改设置取消且不重采样、有效缓存恢复与关闭后不恢复用例，宿主定向测试 **6 项通过**。
- `npm run build`、`scripts/build-launcher.ps1` 编译通过；使用 PowerShell 7 运行 `scripts/test-updater.ps1`：**32 项断言通过**，包括 API 4 清单接受和旧/未知 API 拒绝。Windows PowerShell 5 直接解析无 BOM 的 UTF-8 测试脚本曾失败；切换 PowerShell 7 后运行完成，未修改操作系统配置。
- 模型模块另由预测插件对话维护，原生 CLI 与 localhost 模拟服务结果复用 `output/prompt-prediction-native-regression.json`，不重复发起真实模型请求。宿主构建及交接摘要为 `output/prompt-prediction-host-handoff.json`。
- 隔离完整客户端构建为 **4,087 个文件**，保留原生完整性检查。预测插件对话执行真实编辑器与键盘验收 **8 项通过**，无渲染错误：灰字、Tab 写入草稿且不发送、Esc、迟到结果保护草稿、组合输入保护、原生装饰优先、切换聊天丢弃旧结果、停用与重新启用。结果为 `output/playwright/prediction-060-native-ui.json`；已核对报告和 `prediction-060-suggestion.png`。组合输入来自 Chrome DevTools，原生预测装饰为模拟，未测物理中文输入法或真实账号原生预测。隔离窗口仍有 Windows 配置及模型菜单不可用提示，未通过更改系统配置处理，普通界面发送不计入验收；测试通过本机协议完成源回合，再验证真实编辑器交互与源历史计数。新建空线程的原生 no rollout/list_turns 限制通过先完成一个测试种子回合再导航的测试安排处理，未修改产品代码。
- 开发阶段未提交、推送、发布安装包或替换用户正式客户端；未修改个人账号、会话和独立插件数据。未执行真实 MSI 安装、远端提供商/额度或账号权限验证。0.5.x 更新器不支持 API 4，首次迁移见 [API 4 迁移](API-4-MIGRATION.md)。

## 0.5.2 新版客户端适配（2026-11-10）

- 官方目标为 Windows x64 MSIX `26.1103.7773.0`，内部发行版 `26.1103.60933`，CLI `0.167.0-alpha.3.2`；Forge API 保持 3。官方固定地址取得 1,061,483,026 字节包，核对 `OpenAI.Codex` 身份、发布者与有效签名；SHA-256 为 `c043c8032b7a1e6ab383252a910176405265ac3edbc909218d875fb284dea672`。
- 新适配器绑定官方 ASAR、EXE、原生脚本及前端工厂摘要；26 个目标工厂继续适用现有 `nov09` 补丁。新增新版真实源码夹具，与上一版共同运行行为回归，覆盖主页侧栏、设置导航、Fast / Ultrafast、受管限制、原生功能开关及摘要漂移拒绝。内置插件和开发示例增加新客户端兼容声明，第三方独立插件仍按各自清单校验。
- Node 全量回归 **365 项通过，0 失败，0 跳过**；独立更新器 C# **27 项断言通过**。UI、启动器、准备程序与独立更新器构建通过。受限宿主阻止的 7-Zip/WinForms 用例在正常权限下执行同一套测试后通过。证据：`output/forge-tests-result.json`、`output/forge-tests.tap`。
- 新版仍包含原生自动标题的 MCP 整表覆盖问题；保留逐项禁用修复。使用新版 `codex.exe`、独立临时 CODEX_HOME、本机 HTTP 模拟服务和真实 stdio MCP，复现原错误并验证修复后生成标题、保存标题及发送通知；元数据任务禁用 MCP，普通对话保留 MCP。共两次 localhost 模拟模型请求，无真实认证或远端模型调用。证据：`output/native-metadata-regression.json`。
- 隔离 Electron 客户端实际验证：冷启动首次进入主页、尚未访问设置时，六个侧栏入口均能打开；完整视图及退出、搜索无匹配/重开/Forge 设置跳转、主页工具栏插件管理均正常。Fast 与 Ultrafast 默认配置保存后重开，以及原生菜单 Ultrafast → Fast → Ultrafast 切换通过；未捕获渲染错误。证据：`output/playwright/nov10-navigation-result.json`、`nov10-ui-smoke.json`、`nov10-fast-settings-result.json`、`nov10-ultrafast-result.json`，对应截图保留于同目录。
- 使用正式发行 payload 对固定官方包构建隔离客户端，验证 4,083 个文件、19,792 个 ASAR 成员及 19,827 个完整性块，保持原生完整性检查。最终 MSI/ZIP 逐文件内容、大小、摘要、版本及 payload 清单核对见 `output/release-052-package-audit.json`；客户端完整性记录见 `output/release-052-client-integrity.json`。发行包只包含 Forge，不含官方客户端或凭据。
- 未替换或重启用户当前客户端，未修改其个人配置、对话或独立插件数据；未执行真实 MSI 安装/卸载、远端速度/额度/账号权限测试、500K 输入或外部电脑操作。桌面测试使用隔离配置及无效本机模型地址，跳过资料导入；Windows 沙箱初始化提示未通过更改系统设置处理。本轮验证不替代真实提供商接受 Ultrafast 等运行条件。

## 0.5.1 自动标题修复（2026-11-09）

- 当前目标仍为 `26.1103.4239.0`，Forge API 保持 3。标题生成辅助模块原先与同版本官方包逐字节一致；失败来自后台任务整表覆盖 MCP 配置，丢失 Forge 通过启动参数注入的 `fast_canvas` transport。
- 从官方模块提取最小固定夹具，新增 3 项回归：保留 transport 的逐项禁用、只读应用例外及取消/配置读取失败处理、上游锚点缺失或重复时拒绝打补丁。Node 全量回归 **357 项通过，0 失败，0 跳过**；受限宿主阻止的 7-Zip/WinForms 用例在正常权限下执行同一套测试后通过。
- `scripts/check-native-metadata.mjs` 使用当前官方 `codex.exe`、独立临时 CODEX_HOME、本机 HTTP 模拟服务和真实 stdio MCP。原配置在发送模型请求前复现 `invalid transport`；修复后后台任务禁用 MCP、生成结构化标题、写入会话名称并发出 `thread/name/updated` 通知，普通对话仍能列出已连接的 MCP 工具。共两次本机模拟模型请求，不携带认证，临时目录自动清理。证据：`output/native-metadata-regression.json`。
- 发行前检查 UI 与 C# 启动器构建、MSI/ZIP 文件摘要和 payload 完整性；使用发行 payload 对固定官方包构建客户端，核验 ASAR 成员、块及 EXE 中的头摘要。详细结果记录于 `output/release-051-package-audit.json` 和 `output/release-051-client-integrity.json`。
- 未替换或重启用户当前客户端，未执行真实 MSI 安装/卸载、真实在线模型调用或标题在桌面上的视觉验收。升级后须完整退出并重新启动 Forge；不自动批量重命名既有对话。

## 0.5.0 本地验收（2026-11-09）

- 官方目标为 Windows x64 MSIX `26.1103.4239.0`，内部发行版 `26.1103.32239`，CLI `0.167.0-alpha.3.2`。从官方固定地址取得 1,061,531,069 字节包，核对 OpenAI.Codex 身份、发布者和有效签名；SHA-256 为 `9a5fdf536327ce471f9594b0ac6e369244ec3ebfd5e09ec5a66524575dbaa60c`。适配器绑定官方 ASAR、EXE、CUA globals 摘要，更新 26 个前端工厂、21 个分块及后端。
- Node 全量回归 354 项通过、0 失败、0 跳过；独立更新器 C# 27 项断言通过。证据：`output/forge-tests-result.json`、`output/forge-tests.tap`、`output/updater050-tests.log`。UI、启动器、准备程序和独立更新器构建通过；开发教程 create/validate/install/settings/command/pack/uninstall 完整流程通过。
- 隔离 Electron 客户端实际验证：冷启动左侧六个 Forge 插件入口、工具栏插件管理、完整视图/退出、搜索无匹配/重开/Forge 设置跳转均正常，渲染错误为 0。原生菜单和设置显示中文，Fast → Ultrafast 切换、Fast 插件配置保存后重开通过。证据：`output/playwright/nov09-navigation-result.json`、`nov09-ultrafast-result.json`、`nov09-fast-settings-result.json`。初始脚本对菜单关闭行为的错误假设已修正后重新验证。
- Windows 应用绑定通过官方 `@oai/sky` 在自有更新器窗口实际验证应用选择、激活、可访问性树、JPEG 截图、控件输入/清空与按钮点击。真实验收发现截图不是固定 PNG，已修复并补充 PNG/JPEG 回归。证据：`output/windows-cua-updater050.json`。未对外部应用执行文件修改，也未验证 Windows 10；本机为 Windows 11。
- 默认保留客户端内检查、下载、Windows Installer 安装流程。新增回归覆盖检查源不可用、下载失败、安装器启动失败/异常退出后的独立更新器回退；无匹配版本、成功、需重启成功及用户取消不会自动切换。真实 React 更新页面与本机模拟后端验证正常流程、三类失败、双重失败诊断及手动备用入口，错误为 0。证据：`output/playwright/update050-fallback-result.json`。安装器进程由测试替身模拟，未执行真实 MSI 安装/卸载。
- 独立更新器验证 HTTPS 来源、代理格式、Range 续传/完整重下、取消保留、摘要拒绝、增量链成本/重建/失败回退、ZIP 路径检查、插件兼容范围、便携版真实解包、指针备份/数据保留、同版本修复和准备锁互斥。桌面检查更新成功读取 GitHub 当前清单并拒绝向旧版降级；本地验收时 0.5.0 尚未发布；线上 0.5.0 自动升级安装未在此验收中执行。
- 使用正式 Forge payload 构建隔离客户端并核验 4,083 个文件、19,792 个 ASAR 成员和 19,827 个完整性块。最终 MSI/ZIP 逐文件、大小与摘要核验记录见 `output/release-050-package-audit.json`；发行包只包含 Forge，不含官方客户端或凭据。正式客户端、个人配置、对话和独立插件数据未修改。
- 真实提供商是否接受 Ultrafast、速度/额度/计费、远端 500K 输入、真实账号的浏览器与电脑操作授权未在此测试中验证；本地补丁不会替代这些条件。Ultrafast 仅为目录原生支持或用户明确配置支持的模型显示。保留原生受管策略、平台限制及 peer authorization。

## 0.4.4 搜索与插件启用修复（2026-11-04）

- **搜索根因与复现**：隔离客户端点击搜索正常，输入 `forge` 后复现 `TypeError: Cannot read properties of undefined (reading 'values')` 及“ChatGPT 遇到了问题”。新增 Forge 设置项进入原生命令菜单后，`xWQh` 的标题/图标查询仍只认识原生 slug。为该工厂添加精确摘要和两处映射补丁，当前适配器共固定 15 个前端工厂。
- **插件启用复现**：旧插件仅声明旧 Codex 版本，导入兼容新版的 ZIP 后仍处于暂存阶段；此时启用按钮原先校验旧清单并报不兼容。现在 UI 标明当前/待生效版本并禁用待更新插件的启用按钮，管理 API 返回 `PLUGIN_UPDATE_PENDING`。不提前执行新包或绕过权限/兼容校验，重启替换后可正常启用。
- `node scripts/run-tests.mjs`：0.4.4 全套 **339 项通过，0 失败，0 跳过**；三个新增回归先在修复前失败，修复后通过。`npm run build`、启动器编译与差异空白检查通过。受限宿主的嵌套 7-Zip/WinForms 启动失败后，在正常权限下执行同一套测试全部通过。证据：本地 `output/forge-tests.tap` 和 `output/forge-tests-result.json`。
- 实际 0.4.4 隔离 Electron 客户端验证搜索 `forge`、`设置`、无匹配字符串、关闭再打开、点击 Forge 设置结果及返回；星枢 0.2.1 停用、启用、打开面板通过，渲染错误为 0。证据：`output/playwright/search-plugin-native-fix-result.json`、`search-after-query.png` 和 `search-after-navigation.png`。
- 浏览器集成运行真实 ForgePanel、管理 API 和 ZIP，复现旧清单不兼容→导入兼容新版→“重启后启用”不可点击→宿主重新初始化→正常启用；设置、存储保留，权限重审与降级拒绝仍通过，页面错误为 0。文件选择器采用测试替身。证据：`output/playwright/plugin-overwrite-fix-result.json`。
- 隔离客户端固定官方 ASAR/EXE 构建和完整性验证通过：4,053 个文件、19,395 个 ASAR 成员、19,427 个块。证据：`output/release-044-integrity.json`。本机正式插件的只读检查显示星枢 0.2.1 已兼容且启用；本轮针对复现的暂存阶段误报修复，不把所有版本错误均归为同一原因。
- 本轮升为 Forge 0.4.4 / API 3，独立插件版本和官方客户端目标不变。未安装、重启用户当前客户端，未修改其对话或插件数据；未执行 MSI 安装/卸载或真实提供商请求。

## 0.4.3 独立插件覆盖升级与完整视图修订（2026-11-04）

- 本次保持 Forge `0.4.3`、API `3`、官方客户端 `26.1029.7803.0`，未更改独立插件工程或版本。新增 14 项覆盖安装回归；全套 **336 项通过，0 失败，0 跳过**。受限宿主最初阻止 7-Zip/WinForms 子进程，改在正常权限下运行同一测试集后全部通过。
- ZIP、7z、JSON 包和目录直接覆盖同 ID 插件，支持同版本修订；覆盖前旧插件继续可用。测试验证设置与存储保留、旧文件清除、启停状态、权限与网络范围重审、降级及不兼容/反向依赖拒绝、暂存篡改、暂存写入失败保留先前包、替换后状态写入失败回退且可重试。现有在线更新回归同时通过。
- Playwright 加载真实 ForgePanel 和管理 API，以原生文件选择器测试替身返回真实 ZIP，验证首次安装默认停用、启用、新版导入、宿主重新初始化后的升级结果、同版本权限变化与重审、网络范围显示及降级错误，页面错误为 0。证据：本地 `output/playwright/plugin-overwrite-result.json`，此项是浏览器集成验证，不等同于 Windows 文件选择器自动化。
- 在交接的独立 Electron/Codex/Forge 配置中，使用安装包内的 ForgeRegistry 导入已发布星枢 `0.2.1` ZIP（SHA-256 `b1c47a7f754c3ca3fec75a47fc3ed09625002a00705b48b0d12e691b655d7ab9`），对原验收候选做同版本覆盖。真实重启后指纹匹配正式包、插件保持启用、知识库连接和存储文件摘要不变。证据：`output/playwright/nexus-overwrite-native-result.json`；只使用预置虚构知识库。
- 完整视图的根因是原生侧栏隐藏后 Forge 启用悬浮入口回退，同时原生浮动聊天表面仍覆盖内容。样式仅匹配当前活动、可见且展开的 Forge 标签，隐藏这些入口及浮动聊天条；浏览器验证非活动/隐藏标签与工具栏不受影响。
- 实际窗口验证星枢和内置信息统计完整视图均无侧栏按钮/聊天条遮挡，退出后侧栏、插件入口与原生输入框恢复，页面错误为 0。证据：`output/playwright/forge-full-native-result.json`、`nexus-021-full-fixed.png` 和 `nexus-021-split-fixed.png`。Windows 沙盒初始化提示的环境限制仍存在，但不再覆盖完整插件面板。
- 发布前同版本 MSI/ZIP 重新打包并校验；没有安装或重启用户当前客户端。本轮不重复验证真实提供商请求、知识库写入功能或 MSI 实际安装卸载。

## 0.4.3 / API 3 适配阶段记录（2026-11-04）

- 官方目标：Windows x64 `OpenAI.Codex / 26.1029.7803.0`，Feed 发布标识 `26.1029.61003`。固定版本 MSIX 大小 1,052,222,680 字节，SHA-256 为 `19487892b7e27c74e75c6422088e91b35b4291ed485045f82a1984a13b22d128`，发布者签名为 Valid。原始 ASAR 与 EXE 摘要写入新适配器，五个历史适配器保留。
- `npm run build`、启动器编译和 `node scripts/run-tests.mjs` 完成：**322 项通过，0 失败，0 跳过**。新增回归覆盖 9 份 Fast 工厂副本、API Key/免认证及原生认证、加载中与受管禁用、CSP、冷启动作用域、切换对话、内置/外部标签、全宽/关闭、设置标题/图标/预加载/深链接，以及摘要或源码漂移时拒绝打补丁。
- 新版前端使用 Rspack。补丁在模块工厂内部运行，按固定源码范围和 SHA-256 定位；工作区显式保存工厂加载器，避免被组件内同名局部变量遮蔽。14 个前端工厂及后端补丁均已在真实官方源码上匹配，修改后的分块通过语法检查。
- 包内 `build-client.mjs` 对官方源生成隔离客户端，`verify-install.mjs` 检查文件、ASAR 成员/块、头摘要及 EXE 内嵌摘要；保持原生完整性检查与 fuses。安装包仅包含 Forge，MSI/ZIP 文件清单、版本及摘要另由包审计核对。
- **真实窗口验收**：在 `.tools` 下的独立客户端、独立 Electron/Codex 配置中，跳过资料导入，没有使用用户登录凭据。首次进入主页面、尚未打开设置时，六个左栏页面均能打开并加载内容；原生全宽及退出全宽正常。工具栏插件管理、Fast 设置深链接、原生设置导航、从设置返回主页面后的入口、Hello Forge 独立插件面板与关闭、新聊天导航后的记忆面板均已验证。页面检查未捕获渲染异常，截图及记录位于本地 `output/playwright/`。
- 测试环境曾在窗口出现前以 `0x80000003` 退出；完全未修改的官方文件复制到同一低完整性测试目录也能复现。正常权限目录中的官方版和 Forge 均可启动，因而没有修改应用安全检查来规避该环境问题。此前版本的桌面验收限制记录保留。
- 新版官方 `codex.exe` 的 localhost 模拟协议通过：三份指纹样本使用独立临时会话，未暴露模型工具、未继承项目指令，保留进行中的父会话；Sol 独立 500K 配置报告 475,000 可用窗口，Terra 与对照模型报告 258,400。Sol/Terra 普通与 Fast 切换均按预期发出请求，Fast 为 `priority`，模拟请求不带认证。
- **未覆盖**：真实服务商模型、费用/延迟和远端长上下文接收；已保存对话切换的真实桌面操作（由作用域回归覆盖）；MSI 实际安装/卸载。隔离配置提示 Windows 沙盒初始化未完成，未借此验证本地命令执行。适配阶段仅生成本地构建，没有安装、重启或修改用户当前客户端。
- 适配初期星枢 0.2.0 清单只声明旧客户端 `26.1027.6604.0`，在本版中会按兼容检查停用。已通知独立插件对话，后续已发布并验证 0.2.1，见本页最新修订记录；宿主未修改其工程或公开包。

## 0.4.2 / API 3（2026-11-04）

- `node scripts/run-tests.mjs`：**313 项通过、0 失败、0 跳过**；`npm run build`、Windows C# 启动器/准备程序编译、开发教程完整流程通过。受限环境中的 7-Zip 子进程启动/临时目录访问失败，因此实际压缩包回归使用不受限执行与仓库 `output` 下独立样例，未跳过用例。
- 真实 ZIP、7z 的根目录清单和外层目录包装均可直接安装，中文内容与源文件一致、默认停用。恶意 ZIP 的路径穿越、绝对/设备路径、符号链接、大小写重复、文件/目录冲突和 CRC 损坏均拒绝；多个插件、缺少清单、加密包、展开超过 20 MiB 同样拒绝且临时目录无残留。原 JSON 包导入保持兼容。
- 7-Zip Extra 26.05 从官方发布下载，对照官方资产 SHA-256 验证；随包提供未修改 x64 解压器、许可证和相同版本源码。程序只把解压结果输出到有大小限制的内存流，不接收落盘目标路径；普通文件由宿主验证后独占创建。
- SVG 图标验证覆盖受限路径契约、展开/折叠、重新挂载、点击派发和停用移除。使用独立 Nexus 0.2.0 ZIP、真实 ForgePanel/管理 API/preload 的浏览器流程验证导入后左侧三路径图标，菜单栏无星枢按钮；折叠后文字隐藏、18px 图标和 aria-label 保留；停用后入口消失，控制台 0 errors/0 warnings。
- 浏览器证据：`output/playwright/forge-042-sidebar.png`、`forge-042-sidebar-compact.png` 与 `forge-042-8K2fb7/evidence.json`。父页面使用测试侧栏，文件选择器返回固定样例包；不是当前用户客户端的实际菜单或原生选择器验收。
- `nexus.script` 必须配合 `nexus.read` 且不可同时声明 `network`；CSP 只增加 blob Worker，仍禁止 eval、连接外网、frame/object。独立插件对话负责 DataviewJS 的用户点击、只读快照、虚拟 DOM/图表、终止与输出限制；服务端/MCP 没有执行 JS 的接口。其生产包在真实宿主 CSP 下的验证由独立插件工程记录。
- 发布前核对 MSI 的 454 个文件、Portable ZIP 的 455 个文件与 450 个 payload 文件；包内补丁生成的隔离客户端通过 3,983 个文件、22,424 个 ASAR 成员和 22,459 个完整性块校验。独立插件、官方客户端和用户凭据均未混入 Forge 安装包。
- 本轮发布未安装或重启用户当前客户端，也未修改 GitHub 历史版本。原生桌面点击及 MSI 实际安装/卸载尚未验收。

## 0.4.1 / API 3 独立插件修订（2026-11-04）

- `node scripts/run-tests.mjs`：**304 项通过、0 失败、0 跳过**，包含 Windows C# 启动器/准备程序与真实 stdio MCP。`npm run build`、Windows 启动器/准备程序编译成功；开发教程 create/validate/install/settings/command/pack/uninstall 全流程通过。
- Nexus 界面、固定入口、内置清单和渲染依赖已移出宿主，内置插件恢复为九个；保留后端服务与 API 3。回归覆盖原生选择器取消、禁止插件提交根路径、只读权限拒绝、选择期间停用后拒绝、SDK connect/disconnect 参数与 TypeScript 正反例。
- 新增通用 JSON 插件包导入：默认停用、审阅启用、卸载保留设置；覆盖路径穿越、Windows 设备名、重复大小写路径、非法 base64、30 MiB JSON/20 MiB 解码/1000 文件上限和失败无残留。普通面板不能加载本地音视频；声明 `nexus.read` 时仅增加 `media-src data:`，仍禁止 frame/object。
- MCP 对真实外部 `homeftw.nexus` 的安装、启用、指纹与读写权限逐次验证，未安装、停用、文件篡改或卸载后隐藏并拒绝。更新匹配新增 0.4.0 → 0.4.1，兼容的 API 3 插件允许升级，固定旧版本的插件阻止不兼容更新。
- Playwright 使用真实 `ForgePanel`、管理 API 与最终独立 JSON 包，在隔离目录完成导入、默认停用、审阅权限、启用、打开面板派发、停用及卸载；最后只剩九个内置插件，控制台 0 errors/0 warnings。文件选择器用固定测试返回值，未操作用户插件目录。证据：`output/playwright/forge-041-YKLaKp/evidence.json`、`output/playwright/forge-041-plugins.png`。
- 独立插件工程交付的 `Nexus-0.1.0.forge-plugin.json` SHA-256 为 `48a1f4bf684c49da6f2eb441b376499da7c1de859034129558b36067a5c453a3`。对方工程记录 3/3 集成测试与真实 SDK/CSP/服务浏览器验收，详见该工程 `docs/EXTERNAL-VALIDATION.md`；没有把独立插件包纳入宿主发行内容。
- MSI 解包逐字节核对 448 个文件，便携 ZIP 核对 449 个文件，444 个 payload 文件逐项摘要一致；只有九个内置插件，没有独立 Nexus 包、Nexus 渲染依赖、官方客户端或凭据。包内补丁生成的隔离客户端通过 3,978 个文件、22,424 个 ASAR 成员和 22,459 个完整性块校验。详细摘要保存在本地产物 `output/release-041-package-audit.json` 与 `output/release-041-client-integrity.json`。
- 目标官方客户端仍为已验证的 `26.1027.6604.0`。本轮未安装或重启用户客户端；原生选择器实际窗口、当前会话桌面点击、MSI 真实安装/卸载和音视频设备播放未验收。下方 `0x80000003` 是此前隔离桌面启动的限制，不表示本次重新启动验证过。

## 0.4.0 / API 3 历史验证记录（2026-11-04）

- `node scripts/run-tests.mjs` 最终完整回归：**298 项通过、0 失败、0 跳过**，包含实际 Windows C# 启动器/准备程序测试和真实 stdio MCP 流程。首次完整运行发现准备程序仍限定 API 2，已修复为 API 3，并覆盖拒绝 API 1/2/4 的回归。
- `npm run build`、Windows 启动器/准备程序编译成功；TypeScript 正反例验证 Nexus 请求参数、必需修订、禁止目录连接和返回类型。开发教程 create/validate/install/settings/command/pack/uninstall 全流程通过。
- 主版本迁移覆盖 API 1/2 插件保留清单和数据、拒绝启用；更新器读取混合 API 1/2/3 历史并检查目标插件版本。可选能力协商覆盖未知能力、版本不匹配及服务停用/恢复；权限校验和结构化错误通过宿主、preload 与 SDK 回归。
- 当前客户端适配器的冷启动、切换对话和原生标签页测试加入 Nexus 页面。Nexus 的 21 项专项测试、真实服务浏览器联调及 420×900 深色/1440×1000 布局检查详见 [专项记录](NEXUS-VALIDATION.md)；交接的 15 个文件已逐项核对 SHA-256。
- 官方客户端目标仍为已验证的 `26.1027.6604.0`，沿用下方 0.3.4 的固定官方包和适配证据。未改动模型目录或指纹采样算法，不重新宣称真实提供商或长上下文验证。
- 本轮未安装、替换或重启当前客户端。此前官方版与适配版的隔离桌面启动均在窗口出现前以 `0x80000003` 退出；真实原生桌面点击、MSI 实际安装/卸载仍未验收。源码、浏览器与发行包校验不能替代这些检查。

## 0.3.4 验证记录（2026-11-04）

- 本次实际取得的官方 x64 MSIX 身份为 `OpenAI.Codex / 26.1027.6604.0`，签名为 Valid，大小 1,003,521,886 字节，SHA-256 为 `9a4f7a1c9b6240968cc9ba40181629f1b3fa30eba5cfa2dd3f4fdd848b25ae5d`。固定版本 URL 完整下载后摘要一致，Microsoft Store 目录的身份、大小与摘要也一致。包内应用版本为 `26.1027.51404`、构建号为 23880。
- Feed 报告 `26.1029.7803.0` / 发布标识 `26.1029.61003`，对应固定 MSIX URL 当前返回 404；因此仅声明支持已取得的 `26.1027.6604.0`，没有将 Feed 的较新版本冒充已验证包。
- 新增 `oct27b` 适配器，保留四个旧版；更新主页面工作区、侧栏、设置导航和 Fast 控件符号，后端继续使用经实际源码匹配的 `oct27` 参数入口。真实完整的五个 JavaScript 模块应用补丁后均通过语法检查。
- `node scripts/run-tests.mjs`：277 项通过、0 失败、0 跳过；`npm run build`、Windows 启动器/准备程序编译、教程 create/validate/install/settings/command/pack/uninstall 流程通过。升级匹配覆盖 0.3.0–0.3.3 及本地 0.3.3 修订 → 0.3.4，API 保持 2。新增回归涵盖新客户端设置、冷启动及切换对话后的八种 Forge 页面、Fast 权限限制和同版本升级。启动器缺陷先以真实 C# 用例复现，再验证按客户端版本与 payload 摘要重建、匹配时复用。
- 新版随包 CLI `0.166.0-alpha.5.1` + localhost 模拟 Responses 接口：指纹检测三份样本均成功，工具定义为 0，主任务指令及历史未泄露，原回合保持运行中。插件模型隐藏/恢复/停用、Terra Fast → 普通 → Sol Fast → Terra Fast 均通过；Sol 独立 500K 报告 475,000 可用窗口，Terra 保持 258,400。未访问真实提供商或使用真实凭据。
- 原生桌面点击尚未验收：客户端适配阶段的适配版与未修改的官方隔离副本均在可用窗口/CDP 页面出现前以 `0x80000003` 退出，完整 GUI 验证仍受限。源模块与组件回归不代表桌面点击通过。没有安装或重启用户当前客户端，也未执行 MSI 的真实安装/卸载。
- 正式 payload 构建的隔离客户端校验 3,971 个文件、22,424 个 ASAR 成员及 22,459 个完整性块。MSI 解包校验 430 个文件，Portable ZIP 校验 431 个文件，426 个 payload 文件逐项摘要一致；同版本 MSI 升级标记已核验，官方客户端及凭据文件为 0。此次客户端适配由本地 0.3.3 修订合入 0.3.4，保留 GitHub 历史版本及附件。
- REA 对包内 `package.json` 与 `early-bootstrap.js` 的分析证据为 `ev_c2ceaf2a9ccf1a6c31b107185a7a526d1a191638ad0edb5c8ea70e67b7ef73b6`；其余模块依赖具体源码及可执行回归核验，不将局部分析当作全应用验证。

## 0.3.3 模型配置验证（2026-11-03）

- “Fast 与模型配置”统一管理默认速度、Terra 补齐与模型隐藏。设置校验拒绝全部隐藏、重复或非法数组项，失败不覆盖旧值；停用与重新启用保留设置。启动时目录变化导致全隐藏会恢复默认列表并输出诊断，读取异常会清理继承的旧目录参数。
- `node scripts/run-tests.mjs`：266 项通过，0 失败、0 跳过；`npm run build`、Windows 启动器/准备程序编译、教程 create/validate/install/settings/command/pack/uninstall 流程通过。升级匹配覆盖 0.3.0、0.3.1、0.3.2 → 0.3.3，API 保持 2。
- Playwright 在独立 localhost 页面加载真实 Forge React 设置组件和隔离的 ForgeRegistry：模型勾选、保存后重载、恢复默认、最后一项保护、Terra 关闭导致空列表时禁止保存、速度持久化、停用提示、380px 深色布局通过；原生隐藏的内部模型未暴露。
- 真实随包 CLI + localhost Responses 模拟接口，从插件持久化设置生成目录和启动参数：隐藏 `gpt-6-sol` 后原生 `model/list(includeHidden:false)` 不返回该项，`includeHidden:true` 保留描述，已有会话仍能请求该模型；恢复默认后重新可选。Terra Fast → 普通 → Sol Fast → Terra Fast 四回合模型与档位准确，停用插件后 Terra 补齐消失、Sol 恢复可选且请求不带 priority。
- 沿用官方客户端 26.1027.3384.0 / Feed 26.1027.6604.0，未安装或重启当前客户端。浏览器组件验证不代表原生桌面点击验收；同版桌面进程此前的 `0x80000003` 启动限制仍未解除。没有真实凭据或付费请求，未验证服务商实际可用性、延迟或长上下文接收。

## Terra 前置验证（2026-11-03，现合入 0.3.3）

- 模型目录增加 `gpt-6.1-terra` 原生列表项和 `priority` / Fast 档位。已有描述保留自定义上下文、推理能力和服务档位；缺少时从兼容 Terra/Sol 描述补齐，在 Sol 的 500K 覆盖前取值，避免将该覆盖扩散到 Terra。推理档位依据[官方模型说明](https://developers.openai.com/api/docs/models/gpt-6.1-terra)，原生 Fast 配置依据[配置参考](https://developers.openai.com/codex/config-reference/)。
- `node scripts/run-tests.mjs`：260 项通过、0 失败、0 跳过；`npm run build` 通过。新增回归覆盖列表可见性、API 可用性、Fast 档位、原始文件不变、已有描述与档位保留、重复加载、Terra-only 目录及上下文隔离。
- 使用本机安装版随包 CLI 和 localhost 模拟 Responses 接口验证：`model/list` 返回可见 Terra 与 Fast；同一会话依次执行 Terra Fast、Terra 普通速度、Sol Fast、Terra Fast，请求模型与档位均匹配。Terra 使用兼容描述的 272,000 默认上下文，报告 258,400 可用窗口；没有自动扩大至 API 模型的最大窗口。没有真实凭据或付费请求，未验证提供商实际接收及延迟。
- 本机 0.3.2 的两个运行时文件与准备程序 payload 已备份更新，并同步文件清单和摘要；425 个 payload 文件以及 3,971 个安装文件、22,422 个 ASAR 成员、22,457 个完整性块校验通过。实际生成的模型目录与本地协议测试目录逐字节一致，用户 `config.toml` 和原模型缓存未修改。
- 此前没有重启当前客户端；新目录在下次完整启动时加载。验证覆盖原生模型列表协议和实际请求参数，尚未进行重启后的桌面菜单点击或真实服务商请求。此前保留源码版本 0.3.2 / API 2，现统一合入 0.3.3；GitHub 历史 0.3.2 附件未替换。

## 0.3.2 验证记录（2026-11-01）

- 官方稳定更新源：构建 `26.1027.6604.0`、发布标识 `26.1027.51404`。实际 x64 MSIX 身份为 `OpenAI.Codex / 26.1027.3384.0`，OpenAI 发布者签名为 Valid；包大小 1,004,631,986 字节，SHA-256 为 `d442a3d7d5c229f45e5e11995711ac2619c8dbc89e3fa2bc185287dc8db8e76e`。固定版本官方 URL 返回 200，大小与已验证包一致。
- 新增独立 `oct27` 适配器，保留三个旧版适配器。适配聊天工作区、布局登记、原生标签、设置导航与深链接、Fast 控件及改为 webpack 分块的本地后端启动模块。Forge、npm/lockfile、启动器、准备程序、四个适配器、九个内置插件、示例、组合包及开发文档统一为 0.3.2；Forge API 保持 2。
- `node scripts/run-tests.mjs`：257 项通过，0 失败、0 跳过。新版八项回归覆盖冷启动前后侧栏、切换对话、设置导航/深链接、Fast 与受管限制、原生参数保留及 Forge 参数注入；升级检查同时覆盖 0.3.0 → 0.3.2、0.3.1 → 0.3.2 及第三方插件兼容限制。旧版适配与此前按钮/指纹修复也在本轮覆盖内。
- `npm run build`、Windows 启动器/准备程序编译与教程 create/validate/install/settings/command/pack/uninstall 流程通过。适配阶段对已验证官方源构建隔离客户端，匹配八个原生补丁模块；3,971 个文件、22,422 个 ASAR 成员、22,457 个完整性块通过校验。打包后的主模块、工作区、设置页、设置可见性和后端五个模块通过语法检查，实际 ASAR 中存在工作区跨模块导入及后端配置注入。
- 新版随包 `codex-cli 0.166.0-alpha.5.1` 的本机模拟协议验证通过：三个独立指纹样本、零工具暴露、无主任务历史/项目指令混入，原回合保持运行；Fast 实际发送 `service_tier: priority`，6.1-sol 可用窗口 475,000，6-sol 保持 258,400，浏览器模式仍为 `STEPS_COMMANDS`。无真实凭据或付费请求，未测试远端接受真实 500K 输入。
- GUI 尚未验收：本次适配客户端和完全未修改的同版官方客户端，均在可用窗口/CDP 页面出现前以 `0x80000003` 退出。组件回归、语法和完整性验证不能代替真实桌面点击验证。没有安装、替换或重启用户正在使用的客户端。

## 此前按钮及指纹修复验证（2026-11-01）

- 主页面按钮根因：`26.1023.6123.0` 的聊天工作区位于 `app-primary-8eba40dc50b2.js`，旧适配只在 `app-initial` 的布局登记组件中记录侧栏作用域。新增主页面挂钩，通过共享模块导出使用同一侧栏状态；构建器核对八个实际修改模块，缺失任一模块即失败。
- 冷启动回归先复现旧挂钩无法定位聊天侧栏，再验证未访问设置时打开画布、待办、协作、技能、统计、记忆、插件管理和升级页面，并覆盖切换对话。该验证执行适配后的工作区入口及真实侧栏派发代码，原生 React 和窗口布局仍由测试替身提供。
- `node scripts/run-tests.mjs`：248 项中 247 项通过、0 失败、1 项 Windows 嵌套 WinForms 测试因受限宿主跳过；严格入口因跳过返回非零。随后单独执行 `node --test tests/forge-installer.test.cjs`，该项通过、0 跳过，合计 248 项均有通过证据。
- `npm run build` 成功。隔离客户端构建成功；`verify-install.mjs` 校验 3,964 个文件、22,332 个 ASAR 成员和 22,365 个完整性块。打包后的主模块、聊天工作区、设置页、设置可见性四个模块均通过 `node --check`，并核对跨模块导入与主页面挂钩已写入实际 ASAR。
- 随包 CLI `0.165.0-alpha.1.2` 与本机模拟 Responses 接口验证：三个独立临时会话均返回样本、工具定义数量均为 0、模型与思考强度匹配；主任务中的强制工具项目指令及历史均未进入采样请求，原回合保持 `inProgress`。仅五次本机无凭据请求，无真实付费调用。复现命令：`node scripts/check-information-probe.mjs <verified-codex.exe>`；报告写入 `output/information-probe-fresh-session.json`，测试自动清理临时配置。
- 原生桌面点击仍未验收：本次隔离客户端在可用窗口/CDP 页面出现前以 `0x80000003` 退出。不能将组件回归或打包验证当作真实桌面通过。
- 此阶段修复最初保留源码版本 0.3.1 / API 2，现合入 0.3.2；GitHub 历史 0.3.1 附件未替换。没有安装、替换或重启用户正在使用的客户端。

## 0.3.1 历史验证范围（2026-10-28）

- 官方 Windows 更新源报告构建 `26.1023.6621.0`。已校验官方 x64 MSIX 签名为 Valid、发布者及 `OpenAI.Codex` 产品身份；身份版本为 `26.1023.6123.0`，包大小 979,149,564 字节，SHA-256 为 `9890e869a0d40fc00f396ce48ba05dc45ccb8bb36d151dcd1a2ff23d270f2e4d`。版本固定下载地址与新适配器一致。
- 新增独立 `oct23` 适配器，保留两个旧版配置。对实际官方 ASAR 完成七个补丁点匹配，并解析验证修改后的 renderer、设置页与可见设置模块语法；可执行回归覆盖设置标题、折叠导航、原生懒加载跳过、深链接、图标、侧栏标签、宽度切换、Fast 与受管限制。
- `node scripts/run-tests.mjs`：246 项通过，0 失败、0 跳过。包括八项指纹回归、六项新版适配回归、0.3.0 → 0.3.1 更新及第三方插件兼容检查。`npm run build`、Windows 启动器/准备程序编译和教程 create/validate/install/settings/command/pack/uninstall 流程通过。
- 新版自带 `codex-cli 0.165.0-alpha.1.2` 与 localhost 模拟 Responses 接口复现了原来的 `lastTurnId` 故障及临时分支读取的空来源 ID。修复后 RPC 核心与完整检测子进程各采集三组回答，原测试回合保持 `inProgress`；取消/失败清理及三条进程管道释放通过回归。没有访问真实模型或使用账户凭据。
- 同一新版 CLI 的 Fast/500K 协议验证：发送 `service_tier: priority`，6.1-sol 可用上下文为 475,000，6-sol 保持 258,400，浏览器配置为 `STEPS_COMMANDS`。该验证不代表远端服务已接受真实 500K 输入。
- 使用正式 payload 和按准备程序规则解码 MSIX 路径的官方源构建隔离客户端，3,964 个文件、22,332 个 ASAR 成员及 22,365 个完整性块校验通过。MSI 解包核对 428 个文件、Portable ZIP 核对 429 个文件、424 个 payload 文件大小与摘要一致，官方客户端和凭据文件为 0。
- 本次新版 GUI 未完成实测：测试宿主中，Forge 隔离副本与完全未修改的官方隔离副本均在 `chrome.dll + 0x1549e0d` 以 `0x80000003` 提前退出，未进入可用 CDP 页面。原生 UI 的完成证据限于实际模块补丁/语法检查与可执行组件回归，不能把 0.3.0 的 GUI 测试当作新版运行通过。
- 发行包仍为未签名的 Forge-only MSI/Portable ZIP；没有安装、替换或重启用户正在运行的客户端，没有执行本次 MSI 的真实安装/卸载。

## 0.3.0 历史验证记录（2026-10-27）

- `npm run build` 与 Windows 启动器/准备程序编译成功。Forge、npm/lockfile、两个适配器、九个内置插件、SDK、示例及组合包统一为 0.3.0 / API 2；清单格式的 schemaVersion 单独管理。
- `node scripts/run-tests.mjs`：231 项通过，0 失败、0 跳过。新增版本一致性、API 1 插件迁移诊断及 API 1/2 混合发布列表回归。原生 IPC、DSH 导入、信息统计、记忆管理及 Windows 准备程序均包含在该套件内。
- 左栏信息卡使用真实 preload 组件与隔离模拟数据进行 Edge/Playwright 验证：深浅主题、展开/窄栏、账号区避让、不符红字、过期/未收录状态、点击/键盘、隐藏与小窗口；没有使用截图模拟数据冒充真实模型检测结果。
- 信息统计算法与三个指定上游对照，记忆管理的草稿/冲突与只读生成文件已验证；详细范围和来源见 [重写记录](REWRITE-2026-10-27.md)。独立 500K 在本地 Responses 模拟服务上验证 6.1-sol 为 475,000、6-sol 为 258,400；真实远端长输入和付费指纹检测未执行。
- 发布产物为 Forge-only MSI 与 Portable ZIP，附真实大小、SHA-256 和更新清单。安装包不包含官方客户端、Node、MSIX 或用户凭据。Forge EXE 与 MSI 未签名，不声称具有 Authenticode 或 Defender 声誉验证。
- 本次未在用户机器执行 MSI 安装/卸载，也未替换或重启当前正在运行的客户端。API 1 第三方插件需作者迁移至 API 2；0.2.x 首次升级须手动下载 MSI。

## 0.2.0 历史验证记录

- 自动回归：163 项全部通过；隔离副本与原仓库（提升权限以绕过 D:\Code\codex-forge\output 的测试 ACL）均为 163/163；独立运行 `tests/fixtures/bootstrap-runner.ps1` 的准备程序回归通过。协作专项覆盖“明确请求但未勾选时等待 Codex 手动审批、批准后开启、拒绝后保持关闭”、原生审批表单，以及协作要求和结果回写当前原生线程；还覆盖 wait_ms=0 立即轮询以及无 conversation.read 事件的窗口隔离，以及从 0.1.0 恢复的 Forge/协作页面基础视觉样式。其余测试涵盖画布/待办、协作/审批/会话路由、技能摘要、插件生命周期/权限/兼容/更新及准备程序路径与身份校验。本轮修复新增 4 条回归（MSI 落盘后再校验、适配器 patchSet、原生符号整词替换、DSH 运行时版本自探测）；`run-tests.mjs` 现在默认要求 skipped=0，受限宿主必须显式设置 `FORGE_ALLOW_SKIP=1`，跳过用例不再计入通过。
- Fast：修复启动开关未进入隔离渲染进程的问题；验证 API Key、无需登录提供商、受管限制、加载/注销与停用场景。
- 后端本地模拟请求：GPT-6.1-Sol 实际发送 `service_tier: priority`，读取 500,000 模型目录并报告 475,000 可用上下文；不调用付费模型服务。
- 浏览器配置：原生后端读到 `desktop.conversationDetailMode = STEPS_COMMANDS`。未登录 OpenAI 的隔离客户端已通过插件 API 打开内置浏览器并读取 Example Domain 页面。
- 官方客户端下载：准备程序按当前适配清单校验 962,865,293 字节包，SHA-256 与适配清单一致；准备程序的签名检查为 Valid；安装收据绑定稳定 payloadDigest，同版本内容变化会进入摘要目录而不会复用旧客户端。已完成安全解包、Forge 适配、全部文件校验并生成 ready 结果。临时工作区权限和超过 260 字符的路径已纳入修复。
- 原生界面：Fast 闪电图标恢复；统一设置深链接、原生右侧标签、输入草稿、会话标题、可折叠输出和浏览器派发实测通过。
- 生成的客户端：3,923 个文件、21,786 个 ASAR 成员和 21,818 个完整性块校验通过。
- 教程：从文档提取示例代码，实际完成 create / validate / install / enable / settings / pack / uninstall，并执行示例命令。
- 安装包内容由白名单和摘要清单审计，生成 per-user MSI 与 Portable ZIP，禁止捆绑官方 EXE、ASAR、Node、MSIX 和用户配置。
- 本地发行包使用 MSI/Portable 结构，不再生成自解压外层 `Setup.exe`；本地 `CodexForge.exe`、`CodexForgeBootstrap.exe` 和 MSI 未签名，正式发布前仍需可信 Authenticode 签名和 Defender 声誉验证。

外部 Claude Code、Grok Build、DSH 的模型可用性及付费请求取决于用户的 CLI 与提供商配置；本次发布使用模拟会话验证协议和审批分支，没有对全部真实外部服务发起计费请求。500K 配置读取正确不等于已实测服务端接受 500K 输入，Fast 请求参数正确也不等于承诺服务端延迟。

MSI/Windows Installer 的实际安装和卸载需要在不受限用户会话中执行；本地自动化不启动生成的 MSI。Portable ZIP 只做文件清单、字节数和 SHA-256 核验，不写注册表、不创建快捷方式。独立准备程序、摘要校验及原生客户端测试使用隔离目录，不影响正在运行的用户会话。
