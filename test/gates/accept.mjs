/**
 * accept.mjs — 唯一验收入口：对「指定的一个」client.js 跑全套，逐项 PASS/FAIL + 退出码汇总。
 *
 *   node test/gates/accept.mjs                 # 默认目标 = live  lib/client.js
 *   node test/gates/accept.mjs <candidate.js>  # 指定候选（绝对/相对路径）
 *   node test/gates/accept.mjs --selftest      # 装置负向对照（见 ACCEPT.md）
 *
 * 设计约束（针对「仓库默认口径互相矛盾」）：
 *   1. 默认目标只能是 live；显式传参才换人。参数给错/文件不存在 ⇒ 退出 2，绝不静默回退旧候选。
 *   2. 每个子测试都收到「同一个显式目标」：argv 传参（T7 起含方案 A 探针 probe-planA 与关键字清零 grep-zero）。
 *   3. 目标先算 sha256，再复制成 client-<sha8>.js 交给各子测试；子测试输出里必须回显该文件名，
 *      否则视为 provenance 不符（FAIL）——这是「其实跑的是旧默认」的硬闸。
 *   4. 退出码 0 = 全绿；1 = 至少一项红；2 = 用法/装置错误。
 *   5. 同一 probe 可用 args 分多套件登记（第 3 轮 probe-demand-schedule.mjs --case=n1/n2/n2b/n4，套件 21→25）。
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));          // test/gates
const ROOT = resolve(HERE, "..", "..");                        // 仓库根
const WORK = join(ROOT, ".scratch", "verify");                 // 运行产物目录（gitignored，不进仓库）
const LIVE = join(ROOT, "lib", "client.js");
const TMP = join(WORK, "tmp");
const KEEP_RUNS = 5;   // logs 只留最近 N 次运行（每次 ~47 个文件）

const SUITES = [
  { name: "static-check",   script: "static-check.mjs",   mode: "argv" },
  { name: "motion-fixture", script: "motion-fixture.mjs", mode: "argv" },
  { name: "probe-planA",    script: "probe-planA.mjs",    mode: "argv", dir: HERE },
  { name: "grep-zero",      script: "grep-zero.mjs",      mode: "argv", dir: HERE, scanner: true },
  { name: "probe-follow",   script: "probe-follow.mjs",   mode: "argv", dir: HERE },
  { name: "probe-idle-frame", script: "probe-idle-frame.mjs", mode: "argv", dir: HERE },
  { name: "probe-pin-nav",  script: "probe-pin-nav.mjs",  mode: "argv", dir: HERE },
  { name: "probe-ownrow",   script: "probe-ownrow.mjs",   mode: "argv", dir: HERE },
  { name: "probe-release-official", script: "probe-release-official.mjs", mode: "argv", dir: HERE },
  { name: "probe-fold-stagger", script: "probe-fold-stagger.mjs", mode: "argv", dir: HERE },
  { name: "probe-qcard-scan", script: "probe-qcard-scan.mjs", mode: "argv", dir: HERE },
  { name: "probe-settle-qcard", script: "probe-settle-qcard.mjs", mode: "argv", dir: HERE },
  { name: "probe-settle-start", script: "probe-settle-start.mjs", mode: "argv", dir: HERE },
  { name: "probe-turn-closed-scope", script: "probe-turn-closed-scope.mjs", mode: "argv", dir: HERE },
  { name: "probe-embedded-session-scope", script: "probe-embedded-session-scope.mjs", mode: "argv", dir: HERE },
  { name: "probe-settle-timeout", script: "probe-settle-timeout.mjs", mode: "argv", dir: HERE },
  { name: "probe-dump-command", script: "probe-dump-command.mjs", mode: "argv", dir: HERE },
  { name: "probe-autoopen-scan", script: "probe-autoopen-scan.mjs", mode: "argv", dir: HERE },
  { name: "probe-contract", script: "probe-contract.mjs", mode: "argv", dir: HERE },
  // 第 3 轮 D1 按需调度行为负向对照（N1/N2/N2b/N4；同一 probe 以 --case 分 4 套件，21→25）：
  // 正例=新构建（D1）期望绿；每个用例自带坏变体 patch（A 去 attributeFilter / B 分流退回 schedule(); /
  // B2 结构批误走文本路径 / C 删 1s 兜底）并断言坏变体红。计数口径 = HOOK 包 scanStructure（GATE-AUDIT §8.3）。
  { name: "probe-demand-n1", script: "probe-demand-schedule.mjs", mode: "argv", dir: HERE, args: ["--case=n1"] },
  { name: "probe-demand-n2", script: "probe-demand-schedule.mjs", mode: "argv", dir: HERE, args: ["--case=n2"] },
  { name: "probe-demand-n2b", script: "probe-demand-schedule.mjs", mode: "argv", dir: HERE, args: ["--case=n2b"] },
  { name: "probe-demand-n4", script: "probe-demand-schedule.mjs", mode: "argv", dir: HERE, args: ["--case=n4"] },
  // 第 3 轮 D2b2 增量/脏域行为负向对照（D2B2-SPEC §7；同一 probe 以 --case 分 3 套件，25→28）：
  // N5 运行轮 manual=fold 不被快路径跳过；N3 历史轮 dirty childList 更新折叠/文案 + TURN scope 非空转；
  // N7 rowsCache 尾部插入可见/增量维护失败回退 FULL 正确。每个自含坏变体并断言红。
  { name: "probe-demand-incr-n5", script: "probe-demand-incr.mjs", mode: "argv", dir: HERE, args: ["--case=n5"] },
  { name: "probe-demand-incr-n3", script: "probe-demand-incr.mjs", mode: "argv", dir: HERE, args: ["--case=n3"] },
  { name: "probe-demand-incr-n7", script: "probe-demand-incr.mjs", mode: "argv", dir: HERE, args: ["--case=n7"] },
  // 第 4 轮 D4-S1 最小必要资源负向对照（DECIDE-AUDIT §2 S1-F1/F4-P2 + MS-F1 resolve 空档；同一 probe 以 --case 分 3 套件，28→31）：
  // F1 隐藏官方行 observer 作用域/生命周期（设置页关闭 apply 不挂 body / 打开只在设置容器 / body 变更 0 次全文档查询 / rebuild 重贴 / 卸载恢复）；
  // F4-P2 foreign 会话 RUNNING/tail 不污染 lastRunningMark/tailEls（主会话下一结构事件仍 TURN）；resolve 空档行为保持 + 不做全 scope querySelector。
  // 每个用例自含「源码 patch 坏变体」并断言坏变体红；基线 02c00709 期望 4 红（红证据 .scratch/round4/logs/probe-S1-baseline.log）。
  { name: "probe-minres-f1", script: "probe-demand-minres.mjs", mode: "argv", dir: HERE, args: ["--case=f1"] },
  { name: "probe-minres-f4", script: "probe-demand-minres.mjs", mode: "argv", dir: HERE, args: ["--case=f4"] },
  { name: "probe-minres-gap", script: "probe-demand-minres.mjs", mode: "argv", dir: HERE, args: ["--case=gap"] },
  // 第 4 轮 D4-S2 主收益批负向对照（DECIDE-AUDIT §6 MS 排序：pinSource 增量 → turnsCache → F5 owner；同 probe --case 分 3 套件，31→34）：
  // s2pin pinRows 增量 === FULL 全量 pinSource（新 step/user 行/后到 Q 卡/中间插入回退；单次 TURN 扫描 getAttr 上限）；
  // s2turns turnsCache 与 rowsCache 同身份 + 中间插入/移除/行替换/会话切换回退后分组/lastTurn/runningTurn 与全量一致；
  // s2owner（F5）零新增行 childList 的 owner 行入脏域、当次 TURN wire。每个自含源码 patch 坏变体并断言红；
  // 基线 02c00709 期望红（红证据 .scratch/round4/logs/probe-S2-baseline.log；候选绿 probe-S2-candidate.log）。
  { name: "probe-minres-s2pin", script: "probe-demand-minres.mjs", mode: "argv", dir: HERE, args: ["--case=s2pin"] },
  { name: "probe-minres-s2turns", script: "probe-demand-minres.mjs", mode: "argv", dir: HERE, args: ["--case=s2turns"] },
  { name: "probe-minres-s2owner", script: "probe-demand-minres.mjs", mode: "argv", dir: HERE, args: ["--case=s2owner"] },
  // 第 5 轮帧面优化行为负向对照（probe-frame-r5.mjs；随批次逐项登记，34→41）：
  // f9a apply/dispose 生命周期（configForms 订阅不泄漏；坏变体=删 dispose 解绑）。
  { name: "probe-frame-f9a", script: "probe-frame-r5.mjs", mode: "argv", dir: HERE, args: ["--case=f9a"] },
  // f2 隐藏页暂停（observer/schedule 早退 + 恢复清缓存补 FULL；坏变体=删早退 / 恢复只起帧不补扫）。
  { name: "probe-frame-f2", script: "probe-frame-r5.mjs", mode: "argv", dir: HERE, args: ["--case=f2"] },
  // f3 离屏火星/锻打停绘（离屏 0 Range/0 画布；坏变体=恒可见 / 回屏不摘场 / wasFresh 不复位）。
  { name: "probe-frame-f3", script: "probe-frame-r5.mjs", mode: "argv", dir: HERE, args: ["--case=f3"] },
  // f5 forge 文本版本门控（只长高帧 0 Range；坏变体=删 caret 版本条件 / 删 observer 打点）。
  { name: "probe-frame-f5", script: "probe-frame-r5.mjs", mode: "argv", dir: HERE, args: ["--case=f5"] },
  // f4 读者态文本批帧门控（无变化 0 帧 / 跨 gap 恰 1 帧 / 1s 兜底补 / 长高窗留帧；坏变体=删门控 / 兜底后置 / winMoving 恒 false）。
  { name: "probe-frame-f4", script: "probe-frame-r5.mjs", mode: "argv", dir: HERE, args: ["--case=f4"] },
  // f9b 生命周期卫生②③：dispose 后 keepWire 定时器不再写 DOM；FULL 扫描清扫断连 tail（坏变体=各删一处）。
  { name: "probe-frame-f9b", script: "probe-frame-r5.mjs", mode: "argv", dir: HERE, args: ["--case=f9b"] },
  // 第 6 轮：「正文到顶时」二选一（settleToPrompt=false = 停下读正文）行为门；坏变体=删读正文守卫（40→41）。
  { name: "probe-readmode", script: "probe-readmode.mjs", mode: "argv", dir: HERE },
  // 第 8 轮（GitHub #4）：视图 tab 切走再切回（Chat 卸载、滚动容器不卸载）位置必须保住；
  // 坏变体=!scroller 分支回退旧写法（41→42）。
  { name: "probe-viewtab", script: "probe-viewtab.mjs", mode: "argv", dir: HERE },
  // 第 12 轮（GitHub #7）：底部轻上滑（< 官方 24px 跟尾容差）时官方仍 followingTail，ChatView.module.css
  // 给滚动容器自身设 overflow-anchor:none；读者态必须用 [data-dshsf-anchor] 的 !important auto 压回，
  // 收尾折叠收缩的钳位才不把视图弹回底部（42→43）。负向对照=删新 CSS 规则（探针自含）。
  { name: "probe-issue7", script: "probe-issue7.mjs", mode: "argv", dir: HERE },
  { name: "probe-issue8", script: "probe-issue8.mjs", mode: "argv", dir: HERE },   // #8 中键自动滚动：只认 button===1，落在主容器内即交权读者
  // 第 13 轮（GitHub #5）：第三方图片节点无 data-chat-turn（dsh-image-gen 的 dsh-image-result）被误折、折叠条点击
  // 判据只认 [data-chat-turn="0"] 选择器永远命中不了 ⇒ 点不开。B 把无轮次行挡在可折集外；A 把点击判据按 turn
  // 桶归一化（缺失/空 turn ⇒ "0"）覆盖残留行。负向对照=删 B / 删 A（探针自含）43→44。
  { name: "probe-issue5", script: "probe-issue5.mjs", mode: "argv", dir: HERE },
  // 审计收口（P2-1/P2-2，任务单 R3/R4）：官方档彻底放手（点击/Ctrl+F/beforematch/锚定补偿 都加 mode 门，
  // 切档 anchorStop）；自有节点（spark/chip/jump/pin）增删不触发 FULL。各含「删门/删过滤」源码负向对照（45→47）。
  { name: "probe-native-hold", script: "probe-native-hold.mjs", mode: "argv", dir: HERE },
  { name: "probe-removal", script: "probe-removal.mjs", mode: "argv", dir: HERE },
  // P3 剩余项（p3rest e1）：FULL 扫跳过已折叠/隐藏行的 THINK 查询（展开后摘要仍在）、三处高度动画统一 animateHeight
  //（200/200/340ms + ANIM_MAX_PX）、运动态复位并入 resetRuntimeCaches（写权/目标/导航/闩/速度归零）；各含源码负向对照（47→48）。
  { name: "probe-p3rest", script: "probe-p3rest.mjs", mode: "argv", dir: HERE },
  // P3 剩余项（p3rest e3）：Ctrl+F 搜索准备（分片挂载折叠思考 / hidden 藏回 / beforematch 命中展开与收回 / searchHold 释放）
  // 与 animations=false 瞬时折叠/展开（含开动效对照）；各含源码负向对照（48→50）。
  { name: "probe-p3search", script: "probe-p3search.mjs", mode: "argv", dir: HERE },
  { name: "probe-p3anim", script: "probe-p3anim.mjs", mode: "argv", dir: HERE },
  { name: "repro-session",  script: "repro-session.mjs",  mode: "argv" },
  { name: "repro-turnjump", script: "repro-turnjump.mjs", mode: "argv" },
];
// 已退役（T7）：r24-menu-probe（伪装线专测，引用缺失即崩）与 repro-idle（:298 编码旧口径「停在中途不得被拉回」，
// 与官方 ownInput 一定回尾相反）。两者均字节冻结于 .scratch/verify/archive/，只作历史，不再执行；断言文本未改。
// repro-idle 退役后的覆盖恢复（T10）：probe-follow（回尾语义）+ probe-idle-frame（空闲首帧不瞬跳，A 门）
// + probe-pin-nav（置顶条点击导航 + external=0 + blocked>0，B 门）。两条均自带正/负对照。
// T9 硬化（真类名 dshsf-row / _2XZxNq_row + ownRowEl 静态断言）：probe-ownrow。
// 切官方档「完全放手」门（scan 换序 + release 清理完整性，含旧顺序/残 hidden 两条负向对照）：probe-release-official。
// 批量收起错峰门（3 行/波、70ms、从下往上、作废、>30 瞬时、布局读常数）：probe-fold-stagger。
// 提问卡登记/点击分离 + 轮次去重 + trace scanMs 清零：probe-qcard-scan。
// 思考/工具自动展开登记/点击分离（rAF 内打标）+ 节流/去重/busyWork 不永动：probe-autoopen-scan。
// 66660e21 新契约（全接管吸附 / reader+goal=none 都吞 / 回尾改新 user 边沿 + returnToTail 开关 / autoFollow 删除）：probe-contract。

/**
 * expected-red 登记表：已裁决/已定性、不算回归的红。只做「标注」，绝不跳过执行，也不改退出码。
 * 匹配的是该子测试日志文本；未命中的红一律报 FAIL(UNEXPECTED)。
 * 依据文档随表维护；新增/移除条目必须同时改 ACCEPT.md 对应小节。
 */
const EXPECTED_RED = [
  // 当前为空：R24-MENU-TASK33（前端伪装线废弃）、REPRO-IDLE-MIDSTOP（口径已定案=回尾）均已退役，
  // 从 SUITES 移除而非长期挂红。登记表机制保留，供未来「已裁决但暂不能修」的红使用。
];

function die(msg) { console.error("accept: " + msg); process.exit(2); }

function sha256(p) { return createHash("sha256").update(readFileSync(p)).digest("hex"); }
function lineCount(p) { const s = readFileSync(p, "utf8"); return s.split("\n").length - (s.endsWith("\n") ? 1 : 0); }

/** 跑一个子测试，返回 {ok, code, ms, evidence, provenance, log} */
/** tmp 根目录只放探针生成的负向变体与干净 clone 校验目录：开跑先清上一轮残留（runDir 是子目录，不受影响）。 */
function sweepTmp() {
  mkdirSync(TMP, { recursive: true });
  for (const name of readdirSync(TMP)) {
    const q = join(TMP, name);
    let st; try { st = statSync(q); } catch { continue; }
    if (st.isFile() && name.endsWith(".js")) { try { rmSync(q, { force: true }); } catch {} }
    else if (st.isDirectory() && name.startsWith("clean-")) { try { rmSync(q, { recursive: true, force: true }); } catch {} }
    // 崩掉的旧 runDir（1 小时前）：正常收尾会自己删；留下说明那次跑被杀了
    else if (st.isDirectory() && /^\d{14}-\d+$/.test(name) && Date.now() - st.mtimeMs > 3600000) { try { rmSync(q, { recursive: true, force: true }); } catch {} }
  }
}
/** logs 按运行轮次修剪：runTag 含时间戳，字典序即时序；只留最近 KEEP_RUNS 次。 */
function pruneLogs(logsDir) {
  const runs = new Map();
  for (const f of readdirSync(logsDir)) {
    const m = f.match(/^[0-9a-f]{8}-([0-9]{14}-[0-9]+)-/);
    if (!m) continue;
    if (!runs.has(m[1])) runs.set(m[1], []);
    runs.get(m[1]).push(f);
  }
  let removed = 0;
  for (const tag of [...runs.keys()].sort().reverse().slice(KEEP_RUNS)) for (const f of runs.get(tag)) { try { rmSync(join(logsDir, f), { force: true }); removed += 1; } catch {} }
  return removed;
}
function runSuite(s, target, tag, logsDir, timeoutMs = 300000) {
  const scriptPath = join(s.dir || HERE, s.script);
  if (!existsSync(scriptPath)) die("子测试脚本不存在：" + scriptPath);
  const env = { ...process.env, SF_TMP: dirname(target) };   // 探针的负向变体落在本次 runDir：跑完随 runDir 一起清
  const args = [];
  if (s.args) args.push(...s.args);                    // 同一 probe 多套件登记（--case=…），套件数 21→25
  if (s.mode === "env") env.SF_SRC = target; else args.push(target);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [scriptPath, ...args], { cwd: ROOT, env, encoding: "utf8", timeout: timeoutMs });
  const ms = Date.now() - t0;
  const log = String(r.stdout || "") + String(r.stderr || "");
  const code = r.status === null ? (r.error ? -1 : -2) : r.status;
  const logPath = join(logsDir, tag + "-" + s.name + ".log");
  writeFileSync(logPath, log + "\n[accept] exit=" + code + " signal=" + (r.signal || "-") + " ms=" + ms + "\n");

  const ok = code === 0;
  // provenance：判 PASS 的子测试必须在输出里回显本次的临时文件名，否则算「跑的不是这个目标」。
  // 失败时脚本常在回显前就 throw，故只对 exit=0 做硬判；扫描器类子测试（grep-zero）由 --selftest A2 做「脏样本必红」兜底。
  const provenance = code !== 0 ? "n/a(failed-before-echo)"
    : s.mode === "env" ? "n/a(no-echo; selftest-gated)"
    : (log.includes(basename(target)) ? "ok" : "MISMATCH");
  let evidence;
  if (ok) {
    const lines = log.trimEnd().split("\n").filter(Boolean);
    evidence = lines.length ? lines[lines.length - 1].trim() : "(no output)";
  } else {
    const lines = log.split("\n");
    const i = lines.findIndex((l) => /AssertionError|FAIL\b|Error:/.test(l));
    evidence = (i >= 0 ? lines.slice(i, i + 3) : lines.slice(-3)).map((l) => l.trim()).filter(Boolean).join(" | ").slice(0, 220);
  }
  return { ok: ok && provenance === "ok", code, ms, evidence, provenance, logPath, logText: log };
}

function main() {
  const argv = process.argv.slice(2);
  let target = LIVE;
  let selftest = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--selftest") selftest = true;
    else if (argv[i] === "--live") target = LIVE;
    else if (argv[i].startsWith("--")) die("未知参数 " + argv[i]);
    else target = isAbsolute(argv[i]) ? argv[i] : resolve(process.cwd(), argv[i]);
  }
  if (!existsSync(target)) die("目标不存在，拒绝回退到任何旧候选：" + target);
  if (!statSync(target).isFile()) die("目标不是文件：" + target);

  if (selftest) return selfTest();
  sweepTmp();   // 上一轮的根级残留先清（不清就真会无界增长：1276 个变体 ≈ 410 MB）

  const sha = sha256(target);
  const sha8 = sha.slice(0, 8);
  const lines = lineCount(target);
  const runTag = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14) + "-" + process.pid;
  const runDir = join(TMP, runTag);
  mkdirSync(runDir, { recursive: true });
  // 复制成带 sha8 的唯一名字：任何子测试若偷偷用旧默认，回显的文件名会露馅
  const copyName = "client-" + sha8 + ".js";
  const copyPath = join(runDir, copyName);
  copyFileSync(target, copyPath);
  if (sha256(copyPath) !== sha) die("复制校验失败");

  const logsDir = join(WORK, "logs");
  mkdirSync(logsDir, { recursive: true });
  const logTag = sha8 + "-" + runTag;

  console.log("accept: target=" + target);
  console.log("accept: sha256=" + sha + "  lines=" + lines + "  copy=" + copyName);

  const results = [];
  SUITES.forEach((s, i) => {
    const r = runSuite(s, copyPath, logTag, logsDir);
    const exp = !r.ok ? EXPECTED_RED.find((e) => e.suite === s.name && e.match.test(r.logText)) : null;
    results.push({ name: s.name, expectedRed: exp ? exp.id : null, ...r });
    const mark = r.ok ? "PASS" : exp ? "FAIL(expected-red)" : "FAIL(UNEXPECTED)";
    console.log("[" + (i + 1) + "/" + SUITES.length + "] " + s.name.padEnd(16) + " " + mark + "  exit=" + String(r.code).padStart(3) +
      " " + String(r.ms).padStart(6) + "ms  prov=" + r.provenance);
    console.log("        " + r.evidence);
    if (exp) console.log("        [expected-red " + exp.id + "] " + exp.reason + "  依据：" + exp.evidence);
    console.log("        log=" + r.logPath);
  });

  const fails = results.filter((r) => !r.ok).length;
  const expectedReds = results.filter((r) => r.expectedRed).length;
  const unexpected = fails - expectedReds;
  const summaryPath = join(WORK, "matrix-" + sha8 + ".json");
  writeFileSync(summaryPath, JSON.stringify({ target, sha256: sha, lines, when: new Date().toISOString(),
    summary: { total: results.length, pass: results.length - fails, fail: fails, expectedRed: expectedReds, unexpected },
    results: results.map(({ name, ok, expectedRed, code, ms, evidence, provenance, logPath }) => ({ name, ok, expectedRed, code, ms, evidence, provenance, logPath })) }, null, 2));
  rmSync(runDir, { recursive: true, force: true });   // 本次 runDir（候选副本 + 探针变体）用完即清；matrix 保留，logs 由 pruneLogs 按轮次修剪
  const pruned = pruneLogs(logsDir);
  console.log("accept: " + (results.length - fails) + "/" + results.length + " PASS, " + fails + "/" + results.length + " FAIL（expected-red=" + expectedReds + ", UNEXPECTED=" + unexpected + "） -> exit " + (fails ? 1 : 0));
  console.log("accept: matrix=" + summaryPath + (pruned ? "  logs 修剪=" + pruned : ""));
  process.exit(fails ? 1 : 0);
}

/** 装置负向对照：装置必须能变红，且不能有哪个子测试「不理目标文件」。 */
function selfTest() {
  const badDir = join(TMP, "selftest"); mkdirSync(badDir, { recursive: true });
  const garbage = join(badDir, "garbage-client.js");
  writeFileSync(garbage, "this is not javascript @@@ (\n");
  let bad = 0;
  console.log("selftest A：语法烂文件必须让每个「行为」子测试都非 0（证明它们真的读目标，而不是静默用默认）");
  SUITES.forEach((s) => {
    if (s.scanner) { console.log("  SKIP  " + s.name.padEnd(16) + "（源码扫描器：对烂文件本就应该 0 残留，见 selftest A2）"); return; }
    const r = runSuite(s, garbage, "selftest-garbage", badDir, 60000);
    const pass = r.code !== 0 && r.code !== 2;
    if (!pass) bad += 1;
    console.log("  " + (pass ? "PASS" : "FAIL") + "  " + s.name.padEnd(16) + " exit=" + r.code + "  " + r.evidence.slice(0, 120));
  });

  console.log("selftest A2：grep-zero 对脏样本必须退 1（扫描器不能恒绿）");
  const dirty = join(badDir, "dirty-synthetic.js");
  writeFileSync(dirty, "const injectMenu = true; // data-dshsf-fold-item\n");
  const rd = runSuite(SUITES.find((s) => s.name === "grep-zero"), dirty, "selftest-dirty", badDir, 60000);
  const dOk = rd.code === 1;
  if (!dOk) bad += 1;
  console.log("  " + (dOk ? "PASS" : "FAIL") + "  grep-zero(dirty) exit=" + rd.code);

  console.log("selftest B：probe-planA 缺目标必须退 2（禁止静默回退旧候选）");
  const rb = spawnSync(process.execPath, [join(HERE, "probe-planA.mjs")], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
  const bOk = rb.status === 2;
  if (!bOk) bad += 1;
  console.log("  " + (bOk ? "PASS" : "FAIL") + "  probe-planA(no target) exit=" + rb.status);

  console.log("selftest C：目标不存在必须退 2（缺参不静默回退）");
  const rc = spawnSync(process.execPath, [fileURLToPath(import.meta.url), join(badDir, "nope-" + Date.now() + ".js")], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
  const cOk = rc.status === 2;
  if (!cOk) bad += 1;
  console.log("  " + (cOk ? "PASS" : "FAIL") + "  accept(nonexistent) exit=" + rc.status + "  " + String(rc.stderr || "").trim().slice(0, 100));

  console.log("selftest: " + (bad === 0 ? "ALL PASS" : bad + " FAILED"));
  rmSync(badDir, { recursive: true, force: true });
  process.exit(bad === 0 ? 0 : 1);
}

main();