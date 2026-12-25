// HEADFIRST wiring: title <-> game <-> net.
import './saves.js';   // first: moves older saves over before anything reads one
import { Game } from './game.js';
import { UI, VOL_MAX, fmtTime, FALL_HINT, FALL_HINT_TOUCH } from './ui.js';
import { campaign } from './progression.js';
import { stageColors, fontReady } from './brand.js';
import { Lettering } from './brand3d.js';
import * as LG from './levelgen.js';
import { loadSculpt } from './floor-sculpt.js';
import * as TR from './trail.js';
import { trailColor } from './fx-trail.js';
import { medalOf, nextMedal } from './medals.js';
const { loadManifest, loadRecipe, buildLevel } = LG;

const params = new URLSearchParams(location.search);
// the page itself, also from a stage's own address (/xmas, tools/stage-pages.mjs), and the stage a link asks for
const HOME = new URL('.', document.baseURI).pathname;
const ASKED = params.get('level') || (document.querySelector('meta[name="headfirst-stage"]') || {}).content || '';
const ui = new UI(document.getElementById('ui'));
const game = new Game(document.getElementById('view'));
window.game = game;
// The name in the shaft, and the big words (docs/BRAND.md). The engine asks `game.lettering` for the title camera.
const sign = game.lettering = new Lettering(game);
ui.onCall = (word, kind, hold) => sign.call(word, kind, hold);
game.on('load', (level) => ui.setColors(stageColors(level)));
if (params.get('autopilot') === '1') game.autopilot = true;

const SOLO_COLOR = '#ffd23f';
const ADJ = ['Swift', 'Neon', 'Lucky', 'Wild', 'Brave', 'Fuzzy', 'Turbo', 'Pixel'];
const NOUN = ['Diver', 'Falcon', 'Comet', 'Otter', 'Rocket', 'Pebble', 'Goose', 'Meteor'];
const randName = () => ADJ[Math.random() * ADJ.length | 0] + NOUN[Math.random() * NOUN.length | 0];
let storedName = '';
try { storedName = localStorage.getItem('headfirst.name') || ''; } catch { /* */ }

const S = {
  screen: 'boot',       // title | hud | results | inter
  name: storedName || randName(),
  net: null,
  levels: [], bonus: [],           // recipes (with id)
  recipes: new Map(),
  reliefs: new Map(),   // id -> height maps made from the level's art (or null)
  selected: null,
  current: null,        // {levelId, seed, name}
  scores: new Map(),    // id -> {name,color,deaths,timeMs,fallMs,y}
  prevPlayers: new Map(),
  previewTimer: 0, previewToken: 0,
  loadToken: 0,
  zone: null,           // last 'zone' event from game.js (newer engine)
  zoneSeen: false,
  exitAt: 0,
  camp: [],             // progression.campaign(levels): stage number, difficulty, introduces
  run: null,            // { startIndex, stages: { [index]: { id, name, n, players: { [id]: {name,color,timeMs,fallMs,deaths,landed} } } } }
  inter: { ready: new Set(), deadline: null },   // intermission ready-up (host is the authority)
  skin: '',             // own skin id (localStorage 'headfirst.skin')
  skins: new Map(),     // player id -> skin id
  deadUntil: 0,         // death cam: keep the prompt quiet until the respawn
  // round 6 (docs/DEPTH.md 28 to 32), all reset on every level load
  keys: null,           // last 'keys' event { have, need }, or null before one arrives
  keysHint: 0,          // 0: not shown yet this load, 1: showing (until keysHintUntil), 2: done
  keysHintUntil: 0,
  keysOpenUntil: 0,     // brief 'Pool unlocked' line after the last key
  mirror: false,        // 'mirror' event: steering inverted
  mirrorBackUntil: 0,   // 'Controls back to normal' stays up until then
  briefAt: null,        // touch: where the briefing card was first shown, and whether walking has put it away
  briefDone: false,
  cueKey: '',           // last flip countdown shown, for the tick sound
  speedMode: '',        // 'speedMode' event ('stream' inside a slipstream)
  // friend trails (docs/DEPTH.md 39)
  trailIn: new Map(),   // player id -> the last 'trail' packet they sent, unchecked (it may be for a stage still loading)
  trails: new Map(),    // id -> { id, name, color, trail, ms } checked against the stage being played; 'me' is your own best (solo)
  trailOn: null,        // the id being followed, or null. Never switched on by itself; kept through retries
  layout: '',           // TR.layoutKey of the stage being played
  myTrail: null,        // the packet this player sent for this stage (sent again to someone who joins)
  followed: '',         // the name followed on the landing just made, for the results
};
window.headfirst = { S, ui, game };

const myId = () => (S.net ? S.net.id : 'me');
const isHost = () => !S.net || S.net.isHost;
const rndSeed = () => (Math.random() * 1e9) | 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// game.js mode names differ between engine versions: support both.
//   old: ready | countdown | playing | finished      new: deck | playing | landed
const isLanded = () => game.mode === 'finished' || game.mode === 'landed';
const isRacing = () => game.mode === 'playing' || game.mode === 'countdown' || game.mode === 'deck';
const inGame = () => S.screen === 'hud' || S.screen === 'results' || S.screen === 'inter';
let lastPrompt;
function setPrompt(t) {
  t = t || null;
  if (t === lastPrompt) return;
  lastPrompt = t;
  if (typeof ui.prompt === 'function') ui.prompt(t);
}
// rAF never fires in a background tab, so a player who is tabbed away when the host starts
// would hang here forever: race it against a timer.
const nextFrame = () => new Promise((r) => {
  let done = false;
  const go = () => { if (!done) { done = true; r(); } };
  requestAnimationFrame(() => setTimeout(go, 0));
  setTimeout(go, 120);
});

function players() {
  if (!S.net) return [{ id: 'me', name: S.name, color: SOLO_COLOR, isHost: true, isSelf: true, skin: S.skin }];
  return [...S.net.players.values()].map((p) => {
    const self = p.id === S.net.id;
    return { ...p, isSelf: self, skin: self ? S.skin : S.skins.get(p.id) || '' };
  });
}
function sc(id) {
  let s = S.scores.get(id);
  if (!s) {
    const p = players().find((q) => q.id === id) || {};
    s = { id, name: p.name || 'player', color: p.color || '#aaa', deaths: 0, timeMs: null, fallMs: null, y: null };
    S.scores.set(id, s);
  }
  return s;
}
function resetScores() {
  S.scores.clear();
  S.best = null;
  for (const p of players()) sc(p.id);
}

function setScreen(name) {
  S.screen = name;
  ui.show(name);
  sign.setMode(name === 'title' ? 'title' : 'run');
  if (name !== 'inter' && game.postcard) { game.setPostcard(null); sign.hush(); }
  if (name !== 'title') document.body.classList.remove('falling');
  if (name !== 'hud') ui.setPause(false);
  if (name !== 'hud' && name !== 'results') setPrompt(null);
  syncOverlay();
}

// ------------------------------------------------------------ touch (docs/DEPTH.md section 26)
// The engine (src/touch.js) owns detection: game.touch plus the 'touchMode' event. Until it lands,
// a coarse pointer or a touch pointerdown counts as touch and a key press switches back.
const engineTouch = () => typeof game.touch === 'boolean';
const coarse = window.matchMedia ? matchMedia('(pointer: coarse)') : { matches: false };
function setTouch(on) {
  on = !!on;
  if (S.touch === on) return;
  S.touch = on;
  ui.setTouch(on);
  if (on && game.locked) game.unlockPointer();
  syncOverlay();
}
// Pointer lock is never requested in touch mode (there is nothing to capture).
function lockPointer() { if (!S.touch) game.lockPointer(); }
// The engine's joystick, look and Brake/Dive overlay shows only while a level is being played,
// never under the pause sheet, the intermission or the menus.
function syncOverlay() {
  if (typeof game.setTouchOverlay !== 'function') return;
  const v = !!(S.touch && (S.screen === 'hud' || S.screen === 'results') && !ui.pauseVisible);
  if (v === S.overlay) return;
  S.overlay = v;
  try { game.setTouchOverlay(v); } catch (e) { console.warn('[headfirst] setTouchOverlay failed', e); }
}
ui.onSheet = () => syncOverlay();
ui.onPauseTap = () => { if (S.screen === 'hud' && !ui.pauseVisible) showPause(); };
game.on('touchMode', (on) => setTouch(on));
window.addEventListener('pointerdown', (e) => { if (!engineTouch() && e.pointerType === 'touch') setTouch(true); }, true);
window.addEventListener('keydown', () => { if (!engineTouch() && S.touch) setTouch(false); }, true);
// No page scroll, pull-to-refresh or pinch during play; the menu columns still scroll.
document.addEventListener('touchmove', (e) => {
  if (!inGame() || (e.target && e.target.closest && e.target.closest('.col, .result, .sheet-body'))) return;
  if (e.cancelable) e.preventDefault();
}, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());

// ------------------------------------------------------------ levels
async function loadLevels() {
  try {
    const man = await loadManifest();
    const ids = ((man && man.levels) || []).map((l) => (typeof l === 'string' ? l : l && l.id)).filter(Boolean);
    const recs = await Promise.all(ids.map((id) => loadRecipe(id).then((r) => {
      if (r && !r.id) r.id = id;
      S.recipes.set(id, r); return r;
    }).catch((e) => { console.warn('[headfirst] recipe failed', id, e); return null; })));
    S.levels = recs.filter(Boolean);
    // a seasonal stage stands outside the ladder: its own short run, no number, no share in the totals
    S.bonus = (await Promise.all(LG.bonusStages(man, new Date(), ASKED).map((b) => getRecipe(b.id).then((r) => (r ? { r, b } : null)).catch(() => null)))).filter(Boolean)
      .map(({ r, b }) => ({ ...(campaign([r], LG.MAX_TIER)[0] || { id: r.id, name: r.name, difficulty: r.difficulty }), size: r.size, tag: String(b.tag || 'bonus'),
        note: b.note || '', until: LG.inSeason(b) ? `until ${LG.dayName(b.to)}` : '', slug: b.slug || '', ending: b.ending || null }));
  } catch (e) {
    console.error('[headfirst] manifest failed', e);
    ui.toast('could not load the stages', 'bad');
  }
  if (!S.selected && S.levels.length) S.selected = S.levels[0].id;
  try { S.camp = campaign(S.levels, LG.MAX_TIER); } catch (e) { console.warn('[headfirst] campaign failed', e); S.camp = []; }
}
const depthOf = (id) => { const l = lineOf(id).find((x) => x.id === id); return l && l.size ? +l.size[1] : 0; };   // blocks, for the medals
// the run a stage belongs to: the ladder, or a seasonal stage all by itself
const bonusOf = (id = S.current && S.current.levelId) => S.bonus.find((b) => b.id === id) || null;
const tunnelHint = () => (bonusOf() ? 'the tunnel leads home' : 'the tunnel leads to the next drop');
const lineOf = (id = S.current && S.current.levelId) => { const b = bonusOf(id); return b ? [b] : S.levels; };
const stageIndex = (id = S.current && S.current.levelId) => lineOf(id).findIndex((l) => l.id === id);
const stageOf = (i, id = S.current && S.current.levelId) => bonusOf(id) || S.camp[i] || (S.levels[i] ? { id: S.levels[i].id, name: S.levels[i].name || S.levels[i].id, difficulty: S.levels[i].difficulty || 1, index: i, introduces: [] } : null);
async function getRecipe(id) {
  if (S.recipes.has(id)) return S.recipes.get(id);
  const r = await loadRecipe(id);
  if (r && !r.id) r.id = id;
  S.recipes.set(id, r);
  return r;
}

// Height maps derived from the level's generated textures (assets/levels/<id>/relief.json): the
// generator turns painted cracks and stones into real geometry. Missing file = plain noise relief.
async function getRelief(id) {
  if (S.reliefs.has(id)) return S.reliefs.get(id);
  let rel = null;
  try { if (typeof LG.loadRelief === 'function') rel = (await LG.loadRelief(id)) || null; } catch { rel = null; }
  if (rel && rel.sculpt) { const r = await getRecipe(id).catch(() => null), f = r && r.theme && r.theme.textures && r.theme.textures.floor; if (f) rel.sculpt.fine = await loadSculpt(f); }
  S.reliefs.set(id, rel);
  return rel;
}

// The stage hangs under the title exactly as it is played; only the seed differs.
async function previewLevel(id, seed = 1) {
  const token = ++S.previewToken;
  try {
    const r = await getRecipe(id);
    const level = buildLevel(r, seed, { relief: await getRelief(id) });
    if (token !== S.previewToken || S.screen !== 'title') return;
    game.load(level);
    game.setIdle();
    game.fadeIn(260);
    if (game.texReady) await Promise.race([game.texReady.catch(() => {}), wait(4000)]);
  } catch (e) { console.warn('[headfirst] preview failed', e); }
}
function schedulePreview(id) {
  clearTimeout(S.previewTimer);
  if (game.level && game.level.id === id && game.mode === 'idle') return;
  S.previewTimer = setTimeout(() => { if (S.screen === 'title') previewLevel(id); }, 90);
}

// runMode: 'new' starts a run record (lobby, Play again), 'next' continues it, 'retry' replays a stage.
async function startLevel(levelId, seed, startAt, runMode = 'new') {
  const token = ++S.loadToken;
  S.previewToken++; clearTimeout(S.previewTimer);
  // From the title the drop goes down through the name first. Pointer lock is asked for inside the click.
  if (S.screen === 'title') {
    lockPointer();
    ui.openSheet('');
    document.body.classList.add('falling');
    await sign.fall();
    if (token !== S.loadToken) return;
  }
  // Close the stage being left: anyone still falling is carried along and counts as not landed.
  snapshotStage();
  if (runMode === 'new' || !S.run) S.run = { startIndex: Math.max(0, stageIndex(levelId)), stages: {} };
  S.inter = { ready: new Set(), deadline: null };
  clearTimeout(S.autoTimer); clearTimeout(S.resTimer);
  // Alone, one landing runs on into the next fall (DEPTH.md 40): no deck, unless the stage has a trial to read up on first.
  const ahead = stageOf(stageIndex(levelId), levelId);
  const straight = runMode === 'next' && !S.net && !game.autopilot && !!ahead && !(ahead.brief || []).some((b) => b.chip && b.id !== 'goal');
  const tips = straight ? (ahead.brief || []).filter((b) => b.id !== 'goal').map((b) => b.tip) : [];
  const cardAt = Date.now();
  const cached = S.recipes.get(levelId);
  const ldOpts = (r) => ({ title: (r && r.name) || levelId, art: r && r.theme && r.theme.textures && r.theme.textures.wall, seed });
  const line = tips.length ? `new: ${tips.join('. ')}` : 'building the shaft';
  S.nameUntil = 0;
  ui.loading(true, line, ldOpts(cached));
  ui.setPause(false);
  setPrompt(null);
  S.zone = null; S.zoneSeen = false; S.deadUntil = 0;
  S.keys = null; S.keysHint = 0; S.keysHintUntil = 0; S.keysOpenUntil = 0; S.mirror = false; S.mirrorBackUntil = 0; S.cueKey = ''; S.speedMode = ''; S.briefAt = null; S.briefDone = false;
  trailsForStage(levelId, seed);
  lockPointer();          // still inside the click gesture for solo/host starts
  try {
    await nextFrame();
    const r = await getRecipe(levelId);
    if (r !== cached) ui.loading(true, line, ldOpts(r));
    const level = buildLevel(r, seed, { relief: await getRelief(levelId) });
    game.load(level);
    if (typeof game.setExitLabel === 'function') {
      const i = stageIndex(levelId);
      try { game.setExitLabel(i >= 0 && i === lineOf(levelId).length - 1 ? 'finish >' : 'next stage >'); } catch { /* */ }
    }
    // wait for wall/blocks/floor textures (4 s fallback) so the level never pops in half-dressed
    const tex = game.texReady || game.texturesReady;
    if (tex && typeof tex.then === 'function') await Promise.race([tex.catch(() => {}), wait(4000)]);
    if (token !== S.loadToken) return;   // a newer start superseded this one
    if (straight) await wait(Math.max(0, (tips.length ? 1700 : 1000) - (Date.now() - cardAt)));      // long enough to read the card
    if (token !== S.loadToken) return;
    S.current = { levelId, seed, name: level.name || r.name || levelId };
    S.selected = levelId;
    S.layout = TR.layoutKey(level);
    checkTrails();
    resetScores();
    ui.loading(false);
    setScreen('hud');
    const gated = !!S.net;      // multiplayer: host 3-2-1 keeps a barrier at the deck edge
    game.startRound(gated ? startAt : Date.now(), { gated });
    if (straight && game.dropIn()) { S.nameUntil = Date.now() + 2600; S.briefDone = true; }
    if (typeof game.fadeIn === 'function') game.fadeIn(700);
    lockPointer();
  } catch (e) {
    console.error(e);
    if (token !== S.loadToken) return;
    ui.loading(false);
    ui.toast('that stage did not build: ' + (e && e.message), 'bad');
    document.body.classList.remove('falling');
    showTitle();
  }
}

// The stage after the current one in manifest order, or null after the last (no wrap-around).
function nextLevelId() {
  const i = stageIndex();
  if (i < 0) return S.levels.length ? S.levels[0].id : null;
  const line = lineOf();
  return i + 1 < line.length ? line[i + 1].id : null;
}
function goNext() {
  const next = nextLevelId();
  if (!next) { openIntermission(); return; }   // past the last stage: the ending
  if (S.net) S.net.broadcast('next', {});
  hostStart(next, 'next');
}
function hostStart(levelId, runMode = 'new') {
  if (!levelId) return ui.toast('pick a stage first', 'bad');
  const seed = rndSeed();
  // three seconds of count, plus the fall through the name when the room starts from the title
  const startAt = Date.now() + (S.screen === 'title' ? 3700 : 3000);
  if (S.net) S.net.broadcast('start', { levelId, seed, startAt, run: runMode });
  startLevel(levelId, seed, startAt, runMode);
}

// ------------------------------------------------------------ run record
function snapshotStage() {
  if (!S.run || !S.current) return;
  const i = stageIndex();
  if (i < 0) return;
  const rec = { id: S.current.levelId, name: S.current.name, n: i + 1, players: {} };
  for (const p of players()) {
    const s = sc(p.id);
    rec.players[p.id] = { name: p.name, color: p.color, timeMs: s.timeMs, fallMs: s.fallMs, deaths: (p.isSelf ? game.deaths : s.deaths) | 0, landed: s.timeMs != null };
  }
  // keep players who left mid-run in the record
  const old = S.run.stages[i];
  if (old && old.id === rec.id) for (const [id, r] of Object.entries(old.players)) if (!rec.players[id]) rec.players[id] = r;
  S.run.stages[i] = rec;
}

// ------------------------------------------------------------ intermission and ending
// docs/DEPTH.md sections 21 and 22. Opened by the exit tunnel or the results' primary action.
function openIntermission() {
  if (!S.current || S.screen === 'inter' || !inGame()) return;
  snapshotStage();
  game.unlockPointer();
  setScreen('inter');
  const end = !nextLevelId() && (bonusOf() || {}).ending;       // a holiday stage ends on a picture of its own
  if (end) {
    ui.bigText('');
    game.setPostcard(end);
    sign.call(end.word, 'holiday', Infinity);
    for (const p of game.parts || []) if (p.jingle) p.jingle(game.sfx);
  }
  renderInter();
  clearTimeout(S.autoTimer);
  // Autopilot chains stages without a human; never past the ending.
  if (game.autopilot && nextLevelId()) {
    S.autoTimer = setTimeout(() => {
      if (S.screen !== 'inter' || !game.autopilot) return;
      if (!S.net) goNext(); else setReady(true);
    }, 1500);
  }
}
// After a holiday stage: the first stage of the ladder you have not landed yet, or the first one again.
function stageAhead() {
  const i = Math.max(0, S.levels.findIndex((l) => bestOf(l.id) == null)), l = S.levels[i];
  return l ? { id: l.id, n: i + 1, name: l.name } : null;
}
async function copyText(text) {
  // Safari only copies inside the press, so it is handed the promise there and then
  try {
    if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': Promise.resolve(text).then((t) => new Blob([t], { type: 'text/plain' })) })]);
      return true;
    }
  } catch { /* the older ways below */ }
  const t = await text;
  try { await navigator.clipboard.writeText(t); return true; } catch { /* */ }
  const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* */ }
  a.remove(); return ok;
}
// The phone's own share sheet where there is one, the clipboard everywhere else.
async function send(text, url, said) {
  if (S.touch && navigator.share) { try { await navigator.share({ text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  ui.toast(await copyText(text ? `${text} ${url}` : url) ? said : `copy this: ${url}`, 'good');
}
function shareStage() {
  const b = bonusOf(), me = sc(myId());
  if (!b) return;
  const url = location.origin + HOME + (b.slug || `?level=${b.id}`);
  send(me.timeMs != null ? `i landed ${b.name.toLowerCase()} in ${fmtTime(me.timeMs)}. beat that:` : `try ${b.name.toLowerCase()}:`, url, 'copied. paste it to a friend');
}
const roomLink = () => (S.net && S.net.roomCode ? `${location.origin}${HOME}?room=${S.net.roomCode}` : '');
// One press: opens the room and copies its link. In a room it is the link again.
async function invite() {
  if (S.net) { if (roomLink()) send('', roomLink(), 'link copied. send it to your friends'); return; }
  const link = openNet('host').then(() => { const l = roomLink(); if (!l) throw new Error('no room'); return l; });
  link.catch(() => {});
  const ok = await copyText(link).catch(() => false);
  if (roomLink()) ui.toast(ok ? 'link copied. send it to your friends' : 'the room is open. copy the link and send it', 'good');
}
function leaveToLobby() {
  if (S.net && S.net.isHost) S.net.broadcast('lobby', { levelId: S.selected });
  showTitle();
}
function runTotals() {
  const stages = Object.keys(S.run ? S.run.stages : {}).map(Number).sort((a, b) => a - b).map((i) => S.run.stages[i]);
  const per = new Map();
  for (const st of stages) {
    for (const [id, r] of Object.entries(st.players)) {
      const t = per.get(id) || { name: r.name, color: r.color, totalMs: 0, deaths: 0, landed: 0, self: id === myId() };
      t.deaths += r.deaths | 0;
      if (r.landed) { t.landed++; t.totalMs += r.timeMs; }
      per.set(id, t);
    }
  }
  return { stages, per };
}
// My landed stages of this run before the one being played: the HUD adds the running clock to it. null on the first stage,
// where the total would only repeat the clock.
function totalBefore() {
  const at = stageIndex(), me = myId();
  let ms = null;
  for (const [i, st] of Object.entries(S.run ? S.run.stages : {})) {
    const r = st.players[me];
    if (+i !== at && r && r.landed) ms = (ms || 0) + r.timeMs;
  }
  return ms;
}
const totalWith = (ms) => { const b = totalBefore(); return b == null || ms == null ? null : b + ms; };
function renderInter() {
  if (S.screen !== 'inter') return;
  snapshotStage();
  const i = stageIndex();
  const line = lineOf(), N = line.length, bonus = bonusOf();
  const nextId = nextLevelId();
  const me = myId();
  const { stages, per } = runTotals();
  const mine = (idx) => S.run && S.run.stages[idx] && S.run.stages[idx].players[me];
  const ladder = line.map((l, k) => {
    const st = stageOf(k), r = mine(k);
    return { n: k + 1, tag: bonus ? bonus.tag : '', name: st.name, difficulty: st.difficulty, state: k < i ? 'done' : k === i ? 'current' : 'todo',
      played: !!r, landed: !!(r && r.landed), timeMs: r ? r.timeMs : null, deaths: r ? r.deaths : 0, medal: r && r.landed ? medalOf(r.fallMs, depthOf(l.id)) : '' };
  });
  const lead = !S.net || S.net.isHost;
  const on = {
    continue: () => goNext(),
    ready: () => setReady(true),
    unready: () => setReady(false),
    startNow: () => { if (S.net && S.net.isHost) hostStartNext(); },
    retry: () => retrySolo(),
    lobby: () => leaveToLobby(),
    playAgain: () => { if (lead && line.length) hostStart(line[0].id, 'new'); },
    playOn: () => { const st = stageAhead(); if (lead && st) hostStart(st.id, 'new'); },
    look: () => { setScreen('results'); renderResults(); lockPointer(); },
    share: () => shareStage(),
  };
  if (!nextId) {
    const self = per.get(me) || { totalMs: 0, deaths: 0, landed: 0 };
    const first = stages.length ? stages[0].n : 1, last = stages.length ? stages[stages.length - 1].n : N;
    const covered = bonus ? bonus.name : first === 1 && last === N && stages.length === N ? `all ${N} stages`
      : first === last ? `stage ${first} of ${N}` : `stages ${first} to ${last} of ${N}`;
    const ranking = [...per.values()].sort((a, b) => b.landed - a.landed || a.totalMs - b.totalMs);
    ui.renderIntermission({ kind: 'end', solo: !S.net, isHost: lead, ladder, on,
      end: { covered, holiday: bonus && bonus.ending ? { word: bonus.ending.word, line: bonus.ending.line, medal: medalOf(sc(me).fallMs, depthOf(bonus.id)), best: S.best, next: stageAhead() } : null, totalMs: self.totalMs, totalDeaths: self.deaths, landed: self.landed, played: stages.length, ranking } });
    return;
  }
  const cur = mine(i) || {};
  const ni = stageIndex(nextId), nx = stageOf(ni);
  const party = players().map((p) => ({ name: p.name, color: p.color, self: p.isSelf,
    status: S.inter.ready.has(p.id) ? 'ready' : sc(p.id).timeMs != null ? 'landed' : 'falling' }));
  ui.renderIntermission({
    kind: 'inter', solo: !S.net, isHost: lead, on, ladder,
    stage: { n: i + 1, N },
    me: { timeMs: cur.timeMs, totalMs: totalWith(cur.timeMs), deaths: cur.deaths | 0, landed: !!cur.landed },
    best: S.best,
    next: { n: ni + 1, name: nx.name, difficulty: nx.difficulty, introduces: nx.introduces || [], brief: nx.brief || [] },
    party, ready: S.inter.ready.has(me), readyCount: party.filter((p) => p.status === 'ready').length, total: party.length,
    secondsLeft: S.inter.deadline ? (S.inter.deadline - Date.now()) / 1000 : null,
  });
}

// Multiplayer ready-up. The host is the authority: it collects `ready { ready }` from everyone and
// sends `intermission { ready: [ids], deadline }` on every change. The party moves on together when
// every connected player is ready, or 30 s after the first ready, or when the host presses Start now.
const READY_WINDOW_MS = 30000;
function setReady(v) {
  if (!S.net) return;
  if (v) S.inter.ready.add(myId()); else S.inter.ready.delete(myId());
  if (S.net.isHost) hostReadyChanged();
  else S.net.broadcast('ready', { ready: !!v });
  renderInter();
}
function hostReadyChanged() {
  if (!S.net || !S.net.isHost) return;
  const ids = new Set(players().map((p) => p.id));
  for (const id of [...S.inter.ready]) if (!ids.has(id)) S.inter.ready.delete(id);
  if (S.inter.ready.size && S.inter.deadline == null) S.inter.deadline = Date.now() + READY_WINDOW_MS;
  if (!S.inter.ready.size) S.inter.deadline = null;
  S.net.broadcast('intermission', { ready: [...S.inter.ready], deadline: S.inter.deadline });
  renderInter();
  hostCheckStart();
}
function hostCheckStart() {
  if (!S.net || !S.net.isHost || !inGame()) return;
  const all = players();
  const everyone = all.length > 0 && all.every((p) => S.inter.ready.has(p.id));
  const timeUp = S.inter.deadline != null && Date.now() >= S.inter.deadline;
  if (everyone || timeUp) hostStartNext();
}
function hostStartNext() {
  if (!S.net || !S.net.isHost) return;
  S.inter = { ready: new Set(), deadline: null };
  if (nextLevelId()) goNext();
}
setInterval(() => {
  if (S.net && S.net.isHost && S.inter.deadline != null) hostCheckStart();
  if (S.screen === 'inter' && S.net) renderInter();   // live countdown and party status
}, 250);

// -------------------------------------------------------------- screens
// One title, alone or in a room (docs/BRAND.md): the stage with the name hanging in it.
function showTitle() {
  game.unlockPointer();
  if (S.screen !== 'title') {
    game.setIdle();
    setScreen('title');
    if (S.selected) schedulePreview(S.selected);
  }
  renderTitle();
}
function saveName(n) {
  S.name = (n || '').slice(0, 16) || S.name;
  try { localStorage.setItem('headfirst.name', S.name); } catch { /* */ }
  renderTitle();
}
// Two records per stage: the quickest single fall (best: what the medal goes by) and the quickest stage, splats and all (stage).
const bestOf = (id, kind = 'stage') => { try { const v = parseFloat(localStorage.getItem(`headfirst.${kind}.${id}`)); return Number.isFinite(v) ? v : null; } catch { return null; } };
// read from the address as it is now: leaving a room clears it
const inviteCode = () => (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
function pickStage(id) {
  if (!isHost()) return;
  S.selected = id;
  if (S.net) S.net.broadcast('lobby', { levelId: id });
  renderTitle();
  schedulePreview(id);
}
function renderTitle() {
  if (S.screen !== 'title') return;
  const host = isHost(), all = players(), lead = all.find((p) => p.isHost);
  ui.renderTitle({
    name: S.name,
    canPick: host && !S.opening, canStart: host && !S.opening && S.levels.length > 0, opening: !!S.opening,
    selected: S.selected,
    N: S.levels.length,
    stages: [...S.bonus, ...S.levels].map((l) => { const i = S.levels.indexOf(l), st = stageOf(i, l.id); return { id: l.id, n: i + 1, tag: st.tag || '', note: st.note || '', until: st.until || '', name: st.name, difficulty: st.difficulty, bestMs: bestOf(l.id), medal: medalOf(bestOf(l.id, 'best'), depthOf(l.id)) }; }),
    invite: S.net ? '' : inviteCode(),
    room: S.net && S.net.roomCode && !S.opening ? { code: S.net.roomCode, players: all, isHost: host, hostName: lead ? lead.name : '' } : null,
    on: {
      drop: () => { if (S.screen === 'title' && !document.body.classList.contains('falling')) hostStart(S.selected); },
      pick: pickStage,
      name: (n) => saveName(n),
      invite: () => invite(),
      alone: () => { ui.menuError(''); try { history.replaceState(null, '', HOME); } catch { /* */ } renderTitle(); },
      join: (code) => openNet('join', code),
      leave: () => leaveRoom(),
    },
  });
}

function resultRows() {
  const rows = [];
  for (const p of players()) {
    const s = sc(p.id);
    const self = p.isSelf;
    const y = self ? game.pos.y : s.y;
    rows.push({ name: p.name, color: p.color, deaths: s.deaths, timeMs: s.timeMs, self, progress: y == null ? 0 : game.progress(y) });
  }
  rows.sort((a, b) => (a.timeMs == null) - (b.timeMs == null) || (a.timeMs != null ? a.timeMs - b.timeMs : b.progress - a.progress));
  return rows;
}
// Results are a non-blocking docked card over the live HUD: the pointer stays locked and the
// player keeps walking around the floor.
function showResults() {
  if (S.touch && innerHeight > innerWidth && game._exitSign) game._exitSign.visible = false;   // upright phone: the sign would sit on the clock, and the button says the same
  if (!isLanded() || S.screen !== 'hud') return;
  setScreen('results');
  renderResults();
}
function renderResults() {
  if (S.screen !== 'results') return;
  const me = sc(myId()), H = S.current ? depthOf(S.current.levelId) : 0;
  const nextId = nextLevelId(), ni = nextId ? stageIndex(nextId) : -1, nx = nextId && !S.net ? stageOf(ni) : null;
  ui.renderResults({
    levelName: S.current ? S.current.name : '',
    rows: resultRows(),
    myTime: me.timeMs, myDeaths: me.deaths, myTotal: totalWith(me.timeMs),
    myFall: me.fallMs,
    solo: !S.net,
    best: S.best,
    canAdvance: true,              // everyone may open the intermission; the host still leads the room
    canLobby: isHost(),
    nextLabel: nextLevelId() ? 'next stage' : 'finish',
    onNext: () => moveOn(),
    onLobby: () => leaveToLobby(),
    onRetry: () => { game.restart(); if (!game.retryOnDeck) game.dropIn(); lockPointer(); },      // landed: the same shaft, straight back in
    followed: S.followed,
    medalNow: medalOf(me.fallMs, H), medalNext: nextMedal(me.fallMs, H), near: S.near || 0,
    next: nx ? { n: ni + 1, name: nx.name, difficulty: nx.difficulty } : null,
  });
}
// Landed and ready for more. Alone the next stage simply starts; a room meets between stages first, and the last stage
// opens the ending.
function moveOn() {
  if (S.net || game.autopilot || !nextLevelId()) openIntermission();
  else if (inGame() && S.screen !== 'inter') { snapshotStage(); goNext(); }
}
// Personal bests per level id (any seed), kept in localStorage. Autopilot runs never set one. What is shown is the stage's.
function recordBest(timeMs, fallMs) {
  if (!S.current || !Number.isFinite(timeMs)) return null;
  const id = S.current.levelId;
  const put = (kind, ms) => {
    const prevMs = bestOf(id, kind), better = Number.isFinite(ms) && (prevMs == null || ms < prevMs);
    if (better && !game.autopilot) { try { localStorage.setItem(`headfirst.${kind}.${id}`, String(Math.round(ms))); } catch { /* */ } }
    return { prevMs, isNew: better && prevMs != null };
  };
  put('best', fallMs);
  return put('stage', timeMs);
}
function retrySolo() {
  if (S.net || !S.current) return;
  startLevel(S.current.levelId, S.current.seed, Date.now(), 'retry');
}

// ------------------------------------------------------------ volume
// 0..10 blocks, kept between visits. It starts at 6: the top is as loud as the game used to be.
const VOL_KEY = 'headfirst.volume', VOL_START = 6;
function setVol(v, save = true) {
  ui.setVol(v);
  if (ui.vol) S.volOn = ui.vol;        // what "m" goes back to
  game.sfx.setVolume(ui.vol / VOL_MAX);
  if (save) { try { localStorage.setItem(VOL_KEY, String(ui.vol)); } catch { /* */ } }
}
{
  let v = null;
  try { v = localStorage.getItem(VOL_KEY); } catch { /* */ }
  S.volOn = VOL_START;
  setVol(v != null && v !== '' && Number.isFinite(+v) ? +v : VOL_START, false);
}
ui.onVol = (v) => { setVol(v); game.sfx.blip(); };   // the blip lets you hear the new level
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const a = document.activeElement; if (a && a.matches('input:not([type="range"]), textarea, select')) return;
  setVol(ui.vol ? 0 : S.volOn);
  if (!ui.pauseVisible && ui.sheet !== 'sound') ui.toast(ui.vol ? 'sound on' : 'sound off');
});

// ------------------------------------------------------------ pause
function showPause() {
  game.setPaused(!S.net);
  ui.setPause(true, {
    solo: !S.net,
    onResume: () => { ui.setPause(false); game.setPaused(false); lockPointer(); },
    onRestart: () => {
      // like R: the same stage from the top, and the clock runs on
      ui.setPause(false); game.setPaused(false); game.restart(); lockPointer();
    },
    onLeave: () => {
      ui.setPause(false); game.setPaused(false);
      if (S.net) leaveRoom(); else showTitle();
    },
  });
}
game.on('lock', (locked) => {
  if (locked) { if (ui.pauseVisible) { ui.setPause(false); game.setPaused(false); } return; }
  if (S.screen === 'hud' && isRacing() && S.hadLock) showPause();
});
game.on('lock', (locked) => { if (locked) S.hadLock = true; });
// The page is embedded somewhere that refuses mouse capture: the engine follows the free mouse instead.
game.on('lookFallback', () => S.touch || ui.toast('this window blocks mouse capture. move the mouse over the game to look.'));
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' || S.screen !== 'hud' || game.locked) return;
  if (ui.pauseVisible) { ui.setPause(false); game.setPaused(false); lockPointer(); }
  else if (isRacing()) showPause();
});
game.canvas.addEventListener('click', () => {
  if (inGame() && !game.locked && !ui.pauseVisible) lockPointer();
});

// ------------------------------------------------------------ game events
game.on('countdown', (n) => ui.bigText(String(n)));
game.on('go', () => ui.bigText('go', 'drop'));          // multiplayer gate opened
// Left the deck: timer running. The very first fall (per browser) teaches brake and dive, once.
game.on('drop', () => {
  setPrompt(null); ui.near(0);
  if (S.keysHint === 0 && keysNeed()) { S.keysHint = 1; S.keysHintUntil = Date.now() + 4500; }
  let seen = false;
  try { seen = localStorage.getItem('headfirst.fallHint') === '1'; } catch { /* */ }
  if (seen) return;
  S.fallHintUntil = Date.now() + 4500;
  if (!game.autopilot) { try { localStorage.setItem('headfirst.fallHint', '1'); } catch { /* */ } }
});
game.on('near', ({ n }) => { if (!game.autopilot) ui.near(n); });
game.on('zone', (z) => { S.zoneSeen = true; S.zone = z || null; });

// ---- round 6 mechanics (docs/DEPTH.md 28 to 32). Each one only shows when its event or field exists.
// Keys: the engine sends { have, need } at level start and on every change; before that, the level's own list.
function keysNow() {
  if (S.keys) return S.keys;
  const L = game.level;
  return L && Array.isArray(L.keys) && L.keys.length ? { have: 0, need: L.keys.length } : null;
}
const keysNeed = () => { const k = keysNow(); return k ? Math.max(0, +k.need || 0) : 0; };
game.on('keys', (k) => {
  const prev = S.keys;
  S.keys = k && Number.isFinite(+k.need) ? { have: Math.max(0, +k.have || 0), need: Math.max(0, +k.need) } : null;
  const open = (x) => x && x.need > 0 && x.have >= x.need;
  if (open(S.keys) && prev && !open(prev)) S.keysOpenUntil = Date.now() + 4000;
});
game.on('mirror', (on) => {
  const was = S.mirror;
  S.mirror = !!on;
  // left the band alive: say so (a death or a landing also ends it, quietly)
  S.mirrorBackUntil = was && !on && game.mode === 'playing' && !S.deadUntil ? Date.now() + 2000 : 0;
  if (S.mirrorBackUntil) tick(660, 0.3);
});
function tick(f, d = 0.08) { try { if (game.sfx) game.sfx.tone(f, d, 'triangle', 0.14); } catch { /* no audio yet */ } }
// Flipped steering (DEPTH.md 34): count in, hold, count out, then say it is over.
function flipNow() {
  const c = typeof game.mirrorCue === 'function' ? game.mirrorCue() : S.mirror ? { phase: 'on' } : null;      // always asked, so it forgets a life that is over
  if (game.mode !== 'playing' || S.deadUntil) { S.cueKey = ''; return null; }
  const key = c && c.phase !== 'on' ? c.phase + c.seconds : '';
  if (key && key !== S.cueKey) tick((c.phase === 'soon' ? 440 : 560) + (3 - c.seconds) * 90, 0.14);
  S.cueKey = key;
  // the end of one flip is always said for a second, even when the next count-in is already due (a dive)
  if (c && !(c.phase === 'soon' && S.mirrorBackUntil - Date.now() > 1000)) return c;
  return Date.now() < S.mirrorBackUntil ? { phase: 'back' } : null;
}
game.on('speedMode', (m) => { S.speedMode = String(m || ''); });
// The lethal ceiling (section 32): where it is on the depth rail and how far above the player.
function ceilingNow() {
  const cy = game.ceilingY;
  if (typeof cy !== 'number' || !Number.isFinite(cy) || !game.level) return null;
  const live = game.mode === 'playing' && !S.deadUntil;
  return { progress: game.progress(cy), gap: live ? cy - game.pos.y : null };
}
// The line under 'splat' for deaths worth explaining. keys: { have, need } at the moment of death, or null.
function deathLine(cause, keys) {
  const left = keys ? Math.max(0, keys.need - keys.have) : 0;
  const missing = `${left} key${left === 1 ? '' : 's'} missing`;
  if (cause === 'lid') return `the pool was locked: ${missing}`;
  if (cause === 'floor') return !keys ? 'you missed the pool' : left ? `you missed the pool, ${missing}` : 'the pool was open, but you landed beside it';
  if (cause === 'slab') return 'solid glass: aim for the ring';
  if (cause === 'ceiling') return 'caught by the ceiling';
  return '';
}
// With the engine's death cam (docs/DEPTH.md section 18) 'Splat' sits over the third-person shot:
// the prompt and crosshair stay out of it until 'respawn' (or the cam length, for older engines).
function setDead(on) {
  S.deadUntil = on ? Date.now() + (Number.isFinite(game.deathCamMs) ? game.deathCamMs : 900) + 400 : 0;
  document.body.classList.toggle('dead', !!on);
  if (on) setPrompt(null);
}
game.on('death', ({ deaths, manual, cause, keys } = {}) => {
  sc(myId()).deaths = deaths;
  S.mirror = false; S.mirrorBackUntil = 0;
  if (!manual) { ui.flash('death'); ui.bigText('splat', 'splat', deathLine(cause, keys)); setDead(true); }
  if (S.net) S.net.broadcast('died', { deaths });
});
game.on('respawn', () => { setDead(false); S.mirror = false; S.mirrorBackUntil = 0; });
game.on('finish', ({ timeMs, deaths, fallMs }) => {
  const on = S.trailOn && S.trails.get(S.trailOn);
  S.followed = on ? on.name : '';       // a landing made with a trail counts like any other, and says so
  const me = sc(myId());
  me.timeMs = timeMs; me.deaths = deaths; me.fallMs = fallMs;
  S.best = recordBest(timeMs, fallMs);
  ui.flash('finish');
  ui.bigText('landed', 'finish');   // the time itself stays in the top-left block, shown once
  if (S.net) S.net.broadcast('finished', { timeMs, deaths });
  S.near = game.nearN | 0;
  clearTimeout(S.resTimer);
  S.resTimer = setTimeout(() => {              // after the splash settles; never unlocks the pointer
    showResults();
    // alone on a holiday stage: a moment to see where you landed, then its ending. A room keeps its standings until someone moves on.
    if (!S.net && !game.autopilot && (bonusOf() || {}).ending) S.resTimer = setTimeout(() => { if (S.screen === 'results' && isLanded()) openIntermission(); }, 2200);
  }, 900);
});
// Walked into the exit tunnel ('exit' in the newer engine, 'portal' in the older one): the
// intermission (or, after the last stage, the ending) opens instead of loading the next stage.
function onExit() {
  const now = Date.now();
  if (now - S.exitAt < 1500) return;
  S.exitAt = now;
  moveOn();
}
game.on('exit', onExit);
game.on('portal', onExit);
// game.restart() while landed already puts the player back on the deck and says so with
// { handled: true }; only rebuild the level for the older unhandled form.
game.on('restartRequest', (e) => {
  if (e && e.handled) {
    // R after landing (solo) is a fresh attempt on the deck: put the result away with it.
    if (!S.net) { const me = sc(myId()); me.timeMs = null; me.fallMs = null; me.deaths = 0; S.best = null; }
    if (!S.net && (S.screen === 'results' || S.screen === 'inter')) {
      const wasInter = S.screen === 'inter';
      clearTimeout(S.autoTimer);
      setScreen('hud');
      if (wasInter) lockPointer();
    }
    return;
  }
  if (!S.net && inGame()) retrySolo();
});

// ------------------------------------------------------------ friend trails (docs/DEPTH.md 39)
// A new stage: only packets that may be for it are kept, nothing is followed. The same stage again (solo "again") keeps
// the trails and the one you follow: it stays on through retries.
function trailsForStage(levelId, seed) {
  const same = S.current && S.current.levelId === levelId && S.current.seed === seed;
  S.followed = ''; S.layout = '';
  S.keepTrail = same ? S.trailOn : null;
  if (game.trailFx) game.trailFx.set(null);
  if (same) return;
  for (const [id, d] of [...S.trailIn]) if (d.lv !== levelId || d.seed !== (seed | 0)) S.trailIn.delete(id);
  S.trails.clear(); S.myTrail = null; S.trailOn = null;
}
const trailWant = () => (S.current && game.level && S.layout ? { lv: S.current.levelId, seed: S.current.seed | 0, lay: S.layout, W: game.level.W, H: game.level.H, D: game.level.D } : null);
// Checks what has arrived against the stage being played; adds your own best in solo.
function checkTrails() {
  const want = trailWant();
  if (!want) return;
  for (const [id, data] of S.trailIn) {
    const p = S.net && S.net.players.get(id);
    if (!p) { S.trailIn.delete(id); continue; }
    const r = TR.readPacket(data, want);
    if (!r) continue;
    S.trailIn.delete(id);
    const was = S.trails.get(id);
    S.trails.set(id, { id, name: p.name || 'friend', color: p.color, trail: r.trail, ms: r.ms });
    if (S.trailOn === id && was) setTrailOn(id);      // a newer line from the one you follow
  }
  if (!S.net && !S.trails.has('me')) {
    const pkt = TR.loadBest(want), r = pkt && TR.readPacket(pkt, want);
    if (r) S.trails.set('me', { id: 'me', name: 'your best', color: SOLO_COLOR, trail: r.trail, ms: r.ms, mine: true });
  }
  if (S.keepTrail) { const k = S.keepTrail; S.keepTrail = null; setTrailOn(S.trails.has(k) ? k : null); }
}
function dropTrail(id) { S.trailIn.delete(id); S.trails.delete(id); if (S.trailOn === id) setTrailOn(null); }
// The order the control steps through: friends as the room lists them, then your own best.
function trailList() {
  const out = [];
  for (const p of players()) if (!p.isSelf && S.trails.has(p.id)) out.push(S.trails.get(p.id));
  if (S.trails.has('me')) out.push(S.trails.get('me'));
  return out;
}
function setTrailOn(id) {
  const e = id && S.trails.get(id);
  S.trailOn = e ? id : null;
  game.retryOnDeck = !!e;       // a followed line has to be timed from the deck (its go and wait)
  if (game.trailFx) game.trailFx.set(e ? e.trail : null, e ? e.color : null);
}
function stepTrail() {
  if (!inGame() || isLanded() || S.screen === 'inter') return;
  const list = trailList();
  if (!list.length) return;
  const i = list.findIndex((e) => e.id === S.trailOn), nx = list[i + 1] || null;
  setTrailOn(nx ? nx.id : null);
}
const followName = (e) => (e.mine ? 'your best' : e.name);
// What the HUD shows: who you follow, and on the deck what the key does next and whether the line is open now.
function trailNow() {
  const list = trailList();
  if (!list.length || isLanded()) return null;
  const on = S.trailOn && S.trails.get(S.trailOn);
  const i = list.findIndex((e) => e.id === S.trailOn), nx = list[i + 1] || null;
  const show = game.mode === 'deck' && !S.deadUntil;
  return {
    following: on ? { name: followName(on), color: trailColor(on.color).css } : null,
    next: nx ? `follow ${followName(nx)}` : 'trail off', show,
    cue: on && show && game.trailFx ? game.trailFx.cue() : null,
    touch: nx ? { verb: 'follow', name: nx.mine ? 'best' : nx.name, color: trailColor(nx.color).css } : { verb: 'trail', name: 'off', color: '' },
  };
}
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyF' || e.repeat || !inGame() || ui.pauseVisible) return;
  const a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  stepTrail();
});
game.on('trailStep', () => stepTrail());
// Landed: the line is shared once (multiplayer) and, alone, kept when it is your best on this layout.
game.on('trail', ({ bytes, fallMs }) => {
  const want = trailWant();
  if (!want || !bytes) return;
  const pkt = TR.makePacket({ level: want.lv, seed: want.seed, layout: want.lay, timeMs: fallMs, bytes });
  if (S.net) {
    if (!S.myTrail) { S.myTrail = pkt; S.net.broadcast('trail', pkt); }
    return;
  }
  if (game.autopilot) return;            // like a personal best: the autopilot keeps nothing
  if (TR.storeBest(pkt)) {
    const r = TR.readPacket(pkt, want);
    if (r) { S.trails.set('me', { id: 'me', name: 'your best', color: SOLO_COLOR, trail: r.trail, ms: r.ms, mine: true }); if (S.trailOn === 'me') setTrailOn('me'); }
  }
});

function promptText() {
  if (!inGame() || !game.level || S.screen === 'inter') return null;
  if (S.deadUntil) return null;
  // multiplayer: the party is ready-ing up while this player is still on the way down
  if (S.net && S.inter.deadline != null && !isLanded()) {
    const s = Math.max(0, Math.ceil((S.inter.deadline - Date.now()) / 1000));
    return `the others move on in ${s} s`;
  }
  const now = Date.now();
  if (game.mode === 'playing' && now < S.keysOpenUntil) return 'that is every key. the pool is open: land in the blue light';
  // keys stages: once per load, on the deck and for the first seconds of the first drop
  if (S.keysHint === 1 && now >= S.keysHintUntil) S.keysHint = 2;
  if (S.keysHint < 2 && keysNeed() && !isLanded() && (S.keysHint === 1 || S.zone === 'deck' || (!S.zoneSeen && game.runStarted === false))) {
    const k = keysNow();
    if (!(k && k.have >= k.need) && !briefNow()) return 'collect every key to unlock the pool';
  }
  // back on the deck after a death: the keys went back too
  if (S.zone === 'deck' && game.deaths > 0 && keysNeed()) return `the keys are back in place. collect all ${keysNeed()} in one drop`;
  if (game.mode === 'playing' && now < (S.windHintUntil || 0)) return 'the wind is pushing you. steer against the arrow';
  if (game.mode === 'playing' && now < (S.fallHintUntil || 0)) return S.touch ? FALL_HINT_TOUCH : FALL_HINT;
  if (S.zoneSeen) {
    const z = S.zone;
    if (z === 'deck') return !S.touch ? 'walk into the hole to drop' : game.hatchOpen ? 'tap to jump in' : null;
    if (z === 'floor' || z === 'tunnel') return S.touch && S.screen === 'results' ? null : tunnelHint();
    return null;
  }
  // older engine (no 'zone' events): derive from mode / phase
  if (game.mode === 'playing' && game.runStarted === false && game.phase !== 'fall') return 'walk into the hole to drop';
  if (isLanded() && game.phase !== 'splash') return tunnelHint();
  return null;
}

// Wind: which way it carries you. The first gust of a visit also gets a line of text.
function windNow() {
  const w = game.mode === 'playing' && !S.deadUntil && typeof game.windCue === 'function' ? game.windCue() : null;
  if (w && w.now && !S.windHintUntil && !game.autopilot) S.windHintUntil = Date.now() + 3000;
  return w;
}

// The "How to beat it" card: on the deck until the first drop of a stage that has something to explain.
function briefNow() {
  if (game.mode !== 'deck' || game.deaths > 0 || game.autopilot || S.screen !== 'hud') return null;
  // a phone has no room for the card and the deck: the first steps put it away
  if (S.touch && game.level && game.level.spawn) {
    if (!S.briefAt) S.briefAt = { x: game.pos.x, z: game.pos.z };
    if (Math.hypot(game.pos.x - S.briefAt.x, game.pos.z - S.briefAt.z) > 0.8) S.briefDone = true;
  }
  if (S.briefDone) return null;
  const st = stageOf(stageIndex());
  return st && st.brief && st.brief.length ? st.brief : null;
}

let hudAcc = 0;
game.on('frame', (dt) => {
  if (!inGame() || !game.level) return;
  if (S.deadUntil && Date.now() > S.deadUntil) setDead(false);   // engines without 'respawn'
  if (S.screen === 'results') {
    hudAcc += dt;
    if (hudAcc > 0.5) { hudAcc = 0; renderResults(); }
  }
  const me = myId();
  const markers = [], scores = [];
  for (const p of players()) {
    const s = sc(p.id);
    const self = p.id === me;
    const y = self ? game.pos.y : s.y;
    const prog = s.timeMs != null ? 1 : y == null ? 0 : game.progress(y);
    if (!self) markers.push({ id: p.id, name: p.name, color: p.color, progress: prog });
    scores.push({ name: p.name, color: p.color, deaths: self ? game.deaths : s.deaths, timeMs: s.timeMs, progress: prog, self });
  }
  let hint = '';
  if (game.autopilot) hint = 'AUTOPILOT';
  else if (!S.touch && !game.locked && !game.lookFallback && !ui.pauseVisible) hint = 'click to look around';
  const si = stageIndex(), st = si >= 0 ? stageOf(si) : null;
  const tn = trailNow();
  ui.updateHud({
    stage: st ? { n: si + 1, N: lineOf().length, tag: st.tag || '', difficulty: st.difficulty } : null,
    levelName: S.current ? S.current.name : '',
    timeMs: game.timeMs, totalMs: totalWith(game.timeMs), deaths: game.deaths, progress: game.progress(),
    onDeck: game.mode === 'deck' || Date.now() < (S.nameUntil || 0),
    markers, scores, hint,
    keys: keysNow(), flip: flipNow(), wind: windNow(), brief: briefNow(), ceiling: ceilingNow(), speedMode: S.speedMode, trail: tn,
  });
  if (game.touchUi && game.touchUi.setTrail) game.touchUi.setTrail(tn ? tn.touch : null);
  setPrompt(promptText());
});

// ------------------------------------------------------------ net
setInterval(() => {
  if (S.net && game.level && inGame()) {
    try { S.net.sendState(game.getState()); } catch { /* */ }
  }
}, 66);

async function openNet(kind, code) {
  let NetCls;
  try { ({ Net: NetCls } = await import('./net.js')); }
  catch (e) { ui.menuError('friends are not available: ' + (e && e.message)); return; }
  let net;
  try { net = new NetCls(); } catch (e) { ui.menuError('friends are not available: ' + (e && e.message)); return; }
  S.net = net;
  S.prevPlayers = new Map();
  net.on('players', (list) => { if (S.net === net) onPlayers(list); });
  net.on('state', (s) => { if (S.net === net) onState(s); });
  net.on('msg', (m) => { if (S.net === net) onMsg(m); });
  net.on('closed', (info) => {
    if (S.net !== net) return;
    ui.toast('the room closed' + (info && info.reason ? `: ${info.reason}` : ''), 'bad');
    cleanupNet();
    showTitle();
  });
  net.on('error', (e) => { if (S.net === net) ui.toast(String((e && e.message) || e), 'bad'); });
  if (kind === 'host') { S.opening = true; renderTitle(); } else ui.loading(true, `joining ${code.toLowerCase()}`);
  try {
    if (kind === 'host') await net.host(S.name);
    else await net.join(code, S.name);
  } catch (e) {
    ui.loading(false); S.opening = false;
    if (S.net === net) S.net = null;
    try { net.leave(); } catch { /* */ }
    renderTitle();
    const gone = /not found/i.test((e && e.message) || '');
    ui.menuError(gone ? 'that room is closed. ask your friend for a new link' : (e && e.message) || String(e));
    if (ui.sheet) ui.toast((e && e.message) || String(e), 'bad');
    return;
  }
  ui.loading(false); S.opening = false;
  ui.menuError('');
  try { history.replaceState(null, '', `${HOME}?room=${net.roomCode}`); } catch { /* */ }
  if (S.screen === 'title') ui.openSheet('');
  showTitle();
  if (net.isHost && S.selected) net.broadcast('lobby', { levelId: S.selected });
}
function cleanupNet() {
  S.net = null;
  game.clearRemotes();
  S.trailIn.clear(); S.trails.clear(); S.myTrail = null; setTrailOn(null);
  S.scores.clear();
  try { history.replaceState(null, '', HOME); } catch { /* */ }
}
function leaveRoom() {
  const net = S.net;
  cleanupNet();
  try { net && net.leave(); } catch { /* */ }
  showTitle();
}

function onPlayers(list) {
  const arr = Array.isArray(list) ? list : [...S.net.players.values()];
  const now = new Map(arr.map((p) => [p.id, p]));
  for (const [id, p] of now) if (!S.prevPlayers.has(id) && S.prevPlayers.size && id !== myId()) ui.toast(`${p.name} joined`);
  for (const [id, p] of S.prevPlayers) if (!now.has(id)) { ui.toast(`${p.name} left`); game.removeRemote(id); S.scores.delete(id); dropTrail(id); }
  // someone new: the line this player landed on this stage, once more (a few KB), so a latecomer can follow it too
  if (S.myTrail && [...now.keys()].some((id) => !S.prevPlayers.has(id) && id !== myId())) S.net.broadcast('trail', S.myTrail);
  S.prevPlayers = now;
  for (const p of arr) { const s = sc(p.id); s.name = p.name; s.color = p.color; }
  for (const id of [...S.skins.keys()]) if (!now.has(id)) S.skins.delete(id);
  if (S.net.isHost && S.screen === 'title' && S.selected) S.net.broadcast('lobby', { levelId: S.selected });
  if (S.skin) S.net.broadcast('skin', { skin: S.skin });   // newcomers learn everyone's skin
  if (S.net.isHost && (S.inter.ready.size || S.inter.deadline != null)) hostReadyChanged();
  renderTitle();
  renderResults();
  renderInter();
}
function onState(s) {
  if (!s || s.id == null || s.id === myId()) return;
  const p = S.net.players.get(s.id);
  if (!p) return;
  if (game.level && game.mode !== 'idle') game.updateRemote(s.id, s, p);
  const r = sc(s.id); r.y = +s.y;
  if (s.skin && S.skins.get(s.id) !== s.skin) { S.skins.set(s.id, String(s.skin)); renderTitle(); }
}
function onMsg({ from, type, data }) {
  data = data || {};
  const p = S.net.players.get(from);
  const name = p ? p.name : 'someone';
  switch (type) {
    case 'lobby':
      if (data.levelId) S.selected = data.levelId;
      if (inGame()) showTitle();
      else { renderTitle(); if (S.screen === 'title' && S.selected) schedulePreview(S.selected); }
      break;
    case 'start':
      if (data.levelId) startLevel(data.levelId, data.seed | 0, +data.startAt || Date.now() + 2000, data.run || 'new');
      break;
    case 'skin':
      if (data.skin) { S.skins.set(from, String(data.skin)); renderTitle(); }
      break;
    case 'ready':   // client -> all; only the host acts on it
      if (S.net.isHost) {
        if (data.ready) S.inter.ready.add(from); else S.inter.ready.delete(from);
        if (data.ready) ui.toast(`${name} is ready`);
        hostReadyChanged();
      }
      break;
    case 'intermission':   // host -> all
      if (!S.net.isHost) {
        S.inter.ready = new Set(Array.isArray(data.ready) ? data.ready : []);
        S.inter.deadline = Number.isFinite(+data.deadline) && data.deadline ? +data.deadline : null;
        renderInter();
      }
      break;
    case 'died': sc(from).deaths = data.deaths | 0; break;
    case 'finished': {
      const s = sc(from); s.timeMs = +data.timeMs; s.deaths = data.deaths | 0;
      ui.toast(`${name} landed in ${fmtTime(+data.timeMs)}`, 'good');
      renderResults();
      break;
    }
    case 'next': ui.toast('on to the next stage'); break;
    case 'trail':   // docs/DEPTH.md 39: untrusted until checked against the stage (checkTrails)
      if (data && typeof data === 'object' && typeof data.d === 'string' && data.d.length <= TR.MAX_B64) { S.trailIn.set(from, data); checkTrails(); }
      break;
    default: break;
  }
}

// ------------------------------------------------------------ skins
// src/characters.js is the engine half (docs/DEPTH.md section 17). Probe it first so a missing
// module only hides the picker; then apply the saved skin with game.setSkin when the engine has it.
function applySkin() {
  if (S.skin && typeof game.setSkin === 'function') { try { game.setSkin(S.skin); } catch (e) { console.warn('[headfirst] setSkin failed', e); } }
}
function pickSkin(id) {
  S.skin = id;
  try { localStorage.setItem('headfirst.skin', id); } catch { /* */ }
  applySkin();
  if (S.net) { S.skins.set(myId(), id); S.net.broadcast('skin', { skin: id }); }
  renderTitle();
}
async function loadSkins() {
  let stored = '';
  try { stored = localStorage.getItem('headfirst.skin') || ''; } catch { /* */ }
  let mod = null;
  try {
    const probe = await fetch(new URL('./characters.js', import.meta.url), { method: 'HEAD', cache: 'no-store' });
    if (probe.ok) mod = await import('./characters.js');
  } catch (e) { console.warn('[headfirst] characters module unavailable', e); mod = null; }
  const skins = mod && Array.isArray(mod.SKINS) ? mod.SKINS : [];
  if (!skins.length || typeof mod.drawSkin2D !== 'function') { ui.setSkinKit(null); return; }
  const ok = (id) => skins.some((s) => s.id === id);
  S.skin = ok(stored) ? stored : ok(mod.DEFAULT_SKIN) ? mod.DEFAULT_SKIN : skins[0].id;
  ui.setSkinKit({ skins, draw: mod.drawSkin2D }, S.skin, pickSkin);
  applySkin();
}

// ------------------------------------------------------------ boot
(async function boot() {
  // start from a coarse pointer (a phone shows touch wording before its first tap); the engine corrects it
  if (coarse.matches && typeof game._setTouch === 'function') game._setTouch(true);   // a phone is a phone before its first tap, so that tap already jumps in
  setTouch((engineTouch() && game.touch) || coarse.matches);
  ui.loading(true, 'loading');
  await Promise.all([loadLevels(), loadSkins(), fontReady()]);
  if (params.get('solo') === '1') {
    const id = params.get('level') || S.selected;
    const seed = params.has('seed') ? (parseInt(params.get('seed'), 10) | 0) : rndSeed();
    if (id) { startLevel(id, seed, Date.now()); return; }
  }
  // a shared link opens the title on its stage; in its season a holiday stage is the front page
  const front = S.bonus.find((b) => b.until);
  if ([...S.levels, ...S.bonus].some((l) => l.id === ASKED)) S.selected = ASKED;
  else if (front) S.selected = front.id;
  setScreen('title');
  renderTitle();
  if (S.selected) await previewLevel(S.selected);
  ui.loading(false);
})();
