#!/usr/bin/env bash
set -euo pipefail

BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_FILE="${BASE}/metadata/target-packages.list"
PATCH_ID="__PATCH_ID__"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/vulnsight-patch}"
BACKUP_DIR="${1:-${BACKUP_DIR:-}}"

fail() { echo "[ROLLBACK][FAIL] $*" >&2; exit 15; }
ok() { echo "[ROLLBACK][OK] $*"; }

if [[ -z "$BACKUP_DIR" && -r "$BACKUP_ROOT/latest-backup-path" ]]; then
    BACKUP_DIR="$(cat "$BACKUP_ROOT/latest-backup-path")"
fi
[[ -n "$BACKUP_DIR" && -d "$BACKUP_DIR" ]] || fail "未找到有效备份目录，请通过参数传入备份路径"
[[ -f "$BACKUP_DIR/packages-before.list" ]] || fail "备份目录缺少 packages-before.list"
[[ -f "$TARGET_FILE" ]] || fail "缺少 metadata/target-packages.list"

# 1. 修复中断的 dpkg 事务
if [[ -n "$(dpkg --audit 2>&1 || true)" ]]; then
    echo "[ROLLBACK] 检测到未完成事务，先执行 dpkg --configure -a ..."
    dpkg --configure -a || fail "dpkg 事务修复失败，请人工干预后再回滚"
fi

export DEBIAN_FRONTEND=noninteractive
for unit in apt-daily.timer apt-daily-upgrade.timer unattended-upgrades; do
    if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet "$unit" 2>/dev/null; then
        systemctl stop "$unit" || true
    fi
done

# 2. 按备份包缓存逐包降级
RESTORED=0
while IFS='|' read -r pkg arch target_ver; do
    [[ -z "${pkg:-}" || "$pkg" == \#* ]] && continue
    old_ver="$(awk -F'\t' -v p="$pkg" -v a="$arch" '$1==p && $3==a {print $2; exit}' "$BACKUP_DIR/packages-before.list")"
    [[ -z "$old_ver" || "$old_ver" == "$target_ver" ]] && continue
    cur_ver="$(dpkg-query -W -f='${Version}' "${pkg}:${arch}" 2>/dev/null || true)"
    [[ "$cur_ver" == "$old_ver" ]] && continue
    old_deb="$BACKUP_DIR/package-cache/${pkg}_${old_ver}_${arch}.deb"
    if [[ -f "$old_deb" ]]; then
        echo "[ROLLBACK] 降级 ${pkg}:${arch} ${cur_ver:-none} -> ${old_ver}"
        dpkg --force-confdef --force-confold -i "$old_deb" || fail "降级 ${pkg} 失败"
        RESTORED=$((RESTORED + 1))
    else
        fail "缺少旧版本缓存 ${old_deb}，无法回滚 ${pkg}"
    fi
done < "$TARGET_FILE"

# 3. 按需恢复 dpkg 状态与配置，并清理 .dpkg-dist
if [[ "${RESTORE_DPKG_STATUS:-0}" == "1" && -f "$BACKUP_DIR/system-config/dpkg-status" ]]; then
    cp -a "$BACKUP_DIR/system-config/dpkg-status" /var/lib/dpkg/status
    ok "已恢复 dpkg status 备份"
fi
if [[ -d "$BACKUP_DIR/system-config/apt" ]]; then
    cp -a "$BACKUP_DIR/system-config/apt/." /etc/apt/
    ok "已恢复 /etc/apt 配置备份"
fi
find /etc/ssh /etc/apt -maxdepth 3 -name '*.dpkg-dist' -delete 2>/dev/null || true

cat > /var/lib/vulnsight-patch/current.json <<EOF
{
  "patch_id": "rolled-back",
  "target_version": "__BASELINE__",
  "baseline": "__BASELINE__",
  "rolled_back_from": "${PATCH_ID}",
  "rolled_back_at": "$(date -Iseconds)"
}
EOF

ok "软件包降级回滚完成（恢复 ${RESTORED} 个包）；如涉及内核/全盘快照请按 policy/rollback-policy.json 执行基础设施回滚"
