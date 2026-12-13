/**
 * probe-turn-closed-scope.mjs — 「跑完判断」的作用域与契约自检门（0.5.1 的补丁，0.7 线分叉时丢了）。
 *
 * 症状：右栏开着子代理会话（ui-subagent embedded，同一套骨架、轮号同样从 1 开始）时，
 *   [data-turn-tail] 的查找若用 document，会拿到**别的会话**同号的那条 tail ——「正在跑的这一轮」
 *   被误判成已收尾 ⇒ 运行中折一次 / 运行中就起滑。
 * 契约：① 收尾标记只在**本会话根**（chatScope）内查；② 没有可滚动容器时作用域不得放大到 document；
 *   ③ ≥2 轮却一个 [data-turn-tail] 都没有 ⇒ **不得输出任何日志**（2026-10-29 用户指令：插件本体零探针/零日志；
 *   原「契约自检只 warn 一次」的 contractWarned 随诊断面删除，该自检归 dsh-streamfold-dev 插件负责）。
 *
 * 判据全部是**行为断言**（不再数源码字符串出现次数 —— 那种写法会被「chatScope() 改成可返回 null」
 *   之类的等价实现假红）。负向对照同样是行为级的：把 chatScope() 实现退化成 mainScroller() || document
 *   （即该门原本要防的真实回归），② 必须红。
 *
 * 2026-10-11（迁移阶段 1）解耦：tailNodes 不再经 rowsReport()（聚合报表，将搬去 dev 插件），
 *   改由本夹具自装 HOOK 在**同一个 chatScope()** 上直接数 [data-turn-tail] —— 与 rowsReport 里
 *   `flow.querySelectorAll("[data-turn-tail]").length` 是同一表达式，值逐字等价。
 *
 * 用法：node test/gates/probe-turn-closed-scope.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-turn-closed-scope.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const EXTRA = [
  "  turnClosed: (t) => turnClosed(t),",
  "  scan: () => scan(),",
  // C8：contractWarned 随日志/诊断面删除；本门改为"零输出"负向锚点。
  "  tailNodes: () => chatScope().querySelectorAll(\"[data-turn-tail]\").length,",
  "  chatScope: () => chatScope(),",
  "};",
].join("\n");
const HOOK2 = HOOK.replace(/\};$/, EXTRA);

/** 主会话（文档里在前）+ 右栏子会话（在后，带一条同号已收尾的 tail）。 */
function twoSessionScene(env) {
  const S = makeScene(env);
  const side = env.make("div"); side.setAttribute("data-conversation-session", "B");
  const sideFlow = env.make("div"); sideFlow.setAttribute("data-chat-flow", "");
  const sideTail = env.make("div"); sideTail.setAttribute("data-turn-tail", "1"); sideTail.setAttribute("data-actions-reveal", "always");
  sideFlow.appendChild(sideTail); side.appendChild(sideFlow); env.body.appendChild(side);
  return { ...S, side, sideTail };
}
/** 只用主会议（无 tail），并造出第 2 轮 —— 触发契约自检。 */
function contractScene(env, withTail) {
  const S = makeScene(env);
  const row2 = env.make("div"); row2.setAttribute("data-chat-flow-kind", "assistant-step"); row2.setAttribute("data-chat-turn", "2");
  S.flow.appendChild(row2);
  if (withTail) { const t = env.make("div"); t.setAttribute("data-turn-tail", "1"); t.setAttribute("data-actions-reveal", "always"); S.flow.appendChild(t); }
  return S;
}
/** 没有任何可滚动容器（无我方会话根），但文档里挂着一条同号收尾标记。 */
function noScrollerScene(env) {
  const host = env.make("div"); env.body.appendChild(host);
  const tail = env.make("div"); tail.setAttribute("data-turn-tail", "1"); tail.setAttribute("data-actions-reveal", "always");
  host.appendChild(tail);
  return { host, tail };
}

/** 作用域是否含某选择器（对 null / 非元素的作用域也安全，不抛 TypeError）。 */
function scopeHas(scope, sel) {
  return scope !== null && scope !== undefined && typeof scope.querySelector === "function" && scope.querySelector(sel) !== null;
}

function run(src, mode) {
  const env = load(src, HOOK2);
  const T = env.win.__sf;
  if (mode === "scope") {
    const S = twoSessionScene(env);
    const cs = T.chatScope();
    return {
      closed: T.turnClosed("1"),
      scopeIsMain: cs === S.scroller,
      scopeIsDocument: cs === env.document,
      sideIsOutside: cs === null ? false : !cs.contains(S.sideTail),
    };
  }
  if (mode === "noscope") {
    const S = noScrollerScene(env);
    const cs = T.chatScope();
    return {
      scopeIsDocument: cs === env.document,
      scopeIsNull: cs === null,
      scopeContainsTail: scopeHas(cs, '[data-turn-tail="1"]'),
      tailIsOnDocument: env.document.querySelector('[data-turn-tail="1"]') === S.tail,
      closed: T.turnClosed("1"),
    };
  }
  const S = contractScene(env, mode === "with-tail");
  // 零日志锚点：包裹 console 的 log/info/warn/error，扫描两次（≥2 轮无 tail 的契约异常场景也不许输出）。
  let out = 0;
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const k of Object.keys(saved)) console[k] = () => { out += 1; };
  let first = 0, second = 0;
  try {
    T.scan(); first = out;
    T.scan(); second = out;
  } finally { Object.assign(console, saved); }
  return { warnsFirst: first, warnsAfterSecond: second, tailNodes: T.tailNodes() };
}

const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-turn-closed-scope target=" + SRC + " sha8=" + sha8);
let fails = 0;
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }

const sc = run(SRC, "scope");
console.log("    ① " + JSON.stringify(sc));
check("① 右栏同号 tail 已收尾时，本会话那一轮仍判为「在跑」", () => {
  eq(sc.scopeIsMain, true, "会话根应落在主滚动容器上");
  eq(sc.sideIsOutside, true, "右栏 tail 应在会话根之外（夹具前提）");
  eq(sc.closed, false, "本会话里的 turn 1 没有收尾标记 ⇒ 必须是 false");
});

const ns = run(SRC, "noscope");
console.log("    ② " + JSON.stringify(ns));
check("② 没有可滚动容器时，作用域不得退化成 document、不得含任何 [data-turn-tail]", () => {
  eq(ns.tailIsOnDocument, true, "夹具前提：同号 tail 确实挂在文档里（document 作用域会看到它）");
  eq(ns.scopeIsDocument, false, "无滚动体时 chatScope() 不得解析到 document");
  eq(ns.scopeContainsTail, false, "无滚动体时 chatScope() 内不得含任何 [data-turn-tail]");
  eq(ns.closed, false, "别处的 tail 不属本会话 ⇒ turnClosed 必须 false");
});

const ct = run(SRC, "no-tail");
console.log("    ③ " + JSON.stringify(ct));
check("③ 2 轮却一个收尾标记都没有 ⇒ 不得输出任何日志（零探针/零日志），且只扫不改状态", () => {
  // 原断言「warn 一次 + contractWarned 置真」→ 用户指令：插件本体不再有日志/契约自检。
  // 负向锚点保留牙齿：任何 console.log/info/warn/error 输出都算红（回归时无法悄悄加回日志）。
  eq(ct.warnsFirst, 0, "契约异常场景也不得输出任何日志（实得 " + ct.warnsFirst + " 行）");
  eq(ct.warnsAfterSecond, 0, "第二次扫描不得输出日志");
  eq(ct.tailNodes, 0, "chatScope() 内 [data-turn-tail] 数应为 0");
});

const wt = run(SRC, "with-tail");
console.log("    ④ " + JSON.stringify(wt));
check("④ 收尾标记在（同一作用域内）⇒ 零输出，且 tail 计数正确", () => {
  eq(wt.warnsFirst, 0, "有 tail 时不得输出任何日志");
  eq(wt.tailNodes, 1, "chatScope() 内 [data-turn-tail] 数应为 1");
});

/** 负向对照：把模块作用域的 chatScope 绑定改成恒返回 document ——「作用域退化成 document」这一真实回归。
 *  只依赖装置锚点 exports.apply = apply;（sfh.mjs 硬契约），不依赖 chatScope 的实现写法；
 *  候选换成「可返回 null」等等价实现也不会让本负向对照假红（这正是本次要修掉的脆弱点）。 */
const DEVICE_ANCHOR = "exports.apply = apply;";
function scopeToDocument(src) {
  ok(src.includes(DEVICE_ANCHOR), "找不到装置锚点 exports.apply = apply;（sfh.mjs 契约变了，需复查）");
  return src.replace(DEVICE_ANCHOR, "chatScope = function () { return document; };\n" + DEVICE_ANCHOR);
}

check("负向对照：chatScope 退化成 document ⇒ ② 必须红（行为级，不再替换字面量）", () => {
  const patched = scopeToDocument(readFileSync(SRC, "utf8"));
  const p = TMP + "/neg-scope-doc-" + sha8 + ".js";
  writeFileSync(p, patched);
  const neg = run(p, "noscope");
  console.log("    NEG " + JSON.stringify(neg));
  eq(neg.scopeIsDocument, true, "负向对照没有把作用域退化成 document ⇒ 判据失效");
  eq(neg.scopeContainsTail, true, "负向对照下 chatScope() 仍看不到 document 上的 tail ⇒ 判据失效");
  eq(neg.closed, true, "负向对照没有复现「别会话 tail 误判为已收尾」⇒ 判据失效");
});

console.log("probe-turn-closed-scope: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
