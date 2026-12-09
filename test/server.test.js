'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { io: ioc } = require('socket.io-client');
const { createServer } = require('../src/server');

const FAST = { botDelayMs: [5, 10], autoSkipMs: 5, standInDelayMs: 20, quickMatchWaitMs: 150, emptyRoomTtlMs: 50 };
let srv, url;
test.before(async () => { srv = createServer({ rooms: FAST }); await new Promise((r) => srv.server.listen(0, r)); url = `http://localhost:${srv.server.address().port}`; });
test.after(() => { srv.io.close(); srv.server.close(); });

let n = 0;
function client(name) {
  const s = ioc(url, { auth: { token: 'tok' + Date.now() + '_' + (n++) + 'xxxxxxxxxxxx' }, transports: ['websocket'], forceNew: true });
  const c = { s, room: null, name, emit: (ev, d) => new Promise((r) => s.emit(ev, d || {}, r)) };
  s.on('room', (r) => { c.room = r; if (c.onRoom) c.onRoom(r); });
  return new Promise((r) => s.on('hello', async () => { await c.emit('setName', { name }); r(c); }));
}
// Simple player: play the first valid single card, else pass.
function autoplay(c) {
  let busy = false;
  c.onRoom = async (r) => {
    const g = r && r.game;
    if (!g || g.over || g.cur !== g.you || busy) return;
    busy = true;
    const ok = (x) => g.jump > 0 ? x.r === 'J' : g.pick > 0 ? ['2', '3', 'A'].includes(x.r) : x.r === 'A' || (g.reqSuit ? x.s === g.reqSuit : x.s === g.top.s || x.r === g.top.r);
    const fin = ['4', '5', '6', '7', '9', '10'];
    const card = g.hand.find((x) => ok(x) && (g.hand.length > 1 || fin.includes(x.r)));
    const res = card ? await c.emit('play', { cardIds: [card.id], suit: 'S', cardy: g.hand.length === 1 }) : await c.emit('pass');
    busy = false;
    assert.ok(!res.error, res.error);
  };
}
const until = (fn, ms = 8000) => new Promise((res, rej) => { const t0 = Date.now(); const i = setInterval(() => { if (fn()) { clearInterval(i); res(); } else if (Date.now() - t0 > ms) { clearInterval(i); rej(new Error('timeout')); } }, 10); });

test('two friends and a bot play a full game by room code', async () => {
  const a = await client('Amina'), b = await client('Brian');
  const cr = await a.emit('create', { settings: { deal: 4, timer: 20 } });
  assert.match(cr.code, /^[A-Z]{4}$/);
  assert.ok((await b.emit('join', { code: cr.code.toLowerCase() })).ok);
  assert.match((await b.emit('start')).error, /host/);
  assert.ok((await a.emit('addBot', { diff: 'advanced' })).ok);
  await until(() => a.room && a.room.seats.length === 3);
  autoplay(a); autoplay(b);
  assert.ok((await a.emit('start')).ok);
  await until(() => a.room.game && a.room.game.over);
  // each player only ever sees their own hand
  assert.ok(a.room.game.players.every((p) => !('hand' in p)));
  const wins = a.room.seats.reduce((x, s) => x + s.wins, 0);
  assert.strictEqual(wins, 1);
  // deal again
  assert.ok((await a.emit('start')).ok);
  await until(() => a.room.game && a.room.game.over);
  a.s.close(); b.s.close();
});

test('bad codes and mid-game joins are refused', async () => {
  const a = await client('A'), b = await client('B'), c = await client('C');
  assert.match((await b.emit('join', { code: 'ZZZZ' })).error, /No table/);
  const { code } = await a.emit('create', {});
  await b.emit('join', { code });
  await a.emit('start');
  assert.match((await c.emit('join', { code })).error, /already started/);
  [a, b, c].forEach((x) => x.s.close());
});

test('a player who drops out is replaced by the AI and the game still finishes', async () => {
  const a = await client('Stay'), b = await client('Drop');
  const { code } = await a.emit('create', { settings: { deal: 4 } });
  await b.emit('join', { code });
  autoplay(a);
  await a.emit('start');
  await until(() => a.room.game);
  b.s.close();
  await until(() => a.room.seats.find((s) => s.name === 'Drop' && !s.connected));
  await until(() => a.room.game.over, 15000);
  a.s.close();
});

test('a player who reconnects gets their seat and hand back', async () => {
  const tokenA = 'reconnect_token_abcdefgh';
  const mk = () => new Promise((r) => { const s = ioc(url, { auth: { token: tokenA }, transports: ['websocket'], forceNew: true }); const c = { s, room: null, emit: (ev, d) => new Promise((rr) => s.emit(ev, d || {}, rr)) }; s.on('room', (x) => { c.room = x; }); s.on('hello', () => r(c)); });
  const a = await mk(); const b = await client('Other');
  const { code } = await a.emit('create', { settings: { timer: 60 } });
  await b.emit('join', { code }); await a.emit('start');
  await until(() => a.room && a.room.game);
  const handBefore = a.room.game.hand.length;
  a.s.close();
  const a2 = await mk();
  await until(() => a2.room && a2.room.code === code && a2.room.game);
  assert.ok(a2.room.seats.find((s) => s.id === a2.room.you).connected);
  assert.ok(a2.room.game.hand.length >= 1);
  assert.ok(handBefore >= 1);
  a2.s.close(); b.s.close();
});

test('quick match pairs strangers and fills with bots', async () => {
  const a = await client('Q1'), b = await client('Q2');
  const ra = await a.emit('quickMatch'); const rb = await b.emit('quickMatch');
  assert.strictEqual(ra.code, rb.code);
  autoplay(a); autoplay(b);
  await until(() => a.room.game);
  assert.ok(a.room.game.players.length >= 3);
  await until(() => a.room.game.over, 15000);
  a.s.close(); b.s.close();
});
