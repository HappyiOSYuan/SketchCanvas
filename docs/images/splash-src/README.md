# README 顶部动画的源文件

生成 `docs/images/splash-icon.gif`（960×360，4.8 秒循环，25fps）。

- `template.html`：动画页面，暴露 `window.render(t)`，按时间 t 设置各元素状态（纯函数，不依赖播放历史）。图标位置写作 `__SVG__`。
- `build.mjs`：把 `app/build/icon.svg` 嵌进去，生成 `splash.html`（不入库）。
- `shoot.mjs`：用 Playwright 驱动本机 Chrome 逐帧截图。
- `make.sh`：一条命令出图，ffmpeg palettegen/paletteuse 合成循环 GIF，并拼一张四帧预览。

```sh
cd docs/images/splash-src
npm i --no-save playwright   # 首次
./make.sh
```

改了图标或文案后重跑 `make.sh` 即可；GIF 要控制在 1MB 内。
