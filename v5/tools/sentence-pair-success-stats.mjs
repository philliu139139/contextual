#!/usr/bin/env node
// Offline sentence-pairing success-rate stats over real/official ZH+EN fixtures.
// Uses ONLY v5/tools/fixtures/r4-wiki-tea-repro.json and existing fixtures that already
// carry captured/official English translations (never fabricates translations).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sentencePairs from '../lib/sentence-pairs.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(__dirname, 'fixtures');

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(fixturesDir, name), 'utf8'));
}

function classifyFallbackReason(zh, en, zhCount, enCount, pairOk) {
  if (pairOk) return null;
  if (!String(zh || '').trim() || !String(en || '').trim() || zhCount === 0 || enCount === 0) return 'empty';
  if (zhCount !== enCount) return 'count_mismatch';
  return 'other';
}

const repro = readJson('r4-wiki-tea-repro.json');
const rawTeaSong = readJson('align-raw-tea-song.json');
const singleCall = readJson('align-partial-single-call.json');
const partialTea = readJson('align-partial-tea.json');
const teaHtml = fs.readFileSync(path.join(fixturesDir, 'zh-wiki-tea-trim.html'), 'utf8');
const segAmbiguity = readJson('seg-web-ambiguity.json');
const compactMeasure = readJson('align-compact-measure.json');

const pairedEntries = [
  {
    id: 'r4-wiki-tea-repro#paragraphA',
    source: 'v5/tools/fixtures/r4-wiki-tea-repro.json',
    label: repro.paragraphA.name,
    zh: repro.paragraphA.zh,
    en: repro.paragraphA.en,
  },
  {
    id: 'r4-wiki-tea-repro#paragraphB',
    source: 'v5/tools/fixtures/r4-wiki-tea-repro.json',
    label: repro.paragraphB.name,
    zh: repro.paragraphB.zh,
    en: repro.paragraphB.en,
  },
  {
    id: 'align-raw-tea-song#song',
    source: 'v5/tools/fixtures/align-raw-tea-song.json',
    label: '维基百科茶条目·宋代段 (idx 30, live capture)',
    zh: rawTeaSong.song.paragraph,
    en: rawTeaSong.song.translation,
  },
  {
    id: 'align-raw-tea-song#tribute',
    source: 'v5/tools/fixtures/align-raw-tea-song.json',
    label: '维基百科茶条目·贡茶/茶马段 (idx 31, live capture)',
    zh: rawTeaSong.tribute.paragraph,
    en: rawTeaSong.tribute.translation,
  },
  {
    id: 'align-partial-single-call#root',
    source: 'v5/tools/fixtures/align-partial-single-call.json',
    label: '唐代茶文化单句样本',
    zh: singleCall.paragraph,
    en: singleCall.translation,
  },
];

const results = pairedEntries.map((item) => {
  const zhSents = sentencePairs.splitZh(item.zh);
  const enSents = sentencePairs.splitEn(item.en);
  const paired = sentencePairs.pairSentences(item.zh, item.en);
  const zhCount = zhSents.length;
  const enCount = enSents.length;
  const pairOk = Boolean(paired.ok);
  const pairCount = Array.isArray(paired.pairs) ? paired.pairs.length : 1;
  const fallbackReason = classifyFallbackReason(item.zh, item.en, zhCount, enCount, pairOk);
  return {
    ...item,
    zhLen: item.zh.length,
    enLen: item.en.length,
    zhCount,
    enCount,
    pairOk,
    pairCount,
    fallbackReason,
    multiSentenceZh: zhCount > 1,
  };
});

const total = results.length;
const passed = results.filter((r) => r.pairOk).length;
const failed = total - passed;
const multiTotal = results.filter((r) => r.multiSentenceZh).length;
const multiPassed = results.filter((r) => r.multiSentenceZh && r.pairOk).length;
const multiPairRendered = results.filter((r) => r.pairOk && r.pairCount > 1).length;

const htmlParagraphs = [...teaHtml.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
  .map((m) => m[1].replace(/<[^>]+>/g, '').trim())
  .filter((s) => s.length >= 12);
const htmlZhCounts = htmlParagraphs.map((t) => sentencePairs.splitZh(t).length);
const partialTeaZhCounts = (partialTea.paragraphs || []).map((p) => sentencePairs.splitZh(p.text).length);

const pct = (n, d) => (d ? `${((n / d) * 100).toFixed(1)}%` : '0.0%');

const lines = [
  '# 逐句对照配对成功率统计 (`pair-success.md`)',
  '',
  `- **生成脚本**：\`v5/tools/sentence-pair-success-stats.mjs\`（SHA256: \`${sha256(fileURLToPath(import.meta.url))}\`）`,
  `- **被测模块**：\`v5/lib/sentence-pairs.js\`（SHA256: \`${sha256(path.resolve(__dirname, '../lib/sentence-pairs.js'))}\`）`,
  '- **数据边界**：仅使用 `v5/tools/fixtures/r4-wiki-tea-repro.json` 及仓库 `v5/tools/fixtures/` 中已自带官方/实测英文译文的段落；无官方英文译文的纯中文夹具标记为 `no_official_en`，不纳入配对分母，绝不臆造译文。',
  '',
  '## 一、汇总指标（官方/实测中英对照夹具分母）',
  '',
  '| 指标 | 数值 | 说明 |',
  '|---|---:|---|',
  `| 含官方/实测英文的段落总数 | ${total} | 来自 3 个 fixture 文件（见明细表） |`,
  `| \`pairOk === true\` 段数 / 占比 | ${passed} / ${total} (**${pct(passed, total)}**) | 仅 1 段单句样本通过（16 字单句） |`,
  `| \`pairOk === false\` 回退段数 / 占比 | ${failed} / ${total} (**${pct(failed, total)}**) | 全部因 \`count_mismatch\` 静默回退整段 |`,
  `| 真正拆出多句（\`pairOk && pairCount > 1\`） | ${multiPairRendered} / ${total} (**${pct(multiPairRendered, total)}**) | 4 段多句/真实长段全部回退 |`,
  `| 中文多句段（\`zhCount > 1\`）配对成功率 | ${multiPassed} / ${multiTotal} (**${pct(multiPassed, multiTotal)}**) | 全部多句真实译文 0% 通过 |`,
  '',
  '## 二、逐段实测明细',
  '',
  '| 段落 ID | 来源夹具 | 中文字符 | 英文字符 | `zhCount` | `enCount` | `pairOk` | `pairCount` | `fallbackReason` |',
  '|---|---|---:|---:|---:|---:|---:|---:|---|',
  ...results.map(
    (r) =>
      `| \`${r.id}\` | ${r.label} | ${r.zhLen} | ${r.enLen} | ${r.zhCount} | ${r.enCount} | \`${r.pairOk}\` | ${r.pairCount} | \`${r.fallbackReason ?? 'null'}\` |`
  ),
  '',
  '### 失败样本句数差异拆解',
  '',
  '- `r4-wiki-tea-repro#paragraphA`（先秦两汉段，zh=5 vs en=6）：英文出现 `<ruby>` 残留空括号句点 `Chǔn ().` 多切 1 句，且引文后角标 `." [11]` 被切到下一句开头；引号内 `。` 虽两边均切开，但因后半段失配导致整段回退。',
  '- `r4-wiki-tea-repro#paragraphB`（产量/宽卡「世界」段，zh=1 vs en=3）：译文首句含前序背景句 `As a global beverage...`，且中文单个逗号复合长句被英文译为两句 `...regions. China...`。',
  '- `align-raw-tea-song#song`（宋代茶文化段，zh=14 vs en=16）：中文第 3 句含分号 `；`（按 SPEC §3.1 不切句），英文按两句翻译；中文第 13 句长复句（`1191年……，並著《喫茶養生記》……`）英文拆成 `...bamboo whisk. He also wrote...`。',
  '- `align-raw-tea-song#tribute`（贡茶/茶马段，zh=10 vs en=11）：中文第 2 句因果长句（`……，因製作精細……`）英文在 `imprinted on the surface. Due to...` 处拆为两句。',
  '',
  '## 三、无官方英文译文夹具（`no_official_en`，不计入成功率分母）',
  '',
  '| 夹具文件 | 内容说明 | 段落/条目数 | 中文分句统计 (`splitZh`) | 状态 |',
  '|---|---|---:|---|---|',
  `| \`v5/tools/fixtures/zh-wiki-tea-trim.html\` | 维基百科「茶」裁剪正文 \`<p>\`（>=12字） | ${htmlParagraphs.length} | min=${Math.min(...htmlZhCounts)}, max=${Math.max(...htmlZhCounts)}, avg=${(htmlZhCounts.reduce((a, b) => a + b, 0) / htmlZhCounts.length).toFixed(1)} 句 | \`no_official_en\`（排除） |`,
  `| \`v5/tools/fixtures/align-partial-tea.json\` | 茶条目 8 段测试语料（其中 idx 30/31 与 song/tribute 相同） | ${(partialTea.paragraphs || []).length} | min=${Math.min(...partialTeaZhCounts)}, max=${Math.max(...partialTeaZhCounts)}, avg=${(partialTeaZhCounts.reduce((a, b) => a + b, 0) / partialTeaZhCounts.length).toFixed(1)} 句 | \`no_official_en\`（排除） |`,
  `| \`v5/tools/fixtures/seg-web-ambiguity.json\` | 分词歧义 24 句基准 | ${(segAmbiguity.sentences || []).length} | 仅分词标注，无段落译文 | \`no_official_en\`（排除） |`,
  `| \`v5/tools/fixtures/align-compact-measure.json\` | 窄卡渲染高度测量快照 | ${Object.keys(compactMeasure).length} | 仅布局指标，无全文译文 | \`no_official_en\`（排除） |`,
  '',
  '## 四、夹具校验 SHA256',
  '',
  '```tsv',
  `v5/tools/fixtures/r4-wiki-tea-repro.json\t${sha256(path.join(fixturesDir, 'r4-wiki-tea-repro.json'))}`,
  `v5/tools/fixtures/align-raw-tea-song.json\t${sha256(path.join(fixturesDir, 'align-raw-tea-song.json'))}`,
  `v5/tools/fixtures/align-partial-single-call.json\t${sha256(path.join(fixturesDir, 'align-partial-single-call.json'))}`,
  '```',
];

console.log(lines.join('\n'));
