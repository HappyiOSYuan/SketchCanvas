import { ref } from 'vue';

/**
 * 页面卡高度随草稿图宽高比变化：卡宽固定，缩略图高度 = 内宽 × (h / w)，夹在 [基础高度, THUMB_MAX]。
 * 宽高比按草稿图相对路径缓存在内存里（不进需求包）；没拿到之前用固定高度 CARD_H，拿到后重算。
 */
export const CARD_W = 150;
export const CARD_H = 176;
/** 缩略图（含 1px 边框）的基础高度：卡高 − 页头 28 − 页脚 28 − 卡片边框 2 */
export const THUMB_BASE = CARD_H - 28 - 28 - 2;
export const THUMB_MAX = 360;
/** 缩略图内宽：卡宽 − 卡片边框 2 − 左右外边距 16 − 缩略图边框 2 */
export const THUMB_INNER_W = CARD_W - 2 - 16 - 2;
/** 「某页的另一种展示」卡多一行标签（16 高 + 下边距 4） */
export const VARIANT_ROW = 20;

const aspects = new Map<string, number>();
/** 缓存变了就 +1，画布 watch 它重排连线 / 分组框 */
export const draftAspectTick = ref(0);

export const getDraftAspect = (rel: string | null | undefined): number | undefined => (rel ? aspects.get(rel) : undefined);

/** 记下一张草稿图的宽高比；变了返回 true 并通知画布 */
export function setDraftAspect(rel: string, w: number, h: number): boolean {
  if (!(w > 0) || !(h > 0)) return false;
  const r = h / w;
  const old = aspects.get(rel);
  if (old !== undefined && Math.abs(old - r) < 1e-4) return false;
  aspects.set(rel, r);
  draftAspectTick.value++;
  return true;
}

/** 只给测试用 */
export function clearDraftAspects() { aspects.clear(); }

/** 卡片高度：aspect = 图高 / 图宽；未知（undefined）= 固定高度 */
export function cardHeight(aspect: number | undefined, variant = false): number {
  if (aspect === undefined || !(aspect > 0)) return CARD_H;
  const base = THUMB_BASE - (variant ? VARIANT_ROW : 0);
  const thumb = Math.min(THUMB_MAX, Math.max(base, Math.round(THUMB_INNER_W * aspect) + 2));
  return CARD_H + thumb - base;
}

/** 某个 screen 的预估卡高：有草稿图且缓存了宽高比用缓存，否则固定高度 */
export function screenHeight(s: { draft?: unknown; variant_of?: unknown }, hasImage = true): number {
  const rel = typeof s.draft === 'string' && s.draft && s.draft !== 'none' ? s.draft : null;
  if (!rel || !hasImage) return CARD_H;
  return cardHeight(getDraftAspect(rel), typeof s.variant_of === 'string');
}

const draftUrl = (rel: string) => `sa-draft://pkg/${rel.split('/').map(encodeURIComponent).join('/')}`;
const probing = new Map<string, Promise<void>>();
/** 预读还没缓存宽高比的草稿图（首次打开 / 新图），读完写缓存；返回的 Promise 等这批都读完（读不出的也算完） */
export function probeDrafts(rels: string[], bust: number): Promise<void> {
  const all: Promise<void>[] = [];
  for (const rel of rels) {
    if (aspects.has(rel)) continue;
    let p = probing.get(rel);
    if (!p) {
      p = new Promise<void>((done) => {
        const img = new Image();
        img.onload = () => { probing.delete(rel); setDraftAspect(rel, img.naturalWidth, img.naturalHeight); done(); };
        img.onerror = () => { probing.delete(rel); done(); };
        img.src = `${draftUrl(rel)}?v=${bust}`;
      });
      probing.set(rel, p);
    }
    all.push(p);
  }
  return Promise.all(all).then(() => undefined);
}
