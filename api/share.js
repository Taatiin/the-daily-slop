/**
 * Share endpoint for WhatsApp / social crawlers + redirect humans into the app.
 *
 *   /api/share?d=<payload>
 *
 * Payload is base64url JSON, optionally deflate-raw compressed with a leading "z":
 *   h headline, s subheadline, i image, l level, c category, a author, b body[]
 *
 * Crawlers (WhatsApp, etc.) receive OG meta HTML.
 * Humans are redirected to /?s=<same payload> so the real diary opens the article.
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
  const level = String((data && data.l) || q.level || '').slice(0, 10);
  const category = String((data && data.c) || q.category || '').slice(0, 80);

  const siteUrl = process.env.SITE_URL || '';
  const host =
    siteUrl ||
    (req.headers['x-forwarded-proto'] && req.headers['x-forwarded-host']
      ? `${req.headers['x-forwarded-proto']}://${req.headers['x-forwarded-host']}`
      : 'https://the-daily-slop.vercel.app');

  const origin = host.replace(/\/$/, '');
  const homeUrl = origin + '/';
  const shareUrl = rawD
    ? `${origin}/api/share?d=${encodeURIComponent(rawD)}`
    : homeUrl;

  const safeImage = /^https?:\/\//i.test(image)
    ? image
    : 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?auto=format&fit=crop&w=1200&q=80';

  const pageTitle = `${title} — The Daily Slop`;
  const ua = req.headers['user-agent'] || '';
  const crawler = isShareCrawler(ua);

  // Humans: jump straight into the real newspaper with the article open
  if (!crawler && rawD) {
    const dest = `${homeUrl}?s=${encodeURIComponent(rawD)}`;
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    res.writeHead(302, { Location: dest });
    return res.end();
  }

  // Crawlers (and fallback without payload): OG meta for WhatsApp preview
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${esc(pageTitle)}</title>
  <meta name="description" content="${esc(desc)}" />
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="The Daily Slop" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:image" content="${esc(safeImage)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:url" content="${esc(shareUrl)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(desc)}" />
  <meta name="twitter:image" content="${esc(safeImage)}" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  ${!crawler ? `<meta http-equiv="refresh" content="0;url=${esc(homeUrl)}" />` : ''}
</head>
<body>
  <p><a href="${esc(rawD ? homeUrl + '?s=' + encodeURIComponent(rawD) : homeUrl)}">Open in The Daily Slop</a></p>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).send(html);
}
