# MongoDB setup

Parking Kothay's Node/Express API connects to MongoDB. The browser and mobile apps call that API; they should not connect directly to MongoDB or contain the database password.

## Collections

- `users`: registered drivers, parking owners, and admins. Stores `fullName`, unique `email`, `phone`, `address`, `role`, `status`, a bcrypt `passwordHash`, and timestamps. Plain text passwords are never stored.
- `listings`: owner reference, name, area, address, Google Maps link, GeoJSON point, vehicle types, hourly/daily/monthly rates, capacity, approval status, optional image references, and timestamps. Cars/SUVs are capped at ৳50/hour; motorcycles use ৳30/hour.
- `bookings`: driver/listing/owner references, vehicle, date/time, duration, rate, total, booking code, status, and timestamps.
- `parkingImages.files` and `parkingImages.chunks`: MongoDB GridFS stores image bytes. A listing starts with `images: []`; photos can be uploaded later to that specific listing.

The API creates the unique user email index, 2dsphere listing index, and booking indexes on startup. The 100 m search runs on the listings' GeoJSON points.

## Create a fresh database and add sample Bashundhara listings

1. In MongoDB Atlas, create a cluster and a database user. Add your computer's IP address to the Atlas Network Access list.
2. Copy `.env.example` to `.env`. Set the Atlas `MONGODB_URI` and keep `MONGODB_DB_NAME=parking_kothay_bashundhara_demo`. This dedicated name protects another project database from the sample seeder.
3. Set a private `JWT_SECRET` of at least 32 characters and a unique admin email/password. Set `OSM_USER_AGENT` to a project-identifying name with a contact email; do not leave the example email.
4. Install and seed:

   ```powershell
   npm install
   npm run seed:bashundhara
   npm run seed:admin
   npm start
   ```

5. Open `http://localhost:3000`, sign in as the administrator, review sample listings, and replace/verify their addresses, block, owner, rates, spaces, and availability before approving any listing.

The Bashundhara seeder makes one Nominatim place lookup and one bounded Overpass query for mapped buildings and named roads. If Overpass returns HTTP 502, 503, or 504, it falls back to one bounded OpenStreetMap map request. It checks candidate building locations with Photon and only accepts points whose mapped district is Bashundhara Residential Area. Addresses use mapped house numbers, street names, and block/locality data when available, followed by Bashundhara Residential Area, Dhaka, Bangladesh. It does not invent block letters. Every newly imported listing has `isSynthetic: true`, `seedSet`, no owner, and `status: "pending"`. They cannot be booked until manually verified and approved. User registrations and all other records remain separate.

To replace only those sample listings, run `npm run seed:bashundhara -- --reset`. The script refuses to write unless the database name is exactly `parking_kothay_bashundhara_demo`, and it refuses to delete non-seed listing documents. It never drops the database, users, bookings, or images.

To repair addresses and locations on an existing 60-record seed, run `npm run seed:bashundhara -- --repair-existing`. This keeps the listing IDs and current statuses, updates only seed records, and stops if any bookings refer to them.

New users are added through the app's registration flow. New owner listings are added through the owner form and stored by the API. Photos are optional at creation; owners can add or remove up to eight images on an individual listing later. Image files are stored in MongoDB GridFS, not committed to Git.

## OpenStreetMap attribution

OpenStreetMap data is made available under the Open Database License (ODbL). Credit the source as **© OpenStreetMap contributors** and link to [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright). The seeder identifies itself to Nominatim and Photon with `OSM_USER_AGENT`; keep geocoder use limited to this sample import and follow the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) and [Overpass API guidance](https://wiki.openstreetmap.org/wiki/Overpass_API).

## Keep credentials and real data private

Commit `.env.example`, never `.env`. `.gitignore` excludes `.env`, local MongoDB files, and `node_modules`. Do not put a MongoDB URI, JWT secret, real password, or private user data in GitHub. GitHub Pages only serves static files; the MongoDB-connected backend must run on a Node hosting service with secrets set in that service's environment.
