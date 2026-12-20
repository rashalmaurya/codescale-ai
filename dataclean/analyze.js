'use strict';
/* Reads the CLEANED table and writes findings from what is really in it.
   Nothing here is a template: every sentence is built from the numbers it finds,
   and a finding is only written when the data supports it. */
const core = require('./core');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = h => String(h).replace(/[_]+/g, ' ').trim();
function fmt(x) {
  if (x === null || x === undefined || !isFinite(x)) return '-';
  const a = Math.abs(x);
  if (a >= 1e9) return +(x / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return +(x / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return Math.round(x).toLocaleString('en-US');
  if (a >= 100) return String(Math.round(x * 10) / 10);
  if (a >= 1) return String(Math.round(x * 100) / 100);
  if (a === 0) return '0';
  return String(+x.toPrecision(2));
}
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
function niceNum(r, round) {
  const e = Math.floor(Math.log10(r)), f = r / Math.pow(10, e);
  const nf = round ? (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) : (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10);
  return nf * Math.pow(10, e);
}
function quant(sorted, p) { const i = (sorted.length - 1) * p, lo = Math.floor(i); return sorted[lo] + (sorted[Math.ceil(i)] - sorted[lo]) * (i - lo); }
function histogram(vals) {
  const v = vals.slice().sort((a, b) => a - b); if (v.length < 8) return null;
  let lo = quant(v, 0.01), hi = quant(v, 0.99); if (lo === hi) { lo = v[0]; hi = v[v.length - 1]; } if (lo === hi) return null;
  const step = niceNum((hi - lo) / 8, true), a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, n = Math.max(1, Math.round((b - a) / step));
  const edges = []; for (let i = 0; i <= n; i++) edges.push(+(a + i * step).toPrecision(12));
  const counts = new Array(n).fill(0); let below = 0, above = 0;
  v.forEach(x => { if (x < a) below++; else if (x > b) above++; else counts[Math.min(n - 1, Math.floor((x - a) / step))]++; });
  return { edges, counts, below, above, min: v[0], max: v[v.length - 1] };
}
function ranks(v) { const idx = v.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), r = new Array(v.length); for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = avg; i = j + 1; } return r; }
function pearson(x, y) { const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n; let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; } return sxx && syy ? { r: sxy / Math.sqrt(sxx * syy), slope: sxy / sxx, mx, my } : null; }
/* Rank-based link strength, so one wild value cannot hide or fake a pattern. */
function corr(xs, ys) {
  const px = [], py = []; for (let i = 0; i < xs.length; i++) if (xs[i] !== null && ys[i] !== null) { px.push(xs[i]); py.push(ys[i]); }
  if (px.length < 20) return null; const sp = pearson(ranks(px), ranks(py)); if (!sp) return null;
  const sx = px.slice().sort((a, b) => a - b), sy = py.slice().sort((a, b) => a - b), lx = quant(sx, 0.01), hx = quant(sx, 0.99), ly = quant(sy, 0.01), hy = quant(sy, 0.99);
  const kx = [], ky = []; for (let i = 0; i < px.length; i++) if (px[i] >= lx && px[i] <= hx && py[i] >= ly && py[i] <= hy) { kx.push(px[i]); ky.push(py[i]); }
  const ln = kx.length >= 20 ? pearson(kx, ky) : pearson(px, py); if (!ln) return null;
  return { r: sp.r, n: px.length, slope: ln.slope, mx: ln.mx, my: ln.my, kx, ky };
}
function monthName(k) { const [y, m] = k.split('-'); return MONTHS[+m - 1] + ' ' + y; }

function analyze(res, meta) {
  meta = meta || {};
  const t = res.table, rows = t.rows, n = rows.length;
  const types = t.headers.map((_, c) => core.inferType(rows.map(r => r[c])));
  const col = c => rows.map(r => r[c]);
  const numCol = c => col(c).map(v => v === '' ? null : Number(v));
  const present = c => col(c).filter(v => v !== '');
  const columns = t.headers.map((h, c) => {
    const p = present(c), uniq = new Set(p).size;
    const ints = types[c] === 'integer' ? p.map(Number) : [], seq = ints.length > 20 && uniq === p.length && (ints.every((x, i) => i === 0 || x > ints[i - 1]) || ints.every((x, i) => i === 0 || x < ints[i - 1]) || Math.max(...ints) - Math.min(...ints) + 1 === p.length);
    const idLike = seq || (/(^|[\s_])(id|uid|index|sku|code|no)$/i.test(h) && uniq > p.length * 0.9);
    return { c, name: h, label: label(h), type: types[c], idLike, unique: uniq, filled: p.length, example: p[0] || '' };
  });
  const nums = columns.filter(k => (k.type === 'integer' || k.type === 'number') && !k.idLike && k.filled >= 10).map(k => Object.assign(k, { vals: numCol(k.c) }));
  nums.forEach(k => { const v = k.vals.filter(x => x !== null), s = core.stats(v); k.s = s; k.sorted = v.slice().sort((a, b) => a - b); k.cv = s && s.mean ? s.sd / Math.abs(s.mean) : 0; });
  const cats = columns.filter(k => k.type === 'category' && k.unique >= 2 && k.unique <= 12 && k.filled >= 10);
  const bools = columns.filter(k => k.type === 'boolean');
  const dates = columns.filter(k => k.type === 'date' && k.filled >= 10);
  const F = [];

  /* 1. how the main numbers are spread */
  nums.slice().sort((a, b) => b.cv - a.cv).slice(0, 3).forEach(k => {
    const h = histogram(k.sorted); if (!h) return; const s = k.s, skew = s.median ? Math.abs(s.mean - s.median) / Math.abs(s.median) : 0;
    const out = h.below + h.above;
    F.push({
      id: 'spread-' + k.name, kind: 'numbers', score: 40 + (skew > 0.2 ? 20 : 0), title: 'Typical ' + k.label,
      headline: 'The typical ' + k.label + ' is ' + fmt(s.median) + '.',
      text: 'For ' + k.label + ', half of the rows fall between ' + fmt(s.q1) + ' and ' + fmt(s.q3) + '. The typical (middle) value is ' + fmt(s.median) + '. The lowest is ' + fmt(h.min) + ' and the highest is ' + fmt(h.max) + '.',
      meaning: skew > 0.2 ? 'A few very ' + (s.mean > s.median ? 'high' : 'low') + ' values pull the average (' + fmt(s.mean) + ') away from the typical value (' + fmt(s.median) + '). In your meeting, quote the typical value.' : 'The average (' + fmt(s.mean) + ') and the typical value (' + fmt(s.median) + ') are close, so either one describes this column well.',
      chart: { type: 'hist', edges: h.edges, counts: h.counts, median: s.median, xLabel: k.label, note: out ? out + ' value' + (out > 1 ? 's' : '') + ' beyond this range (from ' + fmt(h.min) + ' to ' + fmt(h.max) + ') are not drawn.' : '' }
    });
  });
  /* 2. what is most common */
  cats.slice(0, 3).forEach(k => {
    const cnt = new Map(); col(k.c).forEach(v => { if (v !== '') cnt.set(v, (cnt.get(v) || 0) + 1); });
    const top = [...cnt.entries()].sort((a, b) => b[1] - a[1]), tot = k.filled, share = pct(top[0][1], tot);
    F.push({
      id: 'common-' + k.name, kind: 'groups', score: 30 + (share > 60 ? 15 : 0), title: 'Most common ' + k.label,
      headline: '"' + top[0][0] + '" is the most common ' + k.label + ' (' + share + '%).',
      text: '"' + top[0][0] + '" appears in ' + top[0][1].toLocaleString() + ' of ' + tot.toLocaleString() + ' rows (' + share + '%). ' + (top.length > 1 ? 'Next is "' + top[1][0] + '" with ' + pct(top[1][1], tot) + '%. ' : '') + top.length + ' different values appear in total.',
      meaning: share > 60 ? 'One value makes up most of the file, so overall results mostly describe it.' : 'The rows are spread across several values, so no single one dominates.',
      chart: { type: 'bar', items: top.slice(0, 6).map(([v, c]) => ({ label: v, value: c, sub: pct(c, tot) + '%' })), valueLabel: 'rows' }
    });
  });
  bools.slice(0, 2).forEach(k => {
    const yes = col(k.c).filter(v => v === 'true').length, tot = k.filled; if (!tot) return;
    F.push({
      id: 'bool-' + k.name, kind: 'groups', score: 25, title: k.label + ': yes or no', headline: pct(yes, tot) + '% of rows say yes for ' + k.label + '.',
      text: yes.toLocaleString() + ' of ' + tot.toLocaleString() + ' rows (' + pct(yes, tot) + '%) are "yes" for ' + k.label + ' and ' + (tot - yes).toLocaleString() + ' (' + pct(tot - yes, tot) + '%) are "no".',
      meaning: 'Use this as a quick share-of-total number in your meeting.',
      chart: { type: 'bar', items: [{ label: 'Yes', value: yes, sub: pct(yes, tot) + '%' }, { label: 'No', value: tot - yes, sub: pct(tot - yes, tot) + '%' }], valueLabel: 'rows' }
    });
  });
  /* 3. does a number change with a group? */
  const gcands = [];
  cats.forEach(g => nums.forEach(k => {
    const buckets = new Map(); rows.forEach((r, i) => { const gv = r[g.c], x = k.vals[i]; if (gv === '' || x === null) return; if (!buckets.has(gv)) buckets.set(gv, []); buckets.get(gv).push(x); });
    const names = [...buckets.keys()].filter(nm => buckets.get(nm).length >= 5); if (names.length < 2) return;
    const allV = [], allG = []; names.forEach(nm => buckets.get(nm).forEach(x => { allV.push(x); allG.push(nm); }));
    const rk = ranks(allV), gmr = rk.reduce((x, y) => x + y, 0) / rk.length, sums = new Map(); rk.forEach((v, i) => { const q = sums.get(allG[i]) || { s: 0, n: 0 }; q.s += v; q.n++; sums.set(allG[i], q); });
    const sst = rk.reduce((x, y) => x + (y - gmr) ** 2, 0), ssb = [...sums.values()].reduce((x, q) => x + q.n * (q.s / q.n - gmr) ** 2, 0); if (!sst) return;
    const groups = names.map(nm => { const v = buckets.get(nm).slice().sort((x, y) => x - y); return { name: nm, n: v.length, med: quant(v, 0.5) }; }).sort((x, y) => y.med - x.med);
    gcands.push({ g, k, groups, eta: ssb / sst });
  }));
  gcands.filter(x => x.eta >= 0.04).sort((a, b) => b.eta - a.eta).slice(0, 2).forEach(x => {
    const hi = x.groups[0], lo = x.groups[x.groups.length - 1], gap = lo.med ? Math.round((hi.med - lo.med) / Math.abs(lo.med) * 100) : null;
    F.push({
      id: 'group-' + x.g.name + '-' + x.k.name, kind: 'compare', score: 60 + Math.round(x.eta * 100), title: x.k.label + ' by ' + x.g.label,
      headline: x.k.label[0].toUpperCase() + x.k.label.slice(1) + ' is highest for ' + hi.name + ' and lowest for ' + lo.name + '.',
      text: 'The typical ' + x.k.label + ' is ' + fmt(hi.med) + ' for ' + hi.name + ' and ' + fmt(lo.med) + ' for ' + lo.name + (gap !== null ? ', a gap of ' + Math.abs(gap) + '%' : '') + '. "Typical" is the middle value of each group, so a few extreme rows cannot distort it. Only groups with at least 5 rows are compared.',
      meaning: x.eta >= 0.14 ? 'This is a clear difference between groups and worth raising in your meeting.' : 'There is a difference, but it is small next to how much ' + x.k.label + ' varies inside each group. Mention it carefully.',
      chart: { type: 'bar', items: x.groups.map(q => ({ label: q.name, value: q.med, sub: 'n=' + q.n })), valueLabel: 'typical ' + x.k.label }
    });
  });
  /* 4. numbers that move together */
  const cc = nums.slice().sort((a, b) => b.filled - a.filled).slice(0, 8), pairs = [];
  for (let i = 0; i < cc.length; i++) for (let j = i + 1; j < cc.length; j++) { const r = corr(cc[i].vals, cc[j].vals); if (r && Math.abs(r.r) >= 0.5) pairs.push({ a: cc[i], b: cc[j], ...r }); }
  pairs.sort((a, b) => Math.abs(b.r) - Math.abs(a.r)).slice(0, 2).forEach(p => {
    const strong = Math.abs(p.r) >= 0.8 ? 'very strongly' : Math.abs(p.r) >= 0.65 ? 'strongly' : 'fairly', pos = p.r > 0, pts = [];
    for (let i = 0; i < p.kx.length; i++) pts.push([p.kx[i], p.ky[i]]);
    const step = Math.max(1, Math.floor(pts.length / 150)), sample = pts.filter((_, i) => i % step === 0);
    F.push({
      id: 'link-' + p.a.name + '-' + p.b.name, kind: 'link', score: 55 + Math.round(Math.abs(p.r) * 40), title: p.a.label + ' and ' + p.b.label,
      headline: p.a.label[0].toUpperCase() + p.a.label.slice(1) + ' and ' + p.b.label + ' ' + (pos ? 'rise together.' : 'move in opposite directions.'),
      text: p.a.label[0].toUpperCase() + p.a.label.slice(1) + ' and ' + p.b.label + ' ' + strong + ' ' + (pos ? 'rise together' : 'move in opposite directions') + ': rows with a higher ' + p.a.label + ' usually have a ' + (pos ? 'higher ' : 'lower ') + p.b.label + '. Link strength is ' + Math.abs(p.r).toFixed(2) + ' on a scale where 1 is a perfect link and 0 is none (' + p.n.toLocaleString() + ' rows compared; the picture leaves out a few extreme values so the pattern is easy to see).',
      talk: p.a.label[0].toUpperCase() + p.a.label.slice(1) + ' and ' + p.b.label + (pos ? ' rise together' : ' move in opposite directions') + ' (link strength ' + Math.abs(p.r).toFixed(2) + ' out of 1).',
      meaning: 'This shows the two are connected. It does not prove that one causes the other.',
      chart: { type: 'scatter', points: sample, line: { a: p.my - p.slope * p.mx, b: p.slope }, xLabel: p.a.label, yLabel: p.b.label }
    });
  });
  /* 5. change over time */
  dates.slice(0, 1).forEach(d => {
    const byM = new Map(); rows.forEach((r, i) => { const v = r[d.c]; if (!v) return; const k = v.slice(0, 7); if (!byM.has(k)) byM.set(k, []); byM.get(k).push(i); });
    const keys = [...byM.keys()].sort(); if (keys.length < 3) return;
    const counts = keys.map(k => byM.get(k).length), peak = counts.indexOf(Math.max(...counts)), low = counts.indexOf(Math.min(...counts));
    F.push({
      id: 'time-count-' + d.name, kind: 'time', score: 45, title: 'Rows over time (' + d.label + ')',
      headline: 'Most rows are dated ' + monthName(keys[peak]) + '.',
      text: 'Using ' + d.label + ', the busiest month is ' + monthName(keys[peak]) + ' with ' + counts[peak].toLocaleString() + ' rows and the quietest is ' + monthName(keys[low]) + ' with ' + counts[low].toLocaleString() + '. The file covers ' + keys.length + ' months, ' + monthName(keys[0]) + ' to ' + monthName(keys[keys.length - 1]) + '.',
      meaning: counts[peak] > counts[low] * 2 ? 'Activity is uneven across months. Check whether the quiet months are really quiet or just missing data.' : 'Activity is fairly steady from month to month.',
      chart: { type: 'line', points: keys.map((k, i) => ({ x: monthName(k), y: counts[i] })), yLabel: 'rows per month', zero: true }
    });
    let bestT = null;
    nums.slice(0, 8).forEach(k => {
      const mm = keys.map(key => { const v = byM.get(key).map(i => k.vals[i]).filter(x => x !== null); return { key, n: v.length, mean: v.length ? quant(v.slice().sort((x, y) => x - y), 0.5) : null }; }).filter(m => m.n >= 3);
      if (mm.length < 4) return; const tr = pearson(mm.map((_, i) => i), mm.map(m => m.mean)); if (!tr || Math.abs(tr.r) < 0.6) return;
      if (!bestT || Math.abs(tr.r) > Math.abs(bestT.tr.r)) bestT = { k, mm, tr };
    });
    if (bestT) {
      const { k, mm } = bestT, pool = ks => { const v = []; ks.forEach(key => byM.get(key).forEach(i => { if (k.vals[i] !== null) v.push(k.vals[i]); })); return quant(v.sort((x, y) => x - y), 0.5); };
      const a = { key: mm[0].key, mean: pool(mm.slice(0, 3).map(m => m.key)) }, b = { key: mm[mm.length - 1].key, mean: pool(mm.slice(-3).map(m => m.key)) }, ch = a.mean ? Math.round((b.mean - a.mean) / Math.abs(a.mean) * 100) : 0;
      F.push({
        id: 'time-metric-' + k.name, kind: 'time', score: 62 + Math.min(20, Math.abs(ch) / 2), title: 'Typical ' + k.label + ' over time',
        headline: 'The typical ' + k.label + ' ' + (ch > 0 ? 'is climbing' : 'is falling') + ' over time (' + (ch >= 0 ? '+' : '') + ch + '% from the first 3 to the last 3 months).',
        text: 'The typical (middle) ' + k.label + ' in the first 3 months was ' + fmt(a.mean) + ' and in the last 3 months ' + fmt(b.mean) + ' (' + (ch >= 0 ? '+' : '') + ch + '%). The month-by-month line moves in one direction rather than jumping once. Months with fewer than 3 rows are left out.',
        meaning: 'Worth asking what changed between the first and last month.',
        chart: { type: 'line', points: mm.map(m => ({ x: monthName(m.key), y: m.mean })), yLabel: 'typical ' + k.label + ' per month' }
      });
    }
  });
  /* 6. rows that look wrong */
  const fl = (res.flagged || []).slice(0, 40).map(f => {
    const row = rows[f.r]; if (!row) return null; let best = null;
    nums.forEach(k => { const x = k.vals[f.r]; if (x === null || !k.s) return; const spread = (k.s.q3 - k.s.q1) / 1.35 || k.s.sd || 1, z = (x - k.s.median) / spread; if (!best || Math.abs(z) > Math.abs(best.z)) best = { k, x, z }; });
    return { row: f.r + 1, why: f.why, best, values: row.slice(0, 8) };
  }).filter(Boolean);
  const extreme = fl.filter(f => f.best && Math.abs(f.best.z) > 6);
  if (fl.length) {
    const ex = (extreme.length ? extreme : fl.filter(f => f.best)).slice(0, 3).map(f => 'row ' + f.row + ' has ' + f.best.k.label + ' ' + fmt(f.best.x) + ' where the typical value is ' + fmt(f.best.k.s.median));
    F.push({
      id: 'unusual', kind: 'warn', score: extreme.length ? 75 : 45, title: 'Rows to double-check',
      headline: (res.flagged.length === 1 ? '1 row looks unusual.' : res.flagged.length + ' rows look unusual.'),
      text: res.flagged.length + (res.flagged.length > 1 ? ' rows look' : ' row looks') + ' different from the rest of the file.' + (ex.length ? ' For example, ' + ex.join('; ') + '.' : ''),
      meaning: 'These may be typing mistakes or genuine special cases. Confirm with whoever owns the data before you quote averages.', chart: null
    });
  }
  F.sort((a, b) => b.score - a.score);

  const b = res.before, a = res.after, filled = (res.steps.find(s => s.id === 'impute') || { n: 0 }).n + (res.steps.find(s => s.id === 'impute_cat') || { n: 0 }).n;
  const removed = b.rows - a.rows, blankPct = b.rows && b.columns ? Math.round(b.missing / (b.rows * b.columns) * 1000) / 10 : 0;
  const lead = F.find(f => f.kind !== 'warn'), headline = lead ? lead.headline : a.rows.toLocaleString() + ' rows and ' + a.columns + ' columns, cleaned and ready to use.';
  const talking = F.filter(f => f.kind !== 'warn').slice(0, 3).map(f => f.talk || f.headline);
  if (fl.length) talking.push(res.flagged.length + ' row' + (res.flagged.length > 1 ? 's were' : ' was') + ' marked for a second look before the numbers are final.');
  const steps = [];
  if (fl.length) steps.push('Ask the data owner to confirm ' + (fl.length > 3 ? 'the ' + fl.length + ' marked rows' : 'row' + (fl.length > 1 ? 's ' : ' ') + fl.map(f => f.row).join(', ')) + '.');
  if (filled > 0) { const worst = columns.map(k => ({ k, m: (res.before.cols.find(x => x.name === k.name) || {}).missing || 0 })).filter(x => x.m > 0).sort((p, q) => q.m - p.m).slice(0, 2).map(x => x.k.label); steps.push(filled.toLocaleString() + ' blank cells were estimated' + (worst.length ? ' (most in ' + worst.join(' and ') + ')' : '') + '. Treat those cells as good guesses, not recorded facts.'); }
  const skewed = F.find(f => f.kind === 'numbers' && /quote the typical/.test(f.meaning)); if (skewed) steps.push('For ' + skewed.title.replace('Typical ', '') + ', quote the typical value instead of the average.');
  if (removed > 0) steps.push(removed.toLocaleString() + ' repeated or empty row' + (removed > 1 ? 's were' : ' was') + ' removed. Keep the original file in case anyone asks.');
  const gapCol = res.before.cols.filter(x => x.missing / Math.max(1, b.rows) > 0.3)[0]; if (gapCol) steps.push('"' + gapCol.name + '" was ' + Math.round(gapCol.missing / b.rows * 100) + '% blank in the original. Think about how to collect it more completely.');
  const cmp = F.find(f => f.kind === 'compare'); if (cmp) steps.push('Look into why ' + cmp.title.toLowerCase() + ' differs. That is the most interesting pattern in this file.');
  if (!steps.length) steps.push('Nothing urgent. The file is clean and consistent, so you can use it as it is.');
  const words = { integer: 'Whole number', number: 'Number with decimals', date: 'Date', boolean: 'Yes / No', category: 'Label (a few repeating choices)', text: 'Free text', empty: 'Empty' };
  return {
    headline, findings: F.slice(0, 7), talking, nextSteps: steps.slice(0, 5), flaggedRows: fl, blankPct, filled, removed,
    glossary: columns.map(k => ({ name: k.name, kind: words[k.type] || k.type, example: String(k.example).slice(0, 30), idLike: k.idLike, blanksBefore: (res.before.cols.find(x => x.name === k.name) || {}).missing || 0 })),
    numberTable: nums.slice(0, 8).map(k => ({ name: k.label, typical: fmt(k.s.median), low: fmt(k.s.min), high: fmt(k.s.max), average: fmt(k.s.mean) })),
    blankChart: res.before.cols.filter(x => x.missing > 0).sort((p, q) => q.missing - p.missing).slice(0, 8).map(x => ({ label: x.name, value: x.missing, sub: Math.round(x.missing / Math.max(1, b.rows) * 100) + '%' }))
  };
}
function cleanAndAnalyze(table, opts, onStep) {
  const res = core.clean(table, opts, onStep);
  if (onStep) onStep('Looking for patterns in your data');
  try { res.analysis = analyze(res); } catch (e) { res.analysis = null; res.analysisError = String((e && e.message) || e); }
  return res;
}
module.exports = { analyze, cleanAndAnalyze, fmt, label };
