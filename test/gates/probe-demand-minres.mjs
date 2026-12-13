/**
 * probe-demand-minres.mjs — D4-S1 最小必要资源负向探针（F1 作用域/生命周期、F4-P2 foreign 隔离、resolve 空档）
 *
 * 背景：第 4 轮 D4「最小必要资源」S1（DECIDE-AUDIT §2 S1-F1/F4-P2 + MS-F1 resolve 空档最小化）。
 *   基线 client-D4-baseline.js = 02c00709（252630 B）；S1 候选 client-S1.js = 7f1b4fdf（254852 B）。
 *
 * 用法：node test/gates/probe-demand-minres.mjs [--case=f1|f4|gap|s2pin|s2turns|s2owner|all] <client.js>（缺参退 2）
 *   每个用例自含「源码 patch 坏变体」负向对照：正例绿 + 坏变体红 = 判据有区分力。
 *
 * 用例：
 *   f1  F1 隐藏官方行 observer 作用域/生命周期：设置页未打开时 apply 不挂 body 观察、聊天式 body 变更 0 次
 *       全文档 document.querySelector/querySelectorAll；设置页打开时观察域收窄到设置容器、body 变更仍 0 次、
 *       容器内官方行 rebuild 仍重贴隐藏、卸载恢复（覆盖不低于 probe-ownrow）。负向对照：observe 目标 patch 回
 *       document.body + start 强行 body 观察 ⇒ 同一判据必须红。
 *   f4  F4-P2 foreign 隔离：右栏内嵌会话新增 RUNNING 行/[data-turn-tail] 不得写 lastRunningMark/tailEls；
 *       主会话下一次结构事件必须仍是 TURN（不被迫 FULL）。负向对照：观察回调里模拟未过滤缓存写入 ⇒ 必须红。
 *   gap resolve 空档行为保持 + 计数：撤 data-streaming → 新 step childList（步骤交接空档）⇒ runningSticky/openLastTurn
 *       保持、不误判结束、不提前折叠、settle 不丢；同时空档扫描不得做全 scope querySelector（descVisited 计数）。
 *       负向对照：resolveRunningMark 顶部注回全 scope querySelector ⇒ 计数判据必须红。
 *   S2（D4 主收益批）：s2pin pinRows 增量 === FULL 全量 pinSource（新 step/user 行 + 后到 Q 卡 + 中间插入回退；
 *       基线每次 TURN 全量 pinSource ⇒ getAttr≈行数）；s2turns turnsCache/rowsCache 同身份与中间插入/移除/替换/会话切换回退；
 *       s2owner（F5）零新增行 childList 的 owner 行当次 TURN wire。三者各自含源码 patch 负向对照。
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load, HOOK, C, makeScene } from "./harness/sfh-auto.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp");
mkdirSync(TMP, { recursive: true });

let caseSel = "all";
let SRC = null;
for (const a of process.argv.slice(2)) {
  if (a.startsWith("--case=")) { caseSel = a.slice(7); continue; }
  if (a.startsWith("--")) { console.error("probe-demand-minres: 未知参数 " + a); process.exit(2); }
  SRC = a;
}
if (!SRC) { console.error("用法：node test/gates/probe-demand-minres.mjs [--case=f1|f4|gap|all] <client.js>（缺参不静默回退）"); process.exit(2); }
const SOURCE = readFileSync(SRC, "utf8");
const SHA8 = createHash("sha256").update(SOURCE).digest("hex").slice(0, 8);
console.log("probe-demand-minres target=" + SRC + " sha8=" + SHA8 + " case=" + caseSel);

/* ------------------------------------------------------------- 公共装置 -- */
function makeCtx() {
  const scope = { getSnapshot: () => ({ status: "loading", value: undefined, writable: false }), subscribe: () => () => {}, set: async () => false };
  return {
    effect: (fn) => { const d = fn(); return typeof d === "function" ? d : () => {}; },
    inject: (deps, cb) => {
      if (deps && deps.includes("configForms")) cb({ configForms: { get: () => scope } });
      // tChat 返回 key 本身 ⇒ chatText 走 fallback（官方词典语义；返回 "" 会让标题/档位标签变空串，findOfficialRow 永远找不到）
      if (deps && deps.includes("locale")) cb({ locale: { bind: () => (key) => key } });
    },
    slots: { inject: () => {}, register: () => {} },
    on: () => undefined, get: () => undefined, provide: () => {},
  };
}
/** 在 sfh-auto 的 HOOK 末尾追加 D4 探针需要的内部暴露（bundle 作用域内注入）。 */
const MINRES_EXTRA = [
  "  window.__sf.minres = {",
  "    lastRunningMark: () => lastRunningMark,",
  "    lastRunningTurn: () => lastRunningTurn,",
  "    markInScope: () => lastRunningMark !== null && chatScope().contains(lastRunningMark),",
  "    markTurn: () => (lastRunningMark === null ? null : lastRunningMark.getAttribute(\"data-chat-turn\")),",
  "    tailElsKeys: () => Array.from(tailEls.keys()),",
  "    resolveRunningMark: () => resolveRunningMark(),",
  "    hideTarget: () => (hideObserver === null ? null : (hideObserver.target === document.body ? \"body\" : (hideObserver.target === null ? null : \"scoped\"))),",
  "    startHide: () => startOfficialRowHide(),",
  "    stopHide: () => stopOfficialRowHide(),",
  "    syncHide: () => syncOfficialRowHidden(),",
  "    ownRow: () => ownRowEl(),",
  "    OWN: OWN_ROW_ATTR,",
  "    HIDE: HIDE_OFFICIAL_ATTR,",
  "    hideDisconnect: () => { if (hideObserver !== null) { try { hideObserver.disconnect(); } catch {} } },",
  // —— D4-S2 内部暴露（baseline 无 S2 符号时用 typeof/null 保护） ——
  "    pinRows: () => pinRows.slice(),",
  "    pinFull: () => pinSource(chatRows()),",
  "    pinRowsSetSize: () => (typeof pinRowsSet === 'undefined' || pinRowsSet === null ? null : pinRowsSet.size),",
  "    rowsCacheRef: () => (typeof rowsCache === 'undefined' ? null : rowsCache),",
  "    rowsIndexSize: () => (typeof rowsIndexCache === 'undefined' || rowsIndexCache === null ? null : rowsIndexCache.size),",
  "    turnsInfo: () => (typeof turnsCache === 'undefined' || turnsCache === null ? null : { rowsSame: turnsCache.rows === rowsCache, size: turnsCache.map.size }),",
  "    turnsSnapshot: () => { const c = collectTurns(); const groups = []; for (const [k, v] of c.turns) groups.push([k, v.map((r) => r.getAttribute('data-chat-flow-kind') || '')]); return { lastTurn: c.lastTurn, runningTurn: c.runningTurn, groups: groups, rowsLen: c.rows.length }; },",
  "    pendingDirtyRowsSize: () => pendingDirtyRows.size,",
  "  };",
].join("\n");
const HOOK_MIN = HOOK.replace(/\}\)\(\);\s*$/, "\n" + MINRES_EXTRA + "\n})();");
if (HOOK_MIN === HOOK) throw new Error("装置失败：无法把 minres 暴露注入 HOOK");

/** 按真 MutationObserver 语义投递：记录只在观察域（target 或 subtree 包含）内投递。 */
function fireTargeted(env, records) {
  C.moFire += 1; C.moRecords += records.length;
  for (const mo of env.mos) {
    if (!mo.cb || mo.target === null) continue;
    const o = mo.opts || {};
    const inside = (t) => mo.target === t || (o.subtree === true && typeof mo.target.contains === "function" && mo.target.contains(t));
    const matched = records.filter((r) => {
      if (r.type === "characterData") return !!o.characterData && inside(r.target);
      if (r.type === "childList") return !!o.childList && inside(r.target);
      if (r.type === "attributes") {
        if (!o.attributes) return false;
        if (Array.isArray(o.attributeFilter) && r.attributeName !== undefined && !o.attributeFilter.includes(r.attributeName)) return false;
        return inside(r.target);
      }
      return false;
    });
    if (matched.length) mo.cb(matched);
  }
}

/* --------------------------------------------------- 公共断言辅助（S2） -- */
function flowRows(chat) { return Array.from(chat.flow.querySelectorAll("[data-chat-flow-kind]")); }
function domGroups(rows) {
  const map = new Map();
  for (const row of rows) {
    const t = row.getAttribute("data-chat-turn") || "0";
    let b = map.get(t); if (b === undefined) { b = []; map.set(t, b); }
    b.push(row.getAttribute("data-chat-flow-kind") || "");
  }
  return Array.from(map.entries()).map(([k, v]) => [k, v]);
}
function groupsEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function sameArray(a, b) { return a.length === b.length && a.every((x, i) => x === b[i]); }

/* ------------------------------------------------------------- 聊天夹具 -- */
function makeRow(env, turn, kind) {
  const row = env.make("div");
  row.setAttribute("data-chat-flow-kind", kind);
  row.setAttribute("data-chat-turn", String(turn));
  return row;
}
function addStep(env, flow, turn, text) {
  const row = makeRow(env, turn, "assistant-step");
  const think = env.make("div"); think.setAttribute("data-variant", "think");
  const btn = env.make("button"); btn.setAttribute("data-disclosure-row", ""); btn.setAttribute("aria-expanded", "true");
  const tb = env.make("div"); tb.className = "x_thinkBody y"; tb.addText(text + " think");
  think.appendChild(btn); think.appendChild(tb);
  const md = env.make("div"); md.className = "x_markdown z";
  const p = env.make("p"); p.addText(text + " body");
  md.appendChild(p); row.appendChild(think); row.appendChild(md); flow.appendChild(row);
  return row;
}
/** 主会话夹具：turns 轮，每轮 steps 个过程行 + 正式回答行 + 收尾 tail；最后一轮为运行轮（data-streaming，tail 无 reveal）。 */
function buildChat(env, turns, steps) {
  const scene = makeScene(env, { scrollHeight: 600 + turns * (steps + 2) * 40, clientHeight: 600 });
  const flow = scene.flow;
  let mark = null, runningTail = null;
  for (let t = 1; t <= turns; t += 1) {
    const user = makeRow(env, t, "user"); user.addText("Q" + t); flow.appendChild(user);
    for (let k = 0; k < steps; k += 1) addStep(env, flow, t, "T" + t + "." + k);
    const ans = makeRow(env, t, "assistant-step");
    const md = env.make("div"); md.className = "x_markdown z";
    const p = env.make("p"); p.addText("final " + t);
    md.appendChild(p); ans.appendChild(md); flow.appendChild(ans);
    const tail = env.make("div"); tail.setAttribute("data-turn-tail", String(t));
    if (t < turns) tail.setAttribute("data-actions-reveal", "always");
    flow.appendChild(tail);
    if (t === turns) { mark = ans; runningTail = tail; ans.setAttribute("data-streaming", "true"); }
  }
  return { scene, flow, mark, runningTail, turns };
}
function openEnv(srcPath, turns, steps) {
  const env = load(srcPath, HOOK_MIN, {});
  const chat = buildChat(env, turns, steps);
  env.exports.apply(makeCtx());
  const T = env.win.__sf;
  T.setAllowAnim(false);
  T.scanStructure(); env.pump(2); T.scanStructure(); env.pump(4);
  return { env, T, chat };
}

/* -------------------------------------------------- F1：设置页夹具/指标 -- */
function makeSettingRow(env, cls, title, buttonText, own) {
  const r = env.make("div"); r.className = cls;
  const t = env.make("div"); t.addText(title); r.appendChild(t);
  const host = own ? (() => { const d = env.make("div"); d.className = "dshsf-select"; r.appendChild(d); return d; })() : r;
  const b = env.make("button"); b.setAttribute("aria-haspopup", "menu"); b.addText(buttonText);
  host.appendChild(b);
  return { r, b };
}
function buildSettingsPage(env) {
  const root = env.make("div"); root.setAttribute("data-slot", "settings.general.item");
  env.body.appendChild(root);
  const own = makeSettingRow(env, "dshsf-row", "工作步骤展示", "折叠", true);
  const official = makeSettingRow(env, "_2XZxNq_row", "工作步骤展示", "标准", false);
  const collapse = makeSettingRow(env, "_2XZxNq_row", "工作步骤收起时机", "回答结束后", false);
  const decoy = makeSettingRow(env, "_2XZxNq_row", "主题", "深色", false);
  for (const x of [own, official, collapse, decoy]) root.appendChild(x.r);
  return { root, own, official, collapse, decoy };
}
/** 聊天式 body 子树（模拟聊天流提交；不在设置容器内）。 */
function buildChatLikeSubtree(env) {
  const side = env.make("div"); side.setAttribute("data-sidebar-chat", "");
  const holder = env.make("div"); holder.setAttribute("data-conversation-session", "side-sess");
  const scroller = env.make("div"); scroller.setAttribute("data-conversation-scroll", ""); scroller._overflowY = "auto";
  scroller.scrollHeight = 2000; scroller.clientHeight = 600;
  const flow = env.make("div"); flow.setAttribute("data-chat-flow", "");
  for (let t = 1; t <= 3; t += 1) {
    const user = makeRow(env, t, "user"); user.addText("side Q" + t); flow.appendChild(user);
    addStep(env, flow, t, "side T" + t);
    const ans = makeRow(env, t, "assistant-step"); const p = env.make("p"); p.addText("side A" + t); ans.appendChild(p); flow.appendChild(ans);
    const tail = env.make("div"); tail.setAttribute("data-turn-tail", String(t)); tail.setAttribute("data-actions-reveal", "always"); flow.appendChild(tail);
  }
  scroller.appendChild(flow); holder.appendChild(scroller); side.appendChild(holder);
  return side;
}
function useEnvForF1(srcPath) {          // 主聊天 + apply（真实入口）；设置页在 apply 后再挂（模拟 DisplayRow 挂载）
  const env = load(srcPath, HOOK_MIN, {});
  makeScene(env, { scrollHeight: 4000, clientHeight: 600 });
  env.exports.apply(makeCtx());
  const T = env.win.__sf;
  T.setAllowAnim(false);
  T.scanStructure(); env.pump(3);
  return { env, T };
}
/** F1a：设置页未打开（apply 后无我方行）⇒ 不得挂 body 观察；聊天式 body 变更 0 次全文档查询。 */
function f1aMetrics(srcPath) {
  const { env, T } = useEnvForF1(srcPath);
  const applyTarget = T.minres.hideTarget();
  C.reset();
  const side = buildChatLikeSubtree(env);
  env.body.appendChild(side);
  fireTargeted(env, [{ type: "childList", target: env.body, addedNodes: [side], removedNodes: [] }]);
  const docQueries = C.qsDoc + C.qsaDoc;
  return { applyTarget, docQueries, own: T.minres.ownRow() === null };
}
const f1aOk = (m) => m.applyTarget !== "body" && m.docQueries === 0 && m.own === true;
/** F1b：设置页打开（我方行挂载）⇒ 观察域收窄；body 变更 0 次全文档查询；容器内 rebuild 重贴；卸载恢复；stop 清净。 */
function f1bMetrics(srcPath) {
  const { env, T } = useEnvForF1(srcPath);
  const page = buildSettingsPage(env);
  T.minres.startHide();                          // 模拟 DisplayRow mount effect
  const mountTarget = T.minres.hideTarget();
  const hiddenAtMount = page.official.r.hasAttribute(T.minres.HIDE) && page.collapse.r.hasAttribute(T.minres.HIDE);
  const ownMarked = page.own.r.hasAttribute(T.minres.OWN);
  const decoyVisible = !page.decoy.r.hasAttribute(T.minres.HIDE) && !page.own.r.hasAttribute(T.minres.HIDE);
  C.reset();
  const side = buildChatLikeSubtree(env);
  env.body.appendChild(side);
  fireTargeted(env, [{ type: "childList", target: env.body, addedNodes: [side] }]);
  const docQueries = C.qsDoc + C.qsaDoc;
  // 设置容器内官方行被 React 重建 ⇒ 仍要重贴
  page.official.r.remove();
  const fresh = makeSettingRow(env, "_2XZxNq_row", "工作步骤展示", "标准", false);
  page.root.appendChild(fresh.r);
  fireTargeted(env, [{ type: "childList", target: page.root, addedNodes: [fresh.r], removedNodes: [page.official.r] }]);
  const rebuiltHidden = fresh.r.hasAttribute(T.minres.HIDE);
  // 我方行卸载 ⇒ 恢复
  page.own.r.remove();
  fireTargeted(env, [{ type: "childList", target: page.root, removedNodes: [page.own.r] }]);
  const restored = !fresh.r.hasAttribute(T.minres.HIDE) && !page.collapse.r.hasAttribute(T.minres.HIDE);
  // 回来 ⇒ 再隐藏（只剩一行可见语义）
  const own2 = makeSettingRow(env, "dshsf-row", "工作步骤展示", "折叠", true);
  page.root.appendChild(own2.r);
  fireTargeted(env, [{ type: "childList", target: page.root, addedNodes: [own2.r] }]);
  const remountedHidden = fresh.r.hasAttribute(T.minres.HIDE) && page.collapse.r.hasAttribute(T.minres.HIDE);
  // 收摊 ⇒ 无残留
  T.minres.stopHide();
  const residue = env.document.querySelectorAll("[" + T.minres.HIDE + "], [" + T.minres.OWN + "]").length;
  const stopTarget = T.minres.hideTarget();
  return { mountTarget, hiddenAtMount, ownMarked, decoyVisible, docQueries, rebuiltHidden, restored, remountedHidden, residue, stopTarget };
}
const f1bOk = (m) => m.mountTarget === "scoped" && m.hiddenAtMount === true && m.ownMarked === true && m.decoyVisible === true
  && m.docQueries === 0 && m.rebuiltHidden === true && m.restored === true && m.remountedHidden === true
  && m.residue === 0 && m.stopTarget === null;

/* --------------------------------------- F4：foreign 会话污染指标 ------- */
function buildForeign(env) {
  const side = env.make("div"); side.setAttribute("data-sidebar-chat", "");
  const holder = env.make("div"); holder.setAttribute("data-conversation-session", "foreign-B");
  const scroller = env.make("div"); scroller.setAttribute("data-conversation-scroll", ""); scroller._overflowY = "auto";
  scroller.scrollHeight = 3000; scroller.clientHeight = 600;
  const flow = env.make("div"); flow.setAttribute("data-chat-flow", "");
  const row = makeRow(env, 1, "assistant-step");
  const mark = env.make("div"); mark.setAttribute("data-state", "running");
  row.appendChild(mark);
  const tail = env.make("div"); tail.setAttribute("data-turn-tail", "99");
  flow.appendChild(row); scroller.appendChild(flow); holder.appendChild(scroller); side.appendChild(holder);
  return { side, holder, flow, row, mark, tail };
}
/** F4：右栏 foreign 会话先加 RUNNING 行、再加 tail；主会话受污染否 + 下一次结构事件是否被迫 FULL。 */
function f4Metrics(srcPath) {
  const { env, T, chat } = openEnv(srcPath, 6, 4);
  const pre = { markInScope: T.minres.markInScope(), lastRunningTurn: T.minres.lastRunningTurn() };
  const foreign = buildForeign(env);
  // 批 1：foreign RUNNING 行（无 tail）
  env.body.appendChild(foreign.side);
  fireTargeted(env, [{ type: "childList", target: env.body, addedNodes: [foreign.side] }]);
  const afterForeign = { markInScope: T.minres.markInScope(), markTurn: T.minres.markTurn() };
  env.pump(2);                                    // 让该批可能排的 TURN 扫描跑掉（基线会被 foreign mark 污染 lastRunningTurn）
  const afterForeignScan = { lastRunningTurn: T.minres.lastRunningTurn(), markInScope: T.minres.markInScope(), markTurn: T.minres.markTurn() };
  // 批 2：foreign tail（不得写 tailEls、不得触发 FULL）
  foreign.row.appendChild(foreign.tail);
  fireTargeted(env, [{ type: "childList", target: foreign.row, addedNodes: [foreign.tail] }]);
  const tailKeys = T.minres.tailElsKeys();
  // 主会话结构事件：新 step 行（同运行轮）
  const sc0 = env.win.__sf.scanLog.length;
  const newRow = addStep(env, chat.flow, 6, "main step after foreign");
  fireTargeted(env, [{ type: "childList", target: chat.flow, addedNodes: [newRow] }]);
  env.pump(25);
  const scans = env.win.__sf.scanLog.slice(sc0).map((s) => ({ desc: s.descVisited, qsa: s.qsa, matches: s.matches, getAttr: s.getAttr }));
  const final = { lastRunningTurn: T.minres.lastRunningTurn(), markInScope: T.minres.markInScope() };
  return { pre, afterForeign, afterForeignScan, tailKeys, foreignTailTurn: "99", scans, final };
}
const F4_DESC_MAX = 500;       // 主会话一次 TURN 扫描的上界（基线被迫 FULL：实测 desc 1059；S1 TURN：63）
const F4_QSA_MAX = 25;
const f4Ok = (m) => m.pre.markInScope === true && m.pre.lastRunningTurn === "6"
  && m.afterForeign.markInScope === true && m.afterForeign.markTurn === "6"
  && m.afterForeignScan.lastRunningTurn === "6" && m.afterForeignScan.markInScope === true
  && m.tailKeys.indexOf(m.foreignTailTurn) < 0
  && m.scans.length === 1 && m.scans[0].desc <= F4_DESC_MAX && m.scans[0].qsa <= F4_QSA_MAX
  && m.final.lastRunningTurn === "6";

/* ------------------------------------------- gap：步骤交接空档指标 ------ */
const GAP_DESC_MAX = 500;      // 空档期单次 TURN 扫描 descVisited 上界（基线全 scope query ⇒ 上千）
function gapMetrics(srcPath) {
  const { env, T, chat } = openEnv(srcPath, 40, 4);
  const pre = { runningSticky: T.runningState().runningSticky, lastRunningTurn: T.minres.lastRunningTurn(), closed: T.turnClosed(40) };
  const sc0 = env.win.__sf.scanLog.length;
  // 空档：撤 data-streaming（标记消失）→ 新 step childList（同运行轮）
  chat.mark.removeAttribute("data-streaming");
  fireTargeted(env, [{ type: "attributes", target: chat.mark, attributeName: "data-streaming" }]);
  const newRow = addStep(env, chat.flow, 40, "gap step");
  fireTargeted(env, [{ type: "childList", target: chat.flow, addedNodes: [newRow] }]);
  env.pump(8);
  const gapScans = env.win.__sf.scanLog.slice(sc0).map((s) => ({ desc: s.descVisited, qsa: s.qsa, matches: s.matches, getAttr: s.getAttr }));
  const gapState = {
    runningSticky: T.runningState().runningSticky, wasRunning: T.runningState().wasRunning,
    lastRunningTurn: T.minres.lastRunningTurn(),
    settleArm: T.settleState().settleArm, settleTurn: T.settleState().settleTurn,
    closed: T.turnClosed(40),
    folded: chat.flow.querySelectorAll('[data-chat-turn="40"][data-dshsf-folded]').length,
    markInScope: T.minres.markInScope(),
  };
  // 标记回来：新行带 data-streaming
  newRow.setAttribute("data-streaming", "true");
  fireTargeted(env, [{ type: "attributes", target: newRow, attributeName: "data-streaming" }]);
  env.pump(6);
  const back = {
    runningSticky: T.runningState().runningSticky, closed: T.turnClosed(40),
    folded: chat.flow.querySelectorAll('[data-chat-turn="40"][data-dshsf-folded]').length,
    lastRunningTurn: T.minres.lastRunningTurn(),
  };
  return { pre, gapScans, gapState, back };
}
const gapOk = (m) => m.pre.runningSticky === true && m.pre.closed === false
  && m.gapState.runningSticky === true && m.gapState.wasRunning === true
  && m.gapState.lastRunningTurn === "40"
  && m.gapState.settleArm === false
  && m.gapState.closed === false && m.gapState.folded === 0 && m.gapState.markInScope === false
  && m.gapScans.length === 1 && m.gapScans[0].desc <= GAP_DESC_MAX
  && m.back.runningSticky === true && m.back.closed === false && m.back.folded === 0 && m.back.lastRunningTurn === "40";

/* ------------------------------------- S2-pin：pinRows 增量 === 全量 ----- */
const S2PIN_GETATTR_MAX = 400;  // 一次 TURN 扫描的 getAttr 上界（实测：基线全量 pinSource 1088/1018，S2 增量 202/125）
function s2pinMetrics(srcPath) {
  const { env, T, chat } = openEnv(srcPath, 40, 4);
  T.setSettings({ keepUserQuestions: true });                     // 提问行/回答行都进 pin 候选
  T.scanStructure(); env.pump(2);                                 // 显式 FULL：pinRows/pinRowsSet 就绪（避免首个 TURN 事件被迫 FULL）
  const pre = { pinSize: T.minres.pinRows().length, fullSize: T.minres.pinFull().length, pinSet: T.minres.pinRowsSetSize() };
  const eqPre = sameArray(T.minres.pinRows(), T.minres.pinFull());
  // 事件 1：新 step 行（非 pin）+ 新 user 行（pin）同批 ⇒ TURN 增量维护
  C.reset();
  const log0 = env.win.__sf.scanLog.length;
  const stepRow = addStep(env, chat.flow, 40, "pin step");
  const userRow = makeRow(env, 40, "user"); userRow.addText("pin new question");
  chat.flow.appendChild(userRow);
  fireTargeted(env, [{ type: "childList", target: chat.flow, addedNodes: [stepRow, userRow] }]);
  env.pump(8);
  const scans1 = env.win.__sf.scanLog.slice(log0).map((s) => ({ desc: s.descVisited, getAttr: s.getAttr, qsa: s.qsa }));
  const getAttr1 = C.getAttr;
  const eq1 = sameArray(T.minres.pinRows(), T.minres.pinFull());
  const hasUser = T.minres.pinRows().indexOf(userRow) >= 0;
  const scanGA1 = scans1.length === 1 ? scans1[0].getAttr : -1;   // 单次 TURN 扫描的 getAttr（pin 增量成本口径）
  // 事件 2：行内后到 Q 卡（question-reply 行，后到 pin 候选）
  C.reset();
  const log1 = env.win.__sf.scanLog.length;
  const qr = makeRow(env, 40, "question-reply"); qr.addText("答: late answer");
  chat.flow.appendChild(qr);
  fireTargeted(env, [{ type: "childList", target: chat.flow, addedNodes: [qr] }]);
  env.pump(8);
  const scans2 = env.win.__sf.scanLog.slice(log1).map((s) => ({ desc: s.descVisited, getAttr: s.getAttr, qsa: s.qsa }));
  const getAttr2 = C.getAttr;
  const eq2 = sameArray(T.minres.pinRows(), T.minres.pinFull());
  const hasQr = T.minres.pinRows().indexOf(qr) >= 0;
  const scanGA2 = scans2.length >= 1 ? scans2[0].getAttr : -1;   // 首扫=TURN（问句行会再排一次 FULL 后扫，不计入 pin 成本口径）
  // 事件 3：中间插入 user 行（不在末行之后）⇒ rowsCache 回退 null ⇒ FULL 全量重建后仍相等
  const ref = flowRows(chat).find((r) => r.getAttribute("data-chat-turn") === "4");
  const mid = makeRow(env, 3, "user"); mid.addText("pin mid question");
  chat.flow.insertBefore(mid, ref);
  const log2 = env.win.__sf.scanLog.length;
  fireTargeted(env, [{ type: "childList", target: chat.flow, addedNodes: [mid] }]);
  env.pump(25);
  const scans3 = env.win.__sf.scanLog.slice(log2).map((s) => ({ desc: s.descVisited, getAttr: s.getAttr, qsa: s.qsa }));
  const eq3 = sameArray(T.minres.pinRows(), T.minres.pinFull());
  const hasMid = T.minres.pinRows().indexOf(mid) >= 0;
  return { pre, eqPre, eq1, eq2, eq3, hasUser, hasQr, hasMid, getAttr1, getAttr2, scanGA1, scanGA2, scans1, scans2, scans3 };
}
const s2pinOk = (m) => m.eqPre && m.eq1 && m.eq2 && m.eq3 && m.hasUser && m.hasQr && m.hasMid
  && m.pre.pinSet === m.pre.pinSize
  && m.scanGA1 >= 0 && m.scanGA1 <= S2PIN_GETATTR_MAX
  && m.scanGA2 >= 0 && m.scanGA2 <= S2PIN_GETATTR_MAX;

/* --------------------------------- S2-turns：turnsCache 同身份/回退 ------- */
function s2turnsMetrics(srcPath) {
  const { env, T, chat } = openEnv(srcPath, 6, 4);
  const integrity = () => ({ cacheAlive: T.minres.rowsCacheRef() !== null, info: T.minres.turnsInfo(), snap: T.minres.turnsSnapshot() });
  const check = (st) => groupsEqual(st.snap.groups, domGroups(flowRows(chat)));
  const pre = integrity();
  const preTurns = pre.info !== null && pre.info.rowsSame === true
    && pre.info.size === new Set(flowRows(chat).map((r) => r.getAttribute("data-chat-turn"))).size;
  const preOk = check(pre) && preTurns;
  // 事件 1：运行轮尾部追加 step 行 ⇒ TURN 增量；turns 组必须同步扩且保持身份
  const s1 = addStep(env, chat.flow, 6, "turns tail");
  fireTargeted(env, [{ type: "childList", target: chat.flow, addedNodes: [s1] }]);
  env.pump(3);
  const a1 = integrity(); const appendOk = check(a1) && a1.info !== null && a1.info.rowsSame === true && a1.snap.rowsLen === flowRows(chat).length;
  // 事件 2：中间插入（turn 3）⇒ 必须回退 rowsCache=null，FULL 重建后分组与全量一致
  const ref = flowRows(chat).find((r) => r.getAttribute("data-chat-turn") === "4");
  const mid = addStep(env, chat.flow, 3, "turns mid");
  chat.flow.insertBefore(mid, ref);
  fireTargeted(env, [{ type: "childList", target: chat.flow, addedNodes: [mid] }]);
  const midFallback = T.minres.rowsCacheRef() === null;
  env.pump(12);
  const a2 = integrity(); const midOk = check(a2) && a2.info !== null && a2.info.rowsSame === true && a2.snap.rowsLen === flowRows(chat).length;
  // 事件 3：移除中间行 ⇒ FULL；重建后分组一致
  const victim = flowRows(chat).find((r) => r.getAttribute("data-chat-turn") === "2");
  chat.flow.removeChild(victim);
  fireTargeted(env, [{ type: "childList", target: chat.flow, removedNodes: [victim] }]);
  env.pump(12);
  const a3 = integrity(); const removeOk = check(a3) && a3.info !== null && a3.info.rowsSame === true && a3.snap.rowsLen === flowRows(chat).length;
  // 事件 4：行替换（移除 + 追加同批）⇒ FULL；重建后分组一致（含新行）
  const victim2 = flowRows(chat).find((r) => r.getAttribute("data-chat-turn") === "5");
  chat.flow.removeChild(victim2);
  const freshRow = addStep(env, chat.flow, 5, "turns replaced");
  fireTargeted(env, [{ type: "childList", target: chat.flow, removedNodes: [victim2], addedNodes: [freshRow] }]);
  env.pump(12);
  const a4 = integrity();
  const replaceOk = check(a4) && a4.info !== null && a4.info.rowsSame === true && flowRows(chat).indexOf(freshRow) >= 0;
  // 事件 5：会话切换（holder 属性就地更新）⇒ 索引作废 + FULL 重建；lastTurn/runningTurn 语义正确
  chat.scene.holder.setAttribute("data-conversation-session", "sess-2");
  fireTargeted(env, [{ type: "attributes", target: chat.scene.holder, attributeName: "data-conversation-session" }]);
  env.pump(12);
  const snap5 = T.minres.turnsSnapshot();
  const rowsNow = flowRows(chat);
  const expectedLast = rowsNow[rowsNow.length - 1].getAttribute("data-chat-turn");
  const sessionOk = groupsEqual(snap5.groups, domGroups(rowsNow)) && snap5.rowsLen === rowsNow.length && snap5.lastTurn === expectedLast;
  return { preInfo: pre.info, preOk, appendOk, midFallback, midOk, removeOk, replaceOk, sessionOk, lastTurn: snap5.lastTurn, expectedLast, runningTurn: snap5.runningTurn };
}
const s2turnsOk = (m) => m.preOk && m.appendOk && m.midFallback && m.midOk && m.removeOk && m.replaceOk && m.sessionOk
  && m.lastTurn === m.expectedLast && m.runningTurn === "6";

/* ------------------------------ S2-owner（F5）：行内新增 owner 当次 wire -- */
function s2ownerMetrics(srcPath) {
  const { env, T, chat } = openEnv(srcPath, 6, 4);
  const owner = flowRows(chat).filter((r) => r.getAttribute("data-chat-turn") === "6")[0];
  const wrap = env.make("div"); wrap.setAttribute("data-variant", "think");
  const btn = env.make("button"); btn.setAttribute("data-disclosure-row", "");
  const body = env.make("div"); body.className = "x_thinkBody y"; body.addText("late think body");
  wrap.appendChild(btn); wrap.appendChild(body);
  owner.appendChild(wrap);
  fireTargeted(env, [{ type: "childList", target: owner, addedNodes: [wrap] }]);
  const pendingAfterFire = T.minres.pendingDirtyRowsSize();
  const sc0 = env.win.__sf.scanLog.length;
  env.pump(3);
  const wired = body.dataset.dshsfWindow === "reasoning" || T.liveWindows().indexOf(body) >= 0;
  const scans = env.win.__sf.scanLog.slice(sc0).map((s) => ({ desc: s.descVisited, getAttr: s.getAttr }));
  return { pendingAfterFire, wired, scans, pendingAfterScan: T.minres.pendingDirtyRowsSize(), ownerInFlow: chat.flow.contains(owner) };
}
const s2ownerOk = (m) => m.pendingAfterFire >= 1 && m.wired === true && m.scans.length === 1 && m.pendingAfterScan === 0 && m.ownerInFlow === true;

/* --------------------------------------------------- 负向对照（patch 源码） -- */
function writePatched(tag, text) {
  const p = TMP + "/probe-minres-" + tag + "-" + SHA8 + "-" + process.pid + ".js";
  writeFileSync(p, text);
  return p;
}
/** F1 负向：observe 目标改回 document.body + start 里强行 body 观察（复现基线未门控语义）。 */
function negF1() {
  const observeRe = /(hideObserver\.observe\()([^,]+)(,)/;
  if (!observeRe.test(SOURCE)) throw new Error("F1 负向对照找不到锚点：hideObserver.observe(<target>, …)");
  let out = SOURCE.replace(observeRe, (_m, a, _target, c) => a + "document.body" + c);
  const startRe = /(function startOfficialRowHide\(\)\s*\{)/;
  if (!startRe.test(out)) throw new Error("F1 负向对照找不到锚点：function startOfficialRowHide() {");
  out = out.replace(startRe, (_m, head) => head + "\n  if (hideObserver === null) { hideObserver = new MutationObserver(function () { syncOfficialRowHidden(); }); hideObserver.observe(document.body, { childList: true, subtree: true }); }");
  if (out === SOURCE) throw new Error("F1 负向对照 patch 未改变源码");
  return writePatched("neg-f1", out);
}
/** F4 负向：observer 回调开头模拟「未按 chatScope 过滤」的缓存写入（基线 F4 bug 语义）。 */
function negF4() {
  const re = /(observer = new MutationObserver\(\(records\) => \{)/;
  if (!re.test(SOURCE)) throw new Error("F4 负向对照找不到锚点：observer = new MutationObserver((records) => {");
  const inject = " { const __cs = chatScope(); for (const __m of document.querySelectorAll(RUNNING)) { if (!__cs.contains(__m)) { lastRunningMark = __m; break; } } for (const __t of document.querySelectorAll(\"[data-turn-tail]\")) { if (!__cs.contains(__t)) { tailEls.set(__t.getAttribute(\"data-turn-tail\"), __t); break; } } }";
  const out = SOURCE.replace(re, (_m, head) => head + inject);
  if (out === SOURCE) throw new Error("F4 负向对照 patch 未改变源码");
  return writePatched("neg-f4", out);
}
/** gap 负向：resolveRunningMark 顶部注回「全 scope querySelector(RUNNING)」兜底（基线空档成本语义）。 */
function negGap() {
  const re = /(function resolveRunningMark\(\)\s*\{)/;
  if (!re.test(SOURCE)) throw new Error("gap 负向对照找不到锚点：function resolveRunningMark() {");
  const out = SOURCE.replace(re, (_m, head) => head + " { return chatScope().querySelector(RUNNING); }");
  if (out === SOURCE) throw new Error("gap 负向对照 patch 未改变源码");
  return writePatched("neg-gap", out);
}
/** S2-pin 负向：syncPinRows 直接 return（只保留旧 pinRows，不重评新行/删除）⇒ 增量 !== 全量。 */
function negS2Pin() {
  const re = /function syncPinRows\([^)]*\)\s*\{/;
  if (!re.test(SOURCE)) throw new Error("S2-pin 负向对照找不到锚点：function syncPinRows(...) {");
  return writePatched("neg-s2pin", SOURCE.replace(re, "function syncPinRows(rows, dirtyRows) { return;"));
}
/** S2-turns 负向：turns 维护的 bucket.push(row) 全部拆掉（rowsCache 有行、turns 组缺行 = 缓存不失效漂移）。 */
function negS2Turns() {
  if (SOURCE.split("bucket.push(row);").length - 1 < 1) throw new Error("S2-turns 负向对照找不到锚点：bucket.push(row);");
  return writePatched("neg-s2turns", SOURCE.split("bucket.push(row);").join("/* probe: turns 增量漂移 */"));
}
/** S2-owner 负向：不把 owner 行记入脏域（= F5 前：clean=[] 批当 TURN 但行内新增不 wire）。 */
function negS2Owner() {
  const re = /for \(const el of cleanOwners\) pendingDirtyRows\.add\(el\);/;
  if (!re.test(SOURCE)) throw new Error("S2-owner 负向对照找不到锚点：for (const el of cleanOwners) pendingDirtyRows.add(el);");
  return writePatched("neg-s2owner", SOURCE.replace(re, "/* probe: owner 不入脏域 */"));
}

/* --------------------------------------------------------------- 执行 -- */
let fails = 0;
function step(name, fn) {
  try { fn(); console.log("  PASS  " + name); }
  catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); }
}
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function print(label, obj) { console.log("    " + label + ": " + JSON.stringify(obj)); }

function runCase(name) {
  console.log("\n[" + name.toUpperCase() + "]");
  if (name === "f1") {
    let m = null;
    step("F1a 设置页未打开：apply 不挂 body 观察 + 聊天式 body 变更 0 次全文档查询", () => {
      m = f1aMetrics(SRC); print("目标", m);
      ok(f1aOk(m), "判据未过（基线预期红：hideTarget=" + JSON.stringify(m.applyTarget) + " docQueries=" + m.docQueries + "）");
    });
    step("F1a 负向对照：observe 目标 patch 回 body ⇒ 同一判据必须红", () => {
      const p = negF1();
      const neg = f1aMetrics(p); print("变体", neg);
      ok(!f1aOk(neg), "负向对照未转红 ⇒ 判据无区分力");
    });
    let mb = null;
    step("F1b 设置页打开：观察域收窄/body 变更 0 次查询/rebuild 重贴/卸载恢复/收摊清净", () => {
      mb = f1bMetrics(SRC); print("目标", mb);
      ok(f1bOk(mb), "判据未过（基线预期红）");
    });
    step("F1b 负向对照：observe 目标 patch 回 body ⇒ 同一判据必须红", () => {
      const p = negF1();
      const neg = f1bMetrics(p); print("变体", neg);
      ok(!f1bOk(neg), "负向对照未转红 ⇒ 判据无区分力");
    });
    return;
  }
  if (name === "f4") {
    let m = null;
    step("F4 正例：foreign RUNNING/tail 不污染 lastRunningMark/tailEls，主会话下一结构事件仍 TURN", () => {
      m = f4Metrics(SRC); print("目标", m);
      ok(f4Ok(m), "判据未过（基线预期红）");
    });
    step("F4 负向对照：回调里注入未过滤缓存写入 ⇒ 同一判据必须红", () => {
      const p = negF4();
      const neg = f4Metrics(p); print("变体", neg);
      ok(!f4Ok(neg), "负向对照未转红 ⇒ 判据无区分力");
    });
    return;
  }
  if (name === "gap") {
    let m = null;
    step("gap 正例：步骤交接空档 runningSticky/openLastTurn 保持 + 无全 scope query", () => {
      m = gapMetrics(SRC); print("目标", { pre: m.pre, gapScans: m.gapScans, gapState: m.gapState, back: m.back });
      ok(gapOk(m), "判据未过（基线预期红：空档全 scope querySelector ⇒ desc 高）");
    });
    step("gap 负向对照：resolve 顶部注回全 scope querySelector ⇒ 计数判据必须红", () => {
      const p = negGap();
      const neg = gapMetrics(p); print("变体", { gapScans: neg.gapScans, gapState: neg.gapState });
      ok(!gapOk(neg), "负向对照未转红 ⇒ 判据无区分力");
    });
    return;
  }
  if (name === "s2pin") {
    let m = null;
    step("S2-pin 正例：pinRows 增量 === FULL 全量（新 step/user 行 + 后到 Q 卡 + 中间插入回退后），单事件 getAttr ≤ " + S2PIN_GETATTR_MAX, () => {
      m = s2pinMetrics(SRC); print("目标", m);
      ok(s2pinOk(m), "判据未过（基线预期红：pin 全量重算 getAttr≈行数）");
    });
    step("S2-pin 负向对照：syncPinRows 不维护（只留旧 pinRows）⇒ 同一判据必须红", () => {
      const neg = s2pinMetrics(negS2Pin()); print("变体", neg);
      ok(!s2pinOk(neg), "负向对照未转红 ⇒ 判据无区分力");
    });
    return;
  }
  if (name === "s2turns") {
    let m = null;
    step("S2-turns 正例：turnsCache/rowsCache 同身份；尾部增量/中间插入回退/移除/替换/会话切换后分组与全量一致", () => {
      m = s2turnsMetrics(SRC); print("目标", m);
      ok(s2turnsOk(m), "判据未过（基线预期红：无 turnsCache）");
    });
    step("S2-turns 负向对照：turns 组不维护新行（缓存不失效漂移）⇒ 同一判据必须红", () => {
      const neg = s2turnsMetrics(negS2Turns()); print("变体", neg);
      ok(!s2turnsOk(neg), "负向对照未转红 ⇒ 判据无区分力");
    });
    return;
  }
  if (name === "s2owner") {
    let m = null;
    step("S2-owner 正例：零新增行 childList ⇒ owner 行进脏域、当次 TURN 即 wire（think 正文打窗口标）", () => {
      m = s2ownerMetrics(SRC); print("目标", m);
      ok(s2ownerOk(m), "判据未过（基线预期红：clean=[] 批当 TURN 但不记 owner）");
    });
    step("S2-owner 负向对照：owner 不入 dirtyRows ⇒ 同一判据必须红", () => {
      const neg = s2ownerMetrics(negS2Owner()); print("变体", neg);
      ok(!s2ownerOk(neg), "负向对照未转红 ⇒ 判据无区分力");
    });
    return;
  }
  throw new Error("未知 case " + name);
}

const ORDER = ["f1", "f4", "gap", "s2pin", "s2turns", "s2owner"];
const selected = caseSel === "all" ? ORDER : caseSel.split(",").map((s) => s.trim());
for (const name of selected) if (!ORDER.includes(name)) { console.error("未知 case " + name + "（可选 f1/f4/gap/s2pin/s2turns/s2owner/all）"); process.exit(2); }
for (const name of selected) runCase(name);
console.log("\nprobe-demand-minres: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
