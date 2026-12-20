'use strict';
/* Draws every chart as an SVG string with real axes, tick labels and units.
   All text is escaped. theme: 'dark' for the VS Code panel, 'paper' for the report. */
const { fmt } = require('./analyze');
const TH = {
  dark: { text: '#ddd6cc', mute: '#9a948b', grid: '#3a3f44', axis: '#6a665f', a: '#8fb4d9', b: '#8fd18a', c: '#f0c25a', d: '#ef8a7a', mark: '#f0c25a' },
  paper: { text: '#1d2023', mute: '#6a665f', grid: '#e7e1d7', axis: '#b9b2a8', a: '#3b6ea5', b: '#3f9a5b', c: '#d9922e', d: '#c9503f', mark: '#d9922e' }
};
let W0 = 560, K = 1;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cut = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n - 1) + '\u2026' : s; };
function ticks(lo, hi, want) {
  if (hi === lo) { hi = lo + 1; }
  const range = hi - lo, raw = range / Math.max(1, want), mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag;
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag, a = Math.floor(lo / step) * step, out = [];
  for (let v = a; out.length < 60; v += step) { out.push(+v.toPrecision(12)); if (v >= hi - step * 0.0001) break; }
  return out;
}
const T = (x, y, s, o) => '<text x="' + x + '" y="' + y + '" fill="' + (o.fill) + '" font-size="' + ((o.size || 11) * K).toFixed(1) + '" text-anchor="' + (o.anchor || 'start') + '"' + (o.weight ? ' font-weight="' + o.weight + '"' : '') + ' style="font-family:inherit">' + esc(s) + '</text>';
const wrap = (w, h, inner, title) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" width="100%" role="img" aria-label="' + esc(title) + '" preserveAspectRatio="xMidYMid meet">' + inner + '</svg>';

function bar(spec, th) {
  const C = TH[th], items = spec.items.slice(0, 8), W = W0, L = Math.round(150 * K), R = Math.round(78 * K), rowH = 30, top = 8, H = top + items.length * rowH + 30, mx = Math.max(...items.map(i => i.value)) || 1;
  let g = '';
  items.forEach((it, i) => {
    const y = top + i * rowH, w = Math.max(2, it.value / mx * (W - L - R));
    g += T(L - 10, y + 17, cut(it.label, K > 1 ? 18 : 22), { fill: C.text, anchor: 'end', size: 12 }) + '<rect x="' + L + '" y="' + (y + 5) + '" width="' + w.toFixed(1) + '" height="18" rx="4" fill="' + (i === 0 ? C.a : C.a) + '" opacity="' + (i === 0 ? 1 : 0.62) + '"/>' + T(L + w + 8, y + 18, fmt(it.value) + (it.sub ? '  (' + it.sub + ')' : ''), { fill: C.text, size: 11.5, weight: 700 });
  });
  g += '<line x1="' + L + '" y1="' + top + '" x2="' + L + '" y2="' + (top + items.length * rowH) + '" stroke="' + C.axis + '"/>' + T(L, H - 8, 'Bars start at zero. Unit: ' + cut(spec.valueLabel || '', 34), { fill: C.mute, size: 10 });
  return wrap(W, H, g, 'Bar chart of ' + (spec.valueLabel || 'values'));
}
function hist(spec, th) {
  const C = TH[th], W = W0, H = Math.round(262 + 56 * (K - 1)), l = Math.round(46 * K), r = 34, t = 34, b = Math.round(56 * K), pw = W - l - r, ph = H - t - b, n = spec.counts.length, mx = Math.max(...spec.counts) || 1, yt = ticks(0, mx, 4), ymax = yt[yt.length - 1] || 1;
  const x0 = spec.edges[0], x1 = spec.edges[spec.edges.length - 1], X = v => l + (v - x0) / (x1 - x0) * pw, Y = v => t + ph - v / ymax * ph;
  let g = '';
  yt.forEach(v => { g += '<line x1="' + l + '" y1="' + Y(v).toFixed(1) + '" x2="' + (W - r) + '" y2="' + Y(v).toFixed(1) + '" stroke="' + C.grid + '"/>' + T(l - 6, Y(v) + 4, fmt(v), { fill: C.mute, anchor: 'end', size: 10 }); });
  spec.counts.forEach((c, i) => { const xa = X(spec.edges[i]), xb = X(spec.edges[i + 1]), h = c / ymax * ph; g += '<rect x="' + (xa + 1.5).toFixed(1) + '" y="' + (t + ph - h).toFixed(1) + '" width="' + Math.max(1, xb - xa - 3).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3" fill="' + C.a + '"/>'; if (c) g += T((xa + xb) / 2, t + ph - h - 4, String(c), { fill: C.mute, anchor: 'middle', size: 9.5 }); });
  const stepEvery = n > 9 ? 2 : 1;
  spec.edges.forEach((e, i) => { if (i % stepEvery === 0) g += '<line x1="' + X(e).toFixed(1) + '" y1="' + (t + ph) + '" x2="' + X(e).toFixed(1) + '" y2="' + (t + ph + 4) + '" stroke="' + C.axis + '"/>' + T(X(e), t + ph + 17 * K, fmt(e), { fill: C.mute, anchor: 'middle', size: 10 }); });
  g += '<line x1="' + l + '" y1="' + (t + ph) + '" x2="' + (W - r) + '" y2="' + (t + ph) + '" stroke="' + C.axis + '"/>';
  if (spec.median >= x0 && spec.median <= x1) { const mxp = X(spec.median); g += '<line x1="' + mxp.toFixed(1) + '" y1="' + 20 + '" x2="' + mxp.toFixed(1) + '" y2="' + (t + ph) + '" stroke="' + C.mark + '" stroke-width="2" stroke-dasharray="5 4"/>' + T(Math.min(W - r - 4, Math.max(l + 4, mxp)), 14, 'typical: ' + fmt(spec.median), { fill: C.mark, anchor: mxp > W - 120 ? 'end' : 'middle', size: 11, weight: 700 }); }
  g += T(l + pw / 2, H - 22, spec.xLabel + ' (each bar is a range of values)', { fill: C.text, anchor: 'middle', size: 11, weight: 700 });
  g += '<text transform="translate(12 ' + (t + ph / 2) + ') rotate(-90)" fill="' + C.text + '" font-size="' + (11 * K).toFixed(1) + '" font-weight="700" text-anchor="middle" style="font-family:inherit">number of rows</text>';
  if (spec.note) g += T(l, H - 6, spec.note, { fill: C.mute, size: 9.5 });
  return wrap(W, H, g, 'How ' + spec.xLabel + ' is spread across the rows');
}
function line(spec, th) {
  const C = TH[th], P = spec.points, W = W0, H = Math.round(250 + 56 * (K - 1)), l = Math.round(56 * K), r = 34, t = 26, b = Math.round(54 * K), pw = W - l - r, ph = H - t - b;
  let lo = Math.min(...P.map(p => p.y)), hi = Math.max(...P.map(p => p.y)); if (spec.zero) lo = Math.min(0, lo);
  const yt = ticks(lo, hi, 4), y0 = yt[0], y1 = yt[yt.length - 1], X = i => l + (P.length === 1 ? pw / 2 : i / (P.length - 1) * pw), Y = v => t + ph - (v - y0) / (y1 - y0 || 1) * ph;
  let g = '';
  yt.forEach(v => { g += '<line x1="' + l + '" y1="' + Y(v).toFixed(1) + '" x2="' + (W - r) + '" y2="' + Y(v).toFixed(1) + '" stroke="' + C.grid + '"/>' + T(l - 6, Y(v) + 4, fmt(v), { fill: C.mute, anchor: 'end', size: 10 }); });
  const every = Math.ceil(P.length / 7); P.forEach((p, i) => { if (i === P.length - 1 || (i % every === 0 && P.length - 1 - i >= Math.ceil(every * 0.7))) g += T(X(i), t + ph + 16 * K, p.x, { fill: C.mute, anchor: 'middle', size: 9.5 }); });
  g += '<polyline fill="none" stroke="' + C.a + '" stroke-width="2.5" stroke-linejoin="round" points="' + P.map((p, i) => X(i).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' ') + '"/>';
  P.forEach((p, i) => { g += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(p.y).toFixed(1) + '" r="3.5" fill="' + C.a + '"/>'; });
  const pk = P.reduce((a, p, i) => p.y > P[a].y ? i : a, 0), lw = P.reduce((a, p, i) => p.y < P[a].y ? i : a, 0);
  [[0, 'start'], [P.length - 1, 'end']].concat(pk !== 0 && pk !== P.length - 1 ? [[pk, 'middle']] : []).forEach(([i, an]) => { g += T(Math.min(W - 24, Math.max(l + 10, X(i))), Y(P[i].y) - 9, fmt(P[i].y), { fill: C.text, anchor: 'middle', size: 10.5, weight: 700 }); });
  g += '<line x1="' + l + '" y1="' + (t + ph) + '" x2="' + (W - r) + '" y2="' + (t + ph) + '" stroke="' + C.axis + '"/>';
  g += '<text transform="translate(12 ' + (t + ph / 2) + ') rotate(-90)" fill="' + C.text + '" font-size="' + (11 * K).toFixed(1) + '" font-weight="700" text-anchor="middle" style="font-family:inherit">' + esc(spec.yLabel) + '</text>';
  g += T(l + pw / 2, H - 8, 'Month' + (spec.zero ? '' : '   (the vertical scale does not start at zero)'), { fill: C.mute, anchor: 'middle', size: 10 });
  return wrap(W, H, g, spec.yLabel + ' by month');
}
function scatter(spec, th) {
  const C = TH[th], P = spec.points, W = W0, H = Math.round(290 + 56 * (K - 1)), l = Math.round(56 * K), r = 34, t = 14, b = Math.round(56 * K), pw = W - l - r, ph = H - t - b;
  const xs = P.map(p => p[0]), ys = P.map(p => p[1]), xt = ticks(Math.min(...xs), Math.max(...xs), 5), yt = ticks(Math.min(...ys), Math.max(...ys), 5);
  const x0 = xt[0], x1 = xt[xt.length - 1], y0 = yt[0], y1 = yt[yt.length - 1], X = v => l + (v - x0) / (x1 - x0 || 1) * pw, Y = v => t + ph - (v - y0) / (y1 - y0 || 1) * ph;
  let g = '';
  yt.forEach(v => { g += '<line x1="' + l + '" y1="' + Y(v).toFixed(1) + '" x2="' + (W - r) + '" y2="' + Y(v).toFixed(1) + '" stroke="' + C.grid + '"/>' + T(l - 6, Y(v) + 4, fmt(v), { fill: C.mute, anchor: 'end', size: 10 }); });
  xt.forEach(v => { g += '<line x1="' + X(v).toFixed(1) + '" y1="' + (t + ph) + '" x2="' + X(v).toFixed(1) + '" y2="' + (t + ph + 4) + '" stroke="' + C.axis + '"/>' + T(X(v), t + ph + 17 * K, fmt(v), { fill: C.mute, anchor: 'middle', size: 10 }); });
  P.forEach(p => { g += '<circle cx="' + X(p[0]).toFixed(1) + '" cy="' + Y(p[1]).toFixed(1) + '" r="3.2" fill="' + C.a + '" opacity="0.6"/>'; });
  if (spec.line) { const ya = spec.line.a + spec.line.b * x0, yb = spec.line.a + spec.line.b * x1; g += '<line x1="' + X(x0).toFixed(1) + '" y1="' + Math.max(t, Math.min(t + ph, Y(ya))).toFixed(1) + '" x2="' + X(x1).toFixed(1) + '" y2="' + Math.max(t, Math.min(t + ph, Y(yb))).toFixed(1) + '" stroke="' + C.mark + '" stroke-width="2.5" stroke-dasharray="6 4"/>'; }
  g += '<line x1="' + l + '" y1="' + (t + ph) + '" x2="' + (W - r) + '" y2="' + (t + ph) + '" stroke="' + C.axis + '"/><line x1="' + l + '" y1="' + t + '" x2="' + l + '" y2="' + (t + ph) + '" stroke="' + C.axis + '"/>';
  g += T(l + pw / 2, H - 22, spec.xLabel + '  \u2192  (each dot is one row)', { fill: C.text, anchor: 'middle', size: 11, weight: 700 });
  g += '<text transform="translate(12 ' + (t + ph / 2) + ') rotate(-90)" fill="' + C.text + '" font-size="' + (11 * K).toFixed(1) + '" font-weight="700" text-anchor="middle" style="font-family:inherit">' + esc(spec.yLabel) + '</text>';
  g += T(l, H - 6, 'The dashed line shows the overall direction.', { fill: C.mute, size: 9.5 });
  return wrap(W, H, g, spec.xLabel + ' against ' + spec.yLabel);
}
function render(spec, theme) {
  if (!spec) return '';
  const th = theme === 'paper' ? 'paper' : 'dark'; W0 = th === 'paper' ? 560 : 440; K = th === 'paper' ? 1 : 1.2;
  try { return spec.type === 'hist' ? hist(spec, th) : spec.type === 'line' ? line(spec, th) : spec.type === 'scatter' ? scatter(spec, th) : spec.type === 'bar' ? bar(spec, th) : ''; } catch (e) { return ''; }
}
module.exports = { render, esc };
