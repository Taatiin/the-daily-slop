/**
 * Share endpoint for WhatsApp / social crawlers + short link storage (/s/<id>).
 *
 * - POST /api/share          -> Stores article payload & returns { id, shortUrl }
 * - GET  /s/<id>             -> Rewritten to /api/share?id=<id>
 * - GET  /api/share?id=<id>  -> Crawlers get OG tags (Image + Title + Subheadline);
 *                               Humans get 302 redirect to /?id=<id>
 * - GET  /api/share?d=<blob> -> Legacy/fallback compressed payload support
 */

const zlib = require('zlib');
const crypto = require('crypto');

// In-memory store for warm serverless instances (paired with Upstash/Vercel KV when configured)
const memoryStore = globalThis.__dailySlopShares || (globalThis.__dailySlopShares = new Map());

function generateShortId() {
  return crypto.randomBytes(5).toString('base64url').slice(0, 7);
}

async function saveSharedPayload(id, payload) {
  memoryStore.set(id, payload);
  if (memoryStore.size > 500) {
    const firstKey = memoryStore.keys().next().value;
    memoryStore.delete(firstKey);
  }

  // Optional persistent KV (Vercel KV / Upstash Redis) if env vars exist
  const kvUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const kvToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (kvUrl && kvToken) {
    try {
      await fetch(`${kvUrl.replace(/\/$/, '')}/set/share:${id}?EX=2592000`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${kvToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
    } catch {
      // Ignore KV write failure; memoryStore still holds it
    }
  }
}

async function loadSharedPayload(id) {
  if (!id) return null;
  if (memoryStore.has(id)) return memoryStore.get(id);

  const kvUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const kvToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (kvUrl && kvToken) {
    try {
      const res = await fetch(`${kvUrl.replace(/\/$/, '')}/get/share:${id}`, {
        headers: { Authorization: `Bearer ${kvToken}` }
      });
      if (res.ok) {
        const json = await res.json();
        if (json && json.result) {
          const parsed = typeof json.result === 'string' ? JSON.parse(json.result) : json.result;
          memoryStore.set(id, parsed);
          return parsed;
        }
      }
    } catch {
      // Ignore KV read failure
    }
  }
  return null;
}

function b64UrlToBuffer(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(b64, 'base64');
}

function decodePayload(raw) {
  if (!raw) return null;
  try {
    const str = String(raw);
    const json = str.startsWith('z')
      ? zlib.inflateRawSync(b64UrlToBuffer(str.slice(1))).toString('utf8')
      : b64UrlToBuffer(str).toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isShareCrawler(ua) {
  const u = (ua || '').toLowerCase();
  return (
    u.includes('whatsapp') ||
    u.includes('facebookexternalhit') ||
    u.includes('facebot') ||
    u.includes('twitterbot') ||
    u.includes('telegrambot') ||
    u.includes('slackbot') ||
    u.includes('linkedinbot') ||
    u.includes('discordbot') ||
    u.includes('embedly') ||
    u.includes('skypeuripreview') ||
    u.includes('preview')
  );
}

function getOrigin(req) {
  const siteUrl = process.env.SITE_URL || '';
  if (siteUrl) return siteUrl.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'the-daily-slop.vercel.app';
  return `${proto}://${host}`.replace(/\/$/, '');
}

async function handler(req, res) {
  const origin = getOrigin(req);

  // 1. POST: Save article and return ultra-short link (/s/<id>)
  if (req.method === 'POST') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      if (!body || !body.h) {
        return res.status(400).json({ error: 'Missing headline' });
      }
      const id = generateShortId();
      await saveSharedPayload(id, body);
      return res.status(200).json({
        id,
        shortUrl: `${origin}/s/${id}`
      });
    } catch {
      return res.status(500).json({ error: 'Could not create short link' });
    }
  }

  // 2. GET: Resolve either ?id=<shortId> or legacy ?d=<compressed>
  const q = req.query || {};
  const shortId = q.id ? String(q.id).replace(/[^a-zA-Z0-9_-]/g, '') : '';
  const rawD = q.d ? String(q.d) : '';

  let data = null;
  if (shortId) {
    data = await loadSharedPayload(shortId);
  } else if (rawD) {
    data = decodePayload(rawD);
  }

  // JSON mode for the frontend reader when opening /?id=<shortId>
  if (q.format === 'json') {
    if (!data) return res.status(404).json({ error: 'Article not found' });
    res.setHeader('Cache-Control', 'public, s-maxage=3600');
    return res.status(200).json(data);
  }

  const homeUrl = `${origin}/`;
  const ua = req.headers['user-agent'] || '';
  const crawler = isShareCrawler(ua);

  // Redirect human visitors straight into the newspaper reader
  if (!crawler && (shortId || rawD)) {
    const dest = shortId
      ? `${homeUrl}?id=${encodeURIComponent(shortId)}`
      : `${homeUrl}?s=${encodeURIComponent(rawD)}`;
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    res.writeHead(302, { Location: dest });
    return res.end();
  }

  // Build Open Graph metadata for WhatsApp preview (Image + Title + Subheadline)
  const title = String((data && data.h) || 'The Daily Slop — AI Broadsheet & English Press').slice(0, 200);
  const subheadline = String((data && data.s) || '').trim();
  const desc = String(
    subheadline ||
      (Array.isArray(data?.b) && data.b[0]) ||
      'Interactive English newspaper: satire, adapted news, and vocabulary practice.'
  ).slice(0, 280);

  const rawImage = String((data && data.i) || '').trim();
  const safeImage = /^https?:\/\//i.test(rawImage)
    ? rawImage
    : `${origin}/og-image.jpg`;

  const canonicalShareUrl = shortId
    ? `${origin}/s/${shortId}`
    : rawD
      ? `${origin}/api/share?d=${encodeURIComponent(rawD)}`
      : homeUrl;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${esc(title)} — The Daily Slop</title>
  <meta name="description" content="${esc(desc)}" />
  <meta property="og:type" content="${data ? 'article' : 'website'}" />
  <meta property="og:site_name" content="The Daily Slop" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:image" content="${esc(safeImage)}" />
  <meta property="og:image:secure_url" content="${esc(safeImage)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:url" content="${esc(canonicalShareUrl)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(desc)}" />
  <meta name="twitter:image" content="${esc(safeImage)}" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
</head>
<body>
  <p><a href="${esc(homeUrl)}">Read in The Daily Slop</a></p>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).send(html);
}

module.exports = handler;
module.exports.default = handler;
```[cite: 4]
