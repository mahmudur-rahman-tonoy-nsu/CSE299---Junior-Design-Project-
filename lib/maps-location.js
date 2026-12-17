'use strict';

function validMapsUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && (
      host === 'maps.app.goo.gl' || host === 'goo.gl' || host === 'google.com' || host.endsWith('.google.com')
    );
  } catch {
    return false;
  }
}

function coordinatesFromMapsUrl(mapUrl) {
  try {
    const url = new URL(mapUrl);
    const candidates = [url.href, ...url.searchParams.values()];
    for (const text of candidates) {
      const match = text.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/) ||
        text.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/i) ||
        text.match(/(?:q|query|destination|center|ll)=(-?\d{1,2}\.\d+)[,%2C]+(-?\d{1,3}\.\d+)/i) ||
        text.match(/\/place\/(-?\d{1,2}\.\d+)[,%2C]+(-?\d{1,3}\.\d+)/i);
      if (!match) continue;
      const latitude = Number(match[1]);
      const longitude = Number(match[2]);
      if (latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180) return [longitude, latitude];
    }
  } catch { /* The caller handles an invalid URL. */ }
  return null;
}

async function resolveCoordinatesFromMapsUrl(mapUrl, { fetchImpl = fetch, timeoutMs = 1200 } = {}) {
  const direct = coordinatesFromMapsUrl(mapUrl);
  if (direct) return direct;
  let current = new URL(mapUrl);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (!validMapsUrl(current.href)) break;
    let response;
    try { response = await fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) }); }
    catch { break; }
    const location = response.headers.get('location');
    if (!location) break;
    try { current = new URL(location, current); } catch { break; }
    if (!validMapsUrl(current.href)) break;
    const resolved = coordinatesFromMapsUrl(current.href);
    if (resolved) return resolved;
  }
  return null;
}

module.exports = { validMapsUrl, coordinatesFromMapsUrl, resolveCoordinatesFromMapsUrl };
