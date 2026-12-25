// HEADFIRST DOM overlay: title, loading, HUD, results, intermission, pause, prompt, toasts.
// Visual and copy rules: docs/BRAND.md. One face, lowercase, words straight on the game: no panels, no boxes.
// The big words (the name, 3 2 1, splat, landed) are blocks in the 3D view: src/brand3d.js, called through onCall.
import { icon } from './icons.js';
import { MAX_TIER } from './levelgen.js';
import { MEDALS } from './medals.js';

export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function fmtTime(ms) {
  if (ms == null || !Number.isFinite(ms)) return '-:--.--';
  ms = Math.max(0, ms);
  const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60, c = Math.floor(ms / 10) % 100;
  return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

// Voice guard: callers may pass shouty or emoji copy; render it in the house voice (lowercase).
const calm = (s) => {
  s = String(s == null ? '' : s).replace(/\p{Extended_Pictographic}️?/gu, '').replace(/\s{2,}/g, ' ').trim();
  return s.replace(/!+/g, '').toLowerCase();
};

const CONTROLS = [
  ['w a s d', 'walk, and steer as you fall'],
  ['mouse', 'look'],
  ['space', 'jump. hold it falling to brake'],
  ['shift', 'hold it falling to dive'],
  ['r', 'back to the top'],
  ['enter', 'next stage, once you land'],
  ['m', 'sound off and on'],
  ['esc', 'pause'],
];
// Touch mode (docs/DEPTH.md sections 23 and 26): the on-screen controls the engine draws.
const TOUCH_CONTROLS = [
  ['tap', 'jump into the hole'],
  ['drag', 'steer as you fall, anywhere on the screen'],
  ['brake', 'hold it to slow down'],
  ['dive', 'hold it to speed up'],
  ['on foot', 'left thumb walks, right thumb looks'],
];
// Both lists are rendered; body.touch decides which one shows, so a switch needs no re-render.
const keysList = () => [[CONTROLS, 'k-keys'], [TOUCH_CONTROLS, 'k-touch']]
  .map(([list, cls]) => `<dl class="keys ${cls}">${list.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`).join('');

// Shown once, the first time the player falls (main.js decides when, and which).
export const FALL_HINT = 'hold space to brake, shift to dive';
export const FALL_HINT_TOUCH = 'drag anywhere to steer';

// A medal (src/medals.js): one block in its metal, with the word when there is room for it.
export const medal = (m, word = false) => (MEDALS.includes(m) ? `<span class="medal ${m}"><i class="sq" role="img" aria-label="${m}"></i>${word ? m : ''}</span>` : '');

// Difficulty out of MAX_TIER (docs/DEPTH.md sections 16 and 33): one block per tier, lit up to this stage's.
export const DIFF_MAX = Math.max(1, Math.round(+MAX_TIER) || 8);
export const diffMeter = (d, max = DIFF_MAX) => {
  d = Math.max(1, Math.min(max, Math.round(+d) || 1));
  let sq = '';
  for (let k = 1; k <= max; k++) sq += `<i class="${k <= d ? 'on' : ''}"></i>`;
  return `<span class="diff" role="img" aria-label="Difficulty ${d} of ${max}">${sq}</span>`;
};
// The volume (docs/BRAND.md): ten blocks like steps, lit up to where it stands, the last one in the highlight. The range
// input underneath is the real control for keys and screen readers; fingers and the mouse work on the blocks.
export const VOL_MAX = 10;
const volRow = (label = true) => `<div class="vol">${label ? '<span class="vol-l" aria-hidden="true">sound</span>' : ''}<div class="vol-b"><input type="range" min="0" max="${VOL_MAX}" step="1" aria-label="sound">${'<i></i>'.repeat(VOL_MAX)}</div><span class="vol-n" aria-hidden="true"></span></div>`;
const two = (n) => String(n).padStart(2, '0');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// A stage briefing (progression.js briefOf): a picture and a few words per thing to know.
const briefList = (steps) => `<ol class="brief">${steps.map((s) => `<li>${icon(s.id, esc(s.chip))}<span>${esc(s.tip)}</span>${s.isNew ? '<em>new</em>' : ''}</li>`).join('')}</ol>`;

export class UI {
  constructor(root) {
    this.root = root;
    root.innerHTML = '';
    this.screens = {};
    for (const name of ['title', 'hud', 'results', 'inter']) {
      const el = h(`<div class="screen screen-${name} hidden"></div>`);
      root.appendChild(el); this.screens[name] = el;
    }
    this.pauseEl = h('<div class="pause hidden"></div>'); root.appendChild(this.pauseEl);
    this.loadingEl = h(`
      <div class="loading hidden" role="status" aria-live="polite">
        <div class="ld-art"></div>
        <div class="ld-main">
          <div class="ld-title loading-text"></div>
          <div class="ld-status"></div>
          <div class="ld-rule" aria-hidden="true">${'<i></i>'.repeat(10)}</div>
        </div>
        <div class="ld-credit"></div>
      </div>`);
    root.appendChild(this.loadingEl);
    this.bigEl = h('<div class="bigtext" aria-hidden="true"></div>'); root.appendChild(this.bigEl);
    this.flashEl = h('<div class="flash"></div>'); root.appendChild(this.flashEl);
    this.promptEl = h('<div class="prompt" aria-live="polite"></div>'); root.appendChild(this.promptEl);
    this.toastEl = h('<div class="toasts" aria-live="polite"></div>'); root.appendChild(this.toastEl);
    this.onCall = null;         // (word, kind, hold) => true when the 3D lettering took it
    this.touch = false; this.sheet = ''; this._title = null;
    this._prompt = null; this._hint = '';
    this._ldTimer = 0;
    this.vol = VOL_MAX; this.onVol = null;   // the volume, 0..VOL_MAX; onVol(v) when the player moves it
    this._buildHud();
    this.current = null;
    // skins (docs/DEPTH.md section 17): filled in by setSkinKit once src/characters.js loads
    this.skinKit = null; this.skin = ''; this.onSkin = null;
    // The title: space or enter drops, left and right change the stage, esc closes a sheet.
    window.addEventListener('keydown', (e) => {
      if (this.current !== 'title' || e.repeat || !this.loadingEl.classList.contains('hidden')) return;
      if (e.key === 'Escape' && this.sheet) { this.openSheet(''); return; }
      const a = document.activeElement;
      if (this.sheet || (a && /^(BUTTON|INPUT|A)$/.test(a.tagName) && a !== document.body)) return;
      if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); this._go(); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); this.stepStage(e.key === 'ArrowLeft' ? -1 : 1); }
    });
    // Enter takes the primary action of results and the intermission (Space is jump on the floor,
    // R is already retry). A focused button handles its own Enter, so only act when focus is elsewhere.
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.repeat || this.pauseVisible) return;
      if (this.current !== 'results' && this.current !== 'inter') return;
      const a = document.activeElement;
      if (a && /^(BUTTON|INPUT|TEXTAREA|SELECT|A)$/.test(a.tagName)) return;
      const p = this.screens[this.current].querySelector('[data-primary]');
      if (p) { e.preventDefault(); p.click(); }
    });
  }

  // ------------------------------------------------------------ skins
  // kit: { skins: [{id, name}], draw: drawSkin2D } or null (module missing: pickers stay hidden)
  setSkinKit(kit, selected, onSkin) {
    this.skinKit = kit && Array.isArray(kit.skins) && kit.skins.length && typeof kit.draw === 'function' ? kit : null;
    if (selected) this.skin = selected;
    if (onSkin) this.onSkin = onSkin;
  }
  _skinName(id) { const s = this.skinKit && this.skinKit.skins.find((k) => k.id === id); return s ? s.name || s.id : ''; }
  _skinPicker() {
    if (!this.skinKit) return '';
    return `
      <p class="lbl">diver <span class="skin-name"></span></p>
      <div class="skin-row" role="group" aria-label="diver">
        ${this.skinKit.skins.map((s) => `<button type="button" class="skin-btn" data-skin="${esc(s.id)}" aria-label="${esc(s.name || s.id)}"><canvas class="skin-cv" data-skin="${esc(s.id)}" width="48" height="72"></canvas></button>`).join('')}
      </div>`;
  }
  // Draw every skin canvas under root and wire the picker buttons.
  _hydrateSkins(root) {
    const kit = this.skinKit;
    if (!kit) return;
    root.querySelectorAll('canvas[data-skin]').forEach((cv) => {
      try { cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); kit.draw(cv, cv.dataset.skin); } catch (e) { console.warn('[headfirst] drawSkin2D failed', e); }
    });
    const mark = () => {
      for (const o of root.querySelectorAll('.skin-btn')) { const on = o.dataset.skin === this.skin; o.classList.toggle('sel', on); o.setAttribute('aria-pressed', String(on)); }
      const n = root.querySelector('.skin-name'); if (n) n.textContent = this._skinName(this.skin);
    };
    mark();
    root.querySelectorAll('.skin-btn').forEach((b) => {
      b.onclick = () => {
        this.skin = b.dataset.skin;
        mark();
        if (this.onSkin) this.onSkin(this.skin);
      };
    });
  }
  _skinChip(skinId) {
    return this.skinKit && skinId ? `<canvas class="skin-chip" data-skin="${esc(skinId)}" width="48" height="72" aria-hidden="true"></canvas>` : '';
  }

  // ------------------------------------------------------------ volume
  setVol(v) {
    this.vol = Math.max(0, Math.min(VOL_MAX, Math.round(+v) || 0));
    for (const el of this.root.querySelectorAll('.vol')) this._paintVol(el);
    if (this.current === 'title') this.renderTitle();
  }
  _paintVol(el) {
    const v = this.vol, inp = el.querySelector('input');
    if (+inp.value !== v) inp.value = v;
    inp.setAttribute('aria-valuetext', v ? `${v} of ${VOL_MAX}` : 'off');
    el.querySelectorAll('i').forEach((b, k) => { b.className = k < v - 1 ? 'on' : k === v - 1 ? 'on at' : ''; });
    el.querySelector('.vol-n').textContent = v || 'off';
  }
  _hydrateVol(root) {
    const el = root.querySelector('.vol');
    if (!el) return;
    const bar = el.querySelector('.vol-b'), inp = el.querySelector('input'), blocks = bar.querySelectorAll('i');
    const take = (v) => { if (v !== this.vol) { this.setVol(v); if (this.onVol) this.onVol(this.vol); } };
    // the block under the finger is the last one lit; left of the first one is off
    const at = (e) => { let v = 0; blocks.forEach((b, k) => { if (e.clientX >= b.getBoundingClientRect().left) v = k + 1; }); take(v); };
    this._paintVol(el);
    inp.addEventListener('input', () => take(+inp.value));
    bar.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      try { bar.setPointerCapture(e.pointerId); } catch { /* */ }
      if (e.pointerType === 'mouse') inp.focus({ preventScroll: true });
      at(e);
    });
    bar.addEventListener('mousedown', (e) => e.preventDefault());   // keeps the focus on the input
    bar.addEventListener('pointermove', (e) => { if (bar.hasPointerCapture(e.pointerId)) at(e); });
  }

  show(name) {
    this.current = name;
    for (const [k, el] of Object.entries(this.screens)) el.classList.toggle('hidden', k !== name);
    // Results and the intermission sit over the live HUD and view.
    const docked = name === 'results' || name === 'inter';
    if (docked) this.screens.hud.classList.remove('hidden');
    this.screens.hud.classList.toggle('docked', docked);
    this.screens.hud.classList.toggle('inter', name === 'inter');
    document.body.classList.toggle('in-title', name === 'title');
    document.body.classList.toggle('in-game', name === 'hud');
    document.body.classList.toggle('in-results', docked);
    document.body.classList.toggle('in-inter', name === 'inter');
    if (name !== 'hud' && !docked) this._prompt = null;
    this._renderPrompt();
  }

  // The stage lends its colours to the text: outline and highlight (src/brand.js).
  setColors({ dark, hi, top }) {
    const st = document.documentElement.style;
    st.setProperty('--dark', dark); st.setProperty('--hi', hi); st.setProperty('--top', top);
  }

  // loading(on, text, {art, seed, credit, title, progress})
  // text: status line. title (optional): large line; when absent the text is the large line.
  loading(on, text = 'loading', opts = {}) {
    const el = this.loadingEl;
    clearTimeout(this._ldTimer);
    if (!on) {
      if (el.classList.contains('hidden')) return;
      el.classList.add('done');
      this._ldTimer = setTimeout(() => { el.classList.add('hidden'); el.classList.remove('done', 'on'); }, 220);
      return;
    }
    opts = opts || {};
    const wasHidden = el.classList.contains('hidden');
    el.classList.remove('hidden', 'done');
    const title = opts.title || text;
    const status = opts.title ? text : '';
    el.querySelector('.ld-title').textContent = calm(title).replace(/(…|\.\.\.)$/, '');
    el.querySelector('.ld-status').textContent = calm(status);
    const art = el.querySelector('.ld-art');
    const url = opts.art || '';
    if (art.dataset.url !== url) {
      art.dataset.url = url;
      art.innerHTML = url ? `<img src="${esc(url)}" alt="" onerror="this.remove()">` : '';
    }
    const credit = opts.credit != null ? opts.credit : (url ? 'art and music made with runway' : '');
    el.querySelector('.ld-credit').textContent = calm(credit);
    const rule = el.querySelectorAll('.ld-rule i'), known = typeof opts.progress === 'number';
    el.classList.toggle('determinate', known);
    if (known) rule.forEach((b, i) => b.classList.toggle('on', (i + 0.5) / rule.length < opts.progress));
    else if (wasHidden) { el.classList.remove('on'); void el.offsetWidth; }
    el.classList.add('on');
  }

  toast(text, kind = '') {
    const el = h(`<div class="toast ${esc(kind)}">${esc(calm(text))}</div>`);
    this.toastEl.appendChild(el);
    while (this.toastEl.children.length > 4) this.toastEl.firstElementChild.remove();
    setTimeout(() => el.classList.add('out'), 3200);
    setTimeout(() => el.remove(), 3700);
  }

  flash(kind = 'death') {
    const el = this.flashEl;
    el.className = 'flash';
    void el.offsetWidth;
    el.className = `flash on ${kind}`;
  }

  // One word over the view. sub (optional): one plain line under it, e.g. the cause of a death; it holds the word longer.
  // The word is blocks in the 3D view when the lettering is there; the flat version is the fallback.
  bigText(text, kind = '', sub = '') {
    const el = this.bigEl;
    el.className = 'bigtext';
    sub = calm(sub);
    const word = calm(text), hold = sub ? 1500 : kind === 'finish' ? 1600 : 900;
    const solid = !!(this.onCall && this.onCall(word, kind, hold));
    el.innerHTML = (solid ? '' : `<span class="bt-main">${esc(word)}</span>`) + (sub ? `<span class="bt-sub">${esc(sub)}</span>` : '');
    void el.offsetWidth;
    el.style.setProperty('--hold', `${hold}ms`);
    el.className = `bigtext pop ${kind}`;
  }

  // One quiet line of contextual help at bottom centre. null hides it.
  prompt(text) {
    this._prompt = text == null || text === '' ? null : calm(text);
    this._renderPrompt();
  }
  _renderPrompt() {
    const showHint = this.current === 'hud' || this.current === 'results';
    const t = this._prompt != null ? this._prompt : (showHint ? this._hint : '');
    const el = this.promptEl;
    if (t) { if (el.textContent !== t) el.textContent = t; el.classList.add('on'); }
    else el.classList.remove('on');
  }

  // ------------------------------------------------------------ title
  // The stage itself with the name hanging in it (src/brand3d.js). Under the name: which stage, then the two things to do,
  // play and invite. Along the bottom every stage is a window into its shaft. Your diver, sound and help are top right.
  // m: { name, canPick, canStart, opening, selected, N, stages: [{ id, n, tag, note, until, name, difficulty, bestMs, medal }],
  //      invite (code from the link) | '', room: null | { code, players: [{ name, color, skin, isSelf, isHost }], isHost, hostName },
  //      on: { drop, pick, name, invite, join(code), alone, leave } }
  renderTitle(m) {
    if (m) this._title = m; else m = this._title;
    if (!m) return;
    const el = this.screens.title, R = m.room, arriving = !!(m.invite && !R);
    const st = m.stages[Math.max(0, m.stages.findIndex((s) => s.id === m.selected))];
    if (!el.querySelector('.title')) {
      el.innerHTML = `
        <h1 class="sr">headfirst</h1>
        <div class="title">
          <div class="t-note"></div>
          <nav class="t-tools" aria-label="you"></nav>
          <div class="t-mid"><div class="t-stage"></div><div class="t-acts"></div><p class="err" role="alert"></p><div class="t-under"></div></div>
          <div class="t-strip" role="group" aria-label="stages"></div>
        </div>
        <div class="sheet hidden"></div>`;
      // anywhere that is not a control: the drop. Beside a window or a button is a near miss, not a yes.
      el.querySelector('.title').addEventListener('click', (e) => { if (!e.target.closest('button, a, input, .t-strip, .t-acts, .t-under, .t-note, .t-tools')) this._go(); });
      el.querySelector('.sheet').addEventListener('click', (e) => { if (!e.target.closest('.sheet-in')) this.openSheet(''); });
      el.querySelector('.t-strip').addEventListener('keydown', (e) => {
        const w = e.target.closest('.win'); if (!w) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); this.stepStage(e.key === 'ArrowLeft' ? -1 : 1); const n = el.querySelector('.win.sel'); if (n) n.focus({ preventScroll: true }); }
        else if ((e.key === 'Enter' || e.code === 'Space') && w.classList.contains('sel')) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) this._go(); }
      });
    }
    const put = (q, html) => { const n = el.querySelector(q); if (n.dataset.html !== html) { n.dataset.html = html; n.innerHTML = html; return n; } return null; };
    const press = (n, q, f) => { const b = n && n.querySelector(q); if (b) b.onclick = (e) => { e.stopPropagation(); f(e); }; };

    // top left: the room you are in, or what is special about this stage
    let n = put('.t-note', R ? `
      <p class="t-room">room ${esc(R.code.toLowerCase())}</p>
      <ul>${R.players.map((p) => `<li><i class="sq" style="background:${esc(p.color)}"></i><span>${esc(p.name)}</span></li>`).join('')}</ul>
      <button type="button" class="btn leave">leave</button>`
      : st && st.note ? `<p class="t-room">${esc(calm(st.note))}</p>${st.until ? `<p>${esc(calm(st.until))}</p>` : ''}` : '');
    press(n, '.leave', () => m.on.leave());

    n = put('.t-tools', `
      <button type="button" class="nav-b" data-sheet="diver" aria-label="diver: ${esc(m.name)}">${this._skinChip(this.skin)}<span class="t-me">${esc(m.name)}</span></button>
      <button type="button" class="nav-b" data-sheet="sound" aria-label="sound"><span class="mini-vol" aria-hidden="true">${[1, 2, 3, 4, 5].map((k) => `<i class="${this.vol >= k * 2 - 1 ? 'on' : ''}"></i>`).join('')}</span></button>
      <button type="button" class="nav-b" data-sheet="help">help</button>`);
    if (n) { n.querySelectorAll('[data-sheet]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); this.openSheet(b.dataset.sheet); }; }); this._hydrateSkins(n); }

    put('.t-stage', st ? `<p class="t-name">${st.tag ? '' : `<span class="hi">${two(st.n)}</span> `}${esc(calm(st.name))}</p>
      <p class="t-row">${diffMeter(st.difficulty)}${st.bestMs != null ? `<span class="t-best">${medal(st.medal)}${fmtTime(st.bestMs)}</span>` : ''}</p>` : '');

    // the two things to do. Four places in the invite button: yours, and the ones your friends will stand in.
    const all = R ? R.players : [{ skin: this.skin, color: 'var(--hi)' }], send = this.touch && !!navigator.share;
    const places = `<span class="places" aria-hidden="true">${[0, 1, 2, 3].map((k) => (all[k] ? `<span class="place on" style="--c:${esc(all[k].color)}">${this._skinChip(all[k].skin || this.skin)}</span>` : '<span class="place">+</span>')).join('')}</span>`;
    const go = (label) => `<button type="button" class="btn block start"${m.canStart || arriving ? '' : ' disabled'}>${label} <kbd>space</kbd></button>`;
    n = put('.t-acts', arriving ? `${go('join your friends')}<button type="button" class="btn block second alone">play alone</button>`
      : `${R && !R.isHost ? `<p class="waiting">waiting for ${esc(R.hostName || 'the host')} to start</p>` : go(R && all.length > 1 ? 'start together' : 'play')}
        <button type="button" class="btn block second invite"${m.opening ? ' disabled' : ''}><span>${m.opening ? 'opening a room' : !R ? 'invite friends' : send ? 'send the link' : 'copy the link'}</span>${places}</button>`);
    press(n, '.start', () => this._go()); press(n, '.invite', () => m.on.invite()); press(n, '.alone', () => m.on.alone());
    if (n) this._hydrateSkins(n);
    n = put('.t-under', R || arriving ? '' : '<button type="button" class="btn quiet code">have a code? join a room</button>');
    press(n, '.code', () => this.openSheet('join'));

    // the windows: their pictures stay, only the marks move, so the row keeps its place
    n = put('.t-strip', m.stages.map((s) => `
      <button type="button" class="win${s.tag ? ' tagged' : ''}" data-id="${esc(s.id)}" title="${esc(calm(s.name))}" aria-label="${s.tag ? esc(s.tag) : two(s.n)} ${esc(calm(s.name))}${s.medal ? `, ${esc(s.medal)}` : ''}">
        ${s.tag ? `<span class="bulbs" aria-hidden="true">${'<i></i>'.repeat(7)}</span>` : ''}<span class="pane"><img src="assets/stages/${esc(s.id)}.jpg" alt="" decoding="async" fetchpriority="low" draggable="false" onerror="this.remove()">${s.medal ? `<i class="metal ${esc(s.medal)}"></i>` : ''}</span><span class="win-n">${s.tag ? esc(s.tag) : two(s.n)}</span>
      </button>`).join(''));
    if (n) n.querySelectorAll('.win').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); if (e.detail) b.blur(); if (this._title.canPick && b.dataset.id !== this._title.selected) this._title.on.pick(b.dataset.id); }; });
    const strip = el.querySelector('.t-strip');
    for (const b of strip.children) {
      const on = b.dataset.id === m.selected, was = b.classList.contains('sel');
      b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on)); b.disabled = !m.canPick || arriving;
      if (on && (!was || n)) strip.scrollLeft = b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2;
    }
    this._renderSheet();
  }
  _go() {
    const m = this._title;
    if (!m || this.sheet || this.current !== 'title') return;
    if (m.invite && !m.room) m.on.join(m.invite);
    else if (m.canStart) m.on.drop();
  }
  stepStage(d) {
    const m = this._title;
    if (!m || !m.canPick || !m.stages.length) return;
    const i = Math.max(0, m.stages.findIndex((s) => s.id === m.selected)), n = m.stages.length;
    m.on.pick(m.stages[(i + d + n) % n].id);
  }
  openSheet(id) {
    const was = this.sheet;
    this.sheet = id || '';
    document.body.classList.toggle('sheet-on', !!this.sheet);
    this._renderSheet(true);
    if (was && !this.sheet && !this.touch) { const b = this.screens.title.querySelector(`[data-sheet="${was}"]`); if (b) b.blur(); }
  }
  _renderSheet(opened = false) {
    const m = this._title, el = this.screens.title.querySelector('.sheet');
    if (!m || !el) return;
    el.classList.toggle('hidden', !this.sheet);
    if (!this.sheet) { el.dataset.html = ''; el.innerHTML = ''; return; }
    const id = this.sheet;
    let body = '';
    if (id === 'diver') {
      body = `<label class="field"><span class="lbl">name</span><input class="inp name" maxlength="16" spellcheck="false" autocomplete="nickname" autocapitalize="off"></label>${this._skinPicker()}`;
    } else if (id === 'join') {
      body = `<label class="field"><span class="lbl">the five letters your friend sees</span><input class="inp code" maxlength="5" spellcheck="false" autocomplete="off" autocapitalize="off"></label>
        <div class="actions"><button type="button" class="btn primary join">join</button></div>`;
    } else if (id === 'sound') {
      body = volRow(false);   // the sheet's own title says it
    } else {
      body = `<p class="note">steer past everything. touch a block and you start again from the top. the pool at the bottom is the way out.</p>
        ${keysList()}
        <p class="note">land for ${medal('bronze', true)}, do not brake for ${medal('silver', true)}, dive for ${medal('gold', true)}</p>
        ${m.room || m.invite ? '' : '<p class="note"><button type="button" class="btn to-join">have a code? join a room</button></p>'}
        <p class="credit">art and music made with <a href="https://runwayml.com" target="_blank" rel="noopener">runway</a>. drawn with <a href="https://threejs.org" target="_blank" rel="noopener">three.js</a>.</p>
        <p class="credit"><a href="https://github.com/gokayfem/shader-skills" target="_blank" rel="noopener">Shader techniques from Shader Skills by gokayfem</a></p>`;
    }
    const html = `<div class="sheet-in s-${id}" role="dialog" aria-label="${id}"><div class="sheet-head"><h2 class="sheet-title">${id}</h2><button type="button" class="btn back">back</button></div><div class="sheet-body">${body}</div></div>`;
    if (el.dataset.html === html) return;
    // a re-render (someone joined, a stage was picked) keeps what was typed, the scroll and the focus
    const old = opened ? null : el.querySelector('.sheet-body'), act = document.activeElement;
    const keep = old && { top: old.scrollTop, name: (el.querySelector('.name') || {}).value, code: (el.querySelector('.code') || {}).value };
    const foc = !keep || !act || !el.contains(act) ? '' : act.dataset.skin ? `.skin-btn[data-skin="${act.dataset.skin}"]` : act.tagName === 'INPUT' ? `.${act.className.split(' ').pop()}` : '';
    el.dataset.html = html; el.innerHTML = html;
    const $ = (q) => el.querySelector(q), name = $('.name'), code = $('.code');
    $('.back').onclick = () => this.openSheet('');
    if ($('.to-join')) $('.to-join').onclick = () => this.openSheet('join');
    if (name) {
      name.value = keep && keep.name != null ? keep.name : m.name;
      name.addEventListener('input', () => m.on.name(name.value.trim()));
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.openSheet(''); });
    }
    if (code) {
      if (keep && keep.code) code.value = keep.code;
      const join = () => { const c = code.value.trim().toUpperCase(); if (c.length < 4) { code.focus(); this.toast('that code is too short', 'bad'); return; } m.on.join(c); };
      // codes have no i or 1 (src/net.js), and in lowercase an l is easily read as one
      code.addEventListener('input', () => { code.value = code.value.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/[1i]/g, 'l'); });
      code.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
      $('.join').onclick = join;
    }
    this._hydrateSkins(el);
    this._hydrateVol(el);
    if (keep) {
      $('.sheet-body').scrollTop = keep.top;
      const f = foc && $(foc); if (f) f.focus({ preventScroll: true });
    } else if (!this.touch) { const f = $('.inp, .vol input, .primary, .back'); if (f) f.focus({ preventScroll: true }); }
  }
  menuError(msg) { const e = this.screens.title.querySelector('.err'); if (e) e.textContent = calm(msg || ''); }

  // -------------------------------------------------------------- hud
  _buildHud() {
    const el = this.screens.hud;
    el.innerHTML = `
      <div class="hud-tl">
        <div class="hud-timer">0:00.00</div>
        <div class="hud-total hidden"><span class="k">total</span> <span class="n"></span></div>
        <div class="hud-deaths"><span class="k">splats</span> <span class="n">0</span></div>
        <div class="hud-keys hidden" role="status"><span class="k">keys</span> <span class="n"></span><span class="pips"></span><span class="st"></span></div>
        <div class="hud-stream hidden">slipstream</div>
        <div class="hud-auto hidden">autopilot</div>
        <div class="hud-follow hidden"><i class="sq"></i><span></span></div>
        <div class="hud-stage"></div>
      </div>
      <div class="hud-trail hidden" aria-live="polite"><p class="ht-cue"></p><p class="ht-key"><kbd>f</kbd> <span></span></p></div>
      <section class="hud-brief hidden" aria-label="how to beat this stage"></section>
      <div class="hud-wind hidden">
        <div class="wd-a"><svg viewBox="-1 -1 13 19" shape-rendering="crispEdges" aria-hidden="true"><path d="M5 0h1v1h1v1h1v1h1v1h1v1H7v12H4V5H1V4h1V3h1V2h1V1h1z"/></svg></div>
        <span>wind</span>
      </div>
      <div class="flip-frame"></div>
      <div class="hud-flip hidden">
        <div class="fl-label" role="status"></div>
        <div class="fl-bar"><i></i></div>
        <div class="fl-n" aria-hidden="true"></div>
      </div>
      <div class="depth" aria-hidden="true">
        <div class="track">${'<i></i>'.repeat(10)}<div class="ceil hidden"></div><div class="ceil-tag hidden"><span class="k">ceiling</span> <span class="v">00</span></div><div class="mk me"></div></div>
      </div>
      <div class="scores"></div>
      <button type="button" class="hud-pause" aria-label="pause">pause</button>
      <div class="crosshair"></div>
      <div class="hud-near" aria-hidden="true"></div>`;
    const $ = (q) => el.querySelector(q);
    this.hud = {
      stage: $('.hud-stage'), timer: $('.hud-timer'), total: $('.hud-total .n'), totalBox: $('.hud-total'), deaths: $('.hud-deaths .n'), deathsBox: $('.hud-deaths'),
      track: $('.track'), ticks: [...el.querySelectorAll('.track > i')], me: $('.mk.me'), depth: $('.depth'),
      scores: $('.scores'), stream: $('.hud-stream'), auto: $('.hud-auto'), pauseBtn: $('.hud-pause'),
      markers: new Map(), cache: {},
      keys: $('.hud-keys'), keysN: $('.hud-keys .n'), keysPips: $('.hud-keys .pips'), keysSt: $('.hud-keys .st'),
      flip: $('.hud-flip'), flipL: $('.fl-label'), flipB: $('.fl-bar i'), flipN: $('.fl-n'),
      brief: $('.hud-brief'), wind: $('.hud-wind'), windA: $('.wd-a'),
      ceil: $('.ceil'), ceilBox: $('.ceil-tag'), ceilV: $('.ceil-tag .v'),
      follow: $('.hud-follow'), followSq: $('.hud-follow .sq'), followN: $('.hud-follow span'),
      trail: $('.hud-trail'), trailCue: $('.ht-cue'), trailKey: $('.ht-key'), trailKeyT: $('.ht-key span'), near: $('.hud-near'),
    };
  }
  _set(key, el, val, prop = 'textContent') {
    if (this.hud.cache[key] === val) return;
    this.hud.cache[key] = val; el[prop] = val;
  }
  // timeMs: this stage, splats and all. totalMs: the run so far with it, or null on the first stage (nothing to add up yet).
  // stage (optional): { n, N, difficulty } for "03/12 deep mine" and its meter, shown only on the deck (onDeck).
  // Round 6 (docs/DEPTH.md 28 to 32), all optional:
  //   keys: { have, need } | null   shown only when need > 0; locked until have >= need
  //   flip: { phase: 'soon' | 'on' | 'ending' | 'back', seconds } | null   flipped steering, counted in and out
  //   wind: { now, angle } | null   the gust pushing you (now) or about to; degrees clockwise from screen-up
  //   brief: [{ label, text, chip, isNew }] | null   the "How to beat it" card on the deck
  //   ceiling: { progress, gap } | null   gap = blocks between the ceiling and the player
  //   speedMode: 'stream' is said under the clock (brake and dive do nothing there)
  //   trail (DEPTH.md 39): { following: { name, color } | null, next: 'follow sam' | 'trail off' | '', cue: { go, wait } | null,
  //          show } | null. following stays under the clock; next and cue are a quiet line over the prompt while show.
  updateHud({ levelName, timeMs, totalMs = null, deaths, progress, markers = [], scores = [], hint = '', stage = null, onDeck = false,
    keys = null, flip = null, wind = null, brief = null, ceiling = null, speedMode = '', trail = null }) {
    const H = this.hud;
    this._hudRound6(keys, flip, ceiling, speedMode);
    this._hudTrail(trail);
    const wk = wind ? (wind.now ? 'now' : 'soon') : '';
    if (H.cache.wind !== wk) { H.cache.wind = wk; H.wind.className = `hud-wind ${wk || 'hidden'}`; }
    if (wk) H.windA.style.transform = `rotate(${wind.angle.toFixed(1)}deg)`;
    if (H.cache.brief !== brief) {
      H.cache.brief = brief;
      H.brief.classList.toggle('hidden', !brief);
      document.body.classList.toggle('brief-on', !!brief);
      H.brief.innerHTML = brief ? briefList(brief) : '';
    }
    this._placeTrail(!!brief);
    this._set('stage', H.stage, !onDeck || !levelName ? '' : `<span>${stage && stage.tag ? `${esc(stage.tag)} ` : stage && stage.n ? `${two(stage.n)}/${two(stage.N)} ` : ''}${esc(calm(levelName))}</span>${stage && stage.difficulty ? diffMeter(stage.difficulty) : ''}`, 'innerHTML');
    this._set('timer', H.timer, fmtTime(timeMs));
    const tot = totalMs != null;
    if (H.cache.tot !== tot) { H.cache.tot = tot; H.totalBox.classList.toggle('hidden', !tot); document.body.classList.toggle('has-total', tot); }
    if (tot) this._set('total', H.total, fmtTime(totalMs));
    this._set('deaths', H.deaths, String(deaths | 0));
    if (H.cache.dz !== (deaths > 0)) { H.cache.dz = deaths > 0; H.deathsBox.classList.toggle('hidden', !(deaths > 0)); }
    const p = Math.max(0, Math.min(1, progress || 0));
    // Hint: autopilot is a state, not a hint; everything else goes to the quiet prompt line.
    const auto = /^autopilot$/i.test(hint || '');
    if (H.cache.auto !== auto) { H.cache.auto = auto; H.auto.classList.toggle('hidden', !auto); }
    const nh = auto ? '' : calm(hint || '');
    if (this._hint !== nh) { this._hint = nh; this._renderPrompt(); }
    const pct = (q) => `${(Math.max(0, Math.min(1, q)) * 100).toFixed(1)}%`;
    const pp = pct(p);
    if (H.cache.pp !== pp) { H.cache.pp = pp; H.me.style.top = pp; }
    const tk = Math.min(10, Math.floor(p * 10 + 1e-6));
    if (H.cache.tk !== tk) { H.cache.tk = tk; H.ticks.forEach((t, i) => t.classList.toggle('on', i < tk)); }
    const seen = new Set();
    for (const m of markers) {
      seen.add(m.id);
      let d = H.markers.get(m.id);
      if (!d) { d = h('<div class="mk other"></div>'); H.track.appendChild(d); H.markers.set(m.id, d); }
      d.style.top = pct(m.progress); d.style.background = m.color; d.title = m.name || '';
    }
    for (const [id, d] of H.markers) if (!seen.has(id)) { d.remove(); H.markers.delete(id); }
    const sHtml = scores.length < 2 ? '' : scores.map((s) => `<div class="srow ${s.self ? 'self' : ''}"><i class="sq" style="background:${esc(s.color)}"></i><span class="sname">${esc(s.name)}</span><span class="sval ${s.timeMs != null ? 'landed' : ''}">${s.timeMs != null ? fmtTime(s.timeMs) : String(Math.round((s.progress || 0) * 100)) + '%'}</span></div>`).join('');
    this._set('scores', H.scores, sHtml, 'innerHTML');
  }

  /** A close call (DEPTH.md 40): one small word by the middle, counted within the fall. */
  near(n) {
    const el = this.hud.near;
    el.classList.remove('on');
    if (!n) return;
    el.textContent = n > 1 ? `close ${n}` : 'close';
    void el.offsetWidth; el.classList.add('on');
  }

  _hudRound6(keys, flip, ceiling, speedMode) {
    const H = this.hud;
    // Keys: "keys 2/4", a block per key, and the pool's state.
    const need = keys && Number.isFinite(+keys.need) ? Math.max(0, Math.round(+keys.need)) : 0;
    const have = need ? Math.max(0, Math.min(need, Math.round(+keys.have) || 0)) : 0;
    const kk = need ? `${have}/${need}` : '';
    if (H.cache.keys !== kk) {
      H.cache.keys = kk;
      const open = need > 0 && have >= need;
      H.keys.classList.toggle('hidden', !need);
      H.keys.classList.toggle('open', open);
      H.keysN.textContent = need ? `${have}/${need}` : '';
      H.keysPips.innerHTML = need ? '<i class="on"></i>'.repeat(have) + '<i></i>'.repeat(need - have) : '';
      H.keysSt.textContent = !need ? '' : open ? 'pool open' : 'pool locked';
      H.keys.setAttribute('aria-label', need ? `keys ${have} of ${need}, ${open ? 'pool open' : 'pool locked'}` : '');
    }
    // Reversed steering (DEPTH.md 35): a big 3 2 1 while the bar charges, then "reversed" for every moment it lasts
    // while the bar drains; the last three seconds add the count back to normal.
    const ph = flip ? flip.phase : '';
    if (H.cache.flip !== ph) {
      H.cache.flip = ph;
      H.flip.className = `hud-flip ${ph || 'hidden'}`;
      H.flipL.innerHTML = ph === 'soon' ? 'controls reverse in' : ph === 'on' || ph === 'ending' ? '<b>reversed</b>'
        : ph === 'back' ? 'controls normal' : '';
      for (const c of ['soon', 'on', 'ending', 'back']) document.body.classList.toggle(`flip-${c}`, ph === c);
    }
    const fn = (ph === 'soon' || ph === 'ending') && flip.seconds ? `${ph}${flip.seconds}` : '';
    if (H.cache.flipN !== fn) { H.cache.flipN = fn; H.flipN.innerHTML = fn ? `${ph === 'ending' ? '<span>normal in</span>' : ''}<b>${flip.seconds}</b>` : ''; }   // a new element, so it pops
    if (ph) H.flipB.style.transform = `scaleX(${(ph === 'back' ? 1 : ph === 'soon' ? 1 - (flip.k ?? 0) : flip.k ?? 1).toFixed(3)})`;
    // Ceiling: a bar on the depth rail with the stretch above it shaded; within 15 blocks it turns to the warning colour.
    const cOn = !!(ceiling && Number.isFinite(+ceiling.progress));
    const cp = cOn ? `${(Math.max(0, Math.min(1, +ceiling.progress)) * 100).toFixed(1)}%` : '';
    const gap = cOn && ceiling.gap != null && Number.isFinite(+ceiling.gap) ? Math.max(0, Math.round(+ceiling.gap)) : null;
    const near = gap != null && gap <= 15;
    const ck = cOn ? `${cp}|${near ? gap : ''}` : '';
    if (H.cache.ceil !== ck) {
      H.cache.ceil = ck;
      H.ceil.classList.toggle('hidden', !cOn);
      if (cOn) { H.ceil.style.height = cp; H.ceilBox.style.top = cp; }
      H.depth.classList.toggle('ceil-near', near);
      H.ceilBox.classList.toggle('hidden', !near);
      H.ceilV.textContent = near ? String(gap).padStart(2, '0') : '';
    }
    const sk = speedMode === 'stream';
    if (H.cache.sk !== sk) { H.cache.sk = sk; H.stream.classList.toggle('hidden', !sk); }
  }

  // The friend trail (DEPTH.md 39): "following sam" under the clock, and over the prompt on the deck the key and what it
  // does next, with "go" when dropping now meets the line open all the way down.
  // With the stage brief up (desktop), the trail lines sit just above it, however many lines the brief has; measured
  // only when something it depends on changes.
  _placeTrail(brief) {
    const H = this.hud, k = brief && !this.touch && H.cache.trail ? `${H.cache.trail}|${H.cache.brief}|${innerWidth}x${innerHeight}` : '';
    if (H.cache.trailAt === k) return;
    H.cache.trailAt = k;
    if (!k) { H.trail.style.bottom = ''; return; }
    const ul = H.brief.firstElementChild || H.brief, r = ul.getBoundingClientRect();
    H.trail.style.bottom = r.height ? `${Math.round(innerHeight - r.top + 10)}px` : '';
  }
  _hudTrail(tr) {
    const H = this.hud;
    const f = tr && tr.following ? tr.following : null, fk = f ? `${f.name}|${f.color}` : '';
    if (H.cache.follow !== fk) {
      H.cache.follow = fk;
      H.follow.classList.toggle('hidden', !f);
      if (f) { H.followN.textContent = calm(`following ${f.name}`); H.followSq.style.background = f.color; }
    }
    const show = !!(tr && tr.show && (tr.next || tr.cue));
    const cue = show && tr.cue ? (tr.cue.go ? 'go: the line is open all the way down' : tr.cue.wait != null ? `wait: the line opens in ${Math.max(1, Math.ceil(tr.cue.wait))}` : 'wait: the line is shut') : '';
    const key = show ? `${cue}|${tr.next || ''}` : '';
    if (H.cache.trail !== key) {
      H.cache.trail = key;
      H.trail.classList.toggle('hidden', !show);
      H.trailCue.textContent = cue; H.trailCue.classList.toggle('go', !!(tr && tr.cue && tr.cue.go)); H.trailCue.classList.toggle('hidden', !cue);
      H.trailKeyT.textContent = show ? calm(tr.next || '') : ''; H.trailKey.classList.toggle('hidden', !(show && tr.next));
    }
  }

  // ---------------------------------------------------------- results
  // Non-blocking result over the live HUD. It takes the place of the HUD's top-left block, so the
  // time stays in one spot on screen and is shown once. Re-rendered by main every ~0.5s: only the
  // live parts change, so hover and keyboard focus on the buttons survive.
  // myTime: the whole stage with its splats. myTotal: the run so far, null on its first stage. myFall: the fall that landed.
  // best (optional): { prevMs, isNew } personal best for this level, from main.js.
  // canAdvance: this player may move on (opens the intermission). canLobby: may send the room to the lobby.
  // nextLabel: 'next stage', or 'finish' on the last one.
  // followed (optional): the name of the trail this landing followed (DEPTH.md 39), said quietly beside the splats.
  renderResults({ levelName, rows, myTime, myTotal = null, myFall = null, myDeaths, canAdvance, canLobby = canAdvance, nextLabel = 'next stage', onNext, onLobby, onRetry, solo, best, followed = '', medalNow = '', medalNext = null, near = 0, next = null }) {
    const el = this.screens.results;
    const multi = !solo && rows.length > 1;
    // One primary: Next level when this player may advance, otherwise Retry (solo only).
    const primary = canAdvance ? 'next' : solo ? 'retry' : '';
    const key = JSON.stringify([levelName, !!solo, !!canAdvance, !!canLobby, nextLabel, multi, next && next.name]);
    if (el.dataset.key !== key || !el.querySelector('.result')) {
      el.dataset.key = key;
      const quiet = [];
      if (solo && primary !== 'retry') quiet.push('<button type="button" class="btn retry">again <kbd>r</kbd></button>');
      if (canLobby) quiet.push('<button type="button" class="btn lobby">title</button>');
      el.innerHTML = `
        <section class="result" aria-label="result">
          <p class="res-lvl">${esc(levelName)}</p>
          <div class="res-time" role="status"></div>
          <p class="res-total"></p>
          <p class="res-meta"><span class="res-deaths"></span><span class="res-best"></span><span class="res-follow"></span></p>
          <p class="res-medal"></p>
          ${multi ? '<ol class="res-rank" aria-label="standings"></ol>' : ''}
          <div class="res-actions">
            ${primary === 'next' && next ? `<p class="res-next"><span>${two(next.n)} ${esc(calm(next.name))}</span>${diffMeter(next.difficulty)}</p>` : ''}
            ${primary === 'next' ? `<button type="button" class="btn primary block res-primary next" data-primary>${esc(calm(nextLabel))} <kbd>enter</kbd></button>` : ''}
            ${primary === 'retry' ? '<button type="button" class="btn primary block res-primary retry" data-primary>again <kbd>enter</kbd></button>' : ''}
            ${quiet.length ? `<div class="res-quiet">${quiet.join('')}</div>` : ''}
            ${primary ? '' : '<p class="waiting">waiting for the host</p>'}
          </div>
        </section>`;
    }
    el.querySelector('.res-time').textContent = fmtTime(myTime);
    el.querySelector('.res-total').textContent = myTotal != null ? `total ${fmtTime(myTotal)}` : '';
    const d = myDeaths | 0;
    const dl = el.querySelector('.res-deaths');
    dl.textContent = plural(d, 'splat');
    dl.classList.toggle('hit', d > 0);
    const b = el.querySelector('.res-best');
    const bt = !best ? '' : best.isNew ? 'new best' : best.prevMs != null ? `best ${fmtTime(best.prevMs)}` : '';
    b.textContent = bt;
    b.classList.toggle('new', !!(best && best.isNew));
    el.querySelector('.res-follow').textContent = followed ? calm(`following ${followed}`) : '';
    // the medal goes by the fall that landed: say how long it was when the clock says something else
    const fall = myFall != null && myTime != null && myTime - myFall >= 100 ? `<span class="low">this fall ${(myFall / 1000).toFixed(1)} s</span>` : '';
    const md = !medalNow ? '' : `${medal(medalNow, true)}${fall}${medalNext ? `<span class="low">${medalNext.medal} at ${(medalNext.ms / 1000).toFixed(1)} s</span>` : ''}${near > 0 ? `<span class="low">${plural(near, 'close call')}</span>` : ''}`;
    const mel = el.querySelector('.res-medal'); if (mel.dataset.html !== md) { mel.dataset.html = md; mel.innerHTML = md; }
    const list = el.querySelector('.res-rank');
    if (list) {
      const body = rows.map((r, i) => {
        const landed = r.timeMs != null;
        const deaths = r.deaths | 0;
        return `<li class="${r.self ? 'self' : ''}"><span class="r-n">${landed ? i + 1 : ''}</span><i class="sq" style="background:${esc(r.color)}"></i>`
          + `<span class="r-name">${esc(r.name)}${deaths ? ` <span class="r-d">${plural(deaths, 'splat')}</span>` : ''}</span>`
          + `<span class="r-t ${landed ? '' : 'dim'}">${landed ? fmtTime(r.timeMs) : `${Math.round((r.progress || 0) * 100)}%`}</span></li>`;
      }).join('');
      if (list.dataset.html !== body) { list.dataset.html = body; list.innerHTML = body; }
    }
    for (const btn of el.querySelectorAll('.next')) btn.onclick = onNext;
    for (const btn of el.querySelectorAll('.lobby')) btn.onclick = onLobby;
    for (const btn of el.querySelectorAll('.retry')) btn.onclick = onRetry;
  }

  // ----------------------------------------------------- intermission
  // docs/DEPTH.md sections 21 and 22. One ruled column over the live view, read top to bottom:
  // what you just did, where you are on the ladder, what is next and what is new, then the action.
  // Re-rendered whenever something changes; focus is carried across by data-act.
  //   m.kind: 'inter' | 'end'
  //   m.stage: { n, N }  m.me: { timeMs, totalMs, deaths, landed }  m.best: { prevMs, isNew } | null
  //   m.ladder: [{ n, name, difficulty, state: 'done'|'current'|'todo', timeMs, deaths, landed, played }]
  //   m.next: { n, name, difficulty, introduces: [{ label, blurb }] } | null
  //   m.party: [{ name, color, status: 'falling'|'landed'|'ready', self }] (multiplayer)
  //   m.ready, m.readyCount, m.total, m.secondsLeft (null = no countdown), m.isHost, m.solo
  //   m.end: { covered, totalMs, totalDeaths, landed, played, ranking: [{ name, color, totalMs, landed, self }] }
  //   m.on: { continue, ready, unready, startNow, retry, lobby, playAgain }
  renderIntermission(m) {
    const el = this.screens.inter;
    const on = m.on || {};
    const end = m.kind === 'end';
    const canLead = m.solo || m.isHost;
    el.classList.toggle('holiday', !!(end && m.end && m.end.holiday));
    const t = (ms) => (ms != null && Number.isFinite(ms) ? fmtTime(ms) : '');
    const deathsSpan = (d) => `<span class="${d > 0 ? 'hit' : ''}">${plural(d | 0, 'splat')}</span>`;

    const ladderRows = (rows) => rows.map((r) => `
      <li class="${r.state}${r.tag ? ' tagged' : ''}">
        <span class="lad-n">${r.tag ? esc(r.tag) : two(r.n)}</span>
        <span class="lad-name">${esc(r.name)}</span>
        ${diffMeter(r.difficulty)}
        <span class="lad-t">${r.played ? (r.landed ? `${medal(r.medal)}${t(r.timeMs)}` : 'missed') : ''}</span>
      </li>`).join('');

    let head, bodyA = '', bodyB = '', actions;
    if (!end) {
      const me = m.me || {};
      const bt = !m.best ? '' : m.best.isNew ? '<span class="res-best new">new best</span>' : m.best.prevMs != null ? `<span>best ${fmtTime(m.best.prevMs)}</span>` : '';
      head = `
        <p class="int-kicker" id="int-title">${two(m.stage.n)}/${two(m.stage.N)} ${me.landed ? 'landed' : 'passed'}</p>
        <div class="int-time">${me.landed ? t(me.timeMs) : '-:--.--'}</div>
        ${me.totalMs != null ? `<p>total ${t(me.totalMs)}</p>` : ''}
        <p class="res-meta">${deathsSpan(me.deaths)}${bt}</p>`;
      const nx = m.next;
      const brief = nx && nx.brief && nx.brief.length ? nx.brief : null;
      const fresh = brief ? `<div class="int-brief">${briefList(brief)}</div>`
        : nx && nx.introduces && nx.introduces.length
        ? `<ul class="int-new">${nx.introduces.map((x) => `<li><b>${esc(x.label)}</b>${x.blurb ? `<span>${esc(x.blurb)}</span>` : ''}</li>`).join('')}</ul>`
        : '<p class="int-same">nothing new. everything so far, harder.</p>';
      bodyA = `
        ${nx ? `
        <section class="int-next" aria-label="next stage">
          <p class="lbl">next</p>
          <div class="int-next-row"><span class="int-next-name">${two(nx.n)} ${esc(nx.name)}</span>${diffMeter(nx.difficulty)}</div>
          ${fresh.replace('<ul class="int-new">', '<p class="int-new-lbl">new</p><ul class="int-new">')}
        </section>` : ''}`;
      bodyB = `
        ${m.solo ? '' : `
        <section class="int-party" aria-label="players">
          <ul>${(m.party || []).map((p) => `<li class="${p.self ? 'self' : ''} ${p.status}"><i class="sq" style="background:${esc(p.color)}"></i><span class="r-name">${esc(p.name)}</span><span class="st">${p.status === 'ready' ? 'ready' : p.status === 'landed' ? 'landed' : 'falling'}</span></li>`).join('')}</ul>
          <p class="int-count">${m.readyCount} of ${m.total} ready${m.secondsLeft != null ? ` <span class="mono">· dropping in ${Math.max(0, Math.ceil(m.secondsLeft))} s</span>` : ''}</p>
        </section>`}
        <ol class="ladder" aria-label="stages">${ladderRows(m.ladder || [])}</ol>`;
      const quiet = [];
      if (m.solo) {
        actions = '<button type="button" class="btn primary block" data-primary data-act="continue">drop <kbd>enter</kbd></button>';
        quiet.push('<button type="button" class="btn" data-act="retry">again</button>');
      } else {
        actions = m.ready
          ? '<p class="int-wait">you are ready</p>'
          : '<button type="button" class="btn primary block" data-primary data-act="ready">ready <kbd>enter</kbd></button>';
        if (m.ready) quiet.push('<button type="button" class="btn" data-act="unready">not ready</button>');
        if (m.isHost) quiet.push('<button type="button" class="btn" data-act="startNow">drop now</button>');
      }
      if (canLead) quiet.push('<button type="button" class="btn" data-act="lobby">title</button>');
      actions += quiet.length ? `<div class="res-quiet">${quiet.join('')}</div>` : '';
    } else if (m.end && m.end.holiday) {
      this._renderHoliday(m, t, deathsSpan);
      return;
    } else {
      const e = m.end || {};
      head = `
        <h2 class="int-title" id="int-title">you fell all the way down</h2>
        <p class="int-covered">${esc(e.covered || '')}</p>
        <p class="int-total-lbl">total time</p>
        <div class="int-time">${t(e.totalMs) || '-:--.--'}</div>
        <p class="res-meta">${deathsSpan(e.totalDeaths)}${e.landed < e.played ? `<span>${e.landed} of ${e.played} landed</span>` : ''}</p>`;
      const rank = (e.ranking || []).length > 1 ? `
        <ol class="res-rank int-rank" aria-label="ranking by total time">${e.ranking.map((r, i) => `<li class="${r.self ? 'self' : ''}"><span class="r-n">${i + 1}</span><i class="sq" style="background:${esc(r.color)}"></i><span class="r-name">${esc(r.name)}${r.landed < e.played ? ` <span class="r-d">${r.landed} of ${e.played} landed</span>` : ''}</span><span class="r-t">${t(r.totalMs)}</span></li>`).join('')}</ol>` : '';
      bodyB = `${rank}<ol class="ladder end" aria-label="stages played">${ladderRows((m.ladder || []).filter((r) => r.played))}</ol>`;
      actions = canLead
        ? '<button type="button" class="btn primary block" data-primary data-act="lobby">all stages <kbd>enter</kbd></button><div class="res-quiet"><button type="button" class="btn" data-act="playAgain">again from stage 1</button></div>'
        : '<p class="waiting">waiting for the host</p>';
    }

    const html = `
      <div class="col inter-col ${end ? 'is-end' : ''}" role="dialog" aria-labelledby="int-title">
        <div class="int-a"><header class="int-headblock">${head}</header>${bodyA}</div>
        <div class="int-b">${bodyB}</div>
        <footer class="col-foot int-actions">${actions}</footer>
      </div>`;
    if (el.dataset.html === html) return;
    const a = document.activeElement;
    const focusAct = a && el.contains(a) && a.dataset ? a.dataset.act : null;
    const hadCol = !!el.querySelector('.inter-col');
    el.dataset.html = html;
    el.innerHTML = html;
    if (hadCol) el.querySelector('.inter-col').style.animation = 'none';   // only the first render slides in
    el.querySelectorAll('[data-act]').forEach((b) => { const f = on[b.dataset.act]; if (f) b.onclick = f; });
    if (focusAct) { const f = el.querySelector(`[data-act="${focusAct}"]`); if (f) f.focus({ preventScroll: true }); }
  }

  // The end of a holiday stage: its word in blocks at the top (the engine draws it), the place itself in view, and the way on.
  _renderHoliday(m, t, splats) {
    const el = this.screens.inter, e = m.end, h = e.holiday, lead = m.solo || m.isHost, x = h.next;
    const rank = (e.ranking || []).length > 1 ? `<ol class="hol-rank" aria-label="standings">${e.ranking.map((r, i) => `<li class="${r.self ? 'self' : ''}">${i + 1} <i class="sq" style="background:${esc(r.color)}"></i> <span>${esc(r.name)}</span> ${r.landed ? t(r.totalMs) : 'falling'}</li>`).join('')}</ol>` : '';
    const html = `
      <div class="hol" role="dialog" aria-labelledby="int-title">
        <h2 class="sr" id="int-title">${esc(h.word)}</h2>
        <p class="hol-line">${esc(h.line)}</p>
        <div class="hol-foot">
          <p class="hol-score">${medal(h.medal)}<span>${t(e.totalMs) || '-:--.--'}</span>${h.best && h.best.isNew ? '<span class="hi">new best</span>' : h.best && h.best.prevMs != null ? `<span class="low">best ${t(h.best.prevMs)}</span>` : ''}${splats(e.totalDeaths)}</p>
          ${rank}
          <div class="t-acts">${lead ? (x ? `<button type="button" class="btn block start" data-primary data-act="playOn">next: ${two(x.n)} ${esc(calm(x.name))} <kbd>enter</kbd></button>` : '') : '<p class="waiting">waiting for the host</p>'}
            <button type="button" class="btn block second" data-act="share">send to a friend</button></div>
          <div class="res-quiet">${lead ? '<button type="button" class="btn" data-act="playAgain">again</button>' : ''}<button type="button" class="btn" data-act="look">look around</button>${lead ? '<button type="button" class="btn" data-act="lobby">all stages</button>' : ''}</div>
        </div>
      </div>`;
    if (el.dataset.html === html) return;
    el.dataset.html = html; el.innerHTML = html;
    el.querySelectorAll('[data-act]').forEach((b) => { const f = m.on[b.dataset.act]; if (f) b.onclick = f; });
  }

  // ------------------------------------------------------------ pause
  setPause(visible, { onResume, onRestart, onLeave, solo } = {}) {
    const el = this.pauseEl;
    const was = this.pauseVisible;
    el.classList.toggle('hidden', !visible);
    document.body.classList.toggle('paused', !!visible);
    if (was !== !!visible && this.onSheet) this.onSheet();   // main hides or shows the touch overlay
    if (!visible) return;
    el.innerHTML = `
      <div class="col pause-col" role="dialog" aria-modal="true" aria-labelledby="pause-title">
        <div class="int-a">
          <h2 id="pause-title" class="sheet-title">${solo ? 'paused' : 'the others are still falling'}</h2>
          <div class="actions">
            <button type="button" class="btn primary block resume">${solo ? 'keep falling' : 'back in'}</button>
            <button type="button" class="btn restart">back to the top</button>
            ${fsSupported() ? `<button type="button" class="btn fullscreen">${fsActive() ? 'leave full screen' : 'full screen'}</button>` : ''}
            <button type="button" class="btn leave">${solo ? 'title' : 'leave the room'}</button>
          </div>
          ${volRow()}
        </div>
        <div class="int-b">${keysList()}</div>
      </div>`;
    this._hydrateVol(el);
    el.querySelector('.resume').onclick = onResume;
    el.querySelector('.restart').onclick = onRestart;
    el.querySelector('.leave').onclick = onLeave;
    const fs = el.querySelector('.fullscreen');
    if (fs) fs.onclick = async () => { await toggleFullscreen(); fs.textContent = fsActive() ? 'leave full screen' : 'full screen'; };
    // a touch player has no keyboard focus ring to need; only focus for keyboard users
    if (!this.touch) el.querySelector('.resume').focus({ preventScroll: true });
  }
  get pauseVisible() { return !this.pauseEl.classList.contains('hidden'); }

  // ------------------------------------------------------------ touch (docs/DEPTH.md section 26)
  // on: touch mode. Swaps hints, chips and the controls list through body.touch.
  setTouch(on) {
    this.touch = !!on;
    document.body.classList.toggle('touch', this.touch);
    this.renderTitle();
  }
  // Pause button in the HUD (touch only; there is no Escape key).
  set onPauseTap(fn) { this.hud.pauseBtn.onclick = fn; }
}

// Full screen (pause sheet): only where the browser allows it on the page element.
const fsSupported = () => !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
const fsActive = () => !!document.fullscreenElement;
async function toggleFullscreen() {
  try {
    if (fsActive()) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch (e) { console.warn('[headfirst] full screen refused', e); }
}
