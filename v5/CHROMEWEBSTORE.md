# Chrome Web Store Listing — Contextual 语境通

Last updated: 2026-11-07. Version 5.0.0, P1-A/B floating ball v1.2.1 and explicit side panel entry; P1-D linked bold-word lookup fix. This description supersedes earlier design-only listings. Not submitted or published.

## Store listing

Name: Contextual 语境通
Short description: 在网页上显示中文段落的英文对照，并提供本地词典查词。
Detailed description: 阅读和滚动时只显示英文译文；首次点击段落中的中文词语后，才补充整段词语对齐高亮，同段再次点词会复用正在进行或已完成的对齐。等待对齐时，词卡先显示本地拼音、释义和「还没好」，未点词的段落不显示等待对齐状态。后台预取只翻译；点词后若对齐额度紧张，则保留译文并延后对齐，已显示的译文不会被对齐结果改写。打开有较多中文的网页，无需点击，可见中文段落会自动流式增量上屏英文对照，兼具无障碍屏幕阅读支持；滚动进入视口的待译正文会优先处理，预取仅覆盖下一屏；快速跳转会取消远离当前阅读区域的待译请求。排队和翻译状态显示在对应正文段落内。右缘悬浮球可单击切换双语对照，悬停展开单词本、AI 解释、整页翻译及设置菜单。侧栏默认关闭；从扇形菜单或工具栏图标打开后，点击中文词语可查看拼音和词典释义，标记认识、在学或忽略。悬浮球支持键盘、触屏长按及本次、网站、永久三级隐藏，隐藏后可撤销或通过网页右键菜单恢复。翻译服务暂时超时或网络中断时会自动重试，恢复后自动清除错误提示，并保留本地查词；未完成的译文会先自动重试一次，仍未完成时会标记并提供重试。首次安装提供固定工具栏图标的说明。设置中可更改支持的代理地址、管理「不翻译的网站」列表、清除本地状态。
Category: closest supported education category to be confirmed before submission.
Single purpose: 帮助学习者通过英文对照和查词阅读中文网页。
Primary language: 简体中文。

## Graphics and assets

Bundled PNG icons: icons/icon-16.png, icon-32.png, icon-48.png, icon-128.png.
Refresh reading screenshots for paragraph-contained queue/translation labels, translate-only paragraph status, and the clicked word card waiting for alignment before submission.
P1 screenshots remain pending: default closed side panel, on/off ball, all three explicit panel entries, hide/restore, keyboard, dark mode, and linked bold-word lookup with the side panel already open (AC-6).
Store screenshots at 1280×800 or 640×400 and promotional tiles: pending.

## Permissions justification

| Permission / match | Purpose |
| --- | --- |
| sidePanel | Open the wordbook, AI explanations or settings only after an explicit floating-menu or toolbar action; word selection updates an already open panel. |
| contextMenus | Show “语境通 → 显示悬浮球” on the active page only while its floating ball is hidden, so the user can restore it. |
| storage | Save selected proxy, excluded hosts, learning states and an installation identifier locally; keep recent page data in session storage. |
| activeTab | Support explicit toolbar activation on the current page. |
| scripting | Start reading automatically and inject reading scripts into already-open pages. |
| http://*/* and https://*/* host permissions | Allow automatic startup on public Chinese pages, including already-open tabs, without a new toolbar gesture. Reading works on arbitrary public Chinese pages. |
| bootstrap.js content script, http://*/* and https://*/*, top frame, document_idle | Locally detect substantial Chinese text (at least 80 Han characters in a bounded sample) and start reading automatically, respecting sensitive-page blocks and saved site exclusions. |

Network destinations are restricted by code and extension CSP to https://contextual-proxy.adark7.workers.dev, http://127.0.0.1:8787 and http://localhost:8787. Broad page access is for reading, not arbitrary network destinations. No tabs permission is requested; host access provides the page access needed here.

## Privacy and data use

**网页文字会发到我们的代理做翻译。** 打开有较多中文的页面后会自动开始翻译。安装时 Chrome 会一次性提示访问所有 http/https 网站的权限。bootstrap 在本地读取有界的页面文本样本以判断中文数量；符合条件的可见中文段落，以及视口下方约一屏内预取的中文段落和词元位置会发送到 Contextual 云端代理或你在设置中填写的翻译服务，由 Cloudflare Workers AI 生成英文对照。仅在点击尚未对齐的段落中的中文词语时，该段原文、词元和已显示的译文才发送以生成对齐信息；滚动和视口提升不会请求对齐。同段复用等待中或已完成的对齐。敏感站点和密码页不会发送，已排除的站点不会自动翻译。代理可能在 KV 中缓存翻译和对齐结果。请求包含用于限额的随机安装标识，不包含完整页面 URL、标题、浏览历史、密码或表单字段。

The optional “本句 AI” buttons send the chosen word, pinyin and sentence context to that proxy. Answers are marked as generated and awaiting review. Page titles are not supplied by the current real-page word-card flow.

Local persistent data: proxy settings, translation exclusions, learning state, random installation ID, bilingual on/off preference, floating-ball vertical position ratio, ball-only hidden hostnames and permanent-hide preference. Ball hiding does not exclude a site from translation. Per-tab temporary hiding stays in extension session storage until that tab closes (including across page reloads); content scripts access it through the service worker. Session data: per-tab startup/skip markers (page origin/path/query and document identifier, cleared on navigation or tab closure), compact recent paragraph snapshots (text, translations, word labels and HSK levels) and latest selected word per tab. Full paragraph alignment and dictionary details remain in the active worker and page; snapshots may be unavailable if Chrome session storage is full. Proxy cache retention and provider retention require confirmation before finalizing a public policy.

The packaged dictionary supports lookup when translation is unavailable. Password fields, private/intranet pages and configured sensitive hosts/categories are blocked; detection is incomplete. Users can add or delete site exclusions in the settings page’s “不翻译的网站” list; excluded hosts and their subdomains will not translate automatically. Users can clear local state in settings. Clearing cannot retract transmitted content.

Website content and selected word/context are transmitted for reading. Site exclusions and learning activity are stored locally. No advertising or analytics is implemented. Data is not sold, used for unrelated purposes, or used for credit/lending decisions. Dictionary attribution is in credits.html and bundled license files; redistribution provenance must be confirmed before publication.

## Privacy policy, distribution and developer

Public policy URL, publisher identity, contact/support URL, distribution regions and final category: pending. Distribution is local unpacked/ZIP preview only. No Web Store submission or review has taken place.

## Version history

| Version | Date | Changes | Status |
| --- | --- | --- | --- |
| 5.0.0 | 2026-11-07 | 流式代理审计修复：不完整、截断或中止译文不缓存；长时间无译文返回失败，可使用已有「重试」。权限与数据用途不变。 | 本地测试；代理未部署，真机验收及截图待补 |
| 5.0.0 / P1-C | 2026-11-01 | 修复点词对齐「部分未译」（align_partial）：`alignWindowForClick` 改用整段全局位置比例估算英文句窗并在句尾跨句时纳入相邻句，长中文句不再按顿号切碎；`repairLinksWithGloss` 对短语级合并 span 收紧词典锚点以精确定位焦点词高亮；代理放宽紧凑映射短语跨度与句内语序倒装过滤，且 `reanchorTranslation` 后仅按实词核算完整度。权限与隐私披露不变。 | Node 单元与 8787 实测通过（align_partial 30%→0%，errorHighlights 0），未发布 |
| 5.0.0 / P1-D | 2026-10-31 | 修复链接内加粗整词悬停有高亮、点击不查词：普通点击查词并阻止链接跳转；修饰键点击保留原行为。词卡发送至已打开的侧栏并保存最近点词，不自动打开侧栏。权限与隐私披露不变。 | 点击、正文及后台 harness 通过；e2e-click-highlight 因本地 8797 未启动而连接失败；AC-6 真机与截图待 PM/executor，未发布 |
| 5.0.0 / 回归测试维护 | 2026-10-31 | 补齐内容脚本测试环境的词语状态依赖；不更改产品行为、权限或隐私披露。 | 本地回归验证，未发布 |
| 5.0.0 / P1-A/B | 2026-10-31 | 悬浮球 v1.2.1：单击双语开关、300ms 扇形、键盘/500ms 长按、拖动、深色及 reduced-motion、三级隐藏和右键恢复。侧栏仅由扇形项或工具栏打开，点词及自动启动不弹。新增 contextMenus 权限。 | 定向 Node 自测；真机验收待 Phil，未发布 |
| 5.0.0 / P0 Option A | 2026-10-30 | 滚动和阅读只翻译，首次点词才对齐整段；同段并发点击、等待及已完成结果复用，跳转清除后点击可重建待对齐任务。未点词段落不显示「还没好」，词卡保留本地释义和等待文案。「本句 AI」不发送等待占位文字。对齐 HTTP 最多初次加一次重试，限流和网络恢复共享预算；Worker 内仅补失败分块的一轮保持不变。保留 daily_cap 提示和粘性行为；权限、网络目标、Worker 上限不变。 | 本地测试，未发布 |
| 5.0.0 / P0 translate-first | 2026-10-28 | 默认逐段先 translate 并立即展示权威译文，再仅为可见段落 align；后台只翻译，提升后补对齐。translate 与 align 各自最多 28 次／60 秒，预取仍独立限制 10 次／60 秒，保留 8／6 分槽、150ms 间隔、跳转取消和超时重试；额度紧或 align 429 时保存 translated 待对齐状态，稍后重排。点词未就绪显示「还没好」。权限、网络目标不变。 | 本地测试，未发布 |
| 5.0.0 / P0 跳转与状态位置 | 2026-10-28 | 快速跳转取消远处未完成的预取，保留可见及附近正文；只预取下一屏，预取每 60 秒至多启动 10 次、所有请求合计至多 28 次（取消请求仍计数），给可见段落留出额度。排队／翻译标签及译文附在对应段落内，避免被误认为下一标题的状态。 | 本地回归验证，未发布 |
| 5.0.0 / P0 超时恢复 | 2026-10-28 | 对齐请求超时缩短为 35 秒；暂时失败在后台最多重试两次（1／4 秒），页面最多自动恢复三次（15／45／45 秒），仍遵守可见优先和启动限速。手动重试重置页面计数，停止处理清除计时器；恢复后清除提示并覆盖旧错误记录。 | 纯 Node 回归验证；Chrome 受沙箱限制，未发布 |
| 5.0.0 / P0-prio2 | 2026-10-27 | 滚动进入视口的待译正文（含底边露出和高段落）优先单段处理，减少预取排队造成的等待。 | 纯 Node 回归验证；未发布 |
| 5.0.0 / P0 调度与正文筛选 | 2026-10-27 | 可见段落优先、单段请求，align 全局并发 8，后台在并发低于 6 时派发并最多合并 3 段／700 字符；启动间隔 150ms、每滑动 60 秒至多 28 次（含重试）。预取视口下方约 1000px；排除维基表格、图注、侧框、正文根及文末资料。计时日志增加 batchSize；权限和网络目标不变。 | 纯 Node 回归验证；Chrome 测试待运行，未发布 |
| 5.0.0 / D3 吞吐修复 | 2026-10-27 | 提高段落并发至每页／每标签 44、全局 48，以覆盖多块慢请求；所有对齐请求（含重试）统一间隔 2400ms，并受 28 次／60 秒滑动窗口保护。可通过本地 debugTiming 开启不含正文的计时日志，默认关闭。 | 本地 mock 验证，未发布 |
| 5.0.0 / C2–C3 侧栏修复 | 2026-10-27 | 侧栏跟随当前活动标签，切页清空旧词卡；显示限流自动重试秒数和日额度重置时间；更新自动开始阅读提示。 | 本地 mock 验证，未发布 |
| 5.0.0 / B1–B2 启动修复 | 2026-10-27 | 修复新标签页偶尔不自动翻译；慢加载中文页面可在等待正文后自动开始；保持敏感页拦截和站点排除。 | 本地验证，未发布 |
| 5.0.0 / P0 本地修复 | 2026-10-26 | 中文页自动开始翻译，移除逐站点确认步骤；保留敏感页拦截、已有站点排除和安装前标签补注入；隐私说明移至欢迎页；设置页可管理「不翻译的网站」列表。 | 本地 mock 验证，未发布 |
| 5.0.0 | 2026-10-24 | Automatic consent/onboarding, Baike div/span paragraphs, query-string tolerance, bound panel with recoverable first selection, visible proxy errors, bounded automatic partial recovery, interrupted request recovery, compact session snapshots that cannot discard successful translations, and manual retry. | Local preview |

## Readiness and limitations

Not ready for public submission: policy/contact details, store-sized screenshots and license review remain. Translation is machine generated; paragraphs up to approximately one viewport below the visible area may be prefetched; each paragraph first uses an individual translate request; background prefetch and viewport promotion never start alignment. Pending alignment is kept with the document as status `translated`, with empty links/groups; only a word click starts it, and subsequent clicks reuse the pending or ready result. Clicked alignment delayed by the window resumes through the same scheduler. The client keeps the first displayed translation verbatim when merging alignment.

## Isolated streaming QA integration (2026-11-07)

EOF completion requires a valid final translation, including a final buffered data line without newline. Incomplete streams are rejected instead of saved as successful translations. QA only; real Chrome acceptance remains pending and staging remains paused on 429. Permissions, hosts and CSP unchanged.

Existing STOP/pagehide, tab removal/navigation and bilingual-off now abort matching in-flight work and clear queued/backoff state. Cancellation uses tab/document scope; enabling bilingual translation and restarting use fresh requests. No new control or permission. Offline mocks only; GUI cancellation and retry still require separate acceptance.

The initial streamed-failure retry button records one redacted retry_click event on an accepted manual click, matching existing retry controls. Automatic recovery is not a click; retry scheduling and quota policy are unchanged.
Paragraph admission slot acquisition (activeRequests >= 48 or per-tab >= 44) is now cancellation-aware: STOP, navigation, tab removal, and bilingual-off immediately abort waiting admission promises, end polling timers, and clear keepAlive intervals without counter or cross-tab leakage.
Content script paragraph processing tracks lifecycle generation across bilingual toggle and document termination: suspended digest hashing resolves safely without issuing obsolete requests, enqueuing stale jobs, or restoring cancelled UI state.

## Unit 3a Step 1: Side Panel Narrow Card Inline Expansion (2026-11-08)

Clicking a narrow card in the default side panel browse list now expands the card in place at its original list position, revealing an expanded details area showing the existing word head, pinyin, and local gloss. Clicking the same card collapses it; clicking another card collapses any previously expanded card so that only a single card is expanded at any time across the entire list. Permissions, hosts, and CSP remain unchanged.

## Unit 4b: Sentence-Pair Bilingual Rendering in Content Script (2026-11-08)

Integrated `lib/sentence-pairs.js` into final paragraph translation rendering within the content script. When paragraph translation completes, text is split and paired 1:1 into `.zhext-sentence-pair` blocks containing the Chinese sentence (`.zh-sent`) followed immediately by its English translation (`.zhext-sentence-translation`). If sentence counts mismatch or splitting is not possible, rendering silently falls back to the existing whole-paragraph translation block without user-facing errors. Streaming partial incremental rendering, retries, 8787 local fallback, and cancellation logic remain untouched. Permissions, network hosts, and CSP remain unchanged.

## Display Slice r6: `/v1/translate` Token Filtering and Stamped-Length Safety (2026-11-11)

Filtered `/v1/translate` single-request `tokens` in `v5/background.js` so whitespace tokens stripped by `stampZh` (e.g. trailing `\n` and inter-sentence spaces) and invalid/overlong (`>64`-char) tokens are omitted from the translate request while retaining full raw `msg.paragraph` and `tokenPayload` for click-time `/v1/align`. Background batch packing and near-1200-char single-paragraph chunking now measure stamped length (`<= 1200`) while preserving `【n】` sentence markers. Permissions, network hosts, CSP, and user-facing privacy behavior remain unchanged.

## Display Slice r7: Immersive Continuous Translation Layout (2026-11-11)

Replaced the `.sentence-pair` / `.zh-sent` / `.en-sent` sentence-duplication DOM layout in `v5/content.js` and `v5/demo.css` with an immersive single-block English translation layout rendered directly below each original paragraph without duplicating or altering the Chinese source text. Sentence markers (`【n】`, `[Sn]`, and sentence-boundary `[n]` within `1..expectedCount`) are retained internally for sentence-pair extraction (wide card and `final_paint` telemetry) and stripped from all user-visible partial, error-residual, and final translations without stripping Wikipedia citations such as `[23]`. Error states keep any already-streamed English (marker-stripped) alongside a compact `"翻译失败，稍后重试"` status notice. Permissions, network hosts, CSP, and privacy behavior remain unchanged.
