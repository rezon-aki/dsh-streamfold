/**
 * probe-issue8.mjs — GitHub #8：Windows 中键自动滚动（按住中键拖动）被跟尾拉回。
 *
 * 根因：输入层只认 wheel/touchstart/touchmove/keydown，中键自动滚动一个都不产生 ⇒ writer 仍是我方、
 *   goal=tail，帧循环每帧把 scrollTop 写回底部，读者松手就看到视图慢慢滑回去。
 * 修复：window 输入层加只认 button===1 的 pointerdown/mousedown，落在主滚动容器内 ⇒ release("reader")。
 *   不对所有 pointerdown 撒手（那会拆掉"点开折叠行 = 我要读这一处"的 hold 语义）。
 *
 * 夹具：harness 的 window.addEventListener 是空实现，不能靠真实派发；这里追加 HOOK 导出 onMiddleDown 直接调。
 * 用法：node test/gates/probe-issue8.mjs <client.js>（缺参退 2）
 * 时序（verifier-1 真红点）：中键按下后**下一帧**才滚屏——按下与位移之间空过一帧，此刻位置还在 floor，
 *   读者分支的「落末端」不得把写权接回（rearmBlockTop 闩），否则位移到达后帧循环把位置写回底。
 * 判据①c（回归）：底部按 End/PageDown/滚轮向下/滚动条（无位移）不得被闩误伤 ⇒ 仍接回跟随、长高贴底。
 * 负向对照：源码去掉撒手 ⇒ ① 变红（视图被拉回底部）；去掉交权闩 ⇒ ①b 变红；闩改按 reason 设 ⇒ ①c 变红。
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-issue8.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const SRC_TEXT = readFileSync(SRC, "utf8");
const sha8 = createHash("sha256").update(SRC_TEXT).digest("hex").slice(0, 8);
const TMP = process.env.SF_TMP || resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", ".scratch", "verify", "tmp");
mkdirSync(TMP, { recursive: true });
console.log("probe-issue8 target=" + SRC + " sha8=" + sha8);
/* 追加 hook：onMiddleDown 是模块作用域（未导出），探针直接调它（同 probe-follow 的 HOOK2 做法） */
const HOOK2 = HOOK + "\nwindow.__sf.middle = (e) => onMiddleDown(e);\nwindow.__sf.blockRelease = () => onBlockRelease();";

const floorOf = (s) => Math.max(0, s.scrollHeight - s.clientHeight);
const midDown = (T, target, button = 1) => T.middle({ type: "pointerdown", button, target });

/* 贴底跟随态：先在底部，rearm 接回跟尾（writer=us / goal=tail） */
function following(env) {
  const { scroller } = makeScene(env);
  const T = env.win.__sf;
  env.protoSet(scroller, floorOf(scroller));   // 先贴底：首帧认领容器时在末端才接得住吸附
  T.rearm();
  T.ensureTickLoop();
  env.pump(3);                                 // 帧循环认领容器并稳定在尾部（writer=us / goal=tail）
  return { scroller, T };
}

let fails = 0;
function check(name, fn) {
  try { fn(); console.log("  PASS  " + name); }
  catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); }
}
function eq(a, b, msg) { if (a !== b) throw new Error((msg || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, msg) { if (!c) throw new Error(msg || "断言失败"); }

/* 判据①（#8 本体）：中键按下 ⇒ 交权读者；随后原生上滚，多数帧后位置不动、零程序化写 */
function middleReleases(env) {
  const { scroller, T } = following(env);
  const floor = floorOf(scroller);
  const w0 = T.get().writer;
  midDown(T, scroller);
  const after = T.get().writer;
  env.protoSet(scroller, floor - 300);       // 读者用中键自动滚动往上带 300px（原生写，不经 JS 写层）
  const top0 = scroller.scrollTop;
  const writes0 = env.gate.scrollChanges;
  T.ensureTickLoop();                        // 真实页面里原生写会经 onMainScroll 唤醒帧循环；夹具手动唤醒，两态同等对待
  env.pump(60);                              // 一秒钟的跟随帧
  return { w0, after, top0, top: scroller.scrollTop, floor, writes: env.gate.scrollChanges - writes0, goal: T.get().goalKind };
}

check("① 中键落在主容器内 ⇒ 交权读者，原生上滚后不被拉回、零程序化写", () => {
  const env = load(SRC, HOOK2); const r = middleReleases(env);
  console.log("    ① writer " + r.w0 + "→" + r.after + " top=" + r.top0 + "→" + r.top + " floor=" + r.floor + " 写=" + r.writes + " goal=" + r.goal);
  eq(r.w0, "us", "前置应为跟随态（writer=us）");
  eq(r.after, "reader", "中键按下必须立刻交权读者（否则帧循环每帧写回底）");
  ok(Math.abs(r.top - r.top0) <= 0.5, "松手位置必须保持：top=" + r.top + "（应 ≈" + r.top0 + "）");
  eq(r.writes, 0, "读者态不得有程序化写");
});

/* 判据①b（#8 真红点：时序）：中键按下后**下一帧**才滚屏。按下与位移之间先空过一帧，
 *   此刻位置还在 floor；读者分支的「落末端」不许把写权接回去，位移到达后视图停在原地、零写。 */
function lateScroll(env, fire) {
  const { scroller, T } = following(env);
  const floor = floorOf(scroller);
  const w0 = T.get().writer;
  fire(T, scroller);
  const after = T.get().writer;
  env.pump(2);                               // 关键：先让读者分支在"还在 floor"的这一刻跑过
  env.protoSet(scroller, floor - 300);       // 拖动/自动滚屏的位移（原生写）
  const top0 = scroller.scrollTop;
  const writes0 = env.gate.scrollChanges;
  T.ensureTickLoop();
  env.pump(60);
  return { w0, after, top0, top: scroller.scrollTop, floor, writes: env.gate.scrollChanges - writes0, writer: T.get().writer };
}
const middleReleasesLate = (env) => lateScroll(env, (T, sc) => midDown(T, sc));

check("①b 中键按下后空过一帧再滚屏 ⇒ 仍不接回、松手位置不动、零程序化写", () => {
  const env = load(SRC, HOOK2); const r = middleReleasesLate(env);
  console.log("    ①b writer " + r.w0 + "→" + r.after + "→" + r.writer + " top=" + r.top0 + "→" + r.top + " floor=" + r.floor + " 写=" + r.writes);
  eq(r.w0, "us", "前置应为跟随态（writer=us）");
  eq(r.after, "reader", "中键按下必须立刻交权读者");
  eq(r.writer, "reader", "空过一帧后仍须是读者（被「落末端」接回 ⇒ #8 未修）");
  ok(Math.abs(r.top - r.top0) <= 0.5, "松手位置必须保持：top=" + r.top + "（应 ≈" + r.top0 + "）");
  eq(r.writes, 0, "读者态不得有程序化写");
});

/* 判据②b：同一时序场景里滚回底部（protoSet 产生 scroll 事件）⇒ 接回跟随、长高继续贴底。 */
check("②b 时序场景滚回 floor ⇒ 接回跟随、长高继续贴底", () => {
  const env = load(SRC, HOOK2); const { scroller, T } = following(env);
  const floor = floorOf(scroller);
  midDown(T, scroller);
  env.pump(2);                               // 空过一帧（闩生效中）
  env.protoSet(scroller, floor - 300);
  env.pump(5);
  eq(T.get().writer, "reader", "前置：中键后应为读者态");
  env.protoSet(scroller, floor);             // 读者把视图滚回底部
  env.pump(5);
  eq(T.get().writer, "us", "落到底部必须接回跟随");
  scroller.scrollHeight += 400;              // 接回后内容长高 ⇒ 继续贴底
  for (let f = 0; f < 120; f += 1) { T.ensureTickLoop(); env.pump(1); }
  ok(Math.abs(floorOf(scroller) - scroller.scrollTop) <= 1, "接回后长高应继续贴底：gap=" + (floorOf(scroller) - scroller.scrollTop));
});

/* 判据①c（回归：闩只给中键，不许误伤无位移的向下输入）：已在底部时按 End/PageDown/滚轮向下/点滚动条 ——
 *   没有位移可解闩；下一帧必须照旧接回跟随，内容长高继续贴底（若按 release reason 设闩 ⇒ 卡成 reader、gap 一路涨）。 */
function bottomInputStaysFollowing(env, mk) {
  const { scroller, T } = following(env);
  T.noteScrollIntent(mk(scroller));
  env.pump(2);
  const w = T.get().writer;
  scroller.scrollHeight += 400;              // 接回后内容长高
  for (let f = 0; f < 120; f += 1) { T.ensureTickLoop(); env.pump(1); }
  return { w, gap: floorOf(scroller) - scroller.scrollTop, floor: floorOf(scroller) };
}

check("①c 底部无位移的 End/PageDown/滚轮向下 ⇒ 仍跟随、长高继续贴底（闩不误伤）", () => {
  const cases = [
    ["End", (sc) => ({ type: "keydown", key: "End", target: sc })],
    ["PageDown", (sc) => ({ type: "keydown", key: "PageDown", target: sc })],
    ["wheel-down", (sc) => ({ type: "wheel", deltaY: 40, deltaX: 0, target: sc })],
  ];
  for (const [name, mk] of cases) {
    const env = load(SRC, HOOK2); const r = bottomInputStaysFollowing(env, mk);
    console.log("    ①c " + name + " writer=" + r.w + " gap=" + r.gap);
    eq(r.w, "us", name + "：底部无位移的输入不得把写权留在读者（闩误伤跟随）");
    ok(r.gap <= 1, name + "：接回后长高必须继续贴底（gap=" + r.gap + "）");
  }
});

/* 判据①d/①e（touchfix）：触摸按下 / 滚动条按下后**隔一帧**才拖动 —— 手指或滚动条的第一像素还没到，
 *   读者分支不许把写权收回，否则整个拖动手势被逐帧写回底（0.7.15 同样存在）。 */
check("①d touchstart 后隔一帧才拖动 ⇒ 仍读者、位置不动、零写", () => {
  const env = load(SRC, HOOK2); const r = lateScroll(env, (T, sc) => T.noteScrollIntent({ type: "touchstart", target: sc }));
  console.log("    ①d writer " + r.w0 + "→" + r.after + "→" + r.writer + " top=" + r.top0 + "→" + r.top + " 写=" + r.writes);
  eq(r.after, "reader", "触摸按下必须立刻交权读者");
  eq(r.writer, "reader", "隔一帧后仍须是读者（触摸闩没生效 ⇒ 被「落末端」接回，拖动被写回底）");
  ok(Math.abs(r.top - r.top0) <= 0.5, "拖动位置必须保持：top=" + r.top);
  eq(r.writes, 0, "读者态不得有程序化写");
});

check("①e 滚动条按下后隔一帧才拖动 ⇒ 仍读者、位置不动、零写", () => {
  const env = load(SRC, HOOK2); const r = lateScroll(env, (T, sc) => T.noteScrollIntent({ type: "pointerdown", button: 0, target: sc }));
  console.log("    ①e writer " + r.w0 + "→" + r.after + "→" + r.writer + " top=" + r.top0 + "→" + r.top + " 写=" + r.writes);
  eq(r.after, "reader", "滚动条按下必须立刻交权读者");
  eq(r.writer, "reader", "隔一帧后仍须是读者（滚动条闩没生效 ⇒ 被「落末端」接回）");
  ok(Math.abs(r.top - r.top0) <= 0.5, "拖动位置必须保持：top=" + r.top);
  eq(r.writes, 0, "读者态不得有程序化写");
});

/* 判据①j（#8 不被抬指解闩打断）：Windows 中键自动滚动在松开中键后仍在滚 ⇒ pointerup 不得清中键闩。 */
check("①j 中键按下后抬指 ⇒ 闩仍在、仍读者、不被接回", () => {
  const env = load(SRC, HOOK2); const { scroller, T } = following(env);
  const floor = floorOf(scroller);
  midDown(T, scroller);
  T.blockRelease();                        // 松开中键（自动滚动模式仍在）
  env.pump(2);
  eq(T.get().writer, "reader", "中键闩不该被 pointerup 解（否则抬指后鼠标一动就被写回底）");
  env.protoSet(scroller, floor - 300);
  const top0 = scroller.scrollTop;
  const writes0 = env.gate.scrollChanges;
  T.ensureTickLoop(); env.pump(60);
  console.log("    ①j writer=" + T.get().writer + " top=" + top0 + "→" + scroller.scrollTop + " 写=" + (env.gate.scrollChanges - writes0));
  eq(T.get().writer, "reader", "抬指后拖动也必须仍是读者");
  ok(Math.abs(scroller.scrollTop - top0) <= 0.5, "位置必须保持：top=" + scroller.scrollTop);
  eq(env.gate.scrollChanges - writes0, 0, "读者态不得有程序化写");
});

/* 判据①f（R3）：只是轻点、没有拖动 ⇒ 400ms 后自动解闩，仍在底部就恢复跟随（不许永久卡死）。 */
function lightTapThenWait(env, mk) {
  const { scroller, T } = following(env);
  T.noteScrollIntent(mk(scroller));
  env.pump(2);
  const during = T.get().writer;
  for (let f = 0; f < 40; f += 1) { T.ensureTickLoop(); env.pump(1, 16.7); }   // ≈670ms > 400ms 超时
  const w = T.get().writer;
  scroller.scrollHeight += 400;              // 恢复后内容长高
  for (let f = 0; f < 120; f += 1) { T.ensureTickLoop(); env.pump(1); }
  return { during, w, gap: floorOf(scroller) - scroller.scrollTop };
}

/* ①g（R2）：按住滚动条 >400ms 不拖、再拖 —— 滚动条闩常驻到抬指，拖动不被写回。 */
function barHoldThenDrag(env) {
  const { scroller, T } = following(env);
  const floor = floorOf(scroller);
  T.noteScrollIntent({ type: "pointerdown", button: 0, target: scroller });
  for (let f = 0; f < 40; f += 1) { T.ensureTickLoop(); env.pump(1, 16.7); }   // ≈670ms：按住不拖（超过 400ms）
  const held = T.get().writer;
  env.protoSet(scroller, floor - 300);   // 抬指前的拖动
  const top0 = scroller.scrollTop;
  const writes0 = env.gate.scrollChanges;
  T.ensureTickLoop();
  env.pump(60);
  return { held, top0, top: scroller.scrollTop, writes: env.gate.scrollChanges - writes0, writer: T.get().writer };
}

check("①g 滚动条按住 >400ms 再拖 ⇒ 仍读者、位置不动、零写", () => {
  const r = barHoldThenDrag(load(SRC, HOOK2));
  console.log("    ①g held=" + r.held + " writer=" + r.writer + " top=" + r.top0 + "→" + r.top + " 写=" + r.writes);
  eq(r.held, "reader", "按住滚动条期间必须是读者（常驻闩）");
  eq(r.writer, "reader", "隔了 >400ms 再拖也必须仍是读者（超时闩会把写权接回）");
  ok(Math.abs(r.top - r.top0) <= 0.5, "拖动位置必须保持：top=" + r.top);
  eq(r.writes, 0, "读者态不得有程序化写");
});

/* ①h（R3）：读者停在中途轻点 —— 到期只解闩，不许把人拉回底。 */
function midTap(env) {
  const { scroller, T } = following(env);
  T.noteScrollIntent({ type: "wheel", deltaY: -120, deltaX: 0, target: scroller });   // 读者上滚（wheel 不设闩）
  env.protoSet(scroller, floorOf(scroller) - 1000);
  env.pump(5);
  const top0 = scroller.scrollTop;
  T.noteScrollIntent({ type: "touchstart", target: scroller });   // 停在中途轻点
  const writes0 = env.gate.scrollChanges;
  for (let f = 0; f < 40; f += 1) { T.ensureTickLoop(); env.pump(1, 16.7); }   // ≈670ms > 400ms
  return { top0, top: scroller.scrollTop, writer: T.get().writer, writes: env.gate.scrollChanges - writes0 };
}

check("①h 停在中途轻点（touch）⇒ 400ms 后仍读者、不被拉回底", () => {
  const r = midTap(load(SRC, HOOK2));
  console.log("    ①h writer=" + r.writer + " top=" + r.top0 + "→" + r.top + " 写=" + r.writes);
  eq(r.writer, "reader", "中途轻点到期后必须仍是读者（闩只解，不接回）");
  ok(Math.abs(r.top - r.top0) <= 0.5, "中途读者不得被拉回底：top=" + r.top);
  eq(r.writes, 0, "读者态不得有程序化写");
});

/* ①i（R2/R3）：滚动条点一下不拖 —— 抬指后仍在底部 ⇒ 恢复跟随。 */
function barTapRelease(env) {
  const { scroller, T } = following(env);
  T.noteScrollIntent({ type: "pointerdown", button: 0, target: scroller });
  env.pump(2);
  const during = T.get().writer;
  T.blockRelease();                     // window pointerup（夹具的 window.addEventListener 是空实现，直接调处理函数）
  env.pump(2);
  const w = T.get().writer;
  scroller.scrollHeight += 400;
  for (let f = 0; f < 240; f += 1) { T.ensureTickLoop(); env.pump(1); }
  return { during, w, gap: floorOf(scroller) - scroller.scrollTop };
}

check("①i 滚动条点一下不拖 ⇒ 抬指后恢复跟随、长高继续贴底", () => {
  const r = barTapRelease(load(SRC, HOOK2));
  console.log("    ①i during=" + r.during + " afterUp=" + r.w + " gap=" + r.gap);
  eq(r.during, "reader", "按住滚动条期间应为读者（常驻闩）");
  eq(r.w, "us", "抬指后仍停在底部 ⇒ 必须恢复跟随（常驻闩没解）");
  ok(r.gap <= 1, "恢复后长高必须继续贴底（gap=" + r.gap + "）");
});

check("①f 轻点未拖（touchstart）⇒ 400ms 后自动恢复跟随、长高继续贴底", () => {
  const cases = [["touchstart", (sc) => ({ type: "touchstart", target: sc })]];
  for (const [name, mk] of cases) {
    const env = load(SRC, HOOK2); const r = lightTapThenWait(env, mk);
    console.log("    ①f " + name + " during=" + r.during + " after670ms=" + r.w + " gap=" + r.gap);
    eq(r.during, "reader", name + "：按下后应先交权读者（闩生效）");
    eq(r.w, "us", name + "：400ms 后仍停在底部 ⇒ 必须自动恢复跟随（闩没解）");
    ok(r.gap <= 1, name + "：恢复后长高必须继续贴底（gap=" + r.gap + "）");
  }
});

/* 判据①f'（touchfix R3 返修）：流式中轻点 —— 内容一直在长高（floor 一直在涨），
 *   「仍在底部」永远不成立；到期恢复改按「交权时在跟尾 + 位置没动」判 ⇒ 必须恢复跟随。 */
function streamingTapThenWait(env) {
  const { scroller, T } = following(env);
  T.noteScrollIntent({ type: "touchstart", target: scroller });
  env.pump(2);
  const during = T.get().writer;
  for (let f = 0; f < 40; f += 1) {          // ≈670ms，期间流式长高：floor 一直离开交权位置
    scroller.scrollHeight += 5;
    T.ensureTickLoop(); env.pump(1, 16.7);
  }
  const w = T.get().writer;
  scroller.scrollHeight += 400;              // 恢复后内容继续长高
  for (let f = 0; f < 120; f += 1) { T.ensureTickLoop(); env.pump(1); }
  return { during, w, gap: floorOf(scroller) - scroller.scrollTop };
}

check("①f' 流式中轻点（内容持续长高）⇒ 400ms 后恢复跟随、继续贴底", () => {
  const r = streamingTapThenWait(load(SRC, HOOK2));
  console.log("    ①f' during=" + r.during + " after670ms=" + r.w + " gap=" + r.gap);
  eq(r.during, "reader", "按下后应先交权读者");
  eq(r.w, "us", "流式中轻点：交权时在跟随且位置没动 ⇒ 到期必须恢复跟随（按 floor 判 ⇒ 永远不恢复）");
  ok(r.gap <= 1, "恢复后必须继续贴底（gap=" + r.gap + "）");
});

/* 判据②：一直不滚回底 ⇒ 一直不跟（不是"过一会儿又追回去"） */
check("② 停在半空 10s 不滚回底 ⇒ 一直不跟随", () => {
  const env = load(SRC, HOOK2); const { scroller, T } = following(env);
  const floor = floorOf(scroller);
  midDown(T, scroller);
  env.protoSet(scroller, floor - 300);
  const top0 = scroller.scrollTop;
  T.ensureTickLoop();
  env.pump(600, 16.7);                       // ≈10s
  const top = scroller.scrollTop;
  console.log("    ② 10s top=" + top + "（起点 " + top0 + "，floor " + floor + "）writer=" + T.get().writer);
  eq(T.get().writer, "reader", "没有回底就不得取回写权");
  ok(Math.abs(top - top0) <= 0.5, "10s 后位置必须还在原地：top=" + top);
});

/* 判据③：读者自己滚回底部 ⇒ 恢复跟随（读者态的唯一接回信号） */
check("③ 原生滚回 floor ⇒ 恢复 writer=us 跟随", () => {
  const env = load(SRC, HOOK2); const { scroller, T } = following(env);
  const floor = floorOf(scroller);
  midDown(T, scroller);
  env.protoSet(scroller, floor - 300);
  env.pump(5);
  eq(T.get().writer, "reader", "前置：中键后应为读者态");
  env.protoSet(scroller, floor);             // 读者把视图滚回底部
  env.pump(5);
  const g = T.get();
  console.log("    ③ 回底后 writer=" + g.writer + " goal=" + g.goalKind + " top=" + scroller.scrollTop);
  eq(g.writer, "us", "落到底部必须接回跟随");
  /* 接回后内容长高 ⇒ 继续贴底（跟随真的活了，不只是标志位） */
  scroller.scrollHeight += 400;
  for (let f = 0; f < 120; f += 1) { T.ensureTickLoop(); env.pump(1); }   // 内容长高＝DOM 变化每帧唤醒（夹具里手动补这个信号）
  ok(Math.abs(floorOf(scroller) - scroller.scrollTop) <= 1, "接回后长高应继续贴底：gap=" + (floorOf(scroller) - scroller.scrollTop));
});

/* 输入分类不越界：左键/右键按下不撒手（hold 语义只在真正读某一处时触发，由别的路径负责） */
check("④ 只有中键撒手：左键/右键 pointerdown 不动写权", () => {
  const env = load(SRC, HOOK2); const { scroller, T } = following(env);
  midDown(T, scroller, 0); env.pump(2);
  const afterLeft = T.get().writer;
  midDown(T, scroller, 2); env.pump(2);
  const afterRight = T.get().writer;
  console.log("    ④ 左键→" + afterLeft + " 右键→" + afterRight);
  eq(afterLeft, "us", "左键按下不得撒手（点开折叠行要 hold，不是 release）");
  eq(afterRight, "us", "右键按下不得撒手");
});

/* 静态：注册/收摊成对（监听器漏摘 = 卸载后还在抢写权） */
check("⑤ 注册与收摊成对出现", () => {
  ok(/for \(const type of \["pointerdown", "mousedown"\]\) window\.addEventListener\(type, onMiddleDown, \{ capture: true, passive: true \}\)/.test(SRC_TEXT), "window 输入层缺少中键监听注册");
  ok(/for \(const type of \["pointerdown", "mousedown"\]\) window\.removeEventListener\(type, onMiddleDown, true\)/.test(SRC_TEXT), "dispose 缺少中键监听摘除");
  ok(/for \(const type of \["pointerup", "pointercancel"\]\) window\.addEventListener\(type, onBlockRelease/.test(SRC_TEXT), "window 输入层缺少抬指解闩监听注册");
  ok(/for \(const type of \["pointerup", "pointercancel"\]\) window\.removeEventListener\(type, onBlockRelease/.test(SRC_TEXT), "dispose 缺少抬指解闩监听摘除");
});

/* 负向对照（R3）：源码去掉撒手 ⇒ ① 变红（视图被拉回底部） */
check("负向对照：去掉中键撒手 ⇒ ① 变红", () => {
  const fnRe = /function onMiddleDown\(event\) \{[\s\S]*?\n\}/;
  ok(fnRe.test(SRC_TEXT), "源码里找不到 onMiddleDown（负向对照失去对象）");
  const patched = SRC_TEXT.replace(fnRe, "function onMiddleDown(event) { /* neg: 去掉撒手 */ }");
  ok(patched !== SRC_TEXT, "无法构造去掉撒手的对照");
  const p = TMP + "/neg-nomiddle-" + sha8 + ".js";
  writeFileSync(p, patched);
  const env = load(p, HOOK2); const r = middleReleases(env);
  console.log("    NEG writer " + r.w0 + "→" + r.after + " top=" + r.top0 + "→" + r.top + " floor=" + r.floor + " 写=" + r.writes);
  eq(r.after, "us", "去掉撒手后仍交权（对照没红）");
  ok(r.top - r.top0 > 200, "去掉撒手后应被拉回底部方向（对照没红）：top=" + r.top + " 起点=" + r.top0 + " floor=" + r.floor);
});

/* 负向对照（#8 回归）：把闩改成「任何读者输入都设」的旧行为 ⇒ ①c 变红（底部无位移输入卡住跟随） */
check("负向对照：闩按来源之外的读者输入也设 ⇒ ①c 变红", () => {
  const needle = /rearmBlockTop = middle \|\| bar \|\| touch \? sc\.scrollTop : -1;[^\n]*\n *rearmBlockUntil = [^\n]*/;
  ok(needle.test(SRC_TEXT), "源码里找不到中键闩的来源判定（负向对照失去对象）");
  const p = TMP + "/neg-reasonlatch-" + sha8 + ".js";
  writeFileSync(p, SRC_TEXT.replace(needle, "rearmBlockTop = sc.scrollTop; rearmBlockUntil = Infinity;   // neg：任何读者输入都设闩"));
  const env = load(p, HOOK2); const r = bottomInputStaysFollowing(env, (sc) => ({ type: "keydown", key: "End", target: sc }));
  console.log("    NEG ①c writer=" + r.w + " gap=" + r.gap);
  eq(r.w, "reader", "旧行为：无位移输入后写权应留在读者（对照没红）");
  ok(r.gap > 100, "旧行为：长高后不再跟随（对照没红）：gap=" + r.gap);
});

/* 负向对照（touchfix R2）：滚动条闩改回 400ms 超时 ⇒ ①g 变红（按住 >400ms 再拖被写回） */
check("负向对照：滚动条闩改回 400ms 超时 ⇒ ①g 变红", () => {
  const needle = "rearmBlockUntil = middle ? Infinity : bar ? REARM_BAR : touch ? performance.now() + 400 : 0;";
  ok(SRC_TEXT.includes(needle), "源码里找不到闩的到期判定（负向对照失去对象）");
  const p = TMP + "/neg-bartimeout-" + sha8 + ".js";
  writeFileSync(p, SRC_TEXT.replace(needle, "rearmBlockUntil = middle ? Infinity : bar || touch ? performance.now() + 400 : 0;"));
  const r = barHoldThenDrag(load(p, HOOK2));
  console.log("    NEG ①g held=" + r.held + " writer=" + r.writer + " top=" + r.top0 + "→" + r.top + " 写=" + r.writes);
  eq(r.writer, "us", "超时闩到期后读者被接回（对照没红）");
  ok(r.top - r.top0 > 200, "超时闩到期后应被写回底部方向（对照没红）：top=" + r.top);
});

/* 负向对照（touchfix R3 返修）：到期恢复改回「只看 floor」⇒ ①f' 变红（流式中轻点被钉在原地） */
check("负向对照：到期恢复改回「只看 floor」⇒ ①f' 变红", () => {
  const needle = "if (rearmRestore && Math.abs(top0 - rearmBlockTop) <= 0.5) rearm(); else { rearmBlockTop = -1; rearmRestore = 0; rearmBlockUntil = 0; }";
  ok(SRC_TEXT.includes(needle), "源码里找不到到期恢复判定（负向对照失去对象）");
  const p = TMP + "/neg-floorrestore-" + sha8 + ".js";
  writeFileSync(p, SRC_TEXT.replace(needle, "if (floor - top0 <= 0.5) rearm(); else { rearmBlockTop = -1; rearmRestore = 0; rearmBlockUntil = 0; }"));
  const r = streamingTapThenWait(load(p, HOOK2));
  console.log("    NEG ①f' writer=" + r.w + " gap=" + r.gap);
  eq(r.w, "reader", "只看 floor：流式中轻点后应仍是读者（对照没红）");
  ok(r.gap > 100, "只看 floor：流式中内容长高后应不再跟随（对照没红）：gap=" + r.gap);
});

/* 负向对照（touchfix R3 返修）：去掉 rearmRestore ⇒ ①h 变红（中途轻点被拉回底） */
check("负向对照：去掉 rearmRestore ⇒ ①h 变红", () => {
  const needle = "if (rearmRestore && Math.abs(top0 - rearmBlockTop) <= 0.5) rearm();";
  ok(SRC_TEXT.includes(needle), "源码里找不到 rearmRestore 判定（负向对照失去对象）");
  const p = TMP + "/neg-midjump-" + sha8 + ".js";
  writeFileSync(p, SRC_TEXT.replace(needle, "if (Math.abs(top0 - rearmBlockTop) <= 0.5) rearm();"));
  const r = midTap(load(p, HOOK2));
  console.log("    NEG ①h writer=" + r.writer + " top=" + r.top0 + "→" + r.top + " 写=" + r.writes);
  eq(r.writer, "us", "去掉 rearmRestore 后中途轻点被接回（对照没红）");
  ok(r.writes > 0 && r.top > r.top0, "去掉 rearmRestore 后应被拉向底部（对照没红）：top=" + r.top + " 写=" + r.writes);
});

/* 负向对照（touchfix）：去掉触摸/滚动条这一路的闩（只留中键）⇒ ①d/①e 变红 */
check("负向对照：去掉触摸/滚动条的闩 ⇒ ①d/①e 变红", () => {
  const tNeedle = "const touch = type === \"touchstart\";";
  const bNeedle = "const bar = type === \"pointerdown\" && event.target === sc;";
  ok(SRC_TEXT.includes(tNeedle) && SRC_TEXT.includes(bNeedle), "源码里找不到触摸/滚动条的闩判定（负向对照失去对象）");
  const p = TMP + "/neg-notouchlatch-" + sha8 + ".js";
  writeFileSync(p, SRC_TEXT.replace(tNeedle, "const touch = false;").replace(bNeedle, "const bar = false;"));
  const d = lateScroll(load(p, HOOK2), (T, sc) => T.noteScrollIntent({ type: "touchstart", target: sc }));
  const e = lateScroll(load(p, HOOK2), (T, sc) => T.noteScrollIntent({ type: "pointerdown", button: 0, target: sc }));
  console.log("    NEG ①d writer=" + d.writer + " top=" + d.top0 + "→" + d.top + " 写=" + d.writes + " | ①e writer=" + e.writer + " top=" + e.top0 + "→" + e.top);
  eq(d.writer, "us", "去掉触摸闩后读者被接回（对照没红）");
  ok(d.top - d.top0 > 200, "去掉触摸闩后应被写回底部方向（对照没红）：top=" + d.top);
  eq(e.writer, "us", "去掉滚动条闩后读者被接回（对照没红）");
  ok(e.top - e.top0 > 200, "去掉滚动条闩后应被写回底部方向（对照没红）：top=" + e.top);
});

/* 负向对照（#8 时序）：去掉 rearm() 里「交权后位置还没动过就先不接回」的闩 ⇒ ①b 变红 */
check("负向对照：去掉交权闩 ⇒ ①b 变红（视图被写回底部）", () => {
  const guardRe = /\n *if \(rearmBlockTop >= 0\)[^\n]*/;
  ok(guardRe.test(SRC_TEXT), "源码里找不到 rearmBlockTop 闩（负向对照失去对象）");
  const p = TMP + "/neg-no-rearmblock-" + sha8 + ".js";
  writeFileSync(p, SRC_TEXT.replace(guardRe, ""));
  const env = load(p, HOOK2); const r = middleReleasesLate(env);
  console.log("    NEG ①b writer " + r.after + "→" + r.writer + " top=" + r.top0 + "→" + r.top + " floor=" + r.floor + " 写=" + r.writes);
  eq(r.writer, "us", "去掉闩后读者被「落末端」接回（对照没红）");
  ok(r.top - r.top0 > 200, "去掉闩后应被写回底部方向（对照没红）：top=" + r.top + " 起点=" + r.top0 + " floor=" + r.floor);
});

console.log("probe-issue8: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
