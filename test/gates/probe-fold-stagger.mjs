/**
 * probe-fold-stagger.mjs — 批量收/展的错峰节奏门（task-23 新契约）
 *
 * 判据（task-22 用户点名：瞬时判据从行数改为场景；展开从上往下 3 个一组）：
 *  ① 9 行同轮 ⇒ 恰好 3 个波次、每波 3 行、波次顺序 = 文档顺序从下往上（收起）；
 *  ② 错峰期间新一轮决策（clearFoldTimers）⇒ 未播批次作废（收/展两侧都测）；
 *  ③ 场景判据：单轮 30/84 行 ⇒ 错峰；单轮 85 行 ⇒ 瞬时（时长护栏）；跨 ≥2 轮任意行数 ⇒ 瞬时；
 *  ④ 布局读段数仍是常数 2（错峰不增加读；9 行与 6 行同值）；
 *  ⑤ 展开：单轮 9 行 ⇒ 3 波、从上往下；9 行全部展完（不被 animBudget 截断）；跨 2 轮 ⇒ 瞬时。
 * 负向对照：自含（FOLD_CHUNK→999 = 一次全折）。旧契约实现（>30 行即瞬时、无 unfoldBatch）在 ③/⑤ 上应红。
 *
 * 2026-10-11（迁移阶段 1）解耦：④ 不再读客户端模块级 layoutReads（热路径量纲，迁移中只搬聚合），
 *   改为本夹具自装计量——包住行元素的强制布局读入口（getBoundingClientRect / offsetHeight）与写入口
 *   （setAttribute / style.*），把"同一写计数下的连续读"算作一段。foldBatch 的计划是「① 批量量高（N 次
 *   rect，同段）→ ② 逐行写起点 → ③ 一次 flush 读」，因此段数恒为 2、与行数无关：与旧断言
 *   layoutReads===2 同义，且直接量在 DOM 调用上（客户端计数说谎也会被抓到）。
 *
 * 用法：node test/gates/probe-fold-stagger.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-fold-stagger.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const EXTRA = [
  "  foldBatch, applyFold,",
  "  unfoldBatch: (typeof unfoldBatch === 'function' ? unfoldBatch : null),",
  "  foldIsInstant: (typeof foldIsInstant === 'function' ? foldIsInstant : null),",
  "  clearFoldTimers: (typeof clearFoldTimers === 'function' ? clearFoldTimers : () => {}),",
  "  foldTimerCount: () => (typeof foldTimers !== 'undefined' ? foldTimers.length : 0),",
  "};",
].join("\n");
const HOOK2 = HOOK.replace(/\};$/, EXTRA);

function makeRows(env, flow, n, turn) {
  const rows = [];
  const t = turn === undefined ? "1" : String(turn);
  for (let i = 0; i < n; i += 1) {
    const r = env.make("div");
    r.setAttribute("data-chat-flow-kind", "assistant");
    r.setAttribute("data-chat-turn", t);
    r.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 800, width: 800, height: 40, x: 0, y: 0 });
    flow.appendChild(r);
    rows.push(r);
  }
  return rows;
}
function multiRows(env, flow, per, turns) { const all = []; for (let t = 1; t <= turns; t += 1) all.push.apply(all, makeRows(env, flow, per, t)); return all; }
/** 自装布局读计量：读入口 = rect/offsetHeight（记下当时的"行写计数"），写入口 = setAttribute/style.*。
 *  bursts() = 读到不同写计数的次数 ⇒ 真发生强制重排的"读段"数。 */
function meterRows(rows) {
  const seen = []; let writes = 0;
  for (const row of rows) {
    const rect0 = row.getBoundingClientRect.bind(row);
    row.getBoundingClientRect = () => { seen.push(writes); return rect0(); };
    const h0 = row.offsetHeight;
    Object.defineProperty(row, "offsetHeight", { configurable: true, get() { seen.push(writes); return h0; } });
    const sa = row.setAttribute.bind(row);
    row.setAttribute = (k, v) => { writes += 1; return sa(k, v); };
    const st = row.style;
    row.style = new Proxy(st, { get: (t, k) => t[k], set: (t, k, v) => { writes += 1; t[k] = v; return true; } });
  }
  return { bursts: () => { let n = 0, last = -1; for (const w of seen) { if (w !== last) { n += 1; last = w; } } return n; }, reads: seen.length };
}
function groupWaves(events) { const m = new Map(); for (const e of events) { if (!m.has(e.t)) m.set(e.t, []); m.get(e.t).push(e.i); } return Array.from(m.entries()).map(([t, idx]) => ({ t, idx: idx.slice().sort((a, b) => a - b) })); }
function record(env, rows, ms, wantFolded) {
  const seen = rows.map(() => false); const ev = [];
  const rec = () => { for (let i = 0; i < rows.length; i += 1) { const has = rows[i].hasAttribute("data-dshsf-folded"); if (!seen[i] && (wantFolded ? has : !has)) { seen[i] = true; ev.push({ i, t: env.clockNow() }); } } };
  rec(); for (let t = 0; t < ms; t += 10) { env.pump(1, 10); rec(); } return groupWaves(ev);
}
const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-fold-stagger target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } }

function wavesFor(srcPath) {
  const env = load(srcPath, HOOK2);
  const { flow } = makeScene(env);
  const T = env.win.__sf;
  const rows = makeRows(env, flow, 9, 1);
  const meter = meterRows(rows);
  T.foldBatch(rows, true);
  const reads = meter.bursts();
  const waves = record(env, rows, 400, true);
  return { env, T, rows, reads, waves };
}

const pos = wavesFor(SRC);
console.log("    POS waves=" + JSON.stringify(pos.waves) + "  layoutReadBursts=" + pos.reads + "  foldTimers=" + pos.T.foldTimerCount());
check("① 单轮 9 行 ⇒ 恰好 3 波、每波 3 行、从下往上（{6,7,8}→{3,4,5}→{0,1,2}）", () => {
  eq(pos.waves.length, 3, "波次数");
  ok(pos.waves.every((w) => w.idx.length === 3), "每波行数：" + JSON.stringify(pos.waves.map((w) => w.idx.length)));
  eq(JSON.stringify(pos.waves[0].idx), JSON.stringify([6, 7, 8]), "第 1 波应为文档顺序最下面 3 行");
  eq(JSON.stringify(pos.waves[1].idx), JSON.stringify([3, 4, 5]), "第 2 波");
  eq(JSON.stringify(pos.waves[2].idx), JSON.stringify([0, 1, 2]), "第 3 波");
  ok(pos.waves[1].t - pos.waves[0].t === 70 && pos.waves[2].t - pos.waves[1].t === 70, "波次间隔应 70ms：" + JSON.stringify(pos.waves.map((w) => w.t)));
});
check("④ 布局读段数 = 常数 2（错峰不增加）", () => {
  eq(pos.reads, 2, "9 行的布局读段数");
  const env2 = load(SRC, HOOK2); const { flow: f2 } = makeScene(env2); const T2 = env2.win.__sf;
  const rows6 = makeRows(env2, f2, 6, 1);
  const m6 = meterRows(rows6);
  T2.foldBatch(rows6, true);
  eq(m6.bursts(), 2, "6 行的布局读段数（应与 9 行相同）");
});
check("② 错峰期间新一轮决策 ⇒ 未播批次作废（收起侧）", () => {
  const env = load(SRC, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  const rows = makeRows(env, flow, 9, 1);
  T.foldBatch(rows, true);
  ok(rows[6].hasAttribute("data-dshsf-folded") && !rows[0].hasAttribute("data-dshsf-folded"), "前置：第 1 波应已落地、上排未折");
  T.clearFoldTimers();
  T.applyFold(rows[6], false, true);
  for (let k = 0; k < 40; k += 1) env.pump(1, 10);
  ok(!rows[6].hasAttribute("data-dshsf-folded"), "用户刚展开的行被折回了");
  for (const i of [0, 1, 2, 3, 4, 5]) ok(!rows[i].hasAttribute("data-dshsf-folded"), "未播批次仍折了第 " + i + " 行");
  eq(T.foldTimerCount(), 0, "作废后不应残留 foldTimers");
});
check("③a 单轮 30 行 ⇒ 错峰；单轮 84 行 ⇒ 错峰（护栏内）；单轮 85 行 ⇒ 瞬时（超护栏）", () => {
  function timersFor(n) { const env = load(SRC, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf; const rows = makeRows(env, flow, n, 1); T.foldBatch(rows, true); return T.foldTimerCount(); }
  ok(timersFor(30) > 0, "单轮 30 行应错峰（有 foldTimers）");
  ok(timersFor(84) > 0, "单轮 84 行（ceil(84/3)*70=1960 ≤ 2000）应错峰");
  eq(timersFor(85), 0, "单轮 85 行（ceil(85/3)*70=2030 > 2000）应走时长护栏 ⇒ 瞬时");
});
check("③b 跨 ≥2 轮任意行数 ⇒ 瞬时（无 foldTimers，同帧全折）", () => {
  const env = load(SRC, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  const rows = multiRows(env, flow, 20, 2);
  T.foldBatch(rows, true);
  eq(T.foldTimerCount(), 0, "跨 2 轮不得挂定时器");
  eq(rows.filter((r) => r.hasAttribute("data-dshsf-folded")).length, 40, "40 行（2 轮×20）应同帧全折");
});
check("⑤a 单轮 9 行展开 ⇒ 3 波、从上往下（{0,1,2}→{3,4,5}→{6,7,8}），且全部展完（不被 animBudget 截断）", () => {
  const env = load(SRC, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  ok(typeof T.unfoldBatch === "function", "本实现没有 unfoldBatch（旧契约：展开未错峰）");
  const rows = makeRows(env, flow, 9, 1);
  for (const r of rows) { r.setAttribute("data-dshsf-row", ""); r.setAttribute("data-dshsf-folded", ""); }
  T.unfoldBatch(rows, true);
  const waves = record(env, rows, 400, false);
  console.log("    UNFOLD waves=" + JSON.stringify(waves) + "  stillFolded=" + rows.filter((r) => r.hasAttribute("data-dshsf-folded")).length);
  eq(waves.length, 3, "展开波次数");
  eq(JSON.stringify(waves[0].idx), JSON.stringify([0, 1, 2]), "第 1 波应为文档顺序最上面 3 行（与收起方向相反）");
  eq(JSON.stringify(waves[1].idx), JSON.stringify([3, 4, 5]), "第 2 波");
  eq(JSON.stringify(waves[2].idx), JSON.stringify([6, 7, 8]), "第 3 波");
  eq(rows.filter((r) => r.hasAttribute("data-dshsf-folded")).length, 0, "9 行必须全部展完（animBudget 不得截断错峰展开）");
});
check("⑤b 跨 2 轮展开 ⇒ 瞬时（无 foldTimers，同帧全展）", () => {
  const env = load(SRC, HOOK2); const { flow } = makeScene(env); const T = env.win.__sf;
  ok(typeof T.unfoldBatch === "function", "本实现没有 unfoldBatch（旧契约）");
  const rows = multiRows(env, flow, 20, 2);
  for (const r of rows) { r.setAttribute("data-dshsf-row", ""); r.setAttribute("data-dshsf-folded", ""); }
  T.unfoldBatch(rows, true);
  eq(T.foldTimerCount(), 0, "跨 2 轮展开不得挂定时器");
  for (let k = 0; k < 60; k += 1) env.pump(1, 10);
  eq(rows.filter((r) => r.hasAttribute("data-dshsf-folded")).length, 0, "跨 2 轮应同帧全展");
});

check("负向对照（自含）：FOLD_CHUNK→999（一次全折）⇒ 单轮 9 行波次数应塌成 1", () => {
  const src = readFileSync(SRC, "utf8");
  const patched = src.replace(/const FOLD_CHUNK = 3;/, "const FOLD_CHUNK = 999;");
  ok(patched !== src, "无法构造 FOLD_CHUNK 负向对照（常量结构变了，判据需复查）");
  const p = TMP + "/neg-chunk-" + sha8 + ".js"; writeFileSync(p, patched);
  const neg = wavesFor(p);
  console.log("    NEG waves=" + JSON.stringify(neg.waves));
  ok(neg.waves.length === 1 && neg.waves[0].idx.length === 9, "一次全折竟然还是多波 ⇒ 判据失去区分力");
});

console.log("probe-fold-stagger: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
