import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getStatus, loadCachedStatuses, replaceStatuses, patchStatuses } from '../status-store.js';

// 本物と同じく非同期で、値をコピーして受け渡す chrome.storage.local。
function fakeStorage(data) {
  return {
    get: (keys, cb) => setImmediate(() => cb(structuredClone(
      Object.fromEntries(keys.filter(k => k in data).map(k => [k, data[k]]))
    ))),
    set: (items, cb) => setImmediate(() => {
      Object.assign(data, structuredClone(items));
      cb();
    })
  };
}

describe('status store', () => {
  let data;

  beforeEach(async () => {
    data = {};
    globalThis.chrome = { storage: { local: fakeStorage(data) } };
    await loadCachedStatuses();
  });

  afterEach(() => {
    delete globalThis.chrome;
  });

  it('reports whether the cache has anything to show', async () => {
    assert.equal(await loadCachedStatuses(), false);
    data.cachedStatuses = {};
    assert.equal(await loadCachedStatuses(), false);
    data.cachedStatuses = { a: { isOn: true } };
    assert.equal(await loadCachedStatuses(), true);
    assert.deepEqual(getStatus('a'), { isOn: true });
  });

  it('replaces both the current statuses and the cache', async () => {
    await replaceStatuses({ a: { isOn: true }, b: { isOn: true } });
    await replaceStatuses({ a: { isOn: false } });
    assert.deepEqual(getStatus('a'), { isOn: false });
    assert.equal(getStatus('b'), undefined);
    assert.deepEqual(data.cachedStatuses, { a: { isOn: false } });
  });

  it('merges a patch for several ids and keeps the other fields', async () => {
    await replaceStatuses({ a: { isOn: true, temp: '26' }, b: { isOn: true, temp: '20' } });
    await patchStatuses({ a: { isOn: false }, b: { isOn: false } });
    const expected = { a: { isOn: false, temp: '26' }, b: { isOn: false, temp: '20' } };
    assert.deepEqual({ a: getStatus('a'), b: getStatus('b') }, expected);
    assert.deepEqual(data.cachedStatuses, expected);
  });

  it('does not cache a partial status for an id that was never fetched', async () => {
    await patchStatuses({ a: { isOn: true } });
    assert.deepEqual(getStatus('a'), { isOn: true });
    assert.equal(data.cachedStatuses, undefined);

    await replaceStatuses({ b: { isOn: true } });
    await patchStatuses({ a: { isOn: true } });
    assert.deepEqual(data.cachedStatuses, { b: { isOn: true } });
  });
});
