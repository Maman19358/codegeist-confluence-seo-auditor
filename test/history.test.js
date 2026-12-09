// Tests for the KVS audit history (src/history.js) — the pure logic behind
// the get-audit-history MCP tool and the record step in audit-page /
// audit-space. Uses an in-memory fake store with the same async get/set
// shape as @forge/kvs, so no Forge runtime is needed.
// Run: npm test   (node --test test/)
const test = require('node:test');
const assert = require('node:assert/strict');

const { historyKey, recordHistory, readHistory, HISTORY_MAX } = require('../src/history');

function fakeStore() {
  const map = new Map();
  return {
    get: async (key) => (map.has(key) ? map.get(key) : undefined),
    set: async (key, value) => { map.set(key, value); },
    _map: map,
  };
}

test('history key is namespaced per page', () => {
  assert.equal(historyKey('1507329'), 'audit-history:1507329');
  assert.notEqual(historyKey('1507329'), historyKey('999'));
});

test('record then read returns entries oldest-first', async () => {
  const store = fakeStore();
  assert.deepEqual(await readHistory(store, '1507329'), []);
  assert.equal(await recordHistory(store, '1507329', 50, 'Needs work'), true);
  assert.equal(await recordHistory(store, '1507329', 90, 'Excellent'), true);
  const history = await readHistory(store, '1507329');
  assert.equal(history.length, 2);
  assert.equal(history[0].score, 50);
  assert.equal(history[0].grade, 'Needs work');
  assert.equal(history[1].score, 90);
  assert.equal(history[1].grade, 'Excellent');
  assert.ok(history[0].checkedAt);
  assert.ok(!Number.isNaN(Date.parse(history[0].checkedAt)));
});

test('live sequence 50, 50, 90, 100 is preserved in order', async () => {
  // The four real audits of Test Audit Page 1507329 on 9 Dec 2026
  // (two 50s before the ADF fixes, 90 after fix 2, 100 after the page
  // was improved) must all come back from get-audit-history, in order.
  const store = fakeStore();
  for (const [score, grade] of [[50, 'Needs work'], [50, 'Needs work'], [90, 'Excellent'], [100, 'Excellent']]) {
    assert.equal(await recordHistory(store, '1507329', score, grade), true);
  }
  const history = await readHistory(store, '1507329');
  assert.deepEqual(history.map((h) => h.score), [50, 50, 90, 100]);
  assert.deepEqual(history.map((h) => h.grade), ['Needs work', 'Needs work', 'Excellent', 'Excellent']);
});

test('history is capped at HISTORY_MAX, keeping the newest', async () => {
  const store = fakeStore();
  for (let i = 1; i <= HISTORY_MAX + 5; i++) {
    await recordHistory(store, 'p1', i, 'Good');
  }
  const history = await readHistory(store, 'p1');
  assert.equal(history.length, HISTORY_MAX);
  assert.equal(history[0].score, 6); // oldest 5 dropped
  assert.equal(history[HISTORY_MAX - 1].score, HISTORY_MAX + 5);
});

test('histories of different pages do not mix', async () => {
  const store = fakeStore();
  await recordHistory(store, 'a', 80, 'Good');
  await recordHistory(store, 'b', 40, 'Poor');
  assert.deepEqual((await readHistory(store, 'a')).map((h) => h.score), [80]);
  assert.deepEqual((await readHistory(store, 'b')).map((h) => h.score), [40]);
});

test('a corrupt stored value is treated as empty, not fatal', async () => {
  const store = fakeStore();
  await store.set(historyKey('p1'), 'not-an-array');
  assert.deepEqual(await readHistory(store, 'p1'), []);
  assert.equal(await recordHistory(store, 'p1', 70, 'Good'), true);
  assert.deepEqual((await readHistory(store, 'p1')).map((h) => h.score), [70]);
});

test('storage failure never throws: record returns false, read returns []', async () => {
  const failing = {
    get: async () => { throw new Error('kvs down'); },
    set: async () => { throw new Error('kvs down'); },
  };
  assert.equal(await recordHistory(failing, 'p1', 70, 'Good'), false);
  assert.deepEqual(await readHistory(failing, 'p1'), []);
});
