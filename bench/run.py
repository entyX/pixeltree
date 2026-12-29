"""Run one still-image model over the test subjects.
usage: run.py ENGINE [--ids a,b] [--seeds 4] [--size 64]   engines: zimage klein rdflow solstice"""
import argparse, json, resource, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import engines  # noqa: E402
from pixels import check, finish  # noqa: E402

CRAFT = "limited palette, large flat colour clusters, crisp dark selective outline, strong readable silhouette, light from the upper left"


def main():
    a = argparse.ArgumentParser()
    a.add_argument("engine", choices=["zimage", "klein", "rdflow", "solstice"])
    a.add_argument("--ids", default="")
    a.add_argument("--seeds", type=int, default=4)
    a.add_argument("--size", type=int, default=64)
    a = a.parse_args()
    native = {"rdflow": 64, "solstice": 32}.get(a.engine)
    size = native or a.size
    prompts = json.loads((ROOT / "bench/prompts.json").read_text())
    if a.ids:
        prompts = [p for p in prompts if p["id"] in a.ids.split(",")]
    if a.engine == "solstice":
        prompts = [p for p in prompts if p["kind"] == "sprite"]
    out = ROOT / "bench/out" / a.engine
    out.mkdir(parents=True, exist_ok=True)
    t = time.time()
    run = engines.ENGINES[a.engine]["load"]()
    style = "" if a.engine == "solstice" else CRAFT  # its first results were made without it
    print(f"loaded in {time.time() - t:.1f}s", flush=True)
    with open(out / "log.jsonl", "a") as log:
        for p in prompts:
            t = time.time()
            wh = (320, 176) if p["kind"] == "scene" and not native else (size, size)
            kind = "sprite" if p["kind"] == "sprite" else "backdrop"
            for seed, prompt, raw in run(p["text"], style, kind, wh, list(range(1, a.seeds + 1))):
                secs = time.time() - t
                colors = 32 if p["kind"] == "scene" else 24
                name = f"{p['id']}_s{seed}_{wh[0]}"
                raw.save(out / f"{name}_raw.png")
                row = {"id": p["id"], "seed": seed, "size": wh, "seconds": round(secs, 1), "prompt": prompt}
                try:
                    art = finish(raw, wh, colors, key_background=p["kind"] == "sprite")
                    art.save(out / f"{name}.png")
                    row |= check(art, wh, colors)
                except ValueError as e:
                    row["problems"] = [str(e)]
                row["peak_gb"] = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e9, 1)
                log.write(json.dumps(row) + "\n")
                log.flush()
                print({k: v for k, v in row.items() if k != "prompt"}, flush=True)
                t = time.time()


if __name__ == "__main__":
    main()
