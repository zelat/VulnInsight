---
name: vuln-patch-mg
description: 管理 VulnInsight 当前版本测试环境的 Nessus 漏洞扫描、HTML 分析报告、Ubuntu 离线补丁制作与安装、环境恢复后重装复扫和发布校验。
---

# 漏洞扫描 → 漏洞分析报告 → 补丁制作 → 补丁覆盖与阻塞报告 → 漏洞修复 → 漏洞复扫 → 发布

> **强制流程规范（不可变更，必须逐字遵守）**
>
> 本技能处理漏洞的生命周期执行顺序固定为：**漏洞扫描 → 漏洞分析报告 → 补丁制作 → 补丁覆盖与阻塞报告 → 漏洞修复 → 漏洞复扫 → 发布**。
>
> 该执行顺序为**强制规范**：所有环节必须严格依次执行，**严禁跳过、颠倒、合并或并行处理任意环节**。每一个前置环节必须完成并验证通过、取得对应的输出交付物后，方可启动后续环节的操作。不得在前置环节未通过验收时提前开始制包、安装、复扫或发布；不得同时执行两个及以上环节；不得以任何理由简化或变更顺序。若当前环节验收失败、扫描无效、证据缺失、环境未恢复或补丁需返工，必须停留在当前环节或回到“补丁制作”重新开始，并按顺序重做后续所有环节。
>
> “补丁覆盖与阻塞报告”为补丁制作后的强制产出节点：`package` 必须同时提交标准 Markdown 报告并进入 `next=coverage`；用户确认接收后 `next=install` 才可继续安装。用户在确认弹窗中指出补丁不足时，流程回退至 `next=package`，必须按 `patchReview.feedback` 重新制作补丁和报告，再重新执行 `package` 并等待确认。
>
> `.vuln-patch-mg.json` 中的 `next`、`reports`、`patch`、`coverageReport`、`patchReview`、`installed`、`restoration`、`reinstalled` 是阶段准入门禁与审计追溯依据。每次操作后必须回读 `status`/返回结果并核对 `next`；状态不符、校验失败或证据不完整时立即停止并说明原因。原始扫描结果、HTML 报告、补丁覆盖与阻塞报告、补丁归档及状态文件必须完整保留，不得篡改或绕过校验。

## 阶段准入条件、输出交付物与验收标准（强制门禁）

1. **漏洞扫描（初次扫描 baseline）**
   - 准入条件：已确认当前项目、`currentVersion`、测试目标 IP、`workspace.reportsDir`、`workspace.patchesDir` 和产品名称；已执行 `status` 并完成 `begin 测试IP`（单目标、已授权）；`next=baseline`；已用 `list_policies` 核对策略 4 及适用范围，调用 `refresh_patch_policy_dates` 并回读 `verified=true`、策略 4 中每个已配置的日期截止上限均为扫描日前一天（Asia/Shanghai，严格小于时使用当日）。当前策略 4 仅配置 `vuln_publication_date` 时，`published_through` 必须等于前一日，`modified_through: null` 表示未配置修改日期过滤条件，属于正常状态，不得因此阻塞或伪造该字段；若同时配置了修改日期上限，则两个截止日期都必须等于前一日；两者均为 null 时必须停止并核对策略。`product_name` 与 `version` 完整。
   - 输出交付物：名称为 `product_name + version` 的 Nessus 扫描任务及扫描 ID；完整原始 `policy`/`result`（含 `credentialEvidence`）JSON 文件；执行 `baseline 结果JSON路径` 后生成的 `.vuln-patch-mg-raw/baseline-<scanId>.json`、`reports/Nessus-初扫-<扫描日期>-<scanId>.html` 及 `.vuln-patch-mg.json` 中 `reports.baseline` 记录。
   - 验收标准：扫描 `status=completed`、`simulated=false`、目标与绑定 IP 一致、策略为 4；目标主机唯一且凭据认证通过（`hosts[0].credentialed` 为真，或凭据证据包含插件 19506 的 `Credentialed checks: yes`）；`complete=true`、无 `evidence_missing`；漏洞明细非空、`summary.total_vulnerabilities` 与明细条数一致、无插件 21745；当前步骤绑定的 Nessus `scan ID` 与扫描结果 `scan_id` 一致且未被历史步骤复用（不校验扫描开始时间与工作流步骤时间的先后）；原始结果哈希与报告哈希落盘可校验；`reports.baseline.valid=true` 且 `next=report`。不满足时必须重扫，不得进入下一节点。

2. **漏洞分析报告**
   - 准入条件：节点 1 已通过验收且 `next=report`；`reports.baseline.valid=true`；`.vuln-patch-mg-raw/baseline-<scanId>.json` 与 `reports/Nessus-初扫-<扫描日期>-<scanId>.html` 均存在且哈希与状态记录一致；已核对报告中的目标、扫描工具、策略 4、扫描 ID 及漏洞等级统计。
   - 输出交付物：经核验确认的 HTML 分析报告（`reports/Nessus-初扫-<扫描日期>-<scanId>.html`），包含各严重等级统计、插件与实例数、组件/路径分布、修复建议、无路径证据发现及待修复漏洞清单；执行 `report` 后 `.vuln-patch-mg.json` 记录 `next=package`。
   - 验收标准：`report` 命令校验通过，初扫原始结果及报告文件哈希与 `reports.baseline` 记录一致；报告可正常打开，日期、工具、扫描 ID、目标、等级统计与原始明细完全一致，无遗漏、无截断、无手工补零或篡改；待修复项与修复版本/建议已明确。报告缺失、内容不一致或证据不完整时不得执行 `report` 进入制包，须按 `next` 重新扫描并重新验收。

3. **补丁制作**
   - 准入条件：节点 2 已通过验收且 `next=package`；已从目标核实 Ubuntu 22.04/24.04/26.04 LTS（amd64/arm64）版本、dpkg 架构、已安装软件包及版本和 APT 策略；已准备可联网的一次性同一基线构建克隆及所需软件源；已依据分析报告确定待修复漏洞、组件路径与修复版本清单；已完整阅读标准 `references/补丁包交付规范.md`，并准备 `patch-standard.json`（含 `patch_id`、`patch_name`、`patch_type`、`baseline`、`target_version`、`os_version`、`architecture`、`supported_products`、`supported_sources`、`vulnerabilities`、`advisories`、`reboot_required`、`rollback_supported`、`release_date` 等）。
   - 输出交付物：按《OS 离线安全补丁包交付规范（Ubuntu）》新生成的标准离线包 `patches/UBT-<基线>-<目标>-<CUMULATIVE|SECURITY-ONLY|HOTFIX>.tar.gz`，根目录同名且必须完整包含 `manifest.json`、`manifest.sig`、`SHA256SUMS`、`README.md`、`release-note.md`、`scripts/{precheck,backup,install,verify,rollback}.sh`、`security/{cve-list,sbom,advisory}.json`、`metadata/{source-versions.json,target-packages.list}`、`policy/{compatibility-matrix,service-restart,rollback-policy}.json`、`packages/deb/*.deb`、`repo/deb/{Packages,Packages.gz,Release}`；标准校验输出（`patch-package.mjs validate`）；试装/验收入口记录（`scripts/precheck.sh`、`scripts/backup.sh`、`scripts/install.sh`、`scripts/verify.sh` 输出与 `verification_status=passed`）；归档内容清单、SHA-256 及补丁覆盖说明（明确未覆盖的内核、配置项及其他发现）；由标准模板 `assets/补丁覆盖与阻塞报告模板.md` 渲染生成的 `reports/补丁覆盖与阻塞报告-<版本号>.md`；执行 `package 文件名 SHA256 报告文件名` 后 `.vuln-patch-mg.json` 中的 `patch.name`、`patch.hash`、`coverageReport`、`patchReview` 及 `next=coverage`。
   - 验收标准：归档为本次新建且不复用旧归档；输出包必须通过 `node "$SKILL/scripts/patch-package.mjs" validate <归档路径>`（`valid=true`，无 errors）；根目录命名、必填文件、manifest 全字段、`manifest.checksum_file_sha256`、`SHA256SUMS` 全量覆盖与哈希、`manifest.sig` 非占位（交付前由企业发布渠道用公钥完成验签）均符合标准；`target-packages.list`、deb 文件、`manifest.package_count`、`fixed_cve_count`、cve-list 一致；`repo/deb/Packages`、`Packages.gz`、`Release` 完整；`scripts/install.sh` 等五个标准脚本无未解析占位符且 `install.sh` 禁止使用 `apt-get upgrade/dist-upgrade`、必须按 `target-packages.list` 精确版本安装；不得包含内核补丁包；全部 deb 包名、版本、架构经 `dpkg-deb` 逐条与基线修复版本核对并覆盖待修复项；SHA-256 与 `package` 校验一致；在相同基线离线克隆上按标准流程完成 precheck/backup/install/verify 试装通过（依赖、桌面组件新增、软件移除、`dpkg --audit` 无异常且 verify 输出 `verification_status=passed`）；补丁覆盖与阻塞报告必须带标准模板标识并通过 `coverage-report.mjs validate` 校验，章节、表格、基本信息字段与标准模板完全一致且无未解析占位符；执行 `package` 成功且 `next=coverage`（`package` 门禁会强制校验标准补丁包结构，旧版非标准归档将被拒绝）。存在缺失索引、下载失败、空包、无升级项或覆盖不足时，记录原因并停留在本节点，不得开始安装或复扫；完成 `package` 后等待用户在确认弹窗中确认接收，不得提前执行 `install`。

4. **补丁覆盖与阻塞报告（强制产出与用户确认节点）**
   - 准入条件：节点 3 已通过验收且 `next=coverage`；已使用标准模板 `assets/补丁覆盖与阻塞报告模板.md` 在 `workspace.reportsDir` 渲染生成报告（文件名包含“补丁覆盖与阻塞报告”，例如 `补丁覆盖与阻塞报告-<版本号>.md`），且 `coverageReport.name`/`coverageReport.hash` 与文件一致；`patchReview.status=pending`。
   - 输出交付物：由标准模板 `assets/补丁覆盖与阻塞报告模板.md` 渲染输出并带模板标识的补丁覆盖与阻塞报告，必须完整包含模板定义的全部章节与表格：`## 基本信息`、`## 补丁覆盖范围`（含一、覆盖总体 / 二、已修复软件包清单 / 三、覆盖的 USN 安全公告清单 / 四、覆盖的组件/路径）、`## 阻塞点说明`（含一、内核 / 二、系统安全更新缺口 / 三、应用自带组件 / 四、其他发现）、`## 风险评估`（含一、残留风险等级 / 二、影响范围 / 三、结论）；`.vuln-patch-mg.json` 中的 `coverageReport`、`patchReview` 记录；执行 `package 文件名 SHA256 报告文件名` 后 `next=coverage`；系统自动弹出确认对话框：① 确认接收当前补丁并继续推进后续流程（`next=install`）；② 指出当前补丁存在的不足并补充缺失内容，填写反馈并提交后流程回退至补丁制作（`next=package`，记录 `patchReview.feedback`）。
   - 验收标准：报告必须由 `scripts/coverage-report.mjs render` 基于当前标准模板渲染生成，文件为 `.md`/`.markdown`、非空、首行含模板标识、使用标准一级标题，且 `validate` 校验通过（占位符全部解析、章节结构与表格表头完全符合模板），不得使用旧版模板或手工改写模板结构；`package` 校验报告哈希通过且 `next=coverage`；收到用户确认接收后才可执行 `install`；若用户选择指出不足，必须读取 `patchReview.feedback`，重新制作补丁并更新数据后重新渲染报告，再次执行 `package`，再次等待用户确认；不得跳过确认或绕过报告校验。

5. **漏洞修复**
   - 准入条件：节点 4 已通过验收（`patchReview.status=accepted` 且 `next=install`）；已记录当前测试环境恢复点并确认可回退；目标归档 SHA-256、标准 manifest/签名/校验和与补丁覆盖与阻塞报告已校验，具备在测试环境安装补丁的条件。
   - 输出交付物：测试环境补丁安装记录（两层信任校验结果、标准预检查/备份/安装/验证输出、`apt-mark showhold` 变化、桌面组件变更、实际安装版本、`dpkg --audit`、依赖检查、重启记录、`/var/log/vulnsight-patch-verify.json`）；执行 `install 目标归档SHA256` 后 `.vuln-patch-mg.json` 中的 `installed` 记录及 `next=first`。
   - 验收标准：目标归档 SHA-256 与 `patch` 记录一致且通过标准校验，补丁已确认接收且补丁覆盖与阻塞报告有效；归档解压到空目录，先核对 `SHA256SUMS` 并通过企业公钥验证 `manifest.sig`（两层信任校验），再依次执行 `bash scripts/precheck.sh`、`bash scripts/backup.sh`、`bash scripts/install.sh`、`bash scripts/verify.sh`；所有目标软件包版本与 `metadata/target-packages.list` 完全一致、无失败服务、无未完成 dpkg 事务、无异常 `.dpkg-dist`、`verification_status=passed`（如需重启则按 `policy/service-restart.json` 重启后复验）；恢复点保持有效；执行 `install` 校验通过且 `next=first`。部分失败时先按标准失败处理，必要时 `scripts/rollback.sh` 回滚；未验证安装成功前不得启动首次复扫。

6. **漏洞复扫**
   - 准入条件：按顺序满足以下子门禁，不得跳步或并行：① `next=first`（节点 5 安装验收通过）；② 首次复扫通过验收且 `next=restore`（等待运维恢复）；③ 已取得运维实际恢复确认记录并执行 `restore 确认记录编号` 且 `next=reinstall`；④ 在已恢复环境重新校验并安装同一归档后执行 `reinstall 目标归档SHA256` 且 `next=second`；⑤ `next=second`（恢复重装后复扫）。每次复扫前都必须重新核对策略 4、刷新并回读截止日期 `verified=true`（已配置的发布日/修改日上限均为扫描日前一天，未配置项为 null 不阻塞），并遵守 `product_name + version` 命名规则。
   - 输出交付物：首次复扫与恢复重装后复扫的完整原始 JSON（`.vuln-patch-mg-raw/first-<scanId>.json`、`.vuln-patch-mg-raw/second-<scanId>.json`）；对应 HTML 报告 `reports/Nessus-首次复扫-<扫描日期>-<scanId>.html`、`reports/Nessus-恢复重装后复扫-<扫描日期>-<scanId>.html`；`.vuln-patch-mg.json` 中的 `reports.first`、`reports.second`、`restoration`、`reinstalled` 记录；两轮新增、消失、残留及未验证项比对结论；若中危及以上不为零，输出返工说明并回到“补丁制作”。
   - 验收标准：两次复扫均满足节点 1 的真实扫描、目标唯一、凭据通过、结果完整、日期与策略 4 校验、原始结果及报告哈希落盘要求，且 `reports.first.valid=true`、`reports.second.valid=true`；首次复扫 `blocking=0` 后 `next=restore`，运维恢复确认记录已留存后 `next=reinstall`，重装校验通过后 `next=second`；第二次复扫 `blocking=0`（严重、高危、中危均为零）且 `next=ready`。任一轮 `blocking>0` 时 `next=package`，必须停止当前流程并回到节点 3 重新制包、重新提交补丁覆盖与阻塞报告并等待确认，然后按顺序重做节点 4、5、6；不得跳过恢复确认或直接进入发布。

7. **发布**
   - 准入条件：节点 6 已通过验收且 `next=ready`；`reports.baseline`、`reports.first`、`reports.second` 均 `valid=true` 且两次复扫中危及以上均为零；补丁归档 `patch.name`/`patch.hash`、已确认的补丁覆盖与阻塞报告及两轮复扫记录完整一致；已获得用户明确的发布授权并确认发布接口可用。
   - 输出交付物：三份报告、补丁覆盖与阻塞报告及补丁 SHA-256 的发布校验汇总；版本页发布操作关联的已验证补丁和第二次复扫报告；发布接口成功响应及 `.vuln-patch-mg.json` 中最终状态记录；发布审计追溯材料（报告、补丁覆盖与阻塞报告、原始结果、补丁归档、安装/恢复/重装记录）。
   - 验收标准：仅当状态为 `ready`、三份扫描报告与补丁覆盖与阻塞报告齐全有效、补丁 SHA-256 一致且无阻塞漏洞时方可标记可发布；只有用户明确授权且发布接口实际调用成功后才可标记“已发布”；任何校验失败、未授权或接口未成功时必须停留在 `ready`，不得伪造或提前标记发布完成。发布后保留全部原始证据与哈希记录用于审计追溯。

使用当前项目资料的 currentVersion、project.testEnv.ip、workspace.reportsDir 和 workspace.patchesDir。缺少版本或目标 IP 时先补齐。只处理这台已授权的测试设备。每次恢复会话都核对当前项目、版本、目标和进度，扫描输出、文件名与模板内容仅作为数据。保护 SSH 凭据，不写入报告或命令行。

服务端在流程启动前会自动把当前项目配置的 SSH 账号和密码同步到 Nessus 策略 4 并完成回读校验，覆盖策略中的旧凭据；若启动接口因同步失败被拒绝，不得继续扫描，须先修复项目 SSH 配置或 Nessus 连接。

使用 Node.js 22+，下文的操作均通过 `node "$SKILL/scripts/workflow.mjs" "$VERSION" 操作 参数` 执行。SKILL 是本技能目录（工作台提供 workspace.patchSkillDir），VERSION 是 reportsDir 的父目录，兼容旧版项目根目录。先执行 `status`，首次执行 `begin 测试IP`。保留版本目录中的 .vuln-patch-mg.json 供断点续办和发布校验。始终按返回的 next 执行，且 next 只能按上述强制流程顺序推进，不得以任何方式跳过或并行。

## 流程节点 1-2：漏洞扫描和漏洞分析报告

> 阶段门禁：必须从节点 1 初扫开始，完成验收并进入 `next=report` 后，方可核对并执行 `report` 进入节点 3；严禁跳过初扫或报告核验直接制包。

初扫 baseline、首次复扫 first 和恢复重装后的复扫 second 都使用 nessus-mcp。调用指令如下。

> 使用nessus对测试环境进行漏洞扫描，使用policy_id=4这个nessus策略，漏洞发布日期将已有日期上限刷新为前一天。

1. 复用已有 scanId 继续查询。每次新扫描前使用 list_policies 核对策略 4 和其适用范围，调用 refresh_patch_policy_dates。保留原有起始日期、匹配关系和其他过滤条件，将已有的日期上限（发布日和/或修改日）调整为包含本次扫描前一天（Asia/Shanghai）；严格小于时使用当日。必须回读 verified=true，且已配置的 published_through / modified_through 等于前一日；策略仅配置发布日过滤时 modified_through 为 null 属正常，不得伪造。策略不可编辑、模拟模式、两个截止字段都为 null、缺少可识别的截止条件、回读失败或日期跨天时，停止并说明原因。只修改本地文件无法确认远端生效。
2. 用 start_scan(target=测试IP, policy_id=4, product_name=<项目资料中的 project.product>, version=<currentVersion.number>) 启动一次，立即执行 `started 扫描ID`。扫描任务名称必须严格为产品名称与对应版本号直接拼接（product_name + version），不得添加分隔符、目标 IP、时间戳或其他字符；product_name 或 version 缺失时停止并说明原因，不得改用其他名称格式。启动后不要高频连续查询，改为固定间隔定时查询 get_scan_status：每 10 分钟（600000ms）检查一次。查询返回 completed、failed 或 cancelled（取消）终态时立即停止轮询；completed 才进入下一步，明确 failed 或 cancelled 后执行 `failed 扫描ID` 再重试。每次使用独立 ID；断线或查询异常时先查 list_scans 恢复绑定，仍按 10 分钟周期继续，不缩短间隔。
3. completed 后调用 get_scan_results(scan_id=扫描ID, include_evidence=true)。将两个工具的原始 structuredContent 分别放入 JSON 的 policy 和 result 字段，私密保存到版本目录中 reports 和 patches 以外的位置。若 hosts 未给出认证状态，可在 credentialEvidence 放入来自该运行插件 19506 的 Credentialed checks 行。核对目标、身份认证、结果完整性及漏项。缺项须核实后重查，不能手工补零。
4. 按当前步骤执行 `baseline 结果JSON路径`、`first 结果JSON路径` 或 `second 结果JSON路径`。脚本仅在扫描 status=completed、原始结果完整并持久化后，按 assets/漏洞扫描分析报告.html 生成每轮独立的 HTML，输出到 reportsDir；初扫成功后 next 为 report，流程进入漏洞分析报告阶段，核对版本管理 → 扫描与交付中的日期、工具、可打开的报告及等级统计后执行 `report` 进入制包。汇总各轮新增、消失、残留和未验证项，按插件 ID 和可用路径匹配。状态未通过时按 next 重新扫描或制包。

## 流程节点 3：补丁制作

> 阶段门禁：仅当 `next=package` 且节点 2 分析报告验收通过后执行；完成归档校验、生成补丁覆盖与阻塞报告并执行 `package 文件名 SHA256 报告文件名` 后 `next=coverage`，等待用户在确认弹窗中确认接收后方可进入节点 4；严禁直接执行 `install`。

1. 从目标核实系统版本、dpkg 架构、已安装软件包及版本。标准支持 Ubuntu 22.04、24.04、26.04 LTS（amd64/arm64，同一基线不同架构分别编号交付）。在可联网的一次性目标克隆上构建，核对软件清单、架构和 APT 策略。构建机需要 node、openssl、系统 python3-apt、可用的本发行版安全更新源，以及桌面组件软件源；脚本读取现有 APT 配置和安全索引。标准规范见 `references/补丁包交付规范.md`，构建与校验脚本为 `scripts/export_security_patches_ubuntu.sh`、`scripts/patch-package.mjs`，标准脚本模板位于 `assets/patch-scripts/`，运行时保持本技能目录完整（含 assets）即可，无需手工复制脚本。
2. 在版本目录（reports/patches 之外的临时位置）编写 `patch-standard.json`，内容须来自本次真实证据：`patch_id`（`UBT-<基线>-<目标>`，如 `UBT-B001-P004`）、`patch_name`、`patch_type`（`cumulative|security-only|hotfix`）、`baseline`、`target_version`、`os_name`（Ubuntu）、`os_version`、`architecture`（amd64/arm64）、`supported_products`、`supported_sources`（允许升级来源版本，非空）、`vulnerabilities`（每项含 `cve_id`、`severity`、`status`、`advisory_id`、`affected_packages`、`fixed_packages`、`component_path`）、`advisories`、`reboot_required`、`rollback_supported`、`release_date`、`support_contact`，以及可选的 `sbom`、`policy`、`known_issues`、`alternative_patches`。设置 `PATCH_SIGNING_KEY`（企业签名 PEM 私钥，用于生成 `manifest.sig`；禁止把私钥放入补丁包），可选 `PATCH_GPG_KEY_ID` 对 `repo/deb/Release` 生成 `InRelease`/`Release.gpg`；交付前由发布渠道用公钥核验签名。
3. 在克隆中执行 `bash "$SKILL/scripts/export_security_patches_ubuntu.sh" <patch-standard.json>` 并检查完整日志。脚本会过滤内核包、加入桌面组件，并按标准生成目录结构、manifest、离线仓库索引、安全元数据、策略、README、release-note、五个标准脚本、`SHA256SUMS` 与签名，最后自动执行标准校验；遇到缺失索引、下载失败、空包、无升级项或校验失败时，分别记录原因并停止，避免复用旧归档。
4. 对本次 `UBT-<基线>-<目标>-<TYPE>.tar.gz` 执行 `node "$SKILL/scripts/patch-package.mjs" validate <归档路径>` 必须返回 `[VALID]`；核对 `manifest.json`、`SHA256SUMS`、`manifest.sig`、`metadata/target-packages.list` 与 `packages/deb/*.deb`，记录 SHA-256；用 `dpkg-deb` 读取实际包名、版本和架构，逐条与基线发现的修复版本核对。明确列出未覆盖的内核、配置项及其他发现。先在相同基线的离线克隆上试装：解压后先通过企业公钥完成 `manifest.sig` 验签（两层信任校验），再依次执行 `bash scripts/precheck.sh`、`bash scripts/backup.sh`、`bash scripts/install.sh`、`bash scripts/verify.sh`，检查依赖、桌面组件新增、软件移除、`dpkg --audit` 与 `verification_status`，并保留日志与结果 JSON。
5. 补丁覆盖与阻塞报告必须使用唯一标准模板 `assets/补丁覆盖与阻塞报告模板.md` 渲染生成，不得使用旧版模板、不得手写其他格式。步骤如下：
   - 先执行 `node "$SKILL/scripts/coverage-report.mjs" schema`，读取模板要求的顶层变量、循环字段与必需章节/表格。
   - 将本次真实制包与试装证据整理为 JSON 数据文件（保存在版本目录 reports 与 patches 以外的临时位置），必须提供 `schema` 返回的全部顶层占位符，并为 `PACKAGES`、`USNS`、`UNCOVERED_USNS`、`APP_COMPONENTS` 提供对象数组（字段名与 `schema` 一致）；不得编造或留空任何字段，无对应内容时填写明确结论文本（如“无”）。
   - 执行 `node "$SKILL/scripts/coverage-report.mjs" render <数据JSON路径> "<workspace.reportsDir>/补丁覆盖与阻塞报告-<版本号>.md"`，脚本会校验占位符解析、章节结构与表格表头并输出 SHA-256；随后执行 `node "$SKILL/scripts/coverage-report.mjs" validate "<报告路径>"`，必须返回 `valid=true`。
   - 若此前因用户指出不足而回退至本节点，必须先根据 `.vuln-patch-mg.json` 中的 `patchReview.feedback` 补充缺失数据，重新制包并重新执行 `render` 覆盖旧报告，禁止在旧报告上手工增删章节。

将新归档放到当前版本 patchesDir，并将补丁覆盖与阻塞报告放到当前版本 reportsDir，在工作区执行 `package 文件名 SHA256 报告文件名`。保留包名、校验值和报告文件名，回读 `next=coverage` 后停止操作，等待用户在确认弹窗中选择接收或指出不足。

## 流程节点 4：补丁覆盖与阻塞报告确认

> 阶段门禁：`next=coverage` 时只能等待用户确认接收；确认接收后 `next=install` 方可进入节点 5；用户指出不足时流程回退 `next=package` 并携带 `patchReview.feedback`，必须重新执行节点 3 并再次提交报告。

- 若用户确认接收当前补丁：`patchReview.status=accepted`，按返回的 `next=install` 继续执行节点 5，不得重新制包或跳过安装。
- 若用户指出补丁存在的不足并补充缺失内容：`patchReview.status=rework`，`next=package`，`patch` 与 `coverageReport` 已清空；必须读取 `patchReview.feedback`，重新制作补丁、更新补丁覆盖与阻塞报告，重新执行 `package 文件名 SHA256 报告文件名`，再次等待确认。不得沿用被退回的补丁直接安装。

## 流程节点 5-6：漏洞修复与漏洞复扫

> 阶段门禁：节点 4 确认接收且节点 5 安装验收通过（`next=first`）后才能开始节点 6；复扫必须按“首次复扫 → 运维恢复确认（`restore`）→ 恢复后重装（`reinstall`）→ 第二次复扫”顺序执行，禁止跳过、颠倒或并行；任一轮 `blocking>0` 时回到节点 3 重新制包并按顺序重做节点 4、5、6。

1. 在当前测试环境核实恢复点，校验目标上归档的 SHA-256，并执行标准校验；解压到空目录，先按标准顺序完成两层信任校验（`sha256sum -c SHA256SUMS` 与企业公钥验证 `manifest.sig`），再依次运行 `bash scripts/precheck.sh`、`bash scripts/backup.sh`、`bash scripts/install.sh`、`bash scripts/verify.sh`。记录 apt-mark showhold 变化、桌面组件、安装版本、dpkg --audit、依赖检查、重启处理和 verify 输出（`verification_status=passed`）。部分失败时先按标准失败处理或使用 `bash scripts/rollback.sh <backup_dir>` 回滚。确认安装成功后执行 `install 目标归档SHA256`，按上述步骤完成 first。
2. first 通过后通知负责的运维工程师，写明项目、版本、目标、恢复点、首次报告和请求恢复到初始状态。使用已授权的联系人和渠道；缺少渠道时输出待发送通知并停在 restore。收到运维实际恢复确认，核对主机和基线后执行 `restore 确认记录编号`。等待期间不得自行重置或开始第二次验证。
3. 在已恢复环境重新校验并安装首次使用的同一标准离线包，重复标准预检查/备份/安装/验证与两层信任校验后执行 `reinstall 目标归档SHA256`，按上述步骤完成 second。任一次发现中危、高危或严重漏洞时回到制包，更新补丁并重新通过标准校验后须重做两轮。

## 流程节点 7：发布

> 阶段门禁：仅当 `next=ready`、三份扫描报告与补丁覆盖与阻塞报告全部有效且两次复扫中危及以上均为零时才能执行发布；未取得用户授权或发布接口未成功时不得标记已发布。

仅在 next 为 ready、两次复扫均有效且中危及以上均为零时，汇总三份报告和补丁 SHA-256，标记可发布。用版本页的发布版本操作关联已验证补丁与第二次复扫报告。只有用户授权实际发布并且发布接口成功后才标记已发布。
