// تست امتیازدهی + یک دست کامل بازی با ۴ کلاینت واقعی سوکت
const assert = require('assert/strict');
const { io } = require('socket.io-client');
const { scoreFact } = require('../game');
const { server } = require('../server');

// --- امتیازدهی ---
assert.deepEqual(scoreFact('A', { B: 'C', C: 'D' }).points, { A: 10 }, 'هیچ‌کس درست نگفت');
assert.deepEqual(scoreFact('A', {}).points, { A: 10 }, 'هیچ‌کس حدس نزد');
assert.deepEqual(scoreFact('A', { B: 'A', C: 'D' }).points, { A: 5, B: 5 }, 'یک نفر درست');
assert.deepEqual(scoreFact('A', { B: 'A', C: 'A', D: 'B' }).points, { A: 5, B: 5, C: 5 }, 'دو نفر درست');
assert.deepEqual(scoreFact('A', { B: 'A', C: 'A', D: 'A' }).points, {}, 'سه نفر درست');
console.log('✓ scoring');

const call = (s, ev, data = {}) => new Promise((r) => s.emit(ev, data, r));
const nextState = (s) => new Promise((r) => s.once('state', r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const names = ['علی', 'سارا', 'مینا', 'رضا'];
  const clients = names.map(() => io(url, { transports: ['websocket'] }));
  const states = clients.map(() => null);
  clients.forEach((c, i) => c.on('state', (s) => { states[i] = s; }));
  await Promise.all(clients.map((c) => new Promise((r) => c.on('connect', r))));

  const created = await call(clients[0], 'create', { name: names[0] });
  assert.ok(created.ok);
  const tokens = [created.token];
  for (let i = 1; i < 4; i++) {
    const j = await call(clients[i], 'join', { code: created.code, name: names[i] });
    assert.ok(j.ok);
    tokens.push(j.token);
  }
  assert.equal((await call(clients[1], 'join', { code: created.code, name: 'علی' })).ok, false, 'اسم تکراری');

  // شروع قبل از نوشتن فکت‌ها نباید کار کنه
  assert.equal((await call(clients[0], 'start')).ok, false);
  for (let i = 0; i < 4; i++) {
    assert.ok((await call(clients[i], 'submitFacts', { facts: [`${names[i]} فکت ۱`, `${names[i]} فکت ۲`] })).ok);
  }
  assert.equal((await call(clients[1], 'start')).ok, false, 'غیر سازنده نمی‌تونه شروع کنه');
  assert.ok((await call(clients[0], 'start')).ok);
  await wait(50);

  const ids = Object.fromEntries(states.map((s) => [s.me.name, s.me.id]));
  const expected = Object.fromEntries(names.map((n) => [ids[n], 0]));
  assert.equal(states[0].round.total, 8);

  // در هر دور: نویسنده رو از متن پیدا می‌کنیم و تعداد مختلفی حدس درست می‌زنیم
  for (let round = 0; round < 8; round++) {
    const text = states[0].round.text;
    const author = names.find((n) => text.startsWith(n));
    const authorId = ids[author];
    const others = names.filter((n) => n !== author);
    const nCorrect = round % 4; // ۰، ۱، ۲، ۳ نفر درست
    for (const [k, voter] of others.entries()) {
      const vi = names.indexOf(voter);
      assert.equal(states[vi].round.isMine, false);
      const wrong = names.find((n) => n !== voter && n !== author);
      const target = k < nCorrect ? author : wrong;
      assert.ok((await call(clients[vi], 'guess', { targetId: ids[target] })).ok);
    }
    const ai = names.indexOf(author);
    assert.equal(states[ai].round.isMine, true);
    assert.equal((await call(clients[ai], 'guess', { targetId: ids[others[0]] })).ok, false, 'نویسنده نمی‌تونه حدس بزنه');

    if (nCorrect === 0) expected[authorId] += 10;
    else if (nCorrect <= 2) {
      expected[authorId] += 5;
      others.slice(0, nCorrect).forEach((n) => { expected[ids[n]] += 5; });
    }
    assert.ok((await call(clients[0], 'next')).ok);
    await wait(30);
  }

  const s = states[2];
  assert.equal(s.phase, 'finished');
  for (const row of s.results.leaderboard) assert.equal(row.score, expected[row.id], `امتیاز ${row.name}`);
  console.log('✓ full game', s.results.leaderboard.map((r) => `${r.name}:${r.score}`).join(' '));

  // رفرش صفحه: با توکن برمی‌گرده، با توکن غلط نه
  clients[3].close();
  const again = io(url, { transports: ['websocket'] });
  await new Promise((r) => again.on('connect', r));
  assert.equal((await call(again, 'resume', { code: created.code, token: 'bad' })).ok, false);
  const st = nextState(again);
  assert.ok((await call(again, 'resume', { code: created.code, token: tokens[3] })).ok);
  const resumed = await st;
  assert.equal(resumed.me.name, names[3]);
  assert.equal(resumed.phase, 'finished');
  console.log('✓ resume after refresh');

  clients.forEach((c) => c.close());
  again.close();
  // --- بازی دونفره ---
  const [a, b] = [io(url, { transports: ['websocket'] }), io(url, { transports: ['websocket'] })];
  const st2 = [null, null];
  a.on('state', (x) => { st2[0] = x; });
  b.on('state', (x) => { st2[1] = x; });
  await Promise.all([a, b].map((c) => new Promise((r) => c.on('connect', r))));
  const g = await call(a, 'create', { name: 'الف' });
  assert.equal((await call(a, 'submitFacts', { facts: ['الف ۱', 'الف ۲'] })).ok, true);
  assert.equal((await call(a, 'start')).ok, false, 'یک نفر نمی‌تونه شروع کنه');
  assert.ok((await call(b, 'join', { code: g.code, name: 'ب' })).ok);
  assert.ok((await call(b, 'submitFacts', { facts: ['ب ۱', 'ب ۲'] })).ok);
  assert.ok((await call(a, 'start')).ok);
  await wait(30);
  for (let i = 0; i < 4; i++) {
    const isA = st2[0].round.isMine;
    const voter = isA ? b : a;
    const authorId = isA ? st2[0].me.id : st2[1].me.id;
    assert.ok((await call(voter, 'guess', { targetId: authorId })).ok);
    assert.ok((await call(a, 'next')).ok);
    await wait(30);
  }
  assert.equal(st2[0].phase, 'finished');
  // هر فکت: یک نفر درست گفته → نویسنده ۵ و حدس‌زننده ۵ → هر کدوم ۲۰
  assert.deepEqual(st2[0].results.leaderboard.map((r) => r.score), [20, 20]);
  a.close(); b.close();
  console.log('✓ two-player game');

  server.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
