#!/usr/bin/env python3
"""
TRIPO 3D Studio backend (Python stdlib only)
  - Serves the web app (static files)
  - Workspace file manager: list / upload / download / rename / duplicate / delete (to .trash)
  - Blender bridge:
      * headless:  blender -b --factory-startup -P blender_scripts/ts_ops.py -- job.json   (batch FBX ops)
      * MCP addon: TCP JSON socket of the "Blender MCP" addon (ahujasid/blender-mcp, default localhost:9876)
  - AI proxy: Meshy / local Hunyuan3D-2 server (Tripo: không dùng API key, chỉ nhập file) (only when keys/URL are configured)

Run:  python backend/server.py            -> http://127.0.0.1:8787
Env:  BLENDER_PATH, BLENDER_MCP_HOST, BLENDER_MCP_PORT, TS_WORKSPACE, MESHY_API_KEY, HUNYUAN_URL, ANTHROPIC_API_KEY
Tripo: KHÔNG dùng API key — tải file (FBX/GLB) từ tripo3d.ai rồi nạp vào ô Tripo ở panel Đồng bộ.
"""
import argparse, base64, glob, json, os, queue, re, shutil, socket, subprocess, sys, threading, time, traceback, urllib.error, urllib.parse, urllib.request, uuid
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

VERSION = "1.0.0"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.join(ROOT, "blender_scripts")
WS = os.path.abspath(os.environ.get("TS_WORKSPACE", os.path.join(ROOT, "workspace")))
ADDON_HOST = os.environ.get("BLENDER_MCP_HOST", "localhost")
ADDON_PORT = int(os.environ.get("BLENDER_MCP_PORT", "9876"))
ALLOW_EXEC = False
MAX_UPLOAD = 1024 * 1024 * 1024  # 1 GB
os.makedirs(WS, exist_ok=True)


# ---------------------------------------------------------------- helpers
def log(*a):
    print(time.strftime("[%H:%M:%S]"), *a, flush=True)


def _blender_version_key(path):
    """Khoá sắp xếp theo version trong tên thư mục (blender-5.1.2-... > blender-4.2.9-...)."""
    nums = [int(x) for x in re.findall(r"\d+", os.path.basename(os.path.dirname(path)))]
    return (nums + [0, 0, 0])[:3]


def find_blender():
    # Ưu tiên: BLENDER_PATH > PATH > thư mục cài phổ biến (kể cả bản giải nén
    # ngoài PATH như ~/workspace/.blender/blender-5.1.2-linux-x64/blender).
    cands = [os.environ.get("BLENDER_PATH"), shutil.which("blender")]
    if sys.platform.startswith("win"):
        for base in [os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", "")]:
            bf = os.path.join(base or "", "Blender Foundation")
            if os.path.isdir(bf):
                for d in sorted(os.listdir(bf), reverse=True):
                    cands.append(os.path.join(bf, d, "blender.exe"))
    elif sys.platform == "darwin":
        cands.append("/Applications/Blender.app/Contents/MacOS/Blender")
    else:
        cands += ["/usr/bin/blender", "/snap/bin/blender", "/opt/blender/blender"]
        home = os.path.expanduser("~")
        extra = []
        for pat in (os.path.join(home, "workspace", ".blender", "*", "blender"),
                    os.path.join(home, ".blender", "*", "blender"),
                    os.path.join(home, "blender*", "blender"),
                    "/opt/blender*/blender"):
            extra += [p for p in glob.glob(pat) if os.path.isfile(p) and os.access(p, os.X_OK)]
        # bản mới nhất trước (theo version trong tên thư mục, rồi tên đường dẫn)
        extra.sort(key=lambda p: (_blender_version_key(p), p), reverse=True)
        cands += extra
    for c in cands:
        if c and os.path.isfile(c):
            return c
    return None


_bl_cache = {}


def blender_info():
    path = find_blender()
    if not path:
        return None
    if path not in _bl_cache:
        ver = "?"
        try:
            out = subprocess.run([path, "-b", "--factory-startup", "--version"], capture_output=True, text=True, timeout=60).stdout
            m = re.search(r"Blender\s+([\d.]+)", out)
            ver = m.group(1) if m else ver
        except Exception as e:  # noqa
            ver = "lỗi: %s" % e
        _bl_cache[path] = {"path": path, "version": ver}
    return _bl_cache[path]


def safe_path(rel, must_exist=False):
    rel = (rel or "").replace("\\", "/").lstrip("/")
    p = os.path.abspath(os.path.join(WS, rel))
    if not (p == WS or p.startswith(WS + os.sep)):
        raise ValueError("đường dẫn ngoài workspace")
    if must_exist and not os.path.exists(p):
        raise FileNotFoundError(rel)
    return p


def rel_of(p):
    return os.path.relpath(p, WS).replace("\\", "/")


def clean_name(n):
    n = os.path.basename((n or "file").replace("\\", "/"))
    n = re.sub(r"[^\w.\- ]+", "_", n).strip() or "file"
    return n[:120]


def unique(dirpath, name):
    base, ext = os.path.splitext(name)
    cand, i = os.path.join(dirpath, name), 1
    while os.path.exists(cand):
        cand = os.path.join(dirpath, "%s_%d%s" % (base, i, ext))
        i += 1
    return cand


def backup(path):
    if not os.path.isfile(path):
        return None
    d = os.path.join(WS, ".backup")
    os.makedirs(d, exist_ok=True)
    dst = os.path.join(d, time.strftime("%Y%m%d-%H%M%S_") + os.path.basename(path))
    shutil.copy2(path, dst)
    return rel_of(dst)


def list_files():
    out = []
    for dp, dn, fn in os.walk(WS):
        dn[:] = [d for d in dn if not d.startswith(".")]
        for f in fn:
            if f.startswith("."):
                continue
            p = os.path.join(dp, f)
            st = os.stat(p)
            out.append({"path": rel_of(p), "size": st.st_size, "mtime": st.st_mtime, "ext": os.path.splitext(f)[1][1:].lower()})
    out.sort(key=lambda x: -x["mtime"])
    return out


# ---------------------------------------------------------------- Blender MCP addon socket
def addon_call(cmd_type, params=None, timeout=120):
    s = socket.create_connection((ADDON_HOST, ADDON_PORT), timeout=5)
    s.settimeout(timeout)
    try:
        s.sendall(json.dumps({"type": cmd_type, "params": params or {}}).encode("utf-8"))
        buf = b""
        while True:
            chunk = s.recv(65536)
            if not chunk:
                break
            buf += chunk
            try:
                return json.loads(buf.decode("utf-8"))
            except ValueError:
                continue
        return json.loads(buf.decode("utf-8"))
    finally:
        s.close()


def addon_reachable():
    try:
        socket.create_connection((ADDON_HOST, ADDON_PORT), timeout=0.5).close()
        return True
    except OSError:
        return False


# ---------------------------------------------------------------- jobs
JOBS = {}
JOBQ = queue.Queue()
_jid = [0]
_jlock = threading.Lock()
ADDON_OPS = {"addon_import", "addon_export", "scene_info"}


def new_job(op, inputs, params, mode):
    with _jlock:
        _jid[0] += 1
        j = {"id": _jid[0], "op": op, "inputs": inputs, "params": params, "mode": mode, "status": "queued", "message": "", "created": time.time(), "result": None, "log": ""}
        JOBS[j["id"]] = j
    JOBQ.put(j)
    return j


def public(j):
    return {k: j[k] for k in ("id", "op", "mode", "status", "message", "result", "created")} | {"log": j["log"][-4000:]}


def worker():
    while True:
        j = JOBQ.get()
        j["status"] = "running"
        try:
            run_job(j)
            if j["status"] == "running":
                j["status"] = "done"
        except Exception as e:
            j["status"] = "error"
            j["message"] = str(e)
            j["log"] += traceback.format_exc()
            log("job", j["id"], "error:", e)


def run_job(j):
    op, params = j["op"], dict(j["params"] or {})
    inputs = [safe_path(p, True) for p in j["inputs"]]
    for p in inputs:  # originals are never modified, but keep a backup copy anyway
        j.setdefault("backups", []).append(backup(p))
    spec = {"op": op, "inputs": inputs, "params": params, "workspace": WS, "out_dir": os.path.join(WS, "out")}
    os.makedirs(spec["out_dir"], exist_ok=True)
    bl = find_blender()
    mode = j["mode"]
    if mode == "auto":
        mode = "addon" if op in ADDON_OPS else "headless"
    j["mode"] = mode
    if mode == "headless":
        if not bl:
            raise RuntimeError("Chưa cấu hình Blender: backend không tìm thấy Blender (đặt BLENDER_PATH hoặc thêm blender vào PATH). Chưa chạy op '%s'." % op)
        tmp = os.path.join(WS, ".jobs")
        os.makedirs(tmp, exist_ok=True)
        spec["result_path"] = os.path.join(tmp, "job_%d_result.json" % j["id"])
        sp = os.path.join(tmp, "job_%d.json" % j["id"])
        with open(sp, "w", encoding="utf-8") as f:
            json.dump(spec, f)
        cmd = [bl, "-b", "--factory-startup", "-noaudio", "--python-exit-code", "3", "-P", os.path.join(SCRIPTS, "ts_ops.py"), "--", sp]
        log("blender", " ".join(cmd))
        pr = subprocess.run(cmd, capture_output=True, text=True, timeout=int(os.environ.get("TS_JOB_TIMEOUT", "1800")))
        j["log"] = (pr.stdout or "") + "\n" + (pr.stderr or "")
        if not os.path.isfile(spec["result_path"]):
            raise RuntimeError("Blender thoát mã %s, không có kết quả (xem log)" % pr.returncode)
        with open(spec["result_path"], encoding="utf-8") as f:
            res = json.load(f)
    else:
        if not addon_reachable():
            raise RuntimeError("Blender MCP addon không chạy ở %s:%d (bật addon trong Blender, bấm 'Connect')." % (ADDON_HOST, ADDON_PORT))
        with open(os.path.join(SCRIPTS, "ts_ops.py"), encoding="utf-8") as f:
            code = f.read()
        code += "\nrun_addon(%r)\n" % json.dumps(spec)
        r = addon_call("execute_code", {"code": code}, timeout=1800)
        if r.get("status") != "success":
            raise RuntimeError("Addon lỗi: %s" % r.get("message"))
        out = str((r.get("result") or {}).get("result", r.get("result")))
        j["log"] = out
        m = re.search(r"TS_RESULT:(\{.*\})", out)
        if not m:
            raise RuntimeError("Addon không trả kết quả TS_RESULT")
        res = json.loads(m.group(1))
    if not res.get("ok"):
        raise RuntimeError(res.get("error", "thất bại"))
    res["outputs"] = [rel_of(p) for p in res.get("outputs", [])]
    j["result"] = res
    j["message"] = res.get("message", "xong")


threading.Thread(target=worker, daemon=True).start()


# ---------------------------------------------------------------- AI proxy
def http_json(url, method="GET", data=None, headers=None, timeout=60):
    body = json.dumps(data).encode() if data is not None else None
    h = {"content-type": "application/json", "accept": "application/json"} | (headers or {})
    req = urllib.request.Request(url, data=body, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        raise RuntimeError("HTTP %d: %s" % (e.code, e.read().decode(errors="replace")[:500]))


def http_multipart(url, field, filename, data, ctype, headers):
    bnd = uuid.uuid4().hex
    body = (("--%s\r\nContent-Disposition: form-data; name=\"%s\"; filename=\"%s\"\r\nContent-Type: %s\r\n\r\n" % (bnd, field, filename, ctype)).encode() + data + ("\r\n--%s--\r\n" % bnd).encode())
    req = urllib.request.Request(url, data=body, method="POST", headers=headers | {"content-type": "multipart/form-data; boundary=" + bnd})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        raise RuntimeError("HTTP %d: %s" % (e.code, e.read().decode(errors="replace")[:500]))


def save_url(url, name):
    d = os.path.join(WS, "ai")
    os.makedirs(d, exist_ok=True)
    dst = unique(d, clean_name(name))
    with urllib.request.urlopen(url, timeout=300) as r, open(dst, "wb") as f:
        shutil.copyfileobj(r, f)
    return rel_of(dst)


def ai_config():
    return {"meshy": bool(os.environ.get("MESHY_API_KEY")), "hunyuan": bool(os.environ.get("HUNYUAN_URL")), "llm": bool(os.environ.get("ANTHROPIC_API_KEY"))}


ASSIST_STEPS = ["autorig", "rename", "validate", "normalize", "mirror", "smoothw", "cont", "smooth", "loop", "ground", "analyze", "decimate", "uv", "retarget", "export", "sync", "syncfbx", "verifylock"]


def ai_assist(text):
    """Turn a user request into a plan of studio steps with Claude (Anthropic Messages API). The browser previews it and asks for confirmation."""
    if not os.environ.get("ANTHROPIC_API_KEY"):
        raise RuntimeError("ANTHROPIC_API_KEY chưa cấu hình")
    system = ("You plan actions for a 3D rig/animation web studio. Reply ONLY with JSON: {\"steps\":[{\"id\":...,\"arg\":...,\"text\":\"short Vietnamese description\"}]}. "
              "Allowed ids: autorig(arg: adult|chibi|auto), rename(arg: mixamo|tripo|v2fun|hunyuan|blender), validate, normalize, mirror, smoothw (smooth skin weights), "
              "cont (fix quaternion flips), smooth (smooth clip), loop, ground, analyze, decimate(arg: ratio 0.05-1), uv, retarget, export(arg: glb|fbx|obj|bvh|usdz|stl), "
              "sync (merge Tripo/Meshy/Hunyuan into the locked Mixamo standard), syncfbx (export the merged file as FBX), verifylock. Use only these ids, in a sensible order. If nothing applies return {\"steps\":[]}.")
    body = {"model": os.environ.get("ANTHROPIC_MODEL", "claude-haiku-5-5"), "max_tokens": 600, "system": system, "messages": [{"role": "user", "content": text[:2000]}]}
    r = http_json("https://api.anthropic.com/v1/messages", "POST", body, {"x-api-key": os.environ["ANTHROPIC_API_KEY"], "anthropic-version": "2023-06-01"}, timeout=60)
    txt = "".join(c.get("text", "") for c in r.get("content", []) if c.get("type") == "text")
    m = re.search(r"\{.*\}", txt, re.S)
    steps = json.loads(m.group(0)).get("steps", []) if m else []
    return {"steps": [x for x in steps if isinstance(x, dict) and x.get("id") in ASSIST_STEPS][:12], "model": body["model"]}


def split_data_uri(uri):
    m = re.match(r"data:([\w/+.-]+);base64,(.*)", uri or "", re.S)
    return (m.group(1), base64.b64decode(m.group(2))) if m else (None, None)


AI_DONE = {}


def ai_generate(b):
    prov, prompt, image = b.get("provider"), (b.get("prompt") or "").strip(), b.get("image")
    if not ai_config().get(prov):
        raise RuntimeError("%s chưa cấu hình" % prov)
    if prov == "meshy":
        H = {"Authorization": "Bearer " + os.environ["MESHY_API_KEY"]}
        if image:
            r = http_json("https://api.meshy.ai/openapi/v1/image-to-3d", "POST", {"image_url": image, "enable_pbr": True, "should_texture": True}, H)
            return "i:" + r["result"]
        r = http_json("https://api.meshy.ai/openapi/v2/text-to-3d", "POST", {"mode": "preview", "prompt": prompt, "art_style": "realistic" if b.get("style") == "realistic" else "sculpture"}, H)
        return "t:" + r["result"]
    if prov == "hunyuan":
        url = os.environ["HUNYUAN_URL"].rstrip("/")
        payload = {"texture": True}
        if image:
            payload["image"] = split_data_uri(image)[1] and base64.b64encode(split_data_uri(image)[1]).decode()
        else:
            payload["text"] = prompt
        r = http_json(url + "/send", "POST", payload)
        return r["uid"]
    raise RuntimeError("provider không hợp lệ")


def ai_task(prov, tid):
    if (prov, tid) in AI_DONE:
        return AI_DONE[(prov, tid)]
    if prov == "meshy":
        kind, mid = tid.split(":", 1)
        url = ("https://api.meshy.ai/openapi/v1/image-to-3d/" if kind == "i" else "https://api.meshy.ai/openapi/v2/text-to-3d/") + mid
        d = http_json(url, headers={"Authorization": "Bearer " + os.environ["MESHY_API_KEY"]})
        st = d.get("status")
        if st == "SUCCEEDED":
            res = {"status": "done", "progress": 100, "file": save_url((d.get("model_urls") or {}).get("glb"), "meshy_%s.glb" % mid[:8])}
            AI_DONE[(prov, tid)] = res
            return res
        if st in ("FAILED", "CANCELED", "EXPIRED"):
            return {"status": "failed", "error": (d.get("task_error") or {}).get("message", st)}
        return {"status": (st or "running").lower(), "progress": d.get("progress", 0)}
    if prov == "hunyuan":
        d = http_json(os.environ["HUNYUAN_URL"].rstrip("/") + "/status/" + tid)
        if d.get("status") == "completed":
            dd = os.path.join(WS, "ai")
            os.makedirs(dd, exist_ok=True)
            dst = unique(dd, "hunyuan_%s.glb" % tid[:8])
            with open(dst, "wb") as f:
                f.write(base64.b64decode(d["model_base64"]))
            res = {"status": "done", "progress": 100, "file": rel_of(dst)}
            AI_DONE[(prov, tid)] = res
            return res
        if d.get("status") == "error":
            return {"status": "failed", "error": d.get("message", "error")}
        return {"status": d.get("status", "processing"), "progress": 50}
    raise RuntimeError("provider không hợp lệ")


# ---------------------------------------------------------------- HTTP
LOCAL_ORIGIN = re.compile(r"^(null|https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?)$")


class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    extensions_map = SimpleHTTPRequestHandler.extensions_map | {".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".task": "application/octet-stream"}

    def log_message(self, fmt, *args):
        if "/api/jobs/" not in str(args[0] if args else ""):
            log(self.address_string(), fmt % args)

    def end_headers(self):
        o = self.headers.get("Origin")
        if o and LOCAL_ORIGIN.match(o):
            self.send_header("Access-Control-Allow-Origin", o)
            self.send_header("Access-Control-Allow-Headers", "content-type")
            self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def j(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def body(self):
        n = int(self.headers.get("content-length") or 0)
        if n > MAX_UPLOAD:
            raise ValueError("file quá lớn")
        return self.rfile.read(n) if n else b""

    def origin_ok(self):
        o = self.headers.get("Origin")
        return (not o) or bool(LOCAL_ORIGIN.match(o))

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if not u.path.startswith("/api/"):
            if u.path.startswith("/workspace/") or u.path.startswith("/backend/"):
                return self.j({"error": "forbidden"}, 403)
            return super().do_GET()
        if not self.origin_ok():
            return self.j({"error": "origin không được phép"}, 403)
        try:
            if u.path == "/api/status":
                return self.j({"ok": True, "version": VERSION, "workspace": WS, "blender": blender_info(), "addon": {"host": ADDON_HOST, "port": ADDON_PORT, "reachable": addon_reachable()}, "ai": ai_config(), "exec_enabled": ALLOW_EXEC})
            if u.path == "/api/files":
                return self.j({"files": list_files()})
            if u.path == "/api/files/raw":
                p = safe_path(q.get("path", [""])[0], True)
                with open(p, "rb") as f:
                    data = f.read()
                self.send_response(200)
                self.send_header("content-type", "application/octet-stream")
                self.send_header("content-length", str(len(data)))
                self.send_header("content-disposition", "attachment; filename=\"%s\"" % os.path.basename(p))
                self.end_headers()
                return self.wfile.write(data)
            if u.path == "/api/jobs":
                return self.j({"jobs": [public(x) for x in list(JOBS.values())[-50:]]})
            m = re.match(r"^/api/jobs/(\d+)$", u.path)
            if m:
                jj = JOBS.get(int(m.group(1)))
                return self.j({"job": public(jj)}) if jj else self.j({"error": "không có job"}, 404)
            if u.path == "/api/blender/scene":
                if not addon_reachable():
                    return self.j({"error": "Blender MCP addon chưa chạy (%s:%d)" % (ADDON_HOST, ADDON_PORT)}, 503)
                return self.j(addon_call("get_scene_info"))
            if u.path == "/api/ai/task":
                return self.j(ai_task(q.get("provider", [""])[0], q.get("id", [""])[0]))
            return self.j({"error": "không có endpoint"}, 404)
        except FileNotFoundError as e:
            return self.j({"error": "không thấy file: %s" % e}, 404)
        except ValueError as e:
            return self.j({"error": str(e)}, 400)
        except Exception as e:
            log("GET error", e)
            return self.j({"error": str(e)}, 500)

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if not self.origin_ok():
            return self.j({"error": "origin không được phép"}, 403)
        try:
            if u.path == "/api/files/upload":
                name = clean_name(q.get("name", ["upload.bin"])[0])
                sub = q.get("dir", ["uploads"])[0]
                d = safe_path(sub)
                os.makedirs(d, exist_ok=True)
                dst = unique(d, name)  # never overwrite
                with open(dst, "wb") as f:
                    f.write(self.body())
                return self.j({"path": rel_of(dst)})
            b = json.loads(self.body() or b"{}")
            if u.path == "/api/files/rename":
                src = safe_path(b["path"], True)
                dst = os.path.join(os.path.dirname(src), clean_name(b["new_name"]))
                if os.path.exists(dst):
                    return self.j({"error": "đã có file cùng tên"}, 409)
                os.rename(src, dst)
                return self.j({"path": rel_of(dst)})
            if u.path == "/api/files/duplicate":
                src = safe_path(b["path"], True)
                base, ext = os.path.splitext(os.path.basename(src))
                dst = unique(os.path.dirname(src), base + "_copy" + ext)
                shutil.copy2(src, dst)
                return self.j({"path": rel_of(dst)})
            if u.path == "/api/files/delete":
                src = safe_path(b["path"], True)
                tr = os.path.join(WS, ".trash")
                os.makedirs(tr, exist_ok=True)
                dst = unique(tr, time.strftime("%Y%m%d-%H%M%S_") + os.path.basename(src))
                shutil.move(src, dst)
                return self.j({"trashed": rel_of(dst)})
            if u.path == "/api/blender/op":
                op = b.get("op")
                if not re.match(r"^[a-z_]+$", op or ""):
                    return self.j({"error": "op không hợp lệ"}, 400)
                for p in b.get("inputs", []):
                    safe_path(p, True)
                jj = new_job(op, b.get("inputs", []), b.get("params", {}), b.get("mode", "auto"))
                return self.j({"job": public(jj)})
            if u.path == "/api/blender/exec":
                if not ALLOW_EXEC:
                    return self.j({"error": "exec bị tắt (chạy server với --allow-exec)"}, 403)
                return self.j(addon_call("execute_code", {"code": b.get("code", "")}))
            if u.path == "/api/ai/generate":
                return self.j({"task_id": ai_generate(b)})
            if u.path == "/api/ai/assist":
                return self.j(ai_assist(str(b.get("text", ""))))
            return self.j({"error": "không có endpoint"}, 404)
        except FileNotFoundError as e:
            return self.j({"error": "không thấy file: %s" % e}, 404)
        except Exception as e:
            log("POST error", e)
            return self.j({"error": str(e)}, 500)


def main():
    global ALLOW_EXEC
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--allow-exec", action="store_true", help="cho phép /api/blender/exec chạy Python tuỳ ý trong Blender")
    a = ap.parse_args()
    ALLOW_EXEC = a.allow_exec
    log("TRIPO 3D Studio backend", VERSION)
    log("workspace:", WS)
    bi = blender_info()
    log("blender:", bi["path"] + " " + bi["version"] if bi else "KHÔNG TÌM THẤY (đặt BLENDER_PATH)")
    log("MCP addon %s:%d %s" % (ADDON_HOST, ADDON_PORT, "OK" if addon_reachable() else "chưa chạy"))
    log("AI:", ai_config())
    log("Mở: http://%s:%d/" % (a.host, a.port))
    ThreadingHTTPServer((a.host, a.port), H).serve_forever()


if __name__ == "__main__":
    main()
