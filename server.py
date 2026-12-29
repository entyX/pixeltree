"""Local engine: projects, job queue and asset library over HTTP on 127.0.0.1. The Mac app and Claude both use it."""
import base64, io, json, os, queue, random, re, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from PIL import Image

import agent, engines

ROOT = Path(__file__).resolve().parent
PROJECTS = Path(os.environ.get("PIXELTREE_PROJECTS", ROOT / "projects"))
PORT = int(os.environ.get("PIXELTREE_PORT", 7788))
IDLE_MODEL, IDLE_SERVER = 300, 1800  # seconds before freeing the model's memory, and before quitting
Image.MAX_IMAGE_PIXELS = 40_000_000
NAME, FILE = re.compile(r"[a-z0-9][a-z0-9-]{0,60}"), re.compile(r"[a-z0-9]+_\d+(_raw)?\.png")
KINDS = {k for e in engines.ENGINES.values() for k in e["kinds"]}
EMPTY = {"style": "", "bible": "", "palette": [], "size": [64, 64]}

lock = threading.RLock()
jobs, waiting = {}, queue.Queue()
last_seen = time.time()
last_id = 0
CODE = [ROOT / f for f in ("server.py", "engines.py", "worker.py", "pixels.py", "agent.py")]
started_with = [f.stat().st_mtime for f in CODE]


class Bad(Exception):
    pass


def write_json(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1))
    tmp.replace(path)


def folder(slug):
    if not NAME.fullmatch(slug or "") or not (PROJECTS / slug / "project.json").exists():
        raise Bad(f"no project called {slug!r}")
    return PROJECTS / slug


def load_project(slug):
    return {**EMPTY, **json.loads((folder(slug) / "project.json").read_text()), "id": slug}


def clean(fields):
    """Validate the parts of a project a caller may set."""
    out = {}
    for k in ("name", "style", "bible"):
        if k in fields:
            if not isinstance(fields[k], str) or len(fields[k]) > 60000:
                raise Bad(f"{k} must be text")
            out[k] = fields[k].strip()
    if "palette" in fields:
        out["palette"] = [c.lower().lstrip("#") for c in fields["palette"]]
        if len(out["palette"]) > 256 or not all(re.fullmatch(r"[0-9a-f]{6}", c) for c in out["palette"]):
            raise Bad("palette must be hex colours such as 1b2a33")
    if "size" in fields:
        out["size"] = read_size(fields["size"])
    return out


def read_size(size):
    if not (isinstance(size, (list, tuple)) and len(size) == 2 and all(isinstance(n, int) and 8 <= n <= 1024 for n in size)):
        raise Bad("size must be [width, height], each from 8 to 1024")
    return list(size)


def create_project(fields):
    name = (fields.get("name") or "").strip()
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60]
    if not NAME.fullmatch(slug):
        raise Bad("a project needs a name with letters or numbers")
    with lock:
        if (PROJECTS / slug).exists():
            raise Bad(f"a project called {slug} already exists")
        data = {**EMPTY, **clean(fields)}
        (PROJECTS / slug / "art").mkdir(parents=True)
        write_json(PROJECTS / slug / "project.json", data)
    return load_project(slug)


def update_project(slug, fields):
    with lock:
        path = folder(slug) / "project.json"
        old = json.loads(path.read_text())
        new = {**old, **clean(fields)}
        if new != old:  # keep every earlier art bible
            with open(path.with_name("history.jsonl"), "a") as f:
                f.write(json.dumps({"until": time.time(), **old}) + "\n")
            write_json(path, new)
    return load_project(slug)


def assets(slug):
    return sorted((json.loads(p.read_text()) for p in (folder(slug) / "art").glob("*.json")),
                  key=lambda a: a["created"], reverse=True)


def asset(slug, file):
    if not isinstance(file, str) or not FILE.fullmatch(file) or not (folder(slug) / "art" / file.replace(".png", ".json")).exists():
        raise Bad("no such image")
    return json.loads((folder(slug) / "art" / file.replace(".png", ".json")).read_text())


def flag(slug, body):
    """Star or hide. Hiding only takes an image out of the library view: files are never deleted."""
    with lock:
        a = asset(slug, body.get("file")) | {k: bool(body[k]) for k in ("star", "hidden") if k in body}
        write_json(folder(slug) / "art" / a["file"].replace(".png", ".json"), a)
    return a


def new_id():
    global last_id
    with lock:
        last_id = max(int(time.time() * 1000), last_id + 1)
        return f"{last_id:x}"


def add_image(slug, body):
    """Save a picture from outside, from the pixel editor or from a scene as a new image in the library."""
    art, made, kind = folder(slug) / "art", body.get("made"), body.get("kind")
    if made not in ("import", "edit", "scene") or kind not in ("sprite", "layer", "backdrop", "tileset"):
        raise Bad("unknown kind of image")
    try:
        im = Image.open(io.BytesIO(base64.b64decode(body.get("png") or "", validate=True)))
        im = im.convert("RGBA")
    except (ValueError, OSError, Image.DecompressionBombError):
        raise Bad("that file is not a picture this app can read") from None
    if max(im.size) > 2048:
        im.thumbnail((2048, 2048))
    parent = body.get("parent")
    if parent:
        asset(slug, parent)
    name = body.get("name")
    scene = body.get("scene")
    if len(json.dumps(scene)) > 100_000:
        raise Bad("that scene is too large")
    jid = new_id()
    used = im.getcolors(4096)
    a = {"file": f"{jid}_0.png", "seed": 0, "sent_prompt": "", "seconds": 0, "problems": [], "project": slug, "job": jid,
         "colours": len([c for _, c in used if c[3]]) if used else None, "prompt": (name if isinstance(name, str) else "").strip()[:4000] or "Untitled",
         "kind": kind, "size": list(im.size), "model": made, "parent": parent, "created": time.time(), "star": False, "scene": scene}
    im.save(art / a["file"])
    write_json(art / a["file"].replace(".png", ".json"), a)
    return a


def export(slug, body):
    a, scale = asset(slug, body.get("file")), body.get("scale", 1)
    if scale not in (1, 2, 3, 4, 6, 8):
        raise Bad("scale must be 1, 2, 3, 4, 6 or 8")
    out = folder(slug) / "exports"
    out.mkdir(exist_ok=True)
    stem = re.sub(r"[^a-z0-9]+", "-", a["prompt"].lower()).strip("-")[:40].strip("-") or "image"
    im = Image.open(folder(slug) / "art" / a["file"])
    path, n = out / f"{stem}_{im.width * scale}x{im.height * scale}.png", 2
    while path.exists():
        path, n = out / f"{stem}-{n}_{im.width * scale}x{im.height * scale}.png", n + 1
    im.resize((im.width * scale, im.height * scale), Image.NEAREST).save(path)
    return path


def submit(r):
    project = load_project(r.get("project"))
    prompt = (r.get("prompt") or "").strip()
    kind = r.get("kind") or "sprite"
    if not prompt or len(prompt) > 4000:
        raise Bad("describe what to make (up to 4000 characters)")
    if kind not in KINDS:
        raise Bad(f"kind must be one of {', '.join(sorted(KINDS))}")
    if kind == "tileset" and not all(m.strip() for m in (prompt.split("/", 1) + [""])[:2]):
        raise Bad("a tileset needs two materials, for example: cracked slate / wet moss")
    refs, region, edit = r.get("refs") or [], r.get("region"), bool(r.get("edit"))
    if not isinstance(refs, list) or len(refs) > 3:
        raise Bad("use up to 3 reference images")
    sources = [asset(project["id"], f) for f in refs]
    size = [128, 128] if kind == "tileset" else read_size(r.get("size") or project["size"])
    if edit:
        if not sources:
            raise Bad("choose the image to change")
        size, kind = read_size(sources[0]["size"]), sources[0]["kind"] if sources[0]["kind"] != "tileset" else "backdrop"
    if region is not None:
        if not (edit and isinstance(region, list) and len(region) == 4 and all(isinstance(n, int) for n in region)
                and region[0] >= 0 and region[1] >= 0 and region[2] > 0 and region[3] > 0
                and region[0] + region[2] <= size[0] and region[1] + region[3] <= size[1]):
            raise Bad("the selected area is outside the image")
    count, seed = r.get("count", 1 if kind == "tileset" else 4), r.get("seed")
    if not isinstance(count, int) or not 1 <= count <= 8:
        raise Bad("count must be 1 to 8")
    if seed is None:
        seed = random.randrange(1, 2**31 - 8)
    if not isinstance(seed, int) or not 0 <= seed < 2**31 - 8:
        raise Bad("seed must be a whole number")
    try:
        engine = engines.pick(kind, size, r.get("model"), bool(refs))
        if engines.ENGINES[engine]["sizes"] is None:
            engines.render_size(size)
    except ValueError as e:
        raise Bad(str(e))
    job = {"id": new_id(), "project": project["id"], "prompt": prompt, "kind": kind, "size": size,
           "model": engine, "seeds": list(range(seed, seed + count)), "status": "waiting", "images": [], "rejected": [],
           "created": time.time(), "turn": r.get("_turn"), "refs": refs, "region": region, "edit": edit,
           "parent": refs[0] if edit else asset(project["id"], r["parent"])["file"] if r.get("parent") else None}
    with lock:
        jobs[job["id"]] = job
        job["_run"] = {"style": "" if r.get("ignore_style") else project["style"],
                       "palette": [[int(c[i:i + 2], 16) for i in (0, 2, 4)] for c in project["palette"]]}
    waiting.put(job["id"])
    return public(job)


def ask(body):
    """Plain words in, drawing jobs out. The page does what only it can do: open the editor or a scene."""
    project, text = load_project(body.get("project")), body.get("text")
    if not isinstance(text, str) or not 0 < len(text.strip()) <= 4000:
        raise Bad("say what you want (up to 4000 characters)")
    refs = body.get("refs") or []
    if not isinstance(refs, list) or len(refs) > 3:
        raise Bad("use up to 3 images")
    attached = [asset(project["id"], f) for f in refs]
    size = read_size(body["size"]) if body.get("size") else None
    latest = next((a for a in assets(project["id"]) if not a.get("hidden")), None)
    plan = agent.plan(text, project, attached, latest)
    if not plan:  # say so, and still draw their exact words
        act = "combine" if len(attached) > 1 else "change" if attached else "draw"
        plan = {"reply": "The assistant did not answer, so I am drawing your exact words. It needs Ollama to be open.",
                "tasks": [{"action": act, "kind": "sprite", "size": "usual", "prompt": text}]}
    agent.settle(plan["tasks"], text)
    if any(t.get("fixed") for t in plan["tasks"]):
        plan["reply"] = "Drawing that now."
    turn, doing = {"id": new_id(), "text": text.strip(), "reply": plan["reply"][:600]}, {t["action"] for t in plan["tasks"]}
    for t in plan["tasks"]:
        if t["action"] == "style" and t["prompt"].strip():
            update_project(project["id"], {"style": t["prompt"]})
    made = [submit(o | {"project": project["id"], "_turn": turn}) for o in agent.orders(plan["tasks"], text, attached, latest, project["size"], size)]
    target = (attached or [latest])[0] if attached or latest else None
    return {"turn": turn, "jobs": made, "file": target and target["file"], "open": next((a for a in ("edit_by_hand", "scene", "export") if a in doing), None)}


def public(job):
    return {k: v for k, v in job.items() if not k.startswith("_")}


class Runner(threading.Thread):
    """Runs one job at a time, with one model in memory."""
    daemon = True
    proc = engine = current = None

    def stop_model(self):
        if self.proc:
            self.proc.kill()
            self.proc.wait()
        self.proc = self.engine = None

    def cancel(self, job):
        with lock:
            if job["status"] not in ("waiting", "loading", "drawing"):
                return
            running = self.current == job["id"]
            job["status"] = "cancelled"
            if running and self.proc:
                self.proc.kill()

    def run(self):
        while True:
            try:
                job = jobs[waiting.get(timeout=IDLE_MODEL)]
            except queue.Empty:
                self.stop_model()
                if time.time() - last_seen > IDLE_SERVER:
                    os._exit(0)
                continue
            try:
                self.do(job)
            except Exception as e:
                with lock:
                    if job["status"] != "cancelled":
                        job |= {"status": "failed", "error": str(e)}
                self.stop_model()
            self.current = None

    def do(self, job):
        with lock:
            if job["status"] == "cancelled":
                return
            job["status"], self.current = "loading", job["id"]
        if self.engine != job["model"] or self.proc.poll() is not None:
            self.stop_model()
            with open(ROOT / "worker.log", "a") as err, lock:
                if job["status"] == "cancelled":
                    return
                self.proc = subprocess.Popen([sys.executable, ROOT / "worker.py", job["model"]], stdin=subprocess.PIPE,
                                             stdout=subprocess.PIPE, stderr=err, text=True, cwd=ROOT)
                self.engine = job["model"]
            self.read()
        art = folder(job["project"]) / "art"
        order = {k: job[k] for k in ("id", "prompt", "kind", "size", "seeds", "refs", "region", "edit")} | job["_run"]
        with lock:
            if job["status"] == "cancelled":
                raise RuntimeError("cancelled")
            job["status"] = "drawing"
        self.proc.stdin.write(json.dumps(order | {"folder": str(art), "colors": 32 if job["kind"] != "sprite" else 24}) + "\n")
        self.proc.stdin.flush()
        while (e := self.read())["event"] != "done":
            if e["event"] == "failed":
                raise RuntimeError(e["error"])
            if e["event"] == "rejected":
                with lock:
                    job["rejected"].append({"seed": e["seed"], "problems": e["problems"]})
                continue
            asset = {k: v for k, v in e.items() if k != "event"} | {
                k: job[k] for k in ("project", "prompt", "kind", "size", "model", "parent", "refs", "turn")} | {
                "job": job["id"], "created": time.time(), "star": False, "style": job["_run"]["style"],
                "palette": job["_run"]["palette"]}
            with lock:
                write_json(art / asset["file"].replace(".png", ".json"), asset)
                job["images"].append(asset)
        with lock:
            if job["status"] == "cancelled":
                raise RuntimeError("cancelled")
            job["status"] = "done" if job["images"] else "failed"
            if not job["images"]:
                job["error"] = "every image was rejected: " + "; ".join(p for r in job["rejected"] for p in r["problems"])

    def read(self):
        line = self.proc.stdout.readline()
        if not line:
            raise RuntimeError("the model stopped unexpectedly (see worker.log)")
        return json.loads(line)


runner = Runner()


def restart_if_updated():
    """Pick up new code as soon as nothing is running, unless that code is broken."""
    if [f.stat().st_mtime for f in CODE] == started_with or any(j["status"] in ("waiting", "loading", "drawing") for j in jobs.values()):
        return
    try:
        for f in CODE:
            compile(f.read_text(), f, "exec")
    except SyntaxError:
        return
    runner.stop_model()
    os.execv(sys.executable, [sys.executable, str(ROOT / "server.py")])


def models():
    return [{"id": n, "label": e["label"], "ready": engines.installed(n), "kinds": e["kinds"], "sizes": e["sizes"],
             "refs": e["refs"], "speed": e["speed"]}
            for n, e in engines.ENGINES.items()]


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def reply(self, data, code=200, kind="application/json", cache="no-store"):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(code)
        for k, v in (("Content-Type", kind), ("Content-Length", len(body)), ("Cache-Control", cache), ("X-Content-Type-Options", "nosniff")):
            self.send_header(k, str(v))
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'")
        self.end_headers()
        self.wfile.write(body)

    def handle_one(self, method):
        global last_seen
        last_seen = time.time()
        try:
            # other web pages must not reach this server: block rebinding by Host, and cross-site writes by header
            if self.headers.get("Host") not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}"):
                return self.reply({"error": "forbidden"}, 403)
            length = int(self.headers.get("Content-Length") or 0)
            if length > 30_000_000:
                self.close_connection = True
                return self.reply({"error": "too large"}, 413)
            raw = self.rfile.read(length)
            if method == "POST" and self.headers.get("X-Pixeltree") != "1":
                return self.reply({"error": "forbidden"}, 403)
            body = json.loads(raw or b"{}")
            if not isinstance(body, dict):
                raise Bad("expected a JSON object")
            self.route(method, self.path.split("?")[0].strip("/").split("/"), body)
        except (Bad, json.JSONDecodeError, TypeError, AttributeError) as e:
            self.reply({"error": str(e)}, 400)
        except BrokenPipeError:
            pass

    def do_GET(self):
        self.handle_one("GET")

    def do_POST(self):
        self.handle_one("POST")

    def route(self, method, path, body):
        match (method, *path):
            case ("GET", ""):
                self.reply((ROOT / "app/index.html").read_bytes(), kind="text/html; charset=utf-8")
            case ("GET", "app", *rest) if re.fullmatch(r"([a-z]+\.(js|css)|starters/[a-z]+\.png)", "/".join(rest)) and (ROOT / "app" / "/".join(rest)).exists():
                kind = {"js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8", "png": "image/png"}[rest[-1].split(".")[1]]
                self.reply((ROOT / "app" / "/".join(rest)).read_bytes(), kind=kind)
            case ("GET", "api", "state"):
                restart_if_updated()
                with lock:
                    live = [public(j) for j in list(jobs.values())[-40:]]
                self.reply({"projects": [load_project(p.parent.name) for p in sorted(PROJECTS.glob("*/project.json"))],
                            "jobs": live, "models": models()})
            case ("GET", "api", "projects", slug, "assets"):
                self.reply(assets(slug))
            case ("GET", "art", slug, file) if FILE.fullmatch(file) and (folder(slug) / "art" / file).exists():
                self.reply((folder(slug) / "art" / file).read_bytes(), kind="image/png", cache="max-age=31536000, immutable")
            case ("GET", "api", "jobs", jid) if jid in jobs:
                self.reply(public(jobs[jid]))
            case ("POST", "api", "jobs", jid, "cancel") if jid in jobs:
                runner.cancel(jobs[jid])
                self.reply(public(jobs[jid]))
            case ("POST", "api", "projects"):
                self.reply(create_project(body))
            case ("POST", "api", "projects", slug):
                self.reply(update_project(slug, body))
            case ("POST", "api", "projects", slug, "flag"):
                self.reply(flag(slug, body))
            case ("POST", "api", "projects", slug, "add"):
                self.reply(add_image(slug, body))
            case ("POST", "api", "projects", slug, "export"):
                path = export(slug, body)
                if body.get("show"):
                    subprocess.run(["open", "-R", path], check=False)
                self.reply({"path": str(path)})
            case ("POST", "api", "generate"):
                self.reply(submit(body | {"_turn": None}))
            case ("POST", "api", "ask"):
                self.reply(ask(body))
            case _:
                self.reply({"error": "not found"}, 404)

    def log_message(self, *a):
        pass


def main():
    PROJECTS.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)  # fails if one is already running
    server.daemon_threads = True
    runner.start()
    try:
        server.serve_forever()
    finally:
        runner.stop_model()


if __name__ == "__main__":
    main()
