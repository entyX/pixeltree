// The conversation: one prompt bubble, and everything it made above it.
import { $, $$, el, btn, icon, api, attempt, popover, closePops, menu, toast } from "./util.js";
import { S, isActive, openProject, url, project, asset, refresh, draw, pickImage, importFiles, changed, select, turns } from "./main.js";
import * as scene from "./scene.js";

const SIZES = [
  ["Sprites", [[16, 16], [24, 24], [32, 32], [48, 48], [64, 64], [80, 80], [96, 96], [128, 128], [160, 160], [192, 192], [256, 256]]],
  ["Tall", [[16, 32], [32, 48], [32, 64], [48, 64], [64, 96], [64, 128], [96, 128], [128, 192]]],
  ["Wide", [[32, 16], [64, 32], [96, 32], [96, 64], [128, 64], [128, 96], [192, 64], [256, 64]]],
  ["Backgrounds", [[160, 144], [240, 160], [256, 144], [256, 224], [320, 180], [320, 200], [384, 160], [448, 144], [512, 128]]],
];
export const MAX_ART = 65536;  // the engine refuses more: see render_size in engines.py
const IDEAS = [["character", "A desert scout hero"], ["enemy", "A mossy stone golem"], ["backdrop", "A mountain backdrop at dusk"]];

export const D = { size: null, refs: [], home: true, asking: null, talk: [] };  // talk: replies that drew nothing. shortcut: forgotten when the app closes, save them if that is missed

export function useAsReference(files) {
  const all = [...new Set([...D.refs, ...files])];
  if (all.length > 3) toast("Three images at most. The first three are used.");
  D.refs = all.slice(0, 3); S.mode = "create"; draw(); $("#prompt").focus();
}
const toggle = f => { D.refs = D.refs.includes(f) ? D.refs.filter(x => x !== f) : D.refs.length < 3 ? [...D.refs, f] : (toast("Three images at most. Click one again to let it go."), D.refs); draw(); };
const grow = () => { const t = $("#prompt"); t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; if ($("#send")) $("#send").disabled = !t.value.trim() || !!D.asking; };
export const say = (text, focus = true) => { $("#prompt").value = text; grow(); if (focus) $("#prompt").focus(); };

export function initCreate() {
  const box = $("#composer");
  box.append(el("div", { id: "hello" }, el("h1", { textContent: "What are we making?" })),
    el("div", { id: "bubble" }, el("div", { className: "calm" }), el("div", { id: "refs" }),
      el("textarea", { id: "prompt", rows: 1, "aria-label": "Tell Pixeltree what you want", oninput: grow, onkeydown: e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); } } }),
      el("div", { id: "opts" })),
    el("div", { id: "ideas" }, IDEAS.map(([pic, text]) => el("button", { onclick: () => { say(text); ask(); } }, el("img", { src: `/app/starters/${pic}.png`, alt: "" }), text))));
  addEventListener("pointermove", e => { const r = $("#bubble").getBoundingClientRect(); box.style.setProperty("--light", Math.atan2(e.clientX - r.x - r.width / 2, r.y + r.height / 2 - e.clientY) + "rad"); });  // the glint faces the pointer
  box.ondragover = e => { e.preventDefault(); box.classList.add("drop"); };
  box.ondragleave = () => box.classList.remove("drop");
  box.ondrop = attempt(async e => { e.preventDefault(); e.stopPropagation(); box.classList.remove("drop"); const f = e.dataTransfer.getData("text/pixeltree"); useAsReference(f ? [f] : (await importFiles(e.dataTransfer.files)).map(a => a.file)); });
}

export const ask = attempt(async (words) => {
  const text = (words || $("#prompt").value).trim(), refs = [...D.refs];
  if (!text || D.asking) return;
  D.asking = { text, refs, at: Date.now() / 1000 }; D.home = false; S.panel = false;
  if (!words) say("", false);
  try {
    if (!project()) openProject((await api("projects", { name: "My game" })).id), D.home = false;
    draw();
    const pid = S.pid, r = await api("ask", { project: pid, text, refs, size: D.size });
    if (S.pid === pid) D.refs = [];
    if (!r.jobs.length) D.talk.push({ ...r.turn, pid, refs, created: Date.now() / 1000 });
    if (r.open && S.pid === pid) await act(r.open, refs, r.file);
  } catch (e) { if (!words && !$("#prompt").value) say(text); throw e; } finally { D.asking = null; grow(); await refresh(); }
});

async function act(what, refs, file) {
  if (what === "scene") { S.mode = "scene"; for (const f of refs) await scene.add(asset(f)); }
  else if (!file) toast("There is no image yet. Ask for one first.");
  else if (what === "edit_by_hand") edit(file);
  else await save(file);
}
const edit = file => { S.file = file; S.mode = "edit"; draw(); };
const save = attempt(async (file, scale = 1) => { await api(`projects/${S.pid}/export`, { file, scale, show: true }); toast("Exported. It is selected in Finder"); });
const star = attempt(async a => { await api(`projects/${S.pid}/flag`, { file: a.file, star: !a.star }); await refresh(); });
const hide = attempt(async a => { D.refs = D.refs.filter(f => f !== a.file); await api(`projects/${S.pid}/flag`, { file: a.file, hidden: true }); await refresh(); toast("Hidden. Find it again in the library"); });

export function drawComposer() {
  const p = project(), n = D.refs.length, box = $("#composer");
  D.refs = D.refs.filter(asset);
  document.body.classList.toggle("home", D.home && S.mode === "create");
  box.classList.toggle("working", !!D.asking || S.jobs.some(j => isActive(j) && j.project === S.pid));
  $("#hello").inert = $("#ideas").inert = !D.home; $("#feed").inert = D.home;
  if (!changed("composer", [D.size, D.refs, p?.name, !!D.asking])) return;
  $("#prompt").placeholder = n > 1 ? "How should these come together?" : n ? "What should change? Or ask for something new from it" : p ? `Ask for anything in ${p.name || p.id}` : "A hero, a forest level, a sword...";
  $("#refs").replaceChildren(...D.refs.map((r, i) => el("button", { className: "ref", title: "Remove", "aria-label": `Remove image ${i + 1}`, onclick: () => toggle(r) }, el("img", { src: url(r), alt: "" }), el("u", {}, icon("x")))));
  const quick = (ic, label, fn) => btn(ic, label, fn, { className: "quick" });
  $("#opts").replaceChildren(
    btn("plus", "Add an image", e => pickImage(e.currentTarget, f => useAsReference([f])), { only: true, className: "round" }),
    el("button", { className: "quick", title: "Size in pixels", onclick: e => sizePanel(e.currentTarget, D.size || p?.size || [64, 64], s => { D.size = s; draw(); }, MAX_ART, { on: !D.size, pick: () => { D.size = null; draw(); } }) }, icon("resize"), D.size ? D.size.join(" × ") : "Auto size"),
    ...n > 1 ? [quick("wand", "Merge into one", () => ask("Merge these images into one")), quick("layers", "Stack as layers", () => { const f = D.refs; D.refs = []; act("scene", f); draw(); })]
      : n ? [quick("pencil", "Edit pixels", () => edit(D.refs[0])), quick("again", "Another pose", () => say("Show the same character "))] : [],
    el("button", { id: "send", title: "Send (Return)", "aria-label": "Send", onclick: () => ask() }, icon("arrow")));
  grow();
}

// --- the conversation ---
const nodes = new Map(), shown = new Set();
let fed;
export function drawFeed() {
  const feed = $("#feed");
  if (fed !== S.pid) { fed = S.pid; nodes.clear(); shown.clear(); feed.replaceChildren(); }
  const list = [...turns(), ...D.talk.filter(t => t.pid === S.pid).map(t => ({ ...t, batches: [] })), ...D.asking ? [{ id: "asking", ...D.asking, created: Infinity, batches: [] }] : []].sort((a, b) => a.created - b.created);
  const first = !feed.children.length, low = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 160, last = list.at(-1)?.id;
  let grew = false;
  for (const id of nodes.keys()) if (!list.some(t => t.id === id)) { nodes.get(id).node.remove(); nodes.delete(id); }
  list.forEach((t, i) => {
    const sig = JSON.stringify([t.reply, t.batches.map(b => [b.id, b.status, b.error, b.images.map(a => [a.file, a.star])]), D.refs.filter(f => t.batches.some(b => b.images.some(a => a.file === f))), feed.clientWidth]), old = nodes.get(t.id);
    if (old?.sig === sig) return;
    const node = turn(t); grew = true;
    old ? old.node.replaceWith(node) : feed.insertBefore(node, feed.children[i] || null);
    nodes.set(t.id, { sig, node });
  });
  if (!list.length && first) feed.replaceChildren();
  if (grew && (first || low || drawFeed.last !== last)) feed.scrollTo({ top: feed.scrollHeight, behavior: first ? "auto" : "smooth" });
  drawFeed.last = last;
}

function turn(t) {
  const refs = (t.refs || []).filter(asset);
  return el("article", {}, t.text && el("div", { className: "you" }, refs.length > 0 && el("div", { className: "sent" }, refs.map(f => el("img", { src: url(f), alt: "" }))), el("p", { className: "text", textContent: t.text })),
    t.id === "asking" ? el("p", { className: "reply thinking", textContent: "Thinking about it" }) : t.reply && el("p", { className: "reply text", textContent: t.reply }),
    t.batches.map(batch));
}

function batch(b) {
  const busy = isActive(b), n = busy ? b.seeds.length : b.images.length, [w, h] = b.size, dpr = devicePixelRatio || 1;
  if (!n || b.status === "failed") return el("div", { className: "failed" }, el("p", { textContent: b.status === "cancelled" ? "Stopped before anything was finished." : `That did not work: ${b.error}` }), btn("again", "Try again", () => say(b.turn?.text || b.prompt)));
  const room = Math.min(760, $("#feed").clientWidth - 48), sprite = b.kind === "sprite", per = sprite ? Math.min(4, Math.max(n, w > h * 1.5 ? 2 : 3)) : Math.min(n, w > 374 ? 1 : 2), box = (room - 12 * (per - 1)) / per, inner = box - (sprite ? 28 : 0);
  const k = Math.max(1 / dpr, Math.floor(Math.min(inner / w, (sprite ? 230 : 420) / h) * dpr) / dpr);  // whole screen pixels keep the art crisp
  const tile = i => {
    const a = b.images[i], style = `width:${sprite ? box : w * k}px;height:${h * k + (sprite ? 28 : 0)}px`;
    if (!a) return el("div", { className: "shot slot", style });
    const fresh = !shown.has(a.file) && Date.now() / 1000 - a.created < 20; shown.add(a.file);
    const on = D.refs.indexOf(a.file);
    return el("div", { className: "shot" + (sprite ? "" : " flat") + (fresh ? " fresh" : "") + (on >= 0 ? " on" : ""), style },
      el("button", { className: "pic", "aria-pressed": on >= 0, title: "Click to use it in your next message, double-click to edit", "aria-label": `Version ${i + 1}: ${a.prompt.slice(0, 80)}`, draggable: true, onclick: () => toggle(a.file), ondblclick: () => { D.refs = D.refs.filter(f => f !== a.file); edit(a.file); }, ondragstart: e => e.dataTransfer.setData("text/pixeltree", a.file) }, el("img", { src: url(a.file), width: w * k, height: h * k, alt: "", draggable: false })),
      on >= 0 && el("b", { textContent: on + 1 }),
      el("div", { className: "tools" }, btn("pencil", "Edit pixels", () => edit(a.file), { only: true }), btn("star", a.star ? "Unstar" : "Star", () => star(a), { only: true, className: "icon" + (a.star ? " starred" : "") }), btn("export", "Export", e => menu(e.currentTarget, [1, 2, 4, 8].map(s => ({ label: `${w * s} × ${h * s}`, note: s > 1 ? `${s}× larger` : "actual size", do: () => save(a.file, s) }))), { only: true }), btn("down", "More", e => menu(e.currentTarget, [{ label: "Add to scene", icon: "layers", do: () => act("scene", [a.file]).then(draw) }, { label: "Details and colours", icon: "palette", do: () => { select(a); S.panel = true; draw(); } }, { label: "Hide", icon: "hide", do: () => hide(a) }]), { only: true })));
  };
  const model = S.models.find(m => m.id === b.model)?.label || { edit: "Edited by hand", scene: "Merged from a scene", import: "Added from your Mac" }[b.model];
  return el("section", {}, el("div", { className: "shots", style: sprite ? null : `max-width:${per * (w * k + 12)}px` }, Array.from({ length: n }, (_, i) => tile(i))),
    el("p", { className: "meta" }, `${w} × ${h}, ${model}`, b.rejected?.length > 0 && `. ${b.rejected.length} left out: ${b.rejected[0].problems[0]}`, busy && btn(null, "Stop", attempt(async () => { await api(`jobs/${b.id}/cancel`, {}); await refresh(); }))));
}

// Every place that needs a size uses this panel: tiles for the common ones, and two boxes for anything else.
export function sizePanel(anchor, now, done, limit = MAX_ART, auto) {
  const W = el("input", { type: "number", min: 8, max: 1024, value: now[0], "aria-label": "Width" }), H = el("input", { type: "number", min: 8, max: 1024, value: now[1], "aria-label": "Height" });
  const note = el("p", { role: "status" }), use = el("button", { className: "main", textContent: "Use", onclick: () => { closePops(); done([+W.value, +H.value]); } });
  const check = () => {
    const w = +W.value, h = +H.value, ok = [w, h].every(n => Number.isInteger(n) && n >= 8 && n <= 1024);
    const over = ok && w * h > limit, d = Math.ceil(Math.sqrt(w * h / limit)), z = Math.floor(Math.min(1920 / w, 1080 / h));
    use.disabled = !ok || over;
    note.replaceChildren(!ok ? "Whole numbers from 8 to 1024." : over ? el("button", { textContent: `Too big to draw cleanly. Use ${Math.round(w / d)} × ${Math.round(h / d)} and export at ${d}×`, style: "white-space:normal;text-align:left;font-size:12px", onclick: () => { W.value = Math.round(w / d); H.value = Math.round(h / d); check(); } }) : z > 1 ? `Shown ${z}× larger, it is ${w * z} × ${h * z} on screen.` : "");
  };
  W.oninput = H.oninput = check; W.onkeydown = H.onkeydown = e => { if (e.key === "Enter" && !use.disabled) use.click(); };
  check();
  const back = now[0] >= now[1] * 1.6, groups = back ? [SIZES[3], ...SIZES.slice(0, 3)] : SIZES;
  popover(anchor, [auto && el("button", { className: "wide", "aria-pressed": auto.on, onclick: () => { closePops(); auto.pick(); } }, icon("wand"), "Automatic: I pick the size from your words"), ...groups.map(([n, list]) => el("div", {}, el("h3", { textContent: n }), el("div", { className: "set" }, list.map(([w, h]) => { const k = 34 * Math.min(1, .35 + Math.max(w, h) / (n === "Backgrounds" ? 520 : 300)) / Math.max(w, h); return el("button", { className: "sz", "aria-pressed": w === now[0] && h === now[1], onclick: () => { closePops(); done([w, h]); } }, el("i", { style: `width:${w * k * (w > h ? 1.4 : 1)}px;height:${h * k * (w > h ? 1.4 : 1)}px` }), `${w} × ${h}`); })))),
    el("div", { className: "custom" }, el("b", { textContent: "Custom" }), W, "×", H, note, use)].filter(Boolean), "sizes");
}
