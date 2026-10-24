# Chrome Web Store Listing — Contextual 语境通

Last updated: 2026-10-24. Version 5.0.0, A24 preview. This description supersedes earlier design-only listings. Not submitted or published.

## Store listing

Name: Contextual 语境通
Short description: 在网页上显示中文段落的英文对照，并提供本地词典查词。
Detailed description: 阅读中文网页时，按站点同意后，在可见中文段落下查看英文对照。以后访问已同意的网站会自动开启。点击中文词语，在侧栏查看拼音和词典释义，标记认识、在学或忽略。翻译服务不可用时会显示提示，并保留本地查词；未完成的译文会先自动重试一次，仍未完成时会标记并提供重试。首次安装提供固定工具栏图标的说明。设置中可更改支持的代理地址、清除本地状态；站点提示提供不再提示选项。
Category: closest supported education category to be confirmed before submission.
Single purpose: 帮助学习者通过英文对照和查词阅读中文网页。
Primary language: 简体中文。

## Graphics and assets

Bundled PNG icons: icons/icon-16.png, icon-32.png, icon-48.png, icon-128.png.
A24 evidence: /workspace/zh-ext-design/design-v5/shots/a24-user/ (1440×900 full desktop captures; review evidence, not store-sized submissions).
Store screenshots at 1280×800 or 640×400 and promotional tiles: pending.

## Permissions justification

| Permission / match | Purpose |
| --- | --- |
| sidePanel | Show the current page's word cards and translation status beside the article. |
| storage | Save origin consent, selected proxy, excluded hosts, learning states and an installation identifier locally; keep recent page data in session storage. |
| activeTab | Support explicit toolbar activation on the current page. |
| scripting | Start reading after consent and bring already-open pages into onboarding. |
| http://*/* and https://*/* host permissions | Allow automatic startup on a previously consented origin and onboarding in already-open tabs, without a new toolbar gesture. Reading works on arbitrary public Chinese pages. |
| bootstrap.js content script, http://*/* and https://*/*, top frame, document_idle | Locally detect substantial Chinese text and show consent; start reading automatically only when origin consent matches the selected proxy and disclosure version. |

Network destinations are restricted by code and extension CSP to https://contextual-proxy.adark7.workers.dev, http://127.0.0.1:8787 and http://localhost:8787. Broad page access is for reading, not arbitrary network destinations. No tabs permission is requested; host access provides the page access needed here.

## Privacy and data use

Before consent, bootstrap reads a bounded sample of rendered page text locally to decide whether to show a Chinese reading prompt. It does not send that text to the proxy. After consent, visible eligible paragraphs and token positions are sent to the selected proxy for English translation and alignment. Default cloud processing uses Cloudflare Workers AI; the proxy may cache translation and alignment in KV. This is not offline-only. A random installation identifier is sent for limits; full page URLs, titles, browsing history, passwords and form fields are not part of paragraph requests.

The optional “本句 AI” buttons send the chosen word, pinyin and sentence context to that proxy. Answers are marked as generated and awaiting review. Page titles are not supplied by the current real-page word-card flow.

Local persistent data: consent and origin, proxy settings, exclusions, learning state and random installation ID. Session data: compact recent paragraph snapshots (text, translations, word labels and HSK levels) and latest selected word per tab. Full paragraph alignment and dictionary details remain in the active worker and page; snapshots may be unavailable if Chrome session storage is full. Proxy cache retention and provider retention require confirmation before finalizing a public policy.

The packaged dictionary supports lookup when translation is unavailable. Password fields, private/intranet pages and configured sensitive hosts/categories are blocked; detection is incomplete. Users can dismiss/exclude a site and clear local state. Clearing cannot retract transmitted content.

Website content and selected word/context are transmitted for reading. Origin consent and learning activity are stored locally. No advertising or analytics is implemented. Data is not sold, used for unrelated purposes, or used for credit/lending decisions. Dictionary attribution is in credits.html and bundled license files; redistribution provenance must be confirmed before publication.

## Privacy policy, distribution and developer

Public policy URL, publisher identity, contact/support URL, distribution regions and final category: pending. Distribution is local unpacked/ZIP preview only. No Web Store submission or review has taken place.

## Version history

| Version | Date | Changes | Status |
| --- | --- | --- | --- |
| 5.0.0 / A24 | 2026-10-24 | Automatic consent/onboarding, Baike div/span paragraphs, query-string tolerance, bound panel with recoverable first selection, visible proxy errors, bounded automatic partial recovery, interrupted request recovery, compact session snapshots that cannot discard successful translations, and manual retry. | Local preview; validation in A24 report |

## Readiness and limitations

Not ready for public submission: policy/contact details, store-sized screenshots and license review remain. Translation is machine generated; offscreen paragraphs are processed when scrolled into view. Live-site failures and exact tested scope are recorded in logs/codex-a24/REPORT.md.
