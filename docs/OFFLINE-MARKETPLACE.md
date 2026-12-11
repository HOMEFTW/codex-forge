# 随客户端附带的独立插件

0.10.0 内置市场提供星枢 Nexus 0.4.1 和 Codeg 技能包 0.2.1（均为 API 7，支持 Forge 0.9.x 和 0.10.x）。ZIP 随 MSI 与便携包保存在 `dist/fast-extension/marketplace/packages/`，仅在用户点击安装时导入，首次安装保持停用，审阅权限后启用。Forge 首次准备官方客户端仍需要网络。

市场从本地目录读取 `offlinePackage`，校验路径、字节数、SHA-256、包内身份、版本、兼容范围、依赖和更新来源，再交给既有插件安装流程。外部 HTTPS 目录无法声明本地包或冒充 `bundled` 来源。星枢保留自己的 GitHub 更新源；Codeg 可导入兼容新版 ZIP 覆盖升级。

维护时先构建独立插件，再冻结已验证的发行件：

```sh
node scripts/update-offline-marketplace.mjs <plugin.zip>
npm run build
```

脚本仅接受目录中已登记的插件 ID，按真实清单更新目录并复制 ZIP；不会安装插件。打包后核对载荷、MSI 和便携 ZIP 中的目录、包摘要，并用隔离插件目录验证安装。独立插件源码继续由各自项目维护，市场中的副本不会自动跟随线上发行变化。
