// Shared state, the library, the side panel and the loop that keeps them current.
import { $, $$, el, btn, icon, api, attempt, popover, closePops, menu, toast, pixels, canvas, png, loadImage, colours, lum } from "./util.js";
import { D, initCreate, drawComposer, drawFeed, say, useAsReference, sizePanel } from "./create.js";
import * as editor from "./editor.js";
import * as scene from "./scene.js";

export const S = { projects: [], jobs: [], models: [], art: [], pid: localStorage.project, mode: "create", file: null, tab: "style", panel: false, on: new Set(), show: "all", find: "" };
const seen = {};
export const changed = (key, value) => { const v = JSON.stringify(value); if (seen[key] === v) return false; seen[key] = v; return true; };
export const forget = key => delete seen[key];
export const project = () => S.projects.find(p => p.id === S.pid);
export const url = file => `/art/${S.pid}/${file}`;
export const asset = file => S.art.find(a => a.file === file);
export const isActive = j => ["waiting", "loading", "drawing"].includes(j.status);
let dirty = false;  // the art style form has unsaved changes

export function openProject(id) { S.pid = localStorage.project = id; Object.assign(S, { mode: "create", file: null, panel: false, on: new Set(), art: [] }); dirty = false; D.refs = []; D.size = null; D.home = false; forget("style"); editor.close(); scene.load(); }

function batches() {
  const all = new Map();
  for (const a of S.art) { if (a.hidden) continue; const b = all.get(a.job) || { id: a.job, prompt: a.prompt, kind: a.kind, size: a.size, model: a.model, created: a.created, status: "done", refs: a.refs, turn: a.turn, images: [] }; b.images.push(a); all.set(a.job, b); }
  for (const j of S.jobs) if (j.project === S.pid) all.set(j.id, { ...j, images: all.get(j.id)?.images || j.images });
  for (const b of all.values()) b.images.sort((x, y) => x.seed - y.seed);
  return [...all.values()].filter(b => b.images.length || b.status !== "done").sort((x, y) => x.created - y.created);
}
// One message can start several drawings. Work from Claude, or from before there were messages, shows its prompt instead.
export function turns() {
  const all = new Map(), drawn = b => !["edit", "scene", "import"].includes(b.model);
  for (const b of batches()) { const k = b.turn?.id || b.id; all.has(k) ? all.get(k).batches.push(b) : all.set(k, { id: k, text: b.turn?.text || (drawn(b) ? b.prompt : ""), reply: b.turn?.reply, refs: b.refs, created: b.created, batches: [b] }); }
  return [...all.values()].slice(-60);  // shortcut: older messages stay in the library, add paging if 60 is too few
}

let lost = 0;
export async function refresh() {
  try {
    Object.assign(S, await api("state"));
    if (!project()) S.pid = S.projects[0]?.id;
    S.art = S.pid ? await api(`projects/${S.pid}/assets`) : [];
    lost = 0;
  } catch (e) { if (++lost === 3) toast(e.message, true); return; }
  draw();
}
async function loop() { await refresh(); setTimeout(loop, S.jobs.some(isActive) ? 500 : 2500); }

export function draw() {
  const p = project();
  document.body.dataset.mode = S.mode; document.body.classList.toggle("panel", S.panel || S.mode !== "create");
  if (changed("tabs", [S.projects.map(p => [p.id, p.name]), S.pid, S.art[0]?.file, S.art.length])) drawTabs();
  $$("#modes button").forEach(x => x.setAttribute("aria-current", x.dataset.mode === S.mode));
  for (const m of ["create", "edit", "scene"]) $("#" + m).hidden = S.mode !== m;
  const job = S.jobs.find(j => isActive(j) && j.status !== "waiting") || S.jobs.find(isActive), queue = S.jobs.filter(isActive).length - 1;
  if (changed("busy", [job?.status, job?.images.length, queue])) $("#busy").replaceChildren(...job ? [el("div", { className: "spin" }), ({ waiting: "Waiting", loading: "Getting the model ready", drawing: `Drawing ${Math.min(job.images.length + 1, job.seeds.length)} of ${job.seeds.length}` })[job.status] + (queue > 0 ? `, ${queue} more waiting` : "")] : []);
  drawLibrary(); drawComposer();
  if (S.mode === "create") drawFeed();
  if (S.mode === "edit") editor.show(asset(S.file));
  if (S.mode === "scene") scene.show();
  drawSide(p);
}

const safe = fn => () => { if (dirty) return toast("Save the art style first, or your changes to it will be lost.", true); fn(); };
function drawTabs() {
  $("#tabs").replaceChildren(...S.projects.map(p => el("button", { "aria-current": p.id === S.pid, onclick: safe(() => { if (p.id !== S.pid) openProject(p.id); S.mode = "create"; D.home = false; refresh(); }) }, el("i", {}, p.id === S.pid && S.art[0] ? el("img", { src: url(S.art[0].file), alt: "" }) : icon("folder")), el("span", { textContent: p.name || p.id }))));
}
function newProject(e) {
  const name = el("input", { id: "pname", placeholder: "Name of your game", required: true, maxLength: 60, "aria-label": "Name of your game" });
  popover(e.currentTarget, el("form", { className: "row", onsubmit: attempt(async e => { e.preventDefault(); const p = await api("projects", { name: name.value }); closePops(); openProject(p.id); D.home = true; await refresh(); $("#prompt").focus(); }) }, name, el("button", { className: "main", textContent: "Create" })));
}

// --- library ---
const mark = () => { const s = icon("star"); s.setAttribute("class", "s"); return s; };
const SHOW = { all: ["All", a => !a.hidden], star: ["Starred", a => a.star && !a.hidden], sprite: ["Sprites", a => a.kind === "sprite" && !a.hidden], back: ["Backgrounds", a => a.kind !== "sprite" && !a.hidden], hidden: ["Hidden", a => a.hidden] };
export function thumb(a, onclick, props = {}) {
  return el("button", { className: "thumb" + (a.size[0] >= a.size[1] * 1.6 ? " wide" : ""), title: a.prompt, "aria-label": a.prompt.slice(0, 80), draggable: true, "data-key": a.file, onclick, ondragstart: e => e.dataTransfer.setData("text/pixeltree", a.file), ...props },
    el("img", { src: url(a.file), alt: "", loading: "lazy" }), a.star && mark());
}
function drawLibrary() {
  const words = S.find.toLowerCase().split(/\s+/).filter(Boolean), list = S.art.filter(SHOW[S.show][1]).filter(a => words.every(w => a.prompt.toLowerCase().includes(w)));
  for (const f of S.on) if (!asset(f)) S.on.delete(f);
  if (!changed("library", [S.art.some(a => a.hidden), list.map(a => [a.file, a.star]), S.show, S.file, [...S.on], S.pid])) return;
  const key = document.activeElement?.closest?.("#grid") && document.activeElement.dataset.key;
  $("#filters").replaceChildren(...Object.entries(SHOW).filter(([k]) => k !== "hidden" || k === S.show || S.art.some(a => a.hidden)).map(([k, [n]]) => el("button", { textContent: n, "aria-pressed": k === S.show, onclick: () => { S.show = k; draw(); } })));
  $("#grid").classList.toggle("picking", S.on.size > 0);
  $("#grid").replaceChildren(...list.map(a => {
    const t = thumb(a, e => { if (e.metaKey || e.shiftKey || e.target.closest(".c") || S.on.size) tick(a.file); else if (S.mode === "create") useAsReference([a.file]); else select(a); }, { "aria-current": a.file === S.file, ondblclick: () => { if (!S.on.size) { select(a); S.mode = "edit"; draw(); } } });
    t.classList.toggle("on", S.on.has(a.file)); t.append(el("span", { className: "c", title: "Select several" }, icon("check"))); return t;
  }));
  if (!list.length) $("#grid").append(el("p", { textContent: S.find ? "Nothing matches that search." : { star: "Star the images you like and they collect here.", hidden: "Images you hide move here. Nothing is ever deleted." }[S.show] || "Everything you or Claude make shows up here. You can also drop pictures in from your Mac." }));
  if (key) $(`#grid [data-key="${key}"]`)?.focus({ preventScroll: true });
  const n = S.on.size, files = [...S.on], done = () => { S.on.clear(); draw(); };
  $("#picked").hidden = !n;
  $("#picked").replaceChildren(el("p", {}, el("b", { textContent: `${n} selected` }), btn("x", "Clear selection", done, { only: true })),
    btn("wand", n > 1 ? "Combine" : "Use", () => { done(); useAsReference(files); }, { className: "main", disabled: n > 3, title: n > 3 ? "Choose up to 3 images to combine" : "Make something new from these" }),
    btn("layers", "Add to scene", () => { done(); S.mode = "scene"; files.forEach(f => scene.add(asset(f))); draw(); }),
    btn("star", "Star", () => flagAll(files, { star: true })), btn("hide", S.show === "hidden" ? "Unhide" : "Hide", () => flagAll(files, { hidden: S.show !== "hidden" })));
}
const tick = f => { S.on.has(f) ? S.on.delete(f) : S.on.add(f); draw(); };
const flagAll = attempt(async (files, what) => { for (const file of files) await api(`projects/${S.pid}/flag`, { file, ...what }); S.on.clear(); await refresh(); });
export function select(a) {
  Object.assign(S, { file: a.file, tab: "image" });
  if (S.mode === "scene") scene.add(a);
  draw();
}

export function pickImage(anchor, done) {
  const g = el("div", { className: "g" }), q = el("input", { type: "search", placeholder: "Search your art", "aria-label": "Search your art" });
  const fill = () => g.replaceChildren(...S.art.filter(a => !a.hidden && a.prompt.toLowerCase().includes(q.value.toLowerCase())).slice(0, 80).map(a => thumb(a, () => { closePops(); done(a.file); })));
  q.oninput = fill; fill();
  popover(anchor, [el("div", { className: "row" }, el("div", { className: "grow" }, q), btn("import", "From your Mac", () => { closePops(); chooseFiles(list => list[0] && done(list[0].file)); })), g], "pick");
}

// --- pictures from the Mac ---
let afterChoose;
function chooseFiles(then) { afterChoose = then; $("#files").value = ""; $("#files").click(); }
export async function importFiles(files) {
  const out = [];
  for (const f of files) {
    if (!f.type.startsWith("image/")) throw Error(`${f.name} is not a picture.`);
    const src = URL.createObjectURL(f);
    try {
      const i = await loadImage(src), k = Math.min(1, 2048 / Math.max(i.naturalWidth, i.naturalHeight)), [c, x] = canvas(Math.round(i.naturalWidth * k), Math.round(i.naturalHeight * k));
      x.imageSmoothingEnabled = k < 1; x.drawImage(i, 0, 0, c.width, c.height);
      out.push(await addPicture(c, { made: "import", name: f.name.replace(/\.\w+$/, "") }));
    } finally { URL.revokeObjectURL(src); }
  }
  await refresh();
  return out;
}
export function addPicture(c, more) {
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let clear = false;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) { clear = true; break; }
  return api(`projects/${S.pid}/add`, { png: png(c), kind: clear ? "sprite" : "backdrop", ...more });
}
const bringIn = attempt(async files => { const a = await importFiles(files); if (a.length) { if (S.mode === "create") useAsReference(a.map(x => x.file)); else select(a.at(-1)); toast(a.length > 1 ? `${a.length} pictures added` : "Picture added to your library"); } });

// --- side panel ---
function drawSide(p) {
  const side = $("#side");
  if (!p) { if (changed("side", 0)) side.replaceChildren(); return; }
  if (S.mode === "edit" && asset(S.file)) { if (changed("side", "edit" + S.file)) side.replaceChildren(...editor.panel()); return; }
  if (S.mode === "scene") { if (changed("side", "scene")) side.replaceChildren(...scene.panel()); return; }
  const a = asset(S.file), tab = S.tab === "image" && a ? "image" : "style";
  if (tab === "style" && !dirty && changed("style", p)) forget("side");
  if (!changed("side", tab === "image" ? ["image", a, S.art.length] : "style")) return;
  const key = document.activeElement?.dataset?.key;
  const tabs = el("div", { className: "tabs" }, el("button", { textContent: "Image", disabled: !a, title: a ? "" : "Click an image first", "aria-pressed": tab === "image", onclick: () => { S.tab = "image"; draw(); } }), el("button", { textContent: "Art style", "aria-pressed": tab === "style", onclick: () => { S.tab = "style"; draw(); } }));
  tabs.append(btn("x", "Close", safe(() => { S.panel = false; draw(); }), { only: true }));
  side.replaceChildren(tabs, ...tab === "image" ? imagePanel(a) : stylePanel(p));
  if (key) $(`#side [data-key="${key}"]`)?.focus();
}

function imagePanel(a) {
  const [w, h] = a.size, k = Math.max(w > 256 ? 240 / w : .5, Math.floor(Math.min(190 / w, 190 / h)));
  const sw = el("div", { className: "sw" }), lock = btn("palette", "Use as the project's colours", () => { S.tab = "style"; draw(); $("#palette").value = [...sw.children].map(i => i.title).join(" "); edited(); $("#save").focus(); toast("Press Save to lock every new image to these colours"); });
  pixels(url(a.file)).then(i => { const c = colours(i.data, 65); if (c.length > 64) { sw.replaceChildren(el("span", { className: "muted", textContent: "More than 64 colours" })); lock.disabled = true; } else sw.replaceChildren(...c.map(c => el("i", { title: c, style: `background:#${c}` }))); }).catch(() => {});
  const act = (key, ic, label, fn, title) => btn(ic, label, attempt(fn), { "data-key": key, title });
  let scale = +localStorage.scale || 1;
  const seg = el("div", { className: "seg", role: "group", "aria-label": "Export size" }), out = el("p", { className: "muted" });
  const fill = () => { seg.replaceChildren(...[1, 2, 4, 6, 8].map(n => el("button", { textContent: n + "×", "aria-pressed": n === scale, onclick: () => { localStorage.scale = scale = n; fill(); } }))); out.textContent = `${w * scale} × ${h * scale} pixels`; };
  fill();
  const root = x => { const p = x.parent && asset(x.parent); return p ? root(p) : x; }, top = root(a), family = S.art.filter(x => root(x) === top).sort((x, y) => x.created - y.created);
  return [el("div", { className: "scroll" },
    el("div", { className: "look" }, el("img", { src: url(a.file), width: w * k, height: h * k, alt: a.prompt }), k > 1 && w <= 64 && el("img", { src: url(a.file), width: w, height: h, alt: "Actual size", title: "Actual size" })),
    el("div", { className: "acts" },
      Object.assign(act("star", "star", a.star ? "Starred" : "Star", async () => { await api(`projects/${S.pid}/flag`, { file: a.file, star: !a.star }); await refresh(); }), { className: a.star ? "on" : "" }),
      act("edit", "pencil", "Edit", () => { S.mode = "edit"; draw(); }, "Draw on it pixel by pixel"),
      act("words", "wand", "Change", () => { S.mode = "edit"; draw(); setTimeout(() => $("#change")?.focus(), 60); }, "Describe a change in words"),
      act("ref", "image", "Reference", () => useAsReference([a.file]), "Make something new from this image"),
      act("scene", "layers", "Add to scene", () => { S.mode = "scene"; scene.add(a); draw(); }),
      a.sent_prompt && !a.refs?.length ? act("more", "again", "More like this", async () => { await api("generate", { project: S.pid, prompt: a.prompt, kind: a.kind, size: a.size, model: a.model, count: a.kind === "tileset" ? 1 : 4, parent: a.file }); D.home = false; await refresh(); }) : null,
      a.scene && act("open", "layers", "Open scene", () => { scene.open(a.scene); S.mode = "scene"; draw(); })),
    a.problems.length > 0 && el("p", { className: "text", textContent: "Check this one: " + a.problems.join(", ") }),
    family.length > 1 && family.length < 60 && el("div", { className: "field" }, el("h3", { textContent: "Versions" }), el("div", { className: "vers" }, family.map(x => { const t = thumb(x, () => select(x), { "aria-current": x === a }); t.classList.remove("wide"); return t; }))),
    el("div", { className: "field" }, el("h3", { textContent: "Export" }), seg, el("div", { className: "row" }, el("div", { className: "grow" }, act("export", "export", "Export PNG", async () => { await api(`projects/${S.pid}/export`, { file: a.file, scale, show: true }); toast("Exported. It is selected in Finder"); })), act("copy", "copy", "Copy", async () => {
      const blob = loadImage(url(a.file)).then(i => { const [c, x] = canvas(w * scale, h * scale); x.drawImage(i, 0, 0, w * scale, h * scale); return new Promise(ok => c.toBlob(ok)); });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); toast("Copied");
    })), out),
    el("div", { className: "field" }, el("h3", { textContent: "Colours" }), sw, lock),
    el("div", { className: "field" }, el("h3", { textContent: a.sent_prompt ? "Prompt" : "Name" }), el("p", { className: "text", textContent: a.prompt }), a.sent_prompt && act("reuse", "pencil", "Edit this prompt", () => { S.panel = false; D.refs = []; draw(); say(a.prompt); })),
    el("details", {}, el("summary", { textContent: "Details" }), el("dl", {}, [["Size", `${w} × ${h}`], ["Colours", a.colours ?? "Many"], ["Made with", { edit: "Pixel editor", scene: "Scene", import: "Imported" }[a.model] || S.models.find(m => m.id === a.model)?.label || a.model], ["Seed", a.sent_prompt ? a.seed : null]].filter(r => r[1] != null).flatMap(([t, d]) => [el("dt", { textContent: t }), el("dd", { textContent: d })]))),
    btn("hide", a.hidden ? "Unhide" : "Hide from library", () => flagAll([a.file], { hidden: !a.hidden }), { className: "ghost" }))];
}

const hexes = () => ($("#palette").value.match(/[0-9a-f]{6}/gi) || []).map(c => c.toLowerCase());
const swatches = () => $("#psw").replaceChildren(...hexes().map(c => el("i", { title: c, style: `background:#${c}` })));
const edited = () => { dirty = true; $("#save").disabled = false; swatches(); };
let usual;
function stylePanel(p) {
  usual = p.size;
  const size = el("button", { textContent: usual.join(" × "), onclick: () => sizePanel(size, usual, s => { usual = s; size.textContent = s.join(" × "); edited(); }) });
  const parts = [el("div", { className: "scroll" },
    el("p", { className: "muted", textContent: `This is the look of ${p.name || p.id}. It keeps everything you and Claude make in one style.` }),
    el("div", { className: "field" }, el("label", { htmlFor: "style", textContent: "Style in a few words" }), el("p", { textContent: "Added to every prompt except ground tiles." }), el("textarea", { id: "style", rows: 4, value: p.style, oninput: edited, placeholder: "Limited cold colours, thin bright rim light, strong silhouettes" })),
    el("div", { className: "field" }, el("label", { htmlFor: "palette", textContent: "Locked colours" }), el("p", { textContent: "Every pixel uses only these. Leave empty for free colours." }), el("div", { className: "sw", id: "psw" }), el("textarea", { id: "palette", rows: 3, spellcheck: false, value: p.palette.join(" "), oninput: edited, placeholder: "0b1a1e 1f4a50 f2c6b4" })),
    el("div", { className: "field" }, el("h3", { textContent: "Usual sprite size" }), size),
    el("div", { className: "field" }, el("label", { htmlFor: "bible", textContent: "Full art bible" }), el("p", { textContent: "Rules for the whole game. Claude reads this before it makes anything." }), el("textarea", { id: "bible", rows: 10, value: p.bible, oninput: edited, placeholder: "Mood, light direction, outlines, what to avoid, how characters stand out from the background" }))),
    el("div", { className: "foot" }, el("button", { className: "main", id: "save", disabled: true, textContent: "Save art style", onclick: attempt(async () => {
      const left = $("#palette").value.replace(/#?\b[0-9a-f]{6}\b/gi, "").replace(/[\s,;]/g, "");
      if (left) throw Error(`The colours have something that is not a colour: ${left.slice(0, 20)}. Use six-digit codes such as 1f4a50.`);
      await api(`projects/${S.pid}`, { style: $("#style").value, bible: $("#bible").value, palette: hexes(), size: usual });
      dirty = false; await refresh(); toast("Art style saved");
    }) }))];
  dirty = false; setTimeout(swatches);
  return parts;
}

// --- start ---
$("#import").append(icon("import")); $("#import").onclick = () => chooseFiles();
$("#files").onchange = e => { const then = afterChoose; afterChoose = null; attempt(async () => { if (then) then(await importFiles(e.target.files)); else await bringIn(e.target.files); })(); };
$("#search").oninput = e => { S.find = e.target.value; draw(); };
$("#new").append(icon("plus")); $("#new").onclick = newProject;
$("#fresh").prepend(icon("wand")); $("#fresh").onclick = safe(() => { Object.assign(S, { mode: "create", panel: false }); D.home = true; D.refs = []; draw(); $("#prompt").focus(); });
$("#look").prepend(icon("palette")); $("#look").onclick = safe(() => { const open = S.mode === "create" && S.panel && S.tab === "style"; Object.assign(S, { mode: "create", panel: !open, tab: "style" }); draw(); });
$("#openlib").prepend(icon("image")); $("#openlib").onclick = () => { S.lib = !S.lib; document.body.classList.toggle("lib", S.lib); draw(); };
$$("#modes button").forEach(b => b.onclick = () => { S.mode = b.dataset.mode; draw(); });
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => { e.preventDefault(); if (e.dataTransfer.files.length) bringIn(e.dataTransfer.files); });
addEventListener("paste", e => { const f = [...e.clipboardData.files]; if (f.length && S.mode !== "edit") { e.preventDefault(); bringIn(f); } });
addEventListener("resize", () => draw());
addEventListener("keydown", e => {
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || $(".pop")) return;
  if (S.mode === "edit") return editor.key(e);
  if (S.mode === "scene") return scene.key(e);
  if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) $("#prompt").focus();  // just start typing
});
if (window.webkit?.messageHandlers?.drag) {  // inside the Mac app the top bar is the title bar
  document.documentElement.classList.add("mac");
  for (const b of ["#bar", "#brand"]) $(b).addEventListener("mousedown", e => { if (!e.target.closest("button")) window.webkit.messageHandlers.drag.postMessage(e.detail); });
}
initCreate(); scene.load(); loop();
