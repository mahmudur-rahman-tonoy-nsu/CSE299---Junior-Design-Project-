'use strict';

function isPlaceholder(value) {
  const text = String(value || '').trim().toLowerCase();
  return !text || /(?:placeholder|example(?:\.[a-z]+)?|\.test\b|\.invalid\b|your[-_\s]|replace[-_\s]|change[-_\s]|todo|n\/a|xxx)/i.test(text);
}

function getSupportContacts(env = process.env) {
  const rawHotline = String(env.SUPPORT_HOTLINE || '').trim();
  const rawEmail = String(env.SUPPORT_EMAIL || '').trim();
  const hotlineDigits = rawHotline.replace(/\D/g, '');
  const hotline = !isPlaceholder(rawHotline) && /^[+()\d.\-\s]{6,32}$/.test(rawHotline) &&
    hotlineDigits.length >= 6 && !/^0+$/.test(hotlineDigits) && !/^123456/.test(hotlineDigits) &&
    !/^(\d)\1+$/.test(hotlineDigits) ? rawHotline : '';
  const email = !isPlaceholder(rawEmail) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)
    ? rawEmail : '';
  return { hotline, email };
}

function supportReply(contacts) {
  const details = [];
  if (contacts.hotline) details.push(`Hotline: ${contacts.hotline}`);
  if (contacts.email) details.push(`Email: ${contacts.email}`);
  if (!details.length) {
    return 'Support contact details have not been configured by the project owner. For account access, open Profile or sign in again; for a booking, check My Bookings. Do not send passwords, payment-card details, or one-time codes in chat.';
  }
  return `You can contact the configured Parking Kothay support ${details.join(' · ')}. SmartGuide has not contacted support for you. Never send passwords, payment-card details, or one-time codes in chat.`;
}

module.exports = { getSupportContacts, isPlaceholder, supportReply };
