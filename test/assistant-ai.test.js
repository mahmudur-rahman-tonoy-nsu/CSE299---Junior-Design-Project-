const test = require('node:test');
const assert = require('node:assert/strict');
const { generateGuidanceReply, redactAiText } = require('../lib/assistant-ai');

test('AI request receives minimal redacted context and keeps the key in its header', async () => {
  let url;
  let options;
  const reply = await generateGuidanceReply({
    apiKey: 'server-only-key',
    model: 'test-model',
    history: [
      { role: 'assistant', content: 'Private booking details are not needed.' },
      { role: 'user', content: 'Find parking for driver@example.com at +880 1712345678; PK-ABC-1234' }
    ],
    question: 'My email is driver@example.com and phone is +880 1712345678',
    verifiedGuidance: 'Use the app booking screen.',
    fetchImpl: async (target, requestOptions) => {
      url = target;
      options = requestOptions;
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'Open the booking screen.' }] } }] })
      };
    }
  });
  assert.equal(reply, 'Open the booking screen.');
  assert.match(url, /test-model/);
  assert.equal(options.headers['x-goog-api-key'], 'server-only-key');
  const body = JSON.parse(options.body);
  const prompt = body.contents[0].parts[0].text;
  assert.doesNotMatch(prompt, /server-only-key|driver@example\.com|1712345678|PK-ABC-1234/);
  assert.equal(body.contents[0].role, 'user');
});

test('AI provider HTTP, network, and empty-response errors are surfaced for fallback handling', async () => {
  const input = {
    apiKey: 'server-only-key',
    history: [],
    question: 'unknown',
    verifiedGuidance: 'Ask a clarifying question.'
  };
  await assert.rejects(
    generateGuidanceReply({ ...input, fetchImpl: async () => ({ ok: false, status: 503 }) }),
    /HTTP 503/
  );
  await assert.rejects(
    generateGuidanceReply({ ...input, fetchImpl: async () => { throw new Error('network down'); } }),
    /network down/
  );
  await assert.rejects(
    generateGuidanceReply({ ...input, fetchImpl: async () => ({ ok: true, json: async () => ({ candidates: [] }) }) }),
    /empty response/
  );
});

test('AI text redaction removes email, phone, and booking references', () => {
  const safe = redactAiText('Contact driver@example.org, call +880 1712345678, reference PK-ABC-1234.');
  assert.doesNotMatch(safe, /driver@example\.org|1712345678|PK-ABC-1234/);
  assert.match(safe, /omitted/);
});
