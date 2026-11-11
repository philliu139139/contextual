// Pending viewport ids must not stay as blank 「本段处理中」 rows once a real
// paragraph with the same docOrder is known. Numeric equality matters: 0.1+0.2
// stringifies differently from "0.3" but is the same order.
import assert from 'node:assert/strict';
import { harness } from './streaming-integ-harness.mjs';

const bg = harness();
bg.run('dictionary=async()=>({茶:[1,800,["cha2","tea",""]]});');

const snap = await bg.send({
  type: 'VIEWPORT_SNAPSHOT',
  docId: 'doc-pending',
  snapshotId: 1,
  visible: ['pending:0.3', 'pending:1', 'pending:2'],
  docOrders: { 'pending:0.3': 0.3, 'pending:1': 1, 'pending:2': 2 },
  total: 3,
});
assert.equal(snap.ok, true);

const hung = bg.send({
  type: 'PARAGRAPH_REQUEST',
  docId: 'doc-pending',
  paragraphId: 'real-a',
  docOrder: 0.1 + 0.2,
  hash: 'a'.repeat(64),
  paragraph: '茶叶起源于中国南方。',
  priority: 'visible',
});
await bg.advance(400);
const visible = JSON.parse(bg.run('JSON.stringify(docs.get(1).viewport.visible)'));
assert.deepEqual(visible, ['real-a', 'pending:1', 'pending:2']);
assert.equal(visible.includes('pending:0.3'), false);
const inflight = JSON.parse(bg.run('JSON.stringify(docs.get(1).cards.paragraphs.map(g=>[g.paragraphId,g.status]))'));
assert.deepEqual(inflight, [['real-a', 'loading']]);

const both = await bg.send({
  type: 'VIEWPORT_SNAPSHOT',
  docId: 'doc-pending',
  snapshotId: 2,
  visible: ['pending:0', 'real-b', 'pending:4'],
  docOrders: { 'pending:0': 0, 'real-b': 0, 'pending:4': 4 },
  total: 3,
});
assert.equal(both.ok, true);
const groups = JSON.parse(bg.run('JSON.stringify(docs.get(1).cards.paragraphs.map(g=>[g.paragraphId,g.status]))'));
assert.deepEqual(groups.filter(([id]) => String(id).startsWith('pending:')), []);
assert.equal(groups.some(([id]) => id === 'real-b'), false, 'a viewport id with no request and no paragraph is not a blank processing card');

hung.catch(() => {});
console.log('PASS pending placeholders collapse onto the real paragraph');
