/**
 * sfh-auto.mjs — 第 3 轮自动扫描装置基座（从 .scratch/perf-round2/static/sfh-perf2.mjs 派生）
 *
 * 与 sfh-perf2 的差异（只有装置侧，不改被测代码）：
 *   ⑦ HOOK 改为包裹 scanStructure：schedule() 直调 scanStructure（client.js:2997），
 *      只包公共 scan 会数漏自动扫描 —— 这是第 2 轮 bench 的计数口径 bug（GATE-AUDIT §8.3）。
 *      scans/scanLog 挂在 window.__sf；scanLog 记每次扫描的节点访问增量。
 *   ⑧ fireMutation 按真 MutationObserver 语义过滤：attributes 记录受 attributeFilter 白名单约束
 *      （负向对照「去 attributeFilter 三项」必须真的收不到事件，否则负向假绿）。
 *      未带 attributeName 的旧式投递（第 2 轮 bench 兼容）仍按"投递"处理。
 *   其余计数器 C、迷你 DOM、pump/帧/定时器、MO 捕获、load/makeScene 与 sfh-perf2 一致。
 *
 * 只读：不改 lib/client.js，只在 vm 沙箱里给 DOM 桩加计数。
 * 单一实现：原 sfh-auto-r5.mjs 的增补（document.hidden/visibilitychange、隐藏页 rAF 暂停、
 * localStorage 计数、内部只读锚点）已并入本文件；spark 统计由 load 的 opts.sparkStats 开启，
 * 其余探针保持原行为。
 */
import { instrumentSparkSource } from "./sparkprobe.mjs";
import { readFileSync } from "node:fs";
import vm from "node:vm";

/* ---------------------------------------------------------------- 计数器 -- */
const NUM_KEYS = [
  "qsa", "qs", "qsaDoc", "qsDoc", "descVisited", "descVisitedDoc", "matches", "matchParts", "attrTests",
  "closest", "closestHops", "containsCalls", "getElemTag",
  "getAttr", "hasAttr", "setAttr", "remAttr", "toggleAttr", "datasetOps",
  "textReads", "textNodes", "textChars", "textWrites", "childNodesReads",
  "rects", "offsetH", "scrollH", "clientH", "scrollTopReads", "scrollTopWrites", "scrollTopChanged", "gcs",
  "styleReads", "styleWrites", "classWrites",
  "createEl", "appendChild", "insertBefore", "removeChild", "removeEl", "addEv", "removeEv", "dispatchEv",
  "timerSet", "timerClear", "rafReq", "moFire", "moRecords",
  "newSet", "newMap", "newWeakSet", "newWeakMap", "arrAlloc",
  "rangeRects", "canvasOps", "canvasClear", "canvasStrokes", "canvasFills", "canvasGrads", "canvasResizes",
  "perfNow", "toFixed",
];
let CANVAS = false;
export function setCanvas(v) { CANVAS = !!v; }
export const C = {};
for (const k of NUM_KEYS) C[k] = 0;
C.arrCalls = {}; C.arrCb = {}; C.arrElems = {};
C.phase = {}; C.calls = {};
C.reset = () => {
  for (const k of NUM_KEYS) C[k] = 0;
  C.arrCalls = {}; C.arrCb = {}; C.arrElems = {};
  C.phase = {}; C.calls = {};
};
C.snap = () => {
  const o = {};
  for (const k of NUM_KEYS) o[k] = C[k];
  o.arrCalls = Object.assign({}, C.arrCalls);
  o.arrCb = Object.assign({}, C.arrCb);
  o.arrElems = Object.assign({}, C.arrElems);
  return o;
};
C.phaseEnd = (name, s) => {
  let p = C.phase[name];
  if (p === undefined) { p = { calls: 0 }; for (const k of NUM_KEYS) p[k] = 0; C.phase[name] = p; }
  p.calls += 1;
  for (const k of NUM_KEYS) p[k] += C[k] - s[k];
  p.arrAlloc = p.arrAlloc === undefined ? C.arrAlloc - s.arrAlloc : p.arrAlloc + (C.arrAlloc - s.arrAlloc);
  for (const m of Object.keys(C.arrCalls)) p["arr_" + m] = (p["arr_" + m] || 0) + (C.arrCalls[m] - (s.arrCalls[m] || 0));
};
export const reset = C.reset;
export const snap = C.snap;

/* ------------------------------------------------- 自动扫描装置（HOOK） -- */
const NL = String.fromCharCode(10);

/**
 * 自动扫描装置 hook：注入在被测模块作用域内（exports.apply 锚点前）。
 * 口径：计数必须包 scanStructure（schedule() 直调它，只包公共 scan 会数漏自动扫描）。
 * scans/scanLog 挂在每个 env 自己的 window.__sf 上；scanLog 记每次扫描的节点访问增量（D2 斜率用）。
 */
export const HOOK = [
  "window.__sf = {};",
  "  window.__sf.sparks = typeof sparks !== 'undefined' ? sparks : null;",
  "(function () {",
  "  const P = __PF;",
  "  window.__sf.scans = 0;",
  "  window.__sf.scanLog = [];",
  "  window.__sf.resetScans = () => { window.__sf.scans = 0; window.__sf.scanLog = []; };",
  "  const __phaseSnap = () => { const o = {}; for (const k of Object.keys(P.phase)) o[k] = Object.assign({}, P.phase[k]); return o; };",
  "  const __phaseDelta = (a, b) => { const o = {}; for (const k of Object.keys(b)) { const base = a[k] || {}; const d = {}; for (const f of Object.keys(b[k])) d[f] = (b[k][f] || 0) - (base[f] || 0); o[k] = d; } return o; };",
  "  const __ss0 = scanStructure;",
  "  scanStructure = function (...a) {",
  "    const s0 = P.snap();",
  "    const ph0 = __phaseSnap();",
  "    try { return __ss0.apply(this, a); }",
  "    finally {",
  "      window.__sf.scans += 1;",
  "      window.__sf.scanLog.push({ n: window.__sf.scans, scope: String(a[0] || 'full'), qsa: P.qsa - s0.qsa, descVisited: P.descVisited - s0.descVisited, descVisitedDoc: P.descVisitedDoc - s0.descVisitedDoc, matches: P.matches - s0.matches, getAttr: P.getAttr - s0.getAttr, timerSet: P.timerSet - s0.timerSet, phase: __phaseDelta(ph0, __phaseSnap()) });",
  "    }",
  "  };",
  "  window.__sf.scanStructure = scanStructure;",
  "  window.__sf.scan = scan;",
  "  window.__sf.liveWindows = () => Array.from(liveWindows);",
  "  window.__sf.liveWindowsDelete = (el) => liveWindows.delete(el);",
  "  window.__sf.mem = () => ({ liveWindows: liveWindows.size, chipEls: chipEls.size, pinRows: pinRows.length, foldStaged: foldStaged.length, foldTimers: foldTimers.length, autoThinks: autoThinks.size, autoTools: autoTools.size, answerRowCache: answerRowCache.size, manualState: manualState.size, clickQueue: clickQueue.length });",
  "  window.__sf.state = () => state;",
  "  window.__sf.setState = (p) => { Object.assign(state, p); };",
  "  window.__sf.setSettings = (p) => setSettings(p);",
  "  window.__sf.setAllowAnim = (v) => { allowAnim = !!v; };",
  "  window.__sf.ensureTickLoop = ensureTickLoop;",
  "  window.__sf.schedule = () => schedule();",
  "  window.__sf.observerRegistered = () => observer !== null;",
  "  window.__sf.lastScan = () => lastScan;",
  "  window.__sf.runningState = () => ({ wasRunning, runningSticky, lastRunningAt, lastUserKey, sessionKey });",
  "  window.__sf.turnClosed = (t) => turnClosed(t);",
  "  window.__sf.settleState = () => ({ settleArm: settleArm !== null, settleTurn: settleTurn === null ? null : String(settleTurn) });",
  "  window.__sf.setManual = (t, v) => setManual(t, v);",
  "  window.__sf.manualOf = (t) => manualState.get(t);",
  "  window.__sf.chatRows = () => chatRows();",
  "  window.__sf.rowsCacheSize = () => (typeof rowsCache === 'undefined' || rowsCache === null ? null : rowsCache.length);",
  "  window.__sf.pendingScope = () => (typeof pendingScope === 'undefined' ? null : pendingScope);",
  "  window.__sf.tagThinkWindow = (el) => tagThinkWindow(el);",
  "  window.__sf.fallbackArmed = () => (typeof textFallbackArmed === 'undefined' ? null : textFallbackArmed);",
  "  window.__sf.fallbackTimer = () => (typeof textFallbackTimer === 'undefined' ? null : textFallbackTimer);",
  "  window.__sf.pinTick = (sc) => pinTickInner(sc);",
  "  window.__sf.readerState = () => ({ writer: String(writer), goalKind: String(goalKind), navActive: !!navActive, navRecheck: navRecheck !== null, ticking: !!ticking, tickCount: Number(tickCount), frameCh: Number(frameCh), frameTop: Number(frameTop), jumpgate: document.documentElement.hasAttribute('data-dshsf-jumpgate') });",
  "  window.__sf.releaseInline = (r) => release(r);",
  "  window.__sf.genState = () => ({ disposed: !!disposed, genCount: Number(genCount) });",
  "  window.__sf.textStampState = () => ({ textStamp: typeof textStamp === 'undefined' ? null : Number(textStamp) });",
  "  window.__sf.keepWire = (body) => releaseKeepWire(body);",
  "  window.__sf.winState = (el) => { const s = winOf(el); return { writer: String(s.writer), nav: !!s.nav, snapped: !!s.snapped }; };",
  "  window.__sf.hasJumpButton = (el) => el.querySelector(':scope > [data-dshsf-jump]') !== null;",
  "  window.__sf.sparkAnchors = () => ({ focus: window.__sf._focusEl || null, forge: window.__sf._forgeEl || null });",
  "  window.__sf.activeWindow = () => activeWindow;",
  "  window.__sf.tailElsSize = () => tailEls.size;",
  "  if (typeof sparks !== 'undefined' && sparks) { const f0 = sparks.focus, g0 = sparks.forge; sparks.focus = function (el) { window.__sf._focusEl = el || null; return f0(el); }; sparks.forge = function (el) { window.__sf._forgeEl = el || null; return g0(el); }; }",
  "})();",
].join(NL);

/** 相位函数（D2a 起存在；老构建只有后四个）——存在才包，避免 hook 引用不存在的标识符。 */
const PHASE_FNS = ["refreshState", "syncWindows", "syncTurns", "syncTextWindows", "syncContextRows"];

/** 相位计数 hook：返回 HOOK + 对存在的相位函数各自包一层 P.phaseEnd。
 *  load(SRC, hookFor, opts) 时 load 会把源码传进来做存在性探测。 */
export function hookFor(source) {
  const extra = [];
  for (const name of PHASE_FNS) {
    if (!new RegExp("function\\s+" + name + "\\s*\\(").test(source)) continue;
    extra.push("  if (typeof " + name + " === 'function') { const __ph_" + name + " = " + name + "; " + name + " = function (...a) { const s0 = P.snap(); try { return __ph_" + name + ".apply(this, a); } finally { P.phaseEnd(" + JSON.stringify(name) + ", s0); } }; }");
  }
  if (!extra.length) return HOOK;
  return HOOK + NL + "(function () {" + NL + "  const P = __PF;" + NL + extra.join(NL) + NL + "})();";
}

/* --------------------------------------------------------------- 迷你 DOM -- */
function makeStyle() {
  const m = new Map();
  const api = {
    getPropertyValue: (k) => { C.styleReads += 1; return m.get(k) || ""; },
    setProperty: (k, v) => { C.styleWrites += 1; m.set(k, String(v)); },
    removeProperty: (k) => { C.styleWrites += 1; m.delete(k); },
  };
  return new Proxy(api, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k !== "string") return undefined;
      C.styleReads += 1;
      return m.has(k) ? m.get(k) : "";
    },
    set(t, k, v) {
      if (k in t) { t[k] = v; return true; }
      C.styleWrites += 1;
      m.set(k, String(v));
      return true;
    },
    deleteProperty(t, k) { if (k in t) return true; C.styleWrites += 1; m.delete(k); return true; },
    has(t, k) { return (k in t) || m.has(k); },
  });
}
function attrSpec(el, spec) {
  const m = /^\[([A-Za-z0-9_:.-]+)(?:([*^$~|]?=)(?:"([^"]*)"|'([^']*)'|([^\]\s]*)))?\]$/.exec(spec);
  if (!m) return false;
  C.attrTests += 1;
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
  C.matches += 1;
  for (const part of String(sel).split(",")) {
    const p = part.trim();
    if (!p) continue;
    C.matchParts += 1;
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
function descendants(el, out = []) {
  for (const c of el.children) { C.descVisited += 1; out.push(c); descendants(c, out); }
  return out;
}
function descendantsDoc(el, out = []) {
  for (const c of el.children) { C.descVisitedDoc += 1; out.push(c); descendantsDoc(c, out); }
  return out;
}
function markConnected(el, on) { el.isConnected = on; for (const c of el.children) markConnected(c, on); }

class NodeStub {}
class ElementStub extends NodeStub {
  constructor(tag, all) {
    super();
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.style = makeStyle();
    this.children = [];
    this.parentElement = null;
    this.isConnected = true;
    this._sh = 0; this._ch = 0; this._oh = 0;
    this._text = ""; this._textNodes = [];
    this._attrs = new Map();
    this.className = ""; this.id = "";
    this._lis = new Map();
    this._rect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    if (this.tagName === "CANVAS") {
      let cw = 0, chh = 0;
      Object.defineProperty(this, "width", { get: () => cw, set: (v) => { cw = Number(v) || 0; C.canvasResizes += 1; }, configurable: true });
      Object.defineProperty(this, "height", { get: () => chh, set: (v) => { chh = Number(v) || 0; C.canvasResizes += 1; }, configurable: true });
    }
    this._scroll = { top: 0 };
    this._overflowY = "visible";
    if (all) all.push(this);
    const self = this;
    const attr = (k) => "data-" + String(k).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
    this.dataset = new Proxy({}, {
      get: (_, k) => { C.datasetOps += 1; const a = self.getAttribute(attr(k)); return a === null ? undefined : a; },
      set: (_, k, v) => { C.datasetOps += 1; self.setAttribute(attr(k), v === undefined || v === null ? "" : String(v)); return true; },
      deleteProperty: (_, k) => { C.datasetOps += 1; self.removeAttribute(attr(k)); return true; },
      has: (_, k) => { C.datasetOps += 1; return self.hasAttribute(attr(k)); },
    });
  }
  addText(s) { const parent = this; const n = { nodeType: 3, nodeValue: String(s), parentElement: parent, get previousSibling() { const arr = parent._textNodes; const i = arr.indexOf(this); return i > 0 ? arr[i - 1] : (parent.children.length ? parent.children[parent.children.length - 1] : null); } }; parent._textNodes.push(n); return n; }
  get lastChild() { return this.children.length ? this.children[this.children.length - 1] : (this._textNodes.length ? this._textNodes[this._textNodes.length - 1] : null); }
  get previousSibling() { const p = this.parentElement; if (!p) return null; const i = p.children.indexOf(this); return i > 0 ? p.children[i - 1] : null; }
  get nodeValue() { return undefined; }
  get childNodes() { C.childNodesReads += 1; return this._textNodes.concat(this.children); }
  get scrollTop() { C.scrollTopReads += 1; const max = Math.max(0, this._sh - this._ch); return Math.min(Math.max(this._scroll.top, 0), max); }
  set scrollTop(next) {
    C.scrollTopWrites += 1;
    const max = Math.max(0, this._sh - this._ch);
    const v = Math.min(Math.max(Number(next) || 0, 0), max);
    if (v !== this._scroll.top) { this._scroll.top = v; C.scrollTopChanged += 1; if (this._q2) this._q2.push(this); }
  }
  get scrollHeight() { C.scrollH += 1; return this._sh; }
  set scrollHeight(v) { this._sh = Number(v) || 0; }
  get clientHeight() { C.clientH += 1; return this._ch; }
  set clientHeight(v) { this._ch = Number(v) || 0; }
  get offsetHeight() { C.offsetH += 1; return this._oh; }
  set offsetHeight(v) { this._oh = Number(v) || 0; }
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
    Object.getOwnPropertyDescriptor(ElementStub.prototype, "scrollTop").set.call(sc, want);
  }
  get textContent() {
    C.textReads += 1;
    let out = "";
    const walk = (el) => {
      C.textNodes += 1;
      out += el._text;
      for (const t of el._textNodes) out += t.nodeValue;
      for (const c of el.children) walk(c);
    };
    walk(this);
    C.textChars += out.length;
    return out;
  }
  set textContent(v) {
    C.textWrites += 1;
    this._text = String(v);
    this._textNodes = [];
    for (const c of this.children) { c.parentElement = null; markConnected(c, false); }
    this.children = [];
  }
  get innerHTML() { return this._text; }
  set innerHTML(v) { C.textWrites += 1; this._text = String(v); this.children = []; }
  get lastElementChild() { return this.children.length ? this.children[this.children.length - 1] : null; }
  get firstElementChild() { return this.children.length ? this.children[0] : null; }
  get previousElementSibling() {
    const p = this.parentElement;
    if (!p) return null;
    const i = p.children.indexOf(this);
    return i > 0 ? p.children[i - 1] : null;
  }
  get nextElementSibling() {
    const p = this.parentElement;
    if (!p) return null;
    const i = p.children.indexOf(this);
    return i >= 0 && i + 1 < p.children.length ? p.children[i + 1] : null;
  }
  get className() { return this._attrs.has("class") ? this._attrs.get("class") : ""; }
  set className(v) { this.setAttribute("class", String(v)); }
  get id() { return this._attrs.has("id") ? this._attrs.get("id") : ""; }
  set id(v) { this.setAttribute("id", String(v)); }
  setAttribute(k, v) {
    C.setAttr += 1;
    this._attrs.set(k, String(v));
  }
  getAttribute(k) { C.getAttr += 1; return this._attrs.has(k) ? this._attrs.get(k) : null; }
  removeAttribute(k) { C.remAttr += 1; this._attrs.delete(k); }
  hasAttribute(k) { C.hasAttr += 1; return this._attrs.has(k); }
  toggleAttribute(k, on) {
    C.toggleAttr += 1;
    const want = on === undefined ? !this._attrs.has(k) : !!on;
    if (want) this._attrs.set(k, ""); else this._attrs.delete(k);
    return this._attrs.has(k);
  }
  appendChild(c) {
    C.appendChild += 1;
    if (c.parentElement) c.parentElement.removeChild(c);
    c.parentElement = this;
    markConnected(c, true);
    this.children.push(c);
    return c;
  }
  insertBefore(c, ref) {
    C.insertBefore += 1;
    this.appendChild(c);
    if (ref) {
      const i = this.children.indexOf(c);
      const j = this.children.indexOf(ref);
      if (i >= 0 && j >= 0) { this.children.splice(i, 1); this.children.splice(j, 0, c); }
    }
    return c;
  }
  removeChild(c) {
    C.removeChild += 1;
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parentElement = null;
    markConnected(c, false);
    return c;
  }
  remove() { C.removeEl += 1; if (this.parentElement) this.parentElement.removeChild(this); else markConnected(this, false); }
  contains(o) { C.containsCalls += 1; let n = o; while (n) { if (n === this) return true; n = n.parentElement; } return false; }
  closest(sel) {
    C.closest += 1;
    let n = this;
    while (n) {
      C.closestHops += 1;
      if (n instanceof ElementStub && matches(n, sel)) return n;
      n = n.parentElement;
    }
    return null;
  }
  matches(sel) { return matches(this, sel); }
  getContext(kind) {
    if (!CANVAS || this.tagName !== "CANVAS" || kind !== "2d") return null;
    if (this._ctx) return this._ctx;
    const op = () => { C.canvasOps += 1; };
    this._ctx = {
      clearRect() { C.canvasClear += 1; }, beginPath: op, moveTo: op, lineTo: op, setTransform: op,
      stroke() { C.canvasStrokes += 1; }, fillRect() { C.canvasFills += 1; },
      createLinearGradient() { C.canvasGrads += 1; return { addColorStop() {} }; },
    };
    return this._ctx;
  }
  querySelector(sel) {
    C.qs += 1;
    const s = String(sel).trim();
    if (s.startsWith(":scope > ")) { const sub = s.slice(9); for (const c of this.children) { C.descVisited += 1; if (matches(c, sub)) return c; } return null; }
    const walk = (el) => {
      for (const c of el.children) {
        C.descVisited += 1;
        if (matches(c, s)) return c;
        const hit = walk(c);
        if (hit !== null) return hit;
      }
      return null;
    };
    return walk(this);
  }
  querySelectorAll(sel) {
    C.qsa += 1;
    const s = String(sel).trim();
    if (s.startsWith(":scope > ")) return this.children.filter((c) => matches(c, s.slice(9).trim()));
    return descendants(this).filter((e) => matches(e, s));
  }
  getElementsByTagName(name) {
    C.getElemTag += 1;
    const t = String(name).toUpperCase();
    return descendants(this).filter((el) => name === "*" || el.tagName === t);
  }
  getBoundingClientRect() { C.rects += 1; return this._rect; }
  addEventListener(t, fn) {
    C.addEv += 1;
    const l = this._lis.get(t) || [];
    l.push(fn);
    this._lis.set(t, l);
  }
  removeEventListener(t, fn) { C.removeEv += 1; const l = this._lis.get(t) || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }
  dispatchEvent(ev) {
    C.dispatchEv += 1;
    const e = ev || {};
    for (const fn of (this._lis.get(e.type) || []).slice()) fn.call(this, { preventDefault() {}, stopPropagation() {}, ...e, target: e.target || this, currentTarget: this });
    return true;
  }
  click() { this.dispatchEvent({ type: "click", target: this }); }
  focus() {}
  blur() {}
}

const REACT_STUB = { createElement: () => null, useState: (v) => [v, () => {}], useEffect() {}, useLayoutEffect() {}, useRef: (v) => ({ current: v }), useMemo: (fn) => fn(), useCallback: (fn) => fn, memo: (c) => c, Fragment: Symbol("F"), createContext: () => ({}) };
const REACT_REQUIRE = (name) => (name === "react" ? REACT_STUB : {});

function instrumentVm(env) {
  const script = String.raw`(function(C){
  const A = Array.prototype;
  const methods = ["filter","map","forEach","slice","concat","indexOf","find","findIndex","some","every","reduce","reduceRight","join","includes","sort","reverse","flat","flatMap"];
  for (const name of methods) {
    const orig = A[name];
    if (typeof orig !== "function") continue;
    A[name] = function(...args) {
      C.arrCalls[name] = (C.arrCalls[name] || 0) + 1;
      C.arrElems[name] = (C.arrElems[name] || 0) + (this && typeof this.length === "number" ? this.length : 0);
      if (typeof args[0] === "function") C.arrCb[name] = (C.arrCb[name] || 0) + 1;
      const r = orig.apply(this, args);
      if (name === "filter" || name === "map" || name === "slice" || name === "concat" || name === "flat" || name === "flatMap") C.arrAlloc = (C.arrAlloc || 0) + 1;
      return r;
    };
  }
  const NF = Number.prototype.toFixed;
  Number.prototype.toFixed = function (...a) { C.toFixed = (C.toFixed || 0) + 1; return NF.apply(this, a); };
  const AF = Array.from;
  Array.from = function(...args) {
    C.arrCalls.from = (C.arrCalls.from || 0) + 1;
    C.arrElems.from = (C.arrElems.from || 0) + (args[0] && typeof args[0].length === "number" ? args[0].length : 0);
    if (typeof args[1] === "function") C.arrCb.from = (C.arrCb.from || 0) + 1;
    C.arrAlloc = (C.arrAlloc || 0) + 1;
    return AF.apply(Array, args);
  };
  const track = (Base, key) => class extends Base { constructor(...a) { super(...a); C[key] = (C[key] || 0) + 1; } };
  globalThis.Set = track(Set, "newSet");
  globalThis.Map = track(Map, "newMap");
  globalThis.WeakSet = track(WeakSet, "newWeakSet");
  globalThis.WeakMap = track(WeakMap, "newWeakMap");
})(__PF)`;
  vm.runInContext(script, env.sandbox, { filename: "instrument" });
}

function buildSandbox(opts = {}) {
  CANVAS = !!opts.canvas;
  const ALL = [];
  const micro = [];
  const scrollQ = [];
  const timers = [];
  const rafQ = [];
  let clock = 0, reduced = false, timerId = 1, localSets = 0;
  const make = (tag) => { const el = new ElementStub(tag, ALL); el._q2 = scrollQ; return el; };
  const docWalk = () => descendantsDoc(documentStub.documentElement);
  const documentStub = {
    body: null, documentElement: null, head: null,
    hidden: false, visibilityState: "visible", _lis: new Map(),
    createElement: (t) => { C.createEl += 1; return make(t); },
    createTextNode: (text) => ({ nodeType: 3, nodeValue: String(text), parentElement: null }),
    getElementById: (id) => docWalk().find((el) => el.getAttribute("id") === id) || null,
    querySelector: (sel) => { C.qsDoc += 1; const all = docWalk(); return all.find((e) => e.isConnected && matches(e, sel)) || null; },
    querySelectorAll: (sel) => { C.qsaDoc += 1; const all = docWalk(); return all.filter((e) => e.isConnected && matches(e, sel)); },
    getElementsByTagName: (name) => { C.getElemTag += 1; const t = String(name).toUpperCase(); return docWalk().filter((e) => name === "*" || e.tagName === t); },
    addEventListener(t, fn) { const l = documentStub._lis.get(t) || []; l.push(fn); documentStub._lis.set(t, l); },
    removeEventListener(t, fn) { const l = documentStub._lis.get(t) || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); },
    dispatchEvent(ev) { const e = ev || {}; for (const fn of (documentStub._lis.get(e.type) || []).slice()) fn.call(documentStub, { ...e, target: e.target || documentStub, currentTarget: documentStub }); return true; },
    contains: () => true,
    createRange: () => { const r = { _end: 0, setStart() {}, setEnd(node, i) { r._end = Number(i) || 0; }, getBoundingClientRect() { C.rangeRects += 1; const right = 20 + ((r._end || 0) % 400) * 0.5; return { top: 0, left: right - 10, right, bottom: 14, width: 10, height: 14 }; } }; return r; },
  };
  const body = make("body"); const html = make("html");
  documentStub.body = body; documentStub.documentElement = html; documentStub.head = make("head");
  html.appendChild(body);
  const win = {
    __ModuleLoader__: { load: (def) => { win.__captured = def.factory; } },
    addEventListener() {}, removeEventListener() {},
    requestAnimationFrame: (fn) => { C.rafReq += 1; rafQ.push(fn); return rafQ.length; },
    cancelAnimationFrame: () => {},
    getComputedStyle: (el) => { C.gcs += 1; return { overflowY: (el && el._overflowY) || "visible", overflowX: "visible", display: "block", visibility: "visible", opacity: "1", animationName: "none", animationDuration: "0s", animationFillMode: "none" }; },
    matchMedia: () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} }),
    innerHeight: 800, innerWidth: 1200, devicePixelRatio: 1,
    localStorage: { getItem: () => null, setItem() { localSets += 1; }, removeItem() {} },
    location: { href: "http://127.0.0.1:3080/" },
    performance: null,
  };
  const mos = [];
  class TrackedMO {
    constructor(cb) { this.cb = cb; this.target = null; this.opts = null; mos.push(this); }
    observe(t, o) { this.target = t; this.opts = o || {}; }
    disconnect() { this.target = null; }
    takeRecords() { return []; }
  }
  const sandbox = {
    window: win, document: documentStub, console,
    performance: { now: () => { C.perfNow += 1; return clock; } },
    setTimeout: (fn, ms) => { C.timerSet += 1; const id = timerId++; timers.push({ id, at: clock + (Number(ms) || 0), fn }); return id; },
    clearTimeout: (id) => { C.timerClear += 1; const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    setInterval: () => 0, clearInterval: () => {},
    queueMicrotask: (fn) => { micro.push(fn); },
    getComputedStyle: win.getComputedStyle,
    localStorage: win.localStorage,
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
    MutationObserver: TrackedMO,
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    Element: ElementStub, HTMLElement: ElementStub, Node: NodeStub,
    Event: class { constructor(t) { this.type = t; } }, CustomEvent: class { constructor(t) { this.type = t; } },
    PointerEvent: class { constructor(t, init) { this.type = t; Object.assign(this, init || {}); } },
    MouseEvent: class { constructor(t, init) { this.type = t; Object.assign(this, init || {}); } },
    navigator: { userAgent: "node" },
    __PF: C,
  };
  win.performance = sandbox.performance;
  sandbox.globalThis = sandbox;
  win.document = documentStub;
  vm.createContext(sandbox);
  instrumentVm({ sandbox });
  const flushScroll = () => { let g = 0; while (scrollQ.length && g < 500) { g += 1; const q = scrollQ.splice(0, scrollQ.length); for (const el of q) el.dispatchEvent({ type: "scroll", target: el, currentTarget: el }); } };
  const flushMicro = () => { let g = 0; while (micro.length && g < 200) { g += 1; const q = micro.splice(0, micro.length); for (const fn of q) fn(); } };
  const runTimers = () => { let g = 0; while (g < 500) { g += 1; const due = timers.filter((t) => t.at <= clock); if (!due.length) break; for (const t of due) { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); t.fn(); } flushMicro(); } };
  const pump = (frames, step = 16.7) => {
    for (let i = 0; i < frames; i += 1) {
      flushScroll();
      clock += step;
      runTimers();
      const q = documentStub.hidden === true ? [] : rafQ.splice(0, rafQ.length);   // 隐藏页：浏览器暂停 rAF（队列留到恢复后继续）
      for (const fn of q) fn(clock);
      flushMicro();
    }
  };
  const env = {
    sandbox, win, document: documentStub, body, html, ALL, mos,
    pump, frame: (step = 16.7) => pump(1, step),
    protoSet: (el, v) => { Object.getOwnPropertyDescriptor(ElementStub.prototype, "scrollTop").set.call(el, v); flushScroll(); },
    flushMicro, flushScroll, runTimers,
    setReduced: (v) => { reduced = !!v; },
    setHidden: (v) => { const h = !!v; if (documentStub.hidden === h) return; documentStub.hidden = h; documentStub.visibilityState = h ? "hidden" : "visible"; for (const fn of (documentStub._lis.get("visibilitychange") || []).slice()) fn.call(documentStub, { type: "visibilitychange", target: documentStub }); },
    setVh: (v) => { win.innerHeight = Number(v) || 800; },
    docListeners: (t) => (documentStub._lis.get(t) || []).length,
    localSetCount: () => localSets,
    make, now: () => clock,
    rafPending: () => rafQ.length, timerCount: () => timers.length,
    ElementStub,
    fireMutation: (records) => {
      C.moFire += 1; C.moRecords += records.length;
      for (const mo of mos) {
        if (!mo.cb || mo.target === null) continue;
        const o = mo.opts || {};
        const matched = records.filter((r) => {
          if (r.type === "characterData") return !!o.characterData;
          if (r.type === "childList") return !!o.childList;
          if (r.type === "attributes") {
            if (!o.attributes) return false;
            // 真 MO：attributeFilter 是白名单（记录必带 attributeName）。旧式调用未带 attributeName 时按投递处理。
            if (Array.isArray(o.attributeFilter) && r.attributeName !== undefined) return o.attributeFilter.includes(r.attributeName);
            return true;
          }
          return false;
        });
        if (matched.length) mo.cb(matched);
      }
    },
  };
  return env;
}

/** 载入 client.js，在 exports.apply 锚点前注入 hook（hook 与模块同作用域，可访问内部标识符）。 */
export function load(sourcePath, hook = "", opts = {}) {
  const source = readFileSync(sourcePath, "utf8");
  const anchor = "exports.apply = apply;";
  if (!source.includes(anchor)) throw new Error("anchor not found: " + anchor);
  const hookText = typeof hook === "function" ? hook(source) : String(hook || "");
  const env = buildSandbox(opts);
  const hooked = source.replace(anchor, hookText + String.fromCharCode(10) + anchor);
  vm.runInContext(opts.sparkStats ? instrumentSparkSource(hooked) : hooked, env.sandbox, { filename: sourcePath });
  if (!env.win.__captured) throw new Error("factory not registered");
  env.exports = env.win.__captured(REACT_REQUIRE);
  return env;
}

/** 基础场景：body > holder > scroller(auto) > flow，返回句柄。 */
export function makeScene(env, opts = {}) {
  const sh = opts.scrollHeight ?? 5000, ch = opts.clientHeight ?? 600;
  const holder = env.make("div");
  holder.setAttribute("data-conversation-session", opts.session || "perf-sess-1");
  env.body.appendChild(holder);
  const scroller = env.make("div");
  scroller._overflowY = "auto";
  scroller.scrollHeight = sh; scroller.clientHeight = ch;
  scroller._rect = { top: 0, bottom: ch, left: 0, right: 800, width: 800, height: ch, x: 0, y: 0 };
  const flow = env.make("div");
  flow.setAttribute("data-chat-flow", "");
  scroller.appendChild(flow);
  holder.appendChild(scroller);
  return { holder, scroller, flow };
}

export { ElementStub };
export function descendantsCount(el) { return descendants(el).length; }