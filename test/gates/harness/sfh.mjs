/**
 * sfh.mjs — audit2 独立 in-VM 夹具（不 import 任何既有夹具；DOM 桩自行实现）
 * 用法：import { load, scene } from "./sfh.mjs";
 * 每个 env 独立 clock/DOM/rAF 队列；pump(frames, stepMs) 推进假时钟并执行 rAF 回调。
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";

const REACT_STUB = { createElement: () => null, useState: (v) => [v, () => {}], useEffect() {}, useLayoutEffect() {}, useRef: (v) => ({ current: v }), useMemo: (fn) => fn(), useCallback: (fn) => fn, memo: (c) => c, Fragment: Symbol("F"), createContext: () => ({}) };
const REACT_REQUIRE = (name) => (name === "react" ? REACT_STUB : {});

function makeStyle() {
  const m = new Map();
  return { getPropertyValue: (k) => m.get(k) || "", setProperty: (k, v) => m.set(k, String(v)), removeProperty: (k) => m.delete(k) };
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
    if (p.startsWith(":scope")) continue;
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
function descendants(el, out = []) { for (const c of el.children) { out.push(c); descendants(c, out); } return out; }
function markConnected(el, on) { el.isConnected = on; for (const c of el.children) markConnected(c, on); }

class NodeStub {}
class ElementStub extends NodeStub {
  constructor(tag, all) {
    super();
    this.tagName = String(tag).toUpperCase();
    this.style = makeStyle();
    this.children = [];
    this.parentElement = null;
    this.className = ""; this.id = ""; this.isConnected = true;
    this.scrollHeight = 0; this.clientHeight = 0; this.offsetHeight = 0;
    this._text = ""; this._attrs = new Map();
    this._lis = new Map(); this._rect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    this._scroll = { top: 0 }; this._overflowY = "visible";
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
  get scrollTop() { const max = Math.max(0, this.scrollHeight - this.clientHeight); return Math.min(Math.max(this._scroll.top, 0), max); }
  set scrollTop(next) {
    const max = Math.max(0, this.scrollHeight - this.clientHeight);
    const v = Math.min(Math.max(Number(next) || 0, 0), max);
    const prev = Math.min(Math.max(this._scroll.top, 0), max);
    const changed = v !== this._scroll.top;
    this._scroll.top = v;
    const g = this._gate;
    if (g) { g.scrollWrites += 1; if (changed) g.scrollChanges += 1; if (g.log !== null) g.log.push({ prev, next: v, changed }); }
    if (changed && this._q2) this._q2.push(this);       // 真实浏览器语义：赋值不同步派发 scroll
  }
  scrollTo(arg) { this.scrollTop = (arg && typeof arg === "object") ? Number(arg.top) || 0 : Number(arg); }
  scrollBy(arg) { this.scrollTop += (arg && typeof arg === "object") ? Number(arg.top) || 0 : Number(arg) || 0; }
  scrollIntoView(arg) {
    const block = arg && typeof arg === "object" ? (arg.block || "start") : "start";
    let sc = this.parentElement;
    while (sc && sc._overflowY !== "auto" && sc._overflowY !== "scroll") sc = sc.parentElement;
    if (!sc) return;
    const scRect = sc.getBoundingClientRect(); const r = this.getBoundingClientRect();
    const height = r.height || (r.bottom - r.top);
    const top = sc.scrollTop + r.top - scRect.top; const view = sc.clientHeight;
    let want;
    if (block === "center") want = top - (view - height) / 2;
    else if (block === "end") want = top - (view - height);
    else if (block === "nearest") { const cur = sc.scrollTop; want = top < cur ? top : (top + height > cur + view ? top + height - view : cur); }
    else want = top;
    want = Math.max(0, Math.min(Math.max(0, sc.scrollHeight - sc.clientHeight), want));
    Object.getOwnPropertyDescriptor(ElementStub.prototype, "scrollTop").set.call(sc, want);  // 原生滚动不经 JS 写层
  }
  get textContent() { return this._text; } set textContent(v) { this._text = String(v); }
  get innerHTML() { return this._text; } set innerHTML(v) { this._text = String(v); }
  get lastElementChild() { return this.children.length ? this.children[this.children.length - 1] : null; }
  get firstElementChild() { return this.children.length ? this.children[0] : null; }
  setAttribute(k, v) { this._attrs.set(k, String(v)); if (k === "id") this.id = String(v); if (k === "class") this.className = String(v); }
  getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
  removeAttribute(k) { this._attrs.delete(k); if (k === "id") this.id = ""; }
  hasAttribute(k) { return this._attrs.has(k); }
  toggleAttribute(k, on) { if (on) this._attrs.set(k, ""); else this._attrs.delete(k); return this._attrs.has(k); }
  appendChild(c) { if (c.parentElement) c.parentElement.removeChild(c); c.parentElement = this; markConnected(c, true); this.children.push(c); return c; }
  insertBefore(c, ref) { this.appendChild(c); if (ref) { const i = this.children.indexOf(c); const j = this.children.indexOf(ref); if (i >= 0 && j >= 0) { this.children.splice(i, 1); this.children.splice(j, 0, c); } } return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentElement = null; markConnected(c, false); return c; }
  remove() { if (this.parentElement) this.parentElement.removeChild(this); else markConnected(this, false); }
  contains(o) { let n = o; while (n) { if (n === this) return true; n = n.parentElement; } return false; }
  closest(sel) { let n = this; while (n) { if (n instanceof ElementStub && matches(n, sel)) return n; n = n.parentElement; } return null; }
  matches(sel) { return matches(this, sel); }
  querySelector(sel) { if (this._gate) this._gate.qsCalls += 1; const s = String(sel).trim(); if (s.startsWith(":scope > ")) { const sub = s.slice(9); return this.children.find((c) => matches(c, sub)) || null; } return descendants(this).find((e) => matches(e, s)) || null; }
  querySelectorAll(sel) { if (this._gate) this._gate.qsaCalls += 1; const s = String(sel).trim(); if (s.startsWith(":scope > ")) { const sub = s.slice(9); return this.children.filter((c) => matches(c, sub)); } return descendants(this).filter((e) => matches(e, s)); }
  getElementsByTagName() { return []; }
  getBoundingClientRect() { if (this._gate) this._gate.rectCalls += 1; return this._rect; }
  addEventListener(t, fn) { const l = this._lis.get(t) || []; l.push(fn); this._lis.set(t, l); }
  removeEventListener(t, fn) { const l = this._lis.get(t) || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }
  dispatchEvent(ev) { const e = ev || {}; for (const fn of (this._lis.get(e.type) || []).slice()) fn.call(this, { preventDefault() {}, stopPropagation() {}, ...e, target: e.target || this, currentTarget: this }); return true; }
  click() { this.dispatchEvent({ type: "click", target: this }); }
  focus() {}
}

function buildSandbox() {
  const ALL = [];
  const micro = [];
  const scrollQ = [];
  const timers = [];
  const rafQ = [];
  let clock = 0, reduced = false, timerId = 1;
  /** 门禁侧自测计数（产品零埋点）：fake DOM 的写/读/查询调用都由这里数，和客户端内部状态无关。 */
  const gate = {
    scrollWrites: 0,       // 原型 scrollTop setter 被调用次数（含 no-op）
    scrollChanges: 0,      // 其中真实改变落点的次数（≈ 旧 writeCount 的"真实写"）
    nativeWrites: 0,       // 夹具用 protoSet 模拟的"原生写"（不经 JS 写层）
    officialAttempts: 0,   // 夹具模拟的"官方写"尝试次数（含被吸收的）
    rectCalls: 0, qsCalls: 0, qsaCalls: 0,
    frames: 0,
    log: null,             // 需要逐笔明细时置为 []（记录 {prev,next,changed}）
    reset() { this.scrollWrites = 0; this.scrollChanges = 0; this.nativeWrites = 0; this.officialAttempts = 0; this.rectCalls = 0; this.qsCalls = 0; this.qsaCalls = 0; this.frames = 0; this.log = null; },
  };
  const make = (tag) => { const el = new ElementStub(tag, ALL); el._q2 = scrollQ; el._gate = gate; return el; };
  /** 夹具侧"官方写"：记一次尝试再交给产品写层（被吸收也算一次尝试）。 */
  const officialWrite = (el, value) => { gate.officialAttempts += 1; el.scrollTop = value; return el.scrollTop; };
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
  const body = make("body"); const html = make("html");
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
    performance: null,
  };
  const sandbox = {
    window: win, document: documentStub, console,
    performance: { now: () => clock },
    setTimeout: (fn, ms) => { const id = timerId++; timers.push({ id, at: clock + (Number(ms) || 0), fn }); return id; },
    clearTimeout: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    setInterval: () => 0, clearInterval: () => {},
    queueMicrotask: (fn) => { micro.push(fn); },
    getComputedStyle: win.getComputedStyle,
    localStorage: win.localStorage,
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    Element: ElementStub, HTMLElement: ElementStub, Node: NodeStub, Event: class { constructor(t) { this.type = t; } }, CustomEvent: class { constructor(t) { this.type = t; } },
    navigator: { userAgent: "node" }, Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Error, Promise, Symbol, WeakMap, WeakSet, Map, Set, isFinite, isNaN, parseInt, parseFloat, queueMicrotask2: null,
  };
  win.performance = sandbox.performance;
  sandbox.globalThis = sandbox;
  win.document = documentStub;
  vm.createContext(sandbox);
  const flushScroll = () => { let g = 0; while (scrollQ.length && g < 500) { g += 1; const q = scrollQ.splice(0, scrollQ.length); for (const el of q) el.dispatchEvent({ type: "scroll", target: el, currentTarget: el }); } };
  const flushMicro = () => { let g = 0; while (micro.length && g < 200) { g += 1; const q = micro.splice(0, micro.length); for (const fn of q) fn(); } };
  const runTimers = () => { let g = 0; while (g < 500) { g += 1; const due = timers.filter((t) => t.at <= clock); if (!due.length) break; for (const t of due) { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); t.fn(); } flushMicro(); } };
  const pump = (frames, step = 16.7) => {
    for (let i = 0; i < frames; i += 1) {
      gate.frames += 1;
      flushScroll();
      clock += step;
      runTimers();
      const q = rafQ.splice(0, rafQ.length);
      for (const fn of q) fn(clock);
      flushMicro();
    }
  };
  const frame = (step = 16.7) => pump(1, step);
  const advance = (ms) => { clock += Number(ms) || 0; runTimers(); flushMicro(); };   // 只推时钟/定时器，不跑 rAF（给直接调 enterTick 的用例）
  const protoSet = (el, v) => { gate.nativeWrites += 1; Object.getOwnPropertyDescriptor(ElementStub.prototype, "scrollTop").set.call(el, v); flushScroll(); };
  return { sandbox, win, document: documentStub, body, html, ALL, pump, frame, advance, protoSet, officialWrite, gate, flushMicro, flushScroll, setReduced: (v) => { reduced = !!v; }, make, clockNow: () => clock, rafPending: () => rafQ.length, timerCount: () => timers.length, ElementStub, scrollQ };
}

/** 载入 client.js，在 exports.apply 锚点前注入 hook（hook 里可用模块作用域标识符）。 */
export function load(sourcePath, hook = "") {
  let source = readFileSync(sourcePath, "utf8");
  const anchor = "exports.apply = apply;";
  if (!source.includes(anchor)) throw new Error("anchor not found");
  source = source.replace(anchor, hook + "\n" + anchor);
  const env = buildSandbox();
  vm.runInContext(source, env.sandbox, { filename: sourcePath });
  if (!env.win.__captured) throw new Error("factory not registered");
  env.win.__captured(REACT_REQUIRE);
  return env;
}

export function makeScene(env, opts = {}) {
  const sh = opts.scrollHeight ?? 5000, ch = opts.clientHeight ?? 600;
  const scroller = env.make("div");
  scroller._overflowY = "auto";
  scroller.scrollHeight = sh; scroller.clientHeight = ch;
  scroller._rect = { top: 0, bottom: ch, left: 0, right: 800, width: 800, height: ch, x: 0, y: 0 };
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

export const HOOK = [
  "window.__sf = {",
  "  mainFollowTick, tickFollowInner, tickLoop, slide, writeTop, navigate, hold, release, rearm, mainScroller, ensureTickLoop,",
  "  gateOfficialMode, smoothTail, expStep, navBudget, takeOverSnap, syncSession, updateJumpGate,",
  "  noteScrollIntent, onNavIntentInput, onMainScroll, onToBottomClick, wireWindow, winOf, winAtFloor, liveWindows, winState, settleToPrompt,",
  "  setState: (p) => { Object.assign(state, p); },",
  "  setPinRows: (rows) => { pinRows = rows; },",
  // 门禁侧自测：内部诊断面已随 C8 剥离，可见状态只用功能字段 + fake DOM 计数器（env.gate）。
  "  get: () => ({ writer, goalKind, navActive, goalPos, goalEl, followWrote, tailWant, moveCount, tickCount, navUntil, baseSt, baseSh, releaseReason, hasScroller: followScroller !== null, hasGoalEl: goalEl !== null }),",
  "  consts: () => ({ TICK_MIN_MS, TAIL_TAU_MS, FEED_TAU, SETTLE_PAD, SETTLE_MAX_MS, DEFAULTS: { ...DEFAULTS } }),",
  "};",
].join("\n");

export { ElementStub };
