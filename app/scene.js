// The Scene workspace: stack images, move them, watch the parallax, and merge them into one picture.
import { $, el, btn, icon, api, attempt, toast, canvas, loadImage, png } from "./util.js";
import { S, asset, url, refresh, draw, pickImage, importFiles, addPicture, forget } from "./main.js";
import { D, MAX_ART, sizePanel } from "./create.js";

let N = blank(), sel = -1, playing = 0, zoom = 3, ctx, view;
const pics = new Map();
function blank() { return { size: [320, 180], layers: [] }; }
const store = () => "scene:" + S.pid;
export function load() { try { N = JSON.parse(localStorage[store()]) || blank(); } catch { N = blank(); } sel = -1; forget("side"); }
export function open(s) { N = structuredClone(s); sel = -1; keep(); forget("side"); }
const keep = () => { localStorage[store()] = JSON.stringify(N); paint(); };
const again = () => { keep(); layers(); };

async function pic(file) { if (!pics.has(file)) pics.set(file, await loadImage(url(file))); return pics.get(file); }

export const add = attempt(async (a, spot) => {
  if (!a) return;
  const i = await pic(a.file), [W, H] = N.size, w = i.naturalWidth, h = i.naturalHeight;
  if (a.kind === "backdrop" && !N.layers.length && w >= 64) N.size = [Math.min(w, 1024), Math.min(h, 1024)];
  const back = a.kind === "backdrop", lay = a.kind === "layer", behind = N.layers.filter(l => l.loop !== "off").length;
  const L = { file: a.file, name: a.prompt.slice(0, 60), scale: 1, flip: false, hidden: false, loop: back || lay ? "mirror" : "off", speed: back ? 10 : lay ? Math.min(90, 25 + behind * 25) : 0,
    x: spot ? Math.round(spot.x - w / 2) : back || lay ? 0 : Math.round((N.size[0] - w) / 2), y: spot ? Math.round(spot.y - h / 2) : back ? 0 : N.size[1] - h };
  back ? N.layers.unshift(L) : N.layers.push(L); sel = N.layers.indexOf(L); again(); if (view) fit();
});

function paintTo(x, t = 0) {
  const [W, H] = N.size; x.clearRect(0, 0, W, H); x.imageSmoothingEnabled = false;
  for (const L of N.layers) {
    const i = pics.get(L.file); if (!i || L.hidden) continue;
    const w = i.naturalWidth * L.scale, h = i.naturalHeight * L.scale, x0 = Math.round(L.x - t * L.speed / 100);
    const one = (px, flip) => { x.save(); x.translate(px + (flip ? w : 0), L.y); if (flip) x.scale(-1, 1); x.drawImage(i, 0, 0, w, h); x.restore(); };
    if (L.loop === "off") { one(x0, L.flip); continue; }
    const first = Math.floor(-x0 / w); for (let n = first; x0 + n * w < W; n++) one(x0 + n * w, L.flip !== (L.loop === "mirror" && Math.abs(n) % 2 === 1));
  }
}
let start = 0;
function paint(now) {
  if (!ctx) return;
  if (ctx.canvas.width !== N.size[0] || ctx.canvas.height !== N.size[1]) { ctx.canvas.width = N.size[0]; ctx.canvas.height = N.size[1]; }
  paintTo(ctx, playing ? ((now || performance.now()) - start) / 1000 * 70 : 0);
  ctx.canvas.style.width = view.style.width = N.size[0] * zoom + "px"; ctx.canvas.style.height = view.style.height = N.size[1] * zoom + "px";
  const m = $(".marquee", view), L = N.layers[sel], i = L && pics.get(L.file); m.hidden = !i || playing || L.hidden;
  if (i) Object.assign(m.style, { left: L.x * zoom + "px", top: L.y * zoom + "px", width: i.naturalWidth * L.scale * zoom + "px", height: i.naturalHeight * L.scale * zoom + "px" });
}
function tick(now) { if (!playing) return; paint(now); playing = requestAnimationFrame(tick); }
function play() { if (playing) { cancelAnimationFrame(playing); playing = 0; } else { start = performance.now(); playing = requestAnimationFrame(tick); } paint(); status(); }
const fit = () => { const w = $("#scene .work"); if (!w) return; const z = Math.min((w.clientWidth - 80) / N.size[0], (w.clientHeight - 100) / N.size[1]); zoom = z >= 1 ? Math.floor(z) : .5; paint(); status(); };

let built;
export function show() {
  const box = $("#scene");
  if (built === S.pid) return;
  built = S.pid; if (playing) play();
  const [c, x] = canvas(...N.size); ctx = x; view = el("div", { className: "canvas checker" }, c, el("div", { className: "marquee", hidden: true }));
  view.style.overflow = "hidden";
  box.replaceChildren(el("div", { className: "work", style: "padding:40px 40px 60px" }, view), el("div", { className: "status" }));
  let d = null; const cell = e => { const r = view.getBoundingClientRect(); return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom }; };
  view.onpointerdown = e => { if (playing) play(); view.setPointerCapture(e.pointerId); const p = cell(e); sel = hit(p); layers(); paint(); if (sel >= 0) d = { p, x: N.layers[sel].x, y: N.layers[sel].y }; };
  view.onpointermove = e => { if (!d) return; const p = cell(e), L = N.layers[sel]; L.x = Math.round(d.x + p.x - d.p.x); L.y = Math.round(d.y + p.y - d.p.y); paint(); };
  view.onpointerup = view.onpointercancel = () => { if (d) keep(); d = null; };
  box.ondragover = e => { e.preventDefault(); box.classList.add("drop"); }; box.ondragleave = () => box.classList.remove("drop");
  box.ondrop = attempt(async e => { e.preventDefault(); e.stopPropagation(); box.classList.remove("drop"); const p = cell(e), f = e.dataTransfer.getData("text/pixeltree"); for (const a of f ? [asset(f)] : await importFiles(e.dataTransfer.files)) await add(a, a.kind === "sprite" ? p : null); });
  Promise.all(N.layers.map(l => pic(l.file).catch(() => { l.gone = true; }))).then(() => { N.layers = N.layers.filter(l => !l.gone); layers(); fit(); });
}
function hit(p) {  // the topmost layer with a solid pixel under the pointer
  const [, x] = canvas(1, 1);
  for (let n = N.layers.length - 1; n >= 0; n--) { const L = N.layers[n], i = pics.get(L.file); if (L.hidden || !i) continue; const w = i.naturalWidth, u = Math.floor((p.x - L.x) / L.scale), v = Math.floor((p.y - L.y) / L.scale); if (u < 0 || v < 0 || u >= w || v >= i.naturalHeight) continue; x.clearRect(0, 0, 1, 1); x.drawImage(i, L.flip ? w - 1 - u : u, v, 1, 1, 0, 0, 1, 1); if (x.getImageData(0, 0, 1, 1).data[3]) return n; }
  return -1;
}
function status() {
  const s = $("#scene .status"); if (!s) return;
  s.replaceChildren(btn(playing ? "pause" : "play", playing ? "Stop" : "Preview parallax", play, { disabled: !N.layers.length }), btn("minus", "Zoom out", () => { zoom = zoom > 1 ? zoom - 1 : .5; paint(); status(); }, { only: true }), el("output", { textContent: zoom * 100 + "%" }), btn("plus", "Zoom in", () => { zoom = zoom < 1 ? 1 : Math.min(12, zoom + 1); paint(); status(); }, { only: true }), el("button", { textContent: "Fit", onclick: fit }));
}

export function panel() { setTimeout(() => { layers(); fit(); }); return [el("div", { className: "scroll", id: "spanel" }), el("div", { className: "foot", id: "sfoot" })]; }
function layers() {
  const box = $("#spanel"); if (!box) return;
  const L = N.layers[sel], swap = (a, b) => { [N.layers[a], N.layers[b]] = [N.layers[b], N.layers[a]]; sel = b; again(); };
  const seg = (list, now, set) => el("div", { className: "seg" }, list.map(([v, n]) => el("button", { textContent: n, "aria-pressed": v === now, onclick: () => { set(v); again(); } })));
  const size = el("button", { textContent: N.size.join(" × "), onclick: () => sizePanel(size, N.size, s => { N.size = s; again(); fit(); }, 1024 * 1024) });
  box.replaceChildren(
    el("div", { className: "row" }, el("h3", { className: "grow", textContent: "Scene size" }), size),
    el("div", { className: "field" }, el("div", { className: "row" }, el("h3", { className: "grow", textContent: "Layers" }), btn("plus", "Add", e => pickImage(e.currentTarget, f => add(asset(f))))),
      N.layers.length ? el("div", { className: "layers" }, N.layers.map((l, n) => el("div", { className: "lay", "aria-current": n === sel }, el("button", { title: l.name, onclick: () => { sel = n; layers(); paint(); } }, el("img", { src: url(l.file), alt: "" }), el("span", { textContent: l.name })),
        n < N.layers.length - 1 && btn("up", "Bring forward", () => swap(n, n + 1), { only: true }), n > 0 && btn("down", "Send back", () => swap(n, n - 1), { only: true }), btn(l.hidden ? "eyeoff" : "eye", l.hidden ? "Show" : "Hide", () => { l.hidden = !l.hidden; again(); }, { only: true }))).reverse())
        : el("p", { textContent: "Click images in the library to stack them here. Start with a backdrop, then add background layers from far to near, then your sprites." })),
    ...L ? [el("div", { className: "field" }, el("h3", { textContent: "Selected layer" }), el("p", { textContent: "Size" }), seg([[1, "1×"], [2, "2×"], [3, "3×"], [4, "4×"]], L.scale, v => { L.scale = v; }),
      el("p", { textContent: "Repeat sideways" }), seg([["off", "Off"], ["mirror", "No seam"], ["plain", "Plain"]], L.loop, v => { L.loop = v; }),
      el("p", { id: "spd", textContent: `Scroll speed: ${L.speed}%` }), el("input", { type: "range", min: 0, max: 150, step: 5, value: L.speed, "aria-label": "Scroll speed", oninput: e => { L.speed = +e.target.value; $("#spd").textContent = `Scroll speed: ${L.speed}%`; keep(); } }),
      el("div", { className: "acts" }, btn("fliph", "Flip", () => { L.flip = !L.flip; again(); }), btn("x", "Remove", () => { N.layers.splice(sel, 1); sel = -1; again(); })))] : []);
  const ready = S.models.some(m => m.refs && m.ready), tooBig = N.size[0] * N.size[1] > MAX_ART;
  $("#sfoot").replaceChildren(el("button", { className: "main", textContent: "Merge into one image", disabled: !N.layers.length, onclick: merge }),
    btn("wand", "Merge and blend with AI", blend, { disabled: !N.layers.length || !ready || tooBig, title: !ready ? "Needs FLUX.2 klein, which is still downloading" : tooBig ? "Make the scene smaller first: 320 × 180 works well" : "Redraws the merged picture so everything shares one style and light" }));
  status();
}

async function mergeNow() {
  const [c, x] = canvas(...N.size); paintTo(x);
  const names = N.layers.filter(l => !l.hidden).map(l => l.name.split(/[,.]/)[0]);
  return addPicture(c, { made: "scene", name: "Scene: " + names.slice(0, 4).join(", "), scene: N });
}
const merge = attempt(async () => { const a = await mergeNow(); Object.assign(S, { mode: "create", file: a.file, tab: "image" }); D.home = false; await refresh(); toast("Merged. Open it again any time to move the layers"); });
const blend = attempt(async () => {
  const a = await mergeNow();
  await api("generate", { project: S.pid, edit: true, refs: [a.file], count: 2, prompt: "Redraw this as one finished pixel art picture: the same objects in the same places, with matching light, colours and outlines, and soft contact shadows where things touch the ground" });
  Object.assign(S, { mode: "create" }); D.home = false; await refresh();
});

export function key(e) {
  const L = N.layers[sel], k = e.key;
  if (k === " ") play();
  else if (L && k.startsWith("Arrow")) { L.x += (k === "ArrowRight") - (k === "ArrowLeft"); L.y += (k === "ArrowDown") - (k === "ArrowUp"); keep(); }
  else if (L && (k === "Backspace" || k === "Delete")) { N.layers.splice(sel, 1); sel = -1; again(); }
  else return;
  e.preventDefault();
}
