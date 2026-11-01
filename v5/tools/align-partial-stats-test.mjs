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
  assert.deepEqual(report.align.livePartialRate, { numerator: 1, denominator: 1, fraction: 1 });
});

test('diagnosis: proxy reanchor reclassifies complete content-word alignment as partial', async () => {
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
  assert.equal(result.partial, true);
  assert.equal(result.chunks.diag[0].reason, 'reanchor_sparse');
  assert.deepEqual(result.missing, []);
  assert.equal(result.links.filter(link => link.e).length, merged.links.filter(link => link.e).length);
});

test('diagnosis: click window uses focus-local ratio and selects the wrong English sentence on later clauses', () => {
  const helpers = clientHelpers();
  const paragraph = '至清代，飲茶進一步融入民間日常生活，茶館、茶樓等公共飲茶場所遍布城市及市鎮。其中以自乾隆八年起每年正月初二至初十期間在紫禁城内擇吉日舉行的「三清茶宴」較具代表性。';
  const translation = 'By the Qing dynasty, tea drinking had become further integrated into everyday life. Public tea-drinking venues such as teahouses and tea pavilions were found throughout cities and market towns. Among these, the Sanqing Tea Banquet held on an auspicious day between the second and tenth days of the first lunar month starting in the eighth year of Qianlong was representative.';
  const tokens = helpers.segment(paragraph);
  const focus = tokens.find(token => token.s === paragraph.indexOf('乾隆'));
  const window = helpers.window(paragraph, tokens, translation, String(focus.i));
  assert.ok(window.paragraph.includes('乾隆'));
  assert.ok(!/Qianlong/i.test(window.translation));
});
