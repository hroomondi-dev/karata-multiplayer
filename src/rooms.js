// Rooms: private tables joined by a 4-letter code, public quick-match tables,
// bots, turn timers, and AI stand-ins for players who drop out.
'use strict';
const crypto = require('crypto');
const { Game } = require('./engine');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, easy to read out loud
const BOT_NAMES = ['Wanjiru', 'Otieno', 'Achieng', 'Kamau', 'Njeri', 'Mutua', 'Chebet', 'Kiprop'];
const DIFFS = ['beginner', 'intermediate', 'advanced'];

const DEFAULTS = {
  maxSeats: 8,
  botDelayMs: [900, 1600],     // bots "think" for a moment so humans can follow
  autoSkipMs: 800,
  standInDelayMs: 4000,        // a disconnected player's turn is played by the AI after this wait
  quickMatchSize: 4,
  quickMatchWaitMs: 20000,     // after this, quick match starts with whoever is there, plus bots
  emptyRoomTtlMs: 5 * 60 * 1000,
  defaultTurnSeconds: 45,      // online games always have a timer so one idle player can't stall a table
};

class Rooms {
  constructor(io, opts = {}) {
    this.io = io;
    this.o = { ...DEFAULTS, ...opts };
    this.rooms = new Map();   // code -> room
    this.users = new Map();   // token -> { id, name, socketId, code }
  }

  // ---------- identity ----------
  user(token) {
    let u = this.users.get(token);
    if (!u) { u = { id: crypto.randomBytes(6).toString('hex'), name: 'Player', socketId: null, code: null }; this.users.set(token, u); }
    return u;
  }

  // ---------- room lifecycle ----------
  _newCode() {
    for (;;) {
      let c = ''; for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
      if (!this.rooms.has(c)) return c;
    }
  }
  create(u, settings = {}, isPublic = false) {
    this.leave(u);
    const code = this._newCode();
    const deal = [4, 5, 6].includes(+settings.deal) ? +settings.deal : 5;
    const timer = [20, 30, 45, 60].includes(+settings.timer) ? +settings.timer : this.o.defaultTurnSeconds;
    const room = { code, isPublic, hostId: u.id, seats: [], settings: { deal, timer }, game: null, timers: {}, wins: {}, lastWinner: null, createdAt: Date.now() };
    this.rooms.set(code, room);
    this._seatHuman(room, u);
    if (isPublic) this._armQuickMatch(room);
    return room;
  }
  join(u, code) {
    code = String(code || '').toUpperCase().trim();
    const room = this.rooms.get(code);
    if (!room) return { error: 'No table with that code. Check the letters and try again.' };
    const existing = room.seats.find((s) => s.id === u.id);
    if (existing) { if (u.code !== code) { this.leave(u); u.code = code; } existing.connected = true; this._clearStandIn(room, existing); this.broadcast(room); return { room }; }
    if (room.game && !room.game.over) return { error: 'That game has already started. Ask the host to deal again after it ends.' };
    if (room.seats.length >= this.o.maxSeats) {
      const bot = room.seats.find((s) => s.bot);
      if (!bot) return { error: 'That table is full.' };
      room.seats.splice(room.seats.indexOf(bot), 1);
    }
    this.leave(u);
    this._seatHuman(room, u);
    this.broadcast(room);
    if (room.isPublic && this._humans(room).length >= this.o.quickMatchSize) this.start(room);
    return { room };
  }
  quickMatch(u) {
    for (const room of this.rooms.values()) {
      if (room.isPublic && !room.game && room.seats.length < this.o.quickMatchSize && !room.seats.some((s) => s.id === u.id)) {
        return this.join(u, room.code);
      }
    }
    return { room: this.create(u, {}, true) };
  }
  _seatHuman(room, u) {
    room.seats.push({ id: u.id, name: u.name, bot: false, connected: true });
    u.code = room.code;
  }
  _humans(room) { return room.seats.filter((s) => !s.bot); }

  leave(u) {
    const room = u.code && this.rooms.get(u.code);
    u.code = null;
    if (!room) return;
    const seat = room.seats.find((s) => s.id === u.id);
    if (!seat) return;
    if (room.game && !room.game.over) {
      // Mid-game: the seat stays and an AI plays it out, so the other players' game continues.
      seat.connected = false; seat.left = true;
      room.game.players[room.game.indexOf(u.id)].name = `${seat.name} (AI)`;
      this._schedule(room);
    } else {
      room.seats.splice(room.seats.indexOf(seat), 1);
    }
    if (room.hostId === u.id) { const h = this._humans(room).find((s) => !s.left); room.hostId = h ? h.id : null; }
    this._maybeDelete(room);
    this.broadcast(room);
  }
  disconnect(u) {
    const room = u.code && this.rooms.get(u.code);
    if (!room) return;
    const seat = room.seats.find((s) => s.id === u.id);
    if (!seat) return;
    if (!room.game || room.game.over) { this.leave(u); return; }
    seat.connected = false;
    this._schedule(room);
    this._maybeDelete(room);
    this.broadcast(room);
  }
  _maybeDelete(room) {
    clearTimeout(room.timers.ttl);
    if (this._humans(room).some((s) => s.connected)) return;
    room.timers.ttl = setTimeout(() => {
      if (this._humans(room).some((s) => s.connected)) return;
      this._clearAll(room); this.rooms.delete(room.code);
    }, room.seats.some((s) => !s.bot && !s.left) ? this.o.emptyRoomTtlMs : 0);
  }

  // ---------- lobby actions (host only) ----------
  addBot(u, room, diff) {
    if (room.hostId !== u.id) return { error: 'Only the host can add bots.' };
    if (room.game && !room.game.over) return { error: 'The game is in progress.' };
    if (room.seats.length >= this.o.maxSeats) return { error: 'The table is full.' };
    this._addBot(room, diff);
    this.broadcast(room);
    return {};
  }
  _addBot(room, diff) {
    const used = new Set(room.seats.map((s) => s.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) || `Bot ${room.seats.length}`;
    room.seats.push({ id: 'bot-' + crypto.randomBytes(4).toString('hex'), name, bot: true, diff: DIFFS.includes(diff) ? diff : 'intermediate', connected: true });
  }
  removeSeat(u, room, seatId) {
    if (room.hostId !== u.id) return { error: 'Only the host can remove players.' };
    if (room.game && !room.game.over) return { error: 'The game is in progress.' };
    const i = room.seats.findIndex((s) => s.id === seatId);
    if (i < 0 || seatId === u.id) return { error: 'Not found.' };
    const [s] = room.seats.splice(i, 1);
    if (!s.bot) { const kicked = [...this.users.values()].find((x) => x.id === s.id); if (kicked) { kicked.code = null; this._emitTo(kicked, 'kicked', { message: 'The host removed you from the table.' }); } }
    this.broadcast(room);
    return {};
  }
  updateSettings(u, room, settings) {
    if (room.hostId !== u.id) return { error: 'Only the host can change settings.' };
    if (room.game && !room.game.over) return { error: 'The game is in progress.' };
    if ([4, 5, 6].includes(+settings.deal)) room.settings.deal = +settings.deal;
    if ([20, 30, 45, 60].includes(+settings.timer)) room.settings.timer = +settings.timer;
    this.broadcast(room);
    return {};
  }
  start(room, u) {
    if (u && room.hostId !== u.id) return { error: 'Only the host can deal.' };
    if (room.game && !room.game.over) return { error: 'Already playing.' };
    // drop anyone who left during the last game
    room.seats = room.seats.filter((s) => s.bot || !s.left);
    if (room.seats.length < 2) return { error: 'You need at least 2 players. Add a bot or share the code.' };
    clearTimeout(room.timers.quick);
    const starter = room.lastWinner != null ? room.seats.findIndex((s) => s.id === room.lastWinner) : null;
    room.game = new Game(room.seats.map((s) => ({ id: s.id, name: s.name, bot: s.bot, diff: s.diff })), { deal: room.settings.deal, starter: starter >= 0 ? starter : null });
    this._schedule(room);
    this.broadcast(room);
    return {};
  }
  _armQuickMatch(room) {
    clearTimeout(room.timers.quick);
    room.timers.quick = setTimeout(() => {
      if (room.game || !this.rooms.has(room.code)) return;
      while (room.seats.length < Math.min(3, this.o.quickMatchSize)) this._addBot(room, 'intermediate');
      this.start(room);
    }, this.o.quickMatchWaitMs);
  }

  // ---------- in-game actions ----------
  act(u, room, action) {
    const g = room.game;
    if (!g || g.over) return { error: 'No game in progress.' };
    let r;
    if (action.type === 'play') r = g.play(u.id, action.cardIds, { suit: action.suit, cardy: !!action.cardy });
    else if (action.type === 'pass') r = g.pass(u.id);
    else return { error: 'Unknown action.' };
    if (!r.ok) return { error: r.error };
    this._afterMove(room);
    return {};
  }
  _afterMove(room) {
    const g = room.game;
    if (g.over) {
      const w = g.players[g.winner];
      room.wins[w.id] = (room.wins[w.id] || 0) + 1;
      room.lastWinner = w.id;
      this._clearTurn(room);
      this.broadcast(room);
      return;
    }
    this._schedule(room);
    this.broadcast(room);
  }

  // Decide what happens next: auto-skip, bot move, stand-in move, or wait for a human with a timer.
  _schedule(room) {
    const g = room.game;
    this._clearTurn(room);
    if (!g || g.over) return;
    const seat = room.seats.find((s) => s.id === g.current().id);
    const move = (fn, ms) => { room.timers.turn = setTimeout(() => { if (room.game !== g || g.over) return; fn(); }, ms); };
    if (g.needsAutoSkip()) { move(() => { g.autoSkip(); this._afterMove(room); }, this.o.autoSkipMs); return; }
    if (seat.bot) {
      const [a, b] = this.o.botDelayMs;
      move(() => { g.aiMove(); this._afterMove(room); }, a + Math.random() * (b - a));
      return;
    }
    if (!seat.connected) { move(() => { g.aiMove('intermediate'); this._afterMove(room); }, seat.left ? this.o.botDelayMs[0] : this.o.standInDelayMs); return; }
    room.turnEndsAt = Date.now() + room.settings.timer * 1000;
    move(() => { g.pass(seat.id); g._log(`Time ran out for ${seat.name}.`); this._afterMove(room); }, room.settings.timer * 1000);
  }
  _clearStandIn(room, seat) { if (room.game && !room.game.over && room.game.current().id === seat.id) this._schedule(room); }
  _clearTurn(room) { clearTimeout(room.timers.turn); room.turnEndsAt = null; }
  _clearAll(room) { for (const t of Object.values(room.timers)) clearTimeout(t); }

  // ---------- output ----------
  _emitTo(u, ev, data) { if (u.socketId) this.io.to(u.socketId).emit(ev, data); }
  roomView(room, forId) {
    return {
      code: room.code, isPublic: room.isPublic, hostId: room.hostId, you: forId,
      settings: room.settings,
      seats: room.seats.map((s) => ({ id: s.id, name: s.name, bot: s.bot, diff: s.diff, connected: s.connected, left: !!s.left, wins: room.wins[s.id] || 0 })),
      turnEndsAt: room.turnEndsAt || null,
      game: room.game ? room.game.viewFor(forId) : null,
    };
  }
  broadcast(room) {
    for (const u of this.users.values()) {
      if (u.code === room.code && u.socketId) this.io.to(u.socketId).emit('room', this.roomView(room, u.id));
    }
  }
}

module.exports = { Rooms };
