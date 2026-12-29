"""Turn model output into real pixel art, and check that it is."""
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.cluster.vq import kmeans2

sys.path.insert(0, str(Path(__file__).parent / "vendor/pixel-art-fixer/python"))
from pixelfixer.reconstruct import two_stage_pack  # noqa: E402


def oklab(rgb):
    c = np.asarray(rgb, float) / 255
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    lms = np.cbrt(c @ np.array([[0.4122214708, 0.2119034982, 0.0883024619],
                                [0.5363325363, 0.6806995451, 0.2817188376],
                                [0.0514459929, 0.1073969566, 0.6299787005]]))
    return lms @ np.array([[0.2104542553, 1.9779984951, 0.0259040371],
                           [0.7936177850, -2.4285922050, 0.7827717662],
                           [-0.0040720468, 0.4505937099, -0.8086757660]])


def build_palette(rgb, colors):
    """Real colours from the image: the member nearest each cluster centre."""
    uniq, counts = np.unique(rgb.reshape(-1, 3), axis=0, return_counts=True)
    if len(uniq) <= colors:
        return uniq
    lab = oklab(uniq)
    # sqrt keeps small accents (eyes, gems) from being swamped by large flat areas
    pts = np.repeat(lab, np.ceil(np.sqrt(counts)).astype(int), axis=0)
    centres, _ = kmeans2(pts, colors, minit="++", seed=0)
    nearest = ((lab[:, None] - centres[None]) ** 2).sum(-1).argmin(0)
    return uniq[np.unique(nearest)]


def sky(rgb, step=0.05):
    """True where a layer should be empty: all that joins the top edge by small colour steps, and closed-in gaps like it."""
    lab = oklab(rgb)
    h, w = lab.shape[:2]
    joined = np.zeros((2 * h - 1, 2 * w - 1), bool)  # pixels on even cells, the links between them on odd ones
    joined[::2, ::2] = True
    joined[1::2, ::2] = np.linalg.norm(np.diff(lab, axis=0), axis=-1) < step
    joined[::2, 1::2] = np.linalg.norm(np.diff(lab, axis=1), axis=-1) < step
    label = ndimage.label(joined)[0][::2, ::2]
    empty = np.isin(label, np.flatnonzero(np.bincount(label[0]) >= 0.15 * w))  # a column that reaches the top is narrower
    if not empty.any():
        return empty
    near = np.linalg.norm(lab[:, :, None] - oklab(build_palette(rgb[empty], 16))[None, None], axis=-1).min(-1)
    return empty | (near < 0.04)


def finish(image, size, colors=24, palette=None, key_background=True, key_distance=0.16, layer=False, like=()):
    """image: PIL image. size: (width, height) in art pixels. Returns an RGBA PIL image.
    like: images whose colours to return to where the result is close to them."""
    rgba = np.array(image.convert("RGBA"))
    if rgba.shape[:2] != (size[1], size[0]):
        rgba = two_stage_pack(rgba, size[0], size[1], k_colors=0)
    rgb, solid = rgba[..., :3].copy(), rgba[..., 3] >= 128
    if key_background and solid.all():
        if layer:
            solid = ~sky(rgb)
        else:
            border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
            solid = np.linalg.norm(oklab(rgb) - oklab(np.median(border, axis=0)), axis=-1) > key_distance
        # a magenta backdrop bleeds into glows and soft edges: peel off what is still tinted, from the outside in
        tint = np.minimum(rgb[..., 0], rgb[..., 2]).astype(int) - rgb[..., 1]
        if not solid.all() and np.median(tint[~solid]) > 100:
            solid = ~ndimage.binary_propagation(~solid, mask=~solid | (tint > 40))
        labels, n = ndimage.label(solid, np.ones((3, 3)))
        for i in range(1, n + 1):
            if (labels == i).sum() <= 2:
                solid[labels == i] = False
    if not solid.any() or layer and not 0.03 < solid.mean() < 0.97:
        raise ValueError("the shapes could not be separated from the background")
    pal = own = build_palette(rgb[solid], colors if palette is None else 32)
    if palette is not None:  # match whole colour groups, not single pixels: a flat area between two colours would speckle
        locked = np.asarray(palette, np.uint8)
        pal = locked[((oklab(own)[:, None] - oklab(locked)[None]) ** 2).sum(-1).argmin(-1)]
    elif len(like):
        seen = np.concatenate([a[a[..., 3] > 0][:, :3] for a in (np.array(im.convert("RGBA")) for im in like)])
        seen = build_palette(seen, 48)
        d = np.linalg.norm(oklab(own)[:, None] - oklab(seen)[None], axis=-1)
        pal = np.where((d.min(-1) < 0.1)[:, None], seen[d.argmin(-1)], own).astype(np.uint8)
    dist = ((oklab(rgb)[:, :, None] - oklab(own)[None, None]) ** 2).sum(-1)
    out = np.dstack([pal[dist.argmin(-1)], np.where(solid, 255, 0)]).astype(np.uint8)
    out[~solid] = 0
    return Image.fromarray(out, "RGBA")


def ground(image):
    """Move the art down until it sits on the bottom edge, so a parallax layer never floats."""
    out = Image.new("RGBA", image.size)
    out.paste(image, (0, image.height - image.getbbox()[3]))
    return out


def keep_same(before, after, near=0.08):
    """After a change in words, pixels that only shifted a little go back to exactly what they were."""
    a, b = np.array(before.convert("RGBA")), np.array(after)
    same = (a[..., 3] > 0) & (b[..., 3] > 0) & (np.linalg.norm(oklab(a[..., :3]) - oklab(b[..., :3]), axis=-1) < near)
    b[same] = a[same]
    return Image.fromarray(b, "RGBA")


def keep_outside(before, after, region):
    """Take `after` only inside region (x, y, width, height); every other pixel stays exactly as it was."""
    x, y, w, h = region
    out = before.convert("RGBA")
    out.paste(after.crop((x, y, x + w, y + h)), (x, y))
    return out


def check(image, size, colors=24, palette=None):
    """Hard export rules. An empty 'problems' list means pass."""
    a = np.array(image.convert("RGBA"))
    solid = a[..., 3] > 0
    used = np.unique(a[solid][:, :3], axis=0)
    problems = []
    if image.size != tuple(size):
        problems.append(f"size {image.size}, wanted {tuple(size)}")
    if not np.isin(a[..., 3], (0, 255)).all():
        problems.append("half-transparent pixels")
    if len(used) > colors:
        problems.append(f"{len(used)} colours, limit {colors}")
    if palette is not None and not {tuple(c) for c in used.tolist()} <= {tuple(c) for c in np.asarray(palette).tolist()}:
        problems.append("colours outside the locked palette")
    if not solid.any():
        problems.append("empty")
    edge = np.concatenate([solid[0], solid[-1], solid[:, 0], solid[:, -1]])
    return {"colours": len(used), "coverage": round(float(solid.mean()), 3),
            "touches_edge": bool(edge.any()) and not solid.all(), "problems": problems}
