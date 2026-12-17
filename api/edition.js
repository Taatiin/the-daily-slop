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
