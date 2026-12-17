/**
 * probe-settle-qcard.mjs — 「全量折叠时，开启『提问不入折叠』⇒ 回到 LLM 提问卡」门。
 *
 * 判据：
 *  ① keepUserQuestions=on、最后一条用户发言之后有提问卡 ⇒ settleToPrompt 的目标 = **卡所在行**（不是 user 行）。
 *  ② 同一场景：展开是**登记/点击分离**的 —— settleToPrompt 期间 click=0，下一帧 rAF 才点一次。
 *  ③ 已按轮次记过（React 重挂载后卡又折着）⇒ force 再点一次（这就是「自动展开」）。
 *  ④ 用户手动折过（data-dshsf-keep-closed=1）⇒ 只滑不抢开。
 *  ⑤ 开关关掉 / 没有提问卡 ⇒ 目标退回 user 行（旧行为逐字不变）。
 * 负向对照：把 settleTargetRow 退回 lastUserRow ⇒ ①（与③的前置）必须变红。
 *
 * 用法：node test/gates/probe-settle-qcard.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-settle-qcard.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const PRE = [
  "globalThis.MouseEvent = globalThis.MouseEvent || class { constructor(t, o) { this.type = t; Object.assign(this, o || {}); } };",
  "globalThis.PointerEvent = globalThis.PointerEvent || globalThis.MouseEvent;",
].join("\n");
const EXTRA = [
  "  syncWindows,",
  "  settleTargetRow: () => settleTargetRow(),",
  "  qCardQueueLen: () => (typeof clickQueue !== 'undefined' ? clickQueue.length : -1),",
  "};",
].join("\n");
const HOOK2 = PRE + "\n" + HOOK.replace(/\};$/, EXTRA);

/** 场景 = makeScene 的 user 行 +（可选）提问卡行 +（可选）question-reply 行。 */
function buildScene(env, opts) {
  const S = makeScene(env);
  const { flow, row } = S;
  if (opts.question) {
    const qRow = env.make("div");
    qRow.setAttribute("data-chat-flow-kind", "assistant-step");
    qRow.setAttribute("data-chat-turn", "1");
    const card = env.make("div"); card.setAttribute("data-tool", "ask_user_question");
    const btn = env.make("button"); btn.setAttribute("aria-expanded", opts.expanded ? "true" : "false");
    card.appendChild(btn); qRow.appendChild(card); flow.appendChild(qRow);
    S.qRow = qRow; S.card = card; S.btn = btn;
  }
  if (opts.reply) {
    const rRow = env.make("div");
    rRow.setAttribute("data-chat-flow-kind", "question-reply");
    rRow.setAttribute("data-chat-turn", "1");
    flow.appendChild(rRow);
  }
  return S;
}
function settleWithQuestion(opts) {
  const env = load(opts.src || SRC, HOOK2);
  const T = env.win.__sf;
  const S = buildScene(env, opts);
  if (opts.keepUserQuestions === false) T.setState({ keepUserQuestions: false });
  let clicks = 0;
  if (S.btn) S.btn.addEventListener("click", () => { clicks += 1; });
  const started = T.settleToPrompt(S.flow);
  const goal = T.get().goalEl;
  const during = clicks, queued = T.qCardQueueLen();
  env.pump(1);
  return { started, isUser: goal === S.row, isQRow: goal === S.qRow, goal: goal === S.row ? "user" : goal === S.qRow ? "qRow" : String(goal), during, after: clicks, queued, env, S, T };
}
/** ③ 卡已按轮次记过（= React 重挂载后又折着）⇒ force 再点一次。 */
function settleAfterHandled() {
  const env = load(SRC, HOOK2);
  const T = env.win.__sf;
  const S = buildScene(env, { question: true });
  env.protoSet(S.scroller, Math.max(0, S.scroller.scrollHeight - S.scroller.clientHeight));
  T.ensureTickLoop(); env.pump(2);                              // 新门要求：自动展开仅在容器绑定（tick 绑定 + 贴底 rearm）后排队
  let clicks = 0; S.btn.addEventListener("click", () => { clicks += 1; });
  T.syncWindows(S.flow, false, null, null, null); env.pump(1);   // 首次自动展开（登记→rAF）
  const firstOpen = clicks;
  S.btn.setAttribute("aria-expanded", "false");                 // React 重挂载：卡又折着，元素上的标记没了
  clicks = 0;
  T.settleToPrompt(S.flow);
  const during = clicks;
  env.pump(1);
  return { firstOpen, during, after: clicks };
}
/** ④ 用户手动折过 ⇒ 不抢开。 */
function settleUserCollapsed() {
  const env = load(SRC, HOOK2);
  const T = env.win.__sf;
  const S = buildScene(env, { question: true });
  let clicks = 0; S.btn.addEventListener("click", () => { clicks += 1; });
  S.card.dataset.dshsfKeepClosed = "1";
  T.settleToPrompt(S.flow);
  const goal = T.get().goalEl === S.qRow ? "qRow" : "other";   // 到位后 goalEl 会被清 ⇒ 起滑当帧读
  env.pump(1);
  return { clicks, goal };
}

const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-settle-qcard target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } }

const s1 = settleWithQuestion({ question: true, reply: true });
console.log("    ① " + JSON.stringify({ started: s1.started, goal: s1.goal, during: s1.during, after: s1.after, queued: s1.queued }));
check("① 开启提问不入折叠 ⇒ 目标 = 提问卡所在行（不是 user 行）", () => {
  eq(s1.started, true, "应起滑");
  eq(s1.goal, "qRow", "落点必须是提问卡行");
});

const s2 = settleWithQuestion({ question: true });
console.log("    ② " + JSON.stringify({ during: s2.during, after: s2.after, queued: s2.queued }));
check("② 展开仍是登记/点击分离：扫描期 click=0、下一帧 rAF 恰好 1 次", () => {
  eq(s2.during, 0, "settleToPrompt 期间不应同步点击");
  eq(s2.queued, 1, "应登记 1 张待展开的卡");
  eq(s2.after, 1, "rAF 后应恰好点一次");
});

const s3 = settleAfterHandled();
console.log("    ③ " + JSON.stringify(s3));
check("③ 已按轮次记过（重挂载后又折着）⇒ force 再展开一次", () => {
  eq(s3.firstOpen, 1, "前置：首次自动展开应点 1 次");
  eq(s3.during, 0, "settle 期间不得同步点击");
  eq(s3.after, 1, "重挂载后又折着 ⇒ 到位前必须再点一次");
});

const s4 = settleUserCollapsed();
console.log("    ④ " + JSON.stringify(s4));
check("④ 用户手动折过 ⇒ 不抢开（只滑到卡）", () => {
  eq(s4.goal, "qRow", "仍应滑到卡所在行");
  eq(s4.clicks, 0, "dshsf-keep-closed ⇒ 不得再点");
});

const s5 = settleWithQuestion({ question: true, keepUserQuestions: false });
const s6 = settleWithQuestion({ question: false });
console.log("    ⑤ " + JSON.stringify({ off: s5.goal, none: s6.goal }));
check("⑤ 开关关掉 / 没有提问卡 ⇒ 目标退回 user 行（旧行为）", () => {
  eq(s5.goal, "user", "关掉提问不入折叠时仍回 user 行");
  eq(s6.goal, "user", "没有提问卡时仍回 user 行");
});

check("负向对照：settleTargetRow 退回 lastUserRow ⇒ ① 必须红", () => {
  const src = readFileSync(SRC, "utf8");
  const needle = "  if (state.keepUserQuestions !== true) return user;";
  const patched = src.replace(needle, "  return user;   // neg control");
  ok(patched !== src, "无法构造负向对照（settleTargetRow 结构变了，判据需复查）");
  const p = TMP + "/neg-settleq-" + sha8 + ".js";
  writeFileSync(p, patched);
  const neg = settleWithQuestion({ question: true, src: p });
  console.log("    NEG " + JSON.stringify({ goal: neg.goal, after: neg.after }));
  eq(neg.goal, "user", "负向对照没有复现「回 user 行」⇒ 判据失效");
});

console.log("probe-settle-qcard: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
