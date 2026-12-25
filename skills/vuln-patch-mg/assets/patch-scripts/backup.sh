#!/usr/bin/env bash
set -euo pipefail

BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_FILE="${BASE}/metadata/target-packages.list"
PATCH_ID="__PATCH_ID__"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/vulnsight-patch}"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="${BACKUP_ROOT}/${PATCH_ID}-${STAMP}"

fail() { echo "[BACKUP][FAIL] $*" >&2; exit 12; }
ok() { echo "[BACKUP][OK] $*"; }

[ -f "$TARGET_FILE" ] || fail "缺少 metadata/target-packages.list"
mkdir -p "$BACKUP_DIR"/{system-config,boot-config,package-cache} || fail "无法创建备份目录"

# 1. 软件包基线
dpkg-query -W -f='${Package}\t${Version}\t${Architecture}\n' > "$BACKUP_DIR/packages-before.list"
cp /var/lib/dpkg/status "$BACKUP_DIR/system-config/dpkg-status"
cp -a /etc/apt "$BACKUP_DIR/system-config/apt" 2>/dev/null || true
dpkg --get-selections > "$BACKUP_DIR/dpkg-selections.list"
apt-mark showmanual > "$BACKUP_DIR/apt-mark-manual.list" 2>/dev/null || true

# 2. 内核与启动配置
uname -r > "$BACKUP_DIR/boot-config/kernel-before.txt"
ls -1 /boot > "$BACKUP_DIR/boot-config/boot-files.txt"
cp -a /etc/default/grub "$BACKUP_DIR/boot-config/grub" 2>/dev/null || true
cp -a /etc/fstab "$BACKUP_DIR/boot-config/fstab" 2>/dev/null || true

# 3. 服务状态
{
    echo "{"
    echo "  \"captured_at\": \"$(date -Iseconds)\","
    echo "  \"hostname\": \"$(hostname)\","
    echo "  \"services\": ["
    first=1
    while read -r unit load active sub; do
        [[ -z "${unit:-}" ]] && continue
        [[ "$first" -eq 1 ]] && first=0 || echo ","
        printf '    {"unit": "%s", "load": "%s", "active": "%s", "sub": "%s"}' "$unit" "$load" "$active" "$sub"
    done < <(systemctl list-units --type=service --state=running --no-legend --plain 2>/dev/null | awk '{print $1,$2,$3,$4}')
    echo ""
    echo "  ]"
    echo "}"
} > "$BACKUP_DIR/service-status.json"

# 4. 快照/分区信息
{
    echo "{"
    echo "  \"captured_at\": \"$(date -Iseconds)\","
    echo "  \"root_fstype\": \"$(findmnt -n -o FSTYPE / 2>/dev/null || echo unknown)\","
    echo "  \"lvm\": $(if command -v lvs >/dev/null 2>&1; then lvs --noheadings 2>/dev/null | wc -l; else echo 0; fi),"
    echo "  \"boot_available_mb\": $(df -Pm /boot 2>/dev/null | awk 'NR==2{print $4}')"
    echo "}"
} > "$BACKUP_DIR/snapshot-info.json"

# 5. 缓存待升级包旧版本 deb
MISSING=0
while IFS='|' read -r pkg arch ver; do
    [[ -z "${pkg:-}" || "$pkg" == \#* ]] && continue
    cur_ver="$(dpkg-query -W -f='${Version}' "${pkg}:${arch}" 2>/dev/null || true)"
    [[ -z "$cur_ver" || "$cur_ver" == "$ver" ]] && continue
    target_deb="$BACKUP_DIR/package-cache/${pkg}_${cur_ver}_${arch}.deb"
    [[ -f "$target_deb" ]] && continue
    if [[ -n "${OLD_DEB_CACHE:-}" && -f "${OLD_DEB_CACHE}/${pkg}_${cur_ver}_${arch}.deb" ]]; then
        cp "${OLD_DEB_CACHE}/${pkg}_${cur_ver}_${arch}.deb" "$target_deb"
    elif [[ -f "/var/cache/apt/archives/${pkg}_${cur_ver}_${arch}.deb" ]]; then
        cp "/var/cache/apt/archives/${pkg}_${cur_ver}_${arch}.deb" "$target_deb"
    elif command -v dpkg-repack >/dev/null 2>&1; then
        (cd "$BACKUP_DIR/package-cache" && dpkg-repack "${pkg}:${arch}") >/dev/null 2>&1 || true
        [[ -f "$BACKUP_DIR/package-cache/${pkg}_${cur_ver}_${arch}.deb" ]] || MISSING=$((MISSING + 1))
    else
        echo "[BACKUP][WARN] 无法获取旧版本安装包：${pkg}=${cur_ver}" >&2
        MISSING=$((MISSING + 1))
    fi
done < "$TARGET_FILE"

if [[ "$MISSING" -gt 0 ]]; then
    fail "有 ${MISSING} 个待升级软件包缺少旧版本 deb 缓存，请通过 OLD_DEB_CACHE 提供或安装 dpkg-repack；备份目录：${BACKUP_DIR}"
fi

# 6. 校验备份完整性
for f in packages-before.list dpkg-selections.list system-config/dpkg-status system-config/apt service-status.json snapshot-info.json; do
    [[ -e "$BACKUP_DIR/$f" ]] || fail "备份文件缺失：${f}"
done

echo "$BACKUP_DIR" > "$BACKUP_ROOT/latest-backup-path"
ok "备份完成：${BACKUP_DIR}"
