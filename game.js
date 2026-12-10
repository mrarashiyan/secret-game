// منطق خالص بازی (بدون شبکه) تا بشه جدا تستش کرد.

const FACTS_PER_PLAYER = 2;
const MIN_PLAYERS = 2;

/**
 * امتیاز یک فکت را حساب می‌کند.
 * - هیچ‌کس درست نگوید: نویسنده ۱۰
 * - ۱ یا ۲ نفر درست بگویند: نویسنده و هر حدس‌زننده‌ی درست ۵
 * - بیش از ۲ نفر درست بگویند: هیچ‌کس امتیاز نمی‌گیرد
 * @returns {Record<string, number>} playerId -> امتیاز این فکت
 */
function scoreFact(authorId, guesses) {
  const correct = Object.entries(guesses)
    .filter(([voterId, guess]) => voterId !== authorId && guess === authorId)
    .map(([voterId]) => voterId);

  const points = {};
  if (correct.length === 0) {
    points[authorId] = 10;
  } else if (correct.length <= 2) {
    points[authorId] = 5;
    for (const id of correct) points[id] = 5;
  }
  return { points, correct };
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** همه‌ی فکت‌ها را برمی‌دارد، قاطی می‌کند و برای هر فکت جای حدس‌ها را می‌سازد. */
function buildRounds(players) {
  const all = [];
  for (const p of players) {
    for (const text of p.facts) all.push({ authorId: p.id, text, guesses: {} });
  }
  return shuffle(all);
}

/** نتیجه‌ی نهایی: جدول امتیاز + جزئیات هر فکت. */
function computeResults(players, rounds) {
  const totals = Object.fromEntries(players.map((p) => [p.id, 0]));
  const details = rounds.map((r) => {
    const { points, correct } = scoreFact(r.authorId, r.guesses);
    for (const [id, pts] of Object.entries(points)) {
      if (id in totals) totals[id] += pts;
    }
    return { text: r.text, authorId: r.authorId, guesses: r.guesses, correct, points };
  });
  const leaderboard = players
    .map((p) => ({ id: p.id, name: p.name, score: totals[p.id] }))
    .sort((a, b) => b.score - a.score);
  return { leaderboard, details };
}

module.exports = { FACTS_PER_PLAYER, MIN_PLAYERS, scoreFact, buildRounds, computeResults, shuffle };
