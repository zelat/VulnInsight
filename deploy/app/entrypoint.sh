#!/bin/sh
# 启动前修复数据卷权限（兼容历史 root 属主数据卷），再以 node 用户运行应用
set -e

DATA_DIR=/app/server/data

diagnose() {
  echo "[entrypoint] ERROR: 数据目录不可写或文件系统异常: $DATA_DIR" >&2
  echo "[entrypoint] 当前用户: $(id)" >&2
  ls -ldn "$DATA_DIR" 2>&1 >&2 || true
  ls -ln "$DATA_DIR" 2>&1 | head -n 10 >&2 || true
  echo "[entrypoint] 挂载与空间信息:" >&2
  mount | grep -E " /app| /$" >&2 || true
  df -h "$DATA_DIR" 2>&1 >&2 || true
  echo "[entrypoint] 请确认: 1) 数据卷非只读且磁盘/I/O 正常；2) docker-compose 的 vulninsight 服务具备 cap_add: CHOWN/SETUID/SETGID；3) 数据卷可被 node 用户(uid 1000)或当前用户写入。" >&2
}

run_as() {
  # $1 为用户命令前缀（如 "su-exec node"），空表示当前用户
  if [ -n "$1" ]; then
    $1 sh -c "$2"
  else
    sh -c "$2"
  fi
}

check_writable() {
  run_as "$1" "touch '$DATA_DIR/.write-test' && rm -f '$DATA_DIR/.write-test'" 2>/dev/null || return 1
  PROBE_DB="$DATA_DIR/.sqlite-probe-$(date +%s)-$$.db"
  # 清理历史探测残留（必须以目标用户身份清理，避免 root 无权限删除 node 属主文件）
  run_as "$1" "rm -f '$DATA_DIR'/.sqlite-probe*.db '$DATA_DIR'/.sqlite-probe*.db-*" 2>/dev/null || true
  # 模拟应用真实 SQLite 写入（创建/写入/删除），提前暴露磁盘配额、I/O 或只读文件系统问题
  PROBE_ERR="$(run_as "$1" "node -e \"const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync('$PROBE_DB'); db.exec('CREATE TABLE probe(x)'); db.exec('INSERT INTO probe VALUES(1)'); db.close();\"" 2>&1)" || {
    echo "[entrypoint] SQLite 写入探测失败 ($DATA_DIR): $PROBE_ERR" >&2
    run_as "$1" "rm -f '$PROBE_DB' '$PROBE_DB'-*" 2>/dev/null || true
    return 1
  }
  run_as "$1" "rm -f '$PROBE_DB' '$PROBE_DB'-*" 2>/dev/null || true
  return 0
}

mkdir -p "$DATA_DIR"

if [ "$(id -u)" = "0" ]; then
  if command -v su-exec >/dev/null 2>&1 && su-exec node true 2>/dev/null; then
    # 修复历史 root 属主数据卷（无 CAP_CHOWN 时忽略，继续用写测试判断）
    chown -R node:node "$DATA_DIR" 2>/dev/null || true
    if check_writable "su-exec node"; then
      exec su-exec node "$@"
    fi
    diagnose
    exit 1
  fi
  # 无法降权（例如缺少 CAP_SETUID）：若当前 root 可写数据卷则直接运行，否则给出明确诊断
  if check_writable ""; then
    exec "$@"
  fi
  diagnose
  exit 1
fi

if check_writable ""; then
  exec "$@"
fi
diagnose
exit 1
