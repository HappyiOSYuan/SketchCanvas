import { resolve } from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // engine-worker 是 utilityProcess 的入口（OCR / PDF，见 src/main/engine/）
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts'), 'engine-worker': resolve(__dirname, 'src/main/engine/worker.ts') } } },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {
    resolve: {
      alias: { '@': resolve(__dirname, 'src/renderer/src') },
    },
    plugins: [vue()],
  },
});
