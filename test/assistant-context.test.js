const test = require('node:test');
const assert = require('node:assert/strict');
const { AssistantConversationStore, CONVERSATION_ID } = require('../lib/assistant-context');

test('conversation history is scoped by user and opaque conversation ID', () => {
  const store = new AssistantConversationStore();
  const id = 'a'.repeat(32);
  store.append('driver-1', id, 'user', 'Find parking nearby');
  store.append('driver-1', id, 'assistant', 'Which vehicle and time?');
  assert.equal(store.get('driver-1', id).length, 2);
  assert.deepEqual(store.get('driver-2', id), []);
  assert.deepEqual(store.get('driver-1', 'b'.repeat(32)), []);
});

test('conversation context is bounded, expires, and can be cleared', () => {
  let now = 1000;
  const store = new AssistantConversationStore({ now: () => now, maxAgeMs: 100, maxConversations: 2 });
  const first = '1'.repeat(32);
  store.append('driver', first, 'user', 'message 0');
  for (let index = 1; index < 10; index += 1) store.append('driver', first, 'user', `message ${index}`);
  assert.equal(store.get('driver', first).length, 8);
  assert.equal(store.get('driver', first)[0].content, 'message 2');
  assert.equal(store.clear('driver', first), true);
  assert.deepEqual(store.get('driver', first), []);
  store.append('driver', first, 'user', 'expires');
  now += 101;
  assert.deepEqual(store.get('driver', first), []);
});

test('conversation IDs require random hexadecimal tokens', () => {
  assert.equal(CONVERSATION_ID.test('a'.repeat(32)), true);
  assert.equal(CONVERSATION_ID.test('x'.repeat(32)), false);
  assert.equal(CONVERSATION_ID.test('a'.repeat(31)), false);
});
