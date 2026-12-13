/**
 * probe-viewtab.mjs — 折叠模式下切到其他 conversation view tab 再切回：位置必须保住（GitHub #4）。
 *
 * 规格（issue #4，2026-11-02）：会话停在底部跟尾时切到「上下文」/「记忆系统」tab，官方只卸载
 *   [data-chat-flow]（Chat 视图内容），滚动容器 [data-conversation-scroll] 是它的父级、不卸载。
 *   本插件必须把「会话流消失」当会话边界：丢容器绑定 + 交权（releaseReason=reset ⇒ 官方恢复位置那笔
 *   不被 absorbTop 吞掉）；回来后走既有换容器语义：在末端 rearm 继续跟尾，不在末端交给官方恢复
 *   （位置保住，而不是从 0 以 followMaxSpeed 滑到底）。
 *
 * 用法：node test/gates/probe-viewtab.mjs <client.js>（缺参退 2）
 * 负向对照：把 !scroller 分支换回旧写法 if (!scroller) { hidePinBar(); return false; } ⇒ ①/②/③ 必须红。
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-viewtab.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const PRE = [
  "globalThis.MouseEvent = globalThis.MouseEvent || class { constructor(t, o) { this.type = t; Object.assign(this, o || {}); } };",
  "globalThis.PointerEvent = globalThis.PointerEvent || globalThis.MouseEvent;",
].join("\n");
const EXTRA = ["  scanStructure: () => scanStructure(),", "};"];
const HOOK2 = PRE + "\n" + HOOK.replace(/\};$/, EXTRA.join("\n"));

const CH = 600;
const SH0 = 1700;      // 切走前：floor = 1100（跟尾基准 followWrote）
const SH1 = 2200;      // 切回后：floor = 1600（大于旧坐标 ⇒ 旧码吞写后必然停在 1100 一带）
const GROW = 2;   // 慢速流式（120px/s < followMaxSpeed 240px/s）：跟尾应能贴住底

/** 会话场景：滚到贴底、登记行、跑一帧建立绑定与跟尾。 */
function pinned(src) {
  const env = load(src, HOOK2);
  const T = env.win.__sf;
  const S = makeScene(env, { scrollHeight: SH0, clientHeight: CH });
  env.protoSet(S.scroller, SH0 - CH);
  T.scanStructure();
  T.mainFollowTick(16.667);
  env.pump(2);
  return { env, T, S };
}

/** 切走：Chat 卸载（flow 拔掉）→ 内容塌缩 → 浏览器把 scrollTop 钳到 0（原生写 + scroll 事件）。 */
function switchAway(env, T, S) {
  S.flow.remove();
  S.scroller.scrollHeight = CH;
  env.protoSet(S.scroller, 0);
  T.ensureTickLoop();
  env.pump(2);
  const g = T.get();
  return { hasScroller: g.hasScroller, writer: g.writer, goal: g.goalKind, reason: g.releaseReason, top: S.scroller.scrollTop, scrollerNow: T.mainScroller() === null ? null : "present" };
}

/** 切回：flow 重新挂载 + 内容恢复；官方恢复位置那笔按 order 决定先写还是后写。 */
function returnToChat(env, T, S, order) {
  S.scroller.appendChild(S.flow);
  S.scroller.scrollHeight = SH1;
  let landed;
  if (order === "restore-first") {
    landed = env.officialWrite(S.scroller, SH1 - CH);     // 官方 restore：贴底跟尾存的是 null ⇒ 恢复到底
    T.ensureTickLoop();
    env.pump(4);
  } else {
    T.ensureTickLoop();                                   // 插件先跑一帧：此刻还在顶部 ⇒ 不在末端 ⇒ 交权
    env.pump(2);
    landed = env.officialWrite(S.scroller, SH1 - CH);
    T.ensureTickLoop();
    env.pump(4);
  }
  const g = T.get();
  const floor = S.scroller.scrollHeight - S.scroller.clientHeight;
  const out = { landed, hasScroller: g.hasScroller, writer: g.writer, goal: g.goalKind, reason: g.releaseReason, top: Math.round(S.scroller.scrollTop * 100) / 100, floor };
  // 回来接上跟尾后继续流式：视图必须继续贴底（不是钉在旧位置）
  for (let f = 0; f < 40; f += 1) { S.scroller.scrollHeight += GROW; T.ensureTickLoop(); env.pump(1); }
  out.topAfterGrow = Math.round(S.scroller.scrollTop * 100) / 100;
  out.floorAfterGrow = S.scroller.scrollHeight - S.scroller.clientHeight;
  out.writerAfterGrow = T.get().writer;
  return out;
}

const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-viewtab target=" + SRC + " sha8=" + sha8);
let fails = 0;
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }

// ① 切走：会话流消失 ⇒ 当会话边界：丢绑定 + 交权 reset（不能留着 us/tail 等官方恢复写被吞）
const a = pinned(SRC);
const away = switchAway(a.env, a.T, a.S);
console.log("    AWAY " + JSON.stringify(away));
check("① 切到其他 view tab（会话流消失）：丢容器绑定 + 交权 reset，不保留 us/tail", () => {
  eq(away.scrollerNow, null, "离开后主滚动容器应解析不到（Chat 已卸载）");
  eq(away.hasScroller, false, "离开后必须丢掉 followScroller 绑定（否则回来后官方恢复写会被吸收器吞掉）");
  eq(away.writer, "reader", "离开后写权应交给读者");
  eq(away.goal, "none", "离开后不应再有我方目标（tail）");
  eq(away.reason, "reset", "交权原因必须是 reset（官方恢复写才放行）");
});

// ② 切回且官方恢复写后到时：位置必须落在官方恢复点（不是从 0 滑到底）
const b = pinned(SRC);
switchAway(b.env, b.T, b.S);
const backA = returnToChat(b.env, b.T, b.S, "restore-first");
console.log("    BACK-RESTORE-FIRST " + JSON.stringify(backA));
check("② 切回（官方恢复先落地）：位置回到官方恢复点，并继续跟尾", () => {
  eq(backA.hasScroller, true, "回来后必须重新绑定容器");
  ok(Math.abs(backA.top - backA.floor) <= 1, "回来位置应落在恢复点（实得 top=" + backA.top + "，floor=" + backA.floor + "）");
  eq(backA.writer, "us", "回来后应取回写权继续跟尾");
  eq(backA.goal, "tail", "回来后目标应为尾");
  ok(backA.topAfterGrow > backA.top + 20 && backA.floorAfterGrow - backA.topAfterGrow < 40, "回来后继续流式必须继续跟尾（tail 低通滞后 ≤ 2 帧速×τ；实得 " + backA.topAfterGrow + " / " + backA.floorAfterGrow + "）");
});

// ③ 切回且插件帧先跑（官方恢复写后到）：同样必须落在官方恢复点
const c = pinned(SRC);
switchAway(c.env, c.T, c.S);
const backB = returnToChat(c.env, c.T, c.S, "tick-first");
console.log("    BACK-TICK-FIRST " + JSON.stringify(backB));
check("③ 切回（插件帧先跑、官方恢复后到）：恢复写仍须放行，位置不退到旧坐标", () => {
  eq(backB.hasScroller, true, "回来后必须重新绑定容器");
  ok(Math.abs(backB.top - backB.floor) <= 1, "回来位置应落在恢复点（实得 top=" + backB.top + "，floor=" + backB.floor + "）");
  eq(backB.writer, "us", "回来后应取回写权继续跟尾");
  ok(backB.topAfterGrow > backB.top + 20 && backB.floorAfterGrow - backB.topAfterGrow < 40, "回来后继续流式必须继续跟尾（tail 低通滞后 ≤ 2 帧速×τ；实得 " + backB.topAfterGrow + " / " + backB.floorAfterGrow + "）");
});

// 负向对照：删掉本次修复（!scroller 分支回退旧写法）⇒ ①②③ 必须红
check("负向对照：!scroller 分支回退旧写法 ⇒ ①②③ 必须红", () => {
  const src = readFileSync(SRC, "utf8");
  const needle = "if (!scroller) {   // 视图卸载（切 tab）";
  const start = src.indexOf(needle);
  ok(start >= 0, "找不到视图卸载分支（结构变了，判据需复查）");
  const tailMark = "  if (scroller !== followScroller) {";
  const end = src.indexOf(tailMark, start);
  ok(end > start, "找不到视图卸载分支的结束锚点（结构变了，判据需复查）");
  const bad = src.slice(0, start) + "  if (!scroller) { hidePinBar(); return false; }\n" + src.slice(end);
  const p = TMP + "/neg-viewtab-" + sha8 + ".js";
  writeFileSync(p, bad);
  const na = pinned(p);
  const nAway = switchAway(na.env, na.T, na.S);
  console.log("    NEG-AWAY " + JSON.stringify(nAway));
  ok(nAway.hasScroller === true, "负向对照居然丢掉了绑定 ⇒ 判据没有检出坏构建");
  const nBack = returnToChat(na.env, na.T, na.S, "restore-first");
  console.log("    NEG-BACK " + JSON.stringify(nBack));
  ok(Math.abs(nBack.top - nBack.floor) > 1, "负向对照居然保住了位置 ⇒ 判据没有检出坏构建（top=" + nBack.top + " floor=" + nBack.floor + "）");
});

console.log("probe-viewtab: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
