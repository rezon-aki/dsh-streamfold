/**
 * probe-idle-frame.mjs — T10(a) 空闲首帧回归门（按现行口径新建，不复活退役断言）。
 *
 * 历史真 bug：帧循环停摆后重启，lastTickTs 未复位 ⇒ 首帧 dt 被钳到 500ms ⇒
 * 一帧走完约 99% 的 gap（瞬跳）。修法在 ensureTickLoop 里 lastTickTs = 0。
 * 本探针：静置 10s 后点置顶条，测「重新起帧的第一帧位移」必须是正常帧量级。
 *
 * 用法：node test/gates/probe-idle-frame.mjs <client.js>（缺参退 2）
 * 负向对照：运行时把候选的 dt 复位移除（等价坏构建：.scratch/rebuild/client-before-dtfix.js
 *   因缺 gateOfficialMode 等符号无法在 sfh 加载器下运行），必须复现瞬跳。
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-idle-frame.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const TARGET = 988, FLOOR = 4400;
const FIRST_STEP_MAX = 50;      // 正常一帧量级；历史 bug 一帧吞 ~3300px
const NEG_TELEPORT_MIN = 200;   // 负向对照必须至少瞬跳这么多才算复现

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
function negPatch(src) {
  const m = src.match(/function ensureTickLoop\(\) \{[\s\S]*?\n\}/);
  if (m === null) return null;
  const body = m[0].replace(/\n\s*lastTickTs = 0;.*(?=\n)/, "");
  if (body === m[0]) return null;
  return src.replace(m[0], body);
}

const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-idle-frame target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, msg) { if (a !== b) throw new Error((msg || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, msg) { if (!c) throw new Error(msg || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } }

const pos = measure(SRC);
console.log("    POS " + JSON.stringify(pos));
check("A1 空闲 10s 后首帧位移为正常帧量级（不吞整段 gap）", () => {
  ok(pos.error === undefined, "前置失败：" + pos.error);
  ok(Math.abs(pos.gap0) > 1000, "前置 gap 太小，判不出瞬跳：gap0=" + pos.gap0);
  ok(Math.abs(pos.step1) <= FIRST_STEP_MAX, "首帧位移过大（瞬跳）：step1=" + pos.step1 + "px，gap0=" + pos.gap0 + "px");
  eq(pos.final, TARGET, "后续应收敛到置顶行 988");
});

check("A2 负向对照：等价坏构建（移除 dt 复位）必须复现瞬跳", () => {
  const patched = negPatch(readFileSync(SRC, "utf8"));
  ok(patched !== null, "无法从候选构造负向对照（ensureTickLoop / lastTickTs 结构变了，判据需复查）");
  const p = TMP + "/neg-dt-" + sha8 + ".js";
  writeFileSync(p, patched);
  const neg = measure(p);
  console.log("    NEG " + JSON.stringify(neg));
  ok(neg.error === undefined, "负向对照前置失败：" + neg.error);
  ok(Math.abs(neg.step1) > NEG_TELEPORT_MIN, "负向对照没有复现瞬跳（step1=" + neg.step1 + "）⇒ 判据可能已失效");
});

console.log("probe-idle-frame: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
