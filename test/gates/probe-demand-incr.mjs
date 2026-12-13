/**
 * probe-demand-incr.mjs — D2b2 按需增量扫描的行为/计数负向对照（N3/N5/N7）
 *
 * 用法：node test/gates/probe-demand-incr.mjs [--case=n3|n5|n7|all] <client.js>
 *   缺 target ⇒ 退 2。accept 以 --case 分 3 套件登记（套件 25→28，D2b2 终版 02c00709 起）。
 *
 * N3（D2B2-SPEC §7）：历史轮 dirty childList 必须更新折叠/文案（不得被 TURN 快路径跳过）；
 *   scope 退化 FULL ⇒ 运行轮追加 scan 成本回老构建量级（证明 TURN scope 不是空转）；
 *   同帧 FULL+TURN 混合批 ⇒ merge 必须保留 FULL（P1，2026-10-30 审计补强，套件数不变）。
 * N5：运行轮 manual="fold" 不被运行轮快路径跳过（正例：≤30 帧内该轮行折叠且出 chip）。
 * N7：rowsCache 增量失真——尾部插入行后 TURN 扫描必须看到新行；增量维护失败必须回退 FULL 仍正确；
 *   审计扩展（P3–P6）：rowsCacheSize 必须随插入增长（防恒回退但行为绿）、同批多行都进缓存、
 *   中间插入必须回退 null 且后续 FULL 重建正确、manual=fold 场景行为可观测。
 * 每个用例自含坏变体：N3-turn（runsOk?:FULL → TURN）、N3-full（schedule 强制 FULL）、N3-merge（schedule 合并被 TURN 覆盖）、
 *   N5（删 manual!=="fold" 守卫）、N7（updateRowsCache 直接 return ⇒ 缓存陈旧）、N7-fallback（恒回退 ⇒ 增量关闭但行为绿）、
 *   N7-multi（多行批跳过增量）、N7-order（删文档序守卫）。
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load, makeScene, HOOK, C } from "./harness/sfh-auto.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp");
mkdirSync(TMP, { recursive: true });

let caseSel = "all";
let SRC = null;
for (const a of process.argv.slice(2)) {
  if (a.startsWith("--case=")) { caseSel = a.slice(7); continue; }
  if (a.startsWith("--")) { console.error("probe-demand-incr: 未知参数 " + a); process.exit(2); }
  SRC = a;
}
if (!SRC) { console.error("用法：node test/gates/probe-demand-incr.mjs [--case=n5|n3|n7|all] <client.js>（缺参不静默回退）"); process.exit(2); }
const SOURCE = readFileSync(SRC, "utf8");
const SHA8 = createHash("sha256").update(SOURCE).digest("hex").slice(0, 8);
console.log("probe-demand-incr target=" + SRC + " sha8=" + SHA8 + " case=" + caseSel);

/* ------------------------------------------------------------ 公共装置 -- */
function makeCtx() {
  const scope = { getSnapshot: () => ({ status: "loading", value: undefined, writable: false }), subscribe: () => () => {}, set: async () => false };
  return {
    effect: (fn) => { const d = fn(); return typeof d === "function" ? d : () => {}; },
    inject: (deps, cb) => {
      if (deps && deps.includes("configForms")) cb({ configForms: { get: () => scope } });
      if (deps && deps.includes("locale")) cb({ locale: { bind: () => () => "" } });
    },
    slots: { inject: () => {}, register: () => {} },
    on: () => undefined, get: () => undefined, provide: () => {},
  };
}
const apply = (env) => { env.exports.apply(makeCtx()); return env.win.__sf; };
const row = (env, turn, kind) => { const r = env.make("div"); r.setAttribute("data-chat-flow-kind", kind); r.setAttribute("data-chat-turn", String(turn)); return r; };
function user(env, flow, turn) { const r = row(env, turn, "user"); const t = env.make("div"); t.addText("第 " + turn + " 轮问题。"); r.appendChild(t); flow.appendChild(r); return r; }
function think(env, flow, turn, text) {
  const r = row(env, turn, "assistant-step");
  const th = env.make("div"); th.setAttribute("data-variant", "think");
  const btn = env.make("button"); btn.setAttribute("data-disclosure-row", ""); btn.setAttribute("aria-expanded", "false");
  const body = env.make("div"); body.className = "x_thinkBody y"; body.addText(text);
  th.appendChild(btn); th.appendChild(body); r.appendChild(th); flow.appendChild(r);
  return { row: r, think: th, body };
}
function answer(env, flow, turn, text) {
  const r = row(env, turn, "assistant-step");
  const md = env.make("div"); md.className = "x_markdown z";
  const n = env.make("div"); const p = env.make("p"); p.addText(text); n.appendChild(p); md.appendChild(n); r.appendChild(md);
  flow.appendChild(r); return { row: r, tn: p._textNodes[0] };
}
function tail(env, flow, turn, reveal) { const t = env.make("div"); t.setAttribute("data-turn-tail", String(turn)); if (reveal) t.setAttribute("data-actions-reveal", "always"); flow.appendChild(t); return t; }

/** 历史 4 个闭轮 + 运行第 5 轮（2 think + 流式 answer + 未 reveal 的 tail）。 */
function buildScene(env) {
  const scene = makeScene(env);
  const flow = scene.flow;
  for (let t = 1; t <= 4; t += 1) {
    user(env, flow, t);
    for (let k = 0; k < 3; k += 1) think(env, flow, t, "历史思考 " + t + "." + k);
    answer(env, flow, t, "第 " + t + " 轮回答。");
    tail(env, flow, t, true);
  }
  user(env, flow, 5);
  for (let k = 0; k < 2; k += 1) think(env, flow, 5, "运行思考 " + k);
  const ans = answer(env, flow, 5, "流式输出中");
  ans.row.setAttribute("data-streaming", "true");
  tail(env, flow, 5, false);
  scene.scroller.scrollHeight = 600 + 5 * 6 * 40;
  return { scene, flow };
}


/* ------------------------------------------------- N5：运行轮 manual=fold -- */
const N5_WINDOW = 30;
function n5(srcPath) {
  const env = load(srcPath, HOOK, {});
  const { flow } = buildScene(env);
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(8);
  T.setManual("5", "fold");
  const nr = think(env, flow, 5, "新增运行思考。");
  env.fireMutation([{ type: "childList", target: flow, addedNodes: [nr.row] }]);
  let foldedAt = null, chip = false;
  for (let i = 1; i <= N5_WINDOW; i += 1) {
    env.pump(1);
    if (flow.querySelector('[data-chat-turn="5"][data-dshsf-folded]') !== null) {
      foldedAt = i;
      chip = flow.querySelector('[data-dshsf-chip="5"]') !== null;
      break;
    }
  }
  return { foldedAt, chip, manual: T.manualOf("5"), scans: T.scans };
}
const n5Ok = (r) => r.foldedAt !== null && r.manual === "fold";

/* ------------------------------------------------------- 坏变体（patch 源码） -- */
function variantSource(kind) {
  if (kind === "N5") {   // 删运行轮 fast-path 的 manual!=="fold" 守卫 ⇒ manual=fold 也不折
    const re = /(isRunningTurn\s*&&\s*)manual\s*!==\s*"fold"(\s*&&)/;
    if (!re.test(SOURCE)) throw new Error('找不到锚点：syncTurns 快路径 isRunningTurn && manual !== "fold"（D2b1/D2b2）');
    return SOURCE.replace(re, (m, a, b) => a + "true" + b);
  }
  if (kind === "N3-turn") {   // 只 TURN：历史轮 childList 不升级 FULL，且 TURN 扫描的 turnClosed 升级也关掉
    const re = /runsOk\s*\?\s*SCOPE\.TURN\s*:\s*SCOPE\.FULL/;
    if (!re.test(SOURCE)) throw new Error("找不到锚点：observer 分类 runsOk ? SCOPE.TURN : SCOPE.FULL");
    let out = SOURCE.replace(re, "SCOPE.TURN");
    const re2 = /if \(turnClosed\(live\.collected\.lastTurn\)\) return true;/;
    if (!re2.test(out)) throw new Error("找不到锚点：needFull 的 turnClosed 升级行");
    out = out.replace(re2, "if (false && turnClosed(live.collected.lastTurn)) return true;");
    return out;
  }
  if (kind === "N3-full") {   // 退化 FULL：TURN scope 失效，计数回老构建量级
    const re = /function schedule\(scope = SCOPE\.FULL\)\s*\{/;
    if (!re.test(SOURCE)) throw new Error("找不到锚点：function schedule(scope = SCOPE.FULL) {");
    return SOURCE.replace(re, "function schedule(scope = SCOPE.FULL) { scope = SCOPE.FULL;");
  }
  if (kind === "N7") {        // 增量维护"假成功"：updateRowsCache 直接 return（缓存保留但不追加 ⇒ 陈旧）
    const re = /function updateRowsCache\([^)]*\)\s*\{/;
    if (!re.test(SOURCE)) throw new Error("找不到锚点：function updateRowsCache(addedRows, removedRows) {");
    return SOURCE.replace(re, "function updateRowsCache(addedRows, removedRows) { return;");
  }
  if (kind === "N3-merge") {  // P1：schedule 合并语义被后到 TURN 覆盖（同帧 FULL+TURN 丢 FULL）
    const a = "pendingScope = mergeScope(pendingScope, normalizeScope(scope));";
    if (SOURCE.split(a).length - 1 !== 1) throw new Error("找不到唯一锚点：schedule pendingScope = mergeScope(pendingScope, normalizeScope(scope));");
    return SOURCE.replace(a, "pendingScope = normalizeScope(scope);");
  }
  if (kind === "N7-fallback") {   // P3：合法但激进的全量回退——每次 childList 都置 null（增量功能整体关闭，行为仍正确）
    const re = /(function updateRowsCache\([^)]*\)\s*\{\s*if \(rowsCache === null\) return;)/;
    if (!re.test(SOURCE)) throw new Error("找不到锚点：updateRowsCache 头部 rowsCache===null 早退");
    return SOURCE.replace(re, (m) => m + "\n  rowsCache = null; rowsCacheSet = null; return;");
  }
  if (kind === "N7-multi") {      // P4：只在「一批多行」时静默跳过增量维护（假成功，不置 null）
    const re = /(function updateRowsCache\([^)]*\)\s*\{\s*if \(rowsCache === null\) return;)/;
    if (!re.test(SOURCE)) throw new Error("找不到锚点：updateRowsCache 头部 rowsCache===null 早退");
    return SOURCE.replace(re, (m) => m + "\n  if (addedRows.length > 1) return;");
  }
  if (kind === "N7-order") {      // P5：删「不在末行之后 ⇒ 回退」的文档序守卫（中间插入也硬 append）
    const re = /if \(tail !== null && !docOrderAfter\(fresh\[0\], tail\)\) \{ rowsCache = null; rowsCacheSet = null; return; \}/;
    if (!re.test(SOURCE)) throw new Error("找不到锚点：rowsCache 文档序守卫");
    return SOURCE.replace(re, "/* probe: 文档序守卫已移除 */");
  }
  throw new Error("未知变体 " + kind);
}
function variantPath(kind) {
  const p = TMP + "/probe-incr-" + kind + "-" + SHA8 + ".js";
  writeFileSync(p, variantSource(kind));
  return p;
}

/* ------------------------------------------------------- N3：历史轮脏子树 -- */
const N3_WINDOW = 30;
/** 历史 4 轮（3 think/轮）+ 运行第 5 轮（2 think + 流式 answer + 未 reveal tail），返回各轮行引用。 */
function buildSceneRefs(env) {
  const scene = makeScene(env);
  const flow = scene.flow;
  const turns = new Map();
  const addTurn = (t, isRunning) => {
    const rows = [];
    user(env, flow, t);
    const nThink = isRunning ? 2 : 3;
    for (let k = 0; k < nThink; k += 1) rows.push(think(env, flow, t, (isRunning ? "运行思考 " : "历史思考 ") + k).row);
    const ans = answer(env, flow, t, isRunning ? "流式输出中" : "第 " + t + " 轮回答。");
    rows.push(ans.row);
    if (isRunning) ans.row.setAttribute("data-streaming", "true");
    tail(env, flow, t, !isRunning);
    turns.set(String(t), rows);
    return ans;
  };
  for (let t = 1; t <= 4; t += 1) addTurn(t, false);
  addTurn(5, true);
  scene.scroller.scrollHeight = 600 + 5 * 6 * 40;
  return { scene, flow, turns };
}
/** 历史轮 dirty childList：追加 1 个历史轮 think 行（真 MO 投递带 addedNodes）⇒ 必须被折叠、chip 文案更新。 */
function n3Behavior(srcPath) {
  const env = load(srcPath, HOOK, {});
  const { flow } = buildSceneRefs(env);
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(8);
  const chip = flow.querySelector('[data-dshsf-chip="1"]');
  const chipBefore = chip === null ? null : String(chip.textContent);
  const nr = think(env, flow, 1, "历史轮新增思考。");
  env.fireMutation([{ type: "childList", target: flow, addedNodes: [nr.row] }]);
  let foldedAt = null, chipAfter = chipBefore;
  for (let i = 1; i <= N3_WINDOW; i += 1) {
    env.pump(1);
    const c = flow.querySelector('[data-dshsf-chip="1"]');
    if (c !== null) chipAfter = String(c.textContent);
    if (nr.row.hasAttribute("data-dshsf-folded")) { foldedAt = i; break; }
  }
  return { foldedAt, chipBefore, chipAfter, chipChanged: chipAfter !== chipBefore, scans: T.scans };
}
const n3BehaviorOk = (r) => r.foldedAt !== null && r.chipChanged;

/** 运行轮尾部追加 1 行 ⇒ TURN 扫描成本（descVisited/getAttr）。FULL 兜底由外部变体对比。 */
function n3Cost(srcPath) {
  const env = load(srcPath, HOOK, {});
  const { flow } = buildSceneRefs(env);
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(10);
  T.scanStructure(); T.scanStructure();   // 预热 + 重建 rowsCache
  const nr = think(env, flow, 5, "运行轮新增思考。");
  C.reset();
  const sc0 = T.scans;
  env.fireMutation([{ type: "childList", target: flow, addedNodes: [nr.row] }]);
  let frames = 0;
  while (frames < 22 && T.scans === sc0) { env.pump(1); frames += 1; }
  const s = C.snap();
  return { rowsCache: T.rowsCacheSize(), frames, scans: T.scans - sc0, descVisited: s.descVisited, getAttr: s.getAttr };
}
const n3CostOk = (target, full) => target.scans === 1 && full.scans === 1 && full.descVisited > 0 && target.descVisited <= 0.5 * full.descVisited;
/** P2：负向对照必须跨测量比较——强制 FULL 的计数 ≥ 目标 TURN 的 2 倍才算「回基线」。
 *  旧实现拿同一变体自比较（n3CostOk(negC, full) 且 negC/full 同源），恒假 ⇒ report(!false) 恒 PASS。 */
const n3FullRed = (target, forcedFull) => target.scans === 1 && forcedFull.scans === 1 && target.descVisited > 0 && forcedFull.descVisited >= 2 * target.descVisited;

/** P1：同帧「历史轮 childList（FULL）→ 运行轮 childList（TURN）」两批；合并后 FULL 必须支配，历史轮仍更新。 */
function n3Mixed(srcPath) {
  const env = load(srcPath, HOOK, {});
  const { flow } = buildSceneRefs(env);
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(8);
  const chip0 = flow.querySelector('[data-dshsf-chip="1"]');
  const chipBefore = chip0 === null ? null : String(chip0.textContent);
  const nrH = think(env, flow, 1, "历史轮新增思考（混合批）。");
  env.fireMutation([{ type: "childList", target: flow, addedNodes: [nrH.row] }]);   // 批 1：FULL
  const nrR = think(env, flow, 5, "运行轮新增思考（混合批）。");
  env.fireMutation([{ type: "childList", target: flow, addedNodes: [nrR.row] }]);   // 批 2：TURN（同帧）
  let foldedAt = null, chipAfter = chipBefore;
  for (let i = 1; i <= N3_WINDOW; i += 1) {
    env.pump(1);
    const c = flow.querySelector('[data-dshsf-chip="1"]');
    if (c !== null) chipAfter = String(c.textContent);
    if (nrH.row.hasAttribute("data-dshsf-folded")) { foldedAt = i; break; }
  }
  return { foldedAt, chipBefore, chipAfter, chipChanged: chipAfter !== chipBefore, scans: T.scans };
}
const n3MixedOk = (r) => r.foldedAt !== null && r.chipChanged;

/* ------------------------------------------------------- N7：rowsCache 增量 -- */
const N7_WINDOW = 12;
function n7(srcPath) {
  const env = load(srcPath, HOOK, {});
  const { flow } = buildSceneRefs(env);
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(10);
  T.scanStructure(); T.scanStructure();
  const cacheBefore = T.rowsCacheSize();
  const nr = think(env, flow, 5, "尾部新行（rowsCache 可见性）。");
  const sc0 = T.scans;
  env.fireMutation([{ type: "childList", target: flow, addedNodes: [nr.row] }]);
  const cacheImmediate = T.rowsCacheSize();                // P3：不触发重建——增量维护必须把新行写进 rowsCache
  const cacheHit = T.chatRows().indexOf(nr.row) >= 0;      // observer 同步维护 rowsCache：事件返回后即可见
  let openedAt = null, scans = 0;
  for (let i = 1; i <= N7_WINDOW; i += 1) {
    env.pump(1);
    scans = T.scans - sc0;
    if (nr.think.dataset.dshsfAuto === "1" || nr.body.dataset.dshsfWindow === "reasoning") { openedAt = i; break; }
  }
  return { rowsCache: T.rowsCacheSize(), cacheBefore, cacheImmediate, cacheHit, openedAt, scans };
}
/** P3：正例还要求「rowsCache 随尾部插入增长」——恒回退（增量功能整体关闭）虽行为绿也必须红。 */
const n7Ok = (r) => r.rowsCache !== null && r.cacheBefore !== null && r.cacheImmediate === r.cacheBefore + 1 && r.cacheHit === true && r.openedAt !== null;

/** P4：一条 childList 带 2 个 addedNodes（React 一次提交多行）⇒ 两行都要进 rowsCache 且都被 TURN 扫描处理。 */
function n7Multi(srcPath) {
  const env = load(srcPath, HOOK, {});
  const { flow } = buildSceneRefs(env);
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(10);
  T.scanStructure(); T.scanStructure();
  const cacheBefore = T.rowsCacheSize();
  const a = think(env, flow, 5, "多行批新增 A。");
  const b = think(env, flow, 5, "多行批新增 B。");
  env.fireMutation([{ type: "childList", target: flow, addedNodes: [a.row, b.row] }]);
  const cacheImmediate = T.rowsCacheSize();
  const cache = T.chatRows();
  const hitA = cache.indexOf(a.row) >= 0, hitB = cache.indexOf(b.row) >= 0;
  let openedA = null, openedB = null;
  for (let i = 1; i <= N7_WINDOW; i += 1) {
    env.pump(1);
    if (openedA === null && (a.think.dataset.dshsfAuto === "1" || a.body.dataset.dshsfWindow === "reasoning")) openedA = i;
    if (openedB === null && (b.think.dataset.dshsfAuto === "1" || b.body.dataset.dshsfWindow === "reasoning")) openedB = i;
    if (openedA !== null && openedB !== null) break;
  }
  return { cacheBefore, cacheImmediate, rowsCache: T.rowsCacheSize(), hitA, hitB, openedA, openedB };
}
const n7MultiOk = (r) => r.cacheBefore !== null && r.cacheImmediate === r.cacheBefore + 2 && r.rowsCache === r.cacheBefore + 2 && r.hitA === true && r.hitB === true && r.openedA !== null && r.openedB !== null;

/** P5：中间插入（新行不在缓存末行之后）⇒ rowsCache 必须回退 null；随后 FULL 重建的行序/位置必须正确。 */
function n7MidInsert(srcPath) {
  const env = load(srcPath, HOOK, {});
  const { flow, turns } = buildSceneRefs(env);
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(10);
  T.scanStructure(); T.scanStructure();
  const cacheBefore = T.rowsCacheSize();
  const nr = think(env, flow, 1, "中间插入的历史思考。");
  flow.insertBefore(nr.row, turns.get("2")[0]);           // 文档序中间插入（不在缓存末行之后）
  env.fireMutation([{ type: "childList", target: flow, addedNodes: [nr.row] }]);
  const cacheImmediate = T.rowsCacheSize();               // 正确：null（回退全树）；漂移：非 null（文档序错）
  T.scanStructure();                                      // 后续 FULL 重建
  const cacheAfterFull = T.rowsCacheSize();
  const rows = T.chatRows();
  const dom = flow.querySelectorAll("[data-chat-flow-kind]");
  const orderOk = rows.length === dom.length && rows.every((el, i) => el === dom[i]);
  const inPlace = rows.indexOf(nr.row) >= 0 && rows.indexOf(nr.row) === dom.indexOf(nr.row);
  return { cacheBefore, cacheImmediate, cacheAfterFull, orderOk, inPlace, rows: rows.length };
}
const n7MidOk = (r) => r.cacheBefore !== null && r.cacheImmediate === null && r.cacheAfterFull === r.cacheBefore + 1 && r.orderOk === true && r.inPlace === true;

/** P6：行索引陈旧的**行为层**判据——manual=fold 下运行轮尾部新行必须被 TURN 扫描折断（rowsCache 没看见它就不折）。 */
function n7FoldBehavior(srcPath) {
  const env = load(srcPath, HOOK, {});
  const { flow } = buildSceneRefs(env);
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(10);
  T.scanStructure(); T.scanStructure();
  T.setManual("5", "fold");
  const nr = think(env, flow, 5, "运行轮尾部新增行（fold 行为）。");
  env.fireMutation([{ type: "childList", target: flow, addedNodes: [nr.row] }]);
  let foldedAt = null, chip = false;
  for (let i = 1; i <= N7_WINDOW; i += 1) {
    env.pump(1);
    if (nr.row.hasAttribute("data-dshsf-folded")) { foldedAt = i; chip = flow.querySelector('[data-dshsf-chip="5"]') !== null; break; }
  }
  return { foldedAt, chip, rowsCache: T.rowsCacheSize() };
}
const n7FoldOk = (r) => r.foldedAt !== null && r.chip === true;

/* ---------------------------------------------------------------- 执行 -- */
let fails = 0;
function report(okFlag, label, detail) {
  if (!okFlag) fails += 1;
  console.log("  " + (okFlag ? "PASS" : "FAIL") + "  " + label + (detail ? "  — " + detail : ""));
}
function runCase(name) {
  console.log("\n[" + name.toUpperCase() + "]");
  if (name === "n5") {
    let pos = null;
    try { pos = n5(SRC); } catch (e) { report(false, "正例", "装置/目标加载失败：" + String((e && e.message) || e)); return; }
    report(n5Ok(pos), "正例（目标构建期望绿）", JSON.stringify(pos));
    let p = null, neg = null;
    try { p = variantPath("N5"); } catch (e) { report(false, "负向变体 N5（装置 patch）", String((e && e.message) || e)); return; }
    try { neg = n5(p); } catch (e) { report(false, "负向变体 N5（运行）", String((e && e.message) || e)); return; }
    report(!n5Ok(neg), "负向变体 N5（删 manual 守卫 ⇒ 必须红）", JSON.stringify(neg));
    return;
  }
  if (name === "n3") {
    let posB = null, posC = null, full = null, mix = null;
    try { posB = n3Behavior(SRC); posC = n3Cost(SRC); full = n3Cost(variantPath("N3-full")); mix = n3Mixed(SRC); } catch (e) { report(false, "正例", "装置/目标/变体加载失败：" + String((e && e.message) || e)); return; }
    report(n3BehaviorOk(posB), "正例①历史轮 childList 更新折叠+chip文案", JSON.stringify(posB));
    report(n3CostOk(posC, full), "正例②运行轮追加 TURN 成本 ≤ 退化 FULL 的 50%（scope 非空转）", JSON.stringify({ target: posC, forcedFull: full }));
    report(n3MixedOk(mix), "正例③同帧 FULL+TURN 混合批（合并后 FULL 支配 ⇒ 历史轮仍更新）", JSON.stringify(mix));
    let negB = null;
    try { negB = n3Behavior(variantPath("N3-turn")); } catch (e) { report(false, "负向变体 N3-turn（装置/运行）", String((e && e.message) || e)); }
    if (negB !== null) report(!n3BehaviorOk(negB), "负向变体 N3-turn（历史脏不升级 FULL ⇒ 不折）", JSON.stringify(negB));
    let negC = null;
    try { negC = n3Cost(variantPath("N3-full")); } catch (e) { report(false, "负向变体 N3-full（装置/运行）", String((e && e.message) || e)); }
    if (negC !== null) report(n3FullRed(posC, negC), "负向变体 N3-full（退化 FULL 计数 ≥ 目标 TURN 2 倍 ⇒ 计数回基线）", JSON.stringify({ target: posC, forcedFull: negC }));
    let negM = null;
    try { negM = n3Mixed(variantPath("N3-merge")); } catch (e) { report(false, "负向变体 N3-merge（装置/运行）", String((e && e.message) || e)); }
    if (negM !== null) report(!n3MixedOk(negM), "负向变体 N3-merge（合并被后到 TURN 覆盖 ⇒ 历史轮漏更新）", JSON.stringify(negM));
    return;
  }
  if (name === "n7") {
    let pos = null, posMulti = null, posMid = null, posFold = null;
    try { pos = n7(SRC); posMulti = n7Multi(SRC); posMid = n7MidInsert(SRC); posFold = n7FoldBehavior(SRC); } catch (e) { report(false, "正例", "装置/目标加载失败：" + String((e && e.message) || e)); return; }
    report(n7Ok(pos), "正例①rowsCache 尾部插入可见+随插入增长 + TURN 扫描处理新行", JSON.stringify(pos));
    report(n7MultiOk(posMulti), "正例②同一批 2 行 addedNodes ⇒ 两行都进 rowsCache 且都被 TURN 扫描处理", JSON.stringify(posMulti));
    report(n7MidOk(posMid), "正例③中间插入 ⇒ rowsCache 回退 null，后续 FULL 重建行序正确", JSON.stringify(posMid));
    report(n7FoldOk(posFold), "正例④manual=fold 尾部新行行为可观测（folded/chip）", JSON.stringify(posFold));
    let neg = null;
    try { neg = n7(variantPath("N7")); } catch (e) { report(false, "负向变体 N7（装置/运行）", String((e && e.message) || e)); }
    if (neg !== null) report(!n7Ok(neg), "负向变体 N7（增量维护假成功 ⇒ 缓存陈旧/不增长）", JSON.stringify(neg));
    let negFold = null;
    try { negFold = n7FoldBehavior(variantPath("N7")); } catch (e) { report(false, "负向变体 N7-fold（装置/运行）", String((e && e.message) || e)); }
    if (negFold !== null) report(!n7FoldOk(negFold), "负向变体 N7（假成功 ⇒ manual=fold 新行不折，行为可观测红）", JSON.stringify(negFold));
    let negFb = null;
    try { negFb = n7(variantPath("N7-fallback")); } catch (e) { report(false, "负向变体 N7-fallback（装置/运行）", String((e && e.message) || e)); }
    if (negFb !== null) report(!n7Ok(negFb), "负向变体 N7-fallback（恒回退 ⇒ rowsCache 不随插入增长，增量功能关闭）", JSON.stringify(negFb));
    let negMulti = null;
    try { negMulti = n7Multi(variantPath("N7-multi")); } catch (e) { report(false, "负向变体 N7-multi（装置/运行）", String((e && e.message) || e)); }
    if (negMulti !== null) report(!n7MultiOk(negMulti), "负向变体 N7-multi（多行批跳过增量 ⇒ 缓存漏行）", JSON.stringify(negMulti));
    let negOrder = null;
    try { negOrder = n7MidInsert(variantPath("N7-order")); } catch (e) { report(false, "负向变体 N7-order（装置/运行）", String((e && e.message) || e)); }
    if (negOrder !== null) report(!n7MidOk(negOrder), "负向变体 N7-order（删文档序守卫 ⇒ 中间插入不回退 null）", JSON.stringify(negOrder));
    return;
  }
  throw new Error("未知 case " + name);
}
const ORDER = ["n5", "n3", "n7"];
const selected = caseSel === "all" ? ORDER : caseSel.split(",").map((s) => s.trim());
for (const name of selected) if (!ORDER.includes(name)) { console.error("未知 case " + name + "（可选 n3/n5/n7/all）"); process.exit(2); }
for (const name of selected) runCase(name);
console.log("\nprobe-demand-incr: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);