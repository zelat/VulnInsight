#!/usr/bin/env bash
set -Eeuo pipefail

usage() {
  cat <<'USAGE'
用法：./init.sh [--reset-data] [--no-cache]

重建根目录 Docker Compose 中的全部镜像，启动服务并等待健康检查。
  --reset-data  删除当前 Compose 项目的数据卷。项目、账号和 DSH 数据将被清空。
  --no-cache    构建镜像时禁用 Docker 构建缓存。
  -h, --help    显示帮助。

默认保留数据。可通过 COMPOSE_PROJECT_NAME 指定部署项目。
USAGE
}

reset_data=false
build_args=()
while (( $# > 0 )); do
  case "$1" in
    --reset-data) reset_data=true ;;
    --no-cache) build_args=(--no-cache) ;;
    -h|--help) usage; exit 0 ;;
    *) printf '未知参数 %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd -- "$repo_dir"
compose=(docker compose --file "$repo_dir/docker-compose.yml")

"${compose[@]}" config --quiet

printf '重建 VulnInsight 和 Nessus MCP 镜像。\n'
"${compose[@]}" build "${build_args[@]}"

if [[ "$reset_data" == true ]]; then
  printf '删除当前 Compose 项目的容器和数据卷。\n'
  "${compose[@]}" down --volumes
fi

printf '启动全部服务并等待健康检查。\n'
"${compose[@]}" up --detach --no-build --force-recreate --wait
"${compose[@]}" ps
