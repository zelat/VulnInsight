#!/usr/bin/env bash
set -euo pipefail

BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_FILE="${BASE}/metadata/target-packages.list"
PATCH_ID="__PATCH_ID__"
PATCH_OS_VERSION="__PATCH_OS_VERSION__"
PATCH_OS_MAJOR="__PATCH_OS_MAJOR__"
PATCH_ARCH="__PATCH_ARCH__"
IS_KERNEL_REBOOT="__REBOOT_REQUIRED__"
LOG_FILE="/var/log/vulnsight-patch-install.log"

fail() { echo "[INSTALL][FAIL] $*" >&2; exit 13; }
ok() { echo "[INSTALL][OK] $*"; }

[ -f "$TARGET_FILE" ] || fail "缺少 metadata/target-packages.list"
# shellcheck disable=SC1091
. /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || fail "系统不是 Ubuntu：${ID:-unknown}"
[[ "${VERSION_ID:-}" == "$PATCH_OS_MAJOR" ]] || fail "系统版本 ${VERSION_ID:-unknown} 与补丁基线 ${PATCH_OS_VERSION} 不一致"
[[ "$(dpkg --print-architecture)" == "$PATCH_ARCH" ]] || fail "架构不匹配，期望 ${PATCH_ARCH}"

# 禁止使用全系统升级命令（本脚本仅按 target-packages.list 精确版本离线安装）
export DEBIAN_FRONTEND=noninteractive
export NEEDRESTART_SUSPEND=1
export APT_LISTCHANGES_FRONTEND=none
exec > >(tee -a "$LOG_FILE") 2>&1

# 停用自动更新任务，防止并发锁与中间态
for unit in apt-daily.timer apt-daily-upgrade.timer unattended-upgrades; do
    if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet "$unit" 2>/dev/null; then
        systemctl stop "$unit" || fail "无法停止自动更新服务 ${unit}"
    fi
done

TMP_APT="$(mktemp -d)"
trap 'rm -rf "$TMP_APT"' EXIT
mkdir -p "$TMP_APT/sources.list.d" "$TMP_APT/lists/partial" "$TMP_APT/repo/packages/deb"
cp -a "$BASE/packages/deb/." "$TMP_APT/repo/packages/deb/"
cp -f "$BASE/repo/deb/Packages" "$TMP_APT/repo/Packages"
[[ -f "$BASE/repo/deb/Packages.gz" ]] && cp -f "$BASE/repo/deb/Packages.gz" "$TMP_APT/repo/Packages.gz"
[[ -f "$BASE/repo/deb/Release" ]] && cp -f "$BASE/repo/deb/Release" "$TMP_APT/repo/Release"
printf 'deb [trusted=yes] file:%s/repo ./\n' "$TMP_APT" > "$TMP_APT/sources.list"
APT_OPTS=(
    -y --no-install-recommends --allow-downgrades
    -o "Dir::Etc::sourcelist=$TMP_APT/sources.list"
    -o "Dir::Etc::sourceparts=$TMP_APT/sources.list.d"
    -o "Dir::State::lists=$TMP_APT/lists"
    -o "Acquire::AllowInsecureRepositories=true"
    -o "APT::Get::AllowUnauthenticated=true"
    -o "Dpkg::Options::=--force-confdef"
    -o "Dpkg::Options::=--force-confold"
)

echo "[INSTALL] 加载离线仓库索引..."
apt-get "${APT_OPTS[@]}" update || fail "离线仓库索引加载失败"

HOST_ARCH="$(dpkg --print-architecture)"
PKGS=()
KERNEL_TOUCHED=0
while IFS='|' read -r pkg arch ver; do
    [[ -z "${pkg:-}" || "$pkg" == \#* ]] && continue
    if [[ "$arch" == "$HOST_ARCH" ]]; then
        PKGS+=("${pkg}=${ver}")
    else
        PKGS+=("${pkg}:${arch}=${ver}")
    fi
    if [[ "$pkg" =~ ^linux-(image|headers|modules) ]]; then
        KERNEL_TOUCHED=1
    fi
done < "$TARGET_FILE"
[[ ${#PKGS[@]} -gt 0 ]] || fail "target-packages.list 中没有可安装的软件包"

echo "[INSTALL] 精确版本安装 ${#PKGS[@]} 个目标软件包（补丁 ${PATCH_ID}）..."
if ! apt-get "${APT_OPTS[@]}" install "${PKGS[@]}"; then
    echo "[INSTALL][ERROR] 安装失败，请保留现场并检查 /var/log/vulnsight-patch-install.log" >&2
    dpkg --configure -a || true
    exit 13
fi

if [[ "$KERNEL_TOUCHED" -eq 1 ]]; then
    if command -v update-initramfs >/dev/null 2>&1; then
        update-initramfs -u -k all || fail "update-initramfs 执行失败"
    fi
    if command -v update-grub >/dev/null 2>&1; then
        update-grub || fail "update-grub 执行失败"
    fi
fi
if [[ -d /var/lib/dkms ]]; then
    if command -v dkms >/dev/null 2>&1; then
        dkms autoinstall || echo "[INSTALL][WARN] dkms autoinstall 存在失败项，请核对外部驱动" >&2
    fi
fi

mkdir -p /var/lib/vulnsight-patch
cat > /var/lib/vulnsight-patch/current.json <<EOF
{
  "patch_id": "${PATCH_ID}",
  "target_version": "__TARGET_VERSION__",
  "baseline": "__BASELINE__",
  "os_version": "${PATCH_OS_VERSION}",
  "architecture": "${PATCH_ARCH}",
  "installed_at": "$(date -Iseconds)"
}
EOF

if [[ "$IS_KERNEL_REBOOT" == "true" ]]; then
    ok "内核已更新，需按重启策略在业务窗口内执行 reboot"
else
    ok "安装完成（无需因内核重启；服务级重启请按 policy/service-restart.json 处理）"
fi
ok "补丁 ${PATCH_ID} 安装完成"
