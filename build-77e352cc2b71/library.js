// Headfirst asset library page: reads assets/library/index.json (written by `node tools/library.mjs scan`).
const SLOT_ORDER = ['wall', 'blocks', 'floor', 'music', 'relief', 'model'];
const SLOT_LABEL = { model: 'Models' };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const state = { slot: 'all', tags: new Set(), q: '', retired: false };
let index = null;

function slotOf(a) { return a.kind === 'relief' ? 'relief' : a.kind === 'model' ? 'model' : a.slot; }
const isCode = (a) => a.provenance?.via === 'code';
const blocks = (n) => String(n);

function srcTag(source) {
  if (!source || source === 'unrecorded') return '';
  if (source.startsWith('run-log')) return '<span class="src logged" title="' + esc(source) + '">logged</span>';
  if (source === 'reported') return '<span class="src" title="Reported by the builder, not logged">reported</span>';
  if (source.startsWith('recipe')) return '<span class="src" title="' + esc(source) + '">recipe</span>';
  if (source === 'derived') return '<span class="src">derived</span>';
  return '<span class="src" title="' + esc(source) + '">' + esc(source.split(':')[0]) + '</span>';
}

function renderTotals() {
  const t = index.totals, c = t.credits, p = t.provenance;
  const kinds = Object.entries(t.byKind).map(([k, n]) => `${n} ${k}`).join(', ');
  const stat = (label, value, note, cls = '') => `<div class="stat"><div class="label">${label}</div><div class="value ${cls}">${value}</div><div class="note">${note}</div></div>`;
  $('totals').innerHTML = [
    stat('Assets', t.assets, kinds),
    stat('Credits spent', c.spent, `${c.spentLogged} logged, ${c.spentReported} reported`),
    stat('Unknown cost', c.unknownCost, c.loggedLowerBoundForUnknown ? `at least ${c.loggedLowerBoundForUnknown} more logged` : 'none'),
    stat('Saved by reuse', c.savedByReuse, `${c.reuses} reuse${c.reuses === 1 ? '' : 's'} instead of new generations`, 'pool'),
    t.codeMade ? stat('Code-made', t.codeMade.assets, `${t.codeMade.credits} credits · ${Object.entries(t.codeMade.byKind).map(([k, n]) => `${n} ${k}${n === 1 ? '' : 's'}`).join(', ') || 'none'} written as code`) : '',
    stat('Provenance', `${p.verified}/${p.verified + p.reported + p.unrecorded}`, `logged; ${p.reported} reported, ${p.unrecorded} unrecorded`),
  ].join('');
  $('scanned').textContent = index.scannedAt ? `Scanned ${index.scannedAt.replace('T', ' ').slice(0, 16)} UTC` : '';
}

function renderFilters() {
  const live = index.assets.filter((a) => !a.missing);
  const counts = { all: live.length };
  for (const a of live) counts[slotOf(a)] = (counts[slotOf(a)] || 0) + 1;
  const slots = ['all', ...SLOT_ORDER.filter((s) => counts[s]), ...Object.keys(counts).filter((s) => s !== 'all' && !SLOT_ORDER.includes(s))];
  $('slots').innerHTML = slots.map((s) => `<button type="button" data-slot="${esc(s)}" aria-pressed="${state.slot === s}">${s === 'all' ? 'All' : SLOT_LABEL[s] || cap(s)}<span class="n">${counts[s]}</span></button>`).join('');
  renderTags();
}

// tag cloud for the assets in the chosen slot (models alone would otherwise crowd out the art's tags)
function renderTags() {
  const live = index.assets.filter((a) => !a.missing && (state.slot === 'all' || slotOf(a) === state.slot));
  const freq = new Map();
  for (const a of live) for (const t of a.meaning?.tags || []) freq.set(t, (freq.get(t) || 0) + 1);
  for (const t of state.tags) if (!freq.has(t)) freq.set(t, 0);
  const top = [...freq.entries()].filter(([t, n]) => n > 1 || state.tags.has(t)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 40);
  $('tags').innerHTML = top.map(([t, n]) => `<button type="button" class="tag" data-tag="${esc(t)}" aria-pressed="${state.tags.has(t)}">${esc(t)}<span class="n">${n}</span></button>`).join('');
}

function matches(a) {
  if (a.missing) return false;
  if (!state.retired && a.human?.retired) return false;
  if (state.slot !== 'all' && slotOf(a) !== state.slot) return false;
  for (const t of state.tags) if (!(a.meaning?.tags || []).includes(t)) return false;
  if (state.q) {
    const m = a.model || {};
    const hay = [a.id, a.path, a.kind, a.provenance?.model, a.provenance?.prompt, a.provenance?.via, ...(a.meaning?.tags || []), ...(a.meaning?.free || []), ...(a.usage?.levels || []), a.human?.notes,
      m.name, m.name?.replace(/_/g, ' '), m.source, m.anchor, ...Object.keys(m.slots || {})].join(' ').toLowerCase();
    if (!state.q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
}

function media(a) {
  const badge = `<span class="badge">${esc(slotOf(a))}</span>`;
  if (a.kind === 'music' || a.kind === 'sfx') {
    const d = a.durationSec != null ? `${a.durationSec.toFixed(1)} s` : 'length unknown';
    return `<div class="media audio">${badge}<div class="dur">${esc(d)}</div><audio controls preload="none" src="${esc(a.path)}"></audio></div>`;
  }
  if (a.kind === 'model') return `<div class="media model">${badge}<img loading="lazy" src="${esc(a.path)}" alt="${esc(a.model?.name || a.id)}, ${a.preview?.variantsShown > 1 ? `${a.preview.variantsShown} variants` : 'voxel model'}" width="${a.width || 384}" height="${a.height || 288}"></div>`;
  if (a.kind === 'relief') return `<div class="media relief" style="aspect-ratio:3/1">${badge}<canvas data-relief="${esc(a.path)}" width="192" height="64" aria-label="Height maps for wall, blocks and floor"></canvas></div>`;
  return `<div class="media">${badge}<img loading="lazy" src="${esc(a.path)}" alt="${esc(a.id)}" width="${a.width || 512}" height="${a.height || 512}"></div>`;
}

// File name for a download: "<level>-<slot>.<ext>", e.g. deep-mine-wall.jpg.
function downloadName(a) {
  const ext = (String(a.path).match(/\.([a-z0-9]+)$/i) || [, a.format || 'bin'])[1].toLowerCase();
  const base = String(a.id).replace(/^lib\//, '').replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '');
  return `${base || 'asset'}.${ext}`;
}

// A code-made voxel model: preview, size in blocks, anchor, solidity, slot colours, tags, where it stands.
function modelCard(a) {
  const m = a.model || {}, u = a.usage || {}, p = a.provenance || {};
  const slots = Object.entries(m.slots || {}).map(([k, hex]) => `<span class="slot"><i style="background:${esc(hex)}"></i>${esc(k)}</span>`).join('');
  const humanTags = new Set(a.human?.tags || []);
  const tags = (a.meaning?.tags || []).map((t) => `<span class="${humanTags.has(t) ? 'human' : ''}">${esc(t)}</span>`).join('');
  const used = (u.levels || []).map((l) => { const r = u.instanceRange?.[l]; const n = u.instances?.[l] ?? 0; return `${esc(l)} <span class="mono">×${n}</span>${r && r[0] !== r[1] ? ` <span class="dim mono" title="instances across seeds ${esc((u.seeds || []).join(', '))}">(${r[0]}–${r[1]})</span>` : ''}`; }).join('<br>');
  const total = (u.levels || []).reduce((n, l) => n + (u.instances?.[l] || 0), 0);
  const v = m.voxels || {};
  const facts = [
    ['Size', `${(m.size || []).map(blocks).join(' × ')} blocks <span class="dim">· res ${esc(m.res)}</span>`],
    ['Anchor', `${esc(m.anchor)}${m.solid ? ' · solid' : ' · not solid'}`],
    m.variants > 1 ? ['Variants', `${esc(m.variants)}${a.preview?.variantsShown < m.variants ? ` <span class="dim">(${a.preview.variantsShown} shown)</span>` : ''}`] : null,
    m.light ? ['Light', `<span class="slot"><i style="background:${esc(m.light.color)}"></i>${esc(m.light.color)}</span> <span class="dim">intensity ${esc(m.light.intensity)}</span>`] : null,
    ['Voxels', `<span class="mono">${(v.grid || []).join('×')} · ${v.filled ?? '-'} filled · ${v.faces ?? '-'} faces</span>`],
    ['Made', `code <span class="dim">by ${esc(p.provider)}${m.source ? ` · ${esc(m.source)}` : ''}</span>`],
    ['Credits', `0 <span class="src">code</span>`],
    ['Used by', used ? `${used}` : '<span class="dim">no level yet</span>'],
  ].filter(Boolean).map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join('');
  const human = a.human?.notes ? `<p class="sub">${esc(a.human.notes)}</p>` : '';
  const name = m.name || a.id;
  return `<article class="card${a.human?.retired ? ' retired' : ''}">${media(a)}<div class="body">
    <div class="head"><div><div class="name">${esc(name)}</div><div class="sub">model · ${total ? `${total} placed in ${(u.levels || []).length} level${(u.levels || []).length === 1 ? '' : 's'} (seed ${esc((u.seeds || [1])[0])})` : 'not placed in a level yet'}${a.human?.retired ? ' · retired' : ''}</div></div>
      <a class="dl" href="${esc(a.path)}" download="${esc(downloadName(a))}" title="Save the preview image ${esc(downloadName(a))}">Download</a></div>
    ${slots ? `<div class="slots" aria-label="Colour slots and defaults">${slots}</div>` : ''}
    ${tags ? `<div class="ctags">${tags}</div>` : ''}${human}
    <dl class="facts">${facts}</dl>
    <details><summary>Provenance</summary><p class="note">${esc(p.provenanceNote || '')}</p></details></div></article>`;
}

function card(a) {
  if (a.kind === 'model') return modelCard(a);
  const p = a.provenance || {}, s = p.sources || {}, look = a.look || {};
  const swatches = (look.palette || []).map((c) => `<span style="background:${esc(c.hex)}" title="${esc(c.hex)} ${Math.round(c.share * 100)}%"></span>`).join('');
  const humanTags = new Set(a.human?.tags || []);
  const tags = (a.meaning?.tags || []).map((t) => `<span class="${humanTags.has(t) ? 'human' : ''}">${esc(t)}</span>`).join('');
  const credits = p.credits != null ? `${p.credits}` : p.creditsLowerBound != null ? `at least ${p.creditsLowerBound}` : 'unknown';
  const facts = [
    ['Model', `${esc(p.model ?? 'unknown')}${srcTag(s.model)}`],
    ['Provider', `${esc(p.provider ?? 'unknown')}${p.via ? ` <span class="dim">via ${esc(p.via)}</span>` : ''}`],
    ['Credits', `${esc(credits)}${srcTag(s.credits)}`],
    ['Date', `${esc(p.date ?? 'not recorded')}${srcTag(s.date)}`],
    p.taskId ? ['Task', `<span class="mono">${esc(p.taskId.slice(0, 8))}</span>${srcTag(s.taskId)}`] : null,
    ['Used by', esc((a.usage?.levels || []).join(', ') || 'no level')],
    a.usage?.reusedBy?.length ? ['Reused by', esc(a.usage.reusedBy.map((r) => `${r.level}${r.out ? ' (scratch)' : r.policy === 'remix' ? ' (remix)' : ''}, ${r.creditsSaved ?? '?'} saved${r.basis ? ' (est.)' : ''}`).join('; '))] : null,
    a.kind === 'texture' ? ['Look', `<span class="mono">luma ${look.meanLuma ?? '-'} · contrast ${look.contrast ?? '-'} · seam ${look.seam ?? '-'}${look.relief?.exists ? ' · relief' : ''}</span>`] : null,
    a.human?.rating != null ? ['Rating', `${esc(a.human.rating)} / 5`] : null,
  ].filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  const prompt = p.prompt ? `<details><summary>Prompt${s.prompt ? ` (${esc(s.prompt.split(':')[0].replace('run-log', 'logged'))})` : ''}</summary><p>${esc(p.prompt)}</p></details>` : `<details><summary>Prompt not recorded</summary><p class="note">${esc(p.provenanceNote || '')}</p></details>`;
  const note = p.prompt && p.provenanceNote ? `<details><summary>Provenance note</summary><p class="note">${esc(p.provenanceNote)}</p></details>` : '';
  const human = a.human?.notes ? `<p class="sub">${esc(a.human.notes)}</p>` : '';
  return `<article class="card${a.human?.retired ? ' retired' : ''}">${media(a)}<div class="body">
    <div class="head"><div><div class="name">${esc(a.id)}</div><div class="sub">${esc(a.kind)}${a.width ? ` · ${a.width}×${a.height}` : ''} · ${(a.bytes / 1024).toFixed(0)} KB${a.human?.retired ? ' · retired' : ''}</div></div>
      <a class="dl" href="${esc(a.path)}" download="${esc(downloadName(a))}" title="Save ${esc(downloadName(a))}">Download</a></div>
    ${swatches ? `<div class="swatches" aria-label="Dominant colours">${swatches}</div>` : ''}
    ${tags ? `<div class="ctags">${tags}</div>` : ''}${human}
    <dl class="facts">${facts}</dl>${prompt}${note}</div></article>`;
}

async function drawRelief(canvas) {
  try {
    const j = await (await fetch(canvas.dataset.relief)).json();
    const size = j.size || 64, ctx = canvas.getContext('2d');
    canvas.width = size * 3; canvas.height = size;
    ['wall', 'blocks', 'floor'].forEach((k, i) => {
      if (typeof j[k] !== 'string') return;
      const bin = atob(j[k]), img = ctx.createImageData(size, size);
      for (let p = 0; p < size * size; p++) { const v = bin.charCodeAt(p); img.data.set([v, v, v, 255], p * 4); }
      ctx.putImageData(img, i * size, 0);
    });
  } catch { /* leave blank */ }
}

function render() {
  const list = index.assets.filter(matches).sort((a, b) => SLOT_ORDER.indexOf(slotOf(a)) - SLOT_ORDER.indexOf(slotOf(b)) || a.id.localeCompare(b.id));
  $('grid').innerHTML = list.map(card).join('');
  $('count').textContent = `${list.length} of ${index.assets.filter((a) => !a.missing).length} assets`;
  $('empty').classList.toggle('hidden', list.length > 0);
  for (const c of $('grid').querySelectorAll('canvas[data-relief]')) drawRelief(c);
  for (const b of $('slots').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.slot === state.slot));
  for (const b of $('tags').querySelectorAll('button')) b.setAttribute('aria-pressed', String(state.tags.has(b.dataset.tag)));
}

async function main() {
  try {
    const res = await fetch('assets/library/index.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    index = await res.json();
  } catch (e) {
    $('count').textContent = `Could not read assets/library/index.json (${e.message}). Run node tools/library.mjs scan.`;
    return;
  }
  renderTotals(); renderFilters(); render();
  $('slots').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; state.slot = b.dataset.slot; renderTags(); render(); });
  $('tags').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const t = b.dataset.tag; if (state.tags.has(t)) state.tags.delete(t); else state.tags.add(t); render(); });
  $('q').addEventListener('input', (e) => { state.q = e.target.value.trim().toLowerCase(); render(); });
  $('retired').addEventListener('change', (e) => { state.retired = e.target.checked; render(); });
}
main();
