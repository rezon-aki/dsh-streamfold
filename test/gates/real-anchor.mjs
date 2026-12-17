/**
 * real-anchor.mjs — GitHub #7 锚定补偿的真机布局验证（真实 Chromium，不模拟布局）。
 *
 * 机制：官方 followingTail（ChatView.module.css）同时给滚动容器自身与中间层 .scroll 设 overflow-anchor:none；
 *   读者态我方追加 [data-dshsf-anchor]{overflow-anchor:auto!important} 与
 *   [data-dshsf-anchor] :has(> [data-chat-flow]){overflow-anchor:auto!important} 把 host 与 .scroll 都压回 auto。
 *   none 会连 DOM 后代一起排除出锚点选择：三层（host > .scroll > flow）任一 none ⇒ 无锚点候选 ⇒ 钳到底。
 *   锚定打开 ⇒ 正文上方收缩时浏览器补偿 scrollTop（读者位置不动）；关闭 ⇒ 被钳到新 floor（拉回底部）。
 *
 * 做法：bsk CLI 驱动本机 Chrome 打开一个页面，把最小三层布局页（对齐 0.3.0-rc.2 实际 DOM：600px 滚动容器
 *   .scrollBody[data-conversation-scroll] > .root[data-chat-following-tail][data-conversation-scroll-anchor="none"]
 *   > .scroll > .column[data-chat-flow] + 8×1000px 块）写进该页，官方 none 用真实选择器
 *   （.scrollBody:has([data-conversation-scroll-anchor='none']) 与 .root[data-chat-following-tail] .scroll）表达；
 *   再跑「滚到底 → 上滚 20 → 上方缩 120 → 读 scrollTop」。
 *   两条修复规则串都从 lib/client.js 读真实源码文本注入，不在夹具里抄一份；三态：两条规则全给 / 只给容器
 *   规则（中间层仍 none，负向对照）/ 都不给（负向对照）。
 *
 * 用法：node test/gates/real-anchor.mjs [client.js]
 *   REAL_ANCHOR_URL 覆盖承载页（默认 https://example.com；只要本机 Chrome 能打开即可）。
 *   依赖 bsk CLI（~/.local/bin/bsk）已连一个 Chrome；缺 bsk / 页面打不开 ⇒ 退 2（装置错误，不是产品红）。
 *   退出码：0 全绿 / 1 断言红 / 2 用法或装置错误。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const SRC = process.argv[2] || resolve(ROOT, "lib", "client.js");
const SRC_TEXT = readFileSync(SRC, "utf8");
const SHA8 = createHash("sha256").update(SRC_TEXT).digest("hex").slice(0, 8);
const SCOPE = "sf-real-anchor-" + process.pid;
const CARRIER = process.env.REAL_ANCHOR_URL || "https://example.com/";
const RUNS = 3;                  // 每种状态各跑 3 次
const SHRINK = 120;              // 上方收缩像素
const UP = 20;                   // 读者上滚像素（官方跟尾容差内）
const BLOCK = 1000, BLOCKS = 8;  // 夹具几何（总高 8000）

/* 规则串从真实源码读，缺失即产品红（不是夹具红） */
const RULE_M = /\[data-dshsf-anchor\]\{[^}]*overflow-anchor\s*:\s*auto\s*!important[^}]*\}/.exec(SRC_TEXT);
const RULE_SCROLL_M = /\[data-dshsf-anchor\] :has\(> \[data-chat-flow\]\)\{[^}]*overflow-anchor\s*:\s*auto\s*!important[^}]*\}/.exec(SRC_TEXT);
const RULE = RULE_M && RULE_M[0], RULE_SCROLL = RULE_SCROLL_M && RULE_SCROLL_M[0];
console.log("real-anchor target=" + SRC + " sha8=" + SHA8);
if (!RULE || !RULE_SCROLL) { console.log("  FAIL  源码里找不到三层锚定修复规则（host=" + !!RULE + " scroll=" + !!RULE_SCROLL + "）"); process.exit(1); }
console.log("  rule=" + RULE);
console.log("  rule-scroll=" + RULE_SCROLL);

const BSK = (() => {
  for (const p of ["bsk", (process.env.HOME || "") + "/.local/bin/bsk"]) {
    try { execFileSync(p, ["--version"], { stdio: "ignore" }); return p; } catch { /* 下一个 */ }
  }
  return null;
})();
if (!BSK) { console.error("SKIP 装置缺失：找不到 bsk CLI（需要本机 Chrome + bsk）"); process.exit(2); }

function bsk(args, { allowFail = false, retried = false } = {}) {
  const r = spawnSync(BSK, ["--json", "--scope", SCOPE, ...args], { encoding: "utf8", timeout: 180000 });
  let j;
  try { j = JSON.parse(r.stdout || ""); } catch { j = { code: "bad_json", message: (r.stdout || "") + (r.stderr || "") }; }
  /* 失败动作留在 Intent WAL 会挡住后续操作：先对账再重试一次 */
  if (j.code && !retried && /uncertain|cleanup|timeout/i.test(JSON.stringify(j))) {
    spawnSync(BSK, ["--scope", SCOPE, "ledger", "resolve"], { encoding: "utf8", timeout: 60000 });
    return bsk(args, { allowFail, retried: true });
  }
  if (j.code && !allowFail) {
    const err = new Error("bsk " + args[0] + " 失败：" + (j.message || j.code));
    if (/ERR_CONNECTION|frame_unobservable|not_found/i.test(j.message || "")) err.device = true;
    throw err;
  }
  return j;
}

/* 夹具：写进承载页；每次 run 重建 DOM（同一进程内可反复跑） */
const PAGE_JS = `(() => {
  const RULE = ${JSON.stringify(RULE)};
  const RULE_SCROLL = ${JSON.stringify(RULE_SCROLL)};
  const CSS = "html,body{margin:0;padding:0;background:#fff}" +
    "#scroller{height:600px;overflow-y:auto;border:1px solid #ccc}" +
    /* 官方 followingTail 规则（0.3.0-rc.2：ConversationRoot.module.css .scrollBody:has(...) 与 ChatView.module.css .root[following-tail] .scroll） */
    ".scrollBody:has([data-conversation-scroll-anchor='none']){overflow-anchor:none}" +
    ".root[data-chat-following-tail] .scroll{overflow-anchor:none}" +
    "#flow .blk{height:${BLOCK}px;background:#f4f4f4;border-bottom:1px solid #999;font:14px monospace}";
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const build = () => {
    document.body.setAttribute('style', 'margin:0;padding:0;background:#fff');
    let base = document.getElementById('sf-base');
    if (!base) { base = document.createElement('style'); base.id = 'sf-base'; document.head.appendChild(base); }
    base.textContent = CSS;
    const old = document.getElementById('sf-anchor-rule'); if (old) old.remove();   // 每 run 重建：上一 run 注入的规则不许残留
    document.body.innerHTML = '<div id="scroller" class="scrollBody" data-conversation-scroll><div class="root" data-chat-following-tail data-conversation-scroll-anchor="none"><div class="scroll"><div id="flow" class="column" data-chat-flow>' +
      Array.from({ length: ${BLOCKS} }, (_, i) => '<div class="blk">blk' + i + '</div>').join('') +
      '</div></div></div></div>';
  };
  /* mode=true：两条真实规则都注入 + 挂 data-dshsf-anchor（读者态）；
     mode="no-scroll"：只注入容器规则（中间层仍官方 none ⇒ 负向对照）；mode=false：都不注入（负向对照） */
  window.__ra = async (mode) => {
    build();
    const S = document.getElementById('scroller');
    const scrollEl = S.querySelector('.scroll');
    const b0 = document.querySelector('#flow .blk');
    if (mode) {
      const st = document.createElement('style'); st.id = 'sf-anchor-rule';
      st.textContent = RULE + (mode === "no-scroll" ? "" : RULE_SCROLL); document.head.appendChild(st);
      S.setAttribute('data-dshsf-anchor', '');
    }
    await wait(60);
    S.scrollTop = S.scrollHeight;                        // 滚到底
    await wait(60);
    S.scrollTop = S.scrollTop - ${UP};                   // 读者上滚（仍在官方跟尾容差内）
    await wait(60);
    const top0 = S.scrollTop, floor0 = S.scrollHeight - S.clientHeight;
    const computed = getComputedStyle(S).overflowAnchor;
    const computedScroll = getComputedStyle(scrollEl).overflowAnchor;
    b0.style.height = (${BLOCK} - ${SHRINK}) + 'px';     // 正文上方收缩（收尾折叠）
    await wait(120);
    const top = S.scrollTop, floor = S.scrollHeight - S.clientHeight;
    return { mode, top0, floor0, top, floor, gap: floor - top, computed, computedScroll };
  };
  return 'sf-real-anchor ready';
})()`;

let fails = 0, opened = false;
const ok = (c, m) => { if (!c) throw new Error(m); };
try {
  const open = bsk(["open", "--no-focus", CARRIER], { allowFail: true });
  if (open.code) {
    // 早退也必须走 finally 收摊：拿 exitCode 而不是 process.exit（后者跳过 finally，tab 会留下）
    throw Object.assign(new Error("bsk 打不开承载页 " + CARRIER + "（" + (open.message || open.code) + "）"), { skip: true });
  }
  opened = true;
  console.log("  browser tab=" + open.tab_id + " carrier=" + open.url);
  bsk(["evaluate", "--unverified", PAGE_JS]);

  const rows = [];
  for (const [mode, label] of [[true, "on"], ["no-scroll", "no-scroll"], [false, "off"]]) {
    for (let i = 0; i < RUNS; i += 1) {
      const arg = typeof mode === "string" ? JSON.stringify(mode) : String(mode);
      const r = bsk(["evaluate", "--unverified", "window.__ra(" + arg + ")"]);
      const v = r.value;
      if (!v || typeof v !== "object") throw new Error("页面没返回测量值：" + JSON.stringify(r).slice(0, 300));
      rows.push(v);
      console.log("    [" + label.padEnd(9) + "] run" + (i + 1) + " host=" + v.computed + " scroll=" + v.computedScroll +
        " top0=" + v.top0.toFixed(2) + " top=" + v.top.toFixed(2) +
        " floor=" + v.floor.toFixed(2) + " gap=" + v.gap.toFixed(2) + " Δ=" + (v.top0 - v.top).toFixed(2));
    }
  }

  /* 正例：两条规则都生效 ⇒ host/.scroll 全 auto、浏览器补偿（Δ ≈ shrink），且未被钳到新 floor */
  for (const v of rows.filter((x) => x.mode === true)) {
    ok(v.computed === "auto", "正例 host 有效 overflow-anchor 必须 auto（实得 " + v.computed + "）");
    ok(v.computedScroll === "auto", "正例中间层 .scroll 必须 auto（实得 " + v.computedScroll + "，官方 followingTail 给它 none）");
    ok(Math.abs(v.top0 - v.top - SHRINK) <= 1, "正例必须补偿 " + SHRINK + "px（实得 Δ=" + (v.top0 - v.top).toFixed(2) + "）");
    ok(v.gap > 1, "正例必须停在滚到的位置、不贴新 floor（gap=" + v.gap.toFixed(2) + "）");
  }
  /* 中间层负向对照：只给容器规则 ⇒ host auto 但 .scroll 仍官方 none ⇒ 连后代排除出锚点选择 ⇒ 钳到新 floor */
  for (const v of rows.filter((x) => x.mode === "no-scroll")) {
    ok(v.computed === "auto", "中间层负向对照 host 仍应 auto（实得 " + v.computed + "）");
    ok(v.computedScroll === "none", "中间层负向对照 .scroll 必须仍是 none（实得 " + v.computedScroll + "）");
    ok(Math.abs(v.top - v.floor) <= 1, "中间层负向必须钳到新 floor（top=" + v.top.toFixed(2) + " floor=" + v.floor.toFixed(2) + "）");
    ok(v.gap <= 1, "中间层负向必须贴底（gap=" + v.gap.toFixed(2) + "）");
  }
  /* 全负向对照：都不给 ⇒ host/.scroll 都 none、scrollTop 被钳到新 floor（必须失败） */
  for (const v of rows.filter((x) => x.mode === false)) {
    ok(v.computed === "none", "全负向 host 必须仍是 none（实得 " + v.computed + "）");
    ok(v.computedScroll === "none", "全负向 .scroll 必须仍是 none（实得 " + v.computedScroll + "）");
    ok(Math.abs(v.top - v.floor) <= 1, "全负向必须钳到新 floor（top=" + v.top.toFixed(2) + " floor=" + v.floor.toFixed(2) + "）");
    ok(v.gap <= 1, "全负向必须贴底（gap=" + v.gap.toFixed(2) + "）");
  }
  /* 两态必须可区分：正例停在原处-收缩量，负向停在（原处-收缩量-上滚量），差恰为上滚量 */
  const avg = (want) => rows.filter((x) => x.mode === want).reduce((a, v) => a + v.top, 0) / RUNS;
  const diff = avg("no-scroll") - avg(true);
  ok(Math.abs(diff - UP) <= 2, "两态 scrollTop 差应等于上滚量 " + UP + "（实得 " + diff.toFixed(2) + "）");
  console.log("  PASS  真机锚定补偿（三层）：" + RUNS + "×正例 host/.scroll auto 且补偿 " + SHRINK + "px 不钳底；" +
    RUNS + "×中间层负向（host auto/.scroll none）与 " + RUNS + "×全负向钳到新 floor；两态差 " + diff.toFixed(2) + "px（= 上滚量）");
} catch (e) {
  if (e && e.skip === true) { process.exitCode = 2; console.log("  SKIP 装置限制：" + e.message); }
  else { fails += 1; console.log("  FAIL  " + String((e && e.message) || e)); }
} finally {
  if (opened) { try { bsk(["close"], { allowFail: true }); } catch { /* 收摊失败不掩盖断言 */ } }
}
console.log(fails ? "real-anchor EXIT 1" : "real-anchor EXIT 0");
process.exit(fails ? 1 : (process.exitCode === 2 ? 2 : 0));
