import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTail, summarizeTail, summarizeCapture, clientHelpers } from './align-partial-stats.mjs';
import { fetchHandler } from '../../proxy/src/index.js';
import { alignParagraph, normalizePairs } from '../../proxy/src/align.js';

test('tail parses concatenated objects with braces inside strings, fails on incomplete evidence', () => {
  assert.deepEqual(parseTail(' {"value":"}\\\"{"}\n{"logs":[]} '), [{ value: '}"{' }, { logs: [] }]);
  assert.throws(() => parseTail('{"logs":[]'), /incomplete/i);
  assert.throws(() => parseTail('{} garbage'), /unexpected/i);
});

test('tail counts requests separately from log events and does not infer translate retries', () => {
  const event = (route, logs = [], status = 200) => ({
    event: { request: { method: 'POST', url: `https://example.test/v1/${route}` }, response: { status } },
    logs: logs.map(message => ({ message: [JSON.stringify({ evt: message })] }))
  });
  const report = summarizeTail([event('align', ['align_partial', 'align_partial']), event('align', [], 429), event('translate')]);
  assert.equal(report.align.partialLogEvents, 2);
  assert.equal(report.align.partialRequests, 1);
  assert.deepEqual(report.align.rate, { numerator: 1, denominator: 2, fraction: 0.5 });
  assert.equal(report.translate.truncationRetryRate, null);
});

test('capture excludes hedges from logical truncation retry counts and reports failed requests', () => {
  const calls = [{ maxTokens: 1024 }, { maxTokens: 1024 }, { maxTokens: 2048 }, { maxTokens: 2048 }];
  const report = summarizeCapture({ defaults: { translateMaxTokens: 1024, translateRetryMaxTokens: 2048 }, records: [
    { route: 'translate', status: 200, response: { mode: 'live' }, calls },
    { route: 'translate', status: 502, response: {}, calls: [{ maxTokens: 1024 }] },
    { route: 'align', status: 200, response: { mode: 'live', partial: true }, calls: [] },
    { route: 'align', status: 429, response: {}, calls: [] }
  ] });
  assert.deepEqual(report.translate.truncationRetryRate, { numerator: 1, denominator: 2, fraction: 0.5 });
  assert.equal(report.translate.retryModelCalls, 2);
  assert.equal(report.translate.primaryModelCalls, 3);
  assert.equal(report.translate.failedRequests, 1);
  assert.equal(report.align.failedRequests, 1);
  assert.equal(report.align.errorHighlights, 0);
  assert.deepEqual(report.align.livePartialRate, { numerator: 1, denominator: 1, fraction: 1 });
});

test('root cause 3 fix: proxy reanchor keeps complete content-word alignment when function words are skipped, still flags genuine reanchor_sparse', async () => {
  const paragraph = '茶在山和水之间的文化。';
  const words = ['茶', '在', '山', '和', '水', '之', '间', '的', '文化', '。'];
  const tokens = words.map((word, index) => ({ id: String(index), t: word }));
  const translation = 'Tea culture between mountains and water.';
  const raw = '{"a":"0=0;2=3;4=5;6=2;8=1"}';
  const merged = await alignParagraph({ paragraph, tokens, callOnce: async () => ({ norm: normalizePairs(raw, paragraph, tokens, translation) }) });
  assert.equal(merged.partial, false);
  assert.equal(merged.modelCalls, 1);
  const response = await fetchHandler(new Request('http://localhost/v1/align', {
    method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json', 'X-Install-Id': '00000000-0000-4000-8000-000000000001' },
    body: JSON.stringify({ paragraph, tokens, translation, lang: 'zh', target: 'en' })
  }), { PROVIDER: 'workers-ai', AI: { run: async () => ({ response: raw }) } });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.partial, false);
  assert.equal(result.chunks.failed, 0);
  assert.equal(result.chunks.diag[0].reason, null);
  assert.deepEqual(result.missing, []);
  assert.equal(result.links.filter(link => link.e).length, merged.links.filter(link => link.e).length);
});

test('root cause 1 fix: click window uses global paragraph ratio and selects the matching English sentence on mid/late clauses', () => {
  const helpers = clientHelpers();
  const paragraph = '至清代，飲茶進一步融入民間日常生活，茶館、茶樓等公共飲茶場所遍布城市及市鎮。其中以自乾隆八年起每年正月初二至初十期間在紫禁城内擇吉日舉行的「三清茶宴」較具代表性。';
  const translation = 'By the Qing dynasty, tea drinking had become further integrated into everyday life. Public tea-drinking venues such as teahouses and tea pavilions were found throughout cities and market towns. Among these, the Sanqing Tea Banquet held on an auspicious day between the second and tenth days of the first lunar month starting in the eighth year of Qianlong was representative.';
  const tokens = helpers.segment(paragraph);
  const focusQianlong = tokens.find(token => token.s === paragraph.indexOf('乾隆'));
  const winQianlong = helpers.window(paragraph, tokens, translation, String(focusQianlong.i));
  assert.ok(winQianlong.paragraph.includes('乾隆'));
  assert.match(winQianlong.translation, /Qianlong/i);

  const focusTeahouse = tokens.find(token => token.s === paragraph.indexOf('茶館'));
  const winTeahouse = helpers.window(paragraph, tokens, translation, String(focusTeahouse.i));
  assert.ok(winTeahouse.paragraph.includes('茶館'));
  assert.match(winTeahouse.translation, /teahouses/i);
});

test('root cause 2 fix: normalizePairs preserves 5-token phrase spans and intra-sentence inversions while rejecting coarse mega-blocks', async () => {
  const gongchaZh = '宋代貢茶製作蓬勃發展，尤其以福建北苑所產的龍鳳團茶最為著名。';
  const gongchaWords = ['宋代','貢茶','製作','蓬勃','發展','，','尤其','以','福建','北苑','所','產','的','龍鳳','團','茶','最為','著名','。'];
  const gongchaTokens = gongchaWords.map((t, i) => ({ id: String(i), t }));
  const gongchaEn = 'The production of tribute tea flourished during the Song Dynasty, with the dragon and phoenix cake teas from Beiyuan in Fujian being the most renowned.';
  const gongchaRaw = '{"a":"0-4=0-6;8-11=13-17;13-17=19-24"}';
  const gongchaMerged = await alignParagraph({
    paragraph: gongchaZh,
    tokens: gongchaTokens,
    callOnce: async () => ({ norm: normalizePairs(gongchaRaw, gongchaZh, gongchaTokens, gongchaEn) })
  });
  assert.equal(gongchaMerged.partial, false);
  assert.deepEqual(gongchaMerged.missing, []);

  const teaZh = '茶是以茶樹的嫩叶及芽經不同加工工序製成的茶葉，並以熱水沖泡而成的饮料。';
  const teaWords = ['茶','是','以','茶樹','的','嫩叶','及','芽','經','不同','加工','工序','製成','的','茶葉','，','並','以','熱水','沖泡','而','成','的','饮料','。'];
  const teaTokens = teaWords.map((t, i) => ({ id: String(i), t }));
  const teaEn = 'Tea is a beverage made by steeping the young leaves and buds of the tea plant, which have undergone various processing methods, in hot water.';
  const teaCalls = [
    '{"a":"0=0;3=14;5=7;7=10;8=12;9-10=13-14;11=16;13=17;14=18;18=22;19=3"}',
    '{"a":"0-2=8-10;3-7=18-22;8-9=3-4;11-12=24;13=23;14=14;15-16=5-6;17-18=1-2"}'
  ];
  const teaMerged = await alignParagraph({
    paragraph: teaZh,
    tokens: teaTokens,
    callOnce: async (span, attempt) => ({ norm: normalizePairs(teaCalls[attempt], span.text, span.tokens, teaEn) })
  });
  assert.equal(teaMerged.partial, false);
});
