// HEADFIRST medals (docs/DEPTH.md section 40): what a landing is worth, from how long the fall took.
// Bronze: you landed. Silver: you hardly braked. Gold: you dived a good part of the way.
// The times come from the depth of the shaft, so a new stage needs no numbers of its own.
export const MEDALS = ['gold', 'silver', 'bronze'];

const CLEAN = (H) => H / 42 + 0.55;      // seconds a fall takes at the normal speed, measured on all stages
const down = (s) => Math.floor(s * 10 + 1e-6) * 100;      // ms, to a tenth

/** { gold, silver } in ms for a shaft H blocks deep. */
export const medalTimes = (H) => ({ gold: down(CLEAN(H) * 0.86), silver: down(CLEAN(H) * 1.06) });

/** 'gold' | 'silver' | 'bronze', or '' without a landing. */
export function medalOf(ms, H) {
  if (ms == null || !Number.isFinite(ms) || !(H > 0)) return '';
  const t = medalTimes(H);
  return ms <= t.gold ? 'gold' : ms <= t.silver ? 'silver' : 'bronze';
}

/** The next one up: { medal, ms }, or null when it is gold already. */
export function nextMedal(ms, H) {
  const m = medalOf(ms, H), t = medalTimes(H);
  return m === 'bronze' ? { medal: 'silver', ms: t.silver } : m === 'silver' ? { medal: 'gold', ms: t.gold } : null;
}
