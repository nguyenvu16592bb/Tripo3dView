#!/usr/bin/env python3
"""
MCP (Model Context Protocol) stdio server for TRIPO 3D Studio.
Exposes the studio backend (workspace FBX file manager + Blender jobs) as MCP tools, so Claude Desktop
or any MCP client can create / convert / merge / rename / delete Mixamo FBX files through Blender.

Requires backend/server.py running (default http://127.0.0.1:8787, override with TS_URL).

Claude Desktop config (claude_desktop_config.json):
  "mcpServers": { "tripo-studio": { "command": "python", "args": ["/path/to/tripo-studio/backend/mcp_server.py"] } }
"""
import json, os, sys, time, urllib.parse, urllib.request

TS = os.environ.get("TS_URL", "http://127.0.0.1:8787").rstrip("/")
PROTO = "2024-11-05"


def http(path, data=None):
    req = urllib.request.Request(TS + path, data=json.dumps(data).encode() if data is not None else None, method="POST" if data is not None else "GET", headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())


OPS = ["info", "convert", "mixamo_rename", "merge_anims", "strip_mesh", "list_actions", "rename_action", "delete_action", "apply_transforms",
       "rescale", "set_fps", "decimate", "remesh", "uv_smart", "bake_maps", "bvh_to_fbx", "fbx_to_bvh", "addon_import", "addon_export"]

TOOLS = [
    {"name": "studio_status", "description": "Trạng thái backend, Blender, MCP addon, cấu hình AI.", "inputSchema": {"type": "object", "properties": {}}},
    {"name": "list_files", "description": "Liệt kê file trong workspace (FBX/GLB/BVH...).", "inputSchema": {"type": "object", "properties": {}}},
    {"name": "blender_op", "description": "Chạy thao tác Blender trên file workspace. Kết quả luôn là file MỚI, file gốc được giữ nguyên + backup. ops: " + ", ".join(OPS) +
     ". params ví dụ: convert {to:'fbx'|'glb'|'obj'|'bvh'|'usdz'|'blend', preset:'mixamo'|'unity'|'unreal'}; merge_anims inputs=[model.fbx, anim1.fbx, anim2.fbx]; rename_action {old,new}; delete_action {name}; decimate {ratio}; bvh_to_fbx {mixamo:'1'}.",
     "inputSchema": {"type": "object", "properties": {"op": {"type": "string", "enum": OPS}, "inputs": {"type": "array", "items": {"type": "string"}}, "params": {"type": "object"}}, "required": ["op"]}},
    {"name": "rename_file", "description": "Đổi tên file trong workspace.", "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}, "new_name": {"type": "string"}}, "required": ["path", "new_name"]}},
    {"name": "duplicate_file", "description": "Nhân bản file.", "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
    {"name": "delete_file", "description": "Xoá file (chuyển vào workspace/.trash, có thể khôi phục).", "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
    {"name": "blender_scene_info", "description": "Đọc scene của Blender đang mở qua Blender MCP addon.", "inputSchema": {"type": "object", "properties": {}}},
]


def call_tool(name, a):
    if name == "studio_status":
        return http("/api/status")
    if name == "list_files":
        return http("/api/files")
    if name == "rename_file":
        return http("/api/files/rename", {"path": a["path"], "new_name": a["new_name"]})
    if name == "duplicate_file":
        return http("/api/files/duplicate", {"path": a["path"]})
    if name == "delete_file":
        return http("/api/files/delete", {"path": a["path"]})
    if name == "blender_scene_info":
        return http("/api/blender/scene")
    if name == "blender_op":
        j = http("/api/blender/op", {"op": a["op"], "inputs": a.get("inputs", []), "params": a.get("params", {})})["job"]
        for _ in range(1800):
            time.sleep(1)
            j = http("/api/jobs/%d" % j["id"])["job"]
            if j["status"] in ("done", "error"):
                return j
        return {"error": "timeout", "job": j}
    raise ValueError("tool không tồn tại: " + name)


def send(o):
    sys.stdout.write(json.dumps(o, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            m = json.loads(line)
        except ValueError:
            continue
        mid, meth, p = m.get("id"), m.get("method"), m.get("params") or {}
        if mid is None:  # notification
            continue
        try:
            if meth == "initialize":
                res = {"protocolVersion": p.get("protocolVersion", PROTO), "capabilities": {"tools": {}}, "serverInfo": {"name": "tripo-studio", "version": "1.0.0"}}
            elif meth == "tools/list":
                res = {"tools": TOOLS}
            elif meth == "tools/call":
                try:
                    out = call_tool(p["name"], p.get("arguments") or {})
                    res = {"content": [{"type": "text", "text": json.dumps(out, ensure_ascii=False, indent=1)}], "isError": bool(isinstance(out, dict) and out.get("status") == "error")}
                except Exception as e:
                    res = {"content": [{"type": "text", "text": "Lỗi: %s (backend %s có chạy không?)" % (e, TS)}], "isError": True}
            elif meth == "ping":
                res = {}
            else:
                send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "method not found"}})
                continue
            send({"jsonrpc": "2.0", "id": mid, "result": res})
        except Exception as e:
            send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32603, "message": str(e)}})


if __name__ == "__main__":
    main()
