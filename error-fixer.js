'use strict';
// CodeScale Error Solver.
// Send an error. Add screenshots, files, folders and code in the same go.
// See what you attached. Get the cause, a fix you can apply, and the token cost.
// Lives inside the CodeScale panel (Improve section). Messages start with "fix".
//
// Token plan (the whole call stays small so free Groq limits are not hit):
//   error log  -> cleaned, repeats folded, library frames hidden, head+tail kept
//   files      -> ranked by the error (stack trace first), cut to the lines around the fault
//   screenshots-> read once by a vision model, only the text is sent on
//   total      -> about IN_BUDGET tokens in, OUT_MAX tokens out

const fs = require('fs');
const path = require('path');
const os = require('os');

const CPT = 2.8;                       // chars per token (same guess the rest of CodeScale uses)
const IN_BUDGET = 4200;                // tokens of evidence we send
const OUT_MAX = 2400;                  // room for reasoning + the JSON answer
const OVERHEAD = 420;                  // system prompt + labels
const MAX_FILE_BYTES = 200 * 1024;
const MAX_SCAN_FILES = 400;
const MAX_DEPTH = 6;
const MAX_IMAGES = 4;
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.idea', '.vscode', 'dist', 'build', 'out', '.next', '.cache', 'target', 'coverage', '.gradle', 'Pods']);
const BIN_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tar|7z|rar|exe|dll|so|dylib|class|jar|pyc|woff2?|ttf|otf|eot|mp[34]|mov|avi|wasm|bin|db|sqlite|map)$/i;
const SKIP_FILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|composer\.lock)$/i;
const MANIFESTS = /(^|\/)(package\.json|requirements\.txt|pyproject\.toml|tsconfig\.json|pom\.xml|build\.gradle|go\.mod|Cargo\.toml|Gemfile|composer\.json)$/i;
const LIB_FRAME = /node_modules|node:internal|internal\/(?:modules|process|timers)|<anonymous>|site-packages|dist-packages|\/lib\/python|\\lib\\python|\.cargo\/registry/i;

const tok = s => Math.ceil(String(s || '').length / CPT);
const clip = (s, n) => String(s || '').slice(0, n);
const norm = p => String(p || '').replace(/\\/g, '/');
const stripAnsi = s => String(s || '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');

// ---------------------------------------------------------------------------
// Pure helpers (no VS Code needed, so they can be tested alone)
// ---------------------------------------------------------------------------

// Make an error log short without losing the useful part.
function compressError(raw, maxChars) {
    const lines = stripAnsi(raw).replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/\s+$/, ''));
    const out = [];
    let hidden = 0;

    const flushHidden = () => {
        if (hidden > 0) {
            out.push('    … ' + hidden + ' library frame' + (hidden > 1 ? 's' : '') + ' hidden');
            hidden = 0;
        }
    };

    for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const jsFrame = /^\s+at\s/.test(l) && LIB_FRAME.test(l);
        const pyFrame = /^\s+File ".*"/.test(l) && LIB_FRAME.test(l);

        if (jsFrame) { hidden++; continue; }
        if (pyFrame) {
            hidden++;
            // python prints the source line under the frame
            if (lines[i + 1] && /^\s{4,}\S/.test(lines[i + 1]) && !/^\s+File "/.test(lines[i + 1])) i++;
            continue;
        }
        flushHidden();

        const prev = out[out.length - 1];
        const m = prev && /^(.*) \[×(\d+)\]$/.exec(prev);
        if (prev !== undefined && l.trim() && (prev === l || (m && m[1] === l))) {
            out[out.length - 1] = l + ' [×' + (m ? Number(m[2]) + 1 : 2) + ']';
            continue;
        }
        out.push(l);
    }
    flushHidden();

    let text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (text.length > maxChars) text = headTail(text, maxChars, 0.35);
    return text;
}

// Keep the start and the end of a long text. Errors hide at the top (node) or the bottom (python).
function headTail(text, maxChars, headShare) {
    if (text.length <= maxChars) return text;
    const lines = text.split('\n');
    const head = [];
    const tail = [];
    let used = 0;
    const headMax = Math.floor(maxChars * (headShare == null ? 0.5 : headShare));
    const tailMax = maxChars - headMax - 40;
    let i = 0;
    while (i < lines.length && used + lines[i].length + 1 <= headMax) { head.push(lines[i]); used += lines[i].length + 1; i++; }
    let j = lines.length - 1;
    let usedT = 0;
    while (j >= i && usedT + lines[j].length + 1 <= tailMax) { tail.unshift(lines[j]); usedT += lines[j].length + 1; j--; }
    const cut = Math.max(0, j - i + 1);
    if (!head.length && !tail.length) return text.slice(0, maxChars);
    return head.join('\n') + '\n…[' + cut + ' lines cut]…\n' + tail.join('\n');
}

// File paths and line numbers that the error talks about.
function extractRefs(text) {
    const refs = [];
    const seen = new Set();
    const t = stripAnsi(text);
    const add = (file, line) => {
        let f = norm(file).replace(/^file:\/\/\/?/i, '').replace(/^["'(]+/, '');
        f = f.replace(/([^:])\/{2,}/g, '$1/');
        f = f.replace(/^([A-Za-z]):\/{2,}/, '$1:/');
        if (/^\/[A-Za-z]:\//.test(f)) f = f.slice(1);
        if (!f || BIN_EXT.test(f) || LIB_FRAME.test(f) || /^https?:/i.test(f) || f.length > 300) return;
        const key = f + ':' + line;
        if (seen.has(key)) return;
        seen.add(key);
        refs.push({ file: f, line: Number(line) || 0 });
    };

    let m;
    const py = /File "([^"]+)", line (\d+)/g;
    while ((m = py.exec(t))) add(m[1], m[2]);

    const gen = /((?:[A-Za-z]:)?[\w@.~\-\/\\]*[\w\-]\.[A-Za-z]{1,6})(?:[:(]|,?\s+line\s+)(\d+)/g;
    while ((m = gen.exec(t))) {
        if (/^\d/.test(m[1]) && !/[\/\\]/.test(m[1])) continue; // versions like 3.11:5
        add(m[1], m[2]);
    }

    return refs.slice(0, 14);
}

function windowText(text, centerLine, maxChars) {
    const all = String(text).replace(/\r\n?/g, '\n').split('\n').map(l => (l.length > 400 ? l.slice(0, 400) + '…' : l));
    const total = all.length;
    if (all.join('\n').length <= maxChars) return { text: all.join('\n'), from: 1, to: total, total };

    const c = Math.min(Math.max((centerLine || 1) - 1, 0), total - 1);
    let lo = c;
    let hi = c;
    let size = all[c].length + 1;
    let moved = true;
    while (moved) {
        moved = false;
        if (hi < total - 1 && size + all[hi + 1].length + 1 <= maxChars) { hi++; size += all[hi].length + 1; moved = true; }
        if (lo > 0 && size + all[lo - 1].length + 1 <= maxChars) { lo--; size += all[lo].length + 1; moved = true; }
    }
    return { text: all.slice(lo, hi + 1).join('\n').slice(0, maxChars), from: lo + 1, to: hi + 1, total };
}

function matchRef(candKey, ref) {
    const a = candKey;
    const r = norm(ref.file).toLowerCase().replace(/^\.\//, '');
    if (a === r) return 100;
    if (r.includes('/') && a.endsWith('/' + r.replace(/^\/+/, ''))) return 100;
    if (path.posix.basename(a) === path.posix.basename(r)) return 70;
    return 0;
}

function scoreCandidate(cand, refs, errorText) {
    let score = cand.explicit ? 30 : 0;
    if (cand.auto) score += 60;
    const key = cand.key;
    let best = 0;
    let line = 0;
    for (const ref of refs) {
        const s = matchRef(key, ref);
        if (s > best || (s === best && s > 0 && !line)) { best = s; line = ref.line || line; }
    }
    score += best;
    const base = path.posix.basename(key);
    if (base.length > 3 && errorText.toLowerCase().includes(base)) score += 25;
    if (MANIFESTS.test(key) && /cannot find module|module not found|no module named|importerror|dependency|version|could not resolve|unresolved/i.test(errorText)) score += 40;
    score -= Math.min(30, (cand.size || 0) / 20000);
    cand.score = score;
    cand.line = line;
    return score;
}

async function readText(abs) {
    try {
        const st = await fs.promises.stat(abs);
        if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
        const t = await fs.promises.readFile(abs, 'utf8');
        return t.includes('\u0000') ? null : t;
    } catch {
        return null;
    }
}

// Turn everything the person sent into one compact evidence text.
async function buildContext({ errorRaw, codeRaw, descs, cands, refs }) {
    const errText = compressError(errorRaw, 1500 * CPT);
    const codeText = headTail(String(codeRaw || '').replace(/\r\n?/g, '\n').trim(), 1100 * CPT, 0.6);
    const shots = [];
    let shotTok = 0;
    for (let i = 0; i < descs.length; i++) {
        const d = headTail(descs[i].trim(), Math.floor((1000 * CPT) / Math.max(1, descs.length)), 0.6);
        shots.push('Screenshot ' + (i + 1) + ':\n' + d);
        shotTok += tok(d);
    }

    const used = tok(errText) + tok(codeText) + shotTok + OVERHEAD;
    let remaining = Math.max(600, IN_BUDGET - used);

    for (const c of cands) scoreCandidate(c, refs, errorRaw);
    cands.sort((a, b) => b.score - a.score);

    const fileParts = [];
    const included = [];
    let rawFileTok = 0;
    let dropped = 0;
    let n = 0;

    for (const c of cands) {
        if (remaining < 120) { dropped++; continue; }
        const text = c.text != null ? c.text : await readText(c.abs);
        if (text == null) { dropped++; continue; }
        rawFileTok += tok(text);
        const maxTok = Math.min(remaining - 30, 1500);
        const w = windowText(text, c.line, maxTok * CPT);
        const label = (c.web ? 'W' : 'F') + (++n);
        const range = w.from === 1 && w.to === w.total ? '' : ' (lines ' + w.from + '-' + w.to + ' of ' + w.total + ')';
        const body = '[' + label + '] ' + c.rel + range + '\n' + w.text;
        fileParts.push(body);
        remaining -= tok(body);
        included.push({ label, rel: c.rel, abs: c.abs || null, from: w.from, to: w.to, total: w.total, tokens: tok(body), whole: w.from === 1 && w.to === w.total });
    }

    const parts = [];
    parts.push('## ERROR\n' + (errText || '(none given)'));
    if (codeText) parts.push('## CODE the person pasted (file id: pasted)\n' + codeText);
    if (fileParts.length) parts.push('## FILES\n' + fileParts.join('\n\n'));
    if (shots.length) parts.push('## SCREENSHOTS (text read from the images)\n' + shots.join('\n\n'));

    const text = parts.join('\n\n');
    const rawTok = tok(errorRaw) + tok(codeRaw) + rawFileTok + descs.reduce((s, d) => s + tok(d), 0);
    return { text, included, dropped, sentTok: tok(text), rawTok };
}

const SYSTEM_PROMPT = [
    'You are a senior debugger. You get an error plus evidence (pasted code, files, text read from screenshots).',
    'Find the real root cause and the smallest safe fix.',
    'Reply with ONE JSON object and nothing else:',
    '{"summary":"max 18 words: what the error means","cause":"1-3 sentences: the root cause","confidence":"high|medium|low",',
    '"fixes":[{"file":"F1|W1|pasted|new","title":"short","find":"exact text copied from the evidence","replace":"new text","note":"optional"}],',
    '"commands":["shell command, only if really needed"],"needMore":"what extra file or info would help, or empty string"}',
    'Rules:',
    '- "find" is copied character for character from the given text, 1-8 lines, and appears once in that file.',
    '- Use file ids exactly as labelled. For a new file or when the evidence is missing, use file "new", leave "find" empty and put the full snippet in "replace".',
    '- Never invent files, functions, APIs or line numbers. If the evidence is not enough, say it in needMore and still give your best low-confidence fix.',
    '- Be short. No markdown outside the JSON.'
].join('\n');

function parseAnswer(text) {
    let t = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a < 0 || b < a) return null;
    try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}

function cleanAnswer(obj, rawText) {
    if (!obj || typeof obj !== 'object') {
        return { summary: 'The model did not return a structured answer.', cause: clip(String(rawText || '').trim(), 1500), confidence: 'low', fixes: [], commands: [], needMore: '' };
    }
    const str = (v, n) => clip(typeof v === 'string' ? v : '', n);
    const conf = /^(high|medium|low)$/i.test(obj.confidence) ? String(obj.confidence).toLowerCase() : 'medium';
    return {
        summary: str(obj.summary, 240),
        cause: str(obj.cause, 1200),
        confidence: conf,
        fixes: (Array.isArray(obj.fixes) ? obj.fixes : []).slice(0, 6).map(f => ({
            file: str(f && f.file, 40) || 'new',
            title: str(f && f.title, 120),
            find: str(f && f.find, 4000),
            replace: str(f && f.replace, 6000),
            note: str(f && f.note, 400)
        })).filter(f => f.find || f.replace),
        commands: (Array.isArray(obj.commands) ? obj.commands : []).filter(c => typeof c === 'string' && c.trim()).slice(0, 4).map(c => clip(c.trim(), 300)),
        needMore: str(obj.needMore, 500)
    };
}

// Find `find` once inside `text`. Line endings do not matter.
function locate(text, find) {
    const crlf = /\r\n/.test(text);
    const t = text.replace(/\r\n/g, '\n');
    let f = String(find || '').replace(/\r\n/g, '\n');
    if (!f.trim()) return { n: 0 };
    const count = needle => {
        let n = 0; let at = -1; let i = -1;
        while ((i = t.indexOf(needle, i + 1)) !== -1) { n++; if (n === 1) at = i; if (n > 1) break; }
        return { n, at };
    };
    let r = count(f);
    if (r.n === 0 && f !== f.trim()) { f = f.trim(); r = count(f); }
    if (r.n !== 1) return { n: r.n };
    const nlBefore = (t.slice(0, r.at).match(/\n/g) || []).length;
    const nlInside = (f.match(/\n/g) || []).length;
    return { n: 1, start: r.at + (crlf ? nlBefore : 0), length: f.length + (crlf ? nlInside : 0), crlf, t, at: r.at, flen: f.length };
}

// ---------------------------------------------------------------------------
// The tool
// ---------------------------------------------------------------------------

function create({ vscode, context, getClient, getApiKey, describeImage, MODEL }) {
    let st = null;
    let send = () => {};
    const tmpDirs = [];

    const errorText = e => (e instanceof Error ? e.message : String(e));
    const post = msg => { try { send(msg); } catch { /* panel closed */ } };
    const fresh = () => ({ items: new Map(), seq: 0, busy: false, fileMap: {}, lastFixes: [], imgOk: false });

    function workspaceRoots() {
        return (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath);
    }

    function isInside(p, roots) {
        return roots.some(r => {
            const rel = path.relative(r, p);
            return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
        });
    }

    function relOf(abs, roots) {
        for (const r of roots) {
            if (isInside(abs, [r])) return norm(path.relative(r, abs)) || path.basename(abs);
        }
        return norm(path.basename(abs));
    }

    async function walkFolder(root) {
        const files = [];
        let skipped = 0;
        let truncated = false;
        const walk = async (dir, depth) => {
            if (depth > MAX_DEPTH || files.length >= MAX_SCAN_FILES) { truncated = truncated || files.length >= MAX_SCAN_FILES; return; }
            let entries;
            try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
            entries.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
            for (const e of entries) {
                if (files.length >= MAX_SCAN_FILES) { truncated = true; return; }
                const abs = path.join(dir, e.name);
                if (e.isDirectory()) {
                    if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
                    await walk(abs, depth + 1);
                } else if (e.isFile()) {
                    const rel = norm(path.relative(root, abs));
                    if (BIN_EXT.test(e.name) || SKIP_FILES.test(rel)) { skipped++; continue; }
                    let size = 0;
                    try { size = (await fs.promises.stat(abs)).size; } catch { continue; }
                    if (size > MAX_FILE_BYTES) { skipped++; continue; }
                    files.push({ abs, rel, size });
                }
            }
        };
        await walk(root, 0);
        return { files, skipped, truncated };
    }

    async function addItem(fsPath, kind) {
        if (!st) return;
        for (const it of st.items.values()) if (it.fsPath === fsPath) return;
        const id = 'h' + (++st.seq);
        const name = path.basename(fsPath);

        if (kind === 'file') {
            if (BIN_EXT.test(name)) { post({ command: 'fixNotice', text: name + ' looks like a binary file, so it was not added. Use the Photo button for pictures.' }); return; }
            const text = await readText(fsPath);
            if (text == null) { post({ command: 'fixNotice', text: name + ' is too big or is not a text file.' }); return; }
            st.items.set(id, { id, kind, fsPath, name });
            post({ command: 'fixAttached', item: { id, kind, name, path: fsPath, size: Buffer.byteLength(text), lines: text.split('\n').length, preview: clip(text, 12000), cut: text.length > 12000 } });
        } else {
            const walked = await walkFolder(fsPath);
            st.items.set(id, { id, kind, fsPath, name, files: walked.files });
            post({
                command: 'fixAttached',
                item: { id, kind, name, path: fsPath, count: walked.files.length, skipped: walked.skipped, truncated: walked.truncated, tree: walked.files.slice(0, 120).map(f => f.rel) }
            });
        }
    }

    async function pick(kind) {
        const roots = workspaceRoots();
        const uris = await vscode.window.showOpenDialog({
            canSelectFiles: kind === 'file',
            canSelectFolders: kind === 'folder',
            canSelectMany: true,
            openLabel: kind === 'file' ? 'Attach files' : 'Attach folders',
            defaultUri: roots.length ? vscode.Uri.file(roots[0]) : undefined
        });
        for (const u of uris || []) await addItem(u.fsPath, kind);
    }

    async function addEditor() {
        const ed = vscode.window.activeTextEditor;
        if (!ed || ed.document.isUntitled || ed.document.uri.scheme !== 'file') {
            post({ command: 'fixNotice', text: 'Open a saved file in the editor first.' });
            return;
        }
        await addItem(ed.document.uri.fsPath, 'file');
        const sel = ed.selection && !ed.selection.isEmpty ? ed.document.getText(ed.selection) : '';
        if (sel.trim()) post({ command: 'fixFillCode', code: clip(sel, 60000), from: path.basename(ed.document.uri.fsPath) });
    }

    async function fromProblems() {
        const ed = vscode.window.activeTextEditor;
        const lines = [];
        const files = [];
        const all = vscode.languages.getDiagnostics();
        const scoped = ed && ed.document.uri.scheme === 'file' ? all.filter(([u]) => u.toString() === ed.document.uri.toString()) : all;
        for (const [uri, list] of scoped) {
            if (uri.scheme !== 'file') continue;
            for (const d of list) {
                if (d.severity !== vscode.DiagnosticSeverity.Error) continue;
                if (lines.length >= 15) break;
                lines.push(norm(uri.fsPath) + ':' + (d.range.start.line + 1) + ':' + (d.range.start.character + 1) + ' error' + (d.source ? ' [' + d.source + (d.code && d.code.value ? ' ' + d.code.value : d.code ? ' ' + d.code : '') + ']' : '') + ': ' + d.message);
                if (!files.includes(uri.fsPath)) files.push(uri.fsPath);
            }
        }
        if (!lines.length) { post({ command: 'fixNotice', text: 'The Problems panel has no errors' + (ed ? ' for this file.' : '.') }); return; }
        post({ command: 'fixFillError', error: lines.join('\n') });
        for (const f of files.slice(0, 3)) await addItem(f, 'file');
    }

    async function resolveRef(ref, roots, folderCands) {
        const f = ref.file;
        const tryAbs = async p => {
            try {
                const s = await fs.promises.stat(p);
                return s.isFile() ? p : null;
            } catch { return null; }
        };
        if (path.isAbsolute(f) || /^[A-Za-z]:\//.test(f)) {
            const p = path.normalize(f);
            return isInside(p, roots) ? tryAbs(p) : null;
        }
        for (const r of roots) {
            const got = await tryAbs(path.join(r, f));
            if (got) return got;
        }
        const base = path.posix.basename(f).toLowerCase();
        const hit = folderCands.find(c => path.posix.basename(c.key) === base);
        if (hit) return hit.abs;
        try {
            if (roots.length) {
                const found = await vscode.workspace.findFiles('**/' + path.posix.basename(f), '**/{node_modules,.git,.venv,venv,dist,build,out}/**', 2);
                if (found.length === 1) return found[0].fsPath;
            }
        } catch { /* search failed */ }
        return null;
    }

    function setBusy(on, note) { if (st) st.busy = on; post({ command: 'fixBusy', on, note: note || '' }); }

    async function solve(msg) {
        if (!st || st.busy) return;

        const errorRaw = clip(msg.error, 60000);
        const codeRaw = clip(msg.code, 60000);
        const images = (Array.isArray(msg.images) ? msg.images : [])
            .filter(i => i && typeof i.dataUrl === 'string' && i.dataUrl.length < 5500000 && /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(i.dataUrl))
            .slice(0, MAX_IMAGES);
        const webFiles = (Array.isArray(msg.webFiles) ? msg.webFiles : [])
            .filter(w => w && typeof w.name === 'string' && typeof w.text === 'string' && w.text.length && !w.text.includes('\u0000'))
            .slice(0, 60);
        const itemIds = Array.isArray(msg.itemIds) ? msg.itemIds : [];

        if (!errorRaw.trim() && !codeRaw.trim() && !images.length) {
            post({ command: 'fixError', text: 'Paste an error, add some code, or add a screenshot first.' });
            return;
        }

        try {
            if (!(await getApiKey())) {
                post({ command: 'fixError', text: 'Add your Groq API key first. Open the Command Palette and run "CodeScale AI: Set Groq API Key".' });
                return;
            }

            setBusy(true, 'Collecting evidence…');
            const warnings = [];

            // 1. screenshots -> text
            const descs = [];
            if (images.length) {
                if (!st.imgOk) {
                    const answer = await vscode.window.showWarningMessage(
                        'Error Solver will send your screenshot to Groq so a vision model can read it. Do not continue if it shows passwords, API keys, personal information or confidential data.',
                        { modal: true }, 'I Understand — Continue', 'Cancel');
                    if (answer !== 'I Understand — Continue') {
                        setBusy(false);
                        post({ command: 'fixError', text: 'Cancelled. Nothing was sent to Groq.' });
                        return;
                    }
                    st.imgOk = true;
                }
                for (let i = 0; i < images.length; i++) {
                    setBusy(true, 'Reading screenshot ' + (i + 1) + ' of ' + images.length + '…');
                    try { descs.push(await describeImage(images[i], 'error')); } catch (e) { warnings.push('Screenshot ' + (i + 1) + ' could not be read: ' + clip(errorText(e), 220)); }
                }
            }

            // 2. files and folders -> ranked candidates
            setBusy(true, 'Finding the code that matters…');
            const roots = workspaceRoots();
            const refs = extractRefs(errorRaw + '\n' + descs.join('\n'));
            const cands = [];
            const seen = new Set();
            const folderRoots = [];
            const addCand = c => { const k = c.abs ? path.normalize(c.abs).toLowerCase() : 'web:' + c.rel; if (seen.has(k)) return; seen.add(k); cands.push(c); };

            for (const id of itemIds) {
                const it = st.items.get(id);
                if (!it) continue;
                if (it.kind === 'file') {
                    addCand({ abs: it.fsPath, rel: relOf(it.fsPath, roots), key: norm(it.fsPath).toLowerCase(), explicit: true, size: 0 });
                } else {
                    folderRoots.push(it.fsPath);
                    const fresh = await walkFolder(it.fsPath);
                    for (const f of fresh.files) addCand({ abs: f.abs, rel: norm(it.name + '/' + f.rel), key: norm(f.abs).toLowerCase(), size: f.size });
                }
            }
            for (const w of webFiles) addCand({ web: true, text: clip(w.text, MAX_FILE_BYTES), rel: clip(norm(w.name), 200), key: norm(w.name).toLowerCase(), explicit: !!w.explicit, size: w.text.length });

            const allowed = roots.concat(folderRoots);
            const folderCands = cands.filter(c => c.abs);
            for (const ref of refs) {
                const got = await resolveRef(ref, allowed, folderCands);
                if (got) addCand({ abs: got, rel: relOf(got, allowed), key: norm(got).toLowerCase(), auto: true, size: 0 });
            }

            // 3. build the compact evidence
            setBusy(true, 'Trimming the evidence to save tokens…');
            const ctx = await buildContext({ errorRaw, codeRaw, descs, cands, refs });
            st.fileMap = {};
            for (const f of ctx.included) if (f.abs) st.fileMap[f.label] = f.abs;

            // 4. ask the model
            setBusy(true, 'Thinking…');
            const sys = SYSTEM_PROMPT;
            const user = 'Platform: ' + process.platform + '\n\n' + ctx.text;
            const call = async reasoning => {
                const body = { model: MODEL, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], temperature: 0.2, max_completion_tokens: OUT_MAX };
                if (reasoning) body.reasoning_effort = 'low';
                if (st.json) body.response_format = { type: 'json_object' };
                return getClient().chat.completions.create(body);
            };
            let res;
            let reasoning = !st.noReason;
            st.json = st.json !== false;
            for (let attempt = 0; attempt < 3; attempt++) {
                try { res = await call(reasoning); break; } catch (e) {
                    const m = String((e && e.message) || e);
                    if (reasoning && /reasoning_effort/i.test(m) && !/rate limit/i.test(m)) { reasoning = false; st.noReason = true; continue; }
                    if (st.json && /response_format|json_object|json mode/i.test(m) && !/rate limit/i.test(m)) { st.json = false; continue; }
                    throw e;
                }
            }
            if (!res) throw new Error('The model did not answer.');

            const raw = (res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content) || '';
            const answer = cleanAnswer(parseAnswer(raw), raw);

            // 5. check which fixes can be applied for real
            const labelRel = {};
            for (const f of ctx.included) labelRel[f.label] = f.rel;
            const fixes = [];
            for (const f of answer.fixes) {
                const out = { ...f, rel: labelRel[f.file] || (f.file === 'pasted' ? 'your pasted code' : f.file === 'new' ? 'new code' : f.file), canApply: false, why: '' };
                const abs = st.fileMap[f.file];
                if (abs && f.find) {
                    try {
                        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
                        const loc = locate(doc.getText(), f.find);
                        out.canApply = loc.n === 1;
                        if (loc.n === 0) out.why = 'The old text was not found in the file, so copy the fix by hand.';
                        else if (loc.n > 1) out.why = 'The old text appears more than once, so copy the fix by hand.';
                    } catch { out.why = 'The file could not be opened.'; }
                } else if (!abs) {
                    out.why = f.file === 'pasted' ? 'This is your pasted code. Copy the fix back into your file.' : 'No file on disk for this fix. Copy it in.';
                } else {
                    out.why = 'This fix adds new code. Copy it in.';
                }
                fixes.push(out);
            }
            st.lastFixes = fixes;

            const usage = res.usage || {};
            setBusy(false);
            post({
                command: 'fixResult',
                result: { ...answer, fixes },
                usage: {
                    sent: ctx.sentTok + OVERHEAD,
                    raw: ctx.rawTok,
                    api: usage.prompt_tokens || 0,
                    out: usage.completion_tokens || 0,
                    files: ctx.included.map(f => ({ label: f.label, rel: f.rel, from: f.from, to: f.to, total: f.total, whole: f.whole })),
                    dropped: ctx.dropped,
                    images: descs.length,
                    budget: IN_BUDGET
                },
                warnings
            });
        } catch (e) {
            setBusy(false);
            const m = errorText(e);
            let text = m;
            if (/413|request too large|tokens per minute|rate.?limit|429/i.test(m)) text = 'Groq limit reached (tokens per minute). Wait about 30 seconds and press Solve again, or attach fewer files.';
            post({ command: 'fixError', text: clip(text, 700) });
        }
    }

    async function apply(msg) {
        const fix = st && st.lastFixes && st.lastFixes[Number(msg.index)];
        const reply = (ok, note) => post({ command: 'fixApplied', index: Number(msg.index), ok, note });
        if (!fix || !fix.canApply) { reply(false, 'This fix cannot be applied automatically.'); return; }
        const abs = st.fileMap[fix.file];
        try {
            const uri = vscode.Uri.file(abs);
            const doc = await vscode.workspace.openTextDocument(uri);
            const loc = locate(doc.getText(), fix.find);
            if (loc.n !== 1) { reply(false, 'The file changed since the answer. Press Solve again.'); return; }

            const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
            const newText = fix.replace.replace(/\r?\n/g, eol);
            const range = new vscode.Range(doc.positionAt(loc.start), doc.positionAt(loc.start + loc.length));

            if (msg.mode === 'diff') {
                const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codescale-fix-'));
                tmpDirs.push(dir);
                const full = doc.getText();
                const proposed = full.slice(0, loc.start) + newText + full.slice(loc.start + loc.length);
                const tmp = path.join(dir, path.basename(abs));
                fs.writeFileSync(tmp, proposed, 'utf8');
                await vscode.commands.executeCommand('vscode.diff', uri, vscode.Uri.file(tmp), 'Fix for ' + path.basename(abs) + ' (now ↔ proposed)', { viewColumn: vscode.ViewColumn.One });
                return;
            }

            const ok = await vscode.window.showWarningMessage(
                'Apply this fix to ' + fix.rel + '?',
                { modal: true, detail: 'The file is changed in the editor but not saved, so you can undo it with Ctrl+Z.' },
                'Apply fix');
            if (ok !== 'Apply fix') return;

            const edit = new vscode.WorkspaceEdit();
            edit.replace(uri, range, newText);
            const done = await vscode.workspace.applyEdit(edit);
            if (!done) { reply(false, 'VS Code refused the edit.'); return; }
            const shown = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preserveFocus: false });
            const endPos = shown.document.positionAt(loc.start + newText.length);
            shown.selection = new vscode.Selection(shown.document.positionAt(loc.start), endPos);
            shown.revealRange(new vscode.Range(shown.selection.start, endPos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
            reply(true, 'Applied in ' + fix.rel + '. Not saved yet: press Ctrl+Z to undo.');
        } catch (e) {
            reply(false, clip(errorText(e), 200));
        }
    }

    async function handle(msg, ctx) {
        if (ctx && typeof ctx.post === 'function') send = ctx.post;
        if (!st) st = fresh();
        switch (msg.command) {
            case 'fixInit': return;
            case 'fixPickFiles': return pick('file');
            case 'fixPickFolder': return pick('folder');
            case 'fixAddEditor': return addEditor();
            case 'fixProblems': return fromProblems();
            case 'fixRemove': if (st) st.items.delete(String(msg.id)); return;
            case 'fixSolve': return solve(msg);
            case 'fixApply': return apply(msg);
            case 'fixCopy': await vscode.env.clipboard.writeText(clip(msg.text, 20000)); post({ command: 'fixNotice', text: 'Copied.' }); return;
            case 'fixRunCommand': {
                const cmd = clip(msg.text, 300);
                const ok = await vscode.window.showWarningMessage('Run this in a terminal?\n\n' + cmd, { modal: true }, 'Run');
                if (ok !== 'Run') return;
                const roots = workspaceRoots();
                const term = vscode.window.createTerminal({ name: 'CodeScale fix', cwd: roots[0] });
                term.show();
                term.sendText(cmd);
                return;
            }
            case 'fixOpenFile': {
                const abs = st && st.fileMap && st.fileMap[String(msg.label)];
                if (abs) await vscode.window.showTextDocument(vscode.Uri.file(abs), { viewColumn: vscode.ViewColumn.One });
                return;
            }
            default: return;
        }
    }

    function dispose() {
        for (const d of tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } }
    }

    return { handle, dispose };
}

module.exports = { create, _test: { compressError, headTail, extractRefs, windowText, buildContext, parseAnswer, cleanAnswer, locate, scoreCandidate, tok, IN_BUDGET } };