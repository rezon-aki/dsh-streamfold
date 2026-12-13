/* dsh-streamfold 开发组 · 「一键存盘」命令（**不进 lib/client.js**：商城单文件 256KiB 上限，客户包只剩几百字节余量）
 *
 * 用法：整段粘进浏览器控制台回车；或存成 DevTools Snippet（Sources → Snippets）后 Ctrl+Enter 复跑。
 *   __dshsfDump()        立即存：设置（state()/get() 快照）+ 门禁侧 DOM 观测量
 *   __dshsfDump(8)       先按帧录 8 秒（**含空闲帧**，列里带 top/floor/gap）再存
 *   __dshsfDump("clip")  只进剪贴板（配合 .scratch/verify/collect-dump.mjs --clip）
 *   __dshsfDump.last()   重打印最近一次摘要
 *
 * 落盘：浏览器下载目录 streamfold-<时间>.json；再跑 `node test/gates/collect-dump.mjs` 收进 .scratch/dumps/。
 * 数据源（2026-10-29 C8 迁移起）：只依赖 window.__dshStreamfold 控制面（state()/get()）+ DOM + rAF 自采样。
 *   客户端已无 __sfDiag/trace/cost 探针；聚合报表由 dsh-streamfold-dev 插件自采（本命令不再读任何内部计数）。
 * 纯本地：不联网、不写服务端、不动插件内部状态。 */
(function () {
  var S = window.__dshStreamfold;
  if (!S || typeof S.get !== "function") { console.error("[streamfold] 没找到 __dshStreamfold（插件没加载？）"); return "no-plugin"; }
  var COLS = ["t","dt","top","floor","gap","folded","windows","pinVisible","jumpGate"];
  var last = null;
  function snap() { try { return S.get() || {}; } catch (e) { return {}; } }
  function dom() {
    var sc = document.querySelector("[data-conversation-scroll]");
    var floor = sc ? Math.max(0, sc.scrollHeight - sc.clientHeight) : 0;
    return {
      top: sc ? +Number(sc.scrollTop).toFixed(1) : 0, floor: floor, gap: Math.round(floor - (sc ? Number(sc.scrollTop) : 0)),
      folded: document.querySelectorAll("[data-dshsf-folded]").length,
      windows: document.querySelectorAll("[data-dshsf-window]").length,
      pinVisible: document.querySelectorAll("[data-dshsf-pin][data-dshsf-visible]").length,
      jumpGate: document.documentElement.hasAttribute("data-dshsf-jumpgate"),
    };
  }
  function sample(count) {
    return new Promise(function (done) {
      var rows = [], t0 = performance.now(), prev = t0;
      function step() {
        var now = performance.now(), m = dom();
        rows.push([Math.round(now - t0), +(now - prev).toFixed(1), m.top, m.floor, m.gap, m.folded, m.windows, m.pinVisible, m.jumpGate ? 1 : 0]);
        prev = now;
        if (rows.length >= count) { done({ cols: COLS, rows: rows }); return; }
        window.requestAnimationFrame(step);
      }
      window.requestAnimationFrame(step);
    });
  }
  function build(frames) {
    try {
      var state = typeof S.state === "function" ? S.state() : (S.get() || {});
      return { kind: "streamfold-dump", v: 2, at: new Date().toISOString(),
        href: String((window.location && window.location.href) || ""), ua: String(navigator.userAgent || ""),
        screen: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 },
        settings: state, snapshot: snap(), dom: dom(), frames: frames || null };
    } catch (e) { return { kind: "streamfold-dump", v: 2, at: new Date().toISOString(), error: String((e && e.message) || e) }; }
  }
  function line(d, frames) {
    var m = d.dom || {}, s = d.settings || {};
    return "[streamfold dump] " + d.at + " mode=" + s.mode +
      " top=" + m.top + "/" + m.floor + " gap=" + m.gap + " folded=" + m.folded + (frames ? " +" + frames.rows.length + "f采样" : "");
  }
  function save(d, frames, clip) {
    last = { d: d, frames: frames };
    try { console.log(line(d, frames)); } catch (e) { /* ignore */ }
    var json = JSON.stringify(d);
    try {
      if (clip && navigator.clipboard) { navigator.clipboard.writeText(json); return d; }
      var name = "streamfold-" + new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14) + (frames ? "-" + frames.rows.length + "f" : "") + ".json";
      var a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      a.download = name; document.body.appendChild(a); a.click(); a.remove();
      console.info("[streamfold] dump → " + name);
      return d;
    } catch (e) { console.warn("[streamfold] 下载失败（payload 已返回，可自行 copy）", e); }
    return d;
  }
  function dump(mode) {
    if (typeof mode === "number" && mode > 0) return sample(Math.max(30, Math.round(mode * 60))).then(function (f) { return save(build(f), f, false); });
    return save(build(null), null, mode === "clip");
  }
  dump.last = function () { if (!last) { console.log("[streamfold] 还没有 dump"); return null; } var s = line(last.d, last.frames); console.log(s); return s; };
  dump.build = build;
  dump.sample = sample;
  window.__dshsfDump = dump;
  console.log("[streamfold] __dshsfDump 就绪（无参=立即存；数字=先录 N 秒；\"clip\"=进剪贴板）");
  return "ok";
})();
