'use strict';
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Rooms } = require('./rooms');

function createServer(opts = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: opts.corsOrigin || '*' } });
  const rooms = new Rooms(io, opts.rooms);

  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.rooms.size }));

  io.on('connection', (socket) => {
    const token = String(socket.handshake.auth?.token || '');
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(token)) { socket.emit('fatal', { message: 'Missing player token.' }); socket.disconnect(true); return; }
    const u = rooms.user(token);
    if (u.socketId && u.socketId !== socket.id) io.sockets.sockets.get(u.socketId)?.disconnect(true); // one tab per player
    u.socketId = socket.id;
    socket.emit('hello', { id: u.id, name: u.name });

    // Reconnect: put the player back in their seat.
    const back = u.code && rooms.rooms.get(u.code);
    if (back) rooms.join(u, back.code); else u.code = null;

    const roomOf = () => (u.code && rooms.rooms.get(u.code)) || null;
    const handle = (ev, fn) => socket.on(ev, (data, ack) => {
      let r;
      try { r = fn(data || {}) || {}; } catch (e) { console.error(ev, e); r = { error: 'Something went wrong on the server.' }; }
      if (typeof ack === 'function') ack(r.error ? { error: r.error } : { ok: true, code: r.code });
    });
    const needRoom = (fn) => (d) => { const room = roomOf(); return room ? fn(room, d) : { error: 'You are not at a table.' }; };

    handle('setName', (d) => {
      const name = String(d.name || '').replace(/[<>]/g, '').trim().slice(0, 16);
      if (!name) return { error: 'Enter a name.' };
      u.name = name;
      const room = roomOf();
      if (room) { const s = room.seats.find((x) => x.id === u.id); if (s && !(room.game && !room.game.over)) s.name = name; rooms.broadcast(room); }
      return {};
    });
    handle('create', (d) => { const room = rooms.create(u, d.settings || {}); rooms.broadcast(room); return { code: room.code }; });
    handle('join', (d) => { const r = rooms.join(u, d.code); return r.error ? r : { code: r.room.code }; });
    handle('quickMatch', () => { const r = rooms.quickMatch(u); if (r.error) return r; rooms.broadcast(r.room); return { code: r.room.code }; });
    handle('leave', () => { rooms.leave(u); socket.emit('room', null); return {}; });
    handle('addBot', needRoom((room, d) => rooms.addBot(u, room, d.diff)));
    handle('removeSeat', needRoom((room, d) => rooms.removeSeat(u, room, d.seatId)));
    handle('settings', needRoom((room, d) => rooms.updateSettings(u, room, d)));
    handle('start', needRoom((room) => rooms.start(room, u)));
    handle('play', needRoom((room, d) => rooms.act(u, room, { type: 'play', cardIds: d.cardIds, suit: d.suit, cardy: d.cardy })));
    handle('pass', needRoom((room) => rooms.act(u, room, { type: 'pass' })));

    socket.on('disconnect', () => {
      if (u.socketId !== socket.id) return;
      u.socketId = null;
      rooms.disconnect(u);
    });
  });

  return { app, server, io, rooms };
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  createServer({ corsOrigin: process.env.CORS_ORIGIN }).server.listen(port, () => console.log(`Karata server on http://localhost:${port}`));
}

module.exports = { createServer };
