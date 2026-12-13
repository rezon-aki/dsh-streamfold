/**
 * probe-readmode.mjs — 「正文到顶时」二选一门的可执行判据。
 *
 * 规格（2026-11-06 用户指令）：
 *   settleToPrompt=true（默认，跑完回到提问处）：一直跟随底部，正文顶到页面顶部也不松手，跑完滑回提问处。
 *   settleToPrompt=false（停下读正文）：触底吸附中、正文行顶部到达页面顶部 ⇒ 对齐到正文顶部并交出写权（零程序化写），
 *     本轮不再自动松手（用户滚回底部恢复跟随后要尊重用户）；该模式下不 settle。
 *   本轮输出结束时插件折叠过程的布局收缩不得把读者拖走：读者态位置基准交给浏览器原生 scroll anchoring（⑥）。
 *
 * 用法：node test/gates/probe-readmode.mjs <client.js>（缺参退 2）
 * 负向对照：源码删掉读正文模式守卫（if (state.settleToPrompt !== false) return false; ⇒ if (true) ...）⇒ ①/② 必须红；
 *   删掉原生锚定开关（syncNativeAnchor 不写 data-dshsf-anchor）⇒ ⑥ 必须红。
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-readmode.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const PRE = [
  "globalThis.MouseEvent = globalThis.MouseEvent || class { constructor(t, o) { this.type = t; Object.assign(this, o || {}); } };",
  "globalThis.PointerEvent = globalThis.PointerEvent || globalThis.MouseEvent;",
].join("\n");
const EXTRA = ["  scanStructure: () => scanStructure(),", "};"];
const HOOK2 = PRE + "\n" + HOOK.replace(/\};$/, EXTRA.join("\n"));

const ANSWER_TOP = 1200;      // 正文行顶部（文档坐标；跟随中不动，正文向下长）
const START_SH = 1700;        // 起始内容高（floor=1100 < 正文顶 ⇒ 还没到页面顶部）
const CH = 600;
const GROW = 40;              // 每帧内容长高（floor 上移）

/** 场景：user 行 + 运行中的 assistant-step 正文行（data-streaming ⇒ 本轮在跑）。 */
function scene(env) {
  const S = makeScene(env, { scrollHeight: START_SH, clientHeight: CH });
  const { scroller, flow } = S;
  const row = env.make("div");
  row.setAttribute("data-chat-flow-kind", "assistant-step");
  row.setAttribute("data-chat-turn", "1");
  row._docTop = ANSWER_TOP;
  row.getBoundingClientRect = () => { const top = row._docTop - scroller.scrollTop; return { top, bottom: top + 400, left: 0, right: 800, width: 800, height: 400, x: 0, y: top }; };
  const mark = env.make("div"); mark.setAttribute("data-streaming", "");
  row.appendChild(mark);
  flow.appendChild(row);
  return { ...S, row, mark };
}

/** 跑到正文顶越过页面顶部（或 60 帧上限）；返回释放/跟随结果。 */
function run(src, readMode) {
  const env = load(src, HOOK2);
  const T = env.win.__sf;
  const S = scene(env);
  T.setState({ settleToPrompt: readMode !== true });
  const floor0 = S.scroller.scrollHeight - S.scroller.clientHeight;
  env.protoSet(S.scroller, floor0);            // 从贴底起步
  T.scanStructure();                           // FULL：登记本轮正文行 + running
  T.mainFollowTick(16.667); env.pump(2);
  const before = T.get();
  let releasedAt = null, releasedTop = null, atFloorBeforeCross = before.writer === "us" && before.goalKind === "tail";
  for (let f = 0; f < 60; f += 1) {
    S.scroller.scrollHeight += GROW;
    T.ensureTickLoop(); env.pump(1);
    const g = T.get();
    if (g.writer === "reader") { releasedAt = f; releasedTop = S.scroller.scrollTop; break; }
  }
  const g = T.get();
  const out = { released: releasedAt !== null, releasedAt, releasedTop, writer: g.writer, goal: g.goalKind, reason: g.releaseReason, atFloorBeforeCross, anchorOn: S.scroller.hasAttribute("data-dshsf-anchor"), top: Math.round(S.scroller.scrollTop * 100) / 100, answerTop: ANSWER_TOP };
  if (releasedAt !== null) {
    // 已松手：继续长 12 帧 —— 零程序化写（留在正文开头）
    for (let f = 0; f < 12; f += 1) { S.scroller.scrollHeight += GROW; T.ensureTickLoop(); env.pump(1); }
    out.topAfterGrow = Math.round(S.scroller.scrollTop * 100) / 100;
    out.writerAfterGrow = T.get().writer;
    out.anchorAfterGrow = S.scroller.hasAttribute("data-dshsf-anchor");
    // 用户滚回底部（取回写权）⇒ 本轮不再自动松手（尊重用户）
    T.rearm();
    for (let f = 0; f < 12; f += 1) { S.scroller.scrollHeight += GROW; T.ensureTickLoop(); env.pump(1); }
    out.writerAfterRearm = T.get().writer;
    out.anchorAfterRearm = S.scroller.hasAttribute("data-dshsf-anchor");
    out.topAfterRearm = Math.round(S.scroller.scrollTop * 100) / 100;
  }
  return out;
}

/** 读者在「正文顶越过页面顶部」之前就上滚交权（不松手）；之后自己滚回底部取回跟尾 —— 下一帧不得在底部直接松手。 */
function runPreCrossRearm(src) {
  const env = load(src, HOOK2);
  const T = env.win.__sf;
  const S = scene(env);
  T.setState({ settleToPrompt: false });
  const floor0 = S.scroller.scrollHeight - S.scroller.clientHeight;
  env.protoSet(S.scroller, floor0);
  T.scanStructure();
  T.mainFollowTick(16.667); env.pump(2);
  T.release("reader");                                  // 读者上滚（此时正文顶还没到页面顶部）
  const anchorAfterRelease = S.scroller.hasAttribute("data-dshsf-anchor");
  for (let f = 0; f < 8; f += 1) { S.scroller.scrollHeight += GROW; T.ensureTickLoop(); env.pump(1); }   // 内容继续长过正文顶
  env.protoSet(S.scroller, S.scroller.scrollHeight - CH);   // 读者自己滚回底部
  T.rearm();
  const wasAtBottom = S.scroller.scrollTop > ANSWER_TOP;
  for (let f = 0; f < 12; f += 1) { S.scroller.scrollHeight += GROW; T.ensureTickLoop(); env.pump(1); }
  const g = T.get();
  return { wasAtBottom, anchorAfterRelease, anchorAfterRearm: S.scroller.hasAttribute("data-dshsf-anchor"), writer: g.writer, goal: g.goalKind, reason: g.releaseReason, top: Math.round(S.scroller.scrollTop * 100) / 100, floor: Math.round((S.scroller.scrollHeight - CH) * 100) / 100 };
}

/** 场景：多加一行本轮过程行（可折叠），用于「收尾折叠」用例。 */
function sceneFold(env) {
  const S = scene(env);
  const proc = env.make("div");
  proc.setAttribute("data-chat-flow-kind", "tool-call");
  proc.setAttribute("data-chat-turn", "1");
  S.flow.insertBefore(proc, S.row);
  return S;
}

/** 读模式松手后结束本轮：折叠收掉正文上方内容（真实浏览器里由 max-height 过渡造成布局收缩）⇒ 读位置不得被拖走。 */
function runTurnEndFold(src) {
  const env = load(src, HOOK2);
  const T = env.win.__sf;
  const S = sceneFold(env);
  T.setState({ settleToPrompt: false });
  env.protoSet(S.scroller, S.scroller.scrollHeight - S.scroller.clientHeight);
  T.scanStructure(); T.mainFollowTick(16.667); env.pump(2);
  let released = false;
  for (let f = 0; f < 60; f += 1) { S.scroller.scrollHeight += GROW; T.ensureTickLoop(); env.pump(1); if (T.get().writer === "reader") { released = true; break; } }
  if (!released) return { error: "no release" };
  for (let f = 0; f < 6; f += 1) { S.scroller.scrollHeight += GROW; T.ensureTickLoop(); env.pump(1); }
  const topBefore = S.scroller.scrollTop;
  const anchorOn = S.scroller.hasAttribute("data-dshsf-anchor");     // 松手后：读者态原生锚定应已开启
  S.mark.removeAttribute("data-streaming");                          // 本轮输出结束：运行标记消失 + 官方收尾 tail
  const tail = env.make("div");
  tail.setAttribute("data-turn-tail", "1");
  tail.setAttribute("data-actions-reveal", "always");
  S.flow.appendChild(tail);
  T.scanStructure();                                                 // 收尾扫描：running → false，登记起滑（读模式不滑）
  env.pump(30);                                                      // armSettle 静默判定窗（48ms×2）
  T.scanStructure();                                                 // 折叠扫描：折本轮过程行
  T.ensureTickLoop(); env.pump(2);
  const SHRINK = 600;                                                // 折叠把正文上方内容收掉的高度（桩 DOM 不自动算布局，这里显式模拟）
  S.row._docTop -= SHRINK; S.scroller.scrollHeight -= SHRINK;
  env.protoSet(S.scroller, S.row._docTop);                           // 桩 DOM 没有真实布局：按浏览器原生锚定的预期补到正文顶（原生写不计插件写）
  const writesBefore = env.gate.scrollWrites;                        // 此后插件必须零程序化写（位置基准已交给浏览器）
  for (let f = 0; f < 10; f += 1) { T.ensureTickLoop(); env.pump(1); }
  const g = T.get();
  const writes = env.gate.scrollWrites - writesBefore;
  const topAfterFold = Math.round(S.scroller.scrollTop * 100) / 100;
  T.rearm();                                                         // 读者回底/新消息 ⇒ 交回写权：原生锚定必须关闭
  S.scroller.scrollHeight += GROW; T.ensureTickLoop(); env.pump(1);
  return { topBefore, want: S.row._docTop, top: topAfterFold, writer: g.writer, goal: g.goalKind, anchorOn, writes, anchorAfterRearm: S.scroller.hasAttribute("data-dshsf-anchor") };
}

const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-readmode target=" + SRC + " sha8=" + sha8);
let fails = 0;
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }

const read = run(SRC, true);
console.log("    READ " + JSON.stringify(read));
check("① 读正文模式：正文顶越过页面顶部 ⇒ 松手并停在正文顶部（对齐，不跟到结尾）", () => {
  ok(read.atFloorBeforeCross === true, "前置：应从贴底跟随起步");
  ok(read.released === true, "正文顶到页面顶部后应松手（没有松手 ⇒ 读正文模式失效）");
  eq(read.writer, "reader", "松手后写权应归读者");
  eq(read.goal, "none", "松手后不应再有我方目标");
  eq(read.reason, "read", "松手原因应为 read");
  ok(Math.abs(read.releasedTop - read.answerTop) <= 1.5, "应精确停在正文顶部（实得 " + read.releasedTop + "，正文顶 " + read.answerTop + "）");
  eq(read.anchorOn, true, "松手后应开启主容器原生锚定（data-dshsf-anchor）");
});
check("② 松手后继续长出正文：零程序化写（停在正文开头）", () => {
  ok(read.released === true, "前置：应先松手");
  ok(Math.abs(read.topAfterGrow - read.answerTop) <= 1.5, "松手后视图不应再动（实得 " + read.topAfterGrow + "）");
  eq(read.writerAfterGrow, "reader", "松手后写权应保持读者");
});
check("③ 用户滚回底部后：本轮不再自动松手（跟随继续）", () => {
  eq(read.writerAfterRearm, "us", "用户回底后应恢复跟随（写权 us）");
  ok(read.topAfterRearm > read.answerTop + 1, "恢复跟随后应继续向底部跟随（实得 " + read.topAfterRearm + "）");
});

const settle = run(SRC, false);
console.log("    SETTLE " + JSON.stringify(settle));
check("④ 跑完回到提问处模式：正文顶到页面顶部也不松手（默认行为不变）", () => {
  eq(settle.released, false, "默认模式不应松手");
  eq(settle.writer, "us", "默认模式应保持跟随写权");
  eq(settle.anchorOn, false, "默认档不松手 ⇒ 不应开启原生锚定");
});

const pre = runPreCrossRearm(SRC);
console.log("    PRECROSS-REARM " + JSON.stringify(pre));
check("⑤ 读者滚过再滚回底部 ⇒ 不抢（继续跟随，不在底部直接松手）", () => {
  ok(pre.wasAtBottom === true, "前置：回底时应已越过正文顶");
  eq(pre.writer, "us", "回底后应继续跟随（不得在底部 release，实得 reason=" + pre.reason + "）");
  eq(pre.goal, "tail", "回底后目标应为尾");
  ok(pre.top > ANSWER_TOP + 1, "回底后应继续向底部跟随（实得 " + pre.top + "）");
  eq(pre.anchorAfterRelease, true, "读者上滚交权后应开启原生锚定");
  eq(pre.anchorAfterRearm, false, "回底取回写权后必须摘掉原生锚定属性");
});

const fold = runTurnEndFold(SRC);
console.log("    FOLD " + JSON.stringify(fold));
check("⑥ 读正文模式：本轮结束折叠收掉正文上方内容 ⇒ 读者态零程序化写、位置基准交给浏览器原生锚定", () => {
  ok(fold.error === undefined, "前置失败：" + fold.error);
  ok(Math.abs(fold.topBefore - ANSWER_TOP) <= 1.5, "前置：松手后应停在正文顶（实得 " + fold.topBefore + "）");
  eq(fold.anchorOn, true, "松手后主容器必须带 data-dshsf-anchor（原生锚定接管位置基准）");
  eq(fold.writes, 0, "收尾折叠窗口内必须零程序化写（实得 " + fold.writes + " 次）");
  eq(fold.writer, "reader", "收尾折叠后写权应仍是读者");
  eq(fold.goal, "none", "收尾折叠后不应改为跟尾");
  ok(Math.abs(fold.top - fold.want) <= 1.5, "插件不得把视图挪走（实得 top=" + fold.top + "，正文顶=" + fold.want + "）");
  eq(fold.anchorAfterRearm, false, "回底取回写权后必须摘掉原生锚定属性");
});

check("负向对照：删掉原生锚定开关 ⇒ ⑥ 必须红（松手后不再开启锚定）", () => {
  const src = readFileSync(SRC, "utf8");
  const needle = 'want.setAttribute("data-dshsf-anchor", "")';
  ok(src.includes(needle), "找不到原生锚定开关（结构变了，判据需复查）");
  const p = TMP + "/neg-anchor-" + sha8 + ".js";
  writeFileSync(p, src.replace(needle, "void want"));
  const neg = runTurnEndFold(p);
  console.log("    NEG-ANCHOR " + JSON.stringify({ anchorOn: neg.anchorOn, writes: neg.writes, writer: neg.writer }));
  eq(neg.anchorOn, false, "负向对照仍然开启了原生锚定 ⇒ 判据没有检出坏构建");
});

check("负向对照：删掉读正文模式守卫 ⇒ ①/② 必须红", () => {
  const src = readFileSync(SRC, "utf8");
  const needle = "  if (state.settleToPrompt !== false) return false;";
  ok(src.includes(needle), "找不到读正文模式守卫（结构变了，判据需复查）");
  const p = TMP + "/neg-readmode-" + sha8 + ".js";
  writeFileSync(p, src.replace(needle, "  if (true) return false;   // neg: 读正文模式失效"));
  const neg = run(p, true);
  console.log("    NEG " + JSON.stringify({ released: neg.released, writer: neg.writer }));
  ok(neg.released === false, "负向对照仍然松手 ⇒ 判据没有检出坏构建");
});

console.log("probe-readmode: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
