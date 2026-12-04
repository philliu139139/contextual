// Targeted offline test for background SSE client in proxy() (v5/background.js)
// Covers EOF handling, missing done events, and malformed data lines.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

const expectBug = process.env.EXPECT_BUG === '1';

const listeners = {}, session = {};
const event = n => ({ addListener: f => { listeners[n] = f; } });
const chrome = {
  runtime: {
    getURL: p => 'chrome-extension://test/' + p,
    onMessage: event('message'),
    onInstalled: event('installed'),
    sendMessage: async () => {},
    openOptionsPage: async () => {}
  },
  storage: {
    session: {
      get: async k => ({ [k]: session[k] }),
      set: async v => Object.assign(session, structuredClone(v)),
      remove: async k => delete session[k]
    },
    local: {
      get: async defaults => typeof defaults === 'object' ? defaults : {},
      set: async () => {}
    }
  },
  action: { onClicked: event('action') },
  sidePanel: { setOptions: async () => {}, open: async () => {} },
  tabs: { onRemoved: event('removed'), onUpdated: event('updated'), query: async () => [], create: async () => {}, sendMessage: async () => {} },
  scripting: { executeScript: async () => {} }
};

const defaultFetch = async (url) => ({
  ok: true,
  json: async () => ({})
});

const ctx = vm.createContext({
  chrome,
  importScripts: (...paths) => {
    for (const path of paths) {
      vm.runInContext(fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8'), ctx);
    }
  },
  crypto: webcrypto,
  URL,
  Intl,
  TextDecoder,
  Response,
  ReadableStream,
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  AbortSignal,
  AbortController,
  fetch: defaultFetch
});

vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), ctx);

const runProxyStream = async (sseBody, onDelta) => {
  const origFetch = ctx.fetch;
  ctx.fetch = async () => new Response(sseBody, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  });
  try {
    return await ctx.proxy(
      '/v1/translate',
      { paragraph: '测试中文段落。', lang: 'zh', target: 'en' },
      { proxyUrl: 'http://localhost:8787' },
      null,
      '123e4567-e89b-42d3-a456-426614174000',
      null,
      true,
      onDelta
    );
  } finally {
    ctx.fetch = origFetch;
  }
};

let failed = 0;
let reproducedCount = 0;

async function runCase(name, fn) {
  try {
    await fn();
    console.log('PASS', name);
  } catch (err) {
    failed++;
    console.log('FAIL', name, err.message);
  }
}

// Case (a): deltas then EOF with no done and no error
await runCase('case (a): deltas then EOF with no done and no error', async () => {
  const deltas = [];
  const sseBody = 'event: delta\ndata: {"text":"Partial translation text"}\n\n';
  if (expectBug) {
    const res = await runProxyStream(sseBody, text => deltas.push(text));
    assert.equal(res.translation, 'Partial translation text');
    assert.equal(res.mode, 'live');
    reproducedCount++;
    console.log('REPRODUCED case (a): truncated SSE stream returned partial text as success instead of rejecting');
  } else {
    await assert.rejects(
      () => runProxyStream(sseBody, text => deltas.push(text)),
      err => {
        assert.equal(err.code, 'upstream_error');
        return true;
      },
      'Expected stream ending without done to reject with upstream_error'
    );
  }
});

// Case (b): zero bytes then EOF
await runCase('case (b): zero bytes then EOF', async () => {
  const sseBody = '';
  if (expectBug) {
    const res = await runProxyStream(sseBody);
    assert.equal(res.translation, '待确认');
    assert.equal(res.mode, 'live');
    reproducedCount++;
    console.log('REPRODUCED case (b): empty SSE stream returned "待确认" as success instead of rejecting');
  } else {
    await assert.rejects(
      () => runProxyStream(sseBody),
      err => {
        assert.equal(err.code, 'upstream_error');
        return true;
      },
      'Expected empty stream without done to reject with upstream_error'
    );
  }
});

// Case (c): a malformed data line then a valid done
await runCase('case (c): a malformed data line then a valid done', async () => {
  const sseBody = 'event: delta\ndata: {"text":"Valid partial"}\n\ndata: {corrupted json\n\nevent: done\ndata: {"translation":"Valid final translation","mode":"live","provider":"workers-ai","cached":false}\n\n';
  const deltas = [];
  const res = await runProxyStream(sseBody, text => deltas.push(text));
  assert.equal(res.translation, 'Valid final translation');
  assert.equal(res.cached, false);
});

// Case (d): a malformed data line then EOF
await runCase('case (d): a malformed data line then EOF', async () => {
  const sseBody = 'data: {corrupted json\n\n';
  if (expectBug) {
    const res = await runProxyStream(sseBody);
    assert.equal(res.translation, '待确认');
    reproducedCount++;
    console.log('REPRODUCED case (d): malformed line then EOF silently succeeded with "待确认"');
  } else {
    await assert.rejects(
      () => runProxyStream(sseBody),
      err => {
        assert.equal(err.code, 'upstream_error');
        return true;
      },
      'Expected malformed data line then EOF to reject with upstream_error'
    );
  }
});

// Case (e): the normal delta + done, as a control
await runCase('case (e): normal delta + done (control)', async () => {
  const deltas = [];
  const sseBody = 'event: delta\ndata: {"text":"Hello "}\n\nevent: delta\ndata: {"text":"world"}\n\nevent: done\ndata: {"translation":"Hello world","mode":"live","provider":"workers-ai","cached":false}\n\n';
  const res = await runProxyStream(sseBody, text => deltas.push(text));
  assert.equal(res.translation, 'Hello world');
  assert.deepEqual(deltas, ['Hello ', 'Hello world']);
});

// Case (f): the existing error-event behaviour, as a control
await runCase('case (f): existing error-event behaviour (control)', async () => {
  const deltas = [];
  const sseBody = 'event: delta\ndata: {"text":"Half a translation"}\n\nevent: error\ndata: {"error":{"code":"upstream_error","message":"Incomplete translation stream"}}\n\n';
  await assert.rejects(
    () => runProxyStream(sseBody, text => deltas.push(text)),
    err => {
      assert.equal(err.code, 'upstream_error');
      return true;
    }
  );
  assert.deepEqual(deltas, ['Half a translation']);
});

await runCase('case (g): valid buffered done without newline', async () => {
  const res = await runProxyStream('data: {"text":"Half"}\n\ndata: {"translation":"Complete","cached":false}');
  assert.equal(res.translation, 'Complete');
});

if (expectBug) {
  if (reproducedCount === 3) {
    console.log('\nREPRODUCED all suspected bugs: 3 bugs reproduced in EXPECT_BUG=1 mode');
    process.exit(0);
  } else {
    console.error(`\nFailed to reproduce expected bugs (reproduced ${reproducedCount}/3)`);
    process.exit(1);
  }
} else {
  if (failed > 0) {
    console.log(`\nFAIL sse-eof-test: ${failed} case(s) failed`);
    process.exit(1);
  } else {
    console.log('\nPASS sse-eof-test: all 7 cases passed');
    process.exit(0);
  }
}
