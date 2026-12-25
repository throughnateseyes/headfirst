// HEADFIRST saves: what a browser remembers for a player (name, skin, volume, best times, trails) lives in localStorage under
// 'headfirst.*'. The game was called Dropgen until December 2026, so older saves are under 'dropgen.*' and older links go to
// dropgen.vercel.app. This module carries both over, once, before anything reads a save: main.js imports it first.
const OLD = 'dropgen.', NEW = 'headfirst.';
export const OLD_HOST = 'dropgen.vercel.app', HOME = 'https://playheadfirst.vercel.app';
// the only keys a link may bring along, so a made-up link can write nothing else
const KNOWN = /^headfirst\.(name|skin|volume|quality|fallHint|steered|trails|(stage|best)\.[a-z0-9-]{1,64})$/;
const MARK = '#saves=', MAX = 64 * 1024;

const keysOf = (ls) => Array.from({ length: ls.length }, (_, i) => ls.key(i)).filter(Boolean);

/** 'dropgen.*' becomes 'headfirst.*'. A save already under the new name wins. */
export function renameSaves(ls) {
  for (const k of keysOf(ls)) {
    if (!k.startsWith(OLD)) continue;
    const to = NEW + k.slice(OLD.length);
    if (ls.getItem(to) == null) ls.setItem(to, ls.getItem(k));
    ls.removeItem(k);
  }
}

/** The new address for a visit to the old one: same page, same stage or room, with the saves in the hash (never sent to a server). */
export function forwardUrl(loc, ls) {
  const saves = {};
  for (const k of keysOf(ls)) if (KNOWN.test(k)) saves[k] = ls.getItem(k);
  const tail = Object.keys(saves).length ? MARK + encodeURIComponent(JSON.stringify(saves)) : '';
  return HOME + loc.pathname + loc.search + (tail.length <= MAX ? tail : '');
}

/** Reads the saves a forwarded visit brought along. Fills gaps only. Returns true when the hash was ours. */
export function takeSaves(hash, ls) {
  if (!hash.startsWith(MARK)) return false;
  try {
    const got = JSON.parse(decodeURIComponent(hash.slice(MARK.length)));
    for (const [k, v] of Object.entries(got || {})) if (KNOWN.test(k) && typeof v === 'string' && ls.getItem(k) == null) ls.setItem(k, v);
  } catch { /* a damaged link: play without them */ }
  return true;
}

if (typeof location !== 'undefined' && typeof document !== 'undefined') {
  let ls = null;
  try { ls = localStorage; renameSaves(ls); } catch { /* private window */ }
  if (location.hostname === OLD_HOST) {
    let to = HOME + location.pathname + location.search;
    try { if (ls) to = forwardUrl(location, ls); } catch { /* */ }
    location.replace(to);
  } else if (location.hash.startsWith(MARK)) {
    try { if (ls) takeSaves(location.hash, ls); } catch { /* */ }
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* */ }
  }
}
