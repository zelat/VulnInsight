#!/usr/bin/env bash
# 按《OS 离线安全补丁包交付规范（Ubuntu）》生成标准补丁包
# 用法：PATCH_SIGNING_KEY=/path/private.pem bash scripts/export_security_patches_ubuntu.sh [patch-standard.json]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_PATH="${1:-${PATCH_CONFIG:-$PWD/patch-standard.json}}"

[[ -f "$CONFIG_PATH" ]] || {
    echo "缺少标准补丁包配置文件：${CONFIG_PATH}" >&2
    echo "请按 SKILL.md 节点 3 要求准备 patch-standard.json（包含 patch_id/baseline/target_version/os_version/architecture/supported_products 等）。" >&2
    exit 1
}
CONFIG_PATH="$(cd "$(dirname "$CONFIG_PATH")" && pwd)/$(basename "$CONFIG_PATH")"

command -v node >/dev/null 2>&1 || { echo "需要 node 执行标准补丁包构建" >&2; exit 1; }
[[ -f "$SCRIPT_DIR/patch-package.mjs" ]] || { echo "缺少 scripts/patch-package.mjs" >&2; exit 1; }

# shellcheck disable=SC1091
source /etc/os-release
case "${ID}/${VERSION_ID}" in
    ubuntu/22.04|ubuntu/24.04|ubuntu/26.04) ;;
    *) echo "不支持的发行版: ${ID} ${VERSION_ID}" >&2; exit 1 ;;
esac
arch=$(dpkg --print-architecture)
case "$arch" in
    amd64|arm64) ;;
    *) echo "不支持的架构: $arch（标准仅支持 amd64/arm64）" >&2; exit 1 ;;
esac

# 读取并核验标准配置
CONFIG_META="$(node - "$CONFIG_PATH" <<'NODE'
const fs = require('fs');
const c = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const required = ['patch_id','baseline','target_version','os_version','architecture','supported_products'];
const missing = required.filter((k) => !(k in c));
if (missing.length) {
  console.error('配置缺少字段: ' + missing.join(', '));
  process.exit(1);
}
if (!/^UBT-[A-Z0-9]+-[A-Z0-9]+$/.test(c.patch_id)) {
  console.error('patch_id 必须符合 UBT-* 编号规范');
  process.exit(1);
}
if (!Array.isArray(c.supported_products) || c.supported_products.length === 0) {
  console.error('supported_products 必须为非空数组');
  process.exit(1);
}
const type = String(c.patch_type || 'cumulative').toLowerCase();
if (!['cumulative','security-only','hotfix'].includes(type)) {
  console.error('patch_type 必须为 cumulative|security-only|hotfix');
  process.exit(1);
}
console.log([c.patch_id, type, c.os_version, c.architecture].join('|'));
NODE
)"
IFS='|' read -r PATCH_ID PATCH_TYPE CONFIG_OS_VERSION CONFIG_ARCH <<<"$CONFIG_META"
[[ "$CONFIG_ARCH" == "$arch" ]] || { echo "配置 architecture=${CONFIG_ARCH} 与构建机架构 ${arch} 不一致" >&2; exit 1; }
[[ "$CONFIG_OS_VERSION" == *"$VERSION_ID"* ]] || { echo "配置 os_version=${CONFIG_OS_VERSION} 与构建机 ${VERSION_ID} 不一致" >&2; exit 1; }
RELEASE_DIR_NAME="${PATCH_ID}-${PATCH_TYPE^^}"
ARCHIVE_PATH="${SCRIPT_DIR}/${RELEASE_DIR_NAME}.tar.gz"

WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT
DOWNLOAD_DIR="$WORK_DIR/download"
DESKTOP_DIR="$WORK_DIR/desktop_packages"
STAGE_DIR="$WORK_DIR/stage"
mkdir -p "$DOWNLOAD_DIR" "$DESKTOP_DIR" "$STAGE_DIR/packages/deb"

sudo apt-get -o APT::Update::Error-Mode=any update
# python3-apt reads both deb822 and traditional sources and compressed package indexes.
TARGET_PKGS=$(/usr/bin/python3 - "$VERSION_CODENAME" <<'PYAPT'
import re
import sys

import apt
import apt_pkg

security = sys.argv[1] + "-security"
cache = apt.Cache()
def from_security(version):
    return any(o.origin == "Ubuntu" and o.archive == security for o in version.origins)

if not any(f.origin == "Ubuntu" and f.archive == security for f in cache._cache.file_list):
    sys.exit("缺少 Ubuntu 安全更新索引: " + security)

for pkg in cache:
    installed, candidate = pkg.installed, pkg.candidate
    if not installed or not candidate or re.match(
        r"^linux-(image|headers|modules|generic|tools|firmware|restricted-modules|objects|signed|source|meta)", pkg.name
    ):
        continue
    if any(from_security(v) and apt_pkg.version_compare(v.version, installed.version) > 0
           and apt_pkg.version_compare(candidate.version, v.version) >= 0 for v in pkg.versions):
        print(pkg.fullname + "=" + candidate.version)
PYAPT
)
TOTAL_COUNT=$(printf '%s' "${TARGET_PKGS}" | grep -c . || true)

echo "精准匹配到 ${TOTAL_COUNT} 个待修补组件。"

if [ "${TOTAL_COUNT}" -eq 0 ]; then
    echo "当前系统已安装组件均无待安装的安全补丁。"
    exit 0
fi

echo "[1/4] 正在下载补丁包及完整依赖闭包..."
cd "${DOWNLOAD_DIR}"
sudo apt-get --no-remove install --download-only -y --no-install-recommends \
    -o Dir::Cache::archives="${DOWNLOAD_DIR}" \
    -o Debug::NoLocking=1 ${TARGET_PKGS}
rm -rf "${DOWNLOAD_DIR}/partial"

# 严格剔除内核 deb 文件（离线安全补丁包不包含内核升级）
rm -f linux-image-* linux-headers-* linux-modules-* linux-generic-* linux-tools-* 2>/dev/null || true

# ntp 与 systemd-timesyncd 互斥：构建机在用 ntp 时剔除后者，避免目标机安装冲突
if dpkg-query -W -f='${Status}' ntp 2>/dev/null | grep -q 'install ok installed'; then
    if ls systemd-timesyncd_*.deb > /dev/null 2>&1; then
        rm -f systemd-timesyncd_*.deb
        echo "提示：本机使用 ntp，systemd-timesyncd 与其冲突，已从补丁包中剔除。"
    fi
fi

compgen -G "*.deb" >/dev/null || { echo "未下载到补丁"; exit 1; }

echo "[2/4] 下载桌面环境组件 (ubuntu-desktop-minimal, gdm3, gnome-shell) 及其依赖..."
cd "${DESKTOP_DIR}"
DESKTOP_PKGS="ubuntu-desktop-minimal gdm3 gnome-shell"
sudo apt-get --no-remove install --download-only -y --no-install-recommends \
    -o Dir::Cache::archives="${DESKTOP_DIR}" \
    -o Debug::NoLocking=1 ${DESKTOP_PKGS}
rm -rf "${DESKTOP_DIR}/partial"
rm -f linux-image-* linux-headers-* linux-modules-* linux-generic-* linux-tools-* 2>/dev/null || true

# 汇总到标准 packages/deb 目录，去除同名重复
shopt -s nullglob
for deb in "${DOWNLOAD_DIR}"/*.deb "${DESKTOP_DIR}"/*.deb; do
    cp -f "$deb" "${STAGE_DIR}/packages/deb/$(basename "$deb")"
done
shopt -u nullglob
DEB_COUNT=$(find "${STAGE_DIR}/packages/deb" -maxdepth 1 -type f -name '*.deb' | wc -l || true)
[[ "$DEB_COUNT" -gt 0 ]] || { echo "未收集到任何补丁 deb 包" >&2; exit 1; }
echo "共收集 ${DEB_COUNT} 个 deb 包，准备生成标准结构..."

echo "[3/4] 生成 manifest、仓库索引、安全元数据、标准脚本并校验..."
node "${SCRIPT_DIR}/patch-package.mjs" build \
    --stage "${STAGE_DIR}" \
    --config "${CONFIG_PATH}" \
    --output "${ARCHIVE_PATH}" \
    ${PATCH_SIGNING_KEY:+--sign-key "${PATCH_SIGNING_KEY}"} \
    ${PATCH_GPG_KEY_ID:+--gpg-key "${PATCH_GPG_KEY_ID}"} \
    ${PATCH_PUBLIC_KEY:+--public-key "${PATCH_PUBLIC_KEY}"}

echo "[4/4] 标准补丁包校验..."
node "${SCRIPT_DIR}/patch-package.mjs" validate "${ARCHIVE_PATH}" ${PATCH_PUBLIC_KEY:+--public-key "${PATCH_PUBLIC_KEY}"}

echo "=========================================="
echo " 标准补丁包已成功生成: ${ARCHIVE_PATH}"
echo " 标准目录: ${RELEASE_DIR_NAME}/"
echo " 交付前请使用企业发布渠道公钥完成 manifest.sig 验签及两层信任校验。"
echo "=========================================="
