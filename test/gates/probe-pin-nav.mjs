/**
 * probe-pin-nav.mjs — T10(b) 置顶条点击导航回归门（按现行口径新建，不复活退役断言）。
 *
 * 判据（**只覆盖滑行期间**；到位之后的行为归现行口径 probe-follow，见 ACCEPT.md §12/§13）：
 *       点置顶条 ⇒ 精确落到置顶行(988)；滑行全程 writer=us；滑行途中不被官方贴底写拽回。
 * 用法：node test/gates/probe-pin-nav.mjs <client.js>（缺参退 2）
 * 2026-10-29 C8 迁移：releaseBy/blocked 内部计数已删除 ⇒ 门禁侧自测——夹具逐帧模拟官方贴底写
 *   （env.officialWrite 记尝试数），断言"尝试确实发生 + 全程 writer=us + 未被拽回 + 精确落位"。
 *   旧断言 external==0 ⇔ 全程 writer=us（release 一旦发生写权立刻掉 reader）；旧 blocked>0 ⇔ 官方写
 *   尝试没有把视图拽走（被吸收）。负向对照：把 absorbTop 的贴底吸收退回旧 release("external") 行为
 *   （等价坏构建），必须复现「写权掉 reader / 被拽回 / 落不到 988」。
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-pin-nav.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const TARGET = 988, FLOOR = 4400;

function measure(src) {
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
    attempts: env.gate.officialAttempts - attempts0,
    frames, navActive: g.navActive };
}
/** 等价坏构建：把 absorbTop 的贴底吸收退回旧行为（release("external") + 放行）。
 *  锚点 = absorbTop 的 us 分支起点（C8 后无 snapBlocked 可锚，锚在"恢复我方位置"那行之前）。 */
function negPatch(src) {
  const needle = "      const keep = followWrote === null ? desc.get.call(el) : followWrote;";
  const i = src.indexOf(needle);
  if (i < 0) return null;
  return src.slice(0, i) + "      if (writer === WRITER_US) { release(\"external\"); return false; }   // neg control\n" + src.slice(i);
}

const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-pin-nav target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, msg) { if (a !== b) throw new Error((msg || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, msg) { if (!c) throw new Error(msg || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } }

const pos = measure(SRC);
console.log("    POS " + JSON.stringify(pos));
check("B1 点置顶条精确落位 / 全程 writer=us（无 external 交权）/ 不被贴底写拽回", () => {
  ok(pos.error === undefined, "前置失败：" + pos.error);
  eq(pos.final, TARGET, "应精确落到置顶行 988");
  ok(pos.writerAlwaysUs, "全程 writer 必须为 us（实得 " + pos.writer + "；掉 reader = 发生了交权）");
  ok(pos.pulledBack === false, "导航途中被官方贴底写拽回");
  ok(pos.attempts > 0, "夹具确实在滑行途中模拟了官方贴底写（没有它就测不到吸收）");
});

check("B2 负向对照：等价坏构建（吸收退回 release(external)）必须被拽回", () => {
  const patched = negPatch(readFileSync(SRC, "utf8"));
  ok(patched !== null, "无法从候选构造负向对照（absorbTop 结构变了，判据需复查）");
  const p = TMP + "/neg-pin-" + sha8 + ".js";
  writeFileSync(p, patched);
  const neg = measure(p);
  console.log("    NEG " + JSON.stringify(neg));
  ok(neg.error === undefined, "负向对照前置失败：" + neg.error);
  ok(neg.pulledBack === true || neg.writerAlwaysUs === false || neg.final !== TARGET,
    "负向对照没有复现「被拽回 / 交权掉 reader / 落不到 988」⇒ 判据可能已失效：" + JSON.stringify(neg));
});

console.log("probe-pin-nav: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
