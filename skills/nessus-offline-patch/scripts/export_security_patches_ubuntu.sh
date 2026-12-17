#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source /etc/os-release
case "${ID}/${VERSION_ID}" in
    ubuntu/22.04|ubuntu/24.04|ubuntu/26.04) ;;
    *) echo "不支持的发行版: ${ID} ${VERSION_ID}" >&2; exit 1 ;;
esac
arch=$(dpkg --print-architecture)
[[ "$arch" == amd64 ]] || { echo "需要 amd64 构建机" >&2; exit 1; }
WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT
PACKAGE_DIR="$WORK_DIR/packages"
TOOLS_DIR="$WORK_DIR/tools"
DESKTOP_DIR="$WORK_DIR/desktop_packages"
mkdir -p "$PACKAGE_DIR" "$TOOLS_DIR" "$DESKTOP_DIR"
printf '%s %s %s\n' "$ID" "$VERSION_ID" "$arch" > "$WORK_DIR/platform"
ARCHIVE_NAME="ubuntu${VERSION_ID}_${arch}_security_patches_$(date +%Y%m%dT%H%M%S)_${WORK_DIR##*.}.tar.gz"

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

echo "[5/7] 正在下载补丁包及完整依赖闭包..."
cd "${PACKAGE_DIR}"

# 使用 apt 仅下载模式，由 apt 自行解析完整依赖闭包并落到指定目录
sudo apt-get --no-remove install --download-only -y --no-install-recommends \
    -o Dir::Cache::archives="${PACKAGE_DIR}" \
    -o Debug::NoLocking=1 ${TARGET_PKGS}
rm -rf "${PACKAGE_DIR}/partial"

# 严格剔除内核 deb 文件
rm -f linux-image-* linux-headers-* linux-modules-* linux-generic-* linux-tools-* 2>/dev/null || true

# ntp 与 systemd-timesyncd 互斥：导出机在用 ntp 时剔除该组件，避免目标机必然安装失败
if dpkg-query -W -f='${Status}' ntp 2>/dev/null | grep -q 'install ok installed'; then
    if ls systemd-timesyncd_*.deb > /dev/null 2>&1; then
        rm -f systemd-timesyncd_*.deb
        echo "提示：本机使用 ntp，systemd-timesyncd 与其冲突，已从补丁包中剔除。"
    fi
fi

compgen -G "*.deb" >/dev/null || { echo "未下载到补丁"; exit 1; }
DEB_COUNT=$(ls -1 *.deb 2>/dev/null | wc -l || true)
echo "下载完成！packages 目录下共计 ${DEB_COUNT} 个 .deb 补丁文件。"

echo "[6/7] 下载桌面环境组件 (ubuntu-desktop-minimal, gdm3, gnome-shell) 及其依赖..."
cd "${DESKTOP_DIR}"

# 三个关键桌面组件：解决安全补丁升级后 GNOME 无法打开的问题
DESKTOP_PKGS="ubuntu-desktop-minimal gdm3 gnome-shell"

# 同样用仅下载模式，由 apt 递归补齐依赖，确保离线可安装
sudo apt-get --no-remove install --download-only -y --no-install-recommends \
    -o Dir::Cache::archives="${DESKTOP_DIR}" \
    -o Debug::NoLocking=1 ${DESKTOP_PKGS}
rm -rf "${DESKTOP_DIR}/partial"

# 严格剔除混入的内核 deb，避免影响离线安装
rm -f linux-image-* linux-headers-* linux-modules-* linux-generic-* linux-tools-* 2>/dev/null || true

DESKTOP_COUNT=$(ls -1 *.deb 2>/dev/null | wc -l || true)
echo "桌面组件及依赖下载完成！desktop_packages 目录下共计 ${DESKTOP_COUNT} 个 .deb 文件。"

echo "[7/7] 打包辅助工具、apt 索引与安装脚本..."
cd "${TOOLS_DIR}"
apt-get download dpkg-repack 2>/dev/null || true

# 打包 apt 索引：目标机据此在完全离线、无源可用的前提下解析依赖（仅 amd64，控制体积）
mkdir -p "${WORK_DIR}/apt_lists"
cp /var/lib/apt/lists/*_binary-amd64_Packages* "${WORK_DIR}/apt_lists/" 2>/dev/null || true
cp /var/lib/apt/lists/*_InRelease "${WORK_DIR}/apt_lists/" 2>/dev/null || true
cp /var/lib/apt/lists/*_Release "${WORK_DIR}/apt_lists/" 2>/dev/null || true
echo "已打包 apt 索引: $(ls -1 "${WORK_DIR}/apt_lists" | wc -l) 个文件"

if [ -f "${SCRIPT_DIR}/install.sh" ]; then
    cp "${SCRIPT_DIR}/install.sh" "${WORK_DIR}/"
    chmod +x "${WORK_DIR}/install.sh"
elif [ -f "${SCRIPT_DIR}/install_and_backup.sh" ]; then
    cp "${SCRIPT_DIR}/install_and_backup.sh" "${WORK_DIR}/"
    chmod +x "${WORK_DIR}/install_and_backup.sh"
else
    echo "缺少安装脚本" >&2; exit 1
fi

if [ -f "${SCRIPT_DIR}/rollback.sh" ]; then
    cp "${SCRIPT_DIR}/rollback.sh" "${WORK_DIR}/"
    chmod +x "${WORK_DIR}/rollback.sh"
fi

# 压缩包输出到脚本目录，避免生成在 WORK_DIR 内部导致自我包含
ARCHIVE_PATH="${SCRIPT_DIR}/${ARCHIVE_NAME}"
tar -czf "${ARCHIVE_PATH}" -C "${WORK_DIR}" .
echo "=========================================="
echo " 补丁包已成功生成: ${ARCHIVE_PATH}"
echo "=========================================="
