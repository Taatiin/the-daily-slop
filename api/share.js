/**
 * Share landing page for WhatsApp / social previews.
 * Returns HTML with Open Graph + Twitter Card meta so crawlers
 * show the article title and image. Humans get a short card + link home.
 *
 * Query params:
 *   title, desc, image, level, category, url (optional home redirect)
 */
export default async function handler(req, res) {
  const q = req.query || {};
  const title = String(q.title || 'The Daily Slop').slice(0, 200);
  const desc = String(
    q.desc ||
      'English-learning broadsheet — satirical & adapted news for language practice.'
  ).slice(0, 300);
  const image = String(q.image || '').trim();
  const level = String(q.level || '').slice(0, 10);
  const category = String(q.category || '').slice(0, 80);
  const siteUrl = process.env.SITE_URL || '';

  // Prefer explicit site URL; fall back to Vercel host
  const host =
    siteUrl ||
    (req.headers['x-forwarded-proto'] && req.headers['x-forwarded-host']
      ? `${req.headers['x-forwarded-proto']}://${req.headers['x-forwarded-host']}`
      : 'https://the-daily-slop.vercel.app');

  const homeUrl = host.replace(/\/$/, '') + '/';
  const safeImage =
    /^https?:\/\//i.test(image)
      ? image
      : 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?auto=format&fit=crop&w=1200&q=80';

  const esc = (s) =>
    String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const pageTitle = `${title} — The Daily Slop`;
  const subtitleParts = [category, level ? `Level ${level}` : '', 'The Daily Slop'].filter(Boolean);
  const subtitle = subtitleParts.join(' · ');

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(pageTitle)}</title>
  <meta name="description" content="${esc(desc)}" />

  <!-- Open Graph (WhatsApp, Facebook, LinkedIn, Telegram…) -->
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="The Daily Slop" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:image" content="${esc(safeImage)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:url" content="${esc(homeUrl)}" />
  <meta property="og:locale" content="en_US" />

  <!-- Twitter / X -->
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(desc)}" />
  <meta name="twitter:image" content="${esc(safeImage)}" />

  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <meta http-equiv="refresh" content="8;url=${esc(homeUrl)}" />
  <style>
    :root { color-scheme: light; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      font-family: Georgia, 'Times New Roman', serif;
      background: #dcd5c7;
      color: #1a1917;
      padding: 24px;
    }
    .card {
      max-width: 420px; width: 100%;
      background: #f4efe6; border: 1px solid #c8bfae;
      border-radius: 16px; overflow: hidden;
      box-shadow: 0 16px 40px rgba(0,0,0,.18);
    }
    .card img { width: 100%; height: 220px; object-fit: cover; display: block; }
    .body { padding: 20px 22px 24px; }
    .kicker { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: #8b1e1e; font-weight: 700; font-family: system-ui, sans-serif; }
    h1 { font-size: 1.35rem; line-height: 1.25; margin: 8px 0 10px; }
    p { font-size: .95rem; line-height: 1.45; color: #4a463f; margin: 0 0 18px; }
    a.btn {
      display: inline-flex; align-items: center; gap: 8px;
      background: #1a1917; color: #faf7f0; text-decoration: none;
      padding: 10px 16px; border-radius: 999px; font-family: system-ui, sans-serif;
      font-size: 13px; font-weight: 600;
    }
    a.btn:hover { background: #3f3f46; }
  </style>
</head>
<body>
  <div class="card">
    <img src="${esc(safeImage)}" alt="" />
    <div class="body">
      <div class="kicker">${esc(subtitle)}</div>
      <h1>${esc(title)}</h1>
      <p>${esc(desc)}</p>
      <a class="btn" href="${esc(homeUrl)}">Abrir The Daily Slop →</a>
    </div>
  </div>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).send(html);
}
