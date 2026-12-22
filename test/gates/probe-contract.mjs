/**
 * probe-contract.mjs — 66660e21 新契约门（全接管官方吸附 + 回尾改边沿 + 设置项）。
 *
 * 判据：
 *  ① reader 态官方贴底写被吞（不落地）：blocked+1、passed 不增、窗口内落地 scrollTop 写 0（夹具自数）、视图停在读者位置；
 *     例外 releaseReason==="reset" 那一次放行（落地 + passed+1）。
 *  ② goal=none 官方贴底写被吞（不再采纳回尾：goal 仍 none、视图不动、blocked+1）。
 *  ③ 回尾 = 新 user 消息边沿（data-chat-flow-key 变化）⇒ navigate(tail)；returnToTail=false 不动；
 *     只长高无新消息不动；会话边界复位 lastUserKey 不误触发；reader 下发消息也回尾。
 *  ④ 官方档仍完全放手：standard 下贴底写原样落地、blocked 不增。
 *  ⑤ autoFollow 已删（grep 0）、新增 returnToTail、非 mode 用户设置项现 22（新增 enterDuration）。
 * 负向对照：五条自含运行时回退 + 旧版 live-r26-backup.js（612183c3）。
 *
 * 2026-10-29（C8 迁移）：blocked/passed 内部计数已随诊断面删除，①/②/④ 全部改为门禁侧自测——
 *   夹具自数原型 scrollTop setter 的落地写次数（__landedWrites）+ 官方写尝试次数（env.officialWrite）：
 *     被吞 ⇒ 尝试 1 次、落地写 0、视图不动；放行 ⇒ 落地写 ≥1（reset 例外还要真的到 floor）。
 *   等价性：writeTop/放行都只经 el.scrollTop= 或 desc.set 落地，被吸收的写压根不经过 setter ⇒
 *   "落地写 0" 就是旧 "blocked+1 / passed 不增" 的行为等价物（且不会因为内部改名而假绿）。
 *
 * 用法：node test/gates/probe-contract.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-contract.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
/** 自装落地写计数：包一层原型 scrollTop setter（客户端 takeOverSnap 之后会捕获这一层作为 desc）。 */
const PRE = [
  "let __landedWrites = 0;",
  "{ const __d0 = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');",
  "  Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true,",
  "    get() { return __d0.get.call(this); },",
  "    set(v) { __landedWrites += 1; __d0.set.call(this, v); } }); }",
].join("\n");
const EXTRA = [
  "  scan,",
  "  syncSession,",
  "  setReleaseReason: (v) => { releaseReason = v; },",
  "  writes: () => __landedWrites,",
  "  lastUserKeyNow: () => (typeof lastUserKey !== 'undefined' ? lastUserKey : undefined),",
  "  defaults: () => ({ ...DEFAULTS }),",
  "};",
].join("\n");
const HOOK2 = PRE + "\n" + HOOK.replace(/\};$/, EXTRA);
const floorOf = (s) => s.scrollHeight - s.clientHeight;
const safeScan = (T) => { try { T.scan(); return null; } catch (e) { return String((e && e.message) || e); } };
function midStop(env) {
  const { scroller, flow, row } = makeScene(env);
  const T = env.win.__sf;
  scroller.scrollTop = 0;
  T.mainFollowTick(16.667);
  T.noteScrollIntent({ type: "wheel", target: scroller });
  env.protoSet(scroller, 4400);
  env.pump(1); env.pump(30);
  T.navigate({ kind: "position", px: 1000 });
  let n = 0; while (T.get().navActive && n < 2000) { env.pump(1); n += 1; }
  return { scroller, flow, row, T };
}
function addUser(env, flow, turn, key) {
  const r = env.make("div");
  r.setAttribute("data-chat-flow-kind", "user");
  r.setAttribute("data-chat-turn", String(turn));
  if (key) r.setAttribute("data-chat-flow-key", key);
  flow.appendChild(r);
  return r;
}
function settleToFloor(env, scroller, T) {
  let f = 0;
  while (Math.abs(scroller.scrollTop - floorOf(scroller)) > 1 && f < 900) { T.ensureTickLoop(); env.pump(1); f += 1; }
  return Math.round(scroller.scrollTop);
}
function sReader(srcPath) {
  const env = load(srcPath, HOOK2); const { scroller, T } = midStop(env);
  T.noteScrollIntent({ type: "wheel", target: scroller });
  const w0 = T.writes(), st0 = scroller.scrollTop;
  env.officialWrite(scroller, floorOf(scroller)); env.pump(5);          // 门禁侧记"官方写尝试"
  // 原 blocked/passed 内部计数 → 门禁侧落地写计数：吞掉 ⇒ 落地写 0；放行 ⇒ 落地写 ≥1。
  const swallow = { landed: T.writes() - w0, writer: T.get().writer, moved: Math.abs(scroller.scrollTop - st0) > 0.5 };
  T.setReleaseReason("reset");
  const w1 = T.writes();
  env.officialWrite(scroller, floorOf(scroller)); env.pump(5);
  const reset = { landed: T.writes() - w1, atFloor: Math.abs(scroller.scrollTop - floorOf(scroller)) <= 0.5 };
  return { swallow, reset };
}
function sGoalNone(srcPath) {
  const env = load(srcPath, HOOK2); const { scroller, T } = midStop(env);
  const w0 = T.writes();
  env.officialWrite(scroller, floorOf(scroller)); env.pump(30);
  return { goal: T.get().goalKind, top: Math.round(scroller.scrollTop), landed: T.writes() - w0 };
}
function sReturnEdge(srcPath) {
  const env = load(srcPath, HOOK2); const { scroller, flow, T } = midStop(env);
  T.setState({ returnToTail: true });
  safeScan(T);                                            // 建立 lastUserKey
  addUser(env, flow, 2, "k-new");
  const scanErr = safeScan(T);
  const goalAfter = T.get().goalKind;
  const finalTop = settleToFloor(env, scroller, T);
  return { goalAfter, finalTop, floor: floorOf(scroller), scanErr };
}
function sSwitchOff(srcPath) {
  const env = load(srcPath, HOOK2); const { scroller, flow, T } = midStop(env);
  T.setState({ returnToTail: true }); safeScan(T);
  T.setState({ returnToTail: false });
  addUser(env, flow, 3, "k-off");
  safeScan(T); env.pump(60);
  return { goal: T.get().goalKind, top: Math.round(scroller.scrollTop) };
}
function sGrowOnly(srcPath) {
  const env = load(srcPath, HOOK2); const { scroller, T } = midStop(env);
  safeScan(T);
  scroller.scrollHeight += 800;
  safeScan(T); env.pump(120);
  return { goal: T.get().goalKind, top: Math.round(scroller.scrollTop) };
}
function sSessionReset(srcPath) {
  const env = load(srcPath, HOOK2); const { scroller, flow, T } = midStop(env);
  safeScan(T);                                            // lastUserKey = "1:0"
  // 真实内核形状：会话根是 [data-conversation-scroll] 的**祖先**（BUGS.md:218）。
  // 必须真正包住 scroller/flow，否则「一律要求 contains 我方 flow」的严格实现会取不到会话根，
  // 夹具就把 B9 钉死在「仅在未附着时才严格」的半条修法上。
  const holder = env.make("div"); holder.setAttribute("data-conversation-session", "A"); env.body.appendChild(holder);
  holder.appendChild(scroller);                           // 把既有 scroller 收进会话根（appendChild 会重挂父节点）
  T.syncSession();                                        // 首次：只记 A
  holder.setAttribute("data-conversation-session", "B"); T.syncSession();   // 会话边界：lastUserKey 复位
  const keyAfterReset = T.lastUserKeyNow();
  addUser(env, flow, 4, "k-sess");
  safeScan(T); env.pump(60);
  return { keyAfterReset, goal: T.get().goalKind, top: Math.round(scroller.scrollTop) };
}
function sReaderSend(srcPath) {
  const env = load(srcPath, HOOK2); const { scroller, flow, T } = midStop(env);
  T.setState({ returnToTail: true }); safeScan(T);
  T.noteScrollIntent({ type: "wheel", target: scroller });   // reader
  addUser(env, flow, 5, "k-reader");
  safeScan(T);
  return { goalAfter: T.get().goalKind, writer: T.get().writer, finalTop: settleToFloor(env, scroller, T), floor: floorOf(scroller) };
}
function sNative(srcPath) {
  const env = load(srcPath, HOOK2); const { scroller, T } = midStop(env);
  T.setState({ mode: "standard" });
  const w0 = T.writes();
  env.officialWrite(scroller, floorOf(scroller)); env.pump(5);
  return { atFloor: Math.abs(scroller.scrollTop - floorOf(scroller)) <= 0.5, landed: T.writes() - w0 };
}
function sScrollTo(srcPath) {
  const us = (() => { const env = load(srcPath, HOOK2); const { scroller, T } = midStop(env); const w0 = T.writes(); scroller.scrollTo({ top: floorOf(scroller) }); env.pump(5); return { goal: T.get().goalKind, top: Math.round(scroller.scrollTop), landed: T.writes() - w0 }; })();
  const rd = (() => { const env = load(srcPath, HOOK2); const { scroller, T } = midStop(env); T.noteScrollIntent({ type: "wheel", target: scroller }); const keep = scroller.scrollTop, w0 = T.writes(); scroller.scrollTo({ top: floorOf(scroller) }); env.pump(5); return { top: Math.round(scroller.scrollTop), landed: T.writes() - w0, restored: Math.abs(scroller.scrollTop - keep) <= 0.5 }; })();
  const rs = (() => { const env = load(srcPath, HOOK2); const { scroller, T } = midStop(env); T.noteScrollIntent({ type: "wheel", target: scroller }); T.setReleaseReason("reset"); const w0 = T.writes(); scroller.scrollTo({ top: floorOf(scroller) }); env.pump(5); return { atFloor: Math.abs(scroller.scrollTop - floorOf(scroller)) <= 0.5, landed: T.writes() - w0 }; })();
  return { us, rd, rs };
}
const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-contract target=" + SRC + " sha8=" + sha8);
let fails = 0;
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } }

const rd = sReader(SRC); console.log("    ① " + JSON.stringify(rd));
check("① reader 态贴底写被吞（blocked+1/passed 不增/零写/不动）；reset 例外放行", () => {
  eq(rd.swallow.writer, "reader", "前置应为读者态");
  eq(rd.swallow.landed, 0, "reader 吞掉应零落地写（旧 blocked+1 / passed 不增）");
  eq(rd.swallow.moved, false, "视图应停在读者位置");
  ok(rd.reset.landed >= 1, "reset 例外应放行（落地写 ≥1，实得 " + rd.reset.landed + "）");
  eq(rd.reset.atFloor, true, "reset 例外应落地到 floor");
});
const gn = sGoalNone(SRC); console.log("    ② " + JSON.stringify(gn));
check("② goal=none 贴底写被吞（goal 仍 none、不动、零落地写）", () => {
  eq(gn.goal, "none", "不得采纳为回尾");
  eq(gn.top, 1000, "视图不应被拉动");
  eq(gn.landed, 0, "应被吸收（零落地写）");
});
const re = sReturnEdge(SRC); console.log("    ③edge " + JSON.stringify(re));
check("③-1 新 user 消息边沿 ⇒ navigate(tail) 并跟到 floor", () => {
  eq(re.scanErr, null, "scan 抛错：" + re.scanErr);
  eq(re.goalAfter, "tail", "新消息应触发回尾");
  ok(Math.abs(re.finalTop - re.floor) <= 1, "应跟到 floor");
});
const so = sSwitchOff(SRC); console.log("    ③off " + JSON.stringify(so));
check("③-2 returnToTail=false ⇒ 不动", () => { eq(so.goal, "none", "关掉开关不应回尾"); eq(so.top, 1000, "视图不动"); });
const go = sGrowOnly(SRC); console.log("    ③grow " + JSON.stringify(go));
check("③-3 只有内容长高、无新 user 行 ⇒ 不动", () => { eq(go.goal, "none", "内容长高不应回尾"); eq(go.top, 1000, "视图不动"); });
const sr = sSessionReset(SRC); console.log("    ③sess " + JSON.stringify(sr));
check("③-4 会话边界复位 lastUserKey ⇒ 不误触发", () => { eq(sr.keyAfterReset, null, "会话边界应复位 lastUserKey"); eq(sr.goal, "none", "换会话不得误判为新消息"); eq(sr.top, 1000, "视图不动"); });
const rs = sReaderSend(SRC); console.log("    ③reader " + JSON.stringify(rs));
check("③-5 reader 态下发消息 ⇒ 也回尾", () => { eq(rs.goalAfter, "tail", "reader 下发消息应回尾"); ok(Math.abs(rs.finalTop - rs.floor) <= 1, "应跟到 floor"); });
const nt = sNative(SRC); console.log("    ④ " + JSON.stringify(nt));
check("④ 官方档完全放手：贴底写原样落地（不被吸收）", () => { eq(nt.atFloor, true, "官方档贴底写应原样落地"); ok(nt.landed >= 1, "官方档不得吸收（应有落地写，实得 " + nt.landed + "）"); });
const src = readFileSync(SRC, "utf8");
const D = (() => { const env = load(SRC, HOOK2); return env.win.__sf.defaults(); })();
check("⑤ autoFollow 已删、returnToTail 新增、非 mode 设置项 22", () => {
  ok(D.autoFollow === undefined, "DEFAULTS 仍有 autoFollow");
  eq(typeof D.returnToTail, "boolean", "returnToTail 必须存在且为布尔（默认值本身取模块 DEFAULTS，门禁不钉具体取值）");
  eq(Object.keys(D).filter((k) => k !== "mode").length, 22, "非 mode 用户设置项数量");
  eq(src.indexOf("autoFollow"), -1, "源码里仍有 autoFollow");
});
check("静态：adopt 分支已删除（不得再有 why: \"adopt\"）", () => { eq(src.indexOf('why: "adopt"'), -1, "源码仍有 adopt 分支"); });
const st = sScrollTo(SRC); console.log("    ①②scrollTo " + JSON.stringify(st));
check("①②(scrollTo/scrollBy 落 floor 路径)：us+goal=none 恢复不采纳；reader 恢复读者位置；reset 放行", () => {
  eq(st.us.goal, "none", "scrollTo 落 floor 不得采纳为回尾");
  eq(st.us.top, 1000, "us 应恢复我方位置");
  eq(st.us.landed, 0, "us 应被吸收（零落地写）");
  eq(st.rd.restored, true, "reader 应恢复到读者位置");
  eq(st.rd.landed, 0, "reader 不得放行（零落地写）");
  eq(st.rs.atFloor, true, "reset 应放行落地");
  ok(st.rs.landed >= 1, "reset 应放行落地（落地写 ≥1，实得 " + st.rs.landed + "）");
});

check("负向对照①：读者吞掉退回放行 ⇒ 红", () => {
  const patched = src.replace(/writer === WRITER_READER && releaseReason !== "reset"/g, "false");
  ok(patched !== src, "无法构造读者放行对照（两处吞都要关）");
  const p = TMP + "/neg-reader-" + sha8 + ".js"; writeFileSync(p, patched);
  const n = sReader(p);
  console.log("    NEG reader " + JSON.stringify(n));
  ok(n.swallow.landed > 0 || n.swallow.moved === true, "读者放行对照没有复现红（落地写应出现或视图被拉走）");
});
check("负向对照②：goal=none 吞掉退回不吞 ⇒ 红", () => {
  const old = '      if (writer === WRITER_READER) return false;\n      // goal=none（停在中途）：官方吸附也不落地';
  let patched = src.replace(old, '      if (writer === WRITER_READER) return false;\n      if (goalKind === "none") return false;   // neg: 去掉 goal=none 的吞\n      // goal=none（停在中途）：官方吸附也不落地');
  ok(patched !== src, "无法去掉 absorbTop 的 goal=none 吞");
  const before = patched;
  const keepLine = '        const keep = followWrote === null ? landed : followWrote;';
  patched = patched.replace(keepLine,
    '        if (goalKind === "none") { writer = WRITER_US; goalKind = "tail"; goalEl = null; navActive = false; tailWant = -1; resetVel(mainVel); followWrote = landed; ensureTickLoop(); return; }\n' + keepLine);
  ok(patched !== before, "无法在 afterForeignWrite 里补回 adopt");
  const p = TMP + "/neg-goalnone-" + sha8 + ".js"; writeFileSync(p, patched);
  const n = sGoalNone(p);
  console.log("    NEG goalnone " + JSON.stringify(n));
  ok(n.top !== 1000, "goal=none 放行对照没有复现红：" + JSON.stringify(n));
});
check("负向对照③：忽略 returnToTail 开关 ⇒ 关掉也回尾（红）", () => {
  const patched = src.replace(" && state.returnToTail !== false", "");
  ok(patched !== src, "无法构造开关失效对照");
  const p = TMP + "/neg-switch-" + sha8 + ".js"; writeFileSync(p, patched);
  const n = sSwitchOff(p);
  console.log("    NEG switch " + JSON.stringify(n));
  ok(n.goal === "tail" || n.top !== 1000, "开关失效对照没有复现红：" + JSON.stringify(n));
});
check("负向对照④：官方档位门被去掉 ⇒ 官方档也吸收（红）", () => {
  const old = '      if (state.mode !== "fold") return false;';
  const patched = src.replace(old, "");
  ok(patched !== src, "无法构造官方档门对照");
  const p = TMP + "/neg-native-" + sha8 + ".js"; writeFileSync(p, patched);
  const n = sNative(p);
  console.log("    NEG native " + JSON.stringify(n));
  ok(n.landed > 0 || n.atFloor === false, "官方档门对照没有复现红（应被吸收：落地写 0 / 不到 floor）：" + JSON.stringify(n));
});
check("负向对照⑤：把 autoFollow 加回 DEFAULTS ⇒ 红", () => {
  const patched = src.replace("  returnToTail: true,", "  returnToTail: true,\n  autoFollow: true,");
  ok(patched !== src, "无法构造 autoFollow 对照");
  const p = TMP + "/neg-autofollow-" + sha8 + ".js"; writeFileSync(p, patched);
  const pSrc = readFileSync(p, "utf8");
  const D2 = load(p, HOOK2).win.__sf.defaults();
  console.log("    NEG autofollow nonMode=" + Object.keys(D2).filter((k) => k !== "mode").length + " srcHit=" + (pSrc.indexOf("autoFollow") >= 0));
  ok(D2.autoFollow !== undefined || Object.keys(D2).filter((k) => k !== "mode").length !== 22 || pSrc.indexOf("autoFollow") >= 0, "autoFollow 对照没有复现红");
});
console.log("probe-contract: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
