'use strict';
/* Builds the meeting report: one self-contained HTML page, no external files.
   Every sentence comes from the analysis of the user's own data. */
const { render, esc } = require('./charts');
const { fmt } = require('./analyze');

const CSS = `
:root{--ink:#1d2023;--ink2:#2a2e32;--sand:#ddd6cc;--paper:#faf8f4;--line:#e7e1d7;--mute:#6a665f;--blue:#3b6ea5;--green:#3f9a5b;--amber:#d9922e;--red:#c9503f;--font:"Montserrat","Poppins","Segoe UI",system-ui,-apple-system,sans-serif}
*{box-sizing:border-box}html{background:#ece7de}
body{margin:0;color:var(--ink);font-family:var(--font);font-size:15px;line-height:1.6;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.wrap{max-width:900px;margin:0 auto;background:var(--paper);box-shadow:0 10px 40px rgba(0,0,0,.12)}
.cover{position:relative;overflow:hidden;padding:44px 44px 36px;background:var(--ink);color:var(--sand)}
.cover::after{content:"";position:absolute;right:-120px;top:-120px;width:340px;height:340px;border-radius:50%;background:#2a2e32}
.cover>*{position:relative;z-index:1}
.brand{display:flex;align-items:center;gap:10px;font-size:11px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;color:#b9b2a8}
.brand i{display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--amber)}
.cover h1{margin:18px 0 6px;font-size:13px;font-weight:700;letter-spacing:.06em;color:#b9b2a8;word-break:break-all}
.cover .big{margin:0;font-size:32px;font-weight:800;line-height:1.18;letter-spacing:-.01em;max-width:680px;color:#fff}
.cover .date{margin-top:14px;font-size:12px;color:#b9b2a8}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:28px}
.kpi{padding:14px 16px;border-radius:16px;background:var(--ink2)}
.kpi b{display:block;font-size:26px;font-weight:800;color:#fff;line-height:1.1}
.kpi span{display:block;margin-top:4px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#b9b2a8}
.kpi em{display:block;margin-top:2px;font-style:normal;font-size:11.5px;color:#8fd18a;font-weight:700}
.body{padding:30px 44px 20px}
h2{margin:34px 0 4px;font-size:12px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:var(--mute)}
h2:first-child{margin-top:0}
.lead{margin:0 0 14px;color:var(--mute);font-size:13.5px}
.say{padding:20px 24px;border-radius:18px;background:#fff3d6;border:1px solid #f0d89b;box-shadow:3px 4px 0 #f0d89b}
.say h3{margin:0 0 8px;font-size:13px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:#7a5513}
.say ul{margin:0;padding-left:20px}.say li{margin:5px 0;font-size:15px;font-weight:600}
.card{margin:16px 0;padding:22px 24px;border:1px solid var(--line);border-radius:20px;background:#fff;break-inside:avoid;page-break-inside:avoid}
.card .tt{display:flex;align-items:center;gap:12px}
.num{display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:50%;background:var(--ink);color:var(--sand);font-size:12px;font-weight:800}
.card h3{margin:0;font-size:17px;font-weight:800;line-height:1.25}
.card p{margin:12px 0 0}
.chart{margin-top:14px;padding:8px 6px 4px;border-radius:14px;background:#fdfcfa;border:1px solid var(--line)}
.mean{display:flex;gap:10px;margin-top:14px;padding:12px 14px;border-radius:12px;background:#eef4fa;font-size:13.5px}
.mean b{flex:none;color:var(--blue)}
.card.warn{border-left:6px solid var(--amber)}.card.warn .mean{background:#fff3d6}.card.warn .mean b{color:#7a5513}
.card.compare{border-left:6px solid var(--green)}.card.link{border-left:6px solid var(--blue)}.card.time{border-left:6px solid #7b61b8}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}
th{padding:9px 10px;border-bottom:2px solid var(--ink);text-align:left;font-size:10.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}
td{padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:top}
td.n{text-align:right;font-weight:800;white-space:nowrap}
.old{padding:1px 6px;border-radius:6px;background:#fbe3df;color:#8e2f22;text-decoration:line-through}
.new{padding:1px 6px;border-radius:6px;background:#dff1e4;color:#256b3a}
.tag{display:inline-block;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;background:#ece7de;color:var(--ink)}
.tag.ml{background:#dbe8f5;color:#27527f}.tag.dl{background:#e6def5;color:#4c3a82}
.todo{list-style:none;margin:8px 0 0;padding:0}
.todo li{display:flex;gap:12px;margin:8px 0;padding:12px 14px;border:1px solid var(--line);border-radius:14px;background:#fff;font-weight:600}
.todo li::before{content:"";flex:none;width:18px;height:18px;margin-top:2px;border:2px solid var(--ink);border-radius:5px}
details{margin:12px 0;padding:14px 18px;border:1px solid var(--line);border-radius:14px;background:#fff}
summary{cursor:pointer;font-weight:800}
details p,details li{color:var(--mute);font-size:13.5px}
.foot{padding:20px 44px 36px;color:var(--mute);font-size:12px}
.btn{display:inline-block;margin:0 0 18px;padding:10px 18px;border:0;border-radius:999px;background:var(--ink);color:var(--sand);font:inherit;font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;cursor:pointer}
.toc{margin:0 0 6px;padding:0;list-style:none}.toc li{padding:8px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:12px;font-weight:700}
.toc span{color:var(--mute);font-weight:600}
.file{break-before:page;page-break-before:always}.file:first-of-type{break-before:auto;page-break-before:auto}
@media (max-width:640px){.cover,.body,.foot{padding-left:20px;padding-right:20px}.kpis{grid-template-columns:1fr 1fr}.cover .big{font-size:24px}}
@media print{html{background:#fff}.wrap{box-shadow:none;max-width:none}.btn{display:none}@page{margin:12mm}}
`;
const KIND = { rule: ['Basic', ''], ml: ['Smart', 'ml'], dl: ['AI', 'dl'] };
const ex = (res, step) => {
  const map = { trim: ['extra spaces'], missing: ['blank marker'], types: ['number format', 'date format', 'yes/no to true/false'], fuzzy: ['similar spelling'], impute: ['KNN', 'median'], impute_cat: ['most common'], outliers: ['capped outlier'] }[step.id];
  if (!map) return '';
  for (const k of map) { const e = (res.examples && res.examples[k] || [])[0]; if (e) { const q = step.id === 'trim' ? '"' : ''; return '<span class="old">' + q + esc(e.before === '' ? '(blank)' : e.before) + q + '</span> \u2192 <span class="new">' + q + esc(e.after === '' ? '(blank)' : e.after) + q + '</span> <span style="color:#6a665f">row ' + (e.r + 1) + ', ' + esc(e.c) + '</span>'; } }
  return '';
};
function fileSection(r, idx, multi) {
  const res = r.res, A = res.analysis, b = res.before, a = res.after, fixed = (res.changes || []).length >= 400 ? '400+' : String((res.changes || []).length);
  const cells = res.steps.reduce((t, s) => t + (['trim', 'missing', 'types', 'fuzzy', 'impute', 'impute_cat', 'outliers'].includes(s.id) ? s.n : 0), 0);
  let h = '<section class="file">';
  if (multi) h += '<h2>File ' + (idx + 1) + '</h2><p class="big2" style="margin:0 0 14px;font-size:22px;font-weight:800;word-break:break-all">' + esc(r.rel) + '</p>';
  if (A) {
    h += '<h2>' + (multi ? 'The short version' : 'The short version') + '</h2><div class="say"><h3>Say this in the meeting</h3><ul>' + A.talking.map(t => '<li>' + esc(t) + '</li>').join('') + '<li>Data quality score: ' + b.health + ' before cleaning, ' + a.health + ' after (out of 100).</li></ul></div>';
    h += '<h2>What we found</h2><p class="lead">Each point below was worked out from this file only. Charts show real values on labelled scales.</p>';
    A.findings.forEach((f, i) => {
      h += '<div class="card ' + esc(f.kind) + '"><div class="tt"><span class="num">' + String(i + 1).padStart(2, '0') + '</span><h3>' + esc(f.headline) + '</h3></div><p>' + esc(f.text) + '</p>' + (f.chart ? '<div class="chart">' + render(f.chart, 'paper') + '</div>' : '') + '<div class="mean"><b>What this means</b><span>' + esc(f.meaning) + '</span></div></div>';
    });
    if (!A.findings.length) h += '<div class="card"><p>This file is too small or too uniform to show clear patterns. Its numbers and counts are in the tables below.</p></div>';
    if (A.numberTable.length) h += '<div class="card"><h3>Numbers at a glance</h3><table><tr><th>Column</th><th>Typical</th><th>Average</th><th>Lowest</th><th>Highest</th></tr>' + A.numberTable.map(x => '<tr><td>' + esc(x.name) + '</td><td class="n">' + esc(x.typical) + '</td><td class="n">' + esc(x.average) + '</td><td class="n">' + esc(x.low) + '</td><td class="n">' + esc(x.high) + '</td></tr>').join('') + '</table><p style="font-size:12.5px;color:#6a665f">Typical means the middle value: half the rows are below it and half above.</p></div>';
  }
  h += '<h2>What we cleaned</h2><p class="lead">Your original file was not changed. These are the fixes made in the cleaned copy.</p><div class="card"><table><tr><th>Fix</th><th>What it means</th><th style="text-align:right">Count</th></tr>' +
    res.steps.map(s => { const k = KIND[s.kind] || KIND.rule, e = ex(res, s); return '<tr><td><span class="tag ' + k[1] + '">' + k[0] + '</span> <b>' + esc(s.title) + '</b></td><td>' + esc(s.detail) + (e ? '<br>' + e : '') + '</td><td class="n">' + s.n.toLocaleString() + '</td></tr>'; }).join('') + '</table></div>';
  if (A && A.flaggedRows.length) h += '<h2>Please double-check</h2><p class="lead">We did not change these rows. They just look different from the rest.</p><div class="card warn"><table><tr><th>Row</th><th>Why it stands out</th><th>First values in the row</th></tr>' + A.flaggedRows.slice(0, 12).map(f => '<tr><td class="n">' + f.row + '</td><td>' + (f.best ? esc(f.best.k.label) + ' is ' + esc(fmt(f.best.x)) + ' (typical: ' + esc(fmt(f.best.k.s.median)) + ')' : esc(f.why)) + '</td><td>' + esc(f.values.join(', ')) + '</td></tr>').join('') + '</table>' + (A.flaggedRows.length > 12 ? '<p style="font-size:12.5px">Showing 12 of ' + A.flaggedRows.length + '.</p>' : '') + '</div>';
  if (A) {
    h += '<h2>Next steps</h2><ul class="todo">' + A.nextSteps.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul>';
    h += '<h2>Your columns, explained</h2><div class="card"><table><tr><th>Column</th><th>What it holds</th><th>Example</th><th style="text-align:right">Blanks before</th></tr>' + A.glossary.map(g => '<tr><td><b>' + esc(g.name) + '</b>' + (g.idLike ? ' <span class="tag">ID</span>' : '') + '</td><td>' + esc(g.kind) + '</td><td>' + esc(g.example) + '</td><td class="n">' + g.blanksBefore.toLocaleString() + '</td></tr>').join('') + '</table></div>';
  }
  return h + '</section>';
}
function build(results, opt) {
  opt = opt || {}; const multi = results.length > 1, now = new Date(), date = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const tot = results.reduce((t, r) => { t.rows += r.res.after.rows; t.fixed += r.res.steps.reduce((x, s) => x + (['trim', 'missing', 'types', 'fuzzy', 'impute', 'impute_cat', 'outliers'].includes(s.id) ? s.n : 0), 0); t.before += r.res.before.health; t.after += r.res.after.health; t.flag += (r.res.flagged || []).length; return t; }, { rows: 0, fixed: 0, before: 0, after: 0, flag: 0 });
  const first = results[0], A0 = first.res.analysis;
  const title = multi ? (opt.name || 'Project') + ': ' + results.length + ' data files' : first.rel;
  const big = multi ? 'We cleaned ' + results.length + ' files and checked ' + tot.rows.toLocaleString() + ' rows.' : (A0 ? A0.headline : 'Your data is clean and ready.');
  let h = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Data report: ' + esc(title) + '</title><style>' + CSS + '</style></head><body><div class="wrap">';
  h += '<header class="cover"><div class="brand"><i></i>CodeScale AI &middot; Data report</div><h1>' + esc(title) + '</h1><p class="big">' + esc(big) + '</p><div class="date">Prepared ' + esc(date) + '</div><div class="kpis">' +
    '<div class="kpi"><b>' + tot.rows.toLocaleString() + '</b><span>Rows checked</span></div>' +
    '<div class="kpi"><b>' + (multi ? results.length : first.res.after.columns) + '</b><span>' + (multi ? 'Files' : 'Columns') + '</span></div>' +
    '<div class="kpi"><b>' + tot.fixed.toLocaleString() + '</b><span>Cells fixed</span></div>' +
    '<div class="kpi"><b>' + Math.round(tot.after / results.length) + '/100</b><span>Data quality</span><em>was ' + Math.round(tot.before / results.length) + '/100</em></div></div></header><div class="body">';
  if (opt.print) h += '<button class="btn" onclick="window.print()">Print or save as PDF</button>';
  if (multi) {
    h += '<h2>Inside this report</h2><ul class="toc">' + results.map((r, i) => '<li>' + esc(r.rel) + '<span>' + r.res.after.rows.toLocaleString() + ' rows &middot; quality ' + r.res.after.health + '/100</span></li>').join('') + '</ul>';
    const heads = results.filter(r => r.res.analysis && r.res.analysis.findings.length).map(r => '<li><b>' + esc(r.rel) + ':</b> ' + esc(r.res.analysis.headline) + '</li>');
    if (heads.length) h += '<h2>One line per file</h2><div class="say"><h3>Say this in the meeting</h3><ul>' + heads.join('') + (tot.flag ? '<li>' + tot.flag + ' row' + (tot.flag > 1 ? 's were' : ' was') + ' marked across all files for a second look.</li>' : '') + '</ul></div>';
  }
  results.forEach((r, i) => { h += fileSection(r, i, multi); });
  h += '<details><summary>How this report was made</summary><p>The cleaning and checking ran on your computer. Nothing was uploaded. Your original files were not changed.</p><ul><li><b>Basic</b> fixes follow clear rules, such as removing extra spaces or turning "12/03/2024" into 2024-03-12.</li><li><b>Smart</b> fixes learn from your own rows. For example, a blank number is estimated from the five most similar rows, and different spellings of one word are joined.</li><li><b>AI</b> check (only when switched on) trains a small neural network on your numbers to spot rows that do not fit the usual pattern.</li><li>Statements like "rise together" use a rank-based link strength, so one extreme value cannot fake or hide a pattern. A link is not proof of cause.</li><li>Estimated cells are good guesses, not recorded facts. Check them before quoting exact values.</li></ul></details></div>';
  h += '<footer class="foot">Made with CodeScale AI &middot; ' + esc(date) + '</footer></div></body></html>';
  return h;
}
module.exports = { build };
