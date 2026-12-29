import numpy as np
from PIL import Image

from pixels import check, finish, ground, keep_outside

SIZE = (32, 32)


def fake_render():
    """A 32px sprite on magenta, blown up 16x with blur-like noise, as a model would give it."""
    art = np.full((32, 32, 3), (255, 0, 255), np.uint8)
    art[8:24, 10:22] = (40, 60, 120)
    art[10:14, 12:20] = (200, 220, 240)
    art[12, 15] = (250, 60, 40)
    big = art.repeat(16, 0).repeat(16, 1).astype(int)
    big += np.random.default_rng(0).integers(-6, 7, big.shape)
    return art, Image.fromarray(big.clip(0, 255).astype(np.uint8))


def test_recovers_sprite():
    art, big = fake_render()
    out = finish(big, SIZE, colors=8)
    a = np.array(out)
    want = (art != (255, 0, 255)).any(-1)
    assert ((a[..., 3] == 255) == want).all()
    assert np.abs(a[want][:, :3].astype(int) - art[want]).max() <= 12
    assert check(out, SIZE, 8)["problems"] == []


def test_locked_palette():
    pal = [(0, 0, 0), (255, 255, 255), (200, 40, 40)]
    out = finish(fake_render()[1], SIZE, palette=pal)
    assert check(out, SIZE, 3, pal)["problems"] == []


def test_layer_cuts_a_gradient_and_sits_on_the_edge():
    rgb = np.zeros((64, 128, 3), np.uint8)
    rgb[:] = np.linspace((250, 60, 200), (250, 190, 180), 64).astype(np.uint8)[:, None]
    rgb[60:] = rgb[0]  # models often leave a strip of background under the ground
    want = np.zeros((64, 128), bool)
    want[20:50, 20:60] = want[50:60] = True
    want[30:45, 35:45] = False  # a gap closed in on all sides
    rgb[want] = (20, 40, 60)
    out = finish(Image.fromarray(rgb), (128, 64), layer=True)
    assert ((np.array(out)[..., 3] > 0) == want).all()
    assert ground(out).getbbox()[3] == 64


def test_area_edit_leaves_the_rest_alone():
    before = Image.fromarray(np.random.default_rng(2).integers(0, 255, (20, 30, 4), np.uint8), "RGBA")
    out = np.array(keep_outside(before, Image.new("RGBA", (30, 20), (1, 2, 3, 0)), [4, 5, 10, 6]))
    changed = (out != np.array(before)).any(-1)
    assert (out[5:11, 4:14] == (1, 2, 3, 0)).all()
    changed[5:11, 4:14] = False
    assert not changed.any()


def test_check_catches_bad_art():
    noise = np.random.default_rng(1).integers(0, 255, (40, 40, 4), np.uint8)
    problems = " ".join(check(Image.fromarray(noise, "RGBA"), SIZE)["problems"])
    assert "size" in problems and "half-transparent" in problems and "colours" in problems


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
