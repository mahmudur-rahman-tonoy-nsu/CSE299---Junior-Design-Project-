const test = require('node:test');
const assert = require('node:assert/strict');
const { hasRoleAccess } = require('../lib/role-access');

test('only admins pass the admin user-directory role gate', () => {
  const allowedRoles = ['admin'];
  assert.equal(hasRoleAccess('admin', allowedRoles), true);
  assert.equal(hasRoleAccess('owner', allowedRoles), false);
  assert.equal(hasRoleAccess('driver', allowedRoles), false);
});

test('invalid role policies fail closed', () => {
  assert.equal(hasRoleAccess('admin', []), false);
  assert.equal(hasRoleAccess('admin', null), false);
});
