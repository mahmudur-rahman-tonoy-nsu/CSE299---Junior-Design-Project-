'use strict';

const SEARCH_RADIUS_METERS = 100;
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function parseMapCenter(query) {
  const hasLat = query.lat !== undefined;
  const hasLng = query.lng !== undefined;
  if (hasLat !== hasLng) {
    const error = new Error('Provide both map latitude and longitude.');
    error.status = 400;
    throw error;
  }
  if (!hasLat) return null;

  if (String(query.lat).trim() === '' || String(query.lng).trim() === '') {
    const error = new Error('The map center must use valid latitude and longitude.');
    error.status = 400;
    throw error;
  }
  const lat = Number(query.lat);
  const lng = Number(query.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    const error = new Error('The map center must use valid latitude and longitude.');
    error.status = 400;
    throw error;
  }
  return { lat, lng };
}

function parseBookingWindow(query) {
  const keys = ['date', 'time', 'hours'];
  if (!keys.some(key => query[key] !== undefined && query[key] !== '')) return null;
  if (keys.some(key => query[key] === undefined || query[key] === '')) {
    const error = new Error('Provide a date, start time, and duration to check availability.');
    error.status = 400;
    throw error;
  }
  const date = String(query.date);
  const time = String(query.time);
  const hours = Number(query.hours);
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !Number.isInteger(hours) || hours < 1 || hours > 24) {
    const error = new Error('Choose a valid date, start time, and duration from 1 to 24 hours.');
    error.status = 400;
    throw error;
  }
  const startAt = Date.parse(`${date}T${time}:00+06:00`);
  if (startAt <= Date.now()) {
    const error = new Error('Choose a future date and arrival time.');
    error.status = 400;
    throw error;
  }
  return { date, time, hours, startAt, endAt: startAt + hours * 60 * 60 * 1000 };
}

function parseOperatingHours(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  if (/\b24\s*(?:hours?|hrs?)\b|\b24\s*\/\s*7\b|\ball\s*day\b|\balways\s*open\b/i.test(text)) {
    return { open: 0, close: 1440 };
  }
  const matches = [...text.matchAll(/(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)?/gi)];
  if (matches.length !== 2 || Boolean(matches[0][3]) !== Boolean(matches[1][3])) return null;
  const toMinutes = match => {
    let hour = Number(match[1]);
    const minute = Number(match[2] || 0);
    const meridiem = match[3]?.toLowerCase().replace(/\./g, '');
    if (meridiem) {
      if (hour < 1 || hour > 12) return null;
      hour %= 12;
      if (meridiem === 'pm') hour += 12;
    } else if (hour > 23) return null;
    return hour * 60 + minute;
  };
  const open = toMinutes(matches[0]);
  let close = toMinutes(matches[1]);
  if (open === null || close === null) return null;
  if (close <= open) close += 1440;
  return { open, close };
}

function listingHoursCoverWindow(hours, window) {
  const operatingHours = parseOperatingHours(hours);
  if (!operatingHours || !window || !Number.isFinite(window.startAt) || !Number.isFinite(window.endAt)) return false;
  if (operatingHours.open === 0 && operatingHours.close === 1440) return true;

  const dhakaDate = new Date(window.startAt + DHAKA_OFFSET_MS);
  const dhakaDayStart = Date.UTC(
    dhakaDate.getUTCFullYear(),
    dhakaDate.getUTCMonth(),
    dhakaDate.getUTCDate()
  ) - DHAKA_OFFSET_MS;
  for (const dayOffset of [-1, 0]) {
    const opensAt = dhakaDayStart + dayOffset * DAY_MS + operatingHours.open * 60_000;
    const closesAt = dhakaDayStart + dayOffset * DAY_MS + operatingHours.close * 60_000;
    if (window.startAt >= opensAt && window.endAt <= closesAt) return true;
  }
  return false;
}

function listingAvailabilityCoversWindow(listing, window) {
  const scheduleFields = ['availableDate', 'availableFrom', 'availableTo'];
  if (!scheduleFields.some(field => listing[field] !== undefined)) {
    return listingHoursCoverWindow(listing.hours, window);
  }
  if (!window || scheduleFields.some(field => !listing[field]) || listing.availableDate !== window.date) return false;
  const parseMinutes = value => {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  };
  const start = parseMinutes(window.time);
  const availableFrom = parseMinutes(listing.availableFrom);
  const availableTo = parseMinutes(listing.availableTo);
  return start !== null && availableFrom !== null && availableTo !== null &&
    availableTo > availableFrom && start >= availableFrom &&
    start + window.hours * 60 <= availableTo;
}

function availabilityStages(window) {
  if (!window) return [];
  const activeOverlapCount = {
    $size: {
      $filter: {
        input: { $ifNull: ['$reservations', []] },
        as: 'reservation',
        cond: {
          $and: [
            { $lt: ['$$reservation.startAt', window.endAt] },
            { $gt: ['$$reservation.endAt', window.startAt] }
          ]
        }
      }
    }
  };
  return [
    { $addFields: { availableSpaces: { $max: [0, { $subtract: ['$spaces', activeOverlapCount] }] } } },
    { $match: { availableSpaces: { $gt: 0 } } }
  ];
}

function nearbyListingsPipeline(center, filters, window = null) {
  return [
    { $geoNear: {
      near: { type: 'Point', coordinates: [center.lng, center.lat] },
      key: 'location',
      distanceField: 'distanceMeters',
      maxDistance: SEARCH_RADIUS_METERS,
      spherical: true,
      query: filters
    } },
    ...availabilityStages(window),
    { $limit: 100 }
  ];
}

module.exports = {
  SEARCH_RADIUS_METERS,
  parseMapCenter,
  parseBookingWindow,
  parseOperatingHours,
  listingHoursCoverWindow,
  listingAvailabilityCoversWindow,
  availabilityStages,
  nearbyListingsPipeline
};
