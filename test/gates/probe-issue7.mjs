/**
 * probe-issue7.mjs — GitHub #7：底部轻微上滑被官方跟尾拉回 / 流式跟随中断。
 *
 * R1：底部跟随时读者上滚 20px（< 官方 25px 跟尾容差）⇒ 停在滚到的位置；本轮收尾折叠在正文上方收缩时，
 *     由浏览器原生 scroll anchoring 补偿，不得被钳到新 floor 后 rearm（= 弹回底部）。
 * R2：流式输出期间读者没有主动操作 ⇒ 持续跟随新内容。无输入进入 reader 的已知路径只有两条：
 *     release("read")（「正文到顶时」= 停下读正文，设计行为）与 release("reset")（容器瞬时缺失窗口）。
 *
 * 根因（issue7-diag）：官方在容差带内仍 followingTail=true，ChatView.module.css 的 :has 规则给滚动容器
 *   自身设 overflow-anchor:none；我方旧覆盖只写 [data-chat-flow] 子元素 ⇒ 锚定失效，收缩时 scrollTop 被钳到底。
 * 修复：CSS 追加 [data-dshsf-anchor]{overflow-anchor:auto!important}，把容器自身压回 auto（仅读者态带属性）。
 *
 * 夹具无布局引擎：折叠收缩/浏览器钳位按 css-scroll-anchoring 契约模拟 —— 容器有效 overflow-anchor ≠ none
 *   才补偿滚动位置；否则桩 DOM 的 scrollTop getter 自然钳到新 floor（等价真实浏览器钳位）。
 *
 * 用法：node test/gates/probe-issue7.mjs <client.js>（缺参退 2）
 * 负向对照：删新 CSS 规则 ⇒ 容器锚定回 none ⇒ R1 用例必须红（本探针自含）。
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-issue7.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const NEW_RULE = "[data-dshsf-anchor]{overflow-anchor:auto!important}";
const floorOf = (s) => Math.max(0, s.scrollHeight - s.clientHeight);
const SRC_TEXT = readFileSync(SRC, "utf8");
const sha8 = createHash("sha256").update(SRC_TEXT).digest("hex").slice(0, 8);
console.log("probe-issue7 target=" + SRC + " sha8=" + sha8);

/* ---- 源码 CSS 级联：只解析 overflow-anchor 规则，按 !important > 特异性算容器/flow 的有效值 ---- */
const applies = (sel, { isContainer, isFlow, hasAnchor }) => {
  if (sel === "[data-dshsf-anchor]") return isContainer && hasAnchor;
  if (sel === "[data-chat-flow]") return isFlow;
  if (sel === "[data-dshsf-anchor] [data-chat-flow]") return isFlow && hasAnchor;
  return false;
};
const specCount = (sel) => (sel.match(/\[[^\]]+\]|\.[A-Za-z0-9_-]+|:[a-z-]+/g) || []).length;
function rulesOf(src) {
  const out = [];
  for (const m of src.matchAll(/"([^"\n]*overflow-anchor[^"\n]*)"/g)) {
    const body = m[1];
    const brace = body.indexOf("{");
    if (brace < 0) continue;
    const decl = body.slice(brace + 1, body.lastIndexOf("}"));
    const dm = /overflow-anchor\s*:\s*([^;}]+)/.exec(decl);
    if (!dm) continue;
    const value = dm[1].trim();
    out.push({ sel: body.slice(0, brace).trim(), value: value.replace(/!important/i, "").trim(), important: /!important/i.test(value) });
  }
  return out;
}
function effectiveAnchoring(src, { isFlow, hasAnchor, followingTail }) {
  const rules = rulesOf(src).filter((r) => applies(r.sel, { isContainer: !isFlow, isFlow, hasAnchor }));
  // 官方 followingTail 规则（ChatView.module.css）：容器自身 overflow-anchor:none，非 !important。
  if (!isFlow && followingTail) rules.push({ sel: "[data-conversation-scroll]:has(.root[data-chat-following-tail])", value: "none", important: false });
  let best = { value: "auto", important: false, spec: 0, order: -1 };   // 初始值 auto
  rules.forEach((r, i) => {
    const cand = { value: r.value, important: r.important, spec: specCount(r.sel), order: i };
    const wins = cand.important !== best.important ? cand.important
      : cand.spec > best.spec || (cand.spec === best.spec && cand.order > best.order);
    if (wins) best = cand;
  });
  return best.value;
}
const containerAnchor = (src, hasAnchor = true) => effectiveAnchoring(src, { isFlow: false, hasAnchor, followingTail: true });
const flowAnchor = (src, hasAnchor = true) => effectiveAnchoring(src, { isFlow: true, hasAnchor, followingTail: true });

/* ---- 场景 ---- */
const CH = 600, SH = 5000;
function atFloor(env, S, T) {
  env.protoSet(S.scroller, floorOf(S.scroller));
  T.ensureTickLoop(); env.pump(3);
  return { floor: floorOf(S.scroller), top: S.scroller.scrollTop };
}
/** 读者上滚 20px（原生写 + 真实滚轮输入）⇒ 交权 reader。 */
function up20(env, S, T) {
  env.protoSet(S.scroller, floorOf(S.scroller) - 20);
  T.noteScrollIntent({ type: "wheel", target: S.scroller, deltaY: -20 });
  env.pump(3);
  return T.get();
}
/** 收尾折叠：正文上方收缩 shrink px。锚定有效才按契约补偿 top（原生写）；否则读到的就是钳位后的 floor。 */
function foldShrink(env, S, T, src, shrink) {
  const top0 = S.scroller.scrollTop;
  S.scroller.scrollHeight -= shrink;
  const anchored = containerAnchor(src) === "auto";
  env.protoSet(S.scroller, anchored ? top0 - shrink : S.scroller.scrollTop);
  env.pump(4);
  return { top: S.scroller.scrollTop, floor: floorOf(S.scroller), writer: T.get().writer, anchored, want: top0 - shrink };
}

let fails = 0;
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }

/* ---- 静态级联：新规则必须把容器从官方的 none 压回 auto ---- */
check("CSS 级联：读者态容器有效 overflow-anchor=auto（压过官方 followingTail 的 none）；flow 锚点子树 auto", () => {
  console.log("    CSS rules=" + JSON.stringify(rulesOf(SRC_TEXT)));
  eq(containerAnchor(SRC_TEXT), "auto", "容器必须 auto，否则浏览器不会选锚点（旧覆盖只写子元素，见 issue7-diag）");
  eq(containerAnchor(SRC_TEXT, false), "none", "未带 data-dshsf-anchor（us 态）时官方 none 保持原样");
  eq(flowAnchor(SRC_TEXT), "auto", "锚点子树必须 auto，否则无可选锚点");
});

/* ---- R1：轻上滑被官方跟尾拉回 ---- */
check("R1a 轻上滑 20px：读者持写权，容器挂 data-dshsf-anchor（锚定打开）", () => {
  const env = load(SRC, HOOK); const S = makeScene(env, { scrollHeight: SH, clientHeight: CH }); const T = env.win.__sf;
  atFloor(env, S, T);
  eq(T.get().writer, "us", "前置：贴底跟随");
  const g = up20(env, S, T);
  eq(g.writer, "reader", "20px 上滚应立刻交权读者");
  eq(g.releaseReason, "reader", "交权原因应为 reader");
  ok(S.scroller.hasAttribute("data-dshsf-anchor"), "读者态主容器必须带 data-dshsf-anchor");
});

check("R1b 收尾折叠在上方收缩：锚定补偿后停在滚到的位置，不钳到底、不 rearm", () => {
  const env = load(SRC, HOOK); const S = makeScene(env, { scrollHeight: SH, clientHeight: CH }); const T = env.win.__sf;
  atFloor(env, S, T); up20(env, S, T);
  const gap0 = floorOf(S.scroller) - S.scroller.scrollTop;
  const f = foldShrink(env, S, T, SRC_TEXT, 120);
  console.log("    R1b gap0=" + gap0 + " shrink=120 → top=" + Math.round(f.top) + " floor=" + Math.round(f.floor) + " writer=" + f.writer);
  eq(f.anchored, true, "前置：容器锚定必须有效");
  eq(f.writer, "reader", "折叠收缩后不得 rearm 回尾（钳位弹回症状）");
  ok(Math.abs(f.top - f.want) <= 1, "应停在补偿后的位置（want=" + f.want + "，实得 " + f.top + "）");
  ok(f.floor - f.top > 1, "不得落到新 floor（那正是弹回底部）");
  // 继续流式：下方内容长高，读者位置不动、零程序化写
  const w0 = env.gate.scrollWrites;
  for (let i = 0; i < 5; i += 1) { S.scroller.scrollHeight += 120; T.ensureTickLoop(); env.pump(2); }
  eq(T.get().writer, "reader", "继续流式时写权应仍是读者");
  eq(env.gate.scrollWrites - w0, 0, "读者态必须零程序化写（实得 " + (env.gate.scrollWrites - w0) + " 次）");
  ok(Math.abs(S.scroller.scrollTop - f.want) <= 1, "下方长高不得推动视图（实得 " + S.scroller.scrollTop + "）");
  // 读者回底 ⇒ 取回写权 + 摘锚定属性
  env.protoSet(S.scroller, floorOf(S.scroller)); T.ensureTickLoop(); env.pump(4);
  eq(T.get().writer, "us", "读者回底应 rearm");
  ok(!S.scroller.hasAttribute("data-dshsf-anchor"), "取回写权后必须摘掉 data-dshsf-anchor");
});

/* ---- R2：流式跟随不中断 ---- */
check("R2a 无输入 + 流式长高 + 官方贴底写：持续跟尾（写权一直在 us）", () => {
  const env = load(SRC, HOOK); const S = makeScene(env, { scrollHeight: SH, clientHeight: CH }); const T = env.win.__sf;
  atFloor(env, S, T);
  let absorbed = 0;
  for (let i = 0; i < 5; i += 1) {
    S.scroller.scrollHeight += 120;
    const before = S.scroller.scrollTop;
    env.officialWrite(S.scroller, floorOf(S.scroller));   // 官方内容提交后的贴底写
    if (S.scroller.scrollTop === before) absorbed += 1;
    T.ensureTickLoop(); env.pump(4);
  }
  T.ensureTickLoop(); env.pump(30);
  const g = T.get(), gap = floorOf(S.scroller) - S.scroller.scrollTop;
  console.log("    R2a absorbed=" + absorbed + " writer=" + g.writer + " gap=" + Math.round(gap));
  eq(g.writer, "us", "无输入时应持续跟尾");
  eq(absorbed, 5, "us 态官方贴底写应被吸收（由我方节奏落屏）");
  ok(gap < 12, "跟尾应贴住底（实得 gap=" + gap + "）");
});

check("R2b 复现：无输入进 reader 的已知窗口（容器瞬时缺失 ⇒ reset）会停住，回底自愈", () => {
  const env = load(SRC, HOOK); const S = makeScene(env, { scrollHeight: SH, clientHeight: CH }); const T = env.win.__sf;
  atFloor(env, S, T);
  env.body.removeChild(S.scroller);              // 一帧内会话流不可达（视图重挂载/切 tab 窗口）
  T.mainFollowTick(16.667);
  eq(T.get().writer, "reader", "容器消失应交权");
  eq(T.get().releaseReason, "reset", "原因应为 reset");
  env.body.appendChild(S.scroller);
  S.scroller.scrollHeight += 400;                // 期间正文长高
  T.ensureTickLoop(); env.pump(30); T.ensureTickLoop(); env.pump(10);
  const g = T.get(), gap = floorOf(S.scroller) - S.scroller.scrollTop;
  console.log("    R2b writer=" + g.writer + " reason=" + g.releaseReason + " gap=" + Math.round(gap) + " anchor=" + S.scroller.hasAttribute("data-dshsf-anchor"));
  eq(g.writer, "reader", "reset 窗口内无输入会停在读者态（现状；症状 1 需报告人确认 releaseReason）");
  ok(gap > 300, "视图停在旧位置：gap=" + gap);
  ok(!S.scroller.hasAttribute("data-dshsf-anchor"), "跟尾中的 reset 窗口不挂锚定属性（否则加载中的布局变化会被浏览器锚定演成「先上后下」）");
  env.protoSet(S.scroller, floorOf(S.scroller)); T.ensureTickLoop(); env.pump(4);
  eq(T.get().writer, "us", "读者回底一次即自愈");
});

check("R2c 读者态下的 reset（恢复阅读位置）仍挂锚定属性", () => {
  const env = load(SRC, HOOK); const S = makeScene(env, { scrollHeight: SH, clientHeight: CH }); const T = env.win.__sf;
  atFloor(env, S, T);
  up20(env, S, T);                               // 读者态：属性应在
  ok(S.scroller.hasAttribute("data-dshsf-anchor"), "读者态应先有锚定属性");
  T.release("reset");                            // 已在读者位 ⇒ 只记原因，不改锚定
  ok(S.scroller.hasAttribute("data-dshsf-anchor"), "读者态下的 reset 不得摘掉锚定属性（恢复阅读位置仍要原生锚定）");
});

/* ---- R3：官方档不接管 ---- */
check("R3 官方档（不接管）：轻上滑不挂 data-dshsf-anchor，新 CSS 规则不生效", () => {
  const env = load(SRC, HOOK); const S = makeScene(env, { scrollHeight: SH, clientHeight: CH }); const T = env.win.__sf;
  T.setState({ mode: "native" });
  atFloor(env, S, T);
  up20(env, S, T);
  ok(!S.scroller.hasAttribute("data-dshsf-anchor"), "官方档不得挂锚定属性");
});

/* ---- 负向对照 ---- */
check("负向对照：删新 CSS 规则 ⇒ 容器锚定回 none ⇒ R1 钳位用例必须红", () => {
  const src = SRC_TEXT;
  const needle = '"' + NEW_RULE + '"';
  ok(src.includes(needle), "找不到新 CSS 规则（结构变了，判据需复查）");
  const badSrc = src.split("\n").filter((l) => !l.includes(needle)).join("\n");
  const p = TMP + "/neg-issue7-" + sha8 + ".js";
  writeFileSync(p, badSrc);
  const badContainer = containerAnchor(badSrc);
  console.log("    NEG container=" + badContainer);
  eq(badContainer, "none", "负向对照构建的容器锚定应为 none");
  const env = load(p, HOOK); const S = makeScene(env, { scrollHeight: SH, clientHeight: CH }); const T = env.win.__sf;
  atFloor(env, S, T); up20(env, S, T);
  const f = foldShrink(env, S, T, badSrc, 120);
  console.log("    NEG top=" + Math.round(f.top) + " floor=" + Math.round(f.floor) + " writer=" + f.writer);
  eq(f.anchored, false, "负向对照不应有锚定补偿");
  eq(f.writer, "us", "负向对照应钳到新 floor 并 rearm（这正是被拉回底部的症状）");
  ok(Math.abs(f.top - f.floor) <= 1, "负向对照应落在新 floor（实得 " + f.top + " / " + f.floor + "）");
});

console.log("probe-issue7: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
