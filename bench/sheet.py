"""Contact sheet: sheet.py OUT.png ENGINE[:raw] ... --ids a,b --seeds 1,2   (one row per subject)"""
import argparse
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).parent / "out"
a = argparse.ArgumentParser()
a.add_argument("dest"); a.add_argument("engines", nargs="+"); a.add_argument("--ids", required=True)
a.add_argument("--seeds", default="1,2"); a.add_argument("--cell", type=int, default=256)
a = a.parse_args()
ids, seeds, c = a.ids.split(","), a.seeds.split(","), a.cell
sheet = Image.new("RGB", (c * len(a.engines) * len(seeds), (c + 14) * len(ids)), (52, 54, 62))
d = ImageDraw.Draw(sheet)
for y, i in enumerate(ids):
    for x, (e, s) in enumerate((e, s) for e in a.engines for s in seeds):
        name, _, raw = e.partition(":")
        files = [f for f in (OUT / name).glob(f"{i}_s{s}_*.png") if f.stem.endswith("_raw") == bool(raw)]
        d.text((x * c + 4, y * (c + 14) + 1), f"{i} {e} s{s}", fill="white")
        if files:
            im = Image.open(sorted(files)[-1]).convert("RGBA")
            k = c / max(im.size)
            size = (int(im.width * k), int(im.height * k)) if raw else (im.width * max(1, int(k)), im.height * max(1, int(k)))
            im = im.resize(size, Image.BILINEAR if raw else Image.NEAREST)
            sheet.paste(im, (x * c, y * (c + 14) + 14), im)
sheet.save(a.dest)
