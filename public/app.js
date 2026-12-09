(function () {
'use strict';
const SUITS = [{ k: 'S', sym: '♠', red: false, name: 'Spades' }, { k: 'H', sym: '♥', red: true, name: 'Hearts' }, { k: 'D', sym: '♦', red: true, name: 'Diamonds' }, { k: 'C', sym: '♣', red: false, name: 'Clubs' }];
const SM = Object.fromEntries(SUITS.map((s) => [s.k, s]));
const VAL = { A: 14, K: 13, Q: 12, J: 11, '10': 10, '9': 9, '8': 8, '7': 7, '6': 6, '5': 5, '4': 4, '3': 3, '2': 2 };
const POWER = { A: 'Ace', K: 'Kick', Q: 'Question', '8': 'Question', J: 'Jump', '3': 'Pick 3', '2': 'Pick 2' };
const DIFF = { beginner: 'Novice', intermediate: 'Regular', advanced: 'Expert' };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lbl = (c) => c.r + SM[c.s].sym;

// ---------- identity ----------
function token() {
  let t = localStorage.getItem('karata-token');
  if (!t) { const a = new Uint8Array(18); crypto.getRandomValues(a); t = Array.from(a, (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('karata-token', t); }
  return t;
}
let myName = localStorage.getItem('karata-name') || '';
$('nameIn').value = myName;

// The server URL defaults to the page's own origin. A packaged app sets window.KARATA_SERVER.
const socket = io(window.KARATA_SERVER || undefined, { auth: { token: token() }, transports: ['websocket', 'polling'] });
let R = null;          // room view from server
let sel = [];          // selected card ids in play order
let cardy = false;
let lastSeq = -1, lastDiscard = 0, shownWin = null;

const emit = (ev, data) => new Promise((res) => socket.emit(ev, data || {}, (r) => res(r || {})));

socket.on('connect', () => { $('conn').hidden = true; if (myName) emit('setName', { name: myName }); });
socket.on('disconnect', () => { $('conn').hidden = false; });
socket.on('fatal', (d) => alert(d.message));
socket.on('kicked', (d) => { R = null; show(); $('homeErr').textContent = d.message; });
socket.on('room', (room) => {
  const prevSeq = R && R.game ? R.game.seq : -1;
  R = room;
  if (!R || !R.game || R.game.seq !== prevSeq) { sel = []; if (R && R.game && R.game.cur !== R.game.you) cardy = false; }
  if (R && !window.KARATA_SERVER) history.replaceState(null, '', '?room=' + R.code); else if (!window.KARATA_SERVER) history.replaceState(null, '', location.pathname);
  show();
});

// ---------- home ----------
async function needName() {
  const n = $('nameIn').value.trim();
  if (!n) { $('homeErr').textContent = 'Enter your name first.'; $('nameIn').focus(); return false; }
  myName = n; localStorage.setItem('karata-name', n);
  const r = await emit('setName', { name: n });
  if (r.error) { $('homeErr').textContent = r.error; return false; }
  return true;
}
$('createBtn').onclick = async () => { if (!(await needName())) return; const r = await emit('create', {}); if (r.error) $('homeErr').textContent = r.error; };
$('quickBtn').onclick = async () => { if (!(await needName())) return; const r = await emit('quickMatch'); if (r.error) $('homeErr').textContent = r.error; };
$('joinForm').onsubmit = async (e) => {
  e.preventDefault(); if (!(await needName())) return;
  const r = await emit('join', { code: $('codeIn').value });
  if (r.error) $('homeErr').textContent = r.error;
};
const qp = new URLSearchParams(location.search).get('room');
if (qp) $('codeIn').value = qp.toUpperCase();

// ---------- lobby ----------
$('leaveBtn').onclick = () => { if (!R || !R.game || R.game.over || confirm('Leave this game? A bot will play your cards until it ends.')) emit('leave'); };
$('shareBtn').onclick = async () => {
  const url = (window.KARATA_SHARE_BASE || location.origin + '/') + '?room=' + R.code;
  const text = `Join my Karata table. Code ${R.code}`;
  try { if (navigator.share) await navigator.share({ title: 'Karata', text, url }); else { await navigator.clipboard.writeText(`${text}: ${url}`); $('lobbyErr').textContent = 'Invite link copied.'; } } catch (_) {}
};
document.querySelectorAll('[data-bot]').forEach((b) => { b.onclick = async () => { const r = await emit('addBot', { diff: b.dataset.bot }); $('lobbyErr').textContent = r.error || ''; }; });
$('startBtn').onclick = async () => { const r = await emit('start'); $('lobbyErr').textContent = r.error || ''; };

function renderLobby() {
  const host = R.hostId === R.you;
  $('codeOut').textContent = R.code;
  $('lobbyKind').textContent = R.isPublic ? 'Quick match' : 'Table code';
  $('shareBtn').hidden = R.isPublic;
  $('hostTools').hidden = !host || R.isPublic;
  $('lobbyHint').textContent = R.isPublic
    ? 'Finding players. The game starts when 4 are here, or in a few seconds with bots filling the empty seats.'
    : host ? 'Share the code with friends, or add bots. Deal when everyone is in.' : 'Waiting for the host to deal.';
  $('seatList').innerHTML = R.seats.map((s) => `<li><span class="avatar">${esc(s.name[0])}</span><span class="nm">${esc(s.name)}${s.id === R.you ? ' (you)' : ''}</span>
    <span class="tag">${s.bot ? 'Bot · ' + DIFF[s.diff] : s.id === R.hostId ? 'Host' : s.connected ? 'Ready' : 'Offline'}${s.wins ? ' · ' + s.wins + ' won' : ''}</span>
    ${host && !R.isPublic && s.id !== R.you ? `<button class="x" data-rm="${esc(s.id)}" aria-label="Remove ${esc(s.name)}">×</button>` : ''}</li>`).join('');
  $('seatList').querySelectorAll('[data-rm]').forEach((b) => { b.onclick = () => emit('removeSeat', { seatId: b.dataset.rm }); });
  seg('segDeal', [4, 5, 6], R.settings.deal, (v) => `${v}`, (v) => emit('settings', { deal: v }));
  seg('segTimer', [20, 30, 45, 60], R.settings.timer, (v) => `${v} s`, (v) => emit('settings', { timer: v }));
  $('startBtn').disabled = R.seats.length < 2;
  $('startBtn').textContent = R.seats.length < 2 ? 'Need at least 2 players' : `Deal for ${R.seats.length}`;
}
function seg(id, vals, cur, label, on) {
  const el = $(id); el.innerHTML = '';
  vals.forEach((v) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label(v); b.setAttribute('aria-pressed', v === cur); b.onclick = () => on(v); el.appendChild(b); });
}

// ---------- game helpers (mirror of the server's checks, used only to dim cards) ----------
function firstOk(g, c) {
  if (g.jump > 0) return c.r === 'J';
  if (g.pick > 0) return c.r === '2' || c.r === '3' || c.r === 'A';
  if (c.r === 'A') return true;
  if (g.reqSuit) return c.s === g.reqSuit;
  return c.s === g.top.s || c.r === g.top.r;
}
function linkOk(g, p, c) {
  if (g.jump > 0 && c.r !== 'J') return false;
  if (g.pick > 0 && !(c.r === '2' || c.r === '3' || c.r === 'A')) return false;
  return c.s === p.s || c.r === p.r;
}
const myTurn = () => R && R.game && !R.game.over && R.game.cur === R.game.you;
const selCards = () => sel.map((id) => R.game.hand.find((c) => c.id === id)).filter(Boolean);

function cardEl(c, tag) {
  const el = document.createElement(tag || 'div'); const s = SM[c.s];
  el.className = 'card' + (s.red ? ' red' : '');
  el.innerHTML = `<span class="c">${c.r}<small>${s.sym}</small></span><span class="pip">${s.sym}</span>${POWER[c.r] ? `<span class="pow">${POWER[c.r]}</span>` : ''}<span class="c b">${c.r}<small>${s.sym}</small></span>`;
  el.setAttribute('aria-label', `${c.r} of ${s.name}`);
  return el;
}
function toast(m, err) { const t = $('toast'); t.textContent = m; t.classList.toggle('err', !!err); }

// ---------- game actions ----------
function tapCard(c) {
  if (!myTurn()) return;
  const i = sel.indexOf(c.id);
  if (i >= 0) sel.splice(i); else sel.push(c.id);
  toast(''); renderGame();
}
async function sendPlay(suit) {
  const r = await emit('play', { cardIds: sel.slice(), suit, cardy });
  if (r.error) { toast(r.error, true); const h = $('hand'); h.classList.remove('shake'); void h.offsetWidth; h.classList.add('shake'); }
  else { sel = []; cardy = false; toast(''); }
}
$('playBtn').onclick = () => {
  if (!myTurn() || !sel.length) return;
  const cs = selCards(); const last = cs[cs.length - 1];
  if (last.r === 'A' && R.game.pick === 0) return openSuit();
  sendPlay();
};
$('passBtn').onclick = $('deckBtn').onclick = async () => { if (!myTurn()) return; sel = []; cardy = false; const r = await emit('pass'); if (r.error) toast(r.error, true); else toast(''); };
$('clearBtn').onclick = () => { sel = []; toast(''); renderGame(); };
$('cardyBtn').onclick = () => { if (!myTurn()) return; cardy = !cardy; toast(cardy ? 'Cardy! called. Now play your last cards.' : ''); renderGame(); };
function openSuit() {
  const rest = R.game.hand.filter((c) => !sel.includes(c.id));
  $('suitBtns').innerHTML = '';
  SUITS.forEach((s) => {
    const n = rest.filter((c) => c.s === s.k).length;
    const b = document.createElement('button'); b.type = 'button'; b.className = s.red ? 'red' : '';
    b.innerHTML = `${s.sym}<span>${s.name}</span><span class="n">${n} held</span>`;
    b.onclick = () => { $('suitModal').hidden = true; sendPlay(s.k); };
    $('suitBtns').appendChild(b);
  });
  $('suitModal').hidden = false; $('suitBtns').querySelector('button').focus();
}
$('suitCancel').onclick = () => { $('suitModal').hidden = true; };
$('winAgain').onclick = async () => { const r = await emit('start'); if (r.error) $('winText').textContent = r.error; else $('winModal').hidden = true; };
$('winLobby').onclick = () => { $('winModal').hidden = true; shownWin = 'lobby:' + R.game.gid; show(); };
$('winLeave').onclick = () => { $('winModal').hidden = true; emit('leave'); };

// ---------- render ----------
function show() {
  const inGame = R && R.game && !(R.game.over && shownWin === 'lobby:' + R.game.gid);
  $('home').hidden = !!R;
  $('lobby').hidden = !R || inGame;
  $('table').hidden = !inGame;
  $('below').hidden = !inGame;
  $('leaveBtn').hidden = !R;
  $('sub').textContent = R ? `Table ${R.code}` : 'Online';
  if (!R) { $('winModal').hidden = true; return; }
  if (inGame) renderGame(); else renderLobby();
}

let tick = null;
function renderGame() {
  const g = R.game; const my = myTurn();
  const seatOf = (id) => R.seats.find((s) => s.id === id) || {};

  // other players, in turn order starting after you
  const seats = $('seats'); seats.innerHTML = '';
  for (let k = 1; k < g.players.length; k++) {
    const i = (g.you + k) % g.players.length; const p = g.players[i]; const s = seatOf(p.id);
    const d = document.createElement('div');
    d.className = 'seat' + (i === g.cur && !g.over ? ' turn' : '') + (g.over && g.winner === i ? ' won' : '') + (!p.bot && !s.connected ? ' off' : '');
    const backs = Array.from({ length: Math.min(p.count, 12) }, () => '<span class="mini"></span>').join('');
    let badge = '';
    if (g.over && g.winner === i) badge = '<span class="badge warn">Winner</span>';
    else if (p.count === 1) badge = '<span class="badge">1 card</span>';
    else if (p.count === 2) badge = '<span class="badge warn">2 cards</span>';
    const thinking = i === g.cur && !g.over ? '<span class="thinking" aria-hidden="true"><i></i><i></i><i></i></span>' : '';
    const meta = p.bot ? 'Bot · ' + DIFF[s.diff] : s.left ? 'Left · AI playing' : !s.connected ? 'Offline · AI playing' : 'Player';
    d.innerHTML = `${badge}<div class="who"><span class="avatar">${esc(p.name[0])}</span><div><div class="nm">${esc(p.name)}${thinking}</div><div class="meta">${meta}</div></div></div><div class="fan" aria-hidden="true">${backs}</div><div class="cnt">${p.count} ${p.count === 1 ? 'card' : 'cards'}</div>`;
    seats.appendChild(d);
  }

  // piles
  const deckBtn = $('deckBtn'); deckBtn.innerHTML = '<div class="card back big"></div>'; deckBtn.disabled = !my;
  $('deckLab').textContent = `${g.deckCount} in deck`;
  const disc = $('disc'); disc.innerHTML = '';
  g.under.forEach((c, k) => { const u = cardEl(c); u.classList.add('big'); Object.assign(u.style, { position: 'absolute', inset: '0', transform: `rotate(${(k - 1) * 7}deg) translate(${(k - 1) * 4}px,2px)`, filter: 'brightness(.82)' }); disc.appendChild(u); });
  const t = cardEl(g.top); t.classList.add('big'); t.style.position = 'relative';
  if (g.discardCount !== lastDiscard) { t.classList.add('land'); lastDiscard = g.discardCount; }
  disc.appendChild(t);

  // status
  const tl = $('turnline'); const curP = g.players[g.cur];
  tl.textContent = g.over ? (g.winner === g.you ? 'You win!' : `${g.players[g.winner].name} wins`) : my ? 'Your turn' : `${curP.name} is playing`;
  tl.classList.toggle('me', my || (g.over && g.winner === g.you));
  const nxt = (g.cur + g.dir + g.players.length) % g.players.length;
  const chips = [`<span class="chip">${g.dir === 1 ? '↻ Clockwise' : '↺ Anticlockwise'}</span>`];
  if (!g.over) chips.push(`<span class="chip">Next: ${nxt === g.you ? 'You' : esc(g.players[nxt].name)}</span>`);
  if (g.pick > 0) chips.push(`<span class="chip hot">Pick ${g.pick} pending</span>`);
  if (g.jump > 0) chips.push(`<span class="chip hot">Jump${g.jump > 1 ? ' ×' + g.jump : ''}</span>`);
  if (g.reqSuit) { const s = SM[g.reqSuit]; chips.push(`<span class="chip ask">Ace asks for <span class="${s.red ? 'r' : ''}">${s.sym}</span> ${s.name}</span>`); }
  $('chips').innerHTML = chips.join('');

  // turn timer (server-owned deadline)
  clearInterval(tick);
  const tm = $('timer');
  if (R.turnEndsAt && !g.over) {
    tm.hidden = false;
    const total = R.settings.timer * 1000;
    const upd = () => { const left = Math.max(0, R.turnEndsAt - Date.now()); tm.querySelector('i').style.width = (100 * left / total) + '%'; tm.classList.toggle('low', left < 10000); };
    upd(); tick = setInterval(upd, 250);
  } else tm.hidden = true;

  // hand
  const hand = g.hand.slice().sort((a, b) => ({ S: 0, H: 1, C: 2, D: 3 }[a.s] - { S: 0, H: 1, C: 2, D: 3 }[b.s]) || VAL[a.r] - VAL[b.r]);
  $('handTitle').textContent = `Your hand · ${hand.length}`;
  const hEl = $('hand'); hEl.innerHTML = '';
  const sc = selCards();
  hand.forEach((c) => {
    const b = cardEl(c, 'button'); b.type = 'button';
    const si = sel.indexOf(c.id);
    if (si >= 0) { b.classList.add('sel'); b.insertAdjacentHTML('beforeend', `<span class="ord">${si + 1}</span>`); b.setAttribute('aria-pressed', 'true'); }
    else b.setAttribute('aria-pressed', 'false');
    if (my && si < 0) { const ok = sc.length ? linkOk(g, sc[sc.length - 1], c) : firstOk(g, c); if (!ok) b.classList.add('dim'); }
    b.disabled = !my; b.onclick = () => tapCard(c);
    hEl.appendChild(b);
  });

  // hint
  let h = '';
  if (g.over) h = 'Game over.';
  else if (!my) h = 'Waiting for the other players.';
  else if (g.jump > 0) h = 'You were jumped. Play a Jack to pass the skip on, or take the skip.';
  else if (g.pick > 0) h = `Pick ${g.pick} is coming your way. Stack a 2 or 3, block with an Ace, or pick up.`;
  else if (g.reqSuit) h = `Play a ${SM[g.reqSuit].sym} or an Ace. Tap cards in the order you want them played.`;
  else h = `Match ${SM[g.top.s].sym} or ${g.top.r}. Tap cards in the order you want them played.`;
  if (my && sel.length && sel.length === hand.length && !cardy) h = 'This play empties your hand. Tap Cardy! first.';
  $('hint').textContent = h;

  // actions
  $('playBtn').disabled = !my || !sel.length;
  $('playBtn').textContent = sel.length > 1 ? `Play ${sel.length} cards` : 'Play';
  $('clearBtn').disabled = !my || !sel.length;
  $('cardyBtn').disabled = !my; $('cardyBtn').setAttribute('aria-pressed', cardy ? 'true' : 'false');
  $('passBtn').disabled = !my;
  $('passBtn').textContent = g.jump > 0 ? 'Take the skip' : g.pick > 0 ? `Pick up ${g.pick}` : 'Draw 1';

  $('log').innerHTML = g.log.map((m) => `<li>${esc(m)}</li>`).join('');

  // win
  if (g.over && shownWin !== g.gid && shownWin !== 'lobby:' + g.gid) {
    shownWin = g.gid;
    setTimeout(() => {
      const w = g.players[g.winner];
      $('winTitle').textContent = g.winner === g.you ? 'Cardy! You win.' : `${w.name} wins this one`;
      $('winText').textContent = 'Cards left: ' + g.players.filter((_, i) => i !== g.winner).map((p) => `${p.id === R.you ? 'You' : p.name} ${p.count}`).join(' · ');
      const host = R.hostId === R.you;
      $('winAgain').hidden = !host; $('winLobby').hidden = false;
      $('winModal').hidden = false;
    }, 650);
  }
}

show();
if (!R) { $('home').hidden = false; }
})();
