#!/usr/bin/env bash
set -euo pipefail

BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_FILE="${BASE}/metadata/target-packages.list"
PATCH_ID="__PATCH_ID__"
PATCH_OS_VERSION="__PATCH_OS_VERSION__"
PATCH_ARCH="__PATCH_ARCH__"
REPORT="${REPORT_PATH:-/var/log/vulnsight-patch-verify.json}"

# shellcheck disable=SC1091
. /etc/os-release
HOST_ARCH="$(dpkg --print-architecture)"

PKG_OK=0
PKG_FAILED=0
PKG_DETAILS=()
KERNEL_EXPECTED=""
while IFS='|' read -r pkg arch ver; do
    [[ -z "${pkg:-}" || "$pkg" == \#* ]] && continue
    got="$(dpkg-query -W -f='${Version}' "${pkg}:${arch}" 2>/dev/null || true)"
    if [[ "$got" == "$ver" ]]; then
        PKG_OK=$((PKG_OK + 1))
    else
        PKG_FAILED=$((PKG_FAILED + 1))
        PKG_DETAILS+=("{\"package\":\"${pkg}\",\"architecture\":\"${arch}\",\"expected\":\"${ver}\",\"actual\":\"${got:-not-installed}\"}")
    fi
    if [[ "$pkg" =~ ^linux-image-([0-9]+\.[0-9]+\.[0-9]+-[0-9]+)- ]]; then
        KERNEL_EXPECTED="${BASH_REMATCH[1]}"
    elif [[ "$pkg" =~ ^linux-image-([0-9]+\.[0-9]+\.[0-9]+-[0-9]+)$ ]]; then
        KERNEL_EXPECTED="${BASH_REMATCH[1]}"
    fi
done < "$TARGET_FILE"

package_check="passed"
[[ "$PKG_FAILED" -eq 0 && "$PKG_OK" -gt 0 ]] || package_check="failed"

kernel_check="passed"
if [[ -n "$KERNEL_EXPECTED" ]]; then
    kernel_check="failed"
    [[ "$(uname -r)" == "$KERNEL_EXPECTED"* ]] && kernel_check="passed"
fi

service_check="passed"
for svc in ssh sshd; do
    if systemctl list-unit-files 2>/dev/null | grep -q "^${svc}\.service"; then
        systemctl is-active --quiet "$svc" || service_check="failed"
    fi
done
if command -v systemctl >/dev/null 2>&1; then
    if systemctl --failed --no-legend 2>/dev/null | grep -qE '^[^ ]+\.service'; then
        service_check="failed"
    fi
fi

security_check="passed"
if command -v debsums >/dev/null 2>&1; then
    if [[ -n "$(debsums -c 2>/dev/null || true)" ]]; then
        security_check="failed"
    fi
fi
if find /etc/ssh /etc/apt -maxdepth 3 -name '*.dpkg-dist' 2>/dev/null | grep -q .; then
    security_check="failed"
fi

reboot_pending=false
[[ -f /var/run/reboot-required ]] && reboot_pending=true

business_check="passed"
if [[ -n "${BUSINESS_CHECK_CMD:-}" ]]; then
    if bash -c "$BUSINESS_CHECK_CMD"; then
        business_check="passed"
    else
        business_check="failed"
    fi
else
    business_check="skipped"
fi

install_status="failed"
[[ "$package_check" == "passed" ]] && install_status="success"

verification_status="failed"
if [[ "$package_check" == "passed" && "$kernel_check" == "passed" && "$service_check" == "passed" \
   && "$security_check" == "passed" && "$reboot_pending" == "false" ]] \
   && [[ "$business_check" == "passed" || "$business_check" == "skipped" ]]; then
    verification_status="passed"
fi

{
    echo "{"
    echo "  \"patch_id\": \"${PATCH_ID}\","
    echo "  \"device_id\": \"${DEVICE_ID:-$(hostname)}\","
    echo "  \"os_family\": \"deb\","
    echo "  \"os_version\": \"${VERSION_ID:-}\","
    echo "  \"architecture\": \"${HOST_ARCH}\","
    echo "  \"install_status\": \"${install_status}\","
    echo "  \"package_check\": \"${package_check}\","
    echo "  \"package_summary\": {\"ok\": ${PKG_OK}, \"failed\": ${PKG_FAILED}},"
    echo "  \"kernel_check\": \"${kernel_check}\","
    echo "  \"running_kernel\": \"$(uname -r)\","
    echo "  \"service_check\": \"${service_check}\","
    echo "  \"business_check\": \"${business_check}\","
    echo "  \"security_check\": \"${security_check}\","
    echo "  \"reboot_pending\": ${reboot_pending},"
    echo "  \"verification_status\": \"${verification_status}\","
    echo "  \"verified_at\": \"$(date -Iseconds)\","
    echo "  \"failed_packages\": ["
    if [[ ${#PKG_DETAILS[@]} -gt 0 ]]; then
        first=1
        for item in "${PKG_DETAILS[@]}"; do
            [[ "$first" -eq 1 ]] && first=0 || echo ","
            printf '    %s' "$item"
        done
        echo ""
    fi
    echo "  ]"
    echo "}"
} > "$REPORT"

echo "[VERIFY] 结果已写入 ${REPORT}：verification_status=${verification_status}（package=${package_check}, kernel=${kernel_check}, service=${service_check}, reboot_pending=${reboot_pending}）"
[[ "$verification_status" == "passed" ]] || exit 14
