/**
 * probe-settle-timeout.mjs — 「先滑后折」不得被兜底终止切断门（task-1/task-2）。
 *
 * 两条会把「跑完回到提问处」在**到位前**放行折叠的兜底路径：
 *   A. 绝对墙钟：settleUntil 只在"刚跑完"那一刻设一次（1400ms 下限）⇒ 长滑行被切断（task-1 修）；
 *   B. 看门狗把**长顿**判成卡住：帧间隔 > NAV_STALL_MS(1200ms) 时它先于那一帧的 rAF 跑，看到 navProgressAt
 *      已过期 ⇒ abortStuckNav()（task-2 修：帧循环活着的长顿不算卡住）。
 * 契约：① 元素导航只要还在推进，折叠就要被压到到位之后；② settleUntil 续期有界（≤ now+SETTLE_MAX_MS）；
 *      ③ 长顿不得触发 abort；④ 有界不破：守卫只在帧循环活着时生效，停循环仍走墙钟终止。
 *
 * 负向对照：删掉 task-1 的续期行 / 删掉 task-2 的长顿守卫行 ⇒ 对应用例必须红。
 *
 * 用法：node test/gates/probe-settle-timeout.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-settle-timeout.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const HOOK2 = HOOK.replace(/\};$/, [
  "  settleTurn: () => settleTurn,",
  "  until: () => settleUntil,",
  "  now: () => performance.now(),   // 沙箱虚拟时钟（探针进程里的 performance.now 是 Node 真钟，不能混用）",
  "  ticking: () => ticking,",
  "  armSettle: (flow, turn) => armSettle(flow, turn),",
  "  markSettle: (t) => { settleTurn = t; settleUntil = performance.now() + SETTLE_MAX_MS; },",
  "};",
].join("\n"));

/** 会话：user 行 + 提问卡行（落点）——距离拉大到一次 500ms 帧推不完。 */
function scene(env) {
  const S = makeScene(env, { scrollHeight: 20000, clientHeight: 600 });
  const { scroller, flow } = S;
  const mk = (docTop, h) => {
    const el = env.make("div");
    el.setAttribute("data-chat-flow-kind", "assistant-step");
    el.setAttribute("data-chat-turn", "1");
    el._docTop = docTop;
    el.getBoundingClientRect = () => { const top = el._docTop - scroller.scrollTop; return { top, bottom: top + h, left: 0, right: 800, width: 800, height: h, x: 0, y: top }; };
    flow.appendChild(el);
    return el;
  };
  mk(1500, 400);
  const qRow = mk(8000, 400);
  const card = env.make("div"); card.setAttribute("data-tool", "ask_user_question");
  const btn = env.make("button"); btn.setAttribute("aria-expanded", "true");
  card.appendChild(btn); qRow.appendChild(card);
  return { ...S, qRow };
}

/** 起滑并跑帧。stepMs = 每帧墙钟步长（帧 dt 会被 tick 自己 clamp 到 500ms）。teleport：起滑后把位置挪到距落点 0.6px（模拟零步停机）。 */
function run(src, stepMs, teleport) {
  const env = load(src, HOOK2);
  const T = env.win.__sf;
  const S = scene(env);
  T.setState({ animations: false });
  env.protoSet(S.scroller, 19400);
  T.mainFollowTick(16.667); env.pump(2);
  if (T.get().writer !== "us" || T.get().goalKind !== "tail") return { err: "前置不成立：未贴底跟随" };
  if (T.settleToPrompt(S.flow) !== true) return { err: "前置不成立：settleToPrompt 没起滑" };
  T.markSettle("1");
  if (teleport) env.protoSet(S.scroller, S.qRow._docTop - 12 - 2);     // 距落点 2px：单帧步长 <0.5px 被物理像素吸收 ⇒ 零步停机（又 >0.5px 到位容差，不会被判到位）
  const frames = [];
  let clearFrame = -1, arriveFrame = -1, maxAhead = 0;
  for (let i = 0; i < 400; i += 1) {
    env.pump(1, stepMs);
    const g = T.get();
    const left = S.qRow._docTop - 12 - S.scroller.scrollTop;
    const ahead = T.until() - T.now();
    if (ahead > maxAhead) maxAhead = ahead;
    if (arriveFrame < 0 && Math.abs(left) <= 1.5) arriveFrame = i;
    // 门禁侧"放行/中止"观测：协调闩锁被清（settleTurn=null）或写权掉出 us 且未到位 ⇒ 折叠会被提前放行。
    // 旧断言读 lastSettle().why / navAbortCount（C8 已删）；这里只看可见状态，等价覆盖"长顿被误杀"。
    if (clearFrame < 0 && (T.settleTurn() === null || (g.navActive === false && Math.abs(left) > 1.5))) clearFrame = i;
    frames.push({ i, top: +S.scroller.scrollTop.toFixed(0), left: +left.toFixed(0), nav: g.navActive ? 1 : 0, goal: g.goalKind, ahead: +ahead.toFixed(0) });
    if (arriveFrame >= 0 && clearFrame >= 0) break;
    if (arriveFrame < 0 && clearFrame >= 0) break;   // 卡住路径：到位不了也没关系
  }
  return { arriveFrame, clearFrame, maxAhead: +maxAhead.toFixed(0), ticking: T.ticking(), frames };
}

const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
const srcText = readFileSync(SRC, "utf8");
console.log("probe-settle-timeout target=" + SRC + " sha8=" + sha8);
let fails = 0;
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function brief(r) { return { arrive: r.arriveFrame, clear: r.clearFrame, maxAhead: r.maxAhead }; }

/* ---- A：墙钟路径（800ms 长帧：> 兜底 1400ms/2 帧，< 看门狗 1200ms） ---- */
const a = run(SRC, 800);
console.log("    A(800ms) " + JSON.stringify(brief(a)));
check("① 长滑行遇长帧：折叠不得早于到位（先滑后折）", () => {
  ok(!a.err, a.err || "");
  ok(a.arriveFrame >= 0, "窗口内应到位");
  ok(a.clearFrame < 0 || a.clearFrame >= a.arriveFrame, "折叠/放行帧 " + a.clearFrame + " 早于到位帧 " + a.arriveFrame);
});
check("② 续期有界：兜底墙钟任何一帧都不超过 now+SETTLE_MAX_MS", () => { ok(a.maxAhead <= 1401, "最大超前 " + a.maxAhead + "ms"); });

/* ---- B：看门狗路径（3000ms 长帧：帧间隔 > NAV_STALL_MS ⇒ 修前必被误判 stuck） ---- */
const byWatchdog = run(SRC, 3000);
console.log("    B(3000ms) " + JSON.stringify(brief(byWatchdog)));
check("③ 长顿（3s 帧）不得被看门狗误判成卡住", () => {
  ok(!byWatchdog.err, byWatchdog.err || "");
  ok(byWatchdog.arriveFrame >= 0, "长顿之后应仍能到位（看门狗不得误杀成 reader/清掉协调）");
  ok(byWatchdog.clearFrame < 0 || byWatchdog.clearFrame >= byWatchdog.arriveFrame, "折叠早于到位：" + byWatchdog.clearFrame + " < " + byWatchdog.arriveFrame);
});

/* ---- C：有界性不破（静态）——帧循环已停时墙钟判据仍是最终兜底 ----
 *  说明：本 stub 的亚像素量化会让"零步目标"慢慢爬到位，造不出永久零步停机；这里钉结构，
 *  行为侧由 .scratch/verify/tmp/j2-probe.mjs 的 long-stall 夹具在门外观测（见 HANDOFF）。 */
const GUARD = "    if (ticking && performance.now() - lastTickTs > NAV_STALL_MS) { armNavWatchdog(NAV_STALL_MS); return; }";
check("④ 有界不破：长顿守卫只在帧循环活着时生效，停循环仍走墙钟终止", () => {
  ok(srcText.includes(GUARD), "缺 task-2 长顿守卫行");
  const tail = srcText.slice(srcText.indexOf(GUARD) + GUARD.length, srcText.indexOf(GUARD) + GUARD.length + 160);
  ok(/abortStuckNav\(\)/.test(tail), "守卫行之后必须紧跟 abortStuckNav()（帧循环已停时仍会终止）");
  ok(/if \(disposed \|\| !navActive\) return;/.test(srcText), "看门狗入口仍有 disposed/navActive 守卫");
  ok(/if \(performance\.now\(\) - navProgressAt < NAV_STALL_MS\)/.test(srcText), "有推进续期仍在（abort 只针对零进展）");
});

function neg(from, to, tag, stepMs, teleport) {
  ok(srcText.includes(from), "找不到补丁锚点（" + tag + "）：" + from.slice(0, 60));
  const p = TMP + "/neg-" + tag + "-" + sha8 + ".js";
  writeFileSync(p, srcText.replace(from, to));
  return run(p, stepMs, teleport);
}

check("负向对照 A：删掉 task-1 的续期行 ⇒ ① 必须红", () => {
  const neg1 = neg("  if (settleTurn !== null && navActive && goalKind === \"element\" && moving) settleUntil = Math.max(settleUntil, performance.now() + SETTLE_MAX_MS);", "  /* neg1: no renew */", "n1", 800);
  console.log("    NEG-A " + JSON.stringify(brief(neg1)));
  ok(neg1.clearFrame >= 0, "负向对照里折叠都没发生 ⇒ 判据失效");
  ok(neg1.arriveFrame < 0 || neg1.clearFrame < neg1.arriveFrame, "负向对照没有复现「到位前就折」⇒ 判据不灵敏");
});

check("负向对照 B：删掉 task-2 的长顿守卫行 ⇒ ③ 必须红", () => {
  const neg2 = neg(GUARD, "    /* neg2: no jank guard */", "n2", 3000);
  console.log("    NEG-B " + JSON.stringify(brief(neg2)));
  ok(neg2.clearFrame >= 0 && (neg2.arriveFrame < 0 || neg2.clearFrame < neg2.arriveFrame), "负向对照没有复现「长顿被判卡住（协调被提前放行）」⇒ 判据不灵敏：" + JSON.stringify(brief(neg2)));
});

/* ---- D：布局塌陷（task-3）——跑完边的重排不得与滑行重叠（窄版：推迟边沿，不推迟 navigate） ---- */
function runCollapse(src) {
  const env = load(src, HOOK2);
  const T = env.win.__sf;
  const S = scene(env);
  T.setState({ animations: false });
  env.protoSet(S.scroller, 19400);
  T.mainFollowTick(16.667); env.pump(2);
  T.armSettle(S.flow, "1");                           // 走"刚跑完"边沿路径
  let navStart = -1;
  for (let i = 0; i < 40; i += 1) {
    if (i < 10) S.scroller.scrollHeight -= 37;        // ~370px 塌陷（真机实测），10 帧塌完
    env.pump(1, 16.7);
    if (navStart < 0 && T.get().navActive) navStart = i;
  }
  return { navStart, collapseEnd: 9 };
}
const col = runCollapse(SRC);
console.log("    D(塌陷) " + JSON.stringify(col));
check("⑤ 起滑必须等布局塌完（重排不与滑行重叠）", () => {
  ok(col.navStart >= 0, "窗口内没起滑 ⇒ 静默闸没放行");
  ok(col.navStart > col.collapseEnd, "起滑帧 " + col.navStart + " 落在塌陷期内（塌到 f" + col.collapseEnd + "）");
});

check("负向对照 C：拿掉静默检查（立刻起滑）⇒ ⑤ 必须红", () => {
  const from = "  if (a.n < 2 && performance.now() - a.t0 < 350) { setTimeout(settleArmTick, 48); return; }";
  ok(srcText.includes(from), "找不到静默检查行");
  const p = TMP + "/neg-n3-" + sha8 + ".js";
  writeFileSync(p, srcText.replace(from, ""));
  const neg3 = runCollapse(p);
  console.log("    NEG-C " + JSON.stringify(neg3));
  ok(neg3.navStart >= 0 && neg3.navStart <= neg3.collapseEnd, "负向对照没复现「塌陷期内就起滑」⇒ 判据不灵敏");
});

console.log("probe-settle-timeout: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);