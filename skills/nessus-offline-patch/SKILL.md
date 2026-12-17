---
name: nessus-offline-patch
description: 对指定设备运行 Nessus 凭据补丁审计，导出 HTML 报告，为 Ubuntu 22.04、24.04、26.04 LTS（amd64） 制作离线补丁包，并在安装后复扫对比。
---

# Nessus 离线补丁验证

## 输入与初扫

1. 使用已注册的 tenable MCP（stdio），配置见 [tenable.toml](references/tenable.toml)。它连接 Tenable Vulnerability Management 管理的扫描器。运行环境须提供 TENABLE_ACCESS_KEY 和 TENABLE_SECRET_KEY，并已有支持凭据补丁审计的扫描任务，任务中配置该设备的 SSH 凭据。设备密码通过平台的凭据配置录入，此 MCP 无凭据写入工具。只有独立 Nessus 实例时，向用户说明后端依赖。MCP 不可用或返回 simulated / non-authoritative 数据时停止实机流程。[上游工具说明](https://github.com/tarhou/tenable-mcp-server)
2. 接收单台设备 IP 和对应的任务 ID，或通过 `tenable_list_scans` 查找已配置的任务。核实任务、扫描器和凭据对应关系。用 `tenable_get_scan_history(scan_id)` 记录已有运行，再用 `tenable_launch_scan(scan_id, targets=目标IP)` 启动一次。保存返回的 UUID，在历史记录中匹配 UUID 和 history_id，直到 completed。请求超时先查历史，无法唯一关联时保留待核实状态。
3. 调用 `tenable_get_scan_results(scan_id, history_id)` 读取本次摘要，核对状态、主机数量及 IP。在私有任务目录将返回文本经 HTML 转义后写入静态 baseline.html，附扫描 ID、历史 ID、UTC 时间和数据来源。若需漏洞明细，通过 `tenable_list_assets` 精确匹配资产 UUID，再通过 `tenable_get_asset_vulnerabilities` 获取当前发现并保存查询时间和分页完整性。区分历史扫描摘要与资产查询快照。凭据检查、插件输出或端口等未返回字段标为未知。只在有具体检测证据时归因或判定修复。

## 指定漏洞发布日期

若用户给出开始和结束日期，初扫和复扫都使用以下启动流程，取代普通 launch。日期使用 YYYY-MM-DD，两端均包含。输入专用于本轮、允许编辑插件的 Advanced Scan 任务 ID、单个设备 IP 和已配置的 SSH 凭据。此模式会替换该任务的插件选择，保留 Ubuntu Local Security Checks 中漏洞公开日期符合条件的插件。基础发现、认证及插件依赖由扫描器处理。不要选择共享或定时任务。沿用上面的历史记录匹配与 HTML 报告步骤。

1. 仅在初扫前调用 tenable_set_ubuntu_patch_dates，传 scan_id、target、start、end。保存返回的日期、IP、插件数、缺日期排除数和 scope_digest。
2. 两次扫描各调用一次 tenable_launch_ubuntu_patch_dates，传同一组参数和原始 scope_digest。复扫直接校验已保存的选择，不重新计算或覆盖。配置漂移、空集合、权限不足、状态不明时停止并保留原因。启动请求超时先检查历史。避免其他客户端在校验与启动间修改任务。
3. 两份报告记录日期和摘要。插件日期粒度为 Tenable 插件关联漏洞的发布日期；同一插件可覆盖多个 CVE。日期控制检测范围，离线包仍按目标已安装软件及其依赖制作。

## 制作离线包

1. 从目标核实系统版本、dpkg 架构、已安装软件包及版本。随附脚本仅用于 Ubuntu 22.04、24.04、26.04 LTS（amd64）。在可联网的一次性目标克隆上构建，核对软件清单、架构和 APT 策略。构建机需要系统 python3-apt、可用的本发行版安全更新源，以及附件所需的桌面组件软件源。脚本读取现有 APT 配置和安全索引。使用新的临时构建目录，将本技能 scripts 下的两个脚本一同复制进去。
2. 在克隆中运行 `bash export_security_patches_ubuntu.sh` 并检查完整日志。它会过滤多类内核包并尝试加入桌面组件。遇到缺失索引、下载失败、空包或无升级项时，分别记录原因；避免复用旧归档。
3. 对本次 ubuntu<版本>_amd64_security_patches_*.tar.gz 列出归档内容，确认 platform 与目标系统一致，并核对 install.sh 和 packages/*.deb，记录 SHA-256。用 dpkg-deb 读取实际包名、版本和架构，逐条与基线发现的修复版本核对。明确列出未覆盖的内核、配置项及其他发现。先在相同基线的离线克隆上试装，检查依赖、桌面组件新增及软件移除情况。

## 安装与复扫

1. 交付归档、校验值及覆盖清单。如果只获准制包，记录“等待安装”，在收到目标安装记录后继续。若已获准在目标变更，核对维护窗口和恢复点，在空目录解包前验证 SHA-256，再运行 `bash install.sh`。安装会持久设置部分内核包的 hold，可能添加桌面组件。记录安装前后的 apt-mark showhold、实际包版本及状态，核查 dpkg --audit 和依赖完整性。部分失败时保留日志并报告，不盲目重复安装。按目标维护安排处理需要重启的服务或系统。
2. 确认目标已应用补丁后，复用初扫的目标、策略、扫描器和凭据，通过上述 MCP 启动同一任务的新运行。核对新的历史 ID、时间和凭据检查，按新的 history_id 从 MCP 获取结果并生成 rescan.html。记录两次插件库版本及策略差异。
3. 按主机、插件 ID、协议、端口及受影响软件匹配两次结果，输出已验证修复、仍存在、新发现和无法验证四类明细。只有复扫覆盖可比、发现消失且安装版本达到修复要求时，才将补丁项列为已验证修复。对凭据失效、主机失联或检测范围变化的结果标记无法验证。交付两份 HTML、归档路径及校验值、安装状态和对比结论。
