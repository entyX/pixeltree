"""One model in its own process: killing it cancels the job and frees all of its memory.
Reads one JSON job per line on stdin, writes one JSON event per line on stdout."""
import json, os, sys, time, traceback
from pathlib import Path

events = os.fdopen(os.dup(1), "w", buffering=1)
os.dup2(2, 1)  # libraries print to stdout; keep that out of the event stream

os.environ |= {"HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}  # models are on disk; never reach for the network

import engines  # noqa: E402
from PIL import Image  # noqa: E402
from pixels import check, finish, ground, keep_outside, keep_same  # noqa: E402


def send(**e):
    events.write(json.dumps(e) + "\n")


run = engines.ENGINES[sys.argv[1]]["load"]()
send(event="ready")
for line in sys.stdin:
    j = json.loads(line)
    size, palette = tuple(j["size"]), j["palette"] or None
    colors = len(palette) if palette else j["colors"]
    try:
        t = time.time()
        refs = [Image.open(Path(j["folder"]) / f).convert("RGBA") for f in j["refs"]]
        for seed, prompt, raw in run(j["prompt"], j["style"], j["kind"], size, j["seeds"], refs, j["edit"]):
            stem = Path(j["folder"]) / f"{j['id']}_{seed}"
            raw.save(f"{stem}_raw.png")
            meta = {"seed": seed, "sent_prompt": prompt, "seconds": round(time.time() - t, 1)}
            try:
                art = finish(raw, size, colors, palette, key_background=j["kind"] in engines.KEYED, layer=j["kind"] == "layer", like=() if j["edit"] else refs)
                if j["kind"] == "layer" and not j["edit"]:
                    art = ground(art)
                if j["edit"] and not palette:
                    art, colors = keep_same(refs[0], art), 256
                if j["region"]:
                    art, colors, palette = keep_outside(refs[0], art, j["region"]), 256, None  # the old pixels keep their colours
                art.save(f"{stem}.png")
                send(event="image", file=f"{stem.name}.png", **meta, **check(art, size, colors, palette))
            except ValueError as e:
                send(event="rejected", problems=[str(e)], **meta)
            t = time.time()
        send(event="done")
    except Exception as e:
        traceback.print_exc()
        send(event="failed", error=f"{type(e).__name__}: {e}")
