"""End to end: real server, real worker, real Solstice model, in a temporary library. Needs the Solstice model."""
import base64, io, json, os, socket, subprocess, sys, tempfile, time, unittest, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            cls.port = s.getsockname()[1]
        cls.tmp = tempfile.TemporaryDirectory()
        env = os.environ | {"PIXELTREE_PORT": str(cls.port), "PIXELTREE_PROJECTS": cls.tmp.name}
        cls.proc = subprocess.Popen([sys.executable, ROOT / "server.py"], env=env)
        for _ in range(80):
            try:
                cls.call("api/state")
                break
            except urllib.error.URLError:
                time.sleep(0.1)
        cls.call("api/projects", {"name": "Test Game", "palette": ["0b1a1e", "1f4a50", "3f8c8c", "f2c6b4"], "style": "dark teal"})

    @classmethod
    def tearDownClass(cls):
        for j in cls.call("api/state")["jobs"]:
            cls.call(f"api/jobs/{j['id']}/cancel", {})
        cls.proc.terminate()
        cls.proc.wait()
        cls.tmp.cleanup()

    @classmethod
    def call(cls, path, body=None, headers=None):
        req = urllib.request.Request(f"http://127.0.0.1:{cls.port}/{path}", None if body is None else json.dumps(body).encode(),
                                     {"X-Pixeltree": "1"} if headers is None else headers)
        data = urllib.request.urlopen(req, timeout=20).read()
        return data if path.startswith("art/") else json.loads(data)

    def fails(self, code, *a, **k):
        with self.assertRaises(urllib.error.HTTPError) as e:
            self.call(*a, **k)
        self.assertEqual(e.exception.code, code)

    def finish(self, job):
        end = time.time() + 90
        while job["status"] in ("waiting", "loading", "drawing") and time.time() < end:
            time.sleep(0.2)
            job = self.call(f"api/jobs/{job['id']}")
        return job

    def test_agent_orders(self):
        import agent
        t = {"action": "draw", "kind": "sprite", "size": "usual", "prompt": "x"}
        a, b = {"file": "a_1.png", "prompt": "scout", "kind": "sprite", "size": [64, 64]}, {"file": "b_1.png", "prompt": "peak", "kind": "backdrop", "size": [448, 144]}
        get = lambda tasks, text="x", att=(), last=None, **k: agent.orders(tasks, text, list(att), last, [48, 48], **k)
        self.assertEqual([(o["size"], o["count"]) for o in get([t])], [([48, 48], 4)])
        self.assertEqual(get([t], "a 96x32 sword with klein")[0]["size"], [96, 32])
        self.assertEqual(get([t], "a sword with klein")[0]["model"], "klein")
        change = get([t | {"action": "change"}], last=a)[0]
        self.assertEqual((change["refs"], change["edit"]), (["a_1.png"], True))
        pose = get([t | {"action": "change"}], "show him running", att=(a,))[0]
        self.assertEqual((pose["refs"], pose["edit"], pose["count"]), (["a_1.png"], False, 4))
        self.assertEqual(len(get([t, t | {"action": "combine"}])), 1)
        both = get([t | {"action": "combine"}], att=(a, b))[0]
        self.assertEqual((both["kind"], both["size"], both["edit"]), ("backdrop", [448, 144], False))
        self.assertEqual(get([t | {"action": "talk"}, t | {"action": "scene"}]), [])
        self.assertEqual(get([t | {"kind": "tileset", "prompt": "rough rock"}], "ground tiles of slate and moss")[0]["prompt"], "slate / moss")
        self.assertEqual(get([t], "six versions of a golem")[0]["count"], 6)
        self.assertEqual(agent.settle([t | {"action": "style"}], "a red sword")[0]["action"], "draw")
        self.assertEqual(agent.settle([t | {"action": "style"}], "make everything teal")[0]["action"], "style")

    def test_generate_locks_palette_and_saves(self):
        job = self.finish(self.call("api/generate", {"project": "test-game", "prompt": "a small round clay lantern", "size": [32, 32], "count": 2, "seed": 5}))
        self.assertEqual(job["status"], "done", job)
        saved = self.call("api/projects/test-game/assets")
        mine = [a for a in saved if a["job"] == job["id"]]
        self.assertEqual(len(mine), 2)
        for a in mine:
            self.assertEqual(a["problems"], [])
            self.assertIn("dark teal", a["sent_prompt"])
            self.assertTrue(self.call(f"art/test-game/{a['file']}").startswith(b"\x89PNG"))
        self.assertTrue(self.call("api/projects/test-game/flag", {"file": mine[0]["file"], "star": True})["star"])

    def test_cancel_then_next_job_still_runs(self):
        a = self.call("api/generate", {"project": "test-game", "prompt": "an iron bucket", "size": [32, 32], "count": 8})
        b = self.call("api/generate", {"project": "test-game", "prompt": "an iron key", "size": [32, 32], "count": 1})
        time.sleep(1)
        self.assertEqual(self.call(f"api/jobs/{a['id']}/cancel", {})["status"], "cancelled")
        self.assertEqual(self.finish(b)["status"], "done")
        self.assertEqual(self.call(f"api/jobs/{a['id']}")["status"], "cancelled")

    def test_other_web_pages_are_refused(self):
        self.fails(403, "api/projects", {"name": "x"}, headers={})
        self.fails(403, "api/state", headers={"Host": "evil.example"})

    def test_bad_requests(self):
        g = {"project": "test-game", "prompt": "x"}
        for body in ({"project": "../x", "prompt": "x"}, g | {"size": [5000, 5000]}, g | {"count": 99}, g | {"prompt": " "},
                     g | {"kind": "tileset"}, g | {"model": "nope"}, {"project": "nope", "prompt": "x"}, g | {"kind": 5}):
            self.fails(400, "api/generate", body)
        self.fails(400, "api/projects/test-game", {"palette": ["zzz"]})
        self.fails(400, "api/projects", {"name": "Test Game"})
        self.fails(404, "art/test-game/..%2fproject.json")

    def test_every_size_the_app_offers_is_accepted(self):
        import re, engines, server
        text = (ROOT / "app/create.js").read_text().split("const SIZES")[1].split("const DETAILS")[0]
        sizes = {tuple(map(int, s)) for s in re.findall(r"\[(\d+), (\d+)\]", text)}
        self.assertIn((320, 180), sizes)
        for s in sizes:
            server.read_size(list(s))
            engines.render_size(s)

    def test_layer_leaves_out_sky_words(self):
        import engines
        p = engines.layer_prompt("stone columns", "slate blue, one pale peach sky, thin rim light")
        self.assertIn("slate blue, thin rim light", p)
        self.assertNotIn("peach", p)
        self.assertIn("green", engines.key_colour("a purple sword")[0])
        self.assertIn("magenta", engines.key_colour("a steel sword")[0])

    def add(self, im, **more):
        buf = io.BytesIO()
        im.save(buf, "PNG")
        return self.call("api/projects/test-game/add", {"png": base64.b64encode(buf.getvalue()).decode(), "made": "edit", "kind": "sprite", "name": "Red box"} | more)

    def test_add_export_and_hide(self):
        from PIL import Image
        im = Image.new("RGBA", (20, 10), (200, 30, 30, 255))
        a = self.add(im)
        b = self.add(im, parent=a["file"], scene={"size": [20, 10], "layers": []})
        self.assertEqual((a["size"], a["colours"], b["parent"]), ([20, 10], 1, a["file"]))
        paths = [self.call("api/projects/test-game/export", {"file": a["file"], "scale": 4})["path"] for _ in "ab"]
        self.assertNotEqual(*paths)  # never overwrites
        self.assertEqual(Image.open(paths[0]).size, (80, 40))
        self.assertTrue(self.call("api/projects/test-game/flag", {"file": a["file"], "hidden": True})["hidden"])
        for bad in ({"png": "aGk=", "made": "edit", "kind": "sprite"}, {"png": "", "made": "x", "kind": "sprite"}):
            self.fails(400, "api/projects/test-game/add", bad)
        g = {"project": "test-game", "prompt": "x", "edit": True, "refs": [a["file"]]}
        for bad in (g | {"region": [0, 0, 21, 5]}, g | {"region": [-1, 0, 2, 2]}, g | {"refs": []}, g | {"refs": ["../x.png"]}, g | {"refs": [a["file"]] * 4}):
            self.fails(400, "api/generate", bad)

    def test_old_art_bibles_are_kept(self):
        self.call("api/projects", {"name": "History"})
        self.call("api/projects/history", {"bible": "one"})
        self.call("api/projects/history", {"bible": "two"})
        log = (Path(self.tmp.name) / "history/history.jsonl").read_text().splitlines()
        self.assertEqual([json.loads(l)["bible"] for l in log], ["", "one"])


if __name__ == "__main__":
    unittest.main()
