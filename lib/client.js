window.__ModuleLoader__.load({ id: "dsh-streamfold", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
"use strict";
/* 边界（DSH 0.1.5 起源、0.2.x 复核；勿改）：行 [data-chat-flow] > [data-chat-flow-kind][data-chat-turn][data-chat-flow-key]；
   思考 [data-variant="think"] / [class*="_thinkBody"]；工具 [data-tool]；正文 [class*="_bodyScroll"]|[class*="_bodyWrap"]；
   展开控件 [data-disclosure-row][aria-expanded] + 祖先 [data-open]（正文条件挂载，必须先点开）；条件属性不可当判据；
   一次尝试只发一种事件（click 与 Enter 同时 = 白干）。 */
const React = require("react");
const h = React.createElement;
/* 官方 Switch 公开导出（0.3.x）；0.2.x 取不到时 Toggle 回退为内置 button */
let Switch = null;
try { Switch = require("@deepseek-ai/dsh-client-ui-primitives/client").Switch || null; } catch {}

const NS = "dsh-streamfold";
const NATIVE_NS = "ui-chat";
const NATIVE_FIELD = "transcriptView";
const DEFAULTS = {
  mode: "fold",               // fold = 本插件（用户裁决：默认折叠）；native = 官方标准/紧凑
  foldHistory: true,
  keepInterleavedText: true,  // 折叠时保留"穿插正文"行（只有正文，不含思考）—— 默认值按用户当前设置固化（2026-10-04）
  keepUserQuestions: true,    // LLM 提问工具卡(ask_user_question)及其回复节点(question-reply)不折；关掉则随其余内容一起折叠
  windowHeight: 360,          // 默认值按用户当前设置固化（2026-10-04）
  followMaxSpeed: 240,        // 跟随"追赶"速度上限（px/s）；默认值按用户当前设置固化（2026-10-04）
  followMaxAccel: 10000,      // 跟随加速度上限（px/s²）；默认值按用户当前设置固化（2026-10-04）
  returnToTail: true,         // 停在中途（我方无目标）时：出现你新发的一条消息 ⇒ 滑回尾部；关掉则一律停在原地
  showJumpButton: true,
  animations: true,
  enterDuration: 0.5,
  autoExpandReasoning: true,   // 运行中的那一轮自动展开思考
  autoExpandTools: false,      // 运行中的那一轮自动展开工具（默认不展开：工具卡自己点）
  settleToPrompt: true,        // 二选一：true = 跑完回到提问处（默认）；false = 正文到顶就松手读正文
  pinPrompt: true,             // 置顶显示提问：跟着"正在看的那一轮"换，超过一行只显示一行
  smoothGrow: 0.15,            // 跟随底部时每帧吃掉多少差距（越小越柔）
  supersedeDelay: 2,           // 运行中旧的思考窗被取代后，延迟多少秒再自动折回
  sparks: true,                // 思考小窗底部的火星特效（独立模块，见「火星特效」一节）
  sparkColor: "#4fa8ff",       // 火星颜色（核心自动提亮成白热）
  sparkDensity: 1,             // 火星数量倍率（0.2~3）
  forgeSparks: true,           // 正文流式写头的"锻打"火星（独立开关，同一个火星模块）
  forgeSpeed: 1,               // 锻打火星速度倍率（0.2~4）
  forgeLife: 1.3,              // 锻打火星寿命（秒，0.2~5；实际在 ±30% 内随机）
};

/* store */
const listeners = new Set();
let state = { ...DEFAULTS };
try {
  const cached = JSON.parse(localStorage.getItem(NS) || "null");
  if (cached && typeof cached === "object") state = normalize({ ...state, ...cached });
} catch {}
function normalize(next) {
  if (typeof next.autoExpandReasoning === "string") next.autoExpandReasoning = next.autoExpandReasoning !== "off";
  if (typeof next.autoExpandTools === "string") next.autoExpandTools = next.autoExpandTools !== "off";
  return next;
}
let nativeValue = "standard";
let nativeScope = null;
let nativeUnsub = null;   // configForms 订阅解绑（dispose 时解）
/* 官方「工作步骤展示」档位（0.1.7+）：与官方 TRANSCRIPT_VIEW_MODES 同步。 */
const NATIVE_MODES = ["compact", "standard", "detailed", "verbose"];
const NATIVE_ALIAS = { normal: "standard", expanded: "detailed" };   // 0.1.7 官方档旧值，读取时归一

const snapshot = () => state;
const emit = () => {
  sparks.setOptions({ on: state.sparks !== false, color: state.sparkColor, density: state.sparkDensity, forge: state.forgeSparks !== false, forgeSpeed: state.forgeSpeed, forgeLife: state.forgeLife });
  for (const fn of Array.from(listeners)) { try { fn(); } catch {} }
};
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const persistLocal = () => { try { localStorage.setItem(NS, JSON.stringify(state)); } catch {} };

function setSettings(patch) {
  const prevH = state.windowHeight;
  state = normalize({ ...state, ...patch });
  persistLocal();
  emit();
  if (state.windowHeight !== prevH) { windowHeightVar(); ensureTickLoop(); }   // 窗口高度上限变了：--dshsf-h 立刻生效，并叫醒跟随帧重贴底
}
function useSettings() {
  const [snap, setSnap] = React.useState(snapshot);
  React.useEffect(() => subscribe(() => setSnap(snapshot())), []);
  return snap;
}
let nativePinned = false;   // 官方取值是否已校正（只做一次，避免写值 → 订阅 → 再写的回环）
let nativeProbing = false;  // 写入进行中（挡住订阅回调重入）
/** 折叠档必须让官方「别自己折」：四档里只有 verbose（= 完全展开）不会和我们双重折叠。
 *  镜像没就绪时不写、也不落定 —— 订阅回调会再来一次。 */
async function enforceNativeBaseline() {
  if (nativePinned || nativeProbing || state.mode !== "fold" || !nativeScope) return;
  const section = nativeScope.getSnapshot();
  if (!section || section.status !== "ready") return;
  nativeProbing = true;
  try {
    const value = section.value ? section.value[NATIVE_FIELD] : undefined;
    if (value !== "verbose") {
      try { if (await nativeScope.set(NATIVE_FIELD, "verbose") === false) return; } catch { return; }   // 写失败不落定
      if (state.mode !== "fold") return;   // await 期间切档作废
    }
    nativeValue = "verbose";
    nativePinned = true;
  } finally { nativeProbing = false; }
}
/* 显示开关：开＝流式折叠接管（官方强制完全展开）；关＝官方档生效（不写官方值） */
function setFold(on) {
  const want = on === true;
  nativePinned = false;
  enterAbortAll();   // 关：在途入场立即收束；开：随后 enterReset 清 seen（重复调用幂等）
  if (want) { enterReset(); nativeValue = "verbose"; setSettings({ mode: "fold" }); injectStyles(); }   // 官方档扫描会移除样式表
  else setSettings({ mode: "native" });
  try { enforceNativeBaseline().then(schedule, () => {}); } catch {}
  schedule();
}
function chooseDisplay(choice) {   // 控制面保留（static-check/README/探针）
  if (choice === "fold") { setFold(true); return; }
  setFold(false);
  if (nativeScope) { try { Promise.resolve(nativeScope.set(NATIVE_FIELD, choice)).catch(() => {}); } catch {} }
  nativeValue = choice;
}

/* css */
const JUMP_SLOT = "[class*='_toBottomSlot']";   // 官方回底槽（外观/位置用官方的，只接管"何时出现"）
const JUMP_BTN = "button[class*='_toBottom']";  // 官方回底按钮（点它回底）
const STYLE_ID = "dsh-streamfold/styles";
const UI_STYLE_ID = "dsh-streamfold/ui";
const CSS = [   // 样式表字符串（遮蔽全局 CSS 对象；不再用 CSS.highlights）
  ":root{--dshsf-h:360px}",
  "[data-chat-flow]{overflow-anchor:none}",   // us 态：位置只由我们写
  "[data-dshsf-anchor] [data-chat-flow]{overflow-anchor:auto}",   // 读者态：以可见位置为基准，布局变化交给浏览器原生锚定
  "[data-dshsf-anchor]{overflow-anchor:auto!important}",   // 官方 followingTail 给容器自身设 none，读者态压回 auto
  "[data-dshsf-anchor] :has(> [data-chat-flow]){overflow-anchor:auto!important}",   // 中间层 .scroll 也被官方设 none；none 连后代一起排除出锚点选择
  /* 限高滚动窗：一个位置只有一个滚动条 */
  "[data-dshsf-window]{max-height:var(--dshsf-h);overflow:auto;overscroll-behavior:contain;contain:content;scrollbar-gutter:stable;",
  "scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(128,128,128,.35)) transparent;",
  "border-radius:8px;padding:2px 8px 2px 6px;margin-right:4px;",
  "transition:background-color .2s ease,box-shadow .2s ease}",   // 高度由 tickFollow 逐帧推进，不用过渡
  "[data-dshsf-window='reasoning']{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.05))}",
  /* 穿插正文与答案间的分隔线（l3；l1/l2 alpha 太低） */
  "[data-dshsf-answer-sep]{border-top:1px solid var(--dsw-alias-border-l4,rgba(127,127,127,.38));padding-top:10px}",
  "html[data-dshsf-anim] [data-dshsf-window]:not([data-dshsf-closing]){animation:dshsf-body-in .26s var(--ds-ease-out,cubic-bezier(.2,.8,.2,1)) backwards}",
  "[data-dshsf-window][data-dshsf-closing]{transition:max-height .2s var(--ds-ease-in,ease),opacity .2s ease}",
  "@keyframes dshsf-body-in{from{max-height:0;opacity:0}to{max-height:var(--dshsf-h0,2000px);opacity:1}}",
  "html[data-dshsf-anim] [data-dshsf-reveal]{animation:dshsf-body-in .26s var(--ds-ease-out,cubic-bezier(.2,.8,.2,1)) backwards;overflow:hidden}",
  "[class*='_bodyWrap'][data-dshsf-closing]{transition:max-height .2s var(--ds-ease-in,ease),opacity .2s ease}",
  "html[data-dshsf-anim] [data-context-injection-body][data-dshsf-reveal]{overflow:auto}",   // 官方正文自带内滚，别被通用规则压成 hidden
  "[data-dshsf-reveal][data-dshsf-closing],[data-context-injection-body][data-dshsf-closing]{transition:max-height .2s var(--ds-ease-in,ease),opacity .2s ease}",
  "[data-dshsf-window]::-webkit-scrollbar{width:8px;height:8px}",
  "[data-dshsf-window]::-webkit-scrollbar-thumb{background:var(--dsw-alias-scrollbar-bg-l2,rgba(128,128,128,.35));border-radius:4px}",
  "[data-dshsf-window]::-webkit-scrollbar-track{background:transparent}",
  "[data-dshsf-window][data-dshsf-offbottom]{box-shadow:inset 0 -14px 12px -14px var(--dsw-alias-label-caption,rgba(0,0,0,.4))}",
  /* 折叠 / 折叠条 / 回到底部 */
  "[data-dshsf-row]{transition:max-height .3s var(--ds-ease-in-out,ease),opacity .22s ease}",
  "[data-dshsf-folded]{max-height:0;opacity:0;overflow:hidden;margin-top:0!important;margin-bottom:0!important}",
  /* 新行入场：--dshsf-emh 占位；--dshsf-ed 视觉由 CSS 并行播 */
  "@keyframes dshsf-enter-in{from{opacity:0;transform:translateX(14px)}to{opacity:1;transform:none}}",
  "[data-dshsf-enter]{overflow:hidden;max-height:var(--dshsf-emh,0px);opacity:0;transform:translateX(14px);margin-top:0!important;transition:none!important}",
  "[data-dshsf-enter][data-dshsf-enter-vis]{animation:dshsf-enter-in var(--dshsf-ed,500ms) var(--ds-ease-out,cubic-bezier(.2,.8,.2,1)) both}",
  // 折叠内容走 hidden="until-found"：可 Ctrl+F 搜到并派发 beforematch；不能写 content-visibility:hidden。
  "[data-dshsf-chip]{display:flex;align-items:center;gap:6px;width:100%;margin:2px 0 6px;padding:3px 10px;",
  "border:1px solid var(--dsw-alias-border-l3,rgba(127,127,127,.3));border-radius:999px;",
  "background:rgba(127,127,127,.08);",
  "background:color-mix(in srgb,var(--dsw-alias-label-primary,#7a869a) 5%,transparent);",
  "backdrop-filter:blur(14px) saturate(150%);",
  "-webkit-backdrop-filter:blur(14px) saturate(150%);",
  "color:var(--dsw-alias-label-tertiary,#888);font-size:12px;line-height:18px;cursor:pointer;text-align:left;",
  "transition:background-color .18s ease,color .18s ease}",
  "[data-dshsf-chip]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-secondary,#666)}",
  "[data-dshsf-jump]{position:sticky;bottom:6px;float:left;margin-left:6px;z-index:3;display:inline-flex;align-items:center;justify-content:center;gap:4px;",
  "padding:4px 7px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));",
  "background:var(--dsw-alias-button-floating-fill,var(--dsw-alias-bg-layer-1,#fff));color:var(--dsw-alias-label-secondary,#555);",
  "font-size:12px;line-height:18px;cursor:pointer;box-shadow:var(--dsw-elevation-panel,0 2px 8px rgba(0,0,0,.12));",
  "opacity:0;transform:translateY(4px);transition:opacity .2s ease,transform .2s ease}",
  "[data-dshsf-jump][data-dshsf-visible]{opacity:1;transform:translateY(0)}",
  /* 官方回底按钮：外观/位置用官方的，只接管"何时出现"（fold 档默认藏，判定离底才放行）。 */
  "html[data-dshsf-fold] " + JUMP_SLOT + "{display:none}",
  "html[data-dshsf-jumpgate] " + JUMP_SLOT + "{display:flex}",
  "[data-dshsf-jump]>svg{display:block}",
  /* 置顶提问：固定层贴会话视口顶端，跟"正在看的那一轮"；超一行只显一行、自身在视口内让位。 */
  "[data-dshsf-pin]{position:fixed;z-index:7;display:none;cursor:pointer;box-sizing:border-box;",
  "padding:5px max(16px,calc((100% - var(--dsh-chat-content-width,100%)) / 2 + 16px));",
  "background:color-mix(in srgb,var(--dsw-alias-bg-layer-1,#fff) 90%,transparent);",
  "border-bottom:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));",
  "color:var(--dsw-alias-label-secondary,#555);font-size:12px;line-height:18px;",
  "white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  "[data-dshsf-pin][data-dshsf-visible]{display:block}",
  /* 火星：零高度 sticky 容器贴住可视底边，不参与布局；画布挂 body 固定层，与官方同处根堆叠上下文。
     z-index:6 的契约（2026-10-01 真机取证）：官方 composer=7、弹窗遮罩=1000，旧值 9999 会盖住两者，别再往上抬。 */
  "[data-dshsf-spark]{position:fixed;left:0;top:0;display:block;pointer-events:none;z-index:6;will-change:transform}",   // 固定层：位置由 JS 每帧摆；层级见上
  "@media (prefers-reduced-motion: reduce){[data-dshsf-window],[data-dshsf-row],[data-dshsf-chip],[data-dshsf-jump]{transition:none!important;animation:none!important}}",
].join("");
/* 设置页 UI 样式常驻：与折叠样式分开，native 档扫描移除折叠样式时开关/设置行外观不丢 */
const UI_CSS = [
  ".dshsf-row{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3))}",
  ".dshsf-row:last-child{border-bottom:none}",
  ".dshsf-rowMain{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}",
  ".dshsf-rowTitle{font-size:14px;line-height:22px;font-weight:400;color:var(--dsw-alias-label-primary)}",
  ".dshsf-rowDesc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);margin-top:0}",
  ".dshsf-switch{position:relative;width:36px;height:20px;flex:none;border-radius:999px;cursor:pointer;padding:2px;border:0;box-sizing:border-box;background:var(--dsw-alias-border-l3,var(--dsw-alias-border-l2,rgba(127,127,127,.35)));transition:background-color 120ms ease}",
  ".dshsf-switch[aria-checked='true']{background:var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary,#2f6fed))}",
  ".dshsf-switch:after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground,#fff);transition:transform 120ms ease}",
  ".dshsf-switch[aria-checked='false']:after{background:var(--dsw-alias-switch-thumb,var(--dsw-alias-label-primary-foreground,#fff))}",
  ".dshsf-switch[aria-checked='true']:after{transform:translateX(16px)}",
  ".dshsf-switch:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#2f6fed));outline-offset:2px}",
  ".dshsf-mode{display:flex;align-items:center;gap:6px;flex:none}",
  ".dshsf-mode .dshsf-btn[data-active]{background:var(--dsw-alias-state-business-primary,#2f6fed);color:#fff;border-color:transparent}",
  ".dshsf-num{width:88px;padding:4px 8px;border-radius:6px;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-specific-input-major,var(--dsw-alias-bg-layer-1,transparent));border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3))}",
  ".dshsf-rangeWrap{display:flex;align-items:center;gap:10px;flex:none}",
  ".dshsf-range{width:150px;accent-color:var(--dsw-alias-state-business-primary,#2f6fed);cursor:pointer;background:transparent}",
  ".dshsf-rangeVal{min-width:34px;color:var(--dsw-alias-label-secondary);font-size:12px;text-align:right;font-variant-numeric:tabular-nums}",
  ".dshsf-color{width:44px;height:24px;padding:0;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));border-radius:6px;background:transparent;cursor:pointer}",
  ".dshsf-page{display:flex;flex-direction:column;gap:6px;padding:4px 2px 24px}",
  ".dshsf-intro{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;margin:2px 0 10px}",
  ".dshsf-group{border:.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.16));border-radius:12px;padding:2px 14px;background:var(--dsw-alias-bg-layer-1,transparent)}",
  ".dshsf-actions{display:flex;gap:8px;margin-top:14px}",
  ".dshsf-btn{padding:5px 14px;border-radius:8px;font-size:12px;cursor:pointer;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));background:transparent;color:var(--dsw-alias-label-primary);transition:background-color .16s ease}",
  ".dshsf-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}",
  "@media (prefers-reduced-motion: reduce){.dshsf-switch,.dshsf-switch:after{transition:none!important;animation:none!important}}",
].join("");

function injectStyle(id, css) {
  for (const old of document.querySelectorAll("style[data-plugin-css='" + id + "']")) { try { old.remove(); } catch {} }
  const tag = document.createElement("style");
  tag.dataset.plugin = "dsh-streamfold";
  tag.dataset.pluginCss = id;
  tag.textContent = css;
  document.head.appendChild(tag);
  return () => { tag.remove(); };
}
function injectStyles() { return injectStyle(STYLE_ID, CSS); }
function injectUiStyles() { return injectStyle(UI_STYLE_ID, UI_CSS); }
/** 官方档位 = 完全放手：清我方全部内联视觉痕迹（可逆），不隐藏任何官方节点。 */
function releaseOurVisuals() {
  const targets = document.querySelectorAll("[data-dshsf-window]");
  for (const el of targets) {
    try {
      el.style.maxHeight = "";
      el.style.removeProperty("--dshsf-h0");
      el.style.overflow = "";
      el.style.opacity = "";
    } catch {}
    try { delete el.dataset.dshsfH; delete el.dataset.dshsfClosing; } catch {}
    winH.delete(el);
    for (const attr of ["data-dshsf-window", "data-dshsf-offbottom"]) el.removeAttribute(attr);
    const jump = el.querySelector(":scope > [data-dshsf-jump]");
    if (jump !== null) jump.removeAttribute("data-dshsf-visible");
  }
  // Ctrl+F 藏起来的正文：只摘标记会留下 hidden="until-found"（看不见、丢归属），必须走搜索命中同一条收回路径。
  clearSearchHidden(document);
  for (const el of document.querySelectorAll("[data-dshsf-answer-sep], [data-dshsf-row], [data-dshsf-chip]")) {
    for (const attr of ["data-dshsf-answer-sep", "data-dshsf-row", "data-dshsf-chip"]) el.removeAttribute(attr);
  }
  // 行级跳过标记（hidden="until-found"）与动画/收尾/入场标记：切回折叠时不留残余过渡。
  for (const el of document.querySelectorAll("[data-dshsf-hidden], [data-dshsf-reveal], [data-dshsf-closing], [data-dshsf-enter]")) {
    clearSkipHidden(el);
    el.style.maxHeight = ""; el.style.overflow = ""; el.style.opacity = "";
    el.removeAttribute("data-dshsf-reveal");
    el.removeAttribute("data-dshsf-closing");
    el.removeAttribute("data-dshsf-enter");
    el.removeAttribute("data-dshsf-enter-vis");
    el.style.removeProperty("--dshsf-emh");
    el.style.removeProperty("--dshsf-ed");
  }
  const root = document.getElementById("root") || document.documentElement;
  try { root.style.removeProperty("--dshsf-h"); } catch {}
  document.documentElement.removeAttribute("data-dshsf-jumpgate");
  document.documentElement.removeAttribute("data-dshsf-anim");
  for (const el of document.querySelectorAll("[data-dshsf-jump]")) el.removeAttribute("data-dshsf-visible");
  hidePinBar();                      // 置顶条是固定层、不在 flow 里，之前只由 tick 的官方档门收——这里一并收干净
}
/** --dshsf-h 只在窗口高度上限真的变了时写；返回是否写过（改了就是几何变了，跟随帧得醒）。 */
function windowHeightVar() {
  const root = document.getElementById("root") || document.documentElement;
  const h = Math.max(80, Number(state.windowHeight) || DEFAULTS.windowHeight) + "px";
  if (root.style.getPropertyValue("--dshsf-h") === h) return false;
  root.style.setProperty("--dshsf-h", h);
  return true;
}
function rootVars() {
  if (windowHeightVar()) ensureTickLoop();   // 实测值变了 ⇒ 小窗几何变了：叫醒跟随帧重贴底
  document.documentElement.toggleAttribute("data-dshsf-anim", state.animations !== false && allowAnim);
  document.documentElement.toggleAttribute("data-dshsf-fold", state.mode === "fold");   // 官方档也放行官方回底槽
}

/* 常量/工具 */
const CHAT_FLOW = "[data-chat-flow]";
const ROW = "[data-chat-flow-kind]";
const SUBS = "[data-chat-call-id], [data-inspect-scope]";
const SESSION_ROOT = "[data-conversation-session]";      // 会话根（右栏嵌入式会话也是它，取第一条 ≠ 是我方会话）
const TOGGLE = "[data-disclosure-row], [role='button'][aria-expanded]";   // 展开/收起控件：点它 = 我要读这一处
const THINK_BODY = '[class*="_thinkBody"]';
const CTX_BODY = "[data-context-injection-body]";        // 上下文注入行的正文（根上只有哈希 class，只能从正文反推根）
const TOOL_BODY = '[class*="_bodyScroll"], [class*="_bodyWrap"]';
const BODY_WRAP = '[class*="_bodyWrap"]';   // 通用卡正文（reveal 只针对它，不含 bash 卡的 _bodyScroll）
const Q_REPLY = "[data-question-reply]";   // 提问卡内的用户回答气泡
// 一次遍历拿到"所有已挂载的正文"，替代三次全量查询（思考/工具/上下文各一次）
const BODY_ANY = '[class*="_thinkBody"], [class*="_bodyScroll"], [class*="_bodyWrap"], [data-context-injection-body]';
const SIDEBAR_CHAT = "[data-sidebar-chat]";             // 右栏嵌入式会话：会话根/对话流认领必须排掉
const TURN_TAIL_ATTR = "data-turn-tail";                // 一轮收尾行属性（值 = 轮次；data-actions-reveal = 已跑完）
const TURN_TAIL = "[" + TURN_TAIL_ATTR + "]";
const turnTailSel = (turn) => "[" + TURN_TAIL_ATTR + '="' + turn + '"]';
const PROMPT_SKIP = "[class*='_time'],[class*='_actions']";   // 提问行里跳过时间戳/操作按钮
/** 主容器内部的嵌套滚动体（小窗/工具正文/上下文注入）：其上的滚轮不算主容器读者接管。 */
const NESTED_SCROLL = "[data-dshsf-window], " + TOOL_BODY + ", " + CTX_BODY;
// 运行中的标记：思考行 data-state=running、正文 data-streaming、工具卡 data-state=running|preparing
// （工具执行期间没有流式文本，只靠前两个会误判成"跑完了" → 运行中来一次全量折叠）
const RUNNING = '[data-state="running"], [data-state="preparing"], [data-streaming]';
const RUN_GRACE_MS = 700;   // 运行标记消失多久才算真跑完（步骤/工具交接的空档不算）
let runningSticky = false;
let lastRunningAt = 0;
let runGraceTimer = 0;
const INDEPENDENT = new Set(["user", "steering", "system-prompt", "turn-trigger", "turn-error", "turn-max-tokens", "turn-tail", "turn-process", "compaction", "manual-compaction", "command", "request-prompt", "inherited-history"]);   // 前 8 个与官方 TURN_PROCESS_INDEPENDENT_KINDS 对齐（0.1.7 新增 turn-trigger）
const inViewport = (el) => { const r = el.getBoundingClientRect(); return r.bottom > -400 && r.top < (window.innerHeight || 800) + 600; };
const rowKind = (row) => row.getAttribute("data-chat-flow-kind");
const disclosureTarget = (root) => root.matches("[role='button'][aria-expanded], [data-expandable]") ? root
  : root.querySelector(TOGGLE + ", [aria-expanded]");   // 只认展开控件，取不到返回 null
let synthetic = false;   // 我方派发的事件（捕获拦截器要放行，否则会自己拦自己）
const gp = (e) => { if (!e.isTrusted) e.stopPropagation(); };   // 合成 pointerdown 不许到 document（#6）
const clickOnce = (el) => {
  synthetic = true;
  const html = document.documentElement;
  html.addEventListener("pointerdown", gp, false);
  try {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, view: window }));
    for (const type of ["mousedown", "mouseup", "click"]) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    return true;
  } catch { return false; } finally { html.removeEventListener("pointerdown", gp, false); synthetic = false; }
};
/** 高度动画唯一实现：从 from 到 to（ms 后回调收尾，fade 同时淡出；dispose/换代作废）。 */
function animateHeight(el, from, to, ms, done, fade) {
  el.style.overflow = "hidden";
  el.style.maxHeight = from + "px";
  void el.offsetHeight;
  const g = genCount;
  requestAnimationFrame(() => { if (!disposed && g === genCount) { el.style.maxHeight = to + "px"; if (fade) el.style.opacity = "0"; } });
  setTimeout(() => { if (!disposed && g === genCount) done(); }, ms);
}
/** 把元素高度收到 0（先测高再过渡），结束回调里再让 React 真正收起。 */
function animateClose(el, done) {
  el.dataset.dshsfClosing = "1";
  el.style.overflow = "hidden";
  animateHeight(el, el.getBoundingClientRect().height, 0, 200, done, true);
}
let wireToken = null;   // 本代凭证
/** 用户点收起时先播动画再放行：捕获阶段拦下 React 的 onClick。 */
function wireDisclosure(root, isOpen, bodySel, onUserClose) {
  const prevHandler = root.__dshsfClick;
  if (prevHandler !== undefined && root.__dshsfToken === wireToken) return;        // 本代已接线
  if (prevHandler !== undefined) root.removeEventListener("click", prevHandler, true);   // 先摘上一代
  root.dataset.dshsfWired = "1";
  const onClick = (event) => {
    if (synthetic || !isOpen(root)) return;                       // 我方事件 / 是展开动作 → 放行
    if (event.target instanceof Element && event.target.closest(bodySel)) return;   // 点在正文里 → 放行
    if (state.animations === false || !allowAnim) return;         // 关了动效就直接放行
    const body = bodyOf(root, bodySel);
    if (!body || body.dataset.dshsfClosing === "1") return;
    event.preventDefault();
    event.stopPropagation();
    if (onUserClose) onUserClose(root);
    animateClose(body, () => clickOnce(disclosureTarget(root)));
  };
  root.__dshsfClick = onClick;
  root.__dshsfToken = wireToken;
  root.addEventListener("click", onClick, true);
}
/** 折叠行 root 的旧代监听必须摘掉。 */
function retireStaleWire(root) {
  if (root.__dshsfClick === undefined || root.__dshsfToken === wireToken) return;
  root.removeEventListener("click", root.__dshsfClick, true);
  delete root.__dshsfClick; delete root.__dshsfToken; delete root.dataset.dshsfWired;
}
const thinkOpen = (root) => root.querySelector(THINK_BODY) !== null;
/** 展开正文：通用工具卡在 root 内（[data-tool] > _bodyWrap）；bash 卡的折叠行与正文是 .card 下的兄弟节点。 */
const bodyOf = (root, sel) => {
  const own = root.querySelector(sel);
  if (own) return own;
  const sibling = root.nextElementSibling;
  return sibling && sibling.matches && sibling.matches(sel) ? sibling : null;
};
const toolOpen = (root) => bodyOf(root, TOOL_BODY) !== null;

/** 子树里"除思考之外"的文字：跳过思考块与 hidden（until-found = 折叠标记，内容还在）。 */
const isHiddenNode = (node) => node.hasAttribute("hidden") && node.getAttribute("hidden") !== SKIP;
function rowText(el, skip, limit) {
  let out = "";
  const walk = (node) => {
    if (limit !== undefined && out.length >= limit) return;   // 只取前 limit 字：置顶条只显示一行，没必要走完整棵子树
    if (node.nodeType === 3) { out += node.nodeValue || ""; return; }
    if (node.nodeType !== 1) return;
    if (isHiddenNode(node) || node.hasAttribute("data-dshsf-jump")) return;
    if (skip !== undefined && skip(node)) return;
    if (node.matches && (node.matches(THINK) || node.matches(TOOL_CARD) || node.hasAttribute("data-context-injection-body"))) return;   // 过程块整块跳过（工具输出不是穿插正文，而且往往是最大的子树）
    for (const child of node.childNodes) walk(child);
  };
  walk(el);
  return (limit !== undefined && out.length > limit ? out.slice(0, limit) : out).trim();
}
/** 只判"有没有正文"：命中第一个非空白文字就收工（比 rowText 便宜，扫描里每行都要用）。 */
function hasRowText(el) {
  const walk = (node) => {
    if (node.nodeType === 3) return (node.nodeValue || "").trim() !== "";
    if (node.nodeType !== 1) return false;
    if (isHiddenNode(node) || node.hasAttribute("data-dshsf-jump")) return false;
    if (node.matches && (node.matches(THINK) || node.matches(TOOL_CARD) || node.hasAttribute("data-context-injection-body"))) return false;   // 同上：别为工具输出白走一遍
    for (const child of node.childNodes) if (walk(child)) return true;
    return false;
  };
  return walk(el);
}
let textCache = new WeakMap();   // 行 → 有没有正文：跨扫描保留；定向失效由 MutationObserver 负责（见 startController）
/** assistant-step 行里除思考外是否真有正文。 */
function hasText(row) {
  if (rowKind(row) !== "assistant-step") return false;
  const hit = textCache.get(row);
  if (hit !== undefined) return hit;      // 正文没变就复用上次结果；变了由 observer 定向失效（不再按"热行"强制重算）
  // 整行判：hasRowText 跳过思考/工具卡/隐藏子树，正好回答"这一行有没有正式正文"（不依赖 assistantBody 层级）。
  const result = hasRowText(row);
  textCache.set(row, result);
  return result;
}
/** 行里承载「正式正文」的容器。0.1.5 是 row > markdown > body；0.1.7 多包了一层，
 *  所以按「哪个子节点真的有字」挑，都认不出来才退回行本身（下游会跳过思考/工具卡子树）。 */
function assistantBody(row) {
  const inline = row.querySelector("[data-turn-process-inline]");
  if (inline && inline.parentElement) return inline.parentElement;
  const md = row.firstElementChild;
  if (!md) return row;
  const nested = md.firstElementChild;
  if (nested && nested.textContent.trim() !== "") return nested;
  return md;
}

/* 展开/收起（点） */
let busyWork = false;   // 本轮扫描是否还有没做完的展开/收起 → 继续排下一轮
let closeBudget = 0;    // 每次扫描最多收起 2 个思考（避免一次几十个重渲染）

function openThink(root) {
  if (thinkOpen(root)) { root.dataset.dshsfAuto = "1"; return false; }
  if (root.dataset.dshsfKeepOpen === "1") return false;      // 用户收起过，不抢
  const tries = Number(root.dataset.dshsfTries || "0");
  if (tries >= 8) return false;
  const now = Date.now();
  if (now - Number(root.dataset.dshsfAt || "0") < 260) return false;   // 等 React 提交
  root.dataset.dshsfAt = String(now);
  root.dataset.dshsfTries = String(tries + 1);
  const target = disclosureTarget(root);
  if (!target) return false;
  if (!clickOnce(target)) return false;
  clearSearchHidden(root.closest(ROW) || root);
  autoThinks.add(root);
  root.dataset.dshsfAuto = "1";        // 这次展开是我方行为
  delete root.dataset.dshsfSupersededAt;   // 它又成了"最新那个"，撤销折叠宽限
  const pending = Number(root.dataset.dshsfCloseTimer || "0");
  if (pending) { clearTimeout(pending); delete root.dataset.dshsfCloseTimer; }
  tagThinkWindow(root.querySelector(THINK_BODY));   // 当场打标：晚一帧就会先闪一下没有小窗的样子
  return true;
}
/** 收起一块已展开的正文：能动画就先收下去再放行 React 的收起（否则正文会被直接卸载，看不到过程）。 */
function collapse(root, isOpen, bodySel, atKey, triesKey) {
  if (!isOpen(root)) return false;
  const tries = Number(root.dataset[triesKey] || "0");
  if (tries >= 6) return false;
  const now = Date.now();
  if (now - Number(root.dataset[atKey] || "0") < 260) return false;
  root.dataset[atKey] = String(now);
  root.dataset[triesKey] = String(tries + 1);
  const target = disclosureTarget(root);
  if (!target) return false;
  const body = bodyOf(root, bodySel);
  if (body && state.animations !== false && allowAnim && animBudget > 0 && body.dataset.dshsfClosing !== "1") {
    animBudget -= 1;
    body.dataset.dshsfClosing = "1";
    body.setAttribute("data-dshsf-closing", "");
    body.style.overflow = "hidden";
    animateHeight(body, body.getBoundingClientRect().height, 0, 200, () => {
      const late = disclosureTarget(root);
      if (late) clickOnce(late);
    }, true);
    return true;
  }
  return clickOnce(target);
}
function closeThink(root) {
  if (root.dataset.dshsfKeepOpen === "1" || root.dataset.dshsfSearchOpen === "1") return false;   // 用户点开的 / Ctrl+F 临时挂载的：不折
  if (!thinkOpen(root)) { delete root.dataset.dshsfAuto; autoThinks.delete(root); return false; }
  if (root.dataset.dshsfAuto !== "1") { root.dataset.dshsfKeepOpen = "1"; autoThinks.delete(root); return false; }  // 非我方打开 = 用户
  autoThinks.delete(root);
  return collapse(root, thinkOpen, THINK_BODY, "dshsfCloseAt", "dshsfCloseTries");
}
function closeTool(root) {
  autoTools.delete(root);
  if (!toolOpen(root)) { delete root.dataset.dshsfToolAuto; return false; }
  if (root.dataset.dshsfToolAuto !== "1") return false;      // 用户自己开的，不动
  return collapse(root, toolOpen, TOOL_BODY, "dshsfToolCloseAt", "dshsfToolCloseTries");
}
const ANIM_MAX_PX = 1200;   // 超过这个高度就别逐帧算 max-height 了：一次展开要重排几百毫秒，肉眼看不出区别
function revealBody(body, preHeight) {
  if (body && body.closest) { const row = body.closest(ROW); if (row !== null) enterCancelRow(row); }
  if (!body || body.dataset.dshsfReveal === "1" || body.dataset.dshsfNoReveal === "1" || body.dataset.dshsfClosing === "1") return;
  if (state.animations === false || !allowAnim) return;
  let height = Math.ceil(preHeight === undefined ? body.getBoundingClientRect().height : preHeight);
  if (body.parentElement && body.parentElement.closest("[data-dshsf-window]")) {
    height = Math.min(height, windowCap() + 40);       // 窗外那部分本来就被裁掉，动画目标不必长到几千像素
  } else if (height > ANIM_MAX_PX) {
    body.dataset.dshsfNoReveal = "1";                  // 太高：直接出现
    return;
  }
  body.dataset.dshsfReveal = "1";
  body.style.setProperty("--dshsf-h0", height + "px");
}
/** 被新窗取代后延迟折叠：起一个定时器；期间它又变回最新、或被用户接管，就不折了。 */
function scheduleSupersedeClose(root, ms) {
  const running = Number(root.dataset.dshsfCloseTimer || "0");
  if (running) clearTimeout(running);
  root.dataset.dshsfCloseTimer = String(setTimeout(() => {
    delete root.dataset.dshsfCloseTimer;
    if (disposed) return;
    const flow = chatScope();
    const row = root.closest(ROW);
    if (!row || !thinkOpen(root)) return;                                // 已经不在了
    if (root.dataset.dshsfAuto !== "1" || root.dataset.dshsfKeepOpen === "1" || root.dataset.dshsfSearchOpen === "1") return;   // 被用户接管 / 搜索临时挂载
    if (root === newestInTurn(flow, THINK, row.getAttribute("data-chat-turn"))) return;   // 又成最新了
    if (closeBudget <= 0) { scheduleSupersedeClose(root, 300); return; }  // 一次扫描的收起配额用完了，稍后再收
    if (closeThink(root)) closeBudget -= 1;
  }, Math.max(0, ms)));
}
function openTool(root) {
  if (toolOpen(root)) return false;
  if (root.dataset.dshsfKeepClosed === "1") return false;     // 用户自己收起的，不抢
  const tries = Number(root.dataset.dshsfToolTries || "0");
  if (tries >= 6) return false;
  const now = Date.now();
  if (now - Number(root.dataset.dshsfToolAt || "0") < 260) return false;
  root.dataset.dshsfToolAt = String(now);
  root.dataset.dshsfToolTries = String(tries + 1);
  const target = disclosureTarget(root);
  if (!target) return false;
  if (!clickOnce(target)) return false;
  autoTools.add(root);
  root.dataset.dshsfToolAuto = "1";            // 这次展开是我方行为（运行中只留最新一个，更早的要收）
  revealBody(bodyOf(root, TOOL_BODY));         // React 对 click 同步提交，此刻正文已在 DOM 里
  return true;
}

/* 滚动小窗 */
const JUMP_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M4 6.2 8 10.2 12 6.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const jumpOf = new WeakMap();   // el -> 我方回底按钮：不靠 DOM 查询认亲，React 挪动/多实例残留都不会认错
/** 保证窗有回底按钮（直接子节点，sticky 贴底靠它）：残留时留第一个删其余。 */
function ensureWindowJump(el) {
  let jump = jumpOf.get(el);                                  // 先信自己的登记：DOM 挪动/多实例都不会认错
  if (jump !== undefined && !jump.isConnected) jump = undefined;
  if (jump === undefined) jump = el.querySelector(":scope > [data-dshsf-jump]");   // 兜底：认领页面上残留的那个
  for (const extra of el.querySelectorAll(":scope > [data-dshsf-jump]")) if (extra !== jump) { try { extra.remove(); } catch {} }
  if (jump === null || jump === undefined) {
    jump = jumpButton();
    jump.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const s = winOf(el);
      s.writer = "us";      // 我方导航：取回写权，绝不交出
      s.nav = true;         // 一次性回底：不设 cap，滑到窗尾后转为常规跟随
      liveWindows.add(el);   // ：被释放过的窗点回底 ⇒ 重新跟踪（否则滑行不执行）
      ensureTickLoop();
      jump.removeAttribute("data-dshsf-visible");
    });
  }
  if (jump.parentElement !== el || el.lastElementChild !== jump) el.appendChild(jump);
  jumpOf.set(el, jump);
  return jump;
}
function jumpButton() {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.dataset.dshsfJump = "";
  btn.setAttribute("aria-label", "回到底部");
  btn.title = "回到底部";
  btn.innerHTML = JUMP_ICON;
  return btn;
}
const wired = new WeakSet();
const liveWindows = new Set();
/** 唯一允许跟尾的小窗 = 本轮 running 的最新思考正文；其余窗一律不跟、不 win-snap。 */
let activeWindow = null;
const winH = new WeakMap();   // 上一帧实测窗高：want=null 的 CSS 过渡收缩没有 JS 写入，只能靠实测差补负 dh
/** 小窗的写权 + 速度状态（与主容器同一模型、同一个滑行律）：{ writer, nav, vFeed, vChase, prev }。
 *  小窗只有一个目标 = 窗尾，所以没有独立的 goal 量；点回底按钮那一次 nav=true（不设追赶上限）。 */
const winState = new WeakMap();
/* Ctrl+F 期间小窗一律撒手（新窗按读者态起步）；无搜索关闭事件 ⇒ 下一笔真实页面输入即解除。 */
let searchHold = false;
const winOf = (el) => { let s = winState.get(el); if (s === undefined) { s = { writer: searchHold ? "reader" : "us", nav: false, ...newVel() }; winState.set(el, s); } return s; };
const winAtFloor = (el) => el.scrollHeight - el.clientHeight - el.scrollTop <= 0.5;
/** Ctrl+F：主容器与小窗一起撒手（搜索期间小窗零程序化写）。取回写权仍走既有入口：
 *  读者真实滚回窗尾 / 点该窗回底按钮 / 会话边界——不新造机制。 */
function releaseWindows() {
  searchHold = true;
  for (const el of liveWindows) { const s = winOf(el); s.writer = "reader"; s.nav = false; resetVel(s); }
}

function wireWindow(el) {
  ensureWindowJump(el);
  liveWindows.add(el);
  const fresh = !winState.has(el);   // 首次登记：只贴底一次（已展开/已登记的窗不二次重贴）
  const ws = winOf(el);              // 空闲值显式：新窗 = 我方跟尾（搜索期间 = 读者态）
  if (searchHold) { ws.writer = "reader"; ws.nav = false; resetVel(ws); }   // 搜索期间接线/重挂载：读者态起步，不贴底
  if (fresh && !searchHold && el === activeWindow) {   // 只给活动窗贴底：其余新窗不读布局（原逻辑本来就只对活动窗贴底）
    const floor = el.scrollHeight - el.clientHeight;
    if (floor > 0) {
      writeTop(el, floor, undefined, "win-snap");   // 首帧直接贴底（不走滑行：5000px 正文不该从顶部爬 10s；仍走唯一写点）
      ws.prev = floor;                 // 前馈别把这“跳”当成目标速度
      ws.wantS = floor;                // 小窗跟随低通状态也从窗尾起算
    }
  }
  if (wired.has(el)) return;
  wired.add(el);
  const toReader = () => { const s = winOf(el); s.writer = "reader"; s.nav = false; searchHold = false; };   // 真实输入 ⇒ 交出这个窗的写权（无时间窗）+ 解除搜索闩（用户回到页面）
  for (const type of ["wheel", "touchstart", "touchmove"]) el.addEventListener(type, toReader, { passive: true });
  el.addEventListener("pointerdown", (event) => { if (event.target === el) toReader(); }, { passive: true });
  el.addEventListener("scroll", () => {
    ensureTickLoop();   // 收敛后帧循环是停的：读者一滚就得排一帧，否则按钮要等下一次 DOM 变化才冒出来
    if (!liveWindows.has(el) && el.hasAttribute("data-dshsf-window")) liveWindows.add(el);   // ：读者滚回被释放的静态窗 ⇒ 重新跟踪（回底按钮/贴底）
    // 位置落到窗尾 ⇒ 取回写权、目标=尾（与主容器规则 4 同一条）
    if (!searchHold && winOf(el).writer !== "us" && winAtFloor(el)) winOf(el).writer = "us";   // 搜索闩置位时几何不算读者意图（浏览器 find 落在窗尾也是几何；取回只认真实输入）
  }, { passive: true });
}

/** 思考正文挂载后立刻打小窗标记：扫描最慢等一次节流（~300ms），空档 =「展开瞬间没小窗」。 */
function tagThinkWindow(body, preHeight) {
  if (body && body.closest) { const row = body.closest(ROW); if (row !== null) enterCancelRow(row); }
  if (!body || body.getAttribute("hidden") === SKIP) return;   // 为搜索藏起的正文不渲染：打小窗会强制布局，白花
  if (body.dataset.dshsfWindow === "reasoning") { wireWindow(body); return; }   // 已打过标：补登记（折叠期间被移出过清单）
  if (body.parentElement && body.parentElement.closest("[data-dshsf-window]")) return;
  // 先按实测高度写 --dshsf-h0 再打标：固定上限对"刚起步只剩一两行"的新思考，
  // 动画十几毫秒就跑完了，看着跟没动效一样；按真实高度播才有完整 0.26s 的展开过程。
  const cap = windowCap();
  const visible = Math.min(Math.round(preHeight === undefined ? body.getBoundingClientRect().height : preHeight), cap);
  const h = Math.max(16, visible);
  const budgetOn = state.animations !== false && allowAnim && !prefersReduced();
  body.style.setProperty("--dshsf-h0", h + "px");
  body.dataset.dshsfH = String(h);
  body.dataset.dshsfWindow = "reasoning";
  if (budgetOn) body.style.maxHeight = h + "px";
  wireWindow(body);
  if (budgetOn) ensureTickLoop();
}

/** 每帧一次：先只读、后集中写（滚动卡顿的主因是读写交错）。 */
const supersedeDelay = () => Math.min(60, Math.max(0, num(state.supersedeDelay, 2)));   // 单位：秒
const windowCap = () => Math.max(80, num(state.windowHeight, DEFAULTS.windowHeight));
const WIN_TAU_MS = 150;  // 小窗跟随目标的一阶低通常量：与主容器 TAIL_TAU_MS 同值（用户要求手感一致）
const num = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const smoothGrow = () => Math.min(0.9, Math.max(0.05, num(state.smoothGrow, DEFAULTS.smoothGrow)));   // 每帧吃掉的差距比例
/** τ_smooth：校准到「60Hz 单帧推进 = 旧线性式在 60Hz 的推进」（K 缺失回落到 DEFAULTS）。 */
const smoothTau = () => -16.667 / Math.log(1 - Math.min(0.9, smoothGrow() * 16.667 / 16));
/** 指数律的精确单帧位移（与刷新率无关，无 minStep 下限）。 */
const expStep = (dy, dt) => dy * (1 - Math.exp(-dt / smoothTau()));
const FEED_TAU = 150;   // 前馈 EMA 时间常数（ms）："目标自身速度"的慢估计
/** 每写者一份速度状态：vFeed=前馈不夹上限；vChase=追赶受加速度/上限约束；换目标必须 resetVel()。 */
const newVel = () => ({ vFeed: 0, vChase: 0, prev: null });
const resetVel = (st) => { st.vFeed = 0; st.vChase = 0; st.prev = null; };
/* 唯一滑行律：前馈 vFeed（仅跟随 vMax>0 喂）+ 指数追赶夹取，|dy|≤0.5 落点；写点唯一 writeTop。 */
function slide(el, want, dt, vMax, st, curHint, tag, maxHint) {
  const t = tag || "slide";
  const cur = curHint === undefined ? el.scrollTop : curHint;   // 调用方已知（计划里读过）就别再读一次
  const curPx = snapPx(cur), wantPx = snapPx(want);
  if (curPx === wantPx) {                          // ⑤ 到位（物理像素意义）：不留亚像素残差，也不继续排帧
    st.vChase = 0; st.prev = want;
    return false;
  }
  const dtS = dt / 1000;
  if (Math.abs(wantPx - curPx) <= 1 / pxDpr() + 1e-9) {   // 目标像素最多差一格：直接落到目标像素（否则速度永远凑不出一步 ⇒ 180 帧卡死）
    st.vChase = 0; st.prev = want;
    writeTop(el, wantPx, cur, t);
    return false;
  }
  const dy = want - cur;
  if (Math.abs(dy) <= 0.5) {                       // ⑤ 精确落点：不留残差
    if (dy !== 0) writeTop(el, want, cur, t);
    st.vChase = 0;
    st.prev = want;
    return false;
  }
  // 目标刚换人/一次性导航：清零前馈；prev 记当前目标（写 null 会让前馈补偿整体失效）
  if (st.prev === null || vMax <= 0) { st.vFeed = 0; st.prev = want; }
  else { st.vFeed += (Math.max(0, (want - st.prev) / dtS) - st.vFeed) * (1 - Math.exp(-dt / FEED_TAU)); st.prev = want; }
  const vWant = expStep(dy, dt) / dtS;             // ② 指数律的精确复合（不是线性式）
  const dv = accelValue() * dtS;                   // ③ 加速度受限（dt 归一）
  st.vChase += Math.max(-dv, Math.min(dv, vWant - st.vChase));
  if (vMax > 0) st.vChase = Math.max(-vMax, Math.min(vMax, st.vChase));   // ④ 上限只作用于追赶
  let step = (st.vFeed + st.vChase) * dtS;
  if (Math.abs(step) > Math.abs(dy)) step = dy;
  if (!(Math.abs(step) > 1e-6)) { st.vChase = 0; return false; }
  const wrote = writeTop(el, cur + step, cur, t);
  if (!wrote) {                                    // 不写成功时用解析预测判"是否已到位"，**不回读 scrollTop**（那是写后同帧读 ⇒ 强制布局）
    const predicted = maxHint === undefined ? el.scrollTop : Math.min(maxHint, Math.max(0, snapPx(cur + step)));
    if (snapPx(predicted) === wantPx) { st.vChase = 0; st.prev = want; return false; }
  }
  return true;
}
let frameTop = 0, frameCh = 0;   // ② 本帧主容器几何的一次读结果（全帧复用；frameTop 为写后值）
let frameToken = 0, vtStamp = -1, vtRect = null;   // ② viewTop 的帧内容器 rect 缓存（仅 tick 帧内有效，帧外走原式）
/** 显式 scrollTop 读的统一入口（口径计数的一部分）；调用方已知值请传 curHint，不要多读。 */
const readTop = (el) => el.scrollTop;
let ticking = false;
let rafId = 0;              // 帧循环句柄（dispose 要能停掉它）
let disposed = false;       // 实例已收摊：所有异步入口早退（热重载后旧实例不许再动 DOM）
let genCount = 0;           // 代际计数
/** 未收敛就自己接着排帧：只靠 MutationObserver 的话，两次输出之间的那段就冻住不动了。 */
let lastTickTs = 0;
let gutterSet = false;    // 稳定滚动条槽（bootOver 之后才设；三因子隔离证明静态版单独无判据影响，但仍推迟以避开初始化大步）
const TICK_MIN_MS = 5;    // 推进循环最小间隔（320Hz 隔帧 ~160Hz；必要参数：每次 scrollHeight 都是强制重排）
function tickLoop(timestamp) {
  if (disposed) { ticking = false; return; }
  const ts = timestamp || performance.now();   // rAF 回调时间戳 = 上一帧渲染结束时刻（不用 performance.now()）
  const prevTs = lastTickTs;
  if (prevTs !== 0 && ts - prevTs < TICK_MIN_MS) { rafId = requestAnimationFrame(tickLoop); return; }
  const dt = prevTs === 0 ? 16.667 : Math.min(500, Math.max(1, ts - prevTs));   // 首帧按 60Hz 记；解析式对任意 dt 精确 → 只夹极端值防巨跳
  lastTickTs = ts;
  if (!tickFollow(dt)) {
    ticking = false;
    if (tickRetry && !disposed) { tickRetry = false; ensureTickLoop(); }   // 异常后立即重排：外围不能因一行异常整条停摆
    return;
  }
  rafId = requestAnimationFrame(tickLoop);
}
function ensureTickLoop() {
  if (ticking || disposed) return;
  ticking = true;
  lastTickTs = 0;               // 帧循环重启：首帧 dt 从 0 起算（不把停摆期间的时间差当一帧）
  resetVel(mainVel);            // 重启时速度复位（不携带陈旧前馈/追赶速度）
  for (const el of liveWindows) { const s = winState.get(el); if (s !== undefined) resetVel(s); }
  rafId = requestAnimationFrame(tickLoop);
}
let tickRetry = false;       // 本轮循环体抛过异常 ⇒ 不认"已收敛"，由 tickLoop 收尾处立即重排重试
function tickFollow(dt) {
  let moving = false;
  try { moving = tickFollowInner(dt); }
  catch (err) {
    ticking = false;
    tickRetry = true;
  }
  return moving;
}
function tickFollowInner(dt) {
  tickCount += 1;
  if (!(dt > 0)) dt = 16.667;   // 同 mainFollowTick：首帧 dt=0 的兜底（小窗跟随/回底也不能白跑一帧）
  if (gateOfficialMode()) return false;   // 官方档位：小窗也不写、按钮收起（整个运动层退出）
  // 小窗计划先只读建好、只算不写（不再把窗的剩余目标折进主吸附）
  const plan = [];
  for (const el of liveWindows) {
    if (!el.isConnected) { liveWindows.delete(el); continue; }   // React 卸载：只退登记
    const ch = el.clientHeight;
    if (ch === 0) continue;
    const sh = el.scrollHeight;                     // 每帧只读一次：读尺寸在 DOM 脏的时候会强制重排
    const max = sh - ch;
    const st = winOf(el);
    if (el === activeWindow && st.snapped !== true) {   // 首帧贴底只在认领为活动窗后评估/锁定：非 active 窗保持未锁，认领后下一帧补 snap
      st.snapped = true;
      if (st.writer === "us" && max > 0.5 && el.scrollTop < max - 0.5) { writeTop(el, max, undefined, "win-snap"); resetVel(st); st.wantS = max; }   // 只有活动窗首帧贴底
    }
    const top0 = el.scrollTop;                      // 本帧该窗只读这一次 scrollTop（原 gap/plan 各读一次）
    const gap = max - top0;
    const bottom = gap <= 24;
    if (!searchHold && st.writer !== "us" && gap <= 0.5) { st.writer = "us"; st.nav = false; resetVel(st); st.wantS = undefined; }   // 规则 4：读者落到窗尾 ⇒ 取回写权（速度状态复位 + 低通重新对齐）；搜索闩置位时不认几何
    // 小窗跟随目标独立低通（④）：一次性回底（nav）不走低通，首次/收缩直接对齐
    if (st.nav || st.wantS === undefined || st.wantS > max + 1) st.wantS = max;
    else st.wantS += (max - st.wantS) * (1 - Math.exp(-dt / WIN_TAU_MS));
    const winWant = st.nav ? max : st.wantS;
    // 跟尾 = 写权在我方 ∧ 这还是本轮在跑的那个活动窗；st.nav 是用户点回底的一次性请求（不算吸附）。
    const follow = st.writer === "us" && (el === activeWindow || st.nav);
    // 流式输出是一行一行来的：max-height 跟住内容高度（长出来而不是跳一格）
    const want = el.dataset.dshsfClosing === "1" ? null : Math.min(sh, windowCap());
    const known = el.dataset.dshsfH;
    const cur = known === undefined ? want : Number(known);
    const h0 = winH.get(el); winH.set(el, ch);            // 只读计划里记下实测高：收窗帧的缩量由它给出
    const dh = want === null ? (h0 === undefined ? 0 : ch - h0)   // CSS 过渡收窗：没有 JS 写入，缩量 = 实测高差
      : Math.abs(want - cur) <= 0.5 ? 0
      : want > cur ? Math.min(want - cur, speedValue() * dt / 1000)   // 长高：沿用既有速度线性，追平即停
      : expStep(want - cur, dt);                                      // 收缩：保留既有指数平滑
    let jump = jumpOf.get(el);   // 帧路径优先信自己的登记（DOM 挪动/多实例都不会认错），缺失才查询并登记
    if (jump === undefined) {
      jump = el.querySelector(":scope > [data-dshsf-jump]");
      if (jump !== null && jump !== undefined) jumpOf.set(el, jump);
    }
    plan.push({ el, jump, bottom, gap, follow, cur, want, dh, known, top: top0, max, sh, nav: st.nav, st, winWant });
  }
  const enter = enterTick(dt);
  let moving = mainFollowTick(dt);
  if (enter) moving = true;
  // 几何基线就是"此刻真实几何"（static-check 钉住这 2 次读），其余重复读复用 frameTop/frameCh。
  vtStamp = -1;   // ② 帧结束 ⇒ viewTop 缓存失效（帧外调用回原式）
  if (followScroller !== null) { baseSt = followScroller.scrollTop; baseSh = followScroller.scrollHeight; }   // 帧基线：下一笔外来写的"同期布局变化"基准
  if (sparks.tick(dt, textStamp)) moving = true;   // 火星：模块自带"该不该跑"
  if (plan.length === 0) { if (moving) ensureTickLoop(); return moving; }
  for (const item of plan) {
    item.topAfter = item.top;                      // 写 maxHeight 之后的预测位置（默认不变）
    item.maxAfter = item.max;                      // 写 maxHeight 之后的可滚动上限（= sh - newHeight）
    let nextH = null;                              // 本轮要写的高度（先算出来，但**样式最后写**）
    if (item.want !== null) {
      if (item.known === undefined) item.el.dataset.dshsfH = String(item.want);
      if (item.dh !== 0) {               // dh 带符号，来自只读计划里的同一个指数律：与主吸附本帧推进同速
        nextH = (item.cur + item.dh).toFixed(1);
        item.maxAfter = Math.max(0, item.sh - Number(nextH));   // 目标必须按**变更后的 extent** 算（否则长高那几帧会被旧 max 截断）
        item.topAfter = Math.min(item.top, item.maxAfter);
        moving = true;
      }
    }
    // 跟随中：朝底部"追"过去，而不是直接跳到 max —— 内容才有顺流而下的感觉
    if (item.follow) {
      // 与主容器同一个滑行律（slide）：跟随 step=min(cap, rate)；回底按钮发起的那一次不设 cap。
      // 不给 gap 设门槛：|dy|≤0.5 的精确落点在 slide 内部完成（门槛会让窗永远差 <0.5px 停住）。
      const vMaxW = speedValue();   // 单一真源（px/s）
      if (slide(item.el, item.winWant, dt, item.nav ? 0 : vMaxW, item.st, item.topAfter, "win", item.maxAfter)) moving = true;   // **先写 scrollTop**（cur/max 用预测的变更后 extent）
    }
    if (nextH !== null) {                            // 样式写放到最后（帧内不再出现"写完布局→再写滚动"的栅栏）
      item.el.dataset.dshsfH = nextH;
      item.el.style.setProperty("--dshsf-h0", nextH + "px");   // 展开动画还在跑时，动画目标也跟着长（避免交接跳一下）
      item.el.style.maxHeight = nextH + "px";
    }
    if (item.nav && item.topAfter >= item.max - 0.5) winOf(item.el).nav = false;   // 用预测值判到位（不读 scrollTop）
    item.el.toggleAttribute("data-dshsf-offbottom", item.gap > 24);
    if (!item.jump) item.jump = ensureWindowJump(item.el);   // 自愈：登记过的窗任何时候都必须有按钮
    if (item.jump) {
      // 显隐带滞回：点亮要"读者接管或落后很多"，熄灭只在真正回到贴底（gap<12）——
      // 跟随状态/差距在阈值附近抖动时按钮不该跟着闪。
      if (state.showJumpButton === false) item.jump.removeAttribute("data-dshsf-visible");
      else if (item.jump.hasAttribute("data-dshsf-visible")) { if (item.gap < 12) item.jump.removeAttribute("data-dshsf-visible"); }
      else if (item.gap > 24 && (!item.follow || item.gap > 120)) item.jump.setAttribute("data-dshsf-visible", "");
    }
  }
  if (moving) ensureTickLoop();
  return moving;
}

/* 折叠 */
const manualState = new Map();   // turn -> "open" | "fold"

/** 会话切换要清模块级状态，否则同号轮次会串；会话根不能取 document 首条（右栏子会话可能在前）。 */
function sessionHolder() {
  const sc = followScroller !== null && followScroller.isConnected ? followScroller : mainScroller();
  if (sc !== null && typeof sc.closest === "function") {
    const holder = sc.closest(SESSION_ROOT);
    if (holder !== null) return holder;
  }
  const flow = chatFlow();
  if (flow !== null && typeof flow.closest === "function") {
    const holder = flow.closest(SESSION_ROOT);
    if (holder !== null) return holder;
  }
  // 兜底（首扫/设置页/无骨架夹具）：候选须真含我方根且排掉右栏会话，否则换号会被当成切会话。
  const anchor = followScroller !== null && followScroller.isConnected ? followScroller : chatFlow();
  for (const el of document.querySelectorAll(SESSION_ROOT)) {
    if (typeof el.closest !== "function" || el.closest(SIDEBAR_CHAT) !== null) continue;
    if (anchor === null || typeof el.contains !== "function" || !el.contains(anchor)) continue;
    return el;
  }
  return null;
}
/** 运行期缓存/排队/登记复位（会话边界 / 新代启动 / 收摊共用同一份清单；DOM 痕迹不在这里动）。 */
function resetRuntimeCaches(reason) {
  resetRowIndexes();                                   // 行索引（下次 chatRows 全树重建）
  tailMissing.clear(); qCardRowsCache = null; qReplyRowsCache = null; turnTextDirty.clear();   // D2b2 缓存
  pendingDirtyTurns.clear(); pendingDirtyRows.clear();   // 待处理脏域不跨边界
  pendingScope = null; scanLaterScope = null;          // 待扫描作用域与补扫句柄
  lastRunningMark = null; lastRunningTurn = null; lastScanFlow = null;
  readAnswerRow = readReleasedRow = null;              // 读正文模式状态
  tailEls.clear();                                     // tail 缓存（跨会话轮号会复用）
  manualState.clear(); chipEls.clear();
  qCardTurns.clear(); qCardEls = new WeakSet(); qCardQueued = new WeakSet(); autoOpenQueued = new WeakSet();   // 提问卡"已展开"按轮号记
  qCardHold = false; qCardDeferred = false;
  if (qCardLiftTimer) { clearTimeout(qCardLiftTimer); qCardLiftTimer = 0; }
  clickQueue = [];                                     // 排队中的合成点击作废（rAF 回调跑到的是空批次）
  if (reason === "dispose") for (const root of [...autoThinks]) { const t = Number(root.dataset.dshsfCloseTimer || "0"); if (t) clearTimeout(t); delete root.dataset.dshsfCloseTimer; }   // 收起定时器只在收摊时清
  autoThinks.clear(); autoTools.clear();               // 我方自动展开登记
  settleArm = null;                                    // 陈旧 arm 不许跨边界继续跑
  foldHold.clear();
  // 运动态复位：写权、目标、导航、闩、速度全部归零（卸载/新代/换容器共用一个清单）
  autoTail = false;
  writer = WRITER_US; goalKind = "tail"; goalEl = null; goalPos = 0; navActive = false; releaseReason = null;
  navRecheck = null; navUntil = 0; tailWant = -1; baseSt = -1; baseSh = -1;
  clearTimeout(navWatchdog); navWatchdog = 0;
  rearmBlockTop = -1; rearmBlockUntil = 0; rearmRestore = 0;   // 交权位置/到期时刻/恢复意图都不跨边界
  resetVel(mainVel);
  enterReset(reason);
}
let sessionKey = null;
function syncSession() {
  const holder = sessionHolder();
  const key = holder ? holder.getAttribute("data-conversation-session") : null;
  if (key === null || key === "") return;      // 当前视图没有会话信息（设置页/嵌入态）：状态不动
  if (sessionKey === null) { sessionKey = key; return; }
  if (key === sessionKey) return;
  sessionKey = key;
  clearSettle("session");                      // 会话边界：协调作废（跨会话不许留任何进行中的状态）
  lastUserKey = null;                          // 会话边界：回尾判据重新开始记录（换会话不许误判成"你刚发了消息"）
  // 会话边界：复位运动模型自己的状态量（陈旧坐标不许跨会话参与写回；公式与机制一行不动）
  if (followScroller) { followScroller.removeEventListener("scroll", onMainScroll); followScroller.removeEventListener("pointerdown", onScrollerPointerDown); }
  followScroller = null;       // 强制重挂监听 + takeOverSnap
  followWrote = null;          // 陈旧坐标不许参与吸收时的恢复
  const wasTail = writer === WRITER_US && goalKind === "tail";
  const resetFromTail0 = resetFromTail;
  resetRuntimeCaches("session");                     // 运动态/缓存/排队一次归零
  // 会话边界只交权不跟尾：接回由「换容器语义判定」与 tick 的「落末端」规则负责（与 tick 顺序无关）。
  release("reset");                                  // 已是 reader 时只记原因（release 里已清 navIntent）
  resetFromTail = wasTail || resetFromTail0;         // 保留旧判据：原本就在读者态时照旧挂锚定
  goalKind = "none"; goalEl = null; navActive = false;
  for (const el of liveWindows) { const s = winOf(el); s.writer = "us"; s.nav = false; }   // 小窗写权同样归零
  activeWindow = null;                               // 会话边界：跟尾对象作废（新会话由扫描重新认领）
  wasRunning = false;
  lastRunningAt = 0;
  runningSticky = false;
  clearTimeout(runGraceTimer);
  clearFoldTimers();                                 // 跨会话作废未播完的错峰折叠
  pinRow = null;                                      // 置顶行不跨会话
  for (const chip of document.querySelectorAll("[data-dshsf-chip]")) { try { chip.remove(); } catch {} }
}
/** 折叠动画播完再挂 content-visibility（挂早了动画直接被跳过，看着就是硬切）。 */
const SKIP = "until-found";
const isSkipped = (row) => row.getAttribute("hidden") === SKIP;
/* 官方 useSearchableHidden 也用 hidden="until-found"（内核 ui-chat），摘时必须认归属：
   只摘我们挂过的那份（React layout effect 不会自愈被外部摘掉的隐藏）。 */
const ownsSkip = (el) => el.hasAttribute("data-dshsf-hidden");
function setSkipHidden(el) { el.setAttribute("data-dshsf-hidden", ""); el.setAttribute("hidden", SKIP); }
function clearSkipHidden(el) {
  if (!ownsSkip(el)) return;
  el.removeAttribute("data-dshsf-hidden");
  el.removeAttribute("hidden");
}
let skipTimer = 0;
const skipQueue = new Set();
function skipSoon(row) {                       // 批量折叠只排 1 个定时器（原来每折一行排一个）
  skipQueue.add(row);
  if (skipTimer) return;
  skipTimer = setTimeout(() => {
    skipTimer = 0;
    const rows = Array.from(skipQueue);
    skipQueue.clear();
    for (const r of rows) {
      if (!r.hasAttribute("data-dshsf-folded")) continue;
      setSkipHidden(r);
      for (const el of r.querySelectorAll("[data-dshsf-window]")) liveWindows.delete(el);   // 不渲染的窗不必每帧跟进
    }
  }, 320);
}
function applyFold(row, fold, animate) {
  enterCancelRow(row);
  if (!row.hasAttribute("data-dshsf-row")) row.setAttribute("data-dshsf-row", "");

  const folded = row.hasAttribute("data-dshsf-folded");
  if (fold === folded) {
    if (fold && !isSkipped(row)) skipSoon(row);   // 已经是折的状态（热重载/旧状态）也补挂
    return;
  }
  if (!animate || animBudget <= 0) {   // 配额用完 → 直接切（一次要动几十个元素时，动画本来也看不清）
    // 瞬时路径：不读、不 flush，一次布局都不做
    row.style.maxHeight = "";
    row.style.overflow = "";
    row.toggleAttribute("data-dshsf-folded", fold);
    if (fold) {
      setSkipHidden(row);
      for (const el of row.querySelectorAll("[data-dshsf-window]")) liveWindows.delete(el);   // 瞬时折叠=内容不渲染，窗口当场退出每帧清单
    } else clearSkipHidden(row);
    return;
  }
  animBudget -= 1;
  row.style.overflow = "hidden";
  if (fold) {
    row.style.maxHeight = row.getBoundingClientRect().height + "px";
    void row.offsetHeight;
    row.setAttribute("data-dshsf-folded", "");
    row.style.maxHeight = "0px";
    skipSoon(row);
    return;
  }
  unfoldRowAnimated(row);
}
/** 单行动画展开（不消耗 animBudget）：摘 skip → 去 folded → 量高 → 0 → rAF 到高度 → 340ms 清。 */
function unfoldRowAnimated(row) {
  enterCancelRow(row);
  if (!row.hasAttribute("data-dshsf-row")) row.setAttribute("data-dshsf-row", "");
  clearSkipHidden(row);   // 先摘掉（只摘我们挂的那份），否则量到的高度是 0（内容根本没渲染）
  row.removeAttribute("data-dshsf-folded");
  row.style.maxHeight = "";
  row.style.overflow = "hidden";
  const height = row.getBoundingClientRect().height;
  if (height > ANIM_MAX_PX) { row.style.overflow = ""; return; }   // 太高的行直接展开，省掉 0.3s 的逐帧重排
  animateHeight(row, 0, height, 340, () => { if (!row.hasAttribute("data-dshsf-folded")) { row.style.maxHeight = ""; row.style.overflow = ""; } });
}
function clearFoldTimers() {
  for (const id of foldTimers) clearTimeout(id);
  foldTimers.length = 0;
  for (const row of foldStaged) if (!row.hasAttribute("data-dshsf-folded")) { row.style.maxHeight = ""; row.style.overflow = ""; }   // 取消错峰：只回收未折上的行
  foldStaged.length = 0;
}
/** 批量收起：量高→写起始 max-height→flush，再从下往上 3 行一组错峰收（clearFoldTimers 作废）。 */
function foldBatch(rows, animate) {
  const targets = rows.filter((row) => !row.hasAttribute("data-dshsf-folded"));
  if (targets.length === 0) return;
  for (const row of targets) enterCancelRow(row);
  if (!animate || foldIsInstant(targets)) { for (const row of targets) applyFold(row, true, false); return; }
  const heights = targets.map((row) => row.getBoundingClientRect().height);   // ① 只读
  for (let i = 0; i < targets.length; i += 1) {                                // ② 写起始值
    if (!targets[i].hasAttribute("data-dshsf-row")) targets[i].setAttribute("data-dshsf-row", "");
    targets[i].style.overflow = "hidden";
    targets[i].style.maxHeight = heights[i] + "px";
  }
  void targets[0].offsetHeight;                                               // ③ 一次 flush，让过渡有起点
  for (let end = targets.length; end > 0; end -= FOLD_CHUNK) {                 // ④ 从最下面一组，往上一组组收
    const chunk = targets.slice(Math.max(0, end - FOLD_CHUNK), end);
    const delay = Math.floor((targets.length - end) / FOLD_CHUNK) * FOLD_CHUNK_MS;
    const run = () => {
      for (const row of chunk) {
        row.setAttribute("data-dshsf-folded", "");
        row.style.maxHeight = "0px";
        skipSoon(row);
      }
    };
    if (delay === 0) run();
    else { foldTimers.push(setTimeout(run, delay)); foldStaged.push(...chunk); }
  }
}
let cardCountCache = new WeakMap();   // row → { kids, thinks, tools }；子节点数变化或 observer 定向失效即重算
/** 数子树里的匹配元素：嵌在同类里的只算最外层；同行的 THINK/TOOL_CARD 计数跨扫描复用。 */
function countCards(row, selector) {
  const key = selector === THINK ? "thinks" : "tools";
  let e = cardCountCache.get(row);
  if (e === undefined || e.kids !== row.children.length) { e = { kids: row.children.length }; cardCountCache.set(row, e); }
  if (e[key] !== undefined) return e[key];
  let n = 0;
  // 优化：THINK 选择器不会嵌套，直接计数（跳过 closest 检查）
  if (selector === THINK) {
    n = row.querySelectorAll(selector).length;
  } else {
    // 工具卡可能嵌套，保留嵌套判定
    for (const el of row.querySelectorAll(selector)) {
      const outer = el.parentElement && el.parentElement.closest(selector);
      if (outer && row.contains(outer)) continue;
      n += 1;
    }
  }
  e[key] = n;
  return n;
}
function unfoldAll(container) {
  for (const row of container.querySelectorAll("[data-dshsf-row]")) {
    enterCancelRow(row);
    clearSkipHidden(row);
    row.removeAttribute("data-dshsf-folded");
    row.style.maxHeight = "";
    row.style.overflow = "";
  }
}
function clearChips(container) {
  for (const chip of container.querySelectorAll("[data-dshsf-chip]")) chip.remove();
  chipEls.clear();   // 索引与 DOM 同步清
}

/* 搜索准备（Ctrl+F）：思考正文被 React 卸载（条件挂载）⇒ 搜不到；先补挂载再用 hidden=until-found 藏回，
   渲染照样跳过但内容回到 DOM。工具卡正文一次要渲染几百块，代价太高，只补思考。 */
let searchPrepRunning = false;
function hideForSearch(body) {
  if (!body || body.getAttribute("hidden") === SKIP) return;
  body.setAttribute("hidden", SKIP);
  body.dataset.dshsfSearch = "1";
  liveWindows.delete(body);          // 不渲染的窗不必每帧跟进（与折叠行同一套处理）
}
/** ：keep-open 的静态窗只需活到入场动画结束；到点移出每帧清单（活动窗还在长 ⇒ 续期）。 */
function releaseKeepWire(body) {
  const g = genCount;
  setTimeout(() => {
    if (disposed || genCount !== g) return;
    if (body.isConnected && body === activeWindow) { releaseKeepWire(body); return; }
    //  尾巴：离开每帧清单前同步按钮/阴影。
    const gap = body.scrollHeight - body.clientHeight - body.scrollTop;
    const jump = ensureWindowJump(body), st = winOf(body);
    body.toggleAttribute("data-dshsf-offbottom", gap > 24);
    const show = state.showJumpButton !== false && (jump.hasAttribute("data-dshsf-visible") ? gap >= 12 : gap > 24 && (!(st.writer === "us" && st.nav) || gap > 120));
    if (show) jump.setAttribute("data-dshsf-visible", ""); else jump.removeAttribute("data-dshsf-visible");
    liveWindows.delete(body);
  }, 1000);
}
/** 搜索用的隐藏标记要撤掉（被搜到 / 用户自己点开 / 手动展开这一轮）。 */
function clearSearchHidden(scope, keep, hit) {
  if (!scope || !scope.querySelectorAll) return;
  for (const body of scope.querySelectorAll("[data-dshsf-search]")) {
    if (keep && hit && body !== hit) continue;   // ：只释放真正命中的那个根
    body.removeAttribute("data-dshsf-search");
    if (body.getAttribute("hidden") === SKIP) body.removeAttribute("hidden");
    const root = body.closest(THINK);            // 释放归属
    if (root && root.dataset.dshsfSearchOpen === "1") {
      delete root.dataset.dshsfSearchOpen; delete root.dataset.dshsfKeepOpen;
      delete root.dataset.dshsfSupersededAt;     // 被压住的"取代折叠"重新生效
      root.dataset.dshsfAuto = "1"; autoThinks.add(root);   // 归我方
      if (keep) { root.dataset.dshsfKeepOpen = "1"; releaseKeepWire(body); }   // 命中：读者 keep-open + 到点退出每帧清单
    }
    wireWindow(body);                // 重新回到每帧清单（它会从 16px 平滑长到窗口上限）
  }
}
function searchPrep() {
  if (searchPrepRunning) return;
  const flow = chatScope();
  const roots = Array.from(flow.querySelectorAll(THINK)).filter((root) => !thinkOpen(root));
  if (roots.length === 0) return;
  searchPrepRunning = true;
  let cursor = 0;
  const g = genCount;
  const chunk = () => {
    if (disposed || g !== genCount) { searchPrepRunning = false; return; }
    let done = 0;
    while (cursor < roots.length && done < 12) {          // 分片挂载：别让 Ctrl+F 卡住主线程
      const root = roots[cursor++];
      done += 1;
      if (!root.isConnected || thinkOpen(root)) continue;
      if (!clickOnce(disclosureTarget(root))) continue;    // 合成 click → React 挂载正文
      root.dataset.dshsfSearchOpen = "1";                  // 专用标记：归属由 clearSearchHidden 交还
      hideForSearch(root.querySelector(THINK_BODY));       // 挂上就藏回去，界面外观不变（隐藏的前提是 until-found 所以照样能搜）
      // 行整行藏着（折叠轮次）时不必再藏正文，但正文同样挂上了 —— 展开那一轮时它才现形
    }
    if (cursor < roots.length) setTimeout(chunk, 0);
    else searchPrepRunning = false;
  };
  chunk();
}

/** 会话全部行（文档顺序）：在主滚动容器里按属性收，兼容 0.1.5 与 0.1.7 分组。 */
let scanRows = null;             // 一次扫描内共用的行列表（null = 扫描外，语义不变）
let scanRunningMark = null;      // 扫描开头取一次 RUNNING 标记
let scanRunningKnown = false;
function chatRows() {
  if (scanRows !== null) return scanRows;   // 扫描内复用同一次列表
  if (rowsCache !== null) return rowsCache;                 // D2b2：observer 增量维护的行索引（TURN 扫描与帧路径共用）
  const scope = chatScope();   // 不回退 document
  return indexRows(Array.from(scope.querySelectorAll(ROW)));
}
/** 重建行索引（唯一来源）：rowsCache 同身份 + 成员表 + 行下标 + turnsCache + newestUser；FULL/移除后调用。 */
function indexRows(rows) {
  rowsCache = rows; rowsCacheSet = new Set(rows); rowsIndexCache = new Map();
  const map = new Map(); let newestUser = null;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]; rowsIndexCache.set(row, i);
    const turn = row.getAttribute("data-chat-turn") || "0";
    let bucket = map.get(turn); if (bucket === undefined) { bucket = []; map.set(turn, bucket); }
    bucket.push(row);
    if (rowKind(row) === "user") newestUser = row;
  }
  turnsCache = { rows, map }; newestUserCache = newestUser; pinRowsSet = null;   // pin 成员表随行索引重建（FULL 重算）
  if (rows.length) lastRowSeen = rows[rows.length - 1];     // 供帧路径做缓存校验：省掉每帧一次全文档查询
  return rows;
}
/** 行索引句柄作废（下次 chatRows 全树重建；TURN needFull 会升 FULL）。 */
function resetRowIndexes() { rowsCache = null; rowsCacheSet = null; rowsIndexCache = null; turnsCache = null; newestUserCache = null; pinRowsSet = null; }
function docOrderAfter(a, b) {
  if (typeof b.compareDocumentPosition === "function") return (b.compareDocumentPosition(a) & 4) !== 0;   // DOCUMENT_POSITION_FOLLOWING
  const pa = []; const pb = [];
  for (let n = a; n !== null && n !== undefined; n = n.parentElement) pa.push(n);
  for (let n = b; n !== null && n !== undefined; n = n.parentElement) pb.push(n);
  let i = pa.length - 1; let j = pb.length - 1;
  while (i >= 0 && j >= 0 && pa[i] === pb[j]) { i -= 1; j -= 1; }
  if (i < 0 || j < 0) return false;                       // 祖先/同一节点：判不了 ⇒ 保守失败
  const ca = pa[i]; const cb = pb[j]; const par = ca === undefined ? undefined : ca.parentElement;
  if (par === null || par === undefined || cb.parentElement !== par) return false;
  const ia = Array.prototype.indexOf.call(par.children, ca); const ib = Array.prototype.indexOf.call(par.children, cb);
  return ia >= 0 && ib >= 0 && ia > ib;
}
/** rowsCache 增量：删除在缓存内、新增在末行后且不重复才成功；异常 ⇒ 回退全树。 */
function updateRowsCache(addedRows, removedRows) {
  if (rowsCache === null) return;                           // 还没建缓存：等下一次全树查询
  if (rowsIndexCache === null || turnsCache === null || turnsCache.rows !== rowsCache) { resetRowIndexes(); return; }   // 索引不一致：作废回退全树
  try {
    if (removedRows.length !== 0) {
      let hit = false;
      for (const row of removedRows) if (rowsCacheSet.has(row)) { rowsCacheSet.delete(row); hit = true; }
      if (hit) indexRows(rowsCache.filter((row) => rowsCacheSet.has(row)));   // 移除后重建索引（移除少，成本可接受）
    }
    if (addedRows.length !== 0) {
      const scope = chatScope();
      const fresh = [];
      const seen = new Set();
      for (const row of addedRows) {
        if (seen.has(row)) continue;                                                                   // 同一行可能出现在多条记录里
        seen.add(row);
        if (!row.isConnected || !scope.contains(row)) continue;                                        // foreign/断连：不是我方的行，跳过
        if (rowsCacheSet.has(row)) { resetRowIndexes(); return; }                                      // 已存在（移动/重排）⇒ 作废
        fresh.push(row);
      }
      if (fresh.length !== 0) {
        fresh.sort((x, y) => (docOrderAfter(x, y) ? 1 : (docOrderAfter(y, x) ? -1 : 0)));   // 本批内部按文档序
        const tail = rowsCache.length !== 0 ? rowsCache[rowsCache.length - 1] : null;
        if (tail !== null && !docOrderAfter(fresh[0], tail)) { rowsCache = null; rowsCacheSet = null; return; }   // 不在末行之后：可能中间插入 ⇒ 作废（rowsCache=null ⇒ 下次 FULL 重建含 turnsCache/pin）
        for (const row of fresh) {
          rowsCache.push(row); rowsCacheSet.add(row); rowsIndexCache.set(row, rowsCache.length - 1);
          const turn = row.getAttribute("data-chat-turn") || "0";
          let bucket = turnsCache.map.get(turn); if (bucket === undefined) { bucket = []; turnsCache.map.set(turn, bucket); }
          bucket.push(row);
          if (rowKind(row) === "user") newestUserCache = row;   // F3：newestUser 同遍维护
        }
        lastRowSeen = fresh[fresh.length - 1];
      }
    }
  } catch { resetRowIndexes(); }
}
/** 本轮是否跑完：官方在 turn/end 后给 tail 行加 data-actions-reveal，比流式/工具状态稳。 */
const tailEls = new Map();   // turn → tail 元素缓存（断开/切会话即重查，免每次全树 querySelector）
function turnClosed(turn) {
  if (turn === null || turn === undefined || turn === "") return false;
  // 作用域必须跟折叠/滚动一致：右栏子代理会话轮号也从 1 起，document 上那条 tail 未必属于本会话。
  let tail = tailEls.get(turn);
  if (tail === undefined || !tail.isConnected) {
    if (tailMissing.has(String(turn))) return false;   // 负缓存：上次已确认没有 tail（新增 tail 时 observer 会删缓存）
    tail = chatScope().querySelector(turnTailSel(turn));
    if (tail !== null) tailEls.set(turn, tail); else tailMissing.add(String(turn));
  }
  return tail !== null && tail.hasAttribute("data-actions-reveal");
}
/** 本轮正式回答行 = 最后一个「有正文」的 assistant-step（0.1.7 把 step 拆成 reasoning/response，
 *  只看最后一行未必落在正文上）；按轮次 memo，syncTurns 与 syncTextWindows 共用。 */
let answerRowCache = new Map();
const chipEls = new Map();        // turn → 折叠条元素（免每轮 flow.querySelector；断开即当没有）
const assistantRowsCache = new WeakMap();   // turnRows → assistant-step 行（syncTurns/syncTextWindows 共用）
function assistantRowsOf(turnRows) {
  let v = assistantRowsCache.get(turnRows);
  if (v === undefined) { v = turnRows.filter((row) => rowKind(row) === "assistant-step"); assistantRowsCache.set(turnRows, v); }
  return v;
}
function answerRowOf(turnRows) {
  const key = turnRows.length ? turnRows[0].getAttribute("data-chat-turn") : null;
  if (key !== null && answerRowCache.has(key)) return answerRowCache.get(key);
  let answerRow = null;   // 末行方向的第一个 assistant-step = 最后一个 assistant-step（无正文时的兜底）
  for (let i = turnRows.length - 1; i >= 0; i -= 1) {
    const row = turnRows[i];
    if (rowKind(row) !== "assistant-step") continue;
    if (answerRow === null) answerRow = row;
    if (hasText(row)) { answerRow = row; break; }
  }
  if (key !== null) answerRowCache.set(key, answerRow);
  return answerRow;
}
function collectTurns() {
  const rows = chatRows();
  let turns = turnsCache !== null && turnsCache.rows === rows ? turnsCache.map : null;   // F3：与 rowsCache 同身份的 turnsCache，O(1) 复用
  if (turns === null) {   // 身份不一致（兜底）：重建并同步索引缓存，下一次扫描直接复用
    turns = new Map(); let newestUser = null;
    for (const row of rows) {
      const turn = row.getAttribute("data-chat-turn") || "0";
      let bucket = turns.get(turn); if (bucket === undefined) { bucket = []; turns.set(turn, bucket); }
      bucket.push(row);
      if (rowKind(row) === "user") newestUser = row;
    }
    turnsCache = { rows, map: turns }; newestUserCache = newestUser;
  }
  // 运行中那一轮 = 带运行标记的行所属的轮次（0.1.7 会往末尾补 tail/收尾行，其 data-chat-turn 未必是运行轮）。
  const mark = scanRunningKnown ? scanRunningMark : chatScope().querySelector(RUNNING);   // 扫描内复用开头那次 RUNNING 查询
  const markRow = mark && mark.closest ? mark.closest(ROW) : null;
  const runningTurn = markRow ? markRow.getAttribute("data-chat-turn") : null;
  let lastTurn = null;   // 末尾无 turn 的行（触发行/第三方卡）不遮住最近轮次，否则 openLastTurn 会误判跑完
  for (let i = rows.length - 1; i >= 0; i -= 1) { const t = rows[i].getAttribute("data-chat-turn"); if (t !== null && t !== "") { lastTurn = t; break; } }
  return { rows, turns, lastTurn, runningTurn };
}

function syncTurns(flow, running, collected, scope = SCOPE.FULL) {
  const { turns, lastTurn, runningTurn } = collected || collectTurns();
  const animate = state.animations !== false && allowAnim;
  // 批量折叠收集到整个扫描这一层：foldBatch 每次要读一遍 + flush 一遍布局，逐轮调用 = 每轮两遍（18 轮 36 遍）。
  const toFoldAll = [];
  const toUnfoldAll = [];
  const thinkFoldsAll = [];
    let forgeBody = null;      // 本轮答案行的正文（写头所在），锻打火星挂它
  for (const [turn, turnRows] of turns) {
    // TURN 扫描只处理运行轮（+协调中的 settleTurn）：其它轮本批没有变化。
    if (scope === SCOPE.TURN) {
      const runTurn = String(runningTurn === null || runningTurn === undefined ? lastTurn : runningTurn);
      if (String(turn) !== runTurn && !(settleTurn !== null && String(turn) === String(settleTurn))) continue;
    }
    const isRunningTurn = running && turn === (runningTurn === null || runningTurn === undefined ? lastTurn : runningTurn);
    const manual = manualState.get(turn);
    // D2b1 运行轮快路径：运行中的轮不自动折叠，跳过 foldable 构建与逐行决策；残留折行交回慢路径。
    if (isRunningTurn && manual !== "fold" && !turnRows.some((row) => row.hasAttribute("data-dshsf-folded"))) {
      const answerRow = answerRowOf(turnRows);
      if (answerRow) forgeBody = answerRow;
      const cachedChip = chipEls.get(turn);
      if (cachedChip && cachedChip.isConnected) { cachedChip.remove(); chipEls.delete(turn); }
      continue;
    }
    const answerRow = answerRowOf(turnRows);
    // 锻打锚点用整行（flowItem 一轮内稳定），不用会随 React 重渲染换掉的段落，否则火星要等下次扫描（看着像闪）。
    if (isRunningTurn && answerRow) forgeBody = answerRow;
    // 可折叠候选：过程行（答案行 / 独立行除外；按设置保留穿插正文行）
    const foldableSet = new Set();
    const foldable = turnRows.filter((row) => {
      if (!row.hasAttribute("data-chat-turn")) return false;   // 无轮次自定义节点（第三方图片卡）不折（#5）
      const qKind = rowKind(row);   // 提问开关覆盖两个节点：提问工具卡(tool-call + data-tool) 与 回复节点(kind question-reply / user-question-reply)
      if (row === answerRow || INDEPENDENT.has(qKind) || (state.keepUserQuestions === true && (qKind === "question-reply" || qKind === "user-question-reply" || rowHasQCard(row)))) return false;
      if (state.keepInterleavedText !== false && rowKind(row) === "assistant-step" && hasText(row)) return false;
      if (settleArm !== null && String(turn) === String(settleArm.turn)) return false;   // 等待起滑期排除出可折集
      if (foldHold.has(String(turn))) return false;
      foldableSet.add(row);
      return true;
    });
    const settling = settleTurn !== null && String(turn) === String(settleTurn);   // 正在协调的那一轮：折叠压到滑完
    const shouldFold = !settling && (manual === "fold"
      || (manual !== "open" && !isRunningTurn && (state.foldHistory !== false || running)));
    let folded = 0;
    let thinks = 0;      // 折起来的思考段数
    let tools = 0;       // 折起来的工具调用数
    for (const row of turnRows) {
      const fold = shouldFold && foldableSet.has(row);
      const isFolded = row.hasAttribute("data-dshsf-folded");
      if (fold === isFolded) {
        if (fold && !isSkipped(row)) skipSoon(row);
        if (!row.hasAttribute("data-dshsf-row")) row.setAttribute("data-dshsf-row", "");
      } else if (fold) toFoldAll.push(row);
      else toUnfoldAll.push(row);
      if (fold) {
        folded += 1;
        thinks += countCards(row, THINK);
        tools += countCards(row, TOOL_CARD);
      }
      // 非运行中的轮次：思考回到一行摘要（我只收自己展开的那些）；已折/将被折的行不查 THINK，展开时再收
      if (!fold && !isRunningTurn && rowKind(row) === "assistant-step") {
        for (const root of row.querySelectorAll(THINK)) {
          // 行没被折掉时，里面的思考也得跟着收：折叠状态下连一行摘要都不该露头；手动展开时还原成可点摘要。
          if (!fold) {
            if (shouldFold) thinkFoldsAll.push(root);   // 收集起来批量折：逐个折 = 每个 2 次强制重排
            else applyFold(root, false, animate);
          }
          if (!thinkOpen(root)) { delete root.dataset.dshsfAuto; continue; }
          if (closeBudget <= 0) { busyWork = true; break; }
          if (closeThink(root)) closeBudget -= 1;
        }
      }
    }
    // 折叠条：有可折叠内容就给，位置固定在该轮过程的最上面
    const chipId = "dshsf-chip-" + turn;
    const cachedChip = chipEls.get(turn);
    const existing = cachedChip && cachedChip.isConnected ? cachedChip : null;   // 查索引，不再每轮 querySelector
    // 运行中的轮次不给折叠条（用户手动折过的例外 —— 否则没有入口再展开）
    if (foldable.length === 0 || (isRunningTurn && manual !== "fold")) { if (existing) { existing.remove(); chipEls.delete(turn); } continue; }
    let chip = existing;
    if (!chip) {
      chip = document.createElement("button");
      chip.type = "button";
      chip.id = chipId;
      chip.dataset.dshsfChip = turn;
      chipEls.set(turn, chip);
      chip.addEventListener("click", () => {
        const anyFolded = Array.from(flow.querySelectorAll("[data-dshsf-folded]")).some((r) => (r.getAttribute("data-chat-turn") || "0") === turn);   // 兜底：无轮次残留行归 turn "0"（#5）
        setManual(turn, anyFolded ? "open" : "fold");
        allowAnim = true;
        hold();                                            // 我方定位：取回写权（官方贴底写不再拖我们），位置交给 anchorDuring
        const before = chip.getBoundingClientRect().top;
        try { scan(); } catch {}   // 调用点兜底
        anchorDuring(chip, before, 500);
      });
    }
    const anchor = turnRows.find((row) => !INDEPENDENT.has(rowKind(row))) || turnRows[0];
    if (anchor && chip.nextElementSibling !== anchor && anchor.parentElement) anchor.parentElement.insertBefore(chip, anchor);
    const summary = [];
    if (thinks > 0) summary.push(thinks + " 轮思考");
    if (tools > 0) summary.push(tools + " 次工具调用");
    const label = folded > 0
      ? "已折叠 " + (summary.length ? summary.join(" · ") : folded + " 行") + " · 点击展开"
      : "收起本轮过程";
    if (chip.textContent !== label) chip.textContent = label;   // 没变就别写：textContent 赋值是一次真实 DOM 变更
  }
  readAnswerRow = forgeBody;   // 读正文模式：本轮正文行（不运行 = null）
  sparks.forge(forgeBody);                               // 只有运行中才有写头；跑完自动撒手（火星烧完即摘画布）
  if (toFoldAll.length > 0 || thinkFoldsAll.length > 0 || toUnfoldAll.length > 0) clearFoldTimers();   // 新一轮决策 ⇒ 作废未播完的批次
  foldBatch(toFoldAll, animate);                         // 行：读一遍 + 一次 flush，然后从下往上每 3 行错峰收
  foldBatch(thinkFoldsAll, animate);                     // 行内思考摘要：同一套节奏（单独一组）
  unfoldBatch(toUnfoldAll, animate);                     // 行：从上往下每 3 行错峰展（跨 ≥2 轮或超护栏才瞬时）
}

/* 被点行钉原位置：必须同步补（等 rAF 会闪一帧），三处补偿 anchorSync/RO/逐帧（CSS 340ms），期间关滚动锚定。 */
let anchorCtl = null;   // { el, top, until, scroller, prevAnchor, announced }
let anchorRO = null;    // 布局一变就补：RO 回调在 layout 之后、paint 之前，正好压住官方那个吸底跳转
function anchorStop() {
  if (!anchorCtl) return;
  try { anchorCtl.scroller.style.overflowAnchor = anchorCtl.prevAnchor || ""; } catch {}
  try { if (anchorRO) anchorRO.disconnect(); } catch {}
  anchorCtl = null;
}
function anchorSync() {
  if (state.mode !== "fold") return false;   // 官方档：锚定补偿零写（R3）
  try {
    if (!anchorCtl) return false;
    const { el, scroller } = anchorCtl;
    if (performance.now() > anchorCtl.until || !el.isConnected) { anchorStop(); return false; }
    if (navActive) return false;   // 我方一次性导航期间位置由滑行律独占：锚定补偿不插写
    const delta = el.getBoundingClientRect().top - anchorCtl.top;
    if (delta === 0) return false;
    writeTop(scroller, scroller.scrollTop + delta, undefined, "anchor");   // 锚定补偿是我方写入（ownWrite）⇒ 吸收器放行
    anchorCtl.top = el.getBoundingClientRect().top;
    if (!anchorCtl.announced) {
      anchorCtl.announced = true;
      try { scroller.dispatchEvent(new Event("scroll", { bubbles: true })); } catch {}
    }
    return true;
  } catch (err) { return false; }
}
function anchorDuring(node, before, ms) {
  const scroller = mainScroller();
  if (!scroller) return;
  anchorStop();
  anchorCtl = { el: node, top: before, until: performance.now() + ms, scroller, prevAnchor: scroller.style.overflowAnchor, announced: false };
  try { scroller.style.overflowAnchor = "none"; } catch {}
  try {
    if (!anchorRO) anchorRO = new ResizeObserver(() => anchorSync());
    anchorRO.disconnect();
    anchorRO.observe(node);
    const flow = chatScope();
    if (flow && flow !== document) anchorRO.observe(flow.firstElementChild || flow);
  } catch { /* 没有 ResizeObserver 就退回 rAF 逐帧补 */ }
  anchorSync();
  const step = () => {
    if (!anchorCtl || anchorCtl.el !== node) return;          // 已被新的锚定取代
    anchorSync();
    if (anchorCtl && performance.now() < anchorCtl.until) requestAnimationFrame(step);   // anchorSync 可能已自停
    else anchorStop();
  };
  requestAnimationFrame(step);
}
/* 读者态原生锚定：读者持写权期间位置基准交给浏览器（scroll anchoring），交回写权/官方档/容器消失即摘属性。 */
let readerAnchorEl = null;   // 已开原生锚定的主容器
let resetFromTail = false;   // 切会话/容器丢失前本在跟尾：reset 窗口不挂原生锚定（免得加载中的布局变化被浏览器锚定演成「先上后下」）
function syncNativeAnchor() {
  const want = state.mode === "fold" && writer === WRITER_READER && !resetFromTail ? followScroller : null;
  if (readerAnchorEl !== null && readerAnchorEl !== want) { readerAnchorEl.removeAttribute("data-dshsf-anchor"); readerAnchorEl = null; }
  if (want !== null && readerAnchorEl === null) { want.setAttribute("data-dshsf-anchor", ""); readerAnchorEl = want; }
}
/** 我方长高时继续贴底：官方按 floor-top<=25 判 isAtBottom；位置被外部动过立即撒手。 */
const ANIM_BUDGET = 3;    // 一次扫描最多播几个"高度动画"：加载/切会话/收尾这类批量场景直接切，播放反而看不清
const FOLD_CHUNK = 3;         // 节奏：一组 3 行（收起从最下往上一组；展开从最上往下一组，用户指定对称）
const FOLD_CHUNK_MS = 70;     // 每组之间的错峰间隔：让"滚着收/滚着展"看得出来
const FOLD_STAGGER_BUDGET_MS = 2000;   // **护栏**（只对单轮）：ceil(rows/3)*FOLD_CHUNK_MS 超过它就瞬时 —— 防极端大单轮拖太久，不是主判据
/** 批量收/展的"瞬时"按场景：跨 ≥2 轮 ⇒ 瞬时；单轮一律错峰（仅超时长护栏时瞬时）。 */
function foldIsInstant(targets) {
  const turns = new Set();
  for (const el of targets) {
    const owner = el.closest && el.closest(ROW) ? el.closest(ROW) : el;
    const t = owner.getAttribute ? owner.getAttribute("data-chat-turn") : null;
    turns.add(t === null || t === undefined ? "0" : t);
    if (turns.size >= 2) return true;
  }
  return Math.ceil(targets.length / FOLD_CHUNK) * FOLD_CHUNK_MS > FOLD_STAGGER_BUDGET_MS;
}
/** 批量展开（foldBatch 对称、方向相反，从上往下 3 行一组）；不消耗 animBudget，clearFoldTimers 作废。 */
function unfoldBatch(rows, animate) {
  const targets = rows.filter((row) => row.hasAttribute("data-dshsf-folded"));
  if (targets.length === 0) return;
  if (!animate || foldIsInstant(targets)) { for (const row of targets) applyFold(row, false, false); return; }
  for (let start = 0; start < targets.length; start += FOLD_CHUNK) {   // 从上往下一组组展
    const chunk = targets.slice(start, start + FOLD_CHUNK);
    const delay = Math.floor(start / FOLD_CHUNK) * FOLD_CHUNK_MS;
    const run = () => { for (const row of chunk) unfoldRowAnimated(row); };
    if (delay === 0) run();
    else foldTimers.push(setTimeout(run, delay));
  }
}
let foldTimers = [], foldStaged = [];          // 错峰定时器（新一轮决策时作废）；foldStaged = 已写起点、未 folded 的行
let animBudget = ANIM_BUDGET;
const autoThinks = new Set();   // 我方自动展开过的思考根（只有它们需要"被取代后折回"）
const autoTools = new Set();    // 同上，工具卡
let moveCount = 0;        // 帧循环真正推进过多少帧（bootOver 判据）
let tickCount = 0;        // 帧循环跑过多少次（navIntent 判据）
/* 写权/目标两个独立状态量；交出写权两个入口（读者输入/会话边界）。 */
const WRITER_US = "us";
const WRITER_READER = "reader";
let writer = WRITER_US;
let goalKind = "tail";       // "tail" | "element" | "position" | "none"
let goalEl = null;           // element 目标（节点）
let goalPos = 0;             // position 目标（px）
const mainVel = newVel();    // 主容器的速度状态（vFeed/vChase/prev 各一份，唯一状态量）
let navActive = false;       // 一次性导航进行中：不设追赶速度上限，SETTLE_MAX_MS 兜底
let navUntil = 0;
let navWatchdog = 0;         // 一次性导航的有界终止看门狗（帧循环已停时也能收口；不新增 rAF 空转）
let navProgressAt = 0;       // 最近一次"导航确实推进"的时刻（performance.now）
let navBudgetMs = 0;
let navStallSince = 0;       // 首次进入长顿续期的时刻（0 = 不在长顿；performance.now 单调递增，直接当有界判据）
let navRecheck = null;       // element 到位后的有界观察窗口 { el, until, left, lastAt }
const NAV_STALL_MS = 1200;   // 看门狗判定"期间零进展"的宽限（有推进就续期；取 1.2s 以免慢帧/GC 误杀正常滑行）
// 到位后有界观察 2s（帧驱动，到期零 rAF）：覆盖迟到落版，上限 4 次、间隔 ≥100ms。
const NAV_WATCH_MS = 2000;
const NAV_WATCH_MAX = 4;
const NAV_WATCH_MIN_GAP_MS = 100;
// 窗口期每 2 帧复算一次 rect（检测延迟 ≤1 帧，min-gap 仍 100ms）；rect 读减半。
const NAV_OBSERVE_EVERY = 2;
let followWrote = null;      // 我方最后写下的位置：吸收时恢复它，也用来分辨 scroll 是否我方造成
let followScroller = null;
let releaseReason = null;
let readerTop = -1, readerFloor = -1, clampTop = -1;   // 读者上次观察到的位置/floor；clampTop=折叠收缩钳位时的位置（-1=无）
let rearmBlockTop = -1;      // #8 交权位置：没真的动过前「落末端」不许接回（按下即拖/上滚的位移下一帧才到）
let rearmBlockUntil = 0;     // 闩到期：0=无，Infinity=中键，REARM_BAR=滚动条到抬指，其它=定时解
let rearmRestore = 0;        // 交权时在跟尾（1/2；2=向上输入 25px 采样）：到期按通道判是否接回（中途轻点只解闩）
const REARM_BAR = 1e15;      // 滚动条闩常驻标记：按住可能停很久再拖，只有 pointerup/pointercancel 才解
/* ---- navIntent：真实输入给"下一笔外来写"的单笔分类位（click/keydown 置位，消费/两帧过期即清；
 * 只做导航 vs 保位分类，不参与是否跟随的门控）。 */
let navIntentUntil = -1;
/* ---- 几何信号：基线取上一帧 (st0, sh0)；compensated = |(st1-st0) - (sh1-sh0)| <= 2
 * （位置变化完全由内容高度解释 ⇒ 视口内容没动）；与输入位取或。 */
let baseSt = -1;
let baseSh = -1;
const hasNavIntent = () => tickCount <= navIntentUntil;
const clearNavIntent = () => { navIntentUntil = -1; };
function noteNavIntent() { navIntentUntil = tickCount + 2; ensureTickLoop(); }
function onNavIntentInput(event) {
  try {
    if (synthetic || !(event && (event.type === "click" || event.type === "keydown"))) return;
    const target = event.target;
    if (target instanceof Element && target.closest("input, textarea, [contenteditable]")) return;
    // 真实点击/按键 ⇒ 搜索闩解除：放在"输入分类"之后，且排除 Ctrl+F 自身（与监听器注册顺序无关）
    if (!((event.ctrlKey || event.metaKey) && (event.key === "f" || event.key === "F"))) searchHold = false;
    noteNavIntent();
  } catch {}
}
const prefersReduced = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
/** 唯一交出写权出口（读者真实输入 / 会话边界各一个调用点）。 */
function release(reason) {
  enterAbortAll();
  navRecheck = null;                                 // 读者接管 ⇒ 未决复算作废
  clearSettle("reader");                             // 读者接管：协调作废（不许把折叠压在别人的滚动上）
  anchorStop();   // 交权即停锚
  clearNavIntent();                                  // 交权：这笔输入由读者接手，不再算导航意图
  autoTail = false; readerTop = -1; readerFloor = -1; clampTop = -1;   // 用户/边界接管 ⇒ 取消自动回尾
  tailWant = -1;                                     // 跟随目标低通作废（下次从当前 floor 重新对齐）
  if (reason === "reset") { if (writer === WRITER_US && goalKind === "tail") resetFromTail = true; qCardHold = true; if (qCardLiftTimer) { clearTimeout(qCardLiftTimer); qCardLiftTimer = 0; } }
  else { resetFromTail = false; if (qCardHold || qCardDeferred) liftQCardGate(); }
  if (writer === WRITER_READER) { releaseReason = reason; syncNativeAnchor(); return; }   // 已是读者位，不重复翻（仍同步锚定：换容器后新容器要拿到属性）
  writer = WRITER_READER;
  goalKind = "none"; goalEl = null; navActive = false;
  releaseReason = reason;
  syncNativeAnchor();
}
/** 唯一取回写权出口（读者落到末端 / 点回底 / 会话边界）：目标回到尾。 */
function rearm() {
  followVel = 0;
  if (searchHold) return;                       // Ctrl+F 期间零程序化写：不接回跟尾
  if (qCardHold || qCardDeferred) liftQCardGate();
  autoTail = false;                             // 接回跟尾（或已在跟尾）⇒ 自动回尾标记消费完
  if (writer === WRITER_US && goalKind === "tail") return;
  if (rearmBlockTop >= 0) { if (performance.now() < rearmBlockUntil) return; rearmBlockTop = -1; rearmRestore = 0; }   // #8
  resetVel(mainVel);                                 // 目标换人：前馈/追赶速度复位
  clearNavIntent();
  tailWant = -1;
  const sc = mainScroller();
  writer = WRITER_US; goalKind = "tail"; goalEl = null; navActive = false; releaseReason = null;
  resetFromTail = false;
  navRecheck = null;                                 // 接回跟尾 ⇒ 未决复算作废
  if (settleTurn !== null) { settleTurn = null;      // 接回跟尾 ⇒ 协调闩锁当帧作废
    settleUntil = 0; }
  followWrote = sc === null ? null : sc.scrollTop;   // 基准 = 当前位置：陈旧坐标不许参与吸收时的恢复
  syncNativeAnchor();
}
/* 我方导航：取回写权、只换目标。spec={kind:"tail"|"element"|"position",el?,px?,instant?}；instant 仅用户发起一次性导航且 reduced-motion 时真瞬跳。 */
function navigate(spec) {
  enterAbortAll();
  navRecheck = null;                                 // 显式新导航作废未决复算
  if (qCardHold || qCardDeferred) liftQCardGate();
  autoTail = false;                                  // 以显式导航为准；settle 自发导航会重新登记
  writer = WRITER_US;
  resetFromTail = false;
  syncNativeAnchor();
  { const sc = mainScroller(); followWrote = sc === null ? null : sc.scrollTop; }   // 基准 = 当前位置（同 rearm 不变式：陈旧坐标不得参与吸收恢复）
  clearNavIntent();                                  // 我方已自己完成这次导航：输入意图用掉了
  if (settleTurn !== null) clearSettle("nav");        // 滑行途中被新导航取代 ⇒ 当帧作废协调（该轮立刻折）
  rearmBlockTop = -1; rearmBlockUntil = 0; rearmRestore = 0;
  tailWant = -1;                                     // 一次性导航：目标静止，不走低通
  resetVel(mainVel);
  goalKind = spec && spec.kind ? spec.kind : "tail";
  goalEl = spec && spec.el ? spec.el : null;
  goalPos = spec && Number.isFinite(spec.px) ? spec.px : 0;
  navActive = true;
  navUntil = 0;                                      // 0 = 还没武装：第一帧按真实剩余距离算预算（见 mainFollowTick）
  releaseReason = null;
  if (goalKind === "tail") { try { document.documentElement.removeAttribute("data-dshsf-jumpgate"); } catch {} }
  if (spec && spec.instant && prefersReduced()) {
    const sc = mainScroller();
    const floor = sc === null ? 0 : Math.max(0, sc.scrollHeight - sc.clientHeight);
    let want = null;
    if (goalKind === "tail") want = floor;
    else if (goalKind === "position") want = Math.max(0, Math.min(floor, goalPos));
    else if (goalKind === "element" && goalEl !== null && goalEl.isConnected) want = Math.max(0, Math.min(floor, viewTop(sc, goalEl) - SETTLE_PAD));
    if (sc !== null && want !== null) {          // 无障碍：不做多帧运动，直接到位
      writeTop(sc, want, undefined, "nav-instant");
      navActive = false;
      if (goalKind === "element" || goalKind === "position") { goalEl = null; goalKind = "none"; }
    else tailWant = -1;                              // 一次性回底到位 ⇒ 跟随目标从当前 floor 重新对齐
    }
  }
  if (navActive) {                                   // 给一次性导航装有界看门狗（零步停机时由它收口）
    navProgressAt = performance.now(); navStallSince = 0;
    const sc = mainScroller();
    const floor = sc === null ? 0 : Math.max(0, sc.scrollHeight - sc.clientHeight);
    let dist = 0;
    if (sc !== null) {
      if (goalKind === "tail") dist = Math.abs(floor - sc.scrollTop);
      else if (goalKind === "position") dist = Math.abs(Math.max(0, Math.min(floor, goalPos)) - sc.scrollTop);
      else if (goalKind === "element" && goalEl !== null && goalEl.isConnected) dist = Math.abs(Math.max(0, Math.min(floor, viewTop(sc, goalEl) - SETTLE_PAD)) - sc.scrollTop);
    }
    navBudgetMs = navBudget(dist) + NAV_STALL_MS;
    armNavWatchdog(navBudgetMs);
  } else { clearTimeout(navWatchdog); navWatchdog = 0; }
  ensureTickLoop();
}
/** 我方定位、但位置由锚定补偿自己写（展开/收起 / Ctrl+F）：取回写权、不设我方目标。 */
function hold() {
  autoTail = false;                                  // 用户点开折叠/部件 = 主动定位，不自动回尾
  enterAbortAll();                                   // 主动定位：在途入场立即完成到自然高
  if (qCardHold || qCardDeferred) liftQCardGate();
  writer = WRITER_US; goalKind = "none"; goalEl = null; navActive = false; releaseReason = null;
  navRecheck = null;                                 // 锚定期间未决复算作废
  { const sc = mainScroller(); followWrote = sc === null ? null : sc.scrollTop; }   // 基准 = 当前位置（与 rearm 同一条不变式）
  clearNavIntent();
  resetFromTail = false;
  syncNativeAnchor();
  settleTimeout();   // 手动接管 ⇒ 协调永不完成（goal=none 后不再评 settleUntil），走共享兜底出口
  tailWant = -1;
  resetVel(mainVel);                                 // 目标换人：速度复位
  rearmBlockTop = -1; rearmBlockUntil = 0; rearmRestore = 0;
  ensureTickLoop();
}
/** reader 释放的唯一入口：真实输入（滚轮/触摸/翻页键/滚动条），没有意图窗和超时；翻页键只看焦点不在输入控件。 */
function noteScrollIntent(event) {
  try {
    if (event && event.type === "keydown") {
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, [contenteditable]")) return;
      if (!/^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| )$/.test(event.key)) return;
    } else if (event && event.target instanceof Node) {
      const target = event.target;
      // delta 全 0 的 wheel 不是滚动；字段缺失的合成事件沿用旧行为
      const dy = Number(event.deltaY), dx = Number(event.deltaX);
      const hasDelta = Number.isFinite(dy) && Number.isFinite(dx);
      if (event.type === "wheel" && hasDelta && !(dy || dx)) return;
      // 内部嵌套滚动体能滚就不算主容器意图；到边界才落到 reader。touch/无 delta/横向 wheel 方向不可知，维持早退。
      const nested = target instanceof Element ? target.closest(NESTED_SCROLL) : null;
      if (nested !== null) {
        const box = nestedScrollBox(target, nested);   // 命中的是不可滚滚的包装层 ⇒ 不是主容器意图（维持早退）
        if (box === null) return;
        const canScroll = event.type === "wheel" && hasDelta && dy !== 0
          && (dy < 0 ? box.scrollTop > 0.5 : box.scrollHeight - box.clientHeight - box.scrollTop > 0.5);
        if (canScroll || event.type !== "wheel" || !hasDelta || dy === 0) return;
      }
      const sc = mainScroller();
      if (sc !== null && target !== sc && !sc.contains(target)) return;   // 主容器之外的（侧栏等）不是它
    }
    searchHold = false;    // 通过输入分类 ⇒ 真实页面输入（滚轮/触摸/翻页键）：搜索闩解除；其它输入不解
    const sc = mainScroller();
    if (sc === null) return;
    const wasFollowing = writer === WRITER_US && goalKind === "tail";   // 交权前的状态：到期恢复只看它 + 位置有没有动
    release("reader");
    const type = event ? event.type : "";
    const middle = (type === "pointerdown" || type === "mousedown") && event.button === 1;
    const bar = type === "pointerdown" && event.target === sc;   // 滚动条：按住可能停很久才拖 ⇒ 常驻到抬指
    const touch = type === "touchstart";
    const up = type === "wheel" ? Number(event.deltaY) < 0 : type === "keydown" && /^(ArrowUp|PageUp|Home)$/.test(event.key);
    rearmBlockTop = middle || bar || touch ? sc.scrollTop : -1;   // #8 按下即拖先设闩；向上见下
    rearmBlockUntil = middle ? Infinity : bar ? REARM_BAR : touch ? performance.now() + 400 : 0;
    rearmRestore = rearmBlockTop >= 0 && wasFollowing ? 1 : 0;   // 到期恢复按交权时的状态判，不看 floor（流式中 floor 一直在涨）
    if (up) { rearmBlockTop = sc.scrollTop; rearmBlockUntil = performance.now() + 500; rearmRestore = wasFollowing ? 2 : 0; }   // 向上输入：500ms 采样窗（2=25px）
    ensureTickLoop();
  } catch {}
}
/** 点在滚动条上时事件目标就是滚动容器自身（点内容不会）。 */
function onScrollerPointerDown(event) { if (event.target === event.currentTarget) noteScrollIntent(event); }
/* 中键自动滚动（#8）：按下即交权读者（走 noteScrollIntent 唯一释放路径；左键仍 hold）。 */
function onMiddleDown(event) {
  if (!event || event.button !== 1) return;
  noteScrollIntent(event);
}
/** 滚动条按下后抬指：只解滚动条的常驻闩（点一下不拖 ⇒ 仍在底部就恢复跟随；拖了 ⇒ 位移早已解闩）。 */
function onBlockRelease() {
  if (rearmBlockUntil !== REARM_BAR) return;   // 中键常驻到位置动、触摸走 400ms 超时，都不归抬指管
  rearmBlockTop = -1; rearmBlockUntil = 0; rearmRestore = 0;
  ensureTickLoop();
}
/** 最近的"真能滚动"元素（overflowY auto|scroll）；没有 ⇒ 只是不可滚包装层。 */
function nestedScrollBox(el, root) {
  for (let node = el; node !== null; node = node.parentElement) {
    const oy = getComputedStyle(node).overflowY;
    if (oy === "auto" || oy === "scroll") return node;
    if (node === root) break;
  }
  return null;
}
/** 追赶速度上限（px/s）：设置非法就回落默认值（单一真源）。 */
function speedValue() {
  const v = Number(state.followMaxSpeed);
  if (!Number.isFinite(v) || v <= 0) return DEFAULTS.followMaxSpeed;
  return v;
}
/** 加速度上限（px/s²）：设置非法就回落默认值（单一真源）。 */
function accelValue() {
  const v = Number(state.followMaxAccel);
  if (!Number.isFinite(v) || v <= 0) return DEFAULTS.followMaxAccel;
  return v;
}
/* 新行入场：占位预算线（布局，≤R px/s 串行）+ 每行视觉（CSS，时长按行内快照，可并行）。不改跟随律/写点。 */
const ENTER_MIN = 60, ENTER_MAX = 2000, ENTER_HOLD_MS = 600, ENTER_MAX_DT = 50;
const enterQ = [];              // pending 行（已打 data-dshsf-enter，零占位隐藏）
const enterSeenK = new Set();   // 本会话已见过的 data-chat-flow-key
const enterSeenS = new Set();   // 二级行已见过的 callId
let enterSeenE = new WeakSet(); // 无 key 行的元素级 seen
let enterDirty = new WeakSet(); // 活跃行内容变更：下一帧重测高度
let enterReady = false;         // 首次 FULL 扫描 seed 完成
let enterHoldUntil = 0;         // 禁入场窗截止（performance.now）
let enterCur = null;            // 高度活跃行 {el, h, p}；同一时刻至多 1 行
const enterVis = [];            // 已启动行 {el, until, heightDone}
let followVel = 0;              // 跟尾实际速度 EMA（px/s）
const enterActive = () => enterQ.length !== 0 || enterCur !== null || enterVis.length !== 0;
function enterRemember(row) {
  const key = row.getAttribute ? row.getAttribute("data-chat-flow-key") : null;
  if (key) enterSeenK.add(key); else enterSeenE.add(row);
}
function enterGateOk() {
  return enterReady && performance.now() >= enterHoldUntil && state.mode === "fold" && state.animations !== false
    && allowAnim && !prefersReduced() && document.hidden !== true
    && writer === WRITER_US && goalKind === "tail" && !navActive;
}
function enterVisMs() {
  const v = Number(state.enterDuration);
  return Number.isFinite(v) ? Math.min(3, Math.max(0, v)) * 1000 : DEFAULTS.enterDuration * 1000;
}
function enterRate() { return Math.min(ENTER_MAX, Math.max(ENTER_MIN, Math.max(followVel, speedValue()))); }
function enterObserve(rows, added) {
  if (!rows || rows.length === 0) return;
  const gate = enterGateOk() && lastRunningTurn !== null;
  let queued = false;
  for (const row of rows) {
    if (!row || !row.getAttribute) continue;
    const own = row.getAttribute("data-chat-call-id");
    if (!row.getAttribute("data-chat-flow-key") && (own || row.hasAttribute("data-inspect-scope"))) {
      const wrap = own || row.closest("[data-subcalls]") !== null ? null : row.closest("[data-chat-call-id]");
      const skey = own ? "c:" + own : wrap ? "v:" + wrap.getAttribute("data-chat-call-id") : "";
      if (!skey || enterSeenS.has(skey)) continue;
      enterSeenS.add(skey);
      const owner = gate && row.closest(ROW);
      if (!owner || String(owner.getAttribute("data-chat-turn")) !== String(lastRunningTurn)) continue;
      if (!row.isConnected || row.closest("[data-dshsf-enter], [hidden], [data-dshsf-folded]") !== null || (added && added.has(owner))) continue;
      row.setAttribute("data-dshsf-enter", "");
      enterQ.push(row);
      queued = true;
      continue;
    }
    const key = row.getAttribute("data-chat-flow-key");
    if (key) { if (enterSeenK.has(key)) continue; enterSeenK.add(key); }
    else { if (enterSeenE.has(row)) continue; enterSeenE.add(row); }
    if (!gate) continue;
    if (rowKind(row) === "turn-trigger") continue;   // 触发行不参与行入场
    if (String(row.getAttribute("data-chat-turn")) !== String(lastRunningTurn)) continue;
    if (!row.isConnected || row.hasAttribute("hidden") || row.hasAttribute("data-chat-motion")) continue;
    if (row.hasAttribute("data-dshsf-enter")) continue;
    if (row.closest && row.closest("[data-dshsf-folded]") !== null) continue;
    row.setAttribute("data-dshsf-enter", "");
    enterQ.push(row);
    queued = true;
  }
  if (queued) ensureTickLoop();
}
function enterNoteDirty(rows) {
  if (enterCur === null || rows === null || rows === undefined) return;
  if (typeof rows.has === "function" ? rows.has(enterCur.el) : Array.prototype.indexOf.call(rows, enterCur.el) >= 0) enterDirty.add(enterCur.el);
}
function enterPrime(rows) {
  if (enterReady) return;
  if (rows) for (const row of rows) {
    if (row && row.getAttribute) enterRemember(row);
    if (row && row.querySelectorAll) enterObserve(Array.from(row.querySelectorAll(SUBS)));
  }
  enterReady = true;
}
function enterFinish(el) {
  if (!el) return;
  try {
    el.removeAttribute("data-dshsf-enter");
    el.removeAttribute("data-dshsf-enter-vis");
    el.style.removeProperty("--dshsf-emh");
    el.style.removeProperty("--dshsf-ed");
  } catch {}
  const i = enterQ.indexOf(el);
  if (i >= 0) enterQ.splice(i, 1);
  for (let j = enterVis.length - 1; j >= 0; j -= 1) if (enterVis[j].el === el) enterVis.splice(j, 1);
  if (enterCur !== null && enterCur.el === el) enterCur = null;
  enterDirty.delete(el);
}
function enterCancelRow(row) {
  if (!row || !enterActive()) return;
  if (row.hasAttribute && row.hasAttribute("data-dshsf-enter")) enterFinish(row);
  const owner = row.closest ? row.closest("[data-dshsf-enter]") : null;
  if (owner !== null) enterFinish(owner);
  if (typeof row.querySelectorAll === "function") for (const el of row.querySelectorAll("[data-dshsf-enter]")) enterFinish(el);
}
function enterAbortAll() {
  if (!enterActive()) return;
  const all = enterQ.slice();
  if (enterCur !== null) all.push(enterCur.el);
  for (const v of enterVis) all.push(v.el);
  enterQ.length = 0; enterCur = null; enterVis.length = 0;
  for (const el of all) enterFinish(el);
}
function enterReset() {
  enterAbortAll();
  enterQ.length = 0; enterVis.length = 0; enterCur = null;
  enterSeenK.clear(); enterSeenS.clear(); enterSeenE = new WeakSet(); enterDirty = new WeakSet();
  enterReady = false; followVel = 0;
  enterHoldUntil = performance.now() + ENTER_HOLD_MS;
}
function enterTick(dt) {
  if (!enterGateOk()) { enterAbortAll(); return false; }
  if (!enterActive()) return false;
  let budget = enterRate() * Math.min(dt > 0 ? dt : 0, ENTER_MAX_DT) / 1000;
  let guard = 0;
  while (guard < 200) {
    guard += 1;
    if (enterCur === null) {
      if (enterQ.length === 0) break;
      const row = enterQ.shift();
      if (!row || !row.isConnected || row.hasAttribute("hidden") || (row.closest && row.closest("[data-dshsf-folded]") !== null)) { enterFinish(row); continue; }
      enterDirty.delete(row);
      const h = row.scrollHeight;
      if (!(h >= 1)) { enterFinish(row); continue; }
      const dur = enterVisMs();
      row.style.setProperty("--dshsf-emh", "0px");
      row.style.setProperty("--dshsf-ed", dur + "ms");
      row.setAttribute("data-dshsf-enter-vis", "");
      enterVis.push({ el: row, until: performance.now() + dur, heightDone: false });
      enterCur = { el: row, h, p: 0 };
      if (budget <= 0) break;
    }
    const cur = enterCur;
    if (enterDirty.has(cur.el)) { enterDirty.delete(cur.el); try { cur.h = Math.max(cur.h, cur.el.scrollHeight); } catch {} }
    const step = Math.min(budget, Math.max(0, cur.h - cur.p));
    cur.p += step; budget -= step;
    if (cur.p >= cur.h - 0.5) {
      cur.el.style.setProperty("--dshsf-emh", "none");
      for (const v of enterVis) if (v.el === cur.el) v.heightDone = true;
      enterCur = null;
      if (budget <= 1e-9) break;
      continue;
    }
    cur.el.style.setProperty("--dshsf-emh", cur.p + "px");
    break;
  }
  const now = performance.now();
  for (let i = enterVis.length - 1; i >= 0; i -= 1) {
    const v = enterVis[i];
    if (v.heightDone && now >= v.until) enterFinish(v.el);
  }
  return enterActive();
}
function noteFollowVel(top0, top1, dt) {
  if (!(writer === WRITER_US && goalKind === "tail" && !navActive) || !(dt > 0)) { followVel = 0; return; }
  const v = Math.abs(top1 - top0) / (dt / 1000);
  followVel += (v - followVel) * (1 - Math.exp(-dt / FEED_TAU));
}
/** 每帧一次的主窗口推进：唯一写点在这条路上；目标每帧重算。 */
function mainFollowTick(dt) {
  if (!(dt > 0)) dt = 16.667;   // 首帧 dt=0（prevTs 从 0 起算）：律不推进 ⇒ 一次性导航会被判成"到位"；按 60Hz 算
  syncNativeAnchor();   // 写权/档位变化的兜底同步（各入口已同步，这里覆盖设置页切档）
  if (gateOfficialMode()) return false;   // 选官方档位
  const scroller = mainScroller();
  if (!scroller) {   // 视图卸载（切 tab）：丢绑定交权（否则官方恢复位置被吞、从 0 滑到底）
    hidePinBar();
    if (followScroller !== null) {
      followScroller.removeEventListener("scroll", onMainScroll);
      followScroller.removeEventListener("pointerdown", onScrollerPointerDown);
      followScroller = null; gutterSet = false; followWrote = null;
      release("reset");
      followVel = 0;
    }
    return false;
  }
  if (scroller !== followScroller) {
    if (followScroller) {
      followScroller.removeEventListener("scroll", onMainScroll);
      followScroller.removeEventListener("pointerdown", onScrollerPointerDown);
    }
    if (followScroller !== null) gutterSet = false;   // 换容器后重新加 stable（gutterSet 是本容器一次性闩）
    followScroller = scroller;
    bootAt = performance.now();
    takeOverSnap(scroller);
    followScroller.addEventListener("scroll", onMainScroll, { passive: true });
    followScroller.addEventListener("pointerdown", onScrollerPointerDown, { passive: true });
    followWrote = null;
    baseSt = -1; baseSh = -1;   // 换容器：几何基线作废（下一帧重新同步）
    tailWant = -1;              // 换容器：跟随目标低通作废
    rearmBlockTop = -1; rearmBlockUntil = 0; rearmRestore = 0;   // 换容器：旧容器闩/恢复意图作废（别把 reset 卡死）
    goalPos = 0; navUntil = 0; navRecheck = null; releaseReason = null; clearTimeout(navWatchdog); navWatchdog = 0;   // 换容器：目标/导航一同归零
    resetVel(mainVel);   // 换容器：速度复位
    enterReset();        // 换容器：入场队列/seen/速度全部复位 + 禁入场窗
    // 换容器=会话边界：已在末端 ⇒ rearm；否则交权只钉不跟，等落末端规则接回。
    if (scroller.scrollHeight > scroller.clientHeight && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 0.5) rearm();
    else { release("reset"); goalKind = "none"; goalEl = null; navActive = false; }
  }
  if (qCardDeferred && writer === WRITER_READER && qCardLiftTimer === 0) qCardLiftTimer = setTimeout(liftQCardGate, Q_CARD_ADOPT_MS);

  // ② 主容器几何每帧只读一次（sh/ch/top）全帧复用；写后唯一回读 top1 兜住 floor 钳位。
  const sh0 = scroller.scrollHeight;
  const ch0 = scroller.clientHeight;
  let top0 = readTop(scroller);
  frameCh = ch0; frameTop = top0;
  pinTickInner(scroller);   // 置顶条
  const floor = Math.max(0, sh0 - ch0);
  if (foldHold.size !== 0 && (writer !== WRITER_US || goalKind !== "tail")) schedule();   // 离开贴底释放
  if (writer === WRITER_READER && rearmBlockTop >= 0 && performance.now() >= rearmBlockUntil) {
    if (rearmRestore === 2) { if (floor - top0 <= NEAR_BOTTOM_PX && clampTop < 0) rearm(); else { rearmBlockTop = -1; rearmRestore = 0; rearmBlockUntil = 0; } }
    else if (rearmRestore && Math.abs(top0 - rearmBlockTop) <= 0.5) rearm(); else { rearmBlockTop = -1; rearmRestore = 0; rearmBlockUntil = 0; }   // 到期没动才接回（中途轻点只解闩）
  }
  frameToken += 1; vtStamp = frameToken; vtRect = null;   // ② viewTop 帧内 rect 缓存只在本次 tick 内有效
  if (writer === WRITER_READER) {     // 读者接管/会话恢复期：零程序化写（收尾折叠等布局变化由原生锚定补偿）
    // 接回跟尾的信号：文档可滚动且视图在末端（官方恢复到位/读者滚到底/换容器时已在底）
    const bot = readerAtBottom(scroller, floor);   // 落末端接回；折叠收缩钳位不算（reset 后按官方 nearBottom 25px）
    if (scroller.scrollHeight > scroller.clientHeight && bot) rearm();
    else if (floor === 0 && releaseReason !== "reset" && bot) rearm();   // 内容不足一屏 ⇒ floor=0 即贴底；刚换容器仍交官方恢复
    navRecheck = null;                              // 读者接管：未决复算作废（不抢输入）
    updateJumpGate(floor - top0, false);
    followVel = 0;
    if (rearmBlockUntil < REARM_BAR && performance.now() < rearmBlockUntil) return true;   // 闩未到期：保持帧循环
    return false;
  }
  if (navRecheck !== null && !navActive) {
    const rc = navRecheck;
    if (writer !== WRITER_US || !rc.el.isConnected || disposed) navRecheck = null;
    else if (performance.now() > rc.until || rc.left <= 0) navRecheck = null;   // 窗口结束：不再写、不再排帧（尾部自然停）
    else {
      rc.tick = (rc.tick === undefined ? 0 : rc.tick) + 1;
      if (rc.tick % NAV_OBSERVE_EVERY === 0) {      // 观察降频（窗口期 rect 读减到 1/NAV_OBSERVE_EVERY）
        const wantRe = Math.max(0, Math.min(floor, viewTop(scroller, rc.el) - SETTLE_PAD));
        const off = Math.abs(wantRe - top0);
        if (off > 2 && performance.now() - rc.lastAt >= NAV_WATCH_MIN_GAP_MS) {
          rc.left -= 1; rc.lastAt = performance.now();
          const auto0 = autoTail;
          navigate({ kind: "element", el: rc.el });   // navigate 内部会清 navRecheck —— 放回同一窗口/剩余次数
          autoTail = auto0;
          navRecheck = rc;
        }
      }
    }
  }
  let want = null;   // 每帧重算：tail 跟着 floor 长
  if (goalKind === "element") {
    if (goalEl === null || !goalEl.isConnected) {      // 目标丢了 ⇒ 协调作废（立刻折）
      const wasSettle = settleTurn !== null;             // 本轮提问行被重挂载 ⇒ 不放弃导航，按同一目标选择重试一次
      const retry = wasSettle ? settleTargetRow() : null;
      goalEl = null; goalKind = "none"; navActive = false;
      if (wasSettle) clearSettle("lost");
      if (retry !== null && retry.isConnected) { navigate({ kind: "element", el: retry }); if (wasSettle) autoTail = true; }
    }
    else want = Math.max(0, Math.min(floor, viewTop(scroller, goalEl) - SETTLE_PAD));
  } else if (goalKind === "position") want = Math.max(0, Math.min(floor, goalPos));
  else if (goalKind === "tail") want = navActive ? floor : smoothTail(floor, dt);   // 一次性回底导航不走低通（目标静止）；跟随才低通
  if (want === null) {   // goal=none：我方停在一个位置（导航到位/锚定中），不写
    updateJumpGate(floor - top0, false);
    followVel = 0;
    // 观察窗口开启时 goal 已是 none，但必须继续排帧（否则窗口只能被动等外部唤醒）
    return navRecheck !== null;
  }
  if (goalKind === "tail" && !navActive && releaseAtAnswerTop(scroller, want, floor, top0)) return false;   // 读正文模式：正文到顶即松手
  const gap = want - top0;
  // 一次性导航安全网：首帧按真实距离武装；到点才续期（旧版固定 1400ms 把远跳当超时）
  if (navActive) {
    if (navUntil === 0) navUntil = performance.now() + navBudget(Math.abs(gap));
    else if (performance.now() > navUntil) {
      navUntil = performance.now() + navBudget(Math.abs(gap));
    }
  }
  const vMax = navActive ? 0 : (goalKind === "tail" ? speedValue() : 0);   // 一次性导航不设追赶上限；跟随用 followMaxSpeed(px/s)

  const bootOver = moveCount > 20 || performance.now() - bootAt >= 300;
  if (bootOver && !gutterSet) { gutterSet = true; try { scroller.style.scrollbarGutter = "stable"; } catch {} }
  const moving = slide(scroller, want, dt, vMax, mainVel, top0, "main", floor);   // cur 用本帧已读值；maxHint=floor 让"未写成"的预测不再回读
  if (navActive && moving) { navProgressAt = performance.now(); navStallSince = 0; }   // 有推进就给看门狗续期
  if (settleTurn !== null && navActive && goalKind === "element" && moving) settleUntil = Math.max(settleUntil, performance.now() + SETTLE_MAX_MS);
  if (performance.now() > settleUntil || (settleTurn !== null && settleHardUntil > 0 && performance.now() > settleHardUntil)) settleTimeout();   // 兜底：超时即清（续期有硬上限）
  const top1 = readTop(scroller);   // 全帧唯一一次写后回读（浏览器按 floor 钳位，预测值不足以还原真实落点）
  frameTop = top1;
  if (foldHold.size !== 0 && goalKind === "tail" && floor - top1 <= 1) schedule();   // 追平释放
  noteFollowVel(top0, top1, dt);
  if (navActive && Math.abs(want - top1) <= 0.5) {   // 一次性导航到位（按落点判，不看 moving：dt=0 那帧不推进）：tail 保留目标（转为跟随），element/position 撤目标
    const arrivedEl = goalKind === "element" ? goalEl : null;
    navActive = false;
    if (goalKind === "element" || goalKind === "position") { goalEl = null; goalKind = "none"; }
    clearTimeout(navWatchdog); navWatchdog = 0;      // 到位 ⇒ 看门狗撤掉
    // element 到位 ⇒ 开启/延续有界观察窗口（同一目标延续 until/left/lastAt，不被自己的纠正重置）
    navRecheck = arrivedEl !== null && arrivedEl.isConnected
      ? (navRecheck !== null && navRecheck.el === arrivedEl
          ? { el: arrivedEl, until: navRecheck.until, left: navRecheck.left, lastAt: navRecheck.lastAt, tick: navRecheck.tick }
          : { el: arrivedEl, until: performance.now() + NAV_WATCH_MS, left: NAV_WATCH_MAX, lastAt: 0, tick: 0 })
      : null;
    if (settleTurn !== null) { autoTail = true; clearSettle("done"); if (wasRunning) rearm(); }    // 滑到提问处 ⇒ 收工；若本轮又继续流式则自动回尾
  }
  updateJumpGate(floor - top1, goalKind === "tail");
  if (moving) ensureTickLoop();   // 不再派发合成 scroll（原 announce 每帧重入官方 handler）
  return moving || navRecheck !== null;
}
/** 读者落末端才接回；折叠收缩把 floor 钳到当前位置（clampTop）不算（真机锚定无效时钳底会触发 rearm 弹回）。 */
function readerAtBottom(el, floor) {
  const top = el.scrollTop;
  if (releaseReason === "reset") return floor - top <= (top > 0 ? NEAR_BOTTOM_PX : 0.5);
  if (clampTop >= 0) {
    if (top > clampTop + 0.5 || (top < clampTop - 0.5 && floor - top > 0.5)) clampTop = -1;
    else if (top < clampTop - 0.5) clampTop = top;
  } else if (readerFloor >= 0 && floor < readerFloor - 0.5 && top <= readerTop + 0.5 && floor - top <= 0.5) clampTop = top;
  readerTop = top; readerFloor = floor;
  return floor - top <= 0.5 && clampTop < 0;
}
/** scroll：reader 态落末端（事实 ⇒ 取回写权）、叫醒帧循环维护按钮显隐；释放判定不在这里。 */
function onMainScroll(event) {
  const el = event.currentTarget;
  if (rearmBlockTop >= 0 && rearmRestore !== 2 && Math.abs(el.scrollTop - rearmBlockTop) > 0.5) { rearmBlockTop = -1; rearmBlockUntil = 0; rearmRestore = 0; }   // #8 读者动过 ⇒ 解闩（向上采样窗除外）
  const floor = Math.max(0, el.scrollHeight - el.clientHeight);
  if (writer === WRITER_READER && readerAtBottom(el, floor)) { rearmBlockTop = -1; rearmBlockUntil = 0; rearmRestore = 0; rearm(); }   // 规则 4：读者落到末端（reset 后 25px）⇒ 取回写权
  ensureTickLoop();
}
let scrollerCache = null;   // 滚动容器几乎不变，但找它要逐级 getComputedStyle（每帧都做就是每秒上百次样式解析）
let flowCache = null;     // 会话根（[data-chat-flow]）与最后一行：帧路径每帧都要用，不能每帧全文档查
let lastRowSeen = null;
function chatFlow() {
  if (flowCache && flowCache.isConnected) {
    // 缓存若落在侧栏（首次解析发生在主 flow 缺席的窗口），一旦出现非侧栏 flow 就必须失效重解析
    if (typeof flowCache.closest !== "function" || flowCache.closest(SIDEBAR_CHAT) === null) return flowCache;
    for (const el of document.querySelectorAll(CHAT_FLOW)) {
      if (el !== flowCache && typeof el.closest === "function" && el.closest(SIDEBAR_CHAT) === null) { flowCache = null; break; }
    }
    if (flowCache !== null) return flowCache;
  }
  // 右栏嵌入式会话也挂 [data-chat-flow]：优先取不在 [data-sidebar-chat] 的那条，免得把跟随挂到侧栏。
  const all = document.querySelectorAll(CHAT_FLOW);
  let found = null;
  for (const el of all) {
    if (typeof el.closest !== "function" || el.closest(SIDEBAR_CHAT) === null) { found = el; break; }
  }
  flowCache = found;   // 只看到侧栏时不认领（宁可不判，也不要认错会话）
  return flowCache;
}
function mainScroller() {
  const flow = chatFlow();
  const probe = lastRowSeen && lastRowSeen.isConnected ? lastRowSeen : flow;
  if (scrollerCache && scrollerCache.isConnected && probe && scrollerCache.contains(probe)) return scrollerCache;
  // 取「最外层」可滚动祖先：0.1.7 每个过程组自带一个内滚动体，从行往上第一个撞到的不是会话滚动条
  let node = probe ? probe.parentElement : null;
  let found = null;
  while (node && node !== document.body && node !== document.documentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) found = node;
    node = node.parentElement;
  }
  scrollerCache = found;
  return found;
}

/** 查询用「会话根」：0.1.7 里 [data-chat-flow] 每个过程组各一个，主滚动容器才是覆盖整个会话的那层（0.1.5 同）。 */
let chatScopeEmpty = null;   // 没有会话时的空作用域（作用域绝不放大到 document；消费点因此也无须判空）
function chatScope() {
  const sc = mainScroller();
  if (sc !== null) return sc;
  if (chatScopeEmpty === null) chatScopeEmpty = document.createElement("div");
  return chatScopeEmpty;
}

/* 跑完一轮 → 移到提问处 */
const TAIL_TAU_MS = 150;     // 跟随目标（floor）的一阶低通时间常数：floor 是 React 按块提交的阶梯，低通后再喂唯一律
let tailWant = -1;            // 低通状态（仅 goalKind==="tail" 用；换目标/交权/换容器时作废）
/** 跟随目标的低通：消掉"块间 gap→0 停住、块到跳一下"的目标锯齿。收缩/首次/换目标时直接对齐，不慢慢爬。 */
function smoothTail(floor, dt) {
  if (tailWant < 0 || tailWant > floor + 1) { tailWant = floor; return floor; }
  tailWant += (floor - tailWant) * (1 - Math.exp(-dt / TAIL_TAU_MS));
  return tailWant;
}
/** 读正文模式：越过正文顶 ⇒ 对齐并交权（每轮一次）。 */
function releaseAtAnswerTop(scroller, want, floor, top0) {
  if (state.settleToPrompt !== false) return false;
  const row = readAnswerRow;
  if (row === null || !row.isConnected || row === readReleasedRow) return false;
  const top = viewTop(scroller, row);
  if (!(want > top) || top < top0 - 0.5) return false;   // 已越过正文顶（如用户刚回底）⇒ 不抢，继续跟随
  readReleasedRow = row;
  if (top > top0 + 0.5) writeTop(scroller, top, top0, "read-top");   // 对齐到正文顶部
  release("read");                                           // 交权：回底按钮由既有判据显示
  updateJumpGate(floor - readTop(scroller), false);
  return true;
}
const SETTLE_PAD = 12;       // 提问行停在视口顶端往下多少像素
const NEAR_BOTTOM_PX = 25;   // 官方 nearBottom 容差：reset/换容器/向上输入采样离底 ≤25px 即接回
const SETTLE_MAX_MS = 1400;  // 一次性导航预算的下限（安全网，不是正常终止条件）
/** 一次性导航安全网预算（ms）：按位移/加速度估 2·sqrt(2x/a)×2+600，且不小于 SETTLE_MAX_MS。 */
function navBudget(dist) {
  const a = accelValue();
  const x = Math.max(0, Number(dist) || 0);
  return Math.max(SETTLE_MAX_MS, Math.ceil(2 * Math.sqrt(2 * x / a) * 1000) + 600);
}
/** slide 零步 ⇒ 帧循环自停；用一次性看门狗：预算到期且零进展 ⇒ 走既有 timeout 清理。 */
function abortStuckNav() {
  navActive = false; navUntil = 0; goalEl = null; goalKind = "none"; navProgressAt = 0;
  clearTimeout(navWatchdog); navWatchdog = 0;
  const sc = mainScroller();
  settleTimeout();                                   // 复用既有 timeout 清理（不新增 clearSettle 字面量）
  updateJumpGate(sc === null ? 0 : Math.max(0, sc.scrollHeight - sc.clientHeight) - sc.scrollTop, false);
}
/** 超时/卡住兜底清理的共享出口：timeout 清理只保留这一处调用点（static-check 钉死恰好 9 个清理点）。 */
function settleTimeout() { if (settleTurn !== null) clearSettle("timeout"); }
function armNavWatchdog(delay) {
  clearTimeout(navWatchdog);
  navWatchdog = setTimeout(() => {
    navWatchdog = 0;
    if (disposed || !navActive) return;
    if (performance.now() - navProgressAt < NAV_STALL_MS) { navStallSince = 0; armNavWatchdog(NAV_STALL_MS); return; }   // 仍在推进：续期，不终止
    if (navStallSince === 0) navStallSince = performance.now();   // 进入长顿的第一拍，开始计时
    if (performance.now() - navStallSince >= NAV_STALL_MS * 2) { abortStuckNav(); return; }   // 连续两整拍零进展 ⇒ 有界终止（首拍由 navBudget 定；长帧只累积一拍）
    if (ticking && performance.now() - lastTickTs > NAV_STALL_MS) { armNavWatchdog(NAV_STALL_MS); return; }   // 帧循环活着的长顿不是卡住（停循环仍走下面的墙钟兜底）
    abortStuckNav();
  }, Math.max(NAV_STALL_MS, delay));
}
let wasRunning = false;      // 上一次扫描时这一轮是否在跑（true→false = 刚跑完）
let lastUserKey = null;      // 最近一次见到的"你最新那条消息"的行 key（回尾判据：key 变了 = 你刚发了新消息）
/* ---- 一轮跑完的「先滑后折」：一次性标记（记轮号，只压该轮；到位/超时/交权/会话边界/官方档/dispose 即清）。 */
let settleTurn = null;       // 正在为哪一轮协调（null = 没在协调）
let settleUntil = 0;         // 兜底超时（performance.now() 时刻）
let settleHardUntil = 0;     // 本轮协调的续期硬上限（到点不再续期，settleUntil 自然到期清）
let autoTail = false;        // 自动 settle 到位后：本轮继续流式/新轮无 user 行时自动接回底部（用户主动操作即清）
/* 读正文模式：本轮正文行 + 已松手的那一行 */
let readAnswerRow = null, readReleasedRow = null;
/** 元素顶端在滚动容器里的位置（绝对 scrollTop 坐标）。tick 帧内复用 frameTop + vtRect，
 *  同一帧多次调用不再重复强制布局；帧外走原式，语义与缓存无关。 */
function viewTop(scroller, el) {
  if (scroller === followScroller && vtStamp === frameToken) {
    if (vtRect === null) vtRect = scroller.getBoundingClientRect();
    return frameTop + el.getBoundingClientRect().top - vtRect.top;
  }
  return scroller.scrollTop + el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
}
/** 复刻 Element.scrollIntoView 的**纵向**目标（主容器坐标）：block = start(默认)|center|end|nearest。
 *  只做主容器一个滚动上下文的对齐；返回未 clamp 的目标，由调用方按 floor 收口。 */
function scrollIntoViewTarget(sc, node, block) {
  const scRect = sc.getBoundingClientRect();
  const rect = node.getBoundingClientRect();
  const height = rect.height || (rect.bottom - rect.top);
  const top = sc.scrollTop + rect.top - scRect.top;
  const view = sc.clientHeight;
  const mode = block === "center" || block === "end" || block === "nearest" ? block : "start";
  if (mode === "center") return top - (view - height) / 2;
  if (mode === "end") return top - (view - height);
  if (mode === "nearest") {
    const cur = sc.scrollTop;
    if (top < cur) return top;
    if (top + height > cur + view) return top + height - view;
    return cur;
  }
  return top;
}
/** 会话里所有用户发言行（文档顺序）：置顶条与「跑完回到提问处」共用。 */
function userRows() {
  return chatRows().filter((el) => el.getAttribute("data-chat-flow-kind") === "user");
}
const Q_TOOL_SEL = '[data-tool="ask_user_question"], [data-tool="request_user_input"]';   // 提问工具卡（当场回答渲染在卡里）
const Q_ANSWER_SEL = "[data-answer], [data-question-answer], [data-tool-result], [class*='_answer'], [class*='_result']";
/* ：提问卡选择器结果按扫描缓存 —— 一次全树查询供 syncTurns/pinSource/syncWindows 三处共用。 */
let scanQCards = null; let scanQReady = false; let scanQRows = null; let scanReplyRows = null;
function scanQInit() {
  if (scanQCards !== null) return;
  scanQCards = new Set(); scanQRows = new Set(); scanReplyRows = new Set();
  const scope = mainScroller();   // 与 chatRows 同源；没有会话滚动体时退回逐行查询（语义不变）
  if (scope === null) return;
  scanQReady = true;
  for (const el of scope.querySelectorAll(Q_TOOL_SEL + ", " + Q_REPLY)) {
    if (el.matches(Q_TOOL_SEL)) { scanQCards.add(el); const r = el.closest(ROW); if (r !== null) scanQRows.add(r); }
    else { const r = el.closest(ROW); if (r !== null) scanReplyRows.add(r); }
  }
}
const rowHasQCard = (row) => (scanRunningKnown ? (scanQInit(), scanQReady ? scanQRows.has(row) : (qCardRowsCache !== null ? qCardRowsCache.has(row) : row.querySelector(Q_TOOL_SEL) !== null)) : row.querySelector(Q_TOOL_SEL) !== null);
const rowHasQReply = (row) => (scanRunningKnown ? (scanQInit(), scanQReady ? scanReplyRows.has(row) : (qReplyRowsCache !== null ? qReplyRowsCache.has(row) : row.querySelector(Q_REPLY) !== null)) : row.querySelector(Q_REPLY) !== null);
const isQuestionCard = (el) => el.matches(Q_TOOL_SEL) || rowHasQCard(el);
/** 提问卡文案：能取到用户回答 ⇒ "答: …"；否则问题本身 "问: …"；都没有 ⇒ null。 */
function questionCardText(row) {
  let answer = row.getAttribute("data-answer") || "";
  if (!answer) { const el = row.querySelector(Q_ANSWER_SEL); if (el !== null) answer = rowText(el, undefined, 200); }
  answer = String(answer).replace(/\s+/g, " ").trim();
  if (answer) return ("答: " + answer).slice(0, 200);
  const q = String(rowText(row, (n) => n.matches(PROMPT_SKIP), 400)).replace(/\s+/g, " ").trim();
  return q ? ("问: " + q).slice(0, 200) : null;
}
/** 置顶条数据源唯一定义（fold 与 native 共用） —— 提问行 ∪ 迟到回答行 ∪ **带提问工具卡的行**（当场回答）。 */
function pinSource(rows) {
  return rows.filter((el) => {
    const k = el.getAttribute("data-chat-flow-kind");
    if (k === "user") return true;
    if (state.keepUserQuestions !== true) return false;
    if (k === "question-reply" || k === "user-question-reply" || rowHasQReply(el)) return true;
    return isQuestionCard(el) && questionCardText(el) !== null;   // 当场回答永远没有 question-reply 行，只能从工具卡取
  });
}
/** pin 候选判定：与 pinSource 同一谓词（增量只评单行；pinSource 本体与 static-check 字面量不动）。 */
const isPinRow = (row) => pinSource([row]).length !== 0;
/** pinRows 增量维护：只重评 dirtyRows，按文档序插入/移除；行索引缺失/脏行不在索引 ⇒ 全量重建（保守）。 */
function syncPinRows(rows, dirtyRows) {
  if (rowsIndexCache === null || pinRowsSet === null) { pinRows = pinSource(rows); pinRowsSet = new Set(pinRows); if (pinPick >= pinRows.length) pinPick = -1; return; }
  for (const row of dirtyRows) {
    const idx = rowsIndexCache.get(row);
    if (idx === undefined) { pinRows = pinSource(rows); pinRowsSet = new Set(pinRows); if (pinPick >= pinRows.length) pinPick = -1; return; }
    const want = isPinRow(row);
    const at = pinRows.indexOf(row);
    if (want && at < 0) {
      let lo = 0; let hi = pinRows.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; const mr = rowsIndexCache.get(pinRows[mid]); if (mr !== undefined && mr < idx) lo = mid + 1; else hi = mid; }
      pinRows.splice(lo, 0, row); pinRowsSet.add(row);
      if (pinPick >= lo) pinPick += 1;   // 插在当前钉住项之前 ⇒ 下标右移，保持钉住同一行
    } else if (!want && at >= 0) {
      pinRows.splice(at, 1); pinRowsSet.delete(row);
      if (pinPick === at) pinPick = -1; else if (pinPick > at) pinPick -= 1;
    }
  }
  if (pinPick >= pinRows.length) pinPick = -1;
}
function lastUserRow() {
  const rows = userRows();
  return rows.length === 0 ? null : rows[rows.length - 1];
}
/** 「回到提问处」目标行：最后一条用户发言之后有提问卡 ⇒ 落在卡行；否则 = 你那句话。 */
function settleTargetRow() {
  const user = lastUserRow();
  if (state.keepUserQuestions !== true) return user;
  const rows = chatRows();
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i] === user) break;
    if (isQuestionCard(rows[i])) return rows[i];
  }
  return user;
}
/** 记录"用户当场操作过的轮次"（manualState 唯一写入口）：值变了就立刻取消 settle 协调，按用户操作折。 */
function setManual(turn, value) {
  if (turn === null || turn === undefined) return;
  if (manualState.get(turn) === value) return;
  manualState.set(turn, value);
  clearSettle("manual");
}
/** 结束「先滑后折」协调（一次性）：清掉标记后立刻排一次扫描，让该轮按正常规则折叠（不留历史闩锁）。 */
function clearSettle(reason) {
  if (settleTurn === null) return;
  settleTurn = null; settleUntil = 0;
  settleHardUntil = 0;
  if (reason !== "dispose") { try { schedule(); } catch {} }   // 折叠由扫描执行：清完立刻排一次
}
/** 本轮跑完滑到提问处；只在触底吸附（us∧tail∧非一次性导航）时起效；读者/中途/官方档/关闭 ⇒ 不动。 */
let settleArm = null;   // 边沿只登记，floor 静 2 次或 350ms 后再起滑（重排撞滑行 = 起滑抖）
const foldHold = new Set();   // 新轮到达后暂缓折叠的旧轮号
let settleArmTick = null;   // 每次登记自带 tick 闭包 —— 陈旧链一旦不再是当前 arm 就自止（去抖不叠加、跨会话不留残余）
function newerTurn(c, turn) {
  if (c.lastTurn !== null && String(c.lastTurn) !== String(turn)) return true;
  if (chatScope().querySelector("[data-submission-echo],[data-pending-steering]")) return true;
  const b = c.turns.get(String(turn)), last = b && b[b.length - 1];
  for (let n = last === undefined ? c.rows.length : rowsIndexCache.get(last); n < c.rows.length; n += 1) { const k = rowKind(c.rows[n]); if (k === "turn-trigger" || k === "user" || k === "steering") return true; }
  return false;
}
function settleYield(c) {
  const turn = settleTurn !== null ? settleTurn : settleArm && settleArm.turn;
  if (!turn) return;
  if (c === undefined) c = collectTurns();
  if (!newerTurn(c, turn)) return;
  settleArm = null;
  foldHold.add(String(turn));   // 旧轮暂缓折叠
  if (settleTurn !== null) rearm();
}
function armSettle(flow, turn) {
  const a = { flow, turn, floor: -1, t0: performance.now(), n: 0 };   // floor=-1：首次探测必然算"变了"，静默计数从下一拍开始
  const tick = () => {
    if (settleArm !== a || disposed) return;
    const sc = mainScroller();
    const fl = sc === null ? 0 : Math.max(0, sc.scrollHeight - sc.clientHeight);
    a.n = fl === a.floor ? a.n + 1 : 0;
    a.floor = fl;
    if (a.n < 2 && performance.now() - a.t0 < 350) { setTimeout(settleArmTick, 48); return; }
    settleArm = null;
    if (a.turn === null || !newerTurn(collectTurns(), a.turn)) startSettle(a.flow, a.turn);
  };
  settleArm = a; settleArmTick = tick;
  tick();
}
function startSettle(flow, turn) {
  if (settleToPrompt(flow)) { settleTurn = turn; settleUntil = performance.now() + SETTLE_MAX_MS; autoTail = true; }
  if (settleTurn !== null && settleTurn === turn) {   // 刚起滑 ⇒ 兜底预算换成与 navBudget 同源（长滑行不得被 1400ms 切断）
    const sc = mainScroller();
    let dist = 0;
    if (sc !== null && goalEl !== null && goalEl.isConnected) {
      const floor = Math.max(0, sc.scrollHeight - sc.clientHeight);
      dist = Math.abs(Math.max(0, Math.min(floor, viewTop(sc, goalEl) - SETTLE_PAD)) - sc.scrollTop);
    }
    settleUntil = performance.now() + Math.max(SETTLE_MAX_MS, navBudget(dist));
  }
  settleHardUntil = performance.now() + SETTLE_MAX_MS * 4;   // 续期硬上限（≈5.6s 后不再续期，由 settleUntil 到期清）
}
function settleToPrompt(flow) {
  if (state.settleToPrompt === false) return false;
  if (state.mode !== "fold") return false;                                      // 官方档位：完全不接管
  if (writer !== WRITER_US || goalKind !== "tail" || navActive) return false;   // 只在"视图钉在末端"时起效
  const row = settleTargetRow();
  if (row === null) return false;
  queueSettleQCard(row);                                                        // 落点是提问卡 ⇒ 先把卡展开（合成点击仍挪到下一帧）
  navigate({ kind: "element", el: row });
  return true;
}

/* 置顶显示提问 */
let pinRows = [];              // 所有 pin 候选行（文档顺序；增量维护，FULL/索引重建时全量重建）
let pinRowsSet = null;         // pinRows 成员表（增量增删）
/* 合成点击队列：提问卡展开 / 思考·工具自动展开共用（扫描只登记，下一帧 rAF 再点 —— React 同步提交 ~30ms）。
   入队项自带去重集/作用域/轮次键，消费时统一校验「连接/作用域/轮次」；两套语义只差 item.run。 */
const qCardTurns = new Set();       // 已自动展开过的提问卡所在轮次
let qCardEls = new WeakSet();       // 没有轮号时的兜底
let qCardQueued = new WeakSet();    // 提问卡已登记（跨扫描不重复入队）
let autoOpenQueued = new WeakSet(); // 自动展开根已登记
let clickQueue = [];                // 待点击项
let clickQueueRaf = 0;
let qCardHold = false;
let qCardDeferred = false;
let qCardLiftTimer = 0;
const Q_CARD_ADOPT_MS = 320;
function qCardAdoptBlocked() {
  return qCardHold || followScroller === null || !followScroller.isConnected;
}
function liftQCardGate() {
  if (!qCardHold && !qCardDeferred) return;
  const scan = qCardDeferred;
  qCardHold = false; qCardDeferred = false;
  if (qCardLiftTimer) { clearTimeout(qCardLiftTimer); qCardLiftTimer = 0; }
  if (clickQueue.length !== 0 && clickQueueRaf === 0 && typeof requestAnimationFrame === "function") clickQueueRaf = requestAnimationFrame(runClickQueue);
  if (scan) { try { schedule(); } catch {} }
}
function qCardKey(card) {
  const row = card && typeof card.closest === "function" ? card.closest(ROW) : null;
  const turn = row === null ? null : row.getAttribute("data-chat-turn");
  return turn === null || turn === "" ? null : turn;
}
function qCardHandled(card) {
  const turn = qCardKey(card);
  return turn === null ? qCardEls.has(card) : qCardTurns.has(turn);
}
function markQCard(card) {
  const turn = qCardKey(card);
  if (turn === null) qCardEls.add(card); else qCardTurns.add(turn);
  try { card.dataset.dshsfKeepOpen = "1"; } catch {}
}
/** 入队（下一帧冲刷）：同类项由 queued 去重，消费时释放。 */
function enqueueClick(item) {
  clickQueue.push(item);
  if (clickQueueRaf === 0 && typeof requestAnimationFrame === "function") clickQueueRaf = requestAnimationFrame(runClickQueue);
}
/** 下一帧再点：扫描帧里不再背 React 提交的成本。 */
function runClickQueue() {
  if (disposed) { clickQueueRaf = 0; clickQueue = []; return; }
  clickQueueRaf = 0;
  if (qCardAdoptBlocked()) {   // 提问卡自动展开不抢在容器绑定/恢复前；settle force 与其他自动项保留
    clickQueue = clickQueue.filter((item) => {
      if (item.q !== 1 || item.force === true) return true;
      item.queued.delete(item.el); qCardDeferred = true; return false;
    });
    if (clickQueue.length === 0) return;
  }
  const batch = clickQueue; clickQueue = [];
  for (const item of batch) {
    item.queued.delete(item.el);                                           // 消费即释放
    if (!item.el.isConnected || !item.scope.contains(item.el)) continue;   // 切会话/卸载不点
    if (item.key(item.el) !== item.turn) continue;                         // 轮次变了不点
    item.run();
  }
}
/** 登记待展开提问卡（点击在下一帧 rAF）；force：按轮次记过也再排一次（落点那张卡要当场展开）。 */
function queueQCard(card, force) {
  const forced = force === true;
  if (card.dataset.dshsfKeepClosed === "1") return;                            // 用户手动折过：不抢开
  if (card.closest("[data-dshsf-folded]") !== null) return;                    // 折叠行里的历史卡不白做挂载
  if (!forced && (qCardHandled(card) || card.dataset.dshsfKeepOpen === "1" || qCardQueued.has(card))) return;
  if (!forced && qCardAdoptBlocked()) { qCardDeferred = true; return; }
  qCardQueued.add(card);
  enqueueClick({ el: card, queued: qCardQueued, scope: chatScope(), turn: qCardKey(card), key: qCardKey, q: 1, force: forced, run: () => {
    if (!forced && qCardHandled(card)) return;
    const target = disclosureTarget(card);
    if (!target || target.getAttribute("aria-expanded") === "true") { markQCard(card); return; }
    if (clickOnce(target)) markQCard(card);
  } });
}
/** 「回到提问处」落点是提问卡 ⇒ 先把卡展开；行里没有卡（或用户手动折过）⇒ 只滑不动。 */
function queueSettleQCard(row) {
  const card = row.matches(Q_TOOL_SEL) ? row : row.querySelector(Q_TOOL_SEL);
  if (card !== null) queueQCard(card, true);
}
/* 思考/工具自动展开同一手法：扫描只登记，合成点击挪到下一帧（真机 openThink 单次最高 18ms）；
   打标仍在点击后同一 rAF，避免先闪一下没有小窗。 */
const autoOpenTurn = (root) => { const row = root.closest(ROW); return row === null ? null : row.getAttribute("data-chat-turn"); };
function queueAutoOpen(kind, root) {
  if (autoOpenQueued.has(root)) return;
  autoOpenQueued.add(root);
  enqueueClick({ el: root, queued: autoOpenQueued, scope: chatScope(), turn: autoOpenTurn(root), key: autoOpenTurn, run: () => {
    if (root.closest("[data-dshsf-folded]") !== null) return;   // 折叠行里的根不白做挂载
    if (kind === "think") {
      if (state.autoExpandReasoning === false || thinkOpen(root)) return;
      if (openThink(root)) sparks.focus(root.querySelector(THINK_BODY));   // 展开成功：火星马上挂到新窗
    } else {
      if (state.autoExpandTools === false || toolOpen(root)) return;
      openTool(root);
    }
  } });
}
let pinPick = -1;              // 上一帧钉住的下标（下一帧先验它还成不成立，省掉二分）
let pinRow = null;             // 当前置顶的那一行（帧里按"正在看哪一轮"选出来）
let pinBar = null;             // 固定层上的置顶条
let pinTextOf = new WeakMap();   // 行 → 单行文本（滚动来回不用重算）
/** 用户行里"人说的话"：rowText 已经跳过隐藏节点与过程块，这里再跳过时间戳/操作按钮，压成一行。 */
const promptText = (row) => rowText(row, (n) => n.matches(PROMPT_SKIP), 400).replace(/\s+/g, " ").trim();
function ensurePinBar() {
  if (pinBar !== null && pinBar.isConnected) return pinBar;
  for (const old of document.querySelectorAll("[data-dshsf-pin]")) { try { old.remove(); } catch {} }   // 旧实例残留：只留一个
  const bar = document.createElement("div");
  bar.setAttribute("data-dshsf-pin", "");
  bar.title = "回到本轮提问";
  bar.setAttribute("role", "button");
  bar.tabIndex = 0;                              // 置顶条可用键盘：Enter/Space 等价点击
  bar.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); bar.click(); } });
  bar.addEventListener("click", () => {
    if (pinRow === null || !pinRow.isConnected) return;
    navigate({ kind: "element", el: pinRow, instant: true });   // 我方导航：取回写权、只换目标（用户发起 ⇒ reduce 下瞬跳）；触底时点它也不会被官方贴底写拉回底部
  });
  (document.body || document.documentElement).appendChild(bar);
  pinBar = bar;
  return bar;
}
/** 每帧：钉住"正在看的那一轮"的提问 —— 视口顶端之上最后一条用户发言（二分 O(log n)）。 */
function hidePinBar() { if (pinBar !== null && pinBar.hasAttribute("data-dshsf-visible")) pinBar.removeAttribute("data-dshsf-visible"); }
/** 选官方档位（mode != fold）：运动层整个退出 —— 置顶条/回底按钮收起、零写。 */
function gateOfficialMode() {
  if (state.mode === "fold") return false;
  anchorStop();                                      // 跨档复位锚定：不把「停在某处读」的位置带过档位（R3）
  enterAbortAll();                                   // 官方档：在途入场立即完成到自然高
  sparks.reset();                                    // 官方档位帧循环即刻停手 ⇒ 在这里当场回收火星 field（不能等 tick/scan）
  clearSettle("official");                           // 官方档位：协调作废（这一档我们完全不接管）
  autoTail = false;                                  // 官方档位 ⇒ 取消自动回尾
  settleArm = null;   // 官方档位同样撤掉待起滑的 arm
  clearNavIntent();
  tailWant = -1;
  hidePinBar();                                                              // 置顶条收起
  try { document.documentElement.removeAttribute("data-dshsf-jumpgate"); } catch {}
  navActive = false;                                                         // 一次性导航作废
  navRecheck = null;                                                         // 官方档位 ⇒ 观察窗口立即退出
  if (goalKind === "element" || goalKind === "position") { goalEl = null; goalKind = "none"; }
  resetVel(mainVel);                                                         // 速度态复位
  followVel = 0;
  for (const el of liveWindows) {                                            // 小窗回底按钮也收起
    const jump = el.querySelector(":scope > [data-dshsf-jump]");
    if (jump !== null) jump.removeAttribute("data-dshsf-visible");
  }
  return true;
}
function pinTickInner(scroller) {
  // 保持每帧重算：省略会让不滚动时的开关/行集合/尺寸变化漏掉。
  // ⇒ 该行为不变量由回归门守住，不要在这里加位置早退。
  const hide = hidePinBar;
  if (state.pinPrompt !== true || pinRows.length === 0) { hide(); return; }
  const bar = ensurePinBar();
  const box = scroller.getBoundingClientRect();
  const line = box.top + 2;
  const above = (i) => i >= 0 && i < pinRows.length && pinRows[i].getBoundingClientRect().top < line;
  // 滚动是连续的：上一帧的落点若还成立（它在线之上、下一行在线之下）就直接用 —— 常态 2 次测量，不用二分
  let pick = -1;
  if (above(pinPick) && !above(pinPick + 1)) pick = pinPick;
  else {
    let lo = 0, hi = pinRows.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (above(mid)) { pick = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
  }
  pinPick = pick;
  const row = pick < 0 ? pinRows[0] : pinRows[pick];
  if (!row.isConnected) { hide(); return; }
  pinRow = row;
  const rect = row.getBoundingClientRect();
  const show = box.height > 40 && box.top < window.innerHeight - 40 && rect.bottom < line;
  const top = Math.round(box.top) + "px";
  const left = Math.round(box.left) + "px";
  const width = Math.round(box.width) + "px";
  if (bar.style.top !== top) bar.style.top = top;
  if (bar.style.left !== left) bar.style.left = left;
  if (bar.style.width !== width) bar.style.width = width;
  const cachedPin = pinTextOf.get(row);              // observer 定向失效为准（：删掉每帧 String(row.textContent） 全子树序列化）
  let text;
  if (cachedPin !== undefined) text = cachedPin;
  else {
    if (isQuestionCard(row)) text = questionCardText(row) || "";   // 提问卡 ⇒ "答: …"（取不到回答则 "问: …"）
    else {
      text = promptText(row);
      // 回答行加「答:」前缀，与用户提问行区分（只描述作用）
      const rk = row.getAttribute("data-chat-flow-kind");
      if (rk === "question-reply" || rk === "user-question-reply" || row.querySelector(Q_REPLY) !== null) text = "答: " + text;
    }
    pinTextOf.set(row, text);
  }
  if (bar.textContent !== text) bar.textContent = text;
  if (show !== bar.hasAttribute("data-dshsf-visible")) {
    if (show) bar.setAttribute("data-dshsf-visible", "");
    else bar.removeAttribute("data-dshsf-visible");
  }
}

/** 官方那颗回底按钮的**点击**：不阻止官方那笔贴底写（会被吸收器吞掉），只发我方导航意图。 */
function onToBottomClick(event) {
  if (synthetic || !(event.target instanceof Element)) return;
  const btn = event.target.closest(JUMP_BTN);   // 图标在按钮里，取最近的那个按钮
  if (btn === null || btn.closest("[data-dshsf-window]") !== null) return;   // 小窗里的按钮不是它
  // 不阻止官方贴底写（会被吸收器吞掉）：取回写权+目标=尾；不能按 animations 早退（中途/reader 点了会没反应）。
  navigate({ kind: "tail", instant: true });   // 用户发起 ⇒ reduce 下瞬跳（跟随不看 reduced-motion）
}

/** 回底按钮用官方那颗，只管「何时出现」：目标非尾且离底>24 点亮，贴底<12 或关闭即灭。 */
function updateJumpGate(gap, follow) {
  const root = document.documentElement;
  if (state.showJumpButton === false) { root.removeAttribute("data-dshsf-jumpgate"); return; }
  if (root.hasAttribute("data-dshsf-jumpgate")) { if (gap < 12) root.removeAttribute("data-dshsf-jumpgate"); }
  else if (gap > 24 && !follow) root.setAttribute("data-dshsf-jumpgate", "");
}

/** 写层：外来写目标 == floor ⇒ 贴底（us 吸收 / reader 放行）；≠ floor ⇒ 原样放行并重设基准，不交权、不改 goal。 */
let ownWrite = false;        // 我方写入：setter 直接放行
let snapTaken = null;        // 已接管的容器：{ el }
let protoIntoView = null;    // Element.prototype.scrollIntoView 的原始实现（装一次；dispose 还原）
let bootAt = 0;              // 启动豁免起点（接管时置为 performance.now()）
/** 物理像素对齐（Windows 150% 缩放 dpr=1.5：1 物理像素 = 1/dpr 布局像素；浏览器把 scrollTop 吸附到物理像素）。 */
const pxDpr = () => { const v = Number(window.devicePixelRatio); return Number.isFinite(v) && v > 0 ? v : 1; };
const snapPx = (v) => { const d = pxDpr(); return d === 1 ? v : Math.round(v * d) / d; };
/** 唯一写点：只它改 scrollTop；写入值先按物理像素对齐，对齐后与当前相同 ⇒ 不写（余量留到下一帧累积）。 */
function writeTop(el, value, curHint, src) {
  const cur = curHint === undefined ? readTop(el) : curHint;    // 调用方已知当前值就别再读（每次读都会强制布局）
  const snapped = snapPx(value);
  if (snapped === snapPx(cur)) return false;                     // 物理像素没变：空帧零成本（读回值可能未对齐，不能直接比数值）
  ownWrite = true;
  try { el.scrollTop = snapped; } finally { ownWrite = false; }
  moveCount += 1;                                              // 只统计真的落地过的写（bootOver 判据同源）
  if (el === followScroller) followWrote = readTop(el);       // 浏览器可能钳位：以落地值为准
  return true;
}
/** ：包装只装一次 ⇒ 按当前主容器派发（换容器后旧闭包写错容器）。 */
function noteExternal(which, before, claimPx) {
  if (snapTaken !== null && snapTaken.el === mainScroller()) snapTaken.note(which, before, claimPx);
}
function takeOverSnap(el) {
  if (snapTaken !== null && snapTaken.el === el) return;
  const desc = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
  if (!desc || typeof desc.get !== "function" || typeof desc.set !== "function") return;
  if (snapTaken !== null) { try { delete snapTaken.el.scrollTop; delete snapTaken.el.scrollTo; delete snapTaken.el.scrollBy; } catch {} }
  const taken = { el };
  /** 贴底写（目标 == floor）：us ⇒ 吸收，reader ⇒ 放行；非贴底 JS 写统一交给 afterForeignWrite()。 */
  const absorbTop = (next) => {
    try {
      if (ownWrite) return false;
      if (state.mode !== "fold") return false;               // 官方档位：吸收器停手，官方吸附原样生效
      const fl = Math.max(0, el.scrollHeight - el.clientHeight);
      if (fl - next > 1) return false;                       // 非贴底：交给 afterForeignWrite（它负责消费 navIntent）
      clearNavIntent();                                      // 贴底写也是一笔外来写：消费掉这个位
      // 除官方档外一律接管：读者态吞掉不落地；例外：会话切换/容器变更（reset）是官方在恢复位置，必须放行。
      if (writer === WRITER_READER && releaseReason !== "reset") { ensureTickLoop(); return true; }
      if (writer === WRITER_READER) return false;
      // goal=none（停在中途）：官方吸附也不落地 —— "回尾"改由我们自己的判据（出现新 user 消息）负责。
      const keep = followWrote === null ? desc.get.call(el) : followWrote;
      if (desc.get.call(el) !== keep) { ownWrite = true; try { desc.set.call(el, keep); } finally { ownWrite = false; } }
      ensureTickLoop();
      return true;                                           // 吸收：恢复我方位置，不让它落地
    } catch (err) { return false; }
  };
  /** 落地后：== floor 维持现状；≠ floor 且 us ⇒ 微任务倒回 + goal={position}；reader ⇒ 原样放行。 */
  let claimSeq = 0;                                    // 最近一次接管的序号：被更新的接管取代时不回倒
  const afterForeignWrite = (from, claimPx) => {
    try {
      if (ownWrite) return;
      if (state.mode !== "fold") return;                     // 官方档位：不接管、不重设基准，全部原样放行（追加）
      const intent = hasNavIntent();                         // 输入位：真实输入 ⇒ 导航
      clearNavIntent();
      const fl = Math.max(0, el.scrollHeight - el.clientHeight);
      const landed = desc.get.call(el);
      const sh1 = el.scrollHeight;
      const st0 = baseSt < 0 ? from : baseSt;                // 帧基线（没有则退化为写点前的值）
      const sh0 = baseSh < 0 ? sh1 : baseSh;
      const compensated = Math.abs((landed - st0) - (sh1 - sh0)) <= 2;   // 几何位：位移能否被同期内容高度变化解释
      const nav = intent || !compensated;                    // 两者取或
      const px = Number.isFinite(claimPx) ? claimPx : landed;
      baseSt = landed; baseSh = sh1;                         // 收尾：这笔写之后的观察基线
      if (fl - px <= 1) {                              // ① 贴底写：只有 scrollTo/scrollBy 落到 floor 的路径会走到这里
        // （赋值型贴底写在 absorbTop 就被吞了）。全接管后这里也不再"采纳为回尾"——
        // 回尾只认一条：**出现你新发的一条消息**（见 scanStructureInner 的边沿判据）。
        if (writer === WRITER_READER && releaseReason !== "reset") {
          if (from !== landed) { ownWrite = true; try { desc.set.call(el, from); } finally { ownWrite = false; } }   // 落到 floor 也吞：恢复到读者位置
          return;
        }
        if (writer === WRITER_READER) return;   // reset：让官方恢复到位
        const keep = followWrote === null ? landed : followWrote;
        if (landed !== keep) { ownWrite = true; try { desc.set.call(el, keep); } finally { ownWrite = false; } }
        ensureTickLoop();
        return;
      }
      if (writer === WRITER_READER) {                  // ③ 读者：原样放行
        if (el === followScroller) followWrote = landed;
        if (resetFromTail) { resetFromTail = false; syncNativeAnchor(); }   // 官方把阅读位置恢复到中途 ⇒ 这是阅读位置不是跟尾 ⇒ 照旧挂锚定
        if (qCardHold || qCardDeferred) liftQCardGate();
        return;
      }
      if (!nav) {                                      // ④ 保位/对齐（无输入且位移可由布局解释）： 裁决 —— 放行 + 重设基准，不接管、不改 goal
        if (el === followScroller) followWrote = landed;
        if (navActive && goalKind === "position") goalPos += (landed - from);   // 远跳期间官方分页 align：目标随视口一起平移，避免拉锯
        return;
      }
      if (Math.abs(px - from) <= 0.5) return;          // 有导航意图但没动（如 scrollBy(0,0)）：无可接管
      if (navActive && goalKind === "element") {        // 元素滑行（回到提问处/置顶条）期间，外来写不得改目标
        if (el === followScroller) followWrote = landed;   // 放行 + 上面已重设基线：目标不动，滑行继续
        resetVel(mainVel); tailWant = -1;               // 落点是外来跳变 ⇒ 作废旧方向的 approach 速度态（否则方向翻转后会零步停机）
        return;
      }
      const seq = ++claimSeq;                          // ② writer=us：已落地 ⇒ 微任务倒回 + 设我方目标
      queueMicrotask(() => {
        try {
          if (disposed || snapTaken === null || snapTaken.el !== el) return;   // 收摊/换容器：不接管
          if (seq !== claimSeq) return;                                        // 被更新的一笔接管取代
          if (writer !== WRITER_US) return;                                    // 期间读者接管 / 官方档位：不接管
          ownWrite = true;
          try { desc.set.call(el, from); } finally { ownWrite = false; }       // 同帧（paint 前）倒回旧值
          if (el === followScroller) followWrote = from;
          navigate({ kind: "position", px });                                  // 取回写权 + 一次性导航到落点
        } catch {}
      });
    } catch {}
  };
  const nativeScrollTo = el.scrollTo;
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get() { return desc.get.call(el); },
    set(value) {
      if (ownWrite) { desc.set.call(el, value); return; }     // 我方写入：直接落地（writeTop 随后回读基准）
      const from = desc.get.call(el);
      if (absorbTop(value)) return;                           // 贴底写 + us：吸收，不落地
      desc.set.call(el, value);                               // 先落地：官方写完立刻读回，必须读到真值（不许吞写）
      afterForeignWrite(from);
    },
  });
  try {
    // 形参别固定成 (a,b)：1 参 scrollTo(options) 会被 WebIDL 当成 (x,y) 重载、对象转 0（「滑到 0」根因）。
    el.scrollTo = function () {
      if (arguments.length) {
        const a = arguments[0];
        const next = (a && typeof a === "object") ? Number(a.top) : Number(arguments[1]);   // (x,y) 形态里纵向是 y
        if (Number.isFinite(next)) {
          const from = desc.get.call(el);
          if (absorbTop(next)) return;
          const r = Reflect.apply(nativeScrollTo, el, arguments);
          if (!ownWrite) afterForeignWrite(from, next);
          return r;
        }
      }
      const from = desc.get.call(el);
      const r = Reflect.apply(nativeScrollTo, el, arguments);
      if (!ownWrite) afterForeignWrite(from);
      return r;
    };
    const noteWrite = (which, before, claimPx) => {
      if (ownWrite) return;
      afterForeignWrite(before, claimPx);
    };
    taken.note = noteWrite;
    const nativeScrollBy = el.scrollBy;
    try {
      el.scrollBy = function () {
        const before = desc.get.call(el);
        const r = Reflect.apply(nativeScrollBy, el, arguments);
        noteWrite("scrollBy", before);
        return r;
      };
    } catch {}
    if (protoIntoView === null) {                 // 只装一次：重复接管不叠加
      protoIntoView = Element.prototype.scrollIntoView;
      try {
        Element.prototype.scrollIntoView = function () {
          const sc = mainScroller();
          if (sc === null || !sc.contains(this) || ownWrite) return Reflect.apply(protoIntoView, this, arguments);   // 非主容器内的调用：原样转发、不干预
          const arg = arguments.length ? arguments[0] : undefined;
          const block = arg && typeof arg === "object" ? arg.block : (arg === false ? "end" : "start");   // false=end
          const target = scrollIntoViewTarget(sc, this, block);                     // 先自己算目标（要害 2），再走"落地→接管"
          const before = sc.scrollTop;
          const r = Reflect.apply(protoIntoView, this, arguments);
          noteExternal("scrollIntoView", before, target);
          return r;
        };
      } catch { protoIntoView = null; }
    }
  } catch {}
  snapTaken = taken;
}

/* 小窗打标 */
/** 某一轮里最后一个匹配元素（运行中"最新那一个"就是它）。 */
function newestInTurn(flow, selector, turn) {
  const all = Array.from(flow.querySelectorAll(selector));
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const row = all[i].closest(ROW);
    if (row && row.getAttribute("data-chat-turn") === turn) return all[i];
  }
  return null;
}

function syncWindows(flow, running, collected, bodies, heights, thinkBodies) {
  const now = Date.now();
  // 扫描开头一次遍历拿全正文；提问卡强制展开去重按轮次，合成点击挪到下一帧（React 提交有延迟）。
  try {
  for (const card of (scanRunningKnown ? (scanQInit(), scanQCards) : flow.querySelectorAll(Q_TOOL_SEL))) queueQCard(card);
  } catch {}   // 吞掉：扫描由调用方兜底，不让一次异常打断整轮
  const wiredTools = new Set();
  const windowQueue = [];   // 先只读、后集中写：量一个写一个会让下一次量强制重排（布局抖动）
  for (const body of bodies || flow.querySelectorAll(BODY_ANY)) {
    if (thinkBodies ? thinkBodies.has(body) : body.matches(THINK_BODY)) {   // 复用扫描已判过的那一份
      const root = body.closest(THINK);
      if (root && root.closest("[data-dshsf-folded]")) retireStaleWire(root);
      else if (root) {
        wireDisclosure(root, thinkOpen, THINK_BODY, (el) => { el.dataset.dshsfKeepOpen = "1"; });
        if (heights && heights.has(body)) windowQueue.push([body, heights.get(body)]);
      }
      continue;
    }
    if (body.hasAttribute("data-context-injection-body")) continue;   // 上下文注入行交给 syncContextRows
    const prev = body.previousElementSibling;
    const root = body.closest(TOOL_CARD) || (prev && prev.matches && prev.matches(TOOL_CARD) ? prev : null);   // bash 卡：正文是根的下一个兄弟
    if (!root || wiredTools.has(root)) continue;
    wiredTools.add(root);
    if (root.closest("[data-dshsf-folded]")) { retireStaleWire(root); continue; }
    if (heights && heights.has(body)) revealBody(body, heights.get(body));   // 官方自己展开 / 键盘展开：扫描到就补播（高度已在只读阶段量好）
    wireDisclosure(root, toolOpen, TOOL_BODY, (el) => { el.dataset.dshsfKeepClosed = "1"; delete el.dataset.dshsfToolAuto; });
  }
  for (const [body, height] of windowQueue) tagThinkWindow(body, height);   // 集中写：这一轮里不再夹读取
  // 不早退：跑完时 rows/newestThink/Tool 为 null，autoTools/autoThinks 收尾照样跑
  const lastTurn = collected ? collected.lastTurn : collectTurns().lastTurn;
  const activeTurn = collected && collected.runningTurn !== null && collected.runningTurn !== undefined ? collected.runningTurn : lastTurn;   // 同源
  const rows = (running && collected && activeTurn !== null ? collected.turns.get(activeTurn) : null) || [];
  let newestThink = null;
  let newestTool = null;
  for (let i = rows.length - 1; i >= 0 && (newestThink === null || newestTool === null); i -= 1) {
    if (newestThink === null) {
      const hit = rows[i].querySelectorAll(THINK);
      if (hit.length) newestThink = hit[hit.length - 1];
    }
    if (newestTool === null) {
      const hit = rows[i].querySelectorAll(TOOL_CARD);
      if (hit.length) newestTool = hit[hit.length - 1];
    }
  }
  if (newestThink !== null && !newestThink.closest("[data-dshsf-folded]") && state.autoExpandReasoning !== false
    && !thinkOpen(newestThink) && inViewport(newestThink)) {
    queueAutoOpen("think", newestThink);
    busyWork = true;   // 还没真的打开：让扫描继续推进（重试节流由 openThink 自己的 260ms 管）
  }
  if (newestTool !== null && !newestTool.closest("[data-dshsf-folded]") && state.autoExpandTools !== false
    && !toolOpen(newestTool) && inViewport(newestTool)) {
    queueAutoOpen("tool", newestTool);
    busyWork = true;
  }
  // 火星与跟尾同源：本轮最新的思考正文（没展开就是 null）。activeWindow 由这里维护，与 sparks 开关无关。
  const newestBody = newestThink ? newestThink.querySelector(THINK_BODY) : null;
  if (activeWindow !== newestBody) { activeWindow = newestBody; if (newestBody !== null) ensureTickLoop(); }   // 活动窗刚出现：排一帧做首屏贴底
  sparks.focus(newestBody);
  for (const root of autoThinks) {
    if (!root.isConnected) { autoThinks.delete(root); continue; }
    if (root === newestThink) continue;
    if (!thinkOpen(root) || root.dataset.dshsfKeepOpen === "1") { autoThinks.delete(root); continue; }
    if (Number(root.dataset.dshsfSupersededAt || "0")) continue;         // 已经起了宽限定时器
    root.dataset.dshsfSupersededAt = String(now);   // 刚被取代（或本轮已跑完）：起定时器，到点再折
    scheduleSupersedeClose(root, supersedeDelay() * 1000);
  }
  for (const root of autoTools) {
    if (!root.isConnected) { autoTools.delete(root); continue; }
    if (root === newestTool) continue;
    if (!toolOpen(root)) { autoTools.delete(root); continue; }
    if (closeBudget <= 0) { busyWork = true; continue; }
    if (closeTool(root)) closeBudget -= 1;
  }
}

/* 上下文注入行 */
/** 上下文注入行也是官方 DisclosureRow：正文在 = 展开，挂同一套揭示 + 收起动效。 */
function syncContextRows(flow, bodies, heights) {
  for (const body of (bodies ? Array.from(bodies).filter((el) => el.hasAttribute("data-context-injection-body")) : flow.querySelectorAll(CTX_BODY))) {
    if (!heights || heights.has(body)) revealBody(body, heights ? heights.get(body) : undefined);
    const root = body.parentElement;                          // DisclosureRow 的 {open && children} → 正文是根的直接子节点
    if (root) wireDisclosure(root, (el) => el.querySelector(CTX_BODY) !== null, CTX_BODY, null);
  }
}

/* 穿插正文（保留 + 分隔线） */
/** 折叠后仍保留的穿插正文行：不套窗，只用答案行上的一条横线跟正式回答分开。 */
function syncTextWindows(flow, collected, scope = SCOPE.FULL) {
  const keepText = state.keepInterleavedText !== false;
  const turns = (collected ? collected.turns : collectTurns().turns);
  const runTurn = scope === SCOPE.TURN && collected ? String(collected.runningTurn === null || collected.runningTurn === undefined ? collected.lastTurn : collected.runningTurn) : null;
  for (const [turn, turnRows] of turns) {
    if (scope === SCOPE.TURN && String(turn) !== runTurn) continue;
    const answerRow = answerRowOf(turnRows);   // 复用 syncTurns 已算好的按轮 memo（answerRowCache）
    if (!keepText || answerRow === null) {     // 原语义保持：不保留穿插正文 ⇒ 该轮 answer-sep 一律清掉
      if (answerRow) answerRow.removeAttribute("data-dshsf-answer-sep");
      continue;
    }
    let keptText = false;
    for (const row of assistantRowsOf(turnRows)) {   // 复用同一份 assistant 行列表；只判断"有没有"
      if (row === answerRow || row.hasAttribute("data-dshsf-folded") || !hasText(row)) continue;
      if (assistantBody(row)) { keptText = true; break; }   // 穿插正文不再套限高小窗：只靠 answer-sep 横线与正式回答分开
    }
    answerRow.toggleAttribute("data-dshsf-answer-sep", keptText);   // 有穿插正文才画线
  }
}

/* ------------------------------------------------------ 火星特效（独立） -- */
/** 小窗自己在滚时才溅：贴底边往上飞，additive 冷蓝光。独立模块，只认元素+配置；空闲 tick 返回 false。 */
const SPARK_BAND = 64;       // 火星"band"高度（px）：肉眼看的那一段（渐隐也发生在这里）
const SPARK_DRIFT = 96;      // 画布在 band 之上多留的余量：画布随写头下移时粒子会被反向平移顶到上方，不留就被裁掉上沿
const SPARK_DROP = 44;       // 画布在地面线之下多留的余量（给"朝下飘"的火星；不留就只剩半个扇面）
const SPARK_H = SPARK_BAND + SPARK_DRIFT;
const SPARK_FORGE_RATE = 30;  // 锻打火星的发射速率（颗/秒，满强度；密度滑条再乘上去）
const SPARK_END_RATE = 0.45;  // 两端端点额外的火星量（相对主流量的比例）：端点更密、且朝窗口内迸
const SPARK_END_W = 12;       // 端点的横向范围（px）：这个宽度内算"端点"
// 找"正文"时要跳过的子树：思考块、工具卡（bash 卡）——锻打只属于答案正文。这两个契约常量放在本节内：
// test/spark.mjs 会把本节整段抽出来单独跑，不能引用节外符号；全模块共用这一份。
const THINK = '[data-variant="think"]';
const TOOL_CARD = "[data-tool], [data-sample='bash']";   // bash 卡走 BashRow，根上没有 data-tool
const SPARK_SKIP = THINK + ", " + TOOL_CARD;
const SPARK_MAX = 96;        // 单个小窗的粒子上限（预算；满了就不再生成）
const SPARK_RATE = 42;       // 满强度下每秒生成几颗
/* 摩擦亮度 ↔ 滚动速度的映射（形状是常数，旋钮在设置里只有颜色/密度/速度）： */
const SPARK_LIT_MAX = 2.4;      // 亮度曲线满值（画的时候映射到描边的 1.35 上限）
const SPARK_LIT_LO = 0.35;      // 曲线起点：u（速度/基准）低于它基本不发光
const SPARK_LIT_HI = 5;         // 曲线顶端：u 到这里算拉满
const SPARK_LIT_CURVE = 0.6;    // 曲线形状：<1 = 低段抬起来（压缩），1 = 线性
const SPARK_EMIT_MAX = 1.8;     // 满强度发射率倍率（恒定发射率：密度观感不随输出速度变化）
const SPARK_EMIT_BASE = 0.55;   // 最慢时的发射率占比：速度只做温和的疏密变化，慢输出也不至于没火星
const SPARK_REF_MIN = 0.35;     // 基准速度下限（px/16ms）：输出很慢时也保留灵敏度
const SPARK_REF_MAX = 2.5;      // 基准速度上限：到顶后不再按输出速度归一化 → 亮度继续随绝对速度涨
const SPARK_TAU_FLOW = 200;     // 输出速度 EMA 时间常数（ms）
const SPARK_TAU_LIT = 90;       // 亮度 EMA 时间常数（ms）
const SPARK_COOL_AFTER = 80;    // 停手多久开始退温（ms）
const SPARK_TAU_COOL = 140;     // 余温衰减时间常数（ms）
const SPARK_TRAIL = 0.04;    // 拖尾时长（秒）：金属火星是短划线，不是点
const SPARK_GLOW_H = 26;     // 底边热光带的高度（px，向上渐隐；渐变只在宽度变化时重建，一帧一次 fillRect）
/** "#rgb" / "#rrggbb" / "rgb(...)" -> [r,g,b]；认不出就用兜底色。 */
function sparkRgb(value, fallback) {
  const text = String(value == null ? "" : value).trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const s = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
    return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
  }
  const fn = /^rgba?\(([^)]+)\)$/i.exec(text);
  const rgb = fn ? fn[1].split(",").slice(0, 3).map((x) => Math.round(Number(x))) : null;
  return rgb && rgb.every((n) => Number.isFinite(n) && n >= 0 && n <= 255) ? rgb : fallback;
}
function createSparkFx() {
  const fields = new Map();     // el -> field（只给"当前聚焦的那个窗"挂画布）
  const opt = { on: true, color: "#4fa8ff", density: 1, forge: true, forgeSpeed: 1, forgeLife: 1.3 };
  let rgb = sparkRgb(opt.color, [79, 168, 255]);
  let core = "";
  let focusEl = null;      // 磨（思考小窗）：连续，带地面倒影
  let forgeEl = null;      // 锻（正文写头）：每前移一次砸一锤，火星从落点扇形溅出
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const tone = () => { core = rgb.map((c) => Math.round(c + (255 - c) * 0.75)).join(","); };
  tone();
  const reduced = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
  const enabled = () => opt.on && !reduced();
  const enabledForge = () => enabled() && opt.forge;

  function fieldFor(el, mode, re) {
    let known = fields.get(el);
    if (known) { known.mode = mode; return known; }
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext ? canvas.getContext("2d") : null;
    if (!ctx) return null;                       // 拿不到 2d 上下文（无头/降级）：整块特效当它不存在
    canvas.dataset.dshsfSpark = "";
    // 画布挂 body 固定层（不插进正文，否则被 React 重排/滚动带走），每帧按视口坐标摆位。
    (document.body || document.documentElement).appendChild(canvas);
    known = { el, canvas, ctx, w: 0, px: null, py: null, dpr: 0, parts: [], emit: 0, glow: 0, idle: re === true ? 1e9 : 0, painted: false,
      mode, ground: mode === "forge" ? SPARK_H - SPARK_DROP : SPARK_H,
      burst: 0, nextBurst: 0.25 + Math.random() * 0.5, flash: 0, jitter: 0.5, level: 0, lastLevel: 0, flow: 0, lit: 0, emitEnd: 0,
      grad: null, gradW: 0,
      caretNode: null, caretTextLen: -1,
      strikeX: 0, strikeY: 0, forgeWarm: 0, wasFresh: re === true, lastWrite: re === true ? performance.now() : 0, emitForge: 0, range: null,
      top: el.scrollTop, height: el.scrollHeight };
    fields.set(el, known);
    return known;
  }
  function drop(el) {
    const f = fields.get(el);
    if (!f) return;
    fields.delete(el);
    if (f.canvas.parentNode) f.canvas.remove();
  }
  function focus(el) {
    const next = el && el.isConnected ? el : null;
    if (next === focusEl) return;
    focusEl = next;
    if (next && enabled()) fieldFor(next, "floor");
  }
  /** 正文写头：attach 到这个元素，效果自己盯着它的最后一行末尾砸。 */
  function forge(el) {
    const next = el && el.isConnected ? el : null;
    if (next === forgeEl) return;
    // 撒手（跑完/换行）：不立刻摘画布，让还在飞的火星烧完；烧完后 tick 会自己把画布摘掉。
    forgeEl = next;
    if (next && enabledForge()) fieldFor(next, "forge");
  }
  function setOptions(next) {
    if (!next) return;
    if ("on" in next) opt.on = next.on !== false;
    if ("color" in next) { rgb = sparkRgb(next.color, rgb); tone(); }
    if ("density" in next) { const n = Number(next.density); opt.density = clamp(Number.isFinite(n) ? n : 1, 0.2, 3); }
    if ("forge" in next) opt.forge = next.forge !== false;
    if ("forgeSpeed" in next) { const n = Number(next.forgeSpeed); opt.forgeSpeed = Number.isFinite(n) ? clamp(n, 0.2, 4) : 1; }
    if ("forgeLife" in next) { const n = Number(next.forgeLife); opt.forgeLife = Number.isFinite(n) ? clamp(n, 0.2, 5) : 1.3; }
    if (enabled() && focusEl) fieldFor(focusEl, "floor");
    if (enabledForge() && forgeEl) fieldFor(forgeEl, "forge");
  }
  function reset() { for (const el of Array.from(fields.keys())) drop(el); focusEl = null; forgeEl = null; }

  /* 火星燃料=小窗自己滚：speed=|ΔscrollTop|/dt16，flow=EMA(|ΔscrollHeight|/dt16)，k=clamp((speed/ref-0.35)/4.65,0,1)^0.6，emit=1.8(0.55+0.45k)；>80ms 不滚按 τ=140ms 退温、<0.02 归零。 */
  function readLevel(f, dt, top, height) {
    const per = Math.max(1, dt / 16);
    const moved = top - f.top;
    const speed = Math.abs(moved) / per;                                   // 实际滚动速度（px / 16ms）
    const flow = Math.max(0, height - f.height) / per;                     // 当前输出速度（内容长得多快）
    const dir = clamp(moved / per / 8, -1, 1);
    f.top = top;
    f.height = height;
    f.flow += (flow - f.flow) * (1 - Math.exp(-dt / SPARK_TAU_FLOW));       // 输出速度慢速 EMA（不跟单帧抖）
    const ref = clamp(f.flow * 0.6, SPARK_REF_MIN, SPARK_REF_MAX);
    const u = speed / ref;                                                // 归一化：1 ≈ 正好跟上输出
    const v = clamp((u - SPARK_LIT_LO) / (SPARK_LIT_HI - SPARK_LIT_LO), 0, 1);
    const k = Math.pow(v, SPARK_LIT_CURVE);
    f.idle = speed > 0.05 ? 0 : f.idle + dt;
    const cool = f.idle <= SPARK_COOL_AFTER ? 1 : Math.exp(-(f.idle - SPARK_COOL_AFTER) / SPARK_TAU_COOL);
    f.lit += (SPARK_LIT_MAX * k * cool - f.lit) * (1 - Math.exp(-dt / SPARK_TAU_LIT));
    const raw = SPARK_EMIT_MAX * (SPARK_EMIT_BASE + (1 - SPARK_EMIT_BASE) * k) * cool;
    const level = raw < 0.02 ? 0 : raw;          // 归零阈值：低于它就彻底撒手，帧循环才停得下来
    const resume = level > 0.05 && f.lastLevel <= 0.05;       // 停过又滚起来：滚筒重新咬上金属
    f.lastLevel = level;
    return { level, dir, resume };
  }
  /** 正文写头：最后一个"有字"的文本节点末尾，用 Range 取最后一个字的矩形（一帧一次读，复用同一个 Range）。 */
  /** 子树里最后一个"有字"的文本节点（从后往前走，碰到就收工；跳过我们自己的火星层）。 */
  function lastTextIn(root) {
    const walk = (el, depth) => {
      if (depth > 24) return null;
      for (let kid = el.lastChild; kid; kid = kid.previousSibling) {
        if (kid.nodeType === 3) { if (kid.nodeValue && kid.nodeValue.trim()) return kid; continue; }
        if (kid.nodeType !== 1) continue;
        if (kid.matches && kid.matches(SPARK_SKIP)) continue;   // 思考/工具/自家层：不是正文，跳过整棵子树
        const hit = walk(kid, depth + 1);
        if (hit) return hit;
      }
      return null;
    };
    return walk(root, 0);
  }
  function caretPoint(f) {
    const node = lastTextIn(f.el);
    if (!node) return null;
    f.caretNode = node;
    f.caretTextLen = node.nodeValue.length;
    try {
      const range = f.range || (f.range = document.createRange());
      const len = node.nodeValue.length;
      range.setStart(node, Math.max(0, len - 1));
      range.setEnd(node, len);
      const rect = range.getBoundingClientRect();
      return rect && (rect.width || rect.height) ? rect : null;
    } catch { return null; }
  }
  /** 一颗锻打火星：从"写头那一小片"（spot = 画布局部坐标）向四周缓慢扩散。 */
  function one(f, spot, power) {
    const count = f.parts.length >= SPARK_MAX ? 0 : 1;
    for (let i = 0; i < count; i += 1) {
      // 锻打：从落点**向四周**缓慢扩散（不是朝上一个扇面），像溅出来的一小团火星
      const angle = Math.random() * Math.PI * 2;
      const speed = (20 + Math.random() * 60) * power * opt.forgeSpeed;   // 慢：飘出去而不是溅出去（速度可配）
      const ttl = opt.forgeLife * (0.7 + Math.random() * 0.6);   // 寿命可配（默认 1.3s → 0.9~1.7s）
      // 落点只在"写头那一行"上抖，别用"最近写过的一片字"的包围盒（换行横跨两行，火星会跑到没写字的地方）。
      const x = spot ? spot.x + (Math.random() - 0.5) * 56 : Math.random() * f.w;
      const y = spot ? spot.y : f.ground - 1;
      f.parts.push({
        x: clamp(x, 1, f.w - 1), y: clamp(y - 1 - Math.random() * 3, 2, f.ground - 1),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        g: 0.22,                       // 锻造的火星是飘的：几乎不吃重力，慢慢散开再淡掉
        ttl, life: ttl,
        r: 0.6 + Math.random() * 1.1,
        heat: 0.7 + Math.random() * 0.3,
      });
    }
    f.flash = 1;
    return count > 0;
  }
  /** 锻打：写头前移够多、且离上一锤够久 → 砸一锤。 */
  function forgeTick(f, caret, spot, dtms) {
    const now = performance.now();
    f.jitter = f.jitter * 0.72 + Math.random() * 0.28;
    if (!caret) { f.forgeWarm = 0; return f.forgeWarm > 0.01; }
    // 连续细流（不要攒批）：团状发射会让整团以 ~7Hz 明暗脉动，160Hz 屏上肉眼可见地闪——只在写字时出现。
    const moved = Math.abs(caret.right - f.strikeX) + Math.abs(caret.bottom - f.strikeY);
    if (moved > 0.6) { f.strikeX = caret.right; f.strikeY = caret.bottom; f.lastWrite = now; }
    const fresh = now - (f.lastWrite || 0) < 350;                 // 最近 350ms 还在写字
    f.forgeWarm = clamp((f.forgeWarm || 0) + (fresh ? dtms : -dtms * 1.4) / 200, 0, 1);   // 起手 ~0.2s 爬到满速，停手 ~0.14s 退完
    if (fresh && !f.wasFresh && spot) for (let i = 0; i < 4; i += 1) one(f, spot, 0.7);   // 重新开写：补一小撮
    f.wasFresh = fresh;
    if (!spot) return f.forgeWarm > 0.01;
    const rate = SPARK_FORGE_RATE * opt.density * (0.65 + 0.7 * f.jitter) * f.forgeWarm;
    f.emitForge = (f.emitForge || 0) + rate * (dtms / 1000);
    let n = Math.floor(f.emitForge);
    f.emitForge -= n;
    const power = clamp(0.7 + moved / 60, 0.7, 1.6);
    while (n > 0) { n -= 1; if (!one(f, spot, power)) break; }
    return f.forgeWarm > 0.01;   // 还在发射才续帧（否则帧循环会被这里永远吊住）
  }
  /** 把画布摆到视口坐标（x=左边缘，y=底边）；画布一挪粒子要反向平移，否则整团会跟着布局跳。 */
  function place(f, x0, y0) {
    const x = Math.round(x0);
    const top = Math.round(y0 - SPARK_H);
    if (f.px === x && f.py === top) return;
    if (f.px !== null) {
      const dx = x - f.px;
      const dy = top - f.py;
      if (dx || dy) for (const p of f.parts) { p.x -= dx; p.y -= dy; }
    }
    f.px = x;
    f.py = top;
    f.canvas.style.transform = "translate(" + x + "px," + top + "px)";
  }
  function resize(f, w) {
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    if (Math.abs(f.w - w) < 2 && f.dpr === dpr) return;   // ±1px 抖动不重设位图：重设会清空画布 = 火星闪一下
    if (f.parts.length && f.w > 0 && f.dpr === dpr && Math.abs(f.w - w) < 12) return;   // 有火星在飞就先别重设（位图重建会清屏）
    f.w = w;
    f.dpr = dpr;
    f.canvas.style.width = w + "px";
    f.canvas.style.height = SPARK_H + "px";
    f.canvas.width = Math.max(1, Math.round(w * dpr));
    f.canvas.height = Math.max(1, Math.round(SPARK_H * dpr));
    f.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  /** 一颗火星：底边随机点溅起（整条边都在磨）；摩擦流浅角度贴地擦行，迸发陡而快。 */
  function emitSpark(f, dir, boom) {
    if (f.parts.length >= SPARK_MAX) { f.emit = 0; f.burst = 0; return; }
    const skid = !boom && Math.random() < 0.45;
    const ttl = (boom ? 0.36 : 0.3) + Math.random() * 0.5;
    f.parts.push({
      x: clamp(Math.random() * f.w, 1, f.w - 1),
      y: f.ground - 1 - Math.random() * 3,
      vx: (Math.random() - 0.5) * (boom ? 170 : skid ? 230 : 70) - dir * (boom ? 60 : 26),
      vy: boom ? -(130 + Math.random() * 190) : skid ? -(8 + Math.random() * 46) : -(90 + Math.random() * 210),
      ttl, life: ttl,
      r: (boom ? 0.8 : 0.6) + Math.random() * 1.2,
      heat: (boom ? 0.85 : 0.6) + Math.random() * 0.4,
    });
  }
  /** 两端端点：比别处更密，而且朝窗口内飞（左端往右、右端往左）。 */
  function emitSparkEnd(f, side, boom) {
    if (f.parts.length >= SPARK_MAX) { f.emit = 0; f.emitEnd = 0; f.burst = 0; return; }
    const inward = side < 0 ? 1 : -1;
    const boost = boom ? 1.4 : 1;
    const ttl = (boom ? 0.36 : 0.3) + Math.random() * 0.5;
    f.parts.push({
      x: side < 0 ? Math.random() * SPARK_END_W : f.w - Math.random() * SPARK_END_W,
      y: f.ground - 1 - Math.random() * 3,
      vx: inward * (70 + Math.random() * 170) * boost,
      vy: -(70 + Math.random() * 190) * boost,
      ttl, life: ttl,
      r: (boom ? 0.8 : 0.6) + Math.random() * 1.1,
      heat: (boom ? 0.85 : 0.65) + Math.random() * 0.35,
    });
  }
  function emit(f, s, level, dir, resume) {
    if (level <= 0 || f.w < 8) return;
    f.level = level;
    f.jitter = f.jitter * 0.72 + Math.random() * 0.28;   // 整条边的亮度抖动：摩擦的"沙沙"感
    f.emit += SPARK_RATE * opt.density * level * s;
    f.nextBurst -= s;
    if (resume) { f.burst = Math.max(f.burst, Math.round((5 + Math.random() * 7) * opt.density)); f.nextBurst = 0.6; f.flash = 1; }
    if (f.nextBurst <= 0) {
      f.burst = Math.max(4, Math.round((6 + Math.random() * 12) * opt.density));
      f.nextBurst = 0.65 + Math.random() * 0.85 - 0.3 * Math.min(1, level);   // 一阵之后先安静下来，下一阵才有"迸"的感觉
      f.flash = 1;
    }
    let count = Math.floor(f.emit);
    f.emit -= count;
    let boom = 0;
    if (f.burst > 0) { boom = Math.min(f.burst, Math.max(2, Math.round(9 * Math.min(2, opt.density)))); f.burst -= boom; }   // 一阵急火：一两帧内放完，才有"迸"的对比
    for (let i = 0; i < count; i += 1) emitSpark(f, dir, false);
    for (let i = 0; i < boom; i += 1) emitSpark(f, dir, true);
    f.emitEnd += SPARK_RATE * opt.density * level * s * SPARK_END_RATE;   // 两端再加一股，朝内
    let ends = Math.floor(f.emitEnd);
    f.emitEnd -= ends;
    if (boom > 0) ends += Math.min(4, boom);                              // 迸发时两端跟着炸
    for (let i = 0; i < ends; i += 1) emitSparkEnd(f, i % 2 === 0 ? -1 : 1, boom > 0);
  }
  function step(f, s) {
    const parts = f.parts;
    const drag = Math.pow(0.25, s);
    f.flash = Math.max(0, f.flash - s * 3);
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const p = parts[i];
      p.life -= s;
      if (p.life <= 0) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
      p.vy += 620 * (p.g === undefined ? 1 : p.g) * s;
      p.vx *= drag;
      p.vy *= drag;
      p.x += p.vx * s;
      p.y += p.vy * s;
      if (f.mode === "forge") {
        if (p.y > SPARK_H) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }   // 落出画布下沿才回收：地面线以下那段留白里，朝下的火星照样看得见
      } else if (p.y > f.ground - 2 && p.vy > 0) {   // 擦到地面线：跳一下然后很快熄灭（只有"磨"有地面；锻打的火星是飘的，不弹）
        p.y = f.ground - 2;
        p.vy *= -0.28;
        p.vx *= 0.7;
        p.life = Math.min(p.life, 0.1 + Math.random() * 0.12);
      }
    }
  }
  function draw(f) {
    const ctx = f.ctx;
    const parts = f.parts;
    ctx.clearRect(0, 0, f.w, SPARK_H);
    f.painted = parts.length > 0;
    if (!parts.length) return;
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    // 贴小窗底边的一道热：向上渐隐的热光带+贴边芯线，亮度取 f.lit × 摩擦抖动（flash = 迸发额外一闪）。
    const lit = Math.min(1.35, f.flash * 1.1 + (f.lit || 0) * 0.56 * (0.75 + 0.25 * f.jitter));
    if (f.mode !== "forge" && lit > 0.02 && f.w > 4) {
      if (!f.grad || f.gradW !== f.w) {                          // 渐变只在宽度变了才重建（每帧建渐变是最贵的画法之一）
        const g = ctx.createLinearGradient(0, f.ground + 7, 0, f.ground - SPARK_GLOW_H);
        g.addColorStop(0, "rgba(" + core + ",0.40)");
        g.addColorStop(0.42, "rgba(" + rgb.join(",") + ",0.13)");
        g.addColorStop(1, "rgba(" + rgb.join(",") + ",0)");
        f.grad = g;
        f.gradW = f.w;
      }
      ctx.globalAlpha = Math.min(1, lit);
      ctx.fillStyle = f.grad;
      ctx.fillRect(0, f.ground - SPARK_GLOW_H, f.w, SPARK_GLOW_H + 8);
      ctx.strokeStyle = "rgb(" + core + ")";
      ctx.globalAlpha = Math.min(1, lit * 0.9);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, f.ground - 0.75);
      ctx.lineTo(f.w, f.ground - 0.75);
      ctx.stroke();
      ctx.fillStyle = "#000";
    }
    for (let pass = 0; pass < 2; pass += 1) {
      ctx.strokeStyle = pass === 0 ? "rgb(" + rgb.join(",") + ")" : "rgb(" + core + ")";
      for (const p of parts) {
        const a = p.life / p.ttl;
        const below = p.y - f.ground;   // >0 = 在地面线**以下**（只有锻打的火星会到这里：写头那行下面留了一段）
        const edge = below > 0
          ? Math.max(0, (SPARK_H - p.y) / 20)                                        // 画布下沿 20px 内渐隐：飘出画布的瞬间不能"啪"地断掉
          : Math.min(1, Math.max(0, (SPARK_BAND - (f.ground - p.y)) / 24));           // 往上越远越淡（与画布高度无关）
        ctx.globalAlpha = Math.max(0, (pass === 0 ? a * a * 0.5 : a * 0.9) * edge * p.heat);
        ctx.lineWidth = pass === 0 ? p.r * 2.6 : p.r;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * SPARK_TRAIL, p.y - p.vy * SPARK_TRAIL);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
  /** 先只读收集、后集中写（与主循环同一条规矩）；返回"还有火星或还在发光"。 */
  function tick(dt, textStampAt) {
    // 需要发光却没有画布（关掉又打开、切了窗、被摘过）：自动重挂
    if (enabled() && focusEl && focusEl.isConnected && focusEl.clientHeight > 0 && !fields.has(focusEl)) fieldFor(focusEl, "floor", true);
    if (enabledForge() && forgeEl && forgeEl.isConnected && !fields.has(forgeEl)) fieldFor(forgeEl, "forge", true);
    if (fields.size === 0) return false;
    const dtms = dt || 16;
    const s = clamp(dtms / 1000, 0.002, 0.064);
    const plan = [];
    for (const [el, f] of Array.from(fields)) {
      if (!el.isConnected) { drop(el); continue; }
      // 宽度取火星层自己的（= 窗口内容宽度，已扣掉滚动条槽与左右内边距），画布位图才不会左右被挤
      const rect = el.getBoundingClientRect();          // 画布要贴到哪儿：视口坐标（这一帧只读一次）
      // 离屏停绘；回屏摘场
      const away = (f.el === focusEl || f.el === forgeEl) && (rect.bottom < -400 || rect.top > window.innerHeight + 600);
      if (away) { f.away = true; plan.push({ f, away: true }); continue; }
      if (f.away) { f.away = false; plan.push({ f, warmup: true }); continue; }
      if (el === f.el && f.mode === "forge") {
        // 已经没有新字、但火星还在飞：继续跑帧把它烧完（跑完底下会把画布摘掉）
        const cooling = f.parts.length > 0;
        const caret = el === forgeEl && enabledForge() && (textStampAt === undefined || performance.now() - textStampAt < 350 || f.forgeWarm > 0.01) ? caretPoint(f) : null;
        if (caret || (el === forgeEl && enabledForge())) plan.push({ f, hot: true, w: el.clientWidth, x: rect.left, y: (caret ? caret.bottom : rect.bottom) + SPARK_DROP, caret });
        else if (cooling) plan.push({ f, hot: true, cooling: true });    // 已经撒手但还有火星在飞：继续跑帧把它们烧完
        else { f.level = 0; f.lit = 0; plan.push({ f, hot: false }); }
      } else if (el === focusEl && enabled() && el.clientHeight > 0) {
        plan.push({ f, hot: true, w: el.clientWidth, x: rect.left, y: rect.bottom, top: el.scrollTop, height: el.scrollHeight });
      } else { f.level = 0; f.lit = 0; plan.push({ f, hot: false }); }
    }
    let busy = false;
    for (const item of plan) {
      const f = item.f;
      if (item.away) { if (f.painted) { f.parts.length = 0; draw(f); } continue; }   // 离屏：清一次
      if (item.warmup) { drop(f.el); continue; }                                       // 回屏：摘场
      if (item.hot && f.mode === "forge") {
        if (!item.cooling) {
          resize(f, item.w);
          place(f, item.x, item.y);                    // 地面线（= 画布底边往上 SPARK_DROP）= 写头那一行的底边
        }
        const caret = item.caret;
        const spot = caret ? {                         // 写头 → 画布局部坐标（不额外读布局）
          x: caret.left - f.px + (caret.right - caret.left) * 0.5,
          y: clamp(caret.bottom - f.py, 4, f.ground - 1),
        } : null;
        if (forgeTick(f, caret, spot, dtms)) busy = true;
      } else if (item.hot) {
        const { level, dir, resume } = readLevel(f, dtms, item.top, item.height);
        resize(f, item.w);
        place(f, item.x, item.y);                      // 画布底边 = 窗口底边（贴边）
        emit(f, s, level, dir, resume);
        if (level > 0) busy = true;
      }
      step(f, s);
      if (f.parts.length) busy = true;
      if (f.parts.length) draw(f);
      else if (item.hot) { if (f.painted) draw(f); }   // 刚烧完：清一次屏，别把上一帧的火星冻在画布上
      else drop(f.el);                                 // 不再发光（关掉/失焦/跑完）：画布摘掉，DOM 不留东西
      // 火星烧完、而且**已经不是当前锚点**：这一帧就撤干净（否则帧循环一停手它会一直留在表里）。
      // ⚠ 当前锚点不能在这里摘：字段重建会把一次大位移当成刚写了字（凭空砸火星）。
      if (!f.parts.length && f.el !== focusEl && f.el !== forgeEl) drop(f.el);
    }
    return busy;
  }
  return { focus, forge, setOptions, tick, reset };
}
/* 逐行现场：折叠与小窗判定的事实来源（必须在 sparks 工厂之外声明 —— startController 的 rows 要引用它）。 */
const sparks = createSparkFx();

/* 控制器 */
let scheduled = false;
let scanTimer = 0;          // schedule 里那个补扫定时器
let lastScan = 0;
let allowAnim = false;                       // 首屏不做动效（几十个过渡是加载卡顿主因）
let observer = null;
const SCAN_INTERVAL = 300;
const SCOPE = { FULL: "full", TURN: "turn" };   // 扫描作用域（D2a 只用 FULL；D2b 才按 TURN 裁剪）
const turnTextDirty = new Set();    // 正文变脏的轮号：characterData 按轮记账（D2b2 消费）
let pendingScope = null;            // 待扫描作用域（null=空闲；FULL 支配 TURN；单调度器 O13）
let scanLaterScope = null;          // scanLater 定时器上挂的作用域
const pendingDirtyTurns = new Set();   // TURN 扫描：本批待处理的轮（只收运行轮内）
const pendingDirtyRows = new Set();    // TURN 扫描：本批待处理的行（已过滤会话）
let lastRunningMark = null;            // 运行标记缓存（observer 维护；isConnected ∧ matches(RUNNING) 才可用）
let lastRunningTurn = null;            // 上次扫描：运行中的轮次（observer 分类基准）
let lastScanFlow = null;               // 上次扫描的会话作用域（变化 ⇒ FULL）
let rowsCache = null;                  // 文档序 ROW 数组（observer 增量维护；null=未知，下次全树重建）
let rowsCacheSet = null;               // rowsCache 成员表（建/改缓存时同步）
const tailMissing = new Set();         // 负缓存：已确认没有 tail 的轮（FULL/会话边界清空；新增 tail 时删）
let qCardRowsCache = null;             // 跨扫：带提问工具卡的行（FULL 全量重建；TURN 用 dirtyRows 增量）
let qReplyRowsCache = null;            // 跨扫：带 question-reply 的行
let rowsIndexCache = null;             // row → 文档序下标（pin 增量插入用；与 rowsCache 同生命周期）
let turnsCache = null;                 // { rows, map } 与 rowsCache 同身份（F3：turn → 行数组，插入序=首次出现序）
let newestUserCache = null;            // 最后一个 user 行（行索引同遍维护）
let textFallbackTimer = 0;          // 纯文本批的有界兜底（1s 周期上限；武装后不因新批重置）
let textFallbackArmed = false;
let textStamp = 0;                  // forge 文本版本：characterData 批打点
/** 纯文本批不触发全扫；但只有扫描才收敛的状态（提问卡/收起/置顶文案）需要周期兜底：1s 一次、有界。 */
function armTextFallback() {
  if (textFallbackArmed || disposed) return;
  textFallbackArmed = true;
  const g = genCount;                       // 武装时的代际：热重载后的旧 timer 不许再排扫描
  textFallbackTimer = setTimeout(() => {
    textFallbackTimer = 0;
    textFallbackArmed = false;
    if (disposed || genCount !== g) return;
    if (performance.now() - lastScan >= 1000) schedule();   // 刚扫过不补：兜底只补"过期"的那一次
  }, 1000);
}
/** 还有没做完的活（队列/收起配额/起滑等待）⇒ 纯文本批也必须照旧全扫，别让重试停摆（O2）。 */
function pendingWork() {
  if (busyWork || clickQueue.length !== 0 || settleArm !== null) return true;
  if (closeBudget > 0) return false;
  for (const root of autoThinks) if (root.dataset.dshsfCloseTimer) return true;   // 收起配额用完且有窗等着收：下一扫放开配额
  return false;
}

function winMoving() {
  for (const el of liveWindows) {
    const ch = el.isConnected ? el.clientHeight : 0;
    if (ch === 0) continue;
    const sh = el.scrollHeight;
    const want = el.dataset.dshsfClosing === "1" ? null : Math.min(sh, windowCap());
    if (want === null || el.dataset.dshsfH === undefined || Math.abs(want - Number(el.dataset.dshsfH)) > 0.5) return true;
    if (winOf(el).writer === "us" && sh - ch - el.scrollTop > 0.5) return true;
  }
  const sc = followScroller;
  if (sc === null || state.showJumpButton === false) return false;
  return (sc.scrollHeight - frameCh - sc.scrollTop > 24) !== document.documentElement.hasAttribute("data-dshsf-jumpgate");
}

function scanStructure(scope = SCOPE.FULL) {
  if (disposed) return;
  try { scanStructureInner(scope); }
  catch (error) { reportFailure("scan", error); }   // 失败路径打日志后吞掉：rAF/定时器回调里不许炸
  finally { scanRows = null; scanRunningMark = null; scanRunningKnown = false; scanQCards = null; scanQReady = false; }   // 扫描作用域结束（含抛错）
}
/** 全局运行态刷新（每扫必跑）：运行标记 → 粘性 → 收尾边沿 → 回尾；保持抽段前的语句与执行顺序。 */
function refreshState(flow) {
  // 运行态带粘性：标记消失即当跑完，步骤/工具交接空档会误折；只有连续 RUN_GRACE_MS 无运行标记才算结束。
  const stamp = performance.now();
  const collected = collectTurns();                     // 提前取一次：运行判定要用最后一轮
  // 契约自检：有 2 轮以上却无 [data-turn-tail] 说明内核 DOM 变了，只报警不猜；回尾只认新发消息。
  {
    const newestUser = newestUserCache;   // F3：行索引重建/追加时同遍维护（不再每扫反向 O(rows)）
    const uKey = newestUser === null ? null : (newestUser.getAttribute("data-chat-flow-key") || (newestUser.getAttribute("data-chat-turn") || "") + ":" + String(newestUser.textContent || "").length);
    if (uKey !== null && lastUserKey !== null && uKey !== lastUserKey && state.returnToTail !== false
      && !(writer === WRITER_US && goalKind === "tail")) navigate({ kind: "tail" });
    if (uKey !== null) lastUserKey = uKey;
  }
  const markRunning = scanRunningMark !== null;   // 复用扫描开头那次 RUNNING 查询（flow === chatScope()）
  if (markRunning) lastRunningAt = stamp;
  else if (runningSticky) {
    // 标记没了、粘性还在：跑完那一刻之后没有 DOM 变化就不会再有扫描，所以这里自己排一次收尾（只做一次）。
    clearTimeout(runGraceTimer);
    runGraceTimer = setTimeout(schedule, Math.max(32, lastRunningAt + RUN_GRACE_MS - stamp + 32));
  }
  runningSticky = lastRunningAt !== 0 && stamp - lastRunningAt < RUN_GRACE_MS;
  // 最后一轮还没结束（官方没加 tail actions）→ 一定还在跑，哪怕此刻没流式标记（两步之间/工具执行/刚提交）。
  const openLastTurn = collected.lastTurn !== null && !turnClosed(collected.lastTurn);
  const running = markRunning || runningSticky || openLastTurn;
  // 自动 settle 后本轮继续流式 / 新轮无 user 行：接回底部；用户主动上滚或点开折叠已清 autoTail，不抢。
  if (running && autoTail && writer === WRITER_US && goalKind === "none" && !navActive) rearm();
  // D2b2 分类基准：observer 据此判断「本批是否只在运行轮内部」；FULL/TURN 都回写。
  if (wasRunning && running && lastRunningTurn !== null && String(lastRunningTurn) !== String(collected.lastTurn)) foldHold.add(String(lastRunningTurn));
  if (!running) lastRunningTurn = null; else if (collected.runningTurn !== null) lastRunningTurn = collected.runningTurn;
  lastRunningMark = scanRunningMark;
  lastScanFlow = flow;
  if (wasRunning && !running) {                       // 刚跑完这一轮：先起滑，本轮折叠压到滑完（settleTurn）
    const turn = collected.runningTurn === null || collected.runningTurn === undefined ? collected.lastTurn : collected.runningTurn;
    armSettle(flow, turn);                           // 等布局静再起滑
  }
  settleYield(collected);
  if (foldHold.size !== 0) {
    const sc = mainScroller();
    if (!(writer === WRITER_US && goalKind === "tail" && sc !== null && sc.scrollHeight - sc.clientHeight - readTop(sc) > 1)) foldHold.clear();
  }
  wasRunning = running;
  return { collected, running };
}
/** TURN 扫描升级判据（入口/中途共用）：任何一条拿不准 ⇒ FULL，且不在同一次里做全量。 */
function needFull(scope, live) {
  if (scope !== SCOPE.TURN) return false;
  if (rowsCache === null || rowsIndexCache === null || turnsCache === null || pinRowsSet === null || qCardRowsCache === null || state.mode !== "fold") return true;
  if (lastRunningTurn === null || lastScanFlow === null || chatScope() !== lastScanFlow) return true;
  if (live === undefined) return false;
  if (!live.running || live.collected.lastTurn === null) return true;
  // 运行轮判定：有运行标记用标记行所属轮；标记暂缺（模型思考/工具执行空档）退回 lastTurn 必须是同一轮。
  if (live.collected.runningTurn === null) { if (String(live.collected.lastTurn) !== String(lastRunningTurn)) return true; }
  else if (String(live.collected.runningTurn) !== String(lastRunningTurn)) return true;
  if (turnClosed(live.collected.lastTurn)) return true;
  return false;
}
/** 运行标记：先信 observer 缓存（isConnected∧matches），再运行轮尾部反向早停查，最后全局查。 */
function resolveRunningMark() {
  const mark = lastRunningMark;
  if (mark !== null && mark.isConnected && typeof mark.matches === "function" && mark.matches(RUNNING) && chatScope().contains(mark)) return mark;   // F4：缓存必须仍属本会话
  if (mark !== null) lastRunningMark = null;                 // MS-F1：缓存失效立即清掉，别让每次交接都重验它
  const rows = rowsCache;
  if (rows !== null) {
    const target = lastRunningTurn;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i];
      if (target !== null && String(row.getAttribute("data-chat-turn")) !== String(target)) break;   // MS-F1：运行轮行桶在尾部，越界即停（不扫全 rows）
      const hit = row.querySelector(RUNNING);
      if (hit !== null) return hit;
    }
    if (target !== null) return null;                       // MS-F1：轮已知但标记暂缺 ⇒ 交给 sticky/openLastTurn/下一次 FULL，不再全树兜底
  }
  return chatScope().querySelector(RUNNING);
}
/** TURN 扫描的 Q 卡登记：只查脏行子树，并维护跨扫成员表（全量成员表只由 FULL 重建）。 */
function syncQScoped(dirtyRows) {
  for (const row of dirtyRows) {
    const card = row.matches(Q_TOOL_SEL) ? row : row.querySelector(Q_TOOL_SEL);
    if (card !== null) { if (qCardRowsCache !== null) qCardRowsCache.add(row); if (scanQCards !== null) scanQCards.add(card); }
    else if (qCardRowsCache !== null) qCardRowsCache.delete(row);
    if (row.querySelector(Q_REPLY) !== null) { if (qReplyRowsCache !== null) qReplyRowsCache.add(row); }
    else if (qReplyRowsCache !== null) qReplyRowsCache.delete(row);
  }
}
/** TURN 级扫描（D2b2 §5）：只做运行轮脏行 + 必要全局段；不重置动画/收起预算，不清全量缓存。 */
function scanTurn() {
  if (needFull(SCOPE.TURN)) { schedule(SCOPE.FULL); return; }
  if (pendingDirtyTurns.size === 0 && pendingDirtyRows.size === 0) return;   // 已被更宽的扫描消费
  const flow = chatScope();
  scanRows = null; scanRunningKnown = true; scanRunningMark = resolveRunningMark();
  scanQCards = new Set(); scanQReady = false;   // 预置 scoped 卡片集：syncWindows 里的 scanQInit() 不会跑全局查询
  const { collected, running } = refreshState(flow);
  if (needFull(SCOPE.TURN, { collected, running })) { schedule(SCOPE.FULL); return; }
  for (const turn of pendingDirtyTurns) answerRowCache.delete(turn);   // 结构变 ⇒ 该轮答案行 memo 失效
  for (const turn of turnTextDirty) answerRowCache.delete(turn);       // 文本变 ⇒ 同上
  const dirtyRows = [];
  for (const row of pendingDirtyRows) if (row.isConnected && flow.contains(row)) dirtyRows.push(row);
  const bodies = new Set();
  for (const row of dirtyRows) for (const body of row.querySelectorAll(BODY_ANY)) bodies.add(body);
  syncQScoped(dirtyRows);
  const thinkBodies = new Set();
  const heights = new Map();
  const wantReveal = state.animations !== false && allowAnim;
  for (const body of bodies) {
    if (body.getAttribute("hidden") === SKIP) continue;
    if (body.matches(THINK_BODY)) {
      thinkBodies.add(body);
      if (body.dataset.dshsfWindow !== "reasoning") heights.set(body, body.getBoundingClientRect().height);
      continue;
    }
    const prev = body.previousElementSibling;
    if (body.hasAttribute("data-context-injection-body") || body.closest(TOOL_CARD) || (prev && prev.matches && prev.matches(TOOL_CARD))) {
      if (wantReveal && body.dataset.dshsfReveal !== "1" && body.dataset.dshsfNoReveal !== "1" && body.dataset.dshsfClosing !== "1") heights.set(body, body.getBoundingClientRect().height);
    }
  }
  syncPinRows(collected.rows, dirtyRows);   // F2：只重评脏行（增量 === pinSource 全量；拿不准自动回退全量）
  syncWindows(flow, running, collected, bodies, heights, thinkBodies);
  syncTurns(flow, running, collected, SCOPE.TURN);
  syncTextWindows(flow, collected, SCOPE.TURN);
  syncContextRows(flow, bodies, heights);
  for (const turn of pendingDirtyTurns) turnTextDirty.delete(turn);   // 已消费
  pendingDirtyTurns.clear(); pendingDirtyRows.clear();
}
function scanStructureInner(scope) {   // scope：FULL 全量 / TURN 运行轮内增量（D2b2）
  if (scope === SCOPE.TURN) { scanTurn(); return; }   // 独立路径：FULL 分支语句顺序零侵入
  animBudget = ANIM_BUDGET;              // 每次扫描重置动画配额
  answerRowCache = new Map();            // 每次扫描重算：行还在变（流式），不能跨扫描复用
  scanRows = null; scanRunningKnown = true; scanRunningMark = null; scanQCards = null; scanQReady = false;
  resetRowIndexes();   // FULL/显式扫描：重建行索引（防增量漂移）
  pendingDirtyTurns.clear(); pendingDirtyRows.clear();   // 更宽的扫描消费全部脏域
  for (const [key, el] of tailEls) if (!el.isConnected) tailEls.delete(key);   // 断连 tail 出索引（虚拟化不积累）
  tailMissing.clear(); qCardRowsCache = null; qReplyRowsCache = null; turnTextDirty.clear();
  scanRows = chatRows();
  scanRunningMark = (chatScope() || document).querySelector(RUNNING);
  rootVars();
  syncSession();                     // 换会话先把串号状态清掉（轮号复用会让运行中的轮次被折）
  const flow = chatScope();
  if (state.mode !== "fold") {
    // 顺序契约：先展开/删条，再放手 —— unfoldAll/clearChips 按 data-dshsf-row/chip 找目标，顺序反了会摘掉标记。
    if (flow) { unfoldAll(flow); clearChips(flow); }
    releaseOurVisuals();               // 完全放手 —— 连小窗正文的内联限高/变量/数据集与残余标记一起清
    activeWindow = null;               // 官方档：跟尾对象同样清空
    sparks.reset();
    for (const el of document.querySelectorAll("[data-plugin-css]")) if (el.getAttribute("data-plugin-css") === STYLE_ID) { try { el.remove(); } catch {} }                    // 官方档不再走 tick，focus(null)/forge(null) 只清引用不落画布 ⇒ 直接 reset，当场回收火星 field
    pinRows = pinSource(chatRows());   // native 分支此前只收 user 行（缺回答）
    pinRowsSet = new Set(pinRows);
    if (pinPick >= pinRows.length) pinPick = -1;
    return;
  }
  const { collected, running } = refreshState(flow);   // 全局运行态刷新（语句与执行顺序同抽段前；D2a 只搬动，不改语义）

  busyWork = false;
  closeBudget = 2;
  // 保持单次 BODY_ANY 查询：拆两次实测更慢且会改变处理顺序。
  const bodies = flow.querySelectorAll(BODY_ANY);   // 一次遍历供三处共用
  // 要动高度的正文只读一遍（防重排放大），顺手分出 think 正文给 syncWindows；答案 _bodyWrap 不量。
  const thinkBodies = new Set();
  const heights = new Map();
  const wantReveal = state.animations !== false && allowAnim;
  for (const body of bodies) {
    if (body.getAttribute("hidden") === SKIP) continue;                      // 为搜索藏起的正文不渲染，量了也是 0
    if (body.matches(THINK_BODY)) {
      thinkBodies.add(body);
      if (body.dataset.dshsfWindow !== "reasoning") heights.set(body, body.getBoundingClientRect().height);
      continue;
    }
    const prev = body.previousElementSibling;
    if (body.hasAttribute("data-context-injection-body") || body.closest(TOOL_CARD) || (prev && prev.matches && prev.matches(TOOL_CARD))) {
      if (wantReveal && body.dataset.dshsfReveal !== "1" && body.dataset.dshsfNoReveal !== "1" && body.dataset.dshsfClosing !== "1") heights.set(body, body.getBoundingClientRect().height);
    }
  }
  // 置顶条 = 用户提问行 ∪（提问不入折叠时）提问的回答；按 flow kind="question-reply" 匹配。
  pinRows = pinSource(collected.rows);   // 与 native 分支共用同一个 pinSource()
  pinRowsSet = new Set(pinRows);
  if (pinPick >= pinRows.length) pinPick = -1;
  syncWindows(flow, running, collected, bodies, heights, thinkBodies);
  syncTurns(flow, running, collected);
  syncTextWindows(flow, collected);
  syncContextRows(flow, bodies, heights);
  qCardRowsCache = new Set(scanQRows === null ? [] : scanQRows);          // 跨扫 Q 成员表：全量重建（TURN 增量维护）
  qReplyRowsCache = new Set(scanReplyRows === null ? [] : scanReplyRows);
  enterPrime(scanRows);
}
function scan() {
  lastScan = performance.now();
  scanStructure();
  anchorSync();          // 扫描刚改过布局：同一个任务里把被点行补回去，别等到绘制之后
  ensureTickLoop();
}
/** scope 归一化：本批只支持 FULL/TURN 两级，其余（含误传参数）一律 FULL（保守）。 */
const normalizeScope = (scope) => (scope === SCOPE.TURN ? SCOPE.TURN : SCOPE.FULL);
/** 取更宽的作用域：FULL 支配 TURN。 */
const mergeScope = (a, b) => (a === null ? b : (b === null ? a : (a === SCOPE.FULL || b === SCOPE.FULL ? SCOPE.FULL : SCOPE.TURN)));
function scanLater(ms, scope = SCOPE.FULL) {
  if (scanTimer) clearTimeout(scanTimer);
  scanLaterScope = mergeScope(scanLaterScope, normalizeScope(scope));
  scanTimer = setTimeout(() => { scanTimer = 0; const s = scanLaterScope; scanLaterScope = null; schedule(s); }, ms);
}
function schedule(scope = SCOPE.FULL) {
  if (disposed) return;
  if (document.hidden === true) return;   // 隐藏页不排帧
  pendingScope = mergeScope(pendingScope, normalizeScope(scope));   // 先合并：已排 rAF 时后续事件不丢
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    if (disposed || document.hidden === true) return;   // 排队期间切后台：这一帧不扫
    const next = pendingScope; pendingScope = null;   // 先取走：扫描期间的新事件累积到下一轮 rAF
    if (next === SCOPE.TURN) {                        // 运行轮内结构事件：到即扫，不占 FULL 的 300ms 节流
      scanStructure(SCOPE.TURN);
      if (busyWork) scanLater(SCAN_INTERVAL, SCOPE.FULL);
      ensureTickLoop();
      return;
    }
    const now = performance.now();
    const wait = SCAN_INTERVAL - (now - lastScan);
    if (wait <= 0) { lastScan = now; if (scanTimer) { clearTimeout(scanTimer); scanTimer = 0; scanLaterScope = null; } scanStructure(SCOPE.FULL); }
    else scanLater(wait, SCOPE.FULL);                    // 被节流挡下的这次变化，到点补扫一遍（别丢；多次变化共用同一个补扫）
    if (busyWork) scanLater(SCAN_INTERVAL, SCOPE.FULL);  // 还有没做完的展开/收起，继续排队
    ensureTickLoop();                                    // 跟随统一走帧循环，一帧只推进一次
  });
}
function startController() {
  // 热重载/重复注入时上一个实例可能还活着：先把它收掉，保证同一时刻只有一个控制器。
  try { const prev = window.__dshStreamfold; if (prev && typeof prev.dispose === "function") prev.dispose(); } catch {}
  wireToken = {}; const myToken = wireToken;   // 本代凭证
  disposed = false;                            // 同 scope 再 apply 必须复活
  failureSeen.clear();
  resetFromTail = false;
  genCount += 1;
  if (textFallbackTimer) { clearTimeout(textFallbackTimer); textFallbackTimer = 0; }   // 旧代的兜底 timer 不许跨代残留
  textFallbackArmed = false;                   // 新代重新武装兜底（不复位 ⇒ 新代永不武装 = 无界过期）
  resetRuntimeCaches("start");   // 新代不继承旧代的缓存/排队/登记（旧代 dispose 已收摊，这里兜底）
  const myGen = genCount; let myDisposed = false;   // dispose 幂等
  for (const old of document.querySelectorAll("[data-dshsf-pin]")) { try { old.remove(); } catch {} }        // 同上：置顶条只留本实例那一个
  sparks.setOptions({ on: state.sparks !== false, color: state.sparkColor, density: state.sparkDensity, forge: state.forgeSparks !== false, forgeSpeed: state.forgeSpeed, forgeLife: state.forgeLife });   // localStorage 里的设置先落地（不等宿主）
  try { scan(); } catch {}   // 首次 scan 不得让插件半死
  // 开动效 = 标志位 + 立刻把 html[data-dshsf-anim] 置位（只改标志位要等下一次扫描，首次点开卡片常常赶不上）
  const wakeAnim = () => { if (!allowAnim) { allowAnim = true; rootVars(); } };
  const timer = setTimeout(wakeAnim, 4000);
  window.addEventListener("pointerdown", wakeAnim, { capture: true, passive: true });
  window.addEventListener("keydown", wakeAnim, true);
  // 读者滚动的输入信号（滚轮/触摸/翻页键）：贴底跟随只认这些，布局变化不取消跟随
  for (const type of ["wheel", "touchstart", "touchmove"]) window.addEventListener(type, noteScrollIntent, { capture: true, passive: true });
  for (const type of ["pointerdown", "mousedown"]) window.addEventListener(type, onMiddleDown, { capture: true, passive: true });   // 中键自动滚动（#8）
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, onBlockRelease, { capture: true, passive: true });   // 滚动条常驻闩在抬指时解
  window.addEventListener("keydown", noteScrollIntent, true);
  window.addEventListener("resize", ensureTickLoop, { passive: true });   // 视口一变：回底按钮该不该出现、置顶条摆哪儿都得重算
  // 用户点开工具卡时给"新出现的正文"补播揭示：不能按 [data-tool] 找（bash 卡根上没有，只能按正文类名认）。
  const onUserActivate = (event) => {
    if (state.mode !== "fold") return;   // 官方档完全放手：点击不改写权/位置（R3）
    if (synthetic || !(event.target instanceof Element)) return;
    const flow = chatScope();
    if (!flow.contains(event.target)) return;                // 点的不在对话流里（侧栏/设置）→ 不扫
    if (event.target.closest(TOOL_BODY)) return;            // 点的是正文内部（复制/选字/开文件），不是展开动作
    // 展开/收起 = 我准备读这一处：先撒手（赶在 React 提交前，否则跟随先拖到底），再把被点行钉在原屏幕位置。
    const toggle = event.target.closest(TOGGLE);
    if (!toggle) return;                     // ：非展开/收起动作不会有新正文，不再每次 click 全树两遍 + 两个 Set
    const anchorEl = toggle.closest(ROW) || toggle;
    const thinkRoot = toggle.closest(THINK);
    const prepped = thinkRoot !== null && thinkRoot.querySelector("[data-dshsf-search]") !== null;
    clearSearchHidden(thinkRoot || anchorEl);
    if (prepped) { event.preventDefault(); event.stopPropagation(); }   // 放行 = 官方收起 = 正文被卸载，搜索又白做
    hold();   // 用户点击展开/收起 = 我方定位：取回写权，官方贴底写不再拖我们，位置交给 anchorDuring
    anchorDuring(anchorEl, anchorEl.getBoundingClientRect().top, 500);
    queueMicrotask(anchorSync);      // React 在同一个 click 里提交，微任务阶段补一次（仍在绘制之前）
    // ：差异集只取被点行；React 把行换掉（锚点断连）则退回整条流全量补播
    const scope0 = anchorEl.isConnected ? anchorEl : flow;
    const before = new Set(scope0.querySelectorAll(BODY_WRAP));
    const beforeCtx = new Set(scope0.querySelectorAll(CTX_BODY));
    requestAnimationFrame(() => {                       // rAF 在 paint 之前，避免先闪一帧原始样子
      if (chatScope() !== flow) return;                 // 会话/容器已换：旧 flow 的差异集不算数
      const scope = anchorEl.isConnected ? anchorEl : flow;
      if (scope !== scope0) {
        for (const body of flow.querySelectorAll(BODY_WRAP)) revealBody(body);
        for (const body of flow.querySelectorAll(CTX_BODY)) revealBody(body);
        for (const body of flow.querySelectorAll(THINK_BODY)) tagThinkWindow(body);
        return;
      }
      for (const body of scope.querySelectorAll(BODY_WRAP)) if (!before.has(body)) revealBody(body);
      for (const body of scope.querySelectorAll(CTX_BODY)) if (!beforeCtx.has(body)) revealBody(body);
      for (const body of scope.querySelectorAll(THINK_BODY)) tagThinkWindow(body);
    });
  };
  const onUserKey = (event) => { if (event.key === "Enter" || event.key === " ") onUserActivate(event); };
  // Ctrl+F 搜到折叠内容时，浏览器在"即将滚到那一处"前派发 beforematch：在这里瞬时展开那一轮，搜索照样命中。
  const onBeforeMatch = (event) => {
    if (state.mode !== "fold") return;   // 官方档：搜索定位不改写权（R3）
    const target = event.target instanceof Element ? event.target : null;
    const skipped = target && (target.closest('[hidden="until-found"]') || target.closest("[data-dshsf-folded]"));
    if (!skipped) return;
    const row = skipped.closest(ROW) || skipped;
    //  尾巴：命中正文改用 event.target 定位；定位不到才退回整行（兜底）。
    clearSearchHidden(row, true, target.closest("[data-dshsf-search]"));
    const turn = row.getAttribute("data-chat-turn");
    if (turn) setManual(turn, "open");
    if (writer !== WRITER_READER) hold();        // Ctrl+F 已交权给读者 ⇒ 不抢回来；其它 beforematch（如锚点）维持旧行为
    const prev = allowAnim;
    allowAnim = false;                      // 瞬时展开：高度动画会把"滚到匹配处"带偏
    try { scan(); } catch {} finally { allowAnim = prev; }   // 调用点兜底
  };
  const onFindKey = (event) => {
    if (state.mode !== "fold") return;   // 官方档：Ctrl+F 交给浏览器（R3）
    if (!((event.ctrlKey || event.metaKey) && (event.key === "f" || event.key === "F"))) return;
    release("reader");     // 用户要求：Ctrl+F 一按就彻底撒手 —— 浏览匹配期间零程序化写，绝不会被拽回底部
    releaseWindows();      // 小窗同一语义：所有 liveWindows 撒手；搜索期间新登记/重挂载的窗也不贴底
    searchPrep();
  };
  // 隐藏期记录被丢弃：回前台清缓存并补 FULL
  const onVisibility = () => {
    if (document.hidden === true) { enterAbortAll(); return; }   // 隐藏页：在途入场收束（observer 早退）
    if (disposed) return;
    textCache = new WeakMap(); cardCountCache = new WeakMap(); pinTextOf = new WeakMap();
    enterReset();                                               // 回可见：清 seen 并重建 baseline（下一次 FULL 重新 seed）
    schedule(SCOPE.FULL); ensureTickLoop();
  };
  document.addEventListener("visibilitychange", onVisibility);
  document.addEventListener("click", onUserActivate, true);
  document.addEventListener("click", onToBottomClick, true);
  document.addEventListener("click", onNavIntentInput, true);      // 真实输入 ⇒ 给下一笔外来写打"导航"位
  window.addEventListener("keydown", onNavIntentInput, true);
  document.addEventListener("keydown", onUserKey, true);
  document.addEventListener("keydown", onFindKey, true);
  document.addEventListener("beforematch", onBeforeMatch, true);
  // 会话 id 就地更新不触发 childList：侦听该属性，微任务里立刻复位（不再等 SCAN_INTERVAL=300ms 的扫描）
  observer = new MutationObserver((records) => {
    if (document.hidden === true || disposed) return;   // 隐藏页/已收摊早退
    // 行正文变化即清该行 hasText 缓存（新增子树含行同样失效）；流式记录先入 Set 去重。
    const dirty = new Set();
    const dirtyStruct = new Set();    // 结构缓存失效（childList/attributes）
    const seenChar = new Set();       // 同一文本节点一批 characterData 只做一次 closest
    // D2b2 批分类：TURN 只在「变更都在运行轮内部」时用；移除/收尾/会话/跨轮/判定不了 ⇒ FULL（保守）。
    let batchScope = null;            // null = 本批不需要扫描（纯文本 / foreign-only）
    let childListBatch = false;
    let sawRemoved = false;           // 有节点被移除 ⇒ 结构重组，FULL
    let sawTail = false;              // 收尾 tail 新增/移除 ⇒ 轮结束，FULL
    let sessionAttr = false;
    let flowScope = null;
    const scopeNow = () => (flowScope === null ? (flowScope = chatScope()) : flowScope);
    const addedRows = [];             // 本批新增行（TURN 脏域 + rowsCache 增量）
    const subAdded = [];              // 本批新增二级行
    const ownerRows = [];             // F5：行内新增元素所属行（零新增行批也要 wire/重评）
    const removedRows = [];           // 本批移除行（rowsCache 增量）
    const attrRows = [];              // 属性事件涉及的干净行（TURN 脏域）
    for (const r of records) {
      if (r.type === "characterData") { if (seenChar.has(r.target)) continue; seenChar.add(r.target); }   // 流式每字符一条记录：同节点只算一次
      const t = r.target;
      const node = t === null || t === undefined ? null : (t.nodeType === 1 ? t : (t.parentElement || null));
      const row = node !== null && node.closest ? node.closest(ROW) : null;
      const structural = r.type !== "characterData";
      if (row !== null) { dirty.add(row); if (structural) dirtyStruct.add(row); }
      if (r.type === "characterData" && row !== null) {
        textStamp = performance.now();
        const turnKey = row.getAttribute("data-chat-turn");
        if (turnKey !== null && turnKey !== "") turnTextDirty.add(turnKey);   // 按轮记账（D2b2 消费）
        continue;                     // 纯文本：不参与结构分类（D1 兜底）
      }
      if (r.type === "attributes") {
        const name = r.attributeName;
        if (name === "data-conversation-session") sessionAttr = true;
        if (t !== null && t !== undefined && t.nodeType === 1 && typeof t.matches === "function" && t.isConnected && scopeNow().contains(t)) {   // F4：缓存写入前按 chatScope 过滤（右栏内嵌 foreign 会话不污染）
          if (t.matches(TURN_TAIL)) { const tlTurn = t.getAttribute(TURN_TAIL_ATTR); tailEls.set(tlTurn, t); tailMissing.delete(String(tlTurn)); }   // 收尾 tail 缓存
          if (t.matches(RUNNING)) lastRunningMark = t;                                            // 运行标记缓存
          else { const markHit = typeof t.querySelector === "function" ? t.querySelector(RUNNING) : null; if (markHit !== null) lastRunningMark = markHit; }
        }
        if (name === "data-actions-reveal") batchScope = mergeScope(batchScope, SCOPE.FULL);     // 收尾标记：轮结束
        else if (name === "data-state" || name === "data-streaming") {
          if (row !== null && row.isConnected && scopeNow().contains(row)) {
            const turnKey = row.getAttribute("data-chat-turn");
            if (lastRunningTurn !== null && turnKey !== null && turnKey !== "" && String(turnKey) === String(lastRunningTurn)) { attrRows.push(row); batchScope = mergeScope(batchScope, SCOPE.TURN); }
            else batchScope = mergeScope(batchScope, SCOPE.FULL);
          } else batchScope = mergeScope(batchScope, SCOPE.FULL);
        } else batchScope = mergeScope(batchScope, SCOPE.FULL);
        continue;
      }
      if (r.type !== "childList") { batchScope = mergeScope(batchScope, SCOPE.FULL); continue; }   // 未知类型：保守 FULL
      childListBatch = true;
      for (const rm of r.removedNodes || []) {          // 移除子树：结构重组 ⇒ FULL（tail/运行标记缓存同步失效）
        const el = rm && rm.nodeType === 1 ? rm : null;
        if (el === null) continue;
        // R4：插件自有节点（火花画布/折叠条/回底/置顶条）增删不是结构重组 —— 不触发整树扫描（只看根标记）
        if (el.hasAttribute("data-dshsf-spark") || el.hasAttribute("data-dshsf-chip") || el.hasAttribute("data-dshsf-jump") || el.hasAttribute("data-dshsf-pin")) continue;
        sawRemoved = true;
        if (lastRunningMark !== null && (el === lastRunningMark || (typeof el.contains === "function" && el.contains(lastRunningMark)))) lastRunningMark = null;
        if (el.matches && el.matches(TURN_TAIL)) { sawTail = true; const tlTurn = el.getAttribute(TURN_TAIL_ATTR); if (tailEls.get(tlTurn) === el) tailEls.delete(tlTurn); }   // 只删自己缓存的那个
        if (typeof el.querySelectorAll === "function") for (const tl of el.querySelectorAll(TURN_TAIL)) { sawTail = true; const tlTurn = tl.getAttribute(TURN_TAIL_ATTR); if (tailEls.get(tlTurn) === tl) tailEls.delete(tlTurn); }
        if (el.matches && el.matches(ROW)) removedRows.push(el);
        if (typeof el.querySelectorAll === "function") for (const inner of el.querySelectorAll(ROW)) removedRows.push(inner);
      }
      for (const add of r.addedNodes || []) {
        const el = add && add.nodeType === 1 ? add : null;
        if (el === null || !el.closest) continue;
        const owner = el.closest(ROW);   // 新增节点自身/祖先里的行（祖先已存在 ⇒ 不是新行）
        if (owner !== null) { dirty.add(owner); dirtyStruct.add(owner); }
        if (owner !== null && !(el.matches && el.matches(ROW))) ownerRows.push(owner);   // F5：行内新增（含正文/Q 卡）记 owner 行
        if (el.matches && el.matches(ROW)) addedRows.push(el);
        if (typeof el.querySelectorAll !== "function") continue;
        for (const inner of el.querySelectorAll(ROW)) { dirty.add(inner); dirtyStruct.add(inner); addedRows.push(inner); }   // 新增子树可能含多行
        const inScope = el.isConnected && scopeNow().contains(el);   // F4：foreign 会话的新增 tail/mark 不写缓存、也不触发 FULL
        if (inScope && el.matches && el.matches(TURN_TAIL)) { sawTail = true; const tlTurn = el.getAttribute(TURN_TAIL_ATTR); tailEls.set(tlTurn, el); tailMissing.delete(String(tlTurn)); }
        if (inScope && typeof el.querySelectorAll === "function") for (const tl of el.querySelectorAll(TURN_TAIL)) { sawTail = true; const tlTurn = tl.getAttribute(TURN_TAIL_ATTR); tailEls.set(tlTurn, tl); tailMissing.delete(String(tlTurn)); }
        if (inScope) { const markHit = el.matches && el.matches(RUNNING) ? el : (typeof el.querySelector === "function" ? el.querySelector(RUNNING) : null); if (markHit !== null) lastRunningMark = markHit; if (el.matches && el.matches(SUBS)) subAdded.push(el); else for (const s of el.querySelectorAll(SUBS)) subAdded.push(s); }
      }
    }
    for (const row of dirty) { textCache.delete(row); pinTextOf.delete(row); }   // 文本变 ⇒ 置顶文案同样失效（只豁免结构计数缓存）
    for (const row of dirtyStruct) cardCountCache.delete(row);
    enterNoteDirty(dirty);
    updateRowsCache(addedRows, removedRows);   // D2b2：行索引增量维护（失败自动回退全树）
    if (sessionAttr) syncSession();   // 只有会话 id 就地更新要立刻同步（分类时已置 sessionAttr）；其余属性变更交给扫描
    // D2b2 分类汇总：移除/收尾/会话 ⇒ FULL；childList 只在「新增行都在运行轮内」时 TURN；属性按运行轮判定。
    const cleanAdded = addedRows.filter((el) => el.isConnected && scopeNow().contains(el));
    const cleanOwners = ownerRows.filter((el) => el.isConnected && scopeNow().contains(el));
    if (cleanAdded.length !== 0) settleYield();
    enterObserve(cleanAdded);
    if (childListBatch) settleYield();
    enterObserve(subAdded, new Set(cleanAdded));
    if (sessionAttr || sawRemoved || sawTail) batchScope = mergeScope(batchScope, SCOPE.FULL);
    else if (childListBatch && (cleanAdded.length !== 0 || cleanOwners.length !== 0)) {   // F5：零行批不进 TURN 空转
      const runsOk = lastRunningTurn !== null
        && cleanAdded.every((el) => String(el.getAttribute("data-chat-turn")) === String(lastRunningTurn))
        && cleanOwners.every((el) => String(el.getAttribute("data-chat-turn")) === String(lastRunningTurn));
      batchScope = mergeScope(batchScope, runsOk ? SCOPE.TURN : SCOPE.FULL);   // 历史轮行内新增 ⇒ FULL（保守）
    }
    if (batchScope === SCOPE.TURN) {                  // 脏域只记运行轮（FULL 会全量，不必记）
      pendingDirtyTurns.add(lastRunningTurn);
      for (const el of cleanAdded) pendingDirtyRows.add(el);
      for (const el of cleanOwners) pendingDirtyRows.add(el);   // F5：行内新增的 owner 行进脏域（本轮 wire/重评）
      for (const el of attrRows) pendingDirtyRows.add(el);
    }
    // D1 分流：纯文本批只定向失效+帧唤醒；结构/属性批入调度器（有活一律 FULL）。
    if (batchScope !== null || pendingWork()) { schedule(pendingWork() ? SCOPE.FULL : batchScope); return; }
    // 读者态且可见状态不会变 ⇒ 不起帧（漏投递由 1s 兜底补）。
    armTextFallback();                                // 有界 1s 周期兜底（不因新批重置）
    if (writer === WRITER_READER && !navActive && navRecheck === null && !winMoving()) return;
    ensureTickLoop();                                 // 纯文本批：跟随交给帧循环（不扫）
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-conversation-session", "data-actions-reveal", "data-state", "data-streaming"] });
  const unsubscribe = subscribe(schedule);
  const dispose = () => {
    if (myDisposed || genCount !== myGen) return;   // 迟到的旧 disposer 不拆新代
    myDisposed = true;
    disposed = true;
    const ownsGlobals = window.__dshStreamfold !== undefined && window.__dshStreamfold.dispose === dispose;   // 全局副作用所有权
    clearSettle("dispose");                      // 收摊：协调作废（不再排扫描）
    ticking = false;
    if (rafId) { try { cancelAnimationFrame(rafId); } catch {} rafId = 0; }
    clearTimeout(scanTimer);
    if (textFallbackTimer) { clearTimeout(textFallbackTimer); textFallbackTimer = 0; }   // 纯文本兜底 timer：收摊后不许再排扫描
    textFallbackArmed = false;
    if (skipTimer) { clearTimeout(skipTimer); skipTimer = 0; } skipQueue.clear();
    clearTimeout(runGraceTimer);
    clearTimeout(navWatchdog); navWatchdog = 0;
    if (clickQueueRaf) { try { cancelAnimationFrame(clickQueueRaf); } catch {} clickQueueRaf = 0; }
    resetRuntimeCaches("dispose");                // 运行期缓存/排队/登记一次收摊（热重载不继承）
    for (const root of document.querySelectorAll("[data-dshsf-wired]")) {
      if (root.__dshsfToken !== myToken) continue;   // 后一代接管
      if (root.__dshsfClick !== undefined) root.removeEventListener("click", root.__dshsfClick, true);
      delete root.__dshsfClick; delete root.__dshsfToken;
      delete root.dataset.dshsfWired;
    }
    navRecheck = null;                           // 收摊 ⇒ 观察窗口立即退出（无 rAF/timer 残留）
    unsubscribe();
    clearTimeout(timer);
    window.removeEventListener("pointerdown", wakeAnim, true);
    window.removeEventListener("keydown", wakeAnim, true);
    for (const type of ["wheel", "touchstart", "touchmove"]) window.removeEventListener(type, noteScrollIntent, true);
    for (const type of ["pointerdown", "mousedown"]) window.removeEventListener(type, onMiddleDown, true);
    for (const type of ["pointerup", "pointercancel"]) window.removeEventListener(type, onBlockRelease, true);
    window.removeEventListener("keydown", noteScrollIntent, true);
    window.removeEventListener("resize", ensureTickLoop);
    document.removeEventListener("click", onUserActivate, true);
    document.removeEventListener("click", onToBottomClick, true);
    document.removeEventListener("click", onNavIntentInput, true);
    window.removeEventListener("keydown", onNavIntentInput, true);
    document.removeEventListener("keydown", onUserKey, true);
    document.removeEventListener("keydown", onFindKey, true);
    document.removeEventListener("beforematch", onBeforeMatch, true);
    document.removeEventListener("visibilitychange", onVisibility);
    if (followScroller) { followScroller.removeEventListener("scroll", onMainScroll); followScroller.removeEventListener("pointerdown", onScrollerPointerDown); try { followScroller.style.scrollbarGutter = ""; } catch {} followScroller = null; }   // 清我方写过的 gutter
    syncNativeAnchor();                          // 收摊：摘掉读者态原生锚定属性
    anchorStop();                                // 收锚定补偿（还原 overflow-anchor / 断开 RO，否则卸载后还在补写）
    clearFoldTimers();                           // 清错峰折叠定时器（否则卸载后还会被折叠）
    for (const el of document.querySelectorAll("[data-dshsf-chip]")) { try { el.remove(); } catch {} }   // chip 先摘：releaseOurVisuals 只摘属性、之后认不出它
    unfoldAll(document);                         // 摘行级折叠标记 + 行内 max-height/overflow（必须在 releaseOurVisuals 之前）
    releaseOurVisuals();                         // 摘掉我方全部内联视觉痕迹（行/正文/小窗/折叠条/置顶条/动画标记）
    for (const el of document.querySelectorAll("[data-dshsf-jump]")) { try { el.remove(); } catch {} }   // 回底按钮：releaseOurVisuals 只收显隐
    liveWindows.clear();                         // 放在 releaseOurVisuals 之后：它会经 clearSearchHidden→wireWindow 重新登记
    activeWindow = null;
    if (snapTaken !== null) {                    // 实例属性/原型补丁是全局副作用 —— 不属本实例就不还原（否则拆掉新实例的吸收器）
      if (ownsGlobals) { try { delete snapTaken.el.scrollTop; delete snapTaken.el.scrollTo; delete snapTaken.el.scrollBy; } catch {} }
      snapTaken = null;
    }
    if (protoIntoView !== null && ownsGlobals) {   // 原型补丁还原（幂等）。不属本实例：原型已被新实例接管，
      try { Element.prototype.scrollIntoView = protoIntoView; } catch {}   // 保留 protoIntoView 让本实例的包装层
      protoIntoView = null;                        // 仍可调用（否则新包装链 apply 到 null）
    }
    document.documentElement.removeAttribute("data-dshsf-jumpgate");
    if (pinBar !== null) { try { pinBar.remove(); } catch {} pinBar = null; }
    pinRows = []; pinRow = null;
    if (observer) observer.disconnect();
    observer = null;
    sparks.reset();
    for (const el of document.querySelectorAll("[data-plugin-css]")) if (el.getAttribute("data-plugin-css") === STYLE_ID || el.getAttribute("data-plugin-css") === UI_STYLE_ID) { try { el.remove(); } catch {} }
    if (nativeUnsub !== null) { try { nativeUnsub(); } catch {} nativeUnsub = null; }   // 原生订阅解绑
    if (ownsGlobals) {                           // 只有全局仍属本实例时才回收（热重载后不许删新实例的）
      delete window.__dshStreamfold;
    }
  };
  window.__dshStreamfold = { scan, set: setSettings, get: snapshot, chooseDisplay, state: () => ({ ...state, nativeValue }),
    dispose };   // 控制面；探针/聚合报表（probe/rows/stats/fx）一律由 dev 插件或浏览器工具提供
  return dispose;
}

/* 设置 UI */
function Toggle(props) {
  if (Switch) return h(Switch, { checked: props.value === true, onChange: props.onChange, label: props.label || props.title || "开关", className: undefined });
  return h("button", { type: "button", className: "dshsf-switch", role: "switch", "aria-checked": props.value ? "true" : "false", onClick: () => props.onChange(!props.value) });
}
function Row(props) {
  return h("div", { className: "dshsf-row" },
    h("div", { className: "dshsf-rowMain" },
      h("div", { className: "dshsf-rowTitle" }, props.title),
      props.desc ? h("div", { className: "dshsf-rowDesc" }, props.desc) : null),
    props.children);
}
function NumberInput(props) {
  return h("input", {
    className: "dshsf-num", type: "number", min: props.min, max: props.max, step: props.step || 1, value: props.value,
    onChange: (event) => { const next = Number(event.target.value); if (!Number.isFinite(next)) return; const lo = Number(props.min), hi = Number(props.max); props.onChange(Number.isFinite(lo) && Number.isFinite(hi) ? Math.min(hi, Math.max(lo, next)) : next); },   // 手输越界夹紧到声明范围
  });
}
function Range(props) {
  const label = Number.isFinite(Number(props.value)) ? Number(props.value).toFixed(props.digits === undefined ? 1 : props.digits).replace(/\.0$/, "") : "";
  return h("div", { className: "dshsf-rangeWrap" },
    h("input", {
      className: "dshsf-range", type: "range", min: props.min, max: props.max, step: props.step || 0.1, value: props.value,
      onChange: (event) => { const next = Number(event.target.value); if (Number.isFinite(next)) props.onChange(next); },
    }),
    h("span", { className: "dshsf-rangeVal" }, label + (props.unit || "")));
}
/* 官方四档行保持原样；这行只切换插件是否接管。 */
function DisplayRow() {
  const s = useSettings();
  return h(Row, { title: "流式折叠开关", desc: "开启后工作步骤展示由流式折叠插件接管" },
    h(Toggle, { value: s.mode === "fold", onChange: (v) => setFold(v) }));
}
function SettingsPage() {
  const s = useSettings();
  return h("div", { className: "dshsf-page" },
    h("div", { className: "dshsf-intro" }, "折叠模式：正在跑的一轮里思考与工具进限高小窗，其余轮次全量折叠；展开某轮时思考保持一行摘要。" ),
    h("div", { className: "dshsf-group" },
      h(Row, { title: "正文到顶时", desc: "「跑完回到提问处」= 跟随到底，跑完滑回提问（已自己滚过就不动）；「停下读正文」= 正文输出时到页面顶部自动停止滑动，停在正文开头方便直接阅读" },
        h("div", { className: "dshsf-mode" },
          h("button", { type: "button", className: "dshsf-btn", "data-active": s.settleToPrompt !== false ? "" : undefined, onClick: () => setSettings({ settleToPrompt: true }) }, "跑完回到提问处"),
          h("button", { type: "button", className: "dshsf-btn", "data-active": s.settleToPrompt === false ? "" : undefined, onClick: () => setSettings({ settleToPrompt: false }) }, "停下读正文"))),
      h(Row, { title: "折叠历史轮次", desc: "关闭后：加载页面不再自动折叠历史轮次（只在跑动时折前面的）" },
        h(Toggle, { value: s.foldHistory !== false, onChange: (v) => setSettings({ foldHistory: v }) })),
      h(Row, { title: "保留穿插正文", desc: "折叠时保留带正文的行，用横线与正式回答分开（正文不再套限高小窗）" },
        h(Toggle, { value: s.keepInterleavedText !== false, onChange: (v) => setSettings({ keepInterleavedText: v }) })),
      h(Row, { title: "提问不入折叠", desc: "LLM 的提问工具与其回复（ask_user_question / question-reply）：开启则两者都始终保留、不折进「已折叠 N 行」，且「跑完回到提问处」改落到最后那张提问卡上；关闭则随其余内容一起折叠" },
        h(Toggle, { value: s.keepUserQuestions === true, onChange: (v) => setSettings({ keepUserQuestions: v }) }))),
    h("div", { className: "dshsf-group" },
      h(Row, { title: "跟随速度上限（px/s）", desc: "我们主动追赶时的速度上限（px/s，默认 " + DEFAULTS.followMaxSpeed + " = 旧 8px/帧@60Hz 的手感）。越小越柔、高速输出时落后越多；前馈（内容自己的增长速度）不受它限制" },
        h(NumberInput, { value: s.followMaxSpeed, min: 60, max: 2000, step: 10, onChange: (v) => setSettings({ followMaxSpeed: v }) })),
      h(Row, { title: "跟随加速度上限（px/s²）", desc: "速度变化的上限（px/s²，默认 " + DEFAULTS.followMaxAccel + "）。人对加速度突变更敏感：调小起步/刹车更柔，调大更跟手；2000–120000 为实用区间" },
        h(NumberInput, { value: s.followMaxAccel, min: 2000, max: 120000, step: 1000, onChange: (v) => setSettings({ followMaxAccel: v }) })),
      h(Row, { title: "窗口高度", desc: "单个思考小窗的最大高度（px）" },
        h(NumberInput, { value: s.windowHeight, min: 80, max: 1200, onChange: (v) => setSettings({ windowHeight: v }) })),
      h(Row, { title: "运行中自动展开思考", desc: "只自动展开本轮最新的那一个；被取代的旧窗按下面的宽限折回一行摘要" },
        h(Toggle, { value: s.autoExpandReasoning !== false, onChange: (v) => setSettings({ autoExpandReasoning: v }) })),
      h(Row, { title: "旧窗折叠宽限", desc: "运行中新的思考窗出现后，旧窗再等多久才自动折回（秒）" },
        h(NumberInput, { value: s.supersedeDelay, min: 0, max: 60, step: 0.5, onChange: (v) => setSettings({ supersedeDelay: v }) })),
      h(Row, { title: "运行中自动展开工具", desc: "开：运行中最新的工具卡自动展开（用官方卡片自己的折叠/内滚，不套我们的限高窗）" },
        h(Toggle, { value: s.autoExpandTools !== false, onChange: (v) => setSettings({ autoExpandTools: v }) }))),
    h("div", { className: "dshsf-group" },
      h(Row, { title: "发消息回到尾部", desc: "你停在中途（看过置顶、跳转过轮次）时，自己再发一条消息 ⇒ 视图滑回尾部；关掉后一律停在原地，只有滚到底或点「回到底部」才恢复跟随" },
        h(Toggle, { value: s.returnToTail !== false, onChange: (v) => setSettings({ returnToTail: v }) })),
      h(Row, { title: "平滑系数", desc: "跟随底部时每帧吃掉多少差距，越小越柔（默认 0.15）" },
        h(NumberInput, { value: s.smoothGrow, min: 0.05, max: 0.9, step: 0.05, onChange: (v) => setSettings({ smoothGrow: v }) })),
      h(Row, { title: "离底显示「回到底部」" }, h(Toggle, { value: s.showJumpButton !== false, onChange: (v) => setSettings({ showJumpButton: v }) })),
      h(Row, { title: "置顶显示提问", desc: "把「你正在看的那一轮」的提问钉在会话顶端，往上滚动会跟着换成那一轮（超过一行只显示一行）；它自己在视口里时自动让位，点它滑回那句话" },
        h(Toggle, { value: s.pinPrompt !== false, onChange: (v) => setSettings({ pinPrompt: v }) })),
      h(Row, { title: "动效过渡" }, h(Toggle, { value: s.animations !== false, onChange: (v) => setSettings({ animations: v }) })),
      h(Row, { title: "行入场动效时间（秒）", desc: "默认 0.5；0 = 只关滑入淡入，仍保留起始延迟与按速度上限的占位增长" },
        h(NumberInput, { value: s.enterDuration, min: 0, max: 3, step: 0.1, onChange: (v) => setSettings({ enterDuration: v }) }))),
    h("div", { className: "dshsf-group" },
      h(Row, { title: "小窗火花", desc: "运行中思考小窗底部溅起火星（像滚筒碾过金属）；关闭即完全不运行" },
        h(Toggle, { value: s.sparks !== false, onChange: (v) => setSettings({ sparks: v }) })),
      h(Row, { title: "火花颜色", desc: "默认冷蓝；火星核心自动提亮成白热" },
        h("input", { type: "color", className: "dshsf-color", value: s.sparkColor || "#4fa8ff", onChange: (e) => setSettings({ sparkColor: e.target.value }) })),
      h(Row, { title: "正文锻打火花", desc: "流式正文每写一段，就从写头（最后一行末尾）砸出一扇火星；停顿不写就不砸" },
        h(Toggle, { value: s.forgeSparks !== false, onChange: (v) => setSettings({ forgeSparks: v }) })),
      h(Row, { title: "锻打火花速度", desc: "火星飘出去的速度倍率（0.2~4，默认 1）" },
        h(Range, { value: s.forgeSpeed === undefined ? 1 : s.forgeSpeed, min: 0.2, max: 4, step: 0.1, unit: "×", onChange: (v) => setSettings({ forgeSpeed: v }) })),
      h(Row, { title: "锻打火花寿命", desc: "单颗火星活多久（0.2~5 秒，默认 1.3；实际在 ±30% 内随机）" },
        h(Range, { value: s.forgeLife === undefined ? 1.3 : s.forgeLife, min: 0.2, max: 5, step: 0.1, unit: "s", onChange: (v) => setSettings({ forgeLife: v }) })),
      h(Row, { title: "火花密度", desc: "火星数量倍率（0.2~3）：越高越密，绘制开销也越大" },
        h(Range, { value: s.sparkDensity, min: 0.2, max: 3, step: 0.1, unit: "×", onChange: (v) => setSettings({ sparkDensity: v }) }))),
    h("div", { className: "dshsf-actions" },
      h("button", { type: "button", className: "dshsf-btn", onClick: () => { setSettings({ ...DEFAULTS }); chooseDisplay("fold"); } }, "恢复默认")));   // 恢复默认也要强制官方档（否则官方仍自折 ⇒ 双重折叠）
}

/* apply */
/** 客户端 fiber 一旦 failed，GUI 只显示一行 `dsh-streamfold: failed`，原始错误不进页面也不进控制台
 *  （2026-09-25 为此多花一整轮）——所以这里自己把错误打出来。 */
const failureSeen = new Set();
function reportFailure(label, error) {
  if (failureSeen.has(label)) return;   // 同一代同一出口只报一次：确定性异常不按扫描频率刷屏
  failureSeen.add(label);
  console.error("[streamfold] client half failed: " + label, error);
}
function guardStart(label, start) {
  try { return start(); }
  catch (error) { reportFailure(label, error); throw error; }
}
function apply(ctx) {
  ctx.effect(() => guardStart("styles", injectStyles), "dsh-streamfold: styles");
  ctx.effect(() => guardStart("ui-styles", injectUiStyles), "dsh-streamfold: ui styles");
  ctx.effect(() => guardStart("controller", startController), "dsh-streamfold: controller");
  // 官方对话显示档位由设置服务托管：0.1.7 起是 configForms；这里可选注入，服务缺席也不阻塞插件。
  ctx.inject(["configForms"], (cctx) => {
    try {
      nativeScope = cctx.configForms.get(NATIVE_NS);
      const adopt = () => {
        const section = nativeScope.getSnapshot();
        const raw = section && section.value ? section.value[NATIVE_FIELD] : undefined;
        const mode = NATIVE_ALIAS[raw] || raw;
        if (NATIVE_MODES.includes(mode)) nativeValue = mode;
      };
      adopt();
      enforceNativeBaseline().then(schedule, () => {});
      const off = nativeScope.subscribe(() => {
        adopt();
        if (state.mode === "fold" && nativePinned && !nativeProbing && nativeValue !== "verbose") { nativePinned = false; setSettings({ mode: "native" }); }   // 用户在官方行改档 ⇒ 退出接管
        else enforceNativeBaseline();
        schedule();
      });
      nativeUnsub = typeof off === "function" ? off : null;
    } catch {}
  });
  if (ctx.slots) ctx.effect(() => applyPageSlots(ctx), "dsh-streamfold: page slots");
}
/** 页面级 slot 幂等：disposer 挂 window，apply 时先 dispose 旧注册；热重载时旧实例的 effect disposer 不会被调到。 */
function applyPageSlots(ctx) {
  const prev = window.__dshsfPageSlots;
  if (Array.isArray(prev)) { for (const d of prev) { try { d(); } catch {} } }
  const list = [];
  window.__dshsfPageSlots = list;
  const keep = (d) => { if (typeof d === "function") list.push(d); return d; };
  // 方案A：折叠回到我们自己的设置行（唯一入口）。双槽：新槽优先、旧槽兜底；任意时刻只保留一个 streamfold 行注册。
  const OLD = "settings.general.item", NEW = "settings.general.group.display.item";
  const slot = { old: false, cur: null, off: null };
  const use = (name) => {
    if (slot.cur === name) return;
    if (slot.off) { try { slot.off(); } catch {} slot.off = null; }
    slot.cur = name;
    slot.off = keep(ctx.slots.register({ name, id: "streamfold", order: 13 }, DisplayRow));
  };
  const release = (name) => {
    if (slot.cur !== name) return;
    if (slot.off) { try { slot.off(); } catch {} slot.off = null; }
    slot.cur = null;
    if (name === NEW && slot.old) use(OLD);
  };
  keep(ctx.slots.inject(OLD, () => { slot.old = true; if (slot.cur === null) use(OLD); return () => { slot.old = false; release(OLD); }; }));
  keep(ctx.slots.inject(NEW, () => { use(NEW); return () => release(NEW); }));
  keep(ctx.slots.inject("settings.section", () => keep(ctx.slots.register({ name: "settings.section", id: "streamfold", order: 42, label: () => "流式折叠" }, SettingsPage))));
  return () => {
    for (const d of list) { try { d(); } catch {} }
    if (window.__dshsfPageSlots === list) { try { delete window.__dshsfPageSlots; } catch {} }
  };
}
exports.apply = apply;
exports.inject = ["slots"];
exports.defaults = DEFAULTS;
return module.exports; } });
