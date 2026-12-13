/**
 * probe-native-hold.mjs — 官方档（native）彻底放手门（审计 P2-1 / 任务单 R3）。
 *
 * 判据：切到官方档后，点击展开/收起、Ctrl+F、beforematch 搜索定位、锚定补偿都不再改滚动位置，
 *   也不把「停在某处读」的状态带过档位切换（回到 fold 仍跟尾）。
 * 负向对照（自含）：逐个删掉源码里的 mode 门 ⇒ 对应断言必须变红（红=门禁有效）。
 *
 * 用法：node test/gates/probe-native-hold.mjs <client.js>（缺参退 2）
 */
import { load, makeScene, hookFor, C } from "./harness/sfh-auto.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-native-hold.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });

// mode 门的源码锚点（负向对照按原样删除一行；结构变了就报「无法构造对照」而不是假绿）
const GATES = {
  act: '    if (state.mode !== "fold") return;   // 官方档完全放手：点击不改写权/位置（R3）\n',
  find: '    if (state.mode !== "fold") return;   // 官方档：Ctrl+F 交给浏览器（R3）\n',
  before: '    if (state.mode !== "fold") return;   // 官方档：搜索定位不改写权（R3）\n',
  sync: '  if (state.mode !== "fold") return false;   // 官方档：锚定补偿零写（R3）\n',
  stop: '  anchorStop();                                      // 跨档复位锚定：不把「停在某处读」的位置带过档位（R3）\n',
};
const AFTER_FIND = "    searchPrep();\n  };";
const EXPOSE = "\n  window.__sf.activate = onUserActivate; window.__sf.findKey = onFindKey; window.__sf.beforeMatch = onBeforeMatch;";
function instrument(src) {
  const i = src.indexOf(AFTER_FIND);
  if (i < 0) throw new Error("无法注入测试入口（onFindKey 结构变了，判据需复查）");
  return src.slice(0, i + AFTER_FIND.length) + EXPOSE + src.slice(i + AFTER_FIND.length);
}
const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
const BASE = instrument(readFileSync(SRC, "utf8"));
function build(tag, gateKey) {
  let src = BASE;
  if (gateKey) {
    const out = src.replace(GATES[gateKey], "");
    if (out === src) throw new Error("负向对照构造失败：" + gateKey + "（mode 门结构变了，判据需复查）");
    src = out;
  }
  const p = TMP + "/e2-native-hold-" + sha8 + "-" + tag + ".js";
  writeFileSync(p, src);
  return p;
}
// 追加门禁侧观测面（模块作用域；产品代码零埋点，只在本套件加载的临时副本里注入）
const HOOK = hookFor("") + "\n" + [
  "window.__sf.get = () => ({ writer, goalKind });",
  "window.__sf.rearm = rearm;",
  "window.__sf.anchorDuring = anchorDuring;",
  "window.__sf.anchorSync = anchorSync;",
  "window.__sf.gateOfficialMode = gateOfficialMode;",
  "window.__sf.manualOf = (t) => manualState.get(t);",
].join("\n");
const CTX = { effect: (fn) => { const d = fn(); return d; }, inject: () => {}, slots: { inject: (n, f) => f(), register: () => () => {} } };

function setup(srcPath) {
  const env = load(srcPath, HOOK, {});
  const S = makeScene(env, { scrollHeight: 5000, clientHeight: 600 });
  const T = env.win.__sf;
  return { env, S, T };
}
function boot(srcPath) {
  const { env, S, T } = setup(srcPath);
  env.exports.apply(CTX);
  env.pump(20);
  return { env, S, T };
}
function snap(g) { return { writer: g.writer, goal: g.goalKind }; }

/** fold 贴底 → 切 native → 真入口点一次 disclosure → 回 fold 内容 +2000 跑 200 帧。 */
function runClick(srcPath) {
  const { env, S, T } = setup(srcPath);
  const row = env.make("div");
  row.setAttribute("data-chat-flow-kind", "assistant-step");
  row.setAttribute("data-chat-turn", "1");
  const toggle = env.make("button");
  toggle.setAttribute("role", "button");
  toggle.setAttribute("aria-expanded", "false");
  row.appendChild(toggle); S.flow.appendChild(row);
  env.exports.apply(CTX); env.pump(20);
  const floor = () => S.scroller.scrollHeight - S.scroller.clientHeight;
  env.protoSet(S.scroller, floor());
  T.rearm(); T.ensureTickLoop(); env.pump(16);
  const before = T.get();
  T.setState({ mode: "native" });
  T.activate({ type: "click", target: toggle, preventDefault() {}, stopPropagation() {} });
  env.pump(3);
  const inNative = T.get();
  T.setState({ mode: "fold" });
  S.scroller.scrollHeight += 2000;
  T.ensureTickLoop(); env.pump(200);
  const g = T.get();
  return { before: snap(before), inNative: snap(inNative), after: { ...snap(g), gap: floor() - S.scroller.scrollTop, top: S.scroller.scrollTop, floor: floor() } };
}

/** native 下按 Ctrl+F：不得 release/reader。 */
function runFind(srcPath) {
  const { env, S, T } = setup(srcPath);   // eslint-disable-line no-unused-vars
  env.exports.apply(CTX); env.pump(20);
  T.rearm(); T.ensureTickLoop(); env.pump(16);
  T.setState({ mode: "native" });
  T.findKey({ type: "keydown", ctrlKey: true, metaKey: false, key: "f", preventDefault() {}, stopPropagation() {} });
  env.pump(3);
  return snap(T.get());
}

/** native 下锚定补偿：anchorSync 必须零写。 */
function runAnchorSync(srcPath) {
  const { env, S, T } = setup(srcPath);
  env.exports.apply(CTX); env.pump(20);
  const row = env.make("div"); row.setAttribute("data-chat-flow-kind", "assistant-step"); row.setAttribute("data-chat-turn", "1");
  let top = 100;
  row.getBoundingClientRect = () => ({ top, bottom: top + 40, left: 0, right: 800, width: 800, height: 40, x: 0, y: top });
  S.flow.appendChild(row);
  env.protoSet(S.scroller, 1000);
  T.setState({ mode: "fold" });
  T.anchorDuring(row, 100, 500);
  const w0 = C.scrollTopWrites;
  top = 150;                                   // 布局位移 50px
  T.setState({ mode: "native" });
  const ret = T.anchorSync();
  return { ret, writes: C.scrollTopWrites - w0, top: S.scroller.scrollTop };
}

/** 切官方档 = gateOfficialMode 必须 anchorStop（旧锚定不得在回 fold 后补写）。 */
function runGateStop(srcPath) {
  const { env, S, T } = setup(srcPath);
  env.exports.apply(CTX); env.pump(20);
  const row = env.make("div"); row.setAttribute("data-chat-flow-kind", "assistant-step"); row.setAttribute("data-chat-turn", "1");
  let top = 100;
  row.getBoundingClientRect = () => ({ top, bottom: top + 40, left: 0, right: 800, width: 800, height: 40, x: 0, y: top });
  S.flow.appendChild(row);
  env.protoSet(S.scroller, 1000);
  T.setState({ mode: "fold" });
  T.anchorDuring(row, 100, 500);
  T.setState({ mode: "native" });
  T.gateOfficialMode();
  top = 150;
  T.setState({ mode: "fold" });
  const w0 = C.scrollTopWrites;
  const ret = T.anchorSync();
  return { ret, writes: C.scrollTopWrites - w0, top: S.scroller.scrollTop };
}

/** native 下 beforematch：不得展开/记手动开（官方样式下插件不该插手）。 */
function runBeforeMatch(srcPath) {
  const { env, S, T } = setup(srcPath);
  const row = env.make("div"); row.setAttribute("data-chat-flow-kind", "assistant-step"); row.setAttribute("data-chat-turn", "1"); row.setAttribute("data-dshsf-folded", "");
  const target = env.make("div"); target.setAttribute("hidden", "until-found"); row.appendChild(target); S.flow.appendChild(row);
  env.exports.apply(CTX); env.pump(20);
  T.setState({ mode: "native" });
  T.beforeMatch({ type: "beforematch", target });
  env.pump(2);
  return { manual: T.manualOf("1") };
}

console.log("probe-native-hold target=" + SRC + " sha8=" + sha8);
let fails = 0;
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }

const pos = build("pos", null);
let r = runClick(pos); console.log("    POS click before=" + JSON.stringify(r.before) + " inNative=" + JSON.stringify(r.inNative) + " after=" + JSON.stringify(r.after));
check("POS 点击：官方档点击不动写权；回 fold 内容 +2000 仍 us/tail、gap≈0", () => {
  ok(r.before.writer === "us" && r.before.goal === "tail", "前置：贴底应 us/tail");
  ok(r.inNative.writer === "us" && r.inNative.goal === "tail", "官方档点击不得改 writer/goal");
  ok(r.after.writer === "us" && r.after.goal === "tail", "回 fold 未恢复跟尾");
  ok(r.after.gap <= 2, "跟尾 gap 应≈0，实得 " + r.after.gap);
  ok(Math.abs(r.after.top - r.after.floor) <= 0.5, "top 应贴底");
});
const nClick = build("neg-act", "act");
r = runClick(nClick); console.log("    NEG act after=" + JSON.stringify(r.after));
check("NEG 点击：删掉 onUserActivate mode 门 ⇒ 复现 us/none + gap≈2000（红）", () => {
  ok(r.after.writer === "us" && r.after.goal === "none", "坏变体应把 goal=none 带过档位，实得 " + JSON.stringify(r.after));
  ok(r.after.gap > 1000, "坏变体 gap 应≈2000，实得 " + r.after.gap);
});

let f = runFind(pos); console.log("    POS find=" + JSON.stringify(f));
check("POS Ctrl+F：官方档不 release 给读者（writer 仍 us）", () => ok(f.writer === "us" && f.goal === "tail", "官方档 Ctrl+F 不应交权，实得 " + JSON.stringify(f)));
f = runFind(build("neg-find", "find")); console.log("    NEG find=" + JSON.stringify(f));
check("NEG Ctrl+F：删掉 onFindKey mode 门 ⇒ writer=reader（红）", () => ok(f.writer === "reader", "坏变体应 release 给读者，实得 " + JSON.stringify(f)));

let a = runAnchorSync(pos); console.log("    POS anchorSync=" + JSON.stringify(a));
check("POS anchorSync：官方档布局位移不补写（0 写，top 不动）", () => { ok(a.ret === false, "应返回 false"); ok(a.writes === 0, "不得有 scrollTop 写，实得 " + a.writes); ok(a.top === 1000, "top 应不动"); });
a = runAnchorSync(build("neg-sync", "sync")); console.log("    NEG anchorSync=" + JSON.stringify(a));
check("NEG anchorSync：删掉 anchorSync mode 门 ⇒ 补写 50px（红）", () => { ok(a.ret === true, "坏变体应写入"); ok(a.writes >= 1, "应有 scrollTop 写"); ok(a.top > 1000, "top 应被补写，实得 " + a.top); });

let gs = runGateStop(pos); console.log("    POS gateStop=" + JSON.stringify(gs));
check("POS gateOfficialMode：切官方档当场 anchorStop，回 fold 不补写", () => { ok(gs.ret === false, "应返回 false"); ok(gs.writes === 0, "不得有 scrollTop 写"); ok(gs.top === 1000, "top 应不动"); });
gs = runGateStop(build("neg-stop", "stop")); console.log("    NEG gateStop=" + JSON.stringify(gs));
check("NEG gateOfficialMode：删掉 anchorStop ⇒ 旧锚定回 fold 补写（红）", () => { ok(gs.ret === true, "坏变体应写入"); ok(gs.writes >= 1, "应有 scrollTop 写"); ok(gs.top > 1000, "top 应被补写，实得 " + gs.top); });

let bm = runBeforeMatch(pos); console.log("    POS beforematch=" + JSON.stringify(bm));
check("POS beforematch：官方档不展开/不记手动开", () => ok(bm.manual !== "open", "官方档不得 setManual(open)，实得 " + JSON.stringify(bm)));
bm = runBeforeMatch(build("neg-before", "before")); console.log("    NEG beforematch=" + JSON.stringify(bm));
check("NEG beforematch：删掉 onBeforeMatch mode 门 ⇒ setManual(open)（红）", () => ok(bm.manual === "open", "坏变体应记手动开，实得 " + JSON.stringify(bm)));

if (fails) { console.log("probe-native-hold: FAIL " + fails + " 项"); process.exit(1); }
console.log("probe-native-hold: ALL PASS");
