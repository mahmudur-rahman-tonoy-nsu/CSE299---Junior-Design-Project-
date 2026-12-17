'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  selectBashundharaPlace,
  boundsForPlace,
  isBashundharaFeature,
  listingAddress,
  parseOsmMapXml,
  demoAvailability
} = require('../scripts/seed-bashundhara');

test('demo availability uses varied 5-8 hour windows within 6 AM and 10 PM', () => {
  const earliest = demoAvailability('2026-12-17', 0, () => 0);
  const latest = demoAvailability('2026-12-17', 6, () => 0.999999);

  assert.equal(earliest.availableDate, '2026-12-17');
  assert.equal(earliest.availableFrom, '06:00');
  assert.equal(earliest.availableTo, '11:00');
  assert.equal(latest.availableDate, '2026-12-23');
  assert.equal(latest.availableFrom, '14:00');
  assert.equal(latest.availableTo, '22:00');
  for (const schedule of [earliest, latest]) {
    const [fromHour, fromMinute] = schedule.availableFrom.split(':').map(Number);
    const [toHour, toMinute] = schedule.availableTo.split(':').map(Number);
    const duration = (toHour * 60 + toMinute - fromHour * 60 - fromMinute) / 60;
    assert.ok(duration >= 5 && duration <= 8);
    assert.ok(fromHour >= 6);
    assert.ok(toHour <= 22);
  }
});

test('Bashundhara lookup accepts a Bangladesh suburb returned with a local-language name', () => {
  const unrelated = {
    category: 'amenity',
    addresstype: 'amenity',
    address: { country_code: 'bd', suburb: 'Other area' }
  };
  const bashundhara = {
    category: 'place',
    addresstype: 'suburb',
    display_name: 'Local-language result, Dhaka, Bangladesh',
    address: { country_code: 'bd', suburb: 'Local-language result' }
  };

  assert.equal(selectBashundharaPlace([unrelated, bashundhara]), bashundhara);
});

test('point results use a tighter search window around the mapped place', () => {
  const bounds = boundsForPlace({
    osm_type: 'node',
    lat: '23.8189265',
    lon: '90.4368229',
    boundingbox: ['23.7989265', '23.8389265', '90.4168229', '90.4568229'],
    display_name: 'Bashundhara Residential Area, Dhaka'
  });

  assert.deepEqual(bounds, {
    south: 23.8034265,
    north: 23.8344265,
    west: 90.4198229,
    east: 90.4368229 + 0.017,
    center: [23.8189265, 90.4368229],
    displayName: 'Bashundhara Residential Area, Dhaka'
  });
});

test('only mapped points in Bashundhara are accepted and addresses use real block and street tags', () => {
  assert.equal(isBashundharaFeature({ district: 'Bashundhara Residential Area' }), true);
  assert.equal(isBashundharaFeature({ district: 'Kuril' }), false);

  assert.deepEqual(listingAddress({
    tags: {
      'addr:housenumber': '52A',
      'addr:street': 'Road 19, Block F, Bashundhara R/A'
    }
  }, {
    locality: 'Block F',
    street: 'Unspecified road'
  }, null), {
    address: 'House 52A, Road 19, Block F, Bashundhara R/A, Dhaka, Bangladesh',
    block: 'F',
    houseNumber: '52A',
    street: 'Road 19, Block F, Bashundhara R/A'
  });
});

test('bounded OSM XML fallback parses way centers and decoded address tags', () => {
  const elements = parseOsmMapXml([
    '<osm>',
    '<node id="1" lat="23.8" lon="90.4"/>',
    '<node id="2" lat="23.82" lon="90.42"/>',
    '<way id="10"><nd ref="1"/><nd ref="2"/><tag k="building" v="house"/><tag k="addr:street" v="Road &amp; Lane"/></way>',
    '</osm>'
  ].join(''));

  assert.deepEqual(elements, [{
    type: 'way',
    id: 10,
    center: { lat: (23.8 + 23.82) / 2, lon: 90.41 },
    tags: { building: 'house', 'addr:street': 'Road & Lane' }
  }]);
});
