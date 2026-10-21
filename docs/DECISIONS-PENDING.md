# zh-ext 待决问题清单

- 文档日期：2026-10-21
- 用途：记录尚未由用户确认的产品、商业、合规与技术决定
- 配置基线：`src/config/flags.ts`
- 规则：本文件中的“建议”不是已确认决定；未经确认不得在代码或文案中写成定案

## 1. 配置键登记

### 1.1 已登记的配置键

以下键名以 `src/config/flags.ts` 当前内容为准。待决项确认后，优先修改该文件，再由各模块读取；不要在业务代码里另建同义开关。

| 配置键 | 当前值 | 含义 | 状态 |
|---|---|---|---|
| `PRODUCT_CODENAME` | `'zh-ext'` | 代码中的中性产品代号 | 已确认 |
| `FREE_QUOTA_WINDOW_HOURS` | `5` | 免费 AI 额度的滚动窗口小时数 | 待确认 |
| `FREE_QUOTA_LOOKUPS_PER_WINDOW` | `null` | 单窗口免费次数；`null` 在 M1 表示不限 | 待确认 |
| `PRICING_PLAN` | `'tbd'` | 定价方案标识 | 待确认 |
| `AI_PROVIDER_REGION` | `'tbd'` | AI 供应商与数据驻留区域 | 待确认 |
| `TELEMETRY_DEFAULT_ENABLED` | `false` | 使用分析默认开关 | 待确认 |
| `CRASH_REPORTS_DEFAULT_ENABLED` | `false` | 崩溃报告默认开关 | 待确认 |
| `LOGIN_PROVIDERS` | `['email', 'google']` | 1.0 登录方式 | 已确认 |
| `TTS_PROVIDER` | `'browser'` | 首选 TTS 供应商 id（`browser`/`cosyvoice`/`azure`） | 临时值 |
| `TTS_ALLOW_DEV_ONLY` | `true` | 是否允许仅限开发的浏览器语音；上架前必须改为 `false` | 待确认（D-08） |
| `OCR_BACKEND_URL` | `null` | 扫描版 PDF OCR 后端地址（自建后端，扩展内不放 key） | 1.0 不使用（D-12） |
| `SCANNED_PDF_OCR_ENABLED` | `false` | 是否开放扫描版 PDF OCR | 已决定：1.0 保持 `false`（D-12） |

注意：`TTS_PROVIDER = 'browser'` 只用于 M1 交互占位。PRD 1.4 明确正式产品不使用浏览器内置语音，因此公开发布前必须替换，不能把该值当作最终方案。

## 2. 待决问题表

下表中的“当前占位值”只表示代码或计划暂用的值，不代表已批准。选项中的推荐项也需用户确认后才能改为定案。

| 编号 | 问题（大白话） | 当前占位值 | 影响的代码位置 | 需要何时决定 | 选项 |
|---|---|---|---|---|---|
| D-01 | 免费 AI 额度按 2 小时还是 5 小时滚动窗口，每窗口几次、每日总上限多少？ | `FREE_QUOTA_WINDOW_HOURS = 5`；`FREE_QUOTA_LOOKUPS_PER_WINDOW = null` | `src/config/flags.ts`；额度计数与限流模块（M6） | M5 后端额度设计前，最迟 M6 开发前 | A：2 小时窗口；B：5 小时窗口；每窗口 3/5/10 次；是否另设每日总上限；是否按 token 动态扣减 |
| D-02 | 定价采用“成本 + 10%”的学生低价，还是 `$4.99/月`、`$29.99/年` 的订阅方案？ | `PRICING_PLAN = 'tbd'` | `src/config/flags.ts`；权益判断、商店与计费页 | M5 付费权益落地前，最迟 M7 上架前 | A：成本 + 10% 低价；B：`$4.99/月` + `$29.99/年`；C：混合（基础低价 + 年付）；是否提供教育优惠 |
| D-03 | AI 数据放在哪里？DeepSeek 官方 API 在中国大陆、Gemini 免费层可能训练，与“不用用户数据训练”的承诺如何同时满足？ | `AI_PROVIDER_REGION = 'tbd'` | `src/config/flags.ts`；AI 网关、隐私政策、设置页披露 | M5 后端选型前，最迟 M6 AI 上线前 | A：披露跨境与供应商条款；B：海外托管/海外模型；C：仅使用明确不训练的付费模型；D：按场景分区域路由 |
| D-04 | 崩溃报告与使用分析默认开启还是关闭？ | 均为 `false` | `src/config/flags.ts`；初始化、同意页、遥测模块 | M1 初始化流程前；M7 上架前复核 | A：默认关闭、显式 opt-in（与 PRD 当前方向一致）；B：崩溃报告默认开、分析默认关；C：全部默认关闭且不提供 |
| D-05 | 最终英文名是什么？候选为 YJTA、Contextual、LinkMandarin、SinoRidge。 | `PRODUCT_CODENAME = 'zh-ext'` | 全仓库显示名、`manifest.json`、商店素材、隐私政策 | M7 商店提交前，建议 M4 前完成商标初筛 | A：YJTA；B：Contextual；C：LinkMandarin；D：SinoRidge；E：继续使用中性代号直到二阶段 |
| D-06 | “DeepSeek R308”到底指哪个模型或能力档位？ | 未配置具体型号；仅写在 PRD 场景路由说明 | AI 路由表、模型能力档位、成本估算（M6） | M6 模型网关接入前 | A：核实后映射到具体 DeepSeek 模型；B：视为“语音转写”档位；C：视为“深度语法”档位；D：删除该名称，只保留能力档位 |
| D-07 | HSK 3.0 词表能否再分发？打包进插件还是首次下载？ | 不打包官方释义，仅保留词形与等级；许可待审 | 词库构建脚本、`manifest.json` 资源、关于页署名 | M1 词库冻结前 | A：法务确认后直接打包；B：只打包自建等级标注；C：首次运行从合规来源下载；D：仅使用 HSK 2.0 映射直到获准 |
| D-08 | 正式 TTS 供应商、主备线路与音色怎么选？ | `TTS_PROVIDER = 'browser'`（仅 M1 占位） | `src/config/flags.ts`；TTS 适配器、成本与缓存 | M2 结束前完成 50 条盲测；M5 前定主备 | A：Azure Neural TTS；B：ElevenLabs Flash；C：国产厂商（阿里云/火山等）；D：自部署开源 TTS；是否保留备用线路 |
| D-09 | 删除记录与冲突副本保留多久？ | PRD 仅写“软删除保留短期”，未给天数 | 同步服务、IndexedDB 清理任务、隐私政策 | M5 同步实现前 | A：7 天；B：30 天；C：90 天；D：用户可配置；冲突副本单独保留 7/30 天 |
| D-10 | WCAG 2.2 AA 是否作为 1.0 正式发布门槛？ | PRD 写“关键项通过”，未确认是硬门槛 | 验收清单、M7 发布检查、UI 组件 | M7 发布候选前 | A：全部 AA 作为硬门槛；B：仅关键路径 AA；C：作为目标但不阻断发布 |
| D-11 | 商店权限披露按什么口径写？需要哪些可选权限与站点授权文案？ | 尚未形成披露清单 | `manifest.json`、商店列表、隐私政策、首次安装页 | M7 商店提交前；M1 先按最小权限实现 | A：全部站点最小可选权限；B：核心站点可选授权；C：按功能动态申请；是否单独披露 AI 数据传输 |
| D-12 | ~~PaddleOCR 是否达到 1.0 灰度门槛？~~ **已定（2026-10-21 19:05，用户决定）：扫描版 PDF OCR 不进入 1.0，推迟到后续版本；不做云 OCR 测试** | `SCANNED_PDF_OCR_ENABLED = false`、`OCR_BACKEND_URL = null`（保持关闭）；扫描页继续显示“没有可选文字”提示；本地评估留档见 docs/OCR-EVAL.md | `src/core/ocr/`（存根保留）、`src/config/flags.ts` | 已决定（推迟） | 选定 D：不进入 1.0 |
| D-13 | ~~侧边栏采用原生 `chrome.sidePanel` 还是注入 iframe + `body` 边距？~~ **已定（2026-10-21，用户决定）：1.0 采用 Chrome 原生 `chrome.sidePanel`** | 已落地：原生 `sidePanel` | `src/sidepanel/`、`manifest.json` 的 `side_panel` | 已决定 | 选定 A。注入方案 B 不在 1.0 实现；已接受限制：扩展不能用代码控制宽度、`open()` 需用户手势 |
| D-14 | ~~Anki 导出用 .txt 还是 .apkg？~~ **已定（2026-10-21，用户决定）：1.0 保持 .txt（Anki 文本导入格式）** | 已落地：.txt | `src/core/wordbook/anki.ts` | 已决定 | 选定 A；.apkg 以后再议 |
| D-15 | 同步来源网址（`sourceUrl`）是否默认上传？ | `syncSourceUrl = false`（默认关闭；关闭时推送前置空字符串） | `src/core/settings.ts`、`src/core/sync/sync.ts`、设置页“账号与同步” | M5 验收前由产品确认；确认前保持默认关闭 | A：默认关闭、用户显式开启；B：默认开启；C：始终不同步来源网址 |
| D-16 | ~~点击工具栏图标是否直接打开侧边栏？~~ **已定（2026-10-21，用户决定）：点击工具栏图标直接打开侧边栏（`sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`），去掉弹窗（`action.default_popup`）** | 暂未实现：弹窗中的控件（本站开关、打开 PDF 阅读、设置）在 UI 重新设计时移入侧边栏，由设计工作负责；实现时一并删除 `src/popup/` 与 manifest 的 `default_popup` | `src/manifest.json`、`src/popup/`、`src/background/background.ts`、`src/sidepanel/` | 已决定（随 UI 重设计落地） | 选定 B：图标直接开侧边栏，弹窗功能移入侧边栏 |

## 3. 决策记录方式

### 已决定记录

| 编号 | 日期 | 结论 | 来源 |
|---|---|---|---|
| D-13 | 2026-10-21 | 1.0 侧边栏用 Chrome 原生 `chrome.sidePanel` | 用户决定 |
| D-14 | 2026-10-21 | Anki 导出保持 .txt 文本导入格式 | 用户决定 |
| D-12 | 2026-10-21 | 扫描版 PDF OCR 不进入 1.0（推迟），OCR 开关保持关闭，不做云 OCR 测试 | 用户决定 |
| D-16 | 2026-10-21 | 工具栏图标直接打开侧边栏，去掉弹窗；弹窗控件在 UI 重设计时移入侧边栏（暂不实现） | 用户决定 |

### D-15 备注

隐私优先的临时决定：`syncSourceUrl` 默认 `false`。关闭时客户端在推送前把
`sourceUrl` 置为空字符串；本地数据不受影响。是否默认同步来源网址仍需产品确认。


1. **确认前**：问题保留在本表，代码只使用 `src/config/flags.ts` 中可识别的占位值；不得在 UI 文案、隐私政策或商店素材中把占位值写成承诺。
2. **确认时**：由产品负责人给出结论、日期和影响范围；同步更新本表状态、`src/config/flags.ts` 以及受影响的 PRD 决策记录。
3. **确认后**：本表保留一行历史记录，写明“已确认”的最终选项与替代方案，避免后续开发者重新讨论。
4. **紧急阻断**：若待决项影响隐私、许可证、付费或商店审核，相关功能不得带着不确定值发布；必须先降级或关闭功能。
5. **配置原则**：所有时间窗口、额度、供应商区域、默认遥测状态均从 `src/config/flags.ts` 读取；禁止散落硬编码，禁止为同一语义新增别名键。

### 3.1 建议的确认顺序

| 顺序 | 决策 | 原因 |
|---|---|---|
| 1 | D-07 HSK 词表许可 | 影响 M2 起的 HSK 等级标注能否打包 |
| 2 | ~~D-13 侧边栏实现方式~~ | 已于 2026-10-21 决定：原生 `chrome.sidePanel` |
| 3 | D-05 最终英文名 | 影响商店素材、隐私政策、包名与品牌检索 |
| 4 | D-08 TTS 供应商 | 影响 M2 适配器接口与盲测排期 |
| 5 | D-01 免费额度与 D-02 定价 | 影响 M5 后端额度模型与付费权益 |
| 6 | D-03 AI 数据驻留 | 影响 M5 供应商选型、隐私披露与训练承诺 |
| 7 | D-06 DeepSeek R308 | 影响 M6 模型路由，不阻塞本地核心功能 |
| 8 | D-09 删除保留期 | 影响 M5 同步、清理任务与隐私政策 |
| 9 | ~~D-12 PaddleOCR 门槛~~ | 已决定：1.0 不做扫描版 PDF OCR |
| 10 | D-04 遥测、D-10 WCAG、D-11 商店披露 | 在 M7 发布准备阶段集中确认并复核 |
