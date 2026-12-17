#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PACKAGE_DIR="${SCRIPT_DIR}/packages"
DESKTOP_DIR="${SCRIPT_DIR}/desktop_packages"
LISTS_DIR="${SCRIPT_DIR}/apt_lists"

source /etc/os-release
platform="$ID $VERSION_ID $(dpkg --print-architecture)"
if [[ ! -f "$SCRIPT_DIR/platform" || "$(<"$SCRIPT_DIR/platform")" != "$platform" ]]; then
    echo "补丁包与本机发行版或架构不匹配，或缺少 platform 清单。" >&2
    exit 1
fi

# 检查当前目录
if [ ! -d "${PACKAGE_DIR}" ]; then
    echo "错误：未找到 packages 目录，请进入解压后的补丁目录中执行此脚本！"
    exit 1
fi

mapfile -t MAIN_DEBS < <(find "${PACKAGE_DIR}" -maxdepth 1 -type f -name '*.deb' 2>/dev/null | sort)
mapfile -t DESKTOP_DEBS < <(find "${DESKTOP_DIR}" -maxdepth 1 -type f -name '*.deb' 2>/dev/null | sort)

if [ ${#MAIN_DEBS[@]} -eq 0 ]; then
    echo "错误：packages 目录下没有 .deb 补丁文件！"
    exit 1
fi

ALL_DEBS=("${MAIN_DEBS[@]}")
if [ ${#DESKTOP_DEBS[@]} -gt 0 ]; then
    ALL_DEBS+=("${DESKTOP_DEBS[@]}")
else
    echo "警告：desktop_packages 目录为空，GNOME 相关组件不会被升级。"
fi

# ntp 与 systemd-timesyncd 互斥：本机在用 ntp 时必须跳过后者，否则必然安装失败
if dpkg-query -W -f='${Status}' ntp 2>/dev/null | grep -q 'install ok installed'; then
    FILTERED=()
    for deb in "${ALL_DEBS[@]}"; do
        if dpkg-deb -f "${deb}" Package 2>/dev/null | grep -qx 'systemd-timesyncd'; then
            echo "提示：本机使用 ntp，跳过冲突组件 systemd-timesyncd（$(basename "${deb}")）。"
            continue
        fi
        FILTERED+=("${deb}")
    done
    ALL_DEBS=("${FILTERED[@]}")
fi

echo "[1/5] 基线检查（对比补丁包与本机已安装版本）..."
INSTALL_DEBS=()
UPGRADE_COUNT=0
FRESH_COUNT=0
SKIP_COUNT=0
for deb in "${ALL_DEBS[@]}"; do
    pkg_name=$(dpkg-deb -f "${deb}" Package)
    want_ver=$(dpkg-deb -f "${deb}" Version)
    got_ver=$(dpkg-query -W -f='${Version}' "${pkg_name}" 2>/dev/null || true)
    if [ -z "${got_ver}" ]; then
        FRESH_COUNT=$((FRESH_COUNT + 1))
        INSTALL_DEBS+=("${deb}")
    elif [ "${got_ver}" = "${want_ver}" ]; then
        SKIP_COUNT=$((SKIP_COUNT + 1))
    elif dpkg --compare-versions "${got_ver}" gt "${want_ver}"; then
        echo "  [警告] ${pkg_name} 本机版本 ${got_ver} 高于补丁版本 ${want_ver}，已跳过（不做降级）。"
        SKIP_COUNT=$((SKIP_COUNT + 1))
    else
        UPGRADE_COUNT=$((UPGRADE_COUNT + 1))
        INSTALL_DEBS+=("${deb}")
    fi
done

echo "  待升级 ${UPGRADE_COUNT} 个，新安装 ${FRESH_COUNT} 个，跳过 ${SKIP_COUNT} 个（含已是最新）。"

if [ ${#INSTALL_DEBS[@]} -eq 0 ]; then
    echo "本机所有组件均已达到补丁包版本，无需安装。"
    exit 0
fi

echo "[2/5] 锁定当前系统内核，防止任何意外修改..."
INSTALLED_KERNELS=$(dpkg -l | grep -E '^ii\s+linux-(image|headers|modules|generic|tools)' | awk '{print $2}' || true)
if [ -n "${INSTALLED_KERNELS}" ]; then
    echo "${INSTALLED_KERNELS}" | xargs sudo apt-mark hold > /dev/null
    echo "系统内核包已锁定 (apt-mark hold)。"
fi

echo "[3/5] 安全性校验：扫描补丁包是否含有内核..."
for deb in "${INSTALL_DEBS[@]}"; do
    pkg_name=$(dpkg-deb -f "${deb}" Package)
    if [[ "${pkg_name}" =~ ^linux-(image|headers|modules|generic|tools) ]]; then
        echo "错误：发现内核相关补丁包 [${deb}]，已终止安装！"
        exit 1
    fi
done

echo "[4/5] 批量安装安全补丁（系统组件 + 桌面组件）..."
# dpkg 不按依赖排序，Pre-Depends 带精确版本约束的包会失败；
# 多轮重试（每轮之间先 configure）直到一轮全部成功，覆盖多层依赖链
for round in 1 2 3; do
    echo "  第 ${round} 轮 dpkg 安装..."
    if sudo dpkg --force-confdef --force-confold -i "${INSTALL_DEBS[@]}"; then
        break
    fi
    sudo dpkg --configure -a || true
done

# 完全离线兜底：禁用所有软件源（杜绝联网），使用补丁包自带 apt 索引解析依赖，
# 并把离线 deb 目录当作 apt 的 archives 缓存，由 apt 完成排序与最终配置
OFFLINE_APT_DIR=$(mktemp -d)
trap 'rm -rf "${OFFLINE_APT_DIR}"' EXIT
: > "${OFFLINE_APT_DIR}/sources.list"
mkdir -p "${OFFLINE_APT_DIR}/sources.list.d"
APT_BASE=(-y --no-download
    -o "Dir::Etc::sourcelist=${OFFLINE_APT_DIR}/sources.list"
    -o "Dir::Etc::sourceparts=${OFFLINE_APT_DIR}/sources.list.d")
if [ -d "${LISTS_DIR}" ]; then
    APT_BASE+=(-o "Dir::State::lists=${LISTS_DIR}")
else
    echo "  警告：未找到 apt_lists 目录，依赖解析将退化为使用本机 apt 索引。"
fi

for deb_dir in "${PACKAGE_DIR}" "${DESKTOP_DIR}"; do
    if [ -d "${deb_dir}" ]; then
        echo "  使用 apt 从 $(basename "${deb_dir}") 补齐依赖并完成配置..."
        sudo apt-get install -f "${APT_BASE[@]}" -o "Dir::Cache::archives=${deb_dir}" \
            || echo "  警告：apt 补齐仍有失败项，详见下一步校验结果。"
    fi
done

echo "[5/5] 校验安装结果..."
FAIL_COUNT=0
for deb in "${INSTALL_DEBS[@]}"; do
    pkg_name=$(dpkg-deb -f "${deb}" Package)
    want_ver=$(dpkg-deb -f "${deb}" Version)
    got_ver=$(dpkg-query -W -f='${Version}' "${pkg_name}" 2>/dev/null || true)
    if [ "${got_ver}" != "${want_ver}" ]; then
        echo "  [未生效] ${pkg_name}: 期望 ${want_ver}，实际 ${got_ver:-未安装}"
        FAIL_COUNT=$((FAIL_COUNT + 1))
    fi
done

if [ "${FAIL_COUNT}" -gt 0 ]; then
    echo "=========================================="
    echo " 补丁安装未完全成功：${FAIL_COUNT} 个组件版本未达到目标。"
    echo "=========================================="
    exit 1
fi

echo "=========================================="
echo " 安全补丁升级成功！"
echo " 当前内核版本: $(uname -r) (未发生变动)"
echo " 本次升级 ${UPGRADE_COUNT} 个、新安装 ${FRESH_COUNT} 个、跳过 ${SKIP_COUNT} 个。"
echo "=========================================="
