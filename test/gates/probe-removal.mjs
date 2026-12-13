/**
 * probe-removal.mjs — 插件自有节点增删不触发整树扫描门（审计 P2-2 / 任务单 R4）。
 *
 * 判据：移除火花画布 / 折叠条 / 回底按钮 / 置顶条（data-dshsf-spark/chip/jump/pin 根节点）⇒ 扫描 0 次；
 *   移除内容 span / 真实 turn-tail ⇒ 仍保守 FULL（1 次）。计数口径 = HOOK 包 scanStructure（sfh-auto）。
 * 负向对照（自含）：删掉 removedNodes 里的自有节点过滤 ⇒ 自有节点移除变 1 次（红）。
 *
 * 用法：node test/gates/probe-removal.mjs <client.js>（缺参退 2）
 */
import { load, makeScene, hookFor } from "./harness/sfh-auto.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-removal.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });

const SKIP = '        // R4：插件自有节点（火花画布/折叠条/回底/置顶条）增删不是结构重组 —— 不触发整树扫描（只看根标记）\n        if (el.hasAttribute("data-dshsf-spark") || el.hasAttribute("data-dshsf-chip") || el.hasAttribute("data-dshsf-jump") || el.hasAttribute("data-dshsf-pin")) continue;\n';
const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
const BASE = readFileSync(SRC, "utf8");
function build(tag, unfiltered) {
  let src = BASE;
  if (unfiltered) {
    const out = src.replace(SKIP, "");
    if (out === src) throw new Error("负向对照构造失败：removedNodes 自有节点过滤结构变了，判据需复查");
    src = out;
  }
  const p = TMP + "/e2-removal-" + sha8 + "-" + tag + ".js";
  writeFileSync(p, src);
  return p;
}
const CTX = { effect: (fn) => { const d = fn(); return d; }, inject: () => {}, slots: { inject: (n, f) => f(), register: () => () => {} } };

function setup(srcPath) {
  const env = load(srcPath, hookFor(""), {});
  const S = makeScene(env, { scrollHeight: 5000, clientHeight: 600 });
  const mkRow = (kind, turn, attrs = {}) => {
    const r = env.make("div");
    r.setAttribute("data-chat-flow-kind", kind);
    if (turn !== undefined) r.setAttribute("data-chat-turn", String(turn));
    for (const [k, v] of Object.entries(attrs)) r.setAttribute(k, v);
    r._rect = { top: 0, bottom: 40, left: 0, right: 800, width: 800, height: 40, x: 0, y: 0 };
    S.flow.appendChild(r);
    return r;
  };
  mkRow("user", 1);
  const step = mkRow("assistant-step", 1);
  const think = env.make("div"); think.setAttribute("data-variant", "think"); think.setAttribute("data-state", "running");
  const body = env.make("div"); body.setAttribute("class", "x_thinkBody"); think.appendChild(body); step.appendChild(think);
  const tool = env.make("div"); tool.setAttribute("data-tool", "bash"); step.appendChild(tool);
  const tail = mkRow("turn-tail", 1, { "data-turn-tail": "1", "data-actions-reveal": "always" });
  env.exports.apply(CTX);
  env.pump(40);
  return { env, S, step, tail };
}

/** 追加元素 → 投递 added 记录 → settle；重置计数；移除 → 投递 removed 记录 → 返回本批扫描次数。 */
function removalScans(env, parent, el) {
  parent.appendChild(el);
  env.fireMutation([{ type: "childList", target: parent, addedNodes: [el], removedNodes: [] }]);
  env.pump(140);   // 让添加批与 1s 文本兜底的那次扫全部落地（不混入移除计数）
  env.win.__sf.resetScans();
  parent.removeChild(el);
  env.fireMutation([{ type: "childList", target: parent, addedNodes: [], removedNodes: [el] }]);
  env.pump(3);     // 只看移除批的即时排程（1s 兜底不可能在 ~50ms 内再次触发）
  const n = env.win.__sf.scans;
  env.pump(40);    // 收尾：把可能残留的排程跑完，不带到下一例
  return n;
}
function run(srcPath) {
  const { env, S, step } = setup(srcPath);
  const own = (tag, marker, parent) => {
    const el = env.make(tag); el.setAttribute(marker, "");
    return removalScans(env, parent, el);
  };
  const spark = own("canvas", "data-dshsf-spark", env.body);
  const chip = own("button", "data-dshsf-chip", S.flow);
  const jump = own("div", "data-dshsf-jump", S.flow);
  const pin = own("div", "data-dshsf-pin", env.body);
  const span = env.make("span");
  const content = removalScans(env, step, span);
  const tailEl = env.make("div"); tailEl.setAttribute("data-turn-tail", "2"); tailEl.setAttribute("data-actions-reveal", "always");
  const tail = removalScans(env, S.flow, tailEl);
  return { spark, chip, jump, pin, content, tail };
}

console.log("probe-removal target=" + SRC + " sha8=" + sha8);
let fails = 0;
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }

const pos = run(build("pos", false)); console.log("    POS " + JSON.stringify(pos));
check("POS 自有节点移除：spark/chip/jump/pin 增删均 0 次扫描", () => {
  ok(pos.spark === 0, "spark 画布移除触发了扫描：" + pos.spark);
  ok(pos.chip === 0, "chip 折叠条移除触发了扫描：" + pos.chip);
  ok(pos.jump === 0, "jump 回底按钮移除触发了扫描：" + pos.jump);
  ok(pos.pin === 0, "pin 置顶条移除触发了扫描：" + pos.pin);
});
check("POS 保守行为保留：内容 span / 真实 tail 移除仍各 1 次 FULL 扫", () => {
  ok(pos.content === 1, "内容 span 移除应 1 次扫描（实得 " + pos.content + "）");
  ok(pos.tail === 1, "真实 tail 移除应 1 次扫描（实得 " + pos.tail + "）");
});

const neg = run(build("neg-nofilter", true)); console.log("    NEG " + JSON.stringify(neg));
check("NEG 去掉自有节点过滤 ⇒ spark/chip 移除变 1 次扫描、内容/真实 tail 仍 1 次（红）", () => {
  ok(neg.spark >= 1 && neg.chip >= 1, "坏变体未复现「自有节点移除 ⇒ 扫一次」：" + JSON.stringify(neg));
  ok(neg.content === 1 && neg.tail === 1, "去掉过滤不应改变真实结构扫描：" + JSON.stringify(neg));
});

if (fails) { console.log("probe-removal: FAIL " + fails + " 项"); process.exit(1); }
console.log("probe-removal: ALL PASS");
