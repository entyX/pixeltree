"""The local models. Each loader returns run(text, style, kind, size, seeds) -> yields (seed, prompt, PIL image).
No art style lives here: `style` comes from the caller (a project's art bible, or the benchmark)."""
import re
import sys
from pathlib import Path

M = Path(__file__).parent / "models"
KEYED = {
    "sprite": "isolated on a plain flat solid KEY background, whole subject visible with a clear margin on every side, "
              "crisp hard edges, no glow or shadow on the background",
    "layer": "Side view, the shapes rise from the bottom edge of the image, everything behind and above them is one flat KEY colour",
}


def join(*parts):
    return ". ".join(p.strip().rstrip(".") for p in parts if p and p.strip()) + "."


def key_colour(text, refs=()):
    """The backdrop to cut away: magenta, or green when the art itself is pink or purple. Returns (name, hex)."""
    pink = bool(re.search(r"\b(pink|purple|magenta|violet|lilac|lavender|fuchsia|blossoms?|sakura)\b", text, re.I))
    for im in refs:
        small = im.convert("RGBA").resize((32, 32), 0).getdata()
        pink |= sum(a > 0 and red > g + 40 and b > g + 40 for red, g, b, a in small) > 8
    return ("bright green #00FF00", "#00ff00") if pink else ("magenta #FF00FF", "#ff00ff")


def layer_prompt(text, style):
    """A layer needs empty space above it, so style wording about the sky is left out: the model would paint it."""
    style = ", ".join(c.strip() for c in re.split("[,.;\n]", style) if c.strip() and not re.search(r"\b(sk(y|ies)|sun\w*|moon\w*|clouds?|horizon|haz[ey]|fog\w*|mist\w*|backgrounds?)\b", c, re.I))
    return join("Cut-out game asset on a flat solid KEY chroma key background, no sky, no clouds, no gradient", text, style, KEYED["layer"])


def render_size(size, top=None):
    """(width, height, k): draw every art pixel k screen pixels wide, in sides that are multiples of 16.
    Under 4 the art pixels come out uneven; past 8 to 12 there is no more detail, only more waiting."""
    w, h = size
    k = min(24, int((1024 * 1024 / (w * h)) ** 0.5))
    if k < 4:
        raise ValueError(f"{w}x{h} is too large for clean pixels. Make it at {w // 2}x{h // 2} and export it 2x larger")
    k = min(k, max(top or (12 if w * h <= 4096 else 8), -(-384 // min(w, h))))
    return -(-w * k // 16) * 16, -(-h * k // 16) * 16, k


def crop_box(size, kind, top=None):
    """The part of the render that holds the art. A layer keeps its bottom edge, everything else is centred."""
    W, H, k = render_size(size, top)
    w, h = size[0] * k, size[1] * k
    x, y = (W - w) // 2, H - h if kind == "layer" else (H - h) // 2
    return x, y, x + w, y + h


def reference(im, size, kind, exact, key, top=None):
    """A reference as the model should see it: pixel art blown up in whole steps on the key colour, photos left alone.
    exact: line it up with the render, so that what does not change stays in place."""
    from PIL import Image
    im = im.convert("RGBA")
    if exact:
        W, H, k = render_size(size, top)
        out = Image.new("RGBA", (W, H), key)
        if im.getextrema()[3][0] == 255:  # no empty pixels: continue the picture into the padding
            out = im.resize((W, H), Image.NEAREST)
        big = im.resize((size[0] * k, size[1] * k), Image.NEAREST)
        out.alpha_composite(big, crop_box(size, kind, top)[:2])
    else:
        k = max(1, 512 // max(im.size))
        out = Image.new("RGBA", (im.width * k, im.height * k), key)
        out.alpha_composite(im.resize(out.size, Image.NEAREST))
    return out.convert("RGB")


def _mflux(cls, config, path, lora, strength, lead, steps, with_refs=None):
    import tempfile
    from mflux.callbacks.instances.memory_saver import MemorySaver
    # baking the LoRA in re-quantises 4-bit layers to 8-bit: twice the memory, and part of the LoRA is lost
    model = cls(model_config=config, model_path=str(M / path), bake_lora=False,
                **({"lora_paths": [str(M / lora)], "lora_scales": [strength]} if lora else {}))
    model.callbacks.register(MemorySaver(model, keep_text_encoder=True))  # caps MLX's cache of freed memory at 1 GB

    def run(text, style, kind, size, seeds, refs=(), edit=False):
        top = 8 if with_refs and not edit else None  # klein draws crisper pixels small, but keeps colours better large
        w, h, _ = render_size(size, top)
        name, key = key_colour(f"{text} {style}", refs)
        if edit:
            keep = "Keep the same pixel art style, colours, pose, position and size, and change nothing else"
            prompt = join(text, keep, "The background stays one flat KEY colour, with crisp hard edges and no glow on it" if kind != "backdrop" else "")
        else:
            prompt = f"{lead} {layer_prompt(text, style)}" if kind == "layer" else join(f"{lead} {text}", style, KEYED.get(kind))
        prompt = prompt.replace("KEY", name)
        if with_refs:  # same weights and setup, different drawing loop
            model.__class__ = with_refs if refs else cls
        with tempfile.TemporaryDirectory() as tmp:
            more = {}
            for i, r in enumerate(refs):
                reference(r, size, kind, edit and i == 0, key, top).save(f"{tmp}/{i}.png")
                more = {"image_paths": [f"{tmp}/{n}.png" for n in range(i + 1)]}
            for s in seeds:
                im = model.generate_image(seed=s, prompt=prompt, num_inference_steps=steps, width=w, height=h, **more).image
                yield s, prompt, im.crop(crop_box(size, kind, top))
    return run


def zimage():
    from mflux.models.common.config import ModelConfig
    from mflux.models.z_image import ZImage
    return _mflux(ZImage, ModelConfig.z_image_turbo(), "z-image-turbo-q4",
                  "lora-zimage-pixel/pixel_art_style_z_image_turbo.safetensors", 0.8, "Pixel art style.", 9)


def klein():
    # the Limbicnation pixel LoRA turns every image into noise here, and klein draws good pixel art without it
    from mflux.models.common.config import ModelConfig
    from mflux.models.flux2.variants import Flux2Klein, Flux2KleinEdit
    return _mflux(Flux2Klein, ModelConfig.flux2_klein_4b(), "klein-4b-6bit",
                  None, 0, "pixel art sprite, game asset,", 4, Flux2KleinEdit)


def rdflow():
    sys.path.insert(0, str(M / "rd-flow-64"))
    import rdflow_mlx
    pipe = rdflow_mlx.RDFlow64(str(M / "rd-flow-64"), text_quantize=8)

    def run(text, style, kind, size, seeds, refs=(), edit=False):
        clear = kind == "sprite"
        prompt = join(f"Pixel art of {text}", style,
                      "On a transparent background, whole subject visible with a clear margin on every side" if clear else "")
        for s in seeds:
            yield s, prompt, pipe.generate(prompt, seed=s, transparent=clear)[0]
    return run


def _solstice(checkpoint, lora=None):
    sys.path.insert(0, str(M / "solstice-62m"))
    import generate as g
    import torch
    device = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    backend = g.make_backend(M / f"solstice-62m/pytorch/d62-1224/{checkpoint}.safetensors", device, lora)
    return g, backend, g.TextEncoder(str(M / "solstice-prism"), device, None)


def solstice():
    g, backend, encoder = _solstice("student-20-step")

    def run(text, style, kind, size, seeds, refs=(), edit=False):
        prompt = join(text, style)
        cond, uncond = encoder.encode(prompt)
        x = g.sample(backend, cond, uncond, backend.steps, 4.0, seeds[0], backend.sampler, len(seeds), None)
        for s, im in zip(seeds, g.to_images(x)):
            yield s, prompt, im
    return run


def tileset():
    """text is "first material / second material". Yields a 4x4 sheet of 32 px Wang tiles, index order.
    The style is left out on purpose: words like "rim light" draw a bright line across every tile."""
    from PIL import Image
    g, backend, encoder = _solstice("teacher", M / "solstice-tileset/tileset.safetensors")
    import tileset as t

    def run(text, style, kind, size, seeds, refs=(), edit=False):
        first, second = (m.strip() for m in text.split("/", 1))
        for s in seeds:
            tiles, used = t.generate_tileset(backend, encoder, first, second, s)
            sheet = Image.new("RGBA", (128, 128))
            for i, tile in enumerate(tiles):
                sheet.paste(Image.fromarray(tile, "RGBA"), (i % 4 * 32, i // 4 * 32))
            yield used, f"{first} / {second}", sheet
    return run


# folders: what must be downloaded. sizes: None = any. refs: can look at images. speed: seconds per image, measured here.
# The first ready one that fits is used unless another is asked for.
ENGINES = {
    "solstice": dict(load=solstice, label="Solstice", folders=["solstice-62m", "solstice-prism"], kinds=["sprite"], sizes=[(32, 32)], refs=False, speed=0.4),
    "tileset": dict(load=tileset, label="Solstice tiles", folders=["solstice-62m", "solstice-prism", "solstice-tileset"],
                    kinds=["tileset"], sizes=[(128, 128)], refs=False, speed=10),
    "rdflow": dict(load=rdflow, label="RD Flow", folders=["rd-flow-64"], kinds=["sprite"], sizes=[(64, 64)], refs=False, speed=0.8),
    "klein": dict(load=klein, label="FLUX.2 klein", folders=["klein-4b-6bit"],
                  kinds=["sprite", "layer", "backdrop"], sizes=None, refs=True, speed=4),
    "zimage": dict(load=zimage, label="Z-Image", folders=["z-image-turbo-q4", "lora-zimage-pixel"],
                   kinds=["sprite", "layer", "backdrop"], sizes=None, refs=False, speed=20),
}


def installed(name):
    return all((M / f / "SOURCE").exists() for f in ENGINES[name]["folders"])  # fetch.py writes SOURCE last


def pick(kind, size, wanted=None, refs=False):
    """The engine for a request. Says why when there is none; never swaps in a different one silently."""
    fits = [n for n, e in ENGINES.items() if kind in e["kinds"] and (e["sizes"] is None or tuple(size) in e["sizes"])
            and (e["refs"] or not refs)]
    if wanted:
        if wanted not in ENGINES:
            raise ValueError(f"unknown model {wanted}: use one of {', '.join(ENGINES)}")
        if wanted not in fits:
            raise ValueError(f"{ENGINES[wanted]['label']} cannot make a {size[0]}x{size[1]} {kind}{' from images' if refs else ''}")
        fits = [wanted]
    ready = [n for n in fits if installed(n)]
    if not ready:
        names = " or ".join(ENGINES[n]["label"] for n in fits) or "a model that does not exist yet"
        raise ValueError(f"{'Working from images' if refs else f'A {size[0]}x{size[1]} {kind}'} needs {names}, which is not downloaded yet")
    return ready[0]
