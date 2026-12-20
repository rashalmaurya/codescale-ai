'use strict';
/* CodeScale Data Cleaner: extension-side handler. Loaded like the sdi folder:
   const { create } = require('./dataclean');  then  dc.handle(message, ctx).
   Messages from the panel start with "dc". Nothing here touches your files
   until you press a save button, and originals are never changed without a backup. */
const path = require('path');
const core = require('./core');
const { cleanAndAnalyze } = require('./analyze');
const { render } = require('./charts');
const { build: buildReport } = require('./report');

const DATA_EXT = new Set(['.csv', '.tsv', '.tab', '.json', '.jsonl', '.ndjson']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '__pycache__', '.venv', 'venv', 'env', 'dist', 'build', 'out', '.next', '.idea', '.vscode', 'target', '.cache', '.tox']);
const MAX_FILES = 500;
const MAX_BYTES = 150 * 1024 * 1024;
const CELL_STEPS = ['trim', 'missing', 'types', 'fuzzy', 'impute', 'impute_cat', 'outliers'];
const EXAMPLE_KEYS = { trim: ['extra spaces'], missing: ['blank marker'], types: ['number format', 'date format', 'yes/no to true/false'], fuzzy: ['similar spelling'], impute: ['KNN', 'median'], impute_cat: ['most common'], outliers: ['capped outlier'] };

function create({ vscode }) {
  const S = { files: [], root: '', isFolder: false, name: '', kind: 'file', results: new Map(), cancel: false, running: false, lastSaved: null, lastReport: null, worker: null };
  const tick = () => new Promise(r => setImmediate(r));
  const fmtOf = rel => { const e = path.extname(rel).toLowerCase(); return e === '.tab' ? 'tsv' : e.slice(1) === 'ndjson' ? 'jsonl' : e.slice(1); };
  const errText = e => String((e && e.message) || e || 'Something went wrong').split('\n')[0];

  async function looksTabular(uri) {
    try {
      const st = await vscode.workspace.fs.stat(uri); if (st.size > 8 * 1024 * 1024) return true;
      const d = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'));
      const list = Array.isArray(d) ? d : (d && typeof d === 'object' ? Object.values(d).find(Array.isArray) : null);
      return !!(list && list.length > 1 && list[0] && typeof list[0] === 'object' && !Array.isArray(list[0]));
    } catch { return false; }
  }

  async function collect(uri, isFolder) {
    const files = [], skipped = [];
    const add = async (u, rel, size) => {
      if (files.length >= MAX_FILES) { if (!skipped.some(s => s.why === 'limit')) skipped.push({ rel: '(more files)', why: 'limit' }); return; }
      if (size > MAX_BYTES) { skipped.push({ rel, why: 'Over 150 MB, too big to open safely' }); return; }
      files.push({ uri: u, rel, size, format: fmtOf(rel), id: 'd' + files.length });
    };
    const walk = async (dir, rel, depth) => {
      if (depth > 12) return;
      let list; try { list = await vscode.workspace.fs.readDirectory(dir); } catch { return; }
      list.sort((a, b) => a[0].localeCompare(b[0]));
      for (const [name, type] of list) {
        const child = vscode.Uri.joinPath(dir, name), r = rel ? rel + '/' + name : name;
        if (type & vscode.FileType.Directory) { if (!SKIP_DIRS.has(name)) await walk(child, r, depth + 1); }
        else if (type & vscode.FileType.File) {
          const ext = path.extname(name).toLowerCase();
          if (DATA_EXT.has(ext) && ext === '.json' && !(await looksTabular(child))) skipped.push({ rel: r, why: 'A settings file, not a table of data' });
          else if (DATA_EXT.has(ext)) { let size = 0; try { size = (await vscode.workspace.fs.stat(child)).size; } catch { /* ignore */ } await add(child, r, size); }
          else if (['.xlsx', '.xls', '.parquet', '.feather'].includes(ext)) skipped.push({ rel: r, why: 'Save it as CSV first, then it can be cleaned' });
        }
      }
    };
    if (isFolder) await walk(uri, '', 0);
    else { let size = 0; try { size = (await vscode.workspace.fs.stat(uri)).size; } catch { /* ignore */ } const name = path.basename(uri.fsPath); if (DATA_EXT.has(path.extname(name).toLowerCase())) await add(uri, name, size); else skipped.push({ rel: name, why: 'Not a CSV, TSV or JSON data file' }); }
    return { files, skipped };
  }

  function decode(bytes) {
    const b = Buffer.from(bytes);
    if (b.length > 1 && b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b.subarray ? b.subarray(2) : b.slice(2));
    let t = b.toString('utf8');
    if (t.indexOf('\uFFFD') !== -1) { try { t = new TextDecoder('windows-1252').decode(b); } catch { /* keep utf8 */ } }
    return t;
  }
  async function readTable(f) {
    const text = decode(await vscode.workspace.fs.readFile(f.uri));
    if (!text.trim()) throw new Error('This file is empty.');
    let t;
    try { t = core.parse(text, f.format); } catch (e) { throw new Error('This file could not be read as ' + f.format.toUpperCase() + ' (' + errText(e) + ').'); }
    if (!t.headers.length || !t.rows.length) throw new Error('No rows found. A data file needs a header line and at least one row.');
    return t;
  }

  async function scan(message, ctx) {
    const post = ctx.post;
    try {
      if (message.pick) {
        const folder = message.pick === 'folder';
        const picked = await vscode.window.showOpenDialog({ canSelectFiles: !folder, canSelectFolders: folder, canSelectMany: false, openLabel: folder ? 'Choose folder' : 'Choose data file', filters: folder ? undefined : { 'Data files': ['csv', 'tsv', 'tab', 'json', 'jsonl', 'ndjson'] } });
        if (picked && picked[0]) ctx.setTarget(picked[0], folder);
      }
      let uri = ctx.getTarget(), isFolder = ctx.targetIsFolder();
      if (!uri) { const a = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri; if (a && a.scheme === 'file' && DATA_EXT.has(path.extname(a.fsPath).toLowerCase())) { uri = a; isFolder = false; } }
      if (!uri) { const ws = vscode.workspace.workspaceFolders; if (ws && ws[0] && !message.pick) { uri = ws[0].uri; isFolder = true; } }
      if (!uri) { post({ command: 'dcScanned', target: null, files: [], skipped: [] }); return; }
      const { files, skipped } = await collect(uri, isFolder);
      S.files = files; S.root = isFolder ? uri.fsPath : path.dirname(uri.fsPath); S.isFolder = isFolder; S.name = path.basename(uri.fsPath) || uri.fsPath; S.results = new Map();
      let kind = 'file';
      if (isFolder) { kind = 'folder'; for (const m of ['package.json', 'pyproject.toml', 'requirements.txt', '.git', 'pom.xml', 'Cargo.toml', 'go.mod']) { try { await vscode.workspace.fs.stat(vscode.Uri.joinPath(uri, m)); kind = 'project'; break; } catch { /* next */ } } }
      S.kind = kind;
      post({ command: 'dcScanned', target: { name: S.name, kind }, files: files.map(f => ({ id: f.id, rel: f.rel, size: f.size, format: f.format })), skipped });
    } catch (e) { post({ command: 'dcScanned', target: null, files: [], skipped: [], error: errText(e) }); }
  }

  async function peek(message, ctx) {
    const f = S.files.find(x => x.id === message.id); if (!f) return;
    try {
      const t = await readTable(f), p = core.profile(t);
      ctx.post({ command: 'dcPeek', id: f.id, profile: { rows: p.rows, columns: p.columns, duplicates: p.duplicates, missing: p.missing, health: p.health, cols: p.cols.map(c => ({ name: c.name, type: c.type, missing: c.missing, unique: c.unique })) }, headers: t.headers, sample: t.rows.slice(0, 6) });
    } catch (e) { ctx.post({ command: 'dcPeek', id: f.id, error: errText(e) }); }
  }

  /* Heavy work runs in a worker thread so the extension host never freezes. */
  function cleanOffThread(table, opts, onStep) {
    let wt = null; try { wt = require('worker_threads'); } catch { /* no workers here */ }
    if (!wt || !wt.Worker || typeof __dirname !== 'string') return Promise.resolve().then(() => cleanAndAnalyze(table, opts, onStep));
    return new Promise((resolve, reject) => {
      const w = new wt.Worker(path.join(__dirname, 'worker.js'), { workerData: { table, opts } });
      S.worker = w; let settled = false;
      const end = fn => v => { if (settled) return; settled = true; S.worker = null; fn(v); };
      w.on('message', m => { if (m.t === 'step') onStep(m.what); else if (m.t === 'done') end(resolve)(m.res); else if (m.t === 'err') end(reject)(new Error(m.text)); });
      w.on('error', end(reject));
      w.on('exit', () => end(reject)(new Error(S.cancel ? 'cancelled' : 'The cleaning worker stopped early.')));
    });
  }

  const example = (res, step) => { const keys = EXAMPLE_KEYS[step.id]; if (!keys) return null; for (const k of keys) { const e = (res.examples && res.examples[k] || [])[0]; if (e) return { before: e.before, after: e.after, row: e.r + 1, col: e.c }; } return null; };
  const cellsFixed = res => res.steps.reduce((t, s) => t + (CELL_STEPS.includes(s.id) ? s.n : 0), 0);

  function payload(f, res) {
    const t = res.table, A = res.analysis;
    return {
      command: 'dcResult', id: f.id, rel: f.rel,
      before: { rows: res.before.rows, columns: res.before.columns, missing: res.before.missing, duplicates: res.before.duplicates, health: res.before.health },
      after: { rows: res.after.rows, columns: res.after.columns, missing: res.after.missing, health: res.after.health },
      cellsFixed: cellsFixed(res),
      steps: res.steps.map(s => Object.assign({}, s, { example: example(res, s) })), deep: res.deep,
      analysis: A ? {
        headline: A.headline, talking: A.talking, nextSteps: A.nextSteps, numberTable: A.numberTable,
        findings: A.findings.map(x => ({ id: x.id, kind: x.kind, title: x.title, headline: x.headline, text: x.text, meaning: x.meaning, svg: x.chart ? render(x.chart, 'dark') : '' })),
        flagged: A.flaggedRows.slice(0, 15).map(x => ({ row: x.row, why: x.best ? x.best.k.label + ' is ' + require('./analyze').fmt(x.best.x) + ', typical is ' + require('./analyze').fmt(x.best.k.s.median) : x.why, values: x.values })),
        flaggedTotal: (res.flagged || []).length,
        blankSvg: A.blankChart.length ? render({ type: 'bar', items: A.blankChart, valueLabel: 'blank cells in the original' }, 'dark') : ''
      } : null,
      analysisError: res.analysisError || '',
      cols: res.after.cols.map(c => ({ name: c.name, type: c.type })),
      changes: res.changes.slice(0, 60), changeTotal: res.changes.length,
      headers: t.headers, sample: t.rows.slice(0, 8)
    };
  }

  async function run(message, ctx) {
    if (S.running) return;
    const post = ctx.post, wanted = new Set(Array.isArray(message.ids) ? message.ids : []), picked = S.files.filter(f => wanted.has(f.id));
    if (!picked.length) { post({ command: 'dcError', text: 'Pick at least one file.' }); return; }
    S.running = true; S.cancel = false; S.results = new Map();
    const opts = Object.assign({}, message.options || {});
    try {
      let done = 0;
      for (const f of picked) {
        if (S.cancel) break;
        const prog = what => post({ command: 'dcProgress', done, total: picked.length, current: f.rel, what });
        prog('Opening the file');
        let table;
        try { await tick(); table = await readTable(f); } catch (e) { post({ command: 'dcFileFailed', id: f.id, rel: f.rel, text: errText(e) }); done++; continue; }
        await tick();
        let res;
        try { res = await cleanOffThread(table, opts, what => prog(what)); } catch (e) { if (S.cancel) break; post({ command: 'dcFileFailed', id: f.id, rel: f.rel, text: errText(e) }); done++; continue; }
        S.results.set(f.id, { f, res, rel: f.rel, format: table.format || f.format });
        post(payload(f, res));
        done++;
        await tick();
      }
      post({ command: 'dcDone', cancelled: S.cancel, count: S.results.size });
    } catch (e) { post({ command: 'dcError', text: errText(e) }); }
    finally { S.running = false; }
  }

  const cleanedName = rel => { const e = path.extname(rel); return rel.slice(0, rel.length - e.length) + '.cleaned' + e; };
  const outText = r => core.serialize(r.res.table, r.format === 'tsv' ? 'tsv' : r.format);

  async function save(message, ctx) {
    const post = ctx.post, chosen = (Array.isArray(message.ids) ? message.ids : []).map(id => S.results.get(id)).filter(Boolean);
    if (!chosen.length) { post({ command: 'dcSaved', note: 'Nothing to save yet.' }); return; }
    try {
      if (message.mode === 'replace') {
        const ok = await vscode.window.showWarningMessage('Replace ' + chosen.length + ' original file' + (chosen.length > 1 ? 's' : '') + ' with the cleaned version? A backup ending in .orig is kept next to each one.', { modal: true }, 'Replace');
        if (ok !== 'Replace') return;
        for (const r of chosen) { const bak = vscode.Uri.file(r.f.uri.fsPath + '.orig'); await vscode.workspace.fs.copy(r.f.uri, bak, { overwrite: true }); await vscode.workspace.fs.writeFile(r.f.uri, Buffer.from(outText(r), 'utf8')); }
        post({ command: 'dcSaved', note: 'Replaced ' + chosen.length + ' file' + (chosen.length > 1 ? 's' : '') + '. Backups end in .orig.' }); return;
      }
      if (chosen.length === 1) {
        const r = chosen[0], target = await vscode.window.showSaveDialog({ title: 'Save the cleaned file', defaultUri: vscode.Uri.file(path.join(path.dirname(r.f.uri.fsPath), path.basename(cleanedName(r.f.rel)))), saveLabel: 'Save cleaned file' });
        if (!target) return;
        await vscode.workspace.fs.writeFile(target, Buffer.from(outText(r), 'utf8')); S.lastSaved = target;
        post({ command: 'dcSaved', note: 'Saved ' + path.basename(target.fsPath) + '. Your original is untouched.', reveal: true }); return;
      }
      const parent = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Save here', title: 'Where should the cleaned files go?', defaultUri: vscode.Uri.file(path.dirname(S.root)) });
      if (!parent || !parent[0]) return;
      let dest = vscode.Uri.joinPath(parent[0], (path.basename(S.root) || 'data') + '-cleaned'), n = 1;
      for (;;) { try { await vscode.workspace.fs.stat(dest); n++; dest = vscode.Uri.joinPath(parent[0], (path.basename(S.root) || 'data') + '-cleaned-' + n); } catch { break; } }
      await vscode.workspace.fs.createDirectory(dest);
      for (const r of chosen) { const to = vscode.Uri.joinPath(dest, ...r.f.rel.split('/')); await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(to.fsPath))); await vscode.workspace.fs.writeFile(to, Buffer.from(outText(r), 'utf8')); }
      S.lastSaved = dest; post({ command: 'dcSaved', note: 'Saved ' + chosen.length + ' cleaned files to ' + path.basename(dest.fsPath) + '. Originals are untouched.', reveal: true });
    } catch (e) { post({ command: 'dcSaved', note: 'Could not save: ' + errText(e) }); }
  }

  /* The meeting report: view it inside VS Code, or save it as one HTML file anyone can open. */
  async function report(message, ctx) {
    const chosen = (Array.isArray(message.ids) ? message.ids : []).map(id => S.results.get(id)).filter(Boolean);
    if (!chosen.length) { ctx.post({ command: 'dcSaved', note: 'Clean a file first, then make the report.' }); return; }
    try {
      const name = S.name;
      if (message.action === 'view') {
        const panel = vscode.window.createWebviewPanel('codescaleDataReport', 'Data report: ' + (chosen.length > 1 ? name : chosen[0].rel), vscode.ViewColumn.Beside, { enableScripts: false });
        panel.webview.html = buildReport(chosen, { name, print: false });
        return;
      }
      const base = chosen.length > 1 ? name : path.basename(chosen[0].rel, path.extname(chosen[0].rel));
      const target = await vscode.window.showSaveDialog({ title: 'Save the meeting report', defaultUri: vscode.Uri.file(path.join(S.root, base + '.report.html')), saveLabel: 'Save report', filters: { 'Web page': ['html'] } });
      if (!target) return;
      await vscode.workspace.fs.writeFile(target, Buffer.from(buildReport(chosen, { name, print: true }), 'utf8')); S.lastReport = target;
      ctx.post({ command: 'dcSaved', note: 'Report saved as ' + path.basename(target.fsPath) + '. Open it in any browser, or print it to PDF.', openReport: true });
    } catch (e) { ctx.post({ command: 'dcSaved', note: 'Could not make the report: ' + errText(e) }); }
  }

  async function handle(message, ctx) {
    switch (message.command) {
      case 'dcScan': return scan(message, ctx);
      case 'dcPeek': return peek(message, ctx);
      case 'dcRun': return run(message, ctx);
      case 'dcCancel': S.cancel = true; if (S.worker) { try { await S.worker.terminate(); } catch { /* already gone */ } } return undefined;
      case 'dcSave': return save(message, ctx);
      case 'dcReport': return report(message, ctx);
      case 'dcReveal': if (S.lastSaved) await vscode.commands.executeCommand('revealFileInOS', S.lastSaved); return undefined;
      case 'dcOpenReport': if (S.lastReport && vscode.env && vscode.env.openExternal) await vscode.env.openExternal(S.lastReport); return undefined;
      default: return undefined;
    }
  }
  return { handle };
}
module.exports = { create };
