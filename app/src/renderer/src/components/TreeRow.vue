<script setup lang="ts">
import { ref } from 'vue';
import Icon from './Icon.vue';

export interface TreeItem { name: string; rel: string; children: TreeItem[] | null; open: boolean; isNew?: boolean }

const props = defineProps<{ item: TreeItem; depth: number; selected: string; load: (rel: string) => Promise<string[]> }>();
const emit = defineEmits<{ select: [rel: string]; addFolder: [parent: TreeItem, name: string] }>();

const adding = ref(false);
const newName = ref('');

async function toggle() {
  const it = props.item;
  if (!it.open && it.children === null) {
    const names = await props.load(it.rel);
    it.children = names.map((n) => ({ name: n, rel: `${it.rel}/${n}`, children: null, open: false }));
  }
  it.open = !it.open;
}
function commit() {
  const n = newName.value.trim();
  if (n && !/[\\/]/.test(n) && n !== '.' && n !== '..') emit('addFolder', props.item, n);
  adding.value = false;
  newName.value = '';
}
</script>

<template>
  <div>
    <div class="tree-row" :class="{ sel: selected === item.rel }" :style="{ paddingLeft: depth * 14 + 'px' }">
      <button class="chev" :aria-label="item.open ? '收起' : '展开'" @click="toggle"><Icon :name="item.open ? 'chevron-down' : 'chevron-right'" /></button>
      <span class="nm" @click="emit('select', item.rel)" @dblclick="toggle"><Icon :name="item.open ? 'folder-open' : 'folder'" />{{ item.name }}<span v-if="item.isNew" class="newtag">新建 · 只记路径</span></span>
      <button v-if="selected === item.rel" class="btn sm" @click="adding = true"><Icon name="folder-plus" />新建文件夹</button>
    </div>
    <div v-if="adding" class="tree-new" :style="{ paddingLeft: (depth + 1) * 14 + 18 + 'px' }">
      <input v-model="newName" class="input" style="height: 26px" placeholder="文件夹名" autofocus @keydown.enter="commit" @keydown.esc="adding = false" />
      <button class="btn sm primary" @click="commit">添加</button>
    </div>
    <template v-if="item.open && item.children">
      <TreeRow v-for="c in item.children" :key="c.rel" :item="c" :depth="depth + 1" :selected="selected" :load="load" @select="emit('select', $event)" @add-folder="(p, n) => emit('addFolder', p, n)" />
    </template>
  </div>
</template>
