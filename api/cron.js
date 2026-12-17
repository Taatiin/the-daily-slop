/**
 * Vercel Cron Job (/api/cron)
 * Runs once a day at 03:00 UTC (00:00 Argentina UTC-3) to print the global
 * daily edition of The Daily Slop and maintain a 7-day rolling archive.
 */

const TOPIC_PHOTOS = [
  'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=1000&q=80',
  'https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1526304640581-d334cdbbf45e?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1532094349884-543bc11b234d?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1529107386315-e1a2ed48a620?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=900&q=80'
];

function getArgentinaIsoDate(offsetDays = 0) {
  const now = new Date();
  // Shift to UTC-3 (Argentina)
  const argTime = new Date(now.getTime() - 3 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000);
  const y = argTime.getUTCFullYear();
  const m = String(argTime.getUTCMonth() + 1).padStart(2, '0');
  const d = String(argTime.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatReadableDateFromIso(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

function getKvConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

async function kvGet(key) {
  const kv = getKvConfig();
  if (!kv) return null;
  try {
    const res = await fetch(`${kv.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${kv.token}` }
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (!json || json.result === null || json.result === undefined) return null;
    return typeof json.result === 'string' ? JSON.parse(json.result) : json.result;
  } catch {
    return null;
  }
}

async function kvSet(key, value, ttlSeconds = 60 * 60 * 24 * 10) {
  const kv = getKvConfig();
  if (!kv) return false;
  try {
    const res = await fetch(`${kv.url}/set/${encodeURIComponent(key)}?EX=${ttlSeconds}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${kv.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(value)
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function generateEditionArticles(isoDate) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Missing GEMINI_API_KEY environment variable');
  }

  const readableDate = formatReadableDateFromIso(isoDate);
  const bylines = [
    'By Juan Carlos Gemini, Senior Digital Correspondent',
    'By Roberto "Tokens" Gemini, Global Satire Desk',
    'By Graciela Alucinación-Gemini, Municipal Reporter',
    'By Héctor Prompt-Gemini, Science & Culture Desk'
  ];

  const systemInstruction = `You are the satirical editor-in-chief of "The Daily Slop", an English-learning broadsheet newspaper.
Generate a brand-new daily front-page edition of 4 completely original, hilarious, satirical/fictional news articles for the edition date ${readableDate} (${isoDate}).
The 4 articles MUST have CEFR English levels: "B2", "B1", "A2", and "C1" in that exact order.
Cover diverse topics (technology, absurd local politics, quirky science, modern work culture, economy).
Each article must have 3 to 4 well-written paragraphs in "body".
For each article, extract 5 to 7 notable words or short expressions appearing verbatim in "body" into "vocabulary" with accurate Spanish translation and clear English definition.`;

  const payload = {
    contents: [
      {
        parts: [
          {
            text: `Create the 4 satirical front-page stories for The Daily Slop edition of ${readableDate}. Return ONLY valid JSON.`
          }
        ]
      }
    ],
    systemInstruction: { parts: [{ text: systemInstruction }] },
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          articles: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                level: { type: 'STRING' },
                tone: { type: 'STRING' },
                category: { type: 'STRING' },
                headline: { type: 'STRING' },
                subheadline: { type: 'STRING' },
                imageCaption: { type: 'STRING' },
                body: { type: 'ARRAY', items: { type: 'STRING' } },
                vocabulary: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      word: { type: 'STRING' },
                      translation: { type: 'STRING' },
                      definition: { type: 'STRING' }
                    },
                    required: ['word', 'translation', 'definition']
                  }
                }
              },
              required: ['level', 'category', 'headline', 'subheadline', 'body', 'vocabulary']
            }
          }
        },
        required: ['articles']
      }
    }
  };

  const modelsToTry = [
    'gemini-3.5-flash-lite',
    'gemini-3-flash-preview',
    'gemini-2.5-flash-lite'
  ];

  let result = null;
  let lastError = null;

  for (const modelName of modelsToTry) {
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch(geminiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        result = await response.json();
        break;
      }

      const errText = await response.text();
      lastError = new Error(`Gemini API failed (${response.status}) on ${modelName}: ${errText}`);

      if (response.status === 503 || response.status === 429) {
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
        continue;
      }
      break;
    }
    if (result) break;
  }

  if (!result) {
    throw lastError || new Error('Gemini API failed across fallback models');
  }

  const rawText = result?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Empty response from Gemini');
  }

  const cleanedJson = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  const parsed = JSON.parse(cleanedJson);
  const items = Array.isArray(parsed.articles) ? parsed.articles : [];

  if (items.length === 0) {
    throw new Error('Gemini returned zero articles');
  }

  const levelsOrder = ['B2', 'B1', 'A2', 'C1'];
  const tonesOrder = ['satirical', 'comic', 'light', 'satirical'];
  const daySeed = Number(isoDate.replace(/-/g, '')) || 0;

  const articles = items.slice(0, 4).map((item, idx) => ({
    id: `ed-${isoDate}-${idx + 1}`,
    mode: 'fake',
    tone: ['satirical', 'comic', 'serious', 'light'].includes(item.tone)
      ? item.tone
      : tonesOrder[idx % tonesOrder.length],
    level: ['A1', 'A2', 'B1', 'B2', 'C1'].includes(item.level)
      ? item.level
      : levelsOrder[idx % levelsOrder.length],
    category: (item.category || 'DAILY SATIRE').toUpperCase(),
    headline: item.headline || 'Breaking Synthetic Headline',
    subheadline: item.subheadline || '',
    author: bylines[idx % bylines.length],
    date: readableDate,
    imageUrl: TOPIC_PHOTOS[(daySeed + idx) % TOPIC_PHOTOS.length],
    imageCaption: item.imageCaption || 'Archival press photograph from The Daily Slop.',
    vintageFilter: true,
    body: Array.isArray(item.body) && item.body.length > 0 ? item.body : ['Full dispatch pending.'],
    vocabulary: Array.isArray(item.vocabulary) ? item.vocabulary : []
  }));

  return {
    date: isoDate,
    readableDate,
    generatedAt: new Date().toISOString(),
    articles
  };
}

async function saveEditionToArchive(edition) {
  // Store edition for 10 days (buffer over the 7-day archive)
  await kvSet(`edition:${edition.date}`, edition, 60 * 60 * 24 * 10);

  // Update rolling 7-day archive index
  const existingIndex = (await kvGet('edition:archive')) || [];
  const filtered = Array.isArray(existingIndex)
    ? existingIndex.filter((entry) => entry && entry.date !== edition.date)
    : [];

  const updatedIndex = [
    {
      date: edition.date,
      readableDate: edition.readableDate,
      leadHeadline: edition.articles?.[0]?.headline || 'Daily Edition'
    },
    ...filtered
  ]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 7);

  await kvSet('edition:archive', updatedIndex, 60 * 60 * 24 * 30);
  return updatedIndex;
}

async function handler(req, res) {
  // Optional CRON_SECRET verification if configured in Vercel
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const authHeader = req.headers.authorization || '';
    if (authHeader !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ error: 'Unauthorized cron invocation' });
    }
  }

  try {
    const targetDate = (req.query?.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date))
      ? req.query.date
      : getArgentinaIsoDate(0);

    const edition = await generateEditionArticles(targetDate);
    const archive = await saveEditionToArchive(edition);

    return res.status(200).json({
      ok: true,
      date: edition.date,
      articlesCount: edition.articles.length,
      archiveDays: archive.length
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || 'Failed to generate daily edition'
    });
  }
}

handler.getArgentinaIsoDate = getArgentinaIsoDate;
handler.formatReadableDateFromIso = formatReadableDateFromIso;
handler.kvGet = kvGet;
handler.kvSet = kvSet;
handler.generateEditionArticles = generateEditionArticles;
handler.saveEditionToArchive = saveEditionToArchive;

module.exports = handler;
module.exports.getArgentinaIsoDate = getArgentinaIsoDate;
module.exports.formatReadableDateFromIso = formatReadableDateFromIso;
module.exports.kvGet = kvGet;
module.exports.kvSet = kvSet;
module.exports.generateEditionArticles = generateEditionArticles;
module.exports.saveEditionToArchive = saveEditionToArchive;
module.exports.default = handler;
```[cite: 4, 7]

---

### `api/edition.js`

```javascript
/**
 * Public Edition & 7-Day Archive Endpoint (/api/edition)
 *
 * - GET /api/edition                -> Returns today's global edition + 7-day archive index.
 *                                      If today's edition hasn't been printed yet, generates
 *                                      it once and saves it to KV so all visitors share it.
 * - GET /api/edition?date=YYYY-MM-DD -> Returns a specific edition from the last 7 days.
 */

const {
  getArgentinaIsoDate,
  kvGet,
  generateEditionArticles,
  saveEditionToArchive
} = require('./cron.js');

// Warm-instance memory cache fallback in case KV is not yet connected
const memoryEditions = globalThis.__dailySlopEditions || (globalThis.__dailySlopEditions = new Map());

async function handler(req, res) {
  const todayIso = getArgentinaIsoDate(0);
  const requestedDate = (req.query?.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date))
    ? req.query.date
    : todayIso;

  // Build list of valid last 7 dates (today + 6 previous days)
  const validLast7Dates = [];
  for (let i = 0; i < 7; i++) {
    validLast7Dates.push(getArgentinaIsoDate(-i));
  }

  const targetDate = validLast7Dates.includes(requestedDate) ? requestedDate : todayIso;

  try {
    // 1. Try persistent Redis/KV first
    let edition = await kvGet(`edition:${targetDate}`);

    // 2. Try warm instance memory fallback
    if (!edition && memoryEditions.has(targetDate)) {
      edition = memoryEditions.get(targetDate);
    }

    // 3. If requesting today's edition and it doesn't exist yet, generate once and persist
    if (!edition && targetDate === todayIso) {
      edition = await generateEditionArticles(todayIso);
      memoryEditions.set(todayIso, edition);
      await saveEditionToArchive(edition);
    }

    // 4. Load 7-day archive list
    let archive = (await kvGet('edition:archive')) || [];
    if (!Array.isArray(archive) || archive.length === 0) {
      archive = Array.from(memoryEditions.values())
        .map((ed) => ({
          date: ed.date,
          readableDate: ed.readableDate,
          leadHeadline: ed.articles?.[0]?.headline || 'Daily Edition'
        }))
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 7);
    } else {
      // Filter archive strictly to the rolling 7-day window
      archive = archive.filter((item) => validLast7Dates.includes(item.date)).slice(0, 7);
    }

    if (!edition) {
      return res.status(404).json({
        error: 'No hay edición archivada para esa fecha todavía.',
        today: todayIso,
        archive
      });
    }

    res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=600');
    return res.status(200).json({
      today: todayIso,
      isToday: targetDate === todayIso,
      edition,
      archive
    });
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'Error al cargar la edición del diario'
    });
  }
}

module.exports = handler;
module.exports.default = handler;
```[cite: 4, 8]
