// Truncated translations (finish_reason=length / mid-sentence cut) must not be
// cached, and get one bounded retry with a higher max_tokens.
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { fetchHandler, translationLooksTruncated, DEFAULTS } from '../../proxy/src/index.js';

assert.equal(DEFAULTS.translateMaxTokens >= 1024, true, 'single-para translate max_tokens raised above 512');
assert.ok(translationLooksTruncated(
  '唐代是中國茶文化發展的重要時期。',
  'The Tang dynasty became a crucial',
  { finish_reason: 'length' }
), 'finish_reason=length is truncated');
assert.ok(translationLooksTruncated(
  '唐代是中國茶文化發展的重要時期。',
  'The Tang dynasty became a crucial',
  {}
), 'source ends with 。 but English does not → truncated');
assert.equal(translationLooksTruncated(
  '唐代是中國茶文化發展的重要時期。',
  'The Tang dynasty became a crucial period.',
  {}
), false, 'complete English sentence is not truncated');

class MemoryKV {
  values = new Map();
  async get(key, type) {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === 'json' ? JSON.parse(value) : value;
  }
  async put(key, value) { this.values.set(key, String(value)); }
}

const paragraph = '唐代是中國茶文化發展的重要時期，茶已由中國南方及部分階層的生活習慣逐漸發展成為具有廣泛社會影響力的生活文化。';
const short = 'During the Tang dynasty, tea culture became a crucial';
const full = 'During the Tang dynasty, tea culture became a crucial part of social life across China.';
let calls = 0;
const seenMax = [];
const env = {
  PROVIDER: 'workers-ai',
  MODEL_VERSION: '@cf/zai-org/glm-4.7-flash',
  PROMPT_VERSION: 'test',
  CACHE: new MemoryKV(),
  AI: {
    async run(_model, args) {
      calls++;
      seenMax.push(args.max_tokens);
      if (calls === 1) {
        return {
          response: short,
          usage: { prompt_tokens: 40, completion_tokens: args.max_tokens, neurons: 2 },
          choices: [{ finish_reason: 'length', message: { content: short } }],
          finish_reason: 'length',
        };
      }
      return {
        response: full,
        usage: { prompt_tokens: 40, completion_tokens: 30, neurons: 3 },
        choices: [{ finish_reason: 'stop', message: { content: full } }],
      };
    },
  },
};

async function translateOnce() {
  const req = new Request('http://127.0.0.1:8787/v1/translate', {
    method: 'POST',
    headers: {
      Origin: 'http://localhost:8787',
      'Content-Type': 'application/json',
      'X-Install-Id': webcrypto.randomUUID(),
      'X-Request-Id': webcrypto.randomUUID(),
    },
    body: JSON.stringify({ lang: 'zh', target: 'en', paragraph }),
  });
  const res = await fetchHandler(req, env);
  return { status: res.status, body: await res.json() };
}

const first = await translateOnce();
assert.equal(first.status, 200);
assert.equal(first.body.translation, full, 'retry replaces truncated draft');
assert.ok(calls >= 2 && calls <= 4, 'bounded: initial(+hedge) + one completion retry(+hedge), got ' + calls);
assert.ok(seenMax.some((n) => n >= DEFAULTS.translateRetryMaxTokens), 'retry uses raised max_tokens');
assert.equal([...env.CACHE.values.keys()].filter((k) => k.startsWith('translate:')).length, 1, 'completed translation is cached once');

// Truncated-after-retry must not be cached.
calls = 0;
seenMax.length = 0;
const env2 = {
  ...env,
  CACHE: new MemoryKV(),
  AI: {
    async run(_model, args) {
      calls++;
      seenMax.push(args.max_tokens);
      return {
        response: short,
        usage: { prompt_tokens: 40, completion_tokens: args.max_tokens, neurons: 1 },
        choices: [{ finish_reason: 'length', message: { content: short } }],
        finish_reason: 'length',
      };
    },
  },
};
const stuck = await (async () => {
  const req = new Request('http://127.0.0.1:8787/v1/translate', {
    method: 'POST',
    headers: {
      Origin: 'http://localhost:8787',
      'Content-Type': 'application/json',
      'X-Install-Id': webcrypto.randomUUID(),
      'X-Request-Id': webcrypto.randomUUID(),
    },
    body: JSON.stringify({ lang: 'zh', target: 'en', paragraph }),
  });
  const res = await fetchHandler(req, env2);
  return { status: res.status, body: await res.json() };
})();
assert.equal(stuck.status, 200);
assert.equal(stuck.body.translation, short);
assert.equal([...env2.CACHE.values.keys()].filter((k) => k.startsWith('translate:')).length, 0, 'still-truncated draft must not be written to KV');
console.log('PASS translate-truncation: detect, retry once, cache only complete');
