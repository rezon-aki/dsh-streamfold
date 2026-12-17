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
/* 追加 hook：窗口高度唤醒判据要调真实的 setSettings / rootVars（模块作用域，COOK 未导出） */
const HOOK2 = HOOK + "\nwindow.__sf.settings = { set: setSettings, vars: rootVars };";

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

console.log("probe-follow: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
