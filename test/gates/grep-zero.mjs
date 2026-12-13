/**
 * grep-zero.mjs — T7 ④：被删伪装机制关键字全量 grep 计数必须为 0（含 CSS 字符串）。
 * 用法：node test/gates/grep-zero.mjs <candidate.js> [more files...]
 * 只报告，不改文件。退出码：0 = 全部 0；1 = 有残留；2 = 用法错。
 */
import { readFileSync } from "node:fs";

const FILES = process.argv.slice(2);
if (FILES.length === 0) { console.error("用法：node grep-zero.mjs <candidate.js> [...]"); process.exit(2); }

const IDENTIFIERS = [
  "isTranscriptMenu", "findTranscriptMenu", "buildFoldItem", "injectFoldItem", "closeOfficialMenu",
  "markOfficialChecks", "syncFoldItemState", "installMenuClickProxy", "FOLD_ITEM_ATTR", "menuObserver",
  "injectFails", "fallbackRowOn", "maybeFallbackRow", "labelOverride", "syncTriggerLabel", "watchTriggerLabel",
  "unwatchTriggerLabel", "labelWatch", "injectMenu",
];
const LITERALS = [
  "data-dshsf-official-check", "data-dshsf-fold-check", "data-dshsf-fold-active",
  "data-dshsf-menu-proxy", "data-dshsf-fold-item",
  "[role=\"menu\"][data-dshsf-fold-active] [data-dshsf-official-check]",
  "[role=\"menu\"]:not([data-dshsf-fold-active]) [data-dshsf-fold-check]",
];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let residual = 0;
for (const file of FILES) {
  const src = readFileSync(file, "utf8");
  const rows = src.split("\n");
  console.log("file: " + file + "  lines=" + rows.length);
  const report = (kind, token, hits) => {
    const mark = hits.length === 0 ? "0" : String(hits.length);
    console.log("  " + (hits.length ? "FAIL" : "ok  ") + "  [" + kind + "] " + token + " = " + mark);
    if (hits.length) {
      residual += hits.length;
      for (const h of hits.slice(0, 5)) console.log("        L" + h + ": " + rows[h - 1].trim().slice(0, 140));
    }
  };
  for (const id of IDENTIFIERS) {
    const re = new RegExp("\\b" + esc(id) + "\\b", "g");
    const hits = [];
    rows.forEach((line, i) => { if (re.test(line)) hits.push(i + 1); });
    report("ident", id, hits);
  }
  for (const lit of LITERALS) {
    const hits = [];
    rows.forEach((line, i) => { if (line.includes(lit)) hits.push(i + 1); });
    report("literal", lit, hits);
  }
}
console.log("grep-zero: residual=" + residual + " -> " + (residual === 0 ? "PASS" : "FAIL"));
process.exit(residual === 0 ? 0 : 1);
