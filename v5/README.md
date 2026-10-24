# Contextual 语境通 · v5 预览

在 Chrome 打开 `chrome://extensions`，开启开发者模式，点击“加载已解压的扩展程序”，选择解压后的扩展目录。首次安装打开欢迎页，介绍如何把图标固定到工具栏。

打开中文文章，底部会自动显示按站点同意提示。点“同意”后，可见中文段落下方显示英文对照；向下滚动会继续处理，已同意的站点以后自动开启。工具栏图标也可手动开启。点击正文词语，Chrome 原生侧栏显示本地词典卡片。代理离线或拒绝请求时会显示错误提示，点词查词仍可用；部分译文先自动重试一次；仍未完成时显示“部分未译”和重试按钮。

设置中默认使用 Contextual 云端代理，也支持开发用本机 8787 端口。更改代理后，各站点需要重新同意。设置可清除本地状态；站点提示可选择不再提示。敏感页检测不完整，私密页面请勿开启。权限与数据传输说明见 `CHROMEWEBSTORE.md`，词典署名见 `credits.html`。

`demo.html` 是另外保留的内置设计演示，包含 A/B/C 配色和模拟侧栏；不代表原生网页侧栏的实际功能。直接打开扩展内的 `demo.html?v=B&theme=dark` 可查看演示。

开发验证（在 `v5/` 目录执行。先在仓库根目录 `npm install`；浏览器脚本用依赖里的 `puppeteer-core` 启动 `/usr/bin/google-chrome`。检查失败时进程以非零状态退出）：

```sh
node tools/background-test.mjs
node tools/content-test.mjs
node tools/content-edge-test.mjs
node tools/cedict-test.mjs
node tools/worker-lifetime-test.mjs
node tools/session-quota-test.mjs
node tools/shoot.mjs
python3 tools/build-zip.py
node tools/user-realistic.mjs /path/to/extracted/extension
```

真实安装测试使用独立 Xvfb `:77`、原生文件选择器及实际鼠标/键盘事件；需要 `xdotool`、`ffmpeg`、`xfwm4`。拼图菜单一项支持 `PUZZLE_X` / `PUZZLE_Y`；无参数时暂停最多 60 秒，供测试操作者点击后创建 `/tmp/a24-puzzle-clicked` 标记。真实文章完整性脚本 `tools/article-completeness.mjs` 连接该测试浏览器，逐段滚动且不点重试；未通过时同样非零退出。

ZIP 不包含开发工具、日志、依赖、备份、隐藏文件或商店准备文档。本版本仅供本地预览，尚未提交商店。

后台生命周期测试使用独立无头浏览器和本机 8787 延迟夹具，约 35 秒，结束后关闭监听；不要与离线代理测试同时运行。

A24 会话快照仅保存侧栏所需字段，避免按对象内存计量的 10MB 上限；快照写入失败不会丢弃已完成译文或阻止查词。完整页面词典及对齐数据保留在活动页面/后台中。
