/**
 * probe-qcard-scan.mjs — 提问卡自动展开「登记/点击分离 + 轮次去重」门（f518f3e7 三改）。
 *
 * 判据：
 *  ① 扫描期间合成 click = 0；rAF 之后 = 1（点击不在扫描帧里发生）。
 *  ② K=15 张新提问卡：扫描阶段同步 click = 0（旧版 = 15，真机 +30ms 量级）→ 成本不再随 K 线性增长。
 *  ③ 同轮次卡片被 React 重建（元素换新）⇒ 不重复点击（旧版按元素去重会再点一次）。
 *  ④ 帧后冲刷：15 张卡在 rAF 冲刷后各点一次、队列清空（无残留/无重复），后续空闲帧不再点击。
 * 负向对照：三条自含运行时回退（同步点击 / 元素去重 / 不清零）+ 旧版 live-r24-backup.js（25c6d586）。
 *
 * 2026-10-29（C8 迁移）：原 ④ 读模块级扫描账 scanMsSinceFrame/scanCountSinceFrame（随诊断面删除），
 *   其判据对象（trace 的每帧扫描成本归因）在产品侧已不存在；改由门禁侧自测覆盖同一风险面：
 *   帧后冲刷时机 + 队列清空 + 空闲帧零新增点击（"扫描的交互成本只在下一帧发生、且只发生一次"）。
 *
 * 用法：node test/gates/probe-qcard-scan.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-qcard-scan.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const PRE = [
  "globalThis.MouseEvent = globalThis.MouseEvent || class { constructor(t, o) { this.type = t; Object.assign(this, o || {}); } };",
  "globalThis.PointerEvent = globalThis.PointerEvent || globalThis.MouseEvent;",
].join("\n");
const EXTRA = [
  "  syncWindows,",
  "  qCardQueueLen: () => (typeof clickQueue !== 'undefined' ? clickQueue.length : -1),",
  "};",
].join("\n");
const HOOK2 = PRE + "\n" + HOOK.replace(/\};$/, EXTRA);

function addCard(env, flow, turn, expanded) {
  const row = env.make("div"); row.setAttribute("data-chat-flow-kind", "assistant"); row.setAttribute("data-chat-turn", String(turn));
  const card = env.make("div"); card.setAttribute("data-tool", "ask_user_question");
  const btn = env.make("button"); btn.setAttribute("aria-expanded", expanded ? "true" : "false");
  card.appendChild(btn); row.appendChild(card); flow.appendChild(row);
  return { row, card, btn };
}
function scenarioScanPhase(srcPath) {
  const env = load(srcPath, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  const c = addCard(env, flow, 1, false);
  let clicks = 0; c.btn.addEventListener("click", () => { clicks += 1; });
  T.syncWindows(flow, false, null, null, null);
  const duringScan = clicks, queued = T.qCardQueueLen();
  env.pump(1);                                          // rAF 冲刷
  return { duringScan, afterRaf: clicks, queued };
}
function scenarioBulk15(srcPath) {
  const env = load(srcPath, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  let clicks = 0;
  for (let i = 1; i <= 15; i += 1) { const c = addCard(env, flow, i, false); c.btn.addEventListener("click", () => { clicks += 1; }); }
  const t0 = process.hrtime.bigint();
  T.syncWindows(flow, false, null, null, null);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { duringScan: clicks, ms: +ms.toFixed(3), queued: T.qCardQueueLen() };
}
function scenarioRebuild(srcPath) {
  const env = load(srcPath, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  let clicks = 0;
  const c1 = addCard(env, flow, 1, false); c1.btn.addEventListener("click", () => { clicks += 1; });
  T.syncWindows(flow, false, null, null, null); env.pump(1);
  const afterFirst = clicks;
  c1.row.remove();                                      // React 重建：同轮次、元素换新
  const c2 = addCard(env, flow, 1, false); c2.btn.addEventListener("click", () => { clicks += 1; });
  T.syncWindows(flow, false, null, null, null); env.pump(1);
  return { afterFirst, total: clicks, queuedAfterRebuild: T.qCardQueueLen() };
}
function scenarioFlush(srcPath) {
  const env = load(srcPath, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  let clicks = 0;
  for (let i = 1; i <= 15; i += 1) { const c = addCard(env, flow, i, false); c.btn.addEventListener("click", () => { clicks += 1; }); }
  T.syncWindows(flow, false, null, null, null);
  const registered = T.qCardQueueLen(), duringScan = clicks;
  env.pump(1);                                            // 帧后冲刷：点击在这一帧发生
  const afterFlush = clicks, queuedAfter = T.qCardQueueLen();
  env.pump(5);                                            // 空闲帧：不得再补点/重放
  return { registered, duringScan, afterFlush, queuedAfter, afterIdle: clicks };
}
const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-qcard-scan target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } }

const s1 = scenarioScanPhase(SRC); console.log("    ① " + JSON.stringify(s1));
check("① 扫描期间 click=0、rAF 后 click=1", () => { eq(s1.duringScan, 0, "扫描期间不应点击"); eq(s1.afterRaf, 1, "rAF 后应恰好点一次"); });
const s2 = scenarioBulk15(SRC); console.log("    ② " + JSON.stringify(s2));
check("② 15 张新卡：扫描阶段同步 click=0（不再随 K 线性叠加同步提交）", () => { eq(s2.duringScan, 0, "扫描阶段不应点击任何一张"); eq(s2.queued, 15, "应登记 15 张待点"); });
const s3 = scenarioRebuild(SRC); console.log("    ③ " + JSON.stringify(s3));
check("③ 同轮次元素重建 ⇒ 不重复点击", () => { eq(s3.afterFirst, 1, "首次应点 1 次"); eq(s3.total, 1, "重建后不得再点"); });
const s4 = scenarioFlush(SRC); console.log("    ④ " + JSON.stringify(s4));
check("④ 帧后冲刷：15 张卡只在本帧各点一次、队列清空、空闲帧不重复", () => {
  eq(s4.duringScan, 0, "扫描期不得点击");
  eq(s4.registered, 15, "扫描期应登记 15 张待点");
  eq(s4.afterFlush, 15, "帧后冲刷应恰好各点一次（不重放/不漏点）");
  eq(s4.queuedAfter, 0, "冲刷后队列必须清空");
  eq(s4.afterIdle, 15, "空闲帧不得重复点击");
});

const src = readFileSync(SRC, "utf8");
check("负向对照①/②：把点击改回扫描内同步执行 ⇒ 必须红", () => {
  const patched = src.replace('  if (clickQueueRaf === 0 && typeof requestAnimationFrame === "function") clickQueueRaf = requestAnimationFrame(runClickQueue);', "  runClickQueue();");
  ok(patched !== src, "无法构造同步点击对照（syncWindows 结构变了，判据需复查）");
  const p = TMP + "/neg-sync-" + sha8 + ".js"; writeFileSync(p, patched);
  const n1 = scenarioScanPhase(p), n2 = scenarioBulk15(p);
  console.log("    NEG sync " + JSON.stringify(n1) + " " + JSON.stringify(n2));
  ok(n1.duringScan > 0 && n2.duringScan === 15, "同步点击对照没有复现红");
});
check("负向对照③：去重退回按元素（qCardKey→null，走 WeakSet）⇒ 重建后重复点击", () => {
  const patched = src.replace("  return turn === null || turn === \"\" ? null : turn;", "  return null;");
  ok(patched !== src, "无法构造元素去重对照（qCardKey 结构变了，判据需复查）");
  const p = TMP + "/neg-elkey-" + sha8 + ".js"; writeFileSync(p, patched);
  const n3 = scenarioRebuild(p);
  console.log("    NEG elkey " + JSON.stringify(n3));
  ok(n3.total === 2, "元素去重对照没有复现重复点击：" + JSON.stringify(n3));
});
check("负向对照④：去掉 rAF 帧后冲刷 ⇒ 队列卡死、点击永不在帧后发生（红）", () => {
  const patched = src.replace('  if (clickQueueRaf === 0 && typeof requestAnimationFrame === "function") clickQueueRaf = requestAnimationFrame(runClickQueue);', "  /* neg: 不排帧后冲刷 */");
  ok(patched !== src, "无法构造无冲刷对照（queueAutoOpen 结构变了，判据需复查）");
  const p = TMP + "/neg-noflush-" + sha8 + ".js"; writeFileSync(p, patched);
  const n4 = scenarioFlush(p);
  console.log("    NEG noflush " + JSON.stringify(n4));
  ok(n4.afterFlush === 0 || n4.queuedAfter > 0, "无冲刷对照没有复现「点击不发生/队列卡死」：" + JSON.stringify(n4));
});

console.log("probe-qcard-scan: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
