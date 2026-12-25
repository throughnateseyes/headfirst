// HEADFIRST touch controls (docs/DEPTH.md sections 23 and 40). Pointer Events with capture per finger, so steering and one
// held button work at once.
//   on the deck : a tap hops into the hole. Left half: floating stick to walk. Right half: drag to look
//   falling     : one thumb, anywhere on the screen, steers; the base follows a thumb that slides on. The view is not
//                 yours to turn: a slip of the thumb used to spin it away from the shaft
//   splat       : a tap skips to the next try
//   on the floor: left half walks, right half looks
//   right edge  : Brake (Space; Jump on the deck and the floor) and Dive (Shift), held buttons; above them, while a friend's
//                trail can be chosen, a tap button that steps through the trails (game event 'trailStep', DEPTH.md 39)
// Output goes to game.touchIn = { f, s, mag, brake, dive }, read by the same code paths as the keyboard.
// Styles: src/touch.css.

const TAP_MS = 280, TAP_PX = 12;   // a tap: short and still
const STICK_R = 56;        // px, knob travel
const DEAD = 0.08;         // stick dead zone (fraction of travel)

export class TouchControls {
  constructor(game) {
    this.game = game;
    const root = this.root = document.createElement('div');
    root.className = 'tc';
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML =
      '<div class="tc-probe"></div><div class="tc-ghost"><i></i></div><div class="tc-stick"><div class="tc-knob"></div></div>' +
      '<div class="tc-btns"><div class="tc-btn tc-trail hidden" data-k="trail"><span>follow</span><b></b></div><div class="tc-btn tc-brake" data-k="brake">brake</div><div class="tc-btn tc-dive" data-k="dive">dive</div></div>';
    (game.container || document.body).appendChild(root);
    this.stickEl = root.querySelector('.tc-stick');
    this.knobEl = root.querySelector('.tc-knob');
    this.btn = { brake: root.querySelector('.tc-brake'), dive: root.querySelector('.tc-dive') };
    this.trailBtn = root.querySelector('.tc-trail'); this._trail = null;
    this.stick = null;      // { id, x0, y0 }
    this.look = null;       // { id, x, y }
    this.held = { brake: null, dive: null };   // pointerId holding each button
    this.visible = false;
    this.ghostEl = root.querySelector('.tc-ghost');   // shows the steering thumb until you have steered once
    this._steer = 0; this._mode = ''; this._falls = 0; this._tapAt = null;
    try { this._known = localStorage.getItem('headfirst.steered') === '1'; } catch { this._known = false; }
    this._label = 'brake';
    game.touchIn = { f: 0, s: 0, mag: 0, brake: false, dive: false };

    const opt = { passive: false };
    root.addEventListener('pointerdown', (e) => this._down(e), opt);
    root.addEventListener('pointermove', (e) => this._move(e), opt);
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(t, (e) => this._up(e), opt);
    // no context menu, selection callout or double-tap zoom from long presses on the overlay
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    root.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, opt);
    window.addEventListener('blur', () => this.reset());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.reset(); });
  }

  _down(e) {
    if (!this.visible) return;
    e.preventDefault();
    const b = e.target.closest && e.target.closest('.tc-btn');
    if (b) {
      // a finger that starts on a button only ever presses that button
      const k = b.dataset.k;
      if (k === 'trail') { this.game.emit('trailStep'); b.classList.add('on'); setTimeout(() => b.classList.remove('on'), 140); return; }   // a tap, not held
      if (this.held[k] != null) return;
      this.held[k] = e.pointerId;
      this._cap(b, e.pointerId);
      this._sync();
      return;
    }
    const w = window.innerWidth, falling = this.game.mode === 'playing';
    this._tapAt = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
    if (falling || e.clientX < w / 2) {
      if (this.stick) return;
      this._grab(e.pointerId, e.clientX, e.clientY, falling ? { x: e.clientX, y: e.clientY } : this._clampBase(e.clientX, e.clientY));
      this._cap(this.root, e.pointerId);
    } else {
      if (this.look) return;
      this.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this._cap(this.root, e.pointerId);
    }
  }
  _grab(id, x, y, base) {
    this.stick = { id, x0: base.x, y0: base.y, x, y };
    this.stickEl.classList.add('on');
    this._base();
    this._stickTo(x, y);
  }
  _base() { this.stickEl.style.transform = `translate(${this.stick.x0 - STICK_R}px, ${this.stick.y0 - STICK_R}px)`; }
  _move(e) {
    if (this.stick && e.pointerId === this.stick.id) { e.preventDefault(); this._stickTo(e.clientX, e.clientY); }
    else if (this.look && e.pointerId === this.look.id) {
      e.preventDefault();
      if (this.game.mode === 'playing') return;
      const dx = e.clientX - this.look.x, dy = e.clientY - this.look.y;
      this.look.x = e.clientX; this.look.y = e.clientY;
      const k = this.game.touchLookSens * (Math.PI / 2) / Math.max(200, window.innerWidth / 3);   // rad per px
      if (!this.game.paused) this.game._mouse(dx * k, dy * k);
    }
  }
  _up(e) {
    const tap = this._tapAt;
    if (tap && tap.id === e.pointerId) {
      this._tapAt = null;
      if (e.type === 'pointerup' && performance.now() - tap.t < TAP_MS && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < TAP_PX) this._tap();
    }
    if (this.stick && e.pointerId === this.stick.id) { this.stick = null; this.stickEl.classList.remove('on'); this._setStick(0, 0); }
    if (this.look && e.pointerId === this.look.id) this.look = null;
    for (const k of ['brake', 'dive']) if (this.held[k] === e.pointerId) { this.held[k] = null; this._sync(); }
  }
  _tap() {
    const g = this.game;
    if (g._deathCam) g.skipDeath();
    else if (g.mode === 'deck') g.hopIn();
  }
  _cap(el, id) { try { el.setPointerCapture(id); } catch { /* synthetic or already gone */ } }

  // keep the floating base inside the safe area, out of the top-left time block and off the screen's middle line
  _clampBase(x, y) {
    const W = window.innerWidth, H = window.innerHeight, m = 12;
    const cs = getComputedStyle(this.root.firstChild);   // .tc-probe: padding = safe-area insets
    const sl = parseFloat(cs.paddingLeft) || 0, sb = parseFloat(cs.paddingBottom) || 0;
    let top = 0;
    const hud = document.querySelector('.hud-tl');
    if (hud) { const r = hud.getBoundingClientRect(); if (r.height && r.left < W / 2) top = r.bottom; }
    const minY = Math.min(H - sb - STICK_R - m, Math.max(top + STICK_R + m, STICK_R + m));
    return {
      x: Math.max(sl + STICK_R + m, Math.min(W / 2 - STICK_R - m, x)),
      y: Math.max(minY, Math.min(H - sb - STICK_R - m, y)),
    };
  }
  _stickTo(x, y) {
    const S = this.stick;
    S.x = x; S.y = y;
    let dx = (x - S.x0) / STICK_R, dy = (y - S.y0) / STICK_R;
    const m = Math.hypot(dx, dy);
    if (m > 1) {
      dx /= m; dy /= m;
      // falling, the base trails the thumb, so turning back answers at once
      if (this.game.mode === 'playing') { S.x0 = x - dx * STICK_R; S.y0 = y - dy * STICK_R; this._base(); }
    }
    this.knobEl.style.transform = `translate(${dx * STICK_R}px, ${dy * STICK_R}px)`;
    // dead zone, then linear: a small push is a small correction
    const mm = Math.min(1, m);
    const k = mm <= DEAD ? 0 : (mm - DEAD) / (1 - DEAD) / (mm || 1);
    this._setStick(dx * k, dy * k);
  }
  _setStick(sx, sy) {
    const T = this.game.touchIn;
    T.s = sx; T.f = -sy; T.mag = Math.min(1, Math.hypot(sx, sy));
    if (!this.stick) this.knobEl.style.transform = '';
  }
  _sync() {
    const T = this.game.touchIn;
    T.brake = this.held.brake != null; T.dive = this.held.dive != null;
    this.btn.brake.classList.toggle('on', T.brake);
    this.btn.dive.classList.toggle('on', T.dive);
  }
  /** Drop every finger (overlay hidden, window blurred, pause). */
  reset() {
    this.stick = null; this.look = null; this.held.brake = this.held.dive = null;
    this.stickEl.classList.remove('on');
    this._setStick(0, 0);
    this._sync();
  }
  /** The trail button (DEPTH.md 39): { verb: 'follow' | 'trail', name: 'sam' | 'off', color } or null to hide it. */
  setTrail(t) {
    const key = t ? `${t.verb}|${t.name}|${t.color || ''}` : '';
    if (key === this._trail) return;
    this._trail = key;
    this.trailBtn.classList.toggle('hidden', !t);
    if (!t) return;
    this.trailBtn.firstChild.textContent = t.verb; this.trailBtn.lastChild.textContent = t.name;
    this.trailBtn.style.setProperty('--tc-col', t.color || '');
  }
  /** Called every frame by the game. */
  update(show, mode) {
    if (show !== this.visible) {
      this.visible = show;
      this.root.classList.toggle('show', show);
      if (!show) this.reset();
    }
    if (!show) return;
    const g = this.game;
    if (mode !== this._mode || g.falls !== this._falls) {
      this._mode = mode; this._falls = g.falls;
      if (mode === 'playing') {
        // a thumb already down keeps steering, from where it rests now: a walk forward or the last try never carries over
        const F = this.stick || this.look;
        this.look = null;
        if (F) { const { id, x, y } = F; this._grab(id, x, y, { x, y }); }
      }
    }
    if (!this._known && mode === 'playing') {
      if (this.game.touchIn.mag > 0.2) this._steer++;
      if (this._steer > 40) { this._known = true; try { localStorage.setItem('headfirst.steered', '1'); } catch { /* */ } }
    }
    const ghost = !this._known && mode === 'playing' && !this.stick && !g._deathCam;
    if (ghost !== this._ghost) { this._ghost = ghost; this.ghostEl.classList.toggle('on', ghost); }
    const label = mode === 'playing' ? 'brake' : 'jump';
    if (label !== this._label) { this._label = label; this.btn.brake.textContent = label; }
    this.btn.dive.classList.toggle('off', mode !== 'playing');
  }
}
