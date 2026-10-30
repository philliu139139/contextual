// End-to-end (no Chrome): background segment → translate → sentence-window align → gloss → highlightEn
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.E2E_PROXY_PORT || 8797);
const ORIGIN = 'http://127.0.0.1';

const dict = JSON.parse(fs.readFileSync(path.join(root, 'data/zh-dict.json'), 'utf8'));
const trad = JSON.parse(fs.readFileSync(path.join(root, 'data/zh-trad-index.json'), 'utf8'));
const simpSrc = fs.readFileSync(path.join(root, 'lib/zh-simplify.js'), 'utf8');
const bg = fs.readFileSync(path.join(root, 'background.js'), 'utf8');

function extract(name) {
  const m = bg.match(new RegExp(`function ${name}\\([^{]*\\)\\{`));
  assert.ok(m, name);
  let i = m.index + m[0].length - 1, d = 0;
  for (; i < bg.length; i++) {
    if (bg[i] === '{') d++;
    else if (bg[i] === '}') { d--; if (!d) return bg.slice(m.index, i + 1); }
  }
  throw new Error('unclosed ' + name);
}

const ctx = { tradIndexCache: trad, console };
vm.runInNewContext(simpSrc + '\nthis.ZX_SIMPLIFY=ZX_SIMPLIFY;', ctx);
const names = ['headKey','segment','lookup','zhSentenceBounds','enSentenceBounds','alignWindowForClick','mergeAlignLinks','highlightUseful','glossAnchors','locateGlossSpan','repairLinksWithGloss','wordHighlight'];
vm.runInNewContext(names.map(extract).join('\n') + `;Object.assign(this,{${names.join(',')}});`, ctx);

const PARA = {
  gongcha: '宋代貢茶製作蓬勃發展，尤其以福建北苑所產的龍鳳團茶最為著名。貢茶以蒸青、研磨、壓模等工序製成餅狀，並在茶餅上印製龍鳳等圖案，因製作精細及產量有限而極為珍貴。部分貢茶餅的表面會以膏脂處理，《茶錄》稱「餅茶多以珍膏油其面」。北宋丁謂、蔡襄等人曾參與或改進貢茶製作，使北苑貢茶成為宋代宮廷茶品的代表。茶馬貿易亦在宋代進一步制度化。朝廷利用茶葉與西北、西南地區的馬匹及其他物資進行交換，並逐步加強官方管理。熙寧、元豐年間茶馬制度逐漸完善，1082年設置茶馬司，負責相關茶馬貿易及政務。茶馬貿易既具有軍事及經濟意義，亦促進了不同地區之間的物資及文化交流。隨著宋代茶馬貿易制度的發展，茶葉輸往青藏高原的規模進一步擴大。四川、雲南等產茶區通往藏區的多條商貿路線亦逐漸發展，後世統稱為茶馬古道。',
  chaguan: '宋代茶文化在唐代基礎上進一步發展。宋代茶葉主要分為片茶和散茶。片茶多經蒸製、研磨及壓製成形，其中建州、南劍州（武夷山東南面）等地的高級餅茶還須在蒸製後研磨；散茶則不經壓製成餅，分布於多個產茶地區。主流飲茶方式則由唐代的煎茶法逐漸轉向點茶法。飲用時先將茶餅碾成茶末，再置於茶盞中注入沸水，以茶筅擊拂，使茶末與水充分混合並形成泡沫。點茶技藝亦促成鬥茶風氣，參與者比較茶湯的色澤、泡沫及持久程度。《茶錄》等宋代茶書對點茶方法及評茶標準均有詳細記述。鬥茶在福建等產茶地區尤為盛行，後來亦流行於士大夫及其他社會階層。茶坊、茶館及茶樓亦成為宋代城市生活的一部分。臨安、汴京等大城市的茶坊兼具飲茶、社交及娛樂功能。范仲淹《和章岷從事鬥茶歌》、歐陽修《大明水記》、蘇軾《啜茶帖》及陸游《雪後煎茶》等作品，均記錄了宋代文人對茶事的重視。',
  qianlong: '至清代，飲茶進一步融入民間日常生活，茶館、茶樓等公共飲茶場所遍布城市及市鎮，茶館接待不同階層人士，其功能亦不僅限於飲茶，在部分地區更成為民眾社交、休閒及獲取資訊的重要場所。清代宮廷亦延續及發展源自唐代的茶宴傳統，其中以自乾隆八年起每年正月初二至初十期間在紫禁城內擇吉日舉行的「三清茶宴」較具代表性，乾隆帝以梅花、佛手、松籽配製三清茶，並以雪水烹茶，與群臣品飲及聯句賦詩，具有宮廷雅集及君臣酬酢的性質。清代茶葉生產及貿易進一步發展，地方名茶種類增加，飲茶方式大體延續明代以散茶沖泡、清飲為主的傳統。茶具亦更加多樣，蓋碗（三才碗）、茶壺、茶杯及茶托等廣泛使用，景德鎮瓷器及宜興紫砂器均得到發展；粉彩、琺瑯彩等清代陶瓷工藝亦被應用於茶具製作，進一步豐富了中國茶具的藝術形式。'
};

function hdr() {
  return { 'content-type': 'application/json', origin: ORIGIN, 'x-install-id': crypto.randomUUID(), 'x-request-id': crypto.randomUUID() };
}
async function post(pathName, body) {
  const r = await fetch(`http://127.0.0.1:${PORT}${pathName}`, { method: 'POST', headers: hdr(), body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${pathName} ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

function lexiconFor(tokens) {
  const lex = {};
  for (const t of tokens) {
    const entry = ctx.lookup(t.w, dict);
    if (entry) lex[t.w] = entry;
  }
  return lex;
}

function resolveClick(tokens, needle, preferChar) {
  // Prefer compound headword (貢茶) even if tester asks for 茶 inside it.
  if (needle === '茶' || preferChar === '茶') {
    const compound = tokens.find((t) => t.w === '貢茶');
    if (compound) return compound;
  }
  const exact = tokens.filter((t) => t.w === needle);
  return exact[0] || null;
}

const results = {};
for (const [name, paragraph] of Object.entries(PARA)) {
  const tokens = ctx.segment(paragraph, dict);
  assert.ok(tokens.some((t) => t.w === '貢茶') || name !== 'gongcha', 'gongcha must segment 貢茶');
  const tokenPayload = tokens.map((t) => ({ id: String(t.i), t: t.w }));
  const tr = await post('/v1/translate', { lang: 'zh', target: 'en', paragraph, tokens: tokenPayload });
  const translation = tr.translation;
  assert.ok(translation && translation !== '待确认', name + ' translation');
  const lexicon = lexiconFor(tokens);
  const clicks = name === 'gongcha' ? [['貢茶', '貢茶'], ['茶', '貢茶']] : name === 'chaguan' ? [['茶館', '茶館']] : [['乾隆', '乾隆'], ['茶館', '茶館']];
  const paraLinks = [];
  results[name] = { translationLen: translation.length, clicks: {} };
  for (const [needle, expectWord] of clicks) {
    const tok = resolveClick(tokens, needle, needle);
    assert.ok(tok, `${name} missing token for ${needle}; got ${tokens.slice(0, 8).map((t) => t.w).join('|')}`);
    assert.equal(tok.w, expectWord, `${name} click ${needle} should resolve headword ${expectWord}, got ${tok.w}`);
    const win = ctx.alignWindowForClick(paragraph, tokens, translation, tok.i);
    assert.ok(win, 'window');
    fs.writeFileSync(`/tmp/e2e-${name}-${expectWord}-req.json`, JSON.stringify({ paragraph: win.paragraph, tokens: win.tokens, translation: win.translation }, null, 2));
    const al = await post('/v1/align', { lang: 'zh', target: 'en', paragraph: win.paragraph, tokens: win.tokens, translation: win.translation });
    fs.writeFileSync(`/tmp/e2e-${name}-${expectWord}-res.json`, JSON.stringify(al, null, 2));
    let aligned = {
      links: (al.links || []).map((l) => {
        const span = Array.isArray(l.span) ? [l.span[0] + (win.enOffset || 0), l.span[1] + (win.enOffset || 0)] : l.span;
        return { ...l, span };
      }),
      translation
    };
    aligned = ctx.repairLinksWithGloss(aligned, win.tokens.map((t) => ({ id: t.id, t: t.t })), lexicon, translation, String(tok.i));
    const merged = ctx.mergeAlignLinks(paraLinks, aligned.links);
    paraLinks.splice(0, paraLinks.length, ...merged);
    const fakeP = { links: paraLinks, translation };
    const hl = ctx.wordHighlight(fakeP, tok.i);
    results[name].clicks[`${needle}→${expectWord}`] = {
      headword: tok.w,
      tokenId: tok.i,
      highlightEn: hl.highlightEn,
      span: hl.highlightSpan,
      winChars: win.paragraph.length,
      winTokens: win.tokens.length,
      modelCalls: al.usage?.modelCalls,
      partial: al.partial
    };
    console.log(name, needle, '→', expectWord, 'hl=', JSON.stringify(hl.highlightEn?.slice?.(0, 60)), 'calls', al.usage?.modelCalls, 'win', win.tokens.length);
  }
}

// Assertions on highlight quality
const gong = results.gongcha.clicks['茶→貢茶'] || results.gongcha.clicks['貢茶→貢茶'];
assert.ok(gong, 'gongcha click');
assert.match(String(gong.highlightEn), /tribute\s+tea/i, `貢茶 highlight should be tribute tea, got ${gong.highlightEn}`);
assert.ok(!/\bwas\b/i.test(gong.highlightEn), `貢茶 must not keep trailing was: ${gong.highlightEn}`);

const cha = results.chaguan.clicks['茶館→茶館'];
assert.ok(cha?.highlightEn, '茶館 must have highlight');
assert.match(String(cha.highlightEn), /tea\s*houses?|teahouses?/i, `茶館 highlight, got ${cha.highlightEn}`);

const ql = results.qianlong.clicks['乾隆→乾隆'];
assert.ok(ql?.highlightEn, '乾隆 must have highlight');
assert.match(String(ql.highlightEn), /Qianlong|Qian Long|Chien-lung|乾隆/i, `乾隆 highlight, got ${ql.highlightEn}`);
assert.ok(!/teahouse|tea-drinking venues/i.test(ql.highlightEn), `乾隆 must not be teahouse clause: ${ql.highlightEn}`);

const qlTea = results.qianlong.clicks['茶館→茶館'];
assert.ok(qlTea?.highlightEn, 'Qing 茶館 highlight');
assert.match(String(qlTea.highlightEn), /teahouses?|tea\s*houses?|tea-drinking/i, `Qing 茶館, got ${qlTea.highlightEn}`);

fs.writeFileSync('/tmp/e2e-click-highlight-results.json', JSON.stringify(results, null, 2));
console.log('PASS e2e-click-highlight');
console.log(JSON.stringify(results, null, 2));
