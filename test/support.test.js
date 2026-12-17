const test = require('node:test');
const assert = require('node:assert/strict');
const { getSupportContacts, isPlaceholder, supportReply } = require('../lib/support');

test('blank and example support contacts remain unconfigured', () => {
  const contacts = getSupportContacts({
    SUPPORT_HOTLINE: '',
    SUPPORT_EMAIL: 'help@example.com'
  });
  assert.deepEqual(contacts, { hotline: '', email: '' });
  assert.equal(isPlaceholder('YOUR_SUPPORT_EMAIL'), true);
  assert.match(supportReply(contacts), /not been configured/);
  assert.doesNotMatch(supportReply(contacts), /example\.com/);
});

test('only valid non-placeholder support contacts are returned', () => {
  const contacts = getSupportContacts({
    SUPPORT_HOTLINE: '+1 202 555 0100',
    SUPPORT_EMAIL: 'parking-help@parkingkothay.test'
  });
  assert.equal(contacts.hotline, '+1 202 555 0100');
  assert.equal(contacts.email, '');
  assert.match(supportReply(contacts), /Hotline: \+1 202 555 0100/);
  assert.doesNotMatch(supportReply(contacts), /parkingkothay\.test/);
});

test('empty, patterned, and malformed phone numbers are rejected', () => {
  assert.deepEqual(getSupportContacts({ SUPPORT_HOTLINE: '0000000000' }), { hotline: '', email: '' });
  assert.deepEqual(getSupportContacts({ SUPPORT_HOTLINE: '1234567890' }), { hotline: '', email: '' });
  assert.deepEqual(getSupportContacts({ SUPPORT_HOTLINE: 'not a number' }), { hotline: '', email: '' });
});
