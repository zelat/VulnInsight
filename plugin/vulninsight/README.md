# VulnInsight 工作台

在 DeepSeek Harness Web 侧栏添加「项目管理」和「项目监控看板」。独立插件使用 DSH 的工作台所有者会话，页面和 API 由 DSH 在同一端口提供。每次请求都由 DSH 验证，无需另设账号密码。

## 安装 npm 包

在 DSH Web 的「插件 → 添加插件」中输入 `vulnsight-projects-0.3.0.tgz` 的本机绝对路径，安装后点击「立即启用」。请将安装包保留在固定位置。已安装旧版时先卸载旧版。

也可在其他 Node.js 项目中运行 `npm install ./vulnsight-projects-0.3.0.tgz` 安装 `@vulnsight/projects`。这条命令只安装包，DSH 工作台仍需在插件管理器中启用。

## 安装独立目录

1. 使用 Node.js 24 和 pnpm。在用户主目录等不含项目 `.env` 的目录运行 `npx @deepseek-ai/dsh@0.3.0-rc.4 web`。使用终端输出的完整本机链接打开工作台。
2. 在「插件 → 添加插件」输入独立包解压后的 `vulninsight` 目录绝对路径。目录中应同时包含 `package.json` 和 `runtime/`。点击「安装 → 立即启用」。DSH 会链接该目录，请保留它。
3. 在已认证的工作台直接打开「项目管理」或「项目监控看板」。旧版默认管理员的项目会保留。插件不提供单独的登录、注册和退出功能。使用 AI 对话还需在 DSH 中配置模型。

独立包默认将数据库和项目文件存放在 `$DSH_HOME/vulninsight`，未指定时使用 `~/.dsh/vulninsight`。不包含原项目数据。要使用现有数据，可在启动 DSH 前将 `VI_PORTAL_DB` 和 `VI_WORKSPACE_ROOT` 分别设为现有数据库和工作区的绝对路径。避免同时运行另一套管理同一数据库的服务。

## 从源码构建

在 VulnInsight 根目录运行 `npm ci` 后执行 `npm run pack:plugin`，生成 `plugin/dist/vulnsight-projects-0.3.0.tgz` 和独立目录 `plugin/dist/vulninsight`。该目录包含 React 页面、API 和运行依赖，复制到其他目录也可使用。源码目录 `plugin/vulninsight` 依赖仓库已安装的依赖及构建产物，默认沿用 `server/data`。旧版已链接源码的用户可在构建后重启 DSH。

项目专用的 `npm run dev` 和 `npm start` 仍由启动脚本提供外部门户和登录。配置 `portalOrigin` 或设置 `VI_PORTAL_ORIGIN` 时插件不会启动内置服务。
