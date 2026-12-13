/**
 * probe-frame-r5.mjs — 第 5 轮帧面优化（F2/F3/F4/F5/F8/F9）行为负向对照门。
 *
 * 用法：
 *   node test/gates/probe-frame-r5.mjs [--case=f2|f3|f4|f5|f8|f9a|f9b|all] <client.js>
 *   缺 target ⇒ 退 2（不静默回退）；--case 缺省 all。accept.mjs 逐批登记（34→…→41）。
 *
 * 口径（DECIDE-FRAME §2/§3）：
 *   - 只读：不改 lib/client.js；假 DOM 计数由 ./sfh-auto-r5.mjs（从 .scratch/rebuild/sfh-auto.mjs 复制并增补
 *     document.hidden/visibilitychange/setHidden、隐藏页 rAF 暂停、localStorage setItem 计数、内部只读锚点）提供。
 *   - 每 case 自含「正例（候选期望绿）+ 源码 patch 坏变体（必须红）」；负向 patch 目标源码副本，不改 live。
 *   - 计数不断言毫秒；隐藏/离屏/批帧都是确定性调用/访问计数。
 *   - 冻结基线 427a982c 上各 case 正例应红（证明能分辨改进；红证据进 .scratch/round5/logs/）。
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load, hookFor, C, makeScene } from "./harness/sfh-auto-r5.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp");
mkdirSync(TMP, { recursive: true });

/* ------------------------------------------------------------------ argv -- */
let caseSel = "all";
let SRC = null;
for (const a of process.argv.slice(2)) {
  if (a.startsWith("--case=")) { caseSel = a.slice(7); continue; }
  if (a.startsWith("--")) { console.error("probe-frame-r5: 未知参数 " + a); process.exit(2); }
  SRC = a;
}
if (!SRC) { console.error("用法：node test/gates/probe-frame-r5.mjs [--case=f2|f3|f4|f5|f8|f9a|f9b|all] <client.js>（缺参不静默回退）"); process.exit(2); }
const SOURCE = readFileSync(SRC, "utf8");
const SHA8 = createHash("sha256").update(SOURCE).digest("hex").slice(0, 8);
console.log("probe-frame-r5 target=" + SRC + " sha8=" + SHA8 + " case=" + caseSel);

/* ------------------------------------------------------------ 公共装置 -- */
function makeCtx() {
  const handlers = [];
  const scope = {
    getSnapshot: () => ({ status: "loading", value: undefined, writable: false }),
    subscribe: (fn) => { handlers.push(fn); return () => { const i = handlers.indexOf(fn); if (i >= 0) handlers.splice(i, 1); }; },
    set: async () => false,
  };
  const ctx = {
    effect: (fn) => { const d = fn(); return typeof d === "function" ? d : () => {}; },
    inject: (deps, cb) => {
      if (deps && deps.includes("configForms")) cb({ configForms: { get: () => scope } });
      if (deps && deps.includes("locale")) cb({ locale: { bind: () => () => "" } });
    },
    slots: { inject: () => {}, register: () => {} },
    on: () => undefined, get: () => undefined, provide: () => {},
  };
  return { ctx, handlers, scope };
}
function boot(srcPath, opts = {}) {
  const env = load(srcPath, hookFor, opts);
  const c = makeCtx();
  env.exports.apply(c.ctx);
  return { env, T: env.win.__sf, handlers: c.handlers, scope: c.scope };
}
function makeRow(env, turn, kind) {
  const r = env.make("div");
  r.setAttribute("data-chat-flow-kind", kind);
  r.setAttribute("data-chat-turn", String(turn));
  return r;
}
function userRow(env, flow, turn, text) {
  const r = makeRow(env, turn, "user");
  const t = env.make("div"); t.addText(text);
  const time = env.make("span"); time.className = "x_time"; time.addText("12:00");
  r.appendChild(t); r.appendChild(time); flow.appendChild(r);
  return r;
}
function thinkRow(env, flow, turn, text) {
  const r = makeRow(env, turn, "assistant-step");
  const think = env.make("div"); think.setAttribute("data-variant", "think");
  const btn = env.make("button"); btn.setAttribute("data-disclosure-row", ""); btn.setAttribute("aria-expanded", "true");
  const body = env.make("div"); body.className = "x_thinkBody y"; body.addText(text);
  think.appendChild(btn); think.appendChild(body); r.appendChild(think);
  flow.appendChild(r);
  return { row: r, think, body };
}
function answerRow(env, flow, turn, text) {
  const r = makeRow(env, turn, "assistant-step");
  const md = env.make("div"); md.className = "x_markdown z";
  const nested = env.make("div"); const p = env.make("p"); p.addText(text);
  nested.appendChild(p); md.appendChild(nested); r.appendChild(md);
  flow.appendChild(r);
  return { row: r, md, p, tn: p._textNodes[0] };
}
function tailRow(env, flow, turn, reveal) {
  const t = env.make("div");
  t.setAttribute("data-turn-tail", String(turn));
  if (reveal) t.setAttribute("data-actions-reveal", "always");
  flow.appendChild(t);
  return t;
}
/** 10 轮完整会话（与 round4/probe-frame 同构）：最后一行是第 10 轮正式回答行（= forge 锚点），
 *  最后一个思考正文 = focus 锚点；第 10 轮运行中（data-streaming）。 */
function buildFrameScene(env, scene) {
  const flow = scene.flow;
  const fx = { userRows: [], thinkBodies: [], answerRows: [], textNode: null };
  const TURNS = 10;
  for (let t = 1; t <= TURNS; t += 1) {
    fx.userRows.push(userRow(env, flow, t, "Q" + t + " question. ".repeat(2)));
    for (let k = 0; k < 4; k += 1) {
      const tr = thinkRow(env, flow, t, "think " + t + "." + k + " " + "reasoning. ".repeat(4));
      fx.thinkBodies.push(tr.body);
      answerRow(env, flow, t, "body " + t + "." + k + " " + "answer. ".repeat(4));
    }
    const ans = answerRow(env, flow, t, "final " + t + " " + "answer sentence. ".repeat(3));
    fx.answerRows.push(ans.row);
    tailRow(env, flow, t, true);
    if (t === TURNS) fx.textNode = ans.tn;
  }
  fx.answerRows[9].setAttribute("data-streaming", "true");
  scene.scroller.scrollHeight = 600 + 400 * 20;
  return fx;
}
const sumKeys = (frames, keys) => {
  const o = {};
  for (const k of keys) o[k] = frames.reduce((a, s) => a + (s[k] || 0), 0);
  return o;
};
const delta = (a, b, keys) => { const o = {}; for (const k of keys) o[k] = (b[k] || 0) - (a[k] || 0); return o; };

/* ------------------------------------------------------- 坏变体（源码 patch） -- */
function mustReplace(src, needle, rep, label) {
  if (typeof needle === "string") {
    if (!src.includes(needle)) throw new Error("找不到锚点：" + label);
    return src.split(needle).join(rep);
  }
  if (!needle.test(src)) throw new Error("找不到锚点：" + label);
  return src.replace(needle, rep);
}
const PATCH = {
  "f2:v1": (s) => mustReplace(s, /new MutationObserver\(\(records\) => \{\n\s*if \(document\.hidden === true[^\n]*\n/, "new MutationObserver((records) => {\n", "observer 隐藏早退"),
  "f2:v2": (s) => mustReplace(s, /const onVisibility = \(\) => \{[\s\S]*?\n  \};/, "const onVisibility = () => { if (document.hidden === true || disposed) return; ensureTickLoop(); };", "onVisibility 恢复体"),
  "f3:v1": (s) => mustReplace(s, /const away = \(f\.el === focusEl \|\| f\.el === forgeEl\) && \(rect\.bottom < -400 \|\| rect\.top > window\.innerHeight \+ 600\);/, "const away = false;", "离屏判定"),
  "f3:v2": (s) => mustReplace(s, "if (item.warmup) { drop(f.el); continue; }", "if (item.warmup) { continue; }", "warmup 摘场"),
  "f3:v3": (s) => mustReplace(s, "wasFresh: re === true,", "wasFresh: false,", "remount wasFresh"),
  "f4:v1": (s) => mustReplace(s, /\n    if \(writer === WRITER_READER && !navActive && navRecheck === null && !winMoving\(\)\) return;/, "", "读者批帧门控"),
  "f4:v2": (s) => mustReplace(s,
    "    armTextFallback();                                // 有界 1s 周期兜底（不因新批重置）\n    if (writer === WRITER_READER && !navActive && navRecheck === null && !winMoving()) return;",
    "    if (writer === WRITER_READER && !navActive && navRecheck === null && !winMoving()) return;\n    armTextFallback();                                // 有界 1s 周期兜底（不因新批重置）",
    "门控提前到 armTextFallback 之前"),
  "f4:v3": (s) => mustReplace(s, "function winMoving() {", "function winMoving() { return false;", "winMoving 恒 false"),
  "f5:v1": (s) => mustReplace(s, /const caret = el === forgeEl && enabledForge\(\) && \(textStampAt === undefined \|\| performance\.now\(\) - textStampAt < 350 \|\| f\.forgeWarm > 0\.01\) \? caretPoint\(f\) : null;/,
    "const caret = el === forgeEl && enabledForge() ? caretPoint(f) : null;", "caret 文本版本条件"),
  "f5:v2": (s) => mustReplace(s, /^[ \t]*textStamp = performance\.now\(\);[^\n]*$/m, "    /* NEG：删掉 observer 文本版本打点 */", "observer textStamp"),
  "f8:v1": (s) => mustReplace(s, "const rect = pick >= 0 && pick === hit ? hitRect : row.getBoundingClientRect();", "const rect = row.getBoundingClientRect();", "pin rect 复用"),
  "f9a:v1": (s) => mustReplace(s, /\n    if \(nativeUnsub !== null\) \{ try \{ nativeUnsub\(\); \} catch \{\} nativeUnsub = null; \}/, "", "dispose native 解绑"),
  "f9b:v1": (s) => mustReplace(s, "const g = genCount;\n  setTimeout(() => {\n    if (disposed || genCount !== g) return;", "setTimeout(() => {", "releaseKeepWire 代际守卫"),
  "f9b:v2": (s) => mustReplace(s, /^[ \t]*for \(const \[key, el\] of tailEls\) if \(!el\.isConnected\) tailEls\.delete\(key\);[^\n]*\n/m, "", "tailEls 断连清扫"),
};
function variantFor(caseName, kind) {
  const key = caseName + ":" + kind;
  const swap = PATCH[key];
  if (!swap) throw new Error("未知变体 " + key);
  const p = TMP + "/probe-frame-r5-" + caseName + "-" + kind + "-" + SHA8 + ".js";
  writeFileSync(p, swap(SOURCE));
  return p;
}

/* ------------------------------------------------------------------ F2 -- */
function buildF2Scene(env, scene) {
  const flow = scene.flow;
  const out = {};
  userRow(env, flow, 1, "Q1 question. ".repeat(2));
  out.t1think = thinkRow(env, flow, 1, "think 1 " + "reasoning. ".repeat(4));
  out.inter = answerRow(env, flow, 1, "interleaved prose " + "text. ".repeat(3));   // hasText ⇒ 不折；隐藏期清空 ⇒ 恢复后可折
  answerRow(env, flow, 1, "answer 1");
  tailRow(env, flow, 1, true);
  userRow(env, flow, 2, "Q2 question. ".repeat(2));
  out.t2think = thinkRow(env, flow, 2, "think 2 " + "reasoning. ".repeat(4));
  out.t2ans = answerRow(env, flow, 2, "流式输出中");
  out.t2ans.row.setAttribute("data-streaming", "true");
  out.t2tail = tailRow(env, flow, 2, false);
  scene.scroller.scrollHeight = 4000;
  return out;
}
function runF2(srcPath) {
  const { env, T } = boot(srcPath, {});
  const scene = makeScene(env, { scrollHeight: 4000, clientHeight: 600 });
  const f = buildF2Scene(env, scene);
  T.setAllowAnim(false);
  T.scanStructure(); env.pump(3); T.scanStructure(); env.pump(400);   // 6.7s：初始折叠/settle/取代定时器/wakeAnim(4s) 全部落地
  const initial = { interFolded: f.inter.row.hasAttribute("data-dshsf-folded"), thinkFolded: f.t1think.row.hasAttribute("data-dshsf-folded") };
  const scans0 = T.scans;
  env.setHidden(true);
  C.reset();
  for (let i = 0; i < 300; i += 1) {   // 隐藏 5s：每帧 3×characterData + 1 childList
    f.t2ans.tn.nodeValue += "abc";
    env.fireMutation([
      { type: "characterData", target: f.t2ans.tn },
      { type: "characterData", target: f.t2ans.tn },
      { type: "characterData", target: f.t2ans.tn },
    ]);
    const node = env.make("span"); node.addText("x");
    scene.flow.appendChild(node);
    env.fireMutation([{ type: "childList", target: scene.flow, addedNodes: [node], removedNodes: [] }]);
    env.pump(1);
  }
  const hidden = C.snap();
  const hiddenCounts = { scans: T.scans - scans0, moFire: hidden.moFire, timerSet: hidden.timerSet, qsDoc: hidden.qsDoc, matches: hidden.matches, getAttr: hidden.getAttr, rafReq: hidden.rafReq, newSet: hidden.newSet };
  // 隐藏期变化（记录会被 early-return 丢弃，只能靠恢复后的 FULL 重新读 DOM 修正）：
  f.inter.tn.nodeValue = "";                                   // 穿插正文变空 ⇒ hasText 缓存必须失效，之后才可折
  f.t2ans.row.removeAttribute("data-streaming");               // 运行轮收尾
  f.t2tail.setAttribute("data-actions-reveal", "always");
  env.fireMutation([
    { type: "characterData", target: f.inter.tn },
    { type: "attributes", target: f.t2ans.row, attributeName: "data-streaming" },
    { type: "attributes", target: f.t2tail, attributeName: "data-actions-reveal" },
  ]);
  T.resetScans(); C.reset();
  env.setHidden(false);
  env.pump(4);
  const restored = {
    scans: T.scans,
    scope: T.scanLog.length ? T.scanLog[T.scanLog.length - 1].scope : null,
    rafReq: C.rafReq,
  };
  let interFoldedAt = null;
  for (let i = 1; i <= 40; i += 1) {
    env.pump(1);
    if (f.inter.row.hasAttribute("data-dshsf-folded")) { interFoldedAt = i; break; }
  }
  const scansAfterFold = T.scans;
  env.pump(15);
  return {
    initial, hiddenCounts, restored, interFoldedAt,
    scansAfterFold, scansAfterMore: T.scans,
    fallbackArmed: T.fallbackArmed(),
  };
}
function f2Ok(r) {
  const h = r.hiddenCounts;
  return h.scans === 0 && h.moFire >= 300 && h.timerSet === 0 && h.qsDoc === 0 && h.matches === 0 && h.getAttr === 0
    && h.rafReq === 0 && h.newSet === 0
    && r.initial.interFolded === false
    && r.restored.scans === 1 && r.restored.scope === "full"
    && r.interFoldedAt !== null && r.scansAfterMore <= r.restored.scans + 2;
}

/* ------------------------------------------------------------------ F3 -- */
function runF3(srcPath) {
  const { env, T } = boot(srcPath, { canvas: true });
  const scene = makeScene(env, { scrollHeight: 6000, clientHeight: 600 });
  const fx = buildFrameScene(env, scene);
  T.setAllowAnim(false);
  T.setSettings({ pinPrompt: false });            // 去掉置顶条每帧 rect，计数只留火星
  T.scanStructure(); env.pump(2); T.scanStructure(); env.pump(6);
  const anchors = T.sparkAnchors();
  const forgeEl = anchors.forge, focusEl = anchors.focus;
  if (!forgeEl || !focusEl) return { setup: "no spark anchors", anchors: { forge: !!forgeEl, focus: !!focusEl } };
  const fxMod = env.win.__dshStreamfold.fx;
  const live = T.liveWindows();
  // 先写 20 帧：火星进入「有粒子 + 热」态（供回屏预算对照）
  for (let i = 0; i < 20; i += 1) {
    fx.textNode.nodeValue += "abc";
    env.fireMutation([{ type: "characterData", target: fx.textNode }]);
    scene.scroller.scrollHeight += 4;
    for (const w of live) w.scrollHeight += 1;
    T.ensureTickLoop(); env.pump(1);
  }
  const warm = { stats: fxMod.stats() };
  // 离屏（视口 800：top 2000/2400 远超 innerHeight+600）
  const origForge = Object.assign({}, forgeEl._rect);
  const origFocus = Object.assign({}, focusEl._rect);
  forgeEl._rect = { top: 2000, left: 0, right: 700, bottom: 2060, width: 700, height: 60, x: 0, y: 2000 };
  focusEl._rect = { top: 2400, left: 0, right: 700, bottom: 2460, width: 700, height: 60, x: 0, y: 2400 };
  T.ensureTickLoop(); env.pump(2);
  const offFrames = [];
  for (let i = 0; i < 60; i += 1) {
    C.reset();
    fx.textNode.nodeValue += "abc";
    env.fireMutation([{ type: "characterData", target: fx.textNode }]);
    scene.scroller.scrollHeight += 4;
    for (const w of live) w.scrollHeight += 1;
    T.ensureTickLoop(); env.pump(1);
    offFrames.push(C.snap());
  }
  const off = sumKeys(offFrames, ["rects", "rangeRects", "canvasOps", "canvasClear", "canvasStrokes", "canvasFills"]);
  const offStats = fxMod.stats();
  // 回屏
  forgeEl._rect = origForge; focusEl._rect = origFocus;
  const back = [];
  for (let i = 0; i < 2; i += 1) {
    C.reset();
    T.ensureTickLoop(); env.pump(1);
    const s = fxMod.stats();
    back.push({ parts: s.parts, strikes: s.strikes, createEl: C.createEl });
  }
  // 回屏后继续写字：恢复逐帧 Range 读与火星
  const recFrames = [];
  for (let i = 0; i < 40; i += 1) {
    C.reset();
    fx.textNode.nodeValue += "abc";
    env.fireMutation([{ type: "characterData", target: fx.textNode }]);
    scene.scroller.scrollHeight += 4;
    T.ensureTickLoop(); env.pump(1);
    recFrames.push(C.snap());
  }
  const rec = sumKeys(recFrames, ["rects", "rangeRects", "canvasOps", "canvasStrokes"]);
  const recStats = fxMod.stats();
  return {
    frames: offFrames.length, fields: warm.stats.fields, warmParts: warm.stats.parts, warmStrikes: warm.stats.strikes,
    off, offStats: { parts: offStats.parts, strikes: offStats.strikes },
    back, rec, recStats: { parts: recStats.parts, strikes: recStats.strikes },
  };
}
function f3Ok(r) {
  if (!r || r.setup) return false;
  const o = r.off;
  return o.rangeRects === 0 && o.canvasOps === 0 && o.canvasStrokes === 0 && o.canvasClear <= 1 && o.rects <= (r.frames + 10)
    && r.offStats.strikes === r.warmStrikes
    && r.back[0].parts === 0 && r.back[1].parts === 0
    && r.back[1].strikes === r.offStats.strikes
    && r.back[1].createEl >= 1
    && r.rec.rangeRects >= 30 && r.recStats.parts > 0 && r.recStats.strikes > r.offStats.strikes;
}

/* ------------------------------------------------------------------ F5 -- */
function runF5(srcPath) {
  const { env, T } = boot(srcPath, { canvas: true });
  const scene = makeScene(env, { scrollHeight: 6000, clientHeight: 600 });
  const fx = buildFrameScene(env, scene);
  T.setAllowAnim(false);
  T.setSettings({ pinPrompt: false });
  T.scanStructure(); env.pump(2); T.scanStructure(); env.pump(6);
  const fxMod = env.win.__dshStreamfold.fx;
  fxMod.reset();                       // 火星状态清零，scan 重新挂 forge 锚点
  T.scanStructure(); env.pump(4);
  env.pump(30);                        // 夹具时钟从 0 起：推进 500ms 让"无文本变化 >350ms"成立（真实 performance.now() 早已 >350ms）
  const live = T.liveWindows();
  const s0 = fxMod.stats();
  // A. 只长高、不写字 30 帧（forge 无文本变化）
  C.reset();
  for (let i = 0; i < 30; i += 1) {
    scene.scroller.scrollHeight += 6;
    for (const w of live) w.scrollHeight += 1;
    T.ensureTickLoop(); env.pump(1);
  }
  const grow = C.snap();
  const growStats = fxMod.stats();
  // B. 写字 20 帧（每帧 characterData）
  C.reset();
  for (let i = 0; i < 20; i += 1) {
    fx.textNode.nodeValue += "abc";
    env.fireMutation([{ type: "characterData", target: fx.textNode }]);
    scene.scroller.scrollHeight += 6;
    T.ensureTickLoop(); env.pump(1);
  }
  const write = C.snap();
  const writeStats = fxMod.stats();
  return {
    fields: s0.fields,
    grow: { rangeRects: grow.rangeRects, rects: grow.rects, strikesDelta: growStats.strikes - s0.strikes, parts: growStats.parts },
    write: { rangeRects: write.rangeRects, strikesDelta: writeStats.strikes - growStats.strikes, caretLen: writeStats.caretLen, textLen: fx.textNode.nodeValue.length },
  };
}
function f5Ok(r) {
  return r.fields >= 1
    && r.grow.rangeRects === 0 && r.grow.strikesDelta === 0
    && r.write.rangeRects >= 20 && r.write.rangeRects <= 40
    && r.write.strikesDelta >= 5
    && r.write.caretLen === r.write.textLen;
}

/* ------------------------------------------------------------------ F4 -- */
function runF4(srcPath) {
  const { env, T } = boot(srcPath, {});
  const scene = makeScene(env, { scrollHeight: 6000, clientHeight: 600 });
  const fx = buildFrameScene(env, scene);
  T.setAllowAnim(false);
  T.setSettings({ pinPrompt: false });
  // 初始贴底 ⇒ 帧循环把写权接回来（writer=us），再收敛
  scene.scroller._scroll.top = scene.scroller.scrollHeight - scene.scroller.clientHeight;
  T.scanStructure(); env.pump(60);
  const live = T.liveWindows();
  const w = T.activeWindow();
  if (live.length === 0 || !w) return { setup: "no live window" };
  w.clientHeight = 120; w.scrollHeight = 300;      // 活动窗：贴底收敛（writer=us）
  T.ensureTickLoop(); env.pump(80);
  env.win.__dshStreamfold.fx.setOptions({ on: false, forge: false });
  env.pump(200);                                   // 火星烧完、帧循环收敛
  // 主容器停在离底 20px（不触底接回、也不点亮 jumpgate），交权给读者
  scene.scroller._scroll.top = scene.scroller.scrollHeight - scene.scroller.clientHeight - 20;
  T.releaseInline("reader");
  env.pump(40);
  const st0 = T.readerState();
  // A. 读者态纯文本批：不该起帧
  const scans0 = T.scans;
  C.reset();
  for (let i = 0; i < 30; i += 1) {
    fx.textNode.nodeValue += "abc";
    env.fireMutation([
      { type: "characterData", target: fx.textNode },
      { type: "characterData", target: fx.textNode },
      { type: "characterData", target: fx.textNode },
    ]);
    env.pump(1);
  }
  const sSnap = C.snap();
  const silence = { rafReq: sSnap.rafReq, rects: sSnap.rects, timerSet: sSnap.timerSet, scans: T.scans - scans0, armed: T.fallbackArmed() };
  // B. gap 跨 24 阈值：恰一次批内起帧 + jumpgate 出现
  C.reset();
  scene.scroller.scrollHeight += 60;
  fx.textNode.nodeValue += "abc";
  env.fireMutation([{ type: "characterData", target: fx.textNode }]);
  env.pump(1);
  const cross = { rafReq: C.rafReq, rects: C.rects, gate: T.readerState().jumpgate };
  // C. 漏投递：gate 被外部清掉、内容继续长高但没有文本批 ⇒ ≤1s 兜底必须补帧纠正
  env.document.documentElement.removeAttribute("data-dshsf-jumpgate");
  scene.scroller.scrollHeight += 60;
  let missedAt = null;
  for (let i = 1; i <= 90; i += 1) {
    env.pump(1);
    if (T.readerState().jumpgate) { missedAt = i; break; }
  }
  // D. 活动窗仍在长高：读者态批也必须起帧跟进（否则窗口停滞）
  const winTop0 = w._scroll.top;
  C.reset();
  const liveRaf = [];
  for (let i = 0; i < 6; i += 1) {
    w.scrollHeight += 6;
    fx.textNode.nodeValue += "abc";
    env.fireMutation([{ type: "characterData", target: fx.textNode }]);
    const before = C.snap();
    env.pump(1);
    liveRaf.push(delta(before, C.snap(), ["rafReq"]).rafReq);
  }
  const liveOut = { rafReq: liveRaf.reduce((a, b) => a + b, 0), winTopAdvanced: w._scroll.top > winTop0, winTop0, winTop1: w._scroll.top };
  return { setupOk: st0.writer === "reader", st0, silence, cross, missedAt, live: liveOut, scansEnd: T.scans };
}
function f4Ok(r) {
  if (!r || r.setup) return false;
  return r.setupOk
    && r.silence.rafReq === 0 && r.silence.rects === 0 && r.silence.scans === 0 && r.silence.timerSet === 1 && r.silence.armed === true
    && r.cross.rafReq === 1 && r.cross.gate === true
    && r.missedAt !== null && r.missedAt <= 90
    && r.live.rafReq >= 5;   // 活动窗长高：读者态批也必须留帧（winTopAdvanced 仅作诊断，不进判据）
}

/* ------------------------------------------------------------------ F8 -- */
function runF8(srcPath) {
  const { env, T } = boot(srcPath, {});
  const scene = makeScene(env, { scrollHeight: 4000, clientHeight: 600 });
  const rows = [];
  for (let i = 0; i < 10; i += 1) rows.push(userRow(env, scene.flow, i + 1, "Q" + (i + 1)));
  T.setAllowAnim(false);
  T.scanStructure(); env.pump(4);
  scene.scroller._rect = { top: 500, bottom: 1100, left: 0, right: 800, width: 800, height: 600, x: 0, y: 500 };
  const setRect = (i, top) => { rows[i]._rect = { top, bottom: top + 20, left: 0, right: 700, width: 700, height: 20, x: 0, y: top }; };
  // A. 全部行都在视口顶端之上 ⇒ 末行命中（pinPick=9）
  for (let i = 0; i < 10; i += 1) setRect(i, i * 50);
  T.pinTick(scene.scroller);
  T.pinTick(scene.scroller);
  C.reset(); T.pinTick(scene.scroller);
  const lastHit = C.rects;
  // B. 中段命中：0..5 在上、6..9 在下 ⇒ pick=5（快速路径）
  for (let i = 6; i < 10; i += 1) setRect(i, 520 + (i - 6) * 50);
  T.pinTick(scene.scroller);
  C.reset(); T.pinTick(scene.scroller);
  const midHit = C.rects;
  return { pinRows: T.mem().pinRows, lastHit, midHit };
}
function f8Ok(r) {
  return r.pinRows === 10 && r.lastHit === 2 && r.midHit === 3;
}

/* ------------------------------------------------------------------ F9a -- */
function runF9a(srcPath) {
  const env = load(srcPath, hookFor, {});
  const c = makeCtx();
  env.exports.apply(c.ctx);
  const after1 = c.handlers.length;
  env.exports.apply(c.ctx);
  const after2 = c.handlers.length;
  env.win.__dshStreamfold.dispose();
  const afterDispose = c.handlers.length;
  return { after1, after2, afterDispose };
}
function f9aOk(r) { return r.after1 === 1 && r.after2 === 1 && r.afterDispose === 0; }

/* ------------------------------------------------------------------ F9b -- */
function runF9b(srcPath) {
  const { env, T } = boot(srcPath, {});
  const scene = makeScene(env, { scrollHeight: 6000, clientHeight: 600 });
  buildFrameScene(env, scene);
  T.setAllowAnim(false);
  T.scanStructure(); env.pump(20);
  const live = T.liveWindows();
  if (live.length === 0) return { setup: "no live window" };
  // ③ tailEls 断连清扫：先用属性事件把尾巴写进缓存（真 MO 投递），再"漏记录"地断连一个，FULL 扫描必须把它扫出索引
  const tails = Array.from(scene.flow.querySelectorAll("[data-turn-tail]"));
  for (const tail of tails) {
    tail.setAttribute("data-actions-reveal", "always");
    env.fireMutation([{ type: "attributes", target: tail, attributeName: "data-actions-reveal" }]);
  }
  const tailSize0 = T.tailElsSize();
  tails[tails.length - 1].remove();
  T.scanStructure();
  const tailSize1 = T.tailElsSize();
  const body = live[0];
  T.keepWire(body);                     // 武装 keep-open 的 1s 收尾定时器（卸载后不许再写 DOM）
  env.win.__dshStreamfold.dispose();
  C.reset();                            // dispose 自身的写不算：只看卸载后定时器还会不会写
  env.pump(140);                        // 2s
  const d = delta({ createEl: 0, setAttr: 0, appendChild: 0, removeEl: 0, remAttr: 0, toggleAttr: 0, textWrites: 0, classWrites: 0, styleWrites: 0 }, C.snap(),
    ["createEl", "setAttr", "appendChild", "removeEl", "remAttr", "toggleAttr", "textWrites", "classWrites", "styleWrites"]);
  const writes = Object.values(d).reduce((a, b) => a + b, 0);
  return { setupOk: true, tailSize0, tailSize1, writes, detail: d, jump: body.querySelector(":scope > [data-dshsf-jump]") !== null, disposed: T.genState().disposed };
}
function f9bOk(r) {
  return !r.setup && r.tailSize0 >= 1 && r.tailSize1 === r.tailSize0 - 1
    && r.writes === 0 && r.jump === false && r.disposed === true;
}

/* -------------------------------------------------------------- 用例编排 -- */
const CASES = {
  f2: { title: "F2 隐藏页暂停（observer/schedule 早退 + 恢复清缓存补 FULL + 隐藏期变化恢复后修正）", run: runF2, ok: f2Ok,
    negs: [["v1", "删 observer 隐藏早退（隐藏期仍在失效/分类/调度）"], ["v2", "恢复只 ensureTickLoop 不补 FULL/不清缓存"]] },
  f3: { title: "F3 离屏火星/锻打停绘（离屏 0 Range/0 画布；回屏重置不爆）", run: runF3, ok: f3Ok,
    negs: [["v1", "离屏判定恒 false（离屏照读 Range/照画）"], ["v2", "warmup 不摘场（状态未复位）"], ["v3", "remount wasFresh 恒 false（回屏四连发爆火星）"]] },
  f4: { title: "F4 读者态文本批帧门控（无变化 0 帧 / 跨 gap 恰 1 帧 / 兜底 ≤1s / 长高窗留帧）", run: runF4, ok: f4Ok,
    negs: [["v1", "删读者批帧门控（每批都起帧）"], ["v2", "门控提前到 armTextFallback 前（兜底不再武装）"], ["v3", "winMoving 恒 false（长高窗停滞）"]] },
  f5: { title: "F5 forge 文本版本门控（只长高帧 0 Range；写字帧照读）", run: runF5, ok: f5Ok,
    negs: [["v1", "删 caret 的文本版本条件（只长高帧照读 Range）"], ["v2", "删 observer 文本版本打点（写字帧不再读 Range/不砸）"]] },
  f8: { title: "F8 pinTickInner 同帧 rect 复用（末行 3→2 / 中段 4→3）", run: runF8, ok: f8Ok,
    negs: [["v1", "恢复被钉行 rect 直读（同帧重复测量）"]] },
  f9a: { title: "F9① apply/dispose 生命周期（configForms 订阅不泄漏）", run: runF9a, ok: f9aOk,
    negs: [["v1", "删 dispose native 解绑（热重载/卸载后旧订阅仍活着）"]] },
  f9b: { title: "F9② dispose 后 keepWire 定时器不再写 DOM；③ FULL 扫描清扫断连 tail", run: runF9b, ok: f9bOk,
    negs: [["v1", "删 releaseKeepWire 的 disposed/代际守卫（卸载后补按钮/写属性）"], ["v2", "删 tailEls 断连清扫（长会话虚拟化残留不回收）"]] },
};
const ORDER = ["f2", "f3", "f4", "f5", "f8", "f9a", "f9b"];
const selected = caseSel === "all" ? ORDER : caseSel.split(",").map((s) => s.trim());
for (const name of selected) if (!CASES[name]) { console.error("未知 case " + name + "（可选 " + ORDER.join("/") + "/all）"); process.exit(2); }

let fails = 0;
function report(okFlag, label, detail) {
  if (!okFlag) fails += 1;
  console.log("  " + (okFlag ? "PASS" : "FAIL") + "  " + label + (detail ? "  — " + detail : ""));
}
for (const name of selected) {
  const c = CASES[name];
  console.log("\n[" + name.toUpperCase() + "] " + c.title);
  let pos = null;
  try { pos = c.run(SRC); } catch (e) { report(false, "正例", "装置/目标加载失败：" + String((e && e.stack) || e)); continue; }
  const posOk = c.ok(pos);
  report(posOk, "正例（候选期望绿）", JSON.stringify(pos) + (posOk ? "" : "  ⇒ 目标构建尚未满足本项判据（基线/半落地时为已知红）"));
  for (const [kind, why] of c.negs) {
    let negPath = null, neg = null;
    try { negPath = variantFor(name, kind); } catch (e) { report(false, "负向变体 " + kind + "（装置 patch）", String((e && e.message) || e)); continue; }
    try { neg = c.run(negPath); } catch (e) { report(false, "负向变体 " + kind + "（运行）", String((e && e.stack) || e)); continue; }
    const negOk = c.ok(neg);
    report(!negOk, "负向变体 " + kind + "（坏构建必须红：" + why + "）", JSON.stringify(neg));
  }
}
console.log("\nprobe-frame-r5: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED") + "  files=" + selected.length);
process.exit(fails === 0 ? 0 : 1);
