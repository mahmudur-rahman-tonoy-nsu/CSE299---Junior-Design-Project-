const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBookingWindow } = require('../lib/nearby-search');
const {
  estimateBookingCost,
  extractSearchCriteria,
  containsSecret,
  greetingReply,
  localAssistantResponse,
  selectAssistantListings
} = require('../lib/assistant');

const listings = [
  {
    id: 'a'.repeat(24),
    name: 'Lakeview Parking',
    area: 'Gulshan 2',
    address: 'Road 12, Gulshan 2',
    price: 40,
    daily: 400,
    spaces: 3,
    vehicles: ['Car', 'SUV'],
    availableDate: '2099-12-25',
    availableFrom: '09:00',
    availableTo: '16:00',
    status: 'approved',
    description: 'Covered parking beside the main gate.',
    security: 'Guarded entrance.'
  },
  {
    id: 'b'.repeat(24),
    name: 'Dhanmondi Hub',
    area: 'Dhanmondi',
    address: 'Road 27, Dhanmondi',
    price: 30,
    spaces: 2,
    vehicles: ['Car'],
    availableDate: '2099-12-25',
    availableFrom: '10:00',
    availableTo: '14:00',
    status: 'approved'
  },
  {
    id: 'c'.repeat(24),
    name: 'Synthetic Demo Spot',
    area: 'Gulshan 2',
    price: 25,
    spaces: 4,
    vehicles: ['Car'],
    status: 'approved',
    isSynthetic: true
  },
  {
    id: 'd'.repeat(24),
    name: 'Pending Owner Spot',
    area: 'Gulshan 2',
    price: 25,
    spaces: 4,
    vehicles: ['Car'],
    status: 'pending'
  }
];

test('greetings and spelling variants receive a friendly response', () => {
  assert.match(greetingReply('Hi!'), /^Hi!/);
  assert.match(greetingReply('Hello there'), /^Hi!/);
  assert.match(greetingReply('আসসালামু আলাইকুম'), /হ্যালো/);
  assert.match(localAssistantResponse('helo', []).reply, /I can help/i);
});

test('date and time questions are not mistaken for card numbers and 12-hour times parse', () => {
  assert.equal(containsSecret('Find a car for 2026-12-25 at 5:30pm for 3 hours'), false);
  assert.equal(extractSearchCriteria('parking tomorrow at 5:30pm for 2 hours').time, '17:30');
  const bangla = extractSearchCriteria('ধানমন্ডির কাছে গাড়ি পার্কিং চাই ২০৯৯-১২-২৫ সকাল ১০টা ৩ ঘণ্টা');
  assert.equal(bangla.area, 'Dhanmondi');
  assert.equal(bangla.vehicle, 'Car');
  assert.equal(bangla.date, '2099-12-25');
  assert.equal(bangla.time, '10:00');
  assert.equal(bangla.hours, 3);
});

test('a specific listing answer uses only live listing facts and labels them as live', () => {
  const result = localAssistantResponse('What is Lakeview Parking price and security?', listings);
  assert.equal(result.source, 'live');
  assert.equal(result.matches.length, 1);
  assert.match(result.reply, /৳40\/hour/);
  assert.match(result.reply, /Guarded entrance/);
  assert.match(result.reply, /not a guarantee of space/);
});

test('listing details identify past schedules and suggest a next step', () => {
  const stale = { ...listings[0], name: 'Old Schedule Parking', availableDate: '2020-01-01' };
  const result = localAssistantResponse('Is Old Schedule Parking available?', [stale]);
  assert.equal(result.source, 'live');
  assert.match(result.reply, /past date/);
  assert.match(result.reply, /schedule has ended; ask the owner to update availability/);
});

test('Banglish search follow-ups recover criteria and calculate from configured rates and fee', () => {
  const query = 'Gulshan er kache car parking chai 2099-12-25 at 10:00 for 3 hours under 45';
  const criteria = extractSearchCriteria(query);
  assert.deepEqual(criteria, {
    area: 'Gulshan',
    vehicle: 'Car',
    budget: 45,
    date: '2099-12-25',
    time: '10:00',
    hours: 3
  });
  const window = parseBookingWindow({ date: criteria.date, time: criteria.time, hours: String(criteria.hours) });
  const result = localAssistantResponse(query, listings, { bookingWindow: window });
  assert.equal(result.source, 'live');
  assert.deepEqual(result.matches.map(item => item.name), ['Lakeview Parking']);
  assert.match(result.reply, /৳40 × 3 hours \+ ৳10 platform fee = ৳130/);
});

test('search asks a concise follow-up when location, vehicle, or booking time is missing', () => {
  const result = localAssistantResponse('Gulshan er kache parking chai', listings);
  assert.equal(result.source, 'guidance');
  assert.match(result.reply, /vehicle type/);
  assert.match(result.reply, /date, arrival time, and duration/);
});

test('only approved non-demo live listings can be suggested', () => {
  const criteria = { area: 'Gulshan', vehicle: 'Car', budget: 100 };
  const matches = selectAssistantListings('parking Gulshan', listings, criteria);
  assert.deepEqual(matches.map(item => item.name), ['Lakeview Parking']);
  const query = 'find car parking Gulshan 2099-12-25 at 18:00 for 2 hours';
  const window = parseBookingWindow({ date: '2099-12-25', time: '18:00', hours: '2' });
  const result = localAssistantResponse(query, listings, { bookingWindow: window });
  assert.match(result.reply, /could not find an approved, non-demo listing/);
  assert.doesNotMatch(result.reply, /Synthetic Demo Spot|Pending Owner Spot/);
});

test('owner listing status distinguishes pending from approved and does not mutate data', () => {
  const result = localAssistantResponse('What is my listing approval status?', [], {
    role: 'owner',
    ownListings: [
      { name: 'New Lot', status: 'pending', availableDate: '2099-12-25' },
      { name: 'Open Lot', status: 'approved', availableDate: '2099-12-25', availableFrom: '09:00', availableTo: '17:00' }
    ]
  });
  assert.match(result.reply, /New Lot: pending admin review; not bookable/);
  assert.match(result.reply, /Open Lot: approved and visible to drivers/);
  assert.doesNotMatch(result.reply, /submitted|updated|changed/i);
});

test('booking estimates follow server rate caps, daily pricing, and platform fee', () => {
  assert.deepEqual(estimateBookingCost({ price: 80 }, 'Car', 3), {
    rate: 50, parkingSubtotal: 150, platformFee: 10, total: 160
  });
  assert.deepEqual(estimateBookingCost({ price: 40 }, 'Motorcycle', 2), {
    rate: 30, parkingSubtotal: 60, platformFee: 10, total: 70
  });
  assert.deepEqual(estimateBookingCost({ price: 40, daily: 400 }, 'Car', 24), {
    rate: 40, parkingSubtotal: 400, platformFee: 10, total: 410
  });
});

test('booking assistance uses only records passed from the signed-in user scope', () => {
  const result = localAssistantResponse('Show my booking status', [], {
    role: 'driver',
    ownBookings: [{ listingName: 'Lakeview Parking', date: '2099-12-25', time: '10:00', vehicle: 'Car', total: 130, status: 'Upcoming' }]
  });
  assert.equal(result.source, 'live');
  assert.match(result.reply, /Lakeview Parking.*Upcoming/);
  assert.match(localAssistantResponse('Show my booking status', [], { role: 'driver' }).reply, /could not find a booking in your account/);
});

test('support escalation never presents placeholders or invents contacts', () => {
  const result = localAssistantResponse('I need support about a disputed charge', [], {
    supportContacts: { hotline: '', email: '' }
  });
  assert.match(result.reply, /not been configured/);
  assert.match(result.reply, /refund policy are not configured/);
  assert.doesNotMatch(result.reply, /example\.com|555|1-800/i);
});

test('passwords and payment card details are kept out of assistant answers', () => {
  const result = localAssistantResponse('My password is hunter2, please help', listings);
  assert.match(result.reply, /do not share passwords/);
  assert.doesNotMatch(result.reply, /hunter2/);
});

test('unknown requests are clearly marked as a fallback', () => {
  const result = localAssistantResponse('Can you explain a topic not covered by the app?', []);
  assert.equal(result.source, 'fallback');
  assert.match(result.reply, /I can help/i);
});
