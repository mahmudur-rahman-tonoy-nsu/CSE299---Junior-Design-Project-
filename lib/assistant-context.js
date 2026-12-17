'use strict';

const CONVERSATION_ID = /^[a-f\d]{32}$/i;
const MAX_TURNS = 8;
const MAX_CONVERSATIONS = 1000;
const MAX_AGE_MS = 30 * 60 * 1000;

class AssistantConversationStore {
  constructor({ now = Date.now, maxAgeMs = MAX_AGE_MS, maxConversations = MAX_CONVERSATIONS } = {}) {
    this.now = now;
    this.maxAgeMs = maxAgeMs;
    this.maxConversations = maxConversations;
    this.conversations = new Map();
  }

  key(userId, conversationId) {
    return `${String(userId)}:${conversationId}`;
  }

  get(userId, conversationId) {
    this.expire();
    const key = this.key(userId, conversationId);
    const entry = this.conversations.get(key);
    if (!entry) return [];
    entry.updatedAt = this.now();
    return entry.messages.map(message => ({ ...message }));
  }

  append(userId, conversationId, role, content) {
    if (!['user', 'assistant'].includes(role) || typeof content !== 'string') {
      throw new TypeError('Invalid conversation message.');
    }
    this.expire();
    const key = this.key(userId, conversationId);
    const entry = this.conversations.get(key) || { messages: [], updatedAt: this.now() };
    entry.messages.push({ role, content: content.slice(0, 1000) });
    entry.messages = entry.messages.slice(-MAX_TURNS);
    entry.updatedAt = this.now();
    this.conversations.delete(key);
    this.conversations.set(key, entry);
    while (this.conversations.size > this.maxConversations) {
      this.conversations.delete(this.conversations.keys().next().value);
    }
  }

  clear(userId, conversationId) {
    return this.conversations.delete(this.key(userId, conversationId));
  }

  expire() {
    const cutoff = this.now() - this.maxAgeMs;
    for (const [key, entry] of this.conversations) {
      if (entry.updatedAt <= cutoff) this.conversations.delete(key);
    }
  }
}

module.exports = { AssistantConversationStore, CONVERSATION_ID };
