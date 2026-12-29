"""Download model files one at a time, resuming and verifying SHA-256. usage: fetch.py GROUP [--after GROUP]"""
import argparse, fnmatch, hashlib, json, subprocess, sys, time, urllib.request
from pathlib import Path

M = Path(__file__).parent / "models"
GROUPS = {
    "small": [
        ("ThalisAI/solstice-62m-pixel-art", "solstice-62m",
         ["*.py", "config.json", "configs/*", "docs/*.md", "LICENSE*", "pytorch/d62-1224/student-20-step.safetensors",
          "pytorch/d62-1224/teacher.safetensors"]),
        ("ThalisAI/solstice-prism-60m-t5gemma2b", "solstice-prism", ["*.py", "*.json", "*.md", "model.safetensors", "tokenizer.model"]),
        ("ThalisAI/solstice-tileset-lora", "solstice-tileset", ["tileset.safetensors", "README.md", "LICENSE"]),
        ("tarn59/pixel_art_style_lora_z_image_turbo", "lora-zimage-pixel", ["*.safetensors", "README.md"])],
    "rdflow": [("Ouinche/rd-flow-64-mlx", "rd-flow-64", ["*.py", "config.json", "*.safetensors", "LICENSE*", "text_encoder/*"])],
    "zimage": [("deepsweet/Z-Image-Turbo-6B-MLX-Q4", "z-image-turbo-q4", ["*"])],
    "klein": [("mlx-community/FLUX.2-Klein-4B-6bit", "klein-4b-6bit", ["*"])],
    "pixelpyramid": [("ProbablyHumanAB/PixelPyramid", "pixelpyramid", ["webgpu/*", "custom_nodes/*.py", "LICENSE", "README.md", "*integrity.json"])],
}


def sha256(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def download(url, part, size, limit=(), patience=7200):
    """Resume from what is on disk after every drop. curl's own --retry would restart the file from zero."""
    last_progress = time.time()
    while (have := part.stat().st_size if part.exists() else 0) < size:
        r = subprocess.run(["curl", "-sSfL", "-C", "-", "--connect-timeout", "20", "--speed-limit", "20000",
                            "--speed-time", "30", *limit, "-o", part, url], stderr=subprocess.PIPE, text=True)
        now = part.stat().st_size if part.exists() else 0
        if now > have:
            last_progress = time.time()
        if r.returncode:
            print(f"{part.name}: {now / 1e6:.0f}/{size / 1e6:.0f} MB, resuming ({r.stderr.strip()[:90]})", flush=True)
            if time.time() - last_progress > patience:
                raise SystemExit(f"no progress for {patience}s: {url}")
            time.sleep(10)


def info_for(repo):
    for wait in (5, 15, 30, 60, 120, 300, 600, 0):
        try:
            return json.load(urllib.request.urlopen(f"https://huggingface.co/api/models/{repo}?blobs=true", timeout=30))
        except OSError as e:
            if not wait:
                raise
            print(f"{repo}: {e}, retrying in {wait}s", flush=True)
            time.sleep(wait)


def fetch(repo, folder, patterns):
    info = info_for(repo)
    for f in sorted(info["siblings"], key=lambda f: f.get("size") or 0):
        name = f["rfilename"]
        if name.startswith(".git") or not any(fnmatch.fnmatch(name, p) for p in patterns):
            continue
        dest, want = M / folder / name, (f.get("lfs") or {}).get("sha256")
        if dest.exists() and dest.stat().st_size == f["size"] and (not want or sha256(dest) == want):
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        part = dest.with_name(dest.name + ".part")
        if not f["size"]:
            dest.touch()
            continue
        download(f"https://huggingface.co/{repo}/resolve/{info['sha']}/{name}", part, f["size"])
        if part.stat().st_size != f["size"] or (want and sha256(part) != want):
            part.unlink()
            raise SystemExit(f"checksum failed: {repo}/{name}")
        part.rename(dest)
    (M / folder / "SOURCE").write_text(f"{repo}@{info['sha']}\n")
    print("ok", repo, flush=True)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("group", choices=GROUPS)
    a.add_argument("--after", choices=GROUPS)
    a = a.parse_args()
    while a.after and not (M / f".finished-{a.after}").exists():
        time.sleep(3)
    try:
        for item in GROUPS[a.group]:
            fetch(*item)
    finally:
        (M / f".finished-{a.group}").touch()  # also on failure, so the next download still runs


if __name__ == "__main__":
    main()
