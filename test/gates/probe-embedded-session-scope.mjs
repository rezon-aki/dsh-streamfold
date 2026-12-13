/**
 * probe-embedded-session-scope.mjs — 「会话身份 / 会话根」作用域门（右栏嵌入式子代理会话不该影响我们）。
 *
 * 背景：ui-subagent 的侧栏聊天用同一个 ConversationRoot（variant:"embedded"），因此页面上会有**第二个**
 *   [data-conversation-session] 与 [data-chat-flow]，会话 id 不同。用 document 取第一条会：
 *   ① 把侧栏会话 id 当成"切了会话" ⇒ 交出写权（release("reset")）⇒ 触底吸附失效；
 *   ② 把跟随挂到侧栏那个 [data-conversation-scroll] 上。
 * 契约：会话身份与流根都必须落在**我方滚动所在的那个会话**里（与 turnClosed 同一条作用域规矩）。
 *
 * 负向对照：会话根退回 document.querySelector / 流根**整段**退回 document.querySelector(CHAT_FLOW)
 *   （自足 naive 路径：不借实现内部的 all[0] 兜底当支点，无论兜底取不取都在测「退化成 document 优先」）⇒ 必须红。
 *
 * 用法：node test/gates/probe-embedded-session-scope.mjs <client.js>（缺参退 2）
 */
import { load, HOOK } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-embedded-session-scope.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const EXTRA = [
  "  syncSession: () => syncSession(),",
  "  chatFlow: () => chatFlow(),",
  "  sessionKey: () => sessionKey,",
  "  followScroller: () => followScroller,",
  "};",
].join("\n");
const HOOK2 = HOOK.replace(/\};$/, EXTRA);

function buildMain(env, id) {
  const holder = env.make("div"); holder.setAttribute("data-conversation-session", id);
  const scroller = env.make("div"); scroller.setAttribute("data-conversation-scroll", ""); scroller._overflowY = "auto";
  scroller.scrollHeight = 5000; scroller.clientHeight = 600;
  const flow = env.make("div"); flow.setAttribute("data-chat-flow", "");
  const row = env.make("div"); row.setAttribute("data-chat-flow-kind", "user"); row.setAttribute("data-chat-turn", "1");
  flow.appendChild(row); scroller.appendChild(flow); holder.appendChild(scroller); env.body.appendChild(holder);
  return { holder, scroller, flow, row };
}
function buildSidebar(env, id, prepend) {
  const side = env.make("div"); side.setAttribute("data-sidebar-chat", "");
  const holder = env.make("div"); holder.setAttribute("data-conversation-session", id);
  const scroller = env.make("div"); scroller.setAttribute("data-conversation-scroll", ""); scroller._overflowY = "auto";
  scroller.scrollHeight = 3000; scroller.clientHeight = 600;
  const flow = env.make("div"); flow.setAttribute("data-chat-flow", "");
  const row = env.make("div"); row.setAttribute("data-chat-flow-kind", "user"); row.setAttribute("data-chat-turn", "1");
  flow.appendChild(row); scroller.appendChild(flow); holder.appendChild(scroller); side.appendChild(holder);
  if (prepend === true && env.body.children.length > 0) env.body.insertBefore(side, env.body.children[0]); else env.body.appendChild(side);
  return { side, holder, scroller, flow };
}

/** ① 已跟随主会话 A → 右栏会话 B 插到文档最前（并带同号轮次）→ 会话身份不许变。 */
function runIdentity(src) {
  const env = load(src, HOOK2);
  const T = env.win.__sf;
  const side = buildSidebar(env, "B", false);      // 先创建（夹具的 document.querySelector 按创建序）
  side.side.remove();                              // 但先不挂上：此刻页面上只有主会话
  const M = buildMain(env, "A");
  env.protoSet(M.scroller, 4400);                  // 先贴底：首帧才会 rearm（否则首帧本身就是 release("reset")）
  T.mainFollowTick(16.667);
  T.syncSession();
  const keyA = T.sessionKey();
  const attached = T.followScroller() === M.scroller;
  const writer0 = T.get().writer;
  env.body.appendChild(side.side);                 // 右栏会话来袭：会话 id=B，且在文档里排在主会话之前
  T.syncSession();
  return {
    keyA, attached, writer0, keyAfter: T.sessionKey(),
    writer: T.get().writer, goal: T.get().goalKind,
    stillMain: T.followScroller() === M.scroller,
    stillConnected: T.followScroller() !== null,
  };
}

/** ② 侧栏会话来就在文档最前：流根/滚动容器必须仍解析到主会话。 */
function runFlowRoot(src) {
  const env = load(src, HOOK2);
  const T = env.win.__sf;
  const side = buildSidebar(env, "B", false);
  const M = buildMain(env, "A");
  env.body.insertBefore(side.side, env.body.children[0]);   // 侧栏排到主会话之前
  const flow = T.chatFlow();
  const sc = T.mainScroller();
  return { flowIsMain: flow === M.flow, flowIsSidebar: flow === side.flow, scrollerIsMain: sc === M.scroller, scrollerIsSidebar: sc === side.scroller };
}

const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-embedded-session-scope target=" + SRC + " sha8=" + sha8);
let fails = 0;
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }

const id = runIdentity(SRC);
console.log("    ① " + JSON.stringify(id));
check("① 右栏嵌入式会话出现/排到前面 ⇒ 不得判成「切了会话」", () => {
  eq(id.keyA, "A", "前置：主会话身份应为 A");
  eq(id.attached, true, "前置：应已附着主滚动容器");
  eq(id.writer0, "us", "前置：贴底后写权应在我方");
  eq(id.keyAfter, "A", "会话身份被侧栏会话带跑了");
  // 原"resetReleases === 0"（内部 releaseBy 计数）→ 行为断言：release("reset") 一旦发生，写权会立刻掉到 reader。
  eq(id.writer, "us", "写权必须仍在我方（不得触发 release(\"reset\")）");
  eq(id.stillMain, true, "跟随容器不得被换成侧栏会话的");
});

const fr = runFlowRoot(SRC);
console.log("    ② " + JSON.stringify(fr));
check("② 侧栏会话排在文档最前 ⇒ 流根/滚动容器仍必须是主会话", () => {
  eq(fr.flowIsMain, true, "chatFlow() 必须落在主会话的 [data-chat-flow] 上");
  eq(fr.flowIsSidebar, false, "chatFlow() 拿到了侧栏会话的 flow");
  eq(fr.scrollerIsMain, true, "mainScroller() 必须落在主会话的 [data-conversation-scroll] 上");
  eq(fr.scrollerIsSidebar, false, "mainScroller() 拿到了侧栏会话的滚动体");
});

function patched(src, needle, replacement, tag, fn, expect) {
  ok(src.includes(needle), "找不到补丁锚点（结构变了，判据需复查）：" + needle);
  const p = TMP + "/neg-" + tag + "-" + sha8 + ".js";
  writeFileSync(p, src.replace(needle, replacement));
  return fn(p);
}

check("负向对照①：会话根退回 document.querySelector ⇒ 必须红", () => {
  const src = readFileSync(SRC, "utf8");
  const neg = patched(src, "const holder = sessionHolder();", 'const holder = document.querySelector("[data-conversation-session]");', "sess", runIdentity);
  console.log("    NEG " + JSON.stringify(neg));
  ok(neg.keyAfter !== "A" || neg.writer !== "us", "负向对照没有复现「误判切会话」（身份被带跑 / 写权掉 reader）⇒ 判据失效");
});

check("负向对照②：流根整段退回 document.querySelector(CHAT_FLOW) ⇒ 必须红", () => {
  const src = readFileSync(SRC, "utf8");
  // 自足 naive 路径：直接把 chatFlow() 的解析整体换成 naive 版（document 第一条 flow）。
  // 不依赖实现内部的 all[0] 兜底当支点 —— 兜底收紧成「只看到侧栏就返回 null」时，本对照照样红。
  const neg = patched(src, "function chatFlow() {", "function chatFlow() { return document.querySelector(CHAT_FLOW);", "flow", runFlowRoot);
  console.log("    NEG " + JSON.stringify(neg));
  ok(neg.flowIsSidebar === true || neg.scrollerIsSidebar === true, "负向对照没有复现「拿到侧栏会话」⇒ 判据失效");
});

console.log("probe-embedded-session-scope: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);