/**
 * probe-planA.mjs — T7 方案 A 验收探针（官方行零我方痕迹 + 开关行唯一入口；foldtoggle R1–R3）。
 * 用法：node test/gates/probe-planA.mjs <client.js>
 * 只读候选；不修改任何文件。退出码：0 = 全 PASS；1 = 有 FAIL；2 = 用法错。
 *
 * 负向对照：把本探针指向带伪装线的旧 live（139c3ee5 / 25cb3d78）必须变红
 * （官方菜单被注入项/打标；我方行不会在 apply 时默认注册）；③ 另含逐字/开关/CSS 三条源码坏变体对照。
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = process.argv[2] || process.env.SF_SRC;
if (!SRC) { console.error("用法：node test/gates/probe-planA.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const SRC_TEXT = readFileSync(SRC, "utf8");

/* ---------------- 最小 DOM ---------------- */
function matches(el, sel) {
  for (const part of String(sel).split(",")) {
    const p = part.trim(); if (!p) continue;
    const bits = p.match(/^[A-Za-z][A-Za-z0-9-]*|\[[^\]]+\]/g); if (!bits) continue;
    let ok = true;
    for (const b of bits) {
      if (b.startsWith("[")) {
        const m = /^\[([A-Za-z0-9_-]+)(?:(\*?=)"([^"]*)")?\]$/.exec(b); if (!m) { ok = false; break; }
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
  toggleAttribute(k, on) { if (on === undefined ? !this._attrs.has(k) : !!on) this._attrs.set(k, ""); else this._attrs.delete(k); return this._attrs.has(k); }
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
  "  apply, DisplayRow, Toggle, setFold, chooseDisplay, NATIVE_MODES,",
  "  get: () => ({ mode: state.mode, nativeValue, injectMenu: (state.injectMenu === undefined ? null : state.injectMenu) }),",
  "};",
].join("\n");

function boot(seedOfficial, opts = {}) {
  const { body, head, documentStub } = makeDocument();
  const noop = () => {};
  const moObs = new Set();
  const MutationObserverStub = class {
    constructor(cb) { this.cb = cb; }
    observe(el, o) { this.regs = [{ el, opts: o || {} }]; moObs.add(this); }
    disconnect() { moObs.delete(this); }
    takeRecords() { return []; }
  };
  const w = {
    document: documentStub, addEventListener: noop, removeEventListener: noop,
    MutationObserver: MutationObserverStub,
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
    MutationObserver: MutationObserverStub,
    Element: El, Node: El,
    KeyboardEvent: class { constructor(t, o) { Object.assign(this, o || {}); this.type = t; } },
    MouseEvent: class { constructor(t, o) { Object.assign(this, o || {}); this.type = t; } },
    getComputedStyle: () => ({ overflowY: "visible", getPropertyValue: () => "" }),
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setTimeout: () => 0, clearTimeout() {},
    queueMicrotask: (fn) => { try { fn(); } catch (e) {} },
  };
  sandbox.globalThis = sandbox;
  const src = (opts.src || readFileSync(SRC, "utf8")).replace("exports.apply = apply;", HOOK + "\nexports.apply = apply;");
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
  const watchers = new Map();
  const declared = new Set();
  const SETTING_SLOTS = ["settings.general.item", "settings.general.group.display.item"];
  const fire = (name) => {
    for (const w of watchers.get(name) || []) {
      if (w.active) { const c = w.cleanup; w.active = false; w.cleanup = null; try { if (typeof c === "function") c(); } catch {} }
      if (!declared.has(name)) continue;
      w.active = true;
      w.cleanup = w.cb();
    }
  };
  const host = {
    declare(name) { declared.add(name); fire(name); },
    collapse(name) { declared.delete(name); fire(name); },
    active: () => regs.filter((r) => r.active),
  };
  const officialState = { status: "loading", value: { transcriptView: "standard" }, sets: [] };
  const fakeScope = {
    getSnapshot: () => ({ status: officialState.status, value: officialState.value }),
    subscribe: () => () => {},
    set: (field, value) => { officialState.sets.push([field, value]); officialState.value = { ...officialState.value, [field]: value }; return Promise.resolve(); },
  };
  const ctx = {
    effect(fn) { const d = fn(); return typeof d === "function" ? d : () => {}; },
    inject(names, cb) {
      if (names.indexOf("locale") >= 0) cb({ locale: { bind: () => (k) => k } });
      if (names.indexOf("configForms") >= 0) cb({ configForms: { get: () => fakeScope } });
      return () => {};
    },
    slots: {
      inject(name, cb) {
        if (!SETTING_SLOTS.includes(name)) return cb();
        let ws = watchers.get(name);
        if (!ws) { ws = []; watchers.set(name, ws); }
        const w = { cb, active: false, cleanup: null };
        ws.push(w);
        if (declared.has(name)) { w.active = true; w.cleanup = cb(); }
        return () => { const i = ws.indexOf(w); if (i >= 0) ws.splice(i, 1); if (w.active) { w.active = false; try { if (typeof w.cleanup === "function") w.cleanup(); } catch {} } };
      },
      register(def, comp) { const entry = { def, comp, active: true }; regs.push(entry); return () => { entry.active = false; }; },
    },
  };
  for (const name of opts.slots === undefined ? ["settings.general.item"] : opts.slots) host.declare(name);
  return { T, ctx, regs, host, doc: documentStub, official, body, officialState, moObs };
}

/* ---------------- 断言 ---------------- */
let fails = 0;
let chain = Promise.resolve();
function step(name, fn) {
  chain = chain.then(async () => {
    try { await fn(); console.log("  PASS  " + name); }
    catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); }
  });
}
function eq(actual, expected, msg) {
  if (actual !== expected) throw new Error((msg || "") + "（实得 " + JSON.stringify(actual) + "，期望 " + JSON.stringify(expected) + "）");
}
function ok(cond, msg) { if (!cond) throw new Error(msg || "断言失败"); }

const SWITCH_TITLE = "流式折叠开关";
const SWITCH_DESC = "开启后工作步骤展示由流式折叠插件接管";
const rowNode = (E) => E.T.DisplayRow();
const toggleNode = (node) => (node.children || [])[0];
const stylesText = (E) => E.doc.head.children.map((el) => String(el.textContent || "")).join("\n");
const stylesClean = (E) => !/dshsf-select|dshsf-menu|hide-official|own-row/.test(stylesText(E));
const switchNode = (E, value) => E.T.Toggle({ value, onChange: () => {} });
const rowTextOk = (E) => { const n = rowNode(E); const t = toggleNode(n); return n.props.title === SWITCH_TITLE && n.props.desc === SWITCH_DESC && t !== null && t.type === E.T.Toggle; };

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
step("② 样式表里没有针对官方菜单的我方 CSS，也没有 hide/select 遗留", () => {
  const E = boot(true);
  E.T.apply(E.ctx);
  const styles = stylesText(E);
  ok(styles.indexOf("data-dshsf-fold-active") < 0, "生成的样式里仍含 data-dshsf-fold-active");
  ok(styles.indexOf("[role=\"menu\"]") < 0, "生成的样式里仍含 [role=menu] 规则");
  ok(stylesClean(E), "生成的样式里仍含 dshsf-select/dshsf-menu/hide-official/own-row");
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
step("③ 开关行渲染：title/desc 逐字、Toggle role=switch 无障碍、值随 mode", () => {
  const E = boot(true);
  E.T.apply(E.ctx);
  const node = rowNode(E);
  eq(node.props.title, SWITCH_TITLE, "开关行标题必须逐字");
  eq(node.props.desc, SWITCH_DESC, "开关行描述必须逐字");
  const t = toggleNode(node);
  ok(t !== null && t.type === E.T.Toggle, "DisplayRow 未渲染 Toggle");
  eq(t.props.value, true, "默认折叠档开关应为开");
  const sw = switchNode(E, true);
  eq(sw.type, "button", "开关必须是 button（键盘 Enter/Space 可操作）");
  eq(sw.props.role, "switch", "开关必须有 role=switch");
  eq(sw.props["aria-checked"], "true", "开态 aria-checked 应为 true");
  eq(switchNode(E, false).props["aria-checked"], "false", "关态 aria-checked 应为 false");
  eq(sw.props.className, "dshsf-switch", "开关必须使用 .dshsf-switch（动效样式）");
});
step("③ 开关切换：onChange(false)/(true) ⇒ mode native/fold；关不写官方值、开写官方 verbose", () => {
  const E = boot(true);
  E.T.apply(E.ctx);
  E.officialState.status = "ready";              // apply 期镜像未就绪（不写）；开档时再就绪
  E.officialState.value = { transcriptView: "standard" };   // 模拟用户当前官方值
  const before = E.officialState.sets.length;
  toggleNode(rowNode(E)).props.onChange(false);
  eq(E.T.get().mode, "native", "关开关后 mode 应为 native");
  eq(toggleNode(rowNode(E)).props.value, false, "关开关后 Toggle value 应为 false");
  eq(E.officialState.sets.length, before, "关开关不得写官方值");
  eq(E.officialState.value.transcriptView, "standard", "关开关后官方值应保持原值");
  toggleNode(rowNode(E)).props.onChange(true);
  eq(E.T.get().mode, "fold", "开开关后 mode 应为 fold");
  eq(toggleNode(rowNode(E)).props.value, true, "开开关后 Toggle value 应为 true");
  eq(E.officialState.value.transcriptView, "verbose", "开开关后官方 transcriptView 必须被写成 verbose");
});
step("③ 唯一入口：官方行缺席时也能注册（不依赖注入成功）", () => {
  const E = boot(false);
  E.T.apply(E.ctx);
  eq(E.regs.filter((r) => r.def && r.def.name === "settings.general.item").length, 1, "无官方菜单时我方行仍应注册 1 个");
  eq(E.regs.filter((r) => r.def && r.def.name === "settings.section").length, 1, "设置分区页仍应注册 1 个");
});

/* ---------- adapt030 R1：设置槽位双版本（新槽 settings.general.group.display.item 优先、旧槽兜底） ---------- */
const OLD_SLOT = "settings.general.item";
const NEW_SLOT = "settings.general.group.display.item";
const slotRows = (E) => E.host.active().filter((r) => r.def && (r.def.name === OLD_SLOT || r.def.name === NEW_SLOT));
const slotNames = (E) => slotRows(E).map((r) => r.def.name);
step("R1 ① 仅旧槽（0.2.x）声明 ⇒ 注册旧槽 1 次；未声明时等待不抛", () => {
  const E = boot(false, { slots: [] });
  E.T.apply(E.ctx);
  eq(slotRows(E).length, 0, "未声明任何槽时不应注册设置行");
  E.host.declare(OLD_SLOT);
  const rows = slotRows(E);
  eq(rows.length, 1, "旧槽声明后应有 1 个 streamfold 行");
  eq(rows[0].def.name, OLD_SLOT, "应注册在旧槽");
  eq(rows[0].def.id, "streamfold", "id 应为 streamfold");
  eq(rows[0].def.order, 13, "order 应为 13");
  ok(rows[0].comp === E.T.DisplayRow, "组件应是我方 DisplayRow");
});
step("R1 ② 双槽并存（0.3.x，新先旧后）⇒ 新槽优先，只剩 1 个行", () => {
  const E = boot(false, { slots: [] });
  E.T.apply(E.ctx);
  E.host.declare(NEW_SLOT); E.host.declare(OLD_SLOT);
  const rows = slotRows(E);
  eq(rows.length, 1, "双槽并存时只应有 1 个 streamfold 行");
  eq(rows[0].def.name, NEW_SLOT, "应优先注册新槽");
  eq(rows[0].def.id, "streamfold", "id 应为 streamfold");
  eq(rows[0].def.order, 13, "order 应为 13");
  ok(rows[0].comp === E.T.DisplayRow, "组件应是我方 DisplayRow");
});
step("R1 ③ 旧先声明、新后声明 ⇒ 从旧切到新，最终只 1 个", () => {
  const E = boot(false, { slots: [] });
  E.T.apply(E.ctx);
  E.host.declare(OLD_SLOT);
  eq(slotNames(E).join(","), OLD_SLOT, "旧先声明时应注册旧槽");
  E.host.declare(NEW_SLOT);
  const rows = slotRows(E);
  eq(rows.length, 1, "新槽晚到后应仍只有 1 个行");
  eq(rows[0].def.name, NEW_SLOT, "新槽晚到后应切到新槽");
});
step("R1 ④ 新槽 collapse ⇒ 回退旧槽；旧槽 collapse ⇒ 清空；重声明回新槽", () => {
  const E = boot(false, { slots: [OLD_SLOT, NEW_SLOT] });
  E.T.apply(E.ctx);
  eq(slotNames(E).join(","), NEW_SLOT, "双槽共存应注册在新槽");
  E.host.collapse(NEW_SLOT);
  const back = slotRows(E);
  eq(back.length, 1, "新槽 collapse 后应回退旧槽 1 个");
  eq(back[0].def.name, OLD_SLOT, "回退目标应为旧槽");
  E.host.collapse(OLD_SLOT);
  eq(slotRows(E).length, 0, "两槽都 collapse 后不应残留注册");
  E.host.declare(NEW_SLOT);
  eq(slotNames(E).join(","), NEW_SLOT, "新槽重声明应回到新槽");
  eq(slotRows(E).length, 1, "重声明后仍只 1 个");
});

/* R1 负向对照（源码 patch 坏变体必须红） */
const dualRows = (srcText) => {
  const E = boot(false, { slots: [], src: srcText });
  E.T.apply(E.ctx);
  E.host.declare(OLD_SLOT); E.host.declare(NEW_SLOT);
  return slotRows(E);
};
const dualOk = (rows) => rows.length === 1 && rows[0].def.name === NEW_SLOT;
step("R1 负向对照①：无视新槽（新槽 inject 空转）⇒ 双槽判据必须红", () => {
  const anchor = "keep(ctx.slots.inject(NEW, () => { use(NEW); return () => release(NEW); }));";
  ok(SRC_TEXT.includes(anchor), "找不到新槽 inject 锚点");
  const bad = SRC_TEXT.replace(anchor, "keep(ctx.slots.inject(NEW, () => () => {}));");
  ok(bad !== SRC_TEXT, "patch 未生效");
  const rows = dualRows(bad);
  ok(!dualOk(rows), "无视新槽的坏变体竟然仍优先新槽：" + JSON.stringify(rows.map((r) => r.def.name)));
});
step("R1 负向对照②：切槽不 dispose 旧注册 ⇒ 两槽同时注册，判据必须红", () => {
  const anchor = "    if (slot.off) { try { slot.off(); } catch {} slot.off = null; }\n    slot.cur = name;";
  ok(SRC_TEXT.includes(anchor), "找不到切槽 dispose 锚点");
  const bad = SRC_TEXT.replace(anchor, "    slot.off = null;\n    slot.cur = name;");
  ok(bad !== SRC_TEXT, "patch 未生效");
  const rows = dualRows(bad);
  ok(rows.length > 1, "不 dispose 旧注册的坏变体竟然只有 " + rows.length + " 个行");
});

/* R1/R2 负向对照（源码 patch 坏变体必须红） */
step("③ 负向对照③：改 desc 字符串 ⇒ 逐字断言必须红", () => {
  const anchor = '"' + SWITCH_DESC + '"';
  ok(SRC_TEXT.includes(anchor), "找不到 desc 逐字锚点");
  const bad = SRC_TEXT.replace(anchor, '"' + SWITCH_DESC + '。"');
  ok(bad !== SRC_TEXT, "patch 未生效");
  const E = boot(true, { src: bad });
  E.T.apply(E.ctx);
  ok(!rowTextOk(E), "改 desc 的坏变体竟然仍逐字相等");
});
step("③ 负向对照④：onChange 空函数 / 值取反 ⇒ mode 断言必须红", () => {
  const anchor = "onChange: (v) => setFold(v)";
  ok(SRC_TEXT.includes(anchor), "找不到 onChange 锚点");
  for (const badOn of ["onChange: () => {}", "onChange: (v) => setFold(!v)"]) {
    const E = boot(true, { src: SRC_TEXT.replace(anchor, badOn) });
    E.T.apply(E.ctx);
    toggleNode(rowNode(E)).props.onChange(false);
    ok(E.T.get().mode !== "native", "坏变体（" + badOn + "）竟然把 mode 切到 native（判据失去区分力）");
  }
});
step("③ 负向对照⑤：CSS 注回 hide-official 规则 ⇒ 干净断言必须红", () => {
  const anchor = '"[data-dshsf-folded]';
  ok(SRC_TEXT.includes(anchor), "找不到 CSS 注入锚点");
  const bad = SRC_TEXT.replace(anchor, '"[data-dshsf-hide-official]{display:none!important}",\n  ' + anchor);
  ok(bad !== SRC_TEXT, "patch 未生效");
  const E = boot(true, { src: bad });
  E.T.apply(E.ctx);
  ok(!stylesClean(E), "注回 hide-official 规则的坏变体竟然仍被判干净");
});

/* ---------- ④ 官方设置行零标记/零内联隐藏/设置容器零 observer（原 probe-ownrow 合并） ---------- */
function ownRow(title, buttonText, cls) {
  const r = new El("div"); r.className = cls; r.setAttribute("class", cls);
  const t = new El("div"); t.textContent = title; r.appendChild(t);
  const b = new El("button"); b.setAttribute("aria-haspopup", "menu"); b.textContent = buttonText; r.appendChild(b);
  return { r, b };
}
/** 0.3.x 真实包装：[data-slot] > 每项 [data-slot-item] > 行；含官方两行 + 诱饵行 + 我方 .dshsf-row 行。 */
function ownPage(E) {
  const root = new El("div"); root.setAttribute("data-slot", "settings.general.item"); E.body.appendChild(root);
  const own = ownRow(SWITCH_TITLE, "", "dshsf-row");
  const official = ownRow("工作步骤展示", "标准", "_2XZxNq_row");
  const collapse = ownRow("工作步骤收起时机", "回答结束后", "_2XZxNq_row");
  const decoy = ownRow("主题", "深色", "_2XZxNq_row");
  for (const x of [own, official, collapse, decoy]) {
    const it = new El("div"); it.setAttribute("data-slot-item", ""); root.appendChild(it); it.appendChild(x.r);
  }
  return { root, own, official, collapse, decoy };
}
const ownMarksClean = (E, P) => [P.official, P.collapse, P.decoy, P.own].every((x) => dshsfAttrs(x.r).length === 0 && String(x.r.style.display || "") !== "none") && E.moObs.size === 0;
step("④ chooseDisplay('fold') 后官方行零 data-dshsf-*/零内联隐藏/容器零 observer", () => {
  const E = boot(true); const P = ownPage(E);
  E.T.chooseDisplay("fold");
  ok(ownMarksClean(E, P), "官方行出现 data-dshsf-* 标记/内联隐藏，或设置容器出现 MutationObserver");
});
step("④ chooseDisplay('standard') 后官方行仍零标记/零隐藏/容器零 observer", () => {
  const E = boot(true); const P = ownPage(E);
  E.T.chooseDisplay("standard");
  ok(ownMarksClean(E, P), "官方行出现 data-dshsf-* 标记/内联隐藏，或设置容器出现 MutationObserver");
});
step("④ setFold(true) 后官方行仍零标记/零隐藏/容器零 observer", () => {
  const E = boot(true); const P = ownPage(E);
  E.T.setFold(true);
  ok(ownMarksClean(E, P), "官方行出现 data-dshsf-* 标记/内联隐藏，或设置容器出现 MutationObserver");
});
step("④ 负向对照①：setFold 注入给 [class*='_row'] 打 data-dshsf-hide-official ⇒ 零标记断言必须红", () => {
  const anchor = "function setFold(on) {";
  ok(SRC_TEXT.includes(anchor), "找不到 setFold 锚点");
  const bad = SRC_TEXT.replace(anchor, anchor + "\n  for (const el of document.querySelectorAll('[class*=\"_row\"]')) el.setAttribute('data-dshsf-hide-official', '');");
  ok(bad !== SRC_TEXT, "patch 未生效");
  const E = boot(true, { src: bad }); const P = ownPage(E);
  E.T.chooseDisplay("fold");
  ok(!ownMarksClean(E, P) && dshsfAttrs(P.official.r).length > 0, "注入打标的坏变体竟然仍被判干净");
});
step("④ 负向对照②：Toggle 的 role:'switch' 改成 role:'listbox' ⇒ 开关断言必须红", () => {
  const anchor = 'role: "switch"';
  ok(SRC_TEXT.includes(anchor), "找不到 role:switch 锚点");
  const bad = SRC_TEXT.replace(anchor, 'role: "listbox"');
  ok(bad !== SRC_TEXT, "patch 未生效");
  const E = boot(true, { src: bad });
  E.T.apply(E.ctx);
  ok(switchNode(E, true).props.role !== "switch", "改成 listbox 的坏变体竟然仍被当作合法开关");
});

await chain;
console.log("probe-planA: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
