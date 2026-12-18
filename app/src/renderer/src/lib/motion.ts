import { reactive, ref } from 'vue';

/**
 * 画布动效的共享瞬态状态（不进 store、不进撤销栈）。
 * entering：刚新建的页面卡 id → 入场延迟（ms），PageNode 据此给内层 .sc-node 挂入场动画，约 0.5 秒后清掉。
 * dropTarget：拖连线时光标正压着的目标页面卡 id。
 */
export const entering = reactive(new Map<string, number>());
export const dropTarget = ref<string | null>(null);
