# 待适配的官方包

这里的清单只用于验证桌面适配的输入包，不参与安装器、构建器或更新器的版本选择。正式适配器在 `adapters/` 中。

在仓库根目录运行（将 `<MSIX>` 换成下载文件的路径）：

```powershell
powershell -NoProfile -File scripts/check-adapter-package.ps1 -Package "<MSIX>" -Baseline compatibility/candidates/26.1117.4957.0.json
```

脚本以仓库中的清单为基准，只读检查 Authenticode 签名和发布者、MSIX 身份及架构、文件大小与 SHA-256。即使同一发布者签名有效，版本错误也会被拒绝。

26.1117.4957.0 的桌面验收仍需在该版本的隔离构建中进行：冷启动后先从左侧打开信息统计，再从工具栏打开插件管理，最后从设置导航和搜索进入 Forge 设置。每一步都须在同一窗口看到对应页面。通过包校验不能替代这些点击测试。

2026-11-23 已用同一个 Playwright 脚本运行正反对照。基于 26.1111.2228.0 的 Forge 0.7.3 在未访问设置时点击「信息统计」通过；26.1117.4957.0 的未修改原包能进入 Codex 工作区，左侧应用导航宽 52 CSS 像素，符合旧版 Forge 的侧栏定位条件，未提供 Forge 按钮。新版本的 Forge 构建尚未执行这项验收。测试入口、控件树和截图见本地 `output/nov23-embedded-acceptance.md`。

2026-11-23 已用同一个 Playwright 脚本运行正反对照。基于 26.1111.2228.0 的 Forge 0.7.3 在未访问设置时点击「信息统计」通过；26.1117.4957.0 的未修改原包能进入 Codex 工作区，左侧应用导航宽 52 CSS 像素，符合旧版 Forge 的侧栏定位条件，未提供 Forge 按钮。新版本的 Forge 构建尚未执行这项验收。测试入口、控件树和截图见本地 `output/nov23-embedded-acceptance.md`。
