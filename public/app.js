/* global io */
(() => {
  const socket = io();
  const $app = document.getElementById('app');
  const $toast = document.getElementById('toast');
  const $conn = document.getElementById('conn');
  const SESSION_KEY = 'factgame:session';

  let state = null;
  let mounted = null; // فاز فعلی که روی صفحه ساخته شده
  let editingFacts = false;
  let lastRoundIndex = -1;
  let decoyPicks = {}; // انتخاب‌های نمایشی نویسنده روی فکت خودش (فقط محلی)

  // ---------- ابزارها ----------
  const setKids = (node, ...kids) => node.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
  const fa = (n) => Number(n).toLocaleString('fa-IR');

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k === 'text') node.textContent = v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  let toastTimer;
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), 2600);
  }

  function emit(event, payload = {}) {
    return new Promise((resolve) => {
      socket.emit(event, payload, (res) => {
        if (!res?.ok && res?.error) toast(res.error);
        resolve(res || { ok: false });
      });
    });
  }

  const COLORS = ['#ff5a3c', '#6d4aff', '#1f9d63', '#e8a317', '#e0457b', '#2b8bd6', '#8a5a44', '#13a3a3'];
  function colorFor(id) {
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return COLORS[h % COLORS.length];
  }
  const avatar = (p) => el('span', { class: 'avatar', style: `background:${colorFor(p.id)}` }, [...p.name][0] || '?');

  const playerById = (id) => state?.players.find((p) => p.id === id);
  const nameOf = (id) => playerById(id)?.name ?? '؟';

  const getSession = () => {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { return null; }
  };
  const setSession = (s) => {
    try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY); } catch {}
  };
  const codeFromUrl = () => {
    const m = location.pathname.match(/^\/([A-Za-z0-9]{4,8})\/?$/);
    return m ? m[1].toUpperCase() : null;
  };
  const inviteLink = (code) => `${location.origin}/${code}`;

  function mount(phase, node) {
    mounted = phase;
    setKids($app, node);
    window.scrollTo(0, 0);
  }

  // ---------- صفحه‌ی اول: ساختن یا جوین شدن ----------
  function renderHome(prefillCode) {
    mounted = 'home';
    state = null;
    const nameInput = el('input', { type: 'text', id: 'name', maxlength: 24, placeholder: 'مثلاً: سارا', autocomplete: 'nickname' });
    const codeInput = el('input', { type: 'text', id: 'code', maxlength: 8, placeholder: 'کد بازی', style: 'direction:ltr;text-align:center;letter-spacing:3px', value: prefillCode || '' });

    async function join() {
      const code = codeInput.value.trim().toUpperCase();
      if (!code) return toast('کد بازی رو وارد کن');
      const res = await emit('join', { code, name: nameInput.value });
      if (res.ok) onEntered(res);
    }
    async function create() {
      const res = await emit('create', { name: nameInput.value });
      if (res.ok) onEntered(res);
    }

    const nameField = el('div', { class: 'field' }, el('label', { for: 'name' }, 'اسمت چیه؟'), nameInput);

    const body = prefillCode
      ? el('div', { class: 'card' },
          el('p', {}, 'دعوت شدی به بازی ', el('b', { style: 'direction:ltr;display:inline-block' }, prefillCode)),
          nameField,
          el('button', { class: 'btn block', onclick: join }, 'بزن بریم'),
          el('div', { class: 'divider' }, 'یا'),
          el('button', { class: 'btn ghost block', onclick: () => { history.replaceState(null, '', '/'); renderHome(); } }, 'یه بازی جدید بساز'))
      : el('div', { class: 'card' },
          nameField,
          el('button', { class: 'btn block', onclick: create }, 'ساختن بازی جدید'),
          el('div', { class: 'divider' }, 'یا با کد جوین شو'),
          el('div', { class: 'row' }, el('div', { class: 'grow' }, codeInput), el('button', { class: 'btn ghost', onclick: join }, 'جوین')));

    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') (prefillCode ? join : create)(); });
    codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });

    setKids($app, 
      el('section', { class: 'hero' },
        el('h1', {}, 'این فکت مال کیه؟'),
        el('p', {}, 'هر کس دوتا فکت درباره‌ی خودش می‌نویسه. فکت‌ها بی‌اسم نمایش داده می‌شن و همه حدس می‌زنن مال کیه.')),
      body,
      el('div', { class: 'card' },
        el('h2', {}, 'امتیازدهی'),
        el('ul', { class: 'rules' },
          el('li', {}, 'هیچ‌کس درست حدس نزنه: نویسنده‌ی فکت ۱۰ امتیاز'),
          el('li', {}, 'یک یا دو نفر درست بگن: نویسنده و همون‌ها هر کدوم ۵ امتیاز'),
          el('li', {}, 'بیشتر از دو نفر درست بگن: هیچ‌کس امتیاز نمی‌گیره'))),
    );
    nameInput.focus();
  }

  function onEntered({ code, token }) {
    setSession({ code, token });
    editingFacts = false;
    if (codeFromUrl() !== code) history.replaceState(null, '', `/${code}`);
  }

  // ---------- لابی ----------
  function mountLobby() {
    mount('lobby', el('div', {},
      el('div', { class: 'card invite', id: 'invite' }),
      el('div', { class: 'card', id: 'facts' }),
      el('div', { class: 'card', id: 'players' }),
      el('div', { id: 'start' })));
    renderFactsSection();
  }

  function updateLobby() {
    const link = inviteLink(state.code);
    setKids(document.getElementById('invite'), 
      el('div', { class: 'muted small', style: 'text-align:center' }, 'کد بازی'),
      el('div', { class: 'code' }, state.code),
      el('div', { class: 'link-box', title: link }, link),
      el('div', { class: 'row', style: 'margin-top:10px' },
        el('button', { class: 'btn violet grow', onclick: () => copy(link) }, 'کپی لینک دعوت'),
        navigator.share ? el('button', { class: 'btn ghost', onclick: () => navigator.share({ title: 'این فکت مال کیه؟', text: 'بیا تو بازی!', url: link }).catch(() => {}) }, 'اشتراک') : null));

    const ready = state.players.filter((p) => p.ready).length;
    setKids(document.getElementById('players'), 
      el('h2', {}, `بازیکن‌ها (${fa(ready)} از ${fa(state.players.length)} آماده)`),
      el('ul', { class: 'players' }, state.players.map((p) =>
        el('li', { class: p.connected ? '' : 'offline' },
          avatar(p),
          el('span', { class: 'pname' }, p.name, p.id === state.me.id ? ' (تو)' : ''),
          p.id === state.hostId ? el('span', { class: 'tag host' }, 'سازنده') : null,
          el('span', { class: `tag ${p.ready ? 'ok' : ''}` }, p.ready ? 'فکت‌ها رو نوشت ✓' : 'داره می‌نویسه…'),
          state.me.isHost && p.id !== state.me.id
            ? el('button', { class: 'x', title: 'حذف', 'aria-label': `حذف ${p.name}`, onclick: () => confirm(`${p.name} از بازی حذف بشه؟`) && emit('kick', { playerId: p.id }) }, '×')
            : null))));

    const allReady = state.players.every((p) => p.ready);
    const enough = state.players.length >= state.minPlayers;
    let hint;
    if (!enough) hint = `حداقل ${fa(state.minPlayers)} نفر لازمه. لینک رو برای بقیه بفرست.`;
    else if (!allReady) hint = 'منتظریم همه فکت‌هاشون رو بنویسن…';
    else hint = state.me.isHost ? 'همه آماده‌ان! بازی رو شروع کن.' : `همه آماده‌ان! منتظر ${nameOf(state.hostId)} که بازی رو شروع کنه.`;

    setKids(document.getElementById('start'), 
      el('p', { class: 'muted small', style: 'text-align:center' }, hint),
      state.me.isHost ? el('button', { class: 'btn block', disabled: !(allReady && enough), onclick: () => emit('start') }, 'شروع بازی') : null);

    // اگه فکت‌ها از سرور اومدن و کاربر در حال ویرایش نیست، بخش فکت‌ها رو به‌روز کن
    if (!editingFacts) renderFactsSection();
  }

  function renderFactsSection() {
    const box = document.getElementById('facts');
    if (!box || !state) return;
    const mine = state.myFacts || [];

    if (mine.length === state.factsPerPlayer && !editingFacts) {
      setKids(box, 
        el('h2', {}, 'فکت‌های تو'),
        el('ul', { class: 'fact-list' }, mine.map((f) => el('li', {}, f))),
        el('button', { class: 'btn ghost sm', onclick: () => { editingFacts = true; renderFactsSection(); } }, 'ویرایش'));
      return;
    }

    const inputs = Array.from({ length: state.factsPerPlayer }, (_, i) => {
      const ta = el('textarea', { id: `fact${i}`, maxlength: 200, rows: 2, placeholder: i === 0 ? 'مثلاً: تا حالا سه بار کوه دماوند رفتم' : 'مثلاً: از گربه می‌ترسم' });
      ta.value = mine[i] || '';
      const counter = el('div', { class: 'counter' }, `${fa(ta.value.length)}/۲۰۰`);
      ta.addEventListener('input', () => { counter.textContent = `${fa(ta.value.length)}/۲۰۰`; });
      return { ta, node: el('div', { class: 'field' }, el('label', { for: `fact${i}` }, `فکت ${i === 0 ? 'اول' : 'دوم'}`), ta, counter) };
    });

    async function submit() {
      const res = await emit('submitFacts', { facts: inputs.map((x) => x.ta.value) });
      if (res.ok) { state.myFacts = res.facts; editingFacts = false; toast('فکت‌هات ثبت شد'); renderFactsSection(); }
    }

    editingFacts = true;
    setKids(box, 
      el('h2', {}, 'دوتا فکت درباره‌ی خودت بنویس'),
      el('p', { class: 'muted small' }, 'چیزی بنویس که بقیه نتونن راحت حدس بزنن مال توئه! هیچ‌کس نمی‌بینه کی چی نوشته.'),
      ...inputs.map((x) => x.node),
      el('div', { class: 'row' },
        el('button', { class: 'btn grow', onclick: submit }, 'ثبت فکت‌ها'),
        mine.length ? el('button', { class: 'btn ghost', onclick: () => { editingFacts = false; renderFactsSection(); } }, 'انصراف') : null));
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('لینک کپی شد'); }
    catch { prompt('این لینک رو کپی کن:', text); }
  }

  // ---------- بازی ----------
  function renderPlaying() {
    if (mounted !== 'playing') { mounted = 'playing'; lastRoundIndex = -1; decoyPicks = {}; window.scrollTo(0, 0); }
    const r = state.round;
    const isNew = r.index !== lastRoundIndex;
    lastRoundIndex = r.index;
    const isLast = r.index === r.total - 1;

    const factCard = el('div', { class: `fact-card${isNew ? ' pop' : ''}` }, r.text);

    // نویسنده‌ی فکت هم دقیقاً همین صفحه رو می‌بینه تا اگه کسی صفحه‌ش رو دید، لو نره.
    // انتخابش فقط توی مرورگر خودش می‌مونه و به سرور فرستاده نمی‌شه.
    const picked = r.isMine ? decoyPicks[r.index] ?? null : r.myGuess;
    const pick = (p) => {
      if (r.isMine) { decoyPicks[r.index] = p.id; renderPlaying(); }
      else emit('guess', { targetId: p.id });
    };
    const middle = el('div', {},
      el('h2', {}, 'به نظرت این فکت مال کیه؟'),
      el('div', { class: 'choices' }, state.players.filter((p) => p.id !== state.me.id).map((p) =>
        el('button', {
          class: `choice${picked === p.id ? ' selected' : ''}`,
          'aria-pressed': picked === p.id ? 'true' : 'false',
          onclick: () => pick(p),
        }, avatar(p), el('span', {}, p.name)))));

    // فقط تعداد رو نشون می‌دیم؛ نشون دادن اسم کسایی که حدس زدن، نویسنده رو لو می‌ده
    const status = el('div', { class: 'muted small', style: 'margin-bottom:12px;text-align:center' },
      `${fa(r.votedCount)} از ${fa(r.voterCount)} نفر حدس زدن`);

    const controls = state.me.isHost
      ? el('div', {},
          r.votedCount < r.voterCount ? el('p', { class: 'muted small', style: 'text-align:center' }, 'هنوز همه حدس نزدن، ولی می‌تونی بری بعدی.') : null,
          el('button', { class: 'btn block', onclick: () => emit('next') }, isLast ? 'تموم شد، بریم سراغ نتایج' : 'فکت بعدی'))
      : el('p', { class: 'muted small', style: 'text-align:center' }, `${nameOf(state.hostId)} فکت بعدی رو می‌آره. تا اون موقع می‌تونی حدست رو عوض کنی.`);

    setKids($app, 
      el('div', { class: 'progress' }, el('span', {}, `فکت ${fa(r.index + 1)} از ${fa(r.total)}`), el('span', {}, `کد: ${state.code}`)),
      el('div', { class: 'bar' }, el('span', { style: `width:${((r.index + 1) / r.total) * 100}%` })),
      factCard,
      el('div', { class: 'card' }, middle, status, controls));
  }

  // ---------- نتایج ----------
  function renderFinished() {
    if (mounted === 'finished') return updateFinishedControls();
    mounted = 'finished';
    const { leaderboard, details } = state.results;
    const medals = ['🥇', '🥈', '🥉'];

    // رتبه با در نظر گرفتن امتیازهای مساوی
    let rank = 0;
    const ranked = leaderboard.map((p, i) => {
      if (i === 0 || p.score !== leaderboard[i - 1].score) rank = i;
      return { ...p, rank };
    });

    const verdictOf = (d) => {
      if (d.correct.length === 0) return el('span', { class: 'verdict v10' }, `هیچ‌کس نفهمید! ${nameOf(d.authorId)} +۱۰`);
      if (d.correct.length <= 2) return el('span', { class: 'verdict v5' }, `${fa(d.correct.length)} نفر درست گفتن، هر کدوم +۵`);
      return el('span', { class: 'verdict v0' }, `${fa(d.correct.length)} نفر درست گفتن، امتیازی نداره`);
    };

    setKids($app, 
      el('section', { class: 'hero' }, el('h1', {}, 'نتایج 🎉')),
      el('div', { class: 'card' },
        el('ul', { class: 'players podium' }, ranked.map((p) =>
          el('li', {},
            el('span', { class: 'medal' }, medals[p.rank] || fa(p.rank + 1)),
            avatar(p),
            el('span', { class: 'pname' }, p.name, p.id === state.me.id ? ' (تو)' : ''),
            el('span', { class: 'score' }, fa(p.score)))))),
      el('div', { id: 'finish-controls' }),
      el('div', { class: 'card' },
        el('h2', {}, 'هر فکت مال کی بود؟'),
        details.map((d) =>
          el('div', { class: 'detail' },
            el('div', { class: 'detail-text' }, `«${d.text}»`),
            el('div', { class: 'row small' }, el('span', {}, 'نویسنده: ', el('b', {}, nameOf(d.authorId))), verdictOf(d)),
            el('div', { class: 'guess-list' },
              Object.entries(d.guesses).map(([voter, guess]) =>
                el('span', { class: `guess${guess === d.authorId ? ' right' : ''}` }, `${nameOf(voter)} ← ${nameOf(guess)}`)),
              Object.keys(d.guesses).length === 0 ? el('span', { class: 'muted small' }, 'کسی حدس نزد') : null)))));
    updateFinishedControls();
  }

  function updateFinishedControls() {
    const box = document.getElementById('finish-controls');
    if (!box) return;
    setKids(box, state.me.isHost
      ? el('button', { class: 'btn block', style: 'margin-bottom:16px', onclick: () => emit('playAgain') }, 'یه دست دیگه با همین آدما')
      : el('p', { class: 'muted small', style: 'text-align:center' }, `${nameOf(state.hostId)} می‌تونه یه دست دیگه راه بندازه.`));
  }

  // ---------- مسیریابی بر اساس وضعیت ----------
  function render() {
    if (!state) return;
    if (state.phase === 'lobby') {
      if (mounted !== 'lobby') { editingFacts = false; mountLobby(); }
      updateLobby();
    } else if (state.phase === 'playing') {
      renderPlaying();
    } else if (state.phase === 'finished') {
      renderFinished();
    }
  }

  // ---------- روشن نگه داشتن صفحه در طول بازی ----------
  // مرورگر وقتی تب پنهان می‌شه قفل رو خودش آزاد می‌کنه، پس با برگشتن به تب یا هر لمس دوباره می‌گیریمش.
  let wakeLock = null;
  let wakeLockPending = false;
  async function syncWakeLock() {
    if (!('wakeLock' in navigator)) return;
    const want = state?.phase === 'playing' && document.visibilityState === 'visible';
    if (want && !wakeLock && !wakeLockPending) {
      wakeLockPending = true;
      try {
        const lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
        wakeLock = lock;
        if (state?.phase !== 'playing') syncWakeLock(); // اگه وسط درخواست بازی تموم شد
      } catch { /* مثلاً حالت کم‌مصرف باتری؛ بی‌صدا رد می‌شیم */ }
      wakeLockPending = false;
    } else if (!want && wakeLock && state?.phase !== 'playing') {
      const lock = wakeLock;
      wakeLock = null;
      lock.release().catch(() => {});
    }
  }
  document.addEventListener('visibilitychange', syncWakeLock);
  document.addEventListener('click', syncWakeLock);

  socket.on('state', (s) => { state = s; render(); syncWakeLock(); });

  socket.on('kicked', () => {
    setSession(null);
    history.replaceState(null, '', '/');
    renderHome();
    syncWakeLock();
    toast('سازنده‌ی بازی تو رو از بازی حذف کرد');
  });

  socket.on('connect', async () => {
    $conn.hidden = true;
    const session = getSession();
    const urlCode = codeFromUrl();
    if (session && urlCode === session.code) {
      const res = await new Promise((resolve) => socket.emit('resume', session, resolve));
      if (res?.ok) {
        if (codeFromUrl() !== res.code) history.replaceState(null, '', `/${res.code}`);
        return;
      }
      setSession(null);
      if (urlCode && mounted !== 'home') toast('این بازی دیگه وجود نداره');
    }
    if (!state && mounted !== 'home') renderHome(urlCode);
  });

  socket.on('disconnect', () => { $conn.hidden = false; });

  document.getElementById('brand').addEventListener('click', (e) => {
    if (state && state.phase !== 'finished' && !confirm('از بازی بیرون بری؟ با همون لینک بازی می‌تونی برگردی.')) e.preventDefault();
  });

  // تا وقتی سوکت وصل نشده، صفحه‌ی اول رو نشون بده
  if (!codeFromUrl() || codeFromUrl() !== getSession()?.code) renderHome(codeFromUrl());
})();
