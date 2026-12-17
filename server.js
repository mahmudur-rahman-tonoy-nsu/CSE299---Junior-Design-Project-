require('dotenv').config();

const path = require('node:path');
const { randomBytes } = require('node:crypto');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { MongoClient, GridFSBucket, ObjectId } = require('mongodb');
const { parseMapCenter, parseBookingWindow, listingAvailabilityCoversWindow, availabilityStages, nearbyListingsPipeline } = require('./lib/nearby-search');
const { validMapsUrl, resolveCoordinatesFromMapsUrl } = require('./lib/maps-location');
const { ownerCanCreateListing, normalizeOwnerPhone } = require('./lib/owner-phone');
const { containsSecret, extractSearchCriteria, greetingReply, hasLocationIntent, localAssistantResponse, mentionsSupport } = require('./lib/assistant');
const { AssistantConversationStore, CONVERSATION_ID } = require('./lib/assistant-context');
const { generateGuidanceReply } = require('./lib/assistant-ai');
const { hasRoleAccess } = require('./lib/role-access');
const { getSupportContacts } = require('./lib/support');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const DB_NAME = process.env.MONGODB_DB_NAME || 'parking_kothay';
const TOKEN_SECRET = process.env.JWT_SECRET;
const ROOT = __dirname;

if (!TOKEN_SECRET || TOKEN_SECRET.length < 32) {
  throw new Error('Set JWT_SECRET in .env to a random secret at least 32 characters long.');
}
if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in .env to your MongoDB connection string.');

const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
let db;
let imagesBucket;
const assistantConversations = new AssistantConversationStore();

app.disable('x-powered-by');
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://unpkg.com', 'https://cdn.jsdelivr.net'],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://unpkg.com'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      connectSrc: ["'self'", 'https:'],
      frameAncestors: ["'self'"]
    }
  }
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 180, standardHeaders: 'draft-8', legacyHeaders: false }));
const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false });
const assistantLimiter = rateLimit({
  windowMs: 60_000,
  limit: 12,
  keyGenerator: req => String(req.auth.userId),
  standardHeaders: 'draft-8',
  legacyHeaders: false
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 8 },
  fileFilter: (_req, file, done) => {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) {
      const error = new Error('Images must be JPEG, PNG, WebP, or GIF.');
      error.status = 400;
      return done(error);
    }
    done(null, true);
  }
});

function fail(res, status, message) {
  return res.status(status).json({ error: message });
}

function objectId(value) {
  return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) ? new ObjectId(value) : null;
}

function cleanUser(user) {
  return {
    id: String(user._id),
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    phone: user.phone || '',
    address: user.address || '',
    status: user.status,
    createdAt: user.createdAt
  };
}

function signToken(user) {
  return jwt.sign({ sub: String(user._id), role: user.role }, TOKEN_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    issuer: 'parking-kothay'
  });
}

function dhakaDate() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
}

function imageUrl(file) {
  return `/api/images/${file.id}`;
}

function displayTime(value) {
  const [hourText, minute] = value.split(':');
  const hour = Number(hourText);
  return `${hour % 12 || 12}:${minute} ${hour < 12 ? 'AM' : 'PM'}`;
}

function stableListingHours(listing) {
  if (listing.availableFrom && listing.availableTo) {
    return `${displayTime(listing.availableFrom)} – ${displayTime(listing.availableTo)}`;
  }
  const slots = [
    '6:00 AM – 10:00 PM',
    '7:00 AM – 11:00 PM',
    '8:00 AM – 12:00 AM',
    '5:30 AM – 9:30 PM',
    '9:00 AM – 10:00 PM',
    '24 hours',
    '6:30 AM – 11:30 PM'
  ];
  if (listing.isSynthetic) {
    const id = String(listing._id || listing.name || '');
    const seed = [...id].reduce((total, character) => total + character.charCodeAt(0), 0);
    return slots[seed % slots.length];
  }
  if (listing.hours) return listing.hours;
  const id = String(listing._id || '');
  const seed = [...id].reduce((total, character) => total + character.charCodeAt(0), 0);
  return slots[seed % slots.length];
}

function publicListing(listing) {
  const images = (listing.images || []).map(image => ({
    id: String(image.id),
    name: image.name,
    contentType: image.contentType,
    url: imageUrl(image)
  }));
  return {
    id: String(listing._id),
    name: listing.name,
    area: listing.area,
    address: listing.address,
    mapUrl: listing.mapUrl,
    price: listing.price,
    daily: listing.daily || 0,
    monthly: listing.monthly || 0,
    motorcycleMonthly: listing.motorcycleMonthly || 0,
    spaces: Number.isFinite(listing.availableSpaces) ? listing.availableSpaces : listing.spaces,
    total: listing.total,
    verified: listing.status === 'approved',
    status: listing.status,
    vehicles: listing.vehicles || ['Car'],
    lat: listing.location?.coordinates?.[1] || 23.7800,
    lng: listing.location?.coordinates?.[0] || 90.3900,
    distanceMeters: Number.isFinite(listing.distanceMeters) ? Math.round(listing.distanceMeters) : null,
    img: images[0]?.url || '',
    images,
    fromDatabase: true,
    ownerId: String(listing.ownerId),
    owner: listing.ownerName || '',
    description: listing.description || '',
    hours: stableListingHours(listing),
    availableDate: listing.availableDate || '',
    availableFrom: listing.availableFrom || '',
    availableTo: listing.availableTo || '',
    security: listing.security || '',
    createdAt: listing.createdAt,
    updatedAt: listing.updatedAt
  };
}

function requireAuth(req, res, next) {
  const authorization = req.get('authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) return fail(res, 401, 'Sign in to continue.');
  try {
    const payload = jwt.verify(token, TOKEN_SECRET, { issuer: 'parking-kothay' });
    req.auth = { userId: objectId(payload.sub), role: payload.role };
    if (!req.auth.userId) return fail(res, 401, 'Invalid sign-in token.');
    next();
  } catch {
    return fail(res, 401, 'Your sign-in has expired. Please sign in again.');
  }
}

function allowRoles(...roles) {
  return (req, res, next) => hasRoleAccess(req.auth?.role, roles)
    ? next()
    : fail(res, 403, 'This account does not have permission for this action.');
}

async function currentUser(req, res, next) {
  try {
    const user = await db.collection('users').findOne({ _id: req.auth.userId, status: 'active' });
    if (!user) return fail(res, 401, 'This account is unavailable. Please sign in again.');
    req.user = user;
    req.auth.role = user.role;
    next();
  } catch (error) { next(error); }
}

async function saveImage(file, ownerId) {
  return new Promise((resolve, reject) => {
    const safeName = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || 'parking-image';
    const stream = imagesBucket.openUploadStream(safeName, {
      contentType: file.mimetype,
      metadata: { ownerId: String(ownerId), uploadedAt: new Date(), contentType: file.mimetype }
    });
    stream.once('error', reject);
    stream.once('finish', () => resolve({ id: stream.id, name: safeName, contentType: file.mimetype, size: file.size }));
    stream.end(file.buffer);
  });
}

async function deleteImages(images = []) {
  await Promise.all(images.map(async image => {
    try { await imagesBucket.delete(image.id instanceof ObjectId ? image.id : new ObjectId(image.id)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }));
}

async function listingFields(body, { creating = false } = {}) {
  const fields = {};
  const textFields = ['name', 'area', 'address', 'description', 'hours', 'security', 'availableDate', 'availableFrom', 'availableTo'];
  for (const key of textFields) {
    if (body[key] !== undefined) fields[key] = String(body[key]).trim().slice(0, key === 'description' ? 3000 : 240);
  }
  if (body.mapUrl !== undefined) {
    const mapUrl = String(body.mapUrl).trim();
    if (!validMapsUrl(mapUrl)) throw Object.assign(new Error('Add a valid HTTPS Google Maps share link.'), { status: 400 });
    fields.mapUrl = mapUrl;
    const coordinates = await resolveCoordinatesFromMapsUrl(mapUrl);
    if (!coordinates) throw Object.assign(new Error('This Google Maps link does not expose a precise location. Copy a Google Maps link containing the dropped-pin coordinates, then try again.'), { status: 400 });
    fields.location = { type: 'Point', coordinates };
  }
  for (const key of ['price', 'daily', 'monthly', 'motorcycleMonthly', 'spaces', 'total']) {
    if (body[key] !== undefined && body[key] !== '') {
      const value = Number(body[key]);
      if (!Number.isFinite(value) || value < 0 || value > 1_000_000) throw Object.assign(new Error(`${key} must be between 0 and 1,000,000.`), { status: 400 });
      fields[key] = value;
      if (['spaces', 'total'].includes(key) && !Number.isInteger(value)) {
        throw Object.assign(new Error(`${key} must be a whole number.`), { status: 400 });
      }
    }
  }
  if (fields.price !== undefined && (fields.price < 1 || fields.price > 50)) throw Object.assign(new Error('Car hourly price must be between ৳1 and ৳50.'), { status: 400 });
  const hasSchedule = ['availableDate', 'availableFrom', 'availableTo'].some(key => fields[key] !== undefined);
  if (creating || hasSchedule) {
    for (const key of ['availableDate', 'availableFrom', 'availableTo']) {
      if (!fields[key]) throw Object.assign(new Error('Choose an availability date, start time, and end time.'), { status: 400 });
    }
    const parsedDate = new Date(`${fields.availableDate}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.availableDate) ||
        Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== fields.availableDate ||
        fields.availableDate < dhakaDate()) {
      throw Object.assign(new Error('Choose a valid availability date today or later.'), { status: 400 });
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(fields.availableFrom) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(fields.availableTo) ||
        fields.availableFrom < '06:00' || fields.availableTo > '22:00' ||
        fields.availableTo <= fields.availableFrom ||
        (Date.parse(`1970-01-01T${fields.availableTo}:00Z`) - Date.parse(`1970-01-01T${fields.availableFrom}:00Z`)) < 60 * 60 * 1000) {
      throw Object.assign(new Error('Availability must be at least one hour, start at or after 6:00 AM, and end by 10:00 PM.'), { status: 400 });
    }
    fields.hours = `${displayTime(fields.availableFrom)} – ${displayTime(fields.availableTo)}`;
  }
  if (body.vehicles !== undefined) {
    const values = Array.isArray(body.vehicles) ? body.vehicles : String(body.vehicles).split(',');
    fields.vehicles = [...new Set(values.map(item => String(item).trim()).filter(item => ['Car', 'Motorcycle', 'SUV'].includes(item)))];
    if (!fields.vehicles.length) throw Object.assign(new Error('Choose at least one supported vehicle type.'), { status: 400 });
  }
  if (creating) {
    for (const required of ['name', 'area', 'address', 'price', 'total', 'mapUrl']) {
      if (fields[required] === undefined || fields[required] === '') throw Object.assign(new Error(`${required} is required.`), { status: 400 });
    }
    if (fields.daily === undefined) fields.daily = fields.price * 8;
    if (fields.monthly === undefined) fields.monthly = fields.price * 8 * 22;
    if (fields.motorcycleMonthly === undefined) fields.motorcycleMonthly = 30 * 8 * 22;
    if (fields.total < 1) throw Object.assign(new Error('Capacity must be at least one space.'), { status: 400 });
    if (fields.spaces === undefined) fields.spaces = fields.total;
    if (fields.spaces > fields.total) throw Object.assign(new Error('Available spaces cannot exceed total capacity.'), { status: 400 });
    if (!fields.vehicles) fields.vehicles = ['Car'];
  }
  if (fields.total !== undefined && fields.spaces !== undefined && fields.spaces > fields.total) {
    throw Object.assign(new Error('Available spaces cannot exceed total capacity.'), { status: 400 });
  }
  return fields;
}

app.get('/api/health', (_req, res) => res.json({ ok: true, database: DB_NAME }));

app.post('/api/assistant/chat', requireAuth, currentUser, allowRoles('driver', 'owner'), assistantLimiter, async (req, res, next) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message) return fail(res, 400, 'Enter a message for SmartGuide.');
  if (message.length > 1000) return fail(res, 413, 'Messages must be 1,000 characters or fewer.');

  const providedConversationId = req.body?.conversationId;
  if (providedConversationId !== undefined && !CONVERSATION_ID.test(String(providedConversationId))) {
    return fail(res, 400, 'Start a new SmartGuide conversation and try again.');
  }
  const conversationId = providedConversationId || randomBytes(16).toString('hex');
  const userId = String(req.user._id);
  const history = assistantConversations.get(userId, conversationId);
  const sensitive = containsSecret(message);
  const storedUserMessage = sensitive ? '[Sensitive content omitted]' : message;
  assistantConversations.append(userId, conversationId, 'user', storedUserMessage);
  const context = [...history, { role: 'user', content: storedUserMessage }];
  const responseBase = { conversationId, dataAsOf: new Date().toISOString() };

  if (sensitive || greetingReply(message) || mentionsSupport(message)) {
    const result = localAssistantResponse(message, [], {
      role: req.user.role,
      supportContacts: getSupportContacts()
    });
    assistantConversations.append(userId, conversationId, 'assistant', result.reply);
    return res.json({ ...responseBase, ...result, liveData: false });
  }

  let liveDataAvailable = true;
  let listings = [];
  let ownBookings = [];
  let ownListings = [];
  let bookingWindow = null;
  const locationRequested = hasLocationIntent(message) || history.some(item => hasLocationIntent(item.content));
  let location = null;
  let criteria;
  if (locationRequested) {
    try { location = parseMapCenter({ lat: req.body?.lat, lng: req.body?.lng }); }
    catch (error) { return fail(res, 400, error.message); }
  }
  try {
    criteria = extractSearchCriteria(message, history);
    if (criteria.date && criteria.time && criteria.hours) {
      try {
        bookingWindow = parseBookingWindow({ date: criteria.date, time: criteria.time, hours: String(criteria.hours) });
      } catch {
        const reply = 'That date or arrival time is invalid or has already passed. Please give a future date, arrival time, and duration.';
        assistantConversations.append(userId, conversationId, 'assistant', reply);
        return res.json({ ...responseBase, reply, source: 'guidance', matches: [], liveData: false });
      }
    }

    const listingFilter = { status: 'approved', isSynthetic: { $ne: true }, spaces: { $gt: 0 } };
    if (criteria.area) {
      const escapedArea = criteria.area.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      listingFilter.$or = ['name', 'area', 'address'].map(field => ({ [field]: { $regex: escapedArea, $options: 'i' } }));
    }
    if (location) {
      listings = await db.collection('listings').aggregate(nearbyListingsPipeline(
        location, listingFilter, bookingWindow
      )).toArray();
    } else if (bookingWindow) {
      listings = await db.collection('listings').aggregate([
        { $match: listingFilter },
        ...availabilityStages(bookingWindow),
        { $sort: { updatedAt: -1 } },
        { $limit: 200 }
      ]).toArray();
    } else {
      listings = await db.collection('listings').find(listingFilter)
        .project({
          name: 1, area: 1, address: 1, mapUrl: 1, price: 1, daily: 1, spaces: 1, total: 1,
          vehicles: 1, availableDate: 1, availableFrom: 1, availableTo: 1,
          hours: 1, security: 1, description: 1, status: 1, isSynthetic: 1, images: 1
        }).sort({ updatedAt: -1 }).limit(200).toArray();
    }

    if (req.user.role === 'driver' && /\b(?:my|আমার)\s+(?:booking|reservation)|booking\s+(?:status|id)|reservation\s+status|বুকিং\s+(?:অবস্থা|স্ট্যাটাস)/i.test(message)) {
      const bookings = await db.collection('bookings').find({ driverId: req.user._id })
        .sort({ createdAt: -1 }).limit(5)
        .project({ bookingCode: 1, listingId: 1, date: 1, time: 1, hours: 1, vehicle: 1, total: 1, status: 1 }).toArray();
      const listingIds = bookings.map(booking => booking.listingId);
      const bookedListings = await db.collection('listings').find({ _id: { $in: listingIds } })
        .project({ name: 1, isSynthetic: 1 }).toArray();
      const names = new Map(bookedListings.map(listing => [String(listing._id), listing.isSynthetic ? 'Demo listing' : listing.name]));
      ownBookings = bookings.map(booking => ({
        ...booking,
        listingName: names.get(String(booking.listingId)) || 'Listing no longer available'
      }));
    } else if (req.user.role === 'owner') {
      ownListings = await db.collection('listings').find({ ownerId: req.user._id })
        .sort({ updatedAt: -1 }).limit(100)
        .project({
          name: 1, area: 1, address: 1, mapUrl: 1, price: 1, daily: 1,
          spaces: 1, total: 1, vehicles: 1, availableDate: 1,
          availableFrom: 1, availableTo: 1, description: 1, images: 1,
          status: 1, isSynthetic: 1
        }).toArray();
      if (/\b(?:my|our)\s+(?:booking|reservation)|booking\s+(?:status|id)|reservation\s+status/i.test(message)) {
        const bookings = await db.collection('bookings').find({ ownerId: req.user._id })
          .sort({ createdAt: -1 }).limit(5)
          .project({ listingId: 1, date: 1, time: 1, hours: 1, vehicle: 1, total: 1, status: 1 }).toArray();
        const bookedListings = await db.collection('listings').find({ _id: { $in: bookings.map(item => item.listingId) } })
          .project({ name: 1 }).toArray();
        const names = new Map(bookedListings.map(listing => [String(listing._id), listing.name]));
        ownBookings = bookings.map(booking => ({ ...booking, listingName: names.get(String(booking.listingId)) || 'Listing no longer available' }));
      }
    }
  } catch (error) {
    liveDataAvailable = false;
    console.error('SmartGuide could not load live project data:', error.message);
  }

  const result = liveDataAvailable
    ? localAssistantResponse(message, listings, {
      role: req.user.role,
      context,
      ownBookings,
      ownListings,
      bookingWindow,
      locationAvailable: Boolean(location && locationRequested)
    })
    : {
      reply: 'Live parking and account data are unavailable right now. Please retry shortly. For general app guidance, ask about searching, bookings, listings, or owner approvals.',
      source: 'fallback',
      matches: []
    };

  let reply = result.reply;
  let source = liveDataAvailable ? result.source : 'fallback';
  let aiFailed = false;
  if (liveDataAvailable && ['guidance', 'fallback'].includes(result.source) && process.env.GEMINI_API_KEY) {
    try {
      reply = await generateGuidanceReply({
        apiKey: process.env.GEMINI_API_KEY,
        model: process.env.GEMINI_MODEL,
        history: context.filter(item => !containsSecret(item.content)),
        question: message,
        verifiedGuidance: result.reply
      });
      source = 'ai_guidance';
    } catch (error) {
      console.warn('SmartGuide AI reply unavailable; using local fallback:', error.message);
      source = 'fallback';
      aiFailed = true;
    }
  }

  assistantConversations.append(userId, conversationId, 'assistant', reply);
  return res.json({
    ...responseBase,
    reply,
    source,
    matches: result.matches || [],
    liveData: liveDataAvailable && result.source === 'live',
    retryable: aiFailed || !liveDataAvailable
  });
});

app.delete('/api/assistant/chat/:conversationId', requireAuth, currentUser, allowRoles('driver', 'owner'), (req, res) => {
  if (!CONVERSATION_ID.test(req.params.conversationId)) return fail(res, 400, 'Invalid SmartGuide conversation.');
  assistantConversations.clear(String(req.user._id), req.params.conversationId);
  res.json({ cleared: true });
});

app.post('/api/auth/register', authLimiter, async (req, res, next) => {
  try {
    const fullName = String(req.body.fullName || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const role = String(req.body.role || '');
    if (fullName.length < 2) return fail(res, 400, 'Enter your full name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
    if (password.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
    if (!['driver', 'owner'].includes(role)) return fail(res, 400, 'Choose Driver or Parking Owner. Admin accounts are created by the project administrator.');
    const phone = normalizeOwnerPhone(req.body.phone);
    if (role === 'owner' && !phone) return fail(res, 400, 'Parking Owners must provide a phone number to register.');
    const users = db.collection('users');
    if (await users.findOne({ email })) return fail(res, 409, 'An account with this email already exists.');
    const now = new Date();
    const user = {
      fullName, email, passwordHash: await bcrypt.hash(password, 12), role,
      phone,
      address: String(req.body.address || '').trim().slice(0, 240),
      status: 'active', createdAt: now, updatedAt: now
    };
    const result = await users.insertOne(user);
    user._id = result.insertedId;
    res.status(201).json({ token: signToken(user), user: cleanUser(user) });
  } catch (error) {
    if (error.code === 11000) return fail(res, 409, 'An account with this email already exists.');
    next(error);
  }
});

app.post('/api/auth/login', authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const role = String(req.body.role || '');
    if (!email || !password || !['driver', 'owner', 'admin'].includes(role)) return fail(res, 400, 'Email, password, and account type are required.');
    const user = await db.collection('users').findOne({ email, role });
    if (!user || user.status !== 'active' || !await bcrypt.compare(password, user.passwordHash)) {
      return fail(res, 401, 'Email, password, or selected account type is incorrect.');
    }
    res.json({ token: signToken(user), user: cleanUser(user) });
  } catch (error) { next(error); }
});

app.get('/api/auth/me', requireAuth, currentUser, (req, res) => res.json({ user: cleanUser(req.user) }));

app.patch('/api/users/me', requireAuth, currentUser, async (req, res, next) => {
  try {
    const allowed = {};
    for (const key of ['fullName', 'phone', 'address']) {
      if (req.body[key] !== undefined) allowed[key] = String(req.body[key]).trim().slice(0, key === 'address' ? 240 : 120);
    }
    if (allowed.fullName !== undefined && allowed.fullName.length < 2) return fail(res, 400, 'Full name must contain at least two characters.');
    if (req.body.password) {
      if (String(req.body.password).length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
      allowed.passwordHash = await bcrypt.hash(String(req.body.password), 12);
    }
    allowed.updatedAt = new Date();
    await db.collection('users').updateOne({ _id: req.user._id }, { $set: allowed });
    res.json({ user: cleanUser({ ...req.user, ...allowed }) });
  } catch (error) { next(error); }
});

app.get('/api/listings', async (req, res, next) => {
  try {
    const filter = { status: 'approved' };
    if (req.query.area) {
      const area = String(req.query.area).slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.area = { $regex: area, $options: 'i' };
    }
    if (req.query.q) {
      const query = String(req.query.q).slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = ['name', 'area', 'address'].map(field => ({ [field]: { $regex: query, $options: 'i' } }));
    }
    if (req.query.vehicle) filter.vehicles = String(req.query.vehicle);
    if (req.query.available === 'true') filter.spaces = { $gt: 0 };
    const center = parseMapCenter(req.query);
    const bookingWindow = parseBookingWindow(req.query);
    let listings;
    if (center) {
      // Nearby searches always return approved, rentable listings within 100 m.
      filter.spaces = { $gt: 0 };
      listings = await db.collection('listings').aggregate(nearbyListingsPipeline(center, filter, bookingWindow)).toArray();
    } else if (bookingWindow) {
      listings = await db.collection('listings').aggregate([
        { $match: filter }, ...availabilityStages(bookingWindow),
        { $sort: { createdAt: -1 } }, { $limit: 100 }
      ]).toArray();
    } else {
      listings = await db.collection('listings').find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    }
    if (bookingWindow) listings = listings.filter(listing => listingAvailabilityCoversWindow(listing, bookingWindow));
    res.json({ listings: listings.map(publicListing) });
  } catch (error) { next(error); }
});

app.get('/api/owner/listings', requireAuth, currentUser, allowRoles('owner', 'admin'), async (req, res, next) => {
  try {
    const filter = req.user.role === 'admin' ? {} : { ownerId: req.user._id };
    const listings = await db.collection('listings').find(filter).sort({ createdAt: -1 }).limit(200).toArray();
    res.json({ listings: listings.map(publicListing) });
  } catch (error) { next(error); }
});

app.post('/api/owner/listings', requireAuth, currentUser, allowRoles('owner'), upload.array('images', 8), async (req, res, next) => {
  let uploaded = [];
  try {
    if (!ownerCanCreateListing(req.user)) return fail(res, 403, 'Add a phone number in your Profile before creating a parking listing.');
    const fields = await listingFields(req.body, { creating: true });
    for (const file of req.files || []) uploaded.push(await saveImage(file, req.user._id));
    const now = new Date();
    const listing = {
      ...fields, ownerId: req.user._id, ownerName: req.user.fullName, images: uploaded,
      status: 'pending',
      createdAt: now, updatedAt: now
    };
    const result = await db.collection('listings').insertOne(listing);
    listing._id = result.insertedId;
    res.status(201).json({ listing: publicListing(listing) });
  } catch (error) {
    await deleteImages(uploaded).catch(() => {});
    next(error);
  }
});

app.patch('/api/owner/listings/:id', requireAuth, currentUser, allowRoles('owner', 'admin'), async (req, res, next) => {
  try {
    const id = objectId(req.params.id);
    if (!id) return fail(res, 400, 'Invalid listing ID.');
    const filter = req.user.role === 'admin' ? { _id: id } : { _id: id, ownerId: req.user._id };
    const fields = await listingFields(req.body);
    if (!Object.keys(fields).length) return fail(res, 400, 'There are no listing changes to save.');
    fields.updatedAt = new Date();
    const result = await db.collection('listings').findOneAndUpdate(filter, { $set: fields }, { returnDocument: 'after' });
    if (!result) return fail(res, 404, 'Listing not found or you do not own it.');
    res.json({ listing: publicListing(result) });
  } catch (error) { next(error); }
});

app.delete('/api/owner/listings/:id', requireAuth, currentUser, allowRoles('owner', 'admin'), async (req, res, next) => {
  try {
    const id = objectId(req.params.id);
    if (!id) return fail(res, 400, 'Invalid listing ID.');
    const filter = req.user.role === 'admin' ? { _id: id } : { _id: id, ownerId: req.user._id };
    if (await db.collection('bookings').findOne({ listingId: id })) {
      return fail(res, 409, 'This listing has bookings and cannot be deleted. Set its availability to zero instead.');
    }
    const listing = await db.collection('listings').findOneAndDelete(filter);
    if (!listing) return fail(res, 404, 'Listing not found or you do not own it.');
    await deleteImages(listing.images || []);
    res.json({ deleted: true, id: String(id) });
  } catch (error) { next(error); }
});

app.post('/api/owner/listings/:id/images', requireAuth, currentUser, allowRoles('owner', 'admin'), upload.array('images', 8), async (req, res, next) => {
  let uploaded = [];
  try {
    const id = objectId(req.params.id);
    if (!id) return fail(res, 400, 'Invalid listing ID.');
    const filter = req.user.role === 'admin' ? { _id: id } : { _id: id, ownerId: req.user._id };
    const listing = await db.collection('listings').findOne(filter);
    if (!listing) return fail(res, 404, 'Listing not found or you do not own it.');
    for (const file of req.files || []) uploaded.push(await saveImage(file, req.user._id));
    const result = await db.collection('listings').findOneAndUpdate(filter, {
      $push: { images: { $each: uploaded } }, $set: { updatedAt: new Date() }
    }, { returnDocument: 'after' });
    res.json({ listing: publicListing(result) });
  } catch (error) {
    await deleteImages(uploaded).catch(() => {});
    next(error);
  }
});

app.delete('/api/owner/listings/:id/images/:imageId', requireAuth, currentUser, allowRoles('owner', 'admin'), async (req, res, next) => {
  try {
    const id = objectId(req.params.id);
    const imageId = objectId(req.params.imageId);
    if (!id || !imageId) return fail(res, 400, 'Invalid listing or image ID.');
    const filter = req.user.role === 'admin' ? { _id: id } : { _id: id, ownerId: req.user._id };
    const listing = await db.collection('listings').findOne(filter);
    if (!listing) return fail(res, 404, 'Listing not found or you do not own it.');
    const image = (listing.images || []).find(item => String(item.id) === String(imageId));
    if (!image) return fail(res, 404, 'Image not found on this listing.');
    await db.collection('listings').updateOne(filter, { $pull: { images: { id: imageId } }, $set: { updatedAt: new Date() } });
    await deleteImages([image]);
    res.json({ deleted: true });
  } catch (error) { next(error); }
});

function publicBooking(booking, listing) {
  return {
    id: booking.bookingCode,
    listingId: String(booking.listingId),
    listingName: listing?.name || 'Parking listing',
    area: listing?.area || '',
    vehicle: booking.vehicle,
    date: booking.date,
    time: booking.time,
    hours: booking.hours,
    hourlyRate: booking.hourlyRate,
    total: booking.total,
    status: booking.status,
    created: booking.createdAt?.getTime?.() || Date.now()
  };
}

app.post('/api/bookings', requireAuth, currentUser, allowRoles('driver'), async (req, res, next) => {
  try {
    const listingId = objectId(req.body.listingId);
    const vehicle = String(req.body.vehicle || '');
    const date = String(req.body.date || '');
    const time = String(req.body.time || '');
    const hours = Number(req.body.hours);
    if (!listingId) return fail(res, 400, 'Choose a valid parking listing.');
    if (!['Car', 'Motorcycle', 'SUV'].includes(vehicle)) return fail(res, 400, 'Choose a supported vehicle type.');
    const parsedDate = new Date(`${date}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date || date < dhakaDate()) return fail(res, 400, 'Choose a valid date today or later.');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return fail(res, 400, 'Choose a valid arrival time.');
    if (!Number.isInteger(hours) || hours < 1 || hours > 24) return fail(res, 400, 'Booking duration must be between 1 and 24 hours.');
    const bookingWindow = parseBookingWindow({ date, time, hours: String(hours) });
    if (bookingWindow.startAt <= Date.now()) return fail(res, 400, 'Choose a future arrival time.');
    const listings = db.collection('listings');
    const candidate = await listings.findOne({
      _id: listingId, status: 'approved', spaces: { $gt: 0 }, vehicles: vehicle
    });
    if (!candidate || !listingAvailabilityCoversWindow(candidate, bookingWindow)) {
      return fail(res, 409, 'This listing is not open for the entire selected booking time.');
    }
    const availabilityFilter = candidate.availableDate !== undefined
      ? {
          availableDate: candidate.availableDate,
          availableFrom: candidate.availableFrom,
          availableTo: candidate.availableTo
        }
      : candidate.hours === undefined
        ? { hours: { $exists: false } }
        : { hours: candidate.hours };
    const bookingCode = `PK-${randomBytes(6).toString('hex').toUpperCase()}`;
    const reservations = { $ifNull: ['$reservations', []] };
    const overlappingReservations = {
      $size: {
        $filter: {
          input: reservations,
          as: 'reservation',
          cond: {
            $and: [
              { $lt: ['$$reservation.startAt', bookingWindow.endAt] },
              { $gt: ['$$reservation.endAt', bookingWindow.startAt] }
            ]
          }
        }
      }
    };
    const listing = await listings.findOneAndUpdate(
      {
        _id: listingId, status: 'approved', spaces: { $gt: 0 }, vehicles: vehicle,
        ...availabilityFilter,
        $expr: { $lt: [overlappingReservations, '$spaces'] }
      },
      [{ $set: {
        reservations: {
          $concatArrays: [
            { $filter: { input: reservations, as: 'reservation', cond: { $gt: ['$$reservation.endAt', Date.now()] } } },
            [{ bookingCode, startAt: bookingWindow.startAt, endAt: bookingWindow.endAt }]
          ]
        },
        updatedAt: '$$NOW'
      } }],
      { returnDocument: 'after' }
    );
    if (!listing) return fail(res, 409, 'This listing has no remaining spaces for that time, is not approved, or does not support that vehicle.');
    const hourlyRate = vehicle === 'Motorcycle' ? 30 : Math.min(50, listing.price);
    const platformFee = 10;
    const parkingRate = hours === 24 && listing.daily > 0 ? listing.daily : hourlyRate * hours;
    const booking = {
      bookingCode,
      listingId,
      ownerId: listing.ownerId,
      driverId: req.user._id,
      vehicle, date, time, hours, hourlyRate, platformFee,
      total: parkingRate + platformFee,
      status: 'Upcoming',
      createdAt: new Date(),
      updatedAt: new Date()
    };
    try {
      await db.collection('bookings').insertOne(booking);
    } catch (error) {
      await listings.updateOne({ _id: listingId }, { $pull: { reservations: { bookingCode } } });
      throw error;
    }
    res.status(201).json({ booking: publicBooking(booking, listing) });
  } catch (error) { next(error); }
});

app.get('/api/bookings/mine', requireAuth, currentUser, allowRoles('driver'), async (req, res, next) => {
  try {
    const rows = await db.collection('bookings').find({ driverId: req.user._id }).sort({ createdAt: -1 }).limit(500).toArray();
    const listings = await db.collection('listings').find({ _id: { $in: rows.map(row => row.listingId) } }).toArray();
    const byId = new Map(listings.map(listing => [String(listing._id), listing]));
    res.json({ bookings: rows.map(row => publicBooking(row, byId.get(String(row.listingId)))) });
  } catch (error) { next(error); }
});

app.get('/api/owner/bookings', requireAuth, currentUser, allowRoles('owner', 'admin'), async (req, res, next) => {
  try {
    const filter = req.user.role === 'admin' ? {} : { ownerId: req.user._id };
    const rows = await db.collection('bookings').find(filter).sort({ createdAt: -1 }).limit(1000).toArray();
    const listings = await db.collection('listings').find({ _id: { $in: rows.map(row => row.listingId) } }).toArray();
    const byId = new Map(listings.map(listing => [String(listing._id), listing]));
    res.json({ bookings: rows.map(row => publicBooking(row, byId.get(String(row.listingId)))) });
  } catch (error) { next(error); }
});

app.get('/api/admin/bookings', requireAuth, currentUser, allowRoles('admin'), async (_req, res, next) => {
  try {
    const rows = await db.collection('bookings').find({}).sort({ createdAt: -1 }).limit(1000).toArray();
    const listingIds = [...new Map(rows.map(row => [String(row.listingId), row.listingId])).values()];
    const driverIds = [...new Map(rows.filter(row => row.driverId).map(row => [String(row.driverId), row.driverId])).values()];
    const [listings, drivers] = await Promise.all([
      db.collection('listings').find({ _id: { $in: listingIds } }).toArray(),
      db.collection('users').find({ _id: { $in: driverIds } }).project({ fullName: 1 }).toArray()
    ]);
    const listingsById = new Map(listings.map(listing => [String(listing._id), listing]));
    const driversById = new Map(drivers.map(driver => [String(driver._id), driver.fullName]));
    res.json({
      bookings: rows.map(row => ({
        ...publicBooking(row, listingsById.get(String(row.listingId))),
        driverName: driversById.get(String(row.driverId)) || 'Unknown driver'
      }))
    });
  } catch (error) { next(error); }
});

app.patch('/api/bookings/:bookingCode/cancel', requireAuth, currentUser, allowRoles('driver'), async (req, res, next) => {
  try {
    const booking = await db.collection('bookings').findOneAndUpdate(
      { bookingCode: String(req.params.bookingCode), driverId: req.user._id, status: 'Upcoming' },
      { $set: { status: 'Cancelled', updatedAt: new Date() } },
      { returnDocument: 'after' }
    );
    if (!booking) return fail(res, 404, 'Upcoming booking not found.');
    const listing = await db.collection('listings').findOneAndUpdate(
      { _id: booking.listingId }, { $pull: { reservations: { bookingCode: booking.bookingCode } }, $set: { updatedAt: new Date() } }, { returnDocument: 'after' }
    );
    res.json({ booking: publicBooking(booking, listing) });
  } catch (error) { next(error); }
});

app.patch('/api/bookings/:bookingCode/status', requireAuth, currentUser, allowRoles('driver', 'owner', 'admin'), async (req, res, next) => {
  try {
    const status = String(req.body.status || '');
    if (!['Checked in', 'Completed'].includes(status)) return fail(res, 400, 'Status must be Checked in or Completed.');
    const filter = { bookingCode: String(req.params.bookingCode), status: status === 'Checked in' ? 'Upcoming' : 'Checked in' };
    if (req.user.role === 'driver') filter.driverId = req.user._id;
    else if (req.user.role === 'owner') filter.ownerId = req.user._id;
    const booking = await db.collection('bookings').findOneAndUpdate(
      filter, { $set: { status, updatedAt: new Date() } }, { returnDocument: 'after' }
    );
    if (!booking) return fail(res, 404, 'Booking not found, already updated, or outside your listings.');
    if (status === 'Completed') await db.collection('listings').updateOne(
      { _id: booking.listingId }, { $pull: { reservations: { bookingCode: booking.bookingCode } }, $set: { updatedAt: new Date() } }
    );
    const listing = await db.collection('listings').findOne({ _id: booking.listingId });
    res.json({ booking: publicBooking(booking, listing) });
  } catch (error) { next(error); }
});

app.get('/api/admin/listings', requireAuth, currentUser, allowRoles('admin'), async (req, res, next) => {
  try {
    const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : null;
    const filter = status ? { status } : {};
    const listings = await db.collection('listings').find(filter).sort({ createdAt: -1 }).limit(500).toArray();
    const ownerIds = [...new Map(listings.map(item => [String(item.ownerId), item.ownerId])).values()];
    const owners = await db.collection('users').find({ _id: { $in: ownerIds } }, { projection: { fullName: 1 } }).toArray();
    const ownerNames = new Map(owners.map(owner => [String(owner._id), owner.fullName]));
    res.json({ listings: listings.map(item => publicListing({ ...item, ownerName: ownerNames.get(String(item.ownerId)) || 'Parking Owner' })) });
  } catch (error) { next(error); }
});

app.patch('/api/admin/listings/:id/status', requireAuth, currentUser, allowRoles('admin'), async (req, res, next) => {
  try {
    const id = objectId(req.params.id);
    const status = String(req.body.status || '');
    if (!id) return fail(res, 400, 'Invalid listing ID.');
    if (!['approved', 'rejected', 'pending'].includes(status)) return fail(res, 400, 'Status must be approved, rejected, or pending.');
    const listing = await db.collection('listings').findOneAndUpdate(
      { _id: id }, { $set: { status, updatedAt: new Date(), reviewedBy: req.user._id } }, { returnDocument: 'after' }
    );
    if (!listing) return fail(res, 404, 'Listing not found.');
    res.json({ listing: publicListing(listing) });
  } catch (error) { next(error); }
});

app.get('/api/admin/users', requireAuth, currentUser, allowRoles('admin'), async (req, res, next) => {
  try {
    const role = String(req.query.role || 'all');
    if (!['all', 'driver', 'owner', 'admin'].includes(role)) return fail(res, 400, 'Choose all, driver, owner, or admin.');
    const filter = role === 'all' ? {} : { role };
    const users = await db.collection('users').find(filter, { projection: { passwordHash: 0 } })
      .sort({ createdAt: -1 }).limit(1000).toArray();
    res.json({ users: users.map(cleanUser) });
  } catch (error) { next(error); }
});

app.get('/api/admin/stats', requireAuth, currentUser, allowRoles('admin'), async (_req, res, next) => {
  try {
    const [users, listings, bookings] = await Promise.all([
      db.collection('users').aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]).toArray(),
      db.collection('listings').aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]).toArray(),
      db.collection('bookings').aggregate([{ $group: { _id: '$status', count: { $sum: 1 }, total: { $sum: '$total' } } }]).toArray()
    ]);
    const count = (rows, key) => rows.find(row => row._id === key)?.count || 0;
    const reservedValue = bookings.filter(row => row._id !== 'Cancelled').reduce((sum, row) => sum + row.total, 0);
    res.json({ users: { total: users.reduce((sum, row) => sum + row.count, 0), drivers: count(users, 'driver'), owners: count(users, 'owner') }, listings: { total: listings.reduce((sum, row) => sum + row.count, 0), pending: count(listings, 'pending'), approved: count(listings, 'approved') }, bookings: { total: bookings.reduce((sum, row) => sum + row.count, 0), reservedValue } });
  } catch (error) { next(error); }
});

app.patch('/api/admin/users/:id', requireAuth, currentUser, allowRoles('admin'), async (req, res, next) => {
  try {
    const id = objectId(req.params.id);
    if (!id) return fail(res, 400, 'Invalid user ID.');
    const fields = {};
    for (const key of ['fullName', 'phone', 'address']) {
      if (req.body[key] !== undefined) fields[key] = String(req.body[key]).trim().slice(0, key === 'address' ? 240 : 120);
    }
    if (req.body.status !== undefined) {
      if (!['active', 'suspended'].includes(req.body.status)) return fail(res, 400, 'Status must be active or suspended.');
      if (String(id) === String(req.user._id) && req.body.status !== 'active') return fail(res, 400, 'You cannot suspend your own admin account.');
      fields.status = req.body.status;
    }
    if (req.body.role !== undefined) {
      if (!['driver', 'owner', 'admin'].includes(req.body.role)) return fail(res, 400, 'Invalid user role.');
      if (String(id) === String(req.user._id) && req.body.role !== 'admin') return fail(res, 400, 'You cannot change your own admin role.');
      fields.role = req.body.role;
    }
    if (req.body.password) {
      if (String(req.body.password).length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
      fields.passwordHash = await bcrypt.hash(String(req.body.password), 12);
    }
    if (!Object.keys(fields).length) return fail(res, 400, 'There are no user changes to save.');
    fields.updatedAt = new Date();
    const user = await db.collection('users').findOneAndUpdate({ _id: id }, { $set: fields }, { returnDocument: 'after' });
    if (!user) return fail(res, 404, 'User not found.');
    res.json({ user: cleanUser(user) });
  } catch (error) { next(error); }
});

app.delete('/api/admin/users/:id', requireAuth, currentUser, allowRoles('admin'), async (req, res, next) => {
  try {
    const id = objectId(req.params.id);
    if (!id) return fail(res, 400, 'Invalid user ID.');
    if (String(id) === String(req.user._id)) return fail(res, 400, 'You cannot delete your own admin account.');
    const target = await db.collection('users').findOne({ _id: id });
    if (!target) return fail(res, 404, 'User not found.');
    const [listingCount, bookingCount] = await Promise.all([
      db.collection('listings').countDocuments({ ownerId: id }),
      db.collection('bookings').countDocuments({ $or: [{ driverId: id }, { ownerId: id }] })
    ]);
    if (listingCount || bookingCount) return fail(res, 409, 'This account has listings or bookings. Suspend it to preserve its database history.');
    const result = await db.collection('users').deleteOne({ _id: id });
    if (!result.deletedCount) return fail(res, 404, 'User not found.');
    res.json({ deleted: true, id: String(id) });
  } catch (error) { next(error); }
});

app.get('/api/images/:id', async (req, res, next) => {
  const id = objectId(req.params.id);
  if (!id) return fail(res, 400, 'Invalid image ID.');
  try {
    const file = await db.collection('parkingImages.files').findOne({ _id: id });
    if (!file) return fail(res, 404, 'Image not found.');
    res.set('Content-Type', file.contentType || file.metadata?.contentType || 'application/octet-stream');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    imagesBucket.openDownloadStream(id).on('error', next).pipe(res);
  } catch (error) { next(error); }
});

app.get('/api-docs', (_req, res) => {
  res.json({
    service: 'Parking Kothay API',
    note: 'Send the JWT as Authorization: Bearer <token>. Owner and administrator routes are role-protected.',
    routes: [
      'POST /api/auth/register', 'POST /api/auth/login', 'GET /api/auth/me', 'PATCH /api/users/me', 'POST /api/assistant/chat', 'DELETE /api/assistant/chat/:conversationId',
      'GET /api/listings (optional lat/lng returns available approved listings within 100 metres)', 'GET /api/owner/listings', 'POST /api/owner/listings (multipart images[])',
      'PATCH /api/owner/listings/:id', 'DELETE /api/owner/listings/:id',
      'POST /api/owner/listings/:id/images', 'DELETE /api/owner/listings/:id/images/:imageId',
      'POST /api/bookings', 'GET /api/bookings/mine', 'GET /api/owner/bookings', 'GET /api/admin/bookings', 'PATCH /api/bookings/:bookingCode/cancel', 'PATCH /api/bookings/:bookingCode/status',
      'GET /api/admin/listings?status=pending', 'PATCH /api/admin/listings/:id/status',
      'GET /api/admin/users?role=all|driver|owner|admin', 'GET /api/admin/stats', 'PATCH /api/admin/users/:id', 'DELETE /api/admin/users/:id', 'GET /api/images/:id'
    ]
  });
});

app.get('/', (_req, res) => res.sendFile(path.join(ROOT, 'index.html')));
app.get('/parking-kothay-logo.png', (_req, res) => res.sendFile(path.join(ROOT, 'mobile', 'assets', 'parking-kothay-logo.png')));

app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) return fail(res, 400, error.code === 'LIMIT_FILE_SIZE' ? 'Each image must be 5 MB or smaller.' : 'You can upload up to 8 images at a time.');
  const status = Number(error.status) || 500;
  if (status >= 500) console.error(error);
  return fail(res, status, status >= 500 ? 'The server could not complete that request.' : error.message);
});

async function start() {
  await client.connect();
  db = client.db(DB_NAME);
  imagesBucket = new GridFSBucket(db, { bucketName: 'parkingImages' });
  await Promise.all([
    db.collection('users').createIndex({ email: 1 }, { unique: true }),
    db.collection('listings').createIndex({ ownerId: 1, createdAt: -1 }),
    db.collection('listings').createIndex({ status: 1, area: 1 }),
    db.collection('listings').createIndex({ location: '2dsphere' }),
    db.collection('bookings').createIndex({ driverId: 1, createdAt: -1 }),
    db.collection('bookings').createIndex({ bookingCode: 1 }, { unique: true })
  ]);
  app.listen(PORT, () => console.log(`Parking Kothay is running at http://localhost:${PORT}`));
}

start().catch(error => {
  console.error('Could not connect to MongoDB:', error.message);
  process.exit(1);
});
