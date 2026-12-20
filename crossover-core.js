/* CodeScale Crossover Finder: analysis core. No dependencies.
   Used by the extension (Node, via require) and inlined in the chat panel (browser). */
(function (root) {
'use strict';
var TIE = 0.04;

function fmtT(s) {
  if (s == null || !isFinite(s)) return '-';
  if (s < 1e-6) return (s * 1e9).toFixed(0) + ' ns';
  if (s < 1e-3) return (s * 1e6).toFixed(s < 1e-5 ? 1 : 0) + ' \u00b5s';
  if (s < 1) return (s * 1e3).toFixed(s < 1e-2 ? 2 : 1) + ' ms';
  return s.toFixed(2) + ' s';
}
function fmtN(n) {
  if (n == null || !isFinite(n)) return '-';
  n = Math.round(n);
  if (n >= 1e6) return +(n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M';
  if (n >= 1e4) return +(n / 1e3).toFixed(0) + 'k';
  if (n >= 1e3) return n.toLocaleString('en-US');
  return String(n);
}
function fmtB(b) {
  if (b == null || !isFinite(b)) return '-';
  if (b < 1024) return Math.round(b) + ' B';
  if (b < 1048576) return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB';
  if (b < 1073741824) return (b / 1048576).toFixed(b < 10485760 ? 1 : 0) + ' MB';
  return (b / 1073741824).toFixed(1) + ' GB';
}
function niceN(n) {
  if (n < 20) return Math.round(n);
  var p = Math.pow(10, Math.floor(Math.log10(n)) - 1);
  return Math.round(n / p) * p;
}
function gmean(a) { if (!a.length) return NaN; var s = 0; a.forEach(function (x) { s += Math.log(x); }); return Math.exp(s / a.length); }

function okPts(pts, key, f) {
  return (pts[key] || []).filter(function (p) { return p.ok !== false && p[f] != null && p[f] > 0; })
    .sort(function (a, b) { return a.n - b.n; });
}
function at(pts, key, n, f) {
  var l = okPts(pts, key, f || 't_med');
  for (var i = 0; i < l.length; i++) if (l[i].n === n) return l[i];
  return null;
}
function sizes(keys, pts, f) {
  var c = {};
  keys.forEach(function (k) { okPts(pts, k, f).forEach(function (p) { c[p.n] = (c[p.n] || 0) + 1; }); });
  return Object.keys(c).map(Number).filter(function (n) { return c[n] >= 2; }).sort(function (a, b) { return a - b; });
}

/* Leader at each size, with a small tie band so noise does not flip it. */
function leaders(keys, pts, f) {
  f = f || 't_med';
  var ns = sizes(keys, pts, f), out = [], prev = null;
  ns.forEach(function (n) {
    var row = keys.map(function (k) { var p = at(pts, k, n, f); return p ? { k: k, v: p[f] } : null; })
      .filter(Boolean).sort(function (a, b) { return a.v - b.v; });
    var lead = row[0].k;
    if (prev && prev !== lead) {
      var pv = row.filter(function (r) { return r.k === prev; })[0];
      if (pv && pv.v <= row[0].v * (1 + TIE)) lead = prev;
    }
    out.push({ n: n, k: lead }); prev = lead;
  });
  for (var i = 1; i < out.length - 1; i++)
    if (out[i].k !== out[i - 1].k && out[i - 1].k === out[i + 1].k) out[i].k = out[i - 1].k;
  return out;
}

function crossovers(keys, pts, f) {
  f = f || 't_med';
  var L = leaders(keys, pts, f), res = [];
  for (var i = 1; i < L.length; i++) {
    if (L[i].k === L[i - 1].k) continue;
    var A = L[i - 1].k, B = L[i].k, lo = L[i - 1].n, hi = L[i].n;
    var a0 = at(pts, A, lo, f), b0 = at(pts, B, lo, f), a1 = at(pts, A, hi, f), b1 = at(pts, B, hi, f);
    var est = Math.sqrt(lo * hi);
    if (a0 && b0 && a1 && b1) {
      var r0 = Math.log(a0[f] / b0[f]), r1 = Math.log(a1[f] / b1[f]);
      if (r1 !== r0) {
        var x0 = Math.log(lo), x1 = Math.log(hi);
        var e = Math.exp(x0 + (0 - r0) * (x1 - x0) / (r1 - r0));
        if (e >= lo && e <= hi) est = e;
      }
    }
    var last = null;
    for (var j = L.length - 1; j >= i; j--) { if (at(pts, A, L[j].n, f) && at(pts, B, L[j].n, f)) { last = L[j].n; break; } }
    var ga = last && at(pts, A, last, f), gb = last && at(pts, B, last, f);
    var gap = ga && gb ? Math.max(ga[f] / gb[f], gb[f] / ga[f]) : 1;
    var width = hi / lo;
    var stays = L[L.length - 1].k === B || L.slice(i).every(function (x) { return x.k !== A; });
    var conf = stays && width <= 1.6 && gap >= 1.3 ? 'High' : stays && width <= 3 && gap >= 1.1 ? 'Medium' : 'Low';
    res.push({ n: est, lo: lo, hi: hi, from: A, to: B, conf: conf, gap: gap });
  }
  return res;
}

/* Pairs of neighbouring sizes where the leader changes (the extension refines these). */
function brackets(keys, pts) {
  var L = leaders(keys, pts, 't_med'), out = [];
  for (var i = 1; i < L.length; i++) if (L[i].k !== L[i - 1].k) out.push({ a: L[i - 1].k, b: L[i].k, lo: L[i - 1].n, hi: L[i].n });
  return out;
}

var MODELS = [
  ['O(1)', function () { return 1; }],
  ['O(log n)', function (n) { return Math.log2(n + 1); }],
  ['O(n)', function (n) { return n; }],
  ['O(n log n)', function (n) { return n * Math.log2(n + 1); }],
  ['O(n\u00b2)', function (n) { return n * n; }],
  ['O(n\u00b3)', function (n) { return n * n * n; }]
];
function fit(list) {
  list = list.filter(function (p) { return p.n >= 16; });
  if (list.length < 4) return null;
  list = list.slice(Math.floor(list.length * 0.35));
  var best = null;
  MODELS.forEach(function (m, i) {
    var d = list.map(function (p) { return Math.log(p.v) - Math.log(m[1](p.n)); });
    var mu = d.reduce(function (a, b) { return a + b; }, 0) / d.length;
    var sd = Math.sqrt(d.reduce(function (a, b) { return a + (b - mu) * (b - mu); }, 0) / d.length);
    if (!best || sd < best.sd - 0.06) best = { label: m[0], sd: sd, c: Math.exp(mu), f: m[1], i: i };
  });
  var L = list[list.length - 1], first = list[0];
  if (L.v / first.v > 1e4 && L.n / first.n <= 64) return { label: 'exponential?', sd: 0, c: 1, f: function (n) { return Math.pow(2, n); } };
  return best;
}
function model(pts, key, f) { return fit(okPts(pts, key, f).map(function (p) { return { n: p.n, v: p[f] }; })); }

/* Value at any size: log-log interpolation inside the tested range, fitted model outside. */
function valueAt(pts, key, n, f) {
  var l = okPts(pts, key, f);
  if (!l.length) return null;
  if (n < l[0].n || n > l[l.length - 1].n) {
    var m = model(pts, key, f), e = n < l[0].n ? l[0] : l[l.length - 1];
    if (!m) return { v: e[f], extra: true };
    return { v: e[f] * m.f(n) / m.f(e.n), extra: true };
  }
  for (var i = 1; i < l.length; i++) if (n <= l[i].n) {
    var a = l[i - 1], b = l[i], t = (Math.log(n) - Math.log(a.n)) / (Math.log(b.n) - Math.log(a.n));
    return { v: Math.exp(Math.log(a[f]) + t * (Math.log(b[f]) - Math.log(a[f]))), extra: false };
  }
  return { v: l[0][f], extra: false };
}

function bands(keys, pts) {
  var ns = sizes(keys, pts, 't_med');
  if (ns.length < 3) return [];
  var a = ns[0], b = ns[ns.length - 1], r = b / a, names = ['Small', 'Medium', 'Large'], out = [];
  for (var i = 0; i < 3; i++) {
    var lo = a * Math.pow(r, i / 3), hi = a * Math.pow(r, (i + 1) / 3);
    var bn = ns.filter(function (n) { return n >= lo * 0.999 && n <= hi * 1.001; });
    if (!bn.length) continue;
    var full = keys.filter(function (k) { return bn.every(function (n) { return at(pts, k, n, 't_med'); }); });
    if (full.length < 2) continue;
    var sc = full.map(function (k) { return { k: k, g: gmean(bn.map(function (n) { return at(pts, k, n, 't_med').t_med; })) }; })
      .sort(function (x, y) { return x.g - y.g; });
    var w = sc[0].k, ru = sc[1].k;
    var mem = bn.map(function (n) { var x = at(pts, w, n, 'mem'), y = at(pts, ru, n, 'mem'); return x && y ? x.mem / y.mem : null; }).filter(Boolean);
    out.push({ name: names[i], lo: Math.round(Math.max(lo, a)), hi: Math.round(hi), w: w, ru: ru, speed: sc[1].g / sc[0].g, mem: mem.length ? gmean(mem) : null });
  }
  return out;
}

function mismatches(keys, pts) {
  var bad = [];
  sizes(keys, pts, 't_med').forEach(function (n) {
    var d = {};
    keys.forEach(function (k) { var p = at(pts, k, n, 't_med'); if (p && p.digest) d[p.digest] = 1; });
    if (Object.keys(d).length > 1) bad.push(n);
  });
  return bad;
}

function sizeExpr(meta) {
  if (!meta || !meta.sizeParam) return null;
  return meta.sizeKind === 'int_n' ? meta.sizeParam : 'len(' + meta.sizeParam + ')';
}
function snippet(keys, pts, metas, xs) {
  if (xs.length !== 1) return null;
  var x = xs[0], A = metas[x.from], B = metas[x.to];
  if (!A || !B || A.kind !== 'func' || B.kind !== 'func' || !sizeExpr(A)) return null;
  var ps = (A.params || []).map(function (p) { return p.name; }).join(', ');
  var args = ps;
  return 'def best_' + A.name.replace(/[^A-Za-z0-9_]/g, '_') + '(' + ps + '):\n    if ' + sizeExpr(A) + ' < ' + niceN(x.n) +
    ':\n        return ' + A.name + '(' + args + ')\n    return ' + B.name + '(' + args + ')\n';
}

function insights(a) {
  var keys = a.keys, pts = a.pts, lab = a.labels, out = [], xs = crossovers(keys, pts, 't_med');
  var ns = sizes(keys, pts, 't_med');
  var L = leaders(keys, pts, 't_med');
  if (!ns.length) return [{ k: 'warn', t: 'Not enough data. Race again.' }];
  if (xs.length) {
    var parts = [];
    xs.forEach(function (x, i) {
      parts.push((i === 0 ? 'Few items (under ' : 'Then under ') + fmtN(niceN(x.n)) + ')? Use ' + lab[x.from] + '.');
    });
    out.push({ k: 'tip', t: parts.join(' ') + ' Many items? Use ' + lab[xs[xs.length - 1].to] + '.' });
  } else {
    out.push({ k: 'tip', t: lab[L[L.length - 1].k] + ' is fastest at every size. No switch needed.' });
  }
  var big = ns[ns.length - 1], win = L[L.length - 1].k, wm = at(pts, win, big, 'mem'), best = null;
  keys.forEach(function (k) {
    var m = at(pts, k, big, 'mem');
    if (k === win || !wm || !m) return;
    if (wm.mem > m.mem * 1.5 && wm.mem - m.mem > 2048) {
      var r = wm.mem / m.mem;
      if (!best || r > best.r) best = { r: r, t: lab[win] + ' eats more memory (' + fmtB(wm.mem) + ' vs ' + fmtB(m.mem) + '). Fine unless memory is tight.' };
    }
  });
  if (!best) keys.forEach(function (k) {
    var m = at(pts, k, big, 'mem');
    if (k !== win && wm && m && m.mem > wm.mem * 1.5 && m.mem - wm.mem > 2048 && !best) best = { r: 1, t: lab[win] + ' also uses less memory. Nice.' };
  });
  if (best) out.push({ k: 'info', t: best.t });
  var bad = mismatches(keys, pts);
  if (bad.length) out.push({ k: 'warn', t: 'Careful: answers are not the same. Maybe these do different jobs. Race can lie.' });
  else if ((a.retired || []).length) {
    var r0 = a.retired[0];
    out.push({ k: 'info', t: lab[r0.key] + ' quit early (' + String(r0.why).replace(/ \(.*$/, '') + ').' });
  }
  return out.slice(0, 3);
}

/* Small helper code: pick A for small input, B for big input. */
function importLine(name) { return name; }

var api = { fmtT: fmtT, fmtN: fmtN, fmtB: fmtB, niceN: niceN, okPts: okPts, at: at, sizes: sizes, leaders: leaders, crossovers: crossovers,
  brackets: brackets, model: model, valueAt: valueAt, bands: bands, mismatches: mismatches, insights: insights, snippet: snippet,
  sizeExpr: sizeExpr, gmean: gmean };
if (typeof module === 'object' && module.exports) module.exports = api; else root.CXCore = api;
})(typeof window !== 'undefined' ? window : this);
