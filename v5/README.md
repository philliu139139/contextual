# Contextual 语境通 · v5 预览

在 Chrome 打开 `chrome://extensions`，开启开发者模式，点击“加载已解压的扩展程序”，选择解压后的扩展目录。首次安装打开欢迎页，介绍如何把图标固定到工具栏。

打开有较多中文的文章，无需点击，可见中文段落自动显示英文对照；向下滚动会继续处理。工具栏图标也可手动开启。点击正文词语，Chrome 原生侧栏显示本地词典卡片。代理离线或拒绝请求时会显示错误提示，点词查词仍可用；部分译文先自动重试一次；仍未完成时显示“部分未译”和重试按钮。

设置中默认使用 Contextual 云端代理，也支持开发用本机 8787 端口。设置页的「不翻译的网站」可以添加或删除站点，也可清除本地状态。敏感页检测不完整，私密页面请勿开启。网页文字会发到代理做翻译，隐私说明见欢迎页 `welcome.html`，词典署名见 `credits.html`。

`demo.html` 是另外保留的内置设计演示，包含 A/B/C 配色和模拟侧栏；不代表原生网页侧栏的实际功能。直接打开扩展内的 `demo.html?v=B&theme=dark` 可查看演示。

开发验证：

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

浏览器工具使用环境提供的 Puppeteer/Chrome。真实安装测试使用独立 Xvfb `:77`、原生文件选择器及实际鼠标/键盘事件；需要 `xdotool`、`ffmpeg`、`xfwm4`。拼图菜单一项支持 `PUZZLE_X` / `PUZZLE_Y`；无参数时暂停最多 60 秒，供测试操作者点击后创建 `/tmp/a24-puzzle-clicked` 标记。真实文章完整性脚本 `tools/article-completeness.mjs` 连接该测试浏览器，逐段滚动且不点重试。

ZIP 不包含开发工具、日志、依赖、备份、隐藏文件或商店准备文档。本版本仅供本地预览，尚未提交商店。

后台生命周期测试使用独立无头浏览器和本机 8787 延迟夹具，约 35 秒，结束后关闭监听；不要与离线代理测试同时运行。

会话快照仅保存侧栏所需字段，避免按对象内存计量的 10MB 上限；快照写入失败不会丢弃已完成译文或阻止查词。完整页面词典及对齐数据保留在活动页面/后台中。

### P1-A/B · floating ball v1.2.1 (2026-10-31)

`content/ball.js` owns the floating ball, its inline Shadow DOM stylesheet, fan motion, keyboard/touch/drag handling, hide menus and eight-second undo toast. No new runtime dependencies or web-accessible resources are needed. The approved specification and prototype remain outside the product tree.

Wiring:
- `manifest.json`: adds `contextMenus`; automatic content scripts still run only `bootstrap.js`.
- `background.js`: `START_CONTENT` injects and awaits `content/ball.js`, then injects `content.js`. Neither startup nor `WORD_CLICK` opens the side panel. Word selections still persist `lastWord` and broadcast `PANEL_WORD`; the toolbar keeps its synchronous open path.
- `content.js`: translation lines use inherited `--zhext-translation-display` inside their existing shadow roots; `data-zhext-bilingual="off"` prevents admitting new paragraphs. Already queued work may finish. The storage listener resumes admission when enabled. Selecting a word calls the ball's close API; stopping content destroys the ball before reinjection.
- `side_panel.html` / `side_panel.js`: `view=wordbook|ai|settings` selects the saved-word list, the existing selected-word AI controls, or settings (including the existing options page and ball restoration). No AI request runs just because the AI view opens.

Messages (top-frame content script → service worker):
- `OPEN_SIDE_PANEL { view: 'wordbook'|'ai'|'settings' }`: sent synchronously from a native button click (including Enter/Space activation). The worker validates the sender/view and calls `sidePanel.setOptions` and `sidePanel.open` synchronously before any await. Hover and timers never send it.
- `BALL_STATE`: returns `{ ok, hidden, bilingualOn, position }` for the sender's tab and hostname.
- `BALL_VISIBILITY { scope: 'session'|'site'|'global', hidden: boolean }`: persists a hide/undo operation and returns the effective visibility. Only the worker touches `storage.session`.
- `SHOW_BALL`: worker → current tab after context-menu restoration. The worker clears the current tab/site and global hide flags, then refreshes or injects the ball. The menu parent “语境通” is visible only when the active page's ball is hidden.
- `RESTORE_BALL { tabId }`: accepted only from `side_panel.html`, restores the current page from the settings view.

Storage:
- Local `v5.bilingualOn` defaults to `true` and is shared across tabs. Hiding a ball does not change it.
- Local `v5.ballPosition` is the ball center's viewport-height ratio, defaults to `0.5`, shared across sites and clamped after resize.
- Local `v5.ballHiddenSites` is an exact-hostname array, independent of `excludedHosts`. Local `v5.ballDisabled` is the permanent-hide flag.
- Session `ballHidden:<tabId>` is the temporary-hide flag, preserved on reload/navigation and worker restart, removed on tab closure.
- `window.__zhextBall.close()`, `.refresh()` and `.destroy()` are isolated-world coexistence hooks. `zhext:card-open` also closes the fan; it performs no privileged action.

Validation: `node v5/tools/floating-ball-smoke-test.mjs` runs isolated Node VM tests with fake DOM, pointer events, timers and extension APIs. It checks dispatch timing, queue/visibility wiring, hidden scopes, worker restart, click/hover suppression, keyboard entry, undo and touch/drag cancellation. It does **not** prove Chrome user-gesture propagation, native panel behavior or rendered geometry. Phil's load-unpacked `v5/` acceptance remains necessary; no real-browser acceptance or full regression suite was run for this cut.
