const path = require('path');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { FACTS_PER_PLAYER, MIN_PLAYERS, buildRounds, computeResults } = require('./game');

const PORT = process.env.PORT || 3000;
const MAX_NAME = 24;
const MAX_FACT = 200;
const ROOM_TTL_MS = 6 * 60 * 60 * 1000; // اتاق‌های بی‌استفاده بعد از ۶ ساعت پاک می‌شوند

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
// هر مسیر /CODE همان صفحه‌ی اصلی را برمی‌گرداند تا لینک دعوت کار کند
app.get('/:code([A-Za-z0-9]{4,8})', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const server = http.createServer(app);
const io = new Server(server);

/** @type {Map<string, any>} */
const rooms = new Map();

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() {
  let code;
  do {
    code = Array.from({ length: 5 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
  } while (rooms.has(code));
  return code;
}
const newId = () => crypto.randomBytes(8).toString('hex');

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function makePlayer(name, socketId) {
  return { id: newId(), token: newId() + newId(), name, facts: [], socketId, connected: true };
}

function touch(room) {
  room.updatedAt = Date.now();
}

function ensureHost(room) {
  const host = room.players.find((p) => p.id === room.hostId);
  if (host && host.connected) return;
  const next = room.players.find((p) => p.connected);
  if (next) room.hostId = next.id;
}

/** نمای شخصی‌سازی‌شده‌ی اتاق برای هر بازیکن (نویسنده‌ها و حدس‌ها مخفی می‌مانند). */
function viewFor(room, player) {
  const base = {
    code: room.code,
    phase: room.phase,
    factsPerPlayer: FACTS_PER_PLAYER,
    minPlayers: MIN_PLAYERS,
    me: { id: player.id, name: player.name, isHost: room.hostId === player.id },
    hostId: room.hostId,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      connected: p.connected,
      ready: p.facts.length === FACTS_PER_PLAYER,
    })),
    myFacts: player.facts,
  };

  if (room.phase === 'playing') {
    const r = room.rounds[room.current];
    const voters = room.players.filter((p) => p.id !== r.authorId);
    base.round = {
      index: room.current,
      total: room.rounds.length,
      text: r.text,
      isMine: r.authorId === player.id,
      myGuess: r.guesses[player.id] ?? null,
      votedCount: voters.filter((p) => r.guesses[p.id]).length, // فقط تعداد، بدون هویت
      voterCount: voters.length,
    };
  }

  if (room.phase === 'finished') base.results = room.results;
  return base;
}

function broadcast(room) {
  touch(room);
  for (const p of room.players) {
    if (p.connected && p.socketId) io.to(p.socketId).emit('state', viewFor(room, p));
  }
}

io.on('connection', (socket) => {
  let room = null;
  let player = null;

  const fail = (cb, message) => typeof cb === 'function' && cb({ ok: false, error: message });
  const ok = (cb, extra = {}) => typeof cb === 'function' && cb({ ok: true, ...extra });

  function attach(r, p) {
    room = r;
    player = p;
    p.socketId = socket.id;
    p.connected = true;
    socket.join(r.code);
  }

  socket.on('create', ({ name } = {}, cb) => {
    name = clean(name, MAX_NAME);
    if (!name) return fail(cb, 'اسمت رو بنویس');
    const code = newCode();
    const p = makePlayer(name, socket.id);
    const r = { code, hostId: p.id, phase: 'lobby', players: [p], rounds: [], current: 0, results: null, updatedAt: Date.now() };
    rooms.set(code, r);
    attach(r, p);
    ok(cb, { code, token: p.token });
    broadcast(r);
  });

  socket.on('join', ({ code, name } = {}, cb) => {
    code = clean(code, 8).toUpperCase();
    name = clean(name, MAX_NAME);
    const r = rooms.get(code);
    if (!r) return fail(cb, 'بازی‌ای با این کد پیدا نشد');
    if (!name) return fail(cb, 'اسمت رو بنویس');
    if (r.phase !== 'lobby') return fail(cb, 'این بازی شروع شده و دیگه نمی‌شه جوین شد');
    if (r.players.some((p) => p.name === name)) return fail(cb, 'این اسم قبلاً انتخاب شده، یه اسم دیگه بنویس');
    const p = makePlayer(name, socket.id);
    r.players.push(p);
    attach(r, p);
    ok(cb, { code, token: p.token });
    broadcast(r);
  });

  // برگشتن به بازی بعد از رفرش یا قطع اینترنت
  socket.on('resume', ({ code, token } = {}, cb) => {
    const r = rooms.get(clean(code, 8).toUpperCase());
    const p = r?.players.find((x) => x.token === token);
    if (!r || !p) return fail(cb, 'not-found');
    attach(r, p);
    ok(cb, { code: r.code });
    broadcast(r);
  });

  socket.on('submitFacts', ({ facts } = {}, cb) => {
    if (!room || room.phase !== 'lobby') return fail(cb, 'الان نمی‌شه فکت فرستاد');
    if (!Array.isArray(facts)) return fail(cb, 'ورودی نامعتبر');
    const cleaned = facts.slice(0, FACTS_PER_PLAYER).map((f) => clean(f, MAX_FACT));
    if (cleaned.length !== FACTS_PER_PLAYER || cleaned.some((f) => !f)) {
      return fail(cb, `باید ${FACTS_PER_PLAYER} تا فکت بنویسی`);
    }
    if (cleaned[0] === cleaned[1]) return fail(cb, 'دوتا فکت نباید یکی باشن');
    player.facts = cleaned;
    ok(cb, { facts: cleaned });
    broadcast(room);
  });

  socket.on('kick', ({ playerId } = {}, cb) => {
    if (!room || room.hostId !== player.id) return fail(cb, 'فقط سازنده‌ی بازی می‌تونه این کار رو بکنه');
    if (room.phase !== 'lobby') return fail(cb, 'بعد از شروع بازی نمی‌شه کسی رو حذف کرد');
    if (playerId === player.id) return fail(cb, 'خودت رو نمی‌تونی حذف کنی');
    const target = room.players.find((p) => p.id === playerId);
    if (!target) return fail(cb, 'بازیکن پیدا نشد');
    room.players = room.players.filter((p) => p.id !== playerId);
    if (target.socketId) io.to(target.socketId).emit('kicked');
    ok(cb);
    broadcast(room);
  });

  socket.on('start', (_ = {}, cb) => {
    if (!room || room.hostId !== player.id) return fail(cb, 'فقط سازنده‌ی بازی می‌تونه شروع کنه');
    if (room.phase !== 'lobby') return fail(cb, 'بازی قبلاً شروع شده');
    if (room.players.length < MIN_PLAYERS) return fail(cb, `حداقل ${MIN_PLAYERS} نفر لازمه`);
    if (!room.players.every((p) => p.facts.length === FACTS_PER_PLAYER)) {
      return fail(cb, 'هنوز همه فکت‌هاشون رو ننوشتن');
    }
    room.rounds = buildRounds(room.players);
    room.current = 0;
    room.phase = 'playing';
    ok(cb);
    broadcast(room);
  });

  socket.on('guess', ({ targetId } = {}, cb) => {
    if (!room || room.phase !== 'playing') return fail(cb, 'الان وقت حدس زدن نیست');
    const r = room.rounds[room.current];
    if (r.authorId === player.id) return fail(cb, 'این فکت خودته!');
    if (targetId === player.id) return fail(cb, 'خودت رو نمی‌تونی انتخاب کنی');
    if (!room.players.some((p) => p.id === targetId)) return fail(cb, 'بازیکن نامعتبر');
    r.guesses[player.id] = targetId;
    ok(cb);
    broadcast(room);
  });

  socket.on('next', (_ = {}, cb) => {
    if (!room || room.hostId !== player.id) return fail(cb, 'فقط سازنده‌ی بازی می‌تونه بره بعدی');
    if (room.phase !== 'playing') return fail(cb, 'بازی در جریان نیست');
    if (room.current < room.rounds.length - 1) {
      room.current += 1;
    } else {
      room.phase = 'finished';
      room.results = computeResults(room.players, room.rounds);
    }
    ok(cb);
    broadcast(room);
  });

  socket.on('playAgain', (_ = {}, cb) => {
    if (!room || room.hostId !== player.id) return fail(cb, 'فقط سازنده‌ی بازی می‌تونه بازی جدید راه بندازه');
    if (room.phase !== 'finished') return fail(cb, 'بازی هنوز تموم نشده');
    room.phase = 'lobby';
    room.rounds = [];
    room.current = 0;
    room.results = null;
    for (const p of room.players) p.facts = [];
    ok(cb);
    broadcast(room);
  });

  socket.on('disconnect', () => {
    if (!room || !player || player.socketId !== socket.id) return;
    player.connected = false;
    broadcast(room);
    // اگه سازنده‌ی بازی تا ۲۰ ثانیه برنگرده، نقشش به نفر بعدی می‌رسه
    const r = room;
    setTimeout(() => {
      if (rooms.get(r.code) !== r) return;
      const before = r.hostId;
      ensureHost(r);
      if (r.hostId !== before) broadcast(r);
    }, 20000).unref();
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) if (now - r.updatedAt > ROOM_TTL_MS) rooms.delete(code);
}, 10 * 60 * 1000).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`بازی روی http://localhost:${PORT} بالا اومد`));
}

module.exports = { server, rooms };
