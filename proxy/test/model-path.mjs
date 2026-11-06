import assert from 'node:assert/strict';
import { fetchHandler } from '../src/index.js';
const glm = '@cf/zai-org/glm-4.7-flash';
const qwen = '@cf/qwen/qwen3-30b-a3b-fp8';
class MemoryKV {
  values = new Map();
  async get(key, type) { const value = this.values.get(key); return value === undefined ? null : type === 'json' ? JSON.parse(value) : value; }
  async put(key, value) { this.values.set(key, String(value)); }
}
const input = {lang:'zh', target:'en', paragraph:'李明没有买12本书。', tokens:[{id:'0', t:'李明'}]};
async function call(env, path, body) {
  const response = await fetchHandler(new Request('http://localhost' + path, {method:body ? 'POST' : 'GET', headers:{Origin:'http://localhost', 'Content-Type':'application/json', 'X-Install-Id':crypto.randomUUID()}, ...(body ? {body:JSON.stringify(body)} : {})}), env);
  return {status:response.status, body:await response.json()};
}
const cache = new MemoryKV(), models = [];
for (const configured of [undefined, qwen, glm]) {
  const env = {PROVIDER:'workers-ai', MODEL_VERSION:configured, CACHE:cache, AI:{async run(model, args) {
    models.push(model);
    return args.messages[0].content.includes('Translate the input') ? {choices:[{message:{content:'Li Ming did not buy 12 books.'}, finish_reason:'stop'}]} : {response:'{"pairs":[["0","Li Ming"]]}'};
  }}};
  const expected = configured || glm;
  assert.equal((await call(env, '/v1/health')).body.modelVersion, expected);
  const translation = await call(env, '/v1/translate', input);
  assert.equal(translation.status, 200);
  assert.equal(translation.body.cached, configured === glm);
  const aligned = await call(env, '/v1/align', {...input, translation:translation.body.translation});
  assert.equal(aligned.status, 200);
  assert.equal(aligned.body.links[0].e, 'Li Ming');
  assert.equal(aligned.body.cached, configured === glm);
}
assert.deepEqual(models, [glm, glm, qwen, qwen], 'config changes actual translate AND align model and isolates both caches');
for (const path of ['/v1/health', '/v1/translate']) {
  const invalid = await call({PROVIDER:'workers-ai', MODEL_VERSION:'display-only-label', AI:{run(){throw Error('must not call');}}}, path, path.endsWith('translate') ? input : undefined);
  assert.equal(invalid.status, 503);
  assert.equal(invalid.body.code, 'invalid_model_config');
}
for (const model of [glm, qwen]) {
  for (const fault of ['failure', 'refusal', 'truncation', 'reasoning-only']) {
    let calls = 0;
    const env = {PROVIDER:'workers-ai', MODEL_VERSION:model, CACHE:new MemoryKV(), AI:{async run(actual) {
      calls++; assert.equal(actual, model);
      if (fault === 'failure') throw Error('upstream unavailable');
      if (fault === 'refusal') return {choices:[{message:{content:'I cannot help with this request.', refusal:'policy'}, finish_reason:'stop'}]};
      if (fault === 'reasoning-only') return {choices:[{message:{content:'', reasoning_content:'Internal thought'}, finish_reason:'stop'}]};
      return {choices:[{message:{content:'Li Ming did not buy'}, finish_reason:'length'}]};
    }}};
    const result = await call(env, '/v1/translate', input);
    if (fault === 'failure' || fault === 'refusal' || fault === 'reasoning-only') assert.equal(result.status, 502, fault);
    else { assert.equal(result.body.translation, 'Li Ming did not buy'); assert.equal(calls, 2); }
    assert.equal([...env.CACHE.values.keys()].filter(key => key.startsWith('translate:')).length, 0, `${fault} must never enter cache`);
  }
}
console.log('PASS model path: real routing, health, both caches, invalid config, failure/refusal/truncation/reasoning-only');
