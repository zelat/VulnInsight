# Nessus MCP 模拟报告服务

本服务使用 [Nessus MCP Server 的上游模拟数据](https://github.com/Cyreslab-AI/nessus-mcp-server/tree/5b71a1cde23e4af88fd5d5465aa32b334be36f88)，提供只读的 `list_scans` 和 `get_scan_results`。镜像仅包含示例数据和读取接口，无法连接真实 Nessus 或启动扫描。首次构建镜像需要访问 GitHub 和 npm。

## 启动与检查

从仓库根目录执行以下命令。若要连同 VulnInsight 一起启动，可省略服务名。

```sh
docker compose up -d --build --wait nessus-mcp
curl -fsS http://127.0.0.1:8791/health
```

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
