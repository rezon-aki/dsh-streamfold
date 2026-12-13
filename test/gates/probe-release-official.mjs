/**
 * probe-release-official.mjs — 切官方档的「完全放手」门（新事故的制度化门）。
 *
 * 背景：scan() 官方档分支曾把 releaseOurVisuals() 放在 unfoldAll/clearChips 之前 ⇒
 *   release 先摘掉 data-dshsf-row / data-dshsf-chip 标记，unfold 与删条都找不到目标
 *   ⇒ 折叠行展不开、折叠条删不掉（用户症状：切模式后要手动刷新才恢复官方显示）。
 *   另 releaseOurVisuals 曾只摘 data-dshsf-search 标记、留下 hidden="until-found" ⇒ 内容永远看不见。
 *
 * 场景：先制造折叠态（折叠行 + 折叠条 + Ctrl+F 藏起来的正文 + 小窗内联限高 + 置顶条可见）
 *       → 切官方档（chooseDisplay("standard") + scan()）
 * 判据：我方标记计数全 0；被藏内容可见；无内联限高；pin/jump 不可见。
 * 负向对照（自含）：① 旧顺序（release 先跑）必须复现「展不开/删不掉」；② 去掉 clearSearchHidden 必须复现「内容仍被 hidden」。
 *
 * 用法：node test/gates/probe-release-official.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-release-official.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const HOOK2 = HOOK.replace(/\};$/, "  scan: () => scan(), chooseDisplay, setSettings, releaseOurVisuals, unfoldAll, clearChips, clearSearchHidden, setPinBar: (el) => { pinBar = el; },\n};");

function runScenario(srcPath) {
  const env = load(srcPath, HOOK2);
  const { flow } = makeScene(env);
  const T = env.win.__sf;
  // ---- 制造折叠态 ----
  const rowEl = env.make("div"); rowEl.setAttribute("data-dshsf-row", ""); rowEl.setAttribute("data-dshsf-folded", ""); rowEl.style.maxHeight = "0px"; rowEl.style.overflow = "hidden"; flow.appendChild(rowEl);
  const chip = env.make("div"); chip.setAttribute("data-dshsf-chip", ""); flow.appendChild(chip);
  const searchBody = env.make("div"); searchBody.setAttribute("data-dshsf-search", ""); searchBody.setAttribute("hidden", "until-found"); flow.appendChild(searchBody);
  const skipEl = env.make("div"); skipEl.setAttribute("data-dshsf-hidden", ""); skipEl.setAttribute("hidden", "until-found"); flow.appendChild(skipEl);
  const revealEl = env.make("div"); revealEl.setAttribute("data-dshsf-reveal", ""); flow.appendChild(revealEl);
  const closingEl = env.make("div"); closingEl.setAttribute("data-dshsf-closing", ""); flow.appendChild(closingEl);
  const win = env.make("div"); win.setAttribute("data-dshsf-window", ""); win.style.maxHeight = "260px"; win.style.overflow = "hidden";
  const jump = env.make("div"); jump.setAttribute("data-dshsf-jump", ""); jump.setAttribute("data-dshsf-visible", ""); win.appendChild(jump); flow.appendChild(win);
  const tw = env.make("div"); tw.setAttribute("data-dshsf-textwindow", ""); tw.style.maxHeight = "160px"; flow.appendChild(tw);
  const pin = env.make("div"); pin.setAttribute("data-dshsf-pin", ""); pin.setAttribute("data-dshsf-visible", ""); env.body.appendChild(pin); T.setPinBar(pin);
  T.setState({ mode: "fold" });
  const q = (sel) => env.document.querySelectorAll(sel).length;
  const before = { row: q("[data-dshsf-row]"), chip: q("[data-dshsf-chip]"), folded: q("[data-dshsf-folded]"), search: q("[data-dshsf-search]"), hidden: q("[data-dshsf-hidden]"), reveal: q("[data-dshsf-reveal]"), closing: q("[data-dshsf-closing]"), win: q("[data-dshsf-window]"), tw: q("[data-dshsf-textwindow]"), jumpVisible: q("[data-dshsf-jump][data-dshsf-visible]"), pinVisible: q("[data-dshsf-pin][data-dshsf-visible]") };
  // ---- 切官方档 ----
  T.chooseDisplay("standard");
  T.scan();
  const after = {
    row: q("[data-dshsf-row]"), chip: q("[data-dshsf-chip]"), folded: q("[data-dshsf-folded]"),
    search: q("[data-dshsf-search]"), hiddenUntilFound: q('[hidden="until-found"]'),
    hidden: q("[data-dshsf-hidden]"), reveal: q("[data-dshsf-reveal]"), closing: q("[data-dshsf-closing]"),
    win: q("[data-dshsf-window]"), tw: q("[data-dshsf-textwindow]"), offbottom: q("[data-dshsf-offbottom]"),
    jumpVisible: q("[data-dshsf-jump][data-dshsf-visible]"), pinVisible: q("[data-dshsf-pin][data-dshsf-visible]"),
    rowFoldedAttr: rowEl.hasAttribute("data-dshsf-folded"), rowMaxH: String(rowEl.style.maxHeight || ""),
    winMaxH: String(win.style.maxHeight || ""), twMaxH: String(tw.style.maxHeight || ""),
    chipInDom: chip.parentElement !== null,
    jumpgate: env.document.documentElement.hasAttribute("data-dshsf-jumpgate"),
    anim: env.document.documentElement.hasAttribute("data-dshsf-anim"),
    mode: T.get ? undefined : undefined,
  };
  return { before, after };
}
function allZero(a) {
  return a.row === 0 && a.chip === 0 && a.folded === 0 && a.search === 0 && a.hiddenUntilFound === 0 &&
    a.hidden === 0 && a.reveal === 0 && a.closing === 0 && a.win === 0 && a.tw === 0 && a.offbottom === 0 &&
    a.jumpVisible === 0 && a.pinVisible === 0 && a.rowFoldedAttr === false && a.rowMaxH === "" &&
    a.winMaxH === "" && a.twMaxH === "" && a.chipInDom === false && a.jumpgate === false && a.anim === false;
}
const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
console.log("probe-release-official target=" + SRC + " sha8=" + sha8);
let fails = 0;
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String(e && e.message || e)); } }

const pos = runScenario(SRC);
console.log("    POS before=" + JSON.stringify(pos.before));
console.log("    POS after =" + JSON.stringify(pos.after));
check("制造前置：折叠行/折叠条/Ctrl+F 藏正文/小窗限高/置顶条可见 全部就位", () => {
  ok(pos.before.row > 0 && pos.before.chip > 0 && pos.before.folded > 0, "折叠行/折叠条未就位");
  ok(pos.before.search > 0 && pos.before.hidden > 0, "Ctrl+F 藏起来的正文未就位");
  ok(pos.before.win > 0 && pos.before.tw > 0, "小窗未就位");
  ok(pos.before.pinVisible > 0 && pos.before.jumpVisible > 0, "置顶条/回底按钮未就位");
});
check("切官方档 ⇒ 我方标记全 0、内容可见、无内联限高、pin/jump 不可见", () => {
  ok(allZero(pos.after), "仍有残留：" + JSON.stringify(pos.after));
});

const src = readFileSync(SRC, "utf8");
check("负向对照①：旧顺序（release 先跑）必须复现「展不开/删不掉」", () => {
  const patched = src.replace(/    if \(flow\) \{ unfoldAll\(flow\); clearChips\(flow\); \}\n    releaseOurVisuals\(\);/, "    releaseOurVisuals();\n    if (flow) { unfoldAll(flow); clearChips(flow); }");
  ok(patched !== src, "无法构造旧顺序对照（scan 官方分支结构变了，判据需复查）");
  const p = TMP + "/neg-oldorder-" + sha8 + ".js"; writeFileSync(p, patched);
  const neg = runScenario(p);
  console.log("    NEG① after=" + JSON.stringify(neg.after));
  ok(neg.after.folded > 0 || neg.after.chipInDom === true, "旧顺序竟然也全清干净 ⇒ 判据失去区分力");
});
check("负向对照②：去掉 clearSearchHidden ⇒ 内容仍被 hidden（看不见）", () => {
  const patched = src.replace(/\n  clearSearchHidden\(document\);\n/, "\n");
  ok(patched !== src, "无法构造 search 对照（releaseOurVisuals 结构变了，判据需复查）");
  const p = TMP + "/neg-nosearch-" + sha8 + ".js"; writeFileSync(p, patched);
  const neg = runScenario(p);
  console.log("    NEG② after=" + JSON.stringify({ search: neg.after.search, hiddenUntilFound: neg.after.hiddenUntilFound }));
  ok(neg.after.search > 0 || neg.after.hiddenUntilFound > 0, "去掉 clearSearchHidden 竟然也清干净 ⇒ 判据失去区分力");
});

console.log("probe-release-official: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
