/**
 * probe-follow.mjs — T7 追加：把「口径 = 回尾」做成可执行判据（与官方 ownInput 一致）。
 *
 * 依据（官方源码 dsh-client-ui-chat/lib/client.js）：
 *   :4961 ownInput 判定 → :4970-4973 navigation.cancel() + reading.followTail()（无 atBottom 条件）
 *   :4979-4981 内容提交且 reading.followingTail → navigation.cancel() + reading.followTail()
 *   :4306-4311 followTail() → viewport.scrollToBottom() + commit(..., true, ...)
 * 因此「停在中途(goal=none) 收到官方贴底写 ⇒ 采纳为回尾」是本仓当前规格。
 *
 * 用法：node test/gates/probe-follow.mjs <client.js>（缺参退 2）
 * 负向对照：对吸收口径构建（.scratch/rebuild/client-r14.js）必须变红。
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-follow.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const SRC_TEXT = readFileSync(SRC, "utf8");
const sha8 = createHash("sha256").update(SRC_TEXT).digest("hex").slice(0, 8);
const TMP = process.env.SF_TMP || resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", ".scratch", "verify", "tmp");
mkdirSync(TMP, { recursive: true });
console.log("probe-follow target=" + SRC + " sha8=" + sha8);
/* 追加 hook：窗口高度唤醒判据要调真实的 setSettings / rootVars（模块作用域，COOK 未导出）；enter-anim 探针经同一 HOOK 注入 §3.2 钩子 */
const ENTER_EXTRA = [
  "window.__sf.settings = { set: setSettings, vars: rootVars };",
  "window.__sf.scan = () => scan();",
  "window.__sf.setManual = (t, v) => setManual(t, v);",
  "window.__sf.setAllowAnim = (v) => { allowAnim = v; };",
  "window.__sf.setFollowVel = (v) => { followVel = v; };",
  "window.__sf.setRunningTurn = (v) => { lastRunningTurn = v; };",
  "window.__sf.setFold = (v) => setFold(v);",
  "window.__sf.enterObserve = (rows, added) => enterObserve(rows, added);",
  "window.__sf.enterNoteDirty = (rows) => enterNoteDirty(rows);",
  "window.__sf.enterTick = (dt) => enterTick(dt);",
  "window.__sf.enterAbortAll = () => enterAbortAll();",
  "window.__sf.enterCancelRow = (row) => enterCancelRow(row);",
  "window.__sf.enterRate = () => enterRate();",
  "window.__sf.revealBody = (body) => revealBody(body);",
  "window.__sf.tagThinkWindow = (body) => tagThinkWindow(body);",
  "window.__sf.enterState = () => ({ followVel, enterReady, q: enterQ.length, cur: enterCur !== null, vis: enterVis.length, holdUntil: enterHoldUntil });",
  "window.__sf.cssText = () => CSS;",
  "window.__sf.setActive = (el) => { activeWindow = el; };",
].join("\n");
const HOOK2 = HOOK + "\n" + ENTER_EXTRA;

function baseline(env) {
  const { scroller } = makeScene(env);
  const T = env.win.__sf;
  scroller.scrollTop = 0;
  T.mainFollowTick(16.667);
  T.noteScrollIntent({ type: "wheel", target: scroller });
  env.protoSet(scroller, 4400);
  env.pump(1); env.pump(30);
  return { scroller, T };
}
function midStop(env) {
  const { scroller, T } = baseline(env);
  T.navigate({ kind: "position", px: 1000 });
  let n = 0; while (T.get().navActive && n < 2000) { env.pump(1); n += 1; }
  return { scroller, T, n };
}
const floorOf = (s) => s.scrollHeight - s.clientHeight;
const gapOf = (s) => Math.round((floorOf(s) - s.scrollTop) * 100) / 100;

let fails = 0;
function check(name, fn) {
  try { fn(); console.log("  PASS  " + name); }
  catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); }
}
function eq(a, b, msg) { if (a !== b) throw new Error((msg || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, msg) { if (!c) throw new Error(msg || "断言失败"); }
/* 收敛：把帧循环跑到自然停（rafPending()==0），"空闲不排帧"才可判 */
function settle(env) { let n = 0; while (env.rafPending() > 0 && n < 400) { env.pump(1); n += 1; } return n; }
/* 判据①：改「窗口高度」⇒ --dshsf-h 立刻落地 ∧ 帧循环被叫醒 */
function setHeightWake(env) {
  const T = env.win.__sf;
  T.settings.vars(); settle(env);
  T.settings.set({ windowHeight: 520 });
  return { h: env.html.style.getPropertyValue("--dshsf-h"), frame: env.rafPending() };
}
/* 判据②：rootVars 读到真变化才唤醒；值不变不排帧、不写 scrollTop */
function varsWake(env) {
  const T = env.win.__sf;
  T.settings.vars(); settle(env);
  const w0 = env.gate.scrollWrites;
  T.settings.vars();                                     // 值没变
  const quiet = { frame: env.rafPending(), writes: env.gate.scrollWrites - w0 };
  T.setState({ windowHeight: 640 });                     // 只改 state（模拟别处改了窗口高度）
  T.settings.vars();
  return { quiet, h: env.html.style.getPropertyValue("--dshsf-h"), frame: env.rafPending() };
}

/* F1：停在中途（goal=none）+ 官方贴底写（无输入）⇒ 吸收、视图不动（全接管后的新契约） */
check("F1 停在中途收到官方贴底写 ⇒ 吸收、不采纳为回尾", () => {
  const env = load(SRC, HOOK); const { scroller, T, n } = midStop(env);
  const g0 = T.get();
  eq(g0.goalKind, "none", "前置应为 goal=none");
  const fl = floorOf(scroller);
  const top0 = scroller.scrollTop, att0 = env.gate.officialAttempts, ch0 = env.gate.scrollChanges;
  env.officialWrite(scroller, fl);                 // 门禁侧自记：这是一次"官方贴底写"尝试
  env.pump(60);
  const g = T.get();
  const attempted = env.gate.officialAttempts - att0, landed = env.gate.scrollChanges - ch0;
  console.log("    F1 前置 top=1000 floor=" + fl + " nav到位帧=" + n + " → top=" + Math.round(scroller.scrollTop) + " goal=" + g.goalKind + " 尝试=" + attempted + " 落地写=" + landed);
  eq(g.goalKind, "none", "无输入时官方贴底写应被吸收（goal 仍 none）");
  eq(attempted, 1, "夹具确实发了一笔官方贴底写（没有它就测不到吸收）");
  ok(Math.abs(scroller.scrollTop - 1000) <= 0.5, "吸收后应停在中途位置 1000：top=" + scroller.scrollTop);
  ok(landed <= 0, "吸收不应产生落地写（实得 " + landed + " 笔）");
});

/* F2：内容长高但**没有新 user 消息** ⇒ 仍然吸收（回尾只认"你发了消息"这条边沿） */
check("F2 内容长高但无新消息 ⇒ 官方贴底写仍被吸收", () => {
  const env = load(SRC, HOOK); const { scroller, T } = midStop(env);
  scroller.scrollHeight += 800;
  const fl = floorOf(scroller);
  scroller.scrollTop = fl;
  env.pump(120);
  const g = T.get();
  console.log("    F2 floor=" + fl + " → top=" + Math.round(scroller.scrollTop) + " goal=" + g.goalKind + " gap=" + gapOf(scroller));
  eq(g.goalKind, "none", "没有新 user 消息 ⇒ 不采纳为回尾");
  ok(Math.abs(scroller.scrollTop - 1000) <= 0.5, "应停在中途：top=" + scroller.scrollTop);
});

/* F3：读者态官方贴底写 ⇒ 现在也吞掉（除官方档外全接管）；读者在哪就停在哪，且不产生任何程序化写 */
check("F3 writer=reader 时官方贴底写被吞掉（不落地、零程序化写）", () => {
  const env = load(SRC, HOOK); const { scroller, T } = midStop(env);
  T.noteScrollIntent({ type: "wheel", target: scroller });
  const keep = scroller.scrollTop;
  const fl = floorOf(scroller);
  const att0 = env.gate.officialAttempts, ch0 = env.gate.scrollChanges;
  env.officialWrite(scroller, fl);
  env.pump(5);
  const g = T.get();
  const attempted = env.gate.officialAttempts - att0, landed = env.gate.scrollChanges - ch0;
  console.log("    F3 writer=" + g.writer + " goal=" + g.goalKind + " 尝试=" + attempted + " 落地写=" + landed + " top=" + Math.round(scroller.scrollTop));
  eq(g.writer, "reader", "前置应为读者态");
  eq(attempted, 1, "夹具确实发了一笔官方贴底写");
  eq(landed, 0, "读者态不再放行官方贴底写（不得有落地写）");
  ok(Math.abs(scroller.scrollTop - keep) <= 0.5, "视图应停在读者位置：top=" + scroller.scrollTop);
});

/* F4：空闲 10s 后我方一次性定位仍到位（覆盖原 repro-idle 的「静置后第一帧」有效部分） */
check("F4 空闲 10s 后我方导航仍平滑到位", () => {
  const env = load(SRC, HOOK); const { scroller, T } = baseline(env);
  env.pump(1, 10000);
  T.navigate({ kind: "position", px: 988 });
  let f = 0; while (T.get().navActive && f < 600) { T.ensureTickLoop(); env.pump(1); f += 1; }
  const g = T.get();
  console.log("    F4 空闲10s后 nav 帧=" + f + " top=" + Math.round(scroller.scrollTop * 100) / 100 + " goal=" + g.goalKind + " writer=" + g.writer);
  ok(Math.abs(scroller.scrollTop - 988) <= 0.5, "应落到 988：top=" + scroller.scrollTop);
  eq(g.writer, "us", "落点后写权应在我方");
});

/* F5：设置「窗口高度」⇒ --dshsf-h 立即生效并叫醒跟随帧（R1：小窗长高后不自唤醒会停在半空） */
check("F5 设置窗口高度 ⇒ --dshsf-h 立刻生效且帧循环被叫醒", () => {
  const env = load(SRC, HOOK2); makeScene(env);
  const r = setHeightWake(env);
  console.log("    F5 --dshsf-h=" + r.h + " frame=" + r.frame);
  eq(r.h, "520px", "改设置必须立刻写 --dshsf-h（旧行为要等下一次扫描）");
  ok(r.frame > 0, "窗口高度上限变了 ⇒ 必须排一帧，否则小窗长高后停在半空");
});

/* F6：rootVars 实测值变化才唤醒（R2：空闲不排帧、不写 scrollTop） */
check("F6 rootVars 实测值变了才唤醒，值不变不排帧不写", () => {
  const env = load(SRC, HOOK2); makeScene(env);
  const r = varsWake(env);
  console.log("    F6 quiet=" + JSON.stringify(r.quiet) + " h=" + r.h + " frame=" + r.frame);
  eq(r.quiet.frame, 0, "值没变不得排帧（空闲不排帧）");
  eq(r.quiet.writes, 0, "值没变不得写 scrollTop");
  eq(r.h, "640px", "实测值变了就该写 --dshsf-h");
  ok(r.frame > 0, "实测值变了必须唤醒帧循环（不自唤醒 ⇒ 停在半空）");
});

/* 负向对照（R3）：去掉唤醒补丁 ⇒ F5/F6 判据必须变红 */
check("负向对照：去掉唤醒补丁 ⇒ F5/F6 变红", () => {
  const wakeSet = '  if (state.windowHeight !== prevH) { windowHeightVar(); ensureTickLoop(); }';
  const wakeVar = '  if (windowHeightVar()) ensureTickLoop();';
  ok(SRC_TEXT.includes(wakeSet) && SRC_TEXT.includes(wakeVar), "源码里找不到唤醒补丁（F5/F6 失去判据对象）");
  const patched = SRC_TEXT.replace(wakeSet, "  windowHeightVar();").replace(wakeVar, "  windowHeightVar();");
  const p = TMP + "/neg-nowake-" + sha8 + ".js";
  writeFileSync(p, patched);
  const env1 = load(p, HOOK2); makeScene(env1); const a = setHeightWake(env1);
  const env2 = load(p, HOOK2); makeScene(env2); const b = varsWake(env2);
  console.log("    NEG set=" + JSON.stringify(a) + " vars=" + JSON.stringify(b));
  eq(a.frame, 0, "去掉补丁后设置路径不该排帧（对照没红）");
  eq(b.frame, 0, "去掉补丁后 rootVars 变化不该唤醒（对照没红）");
});

/* ---- 并入原 probe-idle-frame（A）与 probe-pin-nav（B）：空闲首帧不瞬跳 / 置顶条导航 ---- */
const TARGET = 988, FLOOR = 4400;
const FIRST_STEP_MAX = 50;      // 正常一帧量级；历史 bug 一帧吞 ~3300px
const NEG_TELEPORT_MIN = 200;   // 负向对照必须至少瞬跳这么多才算复现
function measureIdle(src) {
  const env = load(src, HOOK);
  const { scroller, row } = makeScene(env);
  const T = env.win.__sf;
  T.setPinRows([row]);
  scroller.scrollTop = 0;
  T.mainFollowTick(16.667);
  T.noteScrollIntent({ type: "wheel", target: scroller });
  env.protoSet(scroller, FLOOR);
  env.pump(1); env.pump(30);
  const bar = env.document.querySelector("[data-dshsf-pin]");
  if (bar === null) return { error: "pin bar missing" };
  env.pump(1, 10000);                          // 静置 10s：时钟前进、帧循环已停
  const st0 = scroller.scrollTop;
  const gap0 = TARGET - st0;
  bar.click();
  env.pump(1);                                 // 重新起帧后的第一帧
  const step1 = scroller.scrollTop - st0;
  let f = 0; while (T.get().navActive && f < 900) { T.ensureTickLoop(); env.pump(1); f += 1; }
  return { step1: Math.round(step1 * 100) / 100, gap0: Math.round(gap0 * 100) / 100,
    final: Math.round(scroller.scrollTop * 100) / 100, frames: f, writer: T.get().writer };
}
function idleNegPatch(src) {
  const m = src.match(/function ensureTickLoop\(\) \{[\s\S]*?\n\}/);
  if (m === null) return null;
  const body = m[0].replace(/\n\s*lastTickTs = 0;.*(?=\n)/, "");
  if (body === m[0]) return null;
  return src.replace(m[0], body);
}
check("A1 空闲 10s 后首帧位移为正常帧量级（不吞整段 gap）", () => {
  const pos = measureIdle(SRC);
  console.log("    POS-idle " + JSON.stringify(pos));
  ok(pos.error === undefined, "前置失败：" + pos.error);
  ok(Math.abs(pos.gap0) > 1000, "前置 gap 太小，判不出瞬跳：gap0=" + pos.gap0);
  ok(Math.abs(pos.step1) <= FIRST_STEP_MAX, "首帧位移过大（瞬跳）：step1=" + pos.step1 + "px，gap0=" + pos.gap0 + "px");
  eq(pos.final, TARGET, "后续应收敛到置顶行 988");
});
check("A2 负向对照：等价坏构建（移除 dt 复位）必须复现瞬跳", () => {
  const patched = idleNegPatch(SRC_TEXT);
  ok(patched !== null, "无法从候选构造负向对照（ensureTickLoop / lastTickTs 结构变了，判据需复查）");
  const p = TMP + "/neg-dt-" + sha8 + ".js";
  writeFileSync(p, patched);
  const neg = measureIdle(p);
  console.log("    NEG-idle " + JSON.stringify(neg));
  ok(neg.error === undefined, "负向对照前置失败：" + neg.error);
  ok(Math.abs(neg.step1) > NEG_TELEPORT_MIN, "负向对照没有复现瞬跳（step1=" + neg.step1 + "）⇒ 判据可能已失效");
});
function measurePinNav(src) {
  const env = load(src, HOOK);
  const { scroller, row } = makeScene(env);
  const T = env.win.__sf;
  T.setPinRows([row]);
  scroller.scrollTop = 0;
  T.mainFollowTick(16.667);
  T.noteScrollIntent({ type: "wheel", target: scroller });
  env.protoSet(scroller, FLOOR);
  env.pump(1); env.pump(30);
  const bar = env.document.querySelector("[data-dshsf-pin]");
  if (bar === null) return { error: "pin bar missing" };
  const floor = scroller.scrollHeight - scroller.clientHeight;
  bar.click();
  let pulledBack = false, writerAlwaysUs = true, frames = 0, minTop = scroller.scrollTop;
  const attempts0 = env.gate.officialAttempts;
  for (let i = 0; i < 300; i += 1) {
    env.officialWrite(scroller, floor);                             // 官方贴底写（走我方 setter；门禁侧记一次尝试）
    const g = T.get();
    if (g.navActive && scroller.scrollTop > minTop + 1) pulledBack = true;
    if (g.writer !== "us") writerAlwaysUs = false;
    minTop = Math.min(minTop, scroller.scrollTop);
    env.pump(1); frames += 1;
    const g2 = T.get();
    if (!g2.navActive && Math.abs(scroller.scrollTop - TARGET) <= 0.5) break;
  }
  const g = T.get();
  return { pulledBack, writerAlwaysUs, writer: g.writer, goal: g.goalKind,
    final: Math.round(scroller.scrollTop * 100) / 100, target: TARGET,
    attempts: env.gate.officialAttempts - attempts0, frames, navActive: g.navActive };
}
function pinNavNegPatch(src) {
  const needle = "      const keep = followWrote === null ? desc.get.call(el) : followWrote;";
  const i = src.indexOf(needle);
  if (i < 0) return null;
  return src.slice(0, i) + "      if (writer === WRITER_US) { release(\"external\"); return false; }   // neg control\n" + src.slice(i);
}
check("B1 点置顶条精确落位 / 全程 writer=us（无 external 交权）/ 不被贴底写拽回", () => {
  const pos = measurePinNav(SRC);
  console.log("    POS-pin " + JSON.stringify(pos));
  ok(pos.error === undefined, "前置失败：" + pos.error);
  eq(pos.final, TARGET, "应精确落到置顶行 988");
  ok(pos.writerAlwaysUs, "全程 writer 必须为 us（实得 " + pos.writer + "；掉 reader = 发生了交权）");
  ok(pos.pulledBack === false, "导航途中被官方贴底写拽回");
  ok(pos.attempts > 0, "夹具确实在滑行途中模拟了官方贴底写（没有它就测不到吸收）");
});
check("B2 负向对照：等价坏构建（吸收退回 release(external)）必须被拽回", () => {
  const patched = pinNavNegPatch(SRC_TEXT);
  ok(patched !== null, "无法从候选构造负向对照（absorbTop 结构变了，判据需复查）");
  const p = TMP + "/neg-pin-" + sha8 + ".js";
  writeFileSync(p, patched);
  const neg = measurePinNav(p);
  console.log("    NEG-pin " + JSON.stringify(neg));
  ok(neg.error === undefined, "负向对照前置失败：" + neg.error);
  ok(neg.pulledBack === true || neg.writerAlwaysUs === false || neg.final !== TARGET,
    "负向对照没有复现「被拽回 / 交权掉 reader / 落不到 988」⇒ 判据可能已失效：" + JSON.stringify(neg));
});

/* ===== enter-anim（新行入场）：设计 §3.2 钩子经 HOOK 注入，不新增产品诊断面 ===== */
function enterBoot(srcPath, seed) {
  const env = load(srcPath || SRC, HOOK2);
  const T = env.win.__sf;
  const { scroller, flow } = makeScene(env, { scrollHeight: 1000, clientHeight: 600 });
  scroller.scrollTop = 400;
  const runRow = env.make("div");
  runRow.setAttribute("data-chat-flow-kind", "assistant-step");
  runRow.setAttribute("data-chat-turn", "2");
  runRow.setAttribute("data-state", "running");
  runRow.setAttribute("data-chat-flow-key", "run-2");
  runRow.scrollHeight = 200;
  flow.appendChild(runRow);
  if (seed) seed(env, flow, runRow);
  T.setAllowAnim(true);
  T.mainFollowTick(16.667);   // 绑定 followScroller（触发一次容器替换 enterReset）
  T.scan();                   // 重新 seed（enterReady=true）
  env.advance(700);           // 走完 600ms 禁入场窗
  env.pump(2);                // 让扫描排的帧跑完并自停
  return { env, T, scroller, flow, runRow };
}
function enterRow(env, flow, h, key, turn) {
  const row = env.make("div");
  row.setAttribute("data-chat-flow-kind", "tool-call");
  row.setAttribute("data-chat-turn", String(turn === undefined ? 2 : turn));
  if (key !== undefined) row.setAttribute("data-chat-flow-key", key);
  row.scrollHeight = h;
  flow.appendChild(row);
  return row;
}
const emhOf = (row) => row.style.getPropertyValue("--dshsf-emh");
const emhPx = (row) => { const s = emhOf(row); return /px$/.test(s) ? parseFloat(s) : NaN; };
const edOf = (row) => row.style.getPropertyValue("--dshsf-ed");
function enterStep(env, T, dt) { const step = dt === undefined ? 16.667 : dt; env.advance(step); T.enterTick(step); }
function subWrap(env, owner, id, h) {
  const row = env.make("div");
  row.setAttribute("data-chat-call-id", id);
  row.scrollHeight = h;
  owner.appendChild(row);
  return row;
}
function subSource(env, owner, id, inSubs, h) {
  const wrap = env.make("div");
  wrap.setAttribute("data-chat-call-id", id);
  owner.appendChild(wrap);
  const prog = env.make("div");
  prog.setAttribute("data-program-call", "run_code");
  wrap.appendChild(prog);
  let host = prog;
  if (inSubs) { const subs = env.make("div"); subs.setAttribute("data-subcalls", ""); prog.appendChild(subs); host = subs; }
  const row = env.make("div");
  row.setAttribute("data-inspect-scope", "");
  row.scrollHeight = h;
  host.appendChild(row);
  return row;
}

check("E1 跟尾运行轮新行：pending 隐藏 → 预算线激活 → 完成清理", () => {
  const { env, T, flow } = enterBoot();
  T.setState({ followMaxSpeed: 400 });
  const row = enterRow(env, flow, 40, "e1");
  T.enterObserve([row]);
  eq(row.hasAttribute("data-dshsf-enter"), true, "observer 后应立刻打 data-dshsf-enter");
  eq(row.hasAttribute("data-dshsf-enter-vis"), false, "pending 不得提前播视觉");
  eq(emhOf(row), "", "pending 不得写内联占位高（CSS 默认 0px）");
  ok(env.rafPending() > 0, "入队后应唤醒既有帧循环");
  T.enterTick(16.667);
  eq(row.hasAttribute("data-dshsf-enter-vis"), true, "预算线到达后应加 data-dshsf-enter-vis");
  const p = emhPx(row);
  ok(p > 0 && p <= 400 * 16.667 / 1000 + 1e-6, "首帧占位推进应 ≤ R·dt：" + p);
  let n = 0;
  while (row.hasAttribute("data-dshsf-enter") && n < 200) { enterStep(env, T); n += 1; }
  eq(row.hasAttribute("data-dshsf-enter"), false, "完成后应摘 data-dshsf-enter");
  eq(row.hasAttribute("data-dshsf-enter-vis"), false, "完成后应摘 data-dshsf-enter-vis");
  eq(emhOf(row), "", "完成后应移除 --dshsf-emh");
  const s = T.enterState();
  eq(s.q, 0, "队列应清空");
  eq(s.cur, false, "不应残留高度活跃行");
  eq(s.vis, 0, "不应残留视觉标记");
});

check("E2 R = clamp(max(followVel, speedValue), 60, 2000)：跟尾速度自适应，静止按设置起步", () => {
  const { T } = enterBoot();
  T.setFollowVel(0); T.setState({ followMaxSpeed: 240 });
  eq(T.enterRate(), 240, "静止突发按设置 240");
  T.setFollowVel(640);
  eq(T.enterRate(), 640, "跟尾实际速度更快时取实际速度");
  T.setFollowVel(10);
  eq(T.enterRate(), 240, "实际速度慢时回落设置值");
  T.setState({ followMaxSpeed: 40 });
  eq(T.enterRate(), 60, "下限 60");
  T.setFollowVel(5000);
  eq(T.enterRate(), 2000, "上限 2000");
});

check("E3 预算线：每帧增量 ≤ R·dt，dt 归一；下一行不得提前启动", () => {
  const a = enterBoot();
  a.T.setState({ followMaxSpeed: 400 });
  const r1 = enterRow(a.env, a.flow, 100, "e3-a1");
  const r2 = enterRow(a.env, a.flow, 100, "e3-a2");
  a.T.enterObserve([r1, r2]);
  a.T.enterTick(8.3335);
  a.T.enterTick(8.3335);
  const pA = emhPx(r1);
  ok(Math.abs(pA - 400 * 16.667 / 1000) <= 1e-3, "两半帧推进应等于一整帧：" + pA);
  eq(r2.hasAttribute("data-dshsf-enter-vis"), false, "行2 不得在行1 高度槽完成前启动");
  eq(emhOf(r2), "", "行2 不得提前写占位高");
  const b = enterBoot();
  b.T.setState({ followMaxSpeed: 400 });
  const b1 = enterRow(b.env, b.flow, 100, "e3-b1");
  b.T.enterObserve([b1]);
  b.T.enterTick(16.667);
  ok(Math.abs(emhPx(b1) - pA) <= 1e-3, "dt 翻倍（同一 wall time）推进量应不变");
});

check("E4 错峰与并行：行2 等行1 高度槽结束才启动；并发有界；同时至多 1 行在长高", () => {
  const { env, T, flow } = enterBoot();
  T.setState({ followMaxSpeed: 400 });
  const rows = [];
  for (let i = 0; i < 6; i += 1) rows.push(enterRow(env, flow, 40, "e4-" + i));
  T.enterObserve(rows);
  let maxVis = 0, maxNumeric = 0, r1Done = -1, r2Start = -1;
  for (let i = 0; i < 260; i += 1) {
    enterStep(env, T);
    let vis = 0, numeric = 0;
    for (const row of rows) {
      if (row.hasAttribute("data-dshsf-enter-vis")) vis += 1;
      if (Number.isFinite(emhPx(row))) numeric += 1;
    }
    if (vis > maxVis) maxVis = vis;
    if (numeric > maxNumeric) maxNumeric = numeric;
    if (r1Done < 0 && emhOf(rows[0]) === "none") r1Done = i;
    if (r2Start < 0 && rows[1].hasAttribute("data-dshsf-enter-vis")) r2Start = i;
  }
  ok(r1Done >= 0, "行1 应完成高度槽");
  ok(r2Start >= r1Done && r2Start > 0, "行2 必须在行1 高度槽结束后才启动：r1=" + r1Done + " r2=" + r2Start);
  ok(maxVis >= 2 && maxVis <= 6, "同时在播行数应接近 ceil(0.5R/h)=5：max=" + maxVis);
  ok(maxNumeric <= 1, "同一时刻最多 1 行在长高：max=" + maxNumeric);
  eq(rows.every((row) => !row.hasAttribute("data-dshsf-enter")), true, "结束后应全部清理");
});

check("E5 占位总时长 ≈ H/R、标记清完 ≈ (H−h)/R+0.5；清空后帧循环自停", () => {
  const { env, T, flow } = enterBoot();
  T.setState({ followMaxSpeed: 400 });
  const rows = [];
  for (let i = 0; i < 6; i += 1) rows.push(enterRow(env, flow, 40, "e5-" + i));
  T.enterObserve(rows);
  const t0 = env.clockNow();
  let n = 0, heightDoneAt = -1;
  while (n < 400 && rows.some((row) => row.hasAttribute("data-dshsf-enter"))) {
    enterStep(env, T);
    n += 1;
    if (heightDoneAt < 0 && rows.every((row) => emhOf(row) === "none" || !row.hasAttribute("data-dshsf-enter"))) heightDoneAt = env.clockNow() - t0;
  }
  const elapsed = env.clockNow() - t0;
  eq(rows.every((row) => !row.hasAttribute("data-dshsf-enter")), true, "最终应全部清理");
  ok(heightDoneAt >= 560 && heightDoneAt <= 720, "占位总时长应 ≈ H/R=600ms：" + heightDoneAt);
  ok(elapsed >= 960 && elapsed <= 1100, "标记清完应 ≈ (H−h)/R+0.5=1000ms：" + elapsed);
  const row = enterRow(env, flow, 20, "e5-loop");
  T.enterObserve([row]);
  ok(env.rafPending() > 0, "入队应唤醒帧循环");
  let f = 0;
  while ((row.hasAttribute("data-dshsf-enter") || env.rafPending() > 0) && f < 300) { env.pump(1); f += 1; }
  eq(row.hasAttribute("data-dshsf-enter"), false, "帧循环应把该行播完");
  eq(env.rafPending(), 0, "清空后帧循环应自停（零空转）");
});

function visualLifeMs(speed) {
  const { env, T, flow } = enterBoot();
  T.setState({ followMaxSpeed: speed });
  const row = enterRow(env, flow, 30, "vis-" + speed);
  T.enterObserve([row]);
  env.advance(16.667);
  T.enterTick(16.667);
  const t0 = env.clockNow();
  let n = 0;
  while (row.hasAttribute("data-dshsf-enter") && n < 300) { enterStep(env, T); n += 1; }
  return { ms: env.clockNow() - t0, gone: !row.hasAttribute("data-dshsf-enter") };
}
function enterPlaceholderMs(speed) {
  const { env, T, flow } = enterBoot();
  T.setState({ followMaxSpeed: speed });
  const rows = [];
  for (let i = 0; i < 4; i += 1) rows.push(enterRow(env, flow, 30, "ph-" + speed + "-" + i));
  T.enterObserve(rows);
  const t0 = env.clockNow();
  let n = 0;
  while (n < 400 && !rows.every((row) => emhOf(row) === "none" || !row.hasAttribute("data-dshsf-enter"))) { enterStep(env, T); n += 1; }
  return env.clockNow() - t0;
}
check("E6 视觉 0.5s 不随 R 变；R 翻倍占位总时长约减半", () => {
  const a = visualLifeMs(240), b = visualLifeMs(480);
  ok(a.gone && b.gone, "两档都应播完");
  ok(a.ms >= 480 && a.ms <= 560, "R=240 视觉应约 500ms：" + a.ms);
  ok(b.ms >= 480 && b.ms <= 560, "R=480 视觉应约 500ms：" + b.ms);
  ok(Math.abs(a.ms - b.ms) <= 20, "视觉时长不应随 R 变化：" + a.ms + "/" + b.ms);
  const p1 = enterPlaceholderMs(240), p2 = enterPlaceholderMs(480);
  ok(p1 >= 450 && p1 <= 560, "R=240 占位 120/240=0.5s：" + p1);
  ok(p2 >= 220 && p2 <= 320, "R=480 占位 120/480=0.25s：" + p2);
  ok(p1 > p2 * 1.6, "R 翻倍 ⇒ 占位总时长应约减半：" + p1 + "/" + p2);
});


check("E7 入场门：读者/关动效/降动效/关总闸/隐藏/非尾/导航/非运行轮不得入场", () => {
  const cases = [
    ["读者接管", (env, T) => T.release("reader")],
    ["animations=false", (env, T) => T.setState({ animations: false })],
    ["prefers-reduced-motion", (env) => env.setReduced(true)],
    ["allowAnim=false", (env, T) => T.setAllowAnim(false)],
    ["document.hidden", (env) => { env.document.hidden = true; }],
    ["goal=none", (env, T) => T.hold()],
    ["navActive", (env, T) => T.navigate({ kind: "position", px: 100 })],
    ["lastRunningTurn=null", (env, T) => T.setRunningTurn(null)],
  ];
  for (const [name, mutate] of cases) {
    const { env, T, flow } = enterBoot();
    mutate(env, T);
    const row = enterRow(env, flow, 40, "gate-" + name);
    T.enterObserve([row]);
    eq(row.hasAttribute("data-dshsf-enter"), false, name + " 不得入场（不得打 data-dshsf-enter）");
  }
  const rowCases = [
    ["非运行轮", (row) => row.setAttribute("data-chat-turn", "1")],
    ["已折叠行", (row) => row.setAttribute("data-dshsf-folded", "")],
    ["hidden 行", (row) => row.setAttribute("hidden", "")],
    ["官方 flow-motion 行", (row) => row.setAttribute("data-chat-motion", "")],
  ];
  for (const [name, prep] of rowCases) {
    const { env, T, flow } = enterBoot();
    const row = enterRow(env, flow, 40, "rowgate-" + name);
    prep(row);
    T.enterObserve([row]);
    eq(row.hasAttribute("data-dshsf-enter"), false, name + " 不得入场");
  }
});

check("E8 首扫 seed 不入场；同 key 重挂载不重播", () => {
  const a = enterBoot();
  a.T.enterObserve([a.runRow]);
  eq(a.runRow.hasAttribute("data-dshsf-enter"), false, "首扫 seed 的行不得入场（seen）");
  const { env, T, flow } = enterBoot();
  const r1 = enterRow(env, flow, 40, "dup-1");
  T.enterObserve([r1]);
  eq(r1.hasAttribute("data-dshsf-enter"), true, "前置：新 key 首次出现应入场");
  T.enterAbortAll();
  eq(r1.hasAttribute("data-dshsf-enter"), false, "abort 应清标记");
  const r2 = enterRow(env, flow, 40, "dup-1");
  T.enterObserve([r2]);
  eq(r2.hasAttribute("data-dshsf-enter"), false, "同 key 重挂载不得重播入场");
});

check("E9 抢占：折叠/正文揭示/思考小窗/释放/官方档 立即收束到自然高", () => {
  {
    const { env, T, flow } = enterBoot();
    T.setState({ followMaxSpeed: 400 });
    const row = enterRow(env, flow, 40, "cancel-fold");
    T.enterObserve([row]);
    enterStep(env, T);
    eq(row.hasAttribute("data-dshsf-enter-vis"), true, "前置：行已进入入场");
    T.setManual("2", "fold");
    T.scan();
    eq(row.hasAttribute("data-dshsf-enter"), false, "折叠必须取消入场");
    eq(row.hasAttribute("data-dshsf-enter-vis"), false, "折叠必须清 vis 标记");
    eq(emhOf(row), "", "折叠必须移除 --dshsf-emh");
    eq(row.hasAttribute("data-dshsf-folded"), true, "折叠本身应生效");
  }
  {
    const { env, T, flow } = enterBoot();
    T.setState({ followMaxSpeed: 400 });
    const row = enterRow(env, flow, 40, "cancel-reveal");
    const body = env.make("div");
    body.className = "x_bodyWrap";
    body._rect = { top: 0, bottom: 120, left: 0, right: 800, width: 800, height: 120, x: 0, y: 0 };
    row.appendChild(body);
    T.enterObserve([row]);
    enterStep(env, T);
    eq(row.hasAttribute("data-dshsf-enter"), true, "前置：在途");
    T.revealBody(body);
    eq(row.hasAttribute("data-dshsf-enter"), false, "正文揭示必须取消所属行的入场");
    eq(row.hasAttribute("data-dshsf-enter-vis"), false, "正文揭示必须清 vis 标记");
    eq(emhOf(row), "", "正文揭示必须移除 --dshsf-emh");
    eq(body.hasAttribute("data-dshsf-reveal"), true, "揭示本身应生效");
  }
  {
    const { env, T, flow } = enterBoot();
    T.setState({ followMaxSpeed: 400 });
    const row = enterRow(env, flow, 40, "cancel-think");
    const body = env.make("div");
    body.className = "x_thinkBody";
    body._rect = { top: 0, bottom: 120, left: 0, right: 800, width: 800, height: 120, x: 0, y: 0 };
    row.appendChild(body);
    T.enterObserve([row]);
    enterStep(env, T);
    eq(row.hasAttribute("data-dshsf-enter"), true, "前置：在途");
    T.tagThinkWindow(body);
    eq(row.hasAttribute("data-dshsf-enter"), false, "思考小窗必须取消所属行的入场");
    eq(body.dataset.dshsfWindow, "reasoning", "小窗标记应生效");
  }
  for (const [name, act] of [
    ["release", (T) => T.release("reader")],
    ["hold", (T) => T.hold()],
    ["navigate", (T) => T.navigate({ kind: "position", px: 100 })],
    ["setFold(false)", (T) => T.setFold(false)],
  ]) {
    const { env, T, flow } = enterBoot();
    T.setState({ followMaxSpeed: 400 });
    const row = enterRow(env, flow, 40, "cancel-" + name);
    T.enterObserve([row]);
    enterStep(env, T);
    eq(row.hasAttribute("data-dshsf-enter"), true, "前置：" + name + " 前应在途");
    act(T);
    eq(row.hasAttribute("data-dshsf-enter"), false, name + " 必须取消在途入场");
    eq(row.hasAttribute("data-dshsf-enter-vis"), false, name + " 必须清 vis 标记");
    eq(emhOf(row), "", name + " 必须移除 --dshsf-emh");
  }
});

check("E10 入场不写 scrollTop、不新增 rAF/timer；enterTick 写入先于 mainFollowTick 读几何", () => {
  const { env, T, flow } = enterBoot();
  T.setState({ followMaxSpeed: 400 });
  const w0 = env.gate.scrollWrites, t0 = env.timerCount(), r0 = env.rafPending();
  const rows = [];
  for (let i = 0; i < 3; i += 1) rows.push(enterRow(env, flow, 40, "e10-" + i));
  T.enterObserve(rows);
  eq(env.rafPending(), r0 + 1, "只应唤醒既有帧循环一次（不新增循环）");
  for (let i = 0; i < 15; i += 1) enterStep(env, T);
  eq(env.gate.scrollWrites, w0, "入场不得写 scrollTop");
  eq(env.timerCount(), t0, "入场不得新增 timer");
  eq(env.rafPending(), r0 + 1, "入场 tick 不得再排 rAF");
  ok(/const enter = enterTick\(dt\);\s*let moving = mainFollowTick\(dt\);\s*if \(enter\) moving = true;/.test(SRC_TEXT), "enterTick 必须写在 mainFollowTick 读几何之前（同帧一次布局）");
});

check("E11 入场样式：keyframes + pending 隐藏/占位 + 按行内 --dshsf-ed 视觉规则存在（CSS 声明式）", () => {
  const { T } = enterBoot();
  const css = T.cssText();
  ok(css.includes("@keyframes dshsf-enter-in"), "缺少入场 keyframes");
  ok(css.includes("[data-dshsf-enter]{overflow:hidden;max-height:var(--dshsf-emh,0px);opacity:0;transform:translateX(14px);margin-top:0!important;transition:none!important}"), "缺少 pending 隐藏/占位规则");
  ok(css.includes("[data-dshsf-enter][data-dshsf-enter-vis]{animation:dshsf-enter-in var(--dshsf-ed,500ms)"), "缺少行内时长视觉动画规则");
});

function enterDurationProbe(enterDuration, speed) {
  const { env, T, flow } = enterBoot();
  if (enterDuration !== undefined) T.settings.set({ enterDuration });
  T.setState({ followMaxSpeed: speed });
  const row = enterRow(env, flow, 30, "dur-" + enterDuration + "-" + speed);
  T.enterObserve([row]);
  env.advance(16.667);
  T.enterTick(16.667);
  const ed = edOf(row), vis = row.hasAttribute("data-dshsf-enter-vis");
  const p = emhPx(row), rate = T.enterRate();
  const t0 = env.clockNow();
  let n = 0;
  while (row.hasAttribute("data-dshsf-enter") && n < 300) { enterStep(env, T); n += 1; }
  return { ms: env.clockNow() - t0, gone: !row.hasAttribute("data-dshsf-enter"), ed, vis, p, rate };
}
check("N1 默认 0.5s：DEFAULTS=0.5，激活行写 500ms，视觉≈500ms", () => {
  const { T } = enterBoot();
  eq(T.consts().DEFAULTS.enterDuration, 0.5, "DEFAULTS.enterDuration 默认必须为 0.5");
  const r = enterDurationProbe(undefined, 240);
  eq(r.vis, true, "默认设置应激活行");
  eq(r.ed, "500ms", "激活行应写行内 --dshsf-ed: 500ms");
  ok(r.gone, "应完成清理");
  ok(r.ms >= 480 && r.ms <= 560, "默认视觉时长应≈500ms：" + r.ms);
});
check("N2 非 0 时长生效：0.2s 写 200ms、视觉≈200ms；R=240/480 均不变", () => {
  for (const speed of [240, 480]) {
    const r = enterDurationProbe(0.2, speed);
    eq(r.ed, "200ms", "R=" + speed + " 激活行应写 200ms");
    eq(r.vis, true, "R=" + speed + " 应激活行");
    ok(r.gone, "R=" + speed + " 应完成清理");
    ok(r.ms >= 180 && r.ms <= 260, "R=" + speed + " 视觉应≈200ms：" + r.ms);
    ok(r.p > 0 && r.p <= speed * 16.667 / 1000 + 1e-6, "R=" + speed + " 首帧占位仍 ≤R·dt：" + r.p);
    eq(r.rate, speed, "R=" + speed + " 不应随视觉时长改变");
  }
});
check("N3 0 只关视觉：pending/排队/延迟保留，激活 0ms，占位仍按 R 逐帧增长", () => {
  {
    const { env, T, flow } = enterBoot();
    T.settings.set({ enterDuration: 0 });
    T.setState({ followMaxSpeed: 400 });
    const row = enterRow(env, flow, 100, "n3");
    const raf0 = env.rafPending();
    T.enterObserve([row]);
    eq(row.hasAttribute("data-dshsf-enter"), true, "0 仍须入队/打 pending 标记");
    eq(row.hasAttribute("data-dshsf-enter-vis"), false, "pending 不得提前显示");
    eq(emhOf(row), "", "pending 不得写占位高");
    eq(T.enterState().q, 1, "0 仍应排队（起始延迟保留）");
    eq(env.rafPending(), raf0 + 1, "0 仍应唤醒既有帧循环");
    T.enterTick(16.667);
    eq(row.hasAttribute("data-dshsf-enter-vis"), true, "预算线到达后仍应激活");
    eq(edOf(row), "0ms", "激活行内时长应为 0ms");
    const budget = 400 * 16.667 / 1000;
    const p0 = emhPx(row);
    ok(p0 > 0 && p0 <= budget + 1e-6 && p0 < 100, "首帧占位应 >0、≤R·dt 且未撑满：" + p0);
    let lastP = p0, steps = 0;
    while (row.hasAttribute("data-dshsf-enter") && steps < 100) {
      env.advance(16.667);
      T.enterTick(16.667);
      steps += 1;
      if (row.hasAttribute("data-dshsf-enter")) {
        eq(emhOf(row) === "none", false, "高度走满前不得出现 --dshsf-emh:none");
        eq(edOf(row), "0ms", "在途行应保留 0ms 快照");
        const p = emhPx(row);
        ok(Number.isFinite(p) && p > lastP && p - lastP <= budget + 1e-6, "每帧增量应 >0 且 ≤R·dt：" + lastP + "→" + p);
        ok(p < 100, "高度走满前不得撑满/清理：" + p);
        lastP = p;
      } else {
        ok(lastP + budget + 1e-6 >= 99.5, "只在高度预算走满（≥h−0.5）后才应清理：last=" + lastP);
      }
    }
    eq(row.hasAttribute("data-dshsf-enter"), false, "高度走满后应清标记");
    eq(row.hasAttribute("data-dshsf-enter-vis"), false, "完成后应清 vis 标记");
    eq(emhOf(row), "", "完成后应清 --dshsf-emh");
    eq(edOf(row), "", "完成后应清行内 --dshsf-ed");
    env.pump(2);
    eq(env.rafPending(), 0, "清空后帧循环应自停");
  }
  {
    const { env, T, flow } = enterBoot();
    T.settings.set({ enterDuration: 0 });
    T.setState({ followMaxSpeed: 400 });
    const r1 = enterRow(env, flow, 100, "n3-a");
    const r2 = enterRow(env, flow, 100, "n3-b");
    T.enterObserve([r1, r2]);
    eq(T.enterState().q, 2, "两行应同时排队（起始延迟保留）");
    eq(r2.hasAttribute("data-dshsf-enter-vis"), false, "行2 起始不得显示");
    eq(emhOf(r2), "", "行2 起始不得写占位高");
    const budget = 400 * 16.667 / 1000;
    let started = false, prev = NaN, done = false;
    for (let i = 0; i < 100 && !done; i += 1) {
      env.advance(16.667);
      T.enterTick(16.667);
      if (r1.hasAttribute("data-dshsf-enter")) {
        eq(r2.hasAttribute("data-dshsf-enter-vis"), false, "行1 高度槽未完成前行2 不得启动");
        eq(emhOf(r2), "", "行2 不得提前写占位高");
      }
      if (!started && r2.hasAttribute("data-dshsf-enter-vis")) {
        started = true;
        eq(edOf(r2), "0ms", "行2 轮到时应以 0ms 激活");
        const p = emhPx(r2);
        ok(p > 0 && p <= budget + 1e-6 && p < 100, "行2 首帧占位应 >0、≤R·dt 且未撑满：" + p);
        prev = p;
      } else if (started && r2.hasAttribute("data-dshsf-enter")) {
        eq(edOf(r2), "0ms", "行2 在途应保留 0ms 快照");
        const p = emhPx(r2);
        ok(Number.isFinite(p) && p > prev && p - prev <= budget + 1e-6, "行2 每帧增量应 ≤R·dt：" + prev + "→" + p);
        ok(p < 100, "行2 高度走满前应保持占位：" + p);
        prev = p;
      }
      if (!r2.hasAttribute("data-dshsf-enter")) {
        ok(started, "行2 必须先启动再完成");
        ok(prev + budget + 1e-6 >= 99.5, "行2 只在高度预算走满（≥h−0.5）后才应清理：last=" + prev);
        done = true;
      }
    }
    ok(done, "行2 应在循环内完成");
    eq(r1.hasAttribute("data-dshsf-enter"), false, "行1 应清理");
    eq(r2.hasAttribute("data-dshsf-enter"), false, "行2 应清理");
    eq(emhOf(r2), "", "行2 完成后应清 --dshsf-emh");
    eq(edOf(r2), "", "行2 完成后应清 --dshsf-ed");
    eq(r2.hasAttribute("data-dshsf-enter-vis"), false, "行2 完成后应清 vis 标记");
  }
});
check("N4 改时长不打断在途：0.5→0 与 0→0.5 都保留行内快照与占位预算", () => {
  {
    const { env, T, flow } = enterBoot();
    T.setState({ followMaxSpeed: 400 });
    const a = enterRow(env, flow, 100, "n4-a");
    T.enterObserve([a]);
    env.advance(16.667);
    T.enterTick(16.667);
    const tA = env.clockNow(), budget = 400 * 16.667 / 1000;
    eq(edOf(a), "500ms", "默认行 A 应以 500ms 激活");
    const aP0 = emhPx(a);
    ok(aP0 > 0 && aP0 < 100, "前置：A 的占位应进行中：" + aP0);
    T.settings.set({ enterDuration: 0 });
    eq(a.hasAttribute("data-dshsf-enter"), true, "改 0 后 A 不得被清理");
    eq(a.hasAttribute("data-dshsf-enter-vis"), true, "改 0 后 A 不得被取消视觉");
    eq(edOf(a), "500ms", "改 0 后 A 仍保留激活快照 500ms");
    eq(emhPx(a), aP0, "改 0 后 A 占位不应被重置");
    const b = enterRow(env, flow, 100, "n4-b");
    T.enterObserve([b]);
    eq(b.hasAttribute("data-dshsf-enter"), true, "新行 B 应入队");
    eq(b.hasAttribute("data-dshsf-enter-vis"), false, "B 未激活不得提前显示");
    eq(emhOf(b), "", "B 不得提前占位");
    env.advance(16.667);
    T.enterTick(16.667);
    const aP1 = emhPx(a);
    ok(a.hasAttribute("data-dshsf-enter"), "下一帧 A 仍应在途");
    ok(Number.isFinite(aP1) && aP1 > aP0 && aP1 - aP0 <= budget + 1e-6, "改 0 后 A 仍按 R 预算推进：" + aP0 + "→" + aP1);
    eq(edOf(a), "500ms", "A 仍保留 500ms");
    eq(b.hasAttribute("data-dshsf-enter-vis"), false, "A 高度槽未完成前 B 不得启动");
    eq(emhOf(b), "", "B 不得提前占位");
    let bAt = -1, aGoneAt = -1, bEd = "";
    let n = 0;
    while (n < 300 && (a.hasAttribute("data-dshsf-enter") || b.hasAttribute("data-dshsf-enter"))) {
      env.advance(16.667);
      T.enterTick(16.667);
      n += 1;
      if (bAt < 0 && b.hasAttribute("data-dshsf-enter-vis")) { bAt = env.clockNow(); bEd = edOf(b); }
      if (aGoneAt < 0 && !a.hasAttribute("data-dshsf-enter")) aGoneAt = env.clockNow();
    }
    ok(bAt > 0, "B 应被激活");
    eq(bEd, "0ms", "改 0 后新激活的 B 应取 0ms");
    ok(aGoneAt > 0, "A 应清理");
    ok(Number.isFinite(aGoneAt) && aGoneAt - tA >= 480, "A 的视觉应播完原 500ms 快照才清理：" + (aGoneAt - tA));
    eq(edOf(a), "", "A 清理后不得残留 --dshsf-ed");
    eq(edOf(b), "", "B 清理后不得残留 --dshsf-ed");
    eq(b.hasAttribute("data-dshsf-enter"), false, "B 应清理");
  }
  {
    const { env, T, flow } = enterBoot();
    T.settings.set({ enterDuration: 0 });
    T.setState({ followMaxSpeed: 400 });
    const a = enterRow(env, flow, 100, "n4-c");
    T.enterObserve([a]);
    env.advance(16.667);
    T.enterTick(16.667);
    const budget = 400 * 16.667 / 1000;
    eq(edOf(a), "0ms", "0 时行 A 应以 0ms 激活");
    const aP0 = emhPx(a);
    ok(aP0 > 0 && aP0 < 100, "前置：A 的占位应进行中：" + aP0);
    T.settings.set({ enterDuration: 0.5 });
    eq(a.hasAttribute("data-dshsf-enter"), true, "改 0.5 后 A 仍须在途");
    eq(a.hasAttribute("data-dshsf-enter-vis"), true, "改 0.5 后 A 不得失去 vis");
    eq(edOf(a), "0ms", "改 0.5 后 A 仍保留 0ms 快照");
    eq(emhPx(a), aP0, "改 0.5 后 A 占位不应被重置");
    const b = enterRow(env, flow, 100, "n4-d");
    T.enterObserve([b]);
    eq(b.hasAttribute("data-dshsf-enter"), true, "新行 B 应入队");
    eq(b.hasAttribute("data-dshsf-enter-vis"), false, "B 未激活不得提前显示");
    env.advance(16.667);
    T.enterTick(16.667);
    const aP1 = emhPx(a);
    ok(a.hasAttribute("data-dshsf-enter"), "下一帧 A 仍应在途");
    ok(Number.isFinite(aP1) && aP1 > aP0 && aP1 - aP0 <= budget + 1e-6, "改 0.5 后 A 仍按 R 预算推进：" + aP0 + "→" + aP1);
    eq(edOf(a), "0ms", "A 仍保留 0ms");
    eq(b.hasAttribute("data-dshsf-enter-vis"), false, "A 高度槽未完成前 B 不得启动");
    let bAt = -1, bEd = "";
    let n = 0;
    while (n < 300 && (a.hasAttribute("data-dshsf-enter") || b.hasAttribute("data-dshsf-enter"))) {
      env.advance(16.667);
      T.enterTick(16.667);
      n += 1;
      if (bAt < 0 && b.hasAttribute("data-dshsf-enter-vis")) { bAt = env.clockNow(); bEd = edOf(b); }
    }
    ok(bAt > 0, "B 应被激活");
    eq(bEd, "500ms", "改 0.5 后新激活的 B 应取 500ms");
    eq(a.hasAttribute("data-dshsf-enter"), false, "A 应清理");
    eq(b.hasAttribute("data-dshsf-enter"), false, "B 应清理");
    eq(edOf(a), "", "A 清理后不得残留 --dshsf-ed");
    eq(edOf(b), "", "B 清理后不得残留 --dshsf-ed");
  }
});
check("N5 非法值：负数夹 0、非有限回落 500ms、>3 夹 3000ms；延迟/占位仍走", () => {
  const cases = [[-1, "0ms", "负"], [5, "3000ms", "超"], [NaN, "500ms", "NaN"], ["abc", "500ms", "字符"]];
  for (const [val, want, label] of cases) {
    const { env, T, flow } = enterBoot();
    T.setState({ enterDuration: val, followMaxSpeed: 400 });
    const row = enterRow(env, flow, 100, "n5-" + label);
    T.enterObserve([row]);
    eq(row.hasAttribute("data-dshsf-enter"), true, label + " 仍应入队（延迟保留）");
    eq(row.hasAttribute("data-dshsf-enter-vis"), false, label + " pending 不得提前显示");
    eq(emhOf(row), "", label + " pending 不得写占位");
    T.enterTick(16.667);
  eq(row.hasAttribute("data-dshsf-enter-vis"), true, label + " 应正常激活");
  eq(edOf(row), want, label + " 的 --dshsf-ed 应为 " + want);
  const p = emhPx(row);
  ok(p > 0 && p <= 400 * 16.667 / 1000 + 1e-6 && p < 100, label + " 仍应按 R 预算占位：" + p);
  }
});

check("S1 子调用包装行：pending → 预算线 → 完成清理", () => {
  const { env, T, runRow } = enterBoot();
  T.setState({ followMaxSpeed: 400 });
  const row = subWrap(env, runRow, "s1", 40);
  T.enterObserve([row], new Set());
  eq(row.hasAttribute("data-dshsf-enter"), true, "二级行 observe 后应立刻打 data-dshsf-enter");
  eq(row.hasAttribute("data-dshsf-enter-vis"), false, "pending 不得提前播视觉");
  eq(emhOf(row), "", "pending 不得写内联占位高");
  eq(T.enterState().q, 1, "二级行应入队");
  ok(env.rafPending() > 0, "入队后应唤醒既有帧循环");
  T.enterTick(16.667);
  eq(row.hasAttribute("data-dshsf-enter-vis"), true, "预算线到达后应加 data-dshsf-enter-vis");
  eq(edOf(row), "500ms", "二级行应取默认 500ms");
  const p = emhPx(row);
  ok(p > 0 && p <= 400 * 16.667 / 1000 + 1e-6, "首帧占位推进应 ≤ R·dt：" + p);
  let n = 0;
  while (row.hasAttribute("data-dshsf-enter") && n < 200) { enterStep(env, T); n += 1; }
  eq(row.hasAttribute("data-dshsf-enter"), false, "完成后应摘 data-dshsf-enter");
  eq(row.hasAttribute("data-dshsf-enter-vis"), false, "完成后应摘 data-dshsf-enter-vis");
  eq(emhOf(row), "", "完成后应移除 --dshsf-emh");
  eq(edOf(row), "", "完成后应移除 --dshsf-ed");
  const s = T.enterState();
  eq(s.q, 0, "队列应清空");
  eq(s.cur, false, "不应残留高度活跃行");
  eq(s.vis, 0, "不应残留视觉标记");
});

check("S2 源码行：程序自身 [data-inspect-scope] 入场；[data-subcalls] 内的不单独入场", () => {
  const a = enterBoot();
  a.T.setState({ followMaxSpeed: 400 });
  const src = subSource(a.env, a.runRow, "s2-root", false, 40);
  a.T.enterObserve([src], new Set());
  eq(src.hasAttribute("data-dshsf-enter"), true, "源码行应入场");
  a.T.enterTick(16.667);
  eq(src.hasAttribute("data-dshsf-enter-vis"), true, "源码行应激活");
  const p = emhPx(src);
  ok(p > 0 && p <= 400 * 16.667 / 1000 + 1e-6, "源码行首帧占位应 ≤ R·dt：" + p);
  let n = 0;
  while (src.hasAttribute("data-dshsf-enter") && n < 200) { enterStep(a.env, a.T); n += 1; }
  eq(src.hasAttribute("data-dshsf-enter"), false, "源码行应完成清理");
  eq(edOf(src), "", "源码行应清 --dshsf-ed");
  const b = enterBoot();
  const nested = subSource(b.env, b.runRow, "s2-nested", true, 40);
  b.T.enterObserve([nested], new Set());
  eq(nested.hasAttribute("data-dshsf-enter"), false, "[data-subcalls] 内的源码行不得单独入场");
  eq(b.T.enterState().q, 0, "不得入队");
});

check("S3 去重：同批外层行/外层入场中/同节点重 observe/同 callId 重挂均不重播", () => {
  {
    const { env, T, flow } = enterBoot();
    T.setState({ followMaxSpeed: 400 });
    const owner = enterRow(env, flow, 200, "s3-batch-owner");
    const row = subWrap(env, owner, "s3-batch", 40);
    T.enterObserve([row], new Set([owner]));
    eq(row.hasAttribute("data-dshsf-enter"), false, "同批 added 含 owner 时不入队");
    eq(T.enterState().q, 0, "同批去重不得排队");
    const again = subWrap(env, owner, "s3-batch", 40);
    T.enterObserve([again], new Set());
    eq(again.hasAttribute("data-dshsf-enter"), false, "同批去重后同 callId 重挂不得补播（仍应 seen）");
  }
  {
    const { env, T, flow } = enterBoot();
    const owner = enterRow(env, flow, 200, "s3-anc-owner");
    owner.setAttribute("data-dshsf-enter", "");
    const row = subWrap(env, owner, "s3-anc", 40);
    T.enterObserve([row], new Set());
    eq(row.hasAttribute("data-dshsf-enter"), false, "外层行入场中时新子行不得入队");
    eq(T.enterState().q, 0, "外层入场中不得排队");
    owner.removeAttribute("data-dshsf-enter");
    const again = subWrap(env, owner, "s3-anc", 40);
    T.enterObserve([again], new Set());
    eq(again.hasAttribute("data-dshsf-enter"), false, "去重后同 callId 重挂不得补播");
  }
  {
    const { env, T, runRow } = enterBoot();
    T.setState({ followMaxSpeed: 400 });
    const row = subWrap(env, runRow, "s3-same", 40);
    T.enterObserve([row], new Set());
    eq(row.hasAttribute("data-dshsf-enter"), true, "前置：首次应入场");
    T.enterAbortAll();
    T.enterObserve([row], new Set());
    eq(row.hasAttribute("data-dshsf-enter"), false, "同节点再 observe 不得重播");
    eq(T.enterState().q, 0, "同节点不得再入队");
  }
  {
    const { env, T, runRow } = enterBoot();
    T.setState({ followMaxSpeed: 400 });
    const a = subWrap(env, runRow, "s3-remount", 40);
    T.enterObserve([a], new Set());
    eq(a.hasAttribute("data-dshsf-enter"), true, "前置：首次应入场");
    T.enterAbortAll();
    const b = subWrap(env, runRow, "s3-remount", 40);
    T.enterObserve([b], new Set());
    eq(b.hasAttribute("data-dshsf-enter"), false, "同 callId 重挂不得重播");
  }
});

check("S4 门/轮次/折叠/隐藏：不入场且 seen 后不补播", () => {
  {
    const { env, T, flow } = enterBoot();
    const owner = enterRow(env, flow, 200, "s4-turn-owner", "1");
    const row = subWrap(env, owner, "s4-turn", 40);
    T.enterObserve([row], new Set());
    eq(row.hasAttribute("data-dshsf-enter"), false, "owner 轮次不符不得入场");
    T.setRunningTurn(1);
    const again = subWrap(env, owner, "s4-turn", 40);
    T.enterObserve([again], new Set());
    eq(again.hasAttribute("data-dshsf-enter"), false, "轮次改回后同 callId 不得补播");
  }
  {
    const { env, T, runRow } = enterBoot();
    T.release("reader");
    const row = subWrap(env, runRow, "s4-reader", 40);
    T.enterObserve([row], new Set());
    eq(row.hasAttribute("data-dshsf-enter"), false, "读者态不得入场");
    T.rearm();
    const again = subWrap(env, runRow, "s4-reader", 40);
    T.enterObserve([again], new Set());
    eq(again.hasAttribute("data-dshsf-enter"), false, "读者态后回尾同 callId 不得补播");
  }
  {
    const { env, T, runRow } = enterBoot();
    T.setRunningTurn(null);
    const row = subWrap(env, runRow, "s4-null", 40);
    T.enterObserve([row], new Set());
    eq(row.hasAttribute("data-dshsf-enter"), false, "lastRunningTurn=null 不得入场");
    T.setRunningTurn(2);
    const again = subWrap(env, runRow, "s4-null", 40);
    T.enterObserve([again], new Set());
    eq(again.hasAttribute("data-dshsf-enter"), false, "恢复运行轮后同 callId 不得补播");
  }
  {
    const { env, T, runRow } = enterBoot();
    T.setFold(false);
    const row = subWrap(env, runRow, "s4-native", 40);
    T.enterObserve([row], new Set());
    eq(row.hasAttribute("data-dshsf-enter"), false, "native 档不得入场");
  }
  {
    const { env, T, runRow } = enterBoot();
    runRow.setAttribute("data-dshsf-folded", "");
    const row = subWrap(env, runRow, "s4-folded", 40);
    T.enterObserve([row], new Set());
    eq(row.hasAttribute("data-dshsf-enter"), false, "折叠祖先下不得入场");
    runRow.removeAttribute("data-dshsf-folded");
    const again = subWrap(env, runRow, "s4-folded", 40);
    T.enterObserve([again], new Set());
    eq(again.hasAttribute("data-dshsf-enter"), false, "展开后同 callId 不得补播");
  }
  {
    const { env, T, runRow } = enterBoot();
    const holder = env.make("div");
    holder.setAttribute("hidden", "");
    runRow.appendChild(holder);
    const row = subWrap(env, holder, "s4-hidden", 40);
    T.enterObserve([row], new Set());
    eq(row.hasAttribute("data-dshsf-enter"), false, "hidden 祖先下不得入场");
    holder.removeAttribute("hidden");
    const again = subWrap(env, runRow, "s4-hidden", 40);
    T.enterObserve([again], new Set());
    eq(again.hasAttribute("data-dshsf-enter"), false, "取消隐藏后同 callId 不得补播");
  }
});

check("S5 0 秒：仍 pending/排队，激活 0ms，占位按 R 逐帧增长", () => {
  const { env, T, runRow } = enterBoot();
  T.settings.set({ enterDuration: 0 });
  T.setState({ followMaxSpeed: 400 });
  const row = subWrap(env, runRow, "s5", 100);
  T.enterObserve([row], new Set());
  eq(row.hasAttribute("data-dshsf-enter"), true, "0 仍须入队/打 pending 标记");
  eq(row.hasAttribute("data-dshsf-enter-vis"), false, "pending 不得提前显示");
  eq(emhOf(row), "", "pending 不得写占位高");
  eq(T.enterState().q, 1, "0 仍应排队");
  T.enterTick(16.667);
  eq(row.hasAttribute("data-dshsf-enter-vis"), true, "预算线到达后仍应激活");
  eq(edOf(row), "0ms", "激活行内时长应为 0ms");
  const budget = 400 * 16.667 / 1000;
  const p0 = emhPx(row);
  ok(p0 > 0 && p0 <= budget + 1e-6 && p0 < 100, "首帧占位应 >0、≤R·dt 且未撑满：" + p0);
  let lastP = p0, steps = 0;
  while (row.hasAttribute("data-dshsf-enter") && steps < 100) {
    env.advance(16.667);
    T.enterTick(16.667);
    steps += 1;
    if (row.hasAttribute("data-dshsf-enter")) {
      eq(emhOf(row) === "none", false, "高度走满前不得出现 --dshsf-emh:none");
      eq(edOf(row), "0ms", "在途行应保留 0ms 快照");
      const p = emhPx(row);
      ok(Number.isFinite(p) && p > lastP && p - lastP <= budget + 1e-6, "每帧增量应 >0 且 ≤R·dt：" + lastP + "→" + p);
      ok(p < 100, "高度走满前不得撑满/清理：" + p);
      lastP = p;
    } else {
      ok(lastP + budget + 1e-6 >= 99.5, "只在高度预算走满（≥h−0.5）后才应清理：last=" + lastP);
    }
  }
  eq(row.hasAttribute("data-dshsf-enter"), false, "高度走满后应清标记");
  eq(row.hasAttribute("data-dshsf-enter-vis"), false, "完成后应清 vis 标记");
  eq(emhOf(row), "", "完成后应清 --dshsf-emh");
  eq(edOf(row), "", "完成后应清 --dshsf-ed");
});

check("S6 prime seed 与 enterReset：首扫已有子行不补播；reset 清 seen 后新子行可入场", () => {
  let seeded = null;
  const a = enterBoot(undefined, (env, flow, runRow) => { seeded = subWrap(env, runRow, "s6-prime", 40); });
  eq(seeded.hasAttribute("data-dshsf-enter"), false, "首扫已有二级行不得补播");
  eq(a.T.enterState().enterReady, true, "首扫后 enterReady 应为 true");
  const again = subWrap(a.env, a.runRow, "s6-prime", 40);
  a.T.enterObserve([again], new Set());
  eq(again.hasAttribute("data-dshsf-enter"), false, "prime seed 后同 callId 新节点不得入场（seen）");
  const b = enterBoot();
  b.T.setState({ followMaxSpeed: 400 });
  const first = subWrap(b.env, b.runRow, "s6-reset", 40);
  b.T.enterObserve([first], new Set());
  eq(first.hasAttribute("data-dshsf-enter"), true, "前置：reset 前应入场");
  first.remove();
  b.T.setFold(true);
  b.T.scan();
  b.env.advance(700);
  b.T.scan();
  const newRow = subWrap(b.env, b.runRow, "s6-reset", 40);
  b.T.enterObserve([newRow], new Set());
  eq(newRow.hasAttribute("data-dshsf-enter"), true, "enterReset 清 seen 后同 callId 新子行应可入场");
});

function probePending(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  const row = enterRow(env, flow, 40, "neg-pending");
  T.enterObserve([row]);
  return row.hasAttribute("data-dshsf-enter");
}
function probeRemount(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  const r1 = enterRow(env, flow, 40, "neg-dup");
  T.enterObserve([r1]);
  T.enterAbortAll();
  const r2 = enterRow(env, flow, 40, "neg-dup");
  T.enterObserve([r2]);
  return !r2.hasAttribute("data-dshsf-enter");
}
function probeReader(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  T.release("reader");
  const row = enterRow(env, flow, 40, "neg-reader");
  T.enterObserve([row]);
  return !row.hasAttribute("data-dshsf-enter");
}
function probeWrongTurn(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  const row = enterRow(env, flow, 40, "neg-turn", "1");
  T.enterObserve([row]);
  return !row.hasAttribute("data-dshsf-enter");
}
function probeFoldCancel(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  T.setState({ followMaxSpeed: 400 });
  const row = enterRow(env, flow, 40, "neg-fold");
  T.enterObserve([row]);
  enterStep(env, T);
  T.setManual("2", "fold");
  T.scan();
  return !row.hasAttribute("data-dshsf-enter");
}
function probeDirty(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  T.setState({ followMaxSpeed: 240 });
  const row = enterRow(env, flow, 40, "neg-dirty");
  T.enterObserve([row]);
  for (let i = 0; i < 3; i += 1) enterStep(env, T);
  row.scrollHeight = 80;
  T.enterNoteDirty(new Set([row]));
  for (let i = 0; i < 7; i += 1) enterStep(env, T);
  return Number.isFinite(emhPx(row));
}
function probeBudget(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  T.setState({ followMaxSpeed: 240 });
  const r1 = enterRow(env, flow, 100, "neg-b1");
  const r2 = enterRow(env, flow, 100, "neg-b2");
  T.enterObserve([r1, r2]);
  enterStep(env, T);
  const p = emhPx(r1);
  return Number.isFinite(p) && p <= 240 * 16.667 / 1000 + 1e-6 && !r2.hasAttribute("data-dshsf-enter-vis");
}
function probeVis(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  const row = enterRow(env, flow, 40, "neg-vis");
  T.enterObserve([row]);
  enterStep(env, T);
  return row.hasAttribute("data-dshsf-enter-vis");
}
function negEnterSrc(tag, from, to) {
  ok(SRC_TEXT.includes(from), "负向对照构造失败：找不到源码片段 " + tag);
  const p = TMP + "/neg-enter-" + tag + "-" + sha8 + ".js";
  writeFileSync(p, SRC_TEXT.split(from).join(to));
  return p;
}
check("负向对照：删预打标/seen/跟尾门/运行轮门/折叠取消/dirty 重测/预算上限/视觉标记 均须红", () => {
  const cases = [
    ["pending", `row.setAttribute("data-dshsf-enter", "");`, "", probePending],
    ["seen", `if (key) { if (enterSeenK.has(key)) continue; enterSeenK.add(key); }`, `if (key) { enterSeenK.add(key); }`, probeRemount],
    ["readerGate", `&& writer === WRITER_US && goalKind === "tail" && !navActive;`, ";", probeReader],
    ["runTurn", `if (String(row.getAttribute("data-chat-turn")) !== String(lastRunningTurn)) continue;`, "", probeWrongTurn],
    ["foldCancel", `  for (const row of targets) enterCancelRow(row);\n`, "", probeFoldCancel],
    ["dirty", `    if (enterDirty.has(cur.el)) { enterDirty.delete(cur.el); try { cur.h = Math.max(cur.h, cur.el.scrollHeight); } catch {} }\n`, "", probeDirty],
    ["budget", `let budget = enterRate() * Math.min(dt > 0 ? dt : 0, ENTER_MAX_DT) / 1000;`, "let budget = 1e9;", probeBudget],
    ["vis", `row.setAttribute("data-dshsf-enter-vis", "");\n`, "", probeVis],
  ];
  for (const [tag, from, to, fn] of cases) {
    ok(fn(SRC), "正控应当成立：" + tag);
    const bad = negEnterSrc(tag, from, to);
    eq(fn(bad), false, "负向对照未变红：" + tag);
  }
});

function negZeroEarly(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  T.setState({ enterDuration: 0, followMaxSpeed: 400 });
  const row = enterRow(env, flow, 100, "neg-zero-early");
  T.enterObserve([row]);
  return row.hasAttribute("data-dshsf-enter");
}
function negZeroBudget(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  T.setState({ enterDuration: 0, followMaxSpeed: 400 });
  const row = enterRow(env, flow, 100, "neg-zero-budget");
  T.enterObserve([row]);
  env.advance(16.667);
  T.enterTick(16.667);
  const p = emhPx(row);
  return row.hasAttribute("data-dshsf-enter") && row.hasAttribute("data-dshsf-enter-vis")
    && Number.isFinite(p) && p > 0 && p <= 400 * 16.667 / 1000 + 1e-6 && p < 100;
}
check("负向对照（enterDuration）：0 跳过排队/跳过预算/直接完成 均须红", () => {
  const cases = [
    ["zeroEarly", "if (!gate) continue;", "if (!gate || enterVisMs() === 0) continue;", negZeroEarly],
    ["zeroSkipBudget", "const step = Math.min(budget, Math.max(0, cur.h - cur.p));", "const step = enterVisMs() === 0 ? cur.h : Math.min(budget, Math.max(0, cur.h - cur.p));", negZeroBudget],
    ["zeroInstantDone", "if (cur.p >= cur.h - 0.5) {", "if (enterVisMs() === 0 || cur.p >= cur.h - 0.5) {", negZeroBudget],
  ];
  for (const [tag, from, to, fn] of cases) {
    ok(fn(SRC), "正控应当成立：" + tag);
    const bad = negEnterSrc(tag, from, to);
    eq(fn(bad), false, "负向对照未变红：" + tag);
  }
});

function probeSubBranch(srcPath) {
  const { env, T, runRow } = enterBoot(srcPath);
  const row = subWrap(env, runRow, "neg-s-branch", 40);
  T.enterObserve([row], new Set());
  return row.hasAttribute("data-dshsf-enter");
}
function probeSubRemount(srcPath) {
  const { env, T, runRow } = enterBoot(srcPath);
  const a = subWrap(env, runRow, "neg-s-remount", 40);
  T.enterObserve([a], new Set());
  T.enterAbortAll();
  const b = subWrap(env, runRow, "neg-s-remount", 40);
  T.enterObserve([b], new Set());
  return !b.hasAttribute("data-dshsf-enter");
}
function probeSubBatch(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  const owner = enterRow(env, flow, 200, "neg-s-batch-owner");
  const row = subWrap(env, owner, "neg-s-batch", 40);
  T.enterObserve([row], new Set([owner]));
  return !row.hasAttribute("data-dshsf-enter");
}
function probeSubAnc(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  const owner = enterRow(env, flow, 200, "neg-s-anc-owner");
  owner.setAttribute("data-dshsf-enter", "");
  const row = subWrap(env, owner, "neg-s-anc", 40);
  T.enterObserve([row], new Set());
  return !row.hasAttribute("data-dshsf-enter");
}
function probeSubPrime(srcPath) {
  let seeded = null;
  const { env, T, runRow } = enterBoot(srcPath, (e, f, r) => { seeded = subWrap(e, r, "neg-s-prime", 40); });
  const before = !seeded.hasAttribute("data-dshsf-enter");
  const again = subWrap(env, runRow, "neg-s-prime", 40);
  T.enterObserve([again], new Set());
  return before && !again.hasAttribute("data-dshsf-enter");
}
function probeSubReset(srcPath) {
  const { env, T, runRow } = enterBoot(srcPath);
  T.setState({ followMaxSpeed: 400 });
  const a = subWrap(env, runRow, "neg-s-reset", 40);
  T.enterObserve([a], new Set());
  if (!a.hasAttribute("data-dshsf-enter")) return false;
  a.remove();
  T.setFold(true);
  T.scan();
  env.advance(700);
  T.scan();
  const b = subWrap(env, runRow, "neg-s-reset", 40);
  T.enterObserve([b], new Set());
  return b.hasAttribute("data-dshsf-enter");
}
function probeSubGate(srcPath) {
  const { env, T, runRow } = enterBoot(srcPath);
  T.release("reader");
  const row = subWrap(env, runRow, "neg-s-gate", 40);
  T.enterObserve([row], new Set());
  return !row.hasAttribute("data-dshsf-enter");
}
function probeSubTurn(srcPath) {
  const { env, T, flow } = enterBoot(srcPath);
  const owner = enterRow(env, flow, 200, "neg-s-turn-owner", "1");
  const row = subWrap(env, owner, "neg-s-turn", 40);
  T.enterObserve([row], new Set());
  return !row.hasAttribute("data-dshsf-enter");
}
function probeSubHidden(srcPath) {
  const { env, T, runRow } = enterBoot(srcPath);
  const holder = env.make("div");
  holder.setAttribute("hidden", "");
  runRow.appendChild(holder);
  const row = subWrap(env, holder, "neg-s-hidden", 40);
  T.enterObserve([row], new Set());
  return !row.hasAttribute("data-dshsf-enter");
}
function probeSubFolded(srcPath) {
  const { env, T, runRow } = enterBoot(srcPath);
  runRow.setAttribute("data-dshsf-folded", "");
  const row = subWrap(env, runRow, "neg-s-folded", 40);
  T.enterObserve([row], new Set());
  return !row.hasAttribute("data-dshsf-enter");
}
function probeSubSourceSkip(srcPath) {
  const { env, T, runRow } = enterBoot(srcPath);
  const src = subSource(env, runRow, "neg-s-src", true, 40);
  T.enterObserve([src], new Set());
  return !src.hasAttribute("data-dshsf-enter");
}
check("S7 负向源码对照（二级行）：分支/seen/同批/外层入场/prime/reset/门/轮次/折叠/隐藏/源码在 subcalls 内 均须红", () => {
  const cases = [
    ["subBranch", `if (!row.getAttribute("data-chat-flow-key") && (own || row.hasAttribute("data-inspect-scope"))) {`, `if (false) {`, probeSubBranch],
    ["subSeen", `enterSeenS.add(skey);`, ``, probeSubRemount],
    ["subBatch", `(added && added.has(owner))`, `false`, probeSubBatch],
    ["subAncEnter", `"[data-dshsf-enter], [hidden], [data-dshsf-folded]"`, `"[hidden], [data-dshsf-folded]"`, probeSubAnc],
    ["subPrime", `if (row && row.querySelectorAll) enterObserve(Array.from(row.querySelectorAll(SUBS)));`, ``, probeSubPrime],
    ["subReset", `enterSeenS.clear();`, ``, probeSubReset],
    ["subGate", `const owner = gate && row.closest(ROW);`, `const owner = row.closest(ROW);`, probeSubGate],
    ["subTurn", `if (!owner || String(owner.getAttribute("data-chat-turn")) !== String(lastRunningTurn)) continue;`, `if (!owner) continue;`, probeSubTurn],
    ["subHidden", `"[data-dshsf-enter], [hidden], [data-dshsf-folded]"`, `"[data-dshsf-enter], [data-dshsf-folded]"`, probeSubHidden],
    ["subFolded", `"[data-dshsf-enter], [hidden], [data-dshsf-folded]"`, `"[data-dshsf-enter], [hidden]"`, probeSubFolded],
    ["subSrcSubcalls", `const wrap = own || row.closest("[data-subcalls]") !== null ? null : row.closest("[data-chat-call-id]");`, `const wrap = own ? null : row.closest("[data-chat-call-id]");`, probeSubSourceSkip],
  ];
  for (const [tag, from, to, fn] of cases) {
    ok(fn(SRC), "正控应当成立：" + tag);
    const bad = negEnterSrc(tag, from, to);
    eq(fn(bad), false, "负向对照未变红：" + tag);
  }
});

/* ===== think-window-follow（修法 A/B）：小窗首帧 snap 与展开高度预算 ===== */
function winBoot(srcPath) {
  const env = load(srcPath || SRC, HOOK2);
  makeScene(env, { scrollHeight: 600, clientHeight: 600 });
  return { env, T: env.win.__sf };
}
function winBody(env, h, sh, ch) {
  const w = env.make("div");
  w._rect = { top: 0, bottom: h, left: 0, right: 800, width: 800, height: h, x: 0, y: 0 };
  w.scrollHeight = sh; w.clientHeight = ch;
  env.body.appendChild(w);
  return w;
}
function windowASnap(srcPath) {
  const { env, T } = winBoot(srcPath);
  const w = winBody(env, 200, 1000, 200);
  w.setAttribute("data-dshsf-window", "reasoning");
  T.wireWindow(w);
  T.ensureTickLoop();
  env.pump(2);
  const lockedBefore = T.winOf(w).snapped === true;
  const topBefore = w.scrollTop;
  T.setActive(w);
  T.ensureTickLoop();
  env.pump(3);
  return !lockedBefore && topBefore === 0 && T.winOf(w).snapped === true && Math.abs(w.scrollTop - 800) <= 0.5;
}
check("TWA1 修法 A：非 active 窗不锁 snapped，认领 activeWindow 后首帧 snap 到窗尾", () => {
  ok(windowASnap(SRC), "正控应成立：active 认领后应 snap 到 800");
});
const A_HEAD = "    if (el === activeWindow && st.snapped !== true) {";
const A_INNER = "      if (st.writer === \"us\" && max > 0.5 && el.scrollTop < max - 0.5) {";
function thinkNeg(tag, pairs) {
  let out = SRC_TEXT;
  for (const [from, to] of pairs) {
    ok(out.includes(from), "负向对照构造失败：" + tag + " 找不到 " + from.slice(0, 60));
    out = out.split(from).join(to);
  }
  const p = TMP + "/neg-think-" + tag + "-" + sha8 + ".js";
  writeFileSync(p, out);
  return p;
}
check("TWA2 负向对照：非 active 先锁 snapped 再判 active ⇒ 认领后不再 snap，必须变红", () => {
  const neg = thinkNeg("snap", [
    [A_HEAD, "    if (st.snapped !== true) {"],
    [A_INNER, "      if (st.writer === \"us\" && el === activeWindow && max > 0.5 && el.scrollTop < max - 0.5) {"],
  ]);
  eq(windowASnap(neg), false, "负向对照未变红：非 active 锁定后仍能 snap");
});
function windowBOpen(srcPath) {
  const { env, T } = winBoot(srcPath);
  T.setState({ animations: true, windowHeight: 360, followMaxSpeed: 240 });
  T.setAllowAnim(true);
  const w = winBody(env, 360, 600, 200);
  const timers0 = env.timerCount();
  T.tagThinkWindow(w);
  const init = { ds: w.dataset.dshsfH, max: w.style.maxHeight, h0: w.style.getPropertyValue("--dshsf-h0"),
    win: w.getAttribute("data-dshsf-window"), opening: T.winOf(w).opening, raf: env.rafPending(),
    timers: env.timerCount() - timers0 };
  env.pump(20, 16.667);
  const after = { ds: w.dataset.dshsfH, max: w.style.maxHeight, raf: env.rafPending() };
  const css = T.cssText();
  const revealRule = "html[data-dshsf-anim] [data-dshsf-reveal]{animation:dshsf-body-in .26s var(--ds-ease-out,cubic-bezier(.2,.8,.2,1)) backwards;overflow:hidden}";
  const winRule = "html[data-dshsf-anim] [data-dshsf-window]:not([data-dshsf-closing]){animation:dshsf-body-in .26s var(--ds-ease-out,cubic-bezier(.2,.8,.2,1)) backwards}";
  return { init, after, cssOk: css.includes(revealRule) && css.includes(winRule),
    ok: init.ds === "360" && init.max === "360px" && init.h0 === "360px" && init.win === "reasoning"
      && init.opening === undefined && init.raf > 0 && init.timers === 0
      && after.ds === "360" && after.max === "360px" && after.raf === 0
      && css.includes(revealRule) && css.includes(winRule) };
}
check("TWB1' 一次性展开声明式：tag 即设目标高/h0/内联 maxHeight（无 opening/无 JS 逐帧长高/无定时器），唤醒保留且 CSS 复用工具 reveal 规则", () => {
  const r = windowBOpen(SRC);
  console.log("    B " + JSON.stringify({ init: r.init, after: r.after, cssOk: r.cssOk }));
  ok(r.ok, "声明式展开/唤醒/CSS 复用未达预期：" + JSON.stringify({ init: r.init, after: r.after, cssOk: r.cssOk }));
});
check("TWB2' 负向对照：tag 写 --dshsf-h0 改回退役的 --dshsf-hw ⇒ CSS 目标高缺失，必须变红", () => {
  const neg = thinkNeg("winh0", [['body.style.setProperty("--dshsf-h0", h + "px");', 'body.style.setProperty("--dshsf-hw", h + "px");']]);
  eq(windowBOpen(neg).ok, false, "负向对照未变红：缺 --dshsf-h0 仍通过");
});
check("TWB3' 负向对照：去掉 tagThinkWindow 的 ensureTickLoop 唤醒 ⇒ 首帧未排帧，必须变红", () => {
  const neg = thinkNeg("winwake", [["  if (budgetOn) ensureTickLoop();", "  if (budgetOn) void 0;"]]);
  eq(windowBOpen(neg).ok, false, "负向对照未变红：去掉唤醒后仍排帧");
});
function windowGateProbe(animations, reduced) {
  const { env, T } = winBoot();
  env.setReduced(reduced);
  T.setState({ animations, windowHeight: 360, followMaxSpeed: 240 });
  T.setAllowAnim(true);
  const w = winBody(env, 360, 600, 200);
  T.tagThinkWindow(w);
  return { ds: w.dataset.dshsfH, max: w.style.maxHeight, h0: w.style.getPropertyValue("--dshsf-h0"), opening: T.winOf(w).opening, raf: env.rafPending() };
}
check("TWB4 门控：animations=false / prefers-reduced-motion 不做展开动画（初值直达目标、无 opening 状态、不额外唤醒）", () => {
  for (const [name, animations, reduced] of [["animations=false", false, false], ["reduced-motion", true, true]]) {
    const r = windowGateProbe(animations, reduced);
    console.log("    gate " + name + " " + JSON.stringify(r));
    eq(r.ds, "360", name + " 应保持现状：dataset 直达实测目标");
    eq(!r.max, true, name + " 不得写内联 maxHeight");
    eq(r.h0, "360px", name + " --dshsf-h0 仍为目标高（门控不靠缺变量）");
    eq(r.opening, undefined, name + " 不得有 opening 状态");
    eq(r.raf, 0, name + " 不得为展开预算额外唤醒帧循环");
  }
});
function windowBLinear(srcPath) {
  const { env, T } = winBoot(srcPath);
  T.setState({ animations: true, windowHeight: 360, followMaxSpeed: 240 });
  T.setAllowAnim(true);
  const budget = 240 * 16.667 / 1000;
  // A. 一次性 tag 后内容大幅长高：首帧必须线性限速（expStep 会跳到约 15.6px）
  const w1 = winBody(env, 100, 100, 100);
  T.tagThinkWindow(w1);
  w1.scrollHeight = 200;
  env.pump(1, 16.667);
  const bigDelta = Number(w1.dataset.dshsfH) - 100;
  // B. 连续每帧 +2px：线性 cap(4px) > 2px，应每帧追平 want（expStep 会滞后累积）
  const w2 = winBody(env, 100, 100, 100);
  T.tagThinkWindow(w2);
  let prev = Number(w2.dataset.dshsfH), maxLag = 0, stepsOk = true;
  for (let i = 0; i < 40; i += 1) {
    w2.scrollHeight += 2;
    env.pump(1, 16.667);
    const ds = Number(w2.dataset.dshsfH);
    if (!(ds - prev > 0) || ds - prev > 2.06) stepsOk = false;
    prev = ds;
    maxLag = Math.max(maxLag, Math.abs(w2.scrollHeight - ds));
  }
  const cont = { ds: prev, want: w2.scrollHeight, maxLag, stepsOk, h0: w2.style.getPropertyValue("--dshsf-h0"), max: w2.style.maxHeight };
  // C. 收缩仍走 expStep：内容变矮 100px，首帧缩量必须大于线性预算
  const w3 = winBody(env, 200, 200, 100);
  T.tagThinkWindow(w3);
  w3.scrollHeight = 100;
  env.pump(1, 16.667);
  const shrinkStep = 200 - Number(w3.dataset.dshsfH);
  return { budget, bigDelta, cont, shrinkStep,
    ok: bigDelta > 0 && bigDelta <= budget + 0.06
      && cont.stepsOk && cont.maxLag <= 0.5 && Math.abs(cont.ds - cont.want) <= 0.5
      && cont.h0 === cont.max && parseFloat(cont.max) === cont.ds
      && shrinkStep > budget + 0.06 };
}
check("TWB5 R1：一次性展开后长高按 speedValue 线性限速（大幅长高首帧 ≤ 预算、连续 +2px 每帧追平），收缩仍走 expStep", () => {
  const r = windowBLinear(SRC);
  console.log("    linear " + JSON.stringify(r));
  ok(r.ok, "线性长高/收缩保留未达预期：" + JSON.stringify(r));
});
check("TWB5 负向对照：长高改回 expStep ⇒ 首帧超速/连续增长滞后，必须变红", () => {
  const neg = thinkNeg("winlinear", [["want > cur ? Math.min(want - cur, speedValue() * dt / 1000)", "want > cur ? expStep(want - cur, dt)"]]);
  eq(windowBLinear(neg).ok, false, "负向对照未变红：长高改回 expStep 仍通过");
});
/* ===== wheel-rearm：向上滚轮先到、位移未落地时不被误 rearm 拉回（500ms 采样窗 + 官方 25px 容差） ===== */
const WHEEL_UP = (sc) => ({ type: "wheel", deltaY: -120, deltaX: 0, target: sc });
function wheelBoot(src) {
  const env = load(src, HOOK);
  const { scroller, T } = baseline(env);
  return { env, scroller, T, floor: floorOf(scroller) };
}
function wheelUpFirst(src, ev) {
  const b = wheelBoot(src);
  const w0 = b.env.gate.scrollWrites;
  b.T.noteScrollIntent(ev(b.scroller));
  b.env.pump(1);
  const g = b.T.get();
  return { ...b, w0, writer: g.writer, goal: g.goalKind, top: b.scroller.scrollTop, writes: b.env.gate.scrollWrites - w0, raf: b.env.rafPending() };
}
function wheelGapAfterWindow(src, gap) {
  const b = wheelBoot(src);
  b.T.noteScrollIntent(WHEEL_UP(b.scroller));
  b.env.pump(1);
  b.env.protoSet(b.scroller, b.floor - gap);
  const w0 = b.env.gate.scrollWrites;
  for (let i = 0; i < 40; i += 1) b.env.pump(1);
  const g = b.T.get();
  return { ...b, w0, writer: g.writer, goal: g.goalKind, top: b.scroller.scrollTop, writes: b.env.gate.scrollWrites - w0 };
}
function readerMid(src) {
  const env = load(src, HOOK);
  const { scroller, T } = baseline(env);
  const floor = floorOf(scroller);
  T.noteScrollIntent({ type: "wheel", deltaY: 120, deltaX: 0, target: scroller });
  env.protoSet(scroller, floor - 1000);
  env.pump(1);
  return { env, scroller, T, floor, top: scroller.scrollTop };
}
check("W1 向上滚轮/PageUp 先到一帧（位移未落地）⇒ 仍读者、不回底、零写，挂起窗内保持帧循环", () => {
  const cases = [
    ["wheel-up", WHEEL_UP],
    ["PageUp", (sc) => ({ type: "keydown", key: "PageUp", target: sc })],
  ];
  for (const [name, ev] of cases) {
    const r = wheelUpFirst(SRC, ev);
    console.log("    W1 " + name + " writer=" + r.writer + " top=" + r.top + " floor=" + r.floor + " 写=" + r.writes + " raf=" + r.raf);
    eq(r.writer, "reader", name + "：位移未落地时不得被 rearm 拉回");
    eq(r.goal, "none", name + "：交权后目标应为 none");
    eq(r.top, r.floor, name + "：首帧位置不得被拉回底部");
    eq(r.writes, 0, name + "：首帧不得有程序化写");
    ok(r.raf > 0, name + "：500ms 挂起窗内应保持帧循环");
    r.env.protoSet(r.scroller, r.floor - 120);
    const w1 = r.env.gate.scrollWrites;
    r.env.pump(30);
    console.log("      → 上滑后 writer=" + r.T.get().writer + " top=" + r.scroller.scrollTop + " 写=" + (r.env.gate.scrollWrites - w1));
    eq(r.T.get().writer, "reader", name + "：位移到达后应保持读者");
    ok(Math.abs(r.scroller.scrollTop - (r.floor - 120)) <= 0.5, name + "：上滑位置必须保持");
    eq(r.env.gate.scrollWrites - w1, 0, name + "：pump 期间不得有插件程序化写");
  }
});
check("W2 挂起期间真实 scroll 回到离底 ≤0.5px（0.4px）⇒ 立即接回；0.8px 不接回", () => {
  const r = wheelUpFirst(SRC, WHEEL_UP);
  r.env.protoSet(r.scroller, r.floor - 0.4);
  const g = r.T.get();
  console.log("    W2 scroll 回离底 0.4px → writer=" + g.writer + " goal=" + g.goalKind);
  eq(g.writer, "us", "真实 scroll 回到离底 ≤0.5px 时应立即接回跟随（不得被挂起窗挡住）");
  eq(g.goalKind, "tail", "接回后目标应回到尾");
  const stay = wheelUpFirst(SRC, WHEEL_UP);
  stay.env.protoSet(stay.scroller, stay.floor - 0.8);
  const sg = stay.T.get();
  console.log("    W2 scroll 回离底 0.8px → writer=" + sg.writer + " goal=" + sg.goalKind);
  eq(sg.writer, "reader", "真实 scroll 只回到离底 0.8px（>0.5px）不得触发接回（0.5px 容差已收回）");
});
check("W3 窗口到期采样：离底 25px（≤25）恢复跟随，26px（>25）保持读者", () => {
  const a = wheelGapAfterWindow(SRC, 25);
  const b = wheelGapAfterWindow(SRC, 26);
  console.log("    W3 25px writer=" + a.writer + " goal=" + a.goal + " top=" + a.top + " 写=" + a.writes);
  console.log("      26px writer=" + b.writer + " goal=" + b.goal + " top=" + b.top + " 写=" + b.writes);
  eq(a.writer, "us", "离底 25px 到期应恢复跟随（官方 25px 容差）");
  eq(a.goal, "tail", "恢复后目标应为尾");
  eq(b.writer, "reader", "离底 26px 到期应保持读者");
  eq(b.goal, "none", "离底 26px 目标应为 none");
  ok(Math.abs(b.top - (b.floor - 26)) <= 0.5, "离底 26px 应停在原地");
  eq(b.writes, 0, "离底 >25px 不得有程序化写");
});
check("W4 底部向下滚轮仍照常保持跟随（挂起不误伤）", () => {
  const env = load(SRC, HOOK);
  const { scroller, T } = baseline(env);
  const floor = floorOf(scroller);
  T.noteScrollIntent({ type: "wheel", deltaY: 120, deltaX: 0, target: scroller });
  env.pump(2);
  let g = T.get();
  console.log("    W4 向下滚轮 writer=" + g.writer + " goal=" + g.goalKind + " top=" + scroller.scrollTop);
  eq(g.writer, "us", "底部向下滚轮必须照旧接回跟随");
  eq(g.goalKind, "tail", "底部向下滚轮目标应为尾");
  ok(Math.abs(scroller.scrollTop - floor) <= 0.5, "底部向下滚轮不得改变位置");
  scroller.scrollHeight += 400;
  for (let i = 0; i < 120; i += 1) { T.ensureTickLoop(); env.pump(1); }
  ok(floorOf(scroller) - scroller.scrollTop <= 1, "接回后内容长高应继续贴底");
});
check("W5 输入前已是读者：500ms 窗口到期只解闩不抢", () => {
  const r = readerMid(SRC);
  eq(r.T.get().writer, "reader", "前置应为读者态");
  r.T.noteScrollIntent({ type: "wheel", deltaY: -120, deltaX: 0, target: r.scroller });
  r.env.pump(1);
  const top0 = r.scroller.scrollTop, w0 = r.env.gate.scrollWrites;
  r.env.pump(40);
  const g = r.T.get();
  console.log("    W5 先读者 → writer=" + g.writer + " top=" + r.scroller.scrollTop + " 写=" + (r.env.gate.scrollWrites - w0));
  eq(g.writer, "reader", "输入前已是读者，窗口到期不得被拉回跟随");
  ok(Math.abs(r.scroller.scrollTop - top0) <= 0.5, "读者位置必须保持");
  eq(r.env.gate.scrollWrites - w0, 0, "读者态不得有程序化写");
});
const UP_LATCH = '    if (up) { rearmBlockTop = sc.scrollTop; rearmBlockUntil = performance.now() + 500; rearmRestore = wasFollowing ? 2 : 0; }   // 向上输入：500ms 采样窗（2=25px）';
check("W6 负向对照：删向上输入挂起 ⇒ wheel-up 首帧被拉回；25px 容差退回 0.5px ⇒ 25px 边界红", () => {
  const bad = negEnterSrc("wheel-latch", UP_LATCH, "    // neg: 去掉向上输入挂起");
  const first = wheelUpFirst(bad, WHEEL_UP);
  console.log("    NEG latch writer=" + first.writer + " top=" + first.top + " floor=" + first.floor);
  eq(first.writer, "us", "删挂起后 wheel-up 首帧应已被 rearm（对照没红）");
  const bad25 = negEnterSrc("wheel-25", "floor - top0 <= NEAR_BOTTOM_PX", "floor - top0 <= 0.5");
  const b = wheelGapAfterWindow(bad25, 25);
  console.log("    NEG 25px writer=" + b.writer + " top=" + b.top + " floor=" + b.floor);
  eq(b.writer, "reader", "容差退回 0.5px 后离底 25px 不得恢复（对照没红）");
});

console.log("probe-follow: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
