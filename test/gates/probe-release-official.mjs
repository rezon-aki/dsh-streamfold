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
const TMP = process.env.SF_TMP || resolve(HERE, "..", "..", ".scratch", "verify", "tmp"); mkdirSync(TMP, { recursive: true });
const HOOK2 = HOOK.replace(/\};$/, "  injectStyles, scan: () => scan(), chooseDisplay, setSettings, releaseOurVisuals, unfoldAll, clearChips, clearSearchHidden, setPinBar: (el) => { pinBar = el; },\n};");

function runScenario(srcPath) {
  const env = load(srcPath, HOOK2);
  const { flow } = makeScene(env);
  const T = env.win.__sf;
  T.injectStyles();   // 模拟 apply 注册的样式表（折叠档基线）
  // ---- 制造折叠态 ----
  const rowEl = env.make("div"); rowEl.setAttribute("data-dshsf-row", ""); rowEl.setAttribute("data-dshsf-folded", ""); rowEl.style.maxHeight = "0px"; rowEl.style.overflow = "hidden"; flow.appendChild(rowEl);
  const chip = env.make("div"); chip.setAttribute("data-dshsf-chip", ""); flow.appendChild(chip);
  const searchBody = env.make("div"); searchBody.setAttribute("data-dshsf-search", ""); searchBody.setAttribute("hidden", "until-found"); flow.appendChild(searchBody);
  const skipEl = env.make("div"); skipEl.setAttribute("data-dshsf-hidden", ""); skipEl.setAttribute("hidden", "until-found"); flow.appendChild(skipEl);
  const revealEl = env.make("div"); revealEl.setAttribute("data-dshsf-reveal", ""); flow.appendChild(revealEl);
  const closingEl = env.make("div"); closingEl.setAttribute("data-dshsf-closing", ""); flow.appendChild(closingEl);
  const win = env.make("div"); win.setAttribute("data-dshsf-window", ""); win.style.maxHeight = "260px"; win.style.overflow = "hidden"; win.style.setProperty("--dshsf-h0", "260px");
  const jump = env.make("div"); jump.setAttribute("data-dshsf-jump", ""); jump.setAttribute("data-dshsf-visible", ""); win.appendChild(jump); flow.appendChild(win);
  const pin = env.make("div"); pin.setAttribute("data-dshsf-pin", ""); pin.setAttribute("data-dshsf-visible", ""); env.body.appendChild(pin); T.setPinBar(pin);
  T.setState({ mode: "fold" });
  const q = (sel) => env.document.querySelectorAll(sel).length;
  const styleSel = "style[data-plugin-css='dsh-streamfold/styles']";
  const before = { row: q("[data-dshsf-row]"), chip: q("[data-dshsf-chip]"), folded: q("[data-dshsf-folded]"), search: q("[data-dshsf-search]"), hidden: q("[data-dshsf-hidden]"), reveal: q("[data-dshsf-reveal]"), closing: q("[data-dshsf-closing]"), win: q("[data-dshsf-window]"), jumpVisible: q("[data-dshsf-jump][data-dshsf-visible]"), pinVisible: q("[data-dshsf-pin][data-dshsf-visible]"), style: q(styleSel) };
  // ---- 切官方档 ----
  T.chooseDisplay("standard");
  T.scan();
  const after = {
    row: q("[data-dshsf-row]"), chip: q("[data-dshsf-chip]"), folded: q("[data-dshsf-folded]"),
    search: q("[data-dshsf-search]"), hiddenUntilFound: q('[hidden="until-found"]'),
    hidden: q("[data-dshsf-hidden]"), reveal: q("[data-dshsf-reveal]"), closing: q("[data-dshsf-closing]"),
    win: q("[data-dshsf-window]"), offbottom: q("[data-dshsf-offbottom]"),
    jumpVisible: q("[data-dshsf-jump][data-dshsf-visible]"), pinVisible: q("[data-dshsf-pin][data-dshsf-visible]"),
    style: q(styleSel),
    rowFoldedAttr: rowEl.hasAttribute("data-dshsf-folded"), rowMaxH: String(rowEl.style.maxHeight || ""),
    winMaxH: String(win.style.maxHeight || ""),
    winH0: String(win.style.getPropertyValue("--dshsf-h0") || ""),
    chipInDom: chip.parentElement !== null,
    jumpgate: env.document.documentElement.hasAttribute("data-dshsf-jumpgate"),
    anim: env.document.documentElement.hasAttribute("data-dshsf-anim"),
    mode: T.get ? undefined : undefined,
  };
  // ---- 切回折叠档：样式表必须重注入（含 .dshsf-switch、不含 hide-official）+ 官方行零标记 ----
  const slot = env.make("div"); slot.setAttribute("data-slot", "settings.general.item"); env.body.appendChild(slot);
  const ownRow = env.make("div"); ownRow.setAttribute("class", "dshsf-row");
  const officialRow = env.make("div"); officialRow.setAttribute("class", "_2XZxNq_row"); officialRow.textContent = "工作步骤展示";
  const offBtn = env.make("button"); offBtn.setAttribute("aria-haspopup", "menu"); offBtn.textContent = "标准"; officialRow.appendChild(offBtn);
  slot.appendChild(ownRow); slot.appendChild(officialRow);
  T.chooseDisplay("fold");
  const styles = env.document.querySelectorAll(styleSel);
  const fold = {
    style: styles.length,
    styleText: styles.length === 1 ? String(styles[0].textContent || "") : "",
    officialMarked: Array.from(officialRow._attrs.keys()).some((k) => k.indexOf("data-dshsf") === 0),
  };
  return { before, after, fold };
}
function allZero(a) {
  return a.row === 0 && a.chip === 0 && a.folded === 0 && a.search === 0 && a.hiddenUntilFound === 0 &&
    a.hidden === 0 && a.reveal === 0 && a.closing === 0 && a.win === 0 && a.offbottom === 0 &&
    a.jumpVisible === 0 && a.pinVisible === 0 && a.style === 0 && a.rowFoldedAttr === false && a.rowMaxH === "" &&
    a.winMaxH === "" && a.winH0 === "" && a.chipInDom === false && a.jumpgate === false && a.anim === false;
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
  ok(pos.before.win > 0, "小窗未就位");
  ok(pos.before.pinVisible > 0 && pos.before.jumpVisible > 0, "置顶条/回底按钮未就位");
  ok(pos.before.style === 1, "模拟 apply 的插件样式表未就位（应恰 1 个）");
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
check("切回折叠档（无需刷新）：样式表重注入且含 .dshsf-switch、不含 hide-official，官方行零标记", () => {
  ok(pos.fold.style === 1, "切回折叠档后样式表应恰 1 个，实为 " + pos.fold.style);
  ok(pos.fold.styleText.indexOf("[data-dshsf-chip]") >= 0, "重注入的样式表缺少折叠规则 [data-dshsf-chip]");
  ok(pos.fold.styleText.indexOf("hide-official") < 0, "重注入的样式表仍含 hide-official 规则");
  ok(pos.fold.officialMarked === false, "切回折叠档后官方行被打了 data-dshsf-* 标记");
});
check("adapt031 负向对照①：折叠分支删掉 injectStyles() ⇒ 切回后样式表缺失（红）", () => {
  const needle = "setSettings({ mode: \"fold\" }); injectStyles();";
  ok(src.includes(needle), "找不到折叠分支修复锚点（结构变了，判据需复查）");
  const patched = src.replace(needle, "setSettings({ mode: \"fold\" });");
  const p = TMP + "/neg-nostyle-" + sha8 + ".js"; writeFileSync(p, patched);
  const neg = runScenario(p);
  console.log("    NEG③ fold=" + JSON.stringify(neg.fold));
  ok(neg.fold.style === 0, "删掉 injectStyles 竟然仍补回样式表 ⇒ 判据失去区分力");
});
check("负向对照：删掉 setFold 关分支 setSettings({ mode: 'native' }) ⇒ standard+scan 后未放手（allZero 红）", () => {
  const needle = "else setSettings({ mode: \"native\" });";
  ok(src.includes(needle), "找不到关分支锚点（结构变了，判据需复查）");
  const patched = src.replace(needle, "else void 0;");
  const p = TMP + "/neg-noclose-" + sha8 + ".js"; writeFileSync(p, patched);
  const neg = runScenario(p);
  console.log("    NEG④ after=" + JSON.stringify(neg.after));
  ok(!allZero(neg.after), "关分支不切 mode 的坏变体竟然也全清干净 ⇒ 判据失去区分力");
});
check("负向对照②：去掉 clearSearchHidden ⇒ 内容仍被 hidden（看不见）", () => {
  const patched = src.replace(/\n  clearSearchHidden\(document\);\n/, "\n");
  ok(patched !== src, "无法构造 search 对照（releaseOurVisuals 结构变了，判据需复查）");
  const p = TMP + "/neg-nosearch-" + sha8 + ".js"; writeFileSync(p, patched);
  const neg = runScenario(p);
  console.log("    NEG② after=" + JSON.stringify({ search: neg.after.search, hiddenUntilFound: neg.after.hiddenUntilFound }));
  ok(neg.after.search > 0 || neg.after.hiddenUntilFound > 0, "去掉 clearSearchHidden 竟然也清干净 ⇒ 判据失去区分力");
});
check("负向对照⑤：release 仍清退役的 --dshsf-hw 而非 --dshsf-h0 ⇒ 小窗展开目标变量残留，必须变红", () => {
  const needle = 'el.style.removeProperty("--dshsf-h0");';
  ok(src.includes(needle), "找不到小窗变量清理锚点（结构变了，判据需复查）");
  const patched = src.replace(needle, 'el.style.removeProperty("--dshsf-hw");');
  const p = TMP + "/neg-noh0-" + sha8 + ".js"; writeFileSync(p, patched);
  const neg = runScenario(p);
  console.log("    NEG⑤ after.winH0=" + JSON.stringify(neg.after.winH0));
  ok(neg.after.winH0 !== "" && !allZero(neg.after), "不清 --dshsf-h0 竟然也判定全清 ⇒ 判据失去区分力");
});

console.log("probe-release-official: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
