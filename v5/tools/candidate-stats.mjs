#!/usr/bin/env node

/**
 * candidate-stats.mjs - 语境通 / zh-ext v5 候选词规模统计与复算工具
 *
 * 功能：
 * 1. 词典词头全量统计：从现有词表 (zh-dict.json 及运行时合并 zh-extra.json) 统计：
 *    - HSK 各级数量 (HSK 1..6 及 7 级/7–9带，明确保留 HSK 1–2，严禁过滤)
 *    - freqRank <= COMMON_FREQ_MAX 的常用词数量 (默认 5000，标为占位/未签字，支持 CLI 参数覆盖)
 *    - 二者并集去重候选词规模 (|HSK ∪ Common|) 及结构拆解
 *    - 常用词阈值敏感度分析 (1k, 2k, 3k, 5k, 8k, 10k, 15k 对照)
 * 2. 真实语料复核统计：对 v5/tools/fixtures/ 既有 6 组中文样本复算分段候选词表现
 * 3. 产物输出与可复现自验：输出 JSON 与纯文本报告，并计算数据源及脚本自身的 SHA256
 *
 * 约束声明：
 * - COMMON_FREQ_MAX = 5000 明确标注为「占位/未签字」，不可视为产品决定。
 * - 本脚本统计数据及比例仅供量化对账与评估基线，非任何最终产品设计拍板。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(SCRIPT_PATH);

export function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

export function findRepoRoot(startDir = SCRIPT_DIR) {
  let cur = path.resolve(startDir);
  while (cur && cur !== path.dirname(cur)) {
    if (fs.existsSync(path.join(cur, 'v5/data/zh-dict.json'))) {
      return cur;
    }
    cur = path.dirname(cur);
  }
  if (fs.existsSync(path.resolve('v5/data/zh-dict.json'))) {
    return path.resolve('.');
  }
  return '/workspace/zh-ext-wt/streaming-qa-eof-cancel-integ';
}

export function analyzeDictionary(dict, commonFreqMax, label) {
  const hskCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  let totalEntries = 0;
  let totalHsk = 0;
  let freqQualifyingTotal = 0;
  let hskIntersection = 0;
  let commonOnly = 0;
  let hskOnly = 0;
  let highFreqNonHsk = 0;
  let zeroFreqNonHsk = 0;

  for (const [, row] of Object.entries(dict)) {
    totalEntries++;
    const hsk = Array.isArray(row) ? (row[0] || 0) : (row?.hsk || 0);
    const freq = Array.isArray(row) ? (row[1] || 0) : (row?.freqRank || 0);

    const isHsk = hsk > 0;
    const isFreq = freq > 0 && freq <= commonFreqMax;

    if (isHsk) {
      totalHsk++;
      if (hskCounts[hsk] !== undefined) hskCounts[hsk]++;
      else hskCounts[hsk] = (hskCounts[hsk] || 0) + 1;
    }

    if (isFreq) {
      freqQualifyingTotal++;
    }

    if (isHsk && isFreq) {
      hskIntersection++;
    } else if (isHsk && !isFreq) {
      hskOnly++;
    } else if (!isHsk && isFreq) {
      commonOnly++;
    } else {
      if (freq === 0) zeroFreqNonHsk++;
      else highFreqNonHsk++;
    }
  }

  const unionTotal = totalHsk + commonOnly;
  const outsideUnionTotal = highFreqNonHsk + zeroFreqNonHsk;

  return {
    label,
    totalEntries,
    hskTotal: totalHsk,
    hskByLevel: hskCounts,
    freqRankQualifyingTotal: freqQualifyingTotal,
    hskIntersection,
    commonOnly,
    hskOnly,
    unionTotal,
    outsideUnionTotal,
    highFreqNonHsk,
    zeroFreqNonHsk,
    rates: {
      hskOfTotal: totalEntries ? totalHsk / totalEntries : 0,
      commonOnlyOfTotal: totalEntries ? commonOnly / totalEntries : 0,
      unionOfTotal: totalEntries ? unionTotal / totalEntries : 0,
      hskOfUnion: unionTotal ? totalHsk / unionTotal : 0,
      commonOnlyOfUnion: unionTotal ? commonOnly / unionTotal : 0,
      intersectionOfFreq: freqQualifyingTotal ? hskIntersection / freqQualifyingTotal : 0
    }
  };
}

export function runSensitivitySweep(dict, thresholds) {
  let totalHsk = 0;
  for (const [, row] of Object.entries(dict)) {
    const hsk = Array.isArray(row) ? (row[0] || 0) : 0;
    if (hsk > 0) totalHsk++;
  }
  return thresholds.map(max => {
    let commonOnly = 0;
    let intersection = 0;
    for (const [, row] of Object.entries(dict)) {
      const hsk = Array.isArray(row) ? (row[0] || 0) : 0;
      const freq = Array.isArray(row) ? (row[1] || 0) : 0;
      if (freq > 0 && freq <= max) {
        if (hsk > 0) intersection++;
        else commonOnly++;
      }
    }
    const union = totalHsk + commonOnly;
    return {
      commonFreqMax: max,
      isDefaultPlaceholder: max === 5000,
      status: max === 5000 ? '默认占位/未签字' : '敏感度对照',
      totalFreqQualifying: commonOnly + intersection,
      hskIntersection: intersection,
      commonOnly,
      unionTotal: union,
      relativeIncreaseOverPureHsk: totalHsk ? (commonOnly / totalHsk) : 0
    };
  });
}

export function runFixtureAnalysis(repoRoot, fullDict, tradIndex, commonFreqMax) {
  const context = vm.createContext({
    Intl,
    tradIndexCache: tradIndex,
    ZX_CEDICT: { cleanGloss: g => [String(g || '')] }
  });
  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'v5/lib/zh-simplify.js'), 'utf8'), context);
  const bgSrc = fs.readFileSync(path.join(repoRoot, 'v5/background.js'), 'utf8');
  const funcsSrc = bgSrc.slice(bgSrc.indexOf('function headKey('), bgSrc.indexOf('function proxyError('));
  vm.runInContext(funcsSrc, context);
  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'v5/lib/paragraph-cards.js'), 'utf8'), context);

  function stripHtml(html) {
    return html
      .replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, '')
      .replace(/<span[^>]*class="[^"]*noprint[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const wikiHtml = fs.readFileSync(path.join(repoRoot, 'v5/tools/fixtures/zh-wiki-tea-trim.html'), 'utf8');
  const wikiParas = [...wikiHtml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => stripHtml(m[1])).filter(Boolean);
  const partialTea = JSON.parse(fs.readFileSync(path.join(repoRoot, 'v5/tools/fixtures/align-partial-tea.json'), 'utf8')).paragraphs.map(p => p.text);
  const singleCall = [JSON.parse(fs.readFileSync(path.join(repoRoot, 'v5/tools/fixtures/align-partial-single-call.json'), 'utf8')).paragraph];
  const rawTeaObj = JSON.parse(fs.readFileSync(path.join(repoRoot, 'v5/tools/fixtures/align-raw-tea-song.json'), 'utf8'));
  const rawTea = Object.values(rawTeaObj).map(v => v?.paragraph).filter(Boolean);
  const segWeb = JSON.parse(fs.readFileSync(path.join(repoRoot, 'v5/tools/fixtures/seg-web-ambiguity.json'), 'utf8')).sentences.map(s => s.join(''));
  const compactMeasure = JSON.parse(fs.readFileSync(path.join(repoRoot, 'v5/tools/fixtures/align-compact-measure.json'), 'utf8')).map(x => x.preview).filter(Boolean);

  const datasets = [
    { name: 'zh-wiki-tea-trim.html (<p>)', file: 'v5/tools/fixtures/zh-wiki-tea-trim.html', paras: wikiParas },
    { name: 'align-partial-tea.json', file: 'v5/tools/fixtures/align-partial-tea.json', paras: partialTea },
    { name: 'align-raw-tea-song.json', file: 'v5/tools/fixtures/align-raw-tea-song.json', paras: rawTea },
    { name: 'align-partial-single-call.json', file: 'v5/tools/fixtures/align-partial-single-call.json', paras: singleCall },
    { name: 'seg-web-ambiguity.json', file: 'v5/tools/fixtures/seg-web-ambiguity.json', paras: segWeb },
    { name: 'align-compact-measure.json (preview)', file: 'v5/tools/fixtures/align-compact-measure.json', paras: compactMeasure }
  ];

  const results = [];
  for (const ds of datasets) {
    let hanTokTotal = 0;
    let uniqPerParaTotal = 0;
    let hskTotal = 0;
    let commonTotal = 0;

    for (let i = 0; i < ds.paras.length; i++) {
      const text = ds.paras[i];
      context.__text = text;
      context.__dict = fullDict;
      const tokens = vm.runInContext('segment(__text, __dict)', context);
      const hanTokens = tokens.filter(t => /\p{Script=Han}/u.test(t.w));
      const uniqWords = [...new Set(hanTokens.map(t => t.w))];
      const lexicon = Object.fromEntries(uniqWords.map(w => [w, vm.runInContext(`lookup(${JSON.stringify(w)}, __dict)`, context)]));

      context.__tokens = tokens;
      context.__lexicon = lexicon;
      const cards = vm.runInContext(`ZX_PARAGRAPH_CARDS.buildParagraphCards(__tokens, ${i}, "p${i}", { lexicon: __lexicon, commonFreqMax: ${commonFreqMax} })`, context);

      const hskW = cards.words.filter(w => w.level === 'hsk');
      const cW = cards.words.filter(w => w.level === 'common');

      hanTokTotal += hanTokens.length;
      uniqPerParaTotal += uniqWords.length;
      hskTotal += hskW.length;
      commonTotal += cW.length;
    }

    const unionTotal = hskTotal + commonTotal;
    results.push({
      name: ds.name,
      file: ds.file,
      parasCount: ds.paras.length,
      hanTokensCount: hanTokTotal,
      uniqueWordsPerParaSum: uniqPerParaTotal,
      hskCandidates: hskTotal,
      commonCandidates: commonTotal,
      unionCandidates: unionTotal,
      avgCandidatesPerPara: ds.paras.length ? Number((unionTotal / ds.paras.length).toFixed(1)) : 0
    });
  }

  return results;
}

export function formatTextReport(data) {
  const m = data.metadata;
  const r = m.rules;
  const wb = data.wordlistStats.dictionaryBase;
  const wm = data.wordlistStats.dictionaryRuntimeMerged;
  const sweep = data.sensitivityAnalysis;
  const fixtures = data.fixtureStats || [];

  const lines = [];
  lines.push('================================================================================');
  lines.push('语境通 / zh-ext v5 候选词规模统计复算报告 (Candidate Stats)');
  lines.push('================================================================================');
  lines.push('');
  lines.push('【一、执行元数据与产物信息】');
  lines.push(`- 执行命令: ${m.command}`);
  lines.push(`- 运行时间: ${m.generatedAt}`);
  lines.push(`- 脚本路径: ${m.script.path}`);
  lines.push(`- 脚本 SHA256: ${m.script.sha256}`);
  lines.push(`- 输出 JSON 路径: ${m.outputFiles.json}`);
  lines.push(`- 输出 文本 路径: ${m.outputFiles.txt}`);
  lines.push(`- 输出 SHA256 路径: ${m.outputFiles.sha256}`);
  lines.push('');
  lines.push('【二、数据源清单与文件 SHA256】');
  for (const ds of m.dataSources) {
    const extra = ds.entriesCount !== undefined ? ` (条目数: ${ds.entriesCount.toLocaleString()})` : '';
    lines.push(`- [${ds.role}] ${ds.path}${extra}`);
    lines.push(`  SHA256: ${ds.sha256}`);
  }
  lines.push('');
  lines.push('【三、统计规则说明与约束声明】');
  lines.push(`1. COMMON_FREQ_MAX 阈值规则:`);
  lines.push(`   - 当前采用值: ${r.commonFreqMax} (${r.commonFreqMaxStatus})`);
  lines.push(`   - 参数覆盖说明: ${r.overrideOption}`);
  lines.push(`2. HSK 各级判定与保留策略:`);
  lines.push(`   - HSK 1–2 保留政策: ${r.filterPolicy}`);
  lines.push(`   - HSK 级别说明: HSK 1..6 对应既有 1–6 级；HSK 7 对应 HSK 3.0 的 7–9 高等词带`);
  lines.push(`3. 分类判定与去重公式:`);
  lines.push(`   - 判定优先序: ${r.classificationPrecedence}`);
  lines.push(`   - 并集去重公式: ${r.unionDeduplicationFormula}`);
  lines.push(`4. 约束与免责声明:`);
  lines.push(`   - ${r.disclaimer}`);
  lines.push('');
  lines.push('【四、全量词表词头分布统计 (zh-dict.json)】');
  lines.push('--------------------------------------------------------------------------------');
  lines.push(`4.1 词表词头总体规模:`);
  lines.push(`  - 基础词典词头总数 (zh-dict.json): ${wb.totalEntries.toLocaleString()}`);
  lines.push(`  - 运行时合并词头总数 (zh-dict + zh-extra): ${wm.totalEntries.toLocaleString()}`);
  lines.push(`    (说明: zh-extra 新增 1,299 条网络流行语词条，hsk=0, freqRank=0，不改变候选词集合)`);
  lines.push('');
  lines.push(`4.2 HSK 各级数量分布 (严格不过滤 HSK 1–2):`);
  lines.push('  等级         词头数量       占 HSK 比例     占总词头比例');
  lines.push('  ---------------------------------------------------------');
  for (let lvl = 1; lvl <= 6; lvl++) {
    const cnt = wb.hskByLevel[lvl] || 0;
    const hRate = ((cnt / wb.hskTotal) * 100).toFixed(2);
    const tRate = ((cnt / wb.totalEntries) * 100).toFixed(2);
    lines.push(`  HSK ${lvl}       ${cnt.toString().padStart(8)}       ${hRate.padStart(8)}%      ${tRate.padStart(8)}%`);
  }
  const hsk7Cnt = wb.hskByLevel[7] || 0;
  const hsk7HRate = ((hsk7Cnt / wb.hskTotal) * 100).toFixed(2);
  const hsk7TRate = ((hsk7Cnt / wb.totalEntries) * 100).toFixed(2);
  lines.push(`  HSK 7 (7-9)  ${hsk7Cnt.toString().padStart(8)}       ${hsk7HRate.padStart(8)}%      ${hsk7TRate.padStart(8)}%`);
  lines.push('  ---------------------------------------------------------');
  lines.push(`  HSK 合计     ${wb.hskTotal.toString().padStart(8)}        100.00%      ${((wb.hskTotal / wb.totalEntries) * 100).toFixed(2).padStart(8)}%`);
  lines.push('');
  const freqStatusLabel = r.commonFreqMax === 5000 ? '占位/未签字' : '参数覆盖测试值 (默认占位 5000 未签字)';
  lines.push(`4.3 常用词 (freqRank <= ${r.commonFreqMax} [${freqStatusLabel}]) 规模分布:`);
  lines.push(`  - 词频排名达标词头总数 (0 < freqRank <= ${r.commonFreqMax}): ${wb.freqRankQualifyingTotal.toLocaleString()}`);
  lines.push(`    * 与 HSK 重叠 (交集 HSK ∩ Common): ${wb.hskIntersection.toLocaleString()} (${((wb.hskIntersection / wb.freqRankQualifyingTotal) * 100).toFixed(2)}%)`);
  lines.push(`    * 纯常用词 (Common \\ HSK, hsk=0): ${wb.commonOnly.toLocaleString()} (${((wb.commonOnly / wb.freqRankQualifyingTotal) * 100).toFixed(2)}%)`);
  lines.push('');
  lines.push(`4.4 二者并集去重结果 (HSK ∪ Common):`);
  lines.push('  分类                        词头数量       占并集比例     占总词头比例');
  lines.push('  -----------------------------------------------------------------------');
  const hskOfUnion = ((wb.hskTotal / wb.unionTotal) * 100).toFixed(2);
  const hskOfTotal = ((wb.hskTotal / wb.totalEntries) * 100).toFixed(2);
  lines.push(`  HSK 候选 (level='hsk')      ${wb.hskTotal.toString().padStart(8)}       ${hskOfUnion.padStart(8)}%      ${hskOfTotal.padStart(8)}%`);
  lines.push(`    其中 HSK 且高频 (交集)      ${wb.hskIntersection.toString().padStart(8)}       ${((wb.hskIntersection / wb.unionTotal) * 100).toFixed(2).padStart(8)}%      ${((wb.hskIntersection / wb.totalEntries) * 100).toFixed(2).padStart(8)}%`);
  lines.push(`    其中仅 HSK (无高频排名)     ${wb.hskOnly.toString().padStart(8)}       ${((wb.hskOnly / wb.unionTotal) * 100).toFixed(2).padStart(8)}%      ${((wb.hskOnly / wb.totalEntries) * 100).toFixed(2).padStart(8)}%`);
  const cOfUnion = ((wb.commonOnly / wb.unionTotal) * 100).toFixed(2);
  const cOfTotal = ((wb.commonOnly / wb.totalEntries) * 100).toFixed(2);
  lines.push(`  常用词候选 (level='common')   ${wb.commonOnly.toString().padStart(8)}       ${cOfUnion.padStart(8)}%      ${cOfTotal.padStart(8)}%`);
  lines.push('  -----------------------------------------------------------------------');
  lines.push(`  并集去重总候选词数           ${wb.unionTotal.toString().padStart(8)}        100.00%      ${((wb.unionTotal / wb.totalEntries) * 100).toFixed(2).padStart(8)}%`);
  lines.push('');
  lines.push(`4.5 并集外未入选词头分布:`);
  lines.push(`  - 非 HSK 且频次排名 > ${r.commonFreqMax}: ${wb.highFreqNonHsk.toLocaleString()} (${((wb.highFreqNonHsk / wb.totalEntries) * 100).toFixed(2)}%)`);
  lines.push(`  - 非 HSK 且缺词频 (freqRank=0):`);
  lines.push(`    * zh-dict.json 基础: ${wb.zeroFreqNonHsk.toLocaleString()} (${((wb.zeroFreqNonHsk / wb.totalEntries) * 100).toFixed(4)}%)`);
  lines.push(`    * 合并 zh-extra.json 后: ${wm.zeroFreqNonHsk.toLocaleString()} (${((wm.zeroFreqNonHsk / wm.totalEntries) * 100).toFixed(2)}%)`);
  lines.push(`  - 未入选词头合计 (zh-dict.json): ${wb.outsideUnionTotal.toLocaleString()} (${((wb.outsideUnionTotal / wb.totalEntries) * 100).toFixed(2)}%)`);
  lines.push(`  - 未入选词头合计 (合并 zh-extra): ${wm.outsideUnionTotal.toLocaleString()} (${((wm.outsideUnionTotal / wm.totalEntries) * 100).toFixed(2)}%)`);
  lines.push('');
  lines.push('【五、COMMON_FREQ_MAX 阈值敏感度分析 (占位/未签字对比)】');
  lines.push('--------------------------------------------------------------------------------');
  lines.push('  阈值          达标词频数   与HSK交集   纯常用词(hsk=0)   并集候选总数   相对纯HSK增量   状态说明');
  lines.push('  --------------------------------------------------------------------------------------------');
  for (const s of sweep) {
    const isDef = s.isDefaultPlaceholder ? ' [默认占位]' : '';
    const label = `${s.commonFreqMax.toLocaleString()}${isDef}`;
    const rel = `+${(s.relativeIncreaseOverPureHsk * 100).toFixed(2)}%`;
    lines.push(`  ${label.padEnd(14)} ${s.totalFreqQualifying.toString().padStart(8)}   ${s.hskIntersection.toString().padStart(8)}   ${s.commonOnly.toString().padStart(12)}   ${s.unionTotal.toString().padStart(11)}   ${rel.padStart(11)}   ${s.status}`);
  }
  lines.push('  (注: 敏感度分析仅作为数值范围对照，所有阈值均未作为产品决定签字)');
  lines.push('');
  if (fixtures.length > 0) {
    lines.push('【六、语料样本 (v5/tools/fixtures) 复核实测统计】');
    lines.push('--------------------------------------------------------------------------------');
    lines.push('  Fixture 样本                           段/句数  汉字Token  段去重词  HSK候选  常用候选  并集候选  段均候选');
    lines.push('  --------------------------------------------------------------------------------------------------');
    let sumParas = 0, sumHan = 0, sumUniq = 0, sumHsk = 0, sumCommon = 0, sumUnion = 0;
    for (const f of fixtures) {
      sumParas += f.parasCount;
      sumHan += f.hanTokensCount;
      sumUniq += f.uniqueWordsPerParaSum;
      sumHsk += f.hskCandidates;
      sumCommon += f.commonCandidates;
      sumUnion += f.unionCandidates;
      lines.push(`  ${f.name.padEnd(38)} ${f.parasCount.toString().padStart(6)}   ${f.hanTokensCount.toString().padStart(8)}   ${f.uniqueWordsPerParaSum.toString().padStart(7)}   ${f.hskCandidates.toString().padStart(6)}   ${f.commonCandidates.toString().padStart(6)}   ${f.unionCandidates.toString().padStart(6)}   ${f.avgCandidatesPerPara.toFixed(1).padStart(7)}`);
    }
    lines.push('  --------------------------------------------------------------------------------------------------');
    const totalAvg = sumParas ? (sumUnion / sumParas).toFixed(1) : '0.0';
    lines.push(`  样本合计                                ${sumParas.toString().padStart(6)}   ${sumHan.toString().padStart(8)}   ${sumUniq.toString().padStart(7)}   ${sumHsk.toString().padStart(6)}   ${sumCommon.toString().padStart(6)}   ${sumUnion.toString().padStart(6)}   ${totalAvg.padStart(7)}`);
    lines.push('');
  }
  lines.push('================================================================================');
  lines.push('【报告结束】');

  return lines.join('\n') + '\n';
}

export async function runCandidateStats(options = {}) {
  const repoRoot = options.repoRoot || findRepoRoot();
  const commonFreqMax = options.commonFreqMax || 5000;
  const outDir = options.outDir || path.join(repoRoot, 'logs/display-reconciliation-20261108/unit5-20261110');
  const runFixtures = options.runFixtures !== false;

  // File paths
  const dictPath = path.join(repoRoot, 'v5/data/zh-dict.json');
  const extraPath = path.join(repoRoot, 'v5/data/zh-extra.json');
  const tradIndexPath = path.join(repoRoot, 'v5/data/zh-trad-index.json');
  const cardsLibPath = path.join(repoRoot, 'v5/lib/paragraph-cards.js');
  const simplifyLibPath = path.join(repoRoot, 'v5/lib/zh-simplify.js');

  // Load dictionaries
  const dictRaw = fs.readFileSync(dictPath, 'utf8');
  const extraRaw = fs.readFileSync(extraPath, 'utf8');
  const tradIndexRaw = fs.readFileSync(tradIndexPath, 'utf8');

  const dict = JSON.parse(dictRaw);
  const extra = JSON.parse(extraRaw);
  const tradIndex = JSON.parse(tradIndexRaw);

  const fullDict = { ...dict };
  for (const [w, ex] of Object.entries(extra)) {
    if (!fullDict[w]) fullDict[w] = [0, 0, [ex.pinyin || '', ex.gloss || '参考释义', '']];
  }

  // Calculate hashes
  const dataSources = [
    {
      role: 'primary_dictionary',
      path: path.relative(repoRoot, dictPath),
      sha256: sha256Buffer(dictRaw),
      entriesCount: Object.keys(dict).length
    },
    {
      role: 'runtime_extra_dictionary',
      path: path.relative(repoRoot, extraPath),
      sha256: sha256Buffer(extraRaw),
      entriesCount: Object.keys(extra).length
    },
    {
      role: 'traditional_simplified_index',
      path: path.relative(repoRoot, tradIndexPath),
      sha256: sha256Buffer(tradIndexRaw),
      entriesCount: Object.keys(tradIndex).length
    },
    {
      role: 'classification_logic',
      path: path.relative(repoRoot, cardsLibPath),
      sha256: sha256File(cardsLibPath)
    },
    {
      role: 'character_simplify_logic',
      path: path.relative(repoRoot, simplifyLibPath),
      sha256: sha256File(simplifyLibPath)
    }
  ];

  const fixtureFiles = [
    'v5/tools/fixtures/align-compact-measure.json',
    'v5/tools/fixtures/align-partial-single-call.json',
    'v5/tools/fixtures/align-partial-tea.json',
    'v5/tools/fixtures/align-raw-tea-song.json',
    'v5/tools/fixtures/seg-web-ambiguity.json',
    'v5/tools/fixtures/zh-wiki-tea-trim.html'
  ];
  for (const ff of fixtureFiles) {
    const fullP = path.join(repoRoot, ff);
    if (fs.existsSync(fullP)) {
      dataSources.push({
        role: 'sample_fixture',
        path: ff,
        sha256: sha256File(fullP)
      });
    }
  }

  // Compute wordlist statistics
  const wb = analyzeDictionary(dict, commonFreqMax, 'zh-dict.json (Base Dictionary)');
  const wm = analyzeDictionary(fullDict, commonFreqMax, 'zh-dict.json + zh-extra.json (Runtime Merged Dictionary)');

  // Compute sensitivity sweep
  const sensitivitySweep = runSensitivitySweep(dict, [1000, 2000, 3000, 5000, 8000, 10000, 15000]);

  // Compute fixture stats if enabled
  let fixtureStats = [];
  if (runFixtures) {
    fixtureStats = runFixtureAnalysis(repoRoot, fullDict, tradIndex, commonFreqMax);
  }

  // Script hash
  const scriptContent = fs.readFileSync(SCRIPT_PATH);
  const scriptSha256 = sha256Buffer(scriptContent);

  const command = `node ${path.relative(repoRoot, SCRIPT_PATH)}${commonFreqMax !== 5000 ? ` --common-freq-max=${commonFreqMax}` : ''}`;

  const jsonOutPath = path.join(outDir, 'candidate-stats.json');
  const txtOutPath = path.join(outDir, 'candidate-stats.txt');
  const shaOutPath = path.join(outDir, 'candidate-stats.sha256');

  const payload = {
    metadata: {
      generatedAt: new Date().toISOString(),
      command,
      script: {
        path: path.relative(repoRoot, SCRIPT_PATH),
        sha256: scriptSha256
      },
      outputFiles: {
        json: jsonOutPath,
        txt: txtOutPath,
        sha256: shaOutPath
      },
      dataSources,
      rules: {
        commonFreqMax,
        commonFreqMaxStatus: commonFreqMax === 5000
          ? '占位/未签字 (tentative placeholder, unsigned, not a product decision)'
          : '参数覆盖测试值 (由默认值 5000 [占位/未签字] 覆盖，非产品决定)',
        overrideOption: '可通过 --common-freq-max=<数字> 或 COMMON_FREQ_MAX 环境变量覆盖',
        filterHsk1And2: false,
        filterPolicy: '保留全部 HSK 1–2 基础词，严禁过滤 HSK 1–2',
        classificationPrecedence: "hsk > 0 优先判定为 'hsk'；hsk === 0 且 0 < freqRank <= COMMON_FREQ_MAX 判定为 'common'；其余为 null",
        unionDeduplicationFormula: 'union = hskSet ∪ commonSet = totalHsk + (freqRank <= COMMON_FREQ_MAX 且 hsk === 0)',
        disclaimer: '本统计结果、比例分布及阈值仅为客观量化评估与对账基线，未作为任何产品决定签字或拍板。'
      }
    },
    wordlistStats: {
      dictionaryBase: wb,
      dictionaryRuntimeMerged: wm
    },
    sensitivityAnalysis: sensitivitySweep,
    fixtureStats
  };

  const textReport = formatTextReport(payload);

  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  if (!options.txtOnly) {
    fs.writeFileSync(jsonOutPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  }
  if (!options.jsonOnly) {
    fs.writeFileSync(txtOutPath, textReport, 'utf8');
  }

  // Write sha256 file
  const shaLines = [
    `# candidate-stats.mjs 脚本与产物 SHA256 校验清单`,
    `# 生成时间: ${payload.metadata.generatedAt}`,
    `${scriptSha256}  ${path.relative(repoRoot, SCRIPT_PATH)}`
  ];
  if (fs.existsSync(jsonOutPath)) shaLines.push(`${sha256File(jsonOutPath)}  candidate-stats.json`);
  if (fs.existsSync(txtOutPath)) shaLines.push(`${sha256File(txtOutPath)}  candidate-stats.txt`);
  fs.writeFileSync(shaOutPath, shaLines.join('\n') + '\n', 'utf8');

  return { payload, textReport, jsonOutPath, txtOutPath, shaOutPath, scriptSha256 };
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  let commonFreqMax = 5000;
  let outDir = null;
  let runFixtures = true;
  let jsonOnly = false;
  let txtOnly = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--common-freq-max=')) {
      commonFreqMax = Number(a.split('=')[1]);
    } else if (a === '--common-freq-max' || a === '-m') {
      commonFreqMax = Number(args[++i]);
    } else if (a.startsWith('--out-dir=')) {
      outDir = a.split('=')[1];
    } else if (a === '--out-dir' || a === '-o') {
      outDir = args[++i];
    } else if (a === '--no-fixtures') {
      runFixtures = false;
    } else if (a === '--json-only') {
      jsonOnly = true;
    } else if (a === '--txt-only') {
      txtOnly = true;
    } else if (a === '--help' || a === '-h') {
      console.log(`用法: node v5/tools/candidate-stats.mjs [选项]

选项:
  --common-freq-max=<N>, -m <N>   常用词最高频率排名阈值 (默认 5000，注: 占位/未签字)
  --out-dir=<目录>, -o <目录>     产物输出目录 (默认 /workspace/zh-ext-design/logs/display-reconciliation-20261108/unit5-20261110)
  --no-fixtures                   仅统计全量词表，跳过 fixtures 语料样本统计
  --json-only                     仅写入 candidate-stats.json
  --txt-only                      仅写入 candidate-stats.txt
  --help, -h                      显示本帮助信息
`);
      process.exit(0);
    } else if (/^\d+$/.test(a)) {
      commonFreqMax = Number(a);
    }
  }

  if (process.env.COMMON_FREQ_MAX && !args.some(a => a.includes('common-freq-max') || a === '-m')) {
    const envVal = Number(process.env.COMMON_FREQ_MAX);
    if (Number.isFinite(envVal) && envVal > 0) commonFreqMax = envVal;
  }

  if (!Number.isFinite(commonFreqMax) || commonFreqMax <= 0) {
    throw new Error(`无效的 commonFreqMax 参数: ${commonFreqMax}，必须为正整数`);
  }

  return { commonFreqMax: Math.trunc(commonFreqMax), outDir, runFixtures, jsonOnly, txtOnly };
}

async function main() {
  const cli = parseCliArgs(process.argv);
  const repoRoot = findRepoRoot();
  const targetOutDir = cli.outDir || '/workspace/zh-ext-design/logs/display-reconciliation-20261108/unit5-20261110';

  console.log(`[candidate-stats] 开始计算候选词规模统计...`);
  console.log(`[candidate-stats] 根目录: ${repoRoot}`);
  console.log(`[candidate-stats] COMMON_FREQ_MAX: ${cli.commonFreqMax} (注: 默认 5000 为占位/未签字)`);
  console.log(`[candidate-stats] 输出目录: ${targetOutDir}`);

  const res = await runCandidateStats({
    repoRoot,
    commonFreqMax: cli.commonFreqMax,
    outDir: targetOutDir,
    runFixtures: cli.runFixtures,
    jsonOnly: cli.jsonOnly,
    txtOnly: cli.txtOnly
  });

  console.log(`[candidate-stats] 计算完成！`);
  console.log(`[candidate-stats] 脚本 SHA256: ${res.scriptSha256}`);
  console.log(`[candidate-stats] 词典词头总数: ${res.payload.wordlistStats.dictionaryBase.totalEntries.toLocaleString()}`);
  console.log(`[candidate-stats] HSK 候选词数 (不过滤 1-2): ${res.payload.wordlistStats.dictionaryBase.hskTotal.toLocaleString()}`);
  console.log(`[candidate-stats] 常用词达标数 (freqRank <= ${cli.commonFreqMax}): ${res.payload.wordlistStats.dictionaryBase.freqRankQualifyingTotal.toLocaleString()}`);
  console.log(`[candidate-stats] 纯常用词数 (hsk=0): ${res.payload.wordlistStats.dictionaryBase.commonOnly.toLocaleString()}`);
  console.log(`[candidate-stats] 并集去重总候选数: ${res.payload.wordlistStats.dictionaryBase.unionTotal.toLocaleString()}`);
  console.log(`[candidate-stats] 输出文件已就绪:`);
  console.log(`  - JSON:   ${res.jsonOutPath}`);
  console.log(`  - TXT:    ${res.txtOutPath}`);
  console.log(`  - SHA256: ${res.shaOutPath}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(err => {
    console.error(`[candidate-stats] 执行失败:`, err);
    process.exitCode = 1;
  });
}
