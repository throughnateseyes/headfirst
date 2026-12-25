// HEADFIRST briefing icons (docs/DEPTH.md 35): one small picture per mechanic, drawn on a 24-unit grid in currentColor.
// s: stroked path, anything else is filled. Keep them readable at 28 px.
const s = (d, w = 2) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}"/>`;
const r = (x, y, w, h, o = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"${o < 1 ? ` opacity="${o}"` : ''}/>`;
const ICONS = {
  spiral: r(2, 3, 8, 3) + r(8, 8, 8, 3) + r(14, 13, 8, 3) + r(8, 18, 8, 3),
  veil: r(6, 6, 10, 4) + r(2, 10, 20, 4) + r(5, 14, 14, 4, 0.5),
  movers: r(8, 8, 8, 8) + s('M5 8l-4 4 4 4M19 8l4 4-4 4'),
  beams: r(1, 5, 22, 4) + r(1, 14, 22, 4, 0.5),
  shelves: r(1, 4, 10, 4) + r(13, 10, 10, 4) + r(1, 16, 10, 4),
  wind: s('M2 8h14M2 13h20M2 18h10'),
  plates: r(1, 11, 7, 4) + r(16, 11, 7, 4) + s('M12 2v18M8 16l4 4 4-4'),
  timed: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>' + s('M12 6v6l4 3'),
  dark: r(1, 1, 22, 22, 0.22) + '<circle cx="12" cy="12" r="5"/>',
  grid: s('M1 7h22M1 17h22M7 1v22M17 1v22'),
  gears: '<circle cx="12" cy="12" r="5" fill="none" stroke="currentColor" stroke-width="3"/>' + s('M12 1v5M12 18v5M1 12h5M18 12h5M4.2 4.2l3.6 3.6M16.2 16.2l3.6 3.6M19.8 4.2l-3.6 3.6M7.8 16.2l-3.6 3.6', 3),
  pendulum: s('M7 1l9 14') + '<circle cx="17.5" cy="17.5" r="5"/>',
  'strong-wind': s('M1 7h13M10 3l4 4-4 4M1 17h20M17 13l4 4-4 4'),
  'fast-movers': r(14, 7, 9, 10) + s('M1 8h10M4 12h7M1 16h10'),
  gauntlet: r(1, 2, 13, 4) + r(19, 2, 4, 4) + r(1, 10, 4, 4) + r(10, 10, 13, 4) + r(1, 18, 11, 4) + r(17, 18, 6, 4),
  'dark-gates': r(1, 1, 22, 22, 0.22) + r(1, 10, 7, 4) + r(16, 10, 7, 4),
  keys: '<circle cx="12" cy="12" r="5"/><ellipse cx="12" cy="12" rx="11" ry="4.5" fill="none" stroke="currentColor" stroke-width="1.8" transform="rotate(-28 12 12)"/>',
  stream: s('M4 1v9M12 1v7M20 1v9') + s('M5 12l7 5 7-5M5 17l7 5 7-5'),
  warps: r(0, 14, 4, 4, 0.5) + r(20, 14, 4, 4, 0.5) + '<ellipse cx="12" cy="16" rx="7.5" ry="4" fill="none" stroke="currentColor" stroke-width="2"/>' + s('M12 1v14M8.5 11.5L12 15l3.5-3.5'),
  mirror: s('M2 7h18M15 2l5 5-5 5M22 17H4M9 12l-5 5 5 5'),
  ceiling: s('M1 2h22M1 8h22M5 2v6M12 2v6M19 2v6', 1.8) + s('M6 11v4M18 11v4') + r(9.5, 17, 5, 5),
  goal: r(8, 1, 8, 14, 0.35) + r(3, 15, 18, 6),
};
export const icon = (id, color = '') => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"${color ? ` style="color:${color}"` : ''}>${ICONS[id] || r(7, 7, 10, 10)}</svg>`;
