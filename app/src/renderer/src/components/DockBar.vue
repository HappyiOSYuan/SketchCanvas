<script setup lang="ts">
import { t } from '../lib/i18n';
import Icon from './Icon.vue';

defineProps<{ tool: 'select' | 'pan' | 'link'; zoom: number; canUndo: boolean; canRedo: boolean; shift: number; hasOverview?: boolean }>();
const emit = defineEmits<{ 'update:tool': ['select' | 'pan' | 'link']; zoomIn: []; zoomOut: []; fit: []; undo: []; redo: []; overview: []; addPage: [] }>();
</script>

<template>
  <div class="dock" :class="{ shifted: shift > 0 }" :style="shift > 0 ? { left: `calc((100vw - ${shift}px) / 2)` } : undefined" role="toolbar" :aria-label="t('画布工具')">
    <button class="tool" :class="{ on: tool === 'select' }" :title="t('选择（V）')" @click="emit('update:tool', 'select')"><Icon name="mouse-pointer-2" /></button>
    <button class="tool" :class="{ on: tool === 'pan' }" :title="t('平移（H）')" @click="emit('update:tool', 'pan')"><Icon name="hand" /></button>
    <button class="tool" :class="{ on: tool === 'link' }" :title="t('连线工具（L）：从一张页面卡拖到另一张')" @click="emit('update:tool', 'link')"><Icon name="link-2" /><span class="lbl">{{ t('连线') }}</span></button>
    <button class="tool" :title="t('新建空白页面（也可双击画布空白处）')" data-test="add-page" @click="emit('addPage')"><Icon name="plus" /><span class="lbl">{{ t('页面') }}</span></button>
    <span class="sep" />
    <button class="tool" :disabled="!canUndo" :title="t('撤销（⌘Z）')" @click="emit('undo')"><Icon name="undo-2" /></button>
    <button class="tool" :disabled="!canRedo" :title="t('重做（⇧⌘Z）')" @click="emit('redo')"><Icon name="redo-2" /></button>
    <span class="sep" />
    <button class="tool" :title="t('缩小（⌘-）')" @click="emit('zoomOut')"><Icon name="minus" /></button>
    <span class="tool pct">{{ Math.round(zoom * 100) }}%</span>
    <button class="tool" :title="t('放大（⌘+）')" @click="emit('zoomIn')"><Icon name="plus" /></button>
    <span class="sep" />
    <button class="tool" :title="t('适应全部（⌘0）')" @click="emit('fit')"><Icon name="maximize" /><span class="lbl">{{ t('适应全部') }}</span></button>
    <button v-if="hasOverview" class="tool" :title="t('总览图：拆图时存下的原始拼图')" @click="emit('overview')"><Icon name="layout-grid" /><span class="lbl">{{ t('总览图') }}</span></button>
  </div>
</template>
