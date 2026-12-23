# Nessus MCP 服务

镜像以 [Cyreslab-AI/nessus-mcp-server](https://github.com/Cyreslab-AI/nessus-mcp-server/tree/5b71a1cde23e4af88fd5d5465aa32b334be36f88) 原版源码为基础，保留全部原版工具：`list_scan_templates`、`start_scan`、`get_scan_status`、`get_scan_results`、`list_scans`、`get_vulnerability_details`、`search_vulnerabilities`，并新增用于修改本地 Nessus 策略文件（`.nessus`）的工具：`inspect_nessus_policy`、`modify_nessus_policy`、`validate_nessus_policy`，以及列出自定义策略的 `list_policies`。

`start_scan` 除内置 `scan_type`（`basic-network-scan`、`web-app-scan`、`compliance-scan`）外，还支持通过 `policy_id` 或 `policy_name` 直接使用 Nessus 实例中的用户自定义策略（如 `ISA62443VA_04`）：先用 `list_policies` 查询策略 ID/名称，再调用 `start_scan(target, policy_name=..., product_name=..., version=...)`。`compliance-scan` 的内置模板匹配候选已包含 `compliance`（对应 "Policy Compliance Auditing" 模板）。

`start_scan` 必须同时传入 `product_name` 和 `version`，创建的 Nessus 扫描任务名称固定为两者直接拼接的 `product_name + version`，不会附加策略名、目标地址、时间戳或分隔符；任一参数缺失时拒绝创建任务。

原版服务使用 stdio 传输，容器内通过 [supergateway](https://github.com/supercorp-ai/supergateway) 桥接为 Streamable HTTP（`/mcp`），并提供 `/health` 健康检查。未配置 Nessus 凭据时使用原版的模拟模式，三项凭据全部配置后连接真实 Nessus。

## 版本补丁流程

`vuln-patch-mg` 在每轮扫描前调用 `refresh_patch_policy_dates`，只修改实例中策略 4 的已有日期上限。该工具要求策略返回可编辑的动态过滤器及模板 UUID，并校验写入后的过滤器。按上海日期计算，截止日期调整为前一天，严格小于时使用当日。未识别的结构、重复或缺少上限、模拟模式和写入回读不一致都会中止流程。策略 4 仅配置发布日过滤器时 `modified_through` 返回 `null` 属正常，已配置的截止上限必须全部等于前一日。

对单台设备使用 `get_scan_results` 的 `include_evidence=true` 可获取认证状态、路径和版本证据。工作台在启动时注册 nessus-mcp，使用 NESSUS_MCP_URL 或本机映射端口，Compose 采用内部服务地址。

## 配置真实 Nessus

在仓库根目录的 `.env` 填写以下变量。Docker Compose 只将它们传给 `nessus-mcp` 服务。

```dotenv
NESSUS_URL=https://your-nessus-instance:8834
NESSUS_ACCESS_KEY=your-access-key
NESSUS_SECRET_KEY=your-secret-key
```

使用有对应权限的凭据。实例地址需要能从容器访问。三项变量留空时使用模拟模式。密钥保存在本地 `.env`，无需填进 Agent 的 MCP 配置。

Nessus 使用自签名证书时，可设置 `NESSUS_ALLOW_SELF_SIGNED=true` 关闭证书校验；默认为空，严格校验证书。如果是内部 CA 签发，也可以在 Compose 覆盖文件中为 `nessus-mcp` 只读挂载该 CA 的 PEM 文件，并将 `NODE_EXTRA_CA_CERTS` 指向容器内的 PEM 路径。

## Nessus 策略修改工具

将待修改的 `.nessus` 策略文件放到宿主机策略目录（默认 `./policies`，可用 `NESSUS_POLICY_HOST_DIR` 指定），Compose 会挂载到容器 `/app/policies` 并设置 `NESSUS_POLICY_DIR=/app/policies`。Nessus 中的自定义策略可通过 `GET /policies/{id}/export` 导出为 `.nessus` 文件（见下方“导出 Nessus 实例中的自定义策略”）。容器以 uid 1000（`node`）运行，且根文件系统只读，因此宿主机目录需要允许该用户读写，例如：

```sh
mkdir -p policies
sudo chown 1000:1000 policies
```

三个工具均支持传入 `policy_paths`（文件或目录数组，目录递归扫描 `.nessus`/`.xml`/`.policy`）或 `policy_dir`；两者都省略时使用 `NESSUS_POLICY_DIR`。

- `inspect_nessus_policy`：解析并报告策略结构、SSH 用户名/密码节点位置（密码只返回掩码和存在性）、漏洞发布日期筛选配置，不修改文件。
- `modify_nessus_policy`：支持 `ssh_username`、`ssh_password`、`vuln_publication_date_start`、`vuln_publication_date_end`（`YYYY-MM-DD`，起止日期需同时提供且起始不晚于结束）、`backup`（默认 `true`）、`dry_run`（默认 `false`）。SSH 凭据写入官方 `PluginsPreferences` 节点，密码写入时设置 `<Policy passwordsType="Clear Text">`；日期筛选写入官方 Dynamic Plugins 结构，属性为 `vuln_publication_date`，起始使用 `greater than`、结束使用 `less than`。已有 SSH/日期节点会被原地更新，不会删除或改动其他配置项。
- `validate_nessus_policy`：校验 XML 合法性、`NessusClientData_v2`/`Policy` 结构、SSH 节点与密码类型、发布日期范围与顺序，并可与期望值（用户名、密码、起止日期）比对。

批量修改时会逐个文件生成 `<原文件名>.<UTC时间戳>.bak` 备份（默认开启），写入前后均执行验证，任何一步失败会从备份回滚该文件。工具返回状态报告，包含每个策略文件路径、状态（`modified`/`unchanged`/`dry_run`/`failed`）、备份路径、变更项（密码打码）、验证检查项及错误信息。日期筛选原有非标准结构（如已有 DynamicPlugins、JSON preference、start/end 节点）会被识别并尽可能原地更新；缺失时追加标准 `<DynamicPlugins><Match>all</Match><Filter>...</Filter></DynamicPlugins>`。

### 导出 Nessus 实例中的自定义策略

如果策略只存在于 Nessus 实例中、宿主机没有 `.nessus` 文件，可从 `nessus-mcp` 容器（已注入 `NESSUS_URL` 和 API Key）调用 Nessus 导出接口写入 `/app/policies`：

```sh
docker exec -u 0 vulninsight-nessus-mcp-1 node --input-type=module -e "
import { writeFileSync, chmodSync } from 'node:fs';
const base = process.env.NESSUS_URL.replace(/\/+$/, '');
const headers = { 'X-ApiKeys': 'accessKey=' + process.env.NESSUS_ACCESS_KEY + '; secretKey=' + process.env.NESSUS_SECRET_KEY };
const r = await fetch(base + '/policies/4/export', { headers });
if (!r.ok) throw new Error('export failed: HTTP ' + r.status);
const path = '/app/policies/ISA62443VA_04.nessus';
writeFileSync(path, Buffer.from(await r.arrayBuffer()));
chmodSync(path, 0o666);
"
```

其中 `4` 为策略 ID（可从 `list_policies` 工具结果或 `GET /policies` 获得）。导出后的本地文件仅用于 `inspect`/`modify`/`validate`，修改不会自动同步回 Nessus 实例。

## 启动与检查

从仓库根目录执行以下命令。若要连同 VulnInsight 一起启动，可省略服务名。

```sh
docker compose up -d --build --wait nessus-mcp
curl -fsS http://127.0.0.1:8791/health
```

健康检查通过 supergateway 启动并 ping 原版 MCP 服务，返回 `ok`。首次调用工具时才验证 Nessus 连接和凭据权限。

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

仍需使用标准输入输出的本机客户端，可以直接运行原版 stdio 入口。启动前先构建镜像。

```sh
docker compose -f /绝对路径/VulnInsight/docker-compose.yml run --rm -T --no-deps nessus-mcp node /app/build/index.js
```
