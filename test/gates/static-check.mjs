/**
 * 候选静态自检（不依赖浏览器：源码断言 + in-VM 夹具取模块 DEFAULTS，门禁不抄产品默认值）：
 *  ① 删除清单零残留；② 唯一滑行律 / 无原生 smooth；③ 写点唯一；
 *  ④ 导航入口与交权入口（release 只剩 reader/reset 两个入口，external 取消）；
 *  ⑤ 空闲值显式 + B2 基准复位 + M3 异常计数 + task-8 新律（前馈/加速度/上限只夹追赶）。
 *   node test/gates/static-check.mjs [candidate]
 */
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { load, HOOK } from "./harness/sfh.mjs";
const P = process.argv[2] || process.env.CANDIDATE || new URL("../../lib/client.js", import.meta.url).pathname;   // 缺参默认测 live（不许静默验证冻结夹具）
const src = readFileSync(P, "utf8");
const DEFAULTS = load(P, HOOK).win.__sf.consts().DEFAULTS;   // 产品默认值只从模块里取：门禁不抄数字
const lines = src.split("\n");
const find = (re) => lines.map((l, i) => [i + 1, l]).filter(([, l]) => re.test(l));
const count = (re) => find(re).length;
const ok = [];

const FORBIDDEN = [
  "leaveBottom", "USER_SCROLL_MS", "SNAP_UNDO_MAX", "guardSnap", "guardObserve", "guardRO", "guardFlow", "guardComposer",
  "aimPrev", "rampV", "RAMP_MAX", "RAMP_TAU", "vPrev", "accOn", "GAP_FLOOR", "FLOOR_K", "FLOOR_MAX", "ACC_LAG_MAX",
  "ACC_REARM", "REPAY_MIN", "REPAY_MAX", "snapAbsorbed", "returnGlide", "glideTo", "glideEnd", "glideActive",
  "glideBlocked", "lastGlide", "stealCount", "undoCount", "guardCount", "stealMax", "stealTail", "bothWriters",
  "scrollIntentAt", "userToBottomAt", "officialFollows", "onToBottomIntent", "writeAt", "dshsfFollow", "dshsfIntentAt", "dshsfMine",
  "noteExternalIntent", "onTurnJumpClick", "settleForeign",
  "smoothMin", "minStep", "followMaxStep", "capValue",
];
for (const name of FORBIDDEN) {
  const hits = find(new RegExp("\\b" + name + "\\b")).filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l));
  assert.deepEqual(hits.map(([n, l]) => n + ": " + l.trim().slice(0, 70)), [], "残留旧机制 " + name);
}
ok.push("删除清单零残留（" + FORBIDDEN.length + " 个标识符，忽略注释）");

assert.equal(count(/^function slide\(/), 1, "slide 必须恰好有一个定义");
assert.equal(count(/^const expStep = /), 1, "expStep（指数律精确复合）必须恰好有一个定义");
assert.equal(count(/Math\.exp\(-dt \/ smoothTau\(\)\)/), 1, "主运动层只允许 expStep 一处 Math.exp(gap 律)");
assert.deepEqual(find(/behavior\s*:\s*["']smooth/).map(([n]) => n), [], '不许再用原生 smooth（behavior:"smooth"）');
const scCalls = find(/\.scrollTo\s*\(/).filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l));
assert.deepEqual(scCalls.map(([n, l]) => n + ": " + l.trim().slice(0, 70)), [], "不许调用原生 scrollTo（接管包装用 Reflect.apply）");
ok.push("唯一滑行律：slide ×1 / expStep ×1 / 无原生 smooth / 无原生 scrollTo 调用");

const wtStart = lines.findIndex((l) => /^function writeTop\(/.test(l)) + 1;
const wtEnd = lines.findIndex((l, i) => i + 1 > wtStart && /^}/.test(l)) + 1;
const writes = find(/\.scrollTop\s*=[^=]/).filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l));
const outside = writes.filter(([n]) => n < wtStart || n > wtEnd);
assert.deepEqual(outside.map(([n, l]) => n + ": " + l.trim().slice(0, 70)), [], "除 writeTop(" + wtStart + "-" + wtEnd + ") 外不许直接写 scrollTop");
assert.ok(writes.length >= 1 && writes.every(([n]) => n >= wtStart && n <= wtEnd), "scrollTop 写入必须全部落在 writeTop 内");
assert.equal(count(/\.scrollTop \+=/), 0, "不许用 scrollTop += 旁路写");
ok.push("写点唯一：writeTop ×1，无裸写/旁路");

const navCalls = {};
for (const [name, re] of Object.entries({
  pin: /navigate\(\{ kind: "element", el: pinRow, instant: true \}\)/,
  chip: /hold\(\);\s*\/\/ 我方定位：取回写权/,
  toggle: /hold\(\);\s*\/\/ 用户点击展开\/收起/,
  beforematch: /if \(writer !== WRITER_READER\) hold\(\);\s*\/\/ Ctrl\+F 已交权给读者/,
  toBottom: /navigate\(\{ kind: "tail", instant: true \}\)/,
  settle: /navigate\(\{ kind: "element", el: row \}\)/,
})) { navCalls[name] = count(re); assert.equal(navCalls[name], 1, "导航入口 " + name + " 必须恰好一处"); }
for (const f of ["navigate", "hold", "release", "rearm", "slide"]) assert.equal(count(new RegExp("^function " + f + "\\(")), 1, f + " 定义应唯一");
assert.equal(count(/^\s*(?:function|const) afterForeignWrite/), 1, "afterForeignWrite 定义应唯一（旧的 settleForeign 已删）");
const relExt = find(/release\("external"\)/).filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l));
assert.deepEqual(relExt.map(([n, l]) => n + ": " + l.trim().slice(0, 70)), [], 'release("external") 必须取消（注释豁免）');
assert.equal(count(/release\("reader"\)/), 2, 'release("reader") 恰好两处：输入层 + Ctrl+F（用户裁定：一按即撒手）');
assert.ok(/release\("reader"\);\s*\/\/ 用户要求：Ctrl\+F 一按就彻底撒手[\s\S]{0,120}searchPrep\(\);/.test(src), "Ctrl+F 必须先交权给读者、再 searchPrep（一按即撒手）");
assert.equal(count(/release\("reset"\)/), 3, 'release("reset") 三处：syncSession、换容器语义分支与视图卸载丢绑定（都是会话边界）');
assert.ok(/if \(!scroller\) \{[\s\S]{0,400}followScroller = null;[\s\S]{0,200}release\("reset"\);/.test(src), "视图卸载（切 tab）必须丢容器绑定并 release(reset)（官方恢复写才能落地）");
ok.push("导航入口齐备：" + Object.keys(navCalls).join(" / ") + "；交权入口只有 reader/reset");

assert.ok(/let writer = WRITER_US;/.test(src), "writer 空闲值必须显式 = us");
assert.ok(/let goalKind = "tail";/.test(src), "goal 空闲值必须显式 = tail");
assert.ok(/const winState = new WeakMap/.test(src), "小窗写权须有显式状态容器");
const rearmBody = src.slice(src.indexOf("function rearm()"), src.indexOf("function navigate("));
assert.ok(/followWrote = sc === null \? null : sc\.scrollTop;/.test(rearmBody), "rearm 必须复位 followWrote（B2）");
ok.push("空闲值显式：writer=us / goal=tail / 小窗 winState；rearm 复位 followWrote");

assert.ok(/if \(fl - next > 1\) return false;/.test(src), "非贴底外部写不得交权（只放行）");
assert.ok(/if \(el === followScroller\) followWrote = landed;/.test(src), "reader 态外部写放行后要重设基准");
// C8（2026-10-29）：ioErrors 诊断计数已删；保留其行为契约 —— 吸收/接管/微任务里的异常必须被吞掉（不得抛出打断帧）。
assert.equal(count(/ioErrors/), 0, "ioErrors 诊断计数必须删除（C8）");
assert.ok(src.includes("} catch (err) { return false; }"), "absorbTop 的异常吞掉行为必须在（catch 只删计数、保留 return）");
assert.ok(count(/catch \(err\) \{ return false; \}/) >= 1 && src.includes("} catch {}"), "接管/微任务路径的异常吞掉行为必须在（catch 保留）");
ok.push("B1/B2/M3 落点：非贴底写不交权（task-12 起改为接管）/ reader 放行重设基准 / 异常吞掉行为保留（计数已删）");

/* ⑥ task-8：一条律（前馈 + 加速度受限 + 上限只夹追赶） */
assert.equal(count(/^function slide\(el, want, dt, vMax, st/), 1, "slide 必须有唯一定义（签名前缀 el, want, dt, vMax, st）");
for (const id of ["newVel", "resetVel", "accelValue", "speedValue"]) assert.ok(new RegExp("\\b" + id + "\\b").test(src), id + " 缺失");
assert.ok(/st\.vFeed \+= \(Math\.max\(0, \(want - st\.prev\) \/ dtS\) - st\.vFeed\)/.test(src), "前馈 EMA（clamp ≥0）缺失");
assert.ok(/const vWant = expStep\(dy, dt\) \/ dtS;/.test(src), "追赶期望速度必须来自指数律精确复合");
assert.ok(/st\.vChase \+= Math\.max\(-dv, Math\.min\(dv, vWant - st\.vChase\)\)/.test(src), "加速度受限缺失");
assert.ok(/if \(vMax > 0\) st\.vChase = Math\.max\(-vMax, Math\.min\(vMax, st\.vChase\)\)/.test(src), "速度上限必须只夹追赶（vChase）");
assert.ok(/let step = \(st\.vFeed \+ st\.vChase\) \* dtS;/.test(src), "合成 v = vFeed + vChase 缺失");
assert.ok(/st\.vChase = 0;\s*\n\s*st\.prev = want;/.test(src), "精确落点必须清零 vChase");
for (const fn of ["rearm", "navigate", "hold"]) {
  const at = src.indexOf("function " + fn + "(");
  assert.ok(at >= 0 && src.slice(at, at + 700).includes("resetVel(mainVel)"), fn + " 必须复位速度状态");
}
assert.ok(Number.isFinite(DEFAULTS.followMaxSpeed) && DEFAULTS.followMaxSpeed > 0, "followMaxSpeed 默认值必须是正数（取模块 DEFAULTS：默认值本身是产品决策，门禁不钉数字）");
assert.ok(Number.isFinite(DEFAULTS.followMaxAccel) && DEFAULTS.followMaxAccel > 0, "followMaxAccel 默认值必须是正数（取模块 DEFAULTS）");
assert.ok(/s\.followMaxSpeed/.test(src) && /s\.followMaxAccel/.test(src), "设置页 UI 缺新两项");
ok.push("task-8 新律：前馈不夹 / 加速度受限 / 上限只夹追赶 / 精确落点清 vChase / 换目标复位");

/* ⑦ task-10：B1 语义换容器 / B2 官方档位门 / B3 页面级 slot 幂等 */
assert.equal(count(/pendingSessionReset/), 0, "pendingSessionReset 标志必须删掉（改用无条件语义判定）");
assert.ok(/if \(scroller\.scrollHeight > scroller\.clientHeight && scroller\.scrollHeight - scroller\.clientHeight - scroller\.scrollTop <= 0\.5\) rearm\(\);\s*\n\s*else \{ release\("reset"\); goalKind = "none"; goalEl = null; navActive = false; \}/.test(src),
  "换容器必须是无条件语义判定（在末端 ⇒ rearm；否则 ⇒ release(reset)+goal=none）");
assert.ok(/if \(scroller\.scrollHeight > scroller\.clientHeight && floor - scroller\.scrollTop <= 0\.5\) rearm\(\);/.test(src), "reader 态必须有「落末端」接回规则");
assert.equal(count(/^function gateOfficialMode\(\) \{/), 1, "gateOfficialMode 必须唯一");
assert.ok(/if \(gateOfficialMode\(\)\) return false;/.test(src), "mainFollowTick 顶部必须有官方档位门");
assert.ok(/if \(gateOfficialMode\(\)\) return false;   \/\/ 官方档位/.test(src), "tickFollowInner 顶部必须有官方档位门（小窗也不写）");
assert.ok(/if \(state\.mode === "fold"\) return false;/.test(src), "官方档位门必须直接读 state.mode");
assert.equal(count(/^function applyPageSlots\(ctx\) \{/), 1, "applyPageSlots 必须唯一");
assert.ok(/window\.__dshsfPageSlots/.test(src), "页面级 slot disposer 必须挂在 window 上");
assert.ok(/if \(Array\.isArray\(prev\)\) \{ for \(const d of prev\)/.test(src), "apply 时必须先 dispose 旧注册");
assert.ok(/ctx\.effect\(\(\) => applyPageSlots\(ctx\)/.test(src), "applyPageSlots 必须走 ctx.effect（正常卸载也会清）");
ok.push("task-10：换容器语义判定（无标志）/ reader 落末端接回 / 官方档位门（主容器+小窗）/ 页面级 slot 幂等");

/* ⑧ task-12：接管主容器全部 JS 写（先落地 → 微任务倒回 → 平滑滑过去） */
assert.equal(count(/onTurnJumpClick/), 0, "按入口的轮次跳转识别必须删除（通用接管后不再需要）");
assert.equal(count(/release\("navigation"\)/), 0, 'release("navigation") 必须随 onTurnJumpClick 一起删除');
assert.equal(count(/settleForeign/), 0, "旧的 settleForeign（非贴底只重设基准）必须换成 afterForeignWrite");
assert.equal(count(/^function scrollIntoViewTarget\(sc, node, block\) \{/), 1, "scrollIntoViewTarget 定义应唯一");
assert.ok(/queueMicrotask\(\(\) => \{/.test(src), "接管必须在 queueMicrotask 里倒回（paint 之前）");
assert.ok(/const seq = \+\+claimSeq;/.test(src), "接管要有序号：被更新的一笔取代时不回倒");
assert.ok(/if \(writer === WRITER_READER\) \{\s*\/\/ ③ 读者：原样放行/.test(src) || /③ 读者：原样放行/.test(src), "reader 态必须原样放行（已知限制）");
assert.ok(/navigate\(\{ kind: "position", px \}\);/.test(src), "接管后必须以 position 目标交给唯一律");
assert.ok(/const target = scrollIntoViewTarget\(sc, this, block\);/.test(src), "scrollIntoView 必须先算目标（要害 2）");
assert.ok(/noteExternal\("scrollIntoView", before, target\);/.test(src), "scrollIntoView 的算好的目标必须传给接管路径");
assert.ok(/desc\.set\.call\(el, value\);\s*\/\/ 先落地：官方写完立刻读回/.test(src), "写必须先落地（不许吞写）");
ok.push("task-12：全部 JS 写接管（先落地→微任务倒回→position 目标）/ scrollIntoView 先算目标 / 删除按入口识别");

/* ⑨ task-13：navIntent —— 真实输入给"单笔外来写"分类（导航 vs 保位/对齐） */
assert.equal(count(/^let navIntentUntil = -1;/), 1, "navIntent 状态量应唯一且空闲值显式");
assert.equal(count(/^function noteNavIntent\(\) \{ navIntentUntil = tickCount \+ 2; ensureTickLoop\(\); \}/), 1, "navIntent 必须按帧计数（tickCount+2）过期并叫醒帧循环");
assert.ok(/const hasNavIntent = \(\) => tickCount <= navIntentUntil;/.test(src), "判位必须是帧计数比较（两帧内过期）");
assert.ok(/const intent = hasNavIntent\(\);[^\n]*\n\s*clearNavIntent\(\);/.test(src), "外来写必须消费 navIntent（消费即清）");
assert.ok(/if \(!nav\) \{\s*\/\/ ④ 保位\/对齐/.test(src), "无 navIntent 且已补偿的非贴底写必须走保位分支");
assert.ok(/if \(!nav\) \{[\s\S]{0,160}followWrote = landed;/.test(src), "保位分支必须只重设基准（followWrote=落地值）");
assert.ok(/clearNavIntent\(\);\s*\/\/ 贴底写也是一笔外来写/.test(src), "贴底写也要消费 navIntent");
for (const fn of ["navigate", "hold", "release"]) {
  const at = src.indexOf("function " + fn + "(");
  assert.ok(at >= 0 && src.slice(at, at + 320).includes("clearNavIntent();"), fn + " 必须清 navIntent（我方已完成/交出这次导航）");
}
assert.ok(/document\.addEventListener\("click", onNavIntentInput, true\);/.test(src) && /window\.addEventListener\("keydown", onNavIntentInput, true\);/.test(src), "真实输入（click/keydown 捕获）必须置位");
assert.ok(/document\.removeEventListener\("click", onNavIntentInput, true\);/.test(src) && /window\.removeEventListener\("keydown", onNavIntentInput, true\);/.test(src), "dispose 必须移除 navIntent 监听");
assert.ok(/if \(target instanceof Element && target\.closest\("input, textarea, \[contenteditable\]"\)\) return;/.test(src), "输入控件里的输入不算导航意图");
ok.push("task-13：navIntent（真实输入置位 / 消费即清 / 两帧过期 / 目标换人清位）；非贴底写分导航与保位两支");

/* ⑩ task-14：几何信号 —— 位移能否被同期布局变化解释（与输入位取或） */
sc_assert();
function sc_assert() {
  assert.equal(count(/^let baseSt = -1;$/m), 1, "几何基线 baseSt 空闲值必须显式");
  assert.equal(count(/^let baseSh = -1;$/m), 1, "几何基线 baseSh 空闲值必须显式");
  assert.ok(/if \(followScroller !== null\) \{ baseSt = followScroller\.scrollTop; baseSh = followScroller\.scrollHeight; \}/.test(src), "每帧必须同步几何基线");
  assert.ok(/const compensated = Math\.abs\(\(landed - st0\) - \(sh1 - sh0\)\) <= 2;/.test(src), "compensated 必须是 |(Δst)-(Δsh)|<=2");
  assert.ok(/const nav = intent \|\| !compensated;/.test(src), "分类必须是 输入位 || 几何位（取或）");
  assert.ok(/const intent = hasNavIntent\(\);/.test(src), "输入位读取应唯一且在几何判定之前");
  assert.ok(/baseSt = -1; baseSh = -1;   \/\/ 换容器/.test(src), "换容器必须作废几何基线");
  ok.push("task-14：几何位 |(Δst)-(Δsh)|≤2（帧基线，收尾同步；换容器作废）+ 与输入位取或");

/* ⑪ task-15：一次性导航的预算按距离缩放；到点只续期（固定 1400ms 不得再作为终止条件） */
assert.equal(count(/^function navBudget\(dist\) \{/), 1, "navBudget 定义应唯一");
assert.ok(/Math\.ceil\(2 \* Math\.sqrt\(2 \* x \/ a\) \* 1000\) \+ 600/.test(src), "预算公式必须是 2×三角形时间 + 600ms");
assert.ok(/const a = accelValue\(\);/.test(src), "预算必须用当前加速度上限");
assert.ok(/navUntil = 0;                                      \/\/ 0 = 还没武装/.test(src), "navigate 必须把预算置为未武装（首帧按真实距离算）");
assert.ok(/if \(navUntil === 0\) navUntil = performance\.now\(\) \+ navBudget\(Math\.abs\(gap\)\);/.test(src), "首帧必须按真实剩余距离武装预算");
assert.ok(/else if \(performance\.now\(\) > navUntil\) \{\s*\n\s*navUntil = performance\.now\(\) \+ navBudget\(Math\.abs\(gap\)\);/.test(src), "到点必须只按剩余距离续期（不再有 lastNav 诊断记录）");
assert.equal(count(/why: "timeout"/), 0, "旧的\"超时即收手\"必须删除（不得再用固定超时终止）");
assert.ok(!/if \(navActive && performance\.now\(\) > navUntil\) \{\s*\n\s*navActive = false;/.test(src), "超时分支不得再销毁 navActive");
assert.ok(/if \(navActive && goalKind === "position"\) goalPos \+= \(landed - from\);/.test(src), "远跳期间保位写必须整体平移 position 目标（防拉锯）");
ok.push("task-15：navBudget 按距离缩放（2×三角形+600ms）/ 首帧武装 / 到点只续期 / 保位写平移 position 目标");
assert.ok(/if \(ownWrite\) return false;\s*\n\s*if \(state\.mode !== "fold"\) return false;/.test(src), "absorbTop 顶部必须有官方档位门（不吸收；autoFollow 设置已删）");
assert.ok(/if \(ownWrite\) return;\s*\n\s*if \(state\.mode !== "fold"\) return;/.test(src), "afterForeignWrite 顶部必须有官方档位门（不接管）");
ok.push("task-15 追加：官方档位下吸收器与接管器都停手（官方吸附原样生效）");

/* ⑫ task-16：跟随目标一阶低通（τ=150ms）；一次性导航目标不变 */
assert.equal(count(/^const TAIL_TAU_MS = 150;/), 1, "跟随目标低通时间常数应唯一且为 150ms");
assert.equal(count(/^let tailWant = -1;/m), 1, "低通状态 tailWant 应唯一且空闲值显式");
assert.equal(count(/^function smoothTail\(floor, dt\) \{/), 1, "smoothTail 定义应唯一");
assert.ok(/tailWant \+= \(floor - tailWant\) \* \(1 - Math\.exp\(-dt \/ TAIL_TAU_MS\)\);/.test(src), "低通必须是一阶指数（τ=TAIL_TAU_MS）");
assert.ok(/if \(tailWant < 0 \|\| tailWant > floor \+ 1\) \{ tailWant = floor; return floor; \}/.test(src), "首次/收缩必须直接对齐（不慢慢爬）");
assert.ok(/else if \(goalKind === "tail"\) want = navActive \? floor : smoothTail\(floor, dt\);/.test(src), "只有跟随目标走低通（一次性回底导航不走）");
assert.ok(/else tailWant = -1;                              \/\/ 一次性回底到位/.test(src), "一次性回底到位后低通必须重新对齐");
assert.ok(/else if \(goalKind === "position"\) want = Math\.max\(0, Math\.min\(floor, goalPos\)\);/.test(src) && /viewTop\(scroller, goalEl\) - SETTLE_PAD/.test(src), "一次性导航（element/position）目标必须保持静止原样");
assert.ok(count(/tailWant = -1;/g) >= 7, "交权/换目标/换容器必须作废低通状态：" + count(/tailWant = -1;/g));
ok.push("task-16：跟随目标一阶低通（τ=150ms，首次/收缩对齐，换目标作废）；一次性导航目标不变");

/* ⑬ task-18：审计六项 */
assert.ok(/if \(writer === WRITER_READER && releaseReason !== "reset"\)/.test(src), "absorbTop：读者态也必须吞掉（除官方档外全接管；reset 例外放行）");
assert.ok(/\/\/ goal=none（停在中途）：官方吸附也不落地/.test(src), "absorbTop：goal=none 也必须吸收（回尾改由「出现新 user 消息」判据）");
assert.ok(!src.includes('lastNav = { kind: "tail", why: "adopt"'), "afterForeignWrite 的 adopt 分支必须已删（回尾只认「出现新 user 消息」；该分支经 scrollTo/scrollBy 落到 floor 时曾可达）");
assert.ok(/回尾只认一条：\*\*出现你新发的一条消息\*\*/.test(src), "afterForeignWrite 贴底分支必须写明新契约");
assert.equal(count(/followWrote = sc === null \? null : sc\.scrollTop;/), 3, "rearm/navigate/hold 都必须复位 followWrote（MAJOR-2）");
assert.ok(src.includes("if (fresh && !searchHold && el === activeWindow)") && src.includes('writeTop(el, floor, undefined, "win-snap")'), "wireWindow：新窗首帧贴底（MAJOR-3，只对活动窗读布局并贴底；2026-10-27 降耗：其余新窗不读布局）");
assert.ok(src.includes("if (st.snapped !== true) {"), "小窗首次跟随必须贴底一次（覆盖 mount 后 scrollTop 被置 0 的次序）");
assert.equal(count(/^const WIN_TAU_MS = 150;/m), 1, "小窗低通常量应与主容器同值 150ms（用户裁定）");
assert.ok(src.includes("else st.wantS += (max - st.wantS) * (1 - Math.exp(-dt / WIN_TAU_MS));"), "小窗低通必须作用于小窗跟随目标");
assert.ok(src.includes("slide(item.el, item.winWant, dt, item.nav ? 0 : vMaxW, item.st"), "小窗滑行必须用低通目标（nav 回底不走低通）");
assert.equal(count(/dispatchEvent\(new Event\("scroll"\)\)/), 0, "合成 scroll（announce）必须删除（task-22）");
// C8：trace 帧轨迹（含 writeCount/announceCount 判据）为纯诊断面，已删；改为负向锚点。
assert.equal(count(/TRACE_MAX|traceFrame|tickSamples|writeCount|announceCount/), 0, "帧轨迹/写计数/补发计数必须全删（C8）");
ok.push("task-18：BLOCKER-1 采纳贴底写 / 陈旧基准复位 / 小窗首帧贴底 / 小窗低通(现值 150ms，用户裁定) / 诊断轨迹已删（C8）");

/* ⑭ task-19：物理像素对齐 + 空写抑制 + 分阶段计时 */
assert.ok(src.includes("const snapPx = (v) => { const d = pxDpr(); return d === 1 ? v : Math.round(v * d) / d; };"), "必须有物理像素对齐函数（dpr 吸附）");
assert.ok(src.includes("if (snapped === snapPx(cur)) return false;                     // 物理像素没变"), "writeTop：对齐后与当前物理像素相同 ⇒ 不写（task-20 起按物理像素比较，task-22 复用 curHint）");
assert.equal(count(/moveCount \+= 1;/g), 1, "moveCount 只能在 writeTop 里累加（slide 不再自增）");
// C8：writeCount/trace/readCount/tickPhase/tickSamples 全属纯诊断面，已删；改为负向锚点。
assert.equal(count(/writeCount|writeTally|readCount|^const tickPhase = \{\};|tickSamples|layoutReads/), 0, "写/读/分阶段诊断计数必须全删（C8）");
assert.ok(!src.includes("reads: readCount - r0,") && !src.includes("scans: cost.scans - s0,"), "trace 字段必须全删（C8）");
ok.push("task-19：物理像素对齐（dpr）/ 对齐后相同不写 / moveCount 落在 writeTop / 诊断计数已删（C8）");

/* ⑮ task-20：亚像素到位判据 + 相位归因（other/火星/置顶条/吸收器/announce + win 细分） */
assert.ok(src.includes("if (curPx === wantPx) {                          // ⑤ 到位（物理像素意义）"), "slide：物理像素意义的到位判据");
assert.ok(src.includes("if (Math.abs(wantPx - curPx) <= 1 / pxDpr() + 1e-9) {   // 目标像素最多差一格"), "slide：差一格内直接落到目标像素（否则永远凑不出一步）");
assert.ok(src.includes("const predicted = maxHint === undefined ? el.scrollTop : Math.min(maxHint, Math.max(0, snapPx(cur + step)));") && src.includes("if (snapPx(predicted) === wantPx) { st.vChase = 0; st.prev = want; return false; }"), "slide：写了但没位移且已到位 ⇒ 不再排帧（task-25 用解析预测，不回读）");
assert.ok(src.includes("if (snapped === snapPx(cur)) return false;"), "writeTop：按物理像素比较（读回值可能未对齐；task-22 起 cur 可复用）");
// C8：相位计时/other 桶（phaseMs/phaseAcc/phD）为纯诊断面，已删；改为负向锚点。
assert.equal(count(/phaseMs|phaseAcc|phD\.|tickPhase|phPlanMs|phMainMs|phWinMs/), 0, "相位计时/分阶段桶必须全删（C8）");
assert.ok(!src.includes("cost.pinMs") && !src.includes("cost.pinFrames"), "置顶条相位计时必须删（C8）");
ok.push("task-20：物理像素到位判据（无位移不排帧）/ 相位计时已删（C8）");

/* ⑯ task-21：跑完回提问处（只在触底吸附起效 + 先滑后折，一次性标记） */
assert.equal(count(/^let settleTurn = null;/m), 1, "settleTurn 一次性标记应唯一且空闲值显式");
assert.equal(count(/^let settleUntil = 0;/m), 1, "settleUntil 兜底超时应唯一");
assert.ok(src.includes('if (state.mode !== "fold") return false;                                      // 官方档位：完全不接管'), "settleToPrompt：官方档位不得起效");
assert.ok(src.includes('if (writer !== WRITER_US || goalKind !== "tail" || navActive) return false;   // 只在"视图钉在末端"时起效'), "settleToPrompt：只在触底吸附起效（reader/中途/官方档位都不动）");
assert.ok(src.includes("if (settleToPrompt(flow)) { settleTurn = turn; settleUntil = performance.now() + SETTLE_MAX_MS; }"), "扫描：起滑成功才登记本轮协调");
assert.ok(src.includes("const settling = settleTurn !== null && String(turn) === String(settleTurn);"), "syncTurns：只压住协调中的那一轮");
assert.ok(src.includes("const shouldFold = !settling && (manual === \"fold\""), "shouldFold 必须被 settling 抑制（且不引入历史判据）");
assert.equal(count(/settleTurn = null; settleUntil = 0;/), 1, "清理必须只在一个出口里收口");
for (const why of ["done", "timeout", "reader", "session", "official", "dispose", "manual"]) assert.ok(src.includes('clearSettle("' + why + '")'), "清理点缺失：" + why);
ok.push("task-21：settle 只在触底吸附起效 / 起滑登记本轮 / 只压该轮折叠 / 六个清理点（到位/超时/读者/会话/官方档位/dispose）");

/* ⑰ task-22：删合成 scroll + 小窗一帧一读 + 写来源可归因 */
// C8：空实现的 announce() 也一并删除（没有调用者后无兼容价值）；合成 scroll 语义仍须为零。
assert.equal(count(/function announce\b|announce\(/), 0, "announce() 必须删除（C8；原为空函数）");
assert.equal(count(/new Event\("scroll"\)/), 0, "不得再派发合成 scroll");
assert.ok(src.includes("function writeTop(el, value, curHint, src) {"), "writeTop 必须支持 curHint（少一次强制布局读）+ 来源标签");
assert.ok(src.includes("const top0 = el.scrollTop;"), "小窗每帧只读一次 scrollTop");
assert.ok(src.includes("top: top0, max, sh, nav: st.nav, st, winWant });"), "计划里复用同一次读（task-25 另带 max/sh 供预测）");
assert.ok(src.includes("slide(item.el, item.winWant, dt, item.nav ? 0 : vMaxW, item.st, item.topAfter, \"win\", item.maxAfter)"), "小窗 slide 必须复用预测值（task-25）并带来源标签");
// C8：writeTally/wsrc 写来源归因属纯诊断面，已删。
assert.equal(count(/writeTally|wsrc|writesBy/), 0, "写来源归因诊断必须全删（C8）");
ok.push("task-22：合成 scroll 删除（真机 11.9~17.5ms 尖峰消失）/ writeTop+slide 复用已读值（小窗一帧一读）/ 诊断归因已删（C8）");

/* ⑱ task-23：settle 尊重手动 + 提问卡当场回答进置顶 */
assert.equal(count(/^function setManual\(turn, value\) \{/m), 1, "manualState 只能有 setManual 一个写入口");
assert.equal(count(/manualState\.set\(/), 1, "manualState.set 必须只出现在 setManual 里");
assert.ok(/manualState\.set\(turn, value\);\s*\n\s*clearSettle\("manual"\);/.test(src), "用户当场操作必须立刻 clearSettle(manual)");
assert.ok(src.includes('const Q_TOOL_SEL = \'[data-tool="ask_user_question"], [data-tool="request_user_input"]\';'), "提问工具卡选择器必须两个工具都含");
assert.ok(src.includes("const Q_ANSWER_SEL = ") && src.includes('if (answer) return ("答: " + answer).slice(0, 200);'), "提问卡文案：能取到回答 ⇒ 答: …");
assert.ok(src.includes('return q ? ("问: " + q).slice(0, 200) : null;'), "取不到回答 ⇒ 问: …；两条都取不到 ⇒ null");
assert.ok(src.includes("return isQuestionCard(el) && questionCardText(el) !== null;"), "pinSource 必须收带提问卡的行，且两条都取不到时排除");
ok.push("task-23：manualState 唯一写入口 setManual（当场清 settle）/ 提问卡（含当场回答）进置顶（答: 优先，其次 问:）");

/* ⑲ T6 方案A：净删整条官方行伪装线 + DisplayRow 转正（官方行零我方痕迹） */
const T6_DELETED = ["isTranscriptMenu","findTranscriptMenu","buildFoldItem","injectFoldItem","closeOfficialMenu","markOfficialChecks","syncFoldItemState","installMenuClickProxy","FOLD_ITEM_ATTR","menuObserver","injectFails","fallbackRowOn","maybeFallbackRow","labelOverride","syncTriggerLabel","watchTriggerLabel","unwatchTriggerLabel","labelWatch","syncNativeRow"];
for (const name of T6_DELETED) assert.equal(count(new RegExp("\\b" + name + "\\b")), 0, "伪装线标识符残留：" + name);
for (const attr of ["data-dshsf-official-check","data-dshsf-fold-check","data-dshsf-fold-active","data-dshsf-menu-proxy","data-dshsf-native-row","data-dshsf-fold-item"]) assert.equal(count(new RegExp(attr)), 0, "官方行/菜单痕迹残留：" + attr);
assert.equal(count(/injectMenu/), 0, "injectMenu 设置项必须删干净");
const DEFAULTS_BLOCK = src.slice(src.indexOf("const DEFAULTS = {"), src.indexOf("};", src.indexOf("const DEFAULTS = {")));
const DEFAULTS_KEYS = Object.keys(DEFAULTS).length;
assert.equal((DEFAULTS_BLOCK.match(/^  [A-Za-z][A-Za-z0-9]*:/gm) || []).length, DEFAULTS_KEYS, "DEFAULTS 块的键数必须与模块 DEFAULTS 一致（" + DEFAULTS_KEYS + " 键：少一行就是块被写坏）");
assert.equal(count(/slots\.inject\("settings\.general\.item"/), 1, "我方行必须唯一注册");
assert.ok(src.includes('id: "streamfold", order: 13'), "我方行 id=streamfold / order=13（与官方 transcript-view/order=12 区分）");
assert.ok(!src.includes('id: "transcript-view"'), "不得注册官方行的 id");
assert.equal(count(/^function DisplayRow\(\) /m), 1, "DisplayRow 必须保留且唯一（转正为默认入口）");
ok.push("T6 方案A：伪装线零残留（19 标识符 + 6 痕迹属性 + injectMenu）+ DisplayRow 默认注册（id=streamfold/order=13）+ DEFAULTS 键数与模块一致（官方行口径：除 T9 的隐藏标记外零痕迹）");

/* ⑳ T9：设置页只留一行 —— 我方行成功才隐藏官方「工作步骤展示」行（可逆 + 结构识别） */
assert.equal(count(/^const OWN_ROW_ATTR = "data-dshsf-own-row";/m), 1, "我方行标记应唯一");
assert.equal(count(/^const HIDE_OFFICIAL_ATTR = "data-dshsf-hide-official";/m), 1, "官方行隐藏标记应唯一");
assert.ok(src.includes('[data-dshsf-hide-official]{display:none!important}'), "隐藏必须只用 display:none 的 CSS 规则");
assert.equal(count(/^function syncOfficialRowHidden\(\) \{/m), 1, "同步函数应唯一");
assert.equal(count(/^function startOfficialRowHide\(\) \{/m), 1, "启动函数应唯一");
assert.equal(count(/^function stopOfficialRowHide\(\) \{/m), 1, "收摊函数应唯一");
assert.equal(count(/^function findOfficialSettingRow\(own, title, labels\) \{/m), 1, "官方行结构识别器应唯一");
assert.ok(src.includes('const targets = own === null ? [] : [findOfficialRow(own), findOfficialCollapseRow(own)]'), "只有我方行存在时才隐藏官方行（展示档 + 0.2.1 收起时机两行同源于我方行）");
assert.ok(src.includes('for (const el of document.querySelectorAll("[" + HIDE_OFFICIAL_ATTR + "]")) if (!targets.includes(el)) el.removeAttribute(HIDE_OFFICIAL_ATTR);'), "我方行缺席或不再是目标时必须恢复官方行");
assert.ok(src.includes("hideObserver.disconnect()") && src.includes("el.removeAttribute(OWN_ROW_ATTR)"), "收摊必须断开观察并摘掉标记");
assert.ok(src.includes('button.closest(".dshsf-select") !== null) continue'), "结构识别必须排除我方下拉");
assert.ok(src.includes("findOfficialSettingRow(own, transcriptTitle(), NATIVE_MODES.map(modeLabel))") && src.includes("if (!labels.includes(text)) continue;") && src.includes("indexOf(title) < 0"), "官方行按结构识别（该行档位标签 + 官方标题）");
assert.equal(count(/^function findOfficialCollapseRow\(own\) \{/m), 1, "0.2.1「工作步骤收起时机」行识别应唯一");
assert.ok(src.includes('return state.mode === "fold" ? findOfficialSettingRow(own, collapseTitle(), collapseLabels()) : null;'), "收起时机行只在折叠档隐藏（官方档恢复）");
assert.ok(src.includes('chatText("settings.collapse.title", "工作步骤收起时机")') && src.includes('chatText("settings.collapse." + key, fallback)'), "收起时机行按官方词典识别（标题 + 两个档位标签）");
assert.ok(src.includes('syncOfficialRowHidden();   // 折叠档：官方「工作步骤收起时机」行一并隐藏') && src.includes('syncOfficialRowHidden();     // 官方档：恢复官方「工作步骤收起时机」行'), "切档必须同步官方行可见性");
assert.ok(src.includes("ctx.effect(() => { startOfficialRowHide(); return () => stopOfficialRowHide(); }"), "隐藏必须走 ctx.effect（可收摊）");
assert.ok(!/官方行已隐藏/.test(src), "文案不得暴露实现细节");
ok.push("T9：设置页只留一行（我方行成功才隐藏官方行 / 0.2.1 收起时机行折叠档隐藏、官方档恢复 / 我方行缺席即恢复 / 结构识别 + 排除我方 / 幂等重贴 / 卸载恢复）");

/* ⑳ task-25：小窗不回读 + main 子桶 + 预测夹取 */
assert.ok(src.includes("item.maxAfter = item.max;") && src.includes("item.maxAfter = Math.max(0, item.sh - Number(nextH));"), "小窗必须解析预测写后的可滚动上限（不读回；task-27 起用 nextH）");
assert.ok(src.includes("item.topAfter = Math.min(item.top, item.maxAfter);"), "小窗必须用预测上限夹取预测位置");
assert.ok(src.includes("slide(item.el, item.winWant, dt, item.nav ? 0 : vMaxW, item.st, item.topAfter, \"win\", item.maxAfter)"), "小窗 slide 必须传 cur+max 预测（写完 maxHeight 不回读）");
assert.ok(src.includes("item.nav && item.topAfter >= item.max - 0.5"), "小窗回底到位必须用预测值判（不读 scrollTop）");
assert.equal(count(/phaseMs|mainPlan|mainSlide|mainGate/), 0, "main 相位子桶属诊断计时，必须全删（C8）");
// C8：pinRects 诊断计数已删；保留"每帧重算"的行为不变量注释作为 R5 负向对照锚点（门禁侧用 gBCR 计数断言每帧 2 次）。
assert.equal(count(/pinRects/), 0, "pinRects 诊断计数必须删除（C8）");
assert.ok(src.includes("该行为不变量由回归门守住，不要在这里加位置早退。"), "pinTickInner 的每帧重算不变量锚点必须在（R5 负向对照依赖）");
const HOST_SRC = readFileSync(new URL("../../lib/index.js", import.meta.url), "utf8");
assert.ok(HOST_SRC.includes("export const inject = []") && !HOST_SRC.includes("webServer"), "task-28：主包 host 必须零能力");
assert.ok(!HOST_SRC.includes("node:fs") && !HOST_SRC.includes("writeFile("), "task-28：主包 host 不得带文件能力");
assert.equal(count(/__dshStreamfold\.dump|function dump\(what\)/), 0, "task-28：主包 client 不得带 dump");
/* ㉒ task-30：官方档完全放手（可逆）+ 注入项选中态同步 */
assert.ok(src.includes("function releaseOurVisuals()"), "必须有 releaseOurVisuals（官方档放手）");
assert.ok(src.includes('el.style.maxHeight = "";') && src.includes('el.style.removeProperty("--dshsf-hw");') && src.includes("delete el.dataset.dshsfH;"), "官方档必须清小窗正文内联 maxHeight/--dshsf-hw/dataset.dshsfH");
assert.ok(src.includes('root.style.removeProperty("--dshsf-h");'), "官方档必须清根 --dshsf-h");
assert.ok(src.includes("if (flow) { unfoldAll(flow); clearChips(flow); }\n    releaseOurVisuals()"), "官方档分支必须调用 releaseOurVisuals");
ok.push("task-30：官方档=完全放手且可逆（内联样式/变量/数据集/标记/按钮）");
ok.push("task-28：主包零能力（host no-op + client 无 dump），task-27 换序保留");
ok.push("task-25：小窗写后同帧读消除（topAfter/maxAfter 预测）/ 相位子桶与 pinTick rect 计数已删（C8，行为由 R5 门禁侧 gBCR 计数守）");

/* ㉔ task-32：settle 的 nav / lost 打断点（清理点收口在一个出口；不留历史闩锁） */
assert.equal(count(/clearSettle\("nav"\)/), 1, "nav 打断点应唯一");
assert.equal(count(/clearSettle\("lost"\)/), 1, "lost 打断点应唯一");
assert.ok(src.includes('clearNavIntent();                                  // 我方已自己完成这次导航：输入意图用掉了\n  if (settleTurn !== null) clearSettle("nav");'), "nav 打断必须在 navigate() 内：新导航取代协调");
assert.ok(/if \(goalEl === null \|\| !goalEl\.isConnected\) \{[^}]*clearSettle\("lost"\)/.test(src), "lost 打断必须在 goal 消失分支：目标没了不再等滑完");
const SETTLE_REASONS = ["done", "timeout", "reader", "session", "official", "dispose", "manual", "nav", "lost"];
for (const why of SETTLE_REASONS) assert.ok(src.includes('clearSettle("' + why + '")'), "清理点缺失：" + why);
assert.equal(count(/clearSettle\("[a-z]+"\)/), SETTLE_REASONS.length, "清理点必须恰好这些（多一个就是新闩锁）");
assert.equal(count(/settleTurn = turn;/), 1, "settle 登记仍只在一处（起滑那次）");
assert.equal(count(/settleTurn = null; settleUntil = 0;/), 1, "清理仍必须只在一个出口收口（task-21 不变）");
ok.push("task-32：settle 新增 nav/lost 打断点（当帧作废协调）+ 清理点恰好 9 个（无历史闩锁）");

/* ㉖ 第 9 轮（2026-11-07 用户裁定 A）：读者态原生锚定 —— 替代读正文逐帧补位 */
assert.equal(count(/readPinUntil/), 0, "读正文逐帧补位（readPinUntil）必须删掉：读者态位置改由原生锚定");
assert.ok(src.includes('"[data-chat-flow]{overflow-anchor:none}"'), "us 态基础规则必须仍是 overflow-anchor:none");
assert.ok(src.includes('"[data-dshsf-anchor] [data-chat-flow]{overflow-anchor:auto}"'), "读者态原生锚定 CSS 覆盖规则必须存在");
assert.equal(count(/^function syncNativeAnchor\(\) \{/m), 1, "syncNativeAnchor 定义应唯一");
for (const fn of ["release", "rearm", "navigate", "hold"]) {
  const at = src.indexOf("function " + fn + "(");
  assert.ok(at >= 0 && src.slice(at, at + 900).includes("syncNativeAnchor()"), fn + " 必须同步读者态原生锚定开关");
}
assert.ok(/let readerAnchorEl = null;/.test(src), "原生锚定开关必须持有已开的容器引用（换容器/收摊能摘）");
assert.ok(/syncNativeAnchor\(\);[^\n]*\n\s*if \(gateOfficialMode\(\)\) return false;/.test(src), "帧循环开头必须有兜底同步（覆盖设置页切档）");
ok.push("第 9 轮：读者态原生锚定（readPinUntil 删除 / CSS auto 覆盖 / release-rearm-navigate-hold 同步 / 帧首兜底）");

/* ㉕ C8（2026-10-29 用户指令）：诊断/探针/常规日志全剥离 —— 负向锚点（出现即 FAIL）。
 * 门禁侧自测的"检测工具"全部搬到 dsh-plugins/dsh-streamfold-dev；产品包只留控制面与失败路径 error。 */
const PROBE_GLOBALS = ["__sfDiag", "__dshsfProbe", "__streamfoldDiag", "__dshStreamfoldDiag", "diagFn", "hotRows"];
for (const g of PROBE_GLOBALS) assert.equal(src.includes(g), false, "诊断符号残留（C8 必须删）：" + g);
assert.equal(count(/console\.log\(|console\.info\(|console\.warn\(/), 0, "常规日志（log/info/warn）必须全剥离");
assert.equal(count(/console\.error\(/), 1, "只允许失败路径 console.error 一处（client half failed）");
assert.ok(src.includes('console.error("[streamfold] client half failed: " + label, error)'), "失败路径 console.error 必须保留（异常可见性不能丢）");
// 产品本体不带任何测试契约/探针：火花 stats() 与 fx 出口只在测试侧注入（test/gates/harness/sparkprobe.mjs）。
assert.ok(!src.includes("const cost = { strikes: 0 };"), "火花 cost.strikes 契约必须留在测试侧，产品不带测试探针");
assert.ok(!/function stats\(\)/.test(src), "stats() 探针必须移出产品");
assert.ok(!src.includes("fx: sparks") && !/\bfx:\s/.test(src), "控制面不得暴露 fx（火花测试契约）");
assert.equal(count(/cost\.(?:frames|tickMs|scans|scanMs|lastMs|maxMs|phases|counts|worst|lastError|pinMs|pinFrames|strikes)/), 0, "热路径 cost 聚合必须全删");
assert.ok(src.includes("window.__dshStreamfold = { scan, set: setSettings, get: snapshot, chooseDisplay, state:"), "window.__dshStreamfold 控制面必须保留（宿主人机控制面，非探针）");
ok.push("C8：诊断/探针/日志负向锚点全绿（无 __sfDiag/别名/diagFn、无 hotRows、无 console.log/info/warn、热路径 cost 已删、控制面保留）");

}

console.log("static-check: PASS  (" + P.split("/").pop() + ", " + lines.length + " 行)");
for (const o of ok) console.log("  - " + o);