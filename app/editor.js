// The Edit workspace: a pixel editor, and "change with words" for a whole image or a selected part.
import { $, $$, el, btn, icon, api, attempt, popover, closePops, toast, pixels, canvas, png, colours, hex, rgb } from "./util.js";
import { S, asset, project, url, refresh, draw, pickImage, importFiles, forget } from "./main.js";
import { D, sizePanel } from "./create.js";

const TOOLS = [["pencil", "Pencil", "b"], ["eraser", "Eraser", "e"], ["fill", "Fill", "g"], ["pick", "Pick a colour", "i"], ["select", "Select and move", "v"]];
const T = { tool: "pencil", size: 1, colour: "f3bca8", mirror: false, all: false, grid: true };
const docs = new Map();  // open images with their undo history, kept until the project is closed
let doc = null, zoom = 8, view, ctx, clip = null;

export const close = () => { docs.clear(); doc = null; $("#edit").replaceChildren(); };
const snap = () => ({ w: doc.w, h: doc.h, data: doc.data.slice() });
const push = () => { doc.undo.push(snap()); if (doc.undo.length > 100) doc.undo.shift(); doc.redo = []; doc.dirty = true; };
const at = (x, y) => (y * doc.w + x) * 4;
const inside = (x, y) => x >= 0 && y >= 0 && x < doc.w && y < doc.h;
const inSel = (x, y) => !doc.sel || x >= doc.sel.x && y >= doc.sel.y && x < doc.sel.x + doc.sel.w && y < doc.sel.y + doc.sel.h;

function step(from, to) {
  if (doc.float) drop();
  if (!doc[from].length) return;
  doc[to].push(snap()); Object.assign(doc, doc[from].pop(), { sel: null }); render(); tidy();
}

// --- showing ---
let asked;
export async function show(a) {
  const box = $("#edit");
  if (!a) { doc = null; asked = null; if (!box.querySelector(".hello")) box.replaceChildren(el("div", { className: "work", style: "padding:40px" }, el("div", { className: "hello" }, el("h2", { textContent: "Choose an image to edit" }), el("p", { className: "muted", textContent: "Click one in the library on the left. Your original is always kept: changes are saved as a new version." })))); return; }
  if (asked === a.file) return;
  asked = a.file;
  if (!docs.has(a.file)) {
    const i = await pixels(url(a.file)).catch(e => toast(e.message, true));
    if (!i) return;
    docs.set(a.file, { a, w: i.width, h: i.height, data: i.data, undo: [], redo: [], sel: null, float: null, dirty: false });
  }
  if (asked !== a.file) return;
  doc = docs.get(a.file);
  build(); fit(); tidy();
}

function build() {
  const [c, x] = canvas(doc.w, doc.h); ctx = x;
  view = el("div", { className: "canvas checker" }, c, el("div", { className: "gridlines" }), el("div", { className: "cell", hidden: true }), el("div", { className: "marquee", hidden: true }));
  const work = el("div", { className: "work" }, view), box = $("#edit");
  box.replaceChildren(el("div", { id: "tools", role: "toolbar", "aria-label": "Drawing tools" }), work, el("div", { className: "status" }));
  view.onpointerdown = down; view.onpointermove = move; view.onpointerup = view.onpointercancel = up;
  view.onpointerleave = () => { $(".cell", view).hidden = true; };
  work.addEventListener("wheel", e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.15 : .87)); } }, { passive: false });
  box.ondragover = e => { e.preventDefault(); box.classList.add("drop"); }; box.ondragleave = () => box.classList.remove("drop");
  box.ondrop = attempt(async e => { e.preventDefault(); e.stopPropagation(); box.classList.remove("drop"); const f = e.dataTransfer.getData("text/pixeltree"); if (f) await place(f); else for (const a of await importFiles(e.dataTransfer.files)) await place(a.file); });
  tools();
}
function tools() {
  $("#tools").replaceChildren(...TOOLS.map(([k, n, key]) => btn(k, `${n} (${key.toUpperCase()})`, () => setTool(k), { only: true, "aria-pressed": T.tool === k })), el("hr"),
    btn("undo", "Undo (⌘Z)", () => step("undo", "redo"), { only: true, id: "undo" }), btn("redo", "Redo (⇧⌘Z)", () => step("redo", "undo"), { only: true, id: "redo" }));
}
const setTool = k => { if (k !== "select" && doc.float) drop(); if (k !== "select" && T.tool === "select" && !doc.sel) doc.sel = null; T.tool = k; tools(); options(); tidy(); };
const fit = () => { const w = $("#edit .work"); setZoom(Math.min((w.clientWidth - 116) / doc.w, (w.clientHeight - 100) / doc.h)); };
function setZoom(z) { zoom = z >= 1 ? Math.max(1, Math.min(48, z > zoom && Math.round(z) === zoom ? zoom + 1 : Math.round(z))) : .5; render(); tidy(); }

function render() {
  if (!view) return;
  const c = ctx.canvas; if (c.width !== doc.w || c.height !== doc.h) { c.width = doc.w; c.height = doc.h; }
  ctx.putImageData(new ImageData(flat(), doc.w, doc.h), 0, 0);
  c.style.width = view.style.width = doc.w * zoom + "px"; c.style.height = view.style.height = doc.h * zoom + "px";
  const g = $(".gridlines", view); g.hidden = !T.grid || zoom < 6; g.style.backgroundSize = `${zoom}px ${zoom}px`;
  const m = $(".marquee", view), s = doc.float || doc.sel; m.hidden = !s;
  if (s) Object.assign(m.style, { left: s.x * zoom + "px", top: s.y * zoom + "px", width: s.w * zoom + "px", height: s.h * zoom + "px" });
}
function flat() {  // the image with any floating piece on top
  if (!doc.float) return doc.data;
  const out = doc.data.slice(), f = doc.float;
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) { const i = (y * f.w + x) * 4; if (f.data[i + 3] && inside(f.x + x, f.y + y)) out.set(f.data.subarray(i, i + 4), at(f.x + x, f.y + y)); }
  return out;
}
function drop() { doc.data = flat(); const f = doc.float; doc.float = null; doc.sel = clampRect(f); }
const clampRect = r => { const x = Math.max(0, r.x), y = Math.max(0, r.y), w = Math.min(doc.w, r.x + r.w) - x, h = Math.min(doc.h, r.y + r.h) - y; return w > 0 && h > 0 ? { x, y, w, h } : null; };
function tidy() {  // refresh buttons and read-outs around the canvas
  if (!doc || !$("#undo")) return;
  $("#undo").disabled = !doc.undo.length; $("#redo").disabled = !doc.redo.length;
  $("#edit .status").replaceChildren(btn("minus", "Zoom out", () => setZoom(zoom > 1 ? zoom - 1 : .5), { only: true }), el("output", { textContent: `${zoom * 100}%` }), btn("plus", "Zoom in", () => setZoom(zoom + 1), { only: true }), el("button", { textContent: "Fit", onclick: fit }),
    btn("grid", "Pixel grid", () => { T.grid = !T.grid; render(); tidy(); }, { only: true, "aria-pressed": T.grid }), el("span", { className: "muted", textContent: `${doc.w} × ${doc.h}` }));
  const s = $("#savever"); if (s) { s.disabled = !doc.dirty; s.textContent = doc.dirty ? "Save as new version" : "No changes yet"; }
  const w = $("#where"); if (w) w.textContent = doc.sel || doc.float ? "Only the selected area will change. Every pixel outside it stays exactly the same." : "Changes the whole image. To change one part, select it first with the Select tool.";
  used();
}

// --- drawing ---
const cell = e => { const r = view.getBoundingClientRect(); return { x: Math.floor((e.clientX - r.left) / zoom), y: Math.floor((e.clientY - r.top) / zoom) }; };
function dot(cx, cy, c) {
  const o = Math.floor((T.size - 1) / 2);
  for (let y = cy - o; y < cy - o + T.size; y++) for (let x = cx - o; x < cx - o + T.size; x++) for (const px of T.mirror ? [x, doc.w - 1 - x] : [x])
    if (inside(px, y) && inSel(px, y)) doc.data.set(c, at(px, y));
}
function line(a, b, c) {
  let { x, y } = a; const dx = Math.abs(b.x - x), dy = -Math.abs(b.y - y), sx = x < b.x ? 1 : -1, sy = y < b.y ? 1 : -1; let err = dx + dy;
  for (;;) { dot(x, y, c); if (x === b.x && y === b.y) return; const e = 2 * err; if (e >= dy) { err += dy; x += sx; } if (e <= dx) { err += dx; y += sy; } }
}
const same = (i, c) => doc.data[i + 3] === c[3] && (!c[3] || doc.data[i] === c[0] && doc.data[i + 1] === c[1] && doc.data[i + 2] === c[2]);
function flood(p, to) {
  const from = [...doc.data.slice(at(p.x, p.y), at(p.x, p.y) + 4)];
  if (from.every((v, i) => v === to[i])) return;
  if (T.all) { for (let y = 0; y < doc.h; y++) for (let x = 0; x < doc.w; x++) if (inSel(x, y) && same(at(x, y), from)) doc.data.set(to, at(x, y)); return; }
  const todo = [p]; while (todo.length) { const { x, y } = todo.pop(); if (!inside(x, y) || !inSel(x, y) || !same(at(x, y), from)) continue; doc.data.set(to, at(x, y)); todo.push({ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 }); }
}
const ink = () => T.tool === "eraser" ? [0, 0, 0, 0] : [...rgb(T.colour), 255];
let drag = null;
function down(e) {
  if (e.button) return;
  view.setPointerCapture(e.pointerId); const p = cell(e), tool = e.altKey && T.tool !== "select" ? "pick" : T.tool;
  if (tool === "pick") { drag = { tool }; take(p); return; }
  if (!inside(p.x, p.y) && tool !== "select") return;
  if (tool === "fill") { push(); flood(p, ink()); render(); tidy(); return; }
  if (tool === "select") {
    const s = doc.float || doc.sel;
    if (s && p.x >= s.x && p.y >= s.y && p.x < s.x + s.w && p.y < s.y + s.h) { drag = { tool: "carry", dx: p.x - s.x, dy: p.y - s.y, moved: false }; return; }
    if (doc.float) drop();
    drag = { tool, from: p }; doc.sel = null; render(); return;
  }
  push(); drag = { tool, last: p }; dot(p.x, p.y, ink()); render();
}
function move(e) {
  const p = cell(e), c = $(".cell", view), o = Math.floor((T.size - 1) / 2), big = ["pencil", "eraser"].includes(T.tool) ? T.size : 1;
  c.hidden = !inside(p.x, p.y) || T.tool === "select" || zoom < 3;
  Object.assign(c.style, { left: (p.x - (big > 1 ? o : 0)) * zoom + "px", top: (p.y - (big > 1 ? o : 0)) * zoom + "px", width: big * zoom + "px", height: big * zoom + "px" });
  if (!drag) return;
  if (drag.tool === "pick") return take(p);
  if (drag.tool === "select") { const a = drag.from, x = Math.min(a.x, p.x), y = Math.min(a.y, p.y); doc.sel = clampRect({ x, y, w: Math.abs(a.x - p.x) + 1, h: Math.abs(a.y - p.y) + 1 }); }
  else if (drag.tool === "carry") { if (!doc.float) lift(); doc.float.x = p.x - drag.dx; doc.float.y = p.y - drag.dy; }
  else { line(drag.last, p, ink()); drag.last = p; }
  render();
}
function up() { drag = null; tidy(); }
function take(p) { if (!inside(p.x, p.y)) return; const i = at(p.x, p.y), d = flat(); if (d[i + 3]) setColour(hex(d[i], d[i + 1], d[i + 2])); }
function cut(r) { const d = new Uint8ClampedArray(r.w * r.h * 4); for (let y = 0; y < r.h; y++) d.set(doc.data.subarray(at(r.x, r.y + y), at(r.x, r.y + y) + r.w * 4), y * r.w * 4); return { ...r, data: d }; }
function wipe(r) { for (let y = r.y; y < r.y + r.h; y++) doc.data.fill(0, at(r.x, y), at(r.x, y) + r.w * 4); }
function lift() { push(); doc.float = cut(doc.sel); wipe(doc.sel); doc.sel = null; }
function float(piece) { if (doc.float) drop(); push(); doc.sel = null; doc.float = { ...piece, x: Math.round((doc.w - piece.w) / 2), y: Math.round((doc.h - piece.h) / 2) }; T.tool = "select"; tools(); options(); render(); tidy(); }
export async function place(file) { const i = await pixels(url(file)); float({ w: i.width, h: i.height, data: i.data }); toast("Drag it into place, then click outside it to set it down"); }

// Changes to the whole image: each gives back a new width, height and pixels.
function change(fn) { if (doc.float) drop(); push(); const { w, h, get } = fn(doc), out = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = get(x, y); if (p && inside(...p)) out.set(doc.data.subarray(at(...p), at(...p) + 4), (y * w + x) * 4); } const resized = w !== doc.w || h !== doc.h; Object.assign(doc, { w, h, data: out, sel: null }); render(); resized ? fit() : tidy(); }
const bounds = () => { let a = doc.w, b = doc.h, c = -1, d = -1; for (let y = 0; y < doc.h; y++) for (let x = 0; x < doc.w; x++) if (doc.data[at(x, y) + 3]) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); } return c < 0 ? null : { x: a, y: b, w: c - a + 1, h: d - b + 1 }; };
const DO = {
  fliph: () => change(d => ({ w: d.w, h: d.h, get: (x, y) => [d.w - 1 - x, y] })),
  flipv: () => change(d => ({ w: d.w, h: d.h, get: (x, y) => [x, d.h - 1 - y] })),
  turn: () => change(d => ({ w: d.h, h: d.w, get: (x, y) => [y, d.h - 1 - x] })),
  trim: () => { if (doc.float) drop(); const b = bounds(); if (b) change(() => ({ w: b.w, h: b.h, get: (x, y) => [x + b.x, y + b.y] })); },
  loop: () => { if (doc.w * 2 > 1024) return toast("It is already too wide to double.", true); change(d => ({ w: d.w * 2, h: d.h, get: (x, y) => [x < d.w ? x : 2 * d.w - 1 - x, y] })); toast("Doubled with a mirrored copy, so it repeats without a seam"); },
  outline: () => { if (doc.float) drop(); push(); const src = doc.data.slice(), c = [...rgb(T.colour), 255]; for (let y = 0; y < doc.h; y++) for (let x = 0; x < doc.w; x++) if (!src[at(x, y) + 3] && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => inside(x + a, y + b) && src[at(x + a, y + b) + 3])) doc.data.set(c, at(x, y)); render(); tidy(); },
  resize: a => sizePanel(a, [doc.w, doc.h], ([w, h]) => change(d => { const ox = Math.floor((w - d.w) / 2), oy = h - d.h; return { w, h, get: (x, y) => [x - ox, y - oy] }; }), 1024 * 1024),
};

// --- side panel ---
const setColour = c => { T.colour = c; if (T.tool === "eraser" || T.tool === "pick") { T.tool = "pencil"; tools(); options(); } const i = $("#ink"); if (i) { i.value = "#" + c; $("#inkhex").value = c; } used(); };
let last = "";
function used() {
  const box = $("#used"); if (!box || !doc) return;
  const c = colours(doc.data, 96), k = c.join() + T.colour; if (k === last && box.childElementCount) return; last = k;
  const sw = list => list.map(c => el("button", { title: "#" + c, "aria-label": "Colour " + c, "aria-pressed": c === T.colour, style: `background:#${c}`, onclick: () => setColour(c) }));
  box.replaceChildren(...sw(c)); const p = $("#locked"); if (p) p.replaceChildren(...sw(project().palette));
}
function options() {
  const o = $("#topts"); if (!o) return;
  const brush = ["pencil", "eraser"].includes(T.tool);
  o.replaceChildren(...brush ? [el("div", { className: "row" }, el("span", { textContent: "Brush" }), el("div", { className: "seg grow" }, [1, 2, 3, 4, 6].map(n => el("button", { textContent: n, "aria-pressed": n === T.size, onclick: () => { T.size = n; options(); } })))), btn("mirror", "Draw both sides at once", () => { T.mirror = !T.mirror; options(); }, { "aria-pressed": T.mirror })]
    : T.tool === "fill" ? [btn("fill", "Change this colour everywhere", () => { T.all = !T.all; options(); }, { "aria-pressed": T.all })]
      : T.tool === "select" ? [el("p", { className: "muted", textContent: "Drag to select, then drag inside to move it. Delete clears it, ⌘C and ⌘V copy it, even into another image." })] : [el("p", { className: "muted", textContent: "Click a pixel to use its colour. With any brush, hold Option to do the same." })]);
}
export function panel() {
  const act = (ic, label, k, title) => btn(ic, label, e => DO[k](e.currentTarget), { title });
  setTimeout(() => { options(); last = ""; tidy(); });
  const ready = S.models.some(m => m.refs && m.ready);
  const words = el("textarea", { id: "change", rows: 3, placeholder: "Make the cloak red. Add a lantern in the left hand.", "aria-label": "Describe the change", onkeydown: e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); rewrite(); } } });
  return [el("div", { className: "scroll" },
    el("div", { className: "field" }, el("h3", { textContent: "Colour" }), el("div", { className: "row" }, el("input", { type: "color", id: "ink", value: "#" + T.colour, "aria-label": "Colour", oninput: e => setColour(e.target.value.slice(1)) }), el("input", { id: "inkhex", value: T.colour, maxLength: 7, "aria-label": "Colour code", onchange: e => { const m = e.target.value.match(/[0-9a-f]{6}/i); m ? setColour(m[0].toLowerCase()) : e.target.value = T.colour; } })),
      project().palette.length > 0 && el("p", { textContent: "Project colours" }), project().palette.length > 0 && el("div", { className: "sw", id: "locked" }), el("p", { textContent: "In this image" }), el("div", { className: "sw", id: "used" })),
    el("div", { className: "field", id: "topts" }),
    el("div", { className: "field" }, el("h3", { textContent: "Change with words" }), el("p", { id: "where" }), words, el("button", { textContent: "Make 2 versions", onclick: rewrite, disabled: !ready }), !ready && el("p", { textContent: "This needs FLUX.2 klein, which is still downloading." })),
    el("div", { className: "field" }, el("h3", { textContent: "Whole image" }), el("div", { className: "acts" }, act("fliph", "Flip across", "fliph"), act("flipv", "Flip down", "flipv"), act("turn", "Turn", "turn"), act("outline", "Outline", "outline", "Adds a 1 pixel outline in the current colour"), act("trim", "Trim", "trim", "Cuts away the empty edges"), act("resize", "Canvas size", "resize", "Changes the canvas without stretching the art"), act("mirror", "Make it loop", "loop", "Doubles the width with a mirrored copy, so a background repeats without a seam"),
      btn("image", "Place image", e => pickImage(e.currentTarget, attempt(place)), { title: "Paste another image on top" })))),
  el("div", { className: "foot" }, el("button", { className: "main", id: "savever", onclick: attempt(async () => { const a = await save(); toast("Saved as a new version. The one before it is still there"); return a; }) }))];
}

async function save() {
  if (doc.float) drop();
  if (doc.w > 2048 || doc.h > 2048) throw Error("This canvas is too large to save.");
  const [c, x] = canvas(doc.w, doc.h); x.putImageData(new ImageData(doc.data, doc.w, doc.h), 0, 0);
  const a = await api(`projects/${S.pid}/add`, { png: png(c), made: "edit", kind: doc.a.kind, name: doc.a.prompt, parent: doc.a.file });
  docs.delete(doc.a.file); docs.set(a.file, { ...doc, a, dirty: false });
  Object.assign(S, { file: a.file }); await refresh();
  return a;
}
const rewrite = attempt(async () => {
  const prompt = $("#change").value.trim(); if (!prompt) { $("#change").focus(); throw Error("Describe the change first."); }
  const s = doc.float ? clampRect(doc.float) : doc.sel;
  const file = doc.dirty || doc.float ? (await save()).file : doc.a.file;
  await api("generate", { project: S.pid, prompt, edit: true, refs: [file], count: 2, ...(s && { region: [s.x, s.y, s.w, s.h] }) });
  Object.assign(S, { mode: "create" }); D.home = false; await refresh();
});

export function key(e) {
  if (!doc) return;
  const k = e.key.toLowerCase(), cmd = e.metaKey || e.ctrlKey;
  if (cmd && k === "z") step(...e.shiftKey ? ["redo", "undo"] : ["undo", "redo"]);
  else if (cmd && k === "s") { if (doc.dirty) $("#savever").click(); }
  else if (cmd && (k === "c" || k === "x") && (doc.float || doc.sel)) { clip = doc.float ? { ...doc.float, data: doc.float.data.slice() } : cut(doc.sel); if (k === "x") { push(); doc.float ? doc.float = null : wipe(doc.sel); render(); tidy(); } toast("Copied"); }
  else if (cmd && k === "v" && clip) float({ ...clip, data: clip.data.slice() });
  else if (cmd && k === "a") { if (doc.float) drop(); doc.sel = { x: 0, y: 0, w: doc.w, h: doc.h }; setTool("select"); render(); }
  else if (cmd) return;
  else if (k === "backspace" || k === "delete") { if (!doc.float && !doc.sel) return; if (doc.float) doc.float = null; else { push(); wipe(doc.sel); } render(); tidy(); }
  else if (k === "escape" || k === "enter") { if (doc.float) drop(); doc.sel = null; render(); tidy(); }
  else if (k.startsWith("arrow") && (doc.float || doc.sel)) { if (!doc.float) lift(); doc.float.x += (k === "arrowright") - (k === "arrowleft"); doc.float.y += (k === "arrowdown") - (k === "arrowup"); render(); }
  else if (k === "[" || k === "]") { const s = [1, 2, 3, 4, 6]; T.size = s[Math.max(0, Math.min(4, s.indexOf(T.size) + (k === "]" ? 1 : -1)))]; options(); }
  else if (k === "=" || k === "+") setZoom(zoom + 1); else if (k === "-") setZoom(zoom > 1 ? zoom - 1 : .5);
  else { const t = TOOLS.find(t => t[2] === k); if (!t) return; setTool(t[0]); }
  e.preventDefault();
}
