/**
 * probe-issue7fix.mjs — issue #7 流式停跟三处修复（issue7fix e1）：
 *  R1 自动回跳（跑完回到提问处）后本轮继续流式 / 新轮由 turn-trigger·context 开启无 user 行 ⇒ 自动接回底部；
 *     用户主动上滚或点开折叠仍不抢（hold/release 清 autoTail）。
 *  R2 运行标记短暂断档 + 末尾行缺 data-chat-turn（触发/第三方卡）不再误判跑完并自动回跳；真正跑完仍回提问处。
 *  R3 reset/容器重建后离底在官方 nearBottom 25px 容差内（且非顶端 0）时重新接回跟随；>25px 仍停读者。
 * 负向对照自含：删 autoTail 自动回尾 / hold 不清 autoTail / 恢复旧 lastTurn / openLastTurn 恒真 / reset 阈值退回 0.5。
*  S1–S7 follow-exec-notice：旧轮 settle 遇新轮让位、到位即时回尾；S8 源码负向对照。
 *  E1–E6 follow-send-detach：发送 echo/持久输入行取消旧 settle；E-NEG 源码负向对照。
* 用法：node test/gates/probe-issue7fix.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-issue7fix.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const EXTRA = [
  "  scan,",
  "  settle: () => ({ settleArm: settleArm !== null, settleTurn, settleUntil, settleHardUntil }),",
  "  run: () => ({ wasRunning, runningSticky, lastUserKey }),",
  "  autoTail: () => autoTail,",
  "  armSettle: (flow, turn) => armSettle(flow, turn),",
  "  settleYield: () => settleYield(),",
  "  setAllowAnim: (v) => { allowAnim = v; },",
  "  enterObserve: (rows) => enterObserve(rows),",
  "  enterState: () => ({ q: enterQ.length, cur: enterCur !== null, vis: enterVis.length }),",
  "  lastRunningTurn: () => lastRunningTurn,",
  "};",
].join("\n");
const HOOK2 = HOOK.replace(/\};$/, EXTRA);
const FLOOR = 4400, CH = 600, SH = 5000;
const floorOf = (s) => Math.max(0, s.scrollHeight - s.clientHeight);
function mkRow(env, scroller, flow, kind, turn, docTop, streaming) {
  const r = env.make("div");
  r.setAttribute("data-chat-flow-kind", kind);
  if (turn !== null && turn !== undefined) r.setAttribute("data-chat-turn", String(turn));
  r._docTop = docTop;
  r.getBoundingClientRect = () => { const top = docTop - scroller.scrollTop; return { top, bottom: top + 60, left: 0, right: 800, width: 800, height: 60, x: 0, y: top }; };
  if (streaming) r.setAttribute("data-streaming", "");
  flow.appendChild(r);
  return r;
}
function atFloor(env, scroller, T) {
  env.protoSet(scroller, floorOf(scroller));
  T.ensureTickLoop(); env.pump(3);
}
function settleDone(env, scroller, T) {
  let n = 0;
  while (T.get().navActive || T.settle().settleArm || T.settle().settleTurn !== null) {
    T.ensureTickLoop(); env.pump(1, 20); n += 1;
    if (n > 1200) break;
  }
  T.ensureTickLoop(); env.pump(30, 16.7);
  return n;
}
/** 建立已 settle 完成的会话：user turn1 + 已流式过的 assistant turn1 + tail reveal → 回提问处（goal=none, writer=us, autoTail=true）。 */
function settledScene(src, opts = {}) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const { scroller, flow } = makeScene(env, { scrollHeight: SH, clientHeight: CH });
  const a1 = mkRow(env, scroller, flow, "assistant-step", 1, 4600, true);
  atFloor(env, scroller, T);
  T.scan(); env.pump(2);
  a1.removeAttribute("data-streaming");
  const tail1 = mkRow(env, scroller, flow, "turn-tail", 1, 4660, false);
  tail1.setAttribute("data-turn-tail", "1"); tail1.setAttribute("data-actions-reveal", "always");
  env.pump(60);
  T.scan(); env.pump(2);
  settleDone(env, scroller, T);
  return { env, T, scroller, flow, a1, tail1 };
}
function r1SameTurn(src) {
  const S = settledScene(src); const { env, T, scroller, a1 } = S;
  const before = { top: scroller.scrollTop, state: T.get(), auto: T.autoTail() };
  a1.setAttribute("data-streaming", "");
  scroller.scrollHeight = 6200;
  T.scan();
  for (let i = 0; i < 3000 && floorOf(scroller) - scroller.scrollTop > 2; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { before, after: { top: scroller.scrollTop, floor: floorOf(scroller), gap: floorOf(scroller) - scroller.scrollTop, state: T.get(), auto: T.autoTail() } };
}
function r1NewTurnNoUser(src) {
  const S = settledScene(src); const { env, T, scroller, flow } = S;
  const before = scroller.scrollTop;
  mkRow(env, scroller, flow, "turn-trigger", 2, 4700, false);
  mkRow(env, scroller, flow, "context", 2, 4760, false);
  const a2 = mkRow(env, scroller, flow, "assistant-step", 2, 4820, true);
  scroller.scrollHeight = 6200;
  T.scan();
  for (let i = 0; i < 3000 && floorOf(scroller) - scroller.scrollTop > 2; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { before, a2: a2 !== null, after: { top: scroller.scrollTop, floor: floorOf(scroller), gap: floorOf(scroller) - scroller.scrollTop, state: T.get(), auto: T.autoTail() } };
}
function r1UserHold(src) {
  const S = settledScene(src); const { env, T, scroller, a1 } = S;
  const top0 = scroller.scrollTop;
  T.hold();                                      // 用户点开折叠/部件走的同一入口
  a1.setAttribute("data-streaming", "");
  scroller.scrollHeight = 6200;
  T.scan();
  for (let i = 0; i < 120; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { top0, top: scroller.scrollTop, state: T.get(), auto: T.autoTail() };
}
function r1UserScroll(src) {
  const S = settledScene(src); const { env, T, scroller, a1 } = S;
  const top0 = scroller.scrollTop;
  T.noteScrollIntent({ type: "wheel", target: scroller, deltaY: -20 });   // 用户主动上滚 ⇒ reader
  a1.setAttribute("data-streaming", "");
  scroller.scrollHeight = 6200;
  const w0 = env.gate.scrollWrites;
  T.scan();
  for (let i = 0; i < 120; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { top0, top: scroller.scrollTop, writes: env.gate.scrollWrites - w0, state: T.get(), auto: T.autoTail() };
}
function r2GapNoTurnRow(src) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const { scroller, flow } = makeScene(env, { scrollHeight: SH, clientHeight: CH });
  const a1 = mkRow(env, scroller, flow, "assistant-step", 1, 4600, true);
  atFloor(env, scroller, T); T.ensureTickLoop(); env.pump(3); T.scan(); env.pump(2);
  a1.removeAttribute("data-streaming");
  const card = mkRow(env, scroller, flow, "dsh-image-result", null, 4700, false);
  card._text = "image result";
  env.pump(60);                                  // > RUN_GRACE_MS(700ms)
  T.scan(); env.pump(2);
  const gapScan = { state: T.get(), settle: T.settle(), run: T.run() };
  // 恢复流式：应持续跟尾
  a1.setAttribute("data-streaming", "");
  scroller.scrollHeight = 6200;
  T.scan();
  for (let i = 0; i < 3000 && floorOf(scroller) - scroller.scrollTop > 2; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { gapScan, resumed: { top: scroller.scrollTop, floor: floorOf(scroller), gap: floorOf(scroller) - scroller.scrollTop, state: T.get() } };
}
function r2TrueDone(src) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const { scroller, flow } = makeScene(env, { scrollHeight: SH, clientHeight: CH });
  const a1 = mkRow(env, scroller, flow, "assistant-step", 1, 4600, true);
  atFloor(env, scroller, T); T.ensureTickLoop(); env.pump(3); T.scan(); env.pump(2);
  a1.removeAttribute("data-streaming");
  const card = mkRow(env, scroller, flow, "dsh-image-result", null, 4700, false);
  card._text = "image result";
  const tail1 = mkRow(env, scroller, flow, "turn-tail", 1, 4720, false);
  tail1.setAttribute("data-turn-tail", "1"); tail1.setAttribute("data-actions-reveal", "always");
  env.pump(60);
  T.scan(); env.pump(2);
  const armed = T.settle();
  settleDone(env, scroller, T);
  return { armed, top: Math.round(scroller.scrollTop), floor: floorOf(scroller), state: T.get() };
}
function r3ResetGap(src, gap) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const { scroller } = makeScene(env, { scrollHeight: SH, clientHeight: CH });
  atFloor(env, scroller, T);
  env.body.removeChild(scroller);                // 容器瞬时缺失 ⇒ release("reset")
  T.mainFollowTick(16.667);
  const away = T.get();
  env.body.appendChild(scroller);
  env.protoSet(scroller, floorOf(scroller) - gap);
  T.ensureTickLoop(); env.pump(5);
  return { away, top: scroller.scrollTop, floor: floorOf(scroller), gap: floorOf(scroller) - scroller.scrollTop, state: T.get() };
}
function r3SwapGap(src, gap) {
  const env = load(src, HOOK2); const T = env.win.__sf;
  const { scroller: A } = makeScene(env, { scrollHeight: SH, clientHeight: CH });
  atFloor(env, A, T);
  env.body.removeChild(A);
  const sc = env.make("div"); sc._overflowY = "auto"; sc.scrollHeight = SH; sc.clientHeight = CH;
  sc._rect = { top: 0, bottom: CH, left: 0, right: 800, width: 800, height: CH, x: 0, y: 0 };
  const flow = env.make("div"); flow.setAttribute("data-chat-flow", ""); sc.appendChild(flow); env.body.appendChild(sc);
  sc._scroll.top = floorOf(sc) - gap;            // 新容器挂载位置（不做原生 scroll 事件）
  T.mainFollowTick(16.667);
  T.ensureTickLoop(); env.pump(5);
  return { top: sc.scrollTop, floor: floorOf(sc), gap: floorOf(sc) - sc.scrollTop, state: T.get() };
}

/** 旧轮跑完并 arm（未起滑、未 pump 过 arm tick）；opts.triggerTurn1 在旧轮内放历史 turn-trigger。 */
function armedScene(srcPath, opts = {}) {
  const env = load(srcPath, HOOK2); const T = env.win.__sf;
  const { scroller, flow } = makeScene(env, { scrollHeight: SH, clientHeight: CH });
  if (opts.triggerTurn1) mkRow(env, scroller, flow, "turn-trigger", 1, 4520, false);
  if (opts.toolTurn1) mkRow(env, scroller, flow, "tool-call", 1, 4520, false);
  const a1 = mkRow(env, scroller, flow, "assistant-step", 1, 4600, true);
  atFloor(env, scroller, T);
  T.scan(); env.pump(2);
  a1.removeAttribute("data-streaming");
  const tail1 = mkRow(env, scroller, flow, "turn-tail", 1, 4660, false);
  tail1.setAttribute("data-turn-tail", "1"); tail1.setAttribute("data-actions-reveal", "always");
  env.pump(60);
  T.scan();
  return { env, T, scroller, flow, a1, tail1 };
}
function s1ArmNewTurn(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath);
  const before = { settle: T.settle(), top: scroller.scrollTop };
  mkRow(env, scroller, flow, "turn-trigger", 2, 4700, false);
  mkRow(env, scroller, flow, "context", 2, 4760, false);
  mkRow(env, scroller, flow, "assistant-step", 2, 4820, true);
  scroller.scrollHeight = 6200;
  T.scan();
  const afterScan = { settle: T.settle(), state: T.get(), auto: T.autoTail() };
  for (let i = 0; i < 3000 && floorOf(scroller) - scroller.scrollTop > 2; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { before, afterScan, after: { top: scroller.scrollTop, floor: floorOf(scroller), gap: floorOf(scroller) - scroller.scrollTop, state: T.get() } };
}
function s2ArmTickGuard(srcPath) {
  const env = load(srcPath, HOOK2); const T = env.win.__sf;
  const { scroller, flow } = makeScene(env, { scrollHeight: SH, clientHeight: CH });
  mkRow(env, scroller, flow, "assistant-step", 1, 4600, false);
  const tail1 = mkRow(env, scroller, flow, "turn-tail", 1, 4660, false);
  tail1.setAttribute("data-turn-tail", "1"); tail1.setAttribute("data-actions-reveal", "always");
  atFloor(env, scroller, T);
  T.armSettle(flow, "1");
  const before = { settle: T.settle(), top: scroller.scrollTop };
  mkRow(env, scroller, flow, "turn-trigger", 2, 4700, false);
  env.advance(800);
  return { before, settle: T.settle(), state: T.get(), top: scroller.scrollTop, floor: floorOf(scroller) };
}
function s3CancelSliding(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath);
  env.advance(800);
  const before = { settle: T.settle(), state: T.get() };
  mkRow(env, scroller, flow, "context", 2, 4760, false);
  mkRow(env, scroller, flow, "assistant-step", 2, 4820, true);
  scroller.scrollHeight = 6200;
  T.scan();
  const afterScan = { settle: T.settle(), state: T.get() };
  for (let i = 0; i < 3000 && floorOf(scroller) - scroller.scrollTop > 2; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { before, afterScan, after: { top: scroller.scrollTop, floor: floorOf(scroller), gap: floorOf(scroller) - scroller.scrollTop, state: T.get() } };
}
function s4NoTurnTrigger(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath, { triggerTurn1: true });
  const before = { settle: T.settle(), state: T.get() };
  mkRow(env, scroller, flow, "turn-trigger", null, 4700, false);
  T.scan();
  return { before, after: { settle: T.settle(), state: T.get() } };
}
function s5ArmNoMisjudge(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath);
  mkRow(env, scroller, flow, "dsh-image-result", null, 4680, false);
  T.scan();
  const afterCard = T.settle();
  mkRow(env, scroller, flow, "assistant-step", 1, 4690, false);
  T.scan();
  const afterSameTurn = T.settle();
  settleDone(env, scroller, T);
  return { afterCard, afterSameTurn, top: Math.round(scroller.scrollTop), state: T.get() };
}
function s5SlidingNoMisjudge(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath);
  env.advance(800);
  const before = { settle: T.settle(), state: T.get() };
  mkRow(env, scroller, flow, "dsh-image-result", null, 4680, false);
  mkRow(env, scroller, flow, "assistant-step", 1, 4690, false);
  T.scan();
  const afterScan = { settle: T.settle(), state: T.get() };
  settleDone(env, scroller, T);
  return { before, afterScan, top: Math.round(scroller.scrollTop), state: T.get() };
}
function s6ReaderNewTurn(srcPath) {
  const { env, T, scroller, flow } = settledScene(srcPath);
  const top0 = scroller.scrollTop;
  T.noteScrollIntent({ type: "wheel", target: scroller, deltaY: -20 });
  mkRow(env, scroller, flow, "turn-trigger", 2, 4700, false);
  mkRow(env, scroller, flow, "assistant-step", 2, 4760, true);
  scroller.scrollHeight = 6200;
  const w0 = env.gate.scrollWrites;
  T.scan();
  for (let i = 0; i < 120; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { top0, top: scroller.scrollTop, writes: env.gate.scrollWrites - w0, state: T.get(), auto: T.autoTail() };
}
function s6HoldNewTurn(srcPath) {
  const { env, T, scroller, flow } = settledScene(srcPath);
  const top0 = scroller.scrollTop;
  T.hold();
  mkRow(env, scroller, flow, "turn-trigger", 2, 4700, false);
  mkRow(env, scroller, flow, "assistant-step", 2, 4760, true);
  scroller.scrollHeight = 6200;
  T.scan();
  for (let i = 0; i < 120; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { top0, top: scroller.scrollTop, state: T.get(), auto: T.autoTail() };
}
function s7ArrivalRearm(srcPath) {
  const { env, T, scroller, flow, a1 } = armedScene(srcPath);
  env.advance(800);
  const before = { settle: T.settle(), state: T.get() };
  a1.setAttribute("data-streaming", "");
  scroller.scrollHeight = 6200;
  T.scan();
  const during = { settle: T.settle(), state: T.get(), run: T.run() };
  let arrived = null; let frames = 0;
  for (let i = 0; i < 1200; i += 1) {
    T.ensureTickLoop(); env.pump(1, 20); frames += 1;
    const state = T.get();
    if (!state.navActive) { arrived = { state, settle: T.settle(), run: T.run(), top: scroller.scrollTop, floor: floorOf(scroller) }; break; }
  }
  return { before, during, arrived, frames };
}

/** 本地发送/steering echo：ChatFlow 直渲，无 ROW 属性（无 data-chat-flow-kind/turn）。 */
function mkEcho(env, flow, attr = "data-submission-echo") {
  const e = env.make("div");
  e.setAttribute(attr, "true");
  flow.appendChild(e);
  return e;
}
function e1ArmEcho(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath);
  const before = { settle: T.settle(), top: scroller.scrollTop };
  mkEcho(env, flow);
  T.scan();
  const afterScan = { settle: T.settle(), state: T.get(), auto: T.autoTail() };
  mkRow(env, scroller, flow, "user", 2, 4700, false);
  mkRow(env, scroller, flow, "assistant-step", 2, 4820, true);
  scroller.scrollHeight = 6200;
  T.scan();
  for (let i = 0; i < 3000 && floorOf(scroller) - scroller.scrollTop > 2; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { before, afterScan, after: { top: scroller.scrollTop, floor: floorOf(scroller), gap: floorOf(scroller) - scroller.scrollTop, state: T.get(), auto: T.autoTail() } };
}
function e2ArmTickEcho(srcPath) {
  const env = load(srcPath, HOOK2); const T = env.win.__sf;
  const { scroller, flow } = makeScene(env, { scrollHeight: SH, clientHeight: CH });
  mkRow(env, scroller, flow, "assistant-step", 1, 4600, false);
  const tail1 = mkRow(env, scroller, flow, "turn-tail", 1, 4660, false);
  tail1.setAttribute("data-turn-tail", "1"); tail1.setAttribute("data-actions-reveal", "always");
  atFloor(env, scroller, T);
  T.armSettle(flow, "1");
  const before = { settle: T.settle(), top: scroller.scrollTop };
  mkEcho(env, flow);
  env.advance(800);
  return { before, settle: T.settle(), state: T.get(), top: scroller.scrollTop, floor: floorOf(scroller) };
}
function e3SlidingEcho(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath);
  env.advance(800);
  const before = { settle: T.settle(), state: T.get() };
  mkEcho(env, flow);
  T.scan();
  const afterScan = { settle: T.settle(), state: T.get() };
  scroller.scrollHeight = 6200;
  T.scan();
  for (let i = 0; i < 3000 && floorOf(scroller) - scroller.scrollTop > 2; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { before, afterScan, after: { top: scroller.scrollTop, floor: floorOf(scroller), gap: floorOf(scroller) - scroller.scrollTop, state: T.get() } };
}
function e4DurableInput(srcPath, kind, turn) {
  const { env, T, scroller, flow } = armedScene(srcPath);
  mkRow(env, scroller, flow, kind, turn, 4680, false);
  T.scan();
  return { settle: T.settle(), state: T.get() };
}
function e4NoMisjudge(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath);
  mkRow(env, scroller, flow, "dsh-image-result", null, 4680, false);
  T.scan();
  const afterCard = { settle: T.settle(), state: T.get() };
  mkRow(env, scroller, flow, "assistant-step", 1, 4690, false);
  T.scan();
  return { afterCard, afterSameTurn: { settle: T.settle(), state: T.get() } };
}
function e4SlidingNoMisjudge(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath);
  env.advance(800);
  mkRow(env, scroller, flow, "dsh-image-result", null, 4680, false);
  mkRow(env, scroller, flow, "assistant-step", 1, 4690, false);
  T.scan();
  return { settle: T.settle(), state: T.get() };
}
function e5EchoNoPull(srcPath, mode) {
  const { env, T, scroller, flow } = settledScene(srcPath);
  if (mode === "reader") T.noteScrollIntent({ type: "wheel", target: scroller, deltaY: -20 }); else T.hold();
  const top0 = scroller.scrollTop, w0 = env.gate.scrollWrites;
  mkEcho(env, flow);
  T.scan();
  for (let i = 0; i < 10; i += 1) { T.ensureTickLoop(); env.pump(1); }
  return { top0, top: scroller.scrollTop, writes: env.gate.scrollWrites - w0, state: T.get(), auto: T.autoTail() };
}
function e6DirectYieldEcho(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath);
  env.advance(800);
  const before = { settle: T.settle(), state: T.get() };
  mkEcho(env, flow);
  T.settleYield();
  return { before, settle: T.settle(), state: T.get() };
}

const src = readFileSync(SRC, "utf8");
const sha8 = createHash("sha256").update(src).digest("hex").slice(0, 8);
console.log("probe-issue7fix target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } }
function negFile(name, patched) { ok(patched !== src, "无法构造负向对照：" + name); const p = TMP + "/neg-issue7fix-" + name + "-" + sha8 + ".js"; writeFileSync(p, patched); return p; }

/* ---------------- R1 ---------------- */
const r1a = r1SameTurn(SRC);
console.log("    R1a same-turn:", JSON.stringify({ beforeTop: Math.round(r1a.before.top), goal: r1a.before.state.goalKind, auto: r1a.before.auto, afterTop: Math.round(r1a.after.top), floor: r1a.after.floor, gap: Math.round(r1a.after.gap), writer: r1a.after.state.writer, goalAfter: r1a.after.state.goalKind }));
check("R1a settle 到位后本轮继续流式 ⇒ 自动接回底部", () => {
  eq(r1a.before.state.writer, "us", "前置：settle 后 writer 应为 us");
  eq(r1a.before.state.goalKind, "none", "前置：settle 到位后 goal 应为 none");
  eq(r1a.before.auto, true, "前置：自动 settle 应登记 autoTail");
  eq(r1a.after.state.writer, "us", "继续流式应接回写权");
  eq(r1a.after.state.goalKind, "tail", "继续流式应回到 tail 目标");
  ok(r1a.after.gap <= 2, "应跟到新底部（gap=" + r1a.after.gap + "）");
});
const r1b = r1NewTurnNoUser(SRC);
console.log("    R1b new-turn-no-user:", JSON.stringify({ beforeTop: Math.round(r1b.before), top: Math.round(r1b.after.top), gap: Math.round(r1b.after.gap), writer: r1b.after.state.writer, goal: r1b.after.state.goalKind }));
check("R1b 新轮由 turn-trigger/context 开启且无 user 行 ⇒ 自动接回底部", () => {
  eq(r1b.after.state.writer, "us", "新轮应保持/接回写权");
  eq(r1b.after.state.goalKind, "tail", "新轮无 user 行也必须回 tail");
  ok(r1b.after.gap <= 2, "应跟到新底部（gap=" + r1b.after.gap + "）");
});
const r1c = r1UserHold(SRC);
const r1d = r1UserScroll(SRC);
console.log("    R1c hold:", JSON.stringify({ top0: Math.round(r1c.top0), top: Math.round(r1c.top), goal: r1c.state.goalKind, auto: r1c.auto }), " R1d scroll:", JSON.stringify({ top0: Math.round(r1d.top0), top: Math.round(r1d.top), writes: r1d.writes, writer: r1d.state.writer, goal: r1d.state.goalKind }));
check("R1c 用户点开折叠（hold）后继续流式 ⇒ 不抢（仍停原处）", () => {
  eq(r1c.state.writer, "us", "hold 后写权在我方但不跟尾");
  eq(r1c.state.goalKind, "none", "hold 后目标应保持 none（不得被自动回尾抢走）");
  eq(r1c.auto, false, "hold 应清 autoTail");
  ok(Math.abs(r1c.top - r1c.top0) <= 1, "视图不得被自动拉走（Δ=" + (r1c.top - r1c.top0) + "）");
});
check("R1d 用户主动上滚（wheel→reader）后继续流式 ⇒ 不抢（零写）", () => {
  eq(r1d.state.writer, "reader", "用户上滚应保持 reader");
  eq(r1d.state.goalKind, "none", "读者态 goal 应为 none");
  eq(r1d.writes, 0, "读者态继续流式必须零程序化写");
  ok(Math.abs(r1d.top - r1d.top0) <= 1, "视图不得被自动拉走");
});
check("R1 负向对照①：删自动回尾 ⇒ 继续流式停在 goal=none", () => {
  const line = '  if (running && autoTail && writer === WRITER_US && goalKind === "none" && !navActive) rearm();';
  ok(src.includes(line), "找不到自动回尾守卫（结构变了，判据需复查）");
  const p = negFile("r1-auto", src.replace(line, "  if (false) rearm();"));
  const n = r1SameTurn(p);
  console.log("    NEG r1-auto:", JSON.stringify({ gap: Math.round(n.after.gap), writer: n.after.state.writer, goal: n.after.state.goalKind }));
  ok(n.after.state.goalKind === "none" && n.after.gap > 1000, "删自动回尾的对照未转红");
});
check("R1 负向对照②：hold 不清 autoTail ⇒ 用户点开后仍被自动拉回底", () => {
  const needle = 'function hold() {\n  autoTail = false;                                  // 用户点开折叠/部件 = 主动定位，不自动回尾\n';
  ok(src.includes(needle), "找不到 hold 的 autoTail 清理（结构变了，判据需复查）");
  const p = negFile("r1-hold", src.replace(needle, "function hold() {\n"));
  const n = r1UserHold(p);
  console.log("    NEG r1-hold:", JSON.stringify({ top0: Math.round(n.top0), top: Math.round(n.top), goal: n.state.goalKind }));
  ok(n.state.goalKind === "tail" || Math.abs(n.top - n.top0) > 100, "hold 不清 autoTail 的对照未转红");
});

/* ---------------- R2 ---------------- */
const r2a = r2GapNoTurnRow(SRC);
console.log("    R2 gap-no-turn:", JSON.stringify({ settle: r2a.gapScan.settle, run: r2a.gapScan.run, gap: Math.round(r2a.resumed.gap), writer: r2a.resumed.state.writer, goal: r2a.resumed.state.goalKind }));
check("R2a 运行标记断档 + 末行缺 turn ⇒ 不误判跑完；恢复流式仍跟随", () => {
  eq(r2a.gapScan.run.wasRunning, true, "前置：断档扫描时仍应判为运行中");
  eq(r2a.gapScan.settle.settleArm, false, "末行缺 turn 时不得起 settle 回跳");
  eq(r2a.gapScan.settle.settleTurn, null, "不得登记 settleTurn");
  eq(r2a.gapScan.state.writer, "us", "写权应保持 us");
  eq(r2a.gapScan.state.goalKind, "tail", "目标应保持 tail");
  eq(r2a.resumed.state.writer, "us", "恢复流式仍应跟尾");
  ok(r2a.resumed.gap <= 2, "恢复流式应跟到新底部（gap=" + r2a.resumed.gap + "）");
});
const r2b = r2TrueDone(SRC);
console.log("    R2 true-done:", JSON.stringify({ armed: r2b.armed, top: r2b.top, floor: r2b.floor, goal: r2b.state.goalKind }));
check("R2b 真正跑完（尾行 reveal）仍回提问处", () => {
  ok(r2b.armed.settleArm || r2b.armed.settleTurn !== null || r2b.state.goalKind === "none", "真正跑完应起 settle 回跳");
  eq(r2b.state.goalKind, "none", "回跳到提问处到位后 goal=none");
  ok(Math.abs(r2b.top - 988) <= 2, "应回到提问处（top≈988，实得 " + r2b.top + "）");
});
check("R2 负向对照①：恢复旧 lastTurn（末行缺 turn 时 null）⇒ 误判跑完并起 settle", () => {
  const block = '  let lastTurn = null;   // 末尾无 turn 的行（触发行/第三方卡）不遮住最近轮次，否则 openLastTurn 会误判跑完\n  for (let i = rows.length - 1; i >= 0; i -= 1) { const t = rows[i].getAttribute("data-chat-turn"); if (t !== null && t !== "") { lastTurn = t; break; } }\n  return { rows, turns, lastTurn, runningTurn };';
  ok(src.includes(block), "找不到 lastTurn 扫描块（结构变了，判据需复查）");
  const p = negFile("r2-lastturn", src.replace(block, '  return { rows, turns, lastTurn: rows.length ? rows[rows.length - 1].getAttribute("data-chat-turn") : null, runningTurn };'));
  const n = r2GapNoTurnRow(p);
  console.log("    NEG r2-lastturn:", JSON.stringify({ settle: n.gapScan.settle, run: n.gapScan.run }));
  ok(n.gapScan.settle.settleArm || n.gapScan.settle.settleTurn !== null, "旧 lastTurn 对照未转红：" + JSON.stringify(n.gapScan.settle));
});
check("R2 负向对照②：openLastTurn 恒真 ⇒ 真正跑完也不回提问处", () => {
  const line = "  const openLastTurn = collected.lastTurn !== null && !turnClosed(collected.lastTurn);";
  ok(src.includes(line), "找不到 openLastTurn 判据（结构变了，判据需复查）");
  const p = negFile("r2-open", src.replace(line, "  const openLastTurn = true;"));
  const n = r2TrueDone(p);
  console.log("    NEG r2-open:", JSON.stringify({ armed: n.armed, top: n.top, goal: n.state.goalKind }));
  ok(n.armed.settleArm === false && n.armed.settleTurn === null && n.state.goalKind === "tail", "openLastTurn 恒真对照未转红");
});

/* ---------------- R3 ---------------- */
const r3a = r3ResetGap(SRC, 20);
const r3b = r3ResetGap(SRC, 100);
const r3c = r3SwapGap(SRC, 20);
console.log("    R3 reset gap20:", JSON.stringify({ top: Math.round(r3a.top), gap: Math.round(r3a.gap), writer: r3a.state.writer, goal: r3a.state.goalKind }), " gap100:", JSON.stringify({ top: Math.round(r3b.top), gap: Math.round(r3b.gap), writer: r3b.state.writer, goal: r3b.state.goalKind }), " swap gap20:", JSON.stringify({ gap: Math.round(r3c.gap), writer: r3c.state.writer, goal: r3c.state.goalKind }));
check("R3a reset 后离底 ≤25px（20px）⇒ 重新接回跟随", () => {
  eq(r3a.away.writer, "reader", "前置：容器缺失应 release(reset) 到 reader");
  eq(r3a.away.releaseReason, "reset", "前置：原因应为 reset");
  eq(r3a.state.writer, "us", "离底 20px 应接回写权");
  eq(r3a.state.goalKind, "tail", "离底 20px 应回到 tail 目标");
});
check("R3b reset 后离底 >25px（100px）⇒ 仍停读者（不得抢）", () => {
  eq(r3b.state.writer, "reader", "离底 100px 不得 rearm");
  eq(r3b.state.goalKind, "none", "目标应保持 none");
  ok(r3b.gap >= 99, "视图不得被拉近底部（gap=" + r3b.gap + "）");
});
check("R3c 换容器/容器重建后离底 ≤25px ⇒ 接回跟随", () => {
  eq(r3c.state.writer, "us", "新容器离底 20px 应接回写权");
  eq(r3c.state.goalKind, "tail", "新容器离底 20px 应回到 tail 目标");
});
check("R3 负向对照：reset 阈值退回 0.5 ⇒ 离底 20px 停在 reader", () => {
  const needle = '  if (releaseReason === "reset") return floor - top <= (top > 0 ? NEAR_BOTTOM_PX : 0.5);';
  ok(src.includes(needle), "找不到 reset 的 25px 阈值（结构变了，判据需复查）");
  const patched = src.replace(needle, '  if (releaseReason === "reset") return floor - top <= 0.5;');
  const p = negFile("r3-gap", patched);
  const n = r3ResetGap(p, 20);
  const sw = r3SwapGap(p, 20);
  console.log("    NEG r3-gap:", JSON.stringify({ writer: n.state.writer, goal: n.state.goalKind, swapWriter: sw.state.writer, swapGoal: sw.state.goalKind }));
  ok(n.state.writer === "reader" && sw.state.writer === "reader", "阈值退回对照未转红");
});

/* ---------------- S1–S7 follow-exec-notice ---------------- */
const s1 = s1ArmNewTurn(SRC);
console.log("    S1 arm-new-turn:", JSON.stringify({ settle: s1.afterScan.settle, goal: s1.afterScan.state.goalKind, writer: s1.afterScan.state.writer, nav: s1.afterScan.state.navActive, gap: Math.round(s1.after.gap) }));
check("S1 arm 阶段遇新轮 ⇒ 清 arm、不 startSettle、流式继续跟尾", () => {
  eq(s1.before.settle.settleArm, true, "前置：应处于 arm 阶段");
  eq(s1.afterScan.settle.settleArm, false, "新轮出现后 arm 应被清");
  eq(s1.afterScan.settle.settleTurn, null, "不得登记 settleTurn");
  eq(s1.afterScan.state.navActive, false, "不得出现 element 导航");
  eq(s1.afterScan.state.goalKind, "tail", "目标应保持 tail");
  eq(s1.afterScan.state.writer, "us", "写权应保持 us");
  ok(s1.after.gap <= 2, "流式应继续跟到新底（gap=" + s1.after.gap + "）");
});

const s2 = s2ArmTickGuard(SRC);
console.log("    S2 arm-tick:", JSON.stringify({ settle: s2.settle, state: s2.state, top: Math.round(s2.top), floor: s2.floor }));
check("S2 arm tick 起滑前遇新轮（只推计时器不 scan）⇒ 不 startSettle", () => {
  eq(s2.before.settle.settleArm, true, "前置：arm 已登记");
  eq(s2.settle.settleArm, false, "arm 应被清");
  eq(s2.settle.settleTurn, null, "不得登记 settleTurn");
  eq(s2.state.navActive, false, "不得起滑/导航");
  eq(s2.state.goalKind, "tail", "目标保持 tail");
  eq(s2.state.writer, "us", "写权保持 us");
  ok(Math.abs(s2.top - s2.floor) <= 0.5, "视图应仍贴底（top=" + s2.top + " floor=" + s2.floor + "）");
});

const s3 = s3CancelSliding(SRC);
console.log("    S3 sliding-cancel:", JSON.stringify({ before: s3.before.settle, after: s3.afterScan.settle, goal: s3.afterScan.state.goalKind, writer: s3.afterScan.state.writer, nav: s3.afterScan.state.navActive, gap: Math.round(s3.after.gap) }));
check("S3 滑行中遇新轮 ⇒ 取消 settle、回 tail、继续跟到新底", () => {
  ok(s3.before.settle.settleTurn !== null, "前置：应处于 settle 滑行中");
  eq(s3.before.state.navActive, true, "前置：应已有 element 导航");
  eq(s3.afterScan.settle.settleArm, false, "arm 应清");
  eq(s3.afterScan.settle.settleTurn, null, "新轮应取消 settleTurn");
  eq(s3.afterScan.state.navActive, false, "导航应取消");
  eq(s3.afterScan.state.goalKind, "tail", "目标应回 tail");
  eq(s3.afterScan.state.writer, "us", "写权应回 us");
  ok(s3.after.gap <= 2, "应跟到新底（gap=" + s3.after.gap + "）");
});

const s4 = s4NoTurnTrigger(SRC);
console.log("    S4 no-turn-trigger:", JSON.stringify({ before: s4.before.settle, after: s4.after.settle, goal: s4.after.state.goalKind, nav: s4.after.state.navActive }));
check("S4 旧轮末行后的无 turn turn-trigger ⇒ 取消；旧轮内历史 trigger 不误判", () => {
  eq(s4.before.settle.settleArm, true, "前置：历史 turn-trigger 不应取消 arm");
  eq(s4.after.settle.settleArm, false, "末行后的无 turn trigger 应取消 arm");
  eq(s4.after.settle.settleTurn, null, "不得登记 settleTurn");
  eq(s4.after.state.navActive, false, "不得起滑");
  eq(s4.after.state.goalKind, "tail", "目标保持 tail");
});

const s5a = s5ArmNoMisjudge(SRC);
const s5b = s5SlidingNoMisjudge(SRC);
console.log("    S5 no-misjudge:", JSON.stringify({ armCard: s5a.afterCard, armSame: s5a.afterSameTurn, armGoal: s5a.state.goalKind, armTop: s5a.top, slideSettle: s5b.afterScan.settle, slideGoal: s5b.afterScan.state.goalKind, slideTop: s5b.top }));
check("S5 arm 中追加无 turn 第三方卡/同轮行 ⇒ 不误取消，仍正常回提问处", () => {
  eq(s5a.afterCard.settleArm, true, "无 turn 第三方卡不应取消 arm");
  eq(s5a.afterSameTurn.settleArm, true, "同轮行不应取消 arm");
  eq(s5a.state.goalKind, "none", "正常 settle 到位后应为 none");
  ok(Math.abs(s5a.top - 988) <= 2, "正常回提问处（top≈988，实得 " + s5a.top + "）");
});
check("S5 滑行中追加无 turn 第三方卡/同轮行 ⇒ settle 不取消", () => {
  ok(s5b.before.settle.settleTurn !== null, "前置：应处于滑行");
  ok(s5b.afterScan.settle.settleTurn !== null, "第三方卡/同轮行不得取消 settleTurn");
  eq(s5b.afterScan.state.navActive, true, "滑行应继续");
  eq(s5b.afterScan.state.goalKind, "element", "目标应保持 element");
  eq(s5b.state.goalKind, "none", "最终到位应为 none");
  ok(Math.abs(s5b.top - 988) <= 2, "最终回提问处（top≈988，实得 " + s5b.top + "）");
});

const s6r = s6ReaderNewTurn(SRC);
const s6h = s6HoldNewTurn(SRC);
console.log("    S6 reader/hold:", JSON.stringify({ reader: { top0: Math.round(s6r.top0), top: Math.round(s6r.top), writes: s6r.writes, writer: s6r.state.writer, goal: s6r.state.goalKind, auto: s6r.auto }, hold: { top0: Math.round(s6h.top0), top: Math.round(s6h.top), writer: s6h.state.writer, goal: s6h.state.goalKind, auto: s6h.auto } }));
check("S6 读者 wheel 后遇新轮 ⇒ 不抢（reader/none/零写/不动）", () => {
  eq(s6r.state.writer, "reader", "读者态应保持 reader");
  eq(s6r.state.goalKind, "none", "读者态 goal 应为 none");
  eq(s6r.auto, false, "读者态 autoTail 应为 false");
  eq(s6r.writes, 0, "读者态必须零程序化写");
  ok(Math.abs(s6r.top - s6r.top0) <= 1, "视图不得被拉走");
});
check("S6 hold 后遇新轮 ⇒ 不抢（goal none、autoTail false、top 不动）", () => {
  eq(s6h.state.writer, "us", "hold 后写权在我方但不跟尾");
  eq(s6h.state.goalKind, "none", "hold 后目标应保持 none");
  eq(s6h.auto, false, "hold 应清 autoTail");
  ok(Math.abs(s6h.top - s6h.top0) <= 1, "视图不得被自动拉走");
});

const s7 = s7ArrivalRearm(SRC);
console.log("    S7 arrival-rearm:", JSON.stringify({ during: s7.during.settle, run: s7.during.run, arrived: s7.arrived && { goal: s7.arrived.state.goalKind, nav: s7.arrived.state.navActive, settle: s7.arrived.settle, run: s7.arrived.run }, frames: s7.frames }));
check("S7 settle 到位帧 wasRunning ⇒ 立即回 tail（不等下一 scan）", () => {
  ok(s7.before.settle.settleTurn !== null, "前置：settle 滑行");
  ok(s7.during.settle.settleTurn !== null, "续流期间 settle 不应被取消（同轮）");
  eq(s7.during.state.navActive, true, "续流扫描时仍应处于 element 滑行");
  eq(s7.during.run.wasRunning, true, "前置：续流扫描后 wasRunning=true");
  ok(s7.arrived !== null, "未观测到到位帧");
  eq(s7.arrived.run.wasRunning, true, "到位帧 wasRunning 仍应为 true");
  eq(s7.arrived.state.goalKind, "tail", "到位帧应已 rearm 回 tail");
  eq(s7.arrived.state.navActive, false, "到位帧应结束 element 导航");
  eq(s7.arrived.settle.settleTurn, null, "到位后 settleTurn 应清");
});

/* ---------------- S8 源码负向对照 ---------------- */
const S8_LASTTURN = '  if (c.lastTurn !== null && String(c.lastTurn) !== String(turn)) return true;';
const S8_TRIGGER = '  for (let n = last === undefined ? c.rows.length : rowsIndexCache.get(last); n < c.rows.length; n += 1) { const k = rowKind(c.rows[n]); if (k === "turn-trigger" || k === "user" || k === "steering") return true; }';
const S8_ARM = '    if (a.turn === null || !newerTurn(collectTurns(), a.turn)) startSettle(a.flow, a.turn);';
const S8_REFRESH = '  settleYield(collected);';
const S8_OBSERVER = '    if (cleanAdded.length !== 0) settleYield();';
const S8_ARRIVAL = '    if (settleTurn !== null) { autoTail = true; clearSettle("done"); if (wasRunning) rearm(); }    // 滑到提问处 ⇒ 收工；若本轮又继续流式则自动回尾';
const S8_ARRIVAL_OLD = '    if (settleTurn !== null) { autoTail = true; clearSettle("done"); }    // 滑到提问处 ⇒ 收工；若本轮又继续流式则自动回尾';
function hasObserverYield(text) {
  const a = text.indexOf("    const cleanAdded =");
  const b = text.indexOf("    enterObserve(cleanAdded);", a);
  return a >= 0 && b > a && text.slice(a, b).includes(S8_OBSERVER);
}
check("S8 负向①：删 newerTurn lastTurn 判据 ⇒ S3 转红", () => {
  ok(src.includes(S8_LASTTURN), "找不到 lastTurn 判据行");
  const p = negFile("s8-lastturn", src.replace(S8_LASTTURN + "\n", ""));
  const n = s3CancelSliding(p);
  console.log("    NEG s8-lastturn:", JSON.stringify({ settle: n.afterScan.settle, goal: n.afterScan.state.goalKind, nav: n.afterScan.state.navActive }));
  ok(n.afterScan.settle.settleTurn !== null || n.afterScan.state.goalKind === "element", "删 lastTurn 判据对照未转红");
});
check("S8 负向②：删 newerTurn trigger 判据 ⇒ S4 转红", () => {
  ok(src.includes(S8_TRIGGER), "找不到 trigger 判据行");
  const p = negFile("s8-trigger", src.replace(S8_TRIGGER + "\n", ""));
  const n = s4NoTurnTrigger(p);
  console.log("    NEG s8-trigger:", JSON.stringify({ settle: n.after.settle }));
  ok(n.after.settle.settleArm === true, "删 trigger 判据对照未转红");
});
check("S8 负向③：删 arm tick 守卫 ⇒ S2 转红", () => {
  ok(src.includes(S8_ARM), "找不到 arm tick 守卫行");
  const p = negFile("s8-arm", src.replace(S8_ARM, "    startSettle(a.flow, a.turn);"));
  const n = s2ArmTickGuard(p);
  console.log("    NEG s8-arm:", JSON.stringify({ settle: n.settle, goal: n.state.goalKind, nav: n.state.navActive, writer: n.state.writer, hasGoalEl: n.state.hasGoalEl, top: Math.round(n.top), floor: n.floor }));
  ok(n.state.navActive === true || n.settle.settleTurn !== null, "删 arm 守卫对照未转红");
});
check("S8 负向④：删 refreshState 的 settleYield(collected) ⇒ S3 转红", () => {
  ok(src.includes(S8_REFRESH), "找不到 settleYield(collected)");
  const p = negFile("s8-refresh", src.replace(S8_REFRESH + "\n", ""));
  const n = s3CancelSliding(p);
  console.log("    NEG s8-refresh:", JSON.stringify({ settle: n.afterScan.settle, goal: n.afterScan.state.goalKind, nav: n.afterScan.state.navActive }));
  ok(n.afterScan.settle.settleTurn !== null || n.afterScan.state.goalKind === "element", "删 refreshState settleYield 对照未转红");
});
check("S8 负向⑤：删 observer 的 settleYield 行 ⇒ 源码断言转红", () => {
  ok(hasObserverYield(src), "源码缺少 observer settleYield 行");
  const p = negFile("s8-observer", src.replace(S8_OBSERVER + "\n", ""));
  ok(!hasObserverYield(readFileSync(p, "utf8")), "删 observer settleYield 的对照未转红");
});
check("S8 负向⑥：删到位 if (wasRunning) rearm() ⇒ S7 转红", () => {
  ok(src.includes(S8_ARRIVAL), "找不到到位 rearm 行");
  const p = negFile("s8-arrival", src.replace(S8_ARRIVAL, S8_ARRIVAL_OLD));
  const n = s7ArrivalRearm(p);
  console.log("    NEG s8-arrival:", JSON.stringify({ arrived: n.arrived && { goal: n.arrived.state.goalKind, settle: n.arrived.settle, run: n.arrived.run }, frames: n.frames }));
  ok(n.arrived !== null && n.arrived.state.goalKind !== "tail", "删到位 rearm 对照未转红");
});

/* ---------------- E1–E6 follow-send-detach ---------------- */
const ECHO_LINE = '  if (chatScope().querySelector("[data-submission-echo],[data-pending-steering]")) return true;';
const OBS_CHILD = '    if (childListBatch) settleYield();';
const LOOP_OLD_STYLE = '  for (let n = last === undefined ? c.rows.length : rowsIndexCache.get(last); n < c.rows.length; n += 1) if (rowKind(c.rows[n]) === "turn-trigger") return true;';
function hasObserverChildYield(text) {
  const a = text.indexOf("    const cleanAdded =");
  const b = text.indexOf("    if (sessionAttr || sawRemoved || sawTail)", a);
  return a >= 0 && b > a && text.slice(a, b).includes(OBS_CHILD);
}
const e1 = e1ArmEcho(SRC);
console.log("    E1 arm-echo:", JSON.stringify({ before: e1.before.settle, afterScan: e1.afterScan.settle, goal: e1.afterScan.state.goalKind, gap: Math.round(e1.after.gap) }));
check("E1 arm 阶段遇本地 echo（scan 路径）⇒ 清 arm、不 startSettle、durable 新轮继续跟尾", () => {
  eq(e1.before.settle.settleArm, true, "前置：应处于 arm 阶段");
  eq(e1.afterScan.settle.settleArm, false, "echo 出现后 arm 应被清");
  eq(e1.afterScan.settle.settleTurn, null, "不得登记 settleTurn");
  eq(e1.afterScan.state.navActive, false, "不得出现 element 导航");
  eq(e1.afterScan.state.goalKind, "tail", "目标应保持 tail");
  eq(e1.afterScan.state.writer, "us", "写权应保持 us");
  eq(e1.after.state.writer, "us", "durable 新轮后写权应保持 us");
  eq(e1.after.state.goalKind, "tail", "durable 新轮后目标应保持 tail");
  ok(e1.after.gap <= 2, "流式应继续跟到新底（gap=" + e1.after.gap + "）");
});
const e2 = e2ArmTickEcho(SRC);
console.log("    E2 arm-tick-echo:", JSON.stringify({ settle: e2.settle, goal: e2.state.goalKind, nav: e2.state.navActive, top: Math.round(e2.top), floor: e2.floor }));
check("E2 arm tick 起滑前遇 echo（只推计时器不 scan）⇒ 不 startSettle、仍贴底", () => {
  eq(e2.before.settle.settleArm, true, "前置：arm 已登记");
  eq(e2.settle.settleArm, false, "arm 应被清");
  eq(e2.settle.settleTurn, null, "不得登记 settleTurn");
  eq(e2.state.navActive, false, "不得起滑/导航");
  eq(e2.state.goalKind, "tail", "目标保持 tail");
  eq(e2.state.writer, "us", "写权保持 us");
  ok(Math.abs(e2.top - e2.floor) <= 0.5, "视图应仍贴底（top=" + e2.top + " floor=" + e2.floor + "）");
});
const e3 = e3SlidingEcho(SRC);
console.log("    E3 sliding-echo:", JSON.stringify({ before: e3.before.settle, afterScan: e3.afterScan.settle, goal: e3.afterScan.state.goalKind, nav: e3.afterScan.state.navActive, gap: Math.round(e3.after.gap) }));
check("E3 滑行中遇 echo（scan 路径）⇒ 取消 settle、回 tail、不驻留旧提问", () => {
  ok(e3.before.settle.settleTurn !== null, "前置：应处于 settle 滑行中");
  eq(e3.before.state.navActive, true, "前置：应已有 element 导航");
  eq(e3.afterScan.settle.settleArm, false, "arm 应为空");
  eq(e3.afterScan.settle.settleTurn, null, "echo 应取消 settleTurn");
  eq(e3.afterScan.state.navActive, false, "导航应取消");
  eq(e3.afterScan.state.goalKind, "tail", "目标应回 tail");
  eq(e3.afterScan.state.writer, "us", "写权应回 us");
  eq(e3.after.state.goalKind, "tail", "新底跟随目标应保持 tail");
  ok(e3.after.gap <= 2, "应跟到新底（gap=" + e3.after.gap + "）");
});
const e4u = e4DurableInput(SRC, "user", null);
const e4s = e4DurableInput(SRC, "steering", 1);
const e4n = e4DurableInput(SRC, "steering", null);
const e4c = e4NoMisjudge(SRC);
const e4cs = e4SlidingNoMisjudge(SRC);
console.log("    E4 durable:", JSON.stringify({ user: e4u.settle, steeringSame: e4s.settle, steeringNoTurn: e4n.settle, card: e4c.afterCard.settle, sameTurn: e4c.afterSameTurn.settle, slide: e4cs.settle }));
check("E4 旧轮末行后的持久输入行（无 turn user / 同轮 steering / 无 turn steering）⇒ 取消；第三方卡/同轮 assistant 不误判", () => {
  eq(e4u.settle.settleArm, false, "无 turn user 应取消 arm");
  eq(e4u.settle.settleTurn, null, "不得登记 settleTurn");
  eq(e4u.state.navActive, false, "不得起滑");
  eq(e4u.state.goalKind, "tail", "目标保持 tail");
  eq(e4s.settle.settleArm, false, "同轮 steering 应取消 arm");
  eq(e4s.state.goalKind, "tail", "同轮 steering 后目标保持 tail");
  eq(e4n.settle.settleArm, false, "无 turn steering 应取消 arm");
  eq(e4c.afterCard.settle.settleArm, true, "无 turn 第三方卡不应取消 arm");
  eq(e4c.afterSameTurn.settle.settleArm, true, "同轮 assistant 不应取消 arm");
  ok(e4cs.settle.settleTurn !== null, "滑行中第三方卡/同轮 assistant 不得取消 settleTurn");
  eq(e4cs.state.navActive, true, "滑行应继续");
  eq(e4cs.state.goalKind, "element", "目标应保持 element");
});
const e5r = e5EchoNoPull(SRC, "reader");
const e5h = e5EchoNoPull(SRC, "hold");
console.log("    E5 reader/hold:", JSON.stringify({ reader: { writes: e5r.writes, top: Math.round(e5r.top - e5r.top0), writer: e5r.state.writer, goal: e5r.state.goalKind, auto: e5r.auto }, hold: { writes: e5h.writes, top: Math.round(e5h.top - e5h.top0), writer: e5h.state.writer, goal: e5h.state.goalKind, auto: e5h.auto } }));
check("E5 R2：reader/hold 后遇 echo ⇒ 不 rearm、零新写、top 不动、goal 保持 none", () => {
  eq(e5r.state.writer, "reader", "读者态 writer 应保持 reader");
  eq(e5r.state.goalKind, "none", "读者态 goal 应为 none");
  eq(e5r.auto, false, "读者态 autoTail 应为 false");
  eq(e5r.writes, 0, "读者态遇 echo 必须零程序化写");
  ok(Math.abs(e5r.top - e5r.top0) <= 1, "视图不得被拉走");
  eq(e5h.state.writer, "us", "hold 后写权在我方但不跟尾");
  eq(e5h.state.goalKind, "none", "hold 后目标应保持 none");
  eq(e5h.auto, false, "hold 应清 autoTail");
  eq(e5h.writes, 0, "hold 后遇 echo 不得产生程序化写");
  ok(Math.abs(e5h.top - e5h.top0) <= 1, "视图不得被自动拉走");
});
const e6 = e6DirectYieldEcho(SRC);
console.log("    E6 direct-yield-echo:", JSON.stringify({ before: e6.before.settle, after: e6.settle, goal: e6.state.goalKind, nav: e6.state.navActive }));
check("E6 observer 调用覆盖：直接 settleYield()（不 scan）遇 echo ⇒ 取消并回 tail；observer 区间有 childListBatch 调用", () => {
  ok(e6.before.settle.settleTurn !== null, "前置：应处于 settle 滑行");
  eq(e6.settle.settleArm, false, "arm 应清");
  eq(e6.settle.settleTurn, null, "settleTurn 应取消");
  eq(e6.state.goalKind, "tail", "目标应回 tail");
  eq(e6.state.navActive, false, "导航应取消");
  eq(e6.state.writer, "us", "写权应回 us");
  ok(hasObserverChildYield(src), "observer 区间缺少 childListBatch settleYield 调用");
});
check("E-NEG①：删 newerTurn echo 判据 ⇒ E1/E2/E3/E6 转红", () => {
  ok(src.includes(ECHO_LINE + "\n"), "找不到 echo 判据行");
  const p = negFile("e-neg-echo", src.replace(ECHO_LINE + "\n", ""));
  const n1 = e1ArmEcho(p);
  const n2 = e2ArmTickEcho(p);
  const n3 = e3SlidingEcho(p);
  const n6 = e6DirectYieldEcho(p);
  console.log("    NEG echo:", JSON.stringify({ e1Arm: n1.afterScan.settle.settleArm, e2Turn: n2.settle.settleTurn, e2Nav: n2.state.navActive, e3Turn: n3.afterScan.settle.settleTurn, e6Turn: n6.settle.settleTurn }));
  ok(n1.afterScan.settle.settleArm === true, "删 echo 判据后 E1 未转红");
  ok(n2.settle.settleTurn !== null || n2.state.navActive === true, "删 echo 判据后 E2 未转红");
  ok(n3.afterScan.settle.settleTurn !== null || n3.afterScan.state.goalKind === "element", "删 echo 判据后 E3 未转红");
  ok(n6.settle.settleTurn !== null || n6.state.navActive === true, "删 echo 判据后 E6 未转红");
});
check("E-NEG②：循环判据退回只认 turn-trigger ⇒ E4 durable 转红", () => {
  ok(src.includes(S8_TRIGGER), "找不到扩展后的循环判据行");
  const p = negFile("e-neg-loop", src.replace(S8_TRIGGER, LOOP_OLD_STYLE));
  const u = e4DurableInput(p, "user", null);
  const s = e4DurableInput(p, "steering", 1);
  const k = e4DurableInput(p, "steering", null);
  console.log("    NEG loop:", JSON.stringify({ user: u.settle.settleArm, steeringSame: s.settle.settleArm, steeringNoTurn: k.settle.settleArm }));
  ok(u.settle.settleArm === true, "退回只认 turn-trigger 后无 turn user 未转红");
  ok(s.settle.settleArm === true, "退回只认 turn-trigger 后同轮 steering 未转红");
  ok(k.settle.settleArm === true, "退回只认 turn-trigger 后无 turn steering 未转红");
});
check("E-NEG③：删 observer 新增行 ⇒ E6 源码断言转红", () => {
  ok(hasObserverChildYield(src), "observer 区间缺少 childListBatch settleYield 调用");
  const p = negFile("e-neg-observer", src.replace(OBS_CHILD + "\n", ""));
  ok(!hasObserverChildYield(readFileSync(p, "utf8")), "删 observer 新增行的对照未转红");
});

/* ---------------- T1–T5 turn-trigger-jitter ---------------- */
const FOLD_TOOL_SEL = '[data-chat-flow-kind="tool-call"]';
const CHIP_SEL = "[data-dshsf-chip]";
function holdState(flow, tool) {
  return { folded: tool.hasAttribute("data-dshsf-folded"), chips: flow.querySelectorAll(CHIP_SEL).length };
}
function waitFold(env, T, scroller) {
  let frames = 0;
  while (frames < 3000 && floorOf(scroller) - scroller.scrollTop > 1) { T.ensureTickLoop(); env.pump(1, 16.7); frames += 1; }
  for (let i = 0; i < 40; i += 1) { T.ensureTickLoop(); env.pump(1, 16.7); }
  return frames;
}
function t1ArmTriggerHold(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath, { toolTurn1: true });
  const tool = flow.querySelector(FOLD_TOOL_SEL);
  const before = { settle: T.settle(), ...holdState(flow, tool) };
  mkRow(env, scroller, flow, "turn-trigger", 2, 4700, false);
  mkRow(env, scroller, flow, "context", 2, 4760, false);
  mkRow(env, scroller, flow, "assistant-step", 2, 4820, true);
  scroller.scrollHeight = 6200;
  T.scan();
  const arrival = { settle: T.settle(), state: T.get(), gap: floorOf(scroller) - scroller.scrollTop, ...holdState(flow, tool) };
  const frames = waitFold(env, T, scroller);
  const after = { state: T.get(), top: scroller.scrollTop, floor: floorOf(scroller), gap: floorOf(scroller) - scroller.scrollTop, ...holdState(flow, tool) };
  return { before, arrival, after, frames };
}
function t1Ok(r) {
  return r.before.settle.settleArm === true && r.before.folded === false
    && r.arrival.settle.settleArm === false && r.arrival.settle.settleTurn === null
    && r.arrival.state.goalKind === "tail" && r.arrival.state.writer === "us"
    && r.arrival.folded === false && r.arrival.chips === 0
    && r.after.state.goalKind === "tail" && r.after.state.writer === "us"
    && r.after.folded === true && r.after.chips > 0 && r.after.gap <= 2;
}
function t2BatchHold(srcPath) {
  const env = load(srcPath, HOOK2); const T = env.win.__sf;
  const { scroller, flow } = makeScene(env, { scrollHeight: SH, clientHeight: CH });
  const tool = mkRow(env, scroller, flow, "tool-call", 1, 4520, false);
  const a1 = mkRow(env, scroller, flow, "assistant-step", 1, 4600, true);
  atFloor(env, scroller, T);
  T.scan(); env.pump(2);
  const before = { run: T.run(), settle: T.settle(), ...holdState(flow, tool) };
  // 同批：旧轮收尾 + 新轮触发行/流式（无中间 running=false 扫描，不起 arm）
  a1.removeAttribute("data-streaming");
  const tail1 = mkRow(env, scroller, flow, "turn-tail", 1, 4660, false);
  tail1.setAttribute("data-turn-tail", "1"); tail1.setAttribute("data-actions-reveal", "always");
  mkRow(env, scroller, flow, "turn-trigger", 2, 4700, false);
  mkRow(env, scroller, flow, "context", 2, 4760, false);
  mkRow(env, scroller, flow, "assistant-step", 2, 4820, true);
  scroller.scrollHeight = 6200;
  T.scan();
  const arrival = { run: T.run(), settle: T.settle(), state: T.get(), gap: floorOf(scroller) - scroller.scrollTop, ...holdState(flow, tool) };
  const frames = waitFold(env, T, scroller);
  const after = { state: T.get(), gap: floorOf(scroller) - scroller.scrollTop, ...holdState(flow, tool) };
  return { before, arrival, after, frames };
}
function t2Ok(r) {
  return r.before.run.wasRunning === true && r.before.settle.settleArm === false && r.before.folded === false
    && r.arrival.run.wasRunning === true && r.arrival.folded === false && r.arrival.chips === 0
    && r.after.folded === true && r.after.chips > 0 && r.after.gap <= 2;
}
function t3SlidingHold(srcPath) {
  const { env, T, scroller, flow } = armedScene(srcPath, { toolTurn1: true });
  const tool = flow.querySelector(FOLD_TOOL_SEL);
  env.advance(800);
  const before = { settle: T.settle(), state: T.get(), ...holdState(flow, tool) };
  mkRow(env, scroller, flow, "context", 2, 4760, false);
  mkRow(env, scroller, flow, "assistant-step", 2, 4820, true);
  scroller.scrollHeight = 6200;
  T.scan();
  const arrival = { settle: T.settle(), state: T.get(), ...holdState(flow, tool) };
  const frames = waitFold(env, T, scroller);
  const after = { state: T.get(), gap: floorOf(scroller) - scroller.scrollTop, ...holdState(flow, tool) };
  return { before, arrival, after, frames };
}
function t3Ok(r) {
  return r.before.settle.settleTurn !== null && r.before.state.navActive === true
    && r.arrival.settle.settleArm === false && r.arrival.settle.settleTurn === null
    && r.arrival.state.navActive === false && r.arrival.state.goalKind === "tail" && r.arrival.state.writer === "us"
    && r.arrival.folded === false && r.arrival.chips === 0
    && r.after.folded === true && r.after.chips > 0 && r.after.gap <= 2;
}
function t4ReleaseHold(srcPath, mode) {
  const { env, T, scroller, flow } = armedScene(srcPath, { toolTurn1: true });
  const tool = flow.querySelector(FOLD_TOOL_SEL);
  mkRow(env, scroller, flow, "turn-trigger", 2, 4700, false);
  mkRow(env, scroller, flow, "context", 2, 4760, false);
  mkRow(env, scroller, flow, "assistant-step", 2, 4820, true);
  scroller.scrollHeight = 6200;
  T.scan();
  const held = { gap: floorOf(scroller) - scroller.scrollTop, ...holdState(flow, tool) };
  if (mode === "reader") T.noteScrollIntent({ type: "wheel", target: scroller, deltaY: -20 }); else T.hold();
  for (let i = 0; i < 60; i += 1) { T.ensureTickLoop(); env.pump(1, 16.7); }
  const after = { state: T.get(), ...holdState(flow, tool) };
  return { held, after };
}
function t4Ok(r, mode) {
  return r.held.folded === false && r.held.chips === 0
    && r.after.state.writer === (mode === "reader" ? "reader" : "us")
    && r.after.state.goalKind === "none"
    && r.after.folded === true && r.after.chips > 0;
}
function t5EnterTrigger(srcPath) {
  const env = load(srcPath, HOOK2); const T = env.win.__sf;
  const { scroller, flow } = makeScene(env, { scrollHeight: SH, clientHeight: CH });
  mkRow(env, scroller, flow, "assistant-step", 2, 4600, true);
  atFloor(env, scroller, T);
  T.setAllowAnim(true); T.setState({ animations: true });
  T.scan(); env.pump(2);
  env.advance(800);   // 越过 ENTER_HOLD_MS 禁入场窗
  T.scan(); env.pump(1);
  const trig = mkRow(env, scroller, flow, "turn-trigger", 2, 4700, false);
  const norm = mkRow(env, scroller, flow, "assistant-step", 2, 4760, false);
  const before = { turn: T.lastRunningTurn(), state: T.get(), run: T.run() };
  T.enterObserve([trig, norm]);
  return { before, trigEnter: trig.hasAttribute("data-dshsf-enter"), normEnter: norm.hasAttribute("data-dshsf-enter"), q: T.enterState().q };
}
function t5Ok(r) {
  return String(r.before.turn) === "2" && r.before.state.writer === "us" && r.before.state.goalKind === "tail"
    && r.trigEnter === false && r.normEnter === true && r.q === 1;
}
const T_ADD = '  foldHold.add(String(turn));   // 旧轮暂缓折叠';
const T_SYNC = '      if (foldHold.has(String(turn))) return false;';
const T_BATCH = '  if (wasRunning && running && lastRunningTurn !== null && String(lastRunningTurn) !== String(collected.lastTurn)) foldHold.add(String(lastRunningTurn));';
const T_RELEASE = '  if (foldHold.size !== 0) {\n    const sc = mainScroller();\n    if (!(writer === WRITER_US && goalKind === "tail" && sc !== null && sc.scrollHeight - sc.clientHeight - readTop(sc) > 1)) foldHold.clear();\n  }\n';
const T_SKIP = '    if (rowKind(row) === "turn-trigger") continue;   // 触发行不参与行入场';
const t1r = t1ArmTriggerHold(SRC);
console.log("    T1 arm-trigger:", JSON.stringify({ before: t1r.before, arrival: t1r.arrival, after: t1r.after, frames: t1r.frames }));
check("T1 arm 待起滑遇新轮 ⇒ 到达帧旧轮不折叠/无 chip，追平后折叠出条并贴新底", () => {
  ok(t1Ok(t1r), "T1 未达预期：" + JSON.stringify(t1r));
});
check("T1 负向①：删 settleYield 的 foldHold 登记 ⇒ 到达帧旧轮即折叠（红）", () => {
  ok(src.includes(T_ADD + "\n"), "找不到 settleYield 的 foldHold 登记行");
  const p = negFile("t1-noadd", src.replace(T_ADD + "\n", ""));
  ok(!t1Ok(t1ArmTriggerHold(p)), "删登记后 T1 未转红");
});
check("T1 负向②：删 syncTurns 的 foldHold 过滤 ⇒ 到达帧旧轮即折叠（红）", () => {
  ok(src.includes(T_SYNC + "\n"), "找不到 syncTurns 的 foldHold 过滤行");
  const p = negFile("t1-nosync", src.replace(T_SYNC + "\n", ""));
  ok(!t1Ok(t1ArmTriggerHold(p)), "删过滤后 T1 未转红");
});
const t2r = t2BatchHold(SRC);
console.log("    T2 batch:", JSON.stringify({ before: t2r.before, arrival: t2r.arrival, after: t2r.after, frames: t2r.frames }));
check("T2 旧轮收尾+新轮同批（无 arm）⇒ 到达帧旧轮不折叠/无 chip，追平后折叠出条", () => {
  ok(t2Ok(t2r), "T2 未达预期：" + JSON.stringify(t2r));
});
check("T2 负向：删 refreshState 合批登记 ⇒ 到达帧旧轮即折叠（红）", () => {
  ok(src.includes(T_BATCH + "\n"), "找不到 refreshState 合批登记行");
  const p = negFile("t2-nobatch", src.replace(T_BATCH + "\n", ""));
  ok(!t2Ok(t2BatchHold(p)), "删合批登记后 T2 未转红");
});
const t3r = t3SlidingHold(SRC);
console.log("    T3 sliding:", JSON.stringify({ before: { settle: t3r.before.settle, nav: t3r.before.state.navActive, folded: t3r.before.folded }, arrival: { settle: t3r.arrival.settle, nav: t3r.arrival.state.navActive, goal: t3r.arrival.state.goalKind, writer: t3r.arrival.state.writer, folded: t3r.arrival.folded, chips: t3r.arrival.chips }, after: { folded: t3r.after.folded, chips: t3r.after.chips, gap: t3r.after.gap }, frames: t3r.frames }));
check("T3 settle 滑行中遇新轮 ⇒ 既有取消语义不变，且到达帧旧轮不折叠，追平后折叠", () => {
  ok(t3Ok(t3r), "T3 未达预期");
});
check("T3 负向：删 settleYield 的 foldHold 登记 ⇒ 到达帧旧轮即折叠（红）", () => {
  ok(src.includes(T_ADD + "\n"), "找不到 settleYield 的 foldHold 登记行");
  const p = negFile("t3-noadd", src.replace(T_ADD + "\n", ""));
  ok(!t3Ok(t3SlidingHold(p)), "删登记后 T3 未转红");
});
const t4r = t4ReleaseHold(SRC, "reader");
const t4h = t4ReleaseHold(SRC, "hold");
console.log("    T4 release:", JSON.stringify({ reader: { held: t4r.held, after: { writer: t4r.after.state.writer, goal: t4r.after.state.goalKind, folded: t4r.after.folded, chips: t4r.after.chips } }, hold: { held: t4h.held, after: { writer: t4h.after.state.writer, goal: t4h.after.state.goalKind, folded: t4h.after.folded, chips: t4h.after.chips } } }));
check("T4 暂缓中切 reader / hold 离开贴底 ⇒ 唤醒扫描释放，旧轮照常折叠（不永久展开）", () => {
  ok(t4Ok(t4r, "reader"), "reader 释放未达预期");
  ok(t4Ok(t4h, "hold"), "hold 释放未达预期");
});
check("T4 负向：删 refreshState 释放检查 ⇒ 离开贴底后旧轮仍不折叠（红）", () => {
  ok(src.includes(T_RELEASE), "找不到 refreshState 释放检查块");
  const p = negFile("t4-norelease", src.replace(T_RELEASE, ""));
  ok(!t4Ok(t4ReleaseHold(p, "reader"), "reader"), "删释放检查后 T4 reader 未转红");
});
const t5r = t5EnterTrigger(SRC);
console.log("    T5 enter:", JSON.stringify(t5r));
check("T5 C3 防御：gate 开时 turn-trigger 不入场，普通行仍入场", () => {
  ok(t5Ok(t5r), "T5 未达预期：" + JSON.stringify(t5r));
});
check("T5 负向：删 turn-trigger 跳过行 ⇒ 触发行获 data-dshsf-enter 并进入 enterQ（红）", () => {
  ok(src.includes(T_SKIP + "\n"), "找不到 turn-trigger 跳过行");
  const p = negFile("t5-noskip", src.replace(T_SKIP + "\n", ""));
  ok(!t5Ok(t5EnterTrigger(p)), "删跳过行后 T5 未转红");
});

console.log("probe-issue7fix: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
