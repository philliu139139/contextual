# 双语阅读预览（Contextual 语境通 v5，未打包 MV3）

> 仓库布局说明：v5 是独立的纯 JS 原型，尚未并入根目录的 TS/Vite 扩展（`src/`）。本目录即扩展根目录（含 manifest.json），可直接“加载已解压的扩展程序”。默认连接已部署的 `contextual-proxy`（https://contextual-proxy.adark7.workers.dev），设置页可改为本机 `wrangler dev`（127.0.0.1:8787 / localhost:8787）。`tools/` 为本地截图/实页测试脚本，含开发机绝对路径，不进入发布包。

在 Chrome 打开 `chrome://extensions`，开启开发者模式，点击“加载已解压的扩展程序”，选择本目录（`v5/`）。首次安装会打开演示页，以后点击工具栏图标也可打开。

在页面右上角选择 A（釉面）、B（水墨）或 C（印章），选择浅色、深色或跟随系统。也可以在扩展内 demo.html 后加 `?v=B&theme=dark`。

默认以中文在上、英文在下的方式阅读。悬停 Sunday、「星期天」或右侧同名词条，三处同步高亮。点击词行展开详情并定位原文，词条内可标为已掌握；状态仅在本页保留。漏斗按钮打开等级、类别与已掌握筛选，按 Esc 关闭。

右侧明确标注为模拟 Chrome 侧边栏；原生侧栏的左右位置由正式产品里的 Chrome 设置决定。

复现截图和自检：

```sh
node --max-old-space-size=4096 /workspace/zh-ext-v5-preview/tools/shoot.mjs
```

脚本使用环境已提供的 Puppeteer 和 Chrome，不安装依赖。单次只启动一个浏览器，在 finally 内关闭。14 张截图和自检 JSON 写到 `/workspace/zh-ext-design/design-v5/`。

设计理由和 token：`/workspace/zh-ext-design/design-v5/VARIANTS.md`。真实验证与截图观察：同目录 `SELFTEST.md`。词典与分词数据来源：本目录 `credits.html`；`data/demo-tokens.json` 来自设计数据目录的现有分词，按词次估算覆盖率。商店准备状态：`CHROMEWEBSTORE.md`。
