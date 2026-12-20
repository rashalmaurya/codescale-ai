'use strict';
/* CodeScale Data Cleaner core. Pure JavaScript, no dependencies.
   Runs in the extension host (Node). Parsing, profiling, rule cleaning,
   machine learning (KNN imputation, Isolation Forest, fuzzy category merge)
   and deep learning (a small autoencoder for anomalies and imputation). */

const MISSING = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', 'nil', '-', '--', '?', 'missing', 'undefined', '#n/a']);
const TRUE_S = new Set(['true', 'yes', 'y', 't']);
const FALSE_S = new Set(['false', 'no', 'n', 'f']);

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/* ---------- parsing ---------- */
function parseDelimited(text, delim) {
  const rows = []; let row = [], cell = '', q = false;
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => !(r.length === 1 && r[0].trim() === ''));
}
function sniffDelim(text) {
  const head = text.split(/\r?\n/).slice(0, 5).join('\n');
  let best = ',', n = -1;
  for (const d of [',', '\t', ';', '|']) { const k = head.split(d).length; if (k > n) { n = k; best = d; } }
  return best;
}
function tableFromObjects(list) {
  const headers = [];
  const seen = new Set();
  for (const o of list) for (const k of Object.keys(o || {})) if (!seen.has(k)) { seen.add(k); headers.push(k); }
  const rows = list.map(o => headers.map(h => { const v = o ? o[h] : ''; return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); }));
  return { headers, rows };
}
function parse(text, ext) {
  ext = String(ext || '').toLowerCase().replace('.', '');
  if (ext === 'json') {
    let data = JSON.parse(text);
    if (!Array.isArray(data)) { const arr = Object.values(data).find(Array.isArray); data = arr || [data]; }
    return { format: 'json', ...tableFromObjects(data.map(x => (x && typeof x === 'object' && !Array.isArray(x)) ? x : { value: x })) };
  }
  if (ext === 'jsonl' || ext === 'ndjson') {
    const list = text.split(/\r?\n/).filter(l => l.trim()).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    return { format: 'jsonl', ...tableFromObjects(list) };
  }
  const delim = ext === 'tsv' ? '\t' : sniffDelim(text);
  const all = parseDelimited(text, delim);
  if (!all.length) return { format: 'csv', delim, headers: [], rows: [] };
  const width = Math.max(...all.map(r => r.length));
  const headers = all[0].map((h, i) => String(h || '').trim() || 'column_' + (i + 1));
  while (headers.length < width) headers.push('column_' + (headers.length + 1));
  const rows = all.slice(1).map(r => { const x = r.slice(0, width); while (x.length < width) x.push(''); return x; });
  return { format: ext === 'tsv' ? 'tsv' : 'csv', delim, headers, rows };
}
function csvCell(v, d) { v = v == null ? '' : String(v); return (v.includes(d) || v.includes('"') || /[\r\n]/.test(v) || /^\s|\s$/.test(v)) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function serialize(table, format) {
  if (format === 'json') return JSON.stringify(table.rows.map(r => Object.fromEntries(table.headers.map((h, i) => [h, typed(r[i])]))), null, 2);
  if (format === 'jsonl') return table.rows.map(r => JSON.stringify(Object.fromEntries(table.headers.map((h, i) => [h, typed(r[i])])))).join('\n');
  const d = format === 'tsv' ? '\t' : ',';
  return [table.headers, ...table.rows].map(r => r.map(c => csvCell(c, d)).join(d)).join('\n') + '\n';
}
function typed(v) { if (v === '' || v == null) return null; if (/^-?\d+(\.\d+)?$/.test(v) && v.length < 16) return Number(v); if (v === 'true') return true; if (v === 'false') return false; return v; }

/* ---------- value helpers ---------- */
const isMissing = v => MISSING.has(String(v == null ? '' : v).trim().toLowerCase());
function toNum(v) {
  let s = String(v == null ? '' : v).trim();
  if (!s) return null;
  let neg = false; if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  let pct = false; if (s.endsWith('%')) { pct = true; s = s.slice(0, -1); }
  s = s.replace(/^[\s$€£₹¥]+|[\s$€£₹¥]+$/g, '').replace(/^(rs\.?|inr|usd|eur)\s*/i, '');
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  let n = Number(s); if (!isFinite(n)) return null;
  if (neg) n = -n; if (pct) n = n / 100 * 100;
  return n;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function toDate(v) {
  const s = String(v || '').trim(); if (!s) return null;
  let m, y, mo, d;
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) { y = +m[3]; const a = +m[1], b = +m[2]; if (a > 12) { d = a; mo = b; } else if (b > 12) { mo = a; d = b; } else { d = a; mo = b; } }
  else if ((m = /^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -,]*(\d{4})$/.exec(s))) { d = +m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; y = +m[3]; }
  else if ((m = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/.exec(s))) { mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; d = +m[2]; y = +m[3]; }
  else return null;
  if (!mo || mo > 12 || d < 1 || d > 31 || y < 1000) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d)); if (dt.getUTCMonth() !== mo - 1) return null;
  return dt.toISOString().slice(0, 10);
}
function snake(h) { return String(h).trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'column'; }

/* ---------- profiling ---------- */
function inferType(values) {
  const vals = values.filter(v => !isMissing(v)); if (!vals.length) return 'empty';
  const n = vals.length, share = f => vals.filter(f).length / n;
  if (share(v => TRUE_S.has(String(v).trim().toLowerCase()) || FALSE_S.has(String(v).trim().toLowerCase())) > 0.95 && new Set(vals.map(v => String(v).toLowerCase())).size <= 4) return 'boolean';
  if (share(v => toNum(v) !== null) > 0.9) return vals.every(v => { const x = toNum(v); return x === null || Number.isInteger(x); }) ? 'integer' : 'number';
  if (share(v => toDate(v) !== null) > 0.9) return 'date';
  const uniq = new Set(vals.map(v => String(v).trim().toLowerCase())).size;
  return uniq <= Math.max(20, n * 0.05) ? 'category' : 'text';
}
function stats(nums) {
  if (!nums.length) return null;
  const s = nums.slice().sort((a, b) => a - b), n = s.length, q = p => { const i = (n - 1) * p, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
  const mean = s.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  return { n, min: s[0], max: s[n - 1], mean, sd, q1: q(0.25), median: q(0.5), q3: q(0.75) };
}
function profile(table) {
  const cols = table.headers.map((h, ci) => {
    const raw = table.rows.map(r => r[ci]), type = inferType(raw), miss = raw.filter(isMissing).length;
    const present = raw.filter(v => !isMissing(v));
    const out = { name: h, type, missing: miss, unique: new Set(present.map(v => String(v).trim())).size };
    if (type === 'number' || type === 'integer') { const nums = present.map(toNum).filter(x => x !== null); out.stats = stats(nums); out.bad = present.length - nums.length; }
    else { const c = new Map(); present.forEach(v => { const k = String(v).trim(); c.set(k, (c.get(k) || 0) + 1); }); out.top = [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([v, n]) => ({ v: v.slice(0, 40), n })); }
    return out;
  });
  const keys = new Map(); let dup = 0; table.rows.forEach(r => { const k = JSON.stringify(r.map(v => String(v).trim())); if (keys.has(k)) dup++; else keys.set(k, 1); });
  const cells = table.rows.length * table.headers.length, missing = cols.reduce((a, c) => a + c.missing, 0);
  const health = cells ? Math.max(0, Math.round(100 - (missing / cells) * 60 - (dup / Math.max(1, table.rows.length)) * 30 - cols.reduce((a, c) => a + (c.bad || 0), 0) / Math.max(1, cells) * 100)) : 100;
  return { rows: table.rows.length, columns: cols.length, cols, duplicates: dup, missing, health };
}

/* ---------- machine learning ---------- */
function lev(a, b) {
  if (a === b) return 0; const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n);
  let prev = Array.from({ length: n + 1 }, (_, i) => i), prev2 = null;
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1); } prev2 = prev; prev = cur; }
  return prev[n];
}
/* Fuzzy merge: spellings within a small edit distance of a more common value join it. */
function fuzzyGroups(values) {
  const count = new Map(); values.forEach(v => count.set(v, (count.get(v) || 0) + 1));
  const order = [...count.entries()].sort((a, b) => b[1] - a[1]), map = new Map(), canon = [];
  for (const [v] of order) {
    const key = v.toLowerCase().replace(/[^a-z0-9]/g, ''); let hit = null;
    const dig = key.replace(/[^0-9]/g, '');
    for (const c of canon) { if (c.replace(/[^0-9]/g, '') !== dig) continue; const ck = c.toLowerCase().replace(/[^a-z0-9]/g, ''); const lim = Math.max(1, Math.floor(Math.max(ck.length, key.length) / 5)); if (ck === key || (Math.min(ck.length, key.length) >= 3 && lev(ck, key) <= lim && count.get(v) * 3 <= count.get(c))) { hit = c; break; } }
    if (hit) map.set(v, hit); else { canon.push(v); map.set(v, v); }
  }
  return map;
}
function matrix(table, colIdx, numCache) {
  return table.rows.map((r, i) => colIdx.map(ci => numCache[ci][i]));
}
function knnImpute(X, colStats, k, rand) {
  const n = X.length, d = X[0].length, Z = X.map(r => r.map((v, j) => v === null ? null : (v - colStats[j].mean) / (colStats[j].sd || 1)));
  const complete = []; for (let i = 0; i < n; i++) if (Z[i].filter(v => v !== null).length >= Math.max(1, d - 1)) complete.push(i);
  const pool = complete.length > 1500 ? complete.filter(() => rand() < 1500 / complete.length) : complete, filled = [];
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (!Z[i].some(v => v === null)) continue;
    const near = [];
    for (const p of pool) { if (p === i) continue; let s = 0, c = 0; for (let j = 0; j < d; j++) if (Z[i][j] !== null && Z[p][j] !== null) { s += (Z[i][j] - Z[p][j]) ** 2; c++; } if (c) near.push([s / c, p]); }
    near.sort((a, b) => a[0] - b[0]);
    for (let j = 0; j < d; j++) if (Z[i][j] === null) {
      const nb = near.filter(x => Z[x[1]][j] !== null).slice(0, k); if (!nb.length) continue;
      const w = nb.map(x => 1 / (x[0] + 1e-6)), sw = w.reduce((a, b) => a + b, 0);
      filled.push([i, j, nb.reduce((a, x, t) => a + (Z[x[1]][j] * colStats[j].sd + colStats[j].mean) * w[t], 0) / sw]); count++;
    }
  }
  return filled;
}
/* Isolation Forest: rows that are easy to separate from the rest score near 1. */
function isoForest(X, rand, trees = 60, sub = 256) {
  const n = X.length, d = X[0].length, psi = Math.min(sub, n), lim = Math.ceil(Math.log2(Math.max(2, psi)));
  const c = m => m <= 1 ? 0 : 2 * (Math.log(m - 1) + 0.5772156649) - 2 * (m - 1) / m;
  const build = (idx, depth) => {
    if (depth >= lim || idx.length <= 1) return { size: idx.length };
    const f = Math.floor(rand() * d); let lo = Infinity, hi = -Infinity; for (const i of idx) { lo = Math.min(lo, X[i][f]); hi = Math.max(hi, X[i][f]); }
    if (lo === hi) return { size: idx.length };
    const sp = lo + rand() * (hi - lo);
    return { f, sp, l: build(idx.filter(i => X[i][f] < sp), depth + 1), r: build(idx.filter(i => X[i][f] >= sp), depth + 1) };
  };
  const forest = []; for (let t = 0; t < trees; t++) { const idx = []; for (let i = 0; i < psi; i++) idx.push(Math.floor(rand() * n)); forest.push(build(idx, 0)); }
  const path = (x, nd, dep) => nd.f === undefined ? dep + c(nd.size) : path(x, x[nd.f] < nd.sp ? nd.l : nd.r, dep + 1);
  return X.map(x => Math.pow(2, -(forest.reduce((a, t) => a + path(x, t, 0), 0) / trees) / c(psi)));
}

/* ---------- deep learning: autoencoder ---------- */
function autoencoder(Z, opts, rand) {
  /* Z: standardized rows (no nulls). One hidden bottleneck layer with tanh, linear output,
     mini-batch gradient descent with momentum. Returns a reconstruct(row) function. */
  const d = Z[0].length, h = Math.max(2, Math.ceil(d * 0.6)), lr = 0.03, mom = 0.9;
  const init = (r, c) => Array.from({ length: r }, () => Array.from({ length: c }, () => (rand() - 0.5) * 2 * Math.sqrt(6 / (r + c))));
  let W1 = init(d, h), b1 = new Array(h).fill(0), W2 = init(h, d), b2 = new Array(d).fill(0);
  const vW1 = W1.map(r => r.map(() => 0)), vW2 = W2.map(r => r.map(() => 0)), vb1 = new Array(h).fill(0), vb2 = new Array(d).fill(0);
  const sample = Z.length > 4000 ? Z.filter(() => rand() < 4000 / Z.length) : Z, epochs = opts.epochs || Math.max(25, Math.min(120, Math.round(60000 / sample.length)));
  const fwd = x => { const a = new Array(h); for (let j = 0; j < h; j++) { let s = b1[j]; for (let i = 0; i < d; i++) s += x[i] * W1[i][j]; a[j] = Math.tanh(s); } const o = new Array(d); for (let k = 0; k < d; k++) { let s = b2[k]; for (let j = 0; j < h; j++) s += a[j] * W2[j][k]; o[k] = s; } return [a, o]; };
  let loss = 0;
  for (let ep = 0; ep < epochs; ep++) {
    const order = sample.map((_, i) => i).sort(() => rand() - 0.5); loss = 0;
    for (let s = 0; s < order.length; s += 32) {
      const batch = order.slice(s, s + 32), gW1 = W1.map(r => r.map(() => 0)), gW2 = W2.map(r => r.map(() => 0)), gb1 = new Array(h).fill(0), gb2 = new Array(d).fill(0);
      for (const bi of batch) {
        const x = sample[bi], noisy = opts.denoise ? x.map(v => v + (rand() - 0.5) * 0.2) : x, [a, o] = fwd(noisy), dO = o.map((v, k) => (v - x[k]) * 2 / d);
        loss += dO.reduce((acc, g) => acc + (g * d / 2) ** 2, 0) / d;
        for (let j = 0; j < h; j++) { let dh = 0; for (let k = 0; k < d; k++) { gW2[j][k] += a[j] * dO[k]; dh += W2[j][k] * dO[k]; } dh *= 1 - a[j] * a[j]; gb1[j] += dh; for (let i = 0; i < d; i++) gW1[i][j] += noisy[i] * dh; }
        for (let k = 0; k < d; k++) gb2[k] += dO[k];
      }
      const m = batch.length, up = (W, v, g) => { for (let i = 0; i < W.length; i++) for (let j = 0; j < W[i].length; j++) { v[i][j] = mom * v[i][j] - lr * g[i][j] / m; W[i][j] += v[i][j]; } };
      up(W1, vW1, gW1); up(W2, vW2, gW2); for (let j = 0; j < h; j++) { vb1[j] = mom * vb1[j] - lr * gb1[j] / m; b1[j] += vb1[j]; } for (let k = 0; k < d; k++) { vb2[k] = mom * vb2[k] - lr * gb2[k] / m; b2[k] += vb2[k]; }
    }
    if (opts.onEpoch && (ep % 5 === 0 || ep === epochs - 1)) opts.onEpoch(ep + 1, epochs, loss / order.length);
  }
  return { reconstruct: x => fwd(x)[1], loss: loss / sample.length, hidden: h, epochs };
}

/* ---------- the cleaning pipeline ---------- */
const DEFAULTS = { trim: true, missingTokens: true, headers: false, types: true, dates: true, dedupe: true, dropEmpty: true, fuzzy: true, impute: 'knn', outliers: 'flag', outlierMethod: 'forest', deep: true, seed: 7 };
function clean(input, userOpts, onStep) {
  const o = { ...DEFAULTS, ...(userOpts || {}) }, rand = rng(o.seed), say = onStep || (() => {});
  const t = { headers: input.headers.slice(), rows: input.rows.map(r => r.slice()) };
  const steps = [], changes = [], examples = {}, note = (id, title, n, detail, kind) => steps.push({ id, title, n, detail: detail || '', kind: kind || 'rule' });
  const mark = (r, c, before, after, why) => { const ch = { r, c: t.headers[c], before, after, why }; if (changes.length < 400) changes.push(ch); const ex = examples[why] || (examples[why] = []); if (ex.length < 3 && before !== after) ex.push(ch); };
  const before = profile({ headers: input.headers, rows: input.rows.filter(r => r.some(v => String(v).trim() !== '')) });

  if (o.trim) { say('Removing extra spaces'); let n = 0; t.rows.forEach((r, i) => r.forEach((v, c) => { const s = String(v).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim(); if (s !== v) { n++; mark(i, c, v, s, 'extra spaces'); r[c] = s; } })); note('trim', 'Removed extra spaces', n, 'Spaces at the start or end of a cell, and double spaces'); }
  if (o.missingTokens) { say('Spotting blank cells'); let n = 0; t.rows.forEach((r, i) => r.forEach((v, c) => { if (v !== '' && isMissing(v)) { n++; mark(i, c, v, '', 'blank marker'); r[c] = ''; } })); note('missing', 'Turned "NA", "null" and "-" into proper blanks', n, 'So the tool can tell what is really missing'); }
  if (o.headers) { say('Tidying column names'); const seen = new Map(); let n = 0; t.headers = t.headers.map(h => { let s = snake(h); const k = seen.get(s) || 0; seen.set(s, k + 1); if (k) s += '_' + (k + 1); if (s !== h) n++; return s; }); note('headers', 'Tidied column names', n, 'Spaces and capitals became lower_case_with_underscores'); }
  if (o.dropEmpty) {
    say('Removing empty rows'); const keepR = t.rows.filter(r => r.some(v => v !== '')), dr = t.rows.length - keepR.length; t.rows = keepR;
    const keepC = t.headers.map((h, c) => t.rows.some(r => r[c] !== '')); const dc = keepC.filter(k => !k).length;
    if (dc) { t.headers = t.headers.filter((_, c) => keepC[c]); t.rows = t.rows.map(r => r.filter((_, c) => keepC[c])); }
    note('empty', 'Removed completely empty rows and columns', dr + dc, (dr === 1 ? '1 empty row' : dr + ' empty rows') + ', ' + (dc === 1 ? '1 empty column' : dc + ' empty columns'));
  }
  const types = t.headers.map((_, c) => inferType(t.rows.map(r => r[c])));
  if (o.types) {
    say('Making numbers and dates consistent'); let n = 0;
    types.forEach((ty, c) => t.rows.forEach((r, i) => {
      const v = r[c]; if (v === '') return; let nv = v;
      if (ty === 'number' || ty === 'integer') { const x = toNum(v); if (x === null) { nv = ''; } else nv = String(Math.round(x * 1e8) / 1e8); }
      else if (ty === 'boolean') nv = TRUE_S.has(v.toLowerCase()) ? 'true' : FALSE_S.has(v.toLowerCase()) ? 'false' : '';
      else if (ty === 'date' && o.dates) { const x = toDate(v); nv = x === null ? '' : x; }
      if (nv !== v) { n++; mark(i, c, v, nv, ty === 'date' ? 'date format' : ty === 'boolean' ? 'yes/no to true/false' : 'number format'); r[c] = nv; }
    }));
    note('types', 'Made numbers, dates and yes/no answers consistent', n, 'Like "\u20b91,200" to 1200 and "12/03/2024" to 2024-03-12');
  }
  if (o.fuzzy) {
    say('Joining similar spellings'); let n = 0;
    types.forEach((ty, c) => { if (ty !== 'category') return; const vals = t.rows.map(r => r[c]).filter(Boolean); if (new Set(vals).size > 300) return; const map = fuzzyGroups(vals); t.rows.forEach((r, i) => { const m = map.get(r[c]); if (r[c] && m !== r[c]) { n++; mark(i, c, r[c], m, 'similar spelling'); r[c] = m; } }); });
    note('fuzzy', 'Joined different spellings of the same thing', n, 'Spelling slips and capital letters, like Mumbai and mumbai', 'ml');
  }
  if (o.dedupe) {
    say('Removing repeated rows'); const seen = new Set(), keep = []; let n = 0; t.rows.forEach((r, i) => { const k = JSON.stringify(r); if (seen.has(k)) { n++; mark(i, 0, '(row)', '(removed)', 'duplicate'); } else { seen.add(k); keep.push(r); } }); t.rows = keep; note('dedupe', 'Removed repeated rows', n, 'Rows that were exactly the same as an earlier row');
  }
  const numCols = t.headers.map((_, c) => c).filter(c => types[c] === 'number' || types[c] === 'integer');
  const num = {}; numCols.forEach(c => { num[c] = t.rows.map(r => r[c] === '' ? null : Number(r[c])); });
  const cs = {}; numCols.forEach(c => { cs[c] = stats(num[c].filter(x => x !== null)) || { mean: 0, sd: 1 }; });
  const flagged = [];
  /* outliers first, so wild values do not bend the imputation */
  if (o.outliers !== 'off' && numCols.length && t.rows.length >= 12) {
    say('Looking for unusual values'); const bad = new Map();
    numCols.forEach(c => { const s = cs[c]; if (!s || s.n < 10) return; const iqr = s.q3 - s.q1, lo = s.q1 - 3 * iqr, hi = s.q3 + 3 * iqr; if (iqr === 0) return; num[c].forEach((x, i) => { if (x !== null && (x < lo || x > hi)) { if (!bad.has(i)) bad.set(i, []); bad.get(i).push(c); } }); });
    let multi = 0;
    if (o.outlierMethod === 'forest' && numCols.length >= 2) {
      const X = t.rows.map((_, i) => numCols.map(c => num[c][i] === null ? cs[c].mean : (num[c][i] - cs[c].mean) / (cs[c].sd || 1) * 1)), Z = X.map((r, i) => r.map((v, j) => num[numCols[j]][i] === null ? 0 : v));
      const sc = isoForest(Z, rand), sorted = sc.slice().sort((a, b) => a - b), cut = Math.max(0.66, sorted[Math.floor(sorted.length * 0.985)]);
      sc.forEach((s, i) => { if (s > cut && !bad.has(i)) { bad.set(i, ['pattern']); multi++; } });
    }
    let n = 0;
    if (o.outliers === 'cap') { bad.forEach((cols, i) => cols.forEach(c => { if (c === 'pattern') return; const s = cs[c], iqr = s.q3 - s.q1, lo = s.q1 - 3 * iqr, hi = s.q3 + 3 * iqr, x = num[c][i], nx = Math.min(hi, Math.max(lo, x)); if (nx !== x) { n++; mark(i, c, String(x), String(nx), 'capped outlier'); t.rows[i][c] = String(nx); num[c][i] = nx; } })); }
    else if (o.outliers === 'remove') { const drop = new Set(bad.keys()); n = drop.size; t.rows = t.rows.filter((_, i) => !drop.has(i)); numCols.forEach(c => { num[c] = num[c].filter((_, i) => !drop.has(i)); }); }
    else bad.forEach((cols, i) => { n++; flagged.push({ r: i, why: cols.map(c => c === 'pattern' ? 'unusual combination' : t.headers[c]).join(', ') }); });
    note('outliers', o.outliers === 'cap' ? 'Limited extreme values to a sensible range' : o.outliers === 'remove' ? 'Removed rows with extreme values' : 'Marked rows with unusual values', n, o.outliers === 'flag' ? 'Nothing was changed. These rows are listed so you can check them' : 'Values far outside what the rest of the file looks like', 'ml');
  }
  /* missing values */
  const holes = numCols.reduce((a, c) => a + num[c].filter(x => x === null).length, 0);
  const catHoles = t.headers.map((_, c) => c).filter(c => !numCols.includes(c) && t.rows.some(r => r[c] === ''));
  if (o.impute !== 'off' && holes) {
    say('Filling blank numbers'); let n = 0;
    if (o.impute === 'knn' && numCols.length >= 2) {
      const X = t.rows.map((_, i) => numCols.map(c => num[c][i])), filled = knnImpute(X, numCols.map(c => cs[c]), 5, rand);
      filled.forEach(([i, j, v]) => { const c = numCols[j], isInt = types[c] === 'integer', nv = isInt ? Math.round(v) : Math.round(v * 1e4) / 1e4; num[c][i] = nv; t.rows[i][c] = String(nv); n++; mark(i, c, '', String(nv), 'KNN'); });
    }
    numCols.forEach(c => { const s = stats(num[c].filter(x => x !== null)); if (!s) return; num[c].forEach((x, i) => { if (x === null) { const nv = types[c] === 'integer' ? Math.round(s.median) : Math.round(s.median * 1e4) / 1e4; num[c][i] = nv; t.rows[i][c] = String(nv); n++; mark(i, c, '', String(nv), 'median'); } }); });
    note('impute', o.impute === 'knn' ? 'Filled blank numbers using the most similar rows' : 'Filled blank numbers with the typical value', n, o.impute === 'knn' ? 'Each blank was estimated from the 5 rows most like it' : 'The middle value of that column was used', 'ml');
  }
  if (o.impute !== 'off' && catHoles.length) {
    let n = 0; catHoles.forEach(c => { if (types[c] === 'text' || types[c] === 'date') return; const cnt = new Map(); t.rows.forEach(r => { if (r[c]) cnt.set(r[c], (cnt.get(r[c]) || 0) + 1); }); const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0]; if (!top) return; t.rows.forEach((r, i) => { if (r[c] === '') { r[c] = top[0]; n++; mark(i, c, '', top[0], 'most common'); } }); });
    if (n) note('impute_cat', 'Filled blank labels with the most common one', n, 'Used for columns like city or status', 'ml');
  }
  /* deep learning */
  let deep = null;
  if (o.deep && numCols.length >= 2 && t.rows.length >= 30) {
    say('Teaching the AI what normal rows look like'); const cols = numCols.slice(0, 24);
    const Z = t.rows.map((_, i) => cols.map(c => { const s = cs[c]; const x = num[c][i]; return x === null ? 0 : Math.max(-6, Math.min(6, (x - s.mean) / (s.sd || 1))); }));
    const ae = autoencoder(Z, { denoise: true, onEpoch: (e, tot, l) => say('AI is learning your data (round ' + e + ' of ' + tot + ')') }, rand);
    const err = Z.map(z => { const r = ae.reconstruct(z); return r.reduce((a, v, k) => a + (v - z[k]) ** 2, 0) / z.length; });
    const s = stats(err), cut = Math.max(0.3, s.median + 5 * ((stats(err.map(e => Math.abs(e - s.median))) || { median: 0 }).median * 1.4826 || s.sd)), ranked = err.map((e, i) => [e, i]).filter(x => x[0] > cut).sort((a, b) => b[0] - a[0]).slice(0, Math.ceil(t.rows.length * 0.02));
    ranked.forEach(([e, i]) => { if (!flagged.some(f => f.r === i)) flagged.push({ r: i, why: 'autoencoder cannot rebuild this row (error ' + e.toFixed(2) + ')' }); });
    deep = { epochs: ae.epochs, hidden: ae.hidden, inputs: cols.length, loss: Math.round(ae.loss * 1e4) / 1e4, flagged: ranked.length };
    note('deep', 'Scanned for rows that do not fit the pattern', ranked.length, 'A small neural network learned how your ' + cols.length + ' number columns normally go together, then checked every row', 'dl');
  }
  const after = profile(t);
  return { table: t, steps, changes, examples, flagged: flagged.sort((a, b) => a.r - b.r).slice(0, 200), before, after, deep, options: o };
}

module.exports = { stats, snake, isMissing, parse, serialize, profile, clean, DEFAULTS, toNum, toDate, inferType, autoencoder, isoForest, knnImpute, fuzzyGroups, rng };
