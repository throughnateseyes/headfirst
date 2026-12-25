// HEADFIRST — net.js
// Serverless star-topology multiplayer on PeerJS 1.5.4 (global `Peer`, loaded from vendor/ on the first host or join).
// Signalling uses the default public PeerJS cloud broker; game data flows over WebRTC
// data channels. The host is authoritative for the roster and relays all traffic.
//
// Wire packets (JSON):
//   client -> host : {t:'hello', name} | {t:'state', s} | {t:'msg', type, data} | {t:'ping'} | {t:'bye'}
//   host -> client : {t:'welcome', id, players} | {t:'reject', reason} | {t:'players', players}
//                    {t:'state', id, s} | {t:'msg', from, type, data} | {t:'ping'} | {t:'bye', reason}

const PREFIX = 'headfirst-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1
const CODE_LEN = 5;
const MAX_PLAYERS = 4;
const PALETTE = ['#ff5a5f', '#3fa9ff', '#ffd23f', '#7be36a'];
const JOIN_TIMEOUT_MS = 8000;
const HOST_OPEN_TIMEOUT_MS = 10000;
const HOST_ID_RETRIES = 5;
const PING_MS = 5000;
const SILENT_DROP_MS = 15000;
const STATE_BUFFER_LIMIT = 64 * 1024; // bytes queued on a channel before state packets are dropped

function makeCode() {
  let s = '';
  const rnd = (globalThis.crypto && globalThis.crypto.getRandomValues)
    ? globalThis.crypto.getRandomValues(new Uint32Array(CODE_LEN))
    : Array.from({ length: CODE_LEN }, () => Math.floor(Math.random() * 2 ** 32));
  for (let i = 0; i < CODE_LEN; i++) s += CODE_CHARS[rnd[i] % CODE_CHARS.length];
  return s;
}

let peerLoad = null;
/** PeerJS, fetched the first time someone plays together. A failed download can be tried again. */
export function loadPeer() {
  if (typeof globalThis.Peer === 'function') return Promise.resolve(globalThis.Peer);
  return peerLoad ||= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/peerjs-1.5.4.min.js', import.meta.url).href;
    s.onload = () => (typeof globalThis.Peer === 'function' ? ok(globalThis.Peer) : no(new Error('Multiplayer code did not start')));
    s.onerror = () => { s.remove(); no(new Error('Could not load the multiplayer code. Check your connection and try again')); };
    document.head.append(s);
  }).catch((e) => { peerLoad = null; throw e; });
}

function cleanName(name, fallback) {
  const s = String(name ?? '').trim().slice(0, 24);
  return s || fallback;
}

function bufferedOf(conn) {
  const dc = conn && conn.dataChannel;
  return (dc && dc.bufferedAmount) || 0;
}

export class Net {
  constructor() {
    this._listeners = new Map();
    this._reset();
  }

  // ---------------------------------------------------------------- public API

  /** Room code normaliser (exported as a static helper for UIs/invite links). */
  static normalizeCode(code) {
    return String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN);
  }

  /** Invite link for the current room (extra helper). */
  inviteLink(base = (globalThis.location ? globalThis.location.href : '')) {
    if (!this.roomCode) return '';
    try {
      const u = new URL(base);
      u.searchParams.set('room', this.roomCode);
      return u.toString();
    } catch { return `?room=${this.roomCode}`; }
  }

  async host(name) {
    const Peer = await loadPeer();
    this.leave();
    const gen = this._gen;
    const myName = cleanName(name, 'Host');
    let lastErr = null;

    for (let attempt = 0; attempt < HOST_ID_RETRIES; attempt++) {
      if (gen !== this._gen) throw new Error('Cancelled');
      const code = makeCode();
      try {
        const peer = await this._openPeer(Peer, PREFIX + code, gen);
        if (gen !== this._gen) { try { peer.destroy(); } catch {} throw new Error('Cancelled'); }
        this._peer = peer;
        this.id = peer.id;
        this.isHost = true;
        this.roomCode = code;
        this.connected = true;
        this.players = new Map([[this.id, { id: this.id, name: myName, color: PALETTE[0], isHost: true }]]);
        this._wirePeerCommon(peer, gen);
        peer.on('connection', (conn) => { if (gen === this._gen) this._hostAccept(conn, gen); });
        this._startKeepalive(gen);
        this._emitPlayers();
        return code;
      } catch (err) {
        lastErr = err;
        if (err && err.type === 'unavailable-id') continue; // code taken, try another
        throw err;
      }
    }
    throw lastErr || new Error('Could not create room');
  }

  async join(roomCode, name) {
    const Peer = await loadPeer();
    this.leave();
    const gen = this._gen;
    const code = Net.normalizeCode(roomCode);
    if (code.length !== CODE_LEN) throw new Error('Invalid room code');
    const myName = cleanName(name, 'Player');

    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (gen === this._gen) this.leave();
        reject(err);
      };
      const timer = setTimeout(() => fail(new Error('Room not found')), JOIN_TIMEOUT_MS);

      let peer;
      try { peer = new Peer(); } catch (e) { fail(e instanceof Error ? e : new Error(String(e))); return; }
      this._peer = peer;

      peer.on('error', (err) => {
        if (gen !== this._gen) return;
        if (!settled) {
          if (err && err.type === 'peer-unavailable') fail(new Error('Room not found'));
          else fail(err instanceof Error ? err : new Error(String(err)));
        } else {
          this._handlePeerError(err);
        }
      });

      peer.on('open', (myId) => {
        if (gen !== this._gen || settled) return;
        this.id = myId;
        const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
        this._hostConn = conn;
        conn.on('open', () => {
          if (gen !== this._gen) return;
          this._send(conn, { t: 'hello', name: myName });
        });
        conn.on('data', (pkt) => {
          if (gen !== this._gen || !pkt || typeof pkt !== 'object') return;
          this._lastSeen.set(conn, Date.now());
          if (!settled) {
            if (pkt.t === 'welcome') {
              settled = true;
              clearTimeout(timer);
              this.id = pkt.id || myId;
              this.isHost = false;
              this.roomCode = code;
              this.connected = true;
              this._setPlayers(pkt.players);
              this._wirePeerCommon(peer, gen);
              this._startKeepalive(gen);
              resolve(code);
              this._emitPlayers();
            } else if (pkt.t === 'reject') {
              fail(new Error(pkt.reason || 'Rejected'));
            }
            return;
          }
          this._clientData(pkt);
        });
        conn.on('close', () => {
          if (gen !== this._gen) return;
          if (!settled) fail(new Error('Room not found'));
          else this._lost('Host left');
        });
        conn.on('error', (err) => {
          if (gen !== this._gen) return;
          if (!settled) fail(err instanceof Error ? err : new Error(String(err)));
          else this._emit('error', err instanceof Error ? err : new Error(String(err)));
        });
      });
    });
  }

  leave() {
    // Invalidate every pending callback from the previous session first.
    this._gen = (this._gen || 0) + 1;
    if (this._pingTimer) clearInterval(this._pingTimer);
    const peer = this._peer;
    const conns = [...(this._conns ? this._conns.values() : [])];
    if (this._hostConn) conns.push(this._hostConn);
    for (const c of conns) {
      try { if (c.open) c.send({ t: 'bye', reason: this.isHost ? 'Host left' : 'Left' }); } catch {}
      try { c.close(); } catch {}
    }
    if (peer) { try { peer.destroy(); } catch {} }
    const hadPlayers = this.players && this.players.size > 0;
    this._reset();
    if (hadPlayers) this._emit('players', []);
  }

  sendState(state) {
    if (!this.connected || !state) return;
    if (this.isHost) {
      const pkt = { t: 'state', id: this.id, s: state };
      for (const c of this._conns.values()) this._sendLossy(c, pkt);
    } else if (this._hostConn) {
      this._sendLossy(this._hostConn, { t: 'state', s: state });
    }
  }

  broadcast(type, data) {
    if (!this.connected) return;
    if (this.isHost) {
      const pkt = { t: 'msg', from: this.id, type, data };
      for (const c of this._conns.values()) this._send(c, pkt);
    } else if (this._hostConn) {
      this._send(this._hostConn, { t: 'msg', type, data });
    }
  }

  on(event, cb) {
    if (typeof cb !== 'function') return () => {};
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(cb);
    return () => this.off(event, cb);
  }

  off(event, cb) {
    const set = this._listeners.get(event);
    if (!set) return;
    if (cb) set.delete(cb); else set.clear();
  }

  /** Array copy of the roster in join order (extra helper). */
  playerList() { return [...this.players.values()].map((p) => ({ ...p })); }

  // ---------------------------------------------------------------- internals

  _reset() {
    this.id = null;
    this.isHost = false;
    this.roomCode = null;
    this.connected = false;
    this.players = new Map();
    this._peer = null;
    this._hostConn = null;
    this._conns = new Map();        // host: peerId -> DataConnection (welcomed players only)
    this._lastSeen = new Map();     // DataConnection -> ms timestamp
    this._pingTimer = null;
  }

  _emit(event, payload) {
    const set = this._listeners.get(event);
    if (!set) return;
    for (const cb of [...set]) {
      try { cb(payload); } catch (e) { console.error('[net] listener for', event, 'threw', e); }
    }
  }

  _emitPlayers() { this._emit('players', this.playerList()); }

  _setPlayers(list) {
    const m = new Map();
    for (const p of Array.isArray(list) ? list : []) {
      if (p && p.id) m.set(p.id, { id: p.id, name: String(p.name ?? ''), color: p.color, isHost: !!p.isHost });
    }
    this.players = m;
  }

  _send(conn, pkt) {
    try { if (conn && conn.open) conn.send(pkt); } catch (e) { /* channel closing */ }
  }

  _sendLossy(conn, pkt) {
    if (bufferedOf(conn) > STATE_BUFFER_LIMIT) return; // congested: drop this snapshot
    this._send(conn, pkt);
  }

  _openPeer(Peer, id, gen) {
    return new Promise((resolve, reject) => {
      let done = false;
      let peer;
      try { peer = new Peer(id); } catch (e) { reject(e); return; }
      const timer = setTimeout(() => {
        if (done) return; done = true;
        try { peer.destroy(); } catch {}
        reject(new Error('Could not reach the PeerJS broker'));
      }, HOST_OPEN_TIMEOUT_MS);
      peer.on('open', () => {
        if (done) return; done = true; clearTimeout(timer);
        resolve(peer);
      });
      peer.on('error', (err) => {
        if (done) { if (gen === this._gen && this._peer === peer) this._handlePeerError(err); return; }
        done = true; clearTimeout(timer);
        try { peer.destroy(); } catch {}
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  _wirePeerCommon(peer, gen) {
    peer.on('disconnected', () => {
      // Lost the broker (not the peers). Existing data channels keep working; re-register
      // so new players can still find a host and so reconnect is possible.
      if (gen !== this._gen || peer.destroyed) return;
      try { peer.reconnect(); } catch (e) { /* will retry on next disconnect */ }
    });
    peer.on('close', () => {
      if (gen !== this._gen) return;
      this._lost('Connection lost');
    });
  }

  _handlePeerError(err) {
    const e = err instanceof Error ? err : new Error(String(err));
    // peer-unavailable after setup just means a stale connect attempt; network/server errors are
    // non-fatal while the data channels are up (we reconnect to the broker on 'disconnected').
    this._emit('error', e);
    if (!this.isHost && e.type === 'peer-unavailable') this._lost('Host left');
  }

  _lost(reason) {
    if (!this.connected && !this._peer) return;
    this.leave();
    this._emit('closed', { reason });
  }

  _startKeepalive(gen) {
    if (this._pingTimer) clearInterval(this._pingTimer);
    const now = Date.now();
    if (this.isHost) for (const c of this._conns.values()) this._lastSeen.set(c, now);
    else if (this._hostConn) this._lastSeen.set(this._hostConn, now);
    this._pingTimer = setInterval(() => {
      if (gen !== this._gen) return;
      const t = Date.now();
      if (this.isHost) {
        for (const [pid, c] of [...this._conns]) {
          if (t - (this._lastSeen.get(c) || t) > SILENT_DROP_MS) this._hostDrop(pid, c);
          else this._send(c, { t: 'ping' });
        }
      } else if (this._hostConn) {
        if (t - (this._lastSeen.get(this._hostConn) || t) > SILENT_DROP_MS) this._lost('Host timed out');
        else this._send(this._hostConn, { t: 'ping' });
      }
    }, PING_MS);
  }

  // ----- host side

  _hostAccept(conn, gen) {
    let welcomed = false;
    const pid = conn.peer;

    conn.on('data', (pkt) => {
      if (gen !== this._gen || !pkt || typeof pkt !== 'object') return;
      this._lastSeen.set(conn, Date.now());
      if (!welcomed) {
        if (pkt.t !== 'hello') return;
        if (this.players.size >= MAX_PLAYERS || this.players.has(pid)) {
          this._send(conn, { t: 'reject', reason: this.players.has(pid) ? 'Already joined' : 'Room full' });
          setTimeout(() => { try { conn.close(); } catch {} }, 250);
          return;
        }
        welcomed = true;
        const used = new Set([...this.players.values()].map((p) => p.color));
        const color = PALETTE.find((c) => !used.has(c)) || PALETTE[this.players.size % PALETTE.length];
        this.players.set(pid, { id: pid, name: cleanName(pkt.name, 'Player'), color, isHost: false });
        this._conns.set(pid, conn);
        this._send(conn, { t: 'welcome', id: pid, players: this.playerList() });
        this._hostRoster();
        return;
      }
      switch (pkt.t) {
        case 'state': {
          if (!pkt.s || typeof pkt.s !== 'object') return;
          const out = { t: 'state', id: pid, s: pkt.s };
          for (const [oid, c] of this._conns) if (oid !== pid) this._sendLossy(c, out);
          this._emit('state', { ...pkt.s, id: pid });
          break;
        }
        case 'msg': {
          const out = { t: 'msg', from: pid, type: pkt.type, data: pkt.data };
          for (const [oid, c] of this._conns) if (oid !== pid) this._send(c, out);
          this._emit('msg', { from: pid, type: pkt.type, data: pkt.data });
          break;
        }
        case 'bye': this._hostDrop(pid, conn); break;
        default: break; // ping / unknown
      }
    });
    conn.on('close', () => { if (gen === this._gen && welcomed) this._hostDrop(pid, conn); });
    conn.on('error', (err) => {
      if (gen !== this._gen) return;
      console.warn('[net] connection error from', pid, err);
      if (welcomed) this._hostDrop(pid, conn);
    });
  }

  _hostDrop(pid, conn) {
    if (this._conns.get(pid) !== conn) return; // already removed / replaced
    this._conns.delete(pid);
    this._lastSeen.delete(conn);
    try { conn.close(); } catch {}
    if (this.players.delete(pid)) this._hostRoster();
  }

  _hostRoster() {
    const pkt = { t: 'players', players: this.playerList() };
    for (const c of this._conns.values()) this._send(c, pkt);
    this._emitPlayers();
  }

  // ----- client side

  _clientData(pkt) {
    switch (pkt.t) {
      case 'players': this._setPlayers(pkt.players); this._emitPlayers(); break;
      case 'state':
        if (pkt.id && pkt.id !== this.id && pkt.s) this._emit('state', { ...pkt.s, id: pkt.id });
        break;
      case 'msg':
        if (pkt.from !== this.id) this._emit('msg', { from: pkt.from, type: pkt.type, data: pkt.data });
        break;
      case 'bye': this._lost(pkt.reason || 'Host left'); break;
      default: break; // ping
    }
  }
}

export default Net;
