/**
 * The Daily Slop — Share endpoint (Vercel Serverless Function)
 *
 * POST /api/share        -> guarda el artículo y devuelve { id, shortUrl }
 * GET  /s/:id            -> (rewrite) /api/share?id=:id
 * GET  /api/share?id=..  -> HTML con Open Graph + redirect automático a la noticia
 * GET  /api/share?id=..&format=json -> payload para el lector del frontend
 * GET  /api/share?d=..   -> soporte legacy de payload comprimido
 *
 * Persistencia:
 *  - Con KV/Upstash configurado: id corto aleatorio + guardado persistente.
 *  - Sin KV: el id es el artículo comprimido (self-contained). El link no caduca
 *    ni depende de la memoria del servidor.
 *
 * Caché:
 *  - Una sola respuesta HTML para bots y personas (OG + location.replace).
 *    No se varía por User-Agent, así el edge nunca sirve "la versión de bots"
 *    a una persona.
 */

const zlib = require('zlib');
const crypto = require('crypto');

const memoryStore =
  globalThis.__dailySlopShares || (globalThis.__dailySlopShares = new Map());
const MAX_MEM = 500;

/* ------------------------------ almacenamiento ------------------------------ */

function kvConfig() {
  const url =
    process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
  const token =
    process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

function trimMemory() {
  while (memoryStore.size > MAX_MEM) {
    const firstKey = memoryStore.keys().next().value;
    memoryStore.delete(firstKey);
  }
}

async function kvSet(id, payload) {
  const kv = kvConfig();
  if (!kv) return false;
  try {
    const r = await fetch(`${kv.url}/set/share:${id}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${kv.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function kvGet(id) {
  const kv = kvConfig();
  if (!kv) return null;
  try {
    const r = await fetch(`${kv.url}/get/share:${id}`, {
      headers: { Authorization: `Bearer ${kv.token}` },
    });
    if (!r.ok) return null;
    const json = await r.json();
    if (!json || !json.result) return null;
    return typeof json.result === 'string' ? JSON.parse(json.result) : json.result;
  } catch {
    return null;
  }
}

function generateShortId() {
  return crypto.randomBytes(5).toString('base64url').slice(0, 7);
}

/* ------------------------- payload comprimido (legacy) ------------------------ */

function b64UrlToBuffer(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(b64, 'base64');
}

function encodePayload(obj) {
  const json = Buffer.from(JSON.stringify(obj), 'utf8');
  return 'z' + zlib.deflateRawSync(json).toString('base64url');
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

async function savePayload(payload) {
  if (kvConfig()) {
    const id = generateShortId();
    memoryStore.set(id, payload);
    trimMemory();
    const ok = await kvSet(id, payload);
    if (ok) return id;
    // Si KV falla, no perdemos el link: caemos al modo self-contained.
  }
  return encodePayload(payload);
}

async function loadPayload(id) {
  if (!id) return null;
  // Links self-contained (llevan el artículo adentro).
  if (id.length > 24 && id[0] === 'z') {
    const decoded = decodePayload(id);
    if (decoded) return decoded;
  }
  if (memoryStore.has(id)) return memoryStore.get(id);
  const fromKv = await kvGet(id);
  if (fromKv) {
    memoryStore.set(id, fromKv);
    trimMemory();
    return fromKv;
  }
  return null;
}

/* --------------------------------- utilidades -------------------------------- */

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function paraText(p) {
  if (typeof p === 'string') return p;
  if (p && typeof p === 'object') return String(p.text || '');
  return '';
}

function firstBodyText(b) {
  if (!Array.isArray(b)) return '';
  for (const p of b) {
    const t = paraText(p).trim();
    if (t) return t;
  }
  return '';
}

function firstBodyImage(b) {
  if (!Array.isArray(b)) return '';
  for (const p of b) {
    if (p && typeof p === 'object' && p.imageUrl) return String(p.imageUrl).trim();
  }
  return '';
}

function getOrigin(req) {
  const siteUrl = process.env.SITE_URL || '';
  if (siteUrl) return siteUrl.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host =
    req.headers['x-forwarded-host'] ||
    req.headers.host ||
    'the-daily-slop.vercel.app';
  return `${proto}://${host}`.replace(/\/$/, '');
}

/* ---------------------------------- handler ---------------------------------- */

async function handler(req, res) {
  const origin = getOrigin(req);

  // 1) POST: guardar artículo y devolver link.
  if (req.method === 'POST') {
    try {
      const body =
        typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      if (!body || !body.h) {
        return res.status(400).json({ error: 'Missing headline' });
      }
      const id = await savePayload(body);
      return res.status(200).json({ id, shortUrl: `${origin}/s/${id}` });
    } catch {
      return res.status(500).json({ error: 'Could not create share link' });
    }
  }

  // 2) GET: resolver ?id= o ?d= (legacy).
  const q = req.query || {};
  const id = q.id ? String(q.id).replace(/[^a-zA-Z0-9_-]/g, '') : '';
  const rawD = q.d ? String(q.d) : '';

  let data = null;
  if (id) data = await loadPayload(id);
  if (!data && rawD) data = decodePayload(rawD);

  // 2a) JSON para el lector del frontend.
  if (q.format === 'json') {
    if (!data) return res.status(404).json({ error: 'Article not found' });
    res.setHeader('Cache-Control', 'public, s-maxage=31536000, immutable');
    return res.status(200).json(data);
  }

  // 2b) HTML único para bots y personas: OG + redirect automático.
  const dest = id
    ? `${origin}/?id=${encodeURIComponent(id)}`
    : rawD
      ? `${origin}/?s=${encodeURIComponent(rawD)}`
      : `${origin}/`;

  const title = String(
    (data && data.h) || 'The Daily Slop — AI Broadsheet & English Press'
  ).slice(0, 200);
  const subheadline = String((data && data.s) || '').trim();
  const desc = String(
    subheadline ||
      firstBodyText(data && data.b) ||
      'Interactive English newspaper: satire, adapted news, and vocabulary practice.'
  ).slice(0, 280);

  const rawImage = String((data && data.i) || '').trim() || firstBodyImage(data && data.b);
  const safeImage = /^https?:\/\//i.test(rawImage)
    ? rawImage
    : `${origin}/og-image.jpg`;

  const canonical = id
    ? `${origin}/s/${id}`
    : rawD
      ? `${origin}/api/share?d=${encodeURIComponent(rawD)}`
      : `${origin}/`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="noindex">
<link rel="icon" type="image/svg+xml" href="${origin}/favicon.svg">
<meta property="og:type" content="article">
<meta property="og:site_name" content="The Daily Slop">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(safeImage)}">
<meta property="og:image:alt" content="${esc(title)}">
<meta property="og:url" content="${esc(canonical)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(safeImage)}">
<script>window.location.replace(${JSON.stringify(dest)});</script>
<noscript><meta http-equiv="refresh" content="0;url=${esc(dest)}"></noscript>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
    background:#f5f1e8;color:#1c1917;font-family:Georgia,'Times New Roman',serif;padding:1.5rem;}
  .card{max-width:560px;width:100%;background:#fff;border:1px solid #a8a29e;
    border-top:6px solid #b91c1c;padding:1.75rem;box-shadow:0 10px 30px rgba(28,25,23,.12);}
  .kicker{font-size:.7rem;letter-spacing:.18em;text-transform:uppercase;color:#b45309;font-weight:700;}
  h1{font-size:1.5rem;line-height:1.2;margin:.5rem 0 .75rem;}
  p{color:#57534e;font-size:.95rem;line-height:1.5;margin:0 0 1.25rem;}
  a.btn{display:inline-block;background:#1c1917;color:#fef3c7;text-decoration:none;
    font-weight:700;padding:.7rem 1.2rem;font-size:.85rem;letter-spacing:.06em;text-transform:uppercase;}
  a.btn:hover{background:#44403c;}
  .foot{margin-top:1.25rem;font-size:.75rem;color:#a8a29e;font-style:italic;}
</style>
</head>
<body>
<main class="card">
  <div class="kicker">The Daily Slop</div>
  <h1>${esc(title)}</h1>
  <p>${esc(desc)}</p>
  <a class="btn" href="${esc(dest)}">Read in The Daily Slop</a>
  <div class="foot">Abriendo la edición… si no avanza solo, tocá el botón.</div>
</main>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader(
    'Cache-Control',
    data
      ? 'public, s-maxage=31536000, stale-while-revalidate=86400'
      : 'no-store'
  );
  return res.status(200).send(html);
}

module.exports = handler;
module.exports.default = handler;
