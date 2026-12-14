/** 测试侧火花探针：在测试加载的源码副本里补回 stats 与锤数计数器（产品本体不带任何测试契约）。 */
export const SPARK_RETURN_ANCHOR = "return { focus, forge, setOptions, tick, reset };";
const CLAMP_ANCHOR = "const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));";
const STRIKE_ANCHOR = "f.flash = 1;\n    return count > 0;";
export function instrumentSparkSource(src) {
  if (!src.includes(SPARK_RETURN_ANCHOR)) throw new Error("spark 探针锚点缺失（return）");
  if (!src.includes(CLAMP_ANCHOR)) throw new Error("spark 探针锚点缺失（clamp）");
  if (!src.includes(STRIKE_ANCHOR)) throw new Error("spark 探针锚点缺失（strike）");
  return src
    .replace(CLAMP_ANCHOR, CLAMP_ANCHOR + "\n  let __tStrikes = 0;")
    .replace(STRIKE_ANCHOR, "f.flash = 1;\n    __tStrikes += 1;\n    return count > 0;")
    .replace(SPARK_RETURN_ANCHOR, "return { focus, forge, setOptions, tick, reset, stats: () => { let parts = 0; let one = null; for (const f of fields.values()) { parts += f.parts.length; if (!one) one = f; } return { parts, strikes: __tStrikes, heating: one ? !!one.parts.length || one.forgeWarm > 0.01 : false, fields: fields.size, caretLen: one ? one.caretTextLen : -1 }; } };");
}
