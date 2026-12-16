/**
 * Share endpoint for WhatsApp / social crawlers + short link storage (/s/<id>).
 *
 * - POST /api/share          -> Stores article payload & returns { id, shortUrl }
 * - GET  /s/<id>             -> Rewritten to /api/share?id=<id>
 * - GET  /api/share?id=<id>  -> Crawlers get OG tags (Image + Title + Subheadline);
 *                               Humans get 302 redirect to /?id=<id>
 * - GET  /api/share?d=<blob> -> Legacy/fallback compressed payload support
 */

import zlib from 'zlib';

function b64UrlToBuffer(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(b64, 'base64');
}

function decodePayload(raw) {
  if (!raw) return null;
  try {
    let str = String(raw);
    let json;
    if (str.startsWith('z')) {
      const buf = b64UrlToBuffer(str.slice(1));
      json = zlib.inflateRawSync(buf).toString('utf8');
    } else {
      json = b64UrlToBuffer(str).toString('utf8');
    }
    return JSON.parse(json);
  } catch {
    return null;
  }
}

// Función de escape corregida (la original estaba rota)
function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

export default async function handler(req, res) {
  const q = req.query || {};
  const rawD = q.d ? String(q.d) : '';
  const data = decodePayload(rawD);

  const title = String((data && data.h) || q.title || 'The Daily Slop').slice(0, 220);
  const subheadline = String((data && data.s) || q.sub || '').slice(0, 300);
  const desc = String(
    subheadline ||
      q.desc ||
      (Array.isArray(data?.b) && data.b[0]) ||
      'English-learning broadsheet — satirical & adapted news for language practice.'
  ).slice(0, 280);

  const image = String((data && data.i) || q.image || '').trim();
  
  const siteUrl = process.env.SITE_URL || '';
  const host =
    siteUrl ||
    (req.headers['x-forwarded-proto'] && req.headers['x-forwarded-host']
      ? `${req.headers['x-forwarded-proto']}://${req.headers['x-forwarded-host']}`
      : 'https://thedailyslop.vercel.app');

  const origin = host.replace(/\/$/, '');
  const homeUrl = origin + '/';
  const shareUrl = rawD
    ? `${origin}/api/share?d=${encodeURIComponent(rawD)}`
    : homeUrl;

  const safeImage = /^https?:\/\//i.test(image)
    ? image
    : `${origin}/api/og`; // Usa tu generador de SVG como fallback

  const pageTitle = `${title} — The Daily Slop`;
  const ua = req.headers['user-agent'] || '';
  const crawler = isShareCrawler(ua);

  // 1. Humanos: Redirección 302 a la app real
  if (!crawler && rawD) {
    const dest = `${homeUrl}?s=${encodeURIComponent(rawD)}`;
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    res.writeHead(302, { Location: dest });
    return res.end();
  }

  // 2. Crawlers (WhatsApp): Devolver HTML con Meta Tags completos
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${esc(pageTitle)}</title>
  
  <meta property="og:site_name" content="The Daily Slop">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:url" content="${esc(shareUrl)}">
  <meta property="og:image" content="${esc(safeImage)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(desc)}">
  <meta name="twitter:image" content="${esc(safeImage)}">
</head>
<body style="font-family: Georgia, serif; text-align: center; padding: 50px;">
  <h1>${esc(title)}</h1>
  <p>${esc(desc)}</p>
  <a href="${esc(rawD ? homeUrl + '?s=' + encodeURIComponent(rawD) : homeUrl)}" 
     style="font-size: 1.2em; color: #8b1e1e; text-decoration: none; border-bottom: 2px solid #8b1e1e;">
     Open in The Daily Slop
  </a>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).send(html);
}
