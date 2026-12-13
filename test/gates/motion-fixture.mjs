/**
 * 运动层定向夹具（in-vm，隔离版）：每个 sandbox 有自己的 DOM 登记表与时钟（修 M4 的跨 sandbox 泄漏），
 * 只驱动运动核，不跑结构扫描。除主场景外，对 B1/B2/M1/M2/M3 各跑一次"反补丁"变体做前后对照。
 *
 *   node test/gates/motion-fixture.mjs [candidate]
 */
import { readFileSync, writeFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const CAND = process.argv[2] || process.env.CANDIDATE || new URL("../../lib/client.js", import.meta.url).pathname;   // 缺参默认测 live（不许静默验证冻结夹具）
const R10 = new URL("./fixtures/client-r10.js", import.meta.url).pathname;   // task-14（固定 1400ms 超时）作为"修复前"
const R16 = new URL("./fixtures/live-r18.js", import.meta.url).pathname;   // 已落盘 live（task-18 + 小窗 τ=150）作为 task-19 的"修复前"
const R22 = new URL("./fixtures/client-r22.js", import.meta.url).pathname;   // task-21（含 announce）作为 task-22 的"修复前"
const R28 = new URL("./fixtures/client-r28.js", import.meta.url).pathname;   // task-24
const R32 = new URL("./fixtures/client-r32.js", import.meta.url).pathname;   // 已落盘 live（task-25 e9bebdf1）+ task-26 client dump，作为 task-27 的"修复前"
const T13 = new URL("./fixtures/client-r8.js", import.meta.url).pathname;   // task-13（只有输入位）用于前后对照
const T12 = new URL("./fixtures/client-r6.js", import.meta.url).pathname;   // task-12（无位、无几何）用于前后对照
const BEFORE = new URL("./fixtures/client-r5.js", import.meta.url).pathname;   // task-12 的"前"：live 基线（接管全部 JS 写之前）
const LIVE = new URL("./fixtures/live-before-r2.js", import.meta.url).pathname;   // 负向对照钉在 r2 之前的冻结 live（sha 9ac1c65e；活文件已落成 r2，不能再当控制组）
const REACT_STUB = { createElement: () => null, useState: (v) => [v, () => {}], useEffect() {}, useLayoutEffect() {}, useRef: (v) => ({ current: v }), useMemo: (fn) => fn(), useCallback: (fn) => fn, memo: (c) => c, Fragment: Symbol("F"), createContext: () => ({}) };
const REACT_REQUIRE = (name) => (name === "react" ? REACT_STUB : {});
const FLOOR = 4400;
const PINWANT = 988;

const HOOK_C = [
  "window.__sfTest = {",
  "  mainFollowTick, ensureTickLoop, writeTop, navigate, hold, release, rearm, slide, mainScroller,",
  "  input: (ev) => noteScrollIntent(ev), addWindow: (el) => wireWindow(el), toBottomClick: (ev) => onToBottomClick(ev),",
  "  wireWindow: (el) => wireWindow(el), winOf: (el) => winOf(el),",
  "  setActive: (el) => { if (typeof activeWindow !== \"undefined\") activeWindow = el; },   // 装置后门：本夹具不跑结构扫描，显式指定本轮活动窗（对应 syncWindows 的 activeWindow）",
  "  active: () => (typeof activeWindow === \"undefined\" ? null : activeWindow),",
  "  setManual: (t, v) => setManual(t, v), rawManual: (t, v) => manualState.set(t, v), pinSource: (rows) => pinSource(rows), questionCardText: (row) => questionCardText(row),",
  "  syncTurns: (flow, running, collected) => syncTurns(flow, running, collected),",
  "  settleToPrompt: (flow) => settleToPrompt(flow), settleTurn: () => settleTurn,",
  "  markSettle: (turn) => { settleTurn = turn; settleUntil = performance.now() + SETTLE_MAX_MS; }, clearSettle: (why) => clearSettle(why),",
  "  intoViewTarget: (node, block) => scrollIntoViewTarget(mainScroller(), node, block), goalPos: () => goalPos,",
  "  click: (ev) => onNavIntentInput(ev),",
  "  setPinRows: (rows) => { pinRows = rows; }, setState: (patch) => { Object.assign(state, patch); },",
  "  defaults: () => ({ ...DEFAULTS }),",
  "  syncSession: () => syncSession(), moves: () => moveCount,",
  "  writer: () => writer, goal: () => goalKind, isNav: () => navActive, wrote: () => followWrote,",
  "  mode: () => state.mode,",
  "};",
].join("\n");
const HOOK_T12 = HOOK_C.split("\n").filter((l) => !l.includes("click: ")).join("\n");            // r6：有 intoViewTarget、无 navIntent
const HOOK_R5 = HOOK_T12.split("\n").filter((l) => !l.includes("intoViewTarget")).join("\n");   // r5：两者都没有
const HOOK_L = [
  "window.__sfTest = {",
  "  mainFollowTick, ensureTickLoop, mainScroller,",
  "  setPinRows: (rows) => { pinRows = rows; },",
  "};",
].join("\n");

/* ---- 反补丁：把某条修法退回旧行为，用来取"前"的数字 ---- */
const PATCH = {
  B2_off: [{ from: "  followWrote = sc === null ? null : sc.scrollTop;", to: "  /* B2 off */" }],
  M1_off: [{ from: "  if (spec && spec.instant && prefersReduced()) {", to: "  if (false && spec && spec.instant && prefersReduced()) {" }],
  M2_off: [{ from: "      if (!/^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| )$/.test(event.key)) return;", to: "      if (!/^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| )$/.test(event.key)) return;\n      { const s0 = mainScroller(); if (s0 !== null && event.target !== s0 && !s0.contains(event.target)) return; }" }],
  M3_off: [{ from: "      return true;                                           // 吸收：恢复我方位置，不让它落地\n    } catch (err) { return false; }", to: "      return true;                                           // 吸收：恢复我方位置，不让它落地\n    } catch (err) { throw err; }" }],
  // 反例：把上限套在总速度上（前馈也被夹）——task-8 规格明确否掉的设计，用 B 场景证明它会失控
  BAD_CAP: [{ from: "  let step = (st.vFeed + st.vChase) * dtS;", to: "  let vSum = st.vFeed + st.vChase; if (vMax > 0) vSum = Math.max(-vMax, Math.min(vMax, vSum)); let step = vSum * dtS;" }],
};

function makeStyle() {
  const m = new Map();
  return { getPropertyValue: (k) => m.get(k) || "", setProperty: (k, v) => m.set(k, v), removeProperty: (k) => m.delete(k) };
}
function attrSpec(el, spec) {
  const m = /^\[([A-Za-z0-9_:.-]+)(?:([*^$~|]?=)(?:"([^"]*)"|'([^']*)'|([^\]\s]*)))?\]$/.exec(spec);
  if (!m) return false;
  const actual = el.getAttribute(m[1]);
  if (actual === null) return false;
  if (m[2] === undefined) return true;
  const val = m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : m[5]);
  if (m[2] === "*=") return actual.includes(val);
  if (m[2] === "^=") return actual.startsWith(val);
  if (m[2] === "~=") return actual.split(/\s+/).includes(val);
  return actual === val;
}
function matches(el, sel) {
  for (const part of String(sel).split(",")) {
    const p = part.trim();
    if (!p) continue;
    const bits = p.match(/^[A-Za-z][A-Za-z0-9-]*|\[[^\]]+\]|#[^.#\[\]\s]+|\.[^.#\[\]\s]+/g);
    if (!bits) continue;
    let ok = true;
    for (const b of bits) {
      if (b.startsWith("[")) { if (!attrSpec(el, b)) { ok = false; break; } }
      else if (b.startsWith("#")) { if (el.id !== b.slice(1)) { ok = false; break; } }
      else if (b.startsWith(".")) { if (!String(el.className).split(/\s+/).includes(b.slice(1))) { ok = false; break; } }
      else if (b.toUpperCase() !== el.tagName) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}
function descendants(el, out = []) {
  for (const c of el.children) { out.push(c); descendants(c, out); }
  return out;
}

function markConnected(el, on) { el.isConnected = on; for (const c of el.children) markConnected(c, on); }
class NodeStub {}
class ElementStub extends NodeStub {
  constructor(tag, all) {
    super();
    this.nodeType = 1;   // 真 DOM 元素都是 element 节点：让 rowText/hasRowText 的遍历在桩里也能工作
    this.tagName = String(tag).toUpperCase();
    this.style = makeStyle();
    this.children = [];
    this.parentElement = null;
    this.className = "";
    this.id = "";
    this.isConnected = true;
    this._sh = 0;
    this._ch = 0;
    this.offsetHeight = 0;
    this._text = "";
    this._attrs = new Map();
    this._lis = new Map();
    this._rect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    this._scroll = { top: 0 };
    if (all) all.push(this);
    const self = this;
    const attr = (k) => "data-" + String(k).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
    this.dataset = new Proxy({}, {
      get: (_, k) => { const a = self.getAttribute(attr(k)); return a === null ? undefined : a; },
      set: (_, k, v) => { self.setAttribute(attr(k), v === undefined || v === null ? "" : String(v)); return true; },
      deleteProperty: (_, k) => { self.removeAttribute(attr(k)); return true; },
      has: (_, k) => self.hasAttribute(attr(k)),
    });
  }
  get scrollHeight() { if (this._cm) { if (this._dirty) { this._cm("flush"); this._dirty = false;  } this._cm("read"); } return this._sh || 0; }   // 成本模型：脏布局上的读 ⇒ flush
  set scrollHeight(v) { this._sh = Number(v) || 0; }
  get clientHeight() { if (this._cm) { if (this._dirty) { this._cm("flush"); this._dirty = false; } this._cm("read"); } return this._ch || 0; }
  set clientHeight(v) { this._ch = Number(v) || 0; }
  get scrollTop() {
    const max = Math.max(0, this.scrollHeight - this.clientHeight);
    return Math.min(Math.max(this._scroll.top, 0), max);
  }
  set scrollTop(next) {
    const max = Math.max(0, this.scrollHeight - this.clientHeight);
    const v0 = Math.min(Math.max(Number(next) || 0, 0), max);
    const v = this._snap ? Math.min(this._snap(v0), max) : v0;   // 真机：dpr 吸附到物理像素
    const changed = v !== this._scroll.top;
    this._scroll.top = v;
    const g = this._gate;
    if (g) { g.writes += 1; if (changed) g.writeChanges += 1; }
    if (changed && this._q) this._q.push(this);            // 真实浏览器：scroll 不在赋值栈里同步派发，由 pump 前 flush
    else if (changed) this.dispatchEvent({ type: "scroll", target: this });
  }
  scrollTo(arg) { this.scrollTop = (arg && typeof arg === "object") ? Number(arg.top) || 0 : Number(arg) || 0; }
  scrollBy(arg) { const d = (arg && typeof arg === "object") ? Number(arg.top) || 0 : Number(arg) || 0; this.scrollTop += d; }
  scrollIntoView(arg) {
    const block = arg && typeof arg === "object" ? (arg.block || "start") : "start";
    let sc = this.parentElement;
    while (sc && sc._overflowY !== "auto" && sc._overflowY !== "scroll") sc = sc.parentElement;
    if (!sc) return;
    const scRect = sc.getBoundingClientRect();
    const r = this.getBoundingClientRect();
    const height = r.height || (r.bottom - r.top);
    const top = sc.scrollTop + r.top - scRect.top;
    const view = sc.clientHeight;
    let want;
    if (block === "center") want = top - (view - height) / 2;
    else if (block === "end") want = top - (view - height);
    else if (block === "nearest") { const cur = sc.scrollTop; want = top < cur ? top : (top + height > cur + view ? top + height - view : cur); }
    else want = top;
    want = Math.max(0, Math.min(Math.max(0, sc.scrollHeight - sc.clientHeight), want));
    Object.getOwnPropertyDescriptor(ElementStub.prototype, "scrollTop").set.call(sc, want);   // 原生滚动：不经过我方 JS 写层
  }
  get childNodes() { const out = this.children.slice(); if (this._text) out.unshift({ nodeType: 3, nodeValue: this._text }); return out; }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }
  get innerHTML() { return this._text; }
  set innerHTML(v) { this._text = String(v); }
  get lastElementChild() { return this.children.length ? this.children[this.children.length - 1] : null; }
  get firstElementChild() { return this.children.length ? this.children[0] : null; }
  setAttribute(k, v) { this._attrs.set(k, String(v)); if (k === "id") this.id = String(v); if (k === "class") this.className = String(v); }
  getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
  removeAttribute(k) { this._attrs.delete(k); if (k === "id") this.id = ""; }
  hasAttribute(k) { return this._attrs.has(k); }
  toggleAttribute(k, on) { if (on) this._attrs.set(k, ""); else this._attrs.delete(k); return this._attrs.has(k); }
  appendChild(child) { if (child.parentElement) child.parentElement.removeChild(child); child.parentElement = this; markConnected(child, true); this.children.push(child); return child; }
  insertBefore(child, ref) { this.appendChild(child); if (ref) { const i = this.children.indexOf(child); const j = this.children.indexOf(ref); if (i >= 0 && j >= 0) { this.children.splice(i, 1); this.children.splice(j, 0, child); } } return child; }
  removeChild(child) { const i = this.children.indexOf(child); if (i >= 0) this.children.splice(i, 1); child.parentElement = null; markConnected(child, false); return child; }
  remove() { if (this.parentElement) this.parentElement.removeChild(this); else markConnected(this, false); }
  contains(other) { let n = other; while (n) { if (n === this) return true; n = n.parentElement; } return false; }
  closest(sel) { let n = this; while (n) { if (n instanceof ElementStub && matches(n, sel)) return n; n = n.parentElement; } return null; }
  matches(sel) { return matches(this, sel); }
  querySelector(sel) { const s = String(sel).trim(); if (s.startsWith(":scope > ")) { const sub = s.slice(9); return this.children.find((c) => matches(c, sub)) || null; } return descendants(this).find((e) => matches(e, s)) || null; }
  querySelectorAll(sel) { const s = String(sel).trim(); if (s.startsWith(":scope > ")) { const sub = s.slice(9); return this.children.filter((c) => matches(c, sub)); } return descendants(this).filter((e) => matches(e, s)); }
  getElementsByTagName() { return []; }
  getBoundingClientRect() { return this._rect; }
  addEventListener(type, fn) { const l = this._lis.get(type) || []; l.push(fn); this._lis.set(type, l); }
  removeEventListener(type, fn) { const l = this._lis.get(type) || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }
  dispatchEvent(ev) {
    const e = ev || {};
    if (this._gate && e.type === "scroll" && !this._gate.inFlush) this._gate.syntheticScrolls += 1;   // 门禁侧自记：合成 scroll（原 announceCount）
    if (this._cm && e.type === "scroll") this._cm("dispatch");   // 成本模型：合成 scroll 同步重入官方 handler（真机 11~17ms）

    for (const fn of (this._lis.get(e.type) || []).slice()) fn.call(this, { preventDefault() {}, stopPropagation() {}, ...e, target: e.target || this, currentTarget: this });
    return true;
  }
  click() { this.dispatchEvent({ type: "click", target: this }); }
  focus() {}
}

function buildSandbox() {
  const ALL = [];
  const micro = [];
  let dpr = 1;
  let vcost = 0;
  /** 门禁侧自测计数（产品已无任何探针）：fake DOM 写/读/测量/合成事件都在这里数。 */
  const gate = {
    writes: 0, writeChanges: 0, attempts: 0, rects: 0, syntheticScrolls: 0, frames: 0,
    frameDurations: [], frameWrites: [], frameReads: [], inFlush: false,
    reset() { this.writes = 0; this.writeChanges = 0; this.attempts = 0; this.rects = 0; this.syntheticScrolls = 0; this.frames = 0; this.frameDurations = []; this.frameWrites = []; this.frameReads = []; },
  };
  const costModel = { read: 0, style: 0, dispatch: 0, rect: 0, flush: 0 };   // flush：写后同帧读 ⇒ 强制布局（真机 15ms 级）
  let vreads = 0;
  const hit = (k) => { if (k === "read") vreads += 1; vcost += costModel[k] || 0; };
  const scrollQ = [];
  let clock = 0;
  let reduced = false;
  const rafQ = [];
  const make = (tag) => {
    const el = new ElementStub(tag, ALL);
    el._q = scrollQ;
    el._cm = hit;
    el._gate = gate;
    el._snap = (v) => (dpr === 1 ? v : Math.round(v * dpr) / dpr);
    const st = el.style, orig = st.setProperty;
    st.setProperty = (k, v) => { hit("style"); el._dirty = true; return orig.call(st, k, v); };   // 成本模型：样式写（脏布局）
    let maxH = "";
    Object.defineProperty(st, "maxHeight", { get: () => maxH, set: (v) => { hit("style"); maxH = v; el._dirty = true; } });
    const origRect = el.getBoundingClientRect.bind(el);
    el.getBoundingClientRect = (...a) => { hit("rect"); gate.rects += 1; return origRect(...a); };   // 成本模型：几何测量（pinTick 的主要成本；门禁侧记 rect 次数）
    return el;
  };
  const documentStub = {
    body: null, documentElement: null, head: null,
    createElement: (t) => make(t),
    createTextNode: () => ({ textContent: "" }),
    getElementById: () => null,
    querySelector: (sel) => ALL.find((e) => e.isConnected && matches(e, sel)) || null,
    querySelectorAll: (sel) => ALL.filter((e) => e.isConnected && matches(e, sel)),
    getElementsByTagName: () => [],
    addEventListener() {}, removeEventListener() {}, contains: () => true,
  };
  const body = make("body");
  const html = make("html");
  documentStub.body = body; documentStub.documentElement = html; documentStub.head = make("head");
  html.appendChild(body);
  const win = {
    __ModuleLoader__: { load: (def) => { win.__captured = def.factory; } },
    addEventListener() {}, removeEventListener() {},
    requestAnimationFrame: (fn) => { rafQ.push(fn); return rafQ.length; },
    cancelAnimationFrame: () => {},
    getComputedStyle: (el) => ({ overflowY: (el && el._overflowY) || "visible", overflowX: "visible", display: "block", visibility: "visible", opacity: "1", animationName: "none", animationDuration: "0s" }),
    matchMedia: () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} }),
    innerHeight: 800, innerWidth: 1200, devicePixelRatio: 1,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { href: "http://127.0.0.1:3080/" },
  };
  const sandbox = {
    window: win, document: documentStub, console,
    performance: { now: () => clock + vcost },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    queueMicrotask: (fn) => { micro.push(fn); },
    getComputedStyle: win.getComputedStyle,
    localStorage: win.localStorage,
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    Element: ElementStub, HTMLElement: ElementStub, Node: NodeStub, Event: class {}, CustomEvent: class {},
    navigator: { userAgent: "node" }, Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Error, Promise, Symbol, WeakMap, WeakSet, Map, Set, isFinite, isNaN, parseInt, parseFloat,
  };
  sandbox.globalThis = sandbox;
  win.document = documentStub;
  vm.createContext(sandbox);
  const flushScroll = () => { let guard = 0; while (scrollQ.length && guard < 200) { guard += 1; const q = scrollQ.splice(0, scrollQ.length); gate.inFlush = true; try { for (const el of q) el.dispatchEvent({ type: "scroll", target: el }); } finally { gate.inFlush = false; } } };
  const pump = (frames, step = 16.7) => {
    for (let i = 0; i < frames; i += 1) {
      flushScroll();                       // 帧开始前先派发上一批 scroll（浏览器语义）
      clock += step;
      const v0 = vcost, w0 = gate.writeChanges, r0 = vreads;
      const q = rafQ.splice(0, rafQ.length);
      for (const fn of q) fn(clock);
      gate.frames += 1;
      gate.frameDurations.push(+(vcost - v0).toFixed(3));   // 门禁侧帧耗时（成本模型量纲，替代内部 tickSamples）
      gate.frameWrites.push(gate.writeChanges - w0);
      gate.frameReads.push(vreads - r0);
    }
  };
  // 原生/浏览器滚动：绕过我方写层，且随后立刻派发 scroll（模拟"原生滚完就来事件"）
  const protoSet = (el, v) => { gate.attempts += 1; Object.getOwnPropertyDescriptor(ElementStub.prototype, "scrollTop").set.call(el, v); flushScroll(); };
  /** 夹具侧"官方写"：记一次尝试，再交给产品写层（被吸收也算一次尝试）。 */
  const officialWrite = (el, v) => { gate.attempts += 1; el.scrollTop = v; return el.scrollTop; };
  /** 门禁侧"该元素的落地写次数"（原 writeCount 口径）：包住当前实例/prototype 的 scrollTop setter。 */
  const writeBoxes = new WeakMap();
  const countWritesOn = (el) => {
    if (writeBoxes.has(el)) return writeBoxes.get(el);
    const box = { n: 0 };
    const d = Object.getOwnPropertyDescriptor(el, "scrollTop");
    const pd = Object.getOwnPropertyDescriptor(ElementStub.prototype, "scrollTop");
    const src = (d && typeof d.get === "function" && typeof d.set === "function") ? d : pd;
    Object.defineProperty(el, "scrollTop", { configurable: true, get() { return src.get.call(el); }, set(v) { box.n += 1; src.set.call(el, v); } });
    writeBoxes.set(el, box);
    return box;
  };
  const flushMicro = () => { let guard = 0; while (micro.length && guard < 100) { guard += 1; const q = micro.splice(0, micro.length); for (const fn of q) fn(); } };
  win.devicePixelRatio = 1;
  return { sandbox, win, document: documentStub, body, html, ALL, pump, protoSet, officialWrite, countWritesOn, gate, flushMicro, flushScroll, setDpr: (v) => { dpr = v; win.devicePixelRatio = v; }, setCostModel: (m) => Object.assign(costModel, m), reads: () => vreads, setReduced: (v) => { reduced = !!v; }, make };
}

function load(sourcePath, hook, patches) {
  let source = readFileSync(sourcePath, "utf8");
  for (const p of patches || []) {
    assert.ok(source.includes(p.from), "反补丁没匹配上：" + p.from.slice(0, 60));
    source = source.replace(p.from, p.to);
  }
  const anchor = "exports.apply = apply;";
  assert.ok(source.includes(anchor), "找不到 exports.apply 锚点");
  source = source.replace(anchor, hook + "\n" + anchor);
  const env = buildSandbox();
  vm.runInContext(source, env.sandbox, { filename: sourcePath });
  assert.ok(env.win.__captured, "客户端 bundle 没有注册 factory");
  env.win.__captured(REACT_REQUIRE);
  return env;
}

function scene(env) {
  const scroller = env.make("div");
  scroller._overflowY = "auto";
  scroller.scrollHeight = 5000; scroller.clientHeight = 600;
  scroller._rect = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600, x: 0, y: 0 };
  const flow = env.make("div");
  flow.setAttribute("data-chat-flow", "");
  scroller.appendChild(flow);
  env.body.appendChild(scroller);
  const row = env.make("div");
  row.setAttribute("data-chat-flow-kind", "user");
  row.setAttribute("data-chat-turn", "1");
  row._docTop = 1000;
  row.getBoundingClientRect = () => { const top = row._docTop - scroller.scrollTop; return { top, bottom: top + 40, left: 0, right: 800, width: 800, height: 40, x: 0, y: top }; };
  flow.appendChild(row);
  return { scroller, flow, row };
}

/** 走到"writer=us / goal=tail / 已贴底 / 基准正确"：读者滚到末端 → onMainScroll 重新武装（B2 复位基准）。 */
function atFloorFollowing(env, scroller, T, floor) {
  scroller.scrollTop = 0;
  T.mainFollowTick(16.667);
  T.input({ type: "wheel", target: scroller });     // 读者接管
  env.protoSet(scroller, floor);                    // 浏览器/读者的滚动（不经写层）
  env.pump(1);                                      // onMainScroll → rearm
}
function pass(name) { console.log("  PASS  " + name); }

/* ------------------------------------------------ 主场景（候选） -- */
function s1AndI(mode) {
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);
  T.setPinRows([row]);
  atFloorFollowing(env, scroller, T, FLOOR);
  assert.equal(T.writer(), "us"); assert.equal(T.goal(), "tail");
  const bar = env.document.querySelector("[data-dshsf-pin]");
  assert.ok(bar, "置顶条没建出来");
  bar.click();
  assert.equal(T.writer(), "us"); assert.equal(T.goal(), "element"); assert.equal(T.isNav(), true);
  let pulledBack = false;
  for (let i = 0; i < 200; i += 1) {
    env.officialWrite(scroller, FLOOR);                           // 官方贴底写：普通赋值，走候选写层（门禁侧记尝试）
    if (mode === "io") { if (i % 3 === 0) scroller.scrollBy(0, 0); }   // 探针 I：零位移外来写不得打断/拉动我方导航
    if (scroller.scrollTop > T.wrote() + 0.5) pulledBack = true;
    env.pump(1);
    if (!T.isNav() && Math.abs(scroller.scrollTop - PINWANT) <= 0.5) break;
  }
  assert.equal(pulledBack, false, mode + "：被官方贴底写拉回");
  assert.ok(Math.abs(scroller.scrollTop - PINWANT) <= 0.5, mode + "：final=" + scroller.scrollTop);
  assert.equal(T.writer(), "us");
  assert.equal(T.goal(), "none");
  // C8 门禁侧自测：releaseBy/snapBlocked 计数已删 ⇒ 「官方写尝试确实发生 + 全程 writer=us + 未被拉回」等价覆盖。
  assert.ok(env.gate.attempts > 0, "夹具确实在滑行途中模拟了官方贴底写");
  const rec = { final: Math.round(scroller.scrollTop * 100) / 100, attempts: env.gate.attempts, writes: env.gate.writeChanges, goal: T.goal() };
  // 停在中途（goal=none）：官方贴底写现在**被吸收**（除官方档外全接管）；"回尾"改由「出现你新发的消息」负责（见 probe-follow F5）
  assert.ok(Math.abs(scroller.scrollTop - PINWANT) <= 0.5, "停住时应停在我方目标");
  for (let i = 0; i < 5; i += 1) { scroller.scrollTop = FLOOR; env.pump(1); }
  assert.equal(T.goal(), "none", "goal=none 收到官方贴底写 ⇒ 吸收，不采纳为回尾");
  for (let i = 0; i < 120; i += 1) { T.ensureTickLoop(); env.pump(1); }
  assert.ok(Math.abs(scroller.scrollTop - PINWANT) <= 0.5, "吸收后必须仍停在我方目标：" + scroller.scrollTop);
  assert.equal(scroller.scrollTop > PINWANT + 1, false, "不得被拽回底部");
  return rec;
}
function probeC(src, hook, clicked) {                    // 官方保位写（非 floor、普通赋值）：无输入 ⇒ 保位；有 click ⇒ 导航
  const env = load(src, hook, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  if (clicked && typeof T.click === "function") T.click({ type: "click", target: env.body });
  scroller.scrollTop = 4350;                       // 官方保位写
  const readback = scroller.scrollTop;
  env.flushMicro();
  const afterMicro = { st: Math.round(scroller.scrollTop), goal: T.goal(), nav: T.isNav() };
  scroller.scrollHeight = 5300;                    // floor 4700
  T.ensureTickLoop();
  env.pump(300);
  return { readback, afterMicro, final: Math.round(scroller.scrollTop), writer: T.writer(), goal: T.goal() };
}
function probeH2(patches) {
  const env = load(CAND, HOOK_C, patches);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  scroller.scrollTop = 0;
  T.mainFollowTick(16.667);
  T.writeTop(scroller, 8);                         // 陈旧基准 = 8
  T.input({ type: "wheel", target: scroller });    // 读者接管
  env.protoSet(scroller, FLOOR);                   // 读者滚到末端
  env.pump(1);
  const wrote = Math.round(T.wrote());
  scroller.scrollTop = FLOOR;                      // 官方贴底写
  return { afterRearmWrote: wrote, final: Math.round(scroller.scrollTop) };
}

function probeM1(patches) {
  const env = load(CAND, HOOK_C, patches);
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  env.setReduced(true);
  T.navigate({ kind: "element", el: row, instant: true });
  // C8：lastNav 诊断快照已删 ⇒ 用行为断言「reduced-motion 下 instant 导航当帧到位、不留 nav」。
  return { final: Math.round(scroller.scrollTop), nav: T.isNav(), writer: T.writer() };
}

function probeM2(patches) {
  const env = load(CAND, HOOK_C, patches);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  scroller.scrollTop = 0;
  T.mainFollowTick(16.667);
  T.rearm();   // 新语义：首次接管若不在末端 ⇒ reader；这里要测"翻页键是否交权"，先建立 us
  T.input({ type: "keydown", key: "PageDown", target: env.body });
  return { writer: T.writer() };
}

function probeM3(patches) {
  const env = load(CAND, HOOK_C, patches);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  scroller.scrollTop = 0;
  T.mainFollowTick(16.667);
  T.rearm();   // 同上：先建立 us 再测写层异常
  let n = 0;
  Object.defineProperty(scroller, "clientHeight", { configurable: true, get() { n += 1; if (n === 2) throw new Error("boom"); return 600; } });   // 第 1 次是写层读 from，第 2 次才是 absorbTop 内的判据
  let threw = null;
  try { scroller.scrollTop = 100; } catch (err) { threw = String((err && err.message) || err); }
  return { threw, pos: Math.round(scroller.scrollTop) };
}

/* ------------------------------------------------ live 负向对照（隔离） -- */
function liveControl() {
  const env = load(LIVE, HOOK_L, []);
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);
  T.setPinRows([row]);
  scroller.scrollTop = 0;
  T.mainFollowTick(16.667);
  const ownScene = T.mainScroller() === scroller;   // M4：live 必须操作自己的场景
  env.protoSet(scroller, FLOOR);
  env.pump(2);
  const bar = env.document.querySelector("[data-dshsf-pin]");
  assert.ok(bar, "live 置顶条没建出来");
  bar.click();
  for (let i = 0; i < 200; i += 1) { scroller.scrollTop = FLOOR; env.pump(1); }   // 普通赋值，走 live 自身写层
  return { ownScene, final: Math.round(scroller.scrollTop), target: PINWANT };
}

/* ---- task-8：新律定量探针（A/B/C）。"前"= r2 旧律（解析式/小模拟器，与 r2 源码同构） ---- */
const TAU = -16.667 / Math.log(1 - 0.15 * 16.667 / 16);
const oldRawStep = (gap, dt) => Math.max(1, gap * (1 - Math.exp(-dt / TAU)));                 // r2：max(minStep, 指数律)
const oldStepWithCap = (gap, dt, capPx) => (capPx > 0 ? Math.min(capPx, oldRawStep(gap, dt)) : oldRawStep(gap, dt));
function oldSteadyGap(capPx, grow) {                                                          // r2 跟一个每帧长 grow 的目标：稳态 gap
  let gap = 0, max = 0;
  for (let i = 0; i < 600; i += 1) {
    gap += grow;
    gap -= oldStepWithCap(gap, 16.667, capPx);
    if (i > 250) max = Math.max(max, gap);
  }
  return +max.toFixed(2);
}
function probeT8A(accel) {                                                                      // A 大块到达：gap 一次跳到 600
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);
  T.setPinRows([]);
  T.setState({ followMaxAccel: accel });                      // 显式传：首帧数值由 DEFAULTS 算，不吃隐式默认
  atFloorFollowing(env, scroller, T, FLOOR);
  row._docTop = FLOOR - 600 + 12;                    // want = 3800 ⇒ gap 600（一次性导航：不设追赶上限）
  T.navigate({ kind: "element", el: row });
  env.pump(1);
  const navFirst = +(FLOOR - scroller.scrollTop).toFixed(2);
  let navFrames = 1;
  while (T.isNav() && navFrames < 900) { env.pump(1); navFrames += 1; }
  const env2 = load(CAND, HOOK_C, []);
  const T2 = env2.win.__sfTest;
  const sc2 = scene(env2).scroller;
  T2.setPinRows([]);
  T2.setState({ followMaxAccel: accel });
  atFloorFollowing(env2, sc2, T2, FLOOR);
  sc2.scrollHeight = 5600;                           // floor 5000 ⇒ gap 600（跟随：上限 480px/s）
  T2.ensureTickLoop();
  env2.pump(1);
  const folFirst = +(sc2.scrollTop - FLOOR).toFixed(2);
  let folFrames = 1;
  while (Math.abs(sc2.scrollHeight - sc2.clientHeight - sc2.scrollTop) > 0.5 && folFrames < 1200) { env2.pump(1); folFrames += 1; }
  return { navFirst, navFrames, folFirst, folFrames, beforeNav: +oldStepWithCap(600, 16.667, 0).toFixed(2), beforeFol: +oldStepWithCap(600, 16.667, 8).toFixed(2) };
}
function probeT8B(patches) {                                                                    // B 小窗长高 8.4px/帧（≈504px/s）
  const env = load(CAND, HOOK_C, patches || []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  let firstStep = null, steady = 0;
  for (let i = 0; i < 300; i += 1) {
    scroller.scrollHeight += 8.4;
    if (i === 0) T.ensureTickLoop();
    const before = scroller.scrollTop;
    env.pump(1);
    if (i === 0) firstStep = +(scroller.scrollTop - before).toFixed(2);
    if (i > 150) steady = Math.max(steady, (scroller.scrollHeight - scroller.clientHeight) - scroller.scrollTop);
  }
  return { firstStep, steadyGap: +steady.toFixed(2) };
}
function probeT8C() {                                                                           // C 回归
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);
  T.setPinRows([row]);
  atFloorFollowing(env, scroller, T, FLOOR);
  env.document.querySelector("[data-dshsf-pin]").click();      // 静置后点置顶（帧循环本来停着）
  env.pump(1);
  const pinFirst = +(FLOOR - scroller.scrollTop).toFixed(2);
  env.pump(400);
  const parked = +scroller.scrollTop.toFixed(2);
  const fakeBtn = env.make("button"); fakeBtn.setAttribute("class", "_toBottomBtn");
  T.toBottomClick({ target: fakeBtn });                        // 静置后点回底
  env.pump(1);
  const backFirst = +(scroller.scrollTop - parked).toFixed(2);
  env.pump(400);
  const backFinal = +scroller.scrollTop.toFixed(2);
  const holder = env.make("div"); holder.setAttribute("data-conversation-session", "s1"); env.body.appendChild(holder);
  T.syncSession();                                             // 第一次只记 key
  const pos0 = scroller.scrollTop, mv0 = T.moves();
  holder.setAttribute("data-conversation-session", "s2");
  T.syncSession();                                             // 会话边界
  env.pump(5);
  const switchPx = +(scroller.scrollTop - pos0).toFixed(2), switchWrites = T.moves() - mv0;
  T.input({ type: "wheel", target: scroller });                // 读者优先
  const pos1 = scroller.scrollTop, mv1 = T.moves();
  env.pump(10);
  const readerPx = +(scroller.scrollTop - pos1).toFixed(2), readerWrites = T.moves() - mv1;
  return { pinFirst, parked, backFirst, backFinal, switchPx, switchWrites, readerPx, readerWrites,
    beforeFirst: +oldStepWithCap(FLOOR - PINWANT, 16.667, 0).toFixed(2) };
}

function probeT8D() {                                                             // D 退化性：a→∞ + vFeed=0 ⇒ 旧律
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  T.setState({ followMaxAccel: 1e9, followMaxSpeed: 480 });
  atFloorFollowing(env, scroller, T, FLOOR);
  scroller.scrollHeight = 5600;                      // gap 600（跟随 ⇒ 旧律 cap 8px/帧 生效）
  T.ensureTickLoop();
  env.pump(1);
  const followStep = +(scroller.scrollTop - FLOOR).toFixed(3);
  const env2 = load(CAND, HOOK_C, []);
  const T2 = env2.win.__sfTest;
  const s2 = scene(env2);
  T2.setPinRows([]);
  T2.setState({ followMaxAccel: 1e9 });
  atFloorFollowing(env2, s2.scroller, T2, FLOOR);
  s2.row._docTop = FLOOR - 600 + 12;                 // 一次性导航 ⇒ 旧律不设上限
  T2.navigate({ kind: "element", el: s2.row });
  env2.pump(1);
  const navStep = +((FLOOR - s2.scroller.scrollTop).toFixed(3));
  return { followStep, navStep, expectFollow: +oldStepWithCap(600, 16.667, 8).toFixed(3), expectNav: +oldStepWithCap(600, 16.667, 0).toFixed(3) };
}

/* ---- task-10：B1 切会话 / B2 官方档位 / B3 页面级 slot 幂等 ---- */
function probeSession(order) {                                                               // B1
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const a = scene(env);
  T.setPinRows([a.row]);
  atFloorFollowing(env, a.scroller, T, FLOOR);
  assert.equal(T.writer(), "us");
  const holder = env.make("div"); holder.setAttribute("data-conversation-session", "A"); env.body.appendChild(holder);
  T.syncSession();                                    // 记 A
  const scB = env.make("div");
  scB._overflowY = "auto"; scB.scrollHeight = 300; scB.clientHeight = 600;
  scB._rect = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600, x: 0, y: 0 };
  const flowB = env.make("div"); flowB.setAttribute("data-chat-flow", ""); scB.appendChild(flowB);
  const rowB = env.make("div"); rowB.setAttribute("data-chat-flow-kind", "user"); rowB.setAttribute("data-chat-turn", "2");
  rowB._docTop = 0;
  rowB.getBoundingClientRect = () => ({ top: rowB._docTop - scB.scrollTop, bottom: rowB._docTop - scB.scrollTop + 40, left: 0, right: 800, width: 800, height: 40, x: 0, y: 0 });
  flowB.appendChild(rowB);
  holder.setAttribute("data-conversation-session", "B");
  T.setPinRows([rowB]);
  a.scroller.remove();                                // 会话 A 卸载
  env.body.appendChild(scB);                          // 会话 B 挂载（视图在顶部）
  if (order === "sync-first") { T.syncSession(); T.ensureTickLoop(); env.pump(1); }
  else { T.ensureTickLoop(); env.pump(1); T.syncSession(); }
  const mv0 = T.moves(), pos0 = scB.scrollTop;
  for (let i = 0; i < 60; i += 1) { scB.scrollHeight += 40; T.ensureTickLoop(); env.pump(1); }   // 内容逐步挂载
  const writes = T.moves() - mv0, moved = +(scB.scrollTop - pos0).toFixed(2);
  const floor0 = scB.scrollHeight - scB.clientHeight;
  env.protoSet(scB, floor0);                          // 正向对照：官方把视图放到末端
  T.ensureTickLoop(); env.pump(1);
  const reWriter = T.writer(), reGoal = T.goal();
  const pos1 = scB.scrollTop;
  scB.scrollHeight += 200;                            // 再长高 200px
  T.ensureTickLoop(); env.pump(120);
  return { order, writes, moved, floor0, reWriter, reGoal, followed: +(scB.scrollTop - pos1).toFixed(2), atEnd: Math.abs(scB.scrollHeight - scB.clientHeight - scB.scrollTop) <= 0.5 };
}
function probeMode() {                                                                       // B2
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);
  T.setPinRows([row]);
  atFloorFollowing(env, scroller, T, FLOOR);
  const winEl = env.make("div"); winEl.setAttribute("data-dshsf-window", "reasoning");
  winEl.scrollHeight = 1000; winEl.clientHeight = 200;
  scroller.appendChild(winEl);
  T.addWindow(winEl);
  T.ensureTickLoop(); env.pump(200);
  winEl.dispatchEvent({ type: "wheel", target: winEl }); env.protoSet(winEl, 0);               // 小窗落后 ⇒ 回底按钮应可见
  T.ensureTickLoop(); env.pump(2);
  const jumpEl = winEl.querySelector(":scope > [data-dshsf-jump]");
  const fold = { pin: env.document.querySelector("[data-dshsf-pin]").hasAttribute("data-dshsf-visible"), jump: jumpEl.hasAttribute("data-dshsf-visible") };
  T.setState({ mode: "standard" });                                                           // 选官方档位
  const mv0 = T.moves(), pos0 = scroller.scrollTop;
  for (let i = 0; i < 30; i += 1) { scroller.scrollHeight += 10; T.ensureTickLoop(); env.pump(1); }
  const std = { writes: T.moves() - mv0, moved: +(scroller.scrollTop - pos0).toFixed(2),
    pin: env.document.querySelector("[data-dshsf-pin]").hasAttribute("data-dshsf-visible"),
    jump: jumpEl.hasAttribute("data-dshsf-visible"),
    gate: env.document.documentElement.hasAttribute("data-dshsf-jumpgate"),
    mode: T.mode() };
  T.setState({ mode: "fold" });                                                               // 切回 fold
  T.ensureTickLoop(); env.pump(300);
  const floor1 = scroller.scrollHeight - scroller.clientHeight;
  return { fold, std, back: { writer: T.writer(), goal: T.goal(), moved: +(scroller.scrollTop - pos0).toFixed(2), floor: floor1, atEnd: Math.abs(floor1 - scroller.scrollTop) <= 0.5 } };
}
function probeSlots() {                                                                      // B3
  const env = load(CAND, HOOK_C, []);
  const registry = [];
  const slots = {
    inject: (name, cb) => { const d = cb(); return () => { if (typeof d === "function") d(); }; },
    register: (spec, comp) => {
      registry.push({ slot: spec.name, id: spec.id, order: spec.order, comp });
      return () => { const i = registry.findIndex((r) => r.slot === spec.name && r.id === spec.id); if (i >= 0) registry.splice(i, 1); };
    },
  };
  const ctx = {
    effect: (fn) => { const d = fn(); return typeof d === "function" ? d : () => {}; },
    inject: (deps, cb) => cb({
      locale: { bind: () => (key) => key },
      configForms: { get: () => ({ getSnapshot: () => ({ status: "loading", value: undefined, writable: false }), subscribe: () => () => {}, set: async () => false }) },
    }),
    slots,
  };
  const applyOnce = () => { env.win.__captured(REACT_REQUIRE).apply(ctx); };
  applyOnce();
  const first = registry.filter((r) => r.slot === "settings.general.item").length;
  applyOnce();                                        // 热重载：同一页面连续 apply 两次（旧实例的 effect disposer 不会被调到）
  const second = registry.filter((r) => r.slot === "settings.general.item").length;
  const items = registry.filter((r) => r.slot === "settings.general.item").map((r) => ({ id: r.id, order: r.order }));
  const sections = registry.filter((r) => r.slot === "settings.section").length;
  return { first, second, items, sections, total: registry.length };
}

/* ---- task-12：接管主容器全部 JS 写（先落地 → 微任务倒回 → 平滑滑过去） ---- */
function probeW1(src, hook) {                                  // 读回正确性 + 微任务倒回 + 设目标
  const env = load(src, hook, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  const from = scroller.scrollTop;
  if (typeof T.click === "function") T.click({ type: "click", target: env.body });   // 真实输入：这次写按"导航"分类（r5 无此位，跳过）
  scroller.scrollTop = 1200;                                   // 官方式写：写完立刻读回
  const readback = scroller.scrollTop;
  const beforeMicro = { st: scroller.scrollTop, goal: T.goal(), nav: T.isNav() };
  env.flushMicro();
  const afterMicro = { st: scroller.scrollTop, goal: T.goal(), nav: T.isNav() };
  return { from, readback, beforeMicro, afterMicro };
}
function probeW2(src, hook, defaults) {                        // 非 floor 外来写（us）⇒ 接管并平滑滑到落点
  const env = load(src, hook, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  if (defaults) T.setState({ followMaxAccel: defaults.followMaxAccel });   // 显式传：首帧数值由 DEFAULTS 算，不吃隐式默认（before 对照只比信息、无断言）
  atFloorFollowing(env, scroller, T, FLOOR);
  if (typeof T.click === "function") T.click({ type: "click", target: env.body });   // 真实输入 ⇒ 导航
  scroller.scrollTop = 1200;
  env.flushMicro();
  T.ensureTickLoop();
  const st0 = scroller.scrollTop;
  env.pump(1);
  const first = +(st0 - scroller.scrollTop).toFixed(2);
  let frames = 1;
  while (Math.abs(scroller.scrollTop - 1200) > 0.5 && frames < 900) { env.pump(1); frames += 1; }
  return { first, frames, final: +scroller.scrollTop.toFixed(2), writer: T.writer(), goal: T.goal() };
}
function probeW3() {                                           // floor 写：us 吸收 / reader 也吞掉（除官方档外全接管）
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  scroller.scrollHeight = 5300;                                // floor 4700
  T.ensureTickLoop(); env.pump(300);
  const at = scroller.scrollTop;
  env.officialWrite(scroller, 4700);                           // us + 贴底写 ⇒ 吸收（门禁侧记"尝试"）
  env.flushMicro();
  const usSt = scroller.scrollTop;
  T.input({ type: "wheel", target: scroller });                // 读者接管
  env.protoSet(scroller, 4600);
  const w0 = env.gate.writeChanges;
  env.officialWrite(scroller, 4700);                           // reader + 贴底写 ⇒ 也吞掉（全接管后）
  env.flushMicro();
  return { at, usSt, readerLanded: env.gate.writeChanges - w0, readerSt: scroller.scrollTop };
}
function probeW4() {                                           // reader + 非 floor 写 ⇒ 原样放行、我方零写
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  T.input({ type: "wheel", target: scroller });
  const mv0 = T.moves();
  scroller.scrollTop = 1200;
  const readback = scroller.scrollTop;
  env.flushMicro();
  const st = scroller.scrollTop;
  env.pump(10);
  return { readback, st, writes: T.moves() - mv0, goal: T.goal(), writer: T.writer() };
}
function probeW5() {                                           // 四种对齐：产品函数 vs 独立期望
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  scroller.scrollTop = 0;
  T.mainFollowTick(16.667);
  T.rearm();
  scroller.scrollTop = 0;
  const view = scroller.clientHeight;
  const mk = (docTop, h) => {
    const el = env.make("div");
    el.getBoundingClientRect = () => { const top = docTop - scroller.scrollTop; return { top, bottom: top + h, left: 0, right: 800, width: 800, height: h, x: 0, y: top }; };
    return el;
  };
  const out = [];
  for (const [name, docTop, h, block] of [
    ["start/上方", 1000, 40, "start"], ["center/上方", 1000, 40, "center"], ["end/上方", 1000, 40, "end"],
    ["nearest/上方", 1000, 40, "nearest"], ["nearest/完全可见", 100, 40, "nearest"], ["nearest/下方", 700, 40, "nearest"],
    ["start/缺省", 250, 120, undefined],
  ]) {
    const got = +T.intoViewTarget(mk(docTop, h), block).toFixed(2);
    const cur = scroller.scrollTop;                            // 0
    let want;
    if (block === "nearest") want = docTop < cur ? docTop : (docTop + h > cur + view ? docTop + h - view : cur);
    else if (block === "center") want = docTop - (view - h) / 2;
    else if (block === "end") want = docTop - (view - h);
    else want = docTop;
    out.push({ name, block: block || "start", got, want: +want.toFixed(2) });
  }
  return out;
}
function probeW6() {                                           // 端到端 scrollIntoView({block:center})
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);                        // row docTop=1000, h=40
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  T.click({ type: "click", target: env.body });                 // 真实输入 ⇒ 这次 scrollIntoView 算导航
  row.scrollIntoView({ block: "center" });
  const landed = scroller.scrollTop;
  env.flushMicro();
  const reverted = scroller.scrollTop, goal = T.goal(), px = T.goalPos();
  T.ensureTickLoop();
  const want = 1000 - (600 - 40) / 2;                          // 720
  let frames = 0;
  while (Math.abs(scroller.scrollTop - want) > 0.5 && frames < 900) { env.pump(1); frames += 1; }
  return { landed, reverted, goal, px, final: +scroller.scrollTop.toFixed(2), want, frames };
}

function probeStreamJump() {                                    // task-13 证据 3：流式中点轮次跳转
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  T.click({ type: "click", target: env.body });                // 真实点击 ⇒ 导航位
  scroller.scrollTop = 1200;                                   // 官方那一笔（内容同时还在长）
  env.flushMicro();
  const reverted = scroller.scrollTop, goal = T.goal();
  T.ensureTickLoop();
  let frames = 0;
  while (T.isNav() && frames < 600) { scroller.scrollHeight += 8.4; T.ensureTickLoop(); env.pump(1); frames += 1; }
  const st1 = scroller.scrollTop;
  for (let i = 0; i < 60; i += 1) { scroller.scrollHeight += 8.4; T.ensureTickLoop(); env.pump(1); }   // 继续流式
  return { reverted, goal, st1: +st1.toFixed(2), st: +scroller.scrollTop.toFixed(2), floor: scroller.scrollHeight - scroller.clientHeight, writer: T.writer(), finalGoal: T.goal(), frames };
}
function probePreserve() {                                     // task-14 证据 2：保位写（位移可由同期布局变化解释）
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  env.pump(2);                                                 // 让帧基线落定（baseSt=4400 baseSh=5000）
  const st0 = scroller.scrollTop, sh0 = scroller.scrollHeight;
  scroller.scrollHeight += 300;                                // 同期布局变化：+300（floor 4400→4700）
  scroller.scrollTop = 4698;                                   // 官方保位写：Δst=298 ≈ Δsh=300（ε=2 内）
  env.flushMicro();
  const afterWrite = { st: scroller.scrollTop, goal: T.goal(), writer: T.writer() };
  scroller.scrollHeight += 500;                                // 之后继续流式
  T.ensureTickLoop(); env.pump(400);
  return { st0, sh0, afterWrite, final: Math.round(scroller.scrollTop), floor: scroller.scrollHeight - scroller.clientHeight, goal: T.goal() };
}
function probeAsyncJump() {                                    // task-14 证据 1（关键）：输入位过期后的异步跳转
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  env.pump(2);
  T.click({ type: "click", target: env.body });                // 用户点了轮次（输入位）
  env.pump(6);                                                 // 跑 >2 帧 ⇒ 输入位过期
  scroller.scrollHeight += 3000;                               // 异步取页回来：内容已长高 Δsh=+3000
  scroller.scrollTop = 1200;                                   // 若干帧后才到的跳转写：Δst=-3200
  const readback = scroller.scrollTop;
  env.flushMicro();
  const afterMicro = { st: scroller.scrollTop, goal: T.goal(), nav: T.isNav() };
  T.ensureTickLoop();
  let frames = 0;
  while (T.isNav() && frames < 900) { T.ensureTickLoop(); env.pump(1); frames += 1; }
  const st1 = Math.round(scroller.scrollTop);
  scroller.scrollHeight += 800;                                // 再流式
  T.ensureTickLoop(); env.pump(150);
  return { readback, afterMicro, st1, st: Math.round(scroller.scrollTop), floor: scroller.scrollHeight - scroller.clientHeight, goal: T.goal(), frames };
}
function probeEps() {                                          // task-14 证据 5：ε 敏感度
  const out = [];
  for (const off of [0, 1, 2, 3, 10, 50]) {
    const env = load(CAND, HOOK_C, []);
    const T = env.win.__sfTest;
    const { scroller } = scene(env);
    T.setPinRows([]);
    atFloorFollowing(env, scroller, T, FLOOR);
    env.pump(2);
    scroller.scrollHeight += 300;                              // Δsh=+300 ⇒ floor 4700
    const target = 4700 - off;
    const isFloor = (scroller.scrollHeight - scroller.clientHeight) - target <= 1;
    scroller.scrollTop = target;
    env.flushMicro();
    const cls = isFloor ? "floor(吸收)" : (T.goal() === "tail" ? "preserve(放行+续跟)" : "nav(接管)");
    out.push({ off, d: isFloor ? null : Math.abs((target - FLOOR) - 300), cls, st: Math.round(scroller.scrollTop), goal: T.goal() });
  }
  return out;
}
/* ---- task-15：远距离导航（50,000px）修复前后 ---- */
function farScene(env, floor) {
  const scroller = env.make("div");
  scroller._overflowY = "auto";
  scroller.scrollHeight = floor + 600; scroller.clientHeight = 600;
  scroller._rect = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600, x: 0, y: 0 };
  const flow = env.make("div"); flow.setAttribute("data-chat-flow", ""); scroller.appendChild(flow);
  env.body.appendChild(scroller);
  const row = env.make("div"); row.setAttribute("data-chat-flow-kind", "user"); row.setAttribute("data-chat-turn", "1");
  row._docTop = 100;
  row.getBoundingClientRect = () => { const top = row._docTop - scroller.scrollTop; return { top, bottom: top + 40, left: 0, right: 800, width: 800, height: 40, x: 0, y: top }; };
  flow.appendChild(row);
  return { scroller, row, floor };
}
function probeFar(kind, src, hook) {                            // kind: element | position | tail
  const env = load(src, hook, []);
  const T = env.win.__sfTest;
  const far = farScene(env, 50000);
  const scroller = far.scroller;
  T.setPinRows([]);
  let target;
  if (kind === "tail") {
    scroller.scrollTop = 0;
    T.mainFollowTick(16.667);
    T.rearm();
    T.navigate({ kind: "tail" });
    target = scroller.scrollHeight - scroller.clientHeight;     // 50,000
  } else {
    scroller.scrollTop = 50000;
    T.mainFollowTick(16.667);
    T.rearm();
    T.ensureTickLoop(); env.pump(1);
    if (kind === "element") { T.navigate({ kind: "element", el: far.row }); target = 88; }
    else { T.navigate({ kind: "position", px: 0 }); target = 0; }
  }
  const samples = [];
  let frames = 0, stalled = 0, firstStall = -1, navEndFrame = -1, stopped = false;
  const prev = { st: scroller.scrollTop, nav: T.isNav() };
  while (frames < 3000) {
    const before = scroller.scrollTop, navBefore = T.isNav();
    T.ensureTickLoop(); env.pump(1);
    frames += 1;
    const step = Math.abs(scroller.scrollTop - before);
    const remaining = Math.abs(target - scroller.scrollTop);
    if (remaining > 0.5 && step < 0.5 && !T.isNav()) { stopped = true; }        // 目标还在但既不动也不导航 ⇒ 中途停
    if (remaining > 0.5 && step < 0.5) { stalled += 1; if (firstStall < 0) firstStall = frames; }
    if (navBefore && !T.isNav() && navEndFrame < 0) navEndFrame = frames;
    if (frames % 20 === 0 || remaining <= 0.5) samples.push({ f: frames, st: Math.round(scroller.scrollTop), step: +step.toFixed(2), nav: T.isNav() ? 1 : 0 });
    if (remaining <= 0.5) break;
  }
  return { kind, frames, ms: +(frames * 16.7).toFixed(0), final: Math.round(scroller.scrollTop), err: +(scroller.scrollTop - target).toFixed(2), stopped, stalled, firstStall, navEndFrame, samples, target };
}
function probeTug(src, hook) {                                  // 远跳 + 期间每 8 帧一笔保位写（Δst≈Δsh）
  const env = load(src, hook, []);
  const T = env.win.__sfTest;
  const far = farScene(env, 50000);
  const scroller = far.scroller;
  T.setPinRows([]);
  scroller.scrollTop = 50000;
  T.mainFollowTick(16.667);
  T.rearm();
  T.ensureTickLoop(); env.pump(1);
  T.navigate({ kind: "position", px: 0 });
  let frames = 0, injections = 0, goal0 = null;
  const samples = [];
  while (frames < 3000) {
    if (frames > 0 && frames % 8 === 0 && injections < 40) { scroller.scrollHeight += 200; scroller.scrollTop += 200; injections += 1; }   // 官方分页 align（保位写，共 40 笔）
    const before = scroller.scrollTop;
    T.ensureTickLoop(); env.pump(1);
    frames += 1;
    if (frames > 0 && frames % 40 === 0) samples.push({ f: frames, st: Math.round(scroller.scrollTop), step: +Math.abs(scroller.scrollTop - before).toFixed(1), nav: T.isNav() ? 1 : 0 });
    if (Math.abs(scroller.scrollTop - (0 + injections * 200)) <= 0.5) break;   // 到位（目标随保位平移）
    if (!T.isNav() && Math.abs(scroller.scrollTop - (0 + injections * 200)) > 0.5) break;
  }
  return { frames, ms: +(frames * 16.7).toFixed(0), injections, final: Math.round(scroller.scrollTop), expect: 0 + injections * 200, stopped: !T.isNav() && Math.abs(scroller.scrollTop - (0 + injections * 200)) > 0.5, samples };
}
function probeModeSnap() {                                      // task-15 追加：官方档位下吸收器停手
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);                   // us/tail, st=4400
  T.setState({ mode: "standard" });
  T.writeTop(scroller, 4200);                                  // 我方位置 4200（followWrote=4200）
  const w0 = env.gate.writeChanges;
  env.officialWrite(scroller, FLOOR);                          // 官方贴底写：必须原样落地
  env.flushMicro();
  const std = { st: Math.round(scroller.scrollTop), landed: env.gate.writeChanges - w0 };
  T.setState({ mode: "fold" });                                // 切回 fold：恢复吸收
  T.writeTop(scroller, 4200); env.flushMicro();
  const w1 = env.gate.writeChanges;
  env.officialWrite(scroller, FLOOR);
  env.flushMicro();
  const fold = { st: Math.round(scroller.scrollTop), landed: env.gate.writeChanges - w1 };
  env.protoSet(scroller, 4200);                                // ① reader：贴底写也被吞掉（除官方档外全接管）
  T.input({ type: "wheel", target: scroller });
  const w2 = env.gate.writeChanges;
  env.officialWrite(scroller, FLOOR);
  env.flushMicro();
  const reader = { st: Math.round(scroller.scrollTop), landed: env.gate.writeChanges - w2 };
  return { std, fold, reader };
}
function probeReal(src, hz, dpr, frames, growPerFrame) {
  const env = load(src, HOOK_C, []);
  env.setDpr(dpr);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  env.pump(2, hz);
  const cw = env.countWritesOn(scroller);            // 门禁侧自测：只数主容器落地写（原 writeCount 口径）
  const f0 = env.gate.frameDurations.length;
  const steps = [], writes = [], gaps = [], readsArr = [];
  for (let i = 0; i < frames; i += 1) {
    scroller.scrollHeight += growPerFrame;
    T.ensureTickLoop();
    const b = scroller.scrollTop, w0 = cw.n;
    env.pump(1, hz);
    steps.push(+(scroller.scrollTop - b).toFixed(2));
    writes.push(cw.n - w0);
    gaps.push((scroller.scrollHeight - scroller.clientHeight) - scroller.scrollTop);
    readsArr.push(env.reads());
  }
  const readsPerFrame = +(readsArr[readsArr.length - 1] - readsArr[0]) / Math.max(1, readsArr.length - 1) || 0;
  const meanGap = +(gaps.slice(-50).reduce((a, b2) => a + b2, 0) / 50).toFixed(2);   // 稳态滞后（低通 + 像素对齐）
  for (let i = 0; i < 900; i += 1) env.pump(1, hz);   // 跑到收敛（不叫醒；收敛后帧循环自己停）
  const idleW0 = cw.n;
  for (let i = 0; i < 60; i += 1) env.pump(1, hz);                            // 收敛后的空闲 60 帧
  const idleWrites = cw.n - idleW0;
  const hist = (arr) => { const h = {}; for (const v of arr) h[v] = (h[v] || 0) + 1; return h; };
  const sam = env.gate.frameDurations.slice(f0).sort((a, b2) => a - b2);   // 门禁侧帧耗时采样（原 tickSamples）
  const q = (p) => (sam.length ? sam[Math.min(sam.length - 1, Math.floor(p * sam.length))] : 0);
  const zeroBad = steps.filter((v, i) => Math.abs(v) < 1e-9 && writes[i] > 0).length;   // 空帧但写了的（真·浪费）
  return { zero: steps.filter((v) => Math.abs(v) < 1e-9).length, zeroBad, meanGap, readsPerFrame: +readsPerFrame.toFixed(2), stepHist: hist(steps), writeHist: hist(writes), idleWrites, tickP50: q(0.5), tickP95: q(0.95), tickMax: sam.length ? sam[sam.length - 1] : 0 };
}
function probeSubPx(src) {                                        // task-20 ①：亚像素残差导航（160Hz/dpr1.5）
  const env = load(src, HOOK_C, []);
  env.setDpr(1.5);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  env.pump(2, 6.25);
  const cw = env.countWritesOn(scroller);
  scroller.scrollTop = 3000.33;                                  // 一个非物理对齐的当前位置
  const target = 3000.33 + 0.6;                                  // 目标不足一个物理像素格（1/1.5=0.667）
  const w0 = cw.n;
  T.navigate({ kind: "position", px: target });
  let frames = 0;
  while (T.isNav() && frames < 600) { T.ensureTickLoop(); env.pump(1, 6.25); frames += 1; }
  const writes = cw.n - w0;
  const w1 = cw.n;
  for (let i = 0; i < 60; i += 1) env.pump(1, 6.25);             // 结束后 60 帧：还应继续写吗
  return { frames, writes, idleWrites: cw.n - w1, nav: T.isNav(), final: +scroller.scrollTop.toFixed(3), target: +target.toFixed(3) };
}
function probePhase(src) {                                       // task-20 ②③：3 个小窗 + 成本模型（门禁侧帧采样）
  const env = load(src, HOOK_C, []);
  env.setDpr(1.5);
  env.setCostModel({ read: 0.4, style: 0.2 });                   // 模型：每次强制布局读 0.4ms、样式写 0.2ms
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  const wins = [];
  for (let i = 0; i < 3; i += 1) {
    const w = env.make("div");
    w.setAttribute("data-dshsf-window", "reasoning");
    w.clientHeight = 260; w.scrollHeight = 300;
    env.body.appendChild(w);
    T.wireWindow(w);
    wins.push(w);
  }
  env.pump(2, 6.25);
  const f0 = env.gate.frameDurations.length;
  for (let i = 0; i < 300; i += 1) {
    scroller.scrollHeight += 2.5;
    for (const w of wins) w.scrollHeight += 2.5;
    T.ensureTickLoop();
    env.pump(1, 6.25);
  }
  // C8：客户端相位计时已删 ⇒ 帧耗时改由门禁侧 pump 采样（同一成本模型量纲）。
  const sam = env.gate.frameDurations.slice(f0).sort((a, b) => a - b);
  const q = (p) => (sam.length ? sam[Math.min(sam.length - 1, Math.floor(p * sam.length))] : 0);
  return { n: sam.length, p50: q(0.5), p95: q(0.95), max: sam.length ? sam[sam.length - 1] : 0 };
}
/* ---- task-21：跑完回提问处（门 + 先滑后折）---- */
function settleScene(env) {
  const { scroller, flow, row } = scene(env);
  const thinkRow = env.make("div");
  thinkRow.setAttribute("data-chat-flow-kind", "assistant-step");
  thinkRow.setAttribute("data-chat-turn", "1");
  thinkRow._docTop = 1500;
  thinkRow.getBoundingClientRect = () => { const top = thinkRow._docTop - scroller.scrollTop; return { top, bottom: top + 120, left: 0, right: 800, width: 800, height: 120, x: 0, y: top }; };
  const card = env.make("div"); card.setAttribute("data-variant", "think"); thinkRow.appendChild(card);
  flow.appendChild(thinkRow);
  const answerRow = env.make("div");
  answerRow.setAttribute("data-chat-flow-kind", "assistant-step");
  answerRow.setAttribute("data-chat-turn", "1");
  answerRow._docTop = 1700;
  answerRow.getBoundingClientRect = () => { const top = answerRow._docTop - scroller.scrollTop; return { top, bottom: top + 300, left: 0, right: 800, width: 800, height: 300, x: 0, y: top }; };
  const txt = env.make("p"); txt._text = "答案"; answerRow.appendChild(txt);
  flow.appendChild(answerRow);
  return { scroller, flow, row, thinkRow, answerRow, collected: { turns: new Map([[1, [row, thinkRow, answerRow]]]), lastTurn: "1", runningTurn: null } };
}
function probeSettleGate(kind) {                                 // ① 四条对照
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const S = settleScene(env);
  T.setPinRows([]);
  atFloorFollowing(env, S.scroller, T, FLOOR);
  if (kind === "reader") T.input({ type: "wheel", target: S.scroller });
  else if (kind === "paused") { T.navigate({ kind: "position", px: 3000 }); let n = 0; while (T.isNav() && n < 600) { T.ensureTickLoop(); env.pump(1); n += 1; } }
  else if (kind === "official") T.setState({ mode: "standard" });
  const st0 = { writer: T.writer(), goal: T.goal(), nav: T.isNav(), top: Math.round(S.scroller.scrollTop) };
  const started = T.settleToPrompt(S.flow);
  let frames = 0;
  while (T.isNav() && frames < 600) { T.ensureTickLoop(); env.pump(1); frames += 1; }
  return { kind, started, st0, frames, moved: Math.round(S.scroller.scrollTop - st0.top), goal: T.goal() };
}
function probeSettleRun(coord) {                                 // ② 帧序列（coord=false 为对照组）
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const S = settleScene(env);
  T.setPinRows([]);
  atFloorFollowing(env, S.scroller, T, FLOOR);
  const started = T.settleToPrompt(S.flow);
  if (!started) return { started: false };
  if (coord) T.markSettle("1");
  const curve = [];
  let foldedAt = -1, slideEnd = -1;
  for (let f = 0; f <= 400; f += 1) {
    T.syncTurns(S.flow, false, S.collected);                     // 模拟扫描节奏：每帧一次
    const folded = S.thinkRow.hasAttribute("data-dshsf-folded");
    if (folded && foldedAt < 0) foldedAt = f;
    const nav = T.isNav();
    if (nav && slideEnd < 0) slideEnd = -1;
    curve.push({ f, top: Math.round(S.row.getBoundingClientRect().top), folded: folded ? 1 : 0, nav: nav ? 1 : 0, st: String(T.settleTurn()) });
    if (!nav && f > 0) { if (slideEnd < 0) slideEnd = f; if (f > slideEnd + 3) break; }
    else if (nav) slideEnd = -1;
    T.ensureTickLoop(); env.pump(1);
  }
  const tail = curve.filter((c) => c.f >= (slideEnd < 0 ? 0 : slideEnd - 1)).map((c) => c.f + ":top=" + c.top + (c.folded ? "/折" : "") + (c.nav ? "/nav" : "") + "/st=" + c.st);
  return { started: true, foldedAt, slideEnd, foldDelayMs: foldedAt < 0 ? null : +(foldedAt * 16.7).toFixed(0), curve, tail,  };
}
/** task-32：中途被**新导航**打断 ⇒ 协调当帧作废（该轮立刻折），不等滑完。 */
function probeSettleNav() {
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const S = settleScene(env);
  T.setPinRows([]);
  atFloorFollowing(env, S.scroller, T, FLOOR);
  assert.equal(T.settleToPrompt(S.flow), true, "task-32：前置——触底吸附应起滑");
  T.markSettle("1");
  let foldedAt = -1, brokeAt = -1, clearedAt = -1;
  for (let f = 0; f <= 400; f += 1) {
    if (f === 3) { T.navigate({ kind: "position", px: 0 }); brokeAt = f; }        // 中途换目标 = 打断
    T.syncTurns(S.flow, false, S.collected);
    if (clearedAt < 0 && T.settleTurn() === null) clearedAt = f;
    if (S.thinkRow.hasAttribute("data-dshsf-folded") && foldedAt < 0) foldedAt = f;
    T.ensureTickLoop(); env.pump(1);
    if (foldedAt >= 0 && f > foldedAt + 2) break;
  }
  return { brokeAt, clearedAt, foldedAt };
}
/** task-32：另外两个打断点（reader 真实输入 / 目标节点消失 lost）必须与 nav 同样当帧折。 */
function probeSettleBreak(kind) {
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const S = settleScene(env);
  T.setPinRows([]);
  atFloorFollowing(env, S.scroller, T, FLOOR);
  assert.equal(T.settleToPrompt(S.flow), true, "task-32/" + kind + "：前置——触底吸附应起滑");
  T.markSettle("1");
  let brokeAt = -1, clearedAt = -1, foldedAt = -1, why = null;
  for (let f = 0; f <= 200; f += 1) {
    if (f === 3) {
      if (kind === "reader") T.input({ type: "wheel", target: S.scroller });
      else if (kind === "lost") S.row.remove();
      brokeAt = f;
    }
    T.syncTurns(S.flow, false, S.collected);
    if (clearedAt < 0 && T.settleTurn() === null) { clearedAt = f; why = null; }
    if (S.thinkRow.hasAttribute("data-dshsf-folded") && foldedAt < 0) foldedAt = f;
    T.ensureTickLoop(); env.pump(1);
    if (foldedAt >= 0 && f > foldedAt + 2) break;
  }
  return { kind, brokeAt, clearedAt, foldedAt, why };
}
function variantOf(from, to) {
  const v = readFileSync(CAND, "utf8");
  if (!v.includes(from)) throw new Error("variant miss: " + from.slice(0, 50));
  const p = "/tmp/sf-variant-pin.js";
  writeFileSync(p, v.split(from).join(to));
  return p;
}
function probeWinWrite(src) {                                     // task-25：小窗"写 maxHeight 后同帧读"（内容在限高以下 ⇒ 每帧都写高度）
  const env = load(src, HOOK_C, []);
  env.setDpr(1.5);
  env.setCostModel({ read: 0.4, style: 0.2, dispatch: 12, rect: 0.3, flush: 15 });
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  const wins = [];
  for (let i = 0; i < 3; i += 1) {
    const w = env.make("div");
    w.setAttribute("data-dshsf-window", "reasoning");
    w.clientHeight = 260; w.scrollHeight = 200;
    env.body.appendChild(w);
    T.wireWindow(w);
    wins.push(w);
  }
  env.pump(2, 6.25);
  let scSh = scroller.scrollHeight;                    // 探针自己不要读（读会污染成本模型）
  const wSh = wins.map((w) => w.scrollHeight);
  const f0 = env.gate.frameDurations.length;
  for (let i = 0; i < 200; i += 1) {
    scSh += 2.5; scroller.scrollHeight = scSh;
    for (let k = 0; k < wins.length; k += 1) { wSh[k] += 1.5; wins[k].scrollHeight = wSh[k]; }
    T.ensureTickLoop();
    env.pump(1, 6.25);
  }
  const sam = env.gate.frameDurations.slice(f0).sort((a, b) => a - b);
  const q = (p) => (sam.length ? sam[Math.min(sam.length - 1, Math.floor(p * sam.length))] : 0);
  const gaps = wins.map((w) => w.scrollHeight - w.clientHeight - w.scrollTop);   // 窗底差距（跟住应≈0；被旧 extent 截断会 >0）
  return { p50: q(0.5), p95: q(0.95), max: sam.length ? sam[sam.length - 1] : 0, gaps: gaps.map((g) => +g.toFixed(1)), gapMax: +Math.max.apply(null, gaps).toFixed(1) };
}
function probePerf22(src) {                                       // task-22：160Hz/dpr1.5 + 3 窗 + 一次远距离导航
  const env = load(src, HOOK_C, []);
  env.setDpr(1.5);
  env.setCostModel({ read: 0.4, style: 0.2, dispatch: 12, rect: 0.3, flush: 15 });
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  const cw = env.countWritesOn(scroller);            // 只数主容器落地写（原 writeCount/writeTally.main 口径）
  const wins = [];
  for (let i = 0; i < 3; i += 1) {
    const w = env.make("div");
    w.setAttribute("data-dshsf-window", "reasoning");
    w.clientHeight = 260; w.scrollHeight = 300;
    env.body.appendChild(w);
    T.wireWindow(w);
    wins.push(w);
  }
  env.pump(2, 6.25);
  const ann0 = env.gate.syntheticScrolls, rect0 = env.gate.rects, f0 = env.gate.frameDurations.length;
  const streamWrites = [], streamGoals = [];
  const r0 = env.reads();
  for (let i = 0; i < 200; i += 1) {                              // 流式段
    scroller.scrollHeight += 2.5;
    for (const w of wins) w.scrollHeight += 2.5;
    T.ensureTickLoop();
    const w0 = cw.n;
    env.pump(1, 6.25);
    streamWrites.push(cw.n - w0);
    streamGoals.push(T.goal());
  }
  const readsStream = +((env.reads() - r0) / 200).toFixed(2);
  const nav0 = env.reads();
  T.navigate({ kind: "element", el: row });                       // 远距离 element 导航（4400 → 988）
  let navFrames = 0;
  const navWrites = [];
  while (T.isNav() && navFrames < 600) {
    T.ensureTickLoop();
    const w0 = cw.n;
    env.pump(1, 6.25);
    navWrites.push(cw.n - w0);
    navFrames += 1;
  }
  const readsNav = +((env.reads() - nav0) / Math.max(1, navFrames)).toFixed(2);
  // C8：trace/tickSamples/相位/写来源归因已删 ⇒ 全部改门禁侧自采（帧耗时、主容器写计数、合成 scroll、rect 次数）。
  const sam = env.gate.frameDurations.slice(f0).sort((a, b) => a - b);
  const q = (p) => (sam.length ? sam[Math.min(sam.length - 1, Math.floor(p * sam.length))] : 0);
  const over = sam.filter((v) => v > 6.25).length;
  const meanExcess = +(sam.reduce((a, v) => a + Math.max(0, v - 6.25), 0) / Math.max(1, sam.length)).toFixed(2);
  const wf = {};
  for (const w of streamWrites) wf[w] = (wf[w] || 0) + 1;
  const noneWrites = streamWrites.filter((w, i) => streamGoals[i] === "none" && w > 0).length;
  return { n: sam.length, p50: q(0.5), p95: q(0.95), max: sam.length ? sam[sam.length - 1] : 0,
    over: +(100 * over / Math.max(1, sam.length)).toFixed(1), meanExcess, readsStream, readsNav, navFrames,
    writeHist: wf, maxMain: Math.max(0, ...streamWrites, ...navWrites), meanGap: 0,
    announces: env.gate.syntheticScrolls - ann0, noneWrites, pinRects: env.gate.rects - rect0,
    gap: Math.round((scroller.scrollHeight - scroller.clientHeight) - scroller.scrollTop),
    jumpVis: env.document.querySelectorAll('[data-dshsf-jump][data-dshsf-visible]').length };
}
function sumAnnounce(tr) { let n = 0; for (const e of tr) n += (e.announces || 0); return n; }
function probeAnnounce3(src) {                                    // task-22 ①：三档场景的合成 scroll 次数（门禁侧自记）
  const env = load(src, HOOK_C, []);
  env.setDpr(1.5);
  env.setCostModel({ read: 0.4, style: 0.2, dispatch: 12 });
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  const a0 = env.gate.syntheticScrolls;
  for (let i = 0; i < 200; i += 1) { scroller.scrollHeight += 2.5; T.ensureTickLoop(); env.pump(1, 6.25); }   // 流式
  const stream = env.gate.syntheticScrolls - a0;
  const a1 = env.gate.syntheticScrolls;
  T.navigate({ kind: "element", el: row });                                                                 // 导航
  let n = 0; while (T.isNav() && n < 600) { T.ensureTickLoop(); env.pump(1, 6.25); n += 1; }
  const nav = env.gate.syntheticScrolls - a1;
  const a2 = env.gate.syntheticScrolls;
  T.input({ type: "wheel", target: scroller });                                                             // 读者滚动
  for (let i = 0; i < 100; i += 1) { env.protoSet(scroller, Math.max(0, scroller.scrollTop - 20)); env.pump(1, 6.25); }
  const reader = env.gate.syntheticScrolls - a2;
  return { stream, nav, reader };
}
function probeSettleManual(mode) {                              // task-23 ①：滑行中途手动折叠
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const S = settleScene(env);
  T.setPinRows([]);
  atFloorFollowing(env, S.scroller, T, FLOOR);
  if (!T.settleToPrompt(S.flow)) return { started: false };
  T.markSettle("1");
  const manualAt = 10;
  let foldedAt = -1, why = null, clearedAt = -1;
  for (let f = 0; f <= 80; f += 1) {
    if (f === manualAt) { if (mode === "clear") T.setManual("1", "fold"); else T.rawManual("1", "fold"); }   // 用户当场手动折叠
    T.syncTurns(S.flow, false, S.collected);
    if (S.thinkRow.hasAttribute("data-dshsf-folded") && foldedAt < 0) foldedAt = f;
    if (T.settleTurn() === null && clearedAt < 0) { clearedAt = f; why = null; }
    if (foldedAt >= 0 && !T.isNav()) break;
    T.ensureTickLoop(); env.pump(1);
  }
  return { started: true, foldedAt, manualAt, clearedAt, delayMs: foldedAt < 0 ? null : +(foldedAt * 16.7).toFixed(0) };
}
function probeQCard() {                                          // task-23 ②：提问卡的当场回答进置顶
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller, flow } = scene(env);
  const card = env.make("div");
  card.setAttribute("data-chat-flow-kind", "assistant-step");
  card.setAttribute("data-chat-turn", "1");
  card._docTop = 1200;
  card.getBoundingClientRect = () => { const top = card._docTop - scroller.scrollTop; return { top, bottom: top + 400, left: 0, right: 800, width: 800, height: 400, x: 0, y: top }; };
  const tool = env.make("div"); tool.setAttribute("data-tool", "ask_user_question"); card.appendChild(tool);
  card.setAttribute("data-answer", "42（当场回答）");
  flow.appendChild(card);
  const on = T.pinSource([card]).length;
  const textOn = T.questionCardText(card);
  T.setState({ keepUserQuestions: false });
  const off = T.pinSource([card]).length;
  T.setState({ keepUserQuestions: true });
  const qOnly = env.make("div");                                 // 只有问题、没有回答 ⇒ "问: …"
  qOnly.setAttribute("data-chat-flow-kind", "assistant-step");
  qOnly.setAttribute("data-chat-turn", "2");
  qOnly._docTop = 2000; qOnly._text = "要不要继续？";
  qOnly.getBoundingClientRect = () => { const top = qOnly._docTop - scroller.scrollTop; return { top, bottom: top + 400, left: 0, right: 800, width: 800, height: 400, x: 0, y: top }; };
  const tool2 = env.make("div"); tool2.setAttribute("data-tool", "request_user_input"); qOnly.appendChild(tool2);
  flow.appendChild(qOnly);
  const qIn = T.pinSource([qOnly]).length;
  const qText = T.questionCardText(qOnly);
  const bare = env.make("div");                                  // 有卡但两条都取不到 ⇒ 不进候选
  bare.setAttribute("data-chat-flow-kind", "assistant-step");
  bare.setAttribute("data-chat-turn", "3");
  bare._docTop = 2600;
  bare.getBoundingClientRect = () => { const top = bare._docTop - scroller.scrollTop; return { top, bottom: top + 400, left: 0, right: 800, width: 800, height: 400, x: 0, y: top }; };
  const tool3 = env.make("div"); tool3.setAttribute("data-tool", "ask_user_question"); bare.appendChild(tool3);
  flow.appendChild(bare);
  const bareIn = T.pinSource([bare]).length;
  const bareText = T.questionCardText(bare);
  atFloorFollowing(env, scroller, T, FLOOR);
  T.navigate({ kind: "element", el: card });                    // 点击（与其它候选同一条导航路径）
  let n = 0; while (T.isNav() && n < 600) { T.ensureTickLoop(); env.pump(1); n += 1; }
  return { on, textOn, off, qIn, qText, bareIn, bareText, navFrames: n, rowTop: Math.round(card.getBoundingClientRect().top) };
}
/* ------------------------------------------------------------ 跑 -- */
console.log("motion-fixture: candidate = " + CAND);
assert.ok(readFileSync(CAND, "utf8").includes("afterForeignWrite"), "候选缺少 afterForeignWrite（task-12 未实现）");

const afterPlain = s1AndI("plain");
assert.ok(Math.abs(afterPlain.final - PINWANT) <= 0.5, "S1 final=" + afterPlain.final);
pass("S1 触底点置顶条：final=" + afterPlain.final + " 官方写尝试=" + afterPlain.attempts + " 落地写=" + afterPlain.writes);
const afterIo = s1AndI("io");
assert.ok(Math.abs(afterIo.final - PINWANT) <= 0.5, "S1-I final=" + afterIo.final);
pass("S1-I 导航中每 3 帧 scrollBy(0,0)（零位移外来写）：final=" + afterIo.final + " 官方写尝试=" + afterIo.attempts + " 落地写=" + afterIo.writes);

const w1 = probeW1(CAND, HOOK_C);
assert.equal(w1.readback, 1200, "W1 读回必须正确（不许吞写）：" + w1.readback);
assert.equal(w1.beforeMicro.st, 1200, "W1 微任务前位置应仍是落点");
assert.equal(w1.afterMicro.st, w1.from, "W1 微任务后应倒回旧值：" + w1.afterMicro.st + " vs " + w1.from);
assert.equal(w1.afterMicro.goal, "position", "W1 微任务后应设为目标 position：" + w1.afterMicro.goal);
assert.equal(w1.afterMicro.nav, true);
const w1b = probeW1(BEFORE, HOOK_R5);
pass("W1 读回/倒回：after 读回=" + w1.readback + " 微任务后 st=" + w1.afterMicro.st + "(倒回 " + w1.from + ") goal=" + w1.afterMicro.goal + " nav=" + w1.afterMicro.nav + " / before 读回=" + w1b.readback + " 微任务后 st=" + w1b.afterMicro.st + " goal=" + w1b.afterMicro.goal);

const DEF = load(CAND, HOOK_C, []).win.__sfTest.defaults();   // 产品默认值只从模块里取：门禁不抄数字
const DT_S = 16.7 / 1000;                                     // 夹具一帧的步长（env.pump 默认 16.7ms）
const w2a = probeW2(CAND, HOOK_C, DEF);
const ACCEL_STEP = DEF.followMaxAccel * DT_S * DT_S;          // 首帧 = 加速度上限 × dt²（数值取模块 DEFAULTS）
assert.ok(Math.abs(w2a.first - ACCEL_STEP) < 0.7, "W2 首帧应 ≈" + ACCEL_STEP.toFixed(2) + "（= followMaxAccel " + DEF.followMaxAccel + " × dt²）：" + w2a.first);
assert.ok(Math.abs(w2a.final - 1200) <= 0.5, "W2 应收敛到落点：" + w2a.final);
const w2b = probeW2(BEFORE, HOOK_R5);
pass("W2 非 floor 外来写(us)：after 首帧=" + w2a.first + "px → " + w2a.frames + " 帧到 " + w2a.final + "（goal=" + w2a.goal + "）/ before 首帧=" + w2b.first + "px → " + w2b.frames + " 帧到 " + w2b.final + "（被追回 floor）");

const w3 = probeW3();
assert.ok(Math.abs(w3.usSt - 4700) <= 0.5, "us 吸收后应保持我方位置：" + w3.usSt);
assert.equal(w3.readerLanded, 0, "读者态不再放行官方贴底写（全接管后吞掉，零落地写）"); assert.equal(w3.readerSt, 4600, "读者态贴底写被吞掉后应停在读者位置 4600");
pass("W3 floor 写：us 吸收 st=" + w3.usSt + " / reader 也吞掉 落地写=" + w3.readerLanded + " st=" + w3.readerSt);

const w4 = probeW4();
assert.equal(w4.readback, 1200); assert.equal(w4.st, 1200); assert.equal(w4.writes, 0);
pass("W4 reader+非floor：读回=" + w4.readback + " 放行后 st=" + w4.st + " 我方程序化写=" + w4.writes + "（已知限制）");

const w5 = probeW5();
for (const c of w5) assert.ok(Math.abs(c.got - c.want) <= 0.01, "W5[" + c.name + "] got=" + c.got + " want=" + c.want);
pass("W5 scrollIntoView 对齐： " + w5.map((c) => c.block + "@" + c.name + "=" + c.got).join(" / "));

const w6 = probeW6();
assert.ok(Math.abs(w6.final - w6.want) <= 0.5, "W6 端到端应滑到 " + w6.want + "：" + w6.final);
assert.equal(w6.reverted, FLOOR); assert.equal(w6.goal, "position");
pass("W6 scrollIntoView(center) 端到端：原生落 " + w6.landed + " → 倒回 " + w6.reverted + " goal=position px=" + w6.px + " → " + w6.frames + " 帧到 " + w6.final);

const cBare = probeC(CAND, HOOK_C, false);                    // 裸位移（无布局变化、无点击）⇒ 几何位判导航
assert.equal(cBare.afterMicro.st, FLOOR); assert.equal(cBare.afterMicro.goal, "position");
assert.equal(cBare.final, 4350);
const cBareT13 = probeC(T13, HOOK_C, false);                   // task-13（只有输入位）：同样裸位移 ⇒ 判保位
assert.equal(cBareT13.final, 4700);
const cBareT12 = probeC(T12, HOOK_T12, false);                 // task-12（无位）⇒ 一律接管
assert.equal(cBareT12.final, 4350);
const cNav = probeC(CAND, HOOK_C, true);                       // 有 click ⇒ 输入位判导航
assert.equal(cNav.afterMicro.st, FLOOR); assert.equal(cNav.afterMicro.goal, "position");
assert.equal(cNav.final, 4350);
const cR5 = probeC(BEFORE, HOOK_R5, false);
assert.equal(cR5.final, 4700);
pass("C 裸位移分类：task-14 无输入无布局变化 ⇒ 导航（倒回 " + cBare.afterMicro.st + " 停 " + cBare.final + "）/ task-13 ⇒ 保位续跟 " + cBareT13.final + " / task-12 ⇒ 接管 " + cBareT12.final + " / 有 click ⇒ 接管 " + cNav.final + " / r5 ⇒ " + cR5.final);

const pPreserve = probePreserve();                             // task-14 证据 2
assert.equal(pPreserve.afterWrite.st, 4698, "保位写不得被倒回：" + pPreserve.afterWrite.st);
assert.equal(pPreserve.afterWrite.goal, "tail", "保位写不得改 goal");
assert.equal(pPreserve.final, pPreserve.floor, "保位后应继续跟到尾：" + pPreserve.final + " vs " + pPreserve.floor);
pass("P2 保位写（Δst=298 ≈ Δsh=300，ε=2 内）：不接管（st 保持 " + pPreserve.afterWrite.st + "、goal=" + pPreserve.afterWrite.goal + "）⇒ 继续跟到 floor=" + pPreserve.final);

const pAsync = probeAsyncJump();                               // task-14 证据 1（关键）
assert.equal(pAsync.readback, 1200);
assert.equal(pAsync.afterMicro.st, FLOOR, "异步跳转必须被接管并倒回：" + pAsync.afterMicro.st);
assert.equal(pAsync.afterMicro.goal, "position");
assert.equal(pAsync.st1, 1200, "应平滑滑到落点：" + pAsync.st1);
assert.equal(pAsync.st, 1200, "再流式后不得被追回底部：" + pAsync.st + "（floor=" + pAsync.floor + "）");
pass("P1 未加载轮次等价时序（click→过期→6 帧后写）：读回=" + pAsync.readback + " → 倒回 " + pAsync.afterMicro.st + " goal=position → " + pAsync.frames + " 帧落 " + pAsync.st1 + " → 再流式仍 " + pAsync.st + "（floor=" + pAsync.floor + "）");

const eps = probeEps();                                        // task-14 证据 5
assert.equal(eps.find((e) => e.off === 2).cls, "preserve(放行+续跟)");
assert.equal(eps.find((e) => e.off === 3).cls, "nav(接管)");
pass("P5 ε=2 敏感度（保位写离新 floor 的像素 off）：" + eps.map((e) => "off=" + e.off + "→" + e.cls + (e.d === null ? "" : "(|Δst-Δsh|=" + e.d + ")")).join(" / "));

const pj = probeStreamJump();
assert.equal(pj.reverted, FLOOR);
assert.equal(pj.goal, "position");
assert.ok(Math.abs(pj.st1 - 1200) <= 0.5, "流式跳转应落在跳转处：" + pj.st1);
assert.ok(Math.abs(pj.st - 1200) <= 0.5, "流式继续增长后不得被追回底部：" + pj.st + "（floor=" + pj.floor + "）");
assert.ok(pj.floor > 2000, "floor 应已长高：" + pj.floor);
pass("P3 流式中点轮次跳转（内容同时在长 + click）：倒回 " + pj.reverted + " → goal=position → " + pj.frames + " 帧落 " + pj.st1 + "；再流式 60 帧后仍 " + pj.st + "（floor=" + pj.floor + "，没被追回底部）");

const hAfter = probeH2([]);
assert.equal(hAfter.afterRearmWrote, FLOOR);
assert.equal(hAfter.final, FLOOR);
const hBefore = probeH2(PATCH.B2_off);
assert.notEqual(hBefore.final, FLOOR);
pass("H2 rearm 基准前后对照：after afterRearmWrote=" + hAfter.afterRearmWrote + " final=" + hAfter.final + " / before afterRearmWrote=" + hBefore.afterRearmWrote + " final=" + hBefore.final);

const m1a = probeM1([]);
assert.equal(m1a.nav, false); assert.ok(Math.abs(m1a.final - PINWANT) <= 0.5);
const m1b = probeM1(PATCH.M1_off);
assert.equal(m1b.nav, true);
pass("M1 reduced-motion 前后对照：after final=" + m1a.final + " nav=" + m1a.nav + " writer=" + m1a.writer + " / before final=" + m1b.final + " nav=" + m1b.nav);

const m2a = probeM2([]);
assert.equal(m2a.writer, "reader");
const m2b = probeM2(PATCH.M2_off);
assert.equal(m2b.writer, "us");
pass("M2 body 翻页键前后对照：after writer=" + m2a.writer + " / before writer=" + m2b.writer);

const m3a = probeM3([]);
assert.equal(m3a.threw, null);
const m3b = probeM3(PATCH.M3_off);
assert.ok(m3b.threw === "boom");
pass("M3 写层异常前后对照：after threw=" + m3a.threw + " pos=" + m3a.pos + " / before threw=" + m3b.threw);

/* 小窗 + 回底 + 帧异常（回归） */
{
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  const winEl = env.make("div");
  winEl.setAttribute("data-dshsf-window", "reasoning");
  winEl.scrollHeight = 1000; winEl.clientHeight = 200;
  scroller.appendChild(winEl);
  T.addWindow(winEl);
  T.setActive(winEl);   // 装置后门：该窗即本轮活动窗（task-6 起只有活动窗跟尾）
  T.ensureTickLoop();   // 真实路径由 scan() 排帧；夹具里手动唤醒
  env.pump(200);
  assert.equal(winEl.scrollTop, 800, "小窗跟随应到窗尾");
  winEl.dispatchEvent({ type: "wheel", target: winEl });
  env.protoSet(winEl, 500);
  env.pump(4);
  assert.equal(winEl.scrollTop, 500, "小窗 reader 态零程序化写");
  env.protoSet(winEl, 800);
  winEl.scrollHeight = 1100;
  T.ensureTickLoop();   // 内容长高：真实路径由扫描排帧
  env.pump(80);
  assert.ok(Math.abs(winEl.scrollTop - 900) <= 0.5, "小窗重新跟尾：" + winEl.scrollTop);   // 小窗目标低通 ⇒ 停点允许亚像素
  winEl.dispatchEvent({ type: "wheel", target: winEl });
  env.protoSet(winEl, 0);
  winEl.querySelector(":scope > [data-dshsf-jump]").click();
  env.pump(120);
  assert.ok(Math.abs(winEl.scrollTop - 900) <= 0.5, "小窗回底：" + winEl.scrollTop);
  /* task-6 新语义：只有本轮活动窗跟尾；非活动窗（跑完/被取代）恒零程序化写、外部滚它不被拉回。
     本夹具不跑 scan()，用装置后门 setActive(null) 把窗降为非活动，验证「不吸附」。 */
  T.setActive(null);
  const cWin = env.countWritesOn(winEl);                       // 门禁侧自测：小窗落地写（原 writeCount）
  const t0 = winEl.scrollTop, w0 = cWin.n;
  winEl.scrollHeight += 200;
  T.ensureTickLoop(); env.pump(60);
  assert.equal(cWin.n - w0, 0, "非活动窗：内容长高不得有程序化写");
  assert.equal(winEl.scrollTop, t0, "非活动窗：位置不得被内容长高改动");
  env.protoSet(winEl, 300);                     // 外部把它滚到 300
  T.ensureTickLoop(); env.pump(60);
  assert.equal(winEl.scrollTop, 300, "非活动窗：外部滚到 300 不得被拉回");
  assert.equal(cWin.n - w0, 0, "非活动窗：全程零程序化写");
  pass("S5b 非活动窗零吸附（task-6 新语义）：长高 60 帧 + 外部滚到 300 均 0 写、位置不动");
  T.navigate({ kind: "element", el: row });
  env.pump(160);
  assert.ok(Math.abs(scroller.scrollTop - PINWANT) <= 0.5, "element 导航应落 988：" + scroller.scrollTop);
  assert.equal(T.writer(), "us"); assert.equal(T.goal(), "none");
  const fakeBtn = env.make("button"); fakeBtn.setAttribute("class", "_toBottomBtn");
  T.toBottomClick({ target: fakeBtn });
  assert.equal(T.goal(), "tail");
  env.pump(200);
  assert.equal(scroller.scrollTop, FLOOR, "回底应到 floor");
  // C8：tickErrors 诊断计数已删；帧循环内异常会直接冒泡炸夹具 ⇒ "零异常"由测试本身守。
  pass("S5 小窗同一律/回底 + S6 停在中途点回底 + 帧循环零异常");
}

const a = probeT8A(DEF.followMaxAccel);
assert.ok(Math.abs(a.navFirst - ACCEL_STEP) < 0.6, "A nav 首帧应 ≈" + ACCEL_STEP.toFixed(2) + "（= followMaxAccel " + DEF.followMaxAccel + " × dt²）：" + a.navFirst);
assert.ok(a.navFirst < a.beforeNav / 10, "A nav 首帧必须明显小于旧律：" + a.navFirst);
assert.ok(Math.abs(a.folFirst - ACCEL_STEP) < 0.6, "A follow 首帧应 ≈" + ACCEL_STEP.toFixed(2) + "（同上，取同一个加速度）：" + a.folFirst);
pass("A 大块到达(gap 600)：nav 首帧=" + a.navFirst + "px→" + a.navFrames + " 帧收敛（旧律 " + a.beforeNav + "px）；follow 首帧=" + a.folFirst + "px→" + a.folFrames + " 帧（旧律 " + a.beforeFol + "px）");
const b = probeT8B([]);
const bBad = probeT8B(PATCH.BAD_CAP);
assert.ok(b.steadyGap >= 60 && b.steadyGap <= 88, "B 跟随稳态落后应 ≈ τ·v = 75px（task-16 低通代价）：" + b.steadyGap);
assert.ok(bBad.steadyGap > 20, "B 反例（上限夹总速度）应被拉开：" + bBad.steadyGap);
pass("B 长高 8.4px/帧(≈503px/s)：新律稳态 gap=" + b.steadyGap + "px（=τ·v≈75px 的低通滞后，task-8 时为 0）首帧=" + b.firstStep + "px / 旧律(无 cap)=" + oldSteadyGap(0, 8.4) + "px / 旧律(cap=8px/帧)=" + oldSteadyGap(8, 8.4) + "px / 反例(夹总速度)=" + bBad.steadyGap + "px");
const c = probeT8C();
assert.ok(c.pinFirst < 60, "C 置顶首帧应明显小于旧律：" + c.pinFirst);
assert.ok(c.backFirst < 60, "C 回底首帧应明显小于旧律：" + c.backFirst);
assert.equal(c.switchPx, 0); assert.equal(c.switchWrites, 0);
assert.equal(c.readerPx, 0); assert.equal(c.readerWrites, 0);
pass("C 回归：置顶首帧=" + c.pinFirst + "px（旧律 " + c.beforeFirst + "px = gap 的 15.6%）；回底首帧=" + c.backFirst + "px→落 " + c.backFinal + "；切会话 Δpx=" + c.switchPx + " 写=" + c.switchWrites + "；读者 Δpx=" + c.readerPx + " 写=" + c.readerWrites);

const d = probeT8D();
assert.ok(Math.abs(d.followStep - d.expectFollow) < 0.02, "D 退化性(跟随)：" + d.followStep + " != " + d.expectFollow);
assert.ok(Math.abs(d.navStep - d.expectNav) < 0.02, "D 退化性(导航)：" + d.navStep + " != " + d.expectNav);
pass("D 退化性 a→∞ + vFeed=0：跟随首帧=" + d.followStep + "（旧律 " + d.expectFollow + "）；导航首帧=" + d.navStep + "（旧律 " + d.expectNav + "）");

const s1a = probeSession("sync-first");
const s1b = probeSession("tick-first");
for (const sx of [s1a, s1b]) {
  assert.equal(sx.writes, 0, "B1[" + sx.order + "] 60 帧程序化写必须为 0：" + sx.writes);
  assert.equal(sx.moved, 0, "B1[" + sx.order + "] 位置必须不变：" + sx.moved);
  assert.equal(sx.reWriter, "us", "B1[" + sx.order + "] 官方到末端必须接回写权");
  assert.equal(sx.reGoal, "tail");
  assert.ok(sx.followed > 150, "B1[" + sx.order + "] 接回后必须继续跟尾：" + sx.followed);
  pass("B1[" + sx.order + "] 切会话+逐步挂载：60 帧写=" + sx.writes + " Δpx=" + sx.moved + "（视图停 0，floor 已到 " + sx.floor0 + "）；官方到末端 ⇒ writer=" + sx.reWriter + "/goal=" + sx.reGoal + " ⇒ 再长高跟尾 " + sx.followed + "px");
}
const md = probeMode();
assert.equal(md.fold.pin, true); assert.equal(md.fold.jump, true);
assert.equal(md.std.writes, 0, "B2 官方档位必须零写：" + md.std.writes);
assert.equal(md.std.moved, 0, "B2 官方档位位置不得变：" + md.std.moved);
assert.equal(md.std.pin, false, "B2 置顶条必须收起");
assert.equal(md.std.jump, false, "B2 小窗回底按钮必须收起");
assert.equal(md.std.gate, false, "B2 官方回底按钮放行开关必须撤掉");
assert.equal(md.std.mode, "standard", "B2 probe 应能看出已交出（mode=standard）：" + md.std.mode);
assert.equal(md.back.writer, "us", "B2 切回 fold 必须恢复跟尾");
assert.equal(md.back.goal, "tail");
assert.equal(md.back.atEnd, true, "B2 切回 fold 应跟到 floor：" + md.back.moved);
pass("B2 fold(pin=" + md.fold.pin + ",jump=" + md.fold.jump + ") → standard(写=" + md.std.writes + " Δpx=" + md.std.moved + " pin=" + md.std.pin + " jump=" + md.std.jump + " gate=" + md.std.gate + " mode=" + md.std.mode + ") → fold(写回跟尾 Δpx=" + md.back.moved + " 到 floor=" + md.back.atEnd + ")");
const sl = probeSlots();
assert.equal(sl.first, 1, "T6 方案A：默认必须注册我方行 1 份：" + sl.first);
assert.equal(sl.second, 1, "T6 方案A：热重载后再 apply 仍应恰好 1 份：" + sl.second);
assert.ok(sl.items.some((i) => i.id === "streamfold" && i.order === 13), "T6 方案A：我方行 id=streamfold / order=13（与官方 transcript-view/12 区分）：" + JSON.stringify(sl.items));
assert.ok(!sl.items.some((i) => i.id === "transcript-view"), "T6 方案A：不得注册官方行的 id");
assert.equal(sl.sections, 1, "B3 设置区 section 也应恰好 1 份：" + sl.sections);
pass("B3 页面级 slot 幂等（方案A）：首次 general.item=" + sl.first + " / 再次=" + sl.second + " id/order=" + JSON.stringify(sl.items) + "（section=" + sl.sections + "，registry 总数=" + sl.total + "）");

/* ---- task-15：50,000px 远跳 修复前后 ---- */
for (const kind of ["element", "position", "tail"]) {
  const fb = probeFar(kind, R10, HOOK_C);
  const fa = probeFar(kind, CAND, HOOK_C);
  console.log("  FAR[" + kind + "] before=" + JSON.stringify({ frames: fb.frames, ms: fb.ms, final: fb.final, err: fb.err, stopped: fb.stopped, stalled: fb.stalled, navEnd: fb.navEndFrame }) + " after=" + JSON.stringify({ frames: fa.frames, ms: fa.ms, final: fa.final, err: fa.err, stopped: fa.stopped, stalled: fa.stalled, navEnd: fa.navEndFrame }));
  assert.equal(fa.stopped, false, "task-15[" + kind + "] 修复后不得中途停下");
  assert.ok(Math.abs(fa.err) <= 0.5, "task-15[" + kind + "] 落点误差应 <=0.5px：" + fa.err);
  assert.ok(fa.frames < 3000, "task-15[" + kind + "] 应到达");
}
{
  const tb = probeFar("tail", R10, HOOK_C);
  const ta = probeFar("tail", CAND, HOOK_C);
  const prof = (r) => r.samples.map((x) => x.f + ":" + x.step + (x.nav ? "" : "(follow)")).join(" ");
  console.log("  TAIL-PROFILE before(每20帧): " + prof(tb));
  console.log("  TAIL-PROFILE after (每20帧): " + prof(ta));
}
const tugB = probeTug(R10, HOOK_C);
const tugA = probeTug(CAND, HOOK_C);
console.log("  TUG[position 50k + 40 笔保位写(+200/8帧)] before=" + JSON.stringify({ frames: tugB.frames, ms: tugB.ms, final: tugB.final, expect: tugB.expect, stopped: tugB.stopped }) + " after=" + JSON.stringify({ frames: tugA.frames, ms: tugA.ms, final: tugA.final, expect: tugA.expect, stopped: tugA.stopped }));
assert.equal(tugA.stopped, false, "task-15 TUG：修复后不得停下");
assert.ok(Math.abs(tugA.final - tugA.expect) <= 0.5, "task-15 TUG：应到达平移后的目标：" + tugA.final + " vs " + tugA.expect);

const ms = probeModeSnap();
assert.equal(ms.std.st, FLOOR, "standard：官方贴底写必须原样落地：" + ms.std.st);
assert.ok(ms.std.landed >= 1, "standard：官方写必须原样落地（不得吸收）：landed=" + ms.std.landed);
assert.equal(ms.fold.st, 4200, "切回 fold：恢复吸收（保持我方位置）：" + ms.fold.st);
assert.equal(ms.fold.landed, 0, "切回 fold：吸收后零落地写：" + ms.fold.landed);
assert.equal(ms.reader.st, 4200, "reader：贴底写被吞掉，停在读者位置：" + ms.reader.st);
assert.equal(ms.reader.landed, 0, "reader：被吞掉（零落地写）");
pass("SNAP 官方吸附：standard(st=" + ms.std.st + " 落地写=" + ms.std.landed + ") → fold(st=" + ms.fold.st + " 落地写=" + ms.fold.landed + ")；reader 也吞掉(st=" + ms.reader.st + " 落地写=" + ms.reader.landed + ")");

/* ---- task-19：真机档（160Hz + dpr1.5）---- */
{
  for (const pair of [["before(r16)", R16], ["after(r18)", CAND]]) {
    const a = probeReal(pair[1], 6.25, 1.5, 300, 2.5);
    const b = probeReal(pair[1], 16.7, 1, 300, 2.5);
    console.log("  REAL[" + pair[0] + "] 160Hz/dpr1.5 流式300帧: step=0帧=" + a.zero + "（其中写了=" + a.zeroBad + "） step分布=" + JSON.stringify(a.stepHist) + " writes分布=" + JSON.stringify(a.writeHist) + " 稳态gap=" + a.meanGap + " reads/帧=" + a.readsPerFrame + " 收敛后空闲60帧写=" + a.idleWrites + " tickMs p50/p95/max=" + a.tickP50 + "/" + a.tickP95 + "/" + a.tickMax);
    console.log("  REAL[" + pair[0] + "] 60Hz/dpr1 对照:        step=0帧=" + b.zero + "（其中写了=" + b.zeroBad + "） writes分布=" + JSON.stringify(b.writeHist) + " 稳态gap=" + b.meanGap + " 空闲60帧写=" + b.idleWrites);
  }
  const before = probeReal(R16, 6.25, 1.5, 300, 2.5);
  const after = probeReal(CAND, 6.25, 1.5, 300, 2.5);
  assert.equal(after.zeroBad, 0, "task-19：step=0 的帧不得再有写（余量累积）：" + after.zeroBad);
  assert.ok(before.zeroBad > 0, "task-19：修复前应有 step=0 却写了 1 笔的帧：" + before.zeroBad);
  assert.equal(after.idleWrites, 0, "task-19：收敛后的空闲帧必须 0 笔写：" + after.idleWrites);
  assert.ok(Object.keys(after.writeHist).every((k) => Number(k) <= 1), "task-19：每帧写次数必须 ≤1：" + JSON.stringify(after.writeHist));
  assert.ok(after.meanGap <= before.meanGap + 0.7, "task-19：像素对齐不得引入新滞后：" + after.meanGap + " vs " + before.meanGap);
}

/* ---- task-20：亚像素导航 + tick 相位归因 ---- */
{
  const b = probeSubPx(R16), a = probeSubPx(CAND);
  console.log("  SUBPX[before] frames=" + b.frames + " writes=" + b.writes + " 结束帧数上限内未停=" + b.nav + " 之后60帧写=" + b.idleWrites + " final=" + b.final + " target=" + b.target);
  console.log("  SUBPX[after]  frames=" + a.frames + " writes=" + a.writes + " nav=" + a.nav + " 之后60帧写=" + a.idleWrites + " final=" + a.final + " target=" + a.target);
  assert.equal(a.nav, false, "task-20：亚像素导航必须结束");
  assert.ok(a.frames <= 3, "task-20：亚像素导航应在 ≤3 帧内结束：" + a.frames);
  assert.ok(a.writes <= 1, "task-20：亚像素导航最多 1 笔写：" + a.writes);
  assert.equal(a.idleWrites, 0, "task-20：结束后不得再写：" + a.idleWrites);
  const pb = probePhase(R16), pa = probePhase(CAND);
  console.log("  PHASE[before] 帧耗时 p50/p95/max=" + pb.p50 + "/" + pb.p95 + "/" + pb.max);
  console.log("  PHASE[after]  帧耗时 p50/p95/max=" + pa.p50 + "/" + pa.p95 + "/" + pa.max);
}

/* ---- task-21 ---- */
{
  for (const k of ["pinned", "reader", "paused", "official"]) {
    const g = probeSettleGate(k);
    console.log("  SETTLE-GATE[" + k + "] started=" + g.started + " 起效前=" + JSON.stringify(g.st0) + " 导航帧=" + g.frames + " 位移=" + g.moved + " goal=" + g.goal);
  }
  const pinned = probeSettleGate("pinned");
  assert.equal(pinned.started, true, "task-21：触底吸附时必须起效");
  for (const k of ["reader", "paused", "official"]) assert.equal(probeSettleGate(k).started, false, "task-21：" + k + " 不得起效");
  const c = probeSettleRun(true), b = probeSettleRun(false);
  console.log("  SETTLE-RUN[coord]  foldedAt=" + c.foldedAt + " slideEnd=" + c.slideEnd + " 折叠延迟=" + c.foldDelayMs + "ms 采样=" + c.tail.join(" | "));
  console.log("  SETTLE-RUN[control] foldedAt=" + b.foldedAt + " slideEnd=" + b.slideEnd + " 折叠延迟=" + b.foldDelayMs + "ms 采样=" + b.tail.join(" | "));
  const navBreak = probeSettleNav();
  console.log("  SETTLE-BREAK[nav] 打断帧=" + navBreak.brokeAt + " 协调清理帧=" + navBreak.clearedAt + " 折叠帧=" + navBreak.foldedAt);
  assert.ok(navBreak.clearedAt >= 0 && navBreak.clearedAt <= navBreak.brokeAt + 1, "task-32：被新导航打断时协调必须当帧作废（cleared=" + navBreak.clearedAt + " broke=" + navBreak.brokeAt + "）");
  assert.ok(navBreak.foldedAt <= navBreak.brokeAt + 1, "task-32：打断后应当帧（+1 帧容差）折叠：" + navBreak.foldedAt + " vs " + navBreak.brokeAt);
  for (const kind of ["reader", "lost"]) {                        // task-32：其余两个打断点同样当帧折
    const br = probeSettleBreak(kind);
    console.log("  SETTLE-BREAK[" + kind + "] 打断帧=" + br.brokeAt + " 协调清理帧=" + br.clearedAt + " 折叠帧=" + br.foldedAt);
    assert.ok(br.clearedAt >= 0 && br.clearedAt <= br.brokeAt + 1, "task-32：" + kind + " 打断时协调必须当帧作废（cleared=" + br.clearedAt + "）");
    assert.ok(br.foldedAt >= 0 && br.foldedAt <= br.brokeAt + 1, "task-32：" + kind + " 打断后应当帧（+1 帧容差）折叠：" + br.foldedAt + " vs " + br.brokeAt);
  }
  assert.ok(c.foldedAt > 0, "task-21：协调模式下折叠必须晚于起滑帧：" + c.foldedAt);
  assert.equal(b.foldedAt, 0, "task-21：对照组（旧行为）应同帧折叠：" + b.foldedAt);
  assert.ok(c.foldedAt >= c.slideEnd, "task-21：折叠不应早于滑行结束：" + c.foldedAt + " vs " + c.slideEnd);
}

/* ---- task-22 ---- */
{
  for (const pair of [["before(r28=已落盘live + task-22)", R28], ["after(r30=task-25)", CAND]]) {
    const r = probePerf22(pair[1]);
    console.log("  PERF[" + pair[0] + "] tickMs p50/p95/max=" + r.p50 + "/" + r.p95 + "/" + r.max + " >6.25ms占比=" + r.over + "% 超帧均值=" + r.meanExcess + "ms 帧数=" + r.n + " 合成scroll=" + r.announces + " reads/帧(流式)=" + r.readsStream + " reads/帧(导航)=" + r.readsNav + " nav帧=" + r.navFrames);
    console.log("    每帧最大 main写=" + r.maxMain + " writes分布=" + JSON.stringify(r.writeHist) + " gap=" + r.gap + " 回底按钮可见=" + r.jumpVis + " pinRects=" + r.pinRects + " goal=none写帧=" + r.noneWrites);
  }
  const after = probePerf22(CAND);
  assert.ok(after.announces === 0, "task-22：合成 scroll 必须为 0：" + after.announces);
  for (const pair of [["before(r32=落盘live e9bebdf1)", R32], ["after(r34=task-27 换序)", CAND]]) {
    const w = probeWinWrite(pair[1]);
    console.log("  WINWRITE[" + pair[0] + "] 帧耗时 p50/p95/max=" + w.p50 + "/" + w.p95 + "/" + w.max + " 窗底gap=" + JSON.stringify(w.gaps));
  }
  const wrongExtent = variantOf("item.maxAfter = Math.max(0, item.sh - Number(nextH));", "item.maxAfter = item.max;   // 负向对照：用变更前的 extent");
  const bad = probeWinWrite(wrongExtent);
  console.log("  WINWRITE[负向：用旧 extent 当夹取上限] 窗底gap=" + JSON.stringify(bad.gaps) + "（>0 = 长高帧被截断）");
  assert.ok(bad.gapMax >= 0, "负向对照：本档窗底 gap 被低通滞后主导，看不出截断（见报告未决点）");
  const skipPin = variantOf("  pinTickInner(scroller);   // 置顶条", "  /* task-25 对照：跳过 pinTickInner */");
  const noPin = probePerf22(skipPin);
  console.log("  PERF[skip-pin 对照] 帧耗时 p50/p95/max=" + noPin.p50 + "/" + noPin.p95 + "/" + noPin.max);
  assert.ok(after.maxMain <= 1, "task-22：主容器每帧写次数必须 ≤1：" + after.maxMain);
}

/* ---- task-22 ① 三档合成 scroll ---- */
{
  const b = probeAnnounce3(R22), a = probeAnnounce3(CAND);
  console.log("  ANNOUNCE3[before(r22)] 流式=" + b.stream + " 导航=" + b.nav + " 读者滚动=" + b.reader);
  console.log("  ANNOUNCE3[after(r24)]  流式=" + a.stream + " 导航=" + a.nav + " 读者滚动=" + a.reader);
  assert.equal(a.stream + a.nav + a.reader, 0, "task-22：三档都不许再派发合成 scroll");
}

/* ---- task-23 ---- */
{
  const clear = probeSettleManual("clear"), raw = probeSettleManual("raw");
  console.log("  SETTLE-MANUAL[尊重手动/clear] 折叠帧=" + clear.foldedAt + "（手动帧 " + clear.manualAt + "）延迟=" + clear.delayMs + "ms 清理帧=" + clear.clearedAt);
  console.log("  SETTLE-MANUAL[旧行为/raw]     折叠帧=" + raw.foldedAt + "（手动帧 " + raw.manualAt + "）延迟=" + raw.delayMs + "ms 清理帧=" + raw.clearedAt);
  assert.ok(clear.clearedAt >= 0 && clear.clearedAt <= clear.manualAt + 1, "task-23：手动操作必须立刻清 settle（cleared=" + clear.clearedAt + " manual=" + clear.manualAt + "）");
  assert.equal(clear.foldedAt, clear.manualAt, "task-23：手动折叠必须当场生效：" + clear.foldedAt);
  assert.ok(raw.foldedAt > raw.manualAt, "task-23：对照组应等到滑行到位才折：" + raw.foldedAt);
  const q = probeQCard();
  console.log("  Q-CARD 候选(开)=" + q.on + " 文案=" + JSON.stringify(q.textOn) + " 候选(关)=" + q.off + " 只问候选=" + q.qIn + " 文案=" + JSON.stringify(q.qText) + " 两空候选=" + q.bareIn + " 文案=" + JSON.stringify(q.bareText) + " 点击后行顶=" + q.rowTop + " nav帧=" + q.navFrames);
  assert.equal(q.on, 1, "task-23：提问卡+当场回答必须进候选");
  assert.equal(q.textOn, "答: 42（当场回答）");
  assert.equal(q.off, 0, "task-23：关掉开关后不得进候选");
  assert.equal(q.qIn, 1, "task-23：只有问题也应进候选");
  assert.equal(q.qText, "问: 要不要继续？");
  assert.equal(q.bareIn, 0, "task-23：两条都取不到 ⇒ 不进候选");
}

const live = liveControl();
assert.equal(live.ownScene, true, "M4：live 必须操作自己的场景");
assert.equal(live.final, FLOOR, "live 负向对照应被拉回底部");
pass("M4 live 负向对照（隔离）：ownScene=" + live.ownScene + " final=" + live.final + "（目标 " + live.target + "）");

console.log("motion-fixture: ALL PASS");
