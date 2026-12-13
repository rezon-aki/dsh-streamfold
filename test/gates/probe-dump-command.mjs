/**
 * probe-dump-command.mjs — 「一键存盘命令」（开发工具 .scratch/verify/dump-command.js）门。
 *
 * 为什么在 .scratch 而不是 lib/：商城**单文件 256KiB 硬上限**（test/contract.mjs:97），客户包已贴顶；
 *   所以这条命令只活在开发工具里 —— 本门同时守住「它没被塞回客户包」。
 *
 * 判据：① 命令能粘进控制台跑通（window.__dshsfDump 就绪、返回 ok）；
 *       ② payload 完整（kind/v/at/settings/snapshot/dom），数据源是公开控制面 __dshStreamfold（state()/get()），
 *          不含任何已删除的 __sfDiag 探针字段；
 *       ③ sample(n) 采 n 帧、列头含 top/floor/gap、宽度一致；
 *       ④ 没有下载能力的环境（夹具无 Blob/URL）不抛异常、直接返回 payload；
 *       ⑤ 客户包 lib/client.js 里**不含** dump 命令（别把 5KB 塞回贴顶的包）。
 *
 * 装置口径（2026-10-29 C8 迁移）：产品诊断面（__sfDiag/diagFn）已按用户指令全部删除，检测工具改自观测——
 *   本命令只用 window.__dshStreamfold 控制面 + DOM + rAF 自采样。负向对照：把控制面抹掉 ⇒ ② 必须红。
 *
 * 用法：node test/gates/probe-dump-command.mjs <client.js>（缺参退 2）
 */
import { load, HOOK, makeScene } from "./harness/sfh.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const SRC = process.argv[2];
if (!SRC) { console.error("用法：node test/gates/probe-dump-command.mjs <client.js>（缺参不静默回退）"); process.exit(2); }
const HERE = dirname(fileURLToPath(import.meta.url));
const CMD = join(HERE, "dump-command.js");
const CMD_SRC = readFileSync(CMD, "utf8");
const REACT_STUB = { createElement: () => null, useState: (v) => [typeof v === "function" ? v() : v, () => {}], useEffect() {}, useLayoutEffect() {}, useRef: (v) => ({ current: v }), useMemo: (fn) => fn(), useCallback: (fn) => fn, memo: (c) => c, Fragment: Symbol("F"), createContext: () => ({}) };
/** 真的 apply 一次：挂出 window.__dshStreamfold（第二实例，与 env.win.__sf 同代）。 */
function applyClient(env) {
  const exportsObj = env.win.__captured((name) => (name === "react" ? REACT_STUB : {}));
  const nativeScope = { getSnapshot: () => ({ status: "loading", value: undefined, writable: false }), subscribe: () => () => {}, set: async () => false };
  const context = {
    effect: (fn) => { const d = fn(); return typeof d === "function" ? d : () => {}; },
    inject: (deps, cb) => cb({ locale: { bind: () => (key) => key }, configForms: { get: () => nativeScope } }),
    slots: { inject: () => {}, register: () => {} },
    on: () => {}, get: () => undefined, provide: () => {},
  };
  exportsObj.apply(context);
  return env.win.__sf;
}

/** 把命令按“控制台粘贴”的方式跑进客户端的同一个沙箱（真实控制面）。 */
function mount(src, cmd, opts) {
  const env = load(src, HOOK);
  makeScene(env);
  const T = applyClient(env);
  T.mainFollowTick(16.667);                       // 跑一帧：snapshot 里的 writer/goal 才有值
  if (opts && opts.dropApi) delete env.win.__dshStreamfold;   // 负向对照：控制面缺席
  const ret = vm.runInContext(cmd, env.sandbox, { filename: CMD });
  return { env, T, ret, dump: env.win.__dshsfDump };
}

const sha8 = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 8);
const clientSrc = readFileSync(SRC, "utf8");
console.log("probe-dump-command target=" + SRC + " sha8=" + sha8 + " cmd=" + CMD.replace(process.cwd() + "/", ""));
let fails = 0;
function check(name, fn) { try { fn(); console.log("  PASS  " + name); } catch (e) { fails += 1; console.log("  FAIL  " + name + " — " + String((e && e.message) || e)); } }
function ok(c, m) { if (!c) throw new Error(m || "断言失败"); }
function eq(a, b, m) { if (a !== b) throw new Error((m || "") + "（实得 " + JSON.stringify(a) + "，期望 " + JSON.stringify(b) + "）"); }

const m = mount(SRC, CMD_SRC);
console.log("    ① ret=" + JSON.stringify(m.ret) + " typeof=" + typeof m.dump);
check("① 命令能当控制台粘贴跑通（__dshsfDump 就绪且返回 ok）", () => {
  eq(m.ret, "ok", "命令没跑通");
  eq(typeof m.dump, "function", "__dshsfDump 应是函数");
  eq(typeof m.dump.build, "function", "dump.build 应可调（分析脚本用）");
  eq(typeof m.dump.sample, "function", "dump.sample 应可调（按帧采样）");
});

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const d = m.dump.build(null);
const snap = d.snapshot || {}, dom = d.dom || {};
const st = { kind: d.kind, v: d.v, at: typeof d.at === "string" && d.at.length > 0, error: d.error === undefined ? null : d.error,
  settings: !!d.settings, snapshot: !!d.snapshot, dom: !!d.dom,
  snapHas: has(snap, "mode") && has(snap, "followMaxSpeed") && has(snap, "returnToTail"),
  domHas: has(dom, "top") && has(dom, "floor") && has(dom, "gap") && has(dom, "folded"),
  noDiag: !has(d, "diag") && JSON.stringify(d).indexOf("__sfDiag") < 0 };
console.log("    ② " + JSON.stringify(st));
check("② payload 完整（settings + 公开控制面 snapshot + DOM 观测量，无 __sfDiag 残留）", () => {
  eq(st.error, null, "build 不应走错误分支");
  eq(st.kind, "streamfold-dump", "kind 不对");
  eq(st.v, 2, "v 不对");
  eq(st.at, true, "缺 at");
  eq(st.settings, true, "缺 settings");
  eq(st.snapshot, true, "缺 snapshot（__dshStreamfold.get() 数据源）");
  eq(st.dom, true, "缺 dom（自观测 DOM 数据源）");
  eq(st.snapHas, true, "snapshot 缺 settings 状态字段（mode/followMaxSpeed/returnToTail）");
  eq(st.domHas, true, "dom 缺 top/floor/gap/folded");
  eq(st.noDiag, true, "payload 仍依赖已删除的 __sfDiag 诊断面");
});

const p = m.dump.sample(5);
m.env.pump(6);
const fr = await p;
const sampling = { n: fr.rows.length, cols: fr.cols.length, has: fr.cols.includes("top") && fr.cols.includes("floor") && fr.cols.includes("gap"), widths: [...new Set(fr.rows.map((r) => r.length))] };
console.log("    ③ " + JSON.stringify(sampling));
check("③ 按帧采样：n 行、含 top/floor/gap 列、宽度一致", () => {
  eq(sampling.n, 5, "应采到 5 帧");
  eq(sampling.has, true, "列头缺 top/floor/gap");
  eq(sampling.widths.length, 1, "每行宽度必须一致");
  eq(sampling.widths[0], sampling.cols, "行宽应等于列头宽");
});

let deg = null;
check("④ 没有下载能力时不抛异常、返回 payload（降级）", () => {
  const orig = console.log; console.log = () => {};
  try { deg = m.dump(); } finally { console.log = orig; }
  console.log("    ④ " + JSON.stringify({ kind: deg && deg.kind, hasSnapshot: !!(deg && deg.snapshot) }));
  eq(!!(deg && deg.kind === "streamfold-dump"), true, "应返回 payload 本身");
});

check("⑤ 客户包不含这条命令（商城 256KiB 上限，别塞回去）", () => {
  eq(clientSrc.includes("__dshsfDump"), false, "lib/client.js 里出现了 __dshsfDump（会把客户包顶出上限）");
});

check("负向对照：公开控制面缺席（__dshStreamfold 抹掉）⇒ ② 必须红", () => {
  const mm = mount(SRC, CMD_SRC, { dropApi: true });
  console.log("    NEG ret=" + JSON.stringify(mm.ret) + " dump=" + typeof mm.dump);
  ok(mm.ret === "no-plugin" && mm.dump === undefined, "负向对照没有复现「控制面缺席」⇒ 判据失效");
});

console.log("probe-dump-command: " + (fails === 0 ? "DONE (all pass)" : fails + " FAILED"));
process.exit(fails === 0 ? 0 : 1);
