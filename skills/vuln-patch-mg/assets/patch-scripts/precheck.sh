#!/usr/bin/env bash
set -euo pipefail

BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_FILE="${BASE}/metadata/target-packages.list"
SOURCE_FILE="${BASE}/metadata/source-versions.json"
PATCH_ID="__PATCH_ID__"
PATCH_OS_VERSION="__PATCH_OS_VERSION__"
PATCH_OS_MAJOR="__PATCH_OS_MAJOR__"
PATCH_ARCH="__PATCH_ARCH__"
SUPPORTED_PRODUCTS="__SUPPORTED_PRODUCTS__"

fail() { echo "[PRECHECK][FAIL] $*" >&2; exit "${2:-10}"; }
ok() { echo "[PRECHECK][OK] $*"; }
warn() { echo "[PRECHECK][WARN] $*"; }

[ -f "$TARGET_FILE" ] || fail "缺少 metadata/target-packages.list"
[ -r /etc/os-release ] || fail "无法读取 /etc/os-release"
# shellcheck disable=SC1091
. /etc/os-release

[[ "${ID:-}" == "ubuntu" ]] || fail "系统不是 Ubuntu：${ID:-unknown}"
[[ "${VERSION_ID:-}" == "$PATCH_OS_MAJOR" ]] || fail "系统版本 ${VERSION_ID:-unknown} 与补丁基线 ${PATCH_OS_VERSION} 不一致"
ok "OS 版本 ${VERSION_ID} 匹配 ${PATCH_OS_VERSION}"

HOST_ARCH="$(dpkg --print-architecture)"
[[ "$HOST_ARCH" == "$PATCH_ARCH" ]] || fail "系统架构 ${HOST_ARCH} 与补丁架构 ${PATCH_ARCH} 不一致"
ok "CPU 架构 ${HOST_ARCH} 匹配"

# 产品版本核对（可通过 PRODUCT_VERSION 或 /etc/vulnsight-product-version 提供）
PRODUCT_VERSION="${PRODUCT_VERSION:-}"
if [[ -z "$PRODUCT_VERSION" && -r /etc/vulnsight-product-version ]]; then
    PRODUCT_VERSION="$(head -n1 /etc/vulnsight-product-version | tr -d '[:space:]')"
fi
if [[ -n "$PRODUCT_VERSION" ]]; then
    case " ${SUPPORTED_PRODUCTS} " in
        *" ${PRODUCT_VERSION} "*) ok "产品版本 ${PRODUCT_VERSION} 属于 supported_products" ;;
        *) fail "产品版本 ${PRODUCT_VERSION} 不在 supported_products（${SUPPORTED_PRODUCTS}）中" ;;
    esac
else
    warn "未提供 PRODUCT_VERSION，跳过产品版本核对"
fi

# 当前补丁序列核对（可通过 CURRENT_PATCH_VERSION 或 /var/lib/vulnsight-patch/current.json 提供）
CURRENT_PATCH_VERSION="${CURRENT_PATCH_VERSION:-}"
if [[ -z "$CURRENT_PATCH_VERSION" && -r /var/lib/vulnsight-patch/current.json ]]; then
    CURRENT_PATCH_VERSION="$(grep -o '"target_version"[[:space:]]*:[[:space:]]*"[^"]*"' /var/lib/vulnsight-patch/current.json | head -n1 | sed 's/.*"\([^"]*\)"$/\1/')"
fi
if [[ -n "$CURRENT_PATCH_VERSION" ]]; then
    if grep -q "\"${CURRENT_PATCH_VERSION}\"" "$SOURCE_FILE"; then
        ok "当前补丁序列 ${CURRENT_PATCH_VERSION} 允许升级到 ${PATCH_ID}"
    else
        fail "当前补丁序列 ${CURRENT_PATCH_VERSION} 不在 supported_sources 中，禁止跨基线升级"
    fi
else
    warn "未检测到当前补丁版本记录，按首次安装处理"
fi

# 软件包管理器状态检查
if command -v fuser >/dev/null 2>&1; then
    if fuser /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock /var/cache/apt/archives/lock >/dev/null 2>&1; then
        fail "检测到 dpkg/apt 进程占用锁，请等待其他安装任务结束"
    fi
fi
AUDIT="$(dpkg --audit 2>&1 || true)"
[[ -z "$AUDIT" ]] || fail "dpkg 状态异常，请先修复：${AUDIT}"
BAD_STATE="$(dpkg-query -W -f='${db:Status-Status}\n' 2>/dev/null | grep -E '^(half-|unpacked|triggers-pending)' | sort -u || true)"
[[ -z "$BAD_STATE" ]] || fail "存在未完成配置的软件包（${BAD_STATE//$'\n'/, }），请先执行 dpkg --configure -a"

# 自动更新守护检查
for unit in apt-daily.timer apt-daily-upgrade.timer unattended-upgrades; do
    if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet "$unit" 2>/dev/null; then
        warn "检测到自动更新服务 ${unit} 处于运行状态，请先按运维规范停用/暂停"
        fail "请停止 ${unit} 后再执行补丁安装"
    fi
done
ok "dpkg 状态正常且无自动更新占用"

# 磁盘空间检查
read -r BOOT_AVAIL < <(df -Pm /boot 2>/dev/null | awk 'NR==2{print $4}')
read -r ROOT_AVAIL < <(df -Pm / | awk 'NR==2{print $4}')
read -r VAR_AVAIL < <(df -Pm /var 2>/dev/null | awk 'NR==2{print $4}')
[[ "${BOOT_AVAIL:-0}" -ge __BOOT_MIN_MB__ ]] || fail "/boot 可用空间 ${BOOT_AVAIL:-0}MB 小于 __BOOT_MIN_MB__MB"
[[ "${ROOT_AVAIL:-0}" -ge __ROOT_MIN_MB__ ]] || fail "/ 可用空间 ${ROOT_AVAIL:-0}MB 小于 __ROOT_MIN_MB__MB"
[[ "${VAR_AVAIL:-0}" -ge __VAR_MIN_MB__ ]] || fail "/var 可用空间 ${VAR_AVAIL:-0}MB 小于 __VAR_MIN_MB__MB"
ok "/boot=${BOOT_AVAIL}MB /=${ROOT_AVAIL}MB /var=${VAR_AVAIL}MB，磁盘空间满足要求"

# apt hold 检查
if command -v apt-mark >/dev/null 2>&1 && [[ -s "$TARGET_FILE" ]]; then
    HELD="$(apt-mark showhold 2>/dev/null || true)"
    while IFS='|' read -r pkg arch ver; do
        [[ -z "${pkg:-}" || "$pkg" == \#* ]] && continue
        if grep -qx "$pkg" <<<"$HELD"; then
            fail "目标软件包 ${pkg} 已被 apt-mark hold，禁止覆盖安装"
        fi
    done < "$TARGET_FILE"
fi
ok "目标软件包未被 apt hold"

# 重复安装检查
ALL_DONE=1
HAVE_PKG=0
while IFS='|' read -r pkg arch ver; do
    [[ -z "${pkg:-}" || "$pkg" == \#* ]] && continue
    HAVE_PKG=1
    got="$(dpkg-query -W -f='${Version}' "${pkg}:${arch}" 2>/dev/null || true)"
    [[ "$got" == "$ver" ]] || ALL_DONE=0
done < "$TARGET_FILE"
if [[ "$HAVE_PKG" -eq 1 && "$ALL_DONE" -eq 1 ]]; then
    echo "[PRECHECK][INFO] 所有目标软件包均已处于补丁版本，无需重复安装"
    exit 11
fi
ok "未检测到重复安装"

# 回滚能力检查
if [[ ! -d /boot ]] || ! ls /boot/vmlinuz-* >/dev/null 2>&1; then
    fail "未检测到可用旧内核，无法保障回滚能力"
fi
mkdir -p /var/backups/vulnsight-patch 2>/dev/null || fail "无法创建备份目录 /var/backups/vulnsight-patch"
ok "旧内核存在且备份目录可写"

# 重启/业务影响提示
echo "[PRECHECK][INFO] 安装后将按策略停止/重启受影响服务，请确认已具备维护窗口。"
echo "[PRECHECK][PASS] 补丁 ${PATCH_ID} 预检查通过"
