"""Claude's connection to Pixeltree. Starts the local engine when needed, so the app never has to be open."""
import io, json, os, subprocess, sys, time, urllib.error, urllib.request
from pathlib import Path

from mcp.server.mcpserver import Image, MCPServer
from mcp.server.mcpserver.exceptions import ToolError  # its message reaches Claude; other errors are hidden
from PIL import Image as Pic

ROOT = Path(__file__).resolve().parent
PORT = int(os.environ.get("PIXELTREE_PORT", 7788))
PROJECTS = Path(os.environ.get("PIXELTREE_PROJECTS", ROOT / "projects"))

mcp = MCPServer("pixeltree", instructions="""Makes original pixel art for the owner's games with local models.
1. Read the project with get_project first. Follow its art bible, and never bring in a style it does not ask for.
2. Write generate_art prompts as a full visual description of an original design: shape, pose, view, materials, light,
   colours. The project's style prompt and palette are added for you. Do not name existing games, characters or artists.
3. To change an image or combine several, pass them as refs. Never redraw something the owner already likes from words alone.
4. Look at every returned image. If it is weak, say why and try again with a better prompt.
5. Never draw final art yourself with code or SVG. Use these tools.""")


def api(path, body=None, start=True):
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/api/{path}", None if body is None else json.dumps(body).encode(),
                                 {"X-Pixeltree": "1", "Content-Type": "application/json"})
    try:
        return json.load(urllib.request.urlopen(req, timeout=30))
    except urllib.error.HTTPError as e:
        raise ToolError(json.load(e).get("error", "request failed")) from None
    except urllib.error.URLError:
        if not start:
            raise
    with open(ROOT / "server.log", "a") as log:
        subprocess.Popen([sys.executable, ROOT / "server.py"], cwd=ROOT, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                         start_new_session=True)
    for _ in range(60):
        time.sleep(0.25)
        try:
            return api(path, body, start=False)
        except urllib.error.URLError:
            pass
    raise ToolError(f"the Pixeltree engine did not start, see {ROOT / 'server.log'}")


def art(project, file):
    path = PROJECTS / project / "art" / Path(file).name
    if Path(project).name != project or path.suffix != ".png" or not path.exists():
        raise ToolError(f"no image {file} in project {project}")
    return path


def preview(paths):
    """Images side by side at a whole-number zoom, on mid grey."""
    ims = [Pic.open(p).convert("RGBA") for p in paths]
    k = max(1, min(1200 // sum(i.width + 4 for i in ims), 512 // max(i.height for i in ims)))
    sheet = Pic.new("RGB", (sum(i.width + 4 for i in ims) * k, max(i.height for i in ims) * k), (88, 90, 94))
    x = 0
    for i in ims:
        big = i.resize((i.width * k, i.height * k), Pic.NEAREST)
        sheet.paste(big, (x, sheet.height - big.height), big)
        x += (i.width + 4) * k
    buf = io.BytesIO()
    sheet.save(buf, "PNG")
    return Image(data=buf.getvalue(), format="png")


def report(job):
    out = {k: job[k] for k in ("id", "status", "model", "prompt", "size")} | {k: job[k] for k in ("error", "rejected") if job.get(k)}
    out["images"] = [{"file": i["file"], "path": str(PROJECTS / job["project"] / "art" / i["file"]), "seed": i["seed"],
                      "colours": i["colours"], "problems": i["problems"]} for i in job["images"]]
    parts = [json.dumps(out, indent=1)]
    if job["images"]:
        parts.append(preview([i["path"] for i in out["images"]]))
    return parts


@mcp.tool(structured_output=False)
def list_projects() -> str:
    """List projects, and which models are downloaded with the kinds and sizes each can make."""
    s = api("state")
    return json.dumps({"projects": [{k: p[k] for k in ("id", "name", "style", "size")} for p in s["projects"]], "models": s["models"]}, indent=1)


@mcp.tool(structured_output=False)
def get_project(project: str) -> str:
    """Read a project's art bible, style prompt, palette and default size. Do this before generating."""
    for p in api("state")["projects"]:
        if p["id"] == project:
            return json.dumps(p, indent=1)
    raise ToolError(f"no project called {project}")


@mcp.tool(structured_output=False)
def save_project(name: str = "", project: str = "", style: str | None = None, bible: str | None = None,
                 palette: list[str] | None = None, size: list[int] | None = None) -> str:
    """Create a project (give name) or change one (give project). Only the fields you pass change; old versions are kept.
    style: short visual wording added to every prompt. bible: the full art direction, for you and the owner to read.
    palette: hex colours every pixel is locked to, or [] for free colours. size: default [width, height].
    Change an existing project's style only when the owner asks."""
    fields = {k: v for k, v in dict(style=style, bible=bible, palette=palette, size=size).items() if v is not None}
    if name:
        fields["name"] = name
    return json.dumps(api(f"projects/{project}" if project else "projects", fields), indent=1)


@mcp.tool(structured_output=False)
def generate_art(project: str, prompt: str, kind: str = "sprite", size: list[int] | None = None, count: int = 4,
                 seed: int | None = None, model: str | None = None, refs: list[str] | None = None, change: bool = False,
                 region: list[int] | None = None) -> str:
    """Start making pixel art. Returns a job id at once: call get_job next.
    kind: sprite (character, item, prop or GUI piece, transparent), layer (parallax layer, transparent above the shapes),
    backdrop (full background), tileset (16 ground tiles; prompt is "first material / second material",
    the style prompt is not added because it draws lines across tiles, so put colours in the materials or the palette).
    size: [width, height] in art pixels, default from the project. Any size from 8 up to about 65,000 pixels in
    all; 32x32 and 64x64 sprites are quickest. Backgrounds: use [320, 180] and scale up in the game. model: only to force one from list_projects.
    refs: up to 3 file names from list_art to look at, for a new pose, a matching item, or combining them. In the prompt call
    them image 1, image 2, image 3. change: true edits refs[0] itself and keeps its size and kind; the prompt is then just the
    change. region: with change, [x, y, width, height] in art pixels: every pixel outside it stays the same."""
    body = {"project": project, "prompt": prompt, "kind": kind, "count": count, "size": size, "seed": seed, "model": model, "refs": refs,
            "edit": change or None, "region": region}
    if kind == "tileset":
        body["count"] = min(count, 2)
    return json.dumps(api("generate", {k: v for k, v in body.items() if v is not None}), indent=1)


@mcp.tool(structured_output=False)
def get_job(job_id: str, wait_seconds: int = 45) -> list:
    """Wait for a job (up to 50 seconds) and see its images. If it is still running, call again."""
    end = time.time() + min(max(wait_seconds, 0), 50)
    while (job := api(f"jobs/{job_id}"))["status"] in ("waiting", "loading", "drawing") and time.time() < end:
        time.sleep(0.5)
    return report(job)


@mcp.tool(structured_output=False)
def cancel_job(job_id: str) -> str:
    """Stop a job. Images it already finished are kept."""
    return api(f"jobs/{job_id}/cancel", {})["status"]


@mcp.tool(structured_output=False)
def list_art(project: str, search: str = "", starred_only: bool = False, limit: int = 40) -> str:
    """List a project's images, newest first."""
    found = [a for a in api(f"projects/{project}/assets") if search.lower() in a["prompt"].lower() and (a["star"] or not starred_only)]
    return json.dumps([{k: a[k] for k in ("file", "prompt", "kind", "size", "seed", "model", "star", "problems")} for a in found[:limit]], indent=1)


@mcp.tool(structured_output=False)
def view_art(project: str, files: list[str]) -> Image:
    """See up to 8 images side by side, enlarged."""
    if not 1 <= len(files) <= 8:
        raise ToolError("pass 1 to 8 files")
    return preview([art(project, f) for f in files])


@mcp.tool(structured_output=False)
def export_art(project: str, file: str, destination: str, overwrite: bool = False, scale: int = 1) -> str:
    """Save a finished PNG into a game folder. destination: absolute path ending in .png. scale: whole number, 1 to 8."""
    src, dest = art(project, file), Path(destination).expanduser()
    if not dest.is_absolute() or dest.suffix.lower() != ".png":
        raise ToolError("destination must be an absolute path ending in .png")
    if not 1 <= scale <= 8:
        raise ToolError("scale must be 1 to 8")
    if dest.exists() and not overwrite:
        raise ToolError(f"{dest} already exists. Ask the owner before replacing it")
    dest.parent.mkdir(parents=True, exist_ok=True)
    im = Pic.open(src)
    im.resize((im.width * scale, im.height * scale), Pic.NEAREST).save(dest)
    return f"saved {dest}"


if __name__ == "__main__":
    mcp.run()
