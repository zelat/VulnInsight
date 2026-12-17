# 通用 MCP 示例服务

服务使用 Streamable HTTP，提供 `echo` 和 `current_time` 两个示例工具。容器独立于 VulnInsight 运行，不挂载工作区，不依赖业务 API 或数据库。示例无状态，不保存输入或会话，不需要数据卷。

## 启动与验证

从仓库根目录进入部署目录后执行以下命令。首次构建需要拉取 Node 24 Alpine 镜像并下载锁文件中的 npm 依赖。

```sh
cd deploy/mcp
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:8790/health
```

健康接口应返回 `{"status":"ok"}`。安装了 Node.js 22 或更高版本的宿主机还可以执行 `node --test smoke.test.mjs`，验证协议初始化、工具列表、两个工具的调用以及跨来源请求处理。

## 本机客户端

| 设置项 | 默认值 |
| --- | --- |
| 名称 | `vulninsight-mcp-demo` |
| 传输方式 | Streamable HTTP |
| MCP 地址 | `http://127.0.0.1:8790/mcp` |
| 认证 | 无，仅供本机使用 |

客户端需在同一宿主机运行并允许本地 HTTP。浏览器直接打开 `/mcp` 会收到 HTTP 405，服务按请求处理 MCP POST 消息。检查运行状态请访问 [健康接口](http://127.0.0.1:8790/health)。启动容器不会修改工作台的 MCP 配置。

## 配置和维护

默认配置可直接使用。需要调整时，在本目录将 `.env.example` 复制为 `.env`，修改 `MCP_PORT`（宿主机端口）或 `MCP_TIMEZONE`（时间查询使用的时区），再执行 `docker compose up -d --wait`。更改端口后同步修改客户端地址，测试时运行 `node --env-file=.env --test smoke.test.mjs`。

服务仅发布到宿主机的 `127.0.0.1`，使用独立的桥接网络、非 root 用户、只读根文件系统和临时目录。容器日志按每个文件 10 MB、最多 3 个文件轮转。Docker 重启时会自动恢复此前运行的服务。

- 查看日志用 `docker compose logs --tail 100 mcp`。
- 修改 [server.mjs](server.mjs) 后用 `docker compose up -d --build --wait` 重新构建并启动。
- 停止并移除本示例的容器和网络用 `docker compose down`。
