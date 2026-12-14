/**
 * probe-p3rest.mjs — P3 剩余项行为门（p3rest e1）：
 *  R1 FULL 扫描跳过已折叠/隐藏行的 THINK 查询（展开后行内思考摘要仍在）；
 *  R2 三处高度动画统一走 animateHeight（200/200/340ms、ANIM_MAX_PX 上限不变）；
 *  R3 运动态复位并入 resetRuntimeCaches（卸载/新代/换容器后写权/目标/导航/闩/速度归零）。
 * 负向对照自含：删 R1 的 !fold 守卫 / 展开时跳过 THINK / 改动画时长 / 删上限 / 拆走一处 animateHeight /
 *   删 resetRuntimeCaches 的运动态复位行——每项都必须让对应判据转红。
 * 用法：node test/gates/probe-p3rest.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-p3rest.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const PRE = [
  "globalThis.MouseEvent = globalThis.MouseEvent || class { constructor(t, o) { this.type = t; Object.assign(this, o || {}); } };",
  "globalThis.PointerEvent = globalThis.PointerEvent || globalThis.MouseEvent;",
].join("\n");
const EXTRA = [
  "  scan,",
  "  resetRuntimeCaches,",
  "  closeThink,",
  "  unfoldRowAnimated,",
  "  animateClose,",
  "  setManual: (t, v) => setManual(t, v),",
  "  autoThinksAdd: (r) => { if (typeof autoThinks !== 'undefined') autoThinks.add(r); },",
  "  setAllowAnim: (v) => { allowAnim = v; },",
  "  dirtyMotion: (row) => { writer = WRITER_READER; goalKind = 'position'; goalEl = row || null; goalPos = 321; navActive = true; releaseReason = 'reader'; rearmBlockTop = 4400; rearmBlockUntil = 1e15; rearmRestore = 1; tailWant = 123; baseSt = 10; baseSh = 20; navUntil = 99999; navRecheck = { el: row || null, until: 1, left: 1, lastAt: 0 }; mainVel.vFeed = 12; mainVel.vChase = 8; mainVel.prev = 4300; },",
  "  motion: () => ({ writer, goalKind, goalEl, goalPos, navActive, rearmBlockTop, rearmBlockUntil, rearmRestore, tailWant, navUntil, navRecheck: navRecheck !== null, releaseReason, baseSt, baseSh, followWrote, vFeed: mainVel.vFeed, vChase: mainVel.vChase, prev: mainVel.prev, hasScroller: followScroller !== null, followScroller }),",
  "};",
].join("\n");
const HOOK2 = PRE + "\n" + HOOK.replace(/\};$/, EXTRA);
const THINK = '[data-variant="think"]';
const THINK_BODY_SEL = '[class*="_thinkBody"]';

function raw(env, tag) { const el = env.make(tag); return el; }
function pnode(env, parent, t) { const p = raw(env, "p"); p._text = t; parent.appendChild(p); return p; }
function rowEl(env, flow, kind, turn) {
  const row = raw(env, "div");
  row.setAttribute("data-chat-flow-kind", kind);
  row.setAttribute("data-chat-turn", String(turn));
  row._rect = { top: 0, bottom: 120, left: 0, right: 800, width: 800, height: 120, x: 0, y: 0 };
  flow.appendChild(row);
  return row;
}
function addThink(env, row, height) {
  const root = raw(env, "div"); root.setAttribute("data-variant", "think");
  const btn = raw(env, "button"); btn.setAttribute("data-disclosure-row", ""); btn.setAttribute("aria-expanded", "true");
  const body = raw(env, "div"); body.setAttribute("class", "x_thinkBody y"); body.className = "x_thinkBody y";
  body._rect = { top: 0, bottom: height || 80, left: 0, right: 800, width: 800, height: height || 80, x: 0, y: 0 };
  root.appendChild(btn); root.appendChild(body); row.appendChild(root);
  btn.addEventListener("click", () => {
    if (root.querySelector(THINK_BODY_SEL) !== null) body.remove();
    else { root.appendChild(body); btn.setAttribute("aria-expanded", "true"); }
  });
  root.dataset.dshsfAuto = "1";
  return { root, btn, body };
}

/** 场景：非运行轮次（尾行已 reveal），两条可折 assistant-step（各带思考）+ 末行答案。 */
function historyScene(env) {
  const { scroller, flow } = makeScene(env, { scrollHeight: 5000, clientHeight: 600 });
  const userRow = flow.children[0];
  pnode(env, userRow, "问题");
  const r1 = rowEl(env, flow, "assistant-step", 1); const t1 = addThink(env, r1, 80); pnode(env, r1, "过程一");
  const r2 = rowEl(env, flow, "assistant-step", 1); const t2 = addThink(env, r2, 80); pnode(env, r2, "过程二");
  const r3 = rowEl(env, flow, "assistant-step", 1); const t3 = addThink(env, r3, 80); pnode(env, r3, "最终回答");
  const tail = raw(env, "div"); tail.setAttribute("data-turn-tail", "1"); tail.setAttribute("data-actions-reveal", "always"); flow.appendChild(tail);
  return { scroller, flow, rows: [r1, r2, r3], thinks: [t1, t2, t3] };
}
function wrapThinkQueries(row) {
  row.__tq = 0;
  for (const name of ["querySelectorAll", "querySelector"]) {
    const orig = row[name].bind(row);
    row[name] = (sel) => { if (String(sel).includes('data-variant="think"')) row.__tq += 1; return orig(sel); };
  }
}
function r1Scenario(src) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const S = historyScene(env);
  for (const t of S.thinks) T.autoThinksAdd(t.root);
  T.scan(); env.pump(20, 20);                       // 360ms：折叠 + skip(320ms) 挂 hidden 完成
  const folded = [0, 1].map((i) => S.rows[i].hasAttribute("data-dshsf-folded"));
  const skipped = [0, 1].map((i) => S.rows[i].getAttribute("hidden") === "until-found");
  for (const i of [0, 1]) wrapThinkQueries(S.rows[i]);
  wrapThinkQueries(S.rows[2]);
  T.scan(); env.pump(1, 20);
  const queries = [0, 1, 2].map((i) => S.rows[i].__tq);
  // 展开历史轮：两行展开后，思考摘要仍在（正文已收）
  T.setManual("1", "open");
  T.scan(); env.pump(5, 20);
  const unfolded = [0, 1].map((i) => !S.rows[i].hasAttribute("data-dshsf-folded"));
  const summary = [0, 1].map((i) => S.thinks[i].root.isConnected && S.thinks[i].root.querySelector(THINK_BODY_SEL) === null && S.thinks[i].root.querySelector("button") !== null);
  return { folded, skipped, queries, unfolded, summary };
}
function r1NegOld(src) {
  return src.replace('if (!fold && !isRunningTurn && rowKind(row) === "assistant-step") {', 'if (!isRunningTurn && rowKind(row) === "assistant-step") {');
}
function r1NegSkipUnfold(src) {
  return src.replace('if (!fold && !isRunningTurn && rowKind(row) === "assistant-step") {', 'if (!fold && !isFolded && !isRunningTurn && rowKind(row) === "assistant-step") {');
}

function closeScenario(src) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const el = raw(env, "div"); el._rect = { top: 0, bottom: 100, left: 0, right: 800, width: 800, height: 100, x: 0, y: 0 };
  let done = 0;
  T.animateClose(el, () => { done += 1; });
  const t0 = { maxH: String(el.style.maxHeight), overflow: String(el.style.overflow), closing: el.dataset.dshsfClosing };
  env.pump(1, 20);
  const t1 = { maxH: String(el.style.maxHeight), opacity: String(el.style.opacity), done };
  env.pump(4, 20);
  const before = done;
  env.pump(6, 20);
  return { t0, t1, before, after: done };
}
function unfoldScenario(src, height) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const row = raw(env, "div");
  row._rect = { top: 0, bottom: height, left: 0, right: 800, width: 800, height: height, x: 0, y: 0 };
  T.unfoldRowAnimated(row);
  const t0 = { row: row.hasAttribute("data-dshsf-row"), maxH: String(row.style.maxHeight), overflow: String(row.style.overflow) };
  env.pump(1, 20);
  const t1 = { maxH: String(row.style.maxHeight) };
  env.pump(10, 20);                                  // 220ms：340ms 未到
  const t220 = { maxH: String(row.style.maxHeight), overflow: String(row.style.overflow) };
  env.pump(8, 20);                                   // 380ms：已清
  const t380 = { maxH: String(row.style.maxHeight), overflow: String(row.style.overflow) };
  return { t0, t1, t220, t380 };
}
function collapseScenario(src) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  T.setAllowAnim(true);
  const root = raw(env, "div"); root.setAttribute("data-variant", "think");
  const btn = raw(env, "button"); btn.setAttribute("data-disclosure-row", ""); btn.setAttribute("aria-expanded", "true");
  const body = raw(env, "div"); body.setAttribute("class", "x_thinkBody y"); body.className = "x_thinkBody y";
  body._rect = { top: 0, bottom: 100, left: 0, right: 800, width: 800, height: 100, x: 0, y: 0 };
  root.appendChild(btn); root.appendChild(body);
  let clicks = 0;
  btn.addEventListener("click", () => { clicks += 1; if (root.querySelector(THINK_BODY_SEL) !== null) body.remove(); });
  root.dataset.dshsfAuto = "1";
  const rc = T.closeThink(root);
  const t0 = { rc, maxH: String(body.style.maxHeight), closing: body.dataset.dshsfClosing, attr: body.hasAttribute("data-dshsf-closing"), overflow: String(body.style.overflow) };
  env.pump(1, 20);
  const t1 = { maxH: String(body.style.maxHeight), opacity: String(body.style.opacity), clicks };
  env.pump(4, 20);
  const before = clicks;
  env.pump(6, 20);
  return { t0, t1, before, after: clicks, bodyGone: root.querySelector(THINK_BODY_SEL) === null, summary: root.querySelector("button") !== null };
}
function sourceScenarios(src) {
  return {
    animateHeightDefs: (src.match(/^function animateHeight\(/gm) || []).length,
    animateHeightCalls: (src.match(/animateHeight\(/g) || []).length,
    old340: /\}, 340\);/.test(src),
  };
}

function zeroed(m) {
  return m.writer === "us" && m.goalKind === "tail" && m.goalEl === null && m.goalPos === 0 && m.navActive === false
    && m.rearmBlockTop === -1 && m.rearmBlockUntil === 0 && m.rearmRestore === 0 && m.tailWant === -1
    && m.navUntil === 0 && m.navRecheck === false && m.releaseReason === null && m.baseSt === -1 && m.baseSh === -1
    && m.vFeed === 0 && m.vChase === 0 && m.prev === null;
}
function r3Direct(src, reason) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const row = raw(env, "div");
  T.dirtyMotion(row);
  const before = T.motion();
  T.resetRuntimeCaches(reason);
  return { before, after: T.motion() };
}
function r3Session(src) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const { scroller, flow } = makeScene(env, { scrollHeight: 5000, clientHeight: 600 });
  const holder = raw(env, "div"); holder.setAttribute("data-conversation-session", "A");
  env.body.appendChild(holder); holder.appendChild(scroller);
  T.syncSession();
  const row = flow.children[0];
  T.dirtyMotion(row);
  holder.setAttribute("data-conversation-session", "B");
  T.syncSession();
  return T.motion();
}
function r3Swap(src, bottom) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const { scroller: A } = makeScene(env, { scrollHeight: 5000, clientHeight: 600 });
  A.scrollTop = 4400; T.mainFollowTick(16.7);
  T.dirtyMotion(null);
  env.body.removeChild(A);
  const scroller = raw(env, "div"); scroller._overflowY = "auto"; scroller.scrollHeight = 5000; scroller.clientHeight = 600;
  scroller._rect = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600, x: 0, y: 0 };
  const flow = raw(env, "div"); flow.setAttribute("data-chat-flow", ""); scroller.appendChild(flow); env.body.appendChild(scroller);
  scroller.scrollTop = bottom ? 4400 : 1000;
  T.mainFollowTick(16.7);
  return { m: T.motion(), attached: T.motion().followScroller === scroller };
}
function r3Neg(src) {
  return src.replace(
    "  writer = WRITER_US; goalKind = \"tail\"; goalEl = null; goalPos = 0; navActive = false; releaseReason = null;\n  navRecheck = null; navUntil = 0; tailWant = -1; baseSt = -1; baseSh = -1;\n  clearTimeout(navWatchdog); navWatchdog = 0;\n",
    "");
}

const src = readFileSync(SRC, "utf8");
const sha8 = createHash("sha256").update(src).digest("hex").slice(0, 8);
console.log("probe-p3rest target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } }
function negFile(name, patched) {
  ok(patched !== src, "无法构造负向对照：" + name);
  const p = TMP + "/neg-p3rest-" + name + "-" + sha8 + ".js"; writeFileSync(p, patched); return p;
}

/* ---------------- R1 ---------------- */
const r1 = r1Scenario(SRC);
console.log("    R1 folded=" + JSON.stringify(r1.folded) + " hidden=" + JSON.stringify(r1.skipped) + " thinkQueries=" + JSON.stringify(r1.queries) + " unfolded=" + JSON.stringify(r1.unfolded) + " summary=" + JSON.stringify(r1.summary));
check("R1a 已折叠/隐藏行的 THINK 查询为 0（可见行仍查询）", () => {
  ok(r1.folded[0] && r1.folded[1], "前置：前两条历史行应折叠");
  ok(r1.skipped[0] && r1.skipped[1], "前置：折叠行 320ms 后应挂 hidden=until-found");
  eq(r1.queries[0], 0, "已折叠行 1 不应再查 THINK");
  eq(r1.queries[1], 0, "已折叠行 2 不应再查 THINK");
  ok(r1.queries[2] >= 1, "可见（答案）行仍需查 THINK：" + r1.queries[2]);
});
check("R1b 展开行后行内思考摘要仍在（正文已收回落回摘要）", () => {
  ok(r1.unfolded[0] && r1.unfolded[1], "前置：两行应已展开");
  ok(r1.summary[0] && r1.summary[1], "展开后思考正文应收起、摘要按钮仍在：" + JSON.stringify(r1.summary));
});
check("R1 负向对照①：删 !fold 守卫 ⇒ 已折叠行重新查 THINK", () => {
  const p = negFile("r1-old", r1NegOld(src));
  const n = r1Scenario(p);
  console.log("    NEG r1-old queries=" + JSON.stringify(n.queries));
  ok(n.queries[0] > 0 && n.queries[1] > 0, "旧条件对照未转红：" + JSON.stringify(n.queries));
});
check("R1 负向对照②：展开行也跳过 THINK ⇒ 摘要丢失（正文仍开着）", () => {
  const p = negFile("r1-unfold-skip", r1NegSkipUnfold(src));
  const n = r1Scenario(p);
  console.log("    NEG r1-unfold-skip summary=" + JSON.stringify(n.summary));
  ok(!n.summary[0] || !n.summary[1], "跳过展开行的对照未转红：" + JSON.stringify(n.summary));
});

/* ---------------- R2 ---------------- */
const cl = closeScenario(SRC);
const un = unfoldScenario(SRC, 100);
const tall = unfoldScenario(SRC, 1300);
const co = collapseScenario(SRC);
const sstat = sourceScenarios(src);
console.log("    R2 close=" + JSON.stringify(cl) + " unfold=" + JSON.stringify(un) + " tall=" + JSON.stringify(tall) + " collapse=" + JSON.stringify(co) + " src=" + JSON.stringify(sstat));
check("R2a animateClose 200ms（先测高→rAF 收到 0+淡出→200ms 才回调）", () => {
  eq(cl.t0.maxH, "100px", "起点应写到实测高度"); eq(cl.t0.overflow, "hidden", "起点应裁剪"); eq(cl.t0.closing, "1", "应打 closing 标记");
  eq(cl.t1.maxH, "0px", "rAF 后应收到 0"); eq(cl.t1.opacity, "0", "rAF 后应淡出"); eq(cl.t1.done, 0, "rAF 后不得提前回调");
  eq(cl.before, 0, "200ms 前不得回调"); eq(cl.after, 1, "200ms 后应回调一次");
});
check("R2b unfoldRowAnimated 340ms + ANIM_MAX_PX 上限（高行直接展开）", () => {
  ok(un.t0.row, "应打 data-dshsf-row"); eq(un.t0.maxH, "0px", "起点应为 0"); eq(un.t0.overflow, "hidden", "起点应裁剪");
  eq(un.t1.maxH, "100px", "rAF 后应到实测高度"); eq(un.t220.maxH, "100px", "220ms 时仍在动画中");
  eq(un.t380.maxH, "", "340ms 后应清内联限高"); eq(un.t380.overflow, "", "340ms 后应清裁剪");
  eq(tall.t0.maxH, "", "超上限行不得写起点限高"); eq(tall.t0.overflow, "", "超上限行应立即可展开");
});
check("R2c collapse 200ms（closing 属性/淡出/到点才点收起）", () => {
  eq(co.t0.rc, true, "collapse 应走动画分支"); eq(co.t0.maxH, "100px", "起点应写到实测高度");
  eq(co.t0.attr, true, "应挂 data-dshsf-closing"); eq(co.t0.overflow, "hidden", "起点应裁剪");
  eq(co.t1.maxH, "0px", "rAF 后应收到 0"); eq(co.t1.opacity, "0", "rAF 后应淡出"); eq(co.t1.clicks, 0, "rAF 后不得点收起");
  eq(co.before, 0, "200ms 前不得点收起"); eq(co.after, 1, "200ms 后应点一次收起");
  ok(co.bodyGone && co.summary, "收起后正文应卸载、摘要按钮仍在");
});
check("R2d 三处高度动画统一走 animateHeight（唯一实现）", () => {
  eq(sstat.animateHeightDefs, 1, "animateHeight 应恰好一处定义");
  eq(sstat.animateHeightCalls, 4, "animateHeight 应有 3 个调用点（animateClose/collapse/unfoldRowAnimated）");
  ok(!sstat.old340, "旧的内联 340ms 收尾不得残留");
});
check("R2 负向对照①：把时长压到 50ms ⇒ 200/340ms 判据转红", () => {
  const p = negFile("r2-dur", src.replace("setTimeout(() => { if (!disposed && g === genCount) done(); }, ms);", "setTimeout(() => { if (!disposed && g === genCount) done(); }, 50);"));
  const n = closeScenario(p);
  const nu = unfoldScenario(p, 100);
  console.log("    NEG r2-dur before=" + n.before + " t220.maxH=" + nu.t220.maxH);
  ok(n.before === 1 || nu.t220.maxH === "", "时长写死的对照未转红");
});
check("R2 负向对照②：删 ANIM_MAX_PX 上限 ⇒ 高行也起动画", () => {
  const p = negFile("r2-max", src.replace("if (height > ANIM_MAX_PX) { row.style.overflow = \"\"; return; }", "if (false) { row.style.overflow = \"\"; return; }"));
  const n = unfoldScenario(p, 1300);
  console.log("    NEG r2-max tall.t0=" + JSON.stringify(n.t0));
  ok(n.t0.maxH === "0px" || n.t0.overflow === "hidden", "删上限的对照未转红：" + JSON.stringify(n.t0));
});
check("R2 负向对照③：拆走一处 animateHeight 调用 ⇒ 结构判据转红", () => {
  const p = negFile("r2-calls", src.replace("animateHeight(body, body.getBoundingClientRect().height", "animateHeight?.(body, body.getBoundingClientRect().height"));
  const n = sourceScenarios(readFileSync(p, "utf8"));
  console.log("    NEG r2-calls calls=" + n.animateHeightCalls);
  ok(n.animateHeightCalls !== 4, "拆走调用的对照未转红");
});

/* ---------------- R3 ---------------- */
const r3d = r3Direct(SRC, "dispose");
const r3s = r3Direct(SRC, "start");
const r3sess = r3Session(SRC);
const r3sw = r3Swap(SRC, false);
const r3swb = r3Swap(SRC, true);
const brief = (m) => ({ writer: m.writer, goal: m.goalKind, goalEl: m.goalEl === null ? null : "el", goalPos: m.goalPos, nav: m.navActive, latch: [m.rearmBlockTop, m.rearmBlockUntil, m.rearmRestore], tailWant: m.tailWant, navUntil: m.navUntil, navRecheck: m.navRecheck, rel: m.releaseReason, base: [m.baseSt, m.baseSh], vel: [m.vFeed, m.vChase, m.prev], scroller: m.hasScroller });
console.log("    R3 dispose=" + JSON.stringify(brief(r3d.after)) + " session=" + JSON.stringify(brief(r3sess)) + " swapBottom=" + JSON.stringify(brief(r3swb.m)));
check("R3a resetRuntimeCaches(dispose/start) 后写权/目标/导航/闩/速度全部归零", () => {
  ok(!zeroed(r3d.before), "前置：dirtyMotion 应确实弄脏状态");
  ok(zeroed(r3d.after), "dispose 后应全零：" + JSON.stringify(r3d.after));
  ok(zeroed(r3s.after), "start 后应全零：" + JSON.stringify(r3s.after));
});
check("R3b 会话边界（换容器）仍交权读者且运动态归零", () => {
  const m = r3sess;
  eq(m.writer, "reader", "会话边界只交权不跟尾"); eq(m.goalKind, "none", "目标应为 none"); eq(m.goalEl, null, "goalEl 应清");
  eq(m.navActive, false, "导航应归零"); eq(m.rearmBlockTop, -1, "闩应清"); eq(m.rearmBlockUntil, 0, "闩到期应清"); eq(m.rearmRestore, 0, "恢复意图应清");
  eq(m.vFeed, 0, "vFeed 应清"); eq(m.vChase, 0, "vChase 应清"); eq(m.prev, null, "prev 应清");
  eq(m.releaseReason, "reset", "原因应保留 reset");
});
check("R3c 换容器（主容器 A→B）后写权/目标/导航/闩/速度归零", () => {
  ok(r3sw.attached, "前置：应已换到容器 B");
  eq(r3sw.m.writer, "reader", "B 不在底部 ⇒ 交权读者"); eq(r3sw.m.goalKind, "none", "目标应清"); eq(r3sw.m.goalEl, null, "goalEl 应清");
  eq(r3sw.m.navActive, false, "导航应清"); eq(r3sw.m.navUntil, 0, "预算应清");
  eq(r3sw.m.rearmBlockTop, -1, "闩应清"); eq(r3sw.m.vFeed, 0, "速度应清"); eq(r3sw.m.vChase, 0, "速度应清");
  ok(r3swb.attached, "前置：应已换到容器 B");
  eq(r3swb.m.writer, "us", "B 在底部 ⇒ 接回跟随"); eq(r3swb.m.goalKind, "tail", "目标应回 tail");
  eq(r3swb.m.navActive, false, "导航应清"); eq(r3swb.m.rearmBlockTop, -1, "闩应清");
  eq(r3swb.m.vFeed, 0, "速度应清"); eq(r3swb.m.vChase, 0, "速度应清");
});
check("R3 负向对照：删 resetRuntimeCaches 运动态复位行 ⇒ dirty 状态残留（红）", () => {
  const p = negFile("r3-reset", r3Neg(src));
  const n = r3Direct(p, "dispose");
  console.log("    NEG r3-reset after=" + JSON.stringify(brief(n.after)));
  ok(!zeroed(n.after), "删复位行的对照未转红：" + JSON.stringify(n.after));
});

console.log("probe-p3rest: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
