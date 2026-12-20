'use strict';
/* Pet art for the editor pet (same drawings as the panel shelf). */
/* ---------- art: full-body chibi friends, one soft style, 64x64 each ---------- */
/* Drawn after the reference sheets: round body, thick brown line, blush cheeks.
   Feet are separate (they step when the friend walks). Hats and glasses go on top. */
var K = '#5a4a45';
function E(cx, cy, rx, ry, f, x) { return '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + rx + '" ry="' + ry + '" fill="' + f + '" ' + (x || '') + '/>'; }
function C(cx, cy, r, f, x) { return '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + f + '" ' + (x || '') + '/>'; }
function P(d, f, x) { return '<path d="' + d + '" fill="' + (f || 'none') + '" ' + (x || '') + '/>'; }
var NS = 'stroke="none"';
function face(ey, my, cx, dx) {
  cx = cx || 32; dx = dx || 8;
  return '<g ' + NS + '>' + C(cx - dx, ey, 2.4, K) + C(cx + dx, ey, 2.4, K) + C(cx - dx + .8, ey - .9, .85, '#fff') + C(cx + dx + .8, ey - .9, .85, '#fff') +
    E(cx - dx - 6, ey + 5, 3.2, 2.1, '#ffb3cf', 'opacity=".85"') + E(cx + dx + 6, ey + 5, 3.2, 2.1, '#ffb3cf', 'opacity=".85"') + '</g>' +
    (my ? P('M' + (cx - 3) + ' ' + my + 'q3 3 6 0') : '');
}
function rot(a, x, y) { return 'transform="rotate(' + a + ' ' + x + ' ' + y + ')"'; }

/* hy = head top, ey = eye line, fx = foot spread, fc = foot colour, dw = starts wearing */
var PETS = [
  { id: 'bunny', name: 'Bunny', cat: 'pets', hy: 23, ey: 38, fx: 9, fc: '#fff', dw: 'crown',
    art: E(22, 13, 5.5, 12, '#fff') + E(42, 13, 5.5, 12, '#fff') + E(22, 14, 2.4, 7.5, '#ffc7dc', NS) + E(42, 14, 2.4, 7.5, '#ffc7dc', NS) +
      E(32, 40, 19, 16.5, '#fff') + E(14, 47, 4.6, 6.5, '#fff', rot(18, 14, 47)) + E(50, 47, 4.6, 6.5, '#fff', rot(-18, 50, 47)) + face(38, 43) },
  { id: 'duck', name: 'Duckling', cat: 'pets', hy: 20, ey: 36, fx: 8, fc: '#ffb86b',
    art: P('M32 21q-4-7 2-9') + E(12.5, 41, 5, 8, '#ffe27a', rot(14, 12.5, 41)) + E(51.5, 41, 5, 8, '#ffe27a', rot(-14, 51.5, 41)) +
      E(32, 38, 20, 18, '#ffeb99') + E(32, 42, 4.2, 2.8, '#ffb86b') + face(36, null, 32, 9) },
  { id: 'penguin', name: 'Penguin', cat: 'pets', hy: 14, ey: 30, fx: 8, fc: '#ffb86b',
    art: E(11.5, 38, 4.5, 10, '#8b92a8', rot(10, 11.5, 38)) + E(52.5, 38, 4.5, 10, '#8b92a8', rot(-10, 52.5, 38)) +
      E(32, 35, 19, 22, '#9ea6bd') + E(32, 43, 12.5, 14.5, '#fff', NS) + P('M29 34h6l-3 4z', '#ffb86b') + face(30, null, 32, 8) },
  { id: 'hamster', name: 'Hamster', cat: 'pets', hy: 21, ey: 37, fx: 9, fc: '#e9a86a',
    art: C(17, 21, 5.5, '#d9a066') + C(47, 21, 5.5, '#d9a066') + C(17, 21.5, 2.4, '#ffc7dc', NS) + C(47, 21.5, 2.4, '#ffc7dc', NS) +
      E(32, 39, 22, 18, '#ffd9a0') + E(32, 46, 14, 9.5, '#fff6e6', NS) + C(32, 42, 1.7, K, NS) + face(37, 45, 32, 9) },
  { id: 'cow', name: 'Cow', cat: 'pets', hy: 19, ey: 38, fx: 9, fc: '#c3c7d4',
    art: E(11, 24, 6, 3.8, '#fff', rot(-20, 11, 24)) + E(53, 24, 6, 3.8, '#fff', rot(20, 53, 24)) + P('M22 22l-4-10 9 5z', '#ffd27a') + P('M42 22l4-10-9 5z', '#ffd27a') +
      E(32, 38, 21, 18, '#fff') + E(21, 29, 6.5, 5.5, '#c3c7d4', NS) + E(45, 33, 6, 7, '#c3c7d4', NS) +
      face(37, null, 32, 11) + E(32, 46, 10.5, 6.5, '#ffc7dc') + C(28.5, 46, 1.3, K, NS) + C(35.5, 46, 1.3, K, NS) },
  { id: 'dog', name: 'Puppy', cat: 'pets', hy: 21, ey: 37, fx: 8, fc: '#e9b77a',
    art: E(12, 35, 7, 14, '#b87a56', rot(10, 12, 35)) + E(52, 35, 7, 14, '#b87a56', rot(-10, 52, 35)) + E(32, 38, 18.5, 18, '#f6cf96') + E(32, 29, 4.8, 10, '#fff4df', NS) +
      E(32, 46, 8.5, 6, '#fff4df') + E(32, 43.5, 2.8, 2, K, NS) + P('M32 45.5v2M28.5 48q3.5 3 7 0') + face(37, null, 32, 9.5) },
  { id: 'cat', name: 'Black cat', cat: 'pets', hy: 22, ey: 37, fx: 9, fc: '#3f3946',
    art: P('M16 29L13 9l16 11z', '#4a4252') + P('M48 29l3-20-16 11z', '#4a4252') + E(32, 39, 21.5, 18.5, '#3f3946') +
      C(23, 37, 4.7, '#f2d38c', NS) + C(41, 37, 4.7, '#f2d38c', NS) + C(23.4, 37.4, 2.8, K, NS) + C(41.4, 37.4, 2.8, K, NS) + C(22, 35.8, 1.1, '#fff', NS) + C(40, 35.8, 1.1, '#fff', NS) +
      E(15, 44, 3.4, 2.2, '#ff9fbf', NS + ' opacity=".7"') + E(49, 44, 3.4, 2.2, '#ff9fbf', NS + ' opacity=".7"') + P('M30.5 42h3l-1.5 1.8z', '#ff9fbf') + P('M32 44v1M29.5 46q2.5 2 5 0') },
  { id: 'panda', name: 'Panda', cat: 'pets', hy: 20, ey: 35, fx: 9, fc: K,
    art: C(16, 17, 6.5, K) + C(48, 17, 6.5, K) + E(32, 38, 20, 19, '#fff') + E(12.5, 46, 4.8, 7, K, rot(12, 12.5, 46)) + E(51.5, 46, 4.8, 7, K, rot(-12, 51.5, 46)) +
      E(23, 35, 5.2, 6.4, K, rot(-20, 23, 35)) + E(41, 35, 5.2, 6.4, K, rot(20, 41, 35)) + C(23, 34.5, 2.3, '#fff', NS) + C(41, 34.5, 2.3, '#fff', NS) +
      C(23.4, 34.8, 1.2, K, NS) + C(41.4, 34.8, 1.2, K, NS) + E(32, 43, 3, 2.2, K, NS) + P('M32 45v2M28.5 48q3.5 3 7 0') },
  { id: 'fox', name: 'Fox', cat: 'pets', hy: 21, ey: 38, fx: 8, fc: '#e8844e',
    art: P('M48 50q15-1 11-20q-9 3-12 15z', '#ffb27a') + P('M59 30q-7 3-10 11q8-1 10-11z', '#fff', NS) +
      P('M17 29L12 8l16 10z', '#ffb27a') + P('M47 29l5-21-16 10z', '#ffb27a') + P('M17 23l-2-10 8 5z', '#ffd9c2', NS) + P('M47 23l2-10-8 5z', '#ffd9c2', NS) +
      E(32, 39, 20, 17.5, '#ffb27a') + E(32, 48, 13, 7.5, '#fff', NS) + C(32, 44, 2.1, K, NS) + face(38, null, 32, 9) + P('M30 46.5q2 2 4 0') },
  { id: 'capybara', name: 'Capybara', cat: 'pets', hy: 25, ey: 38, fx: 10, fc: '#b98a64',
    art: C(16, 27, 4.2, '#b98a64') + C(48, 27, 4.2, '#b98a64') + E(32, 41, 22, 16, '#cf9f76') + E(32, 46, 11, 7, '#b98a64', NS) +
      C(28, 45, 1.2, K, NS) + C(36, 45, 1.2, K, NS) + P('M29 49q3 2.5 6 0') + face(38, null, 32, 10.5) +
      C(32, 22, 5, '#ffb347') + P('M32 17q4-4 7-1q-3 4-7 1z', '#8fd49a') },
  { id: 'koala', name: 'Koala', cat: 'pets', hy: 22, ey: 31, fx: 8, fc: '#aeb2c4',
    art: C(12, 21, 9, '#c3c6d1') + C(52, 21, 9, '#c3c6d1') + C(12, 21, 4.8, '#fff', NS) + C(52, 21, 4.8, '#fff', NS) +
      E(32, 39, 19, 18, '#c9ccd8') + E(32, 49.5, 10.5, 6.5, '#fff', NS) + face(31, null, 32, 10.5) + E(32, 35.5, 4, 5.5, K) },
  { id: 'elephant', name: 'Elephant', cat: 'pets', hy: 20, ey: 33, fx: 9, fc: '#a8cdf0',
    art: E(11, 33, 9, 12, '#a8cdf0') + E(53, 33, 9, 12, '#a8cdf0') + E(32, 38, 18, 18, '#bcdcf7') + P('M27 41v8a5 5 0 0 0 10 0v-8z', '#bcdcf7') + face(33, null, 32, 8.5) }
];
var WEAR = [['none', 'Nothing'], ['crown', 'Flower crown'], ['frog', 'Frog hat'], ['bucket', 'Bucket hat'], ['shades', 'Sunglasses'], ['bow', 'Bow'], ['king', 'Gold crown']];
function wear(w, p) {
  var y = p.hy, e = p.ey, o = '', i, t, x, yy, cols = ['#ffb3cf', '#d9c8ff', '#fff', '#d9c8ff', '#ffb3cf'];
  if (w === 'crown') {
    o += P('M18 ' + (y + 5) + 'q14-18 28 0', null, 'stroke="#7fcf8a" stroke-width="3"');
    for (i = 0; i < 5; i++) { t = i / 4; x = 18 + 28 * t; yy = y + 5 - 18 * t * (1 - t) * .5 * 2 / 2; o += C(x.toFixed(1), (yy - 0.5).toFixed(1), 3.4, cols[i], 'stroke-width="1.7"') + C(x.toFixed(1), (yy - 0.5).toFixed(1), 1.1, '#ffd27a', NS); }
  } else if (w === 'frog') {
    o += P('M19 ' + (y + 4) + 'q0-15 13-15q13 0 13 15z', '#8fd49a') + E(32, y + 4, 15, 2.8, '#7fc58b') + C(24.5, y - 8, 4.2, '#fff') + C(39.5, y - 8, 4.2, '#fff') + C(25, y - 8, 1.7, K, NS) + C(40, y - 8, 1.7, K, NS);
  } else if (w === 'bucket') {
    o += P('M21 ' + (y + 3) + 'l2.5-11h17l2.5 11z', '#bcd8f5') + E(32, y + 3, 16, 3.2, '#a9c9ee') + C(41, y - 4, 3.4, '#fff') + C(41, y - 4, 1.3, '#ffd27a', NS);
  } else if (w === 'shades') {
    o += '<rect x="16.5" y="' + (e - 4) + '" width="14" height="9" rx="4" fill="#3b3550"/><rect x="33.5" y="' + (e - 4) + '" width="14" height="9" rx="4" fill="#3b3550"/>' + P('M30.5 ' + e + 'h3') + P('M20 ' + (e - 1.5) + 'h4', null, 'stroke="#fff" stroke-width="1.4" opacity=".7"');
  } else if (w === 'bow') {
    o += P('M43 ' + (y + 3) + 'l-8-5v10zM43 ' + (y + 3) + 'l8-5v10z', '#ffb3cf') + C(43, y + 3, 2.4, '#ff8fba');
  } else if (w === 'king') {
    o += P('M22 ' + (y + 3) + 'l-1-11 6 5 5-8 5 8 6-5-1 11z', '#ffe28a');
  }
  return o;
}
var BY = {};
PETS.forEach(function (i) { BY[i.id] = i; });
function frameSvg(kind, w, mode, flip) {
  var p = BY[kind], pet = true, L = '', R = '';
  if (pet) {
    var lf = mode === 'B' ? 0 : (mode === 'A' ? -3 : (mode === 'H' ? -6 : 0)), rf = mode === 'B' ? -3 : (mode === 'A' ? 0 : (mode === 'H' ? -6 : 0));
    L = '<g fill="' + p.fc + '" transform="translate(0 ' + lf + ')"><ellipse cx="' + (32 - p.fx) + '" cy="58" rx="6.2" ry="3.4"/></g>';
    R = '<g fill="' + p.fc + '" transform="translate(0 ' + rf + ')"><ellipse cx="' + (32 + p.fx) + '" cy="58" rx="6.2" ry="3.4"/></g>';
  }
  var bt = mode === 'H' ? 'translate(0 -8)' : mode === 'B' ? 'translate(0 -1.5) rotate(3 32 58)' : mode === 'S' ? 'translate(-1.3 3.5) scale(1.04 .94)' : 'rotate(-3 32 58)';
  var body = '<g transform="' + bt + '">' + p.art + (pet && w && w !== 'none' ? wear(w, p) : '') + '</g>';
  var inner = (pet ? E(32, 61.5, 17, 2.6, K, NS + ' opacity=".13"') : '') + L + R + body;
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -10 76 78" width="152" height="156"><g stroke="' + K + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"' + (flip ? ' transform="translate(64 0) scale(-1 1)"' : '') + '>' + inner + '</g></svg>';
}

function frames(kind, w) {
  var o = {};
  ['A', 'B', 'H', 'S'].forEach(function (m) {
    o[m] = 'data:image/svg+xml;base64,' + Buffer.from(frameSvg(kind, w, m, false)).toString('base64');
    o[m + 'r'] = 'data:image/svg+xml;base64,' + Buffer.from(frameSvg(kind, w, m, true)).toString('base64');
  });
  return o;
}
module.exports = { PETS: PETS, BY: BY, WEAR: WEAR, frames: frames };
