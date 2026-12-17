function ownerCanCreateListing(user) {
  return user?.role !== 'owner' || Boolean(String(user.phone || '').trim());
}

function normalizeOwnerPhone(value) {
  return String(value || '').trim().slice(0, 40);
}

module.exports = { ownerCanCreateListing, normalizeOwnerPhone };
