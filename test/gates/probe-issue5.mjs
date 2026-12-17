/**
 * probe-issue5.mjs — GitHub #5：第三方图片节点被误折叠且点不开。
 *
 * R1：无 data-chat-turn 的自定义节点（dsh-image-gen 的图片卡 kind=dsh-image-result）不进可折集，图片始终可见。
 * R2：折叠条点击对残留的无轮次折叠行也有效（旧 anyFolded 只认 [data-chat-turn="0"] 选择器，缺属性/空值行永远
 *     不命中 ⇒ 每次点击都写 fold，行点不开）。B 让新扫描不再折这种行并顺手展开缺失属性的旧残留；
 *     A 把点击判据改成按 turn 桶归一化（缺失/空 turn ⇒ "0"），覆盖残留行。
 * R3：普通轮次行（带 data-chat-turn）的折叠/展开行为不变，扫描期仍零新增查询。
 *
 * 用法：node test/gates/probe-issue5.mjs <client.js>（缺参退 2）
 * 负向对照（自含）：
 *   删 B（1297 行的 hasAttribute 守卫）⇒ R1 无轮次行被折、生成 chip（红）；
 *   删 A（点击判据回旧选择器）⇒ 残留空轮次行点击后仍 folded（红）。
 */
import { load, HOOK } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-issue5.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const SRC_TEXT = readFileSync(SRC, "utf8");
const sha8 = createHash("sha256").update(SRC_TEXT).digest("hex").slice(0, 8);
console.log("probe-issue5 target=" + SRC + " sha8=" + sha8);

const HOOK2 = HOOK.replace(/\};$/, ["  scan, manualState, chipEls,", "};"].join("\n"));
const B_LINE = 'if (!row.hasAttribute("data-chat-turn")) return false;';
const A_LINE = 'Array.from(flow.querySelectorAll("[data-dshsf-folded]")).some((r) => (r.getAttribute("data-chat-turn") || "0") === turn)';
const OLD_A = 'flow.querySelector(\'[data-chat-turn="\' + turn + \'"][data-dshsf-folded]\') !== null';

function raw(env, tag) { const el = env.make(tag); el.nodeType = 1; el.childNodes = el.children; return el; }
function node(env, parent, tag) { const el = raw(env, tag); parent.appendChild(el); return el; }
function tnode(env, parent, t) { const el = env.make("span"); el.nodeType = 3; el.childNodes = []; el.nodeValue = t; parent.appendChild(el); return el; }
function pnode(env, parent, t) { const el = raw(env, "p"); parent.appendChild(el); tnode(env, el, t); return el; }
function row(env, flow, kind, turn, h) {
  const r = raw(env, "div");
  r.setAttribute("data-chat-flow-kind", kind);
  if (turn !== null) r.setAttribute("data-chat-turn", String(turn));
  r.getBoundingClientRect = () => ({ top: 0, bottom: h, left: 0, right: 800, width: 800, height: h, x: 0, y: 0 });
  flow.appendChild(r); return r;
}
/** 场景：普通轮次 + 一个图片节点（kind/turn 可配）+ 收尾。 */
function scene(env, opts = {}) {
  const scroller = raw(env, "div"); scroller._overflowY = "auto"; scroller.scrollHeight = 4000; scroller.clientHeight = 600;
  scroller._rect = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600, x: 0, y: 0 };
  const flow = raw(env, "div"); flow.setAttribute("data-chat-flow", ""); scroller.appendChild(flow); env.body.appendChild(scroller);
  const u = row(env, flow, "user", 1, 40); pnode(env, u, "画一张图");
  const txt = row(env, flow, "assistant-step", 1, 40); pnode(env, txt, "图片结果已显示在对话中");
  const img = row(env, flow, opts.kind || "dsh-image-result", opts.turn === undefined ? null : opts.turn, 800);
  const wrap = node(env, img, "div");
  pnode(env, wrap, "已生成图片");
  const pathP = node(env, wrap, "div"); pnode(env, pathP, "已保存到: D:\\DSH 默认任务\\dsh-image-gen\\image.png");
  const fig = node(env, wrap, "figure"); node(env, fig, "img");
  if (opts.residue) img.setAttribute("data-dshsf-folded", "");
  const th = row(env, flow, "assistant-step", 1, 40); pnode(env, th, "继续思考");
  const tail = raw(env, "div"); tail.setAttribute("data-turn-tail", "1"); tail.setAttribute("data-actions-reveal", ""); flow.appendChild(tail);
  return { scroller, flow, img };
}
function scan(env, T) { T.scan(); env.pump(30, 20); }
function chipOf(env) { return env.document.querySelector("[data-dshsf-chip]"); }
function snap(env, S, T) {
  const chip = chipOf(env);
  return { folded: S.img.hasAttribute("data-dshsf-folded"), chip: chip === null ? null : chip.textContent, chipId: chip === null ? null : chip.id,
    manual: T.manualState.get("0") || T.manualState.get("1") || null };
}
function click(env, chip) { chip.click(); env.pump(40, 20); }

let fails = 0;
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }

/* R1：无轮次自定义节点不折、无 chip、图可见 */
check("R1 无 data-chat-turn 的图片节点：不折、不生成折叠条、图片可见", () => {
  const env = load(SRC, HOOK2); const T = env.win.__sf; const S = scene(env);
  scan(env, T);
  const out = snap(env, S, T);
  console.log("    R1 " + JSON.stringify(out));
  eq(out.folded, false, "无轮次行不得被折");
  eq(out.chip, null, "无轮次行不得生成折叠条");
  ok(!S.img.hasAttribute("hidden"), "图片行不得带 hidden");
  eq(S.img.getAttribute("hidden"), null, "图片本身必须仍可见");
});

/* R2a：带轮次的同构自定义行仍可折、点击可展开（B 不放宽也不误伤） */
check("R2a 带 data-chat-turn 的同构图片行：仍可折，点击折叠条可展开", () => {
  const env = load(SRC, HOOK2); const T = env.win.__sf; const S = scene(env, { turn: 1 });
  scan(env, T);
  const before = snap(env, S, T);
  console.log("    R2a before=" + JSON.stringify(before));
  eq(before.folded, true, "带轮次的自定义行应可折");
  ok(before.chip !== null, "应生成折叠条");
  click(env, chipOf(env));
  const after = snap(env, S, T);
  console.log("    R2a after=" + JSON.stringify(after));
  eq(after.folded, false, "点击折叠条应展开");
  eq(T.manualState.get("1"), "open", "应写 manual=open");
});

/* R2b：热重载残留——缺失属性的旧折叠行被下一次扫描展开（B 自愈） */
check("R2b 缺失 data-chat-turn 的旧折叠残留：扫描即展开（B 自愈）", () => {
  const env = load(SRC, HOOK2); const T = env.win.__sf; const S = scene(env, { residue: true });
  eq(S.img.hasAttribute("data-dshsf-folded"), true, "前置：残留行已折");
  scan(env, T);
  const out = snap(env, S, T);
  console.log("    R2b " + JSON.stringify(out));
  eq(out.folded, false, "残留无轮次行应被扫描展开");
  eq(out.chip, null, "不得为无轮次残留生成折叠条");
});

/* R2c：空字符串轮次残留（turn="" ⇒ 桶 "0"）点击折叠条必须能展开 —— A 的归一化判据 */
function residueScene(env) { return scene(env, { turn: "", residue: true }); }
check("R2c turn=\"\" 残留行：点击折叠条展开（A 把空/缺失轮次归到 \"0\"）", () => {
  const env = load(SRC, HOOK2); const T = env.win.__sf; const S = residueScene(env);
  scan(env, T);
  const before = snap(env, S, T);
  console.log("    R2c before=" + JSON.stringify(before));
  eq(before.folded, true, "前置：空轮次残留行应处于折叠态");
  ok(before.chip !== null, "前置：应有折叠条");
  click(env, chipOf(env));
  const after = snap(env, S, T);
  console.log("    R2c after=" + JSON.stringify(after));
  eq(after.folded, false, "点击后残留行应展开（旧选择器会漏掉它 ⇒ 永远点不开）");
  eq(T.manualState.get("0"), "open", "点击判据应识别出已有折叠行并写 open");
});

/* R3：普通轮次折叠/展开不变 */
check("R3 普通轮次行：默认折叠、折叠条可展开（行为不变）", () => {
  const env = load(SRC, HOOK2); const T = env.win.__sf;
  const scroller = raw(env, "div"); scroller._overflowY = "auto"; scroller.scrollHeight = 4000; scroller.clientHeight = 600;
  scroller._rect = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600, x: 0, y: 0 };
  const flow = raw(env, "div"); flow.setAttribute("data-chat-flow", ""); scroller.appendChild(flow); env.body.appendChild(scroller);
  const u = row(env, flow, "user", 1, 40); pnode(env, u, "问题");
  const tool = row(env, flow, "tool-call", 1, 80); pnode(env, tool, "工具输出");
  const a = row(env, flow, "assistant-step", 1, 40); pnode(env, a, "正文");
  const tail = raw(env, "div"); tail.setAttribute("data-turn-tail", "1"); tail.setAttribute("data-actions-reveal", ""); flow.appendChild(tail);
  scan(env, T);
  eq(tool.hasAttribute("data-dshsf-folded"), true, "普通过程行应默认折叠");
  const chip = chipOf(env);
  ok(chip !== null, "应生成折叠条");
  click(env, chip);
  eq(tool.hasAttribute("data-dshsf-folded"), false, "点击折叠条应展开普通过程行");
});

/* ---------- adapt030 R2：0.3.0 flow kind inherited-history（继承历史分隔行）不折叠 ---------- */
/** 一轮：user + inherited-history（首行）+ 普通过程行 + 回答行 ⇒ 只有普通行可折。 */
function inheritedScene(env) {
  const scroller = raw(env, "div"); scroller._overflowY = "auto"; scroller.scrollHeight = 4000; scroller.clientHeight = 600;
  scroller._rect = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600, x: 0, y: 0 };
  const flow = raw(env, "div"); flow.setAttribute("data-chat-flow", ""); scroller.appendChild(flow); env.body.appendChild(scroller);
  const u = row(env, flow, "user", 1, 40); pnode(env, u, "继续上次的话题");
  const inh = row(env, flow, "inherited-history", 1, 24); pnode(env, inh, "以下为继承的历史");
  const draft = row(env, flow, "step-draft", 1, 40); pnode(env, draft, "过程行正文");
  const ans = row(env, flow, "assistant-step", 1, 40); pnode(env, ans, "正式回答");
  const tail = raw(env, "div"); tail.setAttribute("data-turn-tail", "1"); tail.setAttribute("data-actions-reveal", ""); flow.appendChild(tail);
  return { scroller, flow, inh, draft, ans };
}
check("R2 inherited-history 行不折、不计入折叠摘要、不作 chip 锚点", () => {
  const env = load(SRC, HOOK2); const T = env.win.__sf; const S = inheritedScene(env);
  scan(env, T);
  const chip = chipOf(env);
  const idx = (el) => Array.prototype.indexOf.call(S.flow.children, el);
  const anchorIsInh = chip !== null && idx(chip) + 1 === idx(S.inh);
  console.log("    R2 inh=" + JSON.stringify({ folded: S.inh.hasAttribute("data-dshsf-folded"), draftFolded: S.draft.hasAttribute("data-dshsf-folded"), chip: chip === null ? null : chip.textContent, anchorIsInh, chipBeforeDraft: chip !== null && idx(chip) + 1 === idx(S.draft) }));
  eq(S.inh.hasAttribute("data-dshsf-folded"), false, "inherited-history 行不得被折叠");
  eq(S.draft.hasAttribute("data-dshsf-folded"), true, "普通过程行仍应默认折叠");
  ok(chip !== null, "应生成折叠条");
  ok(chip.textContent.indexOf("已折叠 1 行") >= 0, "折叠摘要不应把 inherited-history 计入折叠行数：" + chip.textContent);
  ok(idx(chip) + 1 === idx(S.draft), "折叠条锚点应落在普通过程行，不是 inherited-history");
});
check("R2 负向对照：从 INDEPENDENT 删掉 inherited-history ⇒ 该行被折/被计数/占锚点（红）", () => {
  ok(SRC_TEXT.includes('"inherited-history"'), "找不到 INDEPENDENT 里的 inherited-history");
  const bad = SRC_TEXT.replace('"inherited-history"', "");
  ok(bad !== SRC_TEXT, "负向 patch 未生效");
  const p = TMP + "/neg-issue5-inherited-" + sha8 + ".js";
  writeFileSync(p, bad);
  const env = load(p, HOOK2); const T = env.win.__sf; const S = inheritedScene(env);
  scan(env, T);
  const chip = chipOf(env);
  const idx = (el) => Array.prototype.indexOf.call(S.flow.children, el);
  const folded = S.inh.hasAttribute("data-dshsf-folded");
  console.log("    NEG-inherited folded=" + folded + " chip=" + (chip === null ? null : chip.textContent));
  ok(folded, "负向对照应把 inherited-history 行折掉");
  ok(chip !== null && idx(chip) + 1 === idx(S.inh), "负向对照应让 inherited-history 占到 chip 锚点");
});

/* 负向对照 1：删 B ⇒ 无轮次行被折并生成 chip */
check("负向对照：删 B（hasAttribute 守卫）⇒ 无轮次行被折 + 生成折叠条（红）", () => {
  const lines = SRC_TEXT.split("\n");
  const bad = lines.filter((l) => !l.includes(B_LINE)).join("\n");
  ok(bad !== SRC_TEXT, "找不到 B 守卫（结构变了，判据需复查）");
  const p = TMP + "/neg-issue5-B-" + sha8 + ".js";
  writeFileSync(p, bad);
  const env = load(p, HOOK2); const T = env.win.__sf; const S = scene(env);
  scan(env, T);
  const out = snap(env, S, T);
  console.log("    NEG-B " + JSON.stringify(out));
  eq(out.folded, true, "负向对照应把无轮次行折掉（判据没检出坏构建）");
  ok(out.chip !== null, "负向对照应生成折叠条");
});

/* 负向对照 2：删 A（回旧选择器）⇒ 空轮次残留行点击后仍 folded */
check("负向对照：删 A（点击判据回旧选择器）⇒ 残留空轮次行点不开（红）", () => {
  ok(SRC_TEXT.includes(A_LINE), "找不到 A 判据（结构变了，判据需复查）");
  const bad = SRC_TEXT.replace(A_LINE, OLD_A);
  const p = TMP + "/neg-issue5-A-" + sha8 + ".js";
  writeFileSync(p, bad);
  const env = load(p, HOOK2); const T = env.win.__sf; const S = residueScene(env);
  scan(env, T);
  eq(S.img.hasAttribute("data-dshsf-folded"), true, "前置：残留行已折");
  const chip = chipOf(env);
  ok(chip !== null, "前置：应有折叠条");
  click(env, chip);
  const out = snap(env, S, T);
  console.log("    NEG-A " + JSON.stringify(out));
  eq(out.folded, true, "负向对照点击后应仍折叠（旧选择器漏掉空/缺失轮次行）");
  eq(T.manualState.get("0"), "fold", "旧判据应写 fold");
});

console.log("probe-issue5: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
