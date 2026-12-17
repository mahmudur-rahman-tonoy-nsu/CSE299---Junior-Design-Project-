'use strict';

function hasRoleAccess(role, allowedRoles) {
  return Array.isArray(allowedRoles) && allowedRoles.includes(role);
}

module.exports = { hasRoleAccess };
