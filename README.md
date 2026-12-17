# Parking Kothay

**Find. Book. Park.**

Parking Kothay is a Dhaka parking marketplace for drivers and parking owners. The browser interface is a single HTML file, and the Node.js API stores real registered users, parking listings, uploaded listing photos, and reservations in MongoDB.

## What is stored in MongoDB

- **Users:** name, email, phone, address, role, account status, and timestamps. Passwords are stored as bcrypt hashes, never as plain text.
- **Listings:** owner, property details, Google Maps link and coordinates, vehicle types, prices, capacity, availability, approval status, and timestamps.
- **Photos:** original image bytes are uploaded to a MongoDB GridFS bucket; listing documents keep references to those images. GridFS uses file and chunk collections for stored files. See [MongoDB GridFS documentation](https://www.mongodb.com/docs/drivers/node/current/crud/gridfs/).
- **Bookings:** driver, listing, vehicle, date, time, duration, rate, total, and status.

For Atlas configuration, database setup, and the 60-record Bashundhara OpenStreetMap demo seed, follow [MongoDB setup](docs/database.md). The sample seed only writes to the dedicated `parking_kothay_bashundhara_demo` database and leaves user and booking collections untouched.

## Features

- Separate Driver, Parking Owner, and Administrator workspaces.
- Registration and role-based sign-in backed by MongoDB.
- Parking Owners must provide a phone number when registering and add one to their profile before submitting listings.
- Driver search, booking, booking history, cancellation, and QR pass.
- Nearby map search centered on a map click or device location. MongoDB's `2dsphere` index returns approved listings with rentable capacity inside a fixed 100 m radius, nearest first.
- Search availability by date, arrival time, duration, and vehicle; the server reserves overlapping time ranges atomically to prevent concurrent overbooking.
- Owner listing creation, editing, deletion, availability changes, photo upload, and earnings. Only administrators can view the user directory.
- Google Maps share links on new listings.
- Admin listing approvals and user management, including account edits and suspension.
- SmartGuide for drivers and parking owners, with role-scoped conversation context, live approved-listing and personal booking lookups, English/Bangla/Banglish guidance, a local fallback, and a new-conversation control. User and listing data are not sent to Gemini; AI is used only to phrase general app guidance when configured.
- A React Native + Expo mobile app in `mobile/`, with TypeScript, AsyncStorage sessions, the supplied logo, date/time-aware name and 100 m location search, QR booking passes, driver check-in/out, owner listing management and earnings, an admin-only role-filtered user directory, admin listing views, and SmartGuide.
- Car and SUV rates are capped at ৳50/hour; motorcycle rates are ৳30/hour.
- MongoDB is the source of truth for user accounts, listings, listing photos, and bookings.

## Requirements

- Node.js 20 or later.
- A MongoDB database. MongoDB Atlas is an easy hosted option; a local MongoDB server also works.

## Configure MongoDB Atlas

1. Create an Atlas project and cluster, then create a database user.
2. Add the IP address of the computer that will run the app to the Atlas IP access list. Atlas only accepts connections from allowed IP addresses. See [Atlas connection setup](https://www.mongodb.com/docs/atlas/driver-connection/) and [IP access lists](https://www.mongodb.com/docs/atlas/security/ip-access-list/).
3. Copy the Node.js driver connection string from Atlas.

## Run locally

From the project folder in PowerShell:

```powershell
Copy-Item .env.example .env
```

Edit `.env` and set:

- `MONGODB_URI` to your Atlas connection string or local MongoDB URI.
- `MONGODB_DB_NAME` to `parking_kothay_bashundhara_demo` for the sample dataset (or another name if you are not running that seeder).
- `JWT_SECRET` to a new random secret of at least 32 characters.
- `ADMIN_EMAIL` and `ADMIN_PASSWORD` to the first administrator account. The seed script requires an admin password of at least 12 characters.

Optional project configuration:

- `GEMINI_API_KEY` enables Gemini-assisted wording for general app guidance. Keep the key only in the server `.env`; current listings and personal account data are answered from MongoDB and are not sent to Gemini.
- `GEMINI_MODEL` defaults to `gemini-2.0-flash`.
- `SUPPORT_HOTLINE` and `SUPPORT_EMAIL` should remain blank until the project owner provides real contacts. Blank or placeholder values are never shown as support details.

SmartGuide keeps up to eight recent chat messages in server memory, scoped to the signed-in user and conversation ID, and expires them after 30 minutes. Starting a new conversation clears its context. Messages are size-limited and rate-limited; passwords, one-time codes, and card numbers are not forwarded to Gemini. Listing descriptions are treated as untrusted content. SmartGuide labels live project data, general app guidance, and fallbacks separately. Pending or synthetic demo listings are not recommended as bookable, and availability is rechecked by the booking API.

Then install dependencies, create the first administrator, and start the API and website:

```bash
npm install
npm run seed:bashundhara
npm run seed:admin
npm start
```

The Bashundhara seed imports 60 synthetic sample listings at OpenStreetMap-mapped buildings, validates that their locality is Bashundhara Residential Area, and uses mapped street/block addresses where available. Listings stay pending until you verify them. Read [the database guide](docs/database.md) before seeding.

Run the automated map, geospatial search, and availability validation checks with `npm test`.

Open [http://localhost:3000](http://localhost:3000). Use this address instead of opening `index.html` directly so the frontend can reach the API.

To enable Gemini, add a Google AI Studio API key to `GEMINI_API_KEY`. Keep the key in the server `.env`; it is never sent to the browser or mobile client. `GEMINI_MODEL` can be changed if the default model is unavailable for your API key. When the AI provider is missing or unavailable, SmartGuide identifies its local fallback. Set `SUPPORT_HOTLINE` and/or `SUPPORT_EMAIL` only to contacts supplied by the project owner; otherwise support requests explain that contacts are not configured.

Drivers and parking owners can register from the login page. Administrator accounts cannot be created from public registration; create the first one with `npm run seed:admin`. Later, an administrator can edit user roles in the Admin workspace.

## Nearby search and map locations

In Find Parking, click the map to choose a search center or use the location button. The `100m` control searches from the map center. The API uses MongoDB's `2dsphere` index with a fixed 100 metre radius and returns the nearest approved spaces. It checks capacity for the selected Dhaka date, arrival time, duration, and vehicle before showing a rentable listing.

Google Maps share links must resolve to the exact dropped pin coordinates. Full links with coordinates are parsed directly; short links are followed through Google Maps redirects only. If no precise coordinates can be read, the owner is asked to copy a link for the exact dropped pin. The app does not replace it with an approximate neighborhood center.

Booking windows are kept with each listing. The server reserves a space atomically before creating a booking, restores the reservation if the booking write fails, and releases it on cancellation or owner completion. Search availability is an estimate; the server rechecks when the driver confirms.

## Update data

- Drivers and owners can update their account details in their workspace.
- Owners can create, edit, and delete listings. Listing photos are optional during creation, stored in GridFS, and can be added later to an individual listing.
- Admins can approve or reject listings and edit or suspend user accounts.
- Bookings are written to MongoDB. Time ranges reserve capacity only for overlapping requests; cancellation and owner completion release that reservation.
- API route summaries are available at [http://localhost:3000/api-docs](http://localhost:3000/api-docs) while the server is running.

## Run the mobile app

The mobile app lives in `mobile/` and uses Expo SDK 58, React Native, TypeScript, AsyncStorage, Expo ImagePicker, and Expo Location. The current Expo SDK requires Node.js 22.13 or later for the mobile tooling. Install dependencies and start Expo from that directory:

```bash
cd mobile
npm ci
npx expo login
npx expo start --lan
```

For this Expo Go development setup, sign in to Expo Go and Expo CLI with the same Expo account; `npx expo login` authenticates the CLI. This is only for opening the development preview, not for signing in to Parking Kothay. Use `--lan` for a physical phone; `--localhost` is only reachable from the development computer or an emulator. The phone and computer must be on the same network.

The app replaces the default `localhost` API host with the Expo development host when running in Expo Go. If needed, set the API address in the mobile Profile screen: use `http://10.0.2.2:3000/api` for the Android emulator, `http://localhost:3000/api` for the iOS simulator, or `http://<your-computer-lan-ip>:3000/api` for a physical phone. AsyncStorage saves that setting and the JWT session on the device. Location access is requested after driver sign-in and when the driver selects the 100 m search option.

For distribution without Expo Go, build an installable Android app or an iOS TestFlight build. The mobile app still needs an API URL reachable by its users; a computer's LAN address only works on that local network. Expo accounts are not required for end users of an installed app.

## API overview

All API routes are served from `/api`. Protected routes require `Authorization: Bearer <token>`.

| Purpose | Routes |
| --- | --- |
| Authentication | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` |
| SmartGuide | `POST /api/assistant/chat` |
| User profile | `PATCH /api/users/me` |
| Public listings | `GET /api/listings` |
| Owner listings and images | `GET /api/owner/listings`, `POST /api/owner/listings`, `PATCH` and `DELETE /api/owner/listings/:id`, image upload/removal routes |
| Bookings | `POST /api/bookings`, `GET /api/bookings/mine`, `GET /api/owner/bookings`, cancel and owner status routes |
| Admin | Listing approval routes and user list/edit/delete routes under `/api/admin`; `GET /api/admin/users?role=driver|owner|admin|all` |
| Stored image | `GET /api/images/:id` |

## Project files

```text
.
├── index.html
├── server.js
├── seed-admin.js
├── package.json
├── mobile/                 # Expo React Native app
├── .env.example
├── .gitignore
└── README.md
```

## Push to GitHub and deployment

Commit `index.html`, `server.js`, `seed-admin.js`, `package.json`, `.env.example`, `.gitignore`, and `README.md`. **Do not commit `.env`**: it contains your MongoDB credentials and JWT secret, and is excluded by `.gitignore`.

GitHub stores the source code but does not run this Node.js API or MongoDB database by itself. To use the app outside your computer, deploy the Node server to a hosting service and configure `MONGODB_URI`, `MONGODB_DB_NAME`, and `JWT_SECRET` as private environment variables there. Serve the frontend from the same Node app so it can call the API on the same origin. A GitHub Pages deployment alone will only host the static HTML; it will not run this API or connect the app to MongoDB.

## Important limitations

This app provides account management, owner listings, admin approvals, driver reservations, and website-specific SmartGuide help. SmartGuide does not process bookings, change listings, or handle payments. Payment processing is not connected; QR check-in is manual; and web/mobile bearer tokens are stored on-device. Use a separate development database and strong credentials while testing.

