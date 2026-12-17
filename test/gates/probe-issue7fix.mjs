/**
 * probe-issue7fix.mjs — issue #7 流式停跟三处修复（issue7fix e1）：
 *  R1 自动回跳（跑完回到提问处）后本轮继续流式 / 新轮由 turn-trigger·context 开启无 user 行 ⇒ 自动接回底部；
 *     用户主动上滚或点开折叠仍不抢（hold/release 清 autoTail）。
 *  R2 运行标记短暂断档 + 末尾行缺 data-chat-turn（触发/第三方卡）不再误判跑完并自动回跳；真正跑完仍回提问处。
 *  R3 reset/容器重建后离底在官方 nearBottom 25px 容差内（且非顶端 0）时重新接回跟随；>25px 仍停读者。
 * 负向对照自含：删 autoTail 自动回尾 / hold 不清 autoTail / 恢复旧 lastTurn / openLastTurn 恒真 / reset 阈值退回 0.5。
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

console.log("probe-issue7fix: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
