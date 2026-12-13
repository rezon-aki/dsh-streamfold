/**
 * probe-ownrow.mjs — T9 行隐藏探针的**硬化版**（真类名 + 静态断言）。
 *
 * 翻车根因：桩里我方行类名是自编的 "setting_row"（含 "_row"）⇒ 修复前的
 *   ownRowEl() 用 closest('[class*="_row"]') 也能蒙中 ⇒ 探针全绿。
 *   真值（本机官方/我方 bundle 实值）：
 *     我方行 = "dshsf-row"（不含 "_row"，见 lib/client.js Row 组件）
 *     官方行 = "_2XZxNq_row"（dsh-client-ui-chat/lib/client.js:11961 CSS-module）
 * 本探针用真类名复现 6 步判据，并加静态断言：ownRowEl 不得只依赖 [class*="_row"]。
 *
 * 用法：node test/gates/probe-ownrow.mjs <client.js>（缺参退 2）
 * 预期：修复前（client-r61-hideofficial.js）正步 + 静态断言红；修复后（live 1ac213d5）全绿。
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-ownrow.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const OUR_ROW_CLASS = "dshsf-row";
const OFFICIAL_ROW_CLASS = "_2XZxNq_row";

function matches(el, sel) {
  for (const part of String(sel).split(",")) {
    const p = part.trim(); if (!p) continue;
    const bits = p.match(/^[A-Za-z][\w-]*|\.[\w-]+|\[[^\]]+\]/g); if (!bits) continue;
    let ok = true;
    for (const b of bits) {
      if (b[0] === ".") { if (String(el.className || "").split(/\s+/).indexOf(b.slice(1)) < 0) { ok = false; break; } }
      else if (b[0] === "[") {
        const m = /^\[([\w-]+)(?:(\*?=)"([^"]*)")?\]$/.exec(b);
        if (m === null) { ok = false; break; }
        const v = el.getAttribute(m[1]);
        if (v === null) { ok = false; break; }
        if (m[2] === "=" && v !== m[3]) { ok = false; break; }
        if (m[2] === "*=" && v.indexOf(m[3]) < 0) { ok = false; break; }
      } else if (b.toUpperCase() !== el.tagName) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}
function walk(node, out = []) { for (const c of node.children || []) { if (c.nodeType === 1) { out.push(c); walk(c, out); } } return out; }
class Text { constructor(v) { this.nodeType = 3; this.nodeValue = v; this.isConnected = true; } }
class El {
  constructor(tag) { this.nodeType = 1; this.tagName = String(tag).toUpperCase(); this.children = []; this.parentElement = null; this._attrs = new Map(); this.isConnected = true; }
  get className() { return this._attrs.get("class") || ""; }
  set className(v) { this._attrs.set("class", String(v)); }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this.children.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join(""); }
  set textContent(v) { this.children = []; if (v !== "" && v !== undefined) this.children.push(new Text(String(v))); }
  appendChild(c) { c.parentElement = this; this.children.push(c); moNotify(this, [c]); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentElement = null; moNotify(this, [c]); return c; }
  remove() { if (this.parentElement) this.parentElement.removeChild(this); this.isConnected = false; }
  setAttribute(k, v) { this._attrs.set(k, String(v)); }
  getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
  removeAttribute(k) { this._attrs.delete(k); }
  hasAttribute(k) { return this._attrs.has(k); }
  toggleAttribute(k, on) { if (on) this._attrs.set(k, ""); else this._attrs.delete(k); return this._attrs.has(k); }
  addEventListener() {} removeEventListener() {} dispatchEvent() { return true; }
  matches(sel) { return matches(this, sel); }
  querySelector(sel) { return walk(this).find((el) => matches(el, sel)) || null; }
  querySelectorAll(sel) { return walk(this).filter((el) => matches(el, sel)); }
  closest(sel) { let n = this; while (n) { if (n.nodeType === 1 && matches(n, sel)) return n; n = n.parentElement; } return null; }
  contains(n) { if (n === this) return true; for (const c of this.children) if (c.nodeType === 1 && c.contains(n)) return true; return false; }
  cloneNode() { const e = new El(this.tagName); e.className = this.className; return e; }
}
const MO_OBS = new Set(); const MO_QUEUE = [];
class MutationObserverStub { constructor(cb) { this.cb = cb; this.regs = []; this.active = false; } observe(el, opts) { this.regs.push({ el, opts: opts || {} }); this.active = true; MO_OBS.add(this); } disconnect() { this.active = false; MO_OBS.delete(this); } takeRecords() { return []; } }
function moNotify(target, added) { for (const o of MO_OBS) { if (!o.active) continue; for (const r of o.regs) { if (r.el === target || (r.opts.subtree && r.el.contains(target))) { MO_QUEUE.push([o, { type: "childList", target, addedNodes: added || [] }]); break; } } } }
function moFlush() { let g = 0; while (MO_QUEUE.length > 0 && g < 8) { g += 1; for (const [o, rec] of MO_QUEUE.splice(0)) if (o.active) o.cb([rec]); } }

const HOOK = [
  "window.__sf = {",
  "  sync: () => syncOfficialRowHidden(), start: () => startOfficialRowHide(), stop: () => stopOfficialRowHide(),",
  "  own: () => ownRowEl(), official: () => findOfficialRow(ownRowEl()),",
  "  OWN: OWN_ROW_ATTR, HIDE: HIDE_OFFICIAL_ATTR,",
  "};",
].join("\n");
const REACT_STUB = { createElement: () => null, useState: (v) => [v, () => {}], useEffect() {}, useLayoutEffect() {}, useRef: (v) => ({ current: v }), useMemo: (fn) => fn(), useCallback: (fn) => fn, memo: (c) => c, Fragment: Symbol("F"), createContext: () => ({}) };
function loadWith(srcText) {
  const body = new El("body"); const documentElement = new El("html");
  const doc = { head: new El("head"), body, documentElement, createElement: (t) => new El(t), createTextNode: (v) => new Text(v), getElementById: () => null, querySelector: (s) => (matches(body, s) ? body : walk(body).find((el) => matches(el, s)) || null), querySelectorAll: (s) => walk(body).filter((el) => matches(el, s)), addEventListener() {}, removeEventListener() {}, contains: () => true, activeElement: null };
  const w = { document: doc, MutationObserver: MutationObserverStub, performance: { now: () => 0 }, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setTimeout: () => 0, clearTimeout() {}, queueMicrotask: (fn) => fn(), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, console, localStorage: { getItem: () => null, setItem() {} }, navigator: { userAgent: "node" }, location: { href: "http://x/" } };
  w.window = w; w.self = w; w.globalThis = w;
  w.__ModuleLoader__ = { load: (d) => { w.__factory = d.factory; } };
  const c = vm.createContext({ ...w, window: w, document: doc, console, performance: w.performance, MutationObserver: MutationObserverStub, Element: El, Node: El, localStorage: w.localStorage, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, setTimeout: () => 0, clearTimeout() {}, queueMicrotask: (fn) => fn() });
  c.globalThis = c;
  vm.runInContext(srcText.replace("exports.apply = apply;", HOOK + "\nexports.apply = apply;"), c, { filename: SRC });
  w.__factory((name) => (name === "react" ? REACT_STUB : {}));
  return { T: w.__sf, doc, body };
}
const load = () => loadWith(readFileSync(SRC, "utf8"));

function row(title, buttonText, withSelect, cls) {
  const r = new El("div"); r.className = cls;
  const t = new El("div"); t.textContent = title; r.appendChild(t);
  const holder = withSelect ? (() => { const d = new El("div"); d.className = "dshsf-select"; r.appendChild(d); return d; })() : r;
  const b = new El("button"); b.setAttribute("aria-haspopup", "menu"); b.textContent = buttonText; holder.appendChild(b);
  return { r, b };
}
function pageFor(env) {
  const root = new El("div"); root.setAttribute("data-slot", "settings.general.item"); env.body.appendChild(root);
  const own = row("工作步骤展示", "标准", true, OUR_ROW_CLASS);      // 真：我方行类名
  const off = row("工作步骤展示", "标准", false, OFFICIAL_ROW_CLASS); // 真：官方行类名
  const other = row("主题", "深色", false, OFFICIAL_ROW_CLASS);
  const decoy = row("别的设置", "标准", false, OFFICIAL_ROW_CLASS);
  for (const x of [own, off, other, decoy]) root.appendChild(x.r);
  return { T: env.T, doc: env.doc, body: env.body, root, own, off, other, decoy };
}
let fails = 0;
const step = (name, fn) => { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } };
const assert = (c, m) => { if (!c) throw new Error(m); };

console.log("probe-ownrow target=" + SRC);
console.log("  （真类名：我方=" + OUR_ROW_CLASS + "，官方=" + OFFICIAL_ROW_CLASS + "）");

/* 装置自检：真类名的选择器不对称性必须成立，否则本探针复现不出历史 bug */
step("装置自检：我方行不匹配 [class*=\"_row\"]，官方行匹配", () => {
  const own = new El("div"); own.className = OUR_ROW_CLASS;
  const off = new El("div"); off.className = OFFICIAL_ROW_CLASS;
  assert(!matches(own, '[class*="_row"]'), "我方行类名竟匹配 [class*=\"_row\"]，探针失去区分力");
  assert(matches(off, '[class*="_row"]'), "官方行类名不匹配 [class*=\"_row\"]，与官方 bundle 实值不符");
});

/* 静态断言：ownRowEl 不得只依赖 [class*="_row"] */
step("静态：ownRowEl 必须显式匹配 .dshsf-row（不得只靠 [class*=\"_row\"]）", () => {
  const src = readFileSync(SRC, "utf8");
  const m = src.match(/function ownRowEl\(\)\s*\{[\s\S]*?\n\}/);
  assert(m !== null, "找不到 ownRowEl 定义");
  const body = m[0];
  const hasOwnClass = body.indexOf(".dshsf-row") >= 0;
  assert(hasOwnClass, "ownRowEl 只依赖 [class*=\"_row\"]：我方行类名 " + OUR_ROW_CLASS + " 不含 _row ⇒ 会误判自己不存在");
});

step("正：我方行渲染成功 ⇒ 官方行被隐藏；无关行/诱饵不受影响", () => {
  const env = load(); const P = pageFor(env); const T = P.T;
  const before = Array.from(P.off.r._attrs.keys());
  T.start();
  assert(P.off.r.hasAttribute(T.HIDE), "官方行应被隐藏（真实类名下修复前会在这里红）");
  assert(P.own.r.hasAttribute(T.OWN), "我方行应打上自有标记");
  assert(!P.other.r.hasAttribute(T.HIDE), "无关行不得被隐藏");
  assert(!P.decoy.r.hasAttribute(T.HIDE), "诱饵行不得被隐藏");
  assert(!P.own.r.hasAttribute(T.HIDE), "我方行不得被隐藏");
  const added = Array.from(P.off.r._attrs.keys()).filter((k) => before.indexOf(k) < 0);
  assert(added.length === 1 && added[0] === T.HIDE, "官方行只允许新增隐藏标记，实为：" + JSON.stringify(added));
});
step("负①：我们的行未注册 ⇒ 官方行必须可见", () => {
  const env = load(); const root = new El("div"); env.body.appendChild(root);
  const off = row("工作步骤展示", "标准", false, OFFICIAL_ROW_CLASS); root.appendChild(off.r);
  env.T.start();
  assert(!off.r.hasAttribute(env.T.HIDE), "我方行缺席时官方行必须可见");
});
step("负②：隐藏后官方行被 React 重建 ⇒ 仍隐藏", () => {
  const env = load(); const P = pageFor(env);
  P.T.start();
  P.off.r.remove();
  const fresh = row("工作步骤展示", "标准", false, OFFICIAL_ROW_CLASS);
  P.root.appendChild(fresh.r);
  moFlush();
  assert(fresh.r.hasAttribute(P.T.HIDE), "重建后的官方行仍应被隐藏");
});
step("负③：离开设置页再回来 ⇒ 仍只有一行", () => {
  const env = load(); const P = pageFor(env);
  P.T.start();
  P.own.r.remove(); moFlush();
  assert(!P.off.r.hasAttribute(P.T.HIDE), "我方行卸载后官方行必须恢复可见");
  for (const x of [P.off, P.other, P.decoy]) x.r.remove();
  moFlush();
  assert(P.doc.querySelectorAll("[" + P.T.HIDE + "]").length === 0, "离开后不应有残留隐藏标记");
  const own2 = row("工作步骤展示", "标准", true, OUR_ROW_CLASS), off2 = row("工作步骤展示", "标准", false, OFFICIAL_ROW_CLASS);
  P.root.appendChild(own2.r); P.root.appendChild(off2.r); moFlush();
  assert(off2.r.hasAttribute(P.T.HIDE), "回来之后官方行应再次被隐藏");
  assert(own2.r.hasAttribute(P.T.OWN) && !own2.r.hasAttribute(P.T.HIDE), "我方行仍在且未被隐藏");
  const visible = [own2, off2].filter((x) => !x.r.hasAttribute(P.T.HIDE)).length;
  assert(visible === 1, "应只剩一行可见，实为 " + visible);
});
step("负④：卸载插件 ⇒ 官方行恢复", () => {
  const env = load(); const P = pageFor(env);
  P.T.start();
  assert(P.off.r.hasAttribute(P.T.HIDE), "前置：已隐藏");
  P.T.stop();
  assert(!P.off.r.hasAttribute(P.T.HIDE), "卸载后官方行必须恢复");
  assert(!P.own.r.hasAttribute(P.T.OWN), "我方标记也应摘掉");
});
step("负⑤：我方行在但官方行缺席 ⇒ 不产生任何隐藏标记", () => {
  const env = load(); const root = new El("div"); env.body.appendChild(root);
  const own = row("工作步骤展示", "标准", true, OUR_ROW_CLASS); root.appendChild(own.r);
  env.T.start();
  assert(env.doc.querySelectorAll("[" + env.T.HIDE + "]").length === 0, "官方行缺席时不得留下隐藏标记");
});

/* 自含负向对照：把 ownRowEl 的 .dshsf-row 匹配摘掉（= 修复前行为），正步必须转红 */
step("负向对照：摘掉 ownRowEl 的 .dshsf-row 匹配 ⇒ 正步必须复现「什么都不隐藏」", () => {
  const src = readFileSync(SRC, "utf8");
  const m = src.match(/function ownRowEl\(\)\s*\{[\s\S]*?\n\}/);
  assert(m !== null, "找不到 ownRowEl 定义");
  const patchedBody = m[0].replace(/sel\.closest\("\.dshsf-row"\)\s*\?\?\s*/, "");
  assert(patchedBody !== m[0], "无法构造负向对照（ownRowEl 结构变了，判据需复查）");
  const env = loadWith(src.replace(m[0], patchedBody));
  const P = pageFor(env);
  P.T.start();
  const hidden = P.off.r.hasAttribute(P.T.HIDE);
  assert(hidden === false, "负向对照竟然也隐藏了官方行 ⇒ 判据失去区分力");
});

console.log("probe-ownrow: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
