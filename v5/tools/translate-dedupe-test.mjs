import assert from 'node:assert/strict';
import vm from 'node:vm';
import { harness } from './scheduler-test.mjs';
const identity = {docId:'doc', paragraphId:'paragraph', hash:'hash'};
{
  const run = harness();
  const first = run.enqueue('background', '相同段落', 1, identity);
  await run.advance(50);
  const duplicate = run.enqueue('visible', '相同段落', 1, identity);
  const results = await run.drain([first, duplicate]);
  assert.equal(run.calls.length, 1, 'in-flight identical translate sends one POST');
  assert.deepEqual(results[0], results[1]);
  await run.drain([run.enqueue('visible', '相同段落', 1, identity)]);
  assert.equal(run.calls.length, 2, 'settled work is removed from in-flight map');
}
{
  const run = harness({mode:'upstream', latency:1});
  const results = await run.drain([run.enqueue('visible', '失败', 1, identity).catch(error => error), run.enqueue('visible', '失败', 1, identity).catch(error => error)]);
  assert.equal(run.calls.length, 3, 'duplicates share one bounded retry sequence');
  assert.equal(results[0].code, 'upstream_error');
  assert.equal(results[1].code, 'upstream_error');
  assert.equal(vm.runInContext('inflightTranslations.size', run.ctx), 0);
}
{
  const run = harness({latency:1});
  await run.drain([run.enqueue('visible', '隔离', 1, identity), run.enqueue('visible', '隔离', 2, identity), run.enqueue('visible', '隔离', 1, {...identity, docId:'new'}), run.enqueue('visible', '隔离', 1, {...identity, hash:'changed'})]);
  assert.equal(run.calls.length, 4, 'tab, document and content revisions remain isolated');
}
{
  const run = harness({latency:10000});
  const prefetch = Array.from({length:30}, (_, index) => run.enqueue('background', '预取'+index, 1, {...identity, paragraphId:String(index)}));
  await run.advance(100);
  const viewport = run.enqueue('visible', '视口', 1, identity, {kind:'align', translation:'Viewport'});
  await run.advance(500);
  assert.ok(run.calls.some(call => call.payload.translation === 'Viewport'), 'viewport align starts during sustained prefetch');
  await run.drain([...prefetch, viewport]);
}
for (const debug of [false, true]) {
  const run = harness({latency:10, debug});
  await run.drain([run.enqueue('visible', '计时', 1, identity)]);
  assert.equal(run.logs.length, debug ? 1 : 0, 'translate diagnostics obey debug flag');
  if (debug) {
    const timing = JSON.parse(run.logs[0][1]);
    assert.equal(timing.endpoint, '/v1/translate');
    assert.equal(timing.requestMs, 10);
    assert.ok(timing.queueWaitMs >= 0);
    assert.equal(timing.renderMs, null, 'background cannot observe page paint');
    assert.ok(!JSON.stringify(timing).includes('计时'), 'diagnostics exclude page text');
  }
}
console.log('PASS translate dedupe, isolation, retries, cleanup, prefetch fairness and debug timing');
