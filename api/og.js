/**
 * Dynamic Broadsheet Preview Card (/api/og)
 * Renders a 1200x630 newspaper-themed SVG card for WhatsApp/OpenGraph previews
 * when sharing the homepage or an article without a custom photo.
 */

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrapLines(text, maxChars = 34, maxLines = 3) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';

  for (const w of words) {
    if ((current + ' ' + w).trim().length <= maxChars) {
      current = (current + ' ' + w).trim();
    } else {
      if (current) lines.push(current);
      current = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,3}$/, '...');
  }
  return lines;
}

export default function handler(req, res) {
  const q = req.query || {};
  const customTitle = String(q.title || '').trim();
  const customSub = String(q.sub || '').trim();
  const isArticle = Boolean(customTitle && customTitle !== 'The Daily Slop');

  const headlineLines = isArticle
    ? wrapLines(customTitle, 34, 3)
    : ['The Daily Slop'];

  const subLines = isArticle
    ? wrapLines(customSub || 'Interactive English Broadsheet • Satire & Adapted News', 58, 2)
    : [
        'AI-Generated Broadsheet & Interactive English Press',
        'Satire, Real-News Adaptations & Daily Digests (CEFR A1 – C1)'
      ];

  const today = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  const headlineSvg = isArticle
    ? headlineLines
        .map(
          (line, i) =>
            `<text x="600" y="${265 + i * 64}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="54" font-weight="800" fill="#1a1917">${esc(line)}</text>`
        )
        .join('')
    : `<text x="600" y="315" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="112" font-weight="900" letter-spacing="-2" fill="#1a1917">The Daily Slop</text>`;

  const subOffsetY = isArticle ? 275 + headlineLines.length * 64 : 385;
  const subSvg = subLines
    .map(
      (line, i) =>
        `<text x="600" y="${subOffsetY + i * 34}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="25" fill="#4a463f">${esc(line)}</text>`
    )
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#dcd5c7"/>
  <rect x="34" y="28" width="1132" height="574" rx="4" fill="#f4efe6" stroke="#b8ae9c" stroke-width="2"/>
  <rect x="52" y="44" width="1096" height="542" fill="none" stroke="#292524" stroke-width="2"/>

  <!-- Top Masthead Metadata -->
  <text x="80" y="84" font-family="Arial, sans-serif" font-size="16" font-weight="700" letter-spacing="2" fill="#1a1917">VOL. XLII — INTERACTIVE EDITION</text>
  <rect x="465" y="62" width="270" height="30" fill="#ebe3d5" stroke="#292524" stroke-width="1.5"/>
  <text x="600" y="82" text-anchor="middle" font-family="Arial, sans-serif" font-size="13" font-weight="700" letter-spacing="2" fill="#1a1917">ENGLISH LEARNING PRESS</text>
  <text x="1120" y="84" text-anchor="end" font-family="Arial, sans-serif" font-size="16" font-weight="700" fill="#1a1917">${esc(today.toUpperCase())}</text>

  <!-- Double Rule -->
  <line x1="74" y1="104" x2="1126" y2="104" stroke="#292524" stroke-width="4"/>
  <line x1="74" y1="112" x2="1126" y2="112" stroke="#292524" stroke-width="1.5"/>

  ${
    isArticle
      ? `<text x="600" y="165" text-anchor="middle" font-family="Georgia, serif" font-size="34" font-weight="700" fill="#8b1e1e">The Daily Slop</text>
         <line x1="420" y1="184" x2="780" y2="184" stroke="#a89f91" stroke-width="1"/>`
      : `<text x="600" y="168" text-anchor="middle" font-family="Georgia, serif" font-style="italic" font-size="22" fill="#6e685f">"All the News That's Fit to Hallucinate"</text>`
  }

  ${headlineSvg}
  ${subSvg}

  <!-- Bottom Broadsheet Bar -->
  <line x1="74" y1="518" x2="1126" y2="518" stroke="#292524" stroke-width="1.5"/>
  <line x1="74" y1="525" x2="1126" y2="525" stroke="#292524" stroke-width="4"/>
  <text x="80" y="558" font-family="Arial, sans-serif" font-size="15" font-weight="700" letter-spacing="1.5" fill="#8b1e1e">CEFR LEVELS A1 • A2 • B1 • B2 • C1</text>
  <text x="1120" y="558" text-anchor="end" font-family="Arial, sans-serif" font-size="15" font-weight="700" letter-spacing="1.5" fill="#1a1917">HOVER WORDS FOR TRANSLATION • AUDIO TTS</text>
</svg>`;

  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
  return res.status(200).send(svg);
}
