"""Turns plain words into drawing jobs, using a small language model that runs on this Mac through Ollama."""
import json, re, urllib.request

MODEL, URL = "qwen3:4b-instruct", "http://127.0.0.1:11434/api/chat"
ACTIONS = ["draw", "change", "combine", "edit_by_hand", "scene", "export", "style", "talk"]
SIZES = {"small": [32, 32], "large": [128, 128], "tall": [64, 96], "wide": [128, 64]}
NAMED = {"klein": r"\bklein\b", "zimage": r"\bz-?image\b", "rdflow": r"\brd ?flow\b", "solstice": r"\bsolstice\b"}
TASK = {"action": {"enum": ACTIONS}, "kind": {"enum": ["sprite", "layer", "backdrop", "tileset"]},
        "size": {"enum": ["usual", *SIZES]}, "prompt": {"type": "string", "maxLength": 500}}
SCHEMA = {"type": "object", "required": ["tasks", "reply"], "properties": {
    "tasks": {"type": "array", "minItems": 1, "maxItems": 6, "items": {"type": "object", "properties": TASK, "required": list(TASK)}},
    "reply": {"type": "string", "maxLength": 240}}}
WORDS = "one two three four five six seven eight".split()
COUNT = re.compile(r"\b([1-8]|" + "|".join(WORDS) + r")\s+(?:different\s+|more\s+|other\s+)?(?:versions?|variations?|options?|variants?|ideas|takes|choices)\b", re.I)
RULES = """You run a pixel art studio app for a game maker. Turn the message into tasks.
Actions:
- draw: make something new. One task per separate thing asked for. If one image is attached, draw makes something new from it (another pose, a matching item).
- change: alter one existing image and keep the rest the same (recolour, add or remove something). "it" or "this" means the attached image, or the latest one.
- combine: merge two or three attached images into one. Call them "image 1", "image 2" in the prompt.
- edit_by_hand: open the pixel editor. Only when they ask to draw or edit it themselves.
- scene: open the layer stacker with parallax preview. Only when they ask for layers, a scene, stacking or parallax preview.
- export: save the image as a file.
- style: set the look for the whole game. Only when they talk about the style of everything. The prompt is the style in a few words.
- talk: a question or chat, or something the app cannot do. It cannot animate, make sprite sheets, or draw 4 or 8 directions yet: say so.
kind: sprite = one thing on a transparent background. layer = a strip of scenery for parallax, transparent above. backdrop = a full picture with sky. tileset = ground tiles, and then the prompt is exactly two materials, like: cracked slate / wet moss
size: usual unless they say small, tiny, large, big, boss, tall or wide.
prompt: for draw, a rich visual description in one or two sentences: keep every detail they gave, then add shape, pose, view, materials, colours and light. Full body and side view facing right for characters, unless they say otherwise. For a sprite describe only the thing itself, never a place, ground, sky or background. For change, one short instruction. Never mention pixel art, sizes, or game names.
reply: one short friendly sentence saying what you are doing now, in plain words. No emoji."""

POSE = re.compile(r"\b(running|walking|jumping|sitting|crouching|attacking|falling|climbing|sleeping|flying|swinging|pose|facing|from (behind|above|the (back|front|side)))\b", re.I)


def plan(text, project, attached, latest):
    """Ask the local model. Returns None when Ollama or the model is not there."""
    about = [f"Style of this game: {project['style'][:600]}" if project["style"] else "", f"Art bible: {project['bible'][:1500]}" if project["bible"] else "",
             *(f"Attached image {i}: {a['kind']}, {a['prompt'][:200]}" for i, a in enumerate(attached, 1)),
             f"Latest image: {latest['kind']}, {latest['prompt'][:200]}" if latest and not attached else "", "" if attached else "No images are attached."]
    schema = json.loads(json.dumps(SCHEMA))
    if COUNT.search(text):
        schema["properties"]["tasks"]["maxItems"] = 1  # "6 versions of a golem" is one task, not six
    body = {"model": MODEL, "stream": False, "keep_alive": "2m", "format": schema, "options": {"temperature": 0.3, "num_ctx": 4096, "num_predict": 1500},
            "messages": [{"role": "system", "content": RULES}, {"role": "user", "content": "\n".join(filter(None, about)) + f"\n\nMessage: {text}"}]}
    for last_try in (False, True):  # now and then a small model rambles past the limit: ask once more
        try:
            return ask_model(body)
        except OSError:
            return None
        except (ValueError, KeyError):
            if last_try:
                return None


def ask_model(body):
    web = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # never through a proxy: this stays on the Mac
    with web.open(urllib.request.Request(URL, json.dumps(body).encode()), timeout=60) as r:
        out = json.loads(json.load(r)["message"]["content"])
    if not out["tasks"]:
        raise ValueError("no tasks")
    return out


def settle(tasks, text):
    """Correct the slips a small model makes: a style change needs the words for it, and new art is never a menu command."""
    for t in tasks:
        if t["action"] == "style" and (t["kind"] == "tileset" or not re.search(r"\bstyle|everything|whole game|\ball\b|\bevery\b|\blook\b", text, re.I)):
            t["action"], t["fixed"] = "draw", True
        if len(tasks) > 1 and t["action"] in ("scene", "export", "edit_by_hand"):
            t["action"] = "draw"
    return tasks


def orders(tasks, text, attached, latest, usual, size=None):
    """Turn the model's tasks into checked requests for the engine. Sizes and model names the person typed always win."""
    typed = re.search(r"\b(\d{1,4})\s*(?:x|×|by)\s*(\d{1,4})\b", text)
    size = size or (typed and [int(typed[1]), int(typed[2])])
    model = next((k for k, r in NAMED.items() if re.search(r, text, re.I)), None)
    said = COUNT.search(text)
    said = said and (int(said[1]) if said[1].isdigit() else WORDS.index(said[1].lower()) + 1)
    out = []
    for t in tasks[:6]:
        act, kind, prompt = t["action"], t["kind"], t["prompt"].strip() or text
        if act not in ("draw", "change", "combine"):
            continue
        if act == "combine" and len(attached) < 2:  # nothing to combine
            if len(tasks) > 1:
                continue
            act = "change"
        refs = attached or ([latest] if act == "change" and latest else [])
        edit = act == "change" and len(refs) == 1 and not POSE.search(text)  # a new pose has to be redrawn
        if refs and kind == "tileset":
            kind = "sprite"
        if kind == "tileset" and "/" in text:
            prompt = text
        elif kind == "tileset" and re.search(r"\btiles?\b.*\b(and|to|with|into|on)\b", text, re.I | re.S):  # the model tends to copy its example
            prompt = re.sub(r"^.*?\btiles?\b\s*(made of|made from|of|from|with|for|:)?\s*", "", text, flags=re.I | re.S)
            prompt = re.sub(r"\s+(and|to|with|into|on)\s+", " / ", prompt, count=1)
        if edit and len(tasks) == 1:
            prompt = text  # their own words: extra description makes the model redraw more than asked
        if act != "combine" and refs and not edit and len(tasks) == 1:
            prompt = f"{text}. Match the design, colours and style of image 1"
        if act == "combine":
            prompt += ". Use " + " and ".join(f"{a['prompt'][:90].rstrip('., ')} from image {i}" for i, a in enumerate(refs, 1))
        scenery = next((a for a in refs if a["kind"] in ("backdrop", "layer")), None)
        if act == "combine" and scenery:
            kind = scenery["kind"]
        want = size or (scenery["size"] if scenery and kind == scenery["kind"] else [320, 180] if kind in ("layer", "backdrop") else SIZES.get(t["size"], usual))
        count = said or (1 if kind == "tileset" else 2 if edit or len(tasks) > 1 or kind != "sprite" else 4)
        if refs and kind == "sprite" and not edit:
            prompt += ". No ground and no shadow under it"
        out.append({"prompt": prompt[:4000], "kind": kind, "size": list(want), "count": count, "refs": [a["file"] for a in refs], "edit": edit, "model": model})
    return out
