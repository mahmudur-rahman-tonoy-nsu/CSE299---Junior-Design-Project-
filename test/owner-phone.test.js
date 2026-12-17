const test = require('node:test');
const assert = require('node:assert/strict');
const { ownerCanCreateListing, normalizeOwnerPhone } = require('../lib/owner-phone');

test('owner listing access requires a non-blank phone number', () => {
  assert.equal(ownerCanCreateListing({ role: 'owner', phone: '' }), false);
  assert.equal(ownerCanCreateListing({ role: 'owner', phone: '   ' }), false);
  assert.equal(ownerCanCreateListing({ role: 'owner', phone: '+880 1700 000000' }), true);
  assert.equal(ownerCanCreateListing({ role: 'driver' }), true);
});

test('owner phone values are trimmed and bounded', () => {
  assert.equal(normalizeOwnerPhone('  01700000000  '), '01700000000');
  assert.equal(normalizeOwnerPhone('x'.repeat(50)).length, 40);
});
