# Coding agents · 语境通 / zh-ext

## 项目与目录

语境通（Contextual / zh-ext）是辅助中文学习的 Chrome Manifest V3 扩展，
包含网页查词、翻译对照、侧栏等功能，以及代理和账户同步服务。
根目录 TypeScript/Vite 扩展与 `v5/` 预览扩展有各自的入口与打包流程；修改前先确认目标。

| 路径 | 用途 |
| --- | --- |
| `src/` | TypeScript 扩展：background、content、popup、sidepanel、options、PDF 与 core；含 manifest |
| `v5/` | 可加载的 v5 预览扩展，含 JS、HTML/CSS、manifest、词典数据与 tools |
| `proxy/` | Cloudflare Worker 翻译、对齐、AI 讲解代理；含 Wrangler 配置与测试 |
| `server/` | 账户、认证、同步服务；含 Worker 代码、D1 migrations 与测试 |
| `public/` | Vite 静态资源；字典构建产物写入 `public/dict/` |
| `data/` | 原始字典等数据 |
| `_locales/` | 各语言 `messages.json`；`src/core/i18n.ts` 导入这些文案 |
| `scripts/` | 字典、图标、离线数据构建，dist 校验与 Git hook 安装 |
| `tests/` | 根项目单元测试和 `tests/e2e/` 浏览器冒烟测试 |
| `docs/` | API、后端本地开发、开发计划、Git hooks 等文档 |
| `tools/` | `ocr-eval/` OCR 评测工具 |
| `.githooks/` | 提交信息校验钩子 |

## 构建 / 测试 / 打包

以下命令从仓库根目录执行。README 要求 Node.js 18+ 与 npm；以实际依赖要求为准。

```sh
npm install
npm run build:dict
npm run build
npm run typecheck
npm test
npm run e2e
```

- `build` 运行两次 Vite 构建，产出 `dist/`；`prebuild` 生成图标并检查/补建字典，
  `postbuild` 运行 `scripts/verify-dist.mjs`。可用 `npm run verify` 单独校验产物。
- `e2e` 需先构建，运行 `tests/e2e/smoke.mjs` 和 `pdf-smoke.mjs`；
  浏览器脚本使用 Puppeteer/Chrome，运行前检查脚本的环境要求。
- v5 打包：`python3 v5/tools/build-zip.py`，输出仓库根目录的 `zh-ext-v5-preview.zip`。
  脚本直接打包 `v5/`，排除 tools、logs、node_modules、隐藏文件、备份及商店准备文档；
  它不调用根目录 Vite 构建。
- v5 单元/harness 示例：`node v5/tools/background-test.mjs`、
  `node v5/tools/content-test.mjs`。更多测试位于 `v5/tools/*-test.mjs`；
  部分依赖本机 Chrome、预装 Puppeteer 或 8787 mock，不能视为全部纯 Node 测试。
- 代理离线测试：`node proxy/test/run.mjs`。
- `server/` 是独立 npm 项目，其 `package.json` 定义了 dev、数据库迁移、test 与 typecheck。

外部回归脚本 **不在本仓库内**。从当前 worktree 根目录运行：

```sh
TREE="$PWD" bash /workspace/p0-dev/regress.sh
```

必须显式指定 TREE，避免脚本默认指向其他 worktree。脚本运行 proxy/v5 测试，
会停止并重启 8787 mock 服务，依赖环境已有夹具；先确认不会干扰其他测试。
逐项检查 OK/FAIL 和日志，不能仅凭退出码判断成功（脚本会继续执行失败后的测试）。

## 验收（不可省略）

`regress.sh` 或单元测试通过不代表完成。
扩展功能变更的 Done = 在真实 Chrome 加载本次构建的扩展（`dist/` 或 v5 ZIP 解压目录），
实际点击走通修改涉及的用户流程，并留下截图证据。
在 `chrome://extensions/` 开启开发者模式，使用“加载已解压的扩展程序”。
记录被验证的版本、操作步骤与截图位置；不能以 mock/harness 结果代替真实扩展验收。

## 提交规则

安装钩子：`bash scripts/install-git-hooks.sh`（设置 `core.hooksPath=.githooks`）。
使用正常 `git commit`，不要绕过 `.githooks/commit-msg`。
每次提交信息必须标明执行者，取值仅限：
`codex-magpie`、`codex-dahl`、`codex-ifm`、`cursor-composer`、`cursor-grok`。
推荐在正文末尾使用 trailer：`Executor: codex-magpie`。
钩子对 Merge 标题有豁免，但代理自行编写的提交仍应标明执行者。

## Secrets

不得提交或打印密钥、密码、令牌；只允许通过 `/home/box/secrets/` 下的路径引用。
不得将 secret 值写入 AGENTS.md、源码、日志、截图或其他仓库文件。

## 编码约定与边界

- 根 `package.json` 使用 ESM（`"type": "module"`）；`src/` 使用 TypeScript，构建使用 Vite。
  `v5/` 保留现有 JS/HTML/CSS 结构，遵循目标文件的实际模块加载方式与局部风格。
- 根扩展国际化文案位于 `_locales/*/messages.json`；非英语文案在 README 中标记为机器翻译待审。
  v5 有自己的页面和文案，修改时检查对应实际入口。
- 修改扩展时维护适用的 `CHROMEWEBSTORE.md`（根目录与 `v5/` 各有一份）；格式参考 chrome-extensions skill。
- 没有简要需求说明，不做大规模跨文件重构；添加依赖必须说明理由。
- 留意扩展与 ZIP 体积，避免把工具、日志、依赖目录等开发材料混入发布包。
- 不修改无关 worktree，不顺手处理无关改动。
- 查询库、框架、SDK 或 API 文档时，先用 Context7 resolve-library-id，再 query-docs；不凭记忆推断接口。
  通用搜索由操作者以 `--profile search` 启动；Stitch 设计使用 `--profile design`；
  针对扩展的 Chrome DevTools 使用 `--profile browser`。

## 设计与参考

- 设计真源为仓库外的 `/workspace/zh-ext-design/design-v5/`。
  设计树中的 PRD-v4 和旧设计文档已过时，优先 design-v5。
- 项目操作参考 `README.md`、`v5/README.md`、`proxy/README.md`、
  `docs/BACKEND-LOCAL.md` 与 `docs/git-hooks.md`；命令以当前 package.json 和脚本为准。

### 设计资源

- 索引指南：引入外部套件前，先读 `/workspace/zh-ext-design/design-v5/DESIGN-RESOURCES.md`。
- 优先级：(1) `/workspace/zh-ext-design/design-v5/` 规格与青瓷 tokens（仓库内 `v5/demo.css` 为 CSS 颜色真源）→ (2) Stitch 参考库（项目 `14818125328523080614` / 本地 `/workspace/design-intel/reference-library/`）→ (3) 设计资源台账（Sheet 与 `/workspace/design-intel/LEDGER.md`）。
- Token 真源与命名避坑：青瓷 tokens 为真源，M3、shadcn Zinc、Radix、Open Props、Chromium 仅供参考。部分参考文件将 `#203e35` 标为 `primary`，产品 CSS 中该值是 `--ink`，品牌重点色为 `--accent`（浅色 `#2a6856`）。
- Stitch 工具：使用 `codex -p design`（参见 `/workspace/team/stitch_mcp_codex.md`）；密钥仅通过路径 `/home/box/secrets/stitch_api_key.txt` 引用，切勿打印或硬编码。
- 近期 UI 规范：后续 UI（H 词卡状态、设置页改版、P2 分词交互等）应从台账中挑选 2–3 个契合范例借鉴，不自造模式。
