
/**
 * probe-p3search.mjs — Ctrl+F 搜索准备行为门（p3rest R4-A）：
 *  A1 分片挂载：一次 Ctrl+F 只挂前 12 个折叠思考（不卡主线程），定时器补齐其余；
 *  A2 hidden 藏回：补挂的思考正文 hidden=until-found + data-dshsf-search，扫描不把藏起正文当可见窗量/接线；
 *  A3 beforematch 命中展开：命中的那一块保持展开（keep-open + 归属交还），同行未命中块仍 until-found，行展开且不抢写权；
 *  A4 搜索隐藏可收回：用户点开搜索隐藏块时摘净 hidden/标记并把归属交回 autoThinks；
 *  A5 searchHold：Ctrl+F 置闩（搜索期不接回跟尾），Ctrl+F 自身不解闩，普通按键/滚轮输入解闩，解后 rearm 恢复跟尾。
 * 负向对照自含：删分片上限 / 删 hideForSearch / beforematch 不区分命中根 / clearSearchHidden 不摘 hidden /
 *   删输入解闩行 / 删 rearm 的 searchHold 门——每项都必须让对应判据转红。
 * 用法：node test/gates/probe-p3search.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-p3search.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const PRE = [
  "globalThis.MouseEvent = globalThis.MouseEvent || class { constructor(t, o) { this.type = t; Object.assign(this, o || {}); } };",
  "globalThis.PointerEvent = globalThis.PointerEvent || globalThis.MouseEvent;",
].join("\n");
const EXTRA = [
  "  applyFn: apply,",
  "  scan: () => scan(),",
  "  releaseWindows: () => releaseWindows(),",
  "  manualOf: (t) => manualState.get(t),",
  "  autoThinksHas: (r) => autoThinks.has(r),",
  "  getSearchHold: () => searchHold,",
  "};",
].join("\n");
const HOOK2 = PRE + "\n" + HOOK.replace(/\};$/, EXTRA);
const CTX = { effect: (fn) => { const d = fn(); return d; }, inject: () => {}, slots: { inject: (n, f) => f(), register: () => () => {} } };
const AFTER_FIND = "    searchPrep();\n  };";
const EXPOSE = "\n  window.__sf.activate = onUserActivate; window.__sf.findKey = onFindKey; window.__sf.beforeMatch = onBeforeMatch;";
function instrument(s) {
  const i = s.indexOf(AFTER_FIND);
  if (i < 0) throw new Error("无法注入测试入口（onFindKey 结构变了，判据需复查）");
  return s.slice(0, i + AFTER_FIND.length) + EXPOSE + s.slice(i + AFTER_FIND.length);
}

const BODY_SEL = '[class*="_thinkBody"]';
function raw(env, tag) { return env.make(tag); }
function mkRow(env, flow, kind, turn) {
  const row = raw(env, "div");
  row.setAttribute("data-chat-flow-kind", kind);
  row.setAttribute("data-chat-turn", String(turn));
  row._rect = { top: 0, bottom: 120, left: 0, right: 800, width: 800, height: 120, x: 0, y: 0 };
  flow.appendChild(row);
  return row;
}
/** 折叠思考：正文初始不挂（React 条件挂载），点 disclosure 才挂上/摘掉。 */
function addThink(env, row, tag) {
  const root = raw(env, "div"); root.setAttribute("data-variant", "think");
  const btn = raw(env, "button"); btn.setAttribute("data-disclosure-row", ""); btn.setAttribute("aria-expanded", "false");
  const body = raw(env, "div"); body.setAttribute("class", "x_thinkBody y"); body.className = "x_thinkBody y";
  body._rect = { top: 0, bottom: 80, left: 0, right: 800, width: 800, height: 80, x: 0, y: 0 };
  const p = raw(env, "p"); p._text = "搜索命中文本 " + tag; body.appendChild(p);
  root.appendChild(btn); row.appendChild(root);
  let mounted = false;
  btn.addEventListener("click", () => {
    if (mounted) { body.remove(); mounted = false; btn.setAttribute("aria-expanded", "false"); }
    else { root.appendChild(body); mounted = true; btn.setAttribute("aria-expanded", "true"); }
  });
  return { root, btn, body, p, tag, isMounted: () => mounted };
}
/** 历史单轮：12 条过程行（首行 2 个思考）+ 末行答案（1 个思考），共 14 个折叠思考；前 12 条过程行会被折叠。 */
function searchScene(env) {
  const { scroller, flow } = makeScene(env, { scrollHeight: 5000, clientHeight: 600 });
  const rows = []; const thinks = [];
  const r1 = mkRow(env, flow, "assistant-step", 1); rows.push(r1);
  thinks.push(addThink(env, r1, "r1a")); thinks.push(addThink(env, r1, "r1b"));
  for (let i = 2; i <= 12; i += 1) {
    const r = mkRow(env, flow, "assistant-step", 1); rows.push(r);
    thinks.push(addThink(env, r, "r" + i));
  }
  const answer = mkRow(env, flow, "assistant-step", 1); rows.push(answer);
  thinks.push(addThink(env, answer, "ans"));
  const tail = raw(env, "div"); tail.setAttribute("data-turn-tail", "1"); tail.setAttribute("data-actions-reveal", "always"); flow.appendChild(tail);
  return { scroller, flow, rows, thinks, answer };
}
function boot(srcPath) {
  const env = load(srcPath, HOOK2); const T = env.win.__sf;
  const S = searchScene(env);
  T.applyFn(CTX);
  env.pump(5, 20);
  return { env, T, S };
}
function findKey(T) {
  T.findKey({ type: "keydown", ctrlKey: true, metaKey: false, key: "f", preventDefault() {}, stopPropagation() {} });
}

/* ---------------- A1/A2：分片挂载 + hidden 藏回 ---------------- */
function runSearch(srcPath) {
  const { env, T, S } = boot(srcPath);
  const foldedInit = S.rows.slice(0, 12).map((r) => r.hasAttribute("data-dshsf-folded"));
  const hiddenInit = S.rows.slice(0, 12).map((r) => r.getAttribute("hidden") === "until-found");
  findKey(T);
  const snap = () => ({
    mounted: S.thinks.filter((t) => t.isMounted()).length,
    hidden: S.thinks.filter((t) => t.body.getAttribute("hidden") === "until-found").length,
    search: S.thinks.filter((t) => t.body.getAttribute("data-dshsf-search") === "1").length,
    searchOpen: S.thinks.filter((t) => t.root.dataset.dshsfSearchOpen === "1").length,
  });
  const immediate = snap();
  env.pump(2, 20);                                  // 定时器：补齐剩余分片
  const done = snap();
  T.scan();                                         // 扫描不得把藏起的正文当可见窗体量/接线
  const afterScan = snap();
  const liveHidden = S.thinks.some((t) => T.liveWindows.has(t.body));
  return { foldedInit, hiddenInit, immediate, done, afterScan, liveHidden };
}
function assertA1(r) {
  ok(r.foldedInit.every(Boolean), "前置：历史过程行应折叠");
  eq(r.immediate.mounted, 12, "一次 Ctrl+F 应只挂第一分片 12 个（不卡主线程）");
  eq(r.immediate.hidden, 12, "第一分片挂上后应立即藏回");
  eq(r.immediate.search, 12, "第一分片应带 data-dshsf-search 标记");
  eq(r.done.mounted, 14, "定时器应补齐其余 2 个思考");
}
function assertA2(r) {
  eq(r.done.hidden, 14, "全部补挂的思考正文都应 hidden=until-found");
  eq(r.done.search, 14, "全部补挂的思考正文都应带 data-dshsf-search");
  eq(r.done.searchOpen, 14, "全部补挂的思考根都应带 dshsfSearchOpen");
  eq(r.afterScan.hidden, 14, "扫描后藏起的正文仍应保持 hidden=until-found");
  eq(r.afterScan.search, 14, "扫描后标记不应被摘");
  ok(!r.liveHidden, "藏起的思考正文不应进入 liveWindows 每帧清单");
}

/* ---------------- A3：beforematch 命中展开（keep-open） ---------------- */
function runBeforeMatch(srcPath) {
  const { env, T, S } = boot(srcPath);
  findKey(T); env.pump(2, 20);
  const hit = S.thinks[0]; const sib = S.thinks[1]; const row = S.rows[0];
  const pre = { rowFolded: row.hasAttribute("data-dshsf-folded"), hitHidden: hit.body.getAttribute("hidden"), sibHidden: sib.body.getAttribute("hidden") };
  T.beforeMatch({ type: "beforematch", target: hit.p });
  const res = {
    pre,
    rowFolded: row.hasAttribute("data-dshsf-folded"),
    rowHidden: row.getAttribute("hidden"),
    hitHidden: hit.body.getAttribute("hidden"),
    hitSearch: hit.body.hasAttribute("data-dshsf-search"),
    hitSearchOpen: hit.root.dataset.dshsfSearchOpen,
    hitKeepOpen: hit.root.dataset.dshsfKeepOpen,
    hitAuto: hit.root.dataset.dshsfAuto,
    sibHidden: sib.body.getAttribute("hidden"),
    sibSearch: sib.body.getAttribute("data-dshsf-search"),
    sibSearchOpen: sib.root.dataset.dshsfSearchOpen,
    sibKeepOpen: sib.root.dataset.dshsfKeepOpen,
    manual: T.manualOf("1"),
    hold: T.getSearchHold(),
    writer: T.get().writer,
  };
  T.scan();
  res.hitVisibleAfterScan = hit.body.getAttribute("hidden") === null && hit.isMounted();
  res.sibHiddenAfterScan = sib.body.getAttribute("hidden") === "until-found";
  return res;
}
function assertA3(r) {
  ok(r.pre.rowFolded && r.pre.hitHidden === "until-found" && r.pre.sibHidden === "until-found", "前置：行折叠、命中/同行块均 until-found");
  ok(!r.rowFolded, "命中后该行应展开");
  ok(r.rowHidden !== "until-found", "命中后该行应摘掉 until-found");
  eq(r.hitHidden, null, "命中块应揭开 hidden");
  eq(r.hitSearch, false, "命中块应摘掉 data-dshsf-search");
  eq(r.hitSearchOpen, undefined, "命中块根应清掉 dshsfSearchOpen");
  eq(r.hitKeepOpen, "1", "命中块应保持展开（keep-open）");
  eq(r.hitAuto, "1", "命中块归属应交回我方（auto）");
  eq(r.sibHidden, "until-found", "同行未命中块应保持 hidden=until-found");
  eq(r.sibSearch, "1", "同行未命中块应保持搜索标记");
  eq(r.sibSearchOpen, "1", "同行未命中块根应保持 dshsfSearchOpen");
  eq(r.sibKeepOpen, undefined, "同行未命中块不得被 keep-open");
  eq(r.manual, "open", "命中轮次应记手动开");
  eq(r.writer, "reader", "Ctrl+F 已交权读者：beforematch 不得抢回写权");
  ok(r.hitVisibleAfterScan, "后续扫描不得把命中块立刻收起（同名修复回归）");
  ok(r.sibHiddenAfterScan, "后续扫描后同行未命中块仍应隐藏");
}

/* ---------------- A4：搜索隐藏可收回（用户点开搜索隐藏块） ---------------- */
function runRelease(srcPath) {
  const { env, T, S } = boot(srcPath);
  findKey(T); env.pump(2, 20);
  const hit = S.thinks[0]; const sib = S.thinks[1]; const row = S.rows[0];
  T.beforeMatch({ type: "beforematch", target: hit.p });
  T.activate({ type: "click", target: sib.btn, preventDefault() {}, stopPropagation() {} });
  const res = {
    sibHidden: sib.body.getAttribute("hidden"),
    sibSearch: sib.body.hasAttribute("data-dshsf-search"),
    sibSearchOpen: sib.root.dataset.dshsfSearchOpen,
    sibAuto: sib.root.dataset.dshsfAuto,
    autoHasSib: T.autoThinksHas(sib.root),
    writer: T.get().writer,
    remainingSearch: row.querySelectorAll("[data-dshsf-search]").length,
  };
  T.scan();
  res.remainingSearchAfterScan = row.querySelectorAll("[data-dshsf-search]").length;
  return res;
}
function assertA4(r) {
  eq(r.sibHidden, null, "收回后搜索隐藏块应揭开 hidden");
  eq(r.sibSearch, false, "收回后应摘掉搜索标记");
  eq(r.sibSearchOpen, undefined, "收回后应清掉 dshsfSearchOpen");
  eq(r.sibAuto, "1", "收回后归属应交回我方（auto）");
  ok(r.autoHasSib, "收回后应进入 autoThinks");
  eq(r.writer, "us", "用户点开 = 取回写权");
  eq(r.remainingSearch, 0, "收回后不应残留搜索标记");
  eq(r.remainingSearchAfterScan, 0, "后续扫描后也不应残留搜索标记");
}

/* ---------------- A5：searchHold 置闩与释放 ---------------- */
function runHold(srcPath) {
  const { env, T, S } = boot(srcPath);
  findKey(T); env.pump(2, 20);
  const afterFind = { hold: T.getSearchHold(), writer: T.get().writer, reason: T.get().releaseReason, goal: T.get().goalKind };
  T.rearm();
  const afterBlockedRearm = { writer: T.get().writer, goal: T.get().goalKind };
  T.onNavIntentInput({ type: "keydown", ctrlKey: true, metaKey: false, key: "f", target: S.scroller });
  const afterCtrlFIntent = T.getSearchHold();
  T.onNavIntentInput({ type: "keydown", ctrlKey: false, metaKey: false, key: "a", target: S.scroller });
  const afterKey = T.getSearchHold();
  T.rearm();
  const afterRearm = { writer: T.get().writer, goal: T.get().goalKind };
  return { afterFind, afterBlockedRearm, afterCtrlFIntent, afterKey, afterRearm };
}
function assertHold(r) {
  eq(r.afterFind.hold, true, "Ctrl+F 应置 searchHold");
  eq(r.afterFind.writer, "reader", "Ctrl+F 应交权读者");
  eq(r.afterFind.goal, "none", "Ctrl+F 应清目标");
  eq(r.afterBlockedRearm.writer, "reader", "searchHold 期间 rearm 不得接回写权");
  eq(r.afterBlockedRearm.goal, "none", "searchHold 期间 rearm 不得改目标");
  eq(r.afterCtrlFIntent, true, "Ctrl+F 自身按键不得解除 searchHold");
  eq(r.afterKey, false, "普通按键输入应解除 searchHold");
  eq(r.afterRearm.writer, "us", "解闩后 rearm 应取回写权");
  eq(r.afterRearm.goal, "tail", "解闩后 rearm 应回到跟尾");
}
function runHoldWheel(srcPath) {
  const { T, S } = boot(srcPath);
  T.release("reader");
  T.releaseWindows();
  const before = T.getSearchHold();
  T.noteScrollIntent({ type: "wheel", target: S.scroller, deltaY: 100, deltaX: 0 });
  return { before, after: T.getSearchHold() };
}
function assertHoldWheel(r) {
  eq(r.before, true, "前置：releaseWindows 应置 searchHold");
  eq(r.after, false, "主容器滚轮输入应解除 searchHold");
}

const src = readFileSync(SRC, "utf8");
const sha8 = createHash("sha256").update(src).digest("hex").slice(0, 8);
console.log("probe-p3search target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function rep(s, needle, repl, label) {
  const n = s.split(needle).length - 1;
  if (n !== 1) throw new Error("负向对照构造失败：" + label + "（命中 " + n + " 处）");
  return s.replace(needle, repl);
}
function writeVariant(tag, text) {
  const p = TMP + "/neg-p3search-" + tag + "-" + sha8 + ".js";
  writeFileSync(p, text);
  return p;
}
const BASE = instrument(src);
const basePath = writeVariant("base", BASE);
function negExpectRed(name, patched, scenario, predicate) {
  check(name, () => {
    ok(patched !== src, "负向 patch 未生效");
    const p = writeVariant("neg-" + name.replace(/[^a-z0-9]+/gi, "-").slice(0, 24), instrument(patched));
    const r = scenario(p);
    let threw = null;
    try { predicate(r); } catch (e) { threw = e; }
    console.log("    NEG " + name + " = " + JSON.stringify(r));
    ok(threw !== null, "坏变体竟然也通过正向判据（负向对照失去区分力）");
  });
}

/* ---------------- 正向判据 ---------------- */
const search = runSearch(basePath);
console.log("    A1/A2=" + JSON.stringify({ immediate: search.immediate, done: search.done, afterScan: search.afterScan, liveHidden: search.liveHidden }));
check("A1 分片挂载：一次 Ctrl+F 只挂前 12 个折叠思考，定时器补齐 2 个", () => assertA1(search));
check("A2 hidden 藏回：补挂正文 hidden=until-found + data-dshsf-search，扫描不接进每帧清单", () => assertA2(search));

const bm = runBeforeMatch(basePath);
console.log("    A3 beforematch=" + JSON.stringify(bm));
check("A3 beforematch 命中展开：命中块 keep-open，同行未命中块仍 until-found，行展开且不抢写权", () => assertA3(bm));

const rel = runRelease(basePath);
console.log("    A4 release=" + JSON.stringify(rel));
check("A4 搜索隐藏可收回：用户点开隐藏块后 hidden/标记摘净、归属交回 autoThinks", () => assertA4(rel));

const hold = runHold(basePath);
console.log("    A5 hold=" + JSON.stringify(hold));
check("A5 searchHold：Ctrl+F 置闩且自身不解，普通按键解闩，解后 rearm 接回跟尾", () => assertHold(hold));
const wheel = runHoldWheel(basePath);
console.log("    A5 wheel=" + JSON.stringify(wheel));
check("A5b searchHold：主容器滚轮输入解除", () => assertHoldWheel(wheel));

/* ---------------- 负向对照（必须转红） ---------------- */
const NEG_CHUNK = rep(src, "while (cursor < roots.length && done < 12) {", "while (cursor < roots.length) {", "分片上限");
const NEG_HIDE = rep(src, '      hideForSearch(root.querySelector(THINK_BODY));', "      /* hide removed */", "hideForSearch");
const NEG_HIT = rep(src, '    clearSearchHidden(row, true, target.closest("[data-dshsf-search]"));', "    clearSearchHidden(row, true, null);", "beforematch hit");
const NEG_UNHIDE = rep(src, '    if (body.getAttribute("hidden") === SKIP) body.removeAttribute("hidden");', "    /* unhide removed */", "clearSearchHidden unhide");
const NEG_KEY = rep(src, '    if (!((event.ctrlKey || event.metaKey) && (event.key === "f" || event.key === "F"))) searchHold = false;', "    /* release removed */", "输入解闩");
const NEG_REARM = rep(src, "  if (searchHold) return;", "  /* hold gate removed */", "rearm searchHold 门");

negExpectRed("删分片上限", NEG_CHUNK, runSearch, assertA1);
negExpectRed("删 hideForSearch", NEG_HIDE, runSearch, assertA2);
negExpectRed("beforematch 不区分命中根", NEG_HIT, runBeforeMatch, assertA3);
negExpectRed("clearSearchHidden 不摘 hidden", NEG_UNHIDE, runRelease, assertA4);
negExpectRed("删输入解闩行", NEG_KEY, runHold, assertHold);
negExpectRed("删 rearm 的 searchHold 门", NEG_REARM, runHold, assertHold);

console.log("probe-p3search: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
