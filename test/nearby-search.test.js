'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SEARCH_RADIUS_METERS, parseMapCenter, parseBookingWindow, parseOperatingHours, listingHoursCoverWindow, listingAvailabilityCoversWindow, availabilityStages, nearbyListingsPipeline } = require('../lib/nearby-search');
const { validMapsUrl, coordinatesFromMapsUrl, resolveCoordinatesFromMapsUrl } = require('../lib/maps-location');

test('nearby search uses a valid map center and a fixed 100 metre radius', () => {
  const center = parseMapCenter({ lat: '23.7801', lng: '90.4142', radiusMeters: '9000' });
  assert.deepEqual(center, { lat: 23.7801, lng: 90.4142 });
  assert.equal(SEARCH_RADIUS_METERS, 100);
  assert.deepEqual(nearbyListingsPipeline(center, { status: 'approved' }), [
    { $geoNear: {
      near: { type: 'Point', coordinates: [90.4142, 23.7801] },
      key: 'location', distanceField: 'distanceMeters', maxDistance: 100,
      spherical: true, query: { status: 'approved' }
    } },
    { $limit: 100 }
  ]);
});

test('map center parsing rejects incomplete, blank, and out-of-range coordinates', () => {
  assert.equal(parseMapCenter({}), null);
  for (const query of [
    { lat: '23.7' }, { lat: '', lng: '90.4' }, { lat: '91', lng: '90' },
    { lat: '23', lng: '181' }, { lat: 'NaN', lng: '90' }
  ]) assert.throws(() => parseMapCenter(query), { status: 400 });
});

test('availability windows validate date, time, and duration using Dhaka time', () => {
  const window = parseBookingWindow({ date: '2030-01-02', time: '10:30', hours: '2' });
  assert.equal(window.startAt, Date.parse('2030-01-02T10:30:00+06:00'));
  assert.equal(window.endAt - window.startAt, 2 * 60 * 60 * 1000);
  assert.throws(() => parseBookingWindow({ date: '2030-01-02' }), { status: 400 });
  assert.throws(() => parseBookingWindow({ date: '2030-02-30', time: '10:30', hours: '2' }), { status: 400 });
  assert.throws(() => parseBookingWindow({ date: '2030-01-02', time: '10:30', hours: '25' }), { status: 400 });
  const stages = availabilityStages(window);
  assert.equal(stages[0].$addFields.availableSpaces.$max[0], 0);
  assert.deepEqual(stages[1], { $match: { availableSpaces: { $gt: 0 } } });
});

test('listing operating hours must cover the complete requested booking window', () => {
  const daytime = parseBookingWindow({ date: '2030-01-02', time: '20:00', hours: '2' });
  const tooLate = parseBookingWindow({ date: '2030-01-02', time: '21:00', hours: '2' });
  const overnight = parseBookingWindow({ date: '2030-01-03', time: '01:00', hours: '2' });
  assert.deepEqual(parseOperatingHours('6:00 AM – 10:00 PM'), { open: 360, close: 1320 });
  assert.equal(listingHoursCoverWindow('6:00 AM – 10:00 PM', daytime), true);
  assert.equal(listingHoursCoverWindow('6:00 AM – 10:00 PM', tooLate), false);
  assert.equal(listingHoursCoverWindow('10:00 PM – 6:00 AM', overnight), true);
  assert.equal(listingHoursCoverWindow('10:00 PM – 6:00 AM', parseBookingWindow({
    date: '2030-01-03', time: '05:00', hours: '2'
  })), false);
  assert.equal(listingHoursCoverWindow('hours vary; call the owner', daytime), false);
  assert.equal(listingHoursCoverWindow('24 hours', tooLate), true);
});

test('dated listing windows only match bookings fully inside that date and time range', () => {
  const listing = {
    availableDate: '2030-01-02',
    availableFrom: '09:00',
    availableTo: '15:00'
  };
  const fits = parseBookingWindow({ date: '2030-01-02', time: '10:00', hours: '5' });
  const startsTooEarly = parseBookingWindow({ date: '2030-01-02', time: '08:00', hours: '1' });
  const endsTooLate = parseBookingWindow({ date: '2030-01-02', time: '11:00', hours: '5' });
  const wrongDate = parseBookingWindow({ date: '2030-01-03', time: '10:00', hours: '1' });

  assert.equal(listingAvailabilityCoversWindow(listing, fits), true);
  assert.equal(listingAvailabilityCoversWindow(listing, startsTooEarly), false);
  assert.equal(listingAvailabilityCoversWindow(listing, endsTooLate), false);
  assert.equal(listingAvailabilityCoversWindow(listing, wrongDate), false);
  assert.equal(listingAvailabilityCoversWindow({ ...listing, availableTo: 'invalid' }, fits), false);
  assert.equal(listingAvailabilityCoversWindow({ hours: '6:00 AM – 10:00 PM' }, fits), true);
});

test('Google Maps links with pin coordinates parse into GeoJSON coordinate order', () => {
  assert.deepEqual(coordinatesFromMapsUrl('https://www.google.com/maps/@23.7801,90.4142,17z'), [90.4142, 23.7801]);
  assert.deepEqual(coordinatesFromMapsUrl('https://www.google.com/maps/search/?api=1&query=23.7801%2C90.4142'), [90.4142, 23.7801]);
  assert.deepEqual(coordinatesFromMapsUrl('https://www.google.com/maps/?data=!3m2!4m1!3d23.7801!4d90.4142'), [90.4142, 23.7801]);
  assert.equal(coordinatesFromMapsUrl('https://maps.app.goo.gl/abc123'), null);
});

test('map link validation and redirect resolution remain restricted to Google Maps hosts', async () => {
  assert.equal(validMapsUrl('https://maps.app.goo.gl/abc123'), true);
  assert.equal(validMapsUrl('http://maps.app.goo.gl/abc123'), false);
  assert.equal(validMapsUrl('https://example.com/maps'), false);
  let calls = 0;
  const result = await resolveCoordinatesFromMapsUrl('https://maps.app.goo.gl/short', {
    fetchImpl: async () => {
      calls += 1;
      return { headers: new Headers({ location: 'https://www.google.com/maps/@23.781,90.415,17z' }) };
    }
  });
  assert.deepEqual(result, [90.415, 23.781]);
  assert.equal(calls, 1);
  const blocked = await resolveCoordinatesFromMapsUrl('https://maps.app.goo.gl/short', {
    fetchImpl: async () => ({ headers: new Headers({ location: 'https://example.com/redirect' }) })
  });
  assert.equal(blocked, null);
});
