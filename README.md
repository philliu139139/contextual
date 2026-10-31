# zh-ext (Working Title)

Chinese learning browser extension (Manifest V3).

## Prerequisites
- Node.js 18+ & npm

## Development & Build
- Install dependencies: `npm install`
- Build dictionary data: `npm run build:dict`
- Build extension: `npm run build`
- Run tests: `npm test`
- Type check: `npm run typecheck`

## Loading into Chrome
1. Open `chrome://extensions/`
2. Enable "Developer mode"
3. Click "Load unpacked" and select the `dist/` directory.

## Permissions & Usage
- `storage`: saves user settings and vocabulary book.
- `sidePanel`: powers the study sidebar.
- `activeTab`: inspects the current active tab when activated.
- `alarms`: runs the periodic review check and schedules the next review reminder.
- `notifications` (optional): requested at runtime only when you enable review reminders.
- `<all_urls>` (content scripts): enables hover/click word lookup on web pages (skipped on restricted or sensitive pages).
- `optional_host_permissions` (`http://*/*`, `https://*/*`): lets the built-in PDF reader fetch a remote PDF. Nothing is granted at install; access to one PDF origin is requested only when you click to open that PDF. (`chrome.permissions` itself needs no manifest permission.)

## 字幕查词的边界

视频字幕查词只读取 YouTube / Netflix 页面上已经渲染出来的字幕 DOM，用于悬停查词和可选的暂停/恢复播放。它不下载视频、不调用平台私有字幕接口、不拦截网络请求，也不绕过 DRM、登录或地区限制。页面结构变化时字幕匹配会降级为不工作，不影响普通网页查词。

## PDF Reader
- Open the extension popup and choose **Open PDF in zh-ext Reader**. A `.pdf` tab opens directly; otherwise the reader opens empty so you can choose a local PDF.
- For a remote PDF, the popup requests host access for that PDF's origin. If you decline, the reader shows a permission message and you can still open a downloaded local file.
- PDF.js and its worker, CMaps, standard fonts, and image decoder WebAssembly files are bundled locally. No CDN or remote code is used.
- `wasm-unsafe-eval` is allowed in `content_security_policy.extension_pages` because PDF.js 6 uses bundled WebAssembly decoders for some embedded images. Only packaged extension code and assets are loaded; remote code is still prohibited.
- Scanned pages show a no-selectable-text notice. OCR is not available yet.

## Renaming Guide
To rename `zh-ext`, update `PRODUCT_CODENAME` in `src/config/flags.ts`, manifest `__MSG_extName__`, and package name.

## E2E Testing
- Run end-to-end smoke tests: `npm run e2e` (requires `npm run build` first).

## Git Hooks
To set up commit message validation hooks (requiring executor tags like `codex-magpie`), run:
```bash
bash scripts/install-git-hooks.sh
```
See [docs/git-hooks.md](docs/git-hooks.md) for details.
