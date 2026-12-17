
/**
 * probe-p3anim.mjs — animations=false 瞬时折叠/展开行为门（p3rest R4-B）：
 *  B1 关动效折叠：历史行当场 folded + hidden=until-found，无内联 max-height/overflow（不做错峰/过渡），html 不挂 data-dshsf-anim；
 *  B2 关动效展开：手动展开当场摘 folded/hidden，无内联 max-height/overflow（不逐帧长高）；
 *  B3 关动效思考收起：collapse 直接放行 React 收起（同步卸载、无 closing 过渡）。
 * 对照组：animations=true 时仍走动画路径（折叠暂不挂 hidden、展开留 0px/hidden 起点）——证明判据能区分两条路径。
 * 负向对照自含：忽略 settings.animations / 删 applyFold 的 !animate 瞬时分支 / 删 collapse 的 animations 门——必须转红。
 * 用法：node test/gates/probe-p3anim.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-p3anim.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const PRE = [
  "globalThis.MouseEvent = globalThis.MouseEvent || class { constructor(t, o) { this.type = t; Object.assign(this, o || {}); } };",
  "globalThis.PointerEvent = globalThis.PointerEvent || globalThis.MouseEvent;",
].join("\n");
const EXTRA = [
  "  scan: () => scan(),",
  "  setManual: (t, v) => setManual(t, v),",
  "  setAllowAnim: (v) => { allowAnim = v; },",
  "  closeThink: (r) => closeThink(r),",
  "};",
].join("\n");
const HOOK2 = PRE + "\n" + HOOK.replace(/\};$/, EXTRA);
const BODY_SEL = '[class*="_thinkBody"]';

function raw(env, tag) { return env.make(tag); }
function pnode(env, parent, t) { const p = raw(env, "p"); p._text = t; parent.appendChild(p); return p; }
function mkRow(env, flow, kind, turn) {
  const row = raw(env, "div");
  row.setAttribute("data-chat-flow-kind", kind);
  row.setAttribute("data-chat-turn", String(turn));
  row._rect = { top: 0, bottom: 120, left: 0, right: 800, width: 800, height: 120, x: 0, y: 0 };
  flow.appendChild(row);
  return row;
}
/** 历史一轮：两条可折过程行 + 末行答案（答案行不进可折集）。 */
function historyScene(env) {
  const { scroller, flow } = makeScene(env, { scrollHeight: 5000, clientHeight: 600 });
  pnode(env, flow.children[0], "问题");
  const r1 = mkRow(env, flow, "assistant-step", 1); pnode(env, r1, "过程一");
  const r2 = mkRow(env, flow, "assistant-step", 1); pnode(env, r2, "过程二");
  const r3 = mkRow(env, flow, "assistant-step", 1); pnode(env, r3, "最终回答");
  const tail = raw(env, "div"); tail.setAttribute("data-turn-tail", "1"); tail.setAttribute("data-actions-reveal", "always"); flow.appendChild(tail);
  return { scroller, flow, rows: [r1, r2, r3] };
}
function boot(srcPath, animations) {
  const env = load(srcPath, HOOK2);
  const T = env.win.__sf;
  const S = historyScene(env);
  T.setAllowAnim(true);                       // 动效总闸开着：只看 settings.animations 这一项
  T.setState({ animations });
  return { env, T, S };
}
function runFold(srcPath, animations) {
  const { env, T, S } = boot(srcPath, animations);
  T.scan();
  const pick = (fn) => S.rows.slice(0, 2).map(fn);
  return {
    animAttr: env.document.documentElement.hasAttribute("data-dshsf-anim"),
    folded: pick((r) => r.hasAttribute("data-dshsf-folded")),
    hidden: pick((r) => r.getAttribute("hidden") === "until-found"),
    maxH: pick((r) => String(r.style.maxHeight)),
    overflow: pick((r) => String(r.style.overflow)),
    answerFolded: S.rows[2].hasAttribute("data-dshsf-folded"),
  };
}
function runUnfold(srcPath, animations) {
  const { env, T, S } = boot(srcPath, animations);
  T.scan();
  const pre = S.rows.slice(0, 2).map((r) => r.hasAttribute("data-dshsf-folded"));
  T.setManual("1", "open");
  T.scan();
  const pick = (fn) => S.rows.slice(0, 2).map(fn);
  return {
    preFolded: pre,
    animAttr: env.document.documentElement.hasAttribute("data-dshsf-anim"),
    folded: pick((r) => r.hasAttribute("data-dshsf-folded")),
    hidden: pick((r) => r.getAttribute("hidden") === "until-found"),
    maxH: pick((r) => String(r.style.maxHeight)),
    overflow: pick((r) => String(r.style.overflow)),
  };
}
function runThinkCollapse(srcPath, animations) {
  const env = load(srcPath, HOOK2); const T = env.win.__sf;
  T.setAllowAnim(true); T.setState({ animations });
  const root = raw(env, "div"); root.setAttribute("data-variant", "think");
  const btn = raw(env, "button"); btn.setAttribute("data-disclosure-row", ""); btn.setAttribute("aria-expanded", "true");
  const body = raw(env, "div"); body.setAttribute("class", "x_thinkBody y"); body.className = "x_thinkBody y";
  body._rect = { top: 0, bottom: 100, left: 0, right: 800, width: 800, height: 100, x: 0, y: 0 };
  root.appendChild(btn); root.appendChild(body);
  let clicks = 0;
  btn.addEventListener("click", () => { clicks += 1; const b = root.querySelector(BODY_SEL); if (b) b.remove(); });
  root.dataset.dshsfAuto = "1";
  const rc = T.closeThink(root);
  return {
    rc, clicks,
    bodyGone: root.querySelector(BODY_SEL) === null,
    closing: body.dataset.dshsfClosing,
    closingAttr: body.hasAttribute("data-dshsf-closing"),
    overflow: String(body.style.overflow),
    maxH: String(body.style.maxHeight),
  };
}


/* ---------- adapt030 R3：0.3.0 bash 卡（内部 [data-disclosure-row] 控件）用户点击收起 ---------- */
function bash030Scene(env) {
  const { scroller, flow } = makeScene(env, { scrollHeight: 5000, clientHeight: 600 });
  pnode(env, flow.children[0], "问题");
  const row = raw(env, "div");
  row.setAttribute("data-chat-flow-kind", "assistant-step"); row.setAttribute("data-chat-turn", "1");
  row.setAttribute("data-streaming", "true");
  row._rect = { top: 0, bottom: 200, left: 0, right: 800, width: 800, height: 200, x: 0, y: 0 };
  flow.appendChild(row);
  const root = raw(env, "div"); root.setAttribute("data-sample", "bash"); root.setAttribute("data-variant", "bash"); root.setAttribute("data-state", "running");
  const inner = raw(env, "div");
  inner.setAttribute("data-disclosure-row", ""); inner.setAttribute("data-expandable", ""); inner.setAttribute("role", "button"); inner.setAttribute("aria-expanded", "true");
  const body = raw(env, "div"); body.setAttribute("class", "CY-8Ka_bodyWrap"); body.className = "CY-8Ka_bodyWrap";
  body._rect = { top: 0, bottom: 120, left: 0, right: 800, width: 800, height: 120, x: 0, y: 0 };
  root.appendChild(inner); root.appendChild(body); row.appendChild(root);
  let toggles = 0;
  inner.addEventListener("click", () => {
    toggles += 1;
    const open = inner.getAttribute("aria-expanded") === "true";
    inner.setAttribute("aria-expanded", open ? "false" : "true");
    if (open) { const b = root.querySelector("[class*='_bodyWrap']"); if (b) b.remove(); }
  });
  return { flow, root, inner, body, toggles: () => toggles };
}
function runBash030Close(srcPath, animations) {
  const env = load(srcPath, HOOK2);
  const T = env.win.__sf;
  T.setAllowAnim(true); T.setState({ animations });
  const S = bash030Scene(env);
  T.scan();
  const wired = typeof S.root.__dshsfClick === "function";
  S.root.dispatchEvent({ type: "click", target: S.inner });
  const immediate = { closing: S.body.hasAttribute("data-dshsf-closing"), keepClosed: S.root.dataset.dshsfKeepClosed, toggles: S.toggles() };
  env.pump(20, 20);
  const after = { toggles: S.toggles(), aria: S.inner.getAttribute("aria-expanded"), bodyGone: S.root.querySelector("[class*='_bodyWrap']") === null, closing: S.body.hasAttribute("data-dshsf-closing"), keepClosed: S.root.dataset.dshsfKeepClosed };
  return { wired, immediate, after };
}
function assertFoldOff(r) {
  eq(r.animAttr, false, "animations=false 时 html 不应挂 data-dshsf-anim");
  eq(r.folded, [true, true], "两条历史过程行应折叠");
  eq(r.hidden, [true, true], "关动效应立即挂 hidden=until-found（不等错峰/动画）");
  eq(r.maxH, ["", ""], "关动效不应写内联 max-height");
  eq(r.overflow, ["", ""], "关动效不应写内联 overflow 裁剪");
  eq(r.answerFolded, false, "答案行不应折叠");
}
function assertUnfoldOff(r) {
  ok(r.preFolded.every(Boolean), "前置：两条过程行应已折叠");
  eq(r.folded, [false, false], "手动展开应立即摘掉 folded");
  eq(r.hidden, [false, false], "手动展开应立即摘掉 hidden");
  eq(r.maxH, ["", ""], "关动效展开不应留内联 max-height");
  eq(r.overflow, ["", ""], "关动效展开不应留内联 overflow");
}
function assertThinkCollapseOff(r) {
  eq(r.rc, true, "collapse 应放行收起");
  eq(r.clicks, 1, "关动效应立即点 disclosure 收起");
  ok(r.bodyGone, "正文应同步卸载（无过渡）");
  eq(r.closing, undefined, "关动效不应打 closing 过渡标记");
  eq(r.closingAttr, false, "关动效不应挂 data-dshsf-closing");
}

const src = readFileSync(SRC, "utf8");
const sha8 = createHash("sha256").update(src).digest("hex").slice(0, 8);
console.log("probe-p3anim target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function rep(s, needle, repl, label) {
  const n = s.split(needle).length - 1;
  if (n !== 1) throw new Error("负向对照构造失败：" + label + "（命中 " + n + " 处）");
  return s.replace(needle, repl);
}
function writeVariant(tag, text) {
  const p = TMP + "/neg-p3anim-" + tag + "-" + sha8 + ".js";
  writeFileSync(p, text);
  return p;
}

/* ---------------- 正向：animations=false ---------------- */
const offFold = runFold(SRC, false);
console.log("    B1 offFold=" + JSON.stringify(offFold));
check("B1 关动效折叠：瞬时 folded + hidden=until-found，无内联限高/裁剪，html 无 data-dshsf-anim", () => assertFoldOff(offFold));
const offUnfold = runUnfold(SRC, false);
console.log("    B2 offUnfold=" + JSON.stringify(offUnfold));
check("B2 关动效展开：瞬时摘 folded/hidden，无内联限高/裁剪", () => assertUnfoldOff(offUnfold));
const offCollapse = runThinkCollapse(SRC, false);
console.log("    B3 offCollapse=" + JSON.stringify(offCollapse));
check("B3 关动效思考收起：collapse 直接放行（同步卸载、无 closing 过渡）", () => assertThinkCollapseOff(offCollapse));

/* ---------------- 对照组：animations=true 仍走动画 ---------------- */
const onFold = runFold(SRC, true);
console.log("    ON fold=" + JSON.stringify(onFold));
check("对照：开动效折叠仍走动画（当场不挂 hidden，写内联 0px/hidden 起点，html 有 data-dshsf-anim）", () => {
  eq(onFold.animAttr, true, "开动效应挂 data-dshsf-anim");
  eq(onFold.folded, [true, true], "开动效应仍折叠");
  eq(onFold.hidden, [false, false], "开动效折叠后 hidden 由 320ms 定时器后补，不应瞬时挂上");
  ok(onFold.maxH.every((h) => h === "0px"), "开动效折叠应留 max-height:0px 起点：" + JSON.stringify(onFold.maxH));
});
const onUnfold = runUnfold(SRC, true);
console.log("    ON unfold=" + JSON.stringify(onUnfold));
check("对照：开动效展开仍走动画（立即留 0px/hidden 起点并逐帧长高）", () => {
  eq(onUnfold.folded, [false, false], "展开先摘 folded");
  eq(onUnfold.maxH, ["0px", "0px"], "开动效展开应留 0px 起点");
  eq(onUnfold.overflow, ["hidden", "hidden"], "开动效展开应留 overflow:hidden 裁剪");
});
const onCollapse = runThinkCollapse(SRC, true);
console.log("    ON collapse=" + JSON.stringify(onCollapse));
check("对照：开动效思考收起走 200ms 过渡（closing 标记 + 不立即卸载）", () => {
  eq(onCollapse.rc, true, "collapse 应走动画分支");
  eq(onCollapse.clicks, 0, "开动效应等过渡结束再点收起");
  eq(onCollapse.bodyGone, false, "正文不应立即卸载");
  eq(onCollapse.closingAttr, true, "应挂 data-dshsf-closing 过渡标记");
  ok(onCollapse.closing !== undefined, "应打 closing 数据集标记");
  eq(onCollapse.maxH, "100px", "应写实测高度起点");
});


/* ---------- adapt030 R3：0.3.0 bash 卡用户点击收起 ---------- */
const bashOn = runBash030Close(SRC, true); console.log("    R3 bashClose ON=" + JSON.stringify(bashOn));
const bashOff = runBash030Close(SRC, false); console.log("    R3 bashClose OFF=" + JSON.stringify(bashOff));
check("R3 bash 0.3.0 行已接线（wireDisclosure 在卡根捕获内部行点击）", () => {
  eq(bashOn.wired, true, "syncWindows 应在 0.3.0 bash 卡根上接线（wired）");
  eq(bashOn.immediate.toggles, 0, "动画拦截时不得同步点到内部行");
});
check("R3 bash 0.3.0 开动效：用户点内部行 ⇒ 先 animateClose（closing 标记），200ms 后点内部行收起", () => {
  eq(bashOn.immediate.closing, true, "点击后正文应先挂 closing 过渡标记");
  eq(bashOn.immediate.keepClosed, "1", "用户收起应记 keepClosed");
  eq(bashOn.after.toggles, 1, "过渡结束应点内部展开控件 1 次");
  eq(bashOn.after.aria, "false", "收起后内部 aria-expanded 应为 false");
  eq(bashOn.after.bodyGone, true, "收起后正文应卸载");
});
check("R3 bash 0.3.0 关动效：用户点内部行直接放行（不挂 closing/不代点）", () => {
  eq(bashOff.immediate.closing, false, "关动效不应挂 closing 过渡标记");
  eq(bashOff.immediate.keepClosed, undefined, "关动效（放行）不应记 keepClosed");
  eq(bashOff.after.toggles, 0, "关动效不应由插件代点内部控件");
  eq(bashOff.after.aria, "true", "关动效放行后状态由 React 自己决定，插件侧不动");
  eq(bashOff.after.bodyGone, false, "插件侧不应卸载正文");
});
/* ---------------- 负向对照（必须转红） ---------------- */
const NEG_SETTING = rep(src, "  const animate = state.animations !== false && allowAnim;", "  const animate = allowAnim;", "忽略 settings.animations");
const NEG_APPLYFOLD = rep(src, "  if (!animate || animBudget <= 0) {", "  if (animBudget <= 0) {", "applyFold !animate 瞬时分支");
const NEG_COLLAPSE = rep(src, '  if (body && state.animations !== false && allowAnim && animBudget > 0 && body.dataset.dshsfClosing !== "1") {', '  if (body && allowAnim && animBudget > 0 && body.dataset.dshsfClosing !== "1") {', "collapse animations 门");

function negExpectRed(name, patched, scenario, predicate) {
  check(name, () => {
    ok(patched !== src, "负向 patch 未生效");
    const p = writeVariant(name.replace(/[^a-z0-9]+/gi, "-").slice(0, 24), patched);
    const r = scenario(p);
    let threw = null;
    try { predicate(r); } catch (e) { threw = e; }
    console.log("    NEG " + name + " = " + JSON.stringify(r));
    ok(threw !== null, "坏变体竟然也通过正向判据（负向对照失去区分力）");
  });
}
negExpectRed("NEG 忽略 animations=false（折叠）", NEG_SETTING, (p) => runFold(p, false), assertFoldOff);
negExpectRed("NEG 忽略 animations=false（展开）", NEG_SETTING, (p) => runUnfold(p, false), assertUnfoldOff);
negExpectRed("NEG 删 applyFold 瞬时分支", NEG_APPLYFOLD, (p) => runFold(p, false), assertFoldOff);
negExpectRed("NEG 删 collapse animations 门", NEG_COLLAPSE, (p) => runThinkCollapse(p, false), assertThinkCollapseOff);

console.log("probe-p3anim: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
