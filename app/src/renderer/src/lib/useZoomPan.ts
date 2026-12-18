import { onBeforeUnmount, onMounted, reactive, ref, type Ref } from 'vue';
import { useReducedMotion } from './useReducedMotion';

/**
 * 全屏看图的滚轮缩放 + 拖拽平移（ImageViewer、PdfImportDialog 共用）。
 * open：查看层是否打开（只用于窗口 resize 时重新适应）；close：点空白处时调用。
 */
export function useZoomPan(open: Ref<boolean>, close: () => void) {
  const nat = reactive({ w: 0, h: 0 });
  const zk = ref(1); // 当前缩放（相对原图像素）
  const zx = ref(0); // 图中心相对窗口中心的平移
  const zy = ref(0);
  const zDrag = ref(false);
  /** 离散缩放（双击 1:1 / 适应按钮）期间挂 .z-anim，图片 transform 走 300ms 缓动；滚轮、拖动立刻摘掉，保持跟手 */
  const zAnim = ref(false);
  const reduced = useReducedMotion();
  let animTimer: ReturnType<typeof setTimeout> | undefined;
  const endAnim = () => { clearTimeout(animTimer); zAnim.value = false; };
  const startAnim = () => {
    if (reduced.value) return;
    zAnim.value = true;
    clearTimeout(animTimer);
    animTimer = setTimeout(() => { zAnim.value = false; }, 310);
  };
  let zMoved = false;
  let zPtr: { id: number; x: number; y: number } | null = null;

  const fitK = () => (nat.w ? Math.min((window.innerWidth - 120) / nat.w, (window.innerHeight - 120) / nat.h) : 1);
  const maxK = () => Math.max(4, fitK() * 8);
  function zFitNow() { zk.value = fitK(); zx.value = 0; zy.value = 0; }
  function zFit() { startAnim(); zFitNow(); }
  /** 以窗口坐标 (px,py) 为中心缩放到 k */
  function zoomAt(k: number, px: number, py: number) {
    const k2 = Math.min(maxK(), Math.max(fitK(), k));
    const cx = px - window.innerWidth / 2;
    const cy = py - window.innerHeight / 2;
    const r = k2 / zk.value;
    zx.value = cx - (cx - zx.value) * r;
    zy.value = cy - (cy - zy.value) * r;
    zk.value = k2;
    if (k2 <= fitK() * 1.001) { zx.value = 0; zy.value = 0; }
  }
  function zOne(px = window.innerWidth / 2, py = window.innerHeight / 2) { startAnim(); zoomAt(1, px, py); }
  /** 换图 / 重新打开：等新图加载完再 fit */
  function reset() { nat.w = 0; }
  function onLoad(e: Event) {
    const im = e.target as HTMLImageElement;
    nat.w = im.naturalWidth; nat.h = im.naturalHeight;
    zFitNow();
  }
  function onWheel(e: WheelEvent) {
    if (!nat.w) return;
    endAnim();
    // 滚轮 = 以鼠标处为中心缩放（平移靠拖拽）；触控板 pinch 带 ctrlKey、增量小，系数放大
    const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    zoomAt(zk.value * Math.exp(-d * (e.ctrlKey ? 0.01 : 0.002)), e.clientX, e.clientY);
  }
  function onDown(e: PointerEvent) {
    zPtr = { id: e.pointerId, x: e.clientX, y: e.clientY };
    zMoved = false;
    endAnim();
  }
  function onMove(e: PointerEvent) {
    if (!zPtr || zPtr.id !== e.pointerId) return;
    const dx = e.clientX - zPtr.x;
    const dy = e.clientY - zPtr.y;
    if (!zMoved && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (!zMoved) {
      // 真拖起来才捕获指针：捕获后 click 会落到捕获层上，点图片就会被当成点背景关掉
      zMoved = true;
      zDrag.value = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    zx.value += dx; zy.value += dy;
    zPtr = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
  function onUp(e: PointerEvent) {
    if (zPtr?.id === e.pointerId) zPtr = null;
    zDrag.value = false;
  }
  function onBgClick(e: MouseEvent) {
    if (zMoved) { zMoved = false; return; }
    if (e.target instanceof HTMLImageElement) return;
    close();
  }
  function onDbl(e: MouseEvent) {
    if (zk.value > fitK() * 1.01) zFit(); else zOne(e.clientX, e.clientY);
  }
  const onResize = () => { if (open.value && zk.value <= fitK() * 1.001) zFitNow(); };
  onMounted(() => window.addEventListener('resize', onResize));
  onBeforeUnmount(() => { window.removeEventListener('resize', onResize); clearTimeout(animTimer); });

  return { nat, zk, zx, zy, zDrag, zAnim, zFit, zOne, reset, onLoad, onWheel, onDown, onMove, onUp, onBgClick, onDbl };
}
