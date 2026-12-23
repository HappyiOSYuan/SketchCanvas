/** 各模块共用的小工具（渲染端也会引到，不能依赖 node:*）。 */
export type Obj = Record<string, any>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
/** 非空字符串 */
export const str = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/**
 * spec 可能是任意 YAML：复制一份，去掉会让字符串拼接抛错的 toString / valueOf 键，
 * 锚点造成的自引用换成 null（否则 JSON.stringify 抛错）。其余内容原样。
 */
export function jsonSafe(v: unknown, seen = new Set<object>()): any {
  if (typeof v !== 'object' || v === null) return v;
  const proto = Object.getPrototypeOf(v);
  if (!Array.isArray(v) && proto !== Object.prototype && proto !== null) return v;
  if (seen.has(v)) return null;
  seen.add(v);
  const out = Array.isArray(v)
    ? v.map((x) => jsonSafe(x, seen))
    : Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'toString' && k !== 'valueOf').map(([k, x]) => [k, jsonSafe(x, seen)]));
  seen.delete(v);
  return out;
}
