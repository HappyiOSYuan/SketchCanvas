/** 入口（out/main/spec-tool.js）：应用自身以 ELECTRON_RUN_AS_NODE=1 运行，不起窗口、不碰 userData。由需求包里的 ai/tool.sh、tool.cmd 调用。 */
import { runTool } from './specToolRun';

process.exitCode = runTool(process.argv.slice(2), process.env.SKETCH_CANVAS_PKG || process.cwd());
