export const $ = (q, r = document) => r.querySelector(q);
export const $$ = (q, r = document) => [...r.querySelectorAll(q)];

// el("button", { textContent: "Go", "aria-pressed": true, onclick }, ...children)
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === "style" || k.includes("-")) e.setAttribute(k, v); else e[k] = v;
  }
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
}

const P = {
  pencil: "M4 16l1-4L14 3l3 3-9 9zM12 5l3 3", eraser: "M7 16l-4-4 8-8 6 6-6 6zM7 8l6 6M7 16h10", fill: "M9 3l7 7-6 6-7-7zM4 9h11M17 13c1 2 1 3 0 3s-1-1 0-3z",
  pick: "M12 4l4 4M10 6l4 4-7 7H3v-4zM13 3l1-1 4 4-1 1", select: "M3 6V3h3M9 3h2M14 3h3v3M17 9v2M17 14v3h-3M11 17H9M6 17H3v-3M3 11V9",
  undo: "M7 4L3 8l4 4M3 8h9a4 4 0 010 8H8", redo: "M13 4l4 4-4 4M17 8H8a4 4 0 000 8h4", fliph: "M10 2v16M7 5v10H2zM13 5v10h5z", flipv: "M2 10h16M5 7h10V2zM5 13h10v5z",
  turn: "M16 10a6 6 0 11-2-4.5M16 2v4h-4", grid: "M3 3h14v14H3zM3 7.7h14M3 12.3h14M7.7 3v14M12.3 3v14", plus: "M10 4v12M4 10h12", minus: "M4 10h12", x: "M5 5l10 10M15 5L5 15", check: "M4 10l4 4 8-8",
  star: "M10 2.5l2.3 4.8 5.2.7-3.8 3.6 1 5.2-4.7-2.5-4.7 2.5 1-5.2L2.500 8l5.200-.7z", eye: "M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5zM10 8a2 2 0 100 4 2 2 0 000-4z", eyeoff: "M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5zM4 16L16 4",
  layers: "M10 3l7 4-7 4-7-4zM3 11l7 4 7-4", image: "M3 4h14v12H3zM3 13l4-4 4 4 2-2 4 4M13 7.500v.01", export: "M10 12V3M6.500 6.500L10 3l3.500 3.500M4 11v6h12v-6", import: "M10 3v9M6.500 8.500L10 12l3.500-3.500M4 11v6h12v-6",
  copy: "M7 7h10v10H7zM13 7V3H3v10h4", down: "M5 8l5 5 5-5", up: "M5 12l5-5 5 5", wand: "M3 17L12 8M14 2v4M12 4h4M16 9v3M14.500 10.500h3M8 3v2M7 4h2", mirror: "M10 3v14M6 6l-4 4 4 4M14 6l4 4-4 4", again: "M4 10a6 6 0 0110-4.500L16 7M16 3v4h-4M16 10a6 6 0 01-10 4.500L4 13M4 17v-4h4",
  trim: "M5 2v13h13M2 5h13v13", outline: "M7 7h6v6H7zM3 3h14v14H3z", palette: "M10 3a7 7 0 100 14c2 0 1-2 1-3s1-1 3-1 3-1 3-3c0-4-3-7-7-7zM6.500 9v.01M9.500 6.500v.01M13 8v.01", play: "M6 4l10 6-10 6z", pause: "M7 4v12M13 4v12", folder: "M3 5h5l2 2h7v9H3z",
  arrow: "M10 16V4M5 9l5-5 5 5",
  resize: "M4 12v4h4M16 8V4h-4M4 16l5-5M16 4l-5 5", hide: "M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5zM4 16L16 4", sun: "M10 6.500a3.500 3.500 0 100 7 3.500 3.500 0 000-7zM10 2v1.500M10 16.500V18M2 10h1.500M16.500 10H18",
};
export function icon(name) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  s.setAttribute("viewBox", "0 0 20 20"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", P[name]); s.append(p);
  return s;
}
// A button with a picture and, unless it is icon-only, a label.
export const btn = (ic, label, onclick, props = {}) => props.only
  ? el("button", { className: "icon", title: label, "aria-label": label, onclick, ...props, only: null }, icon(ic))
  : el("button", { onclick, ...props }, ic && icon(ic), label);

export async function api(path, body) {
  let r;
  try { r = await fetch("/api/" + path, body ? { method: "POST", headers: { "X-Pixeltree": "1" }, body: JSON.stringify(body) } : {}); }
  catch { throw Error("The Pixeltree engine is not answering. Choose Window > Reload to start it again."); }
  const d = await r.json();
  if (!r.ok) throw Error(d.error);
  return d;
}

export function toast(text, bad) {
  const t = el("div", { className: "toast" + (bad ? " bad" : ""), textContent: text });
  $("#toasts").append(t);
  setTimeout(() => t.remove(), bad ? 7000 : 2600);
}
export const attempt = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

// A panel that opens next to a button and closes on Escape or a click outside.
export function popover(anchor, content, cls = "") {
  $$(".pop").forEach(p => p.hidePopover());
  const p = el("div", { className: "pop " + cls, popover: "auto" }, content), r = anchor.getBoundingClientRect();
  document.body.append(p);
  p.ontoggle = e => { if (e.newState === "closed") { p.remove(); if (anchor.isConnected && document.activeElement === document.body) anchor.focus(); } };
  p.showPopover();
  const w = p.offsetWidth, h = p.offsetHeight, below = innerHeight - r.bottom > h + 12;
  p.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
  p.style.top = Math.max(8, below ? r.bottom + 6 : r.top - h - 6) + "px";
  (p.querySelector("input, button[aria-pressed=true], button") || p).focus();
  return p;
}
export const closePops = () => $$(".pop").forEach(p => p.hidePopover());
export const menu = (anchor, items) => popover(anchor, items.map(i => !i ? el("hr") : el("button", { disabled: i.off, onclick: () => { closePops(); i.do(); } }, i.icon && icon(i.icon), i.label, i.note && el("small", { textContent: i.note }))), "menu");

export const loadImage = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(Error("That picture could not be opened.")); i.src = src; });
export function canvas(w, h) { const c = el("canvas", { width: w, height: h }), x = c.getContext("2d", { willReadFrequently: true }); x.imageSmoothingEnabled = false; return [c, x]; }
export async function pixels(src) { const i = await loadImage(src), [, x] = canvas(i.naturalWidth, i.naturalHeight); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.naturalWidth, i.naturalHeight); }
export const png = c => c.toDataURL("image/png").split(",")[1];
export const hex = (r, g, b) => [r, g, b].map(v => v.toString(16).padStart(2, "0")).join("");
export const rgb = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
export const lum = h => { const c = rgb(h).map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
export function colours(d, max = 96) {
  const n = new Map();
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { const k = d[i] << 16 | d[i + 1] << 8 | d[i + 2]; n.set(k, (n.get(k) || 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, max).map(([k]) => k.toString(16).padStart(6, "0")).sort((a, b) => lum(a) - lum(b));
}
