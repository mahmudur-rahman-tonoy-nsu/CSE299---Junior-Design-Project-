'use strict';

const { listingAvailabilityCoversWindow } = require('./nearby-search');
const { supportReply } = require('./support');

const AREA_ALIASES = [
  ['Bashundhara R/A', ['bashundhara residential area', 'bashundhara r/a', 'bashundhara', 'বসুন্ধরা']],
  ['Dhanmondi', ['dhanmondi', 'ধানমন্ডি']],
  ['Gulshan', ['gulshan', 'গুলশান']],
  ['Banani', ['banani', 'বনানী']],
  ['Panthapath', ['panthapath', 'পান্থপথ']],
  ['Motijheel', ['motijheel', 'মতিঝিল']],
  ['Mirpur', ['mirpur', 'মিরপুর']],
  ['Uttara', ['uttara', 'উত্তরা']],
  ['Mohammadpur', ['mohammadpur', 'mohammad pur', 'মোহাম্মদপুর']],
  ['Badda', ['badda', 'বাড্ডা']],
  ['Farmgate', ['farmgate', 'ফার্মগেট']]
];

const TYPO_FIXES = [
  [/\bparkng\b/g, 'parking'],
  [/\bparkig\b/g, 'parking'],
  [/\bparkngs\b/g, 'parkings'],
  [/\blocaton\b/g, 'location'],
  [/\bavailablity\b/g, 'availability'],
  [/\bbookng\b/g, 'booking'],
  [/\bparkng spot\b/g, 'parking spot'],
  [/\bkothay\b|\bkothae\b|\bkothai\b/g, 'where'],
  [/\bkache\b/g, 'near'],
  [/\bghonta\b|\bghontar\b/g, 'hours'],
  [/\bchai\b|\blagbe\b|\bkhujbo\b|\bkhujchi\b/g, 'need'],
  [/\bgari\b|\bgaari\b|\bgarir\b/g, 'car'],
  [/\bbike\b|\bmotorbike\b|\bscooter\b/g, 'motorcycle']
];

const SEARCH_TERMS = /\b(?:find|search|look(?:ing)? for|need|want|show|suggest|options?|spots?|parking|park|near|available|availability)\b|পার্কিং|চাই|লাগবে|খুঁজ|কোথায়|কোথায়|জায়গা|জায়গা/i;
const SUPPORT_TERMS = /\b(?:support|hotline|contact|complaint|complain|dispute|charge|refund|safety|unsafe|can't sign in|cannot sign in|account access|locked out)\b|সহায়তা|অভিযোগ|যোগাযোগ|নিরাপত্তা/i;
const SECRET_VALUE = /\b(?:password|passcode|otp|one[-\s]?time code|verification code)\s*(?:is|:|=)\s*\S{4,}/i;
const SECRET_REQUEST = /\b(?:send|share|tell|give)\s+(?:me\s+)?(?:your\s+)?(?:password|passcode|otp|one[-\s]?time code|card number)\b/i;
const CARD_NUMBER = /(?:^|\D)(?:\d[ -]?){13,19}(?:\D|$)/;
const BENGALI_DIGITS = '০১২৩৪৫৬৭৮৯';

function normalizeText(value = '') {
  let text = String(value).normalize('NFKC').toLowerCase().replace(/[০-৯]/g, digit => String(BENGALI_DIGITS.indexOf(digit)));
  for (const [pattern, replacement] of TYPO_FIXES) text = text.replace(pattern, replacement);
  return text;
}

function greetingReply(message) {
  const text = normalizeText(message).trim();
  if (!/^(?:(?:h+i+|he+y+|hell+o+|hiya|howdy)(?:\s+(?:there|friend|bro|bhai|bondhu|how are you|how's it going))?|good (?:morning|afternoon|evening|night)|assalamu[\s-]*alaikum|waalaikumsalam|salam|হাই|হ্যালো|আসসালামু আলাইকুম)[\s,!.?]*$/i.test(text)) return '';
  if (/[\u0980-\u09ff]/.test(text)) return 'হ্যালো! পার্কিং খোঁজা, বুকিং, বা আপনার ওনার ওয়ার্কস্পেস নিয়ে কীভাবে সাহায্য করতে পারি?';
  if (/\b(?:assalamu[\s-]*alaikum|waalaikumsalam|salam)\b/i.test(text)) return 'Wa alaikum assalam! I can help find parking, check live listing details, explain bookings, or guide you through your owner workspace. What do you need?';
  return 'Hi! I can help find parking, check live listing details, explain bookings, or guide you through your owner workspace. What do you need?';
}

function mentionsSupport(message) {
  return SUPPORT_TERMS.test(normalizeText(message));
}

function containsSecret(message) {
  return SECRET_VALUE.test(message) || SECRET_REQUEST.test(normalizeText(message)) || CARD_NUMBER.test(String(message));
}

function normalizedArea(text, listings = []) {
  for (const [name, aliases] of AREA_ALIASES) {
    if (aliases.some(alias => text.includes(normalizeText(alias)))) return name;
  }
  const dataAreas = [...new Set(listings.map(listing => listing.area).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  return dataAreas.find(area => text.includes(normalizeText(area))) || '';
}

function localDhakaDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  const date = new Date(`${parts}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function textValue(texts, parser) {
  for (const text of texts) {
    const value = parser(text);
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function parseVehicle(text) {
  if (/\bmotorcycle\b|মোটরসাইকেল|মোটর বাইক/.test(text)) return 'Motorcycle';
  if (/\bsuv\b/.test(text)) return 'SUV';
  if (/\b(?:car|vehicle)\b|গাড়ি|গাড়ি/.test(text)) return 'Car';
  return '';
}

function parseBudget(text) {
  const match = text.match(/(?:under|below|maximum|max|budget|within|less than|up to|upto|<=|৳|tk|taka|টাকা)\s*([0-9]{1,6})/i) ||
    text.match(/([0-9]{1,6})\s*(?:taka|tk|৳|per hour|\/\s*hr)\b/i);
  return match ? Number(match[1]) : undefined;
}

function parseDuration(text) {
  const match = text.match(/\b([0-9]{1,2})\s*(?:hours?|hrs?|h)\b/i) ||
    text.match(/([0-9]{1,2})\s*(?:ঘণ্টা|ঘন্টা)/i);
  const hours = match ? Number(match[1]) : undefined;
  return Number.isInteger(hours) && hours >= 1 && hours <= 24 ? hours : undefined;
}

function parseDate(text) {
  const iso = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  if (/\b(today|aj)\b|আজ/.test(text)) return localDhakaDate();
  if (/\b(tomorrow|agami kal)\b|আগামীকাল|আগামী কাল/.test(text)) return localDhakaDate(1);
  return undefined;
}

function parseTime(text) {
  let match = text.match(/\b(1[0-2]|0?[1-9]):([0-5]\d)\s*(am|pm)\b/i);
  if (match) {
    let hour = Number(match[1]) % 12;
    if (match[3].toLowerCase() === 'pm') hour += 12;
    return `${String(hour).padStart(2, '0')}:${match[2]}`;
  }
  match = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (match) return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`;
  match = text.match(/\b(1[0-2]|0?[1-9])\s*(am|pm)\b/i);
  if (match) {
    let hour = Number(match[1]) % 12;
    if (match[2].toLowerCase() === 'pm') hour += 12;
    return `${String(hour).padStart(2, '0')}:00`;
  }
  match = text.match(/\b(1[0-2]|0?[1-9])\s*(?:ta|o'clock)\b/i) ||
    text.match(/\b(?:sokal|shokal|morning|dup(?:ur)?|bikal|evening|raat)\s*(1[0-2]|0?[1-9])\b/i) ||
    text.match(/(?:সকাল|শকাল|দুপুর|বিকেল|বিকাল|রাত)\s*(1[0-2]|0?[1-9])(?:\s*টা)?/);
  if (!match) return undefined;
  let hour = Number(match[1]);
  if ((/\b(?:bikal|evening|raat|dup(?:ur)?)\b/.test(text) || /দুপুর|বিকেল|বিকাল|রাত/.test(text)) && hour < 12) hour += 12;
  return `${String(hour).padStart(2, '0')}:00`;
}

function extractSearchCriteria(message, context = [], listings = []) {
  const previous = context.filter(item => item.role === 'user')
    .slice(-6).reverse().map(item => normalizeText(item.content || ''));
  const texts = [normalizeText(message), ...previous];
  return {
    area: textValue(texts, text => normalizedArea(text, listings)) || '',
    vehicle: textValue(texts, parseVehicle) || '',
    budget: textValue(texts, parseBudget),
    date: textValue(texts, parseDate),
    time: textValue(texts, parseTime),
    hours: textValue(texts, parseDuration)
  };
}

function hasLocationIntent(message) {
  return /\b(?:near me|nearby|my location|current location|around here|within 100 ?m|100 metre|100 meter)\b|আমার কাছাকাছি|এখানে কাছাকাছি/i.test(normalizeText(message));
}

function hourlyRate(listing, vehicle) {
  return vehicle === 'Motorcycle' ? 30 : Math.min(50, Number(listing.price) || 0);
}

function estimateBookingCost(listing, vehicle, hours) {
  const rate = hourlyRate(listing, vehicle);
  const parkingSubtotal = hours === 24 && Number(listing.daily) > 0 ? Number(listing.daily) : rate * hours;
  return { rate, parkingSubtotal, platformFee: 10, total: parkingSubtotal + 10 };
}

function eligibleLiveListing(listing) {
  return !listing.isSynthetic && listing.status === 'approved' && Number(listing.spaces) > 0;
}

function nameMentioned(listing, texts) {
  const name = normalizeText(listing.name || '');
  const address = normalizeText(listing.address || '');
  return (name.length >= 3 && texts.some(text => text.includes(name))) ||
    (address.length >= 10 && texts.some(text => text.includes(address)));
}

function selectAssistantListings(message, listings, criteria, options = {}) {
  const texts = [normalizeText(message), ...(options.context || []).map(item => normalizeText(item.content || ''))];
  const named = listings.filter(listing => eligibleLiveListing(listing) && nameMentioned(listing, texts));
  const pool = named.length ? named : listings.filter(eligibleLiveListing);
  return pool.filter(listing => {
    if (criteria.area && !`${normalizeText(listing.area)} ${normalizeText(listing.name)} ${normalizeText(listing.address)}`.includes(normalizeText(criteria.area))) return false;
    if (criteria.vehicle && !(listing.vehicles || []).includes(criteria.vehicle)) return false;
    if (Number.isFinite(criteria.budget) && criteria.vehicle && hourlyRate(listing, criteria.vehicle) > criteria.budget) return false;
    if (options.bookingWindow && !listingAvailabilityCoversWindow(listing, options.bookingWindow)) return false;
    if (options.bookingWindow && Number.isFinite(listing.availableSpaces) && listing.availableSpaces < 1) return false;
    return true;
  }).sort((a, b) => {
    if (Number.isFinite(a.distanceMeters) && Number.isFinite(b.distanceMeters) && a.distanceMeters !== b.distanceMeters) {
      return a.distanceMeters - b.distanceMeters;
    }
    return hourlyRate(a, criteria.vehicle || 'Car') - hourlyRate(b, criteria.vehicle || 'Car');
  }).slice(0, 3);
}

function publicAssistantListing(listing, criteria = {}) {
  const result = {
    id: String(listing.id || listing._id || ''),
    name: String(listing.name || ''),
    area: String(listing.area || ''),
    address: String(listing.address || ''),
    mapUrl: String(listing.mapUrl || ''),
    price: Number(listing.price) || 0,
    ratePerHour: criteria.vehicle ? hourlyRate(listing, criteria.vehicle) : hourlyRate(listing, 'Car'),
    daily: Number(listing.daily) || 0,
    spaces: Number.isFinite(listing.availableSpaces) ? listing.availableSpaces : Number(listing.spaces) || 0,
    total: Number(listing.total) || Number(listing.spaces) || 0,
    vehicles: Array.isArray(listing.vehicles) ? listing.vehicles.filter(item => ['Car', 'SUV', 'Motorcycle'].includes(item)) : [],
    availableDate: String(listing.availableDate || ''),
    availableFrom: String(listing.availableFrom || ''),
    availableTo: String(listing.availableTo || ''),
    hours: String(listing.hours || ''),
    distanceMeters: Number.isFinite(listing.distanceMeters) ? Math.round(listing.distanceMeters) : null,
    status: listing.status,
    verified: listing.status === 'approved'
  };
  if (listing.security) result.security = String(listing.security).slice(0, 240);
  if (listing.description) result.description = String(listing.description).slice(0, 240);
  if (criteria.vehicle && criteria.hours) result.estimate = estimateBookingCost(listing, criteria.vehicle, criteria.hours);
  return result;
}

function sourceReply(reply, source = 'guidance', matches = [], extra = {}) {
  return { reply, source, matches, ...extra };
}

function findRecentListing(message, context, listings) {
  const texts = [normalizeText(message), ...context.slice(-6).reverse().map(item => normalizeText(item.content || ''))];
  return listings.filter(eligibleLiveListing).find(listing => nameMentioned(listing, texts));
}

function localAssistantResponse(message, listings = [], options = {}) {
  const context = Array.isArray(options.context) ? options.context : [];
  const role = options.role || '';
  if (containsSecret(message)) {
    return sourceReply('Please do not share passwords, card numbers, or one-time codes in chat. SmartGuide cannot access or change them. Use the normal sign-in or profile screens instead.', 'guidance');
  }
  if (mentionsSupport(message)) {
    const policy = /\b(?:refund|dispute|charge|payment)\b/i.test(normalizeText(message))
      ? ' Online payments and a refund policy are not configured in this project; a booking record does not confirm that payment succeeded.'
      : '';
    return sourceReply(`${supportReply(options.supportContacts || { hotline: '', email: '' })}${policy}`, 'guidance');
  }
  const greeting = greetingReply(message);
  if (greeting) return sourceReply(greeting, 'guidance');

  const query = normalizeText(message);
  if (/^(?:thanks|thank you|ধন্যবাদ)[\s!.]*$/i.test(query)) {
    return sourceReply('You’re welcome! Ask me about a listing, booking, or the next step in your workspace.', 'guidance');
  }

  const criteria = extractSearchCriteria(message, context, listings);
  const named = findRecentListing(message, context, listings);
  const detailRequest = /\b(?:details?|address|where|price|rate|hours?|spaces?|security|description|amenit(?:y|ies)|about|how much|cost|total|available|availability|status|open)\b|ঠিকানা|দাম|ঘণ্টা|জায়গা|নিরাপত্তা/i.test(query);
  if (named && detailRequest) {
    const item = publicAssistantListing(named, criteria);
    const scheduleExpired = item.availableDate && item.availableDate < localDhakaDate();
    const facts = [
      `${item.name} is an approved owner listing in ${item.area || 'an area not specified'}.`,
      item.address ? `Address: ${item.address}.` : 'Address: not provided.',
      `Rate: ৳${item.price}/hour for Car/SUV (subject to the ৳50/hour cap); Motorcycle is ৳30/hour.`,
      `Listed spaces: ${item.spaces}. Supported vehicles: ${item.vehicles.join(', ') || 'not specified'}.`,
      item.availableDate && item.availableFrom && item.availableTo
        ? `Owner-listed schedule${scheduleExpired ? ' (past date)' : ''}: ${item.availableDate}, ${item.availableFrom}–${item.availableTo}.`
        : 'A complete availability schedule is not listed.',
      item.security ? `Owner-provided security note: ${item.security}` : '',
      item.description ? `Owner-provided description: ${item.description}` : ''
    ].filter(Boolean);
    const cost = criteria.hours
      ? estimateBookingCost(named, criteria.vehicle || 'Car', criteria.hours)
      : null;
    if (cost) {
      const calculation = cost.parkingSubtotal === cost.rate * criteria.hours
        ? `৳${cost.rate} × ${criteria.hours} hours`
        : `৳${cost.parkingSubtotal} daily rate`;
      facts.push(`Estimated ${criteria.hours}-hour ${criteria.vehicle || 'Car'} booking: ${calculation} + ৳${cost.platformFee} platform fee = ৳${cost.total}. This is an estimate, not a payment confirmation.`);
    }
    const nextStep = scheduleExpired
      ? 'This schedule has ended; ask the owner to update availability or choose another listing.'
      : 'This is current listing data, not a guarantee of space; confirm through the booking flow.';
    return sourceReply(`${facts.join(' ')} ${nextStep}`, 'live', [item]);
  }

  if (/\b(?:my|আমার)\s+(?:booking|reservation)|booking\s+(?:status|id)|reservation\s+status|বুকিং\s+(?:অবস্থা|স্ট্যাটাস)/i.test(query)) {
    const bookings = options.ownBookings || [];
    if (!bookings.length) return sourceReply('I could not find a booking in your account. Open My Bookings and refresh to check the latest account data.', 'live');
    const rows = bookings.slice(0, 5).map(booking =>
      `${booking.listingName || 'Parking listing'} · ${booking.date || 'date unavailable'} at ${booking.time || 'time unavailable'} · ${booking.vehicle || 'vehicle unavailable'} · ${booking.status || 'status unavailable'} · ৳${Number(booking.total) || 0}`
    );
    return sourceReply(`Your recent booking records:\n${rows.join('\n')}\n\nAvailability is checked again by the server when a booking is created.`, 'live');
  }

  if (role === 'owner' && /\b(?:my|our)\s+(?:listing|listings|parking)|listing\s+(?:approval|status)|pending\s+(?:listing|approval)|আমার\s+(?:লিস্টিং|পার্কিং)/i.test(query)) {
    const ownListings = options.ownListings || [];
    if (!ownListings.length) return sourceReply('I could not find a listing in your owner account. Open My Listings and refresh, or use Add Parking to submit one.', 'live');
    const rows = ownListings.slice(0, 8).map(listing => {
      const state = listing.status === 'approved'
        ? 'approved and visible to drivers'
        : listing.status === 'pending'
          ? 'pending admin review; not bookable'
          : listing.status === 'rejected'
            ? 'rejected; edit it and follow the normal submission flow'
            : 'status unavailable';
      return `${listing.name}: ${state}. ${listing.availableDate || 'No date'} ${listing.availableFrom || ''}${listing.availableTo ? `–${listing.availableTo}` : ''}.`;
    });
    return sourceReply(`Your listing records from the owner workspace:\n${rows.join('\n')}`, 'live');
  }

  if (role === 'owner' && /\b(?:improve|complete|missing|checklist|quality)\b.*\b(?:listing|parking)\b/i.test(query)) {
    const ownListings = options.ownListings || [];
    if (!ownListings.length) return sourceReply('For a complete listing, prepare the exact map pin/address, supported vehicles, capacity, rates, availability date and hours, a useful description, and photos. Add a phone number to your profile first. New submissions require admin approval.', 'guidance');
    const listing = ownListings[0];
    const missing = [];
    if (!listing.address || !listing.mapUrl) missing.push('exact address and Google Maps pin');
    if (!listing.vehicles?.length) missing.push('supported vehicle types');
    if (!listing.total || !listing.spaces) missing.push('capacity');
    if (listing.price == null) missing.push('hourly rate');
    if (!listing.availableDate || !listing.availableFrom || !listing.availableTo) missing.push('availability date and hours');
    if (!listing.description) missing.push('description');
    if (!listing.images?.length) missing.push('photos');
    return sourceReply(missing.length
      ? `${listing.name} is missing or may need review for: ${missing.join(', ')}. Review it in My Listings; SmartGuide will not change it for you.`
      : `${listing.name} includes the basic address, vehicle, capacity, rate, schedule, description, and photo details. Check the listing yourself for accuracy; SmartGuide has not changed it.`, 'live');
  }

  if (/\b(?:refund|payment|pay|charge|fee|cost|price limit|rates?|motorcycle rate|suv rate)\b|টাকা|দাম|রিফান্ড/i.test(query)) {
    if (/\b(?:refund|charge|dispute|payment issue)\b/i.test(query)) {
      return sourceReply('Online payment processing and a refund policy are not configured in this project. A booking record is not proof that payment succeeded. For a disputed charge, contact the configured support channel if one is available.', 'guidance');
    }
    if (/\b(?:motorcycle|suv|car|rate|price limit|fees?)\b|দাম/i.test(query)) {
      return sourceReply('The booking rules cap Car/SUV hourly rates at ৳50 and set Motorcycle bookings at ৳30/hour. The server adds a ৳10 platform fee per booking. Online payment is not connected; the booking total is not a payment confirmation.', 'guidance');
    }
  }

  if (/\b(?:100 ?m|100 metre|100 meter|radius|map|current location|nearby)\b|মানচিত্র|লোকেশন/i.test(query)) {
    return sourceReply('Choose “Use current location” to search within 100 metres of your location, or search by area name. Select vehicle, date, arrival time, and duration; the server rechecks availability when you confirm a booking.', 'guidance');
  }

  if (/\b(?:how do i book|how to book|booking|reserve|cancel|check in|check out|booking pass)\b|বুকিং|বুক করতে|বাতিল/i.test(query)) {
    return sourceReply('Drivers can choose an approved listing, vehicle, date, arrival time, and duration, then confirm through the booking form. Cancel an Upcoming booking from My Bookings. Check-in/out is available in the Driver workspace. The server checks availability at confirmation; no online payment is processed.', 'guidance');
  }

  if (role === 'owner' && /\b(?:list|listing|owner|rent out|upload|photo|photos|image|images|approval|approve)\b|লিস্টিং|ছবি|মালিক/i.test(query)) {
    return sourceReply('Parking Owners need a phone number in Profile before submitting. Use Add Parking to provide the exact address and map pin, vehicle types, capacity, rates, availability date and times, description, and optional photos. New listings remain pending until an admin reviews them; SmartGuide will not submit or edit a listing.', 'guidance');
  }

  const searchRequest = SEARCH_TERMS.test(query) && /\b(?:parking|park|spots?|options?|available|find|search|near|need|show|suggest)\b|পার্কিং|চাই|লাগবে|খুঁজ|জায়গা|জায়গা/i.test(query);
  if (searchRequest) {
    const locationAvailable = Boolean(options.locationAvailable);
    const locationAsked = hasLocationIntent(message);
    const missing = [];
    if (!criteria.area && !(locationAvailable && locationAsked)) missing.push('an area or current location');
    if (!criteria.vehicle) missing.push('vehicle type');
    if (!criteria.date || !criteria.time || !criteria.hours) missing.push('date, arrival time, and duration');
    if (missing.length) {
      const locationHelp = locationAsked && !locationAvailable ? ' Allow location access or share a map center.' : '';
      return sourceReply(`To check matching parking, please provide ${missing.join(', ')}.${locationHelp}`, 'guidance');
    }
    const matches = selectAssistantListings(message, listings, criteria, { context, bookingWindow: options.bookingWindow });
    if (!matches.length) {
      return sourceReply('I could not find an approved, non-demo listing that matches those location, vehicle, budget, and time requirements. Try another area or time. Availability can change, and the server checks again when you confirm.', 'live');
    }
    const suggestions = matches.map(listing => {
      const item = publicAssistantListing(listing, criteria);
      const cost = item.estimate;
      const schedule = item.availableDate && item.availableFrom && item.availableTo
        ? `${item.availableDate}, ${item.availableFrom}–${item.availableTo}`
        : 'schedule details not listed';
      const calculation = cost
        ? cost.parkingSubtotal === cost.rate * criteria.hours
          ? `calculated at ৳${cost.rate} × ${criteria.hours} hours + ৳${cost.platformFee} platform fee = ৳${cost.total} total`
          : `calculated at ৳${cost.parkingSubtotal} daily rate + ৳${cost.platformFee} platform fee = ৳${cost.total} total`
        : `৳${item.price}/hour`;
      return `${item.name} in ${item.area || item.address}: ${calculation}, ${item.spaces} matching space(s), ${item.vehicles.join(', ') || 'vehicle types not specified'}, ${schedule}${item.distanceMeters !== null ? `, ${item.distanceMeters} m away` : ''}.`;
    });
    return sourceReply(`These approved owner listings match the requested vehicle, location, budget, and schedule:\n${suggestions.join('\n')}\n\nThis live availability can change; the backend checks again when you proceed to book.`, 'live', matches.map(listing => publicAssistantListing(listing, criteria)));
  }

  const help = role === 'owner'
    ? 'I can help with your own listing status and completeness, earnings, approval steps, rates, photos, and live parking details. What would you like to do?'
    : 'I can help search live approved listings, understand the 100 m map search, check your own booking records, compare rates, and use the Driver workspace. What area, vehicle, date, arrival time, and duration do you need?';
  return sourceReply(help, 'fallback');
}

function localAssistantReply(message, listings = [], options = {}) {
  return localAssistantResponse(message, listings, options).reply;
}

module.exports = {
  containsSecret,
  estimateBookingCost,
  extractSearchCriteria,
  greetingReply,
  hasLocationIntent,
  localAssistantReply,
  localAssistantResponse,
  mentionsSupport,
  normalizeText,
  publicAssistantListing,
  selectAssistantListings
};
