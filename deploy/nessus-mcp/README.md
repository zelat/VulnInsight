# Nessus MCP 离线模拟容器

此配置固定到 [Nessus MCP Server 的上游提交 5b71a1c](https://github.com/Cyreslab-AI/nessus-mcp-server/tree/5b71a1cde23e4af88fd5d5465aa32b334be36f88)。容器使用上游的模拟数据，运行时关闭网络并清空 Nessus 连接变量。首次构建镜像需要访问 GitHub 和 npm。

## 构建与验证

从仓库根目录执行以下命令。根目录的 Compose 配置也可以同时启动 VulnInsight 和 Nessus MCP。

```sh
docker compose config --quiet
docker compose build nessus-mcp
docker compose run --rm -T --no-deps nessus-mcp node /app/healthcheck.mjs
```

验证命令完成 MCP 握手和工具列表查询。返回状态码 0 表示通过。

## 在宿主机的 DSH 中使用

在「添加 MCP 服务器」中选择「本地命令」。可执行文件填 `docker`，将下面各行依次作为参数，并替换 Compose 文件的绝对路径。

```text
compose
-f
/绝对路径/VulnInsight/docker-compose.yml
run
--rm
-T
--no-deps
nessus-mcp
```

DSH 每次连接时按需启动容器，使用标准输入输出交换 MCP 消息。容器无需提前启动，也无需设置环境变量或填写 HTTP 地址。运行 DSH 的本机账户需能调用 Docker。

VulnInsight 主应用容器没有挂载 Docker 套接字。上面的命令适用于运行在宿主机上的 DSH。
