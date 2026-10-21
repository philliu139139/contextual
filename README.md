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

## Renaming Guide
To rename `zh-ext`, update `PRODUCT_CODENAME` in `src/config/flags.ts`, manifest `__MSG_extName__`, and package name.

## E2E Testing
- Run end-to-end smoke tests: `npm run e2e` (requires `npm run build` first).
