# VulnInsight

工作台使用 [DeepSeek Harness Web](https://github.com/deepseek-ai/deepseek-harness) 和本地插件 `@vulnsight/projects`。DSH 负责侧栏、会话和设置。项目管理与监控看板使用原有 React 页面、Express API 和 SQLite 数据。

## 安装与部署

### 使用 Docker Compose

从仓库根目录运行。需要 Docker Engine 或 Docker Desktop，以及 Docker Compose v2 和 Buildx 插件。构建阶段会安装 Node.js 依赖并生成应用产物。

```sh
test -f .env || cp .env.example .env
docker compose up -d --build --wait
docker compose ps
```

启动前可在根目录 `.env` 设置 `SESSION_SECRET` 和 AI 模型凭据。容器使用自己的数据路径，默认将 SQLite、项目工作区和 DSH 配置保存在 Compose 的 `app-data` 卷中。首次启动使用新数据库，项目列表为空。本机直接运行的项目数据不会自动导入。

默认访问 [VulnInsight 工作台](http://127.0.0.1:3080/)，API 端口为 8787。如果本机已经运行一套，启动时可以换用其他端口，例如 `PORT=18787 DSH_WEB_PORT=13080 docker compose up -d --build --wait`。Docker 仅发布宿主机回环地址。首次登录与下文的本地部署使用同一套账号初始化规则。

同一 Compose 文件也启动 [Nessus MCP 服务](deploy/nessus-mcp/README.md)。镜像以 [Cyreslab-AI/nessus-mcp-server](https://github.com/Cyreslab-AI/nessus-mcp-server) 原版为基础，保留全部原版工具并新增本地 `.nessus` 策略文件的 SSH 凭据与漏洞发布日期筛选修改工具，通过 Streamable HTTP 提供 MCP 接口，默认使用模拟数据。在根目录 `.env` 配置 `NESSUS_URL`、`NESSUS_ACCESS_KEY`、`NESSUS_SECRET_KEY` 后连接真实 Nessus；使用自签名证书时可设置 `NESSUS_ALLOW_SELF_SIGNED=true`。策略文件目录通过 `NESSUS_POLICY_HOST_DIR`（默认 `./policies`）挂载到容器 `/app/policies`，需允许容器内 uid 1000 读写。宿主机上的 Agent 使用 `http://127.0.0.1:8791/mcp`，同一 Compose 网络中的 Agent 使用 `http://nessus-mcp:8791/mcp`。DSH 工作台默认不自动注册 nessus-mcp，可在工作台 UI 的「连接器/MCP」中手动添加；设置 `NESSUS_MCP_AUTO_REGISTER=true` 可改为启动时自动注册（使用 `NESSUS_MCP_URL`）。`vuln-patch-mg` 技能的说明会随工作台加载，使用策略 4 进行当日截止日期校验；流程和发布要求见 [技能说明](skills/vuln-patch-mg/SKILL.md)。

执行 `docker compose logs -f` 查看日志，使用 `docker compose down` 停止并保留数据卷。更新代码后重新执行 `docker compose up -d --build --wait`。

#### 初始化或重置容器部署

在仓库根目录运行 [init.sh](init.sh)。脚本先构建镜像，再重建并启动根目录 Compose 中的所有服务，等待健康检查通过后显示状态。

```sh
./init.sh                             # 重建镜像并启动，保留数据（MCP 开关取 .env，默认不自动注册）
./init.sh --reset-data --no-cache       # 重置数据并禁用镜像构建缓存
./init.sh --ui-mcp                      # 关闭 nessus-mcp 自动注册，改由工作台 UI 管理
./init.sh --auto-mcp                    # 启用 nessus-mcp 自动注册
```

**`--reset-data` 会删除当前 Compose 项目的数据卷**，包括数据库、账号、项目文件及 DSH 会话和设置。请先备份需要保留的数据。脚本只操作根目录 Compose 管理的资源，仓库里的 `.env` 和本机直接运行时的 `server/data` 会保留。重置后使用初始管理员账号登录，项目列表为空。

如果用了自定义 `COMPOSE_PROJECT_NAME` 或端口，运行脚本时请带上部署时的同一组环境变量。

### 1. 准备本机运行依赖

建议在 Linux 或 Windows WSL2（Ubuntu）上运行。应用用户需要对数据目录有读写权限。

| 依赖 | 用途 |
| --- | --- |
| Git | 克隆或更新项目代码 |
| Node.js 24.22.3 或更高的 24.x 版本，以及随附的 npm | 工作台、API、前端构建 |
| DeepSeek API Key 或已配置的 DSH 模型凭据 | 使用 AI 协作时需要 |
| pnpm | 可选。通过 DSH 插件管理器安装 npm 插件时使用 |
| Docker Engine 和 Docker Compose v2 | 可选。运行仓库内独立的 MCP 示例服务时使用 |

在仓库根目录运行 `npm ci`，会按 `package-lock.json` 安装前端、API 和项目锁定的 DeepSeek Harness。数据库使用 Node.js 内置的 `node:sqlite`，无需安装数据库服务或全局 DSH。保留开发依赖以便构建前端和服务端，`npm start` 也会使用其中的 `concurrently`。

在 Ubuntu 上可通过 `sudo apt update && sudo apt install -y git curl` 安装 Git 和 curl。已有 nvm 时可执行 `nvm install 24` 和 `nvm use 24`，再用 `node --version` 确认满足上述版本要求。

### 2. 获取代码与配置

```sh
git clone https://github.com/zelat/VulnInsight.git
cd VulnInsight
node --version
npm --version
npm ci --include=dev
test -f .env || cp .env.example .env
```

编辑仓库根目录的 `.env`。项目也会读取 `server/.env`，同名变量优先使用启动进程的环境，其次是 `server/.env`。

| 配置 | 填写说明 |
| --- | --- |
| `SESSION_SECRET` | 换成自己的随机密钥。可运行 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 生成 |
| `DEEPSEEK_API_KEY` | 使用 DeepSeek 模型时填写。已有 DSH 模型凭据可以继续使用。暂时只用项目管理时可以留空 |
| `DEEPSEEK_BASE_URL` | 使用自定义模型服务地址时填写 |
| `DSH_HOME` | 独立项目页和普通账号的 SDK 对话使用。需要时填可写的绝对路径，例如 `/home/alice/VulnInsight/server/data/dsh-sdk`。只用 DSH Web 工作台时将示例占位路径清空 |
| `DSH_PROFILE` | SDK 配置档案，默认 `sdk` |
| `DSH_WEB_HOME` | Web 工作台的配置与会话目录，默认 `server/data/dsh-web`，启动时自动创建 |
| `DSH_WEB_PORT` / `PORT` | 工作台和 API 端口，默认分别为 3080 和 8787，需使用不同端口。开发时还需空出 5173 |
| `DB_PATH` / `WORKSPACE_ROOT` | SQLite 文件及项目工作区目录。默认分别位于 `server/data/vulnsight.db` 和 `server/data/workspaces`。迁移到其他磁盘时建议填写绝对路径 |

### 3. 启动与检查

开发时执行 `npm run dev`，同时启动 DSH、API 和 Vite。按构建产物部署时，在仓库根目录执行以下命令，API 会一并提供静态页面。

```sh
npm run build
npm start
```

浏览器打开 [VulnInsight 工作台](http://127.0.0.1:3080/)。全新数据库的初始账号为 `admin`，初始密码为 `Admin@12345`。首次使用该密码进入工作台时，按提示设置至少 12 位的新密码。新数据库的项目列表为空。已有数据库保留原账号和项目。普通账号登录后进入个人项目管理。

在另一个终端验证 API 和工作台。默认端口下 API 健康接口返回包含 `"ok":true` 的 JSON，工作台在未登录时返回 HTTP 303 跳转到登录页。

```sh
curl -fsS http://127.0.0.1:8787/api/health
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3080/
```

### 4. 部署到另一台机器

在服务器端执行相同的安装和构建步骤。工作台和 API 仅监听服务器的 `127.0.0.1`。从另一台电脑使用 SSH 端口转发，需同时转发工作台和静态页面所在的 API 端口。以下示例使用默认端口，在浏览器所在电脑执行。

```sh
ssh -N -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:3080:127.0.0.1:3080 \
  -L 127.0.0.1:8787:127.0.0.1:8787 user@your-server
```

保持 SSH 会话运行，然后在本机打开 [VulnInsight 工作台](http://127.0.0.1:3080/)。修改了端口时，转发规则和浏览器地址也要使用对应端口。

前台运行时按 Ctrl+C 停止。长期运行可用 systemd 管理 `npm start`，将工作目录设为仓库根目录，并让服务账户的 `PATH` 包含 Node.js 和 npm。更新前停止服务并备份数据库、项目工作区、DSH 数据目录和 `.env`。更新代码后重新执行 `npm ci --include=dev` 和 `npm run build`，再启动服务。

## 集成方式

[harness/client.js](harness/client.js) 将两个入口注册到 DSH 的 `sidebar.panellist` 和 `main`。主面板通过 iframe 载入项目页面，使用独立来源并跟随 DSH 主题。开发时项目页端口为 5173，构建后使用 API 端口（默认 8787）。保留独立项目页与原有深链接。原连接器页面已移除，旧链接显示项目管理，已有数据保留。

[harness/launch.mjs](harness/launch.mjs) 在启动时生成专用的 `vulnsight` 配置档案并加载插件。修改插件后需重启工作台。DSH Web 使用 `DSH_WEB_PORT`（默认 3080）及 `DSH_WEB_HOME`（默认 `server/data/dsh-web`）。工作台内的「AI 协作」使用 DSH Web 的会话和设置。独立项目页和普通账号使用原有的 SDK 会话及 `DSH_HOME`、`DSH_PROFILE` 配置。项目数据库默认位于 `server/data/vulnsight.db`。

## 本地 MCP 示例

[独立的 Docker Compose 服务](deploy/mcp/README.md) 提供文本回显和时间查询，可用于验证本机 MCP 客户端连接。它与工作台分开启动，默认地址为 `http://127.0.0.1:8790/mcp`。

## 项目工作区

每个项目使用独立的 UUID 目录，默认位于 `server/data/workspaces/<项目 ID>/`。相对路径配置 `WORKSPACE_ROOT` 以 `server/` 为基准。项目内 AI 协作与文件管理使用同一目录。改名不改变目录，项目同名也不会共享文件。

工作台侧栏隐藏工作区列表。在「项目管理 → 项目详情 → AI 协作」中，DSH 原生对话显示在项目标签栏下方。可直接切换「项目概览」「版本列表」或当前版本。使用会话下拉框切换项目历史会话，点击「＋ 新建对话」开始新会话。

在工作台「AI 协作」顶部选择版本。每个版本有独立的流程会话，手动新建的对话也只在该版本中显示。工作台为未命名的会话设置标题，保留手动修改的标题。升级前未绑定版本的历史对话仍保留在 DSH 工作区。

在「版本列表」启动、暂停或继续当前版本的流程。流程只整理已有报告、补丁和验证记录，不自动扫描、远程安装或复扫。流程状态记录控制请求，实际结果请查看对应版本的 DSH 对话。

DSH 每轮更新项目基本信息、进度、测试环境地址、版本列表、当前版本的文件清单、已入库的扫描摘要、补丁关联和变更历史。项目快照不包含 SSH 用户名和密码字段，请勿在备注中填写凭据。地址含 IPv4 或 IPv6 时会提取 IP，域名保留在 `host` 字段。快照排除 URL 内嵌凭据、查询参数、文件正文和其他对话内容。快照超过 32,000 个字符时会缩短列表，并标记原有条数。

## 独立插件

在已安装依赖的仓库根目录执行 `npm run pack:plugin`，安装包输出到 `plugin/dist/`。构建在临时目录中使用当前前后端源码，不会覆盖主应用的构建产物。安装方式见 [插件说明](plugin/vulninsight/README.md)。

## 项目版本

在项目详情点击「新建版本」填写版本号和说明。打开项目默认选择最新创建的版本，可在顶部「当前版本」下拉框或「项目概览」中的「版本管理」卡片切换。项目列表支持搜索历史版本号。每个项目内版本号唯一，改名保留关联，只有不含记录、文件及发布历史的空版本可删除。

- 新建版本时，系统在项目工作区创建报告和补丁目录 `versions/<版本 ID>/reports/` 和 `versions/<版本 ID>/patches/`，不同版本允许同名文件。
- 原项目已有的版本号和根目录文件沿用原路径。缺少版本号的历史文件归在「历史未标记」，可在版本管理里重命名。项目级工具直接写入根目录的文件也使用这个原目录分组。
- 每个版本有独立的漏洞处理流程，新版本从「漏洞扫描」开始。「版本列表」显示各版本的流程状态，切换版本可更新当前版本的阶段并查看它的报告和补丁。发布会推进所选版本的流程阶段，并更新项目监控看板中的项目状态。

DSH 通过 MCP 和 Skill 将生成的报告和补丁写入对应版本的目录后，进入「项目详情 → 版本列表」或切回窗口即可读取文件。停留在该页时可点击「刷新详情」。查看、下载、删除、关联和发布文件选择均跟随当前版本。每份报告占一行，未关联的补丁单独列出。点击文件名预览，选择「关联补丁」建立对应关系。解除关联会保留两个文件。

扫描日期优先显示原始记录的开始日期，缺失时使用结束日期。工具名称取自对应的历史记录。缺少信息时显示「—」，可点扫描工具旁的编辑按钮补填日期和工具名称。手动填写的值优先显示，留空后恢复原始记录的值。

详情接口返回 `productVersions` 与 `selectedVersionId`。通过 `GET /api/user/projects/detail?id=<项目 ID>&versionId=<版本 ID>` 切换版本。版本管理使用 `POST /api/user/projects/versions/create`、`update`、`delete`，字段为 `projectId`、`number`、`description`，更新和删除需传 `versionId`。使用 `POST /api/user/projects/versions/stage` 更新独立版本的流程阶段，请求字段为 `projectId`、`versionId` 和 `pipelineStage`。文件操作和发布请求应传 `versionId`，仅有一个版本时兼容原有请求。
