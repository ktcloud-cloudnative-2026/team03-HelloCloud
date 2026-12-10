import assert from 'node:assert/strict';
import test from 'node:test';
import * as Y from 'yjs';
import { Documents, objectId } from './documents.mjs';

test('merges concurrent changes against the latest stored revision', async () => {
  const id = objectId('0123456789abcdef01234567');
  let current = { revision: 0 };
  const repo = new Documents({
    async findOne() { return current; },
    async updateOne(filter, update) {
      if (filter.revision !== current.revision) return { modifiedCount: 0 };
      current = { revision: current.revision + 1, state: update.$set.state };
      return { modifiedCount: 1 };
    },
  });
  const first = new Y.Doc(), second = new Y.Doc();
  first.getText('content').insert(0, '첫 번째');
  second.getText('content').insert(0, '두 번째');
  await Promise.all([repo.save(id, first), repo.save(id, second)]);
  const restored = new Y.Doc();
  Y.applyUpdate(restored, await repo.state(id));
  assert.match(restored.getText('content').toString(), /첫 번째/);
  assert.match(restored.getText('content').toString(), /두 번째/);
});
