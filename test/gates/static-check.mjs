/**
 * 候选门禁：安全边界源码 pin + 契约常量断言 + harness 行为断言。
 * 不钉注释/缩进/函数调用精确计数；行为覆盖由本文件与 accept 行为探针共同承担。
 *   node test/gates/static-check.mjs [candidate]
 */
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
const P = process.argv[2] || process.env.CANDIDATE || new URL("../../lib/client.js", import.meta.url).pathname;   // 缺参默认测 live（不许静默验证冻结夹具）
const src = readFileSync(P, "utf8");
const ok = [];

/** 去注释但保留字符串；源码安全扫描不再依赖行首注释格式。 */
function stripComments(text) {
  let out = "", i = 0, quote = "";
  while (i < text.length) {
    const ch = text[i], next = text[i + 1];
    if (!quote) {
      if (ch === '"' || ch === "'" || ch === "`") { quote = ch; out += ch; i++; continue; }
      if (ch === "/" && next === "/") { i += 2; while (i < text.length && text[i] !== "\n") i++; continue; }
      if (ch === "/" && next === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i += 2; continue; }
      out += ch; i++; continue;
    }
    out += ch;
    if (ch === "\\") { if (i + 1 < text.length) { out += text[i + 1]; i += 2; } else i++; continue; }
    if (ch === quote) quote = "";
    i++;
  }
  return out;
}
function skipString(text, i, quote) {
  i += 1;
  while (i < text.length) {
    if (text[i] === "\\") { i += 2; continue; }
    if (text[i] === quote) return i;
    i += 1;
  }
  return i;
}
/** 从正则命中处起，按花括号匹配取一段函数/箭头函数体（跳过字符串）。 */
function braceSpan(text, re) {
  const m = re.exec(text);
  if (!m) return null;
  const brace = text.indexOf("{", m.index);
  if (brace < 0) return null;
  let depth = 0;
  for (let i = brace; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === "`") { i = skipString(text, i, ch); continue; }
    if (ch === "{") depth += 1;
    else if (ch === "}") { depth -= 1; if (depth === 0) return { start: m.index, end: i + 1, body: text.slice(brace, i + 1) }; }
  }
  return null;
}
const code = stripComments(src);
const has = (re) => re.test(code);
const all = (re) => [...code.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"))];

/* ① 安全边界/遗留/诊断负向 pin：出现即 FAIL（不依赖注释文本） */
const FORBIDDEN = [
  "leaveBottom", "USER_SCROLL_MS", "SNAP_UNDO_MAX", "guardSnap", "guardObserve", "guardRO", "guardFlow", "guardComposer",
  "aimPrev", "rampV", "RAMP_MAX", "RAMP_TAU", "vPrev", "accOn", "GAP_FLOOR", "FLOOR_K", "FLOOR_MAX", "ACC_LAG_MAX",
  "ACC_REARM", "REPAY_MIN", "REPAY_MAX", "snapAbsorbed", "returnGlide", "glideTo", "glideEnd", "glideActive",
  "glideBlocked", "lastGlide", "stealCount", "undoCount", "guardCount", "stealMax", "stealTail", "bothWriters",
  "scrollIntentAt", "userToBottomAt", "officialFollows", "onToBottomIntent", "writeAt", "dshsfFollow", "dshsfIntentAt", "dshsfMine",
  "noteExternalIntent", "onTurnJumpClick", "settleForeign",
  "smoothMin", "minStep", "followMaxStep", "capValue",
  "syncOfficialRowHidden", "startOfficialRowHide", "stopOfficialRowHide", "ownRowEl", "findOfficialRow",
  "findOfficialCollapseRow", "findOfficialSettingRow", "OWN_ROW_ATTR", "HIDE_OFFICIAL_ATTR", "hideObserver",
  "hideObserverHost", "syncHideHost",
];
for (const name of FORBIDDEN) assert.ok(!new RegExp("\\b" + name + "\\b").test(code), "残留旧机制 " + name);
const T6_DELETED = ["isTranscriptMenu","findTranscriptMenu","buildFoldItem","injectFoldItem","closeOfficialMenu","markOfficialChecks","syncFoldItemState","installMenuClickProxy","FOLD_ITEM_ATTR","menuObserver","injectFails","fallbackRowOn","maybeFallbackRow","labelOverride","syncTriggerLabel","watchTriggerLabel","unwatchTriggerLabel","labelWatch","syncNativeRow"];
for (const name of T6_DELETED) assert.ok(!new RegExp("\\b" + name + "\\b").test(code), "官方行伪装线残留：" + name);
for (const attr of ["data-dshsf-official-check","data-dshsf-fold-check","data-dshsf-fold-active","data-dshsf-menu-proxy","data-dshsf-native-row","data-dshsf-fold-item","data-dshsf-own-row","data-dshsf-hide-official"]) assert.ok(!code.includes(attr), "官方行/菜单痕迹残留：" + attr);
/* 原 grep-zero：旧菜单伪装线关键字（字面量按原文含注释扫描；标识符见上 FORBIDDEN/T6_DELETED） */
for (const lit of ["[role=\"menu\"][data-dshsf-fold-active] [data-dshsf-official-check]", "[role=\"menu\"]:not([data-dshsf-fold-active]) [data-dshsf-fold-check]"]) {
  assert.ok(!src.includes(lit), "旧菜单伪装选择器残留：" + lit);
}
assert.ok(!has(/\binjectMenu\b/), "injectMenu 设置项必须删干净");
assert.ok(!has(/\bpendingSessionReset\b/), "pendingSessionReset 标志必须删掉（改用无条件语义判定）");
assert.ok(!has(/\bioErrors\b/), "ioErrors 诊断计数必须删除（C8）");
assert.ok(!has(/\bannounce\s*\(|function\s+announce\b/), "announce() 必须删除（C8）");
assert.ok(!has(/new\s+Event\s*\(\s*["']scroll["']\s*\)/), "不得再派发合成 scroll");
assert.ok(!has(/console\.(?:log|info|warn)\s*\(/), "常规日志（log/info/warn）必须全剥离");
assert.equal(all(/console\.error\s*\(/).length, 1, "只允许失败路径 console.error 一处（client half failed）");
assert.ok(code.includes("[streamfold] client half failed: "), "失败路径 console.error 文案必须保留（异常可见性不能丢）");
const PROBE_GLOBALS = ["__sfDiag", "__dshsfProbe", "__streamfoldDiag", "__dshStreamfoldDiag", "diagFn", "hotRows"];
for (const g of PROBE_GLOBALS) assert.ok(!code.includes(g), "诊断符号残留（C8 必须删）：" + g);
assert.ok(!has(/TRACE_MAX|traceFrame|tickSamples|writeCount|announceCount|writeTally|\bwsrc\b|writesBy|readCount|layoutReads|tickPhase|phaseMs|phaseAcc|phPlanMs|phMainMs|phWinMs|pinRects|mainPlan|mainSlide|mainGate/), "诊断/相位/写读计数必须全删（C8）");
assert.ok(!has(/\bconst\s+cost\s*=\s*\{\s*strikes\s*:\s*0\s*\}/), "火花 cost.strikes 契约必须留在测试侧，产品不带测试探针");
assert.ok(!has(/function\s+stats\s*\(/), "stats() 探针必须移出产品");
assert.ok(!has(/\bfx\s*:/), "控制面不得暴露 fx（火花测试契约）");
assert.ok(!has(/__dshStreamfold\.dump|function\s+dump\s*\(/), "主包 client 不得带 dump");
ok.push("安全边界负向 pin：旧机制/伪装线/诊断探针/合成 scroll/日志 = 0");

/* ② 唯一写点 + 禁原生写/原生 smooth（安全边界） */
const wt = braceSpan(code, /function\s+writeTop\s*\(/);
assert.ok(wt !== null, "writeTop 必须存在（唯一写点入口）");
const writes = all(/\.scrollTop\s*=(?!=)/);
assert.ok(writes.length >= 1, "至少要有 writeTop 内一处 scrollTop 写");
assert.ok(writes.every((m) => m.index >= wt.start && m.index < wt.end), "除 writeTop 外不许直接写 scrollTop");
assert.ok(!has(/\.scrollTop\s*\+=/), "不许用 scrollTop += 旁路写");
assert.ok(!has(/\.scrollTo\s*\(/), "不许调用原生 scrollTo（接管包装用 Reflect.apply）");
assert.ok(!has(/behavior\s*:\s*["']smooth["']/), "不许再用原生 smooth（behavior:\"smooth\"）");
for (const name of ["absorbTop", "afterForeignWrite"]) {
  const span = braceSpan(code, new RegExp("(?:const|let)\\s+" + name + "\\s*=\\s*\\("));
  assert.ok(span !== null, name + " 必须存在（吸收/接管异常边界）");
  assert.ok(/\bcatch\b/.test(span.body), name + " 的异常必须被吞掉（不得抛出打断帧）");
}
ok.push("写点唯一：scrollTop 赋值只在 writeTop 内；无旁路/原生 scrollTo/smooth；吸收/接管异常吞掉");

/* ③ 交权/收尾入口契约（原因集合 + 搜索交权顺序，均去注释/空白不敏感） */
const releaseReasons = [...new Set(all(/\brelease\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/).map((m) => m[1]))].sort();
assert.deepEqual(releaseReasons, ["read", "reader", "reset"], "release 原因只能通过 reader/reset/read 三个出口");
const settleReasons = [...new Set(all(/\bclearSettle\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/).map((m) => m[1]))].sort();
assert.deepEqual(settleReasons, ["dispose", "done", "lost", "manual", "nav", "official", "reader", "session", "timeout"], "clearSettle 原因集合必须是既有九个清理点");
const onFind = braceSpan(code, /const\s+onFindKey\s*=\s*\(/);
assert.ok(onFind !== null, "onFindKey 必须存在");
const findRel = onFind.body.search(/\brelease\s*\(\s*["']reader["']\s*\)/);
const findPrep = onFind.body.search(/\bsearchPrep\s*\(\s*\)/);
assert.ok(findRel >= 0 && findPrep > findRel, "Ctrl+F 必须先交权给读者、再 searchPrep（一按即撒手）");
const onBefore = braceSpan(code, /const\s+onBeforeMatch\s*=\s*\(/);
assert.ok(onBefore !== null, "onBeforeMatch 必须存在");
const beforeHold = onBefore.body.search(/\bhold\s*\(/);
const beforeScan = onBefore.body.search(/\bscan\s*\(/);
assert.ok(beforeHold >= 0 && beforeScan > beforeHold, "beforematch 必须先 hold 再 scan（命中展开时先钉住位置）");
const manualSet = braceSpan(code, /function\s+setManual\s*\(/);
assert.ok(manualSet !== null, "setManual 必须存在");
for (const m of all(/manualState\.set\s*\(/)) assert.ok(m.index >= manualSet.start && m.index < manualSet.end, "manualState.set 只能出现在 setManual 内（唯一写入口）");
ok.push("交权/收尾契约：release 原因={reader,reset,read}；clearSettle 原因=9 个；Ctrl+F 先交权后 searchPrep；manualState 单写入口");

/* ④ 控制面/页面 slot/host 安全边界 */
const surface = braceSpan(code, /window\.__dshStreamfold\s*=\s*\{/);
assert.ok(surface !== null, "window.__dshStreamfold 控制面必须存在");
for (const prop of ["scan", "set", "get", "chooseDisplay", "state", "dispose"]) assert.ok(new RegExp("\\b" + prop + "\\b").test(surface.body), "控制面缺：" + prop);
const pageSlots = braceSpan(code, /function\s+applyPageSlots\s*\(/);
assert.ok(pageSlots !== null, "applyPageSlots 必须存在");
assert.ok(/window\.__dshsfPageSlots/.test(pageSlots.body) && /Array\.isArray\s*\(\s*prev\s*\)/.test(pageSlots.body), "页面级 slot 必须挂 window 并先 dispose 旧注册");
  assert.ok(/ctx\.effect\s*\(\s*\(\)\s*=>\s*applyPageSlots\s*\(\s*ctx\s*\)/.test(code), "页面级 slot 清理必须走 ctx.effect（apply 处包装）");
const HOST_SRC = readFileSync(new URL("../../lib/index.js", import.meta.url), "utf8");
const hostCode = stripComments(HOST_SRC);
assert.ok(/export\s+const\s+inject\s*=\s*\[\s*\]/.test(hostCode) && !/\bwebServer\b/.test(hostCode), "主包 host 必须零能力");
assert.ok(!/node:fs/.test(hostCode) && !/\bwriteFile\s*\(/.test(hostCode), "主包 host 不得带文件能力");
ok.push("安全边界：控制面保留 / 页面 slot 幂等走 ctx.effect / host 零能力无文件");

/* ⑤ 契约常量 + 行为断言（load 模块后读运行时契约，不抄源码文本） */
const STATIC_HOOK = HOOK + [
  "",
  "window.__sf.static = {",
  '  css: () => CSS + UI_CSS,',
  "  contract: () => ({ TAIL_TAU_MS, WIN_TAU_MS, ANIM_MAX_PX, SETTLE_PAD, SETTLE_MAX_MS, Q_TOOL_SEL, Q_ANSWER_SEL }),",
  "};",
].join("\n");
const env = load(P, STATIC_HOOK);
const T = env.win.__sf;
const DEFAULTS = T.consts().DEFAULTS;
const EXPECTED_DEFAULTS = [
  "mode", "foldHistory", "keepInterleavedText", "keepUserQuestions", "windowHeight", "followMaxSpeed", "followMaxAccel",
  "returnToTail", "showJumpButton", "animations", "enterDuration", "autoExpandReasoning", "autoExpandTools", "settleToPrompt", "pinPrompt",
  "smoothGrow", "supersedeDelay", "sparks", "sparkColor", "sparkDensity", "forgeSparks", "forgeSpeed", "forgeLife",
].sort();
assert.deepEqual(Object.keys(DEFAULTS).sort(), EXPECTED_DEFAULTS, "DEFAULTS 必须保持 23 项设置契约");
assert.ok(Number.isFinite(DEFAULTS.followMaxSpeed) && DEFAULTS.followMaxSpeed > 0, "followMaxSpeed 默认值必须是正数");
assert.ok(Number.isFinite(DEFAULTS.followMaxAccel) && DEFAULTS.followMaxAccel > 0, "followMaxAccel 默认值必须是正数");
assert.equal(DEFAULTS.enterDuration, 0.5, "enterDuration 默认值必须是 0.5 秒");
const c = T.static.contract();
assert.equal(c.TAIL_TAU_MS, 150, "主容器低通时间常数契约 = 150ms");
assert.equal(c.WIN_TAU_MS, 150, "小窗低通时间常数契约 = 150ms（与主容器同值）");
assert.equal(c.ANIM_MAX_PX, 1200, "高度动画上限契约 = 1200px");
assert.ok(c.SETTLE_MAX_MS > 0 && c.SETTLE_PAD >= 0, "settle 预算/内边距契约必须有效");
assert.equal(c.Q_TOOL_SEL, '[data-tool="ask_user_question"], [data-tool="request_user_input"]', "提问工具卡选择器必须两个工具都含");
assert.ok(typeof c.Q_ANSWER_SEL === "string" && c.Q_ANSWER_SEL.includes("data-answer"), "提问卡回答选择器契约必须存在");
const css = T.static.css();
for (const [rule, label] of [
  ["[data-chat-flow]{overflow-anchor:none}", "us 态基础规则必须仍是 overflow-anchor:none"],
  ["[data-dshsf-anchor] [data-chat-flow]{overflow-anchor:auto}", "读者态原生锚定 CSS 覆盖规则必须存在"],
  ["[data-dshsf-anchor] :has(> [data-chat-flow]){overflow-anchor:auto!important}", "读者态中间层 .scroll 锚定覆盖规则必须存在（官方 followingTail 给它 none）"],
  [".dshsf-switch[aria-checked='true']:after{transform:translateX(16px)}", "滑动开关滑块右移（动效）规则必须存在"],
  ["@keyframes dshsf-enter-in{from{opacity:0;transform:translateX(14px)}to{opacity:1;transform:none}}", "入场 keyframes 必须存在"],
  ["[data-dshsf-enter]{overflow:hidden;max-height:var(--dshsf-emh,0px);opacity:0;transform:translateX(14px);margin-top:0!important;transition:none!important}", "入场 pending 隐藏/占位规则必须存在"],
  ["[data-dshsf-enter][data-dshsf-enter-vis]{animation:dshsf-enter-in var(--dshsf-ed,500ms) var(--ds-ease-out,cubic-bezier(.2,.8,.2,1)) both}", "入场视觉规则必须存在（按行内时长，500ms 回退）"],
  ["@keyframes dshsf-body-in{from{max-height:0;opacity:0}to{max-height:var(--dshsf-h0,2000px);opacity:1}}", "思考小窗一次性展开必须复用工具 reveal 的 body-in keyframes"],
  ["html[data-dshsf-anim] [data-dshsf-window]:not([data-dshsf-closing]){animation:dshsf-body-in .26s var(--ds-ease-out,cubic-bezier(.2,.8,.2,1)) backwards}", "小窗 0.26s 展开规则必须引用工具 reveal 的 keyframes/时长/曲线，closing 时取消"],
  ["html[data-dshsf-anim] [data-dshsf-reveal]{animation:dshsf-body-in .26s var(--ds-ease-out,cubic-bezier(.2,.8,.2,1)) backwards;overflow:hidden}", "工具/上下文正文 reveal 规则必须原样保留（R3）"],
  ["@media (prefers-reduced-motion: reduce)", "归约动效必须覆盖开关"],
]) assert.ok(css.includes(rule), label);
assert.ok(!css.includes("dshsf-window-in"), "小窗旧 window-in keyframes/规则必须整体删除（一次性展开改由工具 reveal 的 body-in 驱动）");
assert.ok(css.includes("[data-dshsf-window]:not([data-dshsf-closing]){animation:dshsf-body-in"), "小窗高度必须由 CSS body-in 动画驱动（不再走 JS opening 预算）");
for (const gone of ["dshsf-select", "dshsf-menu", "hide-official", "own-row"]) assert.ok(!css.includes(gone), "设置页旧控件/隐藏规则必须删除：" + gone);
ok.push("契约常量：DEFAULTS 23 键 / TAU 150 / ANIM_MAX_PX 1200 / 提问双工具选择器 / 开关动效 CSS / 无隐藏规则");

/* ⑥ 行为：初始态 → 增高中平滑跟尾 → 读者输入交权与零写 → rearm/navigate/hold 复位 */
const g0 = T.get();
assert.equal(g0.writer, "us", "空闲写权必须显式 = us");
assert.equal(g0.goalKind, "tail", "空闲目标必须显式 = tail");
assert.equal(g0.navActive, false, "空闲导航标志必须为 false");
const scroller = makeScene(env, { scrollHeight: 3000, clientHeight: 600 }).scroller;
scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
T.mainFollowTick(16.7);
env.pump(20);
assert.ok(Math.abs(scroller.scrollTop - 2400) <= 0.5, "初始贴底后应位于 floor=2400");
scroller.scrollHeight += 400;
T.ensureTickLoop();
env.pump(1);
const firstTop = scroller.scrollTop;
const floor = scroller.scrollHeight - scroller.clientHeight;
assert.ok(firstTop > 2400 && firstTop < floor, "内容长高后必须平滑追赶（不能瞬跳）：top=" + firstTop);
env.pump(60);
assert.ok(Math.abs(scroller.scrollTop - floor) <= 1, "平滑跟随后必须收敛到新末端：top=" + scroller.scrollTop + " floor=" + floor);
assert.ok(T.get().moveCount > 0, "跟随必须经过真实写入");
T.noteScrollIntent({ type: "wheel", target: scroller });
let g = T.get();
assert.equal(g.writer, "reader", "真实滚动输入必须交权给读者");
assert.equal(g.goalKind, "none", "读者接管后目标必须为 none");
assert.equal(g.releaseReason, "reader", "交权原因必须为 reader");
assert.equal(g.tailWant, -1, "release 交权必须作废低通目标");
assert.ok(scroller.hasAttribute("data-dshsf-anchor"), "读者态必须开启原生锚定属性");
const keepTop = scroller.scrollTop;
const writes0 = env.gate.scrollWrites;
scroller.scrollHeight += 200;
T.ensureTickLoop();
env.pump(10);
assert.equal(env.gate.scrollWrites, writes0, "读者态必须零程序化写");
assert.ok(Math.abs(scroller.scrollTop - keepTop) <= 0.5, "读者位置不得被拉回底部");
scroller.scrollTop = 100;
T.rearm();
g = T.get();
assert.equal(g.writer, "us", "rearm 必须取回写权");
assert.equal(g.goalKind, "tail", "rearm 必须回到尾目标");
assert.equal(g.followWrote, 100, "rearm 必须把 followWrote 基准复位到当前位置");
assert.equal(g.tailWant, -1, "rearm 必须作废低通目标");
assert.ok(!scroller.hasAttribute("data-dshsf-anchor"), "rearm 后必须摘掉读者态原生锚定");
T.mainFollowTick(16.7); env.pump(10);
assert.ok(T.get().tailWant >= 0, "贴底跟随时低通目标应已建立");
T.hold();
g = T.get();
assert.equal(g.goalKind, "none", "hold 进入我方定位（goal=none）");
assert.equal(g.tailWant, -1, "hold 必须作废低通目标");
assert.equal(g.followWrote, scroller.scrollTop, "hold 必须复位 followWrote");
T.rearm(); T.mainFollowTick(16.7); env.pump(10);
T.navigate({ kind: "position", px: 100 });
g = T.get();
assert.equal(g.goalKind, "position", "navigate(position) 必须换目标");
assert.equal(g.goalPos, 100, "navigate(position) 必须写入目标位置");
assert.equal(g.tailWant, -1, "navigate 必须作废低通目标");
assert.equal(g.followWrote, scroller.scrollTop, "navigate 必须复位 followWrote");
ok.push("行为：初始 us/tail；长高平滑跟随收敛；真实输入交权 reader+原生锚定+零写；rearm/hold/navigate 复位 followWrote/tailWant");

console.log("static-check: PASS  (" + P.split("/").pop() + ", " + src.split("\n").length + " 行)");
for (const o of ok) console.log("  - " + o);
