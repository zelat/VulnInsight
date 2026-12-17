# Nessus MCP 只读报告服务

默认使用 [Nessus MCP Server 的上游模拟数据](https://github.com/Cyreslab-AI/nessus-mcp-server/tree/5b71a1cde23e4af88fd5d5465aa32b334be36f88)。连接真实 Nessus 后，`list_scans` 返回已存在的扫描 ID 和状态，`get_scan_results` 返回该记录按严重级别统计的插件条目数。服务只提供汇总查询。

## 配置真实 Nessus

在仓库根目录的 `.env` 填写这三个变量。Docker Compose 只将它们传给 `nessus-mcp` 服务。

```dotenv
NESSUS_URL=https://your-nessus-instance:8834
NESSUS_ACCESS_KEY=your-access-key
NESSUS_SECRET_KEY=your-secret-key
```

使用有权限查看所需扫描记录的凭据。实例地址需要能从容器访问，并通过 HTTPS 证书校验。三个变量全部留空时使用模拟模式。密钥保存在本地 `.env`，无需填进 Agent 的 MCP 配置。

如果 Nessus 证书由内部 CA 签发，可在 Compose 覆盖文件中为 `nessus-mcp` 只读挂载该 CA 的 PEM 文件，并将 `NODE_EXTRA_CA_CERTS` 指向容器内的 PEM 路径。

## 启动与检查

从仓库根目录执行以下命令。若要连同 VulnInsight 一起启动，可省略服务名。

```sh
docker compose up -d --build --wait nessus-mcp
curl -fsS http://127.0.0.1:8791/health
```

健康接口中的 `mode` 会显示 `mock` 或 `readonly`。接口反映 MCP 进程状态，首次查询时才验证 Nessus 连接和读取权限。

镜像从固定提交提取模拟数据，并用本目录的锁文件安装 MCP SDK 和 Zod。若无缓存构建报错，可先执行 `docker compose --progress plain build --no-cache nessus-mcp`，查看完整的 npm 错误。该命令只构建镜像。

## Agent 连接地址

传输方式为 **Streamable HTTP**。

| Agent 运行位置 | MCP 地址 |
| --- | --- |
| Docker 宿主机 | `http://127.0.0.1:8791/mcp` |
| 同一 Compose 网络中的容器 | `http://nessus-mcp:8791/mcp` |
| 另一台机器 | 先建立 SSH 转发，再使用 `http://127.0.0.1:8791/mcp` |

如果宿主机端口已被占用，在根目录的 `.env` 设置 `NESSUS_MCP_PORT` 并重建服务。Compose 网络中的容器仍使用内部端口 8791。

服务仅发布到宿主机回环地址。远程 Agent 可以在它所在的机器执行以下命令，用实际服务器地址替换示例地址，并保持 SSH 会话运行。

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8791:127.0.0.1:8791 user@your-server
```

仍需使用标准输入输出的本机客户端，可以将以下命令配置为 MCP 本地命令。启动前先构建镜像。

```sh
docker compose -f /绝对路径/VulnInsight/docker-compose.yml run --rm -T --no-deps nessus-mcp node /app/server.mjs --stdio
```
