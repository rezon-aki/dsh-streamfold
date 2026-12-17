/**
 * accept.mjs — 唯一验收入口：对「指定的一个」client.js 跑全套，逐项 PASS/FAIL + 退出码汇总。
 *
 *   node test/gates/accept.mjs                 # 默认目标 = live  lib/client.js
 *   node test/gates/accept.mjs <candidate.js>  # 指定候选（绝对/相对路径）
 *   node test/gates/accept.mjs --selftest      # 装置负向对照（说明见 HANDOFF「开发门禁」）
 *
 * 设计约束（针对「仓库默认口径互相矛盾」）：
 *   1. 默认目标只能是 live；显式传参才换人。参数给错/文件不存在 ⇒ 退出 2，绝不静默回退旧候选。
 *   2. 每个子测试都收到「同一个显式目标」：argv 传参。
 *   3. 目标先算 sha256，再复制成 client-<sha8>.js 交给各子测试；子测试输出里必须回显该文件名，
 *      否则视为 provenance 不符（FAIL）——这是「其实跑的是旧默认」的硬闸。
 *   4. 退出码 0 = 全绿；1 = 至少一项红；2 = 用法/装置错误。
 *   5. 已砍出的手工/性能套件归档在 .scratch/verify/removed-probes/，冻结夹具在 .scratch/verify/fixtures-archive/（均不进 verify）。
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
const KEEP_RUNS = 5;   // logs 只留最近 N 次运行（每次 ~23 个文件）

const SUITES = [
  { name: "static-check",   script: "static-check.mjs",   mode: "argv" },
  { name: "motion-fixture", script: "motion-fixture.mjs", mode: "argv" },
  { name: "probe-planA",    script: "probe-planA.mjs",    mode: "argv", dir: HERE },
  { name: "probe-follow",   script: "probe-follow.mjs",   mode: "argv", dir: HERE },
  { name: "probe-release-official", script: "probe-release-official.mjs", mode: "argv", dir: HERE },
  { name: "probe-fold-stagger", script: "probe-fold-stagger.mjs", mode: "argv", dir: HERE },
  { name: "probe-qcard-scan", script: "probe-qcard-scan.mjs", mode: "argv", dir: HERE },
  { name: "probe-settle-qcard", script: "probe-settle-qcard.mjs", mode: "argv", dir: HERE },
  { name: "probe-settle-start", script: "probe-settle-start.mjs", mode: "argv", dir: HERE },
  { name: "probe-turn-closed-scope", script: "probe-turn-closed-scope.mjs", mode: "argv", dir: HERE },
  { name: "probe-embedded-session-scope", script: "probe-embedded-session-scope.mjs", mode: "argv", dir: HERE },
  { name: "probe-settle-timeout", script: "probe-settle-timeout.mjs", mode: "argv", dir: HERE },
  { name: "probe-autoopen-scan", script: "probe-autoopen-scan.mjs", mode: "argv", dir: HERE },
  { name: "probe-contract", script: "probe-contract.mjs", mode: "argv", dir: HERE },
  { name: "probe-readmode", script: "probe-readmode.mjs", mode: "argv", dir: HERE },
  { name: "probe-viewtab", script: "probe-viewtab.mjs", mode: "argv", dir: HERE },
  { name: "probe-issue7", script: "probe-issue7.mjs", mode: "argv", dir: HERE },
  { name: "probe-issue8", script: "probe-issue8.mjs", mode: "argv", dir: HERE },
  { name: "probe-issue5", script: "probe-issue5.mjs", mode: "argv", dir: HERE },
  { name: "probe-native-hold", script: "probe-native-hold.mjs", mode: "argv", dir: HERE },
  { name: "probe-p3search", script: "probe-p3search.mjs", mode: "argv", dir: HERE },
  { name: "probe-p3anim", script: "probe-p3anim.mjs", mode: "argv", dir: HERE },
  { name: "probe-issue7fix", script: "probe-issue7fix.mjs", mode: "argv", dir: HERE },
];
// 2026-12-17 gateaudit 瘦身：19 个性能/计数套件、repro-*、probe-p3rest/removal/dump-command 已砍出 accept；
// grep-zero 并入 static-check，probe-ownrow 并入 probe-planA（官方行零标记/零 observer/开关 role=switch），
// probe-idle-frame/probe-pin-nav 并入 probe-follow（A/B 门）；被砍文件归档 .scratch/verify/removed-probes/，
// 冻结夹具归档 .scratch/verify/fixtures-archive/，dump 工具移至 .scratch/verify/（均不进 verify）。
// 各留存探针自带源码反补丁负向对照；改 scan/调度/缓存/帧循环时手工取回 removed-probes 做 perf 验证。
// 切官方档「完全放手」门：probe-release-official；批量收起错峰门：probe-fold-stagger；
// 提问卡登记/点击分离：probe-qcard-scan；思考/工具自动展开登记/点击分离：probe-autoopen-scan；
// 全接管吸附/回尾契约：probe-contract；Ctrl+F 与 animations=false：probe-p3search/probe-p3anim；
// issue #7 流式停跟：probe-issue7fix。

/**
 * expected-red 登记表：已裁决/已定性、不算回归的红。只做「标注」，绝不跳过执行，也不改退出码。
 * 匹配的是该子测试日志文本；未命中的红一律报 FAIL(UNEXPECTED)。
 * 依据文档随表维护；新增/移除条目同步 HANDOFF「开发门禁」。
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
  // 失败时脚本常在回显前就 throw，故只对 exit=0 做硬判；静态扫描由 --selftest A2 做「脏样本必红」兜底。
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
    const r = runSuite(s, garbage, "selftest-garbage", badDir, 60000);
    const pass = r.code !== 0 && r.code !== 2;
    if (!pass) bad += 1;
    console.log("  " + (pass ? "PASS" : "FAIL") + "  " + s.name.padEnd(16) + " exit=" + r.code + "  " + r.evidence.slice(0, 120));
  });

  console.log("selftest A2：static-check 对脏样本必须退 1（扫描器不能恒绿）");
  const dirty = join(badDir, "dirty-synthetic.js");
  writeFileSync(dirty, "const injectMenu = true; // data-dshsf-fold-item\n");
  const rd = runSuite(SUITES.find((s) => s.name === "static-check"), dirty, "selftest-dirty", badDir, 60000);
  const dOk = rd.code === 1;
  if (!dOk) bad += 1;
  console.log("  " + (dOk ? "PASS" : "FAIL") + "  static-check(dirty) exit=" + rd.code);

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
