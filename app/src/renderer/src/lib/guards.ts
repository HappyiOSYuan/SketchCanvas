/** 需求包是手写得出来的 YAML，读它之前先认一下形状 */
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
