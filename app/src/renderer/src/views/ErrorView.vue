<script setup lang="ts">
import type { ParseErrorInfo } from '../../../shared/api';
import Icon from '../components/Icon.vue';
import { goStart, openDir } from '../store';

const props = defineProps<{ error: ParseErrorInfo }>();
const open = () => window.sa.openInEditor(props.error.specPath);
</script>

<template>
  <div class="dotted" style="position: absolute; inset: 0" />
  <div class="island left" style="padding-left: 84px">
    <Icon name="folder-open" /><span class="name">{{ error.dir.split('/').pop() }}</span><span class="badge">0 页</span>
  </div>
  <div class="island center err">
    <Icon name="file-x" /><b>spec.yaml 解析失败</b><span v-if="error.line">第 {{ error.line }} 行第 {{ error.col }} 列</span>
  </div>
  <div class="err-wrap">
    <div class="err-card">
      <div class="eh">
        <Icon name="circle-alert" />
        <div class="tt"><h1>无法解析 spec.yaml，画布未加载</h1><div class="p" :title="error.specPath">{{ error.specPath }}</div></div>
        <span v-if="error.line" class="badge err">第 {{ error.line }} 行 · 第 {{ error.col }} 列</span>
      </div>
      <div class="eb">
        <div class="reason">
          <b>解析失败原因</b>
          <div class="r1"><span class="mono">{{ error.code ?? 'YAMLParseError' }}</span>：{{ error.reason }}</div>
          <div class="raw">{{ error.rawMessage }}</div>
        </div>
        <template v-if="error.context.length">
          <div class="ctx-h">出错位置上下文（第 {{ error.context[0].no }}–{{ error.context[error.context.length - 1].no }} 行）<span>只读预览，不会改写原文件</span></div>
          <div class="code">
            <template v-for="l in error.context" :key="l.no">
              <div class="ln" :class="{ hit: l.hit }"><span class="no">{{ l.no }}</span><span class="tx">{{ l.text || ' ' }}</span></div>
              <div v-if="l.hit && error.col" class="caret"><span class="no" /><span class="tx">{{ ' '.repeat(Math.max(0, error.col - 1)) }}^ 第 {{ error.col }} 列</span></div>
            </template>
          </div>
        </template>
        <div class="lt err-tip">用文本编辑器改好并保存后，这里会自动重新载入；也可以点「重新载入」。画布不会改写这个文件。</div>
        <div class="err-actions">
          <button class="btn primary" @click="open"><Icon name="external-link" />用文本编辑器打开</button>
          <button class="btn" @click="openDir(error.dir)"><Icon name="refresh-cw" />重新载入</button>
          <span class="sp" />
          <button class="btn" @click="goStart">返回启动页</button>
        </div>
      </div>
    </div>
  </div>
</template>
