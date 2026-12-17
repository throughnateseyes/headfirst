// DROPGEN touch controls (docs/DEPTH.md section 23). Pointer Events with capture per finger, so the stick, the look
// drag and one held button all work at once.
//   left half  : floating analogue stick, shown only while a thumb is down (replaces WASD)
//   right half : drag to look (a third of the screen width turns ~90 degrees)
//   right edge : Brake (Space; Jump on the deck and the floor) and Dive (Shift), held buttons; above them, while a friend's
//                trail can be chosen, a tap button that steps through the trails (game event 'trailStep', DEPTH.md 39)
// Output goes to game.touchIn = { f, s, mag, brake, dive }, read by the same code paths as the keyboard.
// Styles: src/touch.css.

const STICK_R = 56;        // px, knob travel
const DEAD = 0.08;         // stick dead zone (fraction of travel)

export class TouchControls {
  constructor(game) {
    this.game = game;
    const root = this.root = document.createElement('div');
    root.className = 'tc';
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML =
      '<div class="tc-probe"></div><div class="tc-stick"><div class="tc-knob"></div></div>' +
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
    const w = window.innerWidth;
    if (e.clientX < w / 2) {
      if (this.stick) return;
      const c = this._clampBase(e.clientX, e.clientY);
      this.stick = { id: e.pointerId, x0: c.x, y0: c.y };
      this.stickEl.style.transform = `translate(${c.x - STICK_R}px, ${c.y - STICK_R}px)`;
      this.stickEl.classList.add('on');
      this._cap(this.root, e.pointerId);
      this._stickTo(e.clientX, e.clientY);
    } else {
      if (this.look) return;
      this.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this._cap(this.root, e.pointerId);
    }
  }
  _move(e) {
    if (this.stick && e.pointerId === this.stick.id) { e.preventDefault(); this._stickTo(e.clientX, e.clientY); }
    else if (this.look && e.pointerId === this.look.id) {
      e.preventDefault();
      const dx = e.clientX - this.look.x, dy = e.clientY - this.look.y;
      this.look.x = e.clientX; this.look.y = e.clientY;
      const k = this.game.touchLookSens * (Math.PI / 2) / Math.max(200, window.innerWidth / 3);   // rad per px
      if (!this.game.paused) this.game._mouse(dx * k, dy * k);
    }
  }
  _up(e) {
    if (this.stick && e.pointerId === this.stick.id) { this.stick = null; this.stickEl.classList.remove('on'); this._setStick(0, 0); }
    if (this.look && e.pointerId === this.look.id) this.look = null;
    for (const k of ['brake', 'dive']) if (this.held[k] === e.pointerId) { this.held[k] = null; this._sync(); }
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
    let dx = (x - this.stick.x0) / STICK_R, dy = (y - this.stick.y0) / STICK_R;
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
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
    const label = mode === 'playing' ? 'brake' : 'jump';
    if (label !== this._label) { this._label = label; this.btn.brake.textContent = label; }
    this.btn.dive.classList.toggle('off', mode !== 'playing');
  }
}
