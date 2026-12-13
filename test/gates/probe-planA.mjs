/**
 * probe-planA.mjs — T7 方案 A 验收探针（官方行零我方痕迹 + 我方行唯一入口）。
 * 用法：node test/gates/probe-planA.mjs <client.js>
 * 只读候选；不修改任何文件。退出码：0 = 全 PASS；1 = 有 FAIL；2 = 用法错。
 *
 * 负向对照：把本探针指向带伪装线的旧 live（139c3ee5 / 25cb3d78）必须变红
 * （官方菜单被注入项/打标；我方行不会在 apply 时默认注册）。
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = process.argv[2] || process.env.SF_SRC;
if (!SRC) { console.error("用法：node test/gates/probe-planA.mjs <client.js>（缺参不静默回退）"); process.exit(2); }

/* ---------------- 最小 DOM ---------------- */
function matches(el, sel) {
  for (const part of String(sel).split(",")) {
    const p = part.trim(); if (!p) continue;
    const bits = p.match(/^[A-Za-z][A-Za-z0-9-]*|\[[^\]]+\]/g); if (!bits) continue;
    let ok = true;
    for (const b of bits) {
      if (b.startsWith("[")) {
        const m = /^\[([A-Za-z0-9_-]+)(?:="([^"]*)")?\]$/.exec(b); if (!m) { ok = false; break; }
        const v = el.getAttribute(m[1]);
        if (v === null) { ok = false; break; }
        if (m[2] !== undefined && v !== m[2]) { ok = false; break; }
      } else if (b.toUpperCase() !== el.tagName) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}
function walk(node, out = []) { for (const c of node.children || []) { if (c.nodeType === 1) { out.push(c); walk(c, out); } } return out; }
class Text { constructor(v) { this.nodeType = 3; this.nodeValue = v; this.isConnected = true; } }
class El {
  constructor(tag) {
    this.nodeType = 1; this.tagName = String(tag).toUpperCase(); this.children = []; this.parentElement = null;
    this._attrs = new Map(); this.isConnected = true; this.className = "";
    const st = new Map();
    this.style = { setProperty(k, v) { st.set(k, String(v)); }, getPropertyValue: (k) => st.get(k) || "", removeProperty: (k) => st.delete(k), maxHeight: "" };
    this.dataset = {}; this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0;
  }
  get firstChild() { return this.children[0] || null; }
  get textContent() { let out = ""; for (const c of this.children) out += c.nodeType === 3 ? c.nodeValue : c.textContent; return out; }
  set textContent(v) { this.children = []; if (v !== "" && v !== undefined) this.children.push(new Text(String(v))); }
  appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentElement = null; return c; }
  remove() { if (this.parentElement) this.parentElement.removeChild(this); this.isConnected = false; }
  setAttribute(k, v) { this._attrs.set(k, String(v)); }
  getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
  removeAttribute(k) { this._attrs.delete(k); }
  hasAttribute(k) { return this._attrs.has(k); }
  addEventListener() {} removeEventListener() {}
  dispatchEvent() { return true; }
  matches(sel) { return matches(this, sel); }
  querySelector(sel) { return walk(this).find((el) => matches(el, sel)) || null; }
  querySelectorAll(sel) { return walk(this).filter((el) => matches(el, sel)); }
  closest(sel) { let n = this; while (n) { if (n.nodeType === 1 && matches(n, sel)) return n; n = n.parentElement; } return null; }
  contains(n) { if (n === this) return true; for (const c of this.children) if (c.nodeType === 1 && c.contains(n)) return true; return false; }
  cloneNode() { const el = new El(this.tagName); el.className = this.className; for (const [k, v] of this._attrs) el._attrs.set(k, v); for (const c of this.children) el.appendChild(c.nodeType === 3 ? new Text(c.nodeValue) : c.cloneNode(true)); return el; }
  focus() {} click() {}
}
function makeDocument() {
  const body = new El("body"); const head = new El("head"); const documentElement = new El("html");
  const documentStub = {
    head, body, documentElement,
    createElement: (t) => new El(t), createTextNode: (v) => new Text(v), getElementById: () => null,
    querySelector: (s) => (matches(body, s) ? body : (walk(body).find((el) => matches(el, s)) || null)),
    querySelectorAll: (s) => walk(body).filter((el) => matches(el, s)),
    addEventListener() {}, removeEventListener() {}, contains: () => true, activeElement: null,
  };
  return { body, head, documentElement, documentStub };
}
function dshsfAttrs(el) { const out = []; for (const k of el._attrs.keys()) if (k.indexOf("data-dshsf") === 0) out.push(k); return out; }

/* ---------------- React 捕获桩：把 createElement 树留下，供断言取 props ---------------- */
const React = {
  createElement: (type, props, ...children) => ({ __el: true, type, props: props || {}, children }),
  useState: (init) => [typeof init === "function" ? init() : init, () => {}],
  useEffect() {}, useLayoutEffect() {}, useRef: (v) => ({ current: v }),
  useMemo: (fn) => fn(), useCallback: (fn) => fn, memo: (c) => c, Fragment: Symbol("F"), createContext: () => ({}),
};
function findOptions(node) {
  if (node === null || typeof node !== "object") return null;
  if (node.props && Array.isArray(node.props.options)) return node;
  for (const c of node.children || []) { const hit = findOptions(c); if (hit) return hit; }
  return null;
}

const HOOK = [
  "window.__sf = {",
  "  apply, DisplayRow, chooseDisplay, displayChoice, modeLabel, NATIVE_MODES,",
  "  get: () => ({ mode: state.mode, nativeValue, injectMenu: (state.injectMenu === undefined ? null : state.injectMenu) }),",
  "};",
].join("\n");

function boot(seedOfficial) {
  const { body, head, documentStub } = makeDocument();
  const noop = () => {};
  const w = {
    document: documentStub, addEventListener: noop, removeEventListener: noop,
    requestAnimationFrame: () => 0, cancelAnimationFrame: noop, setTimeout: () => 0, clearTimeout: noop,
    queueMicrotask: (fn) => { try { fn(); } catch (e) {} },
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    getComputedStyle: () => ({ overflowY: "visible", getPropertyValue: () => "" }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
  };
  w.window = w;
  w.__ModuleLoader__ = { load: (d) => { w.__factory = d.factory; } };
  const sandbox = {
    window: w, document: documentStub, exports: {}, module: { exports: {} }, console,
    performance: { now: () => Date.now() },
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    Element: El, Node: El,
    KeyboardEvent: class { constructor(t, o) { Object.assign(this, o || {}); this.type = t; } },
    MouseEvent: class { constructor(t, o) { Object.assign(this, o || {}); this.type = t; } },
    getComputedStyle: () => ({ overflowY: "visible", getPropertyValue: () => "" }),
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setTimeout: () => 0, clearTimeout() {},
    queueMicrotask: (fn) => { try { fn(); } catch (e) {} },
  };
  sandbox.globalThis = sandbox;
  const src = readFileSync(SRC, "utf8").replace("exports.apply = apply;", HOOK + "\nexports.apply = apply;");
  vm.runInContext(src, vm.createContext(sandbox), { filename: SRC });
  w.__factory((name) => (name === "react" ? React : {}));
  const T = w.__sf;

  let official = null;
  if (seedOfficial) {
    const scope = new El("div"); scope.setAttribute("data-slot", "settings.general.item"); body.appendChild(scope);
    const row = new El("div"); row.className = "row"; scope.appendChild(row);
    const btn = new El("button"); btn.setAttribute("aria-haspopup", "menu"); btn.setAttribute("aria-expanded", "true");
    btn.appendChild(new Text("标准")); btn.appendChild(new El("span")); row.appendChild(btn);
    const menu = new El("div"); menu.setAttribute("role", "menu");
    for (const label of ["简洁", "标准", "详细", "完全展开"]) {
      const item = new El("button"); item.setAttribute("role", "menuitemradio"); item.appendChild(new Text(label)); menu.appendChild(item);
    }
    const menuWrap = new El("div"); menuWrap.appendChild(menu); body.appendChild(menuWrap);
    official = { scope, row, btn, menu, btnText: btn.textContent, menuKids: menu.children.length, scopeHtml: walk(scope).length };
  }

  const regs = [];
  const fakeScope = { getSnapshot: () => ({ value: { transcriptView: "standard" } }), subscribe: () => () => {}, set: () => Promise.resolve() };
  const ctx = {
    effect(fn) { const d = fn(); return typeof d === "function" ? d : () => {}; },
    inject(names, cb) {
      if (names.indexOf("locale") >= 0) cb({ locale: { bind: () => (k) => k } });
      if (names.indexOf("configForms") >= 0) cb({ configForms: { get: () => fakeScope } });
      return () => {};
    },
    slots: { inject(name, cb) { return cb(); }, register(def, comp) { regs.push({ def, comp }); return () => {}; } },
  };
  return { T, ctx, regs, doc: documentStub, official, body };
}

/* ---------------- 断言 ---------------- */
let fails = 0;
function step(name, fn) {
  try { fn(); console.log("  PASS  " + name); }
  catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); }
}
function eq(actual, expected, msg) {
  if (actual !== expected) throw new Error((msg || "") + "（实得 " + JSON.stringify(actual) + "，期望 " + JSON.stringify(expected) + "）");
}
function ok(cond, msg) { if (!cond) throw new Error(msg || "断言失败"); }

console.log("probe-planA: candidate=" + SRC);

/* ② 官方设置行/下拉：零我方痕迹 */
step("② 官方行文本、子节点、属性零改动", () => {
  const E = boot(true);
  E.T.apply(E.ctx);
  eq(E.official.btn.textContent, E.official.btnText, "官方触发按钮文本被改");
  eq(E.official.menu.children.length, E.official.menuKids, "官方菜单子节点数被改");
  const attrs = dshsfAttrs(E.official.btn).concat(dshsfAttrs(E.official.menu));
  eq(attrs.length, 0, "官方行/菜单被打了 data-dshsf-* 标记：" + JSON.stringify(attrs));
  eq(E.official.scope.querySelectorAll("[data-dshsf-fold-item]").length, 0, "官方设置行里出现我方注入项");
});
step("② 官方菜单里没有克隆项（注入项）", () => {
  const E = boot(true);
  E.T.apply(E.ctx);
  const inMenu = walk(E.official.menu).filter((el) => dshsfAttrs(el).length > 0).map((el) => el.tagName);
  eq(inMenu.length, 0, "官方菜单内出现带 data-dshsf-* 的节点：" + JSON.stringify(inMenu));
  eq(E.official.menu.children.length, 4, "官方菜单项数量应为 4");
});
step("② 样式表里没有针对官方菜单的我方 CSS", () => {
  const E = boot(true);
  E.T.apply(E.ctx);
  const styles = walk(E.body).concat(walk(E.doc.head)).map((el) => String(el.textContent || "")).join("\n");
  ok(styles.indexOf("data-dshsf-fold-active") < 0, "生成的样式里仍含 data-dshsf-fold-active");
  ok(styles.indexOf("[role=\"menu\"]") < 0, "生成的样式里仍含 [role=menu] 规则");
});

/* ③ 我们自己的行：默认注册、唯一入口、5 选项、选中态、切档生效 */
step("③ apply 时默认注册我方 settings.general.item 行（无需任何注入失败）", () => {
  const E = boot(true);
  E.T.apply(E.ctx);
  const mine = E.regs.filter((r) => r.def && r.def.name === "settings.general.item");
  eq(mine.length, 1, "我方设置行注册数应为 1");
  ok(mine[0].comp === E.T.DisplayRow, "注册的组件应是我方 DisplayRow");
  eq(mine[0].def.id, "streamfold", "我方行 id 应为 streamfold（且与官方 transcript-view 区分）");
  eq(mine[0].def.order, 13, "我方行 order 应为 13");
});
step("③ 下拉 5 个选项（4 官方档 + 折叠）且选中态随 mode", () => {
  const E = boot(true);
  E.T.apply(E.ctx);
  E.T.chooseDisplay("fold");
  const node = findOptions(E.T.DisplayRow());
  ok(node !== null, "DisplayRow 里找不到 options 数组");
  eq(node.props.options.length, 5, "选项数应为 5");
  eq(node.props.options.map((o) => o.value).join(","), "compact,standard,detailed,verbose,fold", "选项集合不对");
  eq(node.props.value, "fold", "折叠态选中值应为 fold");
  node.props.onChange("standard");
  eq(E.T.get().mode, "native", "切到标准后 mode 应为 native");
  eq(findOptions(E.T.DisplayRow()).props.value, "standard", "切到标准后选中值应为 standard");
  E.T.chooseDisplay("fold");
  eq(E.T.get().mode, "fold", "切回折叠后 mode 应为 fold");
  eq(findOptions(E.T.DisplayRow()).props.value, "fold", "切回折叠后选中值应为 fold");
});
step("③ 唯一入口：官方行缺席时也能注册（不依赖注入成功）", () => {
  const E = boot(false);
  E.T.apply(E.ctx);
  eq(E.regs.filter((r) => r.def && r.def.name === "settings.general.item").length, 1, "无官方菜单时我方行仍应注册 1 个");
  eq(E.regs.filter((r) => r.def && r.def.name === "settings.section").length, 1, "设置分区页仍应注册 1 个");
});

console.log("probe-planA: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
