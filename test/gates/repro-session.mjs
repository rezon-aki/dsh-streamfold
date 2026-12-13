/**
 * 运动层定向夹具（in-vm，隔离版）：每个 sandbox 有自己的 DOM 登记表与时钟（修 M4 的跨 sandbox 泄漏），
 * 只驱动运动核，不跑结构扫描。除主场景外，对 B1/B2/M1/M2/M3 各跑一次"反补丁"变体做前后对照。
 *
 *   node test/gates/motion-fixture.mjs [candidate]
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const CAND = process.argv[2] || process.env.CANDIDATE || new URL("./fixtures/client-r12.js", import.meta.url).pathname;
const LIVE = new URL("./fixtures/live-before-r2.js", import.meta.url).pathname;   // 活文件已是本候选，负向对照钉在冻结的 r2-之前版本
const FLOOR = 4400;
const PINWANT = 988;

const HOOK_C = [
  "window.__sfTest = {",
  "  mainFollowTick, ensureTickLoop, writeTop, navigate, hold, release, rearm, slide, mainScroller, syncSession,",
  "  input: (ev) => noteScrollIntent(ev), addWindow: (el) => wireWindow(el), toBottomClick: (ev) => onToBottomClick(ev),",
  "  setPinRows: (rows) => { pinRows = rows; }, setState: (patch) => { Object.assign(state, patch); },",
  "  writer: () => writer, goal: () => goalKind, isNav: () => navActive, wrote: () => followWrote,",
  "  lastNav: () => lastNav, step: () => lastStep, moves: () => moveCount,",
  "  counters: () => ({ blocked: snapBlocked, passed: passedOfficial, foreign: foreignLanded, releaseBy: { ...releaseBy }, rearmCount }),",
  "  io: () => ({ ...ioErrors }), errors: () => ({ tickErrors, lastTickError }),",
  "};",
].join("\n");
const HOOK_L = [
  "window.__sfTest = {",
  "  mainFollowTick, ensureTickLoop, mainScroller,",
  "  setPinRows: (rows) => { pinRows = rows; },",
  "  errors: () => ({ tickErrors, lastTickError }),",
  "};",
].join("\n");

/* ---- 反补丁：把某条修法退回旧行为，用来取"前"的数字 ---- */
const PATCH = {
  B2_off: [{ from: "  followWrote = sc === null ? null : sc.scrollTop;", to: "  /* B2 off */" }],
  B1_off: [
    { from: "      if (fl - next > 1) return false;", to: "      if (fl - next > 1) { release(\"external\"); return false; }" },
    { from: "      settleForeign();                                        // 非贴底外部写：放行 + 重设基准（不交权、不改 goal）", to: "      release(\"external\");" },
  ],
  M1_off: [{ from: "  if (spec && spec.instant && prefersReduced()) {", to: "  if (false && spec && spec.instant && prefersReduced()) {" }],
  M2_off: [{ from: "      if (!/^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| )$/.test(event.key)) return;", to: "      if (!/^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| )$/.test(event.key)) return;\n      { const s0 = mainScroller(); if (s0 !== null && event.target !== s0 && !s0.contains(event.target)) return; }" }],
  M3_off: [{ from: "    } catch (err) { ioErrors.absorb += 1; ioErrors.last = \"absorb: \" + String((err && err.message) || err); return false; }", to: "    } catch (err) { throw err; }" }],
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
    this.tagName = String(tag).toUpperCase();
    this.style = makeStyle();
    this.children = [];
    this.parentElement = null;
    this.className = "";
    this.id = "";
    this.isConnected = true;
    this.scrollHeight = 0;
    this.clientHeight = 0;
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
  get scrollTop() {
    const max = Math.max(0, this.scrollHeight - this.clientHeight);
    return Math.min(Math.max(this._scroll.top, 0), max);
  }
  set scrollTop(next) {
    const max = Math.max(0, this.scrollHeight - this.clientHeight);
    const v = Math.min(Math.max(Number(next) || 0, 0), max);
    const changed = v !== this._scroll.top;
    this._scroll.top = v;
    if (changed) this.dispatchEvent({ type: "scroll", target: this });
  }
  scrollTo(arg) { this.scrollTop = (arg && typeof arg === "object") ? Number(arg.top) || 0 : Number(arg) || 0; }
  scrollBy(arg) { const d = (arg && typeof arg === "object") ? Number(arg.top) || 0 : Number(arg) || 0; this.scrollTop += d; }
  scrollIntoView() {}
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
    for (const fn of (this._lis.get(e.type) || []).slice()) fn.call(this, { preventDefault() {}, stopPropagation() {}, ...e, target: e.target || this, currentTarget: this });
    return true;
  }
  click() { this.dispatchEvent({ type: "click", target: this }); }
  focus() {}
}

function buildSandbox() {
  const ALL = [];
  let clock = 0;
  let reduced = false;
  const rafQ = [];
  const make = (tag) => new ElementStub(tag, ALL);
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
    performance: { now: () => clock },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    queueMicrotask: (fn) => fn(),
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
  const pump = (frames, step = 16.7) => {
    for (let i = 0; i < frames; i += 1) {
      clock += step;
      const q = rafQ.splice(0, rafQ.length);
      for (const fn of q) fn(clock);
    }
  };
  const protoSet = (el, v) => Object.getOwnPropertyDescriptor(ElementStub.prototype, "scrollTop").set.call(el, v);
  return { sandbox, win, document: documentStub, body, html, ALL, pump, protoSet, setReduced: (v) => { reduced = !!v; }, make };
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
  env.win.__captured((name) => (name === "react" ? { createElement: () => null, useState: (v) => [v, () => {}], useEffect() {}, useLayoutEffect() {}, useRef: (v) => ({ current: v }), useMemo: (fn) => fn(), useCallback: (fn) => fn, memo: (c) => c, Fragment: Symbol("F"), createContext: () => ({}) } : {}));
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
  env.pump(1, 10000);   // 静置 10s：时钟前进但帧循环已停 ⇒ 不吃帧
  const __st0 = scroller.scrollTop;
  bar.click();
  env.pump(1);
  console.log("  IDLE-FIRST-STEP=" + Math.round(scroller.scrollTop - __st0) + "px  gap0=" + Math.round(PINWANT - __st0) + "px  (target " + PINWANT + ")");

  assert.equal(T.writer(), "us"); assert.equal(T.goal(), "element"); assert.equal(T.isNav(), true);
  let pulledBack = false;
  for (let i = 0; i < 200; i += 1) {
    scroller.scrollTop = FLOOR;                                   // 官方贴底写：普通赋值，走候选写层
    if (mode === "io") { if (i % 3 === 0) { row.scrollIntoView(); scroller.scrollBy(0, 0); } }   // 探针 I
    if (scroller.scrollTop > T.wrote() + 0.5) pulledBack = true;
    env.pump(1);
    if (!T.isNav() && Math.abs(scroller.scrollTop - PINWANT) <= 0.5) break;
  }
  assert.equal(pulledBack, false, mode + "：被官方贴底写拉回");
  assert.ok(Math.abs(scroller.scrollTop - PINWANT) <= 0.5, mode + "：final=" + scroller.scrollTop);
  assert.equal(T.writer(), "us");
  assert.equal(T.goal(), "none");
  assert.equal(T.counters().releaseBy.external, 0, "不许再有 release(external)");
  assert.ok(T.counters().blocked > 0, "应有吸收");
  const rec = { final: Math.round(scroller.scrollTop * 100) / 100, blocked: T.counters().blocked, external: T.counters().releaseBy.external || 0, goal: T.goal() };
  // 停在中途：官方贴底写继续被吸收
  const kept = scroller.scrollTop;
  for (let i = 0; i < 5; i += 1) { scroller.scrollTop = FLOOR; env.pump(1); }
  assert.ok(Math.abs(scroller.scrollTop - kept) <= 0.5, "停在中途后不得被拉回");
  return rec;
}
function s1AndI_before(mode) {
  const env = load(CAND, HOOK_C, PATCH.B1_off);
  const T = env.win.__sfTest;
  const { scroller, row } = scene(env);
  T.setPinRows([row]);
  atFloorFollowing(env, scroller, T, FLOOR);
  env.document.querySelector("[data-dshsf-pin]").click();
  for (let i = 0; i < 200; i += 1) {
    scroller.scrollTop = FLOOR;
    if (mode === "io") { if (i % 3 === 0) { row.scrollIntoView(); scroller.scrollBy(0, 0); } }
    env.pump(1);
  }
  return { final: scroller.scrollTop, external: T.counters().releaseBy.external || 0, goal: T.goal(), writer: T.writer() };
}

function probeC(patches) {
  const env = load(CAND, HOOK_C, patches);
  const T = env.win.__sfTest;
  const { scroller } = scene(env);
  T.setPinRows([]);
  atFloorFollowing(env, scroller, T, FLOOR);
  scroller.scrollTop = 4350;                       // 官方保位写（非贴底，普通赋值）
  const mid = { writer: T.writer(), goal: T.goal(), external: T.counters().releaseBy.external || 0, wrote: Math.round(T.wrote()) };
  scroller.scrollHeight = 5300;                    // floor 4700
  env.pump(220);
  return { ...mid, final: Math.round(scroller.scrollTop) };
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
  return { final: Math.round(scroller.scrollTop), nav: T.isNav(), why: (T.lastNav() || {}).why || null };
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
  Object.defineProperty(scroller, "clientHeight", { configurable: true, get() { n += 1; if (n === 1) throw new Error("boom"); return 600; } });
  let threw = null;
  try { scroller.scrollTop = 100; } catch (err) { threw = String((err && err.message) || err); }
  return { threw, absorbErrors: T.io().absorb, pos: Math.round(scroller.scrollTop) };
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

/* ------------------------------------------------------------ 跑 -- */
console.log("repro-session: candidate = " + CAND);
function sessionSwitch(order) {
  const env = load(CAND, HOOK_C, []);
  const T = env.win.__sfTest;
  const a = scene(env);
  T.setPinRows([a.row]);
  atFloorFollowing(env, a.scroller, T, FLOOR);
  assert.equal(T.writer(), "us");
  const holder = env.make("div"); holder.setAttribute("data-conversation-session", "A"); env.body.appendChild(holder);
  T.syncSession();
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
  a.scroller.remove();
  env.body.appendChild(scB);
  if (order === "sync-first") { T.syncSession(); T.ensureTickLoop(); env.pump(1); }
  else { T.ensureTickLoop(); env.pump(1); T.syncSession(); }
  const mv0 = T.moves(), pos0 = scB.scrollTop;
  for (let i = 0; i < 60; i += 1) { scB.scrollHeight += 40; T.ensureTickLoop(); env.pump(1); }
  const writes = T.moves() - mv0, moved = +(scB.scrollTop - pos0).toFixed(2);
  const floor0 = scB.scrollHeight - scB.clientHeight;
  env.protoSet(scB, floor0);
  T.ensureTickLoop(); env.pump(1);
  const reWriter = T.writer(), reGoal = T.goal();
  const pos1 = scB.scrollTop;
  scB.scrollHeight += 200;
  T.ensureTickLoop(); env.pump(120);
  return { order, writes, moved, floor0, reWriter, reGoal, followed: +(scB.scrollTop - pos1).toFixed(2) };
}
for (const order of ["sync-first", "tick-first"]) {
  const sw = sessionSwitch(order);
  assert.equal(sw.writes, 0, "B1[" + order + "] 60 帧程序化写必须为 0：" + sw.writes);
  assert.equal(sw.moved, 0, "B1[" + order + "] 位置必须不变：" + sw.moved);
  assert.equal(sw.reWriter, "us", "B1[" + order + "] 官方到末端必须接回");
  assert.equal(sw.reGoal, "tail");
  assert.ok(sw.followed > 150, "B1[" + order + "] 接回后必须继续跟尾：" + sw.followed);
  console.log("  SESSION-SWITCH[" + order + "] 60 帧写=" + sw.writes + " Δpx=" + sw.moved + "（视图停 0，floor=" + sw.floor0 + "）→ 官方到末端接回 writer=" + sw.reWriter + "/goal=" + sw.reGoal + " → 再长高跟尾 +" + sw.followed + "px");
}
console.log("repro-session: DONE");
