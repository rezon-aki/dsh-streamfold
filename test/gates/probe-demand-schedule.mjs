/**
 * probe-demand-schedule.mjs — D1 按需调度的行为负向对照门（N1/N2/N2b/N4）
 *
 * 用法：
 *   node test/gates/probe-demand-schedule.mjs [--case=n1|n2|n2b|n4|all] <client.js>
 *   node test/gates/probe-demand-schedule.mjs --case=n1 <候选副本>
 * 缺 target ⇒ 退 2（不静默回退）；--case 缺省 all。accept.mjs 以 4 个套件登记（21→25）。
 *
 * 口径（GATE-AUDIT §5 最小形态 / DECIDE §3）：
 *   - 扫描计数由 ../rebuild/sfh-auto.mjs 的 HOOK 包裹 scanStructure（schedule() 直调它；只包公共 scan 会数漏）。
 *   - MO 用真记录投递：env.fireMutation 按 attributeFilter 白名单过滤 —— 负向「去 attributeFilter 三项」
 *     必须真的收不到事件，否则负向假绿（O3）。
 *   - 每个用例自含坏变体（patch 目标源码副本，不改 live）：
 *       A  去 attributeFilter 三项（只留 data-conversation-session）
 *       B  observer 分流四行替换回 schedule();（= D1 前行为；纯文本批重新触发全扫）
 *       B2 结构批误走纯文本路径（if (structuralBatch …) { schedule(); return; } ⇒ if (false)）
 *       C  删 armTextFallback() 调用（或函数体直接 return；= 无 1s 周期兜底）
 *   期望：新构建（D1）正例绿；坏变体红。正例红或坏变体未转红都算本门红。
 *
 * 用例：
 *   N1  端到端自动扫描 + turn-end 属性事件（tail 已存在、只加 data-actions-reveal；摘 data-streaming）
 *       ⇒ 运行轮在 ~500ms 内折叠、出现折叠条、settle 边沿被登记。坏变体 A/B 必须红。
 *   N2  纯文本批不触发全扫：5s / 60fps / 3 characterData 帧 / rows=352 合成会话 ⇒ scanStructure ≤5
 *       （1s 周期兜底），qsa ≤1500、descVisited ≤59000；坏变体 B 回到 ~16-17 扫 ⇒ 红。
 *   N2b 结构事件「到即扫」：单次 appendChild ⇒ ≤ SCAN_INTERVAL+2 帧内 scanStructure +1；
 *       坏变体 B2（结构批也走纯文本路径、只等兜底）⇒ 红。
 *   N4  1s 周期兜底：纯 characterData 批（只定向失效、不进全扫）+ 不在 attributeFilter 的属性变化
 *       （真 MO 不会投递）⇒ 1.2s 内折叠判定按新状态更新；坏变体 C ⇒ 1.2s 内不更新 ⇒ 红。
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load, makeScene, HOOK, C } from "./harness/sfh-auto.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp");
mkdirSync(TMP, { recursive: true });

/* ------------------------------------------------------------------ argv -- */
let caseSel = "all";
let SRC = null;
for (const a of process.argv.slice(2)) {
  if (a.startsWith("--case=")) { caseSel = a.slice(7); continue; }
  if (a.startsWith("--")) { console.error("probe-demand-schedule: 未知参数 " + a); process.exit(2); }
  SRC = a;
}
if (!SRC) { console.error("用法：node test/gates/probe-demand-schedule.mjs [--case=n1|n2|n2b|n4|all] <client.js>（缺参不静默回退）"); process.exit(2); }
const SOURCE = readFileSync(SRC, "utf8");
const SHA8 = createHash("sha256").update(SOURCE).digest("hex").slice(0, 8);
console.log("probe-demand-schedule target=" + SRC + " sha8=" + SHA8 + " case=" + caseSel);

/* ------------------------------------------------------------ 公共装置 -- */
function makeCtx() {
  const scope = { getSnapshot: () => ({ status: "loading", value: undefined, writable: false }), subscribe: () => () => {}, set: async () => false };
  return {
    effect: (fn) => { const d = fn(); return typeof d === "function" ? d : () => {}; },
    inject: (deps, cb) => {
      if (deps && deps.includes("configForms")) cb({ configForms: { get: () => scope } });
      if (deps && deps.includes("locale")) cb({ locale: { bind: () => () => "" } });
    },
    slots: { inject: () => {}, register: () => {} },
    on: () => undefined, get: () => undefined, provide: () => {},
  };
}
function apply(env) { env.exports.apply(makeCtx()); return env.win.__sf; }
function makeRow(env, turn, kind) {
  const r = env.make("div");
  r.setAttribute("data-chat-flow-kind", kind);
  r.setAttribute("data-chat-turn", String(turn));
  return r;
}
function userRow(env, flow, turn, text) {
  const row = makeRow(env, turn, "user");
  const t = env.make("div"); t.addText(text); row.appendChild(t);
  flow.appendChild(row); return row;
}
function thinkRow(env, flow, turn, text) {
  const row = makeRow(env, turn, "assistant-step");
  const think = env.make("div"); think.setAttribute("data-variant", "think");
  const btn = env.make("button"); btn.setAttribute("data-disclosure-row", ""); btn.setAttribute("aria-expanded", "false");
  const body = env.make("div"); body.className = "x_thinkBody y"; body.addText(text);
  think.appendChild(btn); think.appendChild(body); row.appendChild(think);
  flow.appendChild(row); return { row, think, body };
}
function answerRow(env, flow, turn, text) {
  const row = makeRow(env, turn, "assistant-step");
  const md = env.make("div"); md.className = "x_markdown z";
  const nested = env.make("div"); const p = env.make("p");
  p.addText(text); nested.appendChild(p); md.appendChild(nested); row.appendChild(md);
  flow.appendChild(row);
  return { row, md, nested, p, tn: p._textNodes[0] };
}
function tailRow(env, flow, turn, reveal) {
  const t = env.make("div");
  t.setAttribute("data-turn-tail", String(turn));
  if (reveal) t.setAttribute("data-actions-reveal", "always");
  flow.appendChild(t); return t;
}
function buildSession(env, scene, targetRows) {   // 与 bench3/buildSession 同构（rows=352 合成会话）
  const TURNS = 10;
  const flow = scene.flow;
  const fx = { kindRows: 0, answerRows: [], thinkBodies: [] };
  const perTurn = Math.max(6, Math.round(targetRows / TURNS));
  let qCardBudget = 2, qReplyBudget = 2;
  for (let t = 1; t <= TURNS; t += 1) {
    const user = makeRow(env, t, "user");
    const uText = env.make("div"); uText.addText("第 " + t + " 轮的问题内容，长度约一两行。");
    const uTime = env.make("span"); uTime.className = "x_time"; uTime.addText("12:0" + (t % 9));
    user.appendChild(uText); user.appendChild(uTime); flow.appendChild(user); fx.kindRows += 1;
    const process = Math.max(2, perTurn - 2);
    for (let k = 0; k < process; k += 1) {
      const slot = k % 10;
      let row;
      if (qCardBudget > 0 && (t === 3 || t === 8) && k === 1) {
        qCardBudget -= 1;
        row = makeRow(env, t, "tool-call");
        const card = env.make("div"); card.setAttribute("data-tool", "ask_user_question");
        card.setAttribute("data-answer", "这是第 " + t + " 轮提问的回答文本。");
        const btn = env.make("button"); btn.setAttribute("aria-expanded", "false");
        card.appendChild(btn); row.appendChild(card);
      } else if (slot === 3) {
        row = makeRow(env, t, "tool-call");
        const card = env.make("div"); card.setAttribute("data-tool", "bash");
        const body = env.make("div"); body.className = "x_bodyScroll y";
        body.addText("工具输出：" + "line of tool output. ".repeat(4));
        card.appendChild(body); row.appendChild(card);
      } else {
        row = makeRow(env, t, "assistant-step");
        const think = env.make("div"); think.setAttribute("data-variant", "think");
        const btn = env.make("button"); btn.setAttribute("data-disclosure-row", ""); btn.setAttribute("aria-expanded", "false");
        const body = env.make("div"); body.className = "x_thinkBody y";
        body.addText("思考内容：" + "reasoning paragraph. ".repeat(5));
        think.appendChild(btn); think.appendChild(body); row.appendChild(think);
        fx.thinkBodies.push(body);
      }
      flow.appendChild(row); fx.kindRows += 1;
      if (qReplyBudget > 0 && (t === 5 || t === 9) && k === 2) {
        qReplyBudget -= 1;
        const rep = makeRow(env, t, "question-reply");
        const bubble = env.make("div"); bubble.setAttribute("data-question-reply", "");
        bubble.addText("这是对第 " + t + " 轮提问的回答，长度较长。");
        rep.appendChild(bubble); flow.appendChild(rep); fx.kindRows += 1;
      }
    }
    const ans = makeRow(env, t, "assistant-step");
    const md = env.make("div"); md.className = "x_markdown z";
    const nested = env.make("div"); const p = env.make("p");
    p.addText("第 " + t + " 轮的正式回答正文。" + "answer sentence. ".repeat(3));
    nested.appendChild(p); md.appendChild(nested); ans.appendChild(md);
    flow.appendChild(ans); fx.kindRows += 1; fx.answerRows.push(ans);
    const tail = env.make("div");
    tail.setAttribute("data-turn-tail", String(t)); tail.setAttribute("data-actions-reveal", "always");
    flow.appendChild(tail);
  }
  scene.scroller.scrollHeight = 600 + fx.kindRows * 96;
  return fx;
}
function trimRunningWindows(env, T, fx) {
  const TURNS = 10;
  for (let i = 0; i < fx.thinkBodies.length; i += 1) {
    const body = fx.thinkBodies[i];
    if (body === fx.thinkBodies[fx.thinkBodies.length - 1]) continue;
    const root = body.parentElement;
    if (!root || root.getAttribute("data-variant") !== "think") continue;
    const row = root.closest("[data-chat-turn]");
    if (!row || row.getAttribute("data-chat-turn") !== String(TURNS)) continue;
    T.liveWindowsDelete(body);
    root.removeChild(body);
  }
}

/* ------------------------------------------------------- 坏变体（源码 patch） -- */
function variantSource(kind) {
  if (kind === "A") {
    const re = /attributeFilter:\s*\[[^\]]*\]/;
    if (!re.test(SOURCE)) throw new Error("找不到 attributeFilter 锚点（目标构建未必含 D1 observer）");
    return SOURCE.replace(re, 'attributeFilter: ["data-conversation-session"]');
  }
  if (kind === "B") {
    // 语义：纯文本批也触发全扫（D1 前行为）。锚点已按 D2b2 终版（02c00709）迁移：
    //   client.js:3413 纯文本分支的 armTextFallback(); 行 → schedule();
    // 兼容 D1/D2a/D2b1（同一行同样存在）；再兜底旧的 structuralBatch 分流块。
    const callRe = /^[ \t]*armTextFallback\(\);[^\n]*$/m;
    if (callRe.test(SOURCE)) return SOURCE.replace(callRe, "    schedule();                                // NEG-B：纯文本批也全扫（D1 前行为）");
    const oldRe = /const structuralBatch = [\s\S]*?armTextFallback\(\);/;
    if (oldRe.test(SOURCE)) return SOURCE.replace(oldRe, "schedule();");
    throw new Error("找不到纯文本分支锚点（armTextFallback(); 调用行 / D1 structuralBatch 分流块）");
  }
  if (kind === "B2") {
    // 语义：结构批不立即扫，误走纯文本路径（只等 1s 兜底）。
    // 锚点按 D2b2 终版：client.js:3411 if (batchScope !== null || pendingWork()) { → if (false) {
    // 注意：3411 是**单行** if（{ schedule(...); return; } 同一行）；只换条件会把注释后的 body 吞掉 ⇒ 语法错。
    const re2 = /if\s*\(\s*batchScope\s*!==\s*null\s*\|\|\s*pendingWork\(\)\s*\)\s*\{[^\n]*?\}/;
    if (re2.test(SOURCE)) return SOURCE.replace(re2, "if (false) { /* NEG-B2：结构批误走纯文本路径（不调度） */ }");
    const re1 = /if\s*\(\s*structuralBatch[\s\S]{0,120}?\{\s*schedule\(\);\s*return;\s*\}/;
    if (re1.test(SOURCE)) return SOURCE.replace(re1, "if (false) { schedule(); return; }");
    throw new Error("找不到结构/属性批调度判定锚点（batchScope !== null || pendingWork() / structuralBatch）");
  }
  if (kind === "C") {
    const callRe = /^[ \t]*armTextFallback\(\);[^\n]*$/m;
    if (callRe.test(SOURCE)) return SOURCE.replace(callRe, "    /* NEG-C：删掉兜底武装调用 */");
    const fnRe = /function armTextFallback\(\)\s*\{/;
    if (fnRe.test(SOURCE)) return SOURCE.replace(fnRe, "function armTextFallback() { return;");
    throw new Error("找不到兜底锚点（armTextFallback 调用行/函数）");
  }
  throw new Error("未知变体 " + kind);
}
function writeVariant(label, kind) {
  const src = variantSource(kind);
  const p = TMP + "/probe-demand-" + label + "-" + kind + "-" + SHA8 + ".js";
  writeFileSync(p, src);
  return p;
}

/* ------------------------------------------------------------------ N1 -- */
const N1_WINDOW = 30;      // 事件后 ≤30 帧（~500ms）：新构建 ~2 帧级，旧行为 ≥~37 帧
function runN1(srcPath) {
  const env = load(srcPath, HOOK, {});
  const scene = makeScene(env);
  const flow = scene.flow;
  userRow(env, flow, 1, "第 1 轮的问题。");
  thinkRow(env, flow, 1, "历史思考。");
  answerRow(env, flow, 1, "第 1 轮的正式回答。");
  tailRow(env, flow, 1, true);
  const u2 = userRow(env, flow, 2, "第 2 轮的问题。");
  thinkRow(env, flow, 2, "运行中思考 A。");
  thinkRow(env, flow, 2, "运行中思考 B。");
  const ans = answerRow(env, flow, 2, "流式输出中");
  ans.row.setAttribute("data-streaming", "true");
  const tail2 = tailRow(env, flow, 2, false);
  scene.scroller.scrollHeight = 4000;
  // 我方写权（writer=us）+ settle 落点贴底：假 DOM 的 rect 不随 scrollTop 变，必须把落点行钉在贴底位置，
  // 否则元素导航目标永远差 8px（追不动）⇒ settle 协调不完成、折叠被压住（装置问题，不是产品行为）。
  u2._rect = { top: 3408, left: 0, right: 800, bottom: 3430, width: 800, height: 22, x: 0, y: 3408 };
  scene.scroller.scrollTop = scene.scroller.scrollHeight - scene.scroller.clientHeight;
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(24);                        // ~400ms：吸收 apply 内 configForms 微任务排的那次扫描，并让 lastScan 稳定
  for (let i = 0; i < 20; i += 1) {    // 纯文本流（真 MO 投递 characterData）
    ans.tn.nodeValue += "abc";
    env.fireMutation([{ type: "characterData", target: ans.tn }]);
    env.pump(1);
  }
  const scansBefore = T.scans;
  // turn-end：tail 早已存在（无 reveal）→ 只投递属性；同时摘掉运行标记（同为 attributeFilter 内属性）
  ans.row.removeAttribute("data-streaming");
  tail2.setAttribute("data-actions-reveal", "always");
  env.fireMutation([
    { type: "attributes", target: ans.row, attributeName: "data-streaming" },
    { type: "attributes", target: tail2, attributeName: "data-actions-reveal" },
  ]);
  let foldedAt = null, settleSeen = false, chipSeen = false;
  for (let i = 1; i <= N1_WINDOW; i += 1) {
    env.pump(1);
    const st = T.settleState();
    if (st.settleArm || st.settleTurn === "2") settleSeen = true;
    if (flow.querySelector('[data-chat-turn="2"][data-dshsf-folded]') !== null) {
      foldedAt = i;
      chipSeen = flow.querySelector('[data-dshsf-chip="2"]') !== null;
      break;
    }
  }
  return { foldedAt, settleSeen, chipSeen, scansAfterEvent: T.scans - scansBefore, scansTotal: T.scans, running: T.runningState(), fallbackArmed: T.fallbackArmed() };
}
function n1Ok(r) { return r.foldedAt !== null && r.foldedAt <= N1_WINDOW && r.chipSeen && r.scansAfterEvent >= 1; }

/* ------------------------------------------------------------------ N2 -- */
function runN2(srcPath) {
  const env = load(srcPath, HOOK, {});
  const scene = makeScene(env);
  const fx = buildSession(env, scene, 352);
  const T = apply(env);
  T.setAllowAnim(false);
  const ans = fx.answerRows[fx.answerRows.length - 1];
  ans.setAttribute("data-streaming", "true");
  T.scanStructure(); T.scanStructure();
  trimRunningWindows(env, T, fx);
  T.scanStructure();
  T.ensureTickLoop(); env.pump(6);
  const p = ans.firstElementChild.firstElementChild.lastElementChild;
  const tn = p._textNodes[0];
  T.resetScans(); C.reset();
  for (let i = 0; i < 300; i += 1) {   // 5s / 60fps / 每帧 3 条 characterData
    tn.nodeValue += "abc";
    env.fireMutation([
      { type: "characterData", target: tn },
      { type: "characterData", target: tn },
      { type: "characterData", target: tn },
    ]);
    scene.scroller.scrollHeight += 6;
    for (const w of T.liveWindows()) w.scrollHeight += 1;
    env.pump(1);
  }
  const s = C.snap();
  return {
    rows: fx.kindRows, scans: T.scans,
    scanLog: T.scanLog.map((x) => ({ n: x.n, qsa: x.qsa, descVisited: x.descVisited })),
    qsa: s.qsa, descVisited: s.descVisited, matches: s.matches, getAttr: s.getAttr, timerSet: s.timerSet,
    fallbackArmed: T.fallbackArmed(),
  };
}
function n2Ok(r) { return r.scans >= 1 && r.scans <= 5 && r.qsa <= 1500 && r.descVisited <= 59000; }

/* ----------------------------------------------------------------- N2b -- */
const N2B_WINDOW = 22;     // SCAN_INTERVAL(300ms)≈18 帧 + 2 帧余量
function runN2b(srcPath) {
  const env = load(srcPath, HOOK, {});
  const scene = makeScene(env);
  const flow = scene.flow;
  userRow(env, flow, 1, "第 1 轮的问题。");
  thinkRow(env, flow, 1, "历史思考。");
  answerRow(env, flow, 1, "第 1 轮的正式回答。");
  tailRow(env, flow, 1, true);
  scene.scroller.scrollHeight = 3000;
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(6);
  T.resetScans();
  const nr = thinkRow(env, flow, 2, "新结构行。");    // 单次 appendChild（结构事件）
  env.fireMutation([{ type: "childList", target: flow, addedNodes: [nr.row] }]);
  let framesAtScan = null;
  for (let i = 1; i <= N2B_WINDOW; i += 1) {
    env.pump(1);
    if (T.scans > 0) { framesAtScan = i; break; }
  }
  return { framesAtScan, scans: T.scans };
}
function n2bOk(r) { return r.framesAtScan !== null && r.framesAtScan <= N2B_WINDOW; }

/* ------------------------------------------------------------------ N4 -- */
const N4_WINDOW = 75;      // ~1.25s：1s 兜底 + 余量
function runN4(srcPath) {
  const env = load(srcPath, HOOK, {});
  const scene = makeScene(env);
  const flow = scene.flow;
  userRow(env, flow, 1, "第 1 轮的问题。");
  thinkRow(env, flow, 1, "历史思考 A。");
  const rowA = answerRow(env, flow, 1, "穿插正文（稍后被清空）");
  answerRow(env, flow, 1, "第 1 轮的正式回答。");
  tailRow(env, flow, 1, true);
  userRow(env, flow, 2, "第 2 轮的问题。");
  const rowB = thinkRow(env, flow, 2, "思考 B（所在行稍后改成 command）。");
  answerRow(env, flow, 2, "第 2 轮的正式回答。");
  tailRow(env, flow, 2, true);
  scene.scroller.scrollHeight = 4000;
  const T = apply(env);
  T.setAllowAnim(false);
  env.pump(6);
  const initial = { rowAFolded: rowA.row.hasAttribute("data-dshsf-folded"), rowBFolded: rowB.row.hasAttribute("data-dshsf-folded") };
  // ① 纯文本批（真 MO 投递 ⇒ 只做定向失效，D1 不再全扫）
  rowA.tn.nodeValue = "";
  env.fireMutation([{ type: "characterData", target: rowA.tn }]);
  // ② 不在 attributeFilter 的属性变化（真 MO 不投递 ⇒ 只有扫描能看见）
  rowB.row.setAttribute("data-chat-flow-kind", "command");
  const scansBefore = T.scans;
  let doneAt = null;
  for (let i = 1; i <= N4_WINDOW; i += 1) {
    env.pump(1);
    if (rowA.row.hasAttribute("data-dshsf-folded") && !rowB.row.hasAttribute("data-dshsf-folded")) { doneAt = i; break; }
  }
  return { initial, doneAt, scansAfterChange: T.scans - scansBefore, scansTotal: T.scans, fallbackArmed: T.fallbackArmed() };
}
function n4Ok(r) {
  return r.initial.rowAFolded === false && r.initial.rowBFolded === true && r.doneAt !== null && r.doneAt <= N4_WINDOW;
}

/* -------------------------------------------------------------- 用例编排 -- */
const CASES = {
  n1: { title: "N1 端到端自动扫描 + turn-end 属性事件 → 折叠/settle", run: runN1, ok: n1Ok,
    negs: [["A", "去 attributeFilter 三项（只留 data-conversation-session）"], ["B", "observer 分流替换回 schedule();（D1 前行为）"]] },
  n2: { title: "N2 纯文本批不触发全扫（5s/60fps/3 characterData 帧，rows=352）", run: runN2, ok: n2Ok,
    negs: [["B", "observer 分流替换回 schedule();（纯文本批重新全扫）"]] },
  n2b: { title: "N2b 结构事件到即扫（≤SCAN_INTERVAL+2 帧内 +1 次）", run: runN2b, ok: n2bOk,
    negs: [["B2", "结构批误走纯文本路径（if (false) { schedule(); return; }，只等 1s 兜底）"]] },
  n4: { title: "N4 1s 周期兜底（纯文本批 + 不在 filter 的属性变化 ⇒ 1.2s 内更新）", run: runN4, ok: n4Ok,
    negs: [["C", "删 armTextFallback() 调用（无 1s 周期兜底）"]] },
};
const ORDER = ["n1", "n2", "n2b", "n4"];
const selected = caseSel === "all" ? ORDER : caseSel.split(",").map((s) => s.trim());
for (const name of selected) if (!CASES[name]) { console.error("未知 case " + name + "（可选 n1/n2/n2b/n4/all）"); process.exit(2); }

let fails = 0;
function report(okFlag, label, detail) {
  if (!okFlag) fails += 1;
  console.log("  " + (okFlag ? "PASS" : "FAIL") + "  " + label + (detail ? "  — " + detail : ""));
}

for (const name of selected) {
  const c = CASES[name];
  console.log("\n[" + name.toUpperCase() + "] " + c.title);
  let pos = null;
  try { pos = c.run(SRC); } catch (e) { report(false, "正例", "装置/目标加载失败：" + String((e && e.message) || e)); continue; }
  const posOk = c.ok(pos);
  report(posOk, "正例（新构建期望绿）", JSON.stringify(pos) + (posOk ? "" : "  ⇒ 目标构建尚未满足 D1 判据（老构建/半落地时为已知红）"));
  for (const [kind, why] of c.negs) {
    let negPath = null, neg = null;
    try { negPath = writeVariant(name, kind); } catch (e) { report(false, "负向变体 " + kind + "（装置 patch）", String((e && e.message) || e)); continue; }
    try { neg = c.run(negPath); } catch (e) { report(false, "负向变体 " + kind + "（运行）", String((e && e.message) || e)); continue; }
    const negOk = c.ok(neg);
    report(!negOk, "负向变体 " + kind + "（坏构建必须红：" + why + "）", JSON.stringify(neg));
  }
}

console.log("\nprobe-demand-schedule: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED") + "  files=" + selected.length + "  selftest-ok(垃圾文件必非0/非2)");
process.exit(fails === 0 ? 0 : 1);