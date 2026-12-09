// Karata game engine. Runs only on the server: it holds the deck and every hand,
// checks each move, and produces a per-player view that hides other players' cards.
'use strict';

const SUITS = ['S', 'H', 'D', 'C'];
const SUIT_NAME = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' };
const SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const VAL = { A: 14, K: 13, Q: 12, J: 11, '10': 10, '9': 9, '8': 8, '7': 7, '6': 6, '5': 5, '4': 4, '3': 3, '2': 2 };
const FINISH = new Set(['4', '5', '6', '7', '9', '10']);
const PICKS = { '2': 2, '3': 3 };

const lbl = (c) => c.r + SUIT_SYM[c.s];
const trailing = (play, r) => { let n = 0; for (let i = play.length - 1; i >= 0 && play[i].r === r; i--) n++; return n; };

class Game {
  /**
   * @param {Array<{id:string,name:string,bot?:boolean,diff?:string}>} seats
   * @param {{deal?:number, rng?:()=>number, starter?:number}} opts
   */
  constructor(seats, opts = {}) {
    if (seats.length < 2 || seats.length > 8) throw new Error('Karata needs 2 to 8 players');
    this.rng = opts.rng || Math.random;
    this.deal = opts.deal || 5;
    this.players = seats.map((s) => ({ id: s.id, name: s.name, bot: !!s.bot, diff: s.diff || 'intermediate', hand: [] }));
    this.deck = this._newDeck();
    this.discard = [];
    this.dir = 1;
    this.pick = 0;
    this.reqSuit = null;
    this.jump = 0;
    this.over = false;
    this.winner = null;
    this.log = [];
    this.gid = Math.random().toString(36).slice(2, 10);
    this.seq = 0; // bumps on every state change; clients use it to ignore stale updates
    for (let k = 0; k < this.deal; k++) for (const p of this.players) p.hand.push(this.deck.pop());
    const i = this.deck.findIndex((c) => FINISH.has(c.r));
    this.discard.push(this.deck.splice(i, 1)[0]);
    this.cur = opts.starter != null && opts.starter < this.players.length
      ? opts.starter : Math.floor(this.rng() * this.players.length);
    this._log(`New game. ${this.deal} cards each, ${lbl(this.top())} turned up. ${this.players[this.cur].name} starts.`);
  }

  // ---------- helpers ----------
  _shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  _newDeck() { let id = 0; const d = []; for (const s of SUITS) for (const r of RANKS) d.push({ r, s, id: id++ }); return this._shuffle(d); }
  _log(m) { this.log.unshift(m); if (this.log.length > 40) this.log.length = 40; }
  top() { return this.discard[this.discard.length - 1]; }
  get n() { return this.players.length; }
  nextIdx(i, d) { return (i + (d || this.dir) + this.n) % this.n; }
  indexOf(playerId) { return this.players.findIndex((p) => p.id === playerId); }
  current() { return this.players[this.cur]; }

  _reshuffle() {
    if (this.discard.length <= 1) return;
    const t = this.discard.pop();
    this.deck = this._shuffle(this.discard);
    this.discard = [t];
    this._log('Deck ran out. The discard pile was shuffled back in.');
  }
  _draw(p, n) { let got = 0; for (let i = 0; i < n; i++) { if (!this.deck.length) this._reshuffle(); if (!this.deck.length) break; p.hand.push(this.deck.pop()); got++; } return got; }

  // ---------- rules ----------
  firstOk(c) {
    if (this.jump > 0) return c.r === 'J';
    if (this.pick > 0) return c.r === '2' || c.r === '3' || c.r === 'A';
    if (c.r === 'A') return true;
    if (this.reqSuit) return c.s === this.reqSuit;
    const t = this.top(); return c.s === t.s || c.r === t.r;
  }
  linkOk(prev, c) {
    if (this.jump > 0 && c.r !== 'J') return false;
    if (this.pick > 0 && !(c.r === '2' || c.r === '3' || c.r === 'A')) return false;
    return c.s === prev.s || c.r === prev.r;
  }
  _firstReason(c) {
    if (this.jump > 0) return 'You were jumped. Play a Jack to pass it on, or take the skip.';
    if (this.pick > 0) return `Pick ${this.pick} is on you. Stack a 2 or 3, block with an Ace, or pick up.`;
    if (this.reqSuit) return `The Ace asked for ${SUIT_NAME[this.reqSuit]}. Play a ${SUIT_SYM[this.reqSuit]} or an Ace.`;
    return `${lbl(c)} doesn't match ${lbl(this.top())} by suit or number.`;
  }
  validate(play, p) {
    if (!play.length) return 'Select a card first.';
    if (!this.firstOk(play[0])) return this._firstReason(play[0]);
    for (let i = 1; i < play.length; i++) {
      if (!this.linkOk(play[i - 1], play[i])) return `${lbl(play[i])} can't follow ${lbl(play[i - 1])}. Each card must match the one before it by suit or number.`;
    }
    if (play.length === p.hand.length && !FINISH.has(play[play.length - 1].r)) return 'You can only go out on a 4, 5, 6, 7, 9 or 10.';
    return null;
  }

  /** True when the current player is jumped and holds no Jack: the server skips them automatically. */
  needsAutoSkip() { return !this.over && this.jump > 0 && !this.current().hand.some((c) => c.r === 'J'); }
  autoSkip() {
    if (!this.needsAutoSkip()) return false;
    this.jump--;
    this._log(`${this.current().name} was jumped.`);
    this.cur = this.nextIdx(this.cur);
    this.seq++;
    return true;
  }

  // ---------- actions (all return {ok:true} or {ok:false,error}) ----------
  pass(playerId) {
    const pi = this.indexOf(playerId);
    if (this.over) return { ok: false, error: 'The game is over.' };
    if (pi !== this.cur) return { ok: false, error: "It isn't your turn." };
    const p = this.players[pi];
    if (this.jump > 0) { this.jump--; this._log(`${p.name} took the skip.`); }
    else if (this.pick > 0) { const g = this._draw(p, this.pick); this.pick = 0; this._log(`${p.name} picked up ${g}.`); }
    else { this._draw(p, 1); this._log(`${p.name} drew a card.`); }
    this.cur = this.nextIdx(this.cur);
    this.seq++;
    return { ok: true };
  }

  /**
   * @param {string} playerId
   * @param {number[]} cardIds  in the order they are played
   * @param {{suit?:string, cardy?:boolean}} opts  suit is required when the last card is an Ace with no pick pending
   */
  play(playerId, cardIds, opts = {}) {
    const pi = this.indexOf(playerId);
    if (this.over) return { ok: false, error: 'The game is over.' };
    if (pi !== this.cur) return { ok: false, error: "It isn't your turn." };
    const p = this.players[pi];
    if (!Array.isArray(cardIds) || new Set(cardIds).size !== cardIds.length) return { ok: false, error: 'Bad card list.' };
    const play = [];
    for (const id of cardIds) { const c = p.hand.find((h) => h.id === id); if (!c) return { ok: false, error: "You don't hold that card." }; play.push(c); }
    const err = this.validate(play, p);
    if (err) return { ok: false, error: err };
    const last = play[play.length - 1];
    if (last.r === 'A' && this.pick === 0 && !SUITS.includes(opts.suit)) return { ok: false, error: 'Choose a suit for your Ace.' };

    const ids = new Set(cardIds);
    p.hand = p.hand.filter((c) => !ids.has(c.id));
    this.discard.push(...play);
    if (opts.cardy) this._log(`${p.name}: “Cardy!”`);
    this._log(`${p.name} played ${play.map(lbl).join(' ')}.`);
    const hadPick = this.pick > 0;
    this.reqSuit = null;
    if (last.r === 'J') { const k = trailing(play, 'J'); this.jump = k; this._log(k > 1 ? `Jump ×${k}.` : 'Jump! Next player is skipped.'); }
    else if (PICKS[last.r]) { let add = 0; for (let i = play.length - 1; i >= 0 && PICKS[play[i].r]; i--) add += PICKS[play[i].r]; this.pick += add; this._log(`Pick ${this.pick} on the next player.`); }
    else if (last.r === 'A') { if (hadPick) { this.pick = 0; this._log('The Ace blocks the pick.'); } else { this.reqSuit = opts.suit; this._log(`The Ace asks for ${SUIT_NAME[opts.suit]} ${SUIT_SYM[opts.suit]}.`); } }
    else if (last.r === 'K') { if (trailing(play, 'K') % 2) { this.dir *= -1; this._log('Kick back. Play reverses.'); } }
    else if (last.r === 'Q' || last.r === '8') { this._draw(p, 1); this._log(`Question left unanswered. ${p.name} picks 1.`); }

    if (p.hand.length === 0) {
      if (opts.cardy) {
        this.over = true; this.winner = pi; this.seq++;
        this._log(`${p.name} went out and wins.`);
        return { ok: true, won: true };
      }
      this._draw(p, 2); this._log(`${p.name} forgot to say Cardy and picks 2.`);
    } else if (opts.cardy) {
      this._draw(p, 1); this._log(`Cardy called too early. ${p.name} picks 1.`);
    }
    this.cur = this.nextIdx(this.cur);
    this.seq++;
    return { ok: true };
  }

  // ---------- AI ----------
  _genPlays(hand) {
    const out = [];
    for (const c of hand) {
      if (!this.firstOk(c)) continue;
      let budget = 500; const used = new Set([c.id]); const seq = [c];
      const dfs = () => {
        if (--budget < 0) return;
        if (!(seq.length === hand.length && !FINISH.has(seq[seq.length - 1].r))) out.push(seq.slice());
        const prev = seq[seq.length - 1];
        for (const d of hand) { if (used.has(d.id) || !this.linkOk(prev, d)) continue; used.add(d.id); seq.push(d); dfs(); seq.pop(); used.delete(d.id); }
      };
      dfs();
    }
    return out;
  }
  _nextAfter(pi, play) { let d = this.dir; const l = play[play.length - 1]; if (l.r === 'K' && trailing(play, 'K') % 2) d = -d; return this.nextIdx(pi, d); }
  _score(pi, p, s) {
    const last = s[s.length - 1]; const rest = p.hand.filter((c) => !s.includes(c));
    const nxt = this.players[this._nextAfter(pi, s)]; const danger = nxt.hand.length <= 2;
    let v = s.length * 10;
    if (last.r === 'Q' || last.r === '8') v -= 14;
    if (last.r === 'A' && this.pick === 0) v -= (p.diff === 'advanced' ? 26 : 12);
    if (last.r === 'A' && this.pick > 0) v += this.pick * 4;
    if (PICKS[last.r]) v += danger ? 26 : 6;
    if (last.r === 'J') v += danger ? 20 : 4;
    if (p.diff === 'intermediate') v += VAL[last.r] * 0.4;
    if (p.diff === 'advanced') {
      if (last.r === 'K' && trailing(s, 'K') % 2) { const cur = this.players[this.nextIdx(pi)]; v += (nxt.hand.length - cur.hand.length) * 3; }
      v += rest.filter((c) => c.s === last.s || c.r === last.r || c.r === 'A').length * 3;
      if (rest.length === 1 && FINISH.has(rest[0].r)) v += 12;
      v -= s.filter((c) => c.r === 'A').length * 6;
    }
    return v;
  }
  _choose(pi, p, plays) {
    if (!plays.length) return null;
    const win = plays.filter((s) => s.length === p.hand.length);
    if (p.diff === 'beginner') {
      if (win.length && this.rng() < 0.6) return win[0];
      const singles = plays.filter((s) => s.length === 1); const pool = singles.length ? singles : plays;
      return pool[Math.floor(this.rng() * pool.length)];
    }
    if (win.length) return win[0];
    let best = null, bs = -1e9;
    for (const s of plays) { const v = this._score(pi, p, s) + this.rng() * (p.diff === 'advanced' ? 1 : 5); if (v > bs) { bs = v; best = s; } }
    if (p.diff === 'advanced' && this.pick > 0 && this.pick <= 2 && best.every((c) => c.r === 'A') && p.hand.length > 3) return null;
    return best;
  }
  _bestSuit(rest) {
    const n = { S: 0, H: 0, D: 0, C: 0 }; rest.forEach((c) => { if (c.r !== 'A') n[c.s]++; });
    if (!rest.length) return SUITS[Math.floor(this.rng() * 4)];
    return Object.keys(n).sort((a, b) => n[b] - n[a])[0];
  }
  /** Plays one turn for the current player as an AI (used for bots and for disconnected humans). */
  aiMove(diffOverride) {
    if (this.over) return { ok: false, error: 'over' };
    const pi = this.cur; const p = this.players[pi];
    const saved = p.diff; if (diffOverride) p.diff = diffOverride;
    const choice = this._choose(pi, p, this._genPlays(p.hand));
    p.diff = saved;
    if (!choice) return this.pass(p.id);
    let cardy = false;
    if (choice.length === p.hand.length) {
      const forget = { beginner: 0.3, intermediate: 0.08, advanced: 0 }[diffOverride || p.diff] ?? 0;
      cardy = this.rng() >= forget;
    }
    let suit;
    if (choice[choice.length - 1].r === 'A' && this.pick === 0) suit = this._bestSuit(p.hand.filter((c) => !choice.includes(c)));
    return this.play(p.id, choice.map((c) => c.id), { suit, cardy });
  }

  // ---------- views ----------
  /** What one player is allowed to see. Other hands are reduced to a count. */
  viewFor(playerId) {
    return {
      gid: this.gid,
      seq: this.seq,
      you: this.indexOf(playerId),
      players: this.players.map((p) => ({ id: p.id, name: p.name, bot: p.bot, count: p.hand.length })),
      hand: (this.players[this.indexOf(playerId)] || { hand: [] }).hand,
      top: this.top(),
      under: this.discard.slice(-3, -1),
      discardCount: this.discard.length,
      deckCount: this.deck.length,
      cur: this.cur, dir: this.dir, pick: this.pick, reqSuit: this.reqSuit, jump: this.jump,
      over: this.over, winner: this.winner,
      log: this.log.slice(0, 14),
    };
  }
}

module.exports = { Game, FINISH, SUITS, lbl };
