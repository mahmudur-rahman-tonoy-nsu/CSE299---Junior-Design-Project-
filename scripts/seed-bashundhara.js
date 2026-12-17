require('dotenv').config();

const { MongoClient, ObjectId } = require('mongodb');

const EXPECTED_DB = 'parking_kothay_bashundhara_demo';
const SEED_SET = 'bashundhara-osm-demo-v1';
const LISTING_COUNT = 60;
const BLOCKS = 'ABCDEFGHI'.split('');
const DEFAULT_NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const DEFAULT_OVERPASS = 'https://overpass-api.de/api/interpreter';
const DEFAULT_PHOTON = 'https://photon.komoot.io/reverse';

function addDhakaDays(date, days) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function demoAvailability(date, index = 0, random = Math.random) {
  const durationHours = 5 + Math.floor(random() * 4);
  const latestStart = 22 * 60 - durationHours * 60;
  const start = 6 * 60 + Math.floor(random() * (latestStart - 6 * 60 + 1));
  const end = start + durationHours * 60;
  const formatTime = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const displayTime = value => {
    const [hour, minute] = value.split(':').map(Number);
    return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
  };
  const availableFrom = formatTime(start);
  const availableTo = formatTime(end);
  return {
    availableDate: addDhakaDays(date, index % 7),
    availableFrom,
    availableTo,
    hours: `${displayTime(availableFrom)} – ${displayTime(availableTo)}`
  };
}

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name} in .env before running this script.`);
  return value;
}

async function fetchJson(url, options, serviceName) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${serviceName} returned HTTP ${response.status}. Try again later or change the endpoint in .env.`);
  return response.json();
}

function selectBashundharaPlace(results) {
  return results.find(item => /bashundhara/i.test(item.display_name || ''))
    || results.find(item => item.category === 'place'
      && item.addresstype === 'suburb'
      && item.address?.country_code?.toLowerCase() === 'bd'
      && item.address?.suburb);
}

function boundsForPlace(place) {
  if (!place?.boundingbox || !place?.lat || !place?.lon) {
    throw new Error('Nominatim could not find a Bashundhara Residential Area boundary. No database changes were made.');
  }

  let [south, north, west, east] = place.boundingbox.map(Number);
  if (![south, north, west, east].every(Number.isFinite)) throw new Error('Nominatim returned invalid area bounds.');
  // Nominatim gives point results a generic box; use a tighter window around the mapped place.
  if (place.osm_type === 'node' || (north - south) < 0.012 || (east - west) < 0.012) {
    const latPad = 0.0155;
    const lonPad = 0.017;
    south = Number(place.lat) - latPad;
    north = Number(place.lat) + latPad;
    west = Number(place.lon) - lonPad;
    east = Number(place.lon) + lonPad;
  }
  return { south, north, west, east, center: [Number(place.lat), Number(place.lon)], displayName: place.display_name };
}

async function findBashundharaBounds(userAgent) {
  const url = new URL(DEFAULT_NOMINATIM);
  url.searchParams.set('q', 'Bashundhara Residential Area, Dhaka, Bangladesh');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '5');
  url.searchParams.set('addressdetails', '1');
  const results = await fetchJson(url, { headers: { 'User-Agent': userAgent } }, 'OpenStreetMap Nominatim');
  const place = selectBashundharaPlace(results);
  return boundsForPlace(place);
}

function osmQuery(bounds) {
  const box = `${bounds.south},${bounds.west},${bounds.north},${bounds.east}`;
  return `[out:json][timeout:45];(way["building"](${box});way["highway"]["name"](${box}););out center tags;`;
}

function distanceMeters(a, b) {
  const radians = value => value * Math.PI / 180;
  const [lat1, lon1] = a.map(radians);
  const [lat2, lon2] = b.map(radians);
  const dLat = lat2 - lat1;
  const dLon = lon2 - lon1;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function coordinatesFor(element) {
  if (Number.isFinite(element.lat) && Number.isFinite(element.lon)) return [element.lat, element.lon];
  if (Number.isFinite(element.center?.lat) && Number.isFinite(element.center?.lon)) return [element.center.lat, element.center.lon];
  return null;
}

function xmlAttributes(source) {
  const attributes = {};
  for (const match of source.matchAll(/([\w:.-]+)="([^"]*)"/g)) {
    attributes[match[1]] = match[2]
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');
  }
  return attributes;
}

function parseOsmMapXml(xml) {
  const nodes = new Map();
  const elements = [];
  for (const match of xml.matchAll(/<node\b([^>]*?)(?:\/>|>([\s\S]*?)<\/node>)/g)) {
    const attributes = xmlAttributes(match[1]);
    if (!attributes.id || !attributes.lat || !attributes.lon) continue;
    const point = [Number(attributes.lat), Number(attributes.lon)];
    nodes.set(attributes.id, point);
    const tags = {};
    for (const tag of (match[2] || '').matchAll(/<tag\b([^>]*)\/>/g)) {
      const values = xmlAttributes(tag[1]);
      if (values.k) tags[values.k] = values.v;
    }
    if (Object.keys(tags).length) elements.push({ type: 'node', id: Number(attributes.id), lat: point[0], lon: point[1], tags });
  }

  for (const match of xml.matchAll(/<way\b([^>]*)>([\s\S]*?)<\/way>/g)) {
    const attributes = xmlAttributes(match[1]);
    const tags = {};
    for (const tag of match[2].matchAll(/<tag\b([^>]*)\/>/g)) {
      const values = xmlAttributes(tag[1]);
      if (values.k) tags[values.k] = values.v;
    }
    const points = [...match[2].matchAll(/<nd\b[^>]*ref="(\d+)"/g)]
      .map(item => nodes.get(item[1]))
      .filter(Boolean);
    if (!attributes.id || !points.length) continue;
    const lats = points.map(point => point[0]);
    const lons = points.map(point => point[1]);
    elements.push({
      type: 'way',
      id: Number(attributes.id),
      center: {
        lat: (Math.min(...lats) + Math.max(...lats)) / 2,
        lon: (Math.min(...lons) + Math.max(...lons)) / 2
      },
      tags
    });
  }
  return elements;
}

function roadFor(building, roads) {
  const point = coordinatesFor(building);
  if (!point) return null;
  let closest = null;
  for (const road of roads) {
    const roadPoint = coordinatesFor(road);
    if (!roadPoint) continue;
    const distance = distanceMeters(point, roadPoint);
    if (!closest || distance < closest.distance) closest = { road, distance };
  }
  return closest;
}

function isBashundharaFeature(feature) {
  return feature?.district === 'Bashundhara Residential Area';
}

function listingAddress(building, feature, nearest) {
  const tags = building.tags || {};
  const street = tags['addr:street']
    || feature.street
    || (feature.osm_key === 'highway' ? feature.name : '')
    || nearest?.road?.tags?.name
    || '';
  const locality = feature.locality || tags['place:neighbourhood'] || '';
  const houseNumber = tags['addr:housenumber'] || feature.housenumber || '';
  const blockSource = [locality, tags['place:neighbourhood'], street].filter(Boolean).join(' ');
  const blockMatch = blockSource.match(/(?:block\s*#?\s*([a-z]+)|([a-z]+)\s+block)/i);
  const block = blockMatch ? (blockMatch[1] || blockMatch[2]).toUpperCase() : null;
  const parts = [];
  const addPart = value => {
    const part = String(value || '').trim();
    if (part && !parts.some(existing => existing.toLowerCase() === part.toLowerCase())) parts.push(part);
  };
  if (houseNumber) addPart(`House ${houseNumber}`);
  addPart(street);
  if (locality && !(street && street.toLowerCase().includes(locality.toLowerCase()))) addPart(locality);
  if (!parts.some(part => /bashundhara(?:\s+residential)?\s+area|bashundhara\s+r\/a/i.test(part))) {
    addPart('Bashundhara Residential Area');
  }
  addPart('Dhaka');
  addPart('Bangladesh');
  return { address: parts.join(', '), block, houseNumber, street };
}

function shuffle(values) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

async function makeListings(buildings, roads, bounds, userAgent) {
  const usable = buildings
    .filter(item => coordinatesFor(item))
    .map(building => ({ building, nearest: roadFor(building, roads) }))
    .filter(item => item.nearest && item.nearest.distance <= 250);
  const unique = new Map();
  for (const item of usable) {
    if (!unique.has(item.building.id)) unique.set(item.building.id, item);
  }
  const candidates = shuffle([...unique.values()]).slice(0, 300);
  const samples = [];
  let lastRequestAt = 0;
  let checked = 0;
  for (const candidate of candidates) {
    if (samples.length === LISTING_COUNT) break;
    const wait = Math.max(0, 1100 - (Date.now() - lastRequestAt));
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    const [lat, lon] = coordinatesFor(candidate.building);
    const url = new URL(DEFAULT_PHOTON);
    url.search = new URLSearchParams({ lon: String(lon), lat: String(lat), lang: 'en' });
    const result = await fetchJson(url, { headers: { 'User-Agent': userAgent } }, 'OpenStreetMap Photon');
    lastRequestAt = Date.now();
    checked += 1;
    const feature = result.features?.[0]?.properties;
    if (isBashundharaFeature(feature) && (feature.street || feature.name || candidate.nearest)) {
      samples.push({ ...candidate, point: coordinatesFor(candidate.building), feature });
    }
    if (checked % 25 === 0 && samples.length < LISTING_COUNT) {
      console.log(`Checked ${checked} mapped buildings; ${samples.length} are verified inside Bashundhara.`);
    }
  }
  if (samples.length < LISTING_COUNT) {
    throw new Error(`Only ${samples.length} of ${checked} checked mapped buildings were verified inside Bashundhara Residential Area; ${LISTING_COUNT} are needed. No database changes were made.`);
  }

  const now = new Date();
  const dhakaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(now);
  return samples.map(({ building, nearest, point, feature }, index) => {
    const address = listingAddress(building, feature, nearest);
    const roadName = address.street || nearest.road.tags.name;
    const lat = Number(point[0].toFixed(7));
    const lng = Number(point[1].toFixed(7));
    const availability = demoAvailability(dhakaDate, index);
    return {
      name: `Bashundhara Demo Parking ${String(index + 1).padStart(2, '0')}`,
      area: 'Bashundhara R/A',
      block: address.block,
      address: address.address,
      mapUrl: `https://www.google.com/maps?q=${lat},${lng}`,
      location: { type: 'Point', coordinates: [lng, lat] },
      price: 50,
      daily: 400,
      monthly: 8800,
      motorcycleMonthly: 5280,
      spaces: 1 + (index % 5),
      total: 1 + (index % 5),
      vehicles: ['Car', 'Motorcycle'],
      description: `Synthetic demonstration listing at an OpenStreetMap-mapped building location near ${roadName}. Verify the property, owner, rate and availability before offering it for rent.`,
      ...availability,
      security: 'Demo record; confirm with the property owner',
      ownerId: null,
      ownerName: 'OpenStreetMap sample (unclaimed)',
      images: [],
      status: 'pending',
      isSynthetic: true,
      dataSource: 'OpenStreetMap',
      osm: {
        building: { type: building.type, id: building.id },
        road: { type: nearest.road.type, id: nearest.road.id, name: roadName },
        houseNumber: address.houseNumber || null,
        nearestRoadDistanceMeters: Math.round(nearest.distance),
        sourcePlace: 'Bashundhara Residential Area, Dhaka'
      },
      seedSet: SEED_SET,
      createdAt: now,
      updatedAt: now
    };
  });
}

async function main() {
  const uri = requiredEnv('MONGODB_URI');
  const dbName = requiredEnv('MONGODB_DB_NAME');
  if (dbName !== EXPECTED_DB) throw new Error(`Safety stop: this seeder only writes to ${EXPECTED_DB}. Set MONGODB_DB_NAME to that exact dedicated database name in .env.`);

  const userAgent = process.env.OSM_USER_AGENT?.trim();
  if (!userAgent || /your-contact-email|example\.com/i.test(userAgent)) {
    throw new Error('Set OSM_USER_AGENT in .env to identify your project and include a contact email before requesting OpenStreetMap data.');
  }
  const overpassUrl = process.env.OVERPASS_URL?.trim() || DEFAULT_OVERPASS;
  const bounds = await findBashundharaBounds(userAgent);
  console.log(`Querying mapped buildings and named roads near: ${bounds.displayName}`);
  const overpassUrlWithQuery = new URL(overpassUrl);
  let elements;
  try {
    const osm = await fetchJson(overpassUrlWithQuery, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': userAgent },
      body: new URLSearchParams({ data: osmQuery(bounds) })
    }, 'OpenStreetMap Overpass API');
    elements = osm.elements || [];
  } catch (error) {
    if (!/returned HTTP 50[234]/.test(error.message)) throw error;
    console.warn('Overpass is temporarily unavailable; falling back to one bounded OpenStreetMap map request.');
    const mapUrl = new URL('https://api.openstreetmap.org/api/0.6/map');
    mapUrl.searchParams.set('bbox', `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`);
    const response = await fetch(mapUrl, {
      headers: { 'User-Agent': userAgent },
      signal: AbortSignal.timeout(60_000)
    });
    if (!response.ok) throw new Error(`OpenStreetMap Map API returned HTTP ${response.status}.`);
    elements = parseOsmMapXml(await response.text());
  }
  const buildings = elements.filter(item => item.type === 'way' && item.tags?.building);
  const roads = elements.filter(item => item.type === 'way' && item.tags?.highway && item.tags?.name);
  const listings = await makeListings(buildings, roads, bounds, userAgent);

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
  try {
    await client.connect();
    const db = client.db(dbName);
    const listingCollection = db.collection('listings');
    const seededCount = await listingCollection.countDocuments({ seedSet: SEED_SET });
    const otherListingCount = await listingCollection.countDocuments({ seedSet: { $ne: SEED_SET } });
    if (process.argv.includes('--repair-existing')) {
      if (seededCount !== LISTING_COUNT) {
        throw new Error(`Safety stop: expected exactly ${LISTING_COUNT} existing demo listings, found ${seededCount}. No database changes were made.`);
      }
      const existing = await listingCollection.find({ seedSet: SEED_SET }).sort({ name: 1 }).toArray();
      const existingIds = existing.map(listing => listing._id);
      const bookings = await db.collection('bookings').countDocuments({ listingId: { $in: existingIds } });
      if (bookings) throw new Error(`Safety stop: ${bookings} booking(s) reference these listings. No locations or addresses were changed.`);
      await listingCollection.bulkWrite(listings.map((listing, index) => ({
        updateOne: {
          filter: { _id: existing[index]._id, seedSet: SEED_SET },
          update: { $set: {
            area: listing.area,
            block: listing.block,
            address: listing.address,
            mapUrl: listing.mapUrl,
            location: listing.location,
            description: listing.description,
            osm: listing.osm,
            updatedAt: new Date()
          } }
        }
      })));
      console.log(`Repaired addresses and locations for ${LISTING_COUNT} demo listings. Existing IDs and statuses were preserved.`);
      return;
    }
    if (otherListingCount > 0) throw new Error(`Safety stop: ${dbName}.listings contains ${otherListingCount} non-seed listing(s). This script will not remove or overwrite them.`);
    if (seededCount > 0 && !process.argv.includes('--reset')) {
      throw new Error(`Found ${seededCount} listings from this seed set. Re-run with --reset to replace only those 60 demo records.`);
    }

    await Promise.all([
      db.collection('users').createIndex({ email: 1 }, { unique: true }),
      listingCollection.createIndex({ ownerId: 1, createdAt: -1 }),
      listingCollection.createIndex({ status: 1, area: 1 }),
      listingCollection.createIndex({ location: '2dsphere' }),
      db.collection('bookings').createIndex({ driverId: 1, createdAt: -1 }),
      db.collection('bookings').createIndex({ bookingCode: 1 }, { unique: true })
    ]);
    if (seededCount) await listingCollection.deleteMany({ seedSet: SEED_SET });
    await listingCollection.insertMany(listings.map(listing => ({ _id: new ObjectId(), ...listing })));
    console.log(`Inserted ${listings.length} synthetic listings into ${dbName}.listings.`);
    console.log('All 60 are pending admin review, include cars and motorcycles, and start with no photos. Add photos after owner verification.');
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(`Bashundhara seed stopped: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  selectBashundharaPlace,
  boundsForPlace,
  isBashundharaFeature,
  listingAddress,
  parseOsmMapXml,
  demoAvailability
};
