import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { DEFAULTS, fetchHandler } from '../../proxy/src/index.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const ratio = (numerator, denominator) => ({ numerator, denominator, fraction: denominator ? numerator / denominator : null });
const hash = value => createHash('sha256').update(value).digest('hex');

export function parseTail(text) {
  const events = [];
  let start = -1, depth = 0, quoted = false, escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (start < 0) {
      if (/\s/u.test(char)) continue;
      if (char !== '{') throw new Error(`Unexpected tail character at ${index}`);
      start = index;
    }
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) {
      events.push(JSON.parse(text.slice(start, index + 1)));
      start = -1;
    }
  }
  if (start >= 0) throw new Error('Incomplete tail JSON; refusing a partial denominator');
  return events;
}

export function summarizeTail(events) {
  const requests = route => events.filter(event => event.event?.request?.method === 'POST' && new URL(event.event.request.url).pathname === `/v1/${route}`);
  const align = requests('align'), translate = requests('translate');
  const partials = align.map(event => (event.logs || []).flatMap(log => Array.isArray(log.message) ? log.message : [log.message]).filter(message => {
    try { return JSON.parse(message).evt === 'align_partial'; } catch { return false; }
  }).length);
  return {
    events: events.length,
    truncatedTailEvents: events.filter(event => event.truncated).length,
    align: {
      requests: align.length,
      successfulHttp: align.filter(event => event.event.response?.status === 200).length,
      partialLogEvents: partials.reduce((sum, count) => sum + count, 0),
      partialRequests: partials.filter(Boolean).length,
      rate: ratio(partials.filter(Boolean).length, align.length)
    },
    translate: { requests: translate.length, truncationRetryRate: null, reason: 'Tail has no translate model-call, finish-reason or retry telemetry. HTTP counts alone cannot prove 73/134.' }
  };
}

export function summarizeCapture(capture) {
  const records = capture.records;
  const align = records.filter(record => record.route === 'align');
  const translate = records.filter(record => record.route === 'translate');
  const live = records => records.filter(record => record.status === 200 && record.response?.mode === 'live');
  const liveAlign = live(align);
  const partial = liveAlign.filter(record => record.response.partial === true);
  const retryCalls = record => record.calls.filter(call => call.maxTokens === capture.defaults.translateRetryMaxTokens);
  const retried = translate.filter(record => retryCalls(record).length);
  const reasons = {};
  for (const record of partial) for (const diagnostic of record.response.chunks?.diag || []) {
    const reason = diagnostic.reason || 'unspecified';
    reasons[reason] = (reasons[reason] || 0) + 1;
  }
  let errorHighlights = 0;
  if (capture.fixture?.paragraphs) {
    const helpers = clientHelpers();
    for (const record of liveAlign) {
      if (!record.click) continue;
      const paragraph = capture.fixture.paragraphs.find(item => item.id === record.paragraphId)?.text;
      const translated = translate.find(item => item.paragraphId === record.paragraphId)?.response?.translation;
      if (!paragraph || !translated) continue;
      const { valid } = helpers.evaluateClick(paragraph, translated, record.click, record.input, record.response);
      if (!valid) errorHighlights++;
    }
  }
  return {
    align: {
      requests: align.length, liveResponses: liveAlign.length, failedRequests: align.length - liveAlign.length,
      partialRequests: partial.length, cachedResponses: align.filter(record => record.response?.cached).length,
      errorHighlights,
      rate: ratio(partial.length, align.length), livePartialRate: ratio(partial.length, liveAlign.length), reasons
    },
    translate: {
      requests: translate.length, liveResponses: live(translate).length, failedRequests: translate.length - live(translate).length,
      cachedResponses: translate.filter(record => record.response?.cached).length,
      truncationRetryRate: ratio(retried.length, translate.length),
      primaryModelCalls: translate.flatMap(record => record.calls).filter(call => call.maxTokens === capture.defaults.translateMaxTokens).length,
      retryModelCalls: translate.flatMap(retryCalls).length,
      retryTriggerEvidence: retried.map(record => ({
        paragraphId: record.paragraphId,
        primary: record.calls.filter(call => call.maxTokens === capture.defaults.translateMaxTokens).map(call => ({ finishReason: call.finishReason ?? null, completionTokens: call.completionTokens ?? null, outputTail: call.raw?.slice(-100) ?? null }))
      }))
    }
  };
}

export function clientHelpers() {
  const background = readFileSync(`${root}background.js`, 'utf8');
  const segmentSource = background.slice(background.indexOf('function headKey('), background.indexOf('\n', background.indexOf('function lookup(')));
  const gateSource = background.slice(background.indexOf('function lightStem('), background.indexOf('function retryAlign('));
  if (!segmentSource || !gateSource) throw new Error('Background helper boundaries changed');
  const context = vm.createContext({ Intl, tradIndexCache: JSON.parse(readFileSync(`${root}data/zh-trad-index.json`, 'utf8')) });
  vm.runInContext(readFileSync(`${root}lib/zh-simplify.js`, 'utf8'), context);
  vm.runInContext(`${segmentSource}\n${gateSource}`, context);
  const dictionary = JSON.parse(readFileSync(`${root}data/zh-dict.json`, 'utf8'));
  const extra = JSON.parse(readFileSync(`${root}data/zh-extra.json`, 'utf8'));
  for (const [word, item] of Object.entries(extra)) {
    if (!dictionary[word]) dictionary[word] = [0, 0, [item.pinyin || '', item.gloss || '参考释义', '']];
  }
  return {
    segment: text => context.segment(text, dictionary),
    window: context.alignWindowForClick,
    evaluateClick(paragraph, translation, clickWord, alignInput, alignResponse) {
      const tokens = context.segment(paragraph, dictionary);
      const pos = paragraph.indexOf(clickWord);
      const focus = tokens.find(token => token.s <= pos && token.e > pos);
      if (!focus) return { highlightEn: '', valid: true };
      const enOffset = alignInput?.translation && alignInput.translation !== translation ? Math.max(0, translation.indexOf(alignInput.translation)) : 0;
      const alignTokens = alignInput?.tokens || tokens.map(token => ({ id: String(token.i), t: token.w }));
      const lexicon = {};
      for (const token of alignTokens) lexicon[token.t] = context.lookup(token.t, dictionary);
      let aligned = {
        ...alignResponse,
        links: (alignResponse?.links || []).map(link => ({
          ...link,
          span: Array.isArray(link.span) ? [link.span[0] + enOffset, link.span[1] + enOffset] : link.span
        })),
        translation
      };
      aligned = context.repairLinksWithGloss(aligned, alignTokens, lexicon, translation, String(focus.i));
      const state = { status: 'ok', alignmentReady: true, partial: Boolean(aligned.partial), translation, tokens, links: aligned.links, lexicon };
      const entry = context.lookup(focus.w, dictionary);
      context.sanitizeFocusLink(state, focus.i, entry, focus.w);
      const { highlightEn } = context.wordHighlight(state, focus.i, entry, focus.w);
      const valid = !highlightEn || Boolean(context.glossOverlapHighlight(highlightEn, entry, focus.w));
      return { highlightEn, valid };
    }
  };
}

async function captureLive(output) {
  const stack = execFileSync('/workspace/p0-step0-fixtures/devstack.sh', ['status'], { encoding: 'utf8', timeout: 60000 });
  if (!/^8787: real\s*\|/m.test(stack)) throw new Error('8787 is not real; stop and let the executor repair the stack');
  const fixtureText = readFileSync(new URL('./fixtures/align-partial-tea.json', import.meta.url), 'utf8');
  const fixture = JSON.parse(fixtureText);
  const base = process.env.STATS_MODEL_BASE || 'http://127.0.0.1:3426/v1';
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/v1$/.test(base)) throw new Error('Only a local model gateway is allowed');
  const model = process.env.STATS_MODEL || 'inception/mercury-3';
  const capture = {
    schema: 1, startedAt: new Date().toISOString(), node: process.version,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd: root }).trim(),
    mode: 'in-process real-model proxy harness; single-paragraph cold translation; ten ordered click windows',
    model, base, stack, defaults: DEFAULTS, fixture, fixtureSha256: hash(fixtureText),
    sourceSha256: Object.fromEntries(['background.js', '../proxy/src/index.js', '../proxy/src/align.js', 'data/zh-dict.json', 'data/zh-extra.json', 'data/zh-trad-index.json', 'lib/zh-simplify.js'].map(file => [file, hash(readFileSync(`${root}${file}`))])),
    records: [], skippedClicks: []
  };
  const store = new Map();
  const env = {
    PROVIDER: 'openai', OPENAI_BASE_URL: base, OPENAI_MODEL: model, MODEL_VERSION: model, PROMPT_VERSION: 'p1-c-stats',
    CACHE: { async get(key, type) { const value = store.get(key) ?? null; return value && type === 'json' ? JSON.parse(value) : value; }, async put(key, value) { store.set(key, String(value)); } }
  };
  const helpers = clientHelpers();
  const context = new AsyncLocalStorage();
  const originalFetch = globalThis.fetch;
  const pending = [];
  const save = () => writeFileSync(output, JSON.stringify({ ...capture, summary: summarizeCapture(capture) }, null, 2) + '\n');
  globalThis.fetch = (url, options) => {
    const operation = (async () => {
      const request = JSON.parse(options.body);
      const call = { maxTokens: request.max_tokens, input: JSON.parse(request.messages[1].content), startedAt: new Date().toISOString() };
      context.getStore().calls.push(call);
      try {
        const response = await originalFetch(url, options);
        call.status = response.status;
        if (response.ok) {
          const payload = await response.clone().json();
          call.finishReason = payload.choices?.[0]?.finish_reason ?? null;
          call.completionTokens = payload.usage?.completion_tokens ?? null;
          call.raw = payload.choices?.[0]?.message?.content ?? '';
        }
        return response;
      } catch (error) {
        call.error = error.name;
        throw error;
      } finally { call.finishedAt = new Date().toISOString(); }
    })();
    pending.push(operation);
    return operation;
  };
  const installId = randomUUID();
  async function request(route, paragraphId, input, click = null) {
    const record = { route, paragraphId, click, input, calls: [] };
    capture.records.push(record);
    const response = await context.run(record, () => fetchHandler(new Request(`http://localhost/v1/${route}`, {
      method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json', 'X-Install-Id': installId },
      body: JSON.stringify({ lang: 'zh', target: 'en', ...input })
    }), env));
    record.status = response.status;
    record.response = await response.json();
    save();
    console.error(`${route} ${paragraphId}${click ? ` ${click}` : ''}: HTTP ${record.status}, calls=${record.calls.length}, partial=${record.response.partial ?? 'n/a'}`);
    return record.response;
  }
  try {
    const translations = new Map();
    for (const item of fixture.paragraphs) translations.set(item.id, await request('translate', item.id, { paragraph: item.text }));
    for (const click of fixture.clicks) {
      const paragraph = fixture.paragraphs.find(item => item.id === click.paragraphId).text;
      const translated = translations.get(click.paragraphId);
      if (translated.mode !== 'live' || !translated.translation || translated.translation === '待确认') {
        capture.skippedClicks.push(click);
        continue;
      }
      const tokens = helpers.segment(paragraph);
      const position = paragraph.indexOf(click.word);
      const focus = tokens.find(token => token.s <= position && token.e > position);
      if (!focus) throw new Error(`Click word not found: ${click.word}`);
      const window = helpers.window(paragraph, tokens, translated.translation, String(focus.i));
      const input = window ? { paragraph: window.paragraph, tokens: window.tokens, translation: window.translation } : { paragraph, tokens: tokens.map(token => ({ id: String(token.i), t: token.w })), translation: translated.translation };
      await request('align', click.paragraphId, input, click.word);
    }
  } finally {
    await Promise.allSettled(pending);
    globalThis.fetch = originalFetch;
    capture.finishedAt = new Date().toISOString();
    save();
  }
  console.log(JSON.stringify(summarizeCapture(capture), null, 2));
}

async function main() {
  const [mode, file] = process.argv.slice(2);
  if (!file || !['tail', 'report', 'live'].includes(mode)) throw new Error('Usage: node v5/tools/align-partial-stats.mjs tail <tail.json> | report <capture.json> | live <output.json>');
  if (mode === 'live') return captureLive(file);
  const text = readFileSync(file, 'utf8');
  const summary = mode === 'tail' ? summarizeTail(parseTail(text)) : summarizeCapture(JSON.parse(text));
  console.log(JSON.stringify({ sourceSha256: hash(text), ...summary }, null, 2));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
