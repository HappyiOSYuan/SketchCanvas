<script setup lang="ts">
import { splitPath } from '../../../shared/paths';
import { computed, onMounted, reactive, ref } from 'vue';
import TreeRow from './TreeRow.vue';
import { t } from '../lib/i18n';
import type { TreeItem } from './TreeRow.vue';

const props = defineProps<{ repo: string; initial: string; fallbackDir: string }>();
const emit = defineEmits<{ pick: [rel: string]; close: [] }>();

const root = reactive<TreeItem>({ name: splitPath(props.repo).pop() || 'repo', rel: '', children: null, open: false });
const selected = ref(props.initial || '');
const isFile = computed(() => /\.(swift|h|m)$/.test(selected.value));
const load = (rel: string) => window.sa.listTrunkPickDirs(props.repo, rel);
const loadFiles = (rel: string) => window.sa.listTrunkFiles(props.repo, rel);
const sub = (rel: string, n: string) => (rel ? `${rel}/${n}` : n);

async function fill(it: TreeItem) {
  const dirs = (await load(it.rel)).map((n) => ({ name: n, rel: sub(it.rel, n), children: null, open: false }) as TreeItem);
  const files = (await loadFiles(it.rel)).map((n) => ({ name: n, rel: sub(it.rel, n), children: [], open: false, isFile: true }) as TreeItem);
  it.children = [...dirs, ...files];
  it.open = true;
}

onMounted(async () => {
  await fill(root);
  // 初始展开：已选文件所在目录，否则默认代码目录（存在的话）
  const target = /\.(swift|h|m)$/.test(props.initial) ? props.initial.split('/').slice(0, -1).join('/') : props.fallbackDir;
  let cur = root;
  for (const seg of target.split('/').filter(Boolean)) {
    const next = cur.children?.find((c) => !c.isFile && c.name === seg);
    if (!next) break;
    await fill(next);
    cur = next;
  }
});
</script>

<template>
  <div class="modal-mask" @click.self="emit('close')" @keydown.esc="emit('close')">
    <div class="modal" role="dialog" :aria-label="t('选择工程里已有的页面文件')">
      <header>{{ t('选择工程里已有的页面文件') }}<small>{{ t('只读：从工程根目录开始，列目录和 .swift / .h / .m 文件（已隐藏 Pods、Tools、*.xcodeproj 等非代码项），选中后读出里面的类名。') }}</small></header>
      <div class="tree">
        <TreeRow :item="root" :depth="0" :selected="selected" :load="load" :load-files="loadFiles" @select="selected = $event" />
      </div>
      <footer>
        <span class="sel-path" :title="selected">{{ selected || t('还没选文件') }}</span>
        <button class="btn" @click="emit('close')">{{ t('取消') }}</button>
        <button class="btn primary" :disabled="!isFile" @click="emit('pick', selected)">{{ t('选择') }}</button>
      </footer>
    </div>
  </div>
</template>
