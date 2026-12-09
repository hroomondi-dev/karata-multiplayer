'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Game } = require('../src/engine');

const seats = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true, diff: ['beginner', 'intermediate', 'advanced'][i % 3] }));
const total = (g) => g.deck.length + g.discard.length + g.players.reduce((a, p) => a + p.hand.length, 0);

test('bot-only games finish and never lose or duplicate cards', () => {
  for (let k = 0; k < 300; k++) {
    const g = new Game(seats(2 + (k % 7)), { deal: 4 + (k % 3) });
    let moves = 0;
    while (!g.over && moves < 5000) {
      if (g.needsAutoSkip()) g.autoSkip(); else { const r = g.aiMove(); assert.ok(r.ok, r.error); }
      assert.strictEqual(total(g), 52);
      const ids = new Set([...g.deck, ...g.discard, ...g.players.flatMap((p) => p.hand)].map((c) => c.id));
      assert.strictEqual(ids.size, 52);
      moves++;
    }
  }
});

test('rejects moves out of turn and cards not held', () => {
  const g = new Game(seats(3), { starter: 0 });
  assert.strictEqual(g.pass('p1').ok, false);
  const other = g.players[1].hand[0].id;
  assert.match(g.play('p0', [other]).error, /don't hold/);
});

test('view hides other hands', () => {
  const g = new Game(seats(3), { starter: 0 });
  const v = g.viewFor('p1');
  assert.strictEqual(v.hand.length, g.players[1].hand.length);
  assert.ok(!JSON.stringify(v.players).includes('"hand"'));
  assert.strictEqual(v.players[0].count, g.players[0].hand.length);
});

test('pick stacks and ace blocks', () => {
  const g = new Game(seats(3), { starter: 0 });
  const c = (r, s, id) => ({ r, s, id });
  g.discard.push(c('5', 'H', 100));
  g.players[0].hand = [c('2', 'H', 101), c('9', 'S', 102)];
  g.players[1].hand = [c('3', 'S', 103), c('2', 'D', 104), c('7', 'C', 105)];
  g.players[2].hand = [c('A', 'C', 106), c('4', 'C', 107)];
  assert.ok(g.play('p0', [101]).ok);
  assert.strictEqual(g.pick, 2);
  assert.ok(!g.play('p1', [105]).ok);
  assert.match(g.play('p1', [104, 103]).error, /can't follow/);
  assert.ok(g.play('p1', [104]).ok);
  assert.strictEqual(g.pick, 4);
  assert.ok(g.play('p2', [106]).ok);
  assert.strictEqual(g.pick, 0);
  assert.strictEqual(g.reqSuit, null);
});
