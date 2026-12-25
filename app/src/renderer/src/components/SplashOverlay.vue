<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { SPLASH, splashLifetime } from '../lib/splash';
import type { SplashMode } from '../lib/splash';

const props = defineProps<{ mode: SplashMode }>();
const emit = defineEmits<{ done: [] }>();

const frozen = props.mode.frozenAt !== null;
const S = SPLASH;
const style = computed(() => ({
  '--at': `${props.mode.frozenAt ?? 0}ms`,
  '--dots-dur': `${S.dots.dur}ms`,
  '--dots-start': `${S.dots.start}ms`,
  '--dd-start': `${S.doneDraw.start}ms`,
  '--dd-dur': `${S.doneDraw.dur}ms`,
  '--dd-step': `${S.doneDraw.step}ms`,
  '--df-start': `${S.doneFill.start}ms`,
  '--df-dur': `${S.doneFill.dur}ms`,
  '--l-start': `${S.link.start}ms`,
  '--l-dur': `${S.link.dur}ms`,
  '--l-dot-dur': `${S.link.dotDur}ms`,
  '--l-end-dot': `${S.link.start + S.link.dur - S.link.dotDur}ms`,
  '--dr-start': `${S.draft.start}ms`,
  '--dr-dur': `${S.draft.dur}ms`,
  '--dr-step': `${S.draft.step}ms`,
  '--w-start': `${S.word.start}ms`,
  '--w-dur': `${S.word.dur}ms`,
  '--o-start': `${S.out.start}ms`,
  '--o-dur': `${S.out.dur}ms`,
  '--hold': `${S.reducedHold}ms`,
  '--hold-out': `${S.reducedOut}ms`,
}));

// 成品页（右上）与线稿页的行：[x, y, 宽]
const doneRows: [number, number, number][] = [[626.6, 281.2, 136.8], [626.6, 317.6, 95], [626.6, 354, 136.8], [626.6, 390.4, 95]];
const draftRows: [number, number, number][] = [[260.6, 641.2, 136.8], [260.6, 677.6, 95], [260.6, 714, 136.8]];

let timer: ReturnType<typeof setTimeout> | undefined;
function finish() {
  clearTimeout(timer);
  window.removeEventListener('keydown', finish, true);
  emit('done');
}

onMounted(() => {
  if (frozen) return;
  // 重新载入时不再播：把 splash 参数从地址里去掉
  try {
    const u = new URL(location.href);
    if (u.searchParams.has('splash')) { u.searchParams.delete('splash'); history.replaceState(null, '', u.toString()); }
  } catch { /* 地址改不了就算了，最多重新载入时再播一次 */ }
  timer = setTimeout(finish, splashLifetime(props.mode.reduced));
  window.addEventListener('keydown', finish, true);
});
onBeforeUnmount(() => { clearTimeout(timer); window.removeEventListener('keydown', finish, true); });
</script>

<template>
  <div class="splash" :class="{ reduced: mode.reduced }" :style="style" @pointerdown="finish">
    <div class="dots" />
    <div class="stack">
      <svg class="icon" viewBox="226 192 570 660" aria-hidden="true">
        <defs>
          <linearGradient id="sp-y" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#FFE27A" />
            <stop offset="1" stop-color="#FFB020" />
          </linearGradient>
          <linearGradient id="sp-nav" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stop-color="#1A7CF5" />
            <stop offset="1" stop-color="#0A5FD0" />
          </linearGradient>
        </defs>

        <!-- cardDone：成品页，线稿变成品 -->
        <g class="done">
          <rect class="d-fill shadow" x="600" y="212" width="190" height="280" rx="38" fill="#00245C" fill-opacity="0.25" />
          <rect class="d-fill" x="600" y="200" width="190" height="280" rx="38" fill="#FFFFFF" />
          <path class="d-fill" d="M 638 200 h 114 a 38 38 0 0 1 38 38 v 18 h -190 v -18 a 38 38 0 0 1 38 -38 z" fill="url(#sp-nav)" />
          <rect class="d-fill" x="660.8" y="222.4" width="68.4" height="12.32" rx="6.16" fill="#FFFFFF" fill-opacity="0.9" />
          <rect v-for="(r, i) in doneRows" :key="`df${i}`" class="d-fill" :x="r[0]" :y="r[1]" :width="r[2]" height="19.6" rx="9.8" fill="#D7DEE8" />
          <rect class="ln d-ln" style="--i: 0" x="600" y="200" width="190" height="280" rx="38" pathLength="1" />
          <path class="ln d-ln" style="--i: 1" d="M 638 200 h 114 a 38 38 0 0 1 38 38 v 18 h -190 v -18 a 38 38 0 0 1 38 -38 z" pathLength="1" />
          <rect class="ln d-ln" style="--i: 2" x="660.8" y="222.4" width="68.4" height="12.32" rx="6.16" pathLength="1" />
          <rect v-for="(r, i) in doneRows" :key="`dl${i}`" class="ln d-ln" :style="{ '--i': i + 3 }" :x="r[0]" :y="r[1]" :width="r[2]" height="19.6" rx="9.8" pathLength="1" />
        </g>

        <!-- cardDraft：线稿页，保持线稿 -->
        <g class="draft">
          <rect class="r-fill" x="234" y="560" width="190" height="280" rx="38" fill="#FFFFFF" fill-opacity="0.08" />
          <rect class="r-ln" style="--i: 0" x="234" y="560" width="190" height="280" rx="38" pathLength="1" stroke-width="10" />
          <line class="r-ln" style="--i: 1" x1="234" y1="616" x2="424" y2="616" pathLength="1" stroke-opacity="0.9" />
          <rect class="r-ln" style="--i: 2" x="294.8" y="581.28" width="68.4" height="14.56" rx="7.28" pathLength="1" />
          <rect v-for="(r, i) in draftRows" :key="`rr${i}`" class="r-ln" :style="{ '--i': i + 3 }" :x="r[0]" :y="r[1]" :width="r[2]" height="19.6" rx="9.8" pathLength="1" />
          <rect class="r-ln" style="--i: 6" x="260.6" y="778.4" width="136.8" height="30.8" rx="15.4" pathLength="1" />
        </g>

        <!-- link：黄色 S 形连线 + 两端连接点 -->
        <g class="link">
          <path class="l-line" d="M 424 700 C 644 700, 664 584, 512 512 C 360 440, 380 330, 600 330" fill="none" stroke="url(#sp-y)" stroke-width="58" stroke-linecap="round" pathLength="1" />
          <circle class="dot dot-a" cx="600" cy="330" r="26" fill="#FFB020" stroke="#FFFFFF" stroke-width="12" />
          <circle class="dot dot-b" cx="424" cy="700" r="26" fill="#FFB020" stroke="#FFFFFF" stroke-width="12" />
        </g>
      </svg>
      <div class="word">Sketch Canvas</div>
    </div>
  </div>
</template>

<style scoped>
.splash {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(160deg, #0a57c2 0%, #2a8bff 100%);
  cursor: default;
  animation: sp-out var(--o-dur) ease-in both;
  animation-delay: calc(var(--o-start) - var(--at));
  animation-play-state: v-bind("frozen ? 'paused' : 'running'");
}
.stack { position: relative; display: flex; flex-direction: column; align-items: center; gap: 32px; }
.icon { display: block; overflow: visible; height: 46vh; width: calc(46vh * 570 / 660); }
.dots {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(circle, rgba(255, 255, 255, 0.12) 1.5px, transparent 1.6px);
  background-size: 28px 28px;
  opacity: 0;
  animation: sp-fade-in var(--dots-dur) ease-out both;
  animation-delay: calc(var(--dots-start) - var(--at));
  animation-play-state: v-bind("frozen ? 'paused' : 'running'");
}
.word {
  font: 600 22px/1 -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif;
  letter-spacing: 0.04em;
  color: #fff;
  opacity: 0;
  animation: sp-word var(--w-dur) ease-out both;
  animation-delay: calc(var(--w-start) - var(--at));
  animation-play-state: v-bind("frozen ? 'paused' : 'running'");
}

/* 白色细线：从起点描到终点（dashoffset），描完之后按各自规则淡出或保留 */
.ln, .r-ln {
  fill: none;
  stroke: #fff;
  stroke-width: 8;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 1;
  animation-play-state: v-bind("frozen ? 'paused' : 'running'");
}
.r-ln { stroke-width: 9; animation: sp-draw var(--dr-dur) ease-out both; animation-delay: calc(var(--dr-start) + var(--i) * var(--dr-step) - var(--at)); animation-play-state: v-bind("frozen ? 'paused' : 'running'"); }

/* 成品页：线稿逐条描出 → 填色，线稿同时淡出 */
.d-ln {
  stroke-linecap: butt;
  stroke-dasharray: 1 2;
  animation: sp-draw var(--dd-dur) ease-out both, sp-fade-out var(--df-dur) ease-in both;
  animation-delay: calc(var(--dd-start) + var(--i) * var(--dd-step) - var(--at)), calc(var(--df-start) - var(--at));
  animation-play-state: v-bind("frozen ? 'paused' : 'running'");
}
.d-fill {
  opacity: 0;
  animation: sp-fade-in var(--df-dur) ease-out both;
  animation-delay: calc(var(--df-start) - var(--at));
  animation-play-state: v-bind("frozen ? 'paused' : 'running'");
}
.d-fill.shadow { animation-delay: calc(var(--df-start) + 50ms - var(--at)); }

/* 连线 */
.l-line {
  stroke-dasharray: 1;
  animation: sp-draw var(--l-dur) ease-in-out both;
  animation-delay: calc(var(--l-start) - var(--at));
  animation-play-state: v-bind("frozen ? 'paused' : 'running'");
}
.dot {
  opacity: 0;
  transform-box: fill-box;
  transform-origin: center;
  animation: sp-pop var(--l-dot-dur) ease-out both;
  animation-play-state: v-bind("frozen ? 'paused' : 'running'");
}
.dot-b { animation-delay: calc(var(--l-start) - var(--at)); }
.dot-a { animation-delay: calc(var(--l-end-dot) - var(--at)); }

/* 线稿页：外框内的淡淡底色随外框出现 */
.r-fill {
  opacity: 0;
  animation: sp-fade-in var(--dr-dur) ease-out both;
  animation-delay: calc(var(--dr-start) - var(--at));
  animation-play-state: v-bind("frozen ? 'paused' : 'running'");
}

@keyframes sp-draw { 0% { stroke-dashoffset: 1; opacity: 0; } 1% { opacity: 1; } 100% { stroke-dashoffset: 0; opacity: 1; } }
@keyframes sp-fade-out { from { opacity: 1; } to { opacity: 0; } }
@keyframes sp-fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes sp-pop { from { opacity: 0; transform: scale(0.2); } 70% { opacity: 1; transform: scale(1.15); } to { opacity: 1; transform: scale(1); } }
@keyframes sp-word { from { opacity: 0; transform: translateY(6px); } to { opacity: 0.92; transform: none; } }
@keyframes sp-out { from { opacity: 1; } to { opacity: 0; } }

/* 减弱动效：直接是成品图标，停一会儿再淡出 */
.splash.reduced { animation: sp-out var(--hold-out) ease-in both; animation-delay: var(--hold); }
.splash.reduced .ln { display: none; }
.splash.reduced .dots, .splash.reduced .d-fill, .splash.reduced .r-fill, .splash.reduced .dot { opacity: 1; animation: none; }
.splash.reduced .r-ln, .splash.reduced .l-line { animation: none; }
.splash.reduced .word { opacity: 0.92; animation: none; }
</style>
