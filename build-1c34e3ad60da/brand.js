// HEADFIRST brand: what each stage lends to the interface. docs/BRAND.md. No three.js in here.
// There is no brand colour. The lettering, the outline round small text and the highlight all come from the stage.
//   top: face of the letters   sides: one per letter, repeated   hi: highlight for text (light enough to read on `dark`)
const STAGES = {
  'chroma-vortex': { top: '#f6f4ff', hi: '#ffd60a', sides: ['#ff3b3b', '#ff8c1a', '#ffd60a', '#6fdc2f', '#1ecbe1', '#3a6bff', '#8f4bff'] },
  'balloon-sky': { top: '#ffffff', hi: '#ffe45c', dark: '#123a5e', sides: ['#ff4d4d', '#ffd93b', '#3d8bff', '#3ccf6e', '#a66bff', '#ff9a3b', '#ff4d4d'] },
  'sunlit-shallows': { top: '#fffaf0', hi: '#ffe9a8', dark: '#0d4f63', sides: ['#ff8573', '#2fbfd8', '#f0c46a'] },
  'lantern-dusk': { top: '#ffe6cf', hi: '#ffc98a', sides: ['#c8415c', '#e0783e', '#8a5cc8', '#3f5cc4', '#c8415c', '#e0783e', '#8a5cc8'] },
  'deep-mine': { top: '#ffb054', hi: '#ffb054', sides: ['#8a5a3c'] },
  'frost-watchers': { top: '#f4fbff', hi: '#3ff0ff', sides: ['#2f7fd8'] },
  'neon-reef': { top: '#f4f0ff', hi: '#9dff1f', sides: ['#ff2bd6', '#19f3ff', '#9dff1f', '#7a2cff', '#ff2bd6', '#19f3ff', '#9dff1f'] },
  'sunken-clockwork-cathedral': { top: '#f3e6b8', hi: '#f0c95a', sides: ['#4fa58c'] },
  'storm-front': { top: '#f1eeff', hi: '#ffd98a', sides: ['#c23a46', '#b8962e', '#2f62d8', '#2c9a82', '#7a4cd2', '#b86c2e', '#c23a46'] },
  'blast-shift': { top: '#ffb070', hi: '#ff9a5c', sides: ['#d8380f'] },
  'midnight-cathedral': { top: '#cfe2ff', hi: '#8fb6ff', sides: ['#2047b0', '#8c2242'] },
  'riptide-bloom': { top: '#eaffc8', hi: '#d4ff3a', sides: ['#16a56c'] },
  'geode-heart': { top: '#ffeaf8', hi: '#ffb3e4', sides: ['#7d4ed6', '#c44f9e'] },
  'the-night-before': { top: '#fbfdff', hi: '#ffc98a', sides: ['#c8283c', '#2a7a4c'] },
  'rimeglass-rift': { top: '#f1edff', hi: '#8fd8ff', sides: ['#2359c6'] },
  'unravelling-loom': { top: '#ffe9f3', hi: '#ffb347', sides: ['#df262a', '#df5a13', '#df8907', '#618d22', '#1a82a1', '#3344b7', '#7d30b7'] },
};
const rgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); const n = m ? parseInt(m[1], 16) : 0x888888; return [n >> 16, (n >> 8) & 255, n & 255]; };
const hex = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const lum = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const sat = (c) => Math.max(...c) - Math.min(...c);

/** Colours for a recipe or a built level. Stages made later need no entry: they are read from the palette. */
export function stageColors(level) {
  const L = level || {}, th = L.theme || {}, own = STAGES[L.id] || {};
  const pal = (L.palette || []).map(rgb);
  const loud = pal.filter((c) => sat(c) > 70).sort((a, b) => sat(b) - sat(a));
  const mix = (c, k) => c.map((v) => v + (255 - v) * k);
  const sky = rgb(th.sky || '#0d0b26');
  const dk = Math.min(0.55, 0.055 / Math.max(0.02, lum(sky)));
  const top = own.top || hex(mix(loud[0] || [200, 200, 220], 0.82));
  return {
    top, hi: own.hi || hex(mix(loud.sort((a, b) => lum(b) - lum(a))[0] || [255, 255, 255], 0.35)),
    sides: own.sides || (loud.length ? loud.slice(0, 7).map(hex) : ['#6a6a8a']),
    dark: own.dark || hex(sky.map((v) => v * Math.max(dk, 0.2))),
  };
}

/** A name or a sign in the game's own face on a canvas (avatar tags, the exit sign): no box, one-block outline. */
export function drawLabel(canvas, text, color = '#ffffff', dark = '#0d0b26') {
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  let s = Math.max(2, Math.floor(H / 12));
  const font = () => { g.font = `${s * 10}px Shaft, monospace`; return g.measureText(text).width; };
  while (font() > W - 2 * s && s > 1) s--;
  const x = Math.round((W - g.measureText(text).width) / 2), y = Math.round(H / 2 + 2.5 * s);
  g.fillStyle = dark;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (i || j) g.fillText(text, x + i * s, y + j * s);
  g.fillStyle = color; g.fillText(text, x, y);
}
export const fontReady = () => (document.fonts ? Promise.race([document.fonts.load('20px Shaft', 'headfirst 0'), new Promise((r) => setTimeout(r, 2500))]).catch(() => {}) : Promise.resolve());
