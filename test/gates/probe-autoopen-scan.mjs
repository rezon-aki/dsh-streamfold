/**
 * probe-autoopen-scan.mjs — 思考/工具自动展开「登记/点击分离」门（ce5d910a）。
 *
 * 判据：
 *  ① 新思考窗出现：扫描期合成 click=0、rAF 后=1；工具同理。
 *  ② 点击成本不计入扫描：同步返回时 click=0、只在 rAF 帧内发生且不重复（C8：原读 cost.phases.openThink 的内部计时已删）；
 *     且有静态断言：scan 决策路径只 queueAutoOpen、不直接 openThink/openTool。
 *  ③ 展开成功那一帧（rAF 内）该窗正文已带小窗标记（data-dshsf-window="reasoning"），无未打标中间帧。
 *  ④ 节流/重试：260ms 内不重复点；autoThinks 登记；被取代窗口按宽限期起收起（用户接管则不折）。
 *  ⑤ 回归：enqueue 置 busyWork，但 scan 开始会复位、且窗开后 enqueue 守卫为假（不永动）。
 * 负向对照：五条自含运行时回退 + 旧版 live-r25-backup.js（489071d7，扫描内同步展开）。
 *
 * 用法：node test/gates/probe-autoopen-scan.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-autoopen-scan.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const PRE = [
  "globalThis.MouseEvent = globalThis.MouseEvent || class { constructor(t, o) { this.type = t; Object.assign(this, o || {}); } };",
  "globalThis.PointerEvent = globalThis.PointerEvent || globalThis.MouseEvent;",
].join("\n");
const EXTRA = [
  "  queueAutoOpen: (typeof queueAutoOpen === 'function' ? queueAutoOpen : () => {}),",
  "  autoThinksHas: (r) => (typeof autoThinks !== 'undefined' ? autoThinks.has(r) : false),",
  "  autoThinksAdd: (r) => { if (typeof autoThinks !== 'undefined') autoThinks.add(r); },",
  "  scheduleSupersedeClose: (typeof scheduleSupersedeClose === 'function' ? scheduleSupersedeClose : () => {}),",
  "  setCloseBudget: (n) => { if (typeof closeBudget !== 'undefined') closeBudget = n; },",
  "  openThink: (typeof openThink === 'function' ? openThink : () => false),",
  "  thinkOpenNow: (r) => thinkOpen(r),",
  "  busyWorkNow: () => (typeof busyWork !== 'undefined' ? busyWork : null),",
  "  setBusyWork: (v) => { if (typeof busyWork !== 'undefined') busyWork = v; },",
  "  toolOpen: (root) => toolOpen(root),",
  "};",
].join("\n");
const HOOK2 = PRE + "\n" + HOOK.replace(/\};$/, EXTRA);
const THINK_BODY_SEL = '[class*="_thinkBody"]';
const TOOL_BODY_SEL = '[class*="_bodyScroll"], [class*="_bodyWrap"]';

function addRoot(env, flow, kind, mountOnClick) {
  const root = env.make("div");
  if (kind === "think") root.setAttribute("data-variant", "think"); else root.setAttribute("data-tool", "bash");
  const btn = env.make("button"); btn.setAttribute("aria-expanded", "false"); root.appendChild(btn);
  const row = env.make("div"); row.setAttribute("data-chat-flow-kind", "assistant"); row.setAttribute("data-chat-turn", "1");
  row.appendChild(root); flow.appendChild(row);
  let n = 0;
  btn.addEventListener("click", () => {
    n += 1;
    if (!mountOnClick) return;
    const sel = kind === "think" ? THINK_BODY_SEL : TOOL_BODY_SEL;
    if (root.querySelector(sel) === null) { const b = env.make("div"); const cls = kind === "think" ? "_thinkBody" : "_bodyScroll"; b.setAttribute("class", cls); b.className = cls; root.appendChild(b); }
  });
  return { root, btn, row, clicks: () => n };
}
function scenarioOpen(srcPath, kind, mountOnClick) {
  const env = load(srcPath, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  const t = addRoot(env, flow, kind, mountOnClick);
  if (kind === "tool") T.setState({ autoExpandTools: true });   // DEFAULTS autoExpandTools=false
  T.queueAutoOpen(kind, t.root);
  const during = { clicks: t.clicks() };
  env.pump(1);
  const body = t.root.querySelector(kind === "think" ? THINK_BODY_SEL : TOOL_BODY_SEL);
  const after = { clicks: t.clicks(), tagged: body !== null && body.dataset.dshsfWindow === "reasoning" };
  env.pump(5);                                            // 后续空闲帧不得重复点击（门禁侧自测替代内部计时）
  const afterMore = { clicks: t.clicks() };
  return { during, after, afterMore };
}

/** adapt030 R3：0.3.0 bash 卡 = 根 div[data-sample=bash]（无 role/aria/expandable）+ 内部 [data-disclosure-row][data-expandable][role=button][aria-expanded] 控件 + _bodyWrap 正文。 */
function addBash030(env, flow) {
  const row = env.make("div"); row.setAttribute("data-chat-flow-kind", "assistant"); row.setAttribute("data-chat-turn", "1");
  const root = env.make("div"); root.setAttribute("data-sample", "bash"); root.setAttribute("data-variant", "bash"); root.setAttribute("data-state", "running");
  const inner = env.make("div"); inner.setAttribute("data-disclosure-row", ""); inner.setAttribute("data-expandable", ""); inner.setAttribute("role", "button"); inner.setAttribute("aria-expanded", "false");
  root.appendChild(inner); row.appendChild(root); flow.appendChild(row);
  let n = 0;
  inner.addEventListener("click", () => {
    n += 1;
    const open = inner.getAttribute("aria-expanded") === "true";
    inner.setAttribute("aria-expanded", open ? "false" : "true");
    const old = root.querySelector(TOOL_BODY_SEL);
    if (open) { if (old) old.remove(); }
    else if (old === null) { const b = env.make("div"); b.setAttribute("class", "CY-8Ka_bodyWrap"); b.className = "CY-8Ka_bodyWrap"; root.appendChild(b); }
  });
  return { root, inner, row, clicks: () => n };
}
/** 0.2.x bash 旧结构回归：根自身带 role=button/aria-expanded/data-expandable，点击根切换。 */
function addBashOldRoot(env, flow) {
  const row = env.make("div"); row.setAttribute("data-chat-flow-kind", "assistant"); row.setAttribute("data-chat-turn", "1");
  const root = env.make("div"); root.setAttribute("data-sample", "bash"); root.setAttribute("role", "button"); root.setAttribute("aria-expanded", "false"); root.setAttribute("data-expandable", "");
  row.appendChild(root); flow.appendChild(row);
  let n = 0;
  root.addEventListener("click", () => {
    n += 1;
    const open = root.getAttribute("aria-expanded") === "true";
    root.setAttribute("aria-expanded", open ? "false" : "true");
    const old = root.querySelector(TOOL_BODY_SEL);
    if (open) { if (old) old.remove(); }
    else if (old === null) { const b = env.make("div"); b.setAttribute("class", "x_bodyScroll"); b.className = "x_bodyScroll"; root.appendChild(b); }
  });
  return { root, row, clicks: () => n };
}
function scenarioBash(srcPath, builder) {
  const env = load(srcPath, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  const t = builder(env, flow);
  T.setState({ autoExpandTools: true });
  T.queueAutoOpen("tool", t.root);
  const during = { clicks: t.clicks() };
  env.pump(1);
  const after = { clicks: t.clicks(), open: T.toolOpen(t.root), body: t.root.querySelector(TOOL_BODY_SEL) !== null, aria: (t.inner || t.root).getAttribute("aria-expanded") };
  (t.inner || t.root).click(); env.pump(1);
  const closed = { clicks: t.clicks(), open: T.toolOpen(t.root), body: t.root.querySelector(TOOL_BODY_SEL) !== null, aria: (t.inner || t.root).getAttribute("aria-expanded") };
  return { during, after, closed };
}
function scenarioThrottle(srcPath) {
  const env = load(srcPath, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  const t = addRoot(env, flow, "think", false);          // 不挂载正文 ⇒ 隔离 260ms 节流守卫（否则第二枪被 thinkOpen 先挡）
  T.queueAutoOpen("think", t.root); env.pump(1);
  const first = t.clicks();
  T.queueAutoOpen("think", t.root); env.pump(1);
  return { first, second: t.clicks(), autoThink: T.autoThinksHas(t.root) };
}
function scenarioSupersede(srcPath) {
  const env = load(srcPath, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  const t = addRoot(env, flow, "think", false);
  const body = env.make("div"); body.setAttribute("class", "_thinkBody"); t.root.appendChild(body);
  const newer = env.make("div"); newer.setAttribute("data-variant", "think"); t.row.appendChild(newer);   // 同轮更晚的窗 ⇒ root 不再是「最新」
  t.root.dataset.dshsfAuto = "1"; T.autoThinksAdd(t.root); T.setCloseBudget(5);
  T.scheduleSupersedeClose(t.root, 0);
  const armed = String(t.root.dataset.dshsfCloseTimer || "") !== "";
  env.pump(3);
  const closePath = Number(t.root.dataset.dshsfCloseAt || "0") > 0 || body.hasAttribute("data-dshsf-closing");
  const t2 = addRoot(env, flow, "think", false);
  const body2 = env.make("div"); body2.setAttribute("class", "_thinkBody"); t2.root.appendChild(body2);
  t2.root.dataset.dshsfAuto = "1"; t2.root.dataset.dshsfKeepOpen = "1"; T.autoThinksAdd(t2.root);
  T.scheduleSupersedeClose(t2.root, 0); env.pump(3);
  const keepOpenRespected = Number(t2.root.dataset.dshsfCloseAt || "0") === 0 && !body2.hasAttribute("data-dshsf-closing");
  return { armed, closePath, keepOpenRespected };
}
function staticScanUsesQueue(src) {
  const i = src.indexOf("if (newestThink !== null");
  const j = src.indexOf("for (const root of autoThinks)");
  if (i < 0 || j < 0 || j <= i) return { ok: false, why: "scan 自动展开块定位失败" };
  const b = src.slice(i, j);
  const hasQueue = /queueAutoOpen\("think",\s*newestThink\)/.test(b) && /queueAutoOpen\("tool",\s*newestTool\)/.test(b);
  const direct = /openThink\(newestThink\)/.test(b) || /openTool\(newestTool\)/.test(b);
  return { ok: hasQueue && !direct, why: hasQueue ? (direct ? "scan 里直接调 openThink/openTool" : "") : "scan 未用 queueAutoOpen 登记" };
}
const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-autoopen-scan target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } }

const th = scenarioOpen(SRC, "think", true); console.log("    ①think " + JSON.stringify(th));
const tl = scenarioOpen(SRC, "tool", true); console.log("    ①tool  " + JSON.stringify(tl));
check("① 思考：扫描期 click=0、rAF 后=1；工具同理", () => {
  eq(th.during.clicks, 0, "思考扫描期不应点击"); eq(th.after.clicks, 1, "思考 rAF 后应点一次");
  eq(tl.during.clicks, 0, "工具扫描期不应点击"); eq(tl.after.clicks, 1, "工具 rAF 后应点一次");
});
const src = readFileSync(SRC, "utf8");
const st = staticScanUsesQueue(src);
check("② 点击成本不计入扫描（同步返回零点击、后续帧不重复）+ scan 决策只登记不直点", () => {
  // 原读 cost.phases.openThink 增量（C8 已删）。可见等价：queueAutoOpen 同步返回时不得发生任何点击
  //   （点击若在扫描/登记路径里执行，during.clicks 必 > 0），且后续空闲帧不得重复补点。
  eq(th.during.clicks, 0, "思考：登记路径不得同步点击");
  eq(tl.during.clicks, 0, "工具：登记路径不得同步点击");
  eq(th.afterMore.clicks, 1, "思考：后续帧不得重复点击");
  eq(tl.afterMore.clicks, 1, "工具：后续帧不得重复点击");
  ok(st.ok, "静态：" + st.why);
});
check("③ 展开那一帧正文已带小窗标记（无未打标中间帧）", () => { ok(th.after.tagged, "rAF 内正文未带 data-dshsf-window=reasoning"); });
const thr = scenarioThrottle(SRC); console.log("    ④throttle " + JSON.stringify(thr));
const sup = scenarioSupersede(SRC); console.log("    ④supersede " + JSON.stringify(sup));
check("④ 260ms 节流 / autoThinks 登记 / 被取代窗口按宽限期收起（用户接管不折）", () => {
  eq(thr.first, 1, "首枪应点"); eq(thr.second, 1, "260ms 内不得重复点");
  ok(thr.autoThink, "成功后应登记进 autoThinks");
  ok(sup.armed, "被取代应起收起定时器"); ok(sup.closePath, "到点应走收起路径");
  ok(sup.keepOpenRespected, "用户接管的窗口不得被折");
});
check("⑤ 回归：scan 复位 busyWork、窗开后 enqueue 守卫为假（不永动）", () => {
  ok(/^\s{2}busyWork = false;$/m.test(src), "scan 开始处应有独立一行的 busyWork 复位");
  ok(/!thinkOpen\(newestThink\)/.test(src), "scan 应有「未打开才 enqueue」守卫");
  const env = load(SRC, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  const t = addRoot(env, flow, "think", true);
  T.setBusyWork(true);
  T.queueAutoOpen("think", t.root); env.pump(1);
  ok(T.thinkOpenNow(t.root), "打开后 thinkOpen 应为真 ⇒ 下轮 scan 不再 enqueue");
});


/* ---------- adapt030 R3：0.3.0 bash DisclosureRow 结构 ---------- */
const bash030 = scenarioBash(SRC, addBash030); console.log("    R3 bash030 " + JSON.stringify(bash030));
const bashOld = scenarioBash(SRC, addBashOldRoot); console.log("    R3 bashOld  " + JSON.stringify(bashOld));
check("R3 0.3.0 bash 卡：autoExpandTools 点到内部 [data-disclosure-row]，toolOpen 识别，再点收起", () => {
  eq(bash030.during.clicks, 0, "扫描期不应点击");
  eq(bash030.after.clicks, 1, "rAF 后应点内部展开控件 1 次");
  eq(bash030.after.open, true, "展开后 toolOpen 应识别到正文");
  ok(bash030.after.body, "展开后应挂 _bodyWrap 正文");
  eq(bash030.after.aria, "true", "内部控件 aria-expanded 应为 true");
  eq(bash030.closed.clicks, 2, "再点控件应触发收起");
  eq(bash030.closed.open, false, "收起后 toolOpen 应为 false");
  eq(bash030.closed.body, false, "收起后正文应卸载");
  eq(bash030.closed.aria, "false", "内部控件 aria-expanded 应为 false");
});
check("R3 0.2.x bash 旧结构（根带 role/aria）：回归仍可用", () => {
  eq(bashOld.after.clicks, 1, "旧结构应点击根 1 次");
  eq(bashOld.after.open, true, "旧结构展开后 toolOpen 应为 true");
  eq(bashOld.closed.open, false, "旧结构再点应收起");
});
check("R3 负向对照：disclosureTarget 退化为仅认根自身属性 ⇒ 0.3.0 夹具展开失败（红），旧结构仍过", () => {
  const re = /const disclosureTarget = \(root\) => root\.matches\("[^"]+"\) \? root\n\s*: root\.querySelector\(TOGGLE \+ ", \[aria-expanded\]"\);.*\n/;
  ok(re.test(src), "找不到 disclosureTarget 锚点（结构变了，判据需复查）");
  const bad = src.replace(re, "const disclosureTarget = (root) => root.matches(\"[role='button'][aria-expanded], [data-expandable]\") ? root : null;\n");
  ok(bad !== src, "负向 patch 未生效");
  const p = TMP + "/neg-rootonly-" + sha8 + ".js"; writeFileSync(p, bad);
  const n030 = scenarioBash(p, addBash030);
  const nOld = scenarioBash(p, addBashOldRoot);
  console.log("    NEG rootonly 0.3.0=" + JSON.stringify(n030) + " old=" + JSON.stringify(nOld));
  eq(n030.after.clicks, 0, "根-only 坏变体不应能展开 0.3.0 bash 卡（应点不到内部控件）");
  eq(nOld.after.open, true, "旧结构在根-only 坏变体下仍应展开（证明两种形状被区分）");
});
check("负向对照①：queueAutoOpen 同步执行 ⇒ 扫描期就点击", () => {
  const patched = src.replace('  if (clickQueueRaf === 0 && typeof requestAnimationFrame === "function") clickQueueRaf = requestAnimationFrame(runClickQueue);', "  runClickQueue();");
  ok(patched !== src, "无法构造同步执行对照");
  const p = TMP + "/neg-syncauto-" + sha8 + ".js"; writeFileSync(p, patched);
  const n = scenarioOpen(p, "think", true);
  console.log("    NEG syncauto " + JSON.stringify(n));
  ok(n.during.clicks > 0, "同步执行对照没有在扫描期点击");
});
check("负向对照②：scan 里直接 openThink ⇒ 静态断言红", () => {
  const patched = src.replace('queueAutoOpen("think", newestThink);', "openThink(newestThink);");
  ok(patched !== src, "无法构造直点对照");
  const p = TMP + "/neg-direct-" + sha8 + ".js"; writeFileSync(p, patched);
  const s = staticScanUsesQueue(readFileSync(p, "utf8"));
  ok(s.ok === false, "直点 openThink 竟然仍判过");
});
check("负向对照③：打标推迟到 50ms 后 ⇒ rAF 内未打标", () => {
  const patched = src.replace('  tagThinkWindow(root.querySelector(THINK_BODY));   // 当场打标：晚一帧就会先闪一下没有小窗的样子', "  setTimeout(() => { tagThinkWindow(root.querySelector(THINK_BODY)); }, 50);");
  ok(patched !== src, "无法构造迟打标对照");
  const p = TMP + "/neg-latetag-" + sha8 + ".js"; writeFileSync(p, patched);
  const n = scenarioOpen(p, "think", true);
  console.log("    NEG latetag " + JSON.stringify(n));
  ok(n.after.tagged === false, "迟打标对照竟然 rAF 内就打上了");
});
check("负向对照④：去掉 260ms 守卫 ⇒ 立即重复点", () => {
  const patched = src.replace('  if (now - Number(root.dataset.dshsfAt || "0") < 260) return false;   // 等 React 提交', "");
  ok(patched !== src, "无法构造无节流对照");
  const p = TMP + "/neg-nothrottle-" + sha8 + ".js"; writeFileSync(p, patched);
  const n = scenarioThrottle(p);
  console.log("    NEG nothrottle " + JSON.stringify(n));
  ok(n.second === 2, "无节流对照没有重复点击：" + JSON.stringify(n));
});
check("负向对照⑤：去掉 scan 的 busyWork 复位 ⇒ 静态断言红", () => {
  const patched = src.replace(/^\s{2}busyWork = false;$/m, "  /* neg: busyWork 不复位 */");
  ok(patched !== src, "无法构造不复位对照");
  ok(!/^\s{2}busyWork = false;$/m.test(patched), "不复位对照仍含复位");
});

console.log("probe-autoopen-scan: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
