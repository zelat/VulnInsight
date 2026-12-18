"""Extend the pinned Tenable server with publication-scoped Ubuntu patch audits."""
import asyncio
import hashlib
import json
from datetime import date, datetime
from ipaddress import ip_address

from fastmcp import Context
from tenable_mcp.server import main, mcp

FAMILY = "Ubuntu Local Security Checks"
lock = asyncio.Lock()


def publication_day(value):
    value = value.replace("/", "-")
    if len(value) == 10:
        return date.fromisoformat(value)
    return datetime.fromisoformat(value.replace("Z", "+00:00")).date()


def select_plugins(tio, family_id, start, end):
    if start > end:
        raise ValueError("开始日期晚于结束日期")
    missing = {int(p["id"]) for p in tio.plugins.family_details(family_id)["plugins"]}
    selected = set()
    undated = 0
    for plugin in tio.plugins.list():
        pid = int(plugin["id"])
        if pid not in missing:
            continue
        missing.remove(pid)
        attrs = plugin.get("attributes", plugin)
        if isinstance(attrs, list):
            attrs = {v["attribute_name"]: v["attribute_value"] for v in attrs}
        published = attrs.get("vuln_publication_date")
        if not published:
            undated += 1
        elif start <= publication_day(published) <= end:
            selected.add(pid)
        if not missing:
            break
    if missing or not selected:
        raise ValueError("插件目录不完整或日期范围没有匹配的 Ubuntu 补丁检查")
    return selected, undated


def fingerprint(scan_id, target, start, end, ids):
    data = [scan_id, target, start.isoformat(), end.isoformat(), sorted(ids)]
    return hashlib.sha256(json.dumps(data).encode()).hexdigest()


def read_selected(tio, scan_id):
    editor = tio.editor.obj_details("scan", scan_id)
    families = editor["plugins"]["families"]
    ubuntu = families[FAMILY]
    if ubuntu["status"] != "mixed" or any(
        f["status"] != "disabled" for name, f in families.items() if name != FAMILY
    ):
        raise ValueError("扫描配置已变化或插件状态未生效")
    rows = tio.get(f"editor/scan/{scan_id}/families/{int(ubuntu['id'])}").json()["plugins"]
    if any(row["status"] not in ("enabled", "disabled") for row in rows):
        raise ValueError("无法确认逐项插件状态")
    return {int(row["id"]) for row in rows if row["status"] == "enabled"}


def configure(tio, scan_id, target, start, end):
    editor = tio.editor.obj_details("scan", scan_id)
    families = editor["plugins"]["families"]
    selected, undated = select_plugins(tio, int(families[FAMILY]["id"]), start, end)
    plugins = {name: {"id": int(f["id"]), "status": "disabled"} for name, f in families.items()}
    plugins[FAMILY].update(status="mixed", mixedDefault="disabled", selectedStatus="disabled",
                           individual={str(pid): "enabled" for pid in sorted(selected)})
    tio.put(f"scans/{scan_id}", json={"uuid": editor["uuid"], "plugins": plugins})
    if read_selected(tio, scan_id) != selected:
        raise ValueError("已写入配置，但回读与所选插件不一致；请检查任务")
    return {"scan_id": scan_id, "target": target, "start": start.isoformat(), "end": end.isoformat(),
            "plugins": len(selected), "excluded_without_date": undated,
            "scope_digest": fingerprint(scan_id, target, start, end, selected)}


def launch(tio, scan_id, target, start, end, scope_digest):
    selected = read_selected(tio, scan_id)
    if not selected or fingerprint(scan_id, target, start, end, selected) != scope_digest:
        raise ValueError("初扫范围与当前配置不一致，启动已停止")
    return {"scan_uuid": str(tio.scans.launch(scan_id, targets=[target]))}


def arguments(ctx, scan_id, target):
    if scan_id <= 0 or ctx.lifespan_context["config"].mock:
        raise ValueError("需要真实租户和有效任务 ID")
    return ctx.lifespan_context["tio"], scan_id, str(ip_address(target))


@mcp.tool()
async def tenable_set_ubuntu_patch_dates(scan_id: int, target: str, start: date, end: date,
                                        ctx: Context) -> dict:
    """Replace plugin selection of a dedicated editable scan with Ubuntu checks in an inclusive date range."""
    async with lock:
        return await asyncio.to_thread(configure, *arguments(ctx, scan_id, target), start, end)


@mcp.tool()
async def tenable_launch_ubuntu_patch_dates(scan_id: int, target: str, start: date, end: date,
                                           scope_digest: str, ctx: Context) -> dict:
    """Verify the frozen plugin selection and launch one credentialed patch audit on one IP."""
    async with lock:
        return await asyncio.to_thread(launch, *arguments(ctx, scan_id, target), start, end, scope_digest)


if __name__ == "__main__":
    main()
