/**
 * probe-settle-start.mjs — 「跑完回到提问处」**起滑那几帧不许倒退**门。
 *
 * 症状（真机）：跑完起滑时，目标行上方的内容（reveal / React 提交 / 长正文落版）在长高 ⇒
 *   slide() 的前馈 vFeed 把视图朝反方向推 ⇒ 起滑先倒退再追赶（肉眼就是"一开始抖一下"）。
 * 契约：前馈只在**跟随档**（vMax>0，内容自己在长）喂；一次性导航（vMax<=0）里目标位移来自布局在动，
 *   不许喂前馈 —— 起滑必须单调朝目标走，且 nav 期间 vFeed 恒 0。
 *
 * 负向对照：把 slide() 的守卫退回旧式（只判 st.prev === null，去掉 vMax <= 0）⇒ 逆向帧必须 > 0（判据不许假绿）。
 *   锚点只取条件子串（不逐字匹配整行）：A1 改写花括号/字段名时不再因排版变化而失效（2026-10-14 task-4）。
 *
 * 用法：node test/gates/probe-settle-start.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-settle-start.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const PRE = [
  "globalThis.MouseEvent = globalThis.MouseEvent || class { constructor(t, o) { this.type = t; Object.assign(this, o || {}); } };",
  "globalThis.PointerEvent = globalThis.PointerEvent || globalThis.MouseEvent;",
].join("\n");
const EXTRA = [
  "  settleTurn: () => settleTurn,",
  "};",
];
const HOOK2 = PRE + "\n" + HOOK.replace(/\};$/, EXTRA.join("\n"));

/** 场景：user 行 + 中间行 + 提问卡行（= 落点）；中间行代表"落点上方还会长高的内容"。 */
function scene(env) {
  const S = makeScene(env, { scrollHeight: 6000, clientHeight: 600 });
  const { scroller, flow } = S;
  const mk = (docTop, h) => {
    const el = env.make("div");
    el.setAttribute("data-chat-flow-kind", "assistant-step");
    el.setAttribute("data-chat-turn", "1");
    el._docTop = docTop;
    el.getBoundingClientRect = () => { const top = el._docTop - scroller.scrollTop; return { top, bottom: top + h, left: 0, right: 800, width: 800, height: h, x: 0, y: top }; };
    flow.appendChild(el);
    return el;
  };
  const mid = mk(1500, 400);
  const qRow = mk(2600, 400);
  const card = env.make("div"); card.setAttribute("data-tool", "ask_user_question");
  const btn = env.make("button"); btn.setAttribute("aria-expanded", "true");
  card.appendChild(btn); qRow.appendChild(card);
  return { ...S, mid, qRow };
}

/** 跑一次：起滑后让落点上方内容以 50px/帧（≈3000px/s，真 reveal 量级）长高 18 帧。 */
function run(src, growPx) {
  const env = load(src, HOOK2);
  const T = env.win.__sf;
  const S = scene(env);
  T.setState({ animations: false });
  env.protoSet(S.scroller, S.scroller.scrollHeight - S.scroller.clientHeight);
  T.mainFollowTick(16.667); env.pump(2);
  const started = T.settleToPrompt(S.flow);
  if (!started) return { started: false };
  let prev = S.scroller.scrollTop, wrongFrames = 0, wrongPx = 0, firstDelta = null, sawNav = false;
  for (let f = 0; f < 24; f += 1) {
    if (f < 18) { S.mid._docTop += growPx; S.qRow._docTop += growPx; S.scroller.scrollHeight += growPx; }   // 落点上方长高 ⇒ 落点被推下去
    T.ensureTickLoop();
    env.pump(1);
    const d = S.scroller.scrollTop - prev;
    const nav = T.get().navActive === 1 || T.get().navActive === true;
    if (nav) sawNav = true;
    if (nav && firstDelta === null) firstDelta = d;              // 起滑后的第一个位移方向
    if (f > 0 && d > 0.5) { wrongFrames += 1; wrongPx += d; }   // 去向在上（-），往下就是逆向
    prev = S.scroller.scrollTop;
  }
  return { started: true, wrongFrames, wrongPx, firstDelta, sawNav };
}

const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-settle-start target=" + SRC + " sha8=" + sha8);
let fails = 0;
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }

const r = run(SRC, 50);
console.log("    " + JSON.stringify(r));
check("① 起滑是单调朝目标走的（落点上方长高也不许倒退）", () => {
  ok(r.started === true, "应起滑");
  ok(r.sawNav === true, "应处于一次性导航中");
  ok(r.wrongFrames === 0, "起滑后逆向下滑了 " + r.wrongFrames + " 帧 / 共 " + r.wrongPx.toFixed(1) + "px");
});
check("② 起滑首帧不得先向下（一次性导航不喂前馈的可见后果）", () => {
  // 原断言读内部 lastStep().vFeed===0（C8 已删）。可见等价：nav 期间前馈不得把视图朝反方向推 ⇒
  //   起滑第一个位移方向必须朝目标（上，d<=0.5）。vFeed 若在 nav 中被喂，落点上方长高会立刻把它推下去。
  ok(r.firstDelta !== null && r.firstDelta <= 0.5, "起滑首帧不得向下（实得 Δ=" + r.firstDelta + "）");
});

check("负向对照：守卫退回旧式（只判 st.prev === null）⇒ ① 必须红", () => {
  const src = readFileSync(SRC, "utf8");
  const from = "st.prev === null || vMax <= 0";
  ok(src.includes(from), "找不到守卫（slide 结构变了，判据需复查）");
  const patched = src.replace(from, "st.prev === null");   // 旧式：只剩 st.prev === null ⇒ 一次性导航里也喂前馈
  const p = TMP + "/neg-settlestart-" + sha8 + ".js";
  writeFileSync(p, patched);
  const neg = run(p, 50);
  console.log("    NEG " + JSON.stringify(neg));
  ok(neg.wrongFrames > 0, "负向对照没有复现「起滑倒退」⇒ 判据失效");
});

console.log("probe-settle-start: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);