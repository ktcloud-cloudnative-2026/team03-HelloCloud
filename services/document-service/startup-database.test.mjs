import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoServerError, MongoServerSelectionError } from 'mongodb';
import { connectStartupDatabase } from './startup-database.mjs';

test('connects when MongoDB becomes available after a startup failure', async (t) => {
  const connect = t.mock.fn(async () => {});
  connect.mock.mockImplementationOnce(async () => {
    throw new MongoServerSelectionError('starting', {});
  });
  const wait = t.mock.fn(async () => {});
  await connectStartupDatabase({ connect }, wait);
  assert.equal(connect.mock.callCount(), 2);
  assert.deepEqual(wait.mock.calls.map(({ arguments: args }) => args), [[5000]]);
});

test('stops retrying when MongoDB remains unavailable', async (t) => {
  const failure = new MongoServerSelectionError('unavailable', {});
  const connect = t.mock.fn(async () => { throw failure; });
  const wait = t.mock.fn(async () => {});
  await assert.rejects(connectStartupDatabase({ connect }, wait), (error) => error === failure);
  assert.equal(connect.mock.callCount(), 12);
  assert.equal(wait.mock.callCount(), 11);
});

test('does not retry MongoDB authentication errors', async (t) => {
  const failure = new MongoServerError({ message: 'authentication failed', code: 18 });
  const connect = t.mock.fn(async () => { throw failure; });
  const wait = t.mock.fn(async () => {});
  await assert.rejects(connectStartupDatabase({ connect }, wait), (error) => error === failure);
  assert.equal(connect.mock.callCount(), 1);
  assert.equal(wait.mock.callCount(), 0);
});
