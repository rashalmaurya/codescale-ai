'use strict';
/* CodeScale AI Engineering Studio (host side).
   Build an AI app in one place: agent -> knowledge (RAG) -> try it -> interface -> backend -> test -> monitor.
   Everything is saved per signed-in user through the context the extension passes in.
   Panel messages all start with "aie". */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const PROJECTS_KEY = 'codescale-ai.aie.projects';
const RUNS_KEY = id => 'codescale-ai.aie.runs.' + id;
const MAX_RUNS = 120;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 400;
const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.rst', '.csv', '.tsv', '.json', '.html', '.htm', '.xml', '.py', '.js', '.ts', '.tsx', '.jsx', '.java', '.c', '.h', '.cpp', '.cs', '.go', '.rs', '.rb', '.php', '.sql', '.yaml', '.yml', '.toml', '.ini', '.log', '.tex']);
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.idea', '.vscode']);
const STOP = new Set('a an and are as at be by for from has have he her his how i in is it its of on or she that the their them they this to was we were what when where which who why will with you your do does did can could should would not no yes if then than so such into about over under'.split(' '));

/* ---------------------------------------------------------------- templates */
const TEMPLATES = {
    qa: {
        name: 'Document Q&A',
        blurb: 'Answers questions from your notes, PDFs or docs.',
        instructions: 'You are a helpful study assistant. Answer the user\'s questions using only the documents you can search. Keep answers short and clear, use simple words, and give a small example when it helps. Mention the file name you used in square brackets, like [notes.md]. If the documents do not contain the answer, say "I could not find that in the documents" and suggest what to look up.',
        tools: { docs: true, calc: false },
        tests: [
            { q: 'Give me a short summary of the main topics in these documents.', must: [], refuse: false },
            { q: 'What is the capital of the planet Zorgon?', must: [], refuse: true }
        ]
    },
    support: {
        name: 'Support agent',
        blurb: 'Friendly customer support that follows your policies.',
        instructions: 'You are a calm, friendly customer support agent. Search the documents for the company policies and product facts before you answer. Be brief, polite and concrete. Never invent prices, dates or policies. If you are not sure, say so and offer to pass the question to a human teammate. Mention the file name you used in square brackets.',
        tools: { docs: true, calc: true },
        tests: [
            { q: 'What is your refund policy?', must: [], refuse: false },
            { q: 'Can you guarantee delivery on the moon?', must: [], refuse: true }
        ]
    },
    code: {
        name: 'Code helper',
        blurb: 'Explains your code base and answers how-to questions.',
        instructions: 'You are a senior engineer who knows this code base. Search the files before you answer. Explain things step by step, point to the file and function you used in square brackets, and show short code when it helps. If the answer is not in the files, say so clearly instead of guessing.',
        tools: { docs: true, calc: false },
        tests: [
            { q: 'Where is the entry point of this project?', must: [], refuse: false },
            { q: 'Which function sends rockets to Mars?', must: [], refuse: true }
        ]
    },
    blank: {
        name: 'Blank',
        blurb: 'Start from nothing and write your own instructions.',
        instructions: 'You are a helpful assistant. Answer clearly and honestly. If you do not know something, say so.',
        tools: { docs: false, calc: true },
        tests: []
    }
};

const ACCENTS = ['#8fd18a', '#8fb4d9', '#f0c25a', '#b79cf0', '#e6a6d8', '#e8877a'];

function uid() { return crypto.randomBytes(6).toString('hex'); }
function str(v, max, def) { return (typeof v === 'string' ? v : (def || '')).slice(0, max); }
function num(v, lo, hi, def) { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; }
function slug(s) { return String(s || 'ai-app').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'ai-app'; }
function errorText(e) { return String((e && e.message) || e || 'Something went wrong.').split('\n')[0].slice(0, 300); }

function makeProject(name, goal, templateId) {
    const t = TEMPLATES[templateId] || TEMPLATES.blank;
    const now = Date.now();
    return {
        id: uid(), name: str(name, 60, 'My AI app') || 'My AI app', goal: str(goal, 600), template: TEMPLATES[templateId] ? templateId : 'blank',
        created: now, updated: now,
        agent: { instructions: t.instructions, tools: { docs: !!t.tools.docs, calc: !!t.tools.calc }, memory: { on: true, turns: 6 }, creativity: 0.3 },
        rag: { sources: [], chunk: 180, overlap: 30, topK: 4, minCoverage: 0.34, built: null },
        ui: { title: str(name, 60, 'My AI app'), welcome: 'Hi! Ask me anything.', accent: ACCENTS[0], features: { upload: true, history: true, sources: true } },
        backend: { port: 8000, exported: null },
        tests: t.tests.map(c => ({ id: uid(), q: c.q, must: c.must.slice(), refuse: !!c.refuse })),
        lastTest: null
    };
}

/* Only known fields, sanitised, can be changed from the panel. */
function applyPatch(p, patch) {
    if (!patch || typeof patch !== 'object') return p;
    if ('name' in patch) p.name = str(patch.name, 60, p.name).trim() || p.name;
    if ('goal' in patch) p.goal = str(patch.goal, 600);
    const a = patch.agent;
    if (a && typeof a === 'object') {
        if ('instructions' in a) p.agent.instructions = str(a.instructions, 6000);
        if (a.tools && typeof a.tools === 'object') { p.agent.tools.docs = !!a.tools.docs; p.agent.tools.calc = !!a.tools.calc; }
        if (a.memory && typeof a.memory === 'object') { p.agent.memory.on = !!a.memory.on; p.agent.memory.turns = Math.round(num(a.memory.turns, 1, 12, p.agent.memory.turns)); }
        if ('creativity' in a) p.agent.creativity = num(a.creativity, 0, 1, p.agent.creativity);
    }
    const r = patch.rag;
    if (r && typeof r === 'object') {
        if ('chunk' in r) p.rag.chunk = Math.round(num(r.chunk, 60, 500, p.rag.chunk));
        if ('overlap' in r) p.rag.overlap = Math.round(num(r.overlap, 0, 120, p.rag.overlap));
        if ('topK' in r) p.rag.topK = Math.round(num(r.topK, 1, 8, p.rag.topK));
        if ('minCoverage' in r) p.rag.minCoverage = num(r.minCoverage, 0, 1, p.rag.minCoverage);
        if (p.rag.overlap >= p.rag.chunk) p.rag.overlap = Math.floor(p.rag.chunk / 4);
    }
    const u = patch.ui;
    if (u && typeof u === 'object') {
        if ('title' in u) p.ui.title = str(u.title, 60, p.ui.title);
        if ('welcome' in u) p.ui.welcome = str(u.welcome, 200, p.ui.welcome);
        if ('accent' in u && ACCENTS.includes(u.accent)) p.ui.accent = u.accent;
        if (u.features && typeof u.features === 'object') for (const k of ['upload', 'history', 'sources']) if (k in u.features) p.ui.features[k] = !!u.features[k];
    }
    if (patch.backend && 'port' in patch.backend) p.backend.port = Math.round(num(patch.backend.port, 1024, 65535, p.backend.port));
    if (Array.isArray(patch.tests)) {
        p.tests = patch.tests.slice(0, 40).map(c => ({
            id: str(c && c.id, 20) || uid(), q: str(c && c.q, 400),
            must: (Array.isArray(c && c.must) ? c.must : []).slice(0, 8).map(x => str(x, 60).trim()).filter(Boolean),
            refuse: !!(c && c.refuse)
        })).filter(c => c.q.trim());
    }
    p.updated = Date.now();
    return p;
}

/* ---------------------------------------------------------------- retrieval (BM25) */
const WORD = /[\p{L}\p{N}]+/gu;
function tokens(s) { return (String(s).toLowerCase().match(WORD) || []).filter(t => t.length > 1 && !STOP.has(t)); }

function chunkText(text, size, overlap) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const out = [];
    const step = Math.max(1, size - overlap);
    for (let i = 0; i < words.length; i += step) {
        out.push(words.slice(i, i + size).join(' '));
        if (i + size >= words.length) break;
    }
    return out;
}

function walk(dir, files, skipped, depth) {
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
        if (files.length >= MAX_FILES) return;
        const full = path.join(dir, it.name);
        if (it.isDirectory()) { if (!SKIP_DIRS.has(it.name) && !it.name.startsWith('.') && depth < 6) walk(full, files, skipped, depth + 1); }
        else if (it.isFile()) addFile(full, files, skipped);
    }
}
function addFile(full, files, skipped) {
    const ext = path.extname(full).toLowerCase();
    if (TEXT_EXT.has(ext)) files.push(full); else skipped.push(path.basename(full));
}

// PDF text is read ahead of time (async-safe)  and cached, so buildIndex stays synchronous.
const pdfCache = new Map(); // file path -> { key, text, error }

/* ---------------------------------------------------------------- built-in Excel / Word / PowerPoint reader
   No npm package needed. .xlsx .docx .pptx are ZIP files; .xls is the old OLE2 "BIFF" format. */
function zipRead(buf) {
    let e = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('not a valid Office file');
    const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const files = new Map();
    for (let k = 0; k < n && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; k++) {
        const method = buf.readUInt16LE(p + 10); const csize = buf.readUInt32LE(p + 20);
        const nl = buf.readUInt16LE(p + 28); const el = buf.readUInt16LE(p + 30); const cl = buf.readUInt16LE(p + 32); const lho = buf.readUInt32LE(p + 42);
        const name = buf.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + el + cl;
        files.set(name, () => {
            const s = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28); const raw = buf.subarray(s, s + csize);
            return method === 0 ? raw : zlib.inflateRawSync(raw);
        });
    }
    return files;
}
function xmlDecode(s) {
    return s.replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
const xmlText = s => xmlDecode(s.replace(/<[^>]*>/g, ''));
const colIndex = ref => { let n = 0; for (const ch of /^[A-Z]+/i.exec(ref || 'A')[0].toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

// rows of cells -> text. First row with 2+ filled cells is the header: "Header: value | Header: value"
function sheetToText(name, rows) {
    rows = rows.filter(r => r.some(c => c !== '' && c != null)); if (!rows.length) return '';
    const out = ['Sheet: ' + name];
    const head = rows[0]; const useHead = rows.length > 1 && head.filter(c => c !== '' && c != null).length >= 2;
    for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (i === 0 && useHead) { out.push(r.filter(c => c !== '' && c != null).join(' | ')); continue; }
        const parts = [];
        for (let c = 0; c < r.length; c++) { const v = r[c]; if (v === '' || v == null) continue; const h = useHead && head[c] ? head[c] : ''; parts.push(h ? h + ': ' + v : v); }
        out.push(parts.join(' | '));
    }
    return out.join('\n');
}

function xlsxText(files) {
    const get = n => files.has(n) ? files.get(n)().toString('utf8') : '';
    const sst = []; const sx = get('xl/sharedStrings.xml');
    for (const m of sx.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) sst.push(xmlText(m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').replace(/<\/t>\s*<t\b[^>]*>/g, '')));
    const rels = new Map(); for (const m of get('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*)>/g)) { const id = /\bId="([^"]*)"/.exec(m[1]); const tg = /\bTarget="([^"]*)"/.exec(m[1]); if (id && tg) rels.set(id[1], tg[1]); }
    const sheets = [];
    for (const m of get('xl/workbook.xml').matchAll(/<sheet\b([^>]*)>/g)) {
        const nm = /\bname="([^"]*)"/.exec(m[1]); const rid = /\br:id="([^"]*)"/.exec(m[1]); if (!nm || !rid || !rels.has(rid[1])) continue;
        let t = rels.get(rid[1]); t = t.startsWith('/') ? t.slice(1) : 'xl/' + t; sheets.push({ name: xmlDecode(nm[1]), file: t });
    }
    if (!sheets.length) [...files.keys()].filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort((a, b) => parseInt(a.replace(/\D/g, '')) - parseInt(b.replace(/\D/g, ''))).forEach((k, i) => sheets.push({ name: 'Sheet' + (i + 1), file: k }));
    const out = [];
    for (const sh of sheets) {
        if (!files.has(sh.file)) continue;
        const rows = [];
        for (const rm of get(sh.file).matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
            const row = []; if (!rm[1]) continue;
            for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
                const at = cm[1]; const body = cm[2] || ''; const ref = /\br="([A-Z]+\d+)"/.exec(at); const ty = /\bt="(\w+)"/.exec(at);
                let v = ''; const vm = /<v>([\s\S]*?)<\/v>/.exec(body);
                if (ty && ty[1] === 'inlineStr') v = xmlText((/<is>([\s\S]*?)<\/is>/.exec(body) || [0, ''])[1]);
                else if (vm) { v = xmlDecode(vm[1]); if (ty && ty[1] === 's') v = sst[Number(v)] || ''; else if (ty && ty[1] === 'b') v = v === '1' ? 'TRUE' : 'FALSE'; }
                row[ref ? colIndex(ref[1]) : row.length] = v.trim();
            }
            rows.push(Array.from(row, x => x == null ? '' : x));
        }
        const t = sheetToText(sh.name, rows); if (t) out.push(t);
        if (out.join('').length > 8 * 1024 * 1024) break;
    }
    return out.join('\n\n');
}

function docxText(files) {
    const parts = ['word/document.xml', ...[...files.keys()].filter(k => /^word\/(header|footer|footnotes|endnotes)\d*\.xml$/.test(k))];
    const out = [];
    for (const k of parts) {
        if (!files.has(k)) continue;
        const x = files.get(k)().toString('utf8').replace(/<\/w:p>/g, '\n').replace(/<\/w:tc>/g, ' | ').replace(/<w:tab\b[^>]*\/>/g, '\t').replace(/<w:br\b[^>]*\/>/g, '\n');
        out.push(xmlText(x).replace(/[ \t]*\|[ \t]*\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim());
    }
    return out.filter(Boolean).join('\n\n');
}
function pptxText(files) {
    const slides = [...files.keys()].filter(k => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort((a, b) => parseInt(a.replace(/\D/g, '')) - parseInt(b.replace(/\D/g, '')));
    return slides.map((k, i) => 'Slide ' + (i + 1) + '\n' + xmlText(files.get(k)().toString('utf8').replace(/<\/a:p>/g, '\n')).replace(/\n{2,}/g, '\n').trim()).join('\n\n');
}

/* ---- old .xls: OLE2 container + BIFF8 records */
function oleStream(buf, wanted) {
    if (buf.readUInt32BE(0) !== 0xD0CF11E0) throw new Error('not an OLE file');
    const shift = buf.readUInt16LE(30); const ss = 1 << shift; const mshift = buf.readUInt16LE(32); const mss = 1 << mshift;
    const off = id => (id + 1) * ss; const ENDC = 0xFFFFFFFE;
    const sector = id => buf.subarray(off(id), off(id) + ss);
    const fatIds = []; for (let i = 0; i < 109; i++) { const v = buf.readUInt32LE(76 + i * 4); if (v < 0xFFFFFFFA) fatIds.push(v); }
    let dif = buf.readUInt32LE(68); let guard = 0;
    while (dif < 0xFFFFFFFA && guard++ < 1000) { const s = sector(dif); for (let i = 0; i < ss / 4 - 1; i++) { const v = s.readUInt32LE(i * 4); if (v < 0xFFFFFFFA) fatIds.push(v); } dif = s.readUInt32LE(ss - 4); }
    const fat = []; for (const id of fatIds) { const s = sector(id); for (let i = 0; i < ss / 4; i++) fat.push(s.readUInt32LE(i * 4)); }
    const chain = (start, size) => { const parts = []; let id = start; let n = 0; while (id < 0xFFFFFFFA && id !== ENDC && n++ < 1e6) { parts.push(sector(id)); id = fat[id]; } const b = Buffer.concat(parts); return size != null ? b.subarray(0, size) : b; };
    const dir = chain(buf.readUInt32LE(48)); let root = null; let target = null;
    for (let i = 0; i + 128 <= dir.length; i += 128) {
        const nl = dir.readUInt16LE(i + 64); const name = dir.toString('utf16le', i, i + Math.max(0, nl - 2)); const type = dir[i + 66];
        const e = { name, start: dir.readUInt32LE(i + 116), size: dir.readUInt32LE(i + 120) };
        if (type === 5) root = e; else if (type === 2 && wanted.includes(name) && !target) target = e;
    }
    if (!target) throw new Error('no workbook inside this .xls');
    if (target.size >= buf.readUInt32LE(56) || !root) return chain(target.start, target.size);
    const mini = chain(root.start, root.size); const mf = chain(buf.readUInt32LE(60)); const parts = []; let id = target.start; let n = 0;
    while (id < 0xFFFFFFFA && id !== ENDC && n++ < 1e6) { parts.push(mini.subarray(id * mss, id * mss + mss)); id = mf.readUInt32LE(id * 4); }
    return Buffer.concat(parts).subarray(0, target.size);
}
function biffRk(rk) { let v; if (rk & 2) v = rk >> 2; else { const b = Buffer.alloc(8); b.writeUInt32LE((rk & 0xFFFFFFFC) >>> 0, 4); v = b.readDoubleLE(0); } return rk & 1 ? v / 100 : v; }
const biffNum = v => Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10);

function biffSst(segs) {
    let si = 0; let p = 8; const out = [];
    const next = () => { si++; p = 0; return si < segs.length; };
    const u8 = () => { while (p >= segs[si].length) if (!next()) throw new Error('sst end'); return segs[si][p++]; };
    const skip = n => { while (n > 0) { if (p >= segs[si].length && !next()) return; const t = Math.min(n, segs[si].length - p); p += t; n -= t; } };
    const chars = (n, hi) => {
        let s = '';
        while (n > 0) {
            if (p >= segs[si].length) { if (!next()) break; hi = segs[si][p++] & 1; continue; }
            const w = hi ? 2 : 1; const take = Math.min(n, Math.floor((segs[si].length - p) / w)); if (!take) break;
            s += hi ? segs[si].toString('utf16le', p, p + take * 2) : segs[si].toString('latin1', p, p + take); p += take * w; n -= take;
        }
        return s;
    };
    const uniq = segs[0].readUInt32LE(4);
    try {
        for (let i = 0; i < uniq; i++) {
            const cch = u8() | (u8() << 8); const fl = u8(); let runs = 0; let ext = 0;
            if (fl & 8) runs = u8() | (u8() << 8); if (fl & 4) ext = (u8() | (u8() << 8) | (u8() << 16) | (u8() << 24)) >>> 0;
            out.push(chars(cch, fl & 1)); skip(runs * 4 + ext);
        }
    } catch { /* keep strings read so far */ }
    return out;
}
function xlsText(buf) {
    const wb = oleStream(buf, ['Workbook', 'Book']); const recs = [];
    for (let p = 0; p + 4 <= wb.length;) { const id = wb.readUInt16LE(p); const len = wb.readUInt16LE(p + 2); if (p + 4 + len > wb.length) break; recs.push({ id, at: p, d: wb.subarray(p + 4, p + 4 + len) }); p += 4 + len; }
    let sst = []; const sheets = []; let cp = 1252;
    for (let i = 0; i < recs.length; i++) {
        const r = recs[i];
        if (r.id === 0x0042 && r.d.length >= 2) cp = r.d.readUInt16LE(0);
        else if (r.id === 0x00FC) { const segs = [r.d]; while (i + 1 < recs.length && recs[i + 1].id === 0x003C) segs.push(recs[++i].d); sst = biffSst(segs); }
        else if (r.id === 0x0085 && r.d.length >= 8) {
            const cch = r.d[6]; const hi = r.d[7] & 1; sheets.push({ off: r.d.readUInt32LE(0), type: r.d[5], name: hi ? r.d.toString('utf16le', 8, 8 + cch * 2) : r.d.toString('latin1', 8, 8 + cch) });
        } else if (r.id === 0x000A) break;
    }
    const byOff = new Map(recs.map((r, i) => [r.at, i])); const out = [];
    const str = (d, o, lenBytes) => { const n = lenBytes === 2 ? d.readUInt16LE(o) : d[o]; o += lenBytes; const hi = d[o] & 1; o++; return hi ? d.toString('utf16le', o, o + n * 2) : d.toString('latin1', o, o + n); };
    for (const sh of sheets) {
        if (sh.type !== 0 || !byOff.has(sh.off)) continue;
        const rows = []; const set = (r, c, v) => { (rows[r] = rows[r] || [])[c] = v; };
        for (let i = byOff.get(sh.off) + 1; i < recs.length; i++) {
            const { id, d } = recs[i]; if (id === 0x000A) break;
            try {
                if (id === 0x00FD) set(d.readUInt16LE(0), d.readUInt16LE(2), (sst[d.readUInt32LE(6)] || '').trim());
                else if (id === 0x0203) set(d.readUInt16LE(0), d.readUInt16LE(2), biffNum(d.readDoubleLE(6)));
                else if (id === 0x027E) set(d.readUInt16LE(0), d.readUInt16LE(2), biffNum(biffRk(d.readUInt32LE(6))));
                else if (id === 0x00BD) { const r = d.readUInt16LE(0); const c0 = d.readUInt16LE(2); const n = (d.length - 6) / 6; for (let k = 0; k < n; k++) set(r, c0 + k, biffNum(biffRk(d.readUInt32LE(4 + k * 6 + 2)))); }
                else if (id === 0x0204) set(d.readUInt16LE(0), d.readUInt16LE(2), str(d, 6, 2).trim());
                else if (id === 0x0205) { if (d[7] === 0) set(d.readUInt16LE(0), d.readUInt16LE(2), d[6] ? 'TRUE' : 'FALSE'); }
                else if (id === 0x0006) {
                    const r = d.readUInt16LE(0); const c = d.readUInt16LE(2);
                    if (d[12] === 0xFF && d[13] === 0xFF && d[6] === 0 && recs[i + 1] && recs[i + 1].id === 0x0207) { set(r, c, str(recs[i + 1].d, 0, 2).trim()); i++; }
                    else if (!(d[12] === 0xFF && d[13] === 0xFF)) set(r, c, biffNum(d.readDoubleLE(6)));
                }
            } catch { /* skip a damaged cell */ }
        }
        const t = sheetToText(sh.name, Array.from(rows, r => r ? Array.from(r, x => x == null ? '' : x) : [])); if (t) out.push(t);
    }
    return out.join('\n\n');
}

// one entry point. Looks at the file's first bytes, not only its extension (many ".xls" files are really HTML, CSV or .xlsx)
function officeExtractText(buf, ext) {
    if (buf.length < 4) throw new Error('file is empty');
    if (buf.readUInt32BE(0) === 0xD0CF11E0) {
        if (ext === '.doc' || ext === '.ppt') throw new Error('old ' + ext + ' format: save it as .docx / .pptx or PDF');
        return xlsText(buf);
    }
    if (buf[0] === 0x50 && buf[1] === 0x4B) {
        const files = zipRead(buf);
        if (files.has('xl/workbook.xml')) return xlsxText(files);
        if (files.has('word/document.xml')) return docxText(files);
        if ([...files.keys()].some(k => k.startsWith('ppt/slides/'))) return pptxText(files);
        throw new Error('unknown Office file');
    }
    const t = buf.toString(buf[0] === 0xFF && buf[1] === 0xFE ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '');
    if (/<\s*(html|table|\?xml|Workbook)/i.test(t.slice(0, 2000))) return xmlDecode(t.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '').replace(/<\/(tr|p|div|li|h\d|Row)>/gi, '\n').replace(/<\/(td|th|Cell)>/gi, ' | ').replace(/<[^>]*>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/ \| *\n/g, '\n').replace(/\n\s*\n+/g, '\n').trim();
    return t; // tab / comma text saved as .xls
}

const DOC_EXT = new Set(['.pdf', '.xls', '.xlsx', '.docx', '.pptx']);
const isDoc = f => DOC_EXT.has(path.extname(f).toLowerCase());

/* ---------------------------------------------------------------- built-in PDF text reader
   No npm package needed: uses Node's zlib. Reads page text, fonts with ToUnicode maps,
   compressed object streams and form XObjects. Scanned (image-only) PDFs have no text to read. */

function pdfInflate(buf) {
    try { return zlib.inflateSync(buf); } catch { /* damaged tail: keep what decodes */ }
    try { return zlib.inflateSync(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { return null; }
}

function pdfUndoPredictor(data, dict) {
    const pr = /\/Predictor\s+(\d+)/.exec(dict); if (!pr || Number(pr[1]) < 10) return data;
    const cols = Number((/\/Columns\s+(\d+)/.exec(dict) || [0, 1])[1]);
    const colors = Number((/\/Colors\s+(\d+)/.exec(dict) || [0, 1])[1]);
    const bpc = Number((/\/BitsPerComponent\s+(\d+)/.exec(dict) || [0, 8])[1]);
    const bpp = Math.max(1, Math.ceil(colors * bpc / 8)); const row = Math.ceil(cols * colors * bpc / 8);
    const out = Buffer.alloc(Math.floor(data.length / (row + 1)) * row);
    let prev = Buffer.alloc(row);
    for (let r = 0, o = 0; r + row + 1 <= data.length; r += row + 1, o += row) {
        const t = data[r]; const cur = Buffer.from(data.subarray(r + 1, r + 1 + row));
        for (let i = 0; i < row; i++) {
            const a = i >= bpp ? cur[i - bpp] : 0; const b = prev[i]; const c = i >= bpp ? prev[i - bpp] : 0;
            if (t === 1) cur[i] = (cur[i] + a) & 255;
            else if (t === 2) cur[i] = (cur[i] + b) & 255;
            else if (t === 3) cur[i] = (cur[i] + ((a + b) >> 1)) & 255;
            else if (t === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); cur[i] = (cur[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; }
        }
        cur.copy(out, o); prev = cur;
    }
    return out;
}

// raw value text after /Key in a dictionary string: << >> or [ ] balanced, "N G R", or one token
function pdfValue(dict, key) {
    const m = new RegExp('/' + key + '(?![A-Za-z0-9_.])\\s*').exec(dict); if (!m) return null;
    let i = m.index + m[0].length; const c = dict[i];
    if (c === '<' && dict[i + 1] === '<') { let d = 0, j = i; for (; j < dict.length; j++) { if (dict.startsWith('<<', j)) { d++; j++; } else if (dict.startsWith('>>', j)) { d--; j++; if (!d) { j++; break; } } } return dict.slice(i, j); }
    if (c === '[') { let d = 0, j = i; for (; j < dict.length; j++) { if (dict[j] === '[') d++; else if (dict[j] === ']') { d--; if (!d) { j++; break; } } } return dict.slice(i, j); }
    const r = /^(\d+)\s+\d+\s+R/.exec(dict.slice(i, i + 40)); if (r) return r[0];
    const t = /^\/?[^\s/<>\[\]()]+/.exec(dict.slice(i, i + 80)); return t ? t[0] : null;
}
const pdfRefNum = v => { const m = v && /^(\d+)\s+\d+\s+R/.exec(v.trim()); return m ? Number(m[1]) : 0; };

function pdfParseObjects(buf) {
    const s = buf.toString('latin1'); const objs = new Map();
    const re = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b/g; let m;
    while ((m = re.exec(s))) {
        const num = Number(m[1]); const start = m.index + m[0].length;
        const st = s.indexOf('stream', start); const en = s.indexOf('endobj', start);
        if (en < 0 && st < 0) break;
        if (st >= 0 && (en < 0 || st < en)) {
            let ds = st + 6; if (s[ds] === '\r') ds++; if (s[ds] === '\n') ds++;
            let de = s.indexOf('endstream', ds); if (de < 0) de = s.length;
            let dend = de; while (dend > ds && (s[dend - 1] === '\n' || s[dend - 1] === '\r')) dend--;
            const dict = s.slice(start, st);
            let data = buf.subarray(ds, dend);
            // an exact /Length is more reliable than scanning when the data holds the word "endstream"
            const lv = pdfValue(dict, 'Length'); const ln = lv && /^\d+$/.test(lv.trim()) ? Number(lv) : 0;
            if (ln && ds + ln <= buf.length && /^\s*endstream/.test(s.slice(ds + ln, ds + ln + 12))) data = buf.subarray(ds, ds + ln);
            objs.set(num, { dict, raw: data });
            re.lastIndex = Math.max(re.lastIndex, de);
        } else { objs.set(num, { dict: s.slice(start, en), raw: null }); re.lastIndex = en; }
    }
    return objs;
}

function pdfStream(o) {
    if (!o || !o.raw) return null;
    if (o.data !== undefined) return o.data;
    let data = o.raw; const f = pdfValue(o.dict, 'Filter') || '';
    let ok = true;
    if (/ASCII85Decode|\/A85/.test(f)) { try { data = pdfA85(data); } catch { ok = false; } }
    else if (/ASCIIHexDecode|\/AHx/.test(f)) data = Buffer.from(data.toString('latin1').replace(/[^0-9A-Fa-f]/g, '').replace(/>.*/, ''), 'hex');
    if (ok && /FlateDecode|\/Fl\b/.test(f)) { const d = pdfInflate(data); data = d ? pdfUndoPredictor(d, o.dict) : null; }
    else if (/LZWDecode|DCTDecode|JPXDecode|CCITTFax|JBIG2|RunLength/.test(f)) data = null;
    o.data = ok ? data : null;
    return o.data;
}
function pdfA85(b) {
    const s = b.toString('latin1').replace(/\s/g, '').replace(/^<~/, '').replace(/~>.*$/, ''); const out = [];
    for (let i = 0; i < s.length;) {
        if (s[i] === 'z') { out.push(0, 0, 0, 0); i++; continue; }
        const g = s.slice(i, i + 5); i += 5; const n = g.length; let v = 0;
        for (let k = 0; k < 5; k++) v = v * 85 + ((g.charCodeAt(k) || 117) - 33);
        const bytes = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; out.push(...bytes.slice(0, n - 1));
    }
    return Buffer.from(out);
}

function pdfExpandObjectStreams(objs) {
    for (const [, o] of [...objs]) {
        if (!o.raw || !/\/Type\s*\/ObjStm/.test(o.dict)) continue;
        const d = pdfStream(o); if (!d) continue;
        const n = Number(pdfValue(o.dict, 'N')); const first = Number(pdfValue(o.dict, 'First'));
        const t = d.toString('latin1'); const nums = t.slice(0, first).trim().split(/\s+/).map(Number);
        for (let i = 0; i < n; i++) {
            const id = nums[i * 2]; const off = nums[i * 2 + 1]; const nxt = i + 1 < n ? nums[(i + 1) * 2 + 1] : t.length - first;
            if (Number.isFinite(id) && Number.isFinite(off) && !objs.has(id)) objs.set(id, { dict: t.slice(first + off, first + nxt), raw: null });
        }
    }
}

function pdfHexToStr(h) { // UTF-16BE hex -> string
    h = h.replace(/\s/g, ''); if (h.length % 2) h += '0'; let out = '';
    if (h.length <= 2) return String.fromCharCode(parseInt(h || '0', 16));
    for (let i = 0; i + 4 <= h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
    return out;
}
function pdfParseCMap(text) {
    const map = new Map(); let bytes = 0; let entryBytes = 0;
    const cs = /begincodespacerange\s*<([0-9A-Fa-f]+)>/.exec(text); if (cs) bytes = cs[1].length / 2;
    for (const blk of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
        for (const m of blk[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) { map.set(parseInt(m[1], 16), pdfHexToStr(m[2])); if (!entryBytes) entryBytes = m[1].length / 2; }
    }
    for (const blk of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
        const re = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f]*>)/g; let m;
        while ((m = re.exec(blk[1]))) {
            const lo = parseInt(m[1], 16); const hi = Math.min(parseInt(m[2], 16), lo + 65535); if (!entryBytes) entryBytes = m[1].length / 2;
            if (m[3][0] === '[') { const arr = [...m[3].matchAll(/<([0-9A-Fa-f]*)>/g)].map(x => pdfHexToStr(x[1])); for (let c = lo; c <= hi && c - lo < arr.length; c++) map.set(c, arr[c - lo]); }
            else { const base = pdfHexToStr(m[3].slice(1, -1)); const last = base.charCodeAt(base.length - 1) || 0; for (let c = lo; c <= hi; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + c - lo)); }
        }
    }
    return { map, bytes: entryBytes || bytes };
}

let pdfWin1252 = null;
function pdfSimple(bin) {
    if (pdfWin1252 === null) { try { pdfWin1252 = new TextDecoder('windows-1252'); } catch { pdfWin1252 = false; } }
    const b = Buffer.from(bin, 'latin1'); return pdfWin1252 ? pdfWin1252.decode(b) : bin;
}

const PDF_GLYPHS = { space: ' ', hyphen: '-', minus: '-', endash: '\u2013', emdash: '\u2014', period: '.', comma: ',', colon: ':', semicolon: ';', underscore: '_', slash: '/', backslash: '\\', parenleft: '(', parenright: ')', bracketleft: '[', bracketright: ']', braceleft: '{', braceright: '}', quotesingle: "'", quotedbl: '"', quoteright: '\u2019', quoteleft: '\u2018', quotedblleft: '\u201c', quotedblright: '\u201d', bullet: '\u2022', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', plus: '+', equal: '=', less: '<', greater: '>', asterisk: '*', percent: '%', ampersand: '&', at: '@', numbersign: '#', dollar: '$', question: '?', exclam: '!', asciitilde: '~', asciicircum: '^', bar: '|', grave: '`', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };
function pdfGlyph(n) {
    if (n.length === 1) return n; if (PDF_GLYPHS[n] !== undefined) return PDF_GLYPHS[n];
    let m = /^uni([0-9A-Fa-f]{4})/.exec(n); if (m) return String.fromCharCode(parseInt(m[1], 16));
    m = /^u([0-9A-Fa-f]{4,6})$/.exec(n); if (m) return String.fromCodePoint(parseInt(m[1], 16));
    return '';
}

function pdfFont(objs, num, cache) {
    if (cache.has(num)) return cache.get(num);
    const o = objs.get(num); const f = { map: null, bytes: 1, type0: false, diff: null };
    cache.set(num, f); if (!o) return f;
    f.type0 = /\/Subtype\s*\/Type0/.test(o.dict); if (f.type0) f.bytes = 2;
    const tu = pdfRefNum(pdfValue(o.dict, 'ToUnicode'));
    if (tu) { const d = pdfStream(objs.get(tu)); if (d) { const c = pdfParseCMap(d.toString('latin1')); if (c.map.size) { f.map = c.map; if (c.bytes) f.bytes = c.bytes; } } }
    let enc = pdfValue(o.dict, 'Encoding') || ''; const er = pdfRefNum(enc); if (er && objs.get(er)) enc = objs.get(er).dict;
    const df = /\/Differences\s*\[([\s\S]*?)\]/.exec(enc);
    if (df && !f.type0) {
        f.diff = new Map(); let code = 0;
        for (const t of df[1].matchAll(/(\d+)|\/([^\s/\[\]()<>]+)/g)) { if (t[1] !== undefined) code = Number(t[1]); else { const g = pdfGlyph(t[2]); if (g) f.diff.set(code, g); code++; } }
    }
    return f;
}
function pdfDecode(font, bin) {
    if (!font) return pdfSimple(bin);
    if (font.map || font.type0) {
        if (!font.map) return ''; // Type0 font without a Unicode map: glyph ids, not text
        let out = '';
        for (let i = 0; i + font.bytes <= bin.length; i += font.bytes) {
            let code = 0; for (let k = 0; k < font.bytes; k++) code = code * 256 + bin.charCodeAt(i + k);
            const g = font.map.get(code); out += g !== undefined ? g : (font.bytes === 1 ? pdfSimple(bin[i]) : '');
        }
        return out;
    }
    if (font.diff) { let out = ''; for (let i = 0; i < bin.length; i++) { const g = font.diff.get(bin.charCodeAt(i)); out += g !== undefined ? g : pdfSimple(bin[i]); } return out; }
    return pdfSimple(bin);
}

function pdfReadString(c, i) { // (...) literal string starting after "(" -> [binary string, next index]
    let d = 1; let out = '';
    while (i < c.length) {
        const ch = c[i];
        if (ch === '\\') {
            const n = c[i + 1];
            if (n === 'n') out += '\n'; else if (n === 'r') out += '\r'; else if (n === 't') out += '\t'; else if (n === 'b') out += '\b'; else if (n === 'f') out += '\f';
            else if (n >= '0' && n <= '7') { let o = n; if (c[i + 2] >= '0' && c[i + 2] <= '7') { o += c[i + 2]; if (c[i + 3] >= '0' && c[i + 3] <= '7') { o += c[i + 3]; i++; } i++; } out += String.fromCharCode(parseInt(o, 8) & 255); }
            else if (n === '\r' || n === '\n') { if (n === '\r' && c[i + 2] === '\n') i++; } else out += n;
            i += 2; continue;
        }
        if (ch === '(') d++; else if (ch === ')') { d--; if (!d) return [out, i + 1]; }
        out += ch; i++;
    }
    return [out, i];
}

function pdfRunContent(content, ctx, res, out, depth) {
    const c = content; let i = 0; const st = []; let font = null; let arr = null; let fs = 10; let sc = 1; let lastX = null;
    const fonts = () => ctx.fontsOf(res);
    const push = x => { (arr || st).push(x); };
    const nl = () => { if (out.length && !out[out.length - 1].endsWith('\n')) out.push('\n'); };
    const sp = () => { if (out.length && !/\s$/.test(out[out.length - 1])) out.push(' '); };
    while (i < c.length) {
        const ch = c[i];
        if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\f' || ch === '\0') { i++; continue; }
        if (ch === '%') { while (i < c.length && c[i] !== '\n' && c[i] !== '\r') i++; continue; }
        if (ch === '(') { const r = pdfReadString(c, i + 1); push({ s: r[0] }); i = r[1]; continue; }
        if (ch === '<') {
            if (c[i + 1] === '<') { let d = 0; for (; i < c.length; i++) { if (c[i] === '<' && c[i + 1] === '<') { d++; i++; } else if (c[i] === '>' && c[i + 1] === '>') { d--; i++; if (!d) { i++; break; } } } st.length = 0; continue; }
            const e = c.indexOf('>', i); let h = c.slice(i + 1, e < 0 ? c.length : e).replace(/\s/g, ''); if (h.length % 2) h += '0';
            push({ s: Buffer.from(h, 'hex').toString('latin1') }); i = e < 0 ? c.length : e + 1; continue;
        }
        if (ch === '[') { arr = []; i++; continue; }
        if (ch === ']') { if (arr) { st.push({ a: arr }); arr = null; } i++; continue; }
        if (ch === '/') { const m = /^\/([^\s/\[\]()<>%]*)/.exec(c.slice(i, i + 200)); push({ n: m[1] }); i += m[0].length; continue; }
        const m = /^[^\s/\[\]()<>%]+/.exec(c.slice(i, i + 64)); if (!m) { i++; continue; }
        i += m[0].length; const tk = m[0];
        if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tk)) { push({ v: Number(tk) }); continue; }
        // operator
        const num = k => { const x = st[st.length - 1 - k]; return x && x.v !== undefined ? x.v : 0; };
        switch (tk) {
            case 'BT': lastX = null; sc = 1; break;
            case 'ET': nl(); break;
            case 'Tf': { fs = Math.abs(num(0)) || fs; const nm = st[st.length - 2]; font = nm && nm.n !== undefined ? (fonts()[nm.n] || null) : null; break; }
            case 'Tj': { const x = st[st.length - 1]; if (x && x.s !== undefined) out.push(pdfDecode(font, x.s)); break; }
            case "'": { nl(); const x = st[st.length - 1]; if (x && x.s !== undefined) out.push(pdfDecode(font, x.s)); break; }
            case '"': { nl(); const x = st[st.length - 1]; if (x && x.s !== undefined) out.push(pdfDecode(font, x.s)); break; }
            case 'TJ': { const x = st[st.length - 1]; if (x && x.a) for (const e of x.a) { if (e.s !== undefined) out.push(pdfDecode(font, e.s)); else if (e.v !== undefined && e.v < -250) sp(); } break; }
            case 'Td': case 'TD': { if (Math.abs(num(0)) > 0.5 * fs * sc) nl(); else if (Math.abs(num(1)) > 1.1 * fs * sc) sp(); break; }
            case 'T*': nl(); break;
            case 'Tm': { const y = num(0); const x = num(1); sc = Math.abs(num(5)) || 1; if (ctx.lastY !== null && Math.abs(y - ctx.lastY) > 0.5 * fs * sc) nl(); else if (lastX !== null && Math.abs(x - lastX) > 1.1 * fs * sc) sp(); ctx.lastY = y; lastX = x; break; }
            case 'BI': { const id = c.indexOf('ID', i); const ei = id < 0 ? -1 : c.slice(id).search(/\sEI(\s|$)/); i = ei < 0 ? c.length : id + ei + 3; break; }
            case 'Do': {
                const nm = st[st.length - 1]; const xo = nm && nm.n !== undefined ? ctx.xobject(res, nm.n) : 0;
                if (xo && depth < 4 && !ctx.seen.has(xo)) {
                    ctx.seen.add(xo); const o = ctx.objs.get(xo);
                    if (o && /\/Subtype\s*\/Form/.test(o.dict)) { const d = pdfStream(o); if (d) { const r2 = pdfValue(o.dict, 'Resources'); pdfRunContent(d.toString('latin1'), ctx, r2 ? { v: r2, parent: res } : res, out, depth + 1); } }
                    ctx.seen.delete(xo);
                }
                break;
            }
            default: break;
        }
        st.length = 0;
    }
}

function pdfExtractText(buf) {
    if (buf.length < 8 || buf.subarray(0, 1024).toString('latin1').indexOf('%PDF') < 0) throw new Error('not a PDF file');
    const objs = pdfParseObjects(buf);
    pdfExpandObjectStreams(objs);
    const tail = buf.subarray(Math.max(0, buf.length - 4096)).toString('latin1');
    if (/\/Encrypt\b/.test(tail) || [...objs.values()].some(o => /\/Filter\s*\/Standard/.test(o.dict) && /\/(O|U)\s*[<(]/.test(o.dict))) throw new Error('PDF is password-protected');
    const fontCache = new Map();
    const resDict = res => { // res: raw value text, or { v, parent }
        if (!res) return '';
        const v = typeof res === 'string' ? res : res.v; const rn = pdfRefNum(v);
        return rn ? (objs.get(rn) ? objs.get(rn).dict : '') : v;
    };
    const ctx = {
        objs, lastY: null, seen: new Set(),
        fontsOf(res) {
            const out = {}; const chain = []; for (let r = res; r; r = r.parent) chain.unshift(r);
            for (const r of chain) {
                const fv = pdfValue(resDict(r), 'Font'); if (!fv) continue; const fd = pdfRefNum(fv) ? (objs.get(pdfRefNum(fv)) || {}).dict || '' : fv;
                for (const m of fd.matchAll(/\/([^\s/\[\]()<>]+)\s+(\d+)\s+\d+\s+R/g)) out[m[1]] = pdfFont(objs, Number(m[2]), fontCache);
            }
            return out;
        },
        xobject(res, name) {
            for (let r = res; r; r = r.parent) {
                const xv = pdfValue(resDict(r), 'XObject'); if (!xv) continue; const xd = pdfRefNum(xv) ? (objs.get(pdfRefNum(xv)) || {}).dict || '' : xv;
                const m = new RegExp('/' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+(\\d+)\\s+\\d+\\s+R').exec(xd); if (m) return Number(m[1]);
            }
            return 0;
        }
    };
    // page order from the page tree, else by object number
    let pages = [];
    const visit = (num, depth, inherited) => {
        const o = objs.get(num); if (!o || depth > 40) return;
        const res = pdfValue(o.dict, 'Resources') || inherited;
        if (/\/Kids\b/.test(o.dict) && !/\/Type\s*\/Page(?![s\w])/.test(o.dict)) { const kv = pdfValue(o.dict, 'Kids') || ''; for (const m of kv.matchAll(/(\d+)\s+\d+\s+R/g)) visit(Number(m[1]), depth + 1, res); }
        else pages.push({ num, res });
    };
    const cat = [...objs.entries()].find(([, o]) => /\/Type\s*\/Catalog/.test(o.dict));
    if (cat) visit(pdfRefNum(pdfValue(cat[1].dict, 'Pages')), 0, null);
    if (!pages.length) for (const [num, o] of objs) if (/\/Type\s*\/Page(?![s\w])/.test(o.dict)) pages.push({ num, res: pdfValue(o.dict, 'Resources') });
    const texts = [];
    for (const pg of pages.slice(0, 2000)) {
        const o = objs.get(pg.num); const cv = pdfValue(o.dict, 'Contents'); if (!cv) continue;
        let refs = cv.trim().startsWith('[') ? [...cv.matchAll(/(\d+)\s+\d+\s+R/g)].map(m => Number(m[1])) : [pdfRefNum(cv)];
        const content = refs.map(r => { const d = pdfStream(objs.get(r)); return d ? d.toString('latin1') : ''; }).join('\n');
        const out = []; ctx.lastY = null; ctx.seen.clear();
        try { pdfRunContent(content, ctx, { v: pg.res || '' }, out, 0); } catch { /* keep text read so far */ }
        const t = out.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        if (t) texts.push(t);
        if (texts.join('').length > 8 * 1024 * 1024) break;
    }
    return { text: texts.join('\n\n'), pages: pages.length };
}



async function loadPdfs(project) {
    const list = [];
    for (const s of project.rag.sources) {
        try {
            const st = fs.statSync(s);
            if (st.isDirectory()) collectPdf(s, list, 0);
            else if (st.isFile() && isDoc(s)) list.push(s);
        } catch { /* source removed from disk */ }
    }
    const errors = [];
    for (const f of new Set(list)) {
        try {
            const st = fs.statSync(f);
            if (st.size > 20 * 1024 * 1024) throw new Error('file is over 20 MB');
            const key = st.mtimeMs + ':' + st.size;
            const old = pdfCache.get(f);
            if (old && old.key === key && !old.error) continue;
            const buf = fs.readFileSync(f);
            let text = ''; let why = '';
            // 1) built-in reader (no install needed)
            const ext = path.extname(f).toLowerCase();
            if (ext !== '.pdf') { try { text = String(officeExtractText(buf, ext) || '').trim(); } catch (e0) { why = String((e0 && e0.message) || e0); } if (!text && !why) why = 'no text found in this file'; }
            else try { text = pdfExtractText(buf).text.trim(); } catch (e1) { why = String((e1 && e1.message) || e1); }
            // 2) pdf-parse, only if it happens to be installed and the built-in reader found no text
            if (!text && ext === '.pdf' && !/password/.test(why)) {
                try {
                    const parse = require('pdf-parse/lib/pdf-parse.js');
                    text = String((await parse(new Uint8Array(buf))).text || '').trim();
                } catch { /* not installed or cannot read: keep the first reason */ }
            }
            if (!text) throw new Error(why || 'no selectable text (scanned image? it needs OCR)');
            pdfCache.set(f, { key, text });
        } catch (e) {
            const error = String((e && e.message) || e);
            pdfCache.set(f, { key: '', text: '', error });
            errors.push(path.basename(f) + ': ' + error);
        }
    }
    return errors;
}

function buildIndex(project) {
    const files = []; const skipped = [];
    for (const s of project.rag.sources) {
        try {
            const st = fs.statSync(s);
            if (st.isDirectory()) walk(s, files, skipped, 0); else if (st.isFile()) addFile(s, files, skipped);
        } catch { /* source removed from disk */ }
    }
    const pdfs = [];
    for (const s of project.rag.sources) {
        try {
            const st = fs.statSync(s);
            if (st.isDirectory()) collectPdf(s, pdfs, 0);
            else if (st.isFile() && isDoc(s)) pdfs.push(s);
        } catch { /* source removed from disk */ }
    }
    for (const f of new Set(pdfs)) {
        const hit = pdfCache.get(f);
        if (!hit || !hit.text) continue;
        files.push(f);
        const at = skipped.indexOf(path.basename(f));
        if (at >= 0) skipped.splice(at, 1);
    }
    const chunks = []; let words = 0; let readFiles = 0;
    for (const f of [...new Set(files)]) {
        let text;
        try {
            if (isDoc(f)) text = pdfCache.get(f).text;
            else if (fs.statSync(f).size > MAX_FILE_BYTES) { skipped.push(path.basename(f) + ' (too big)'); continue; }
            else text = fs.readFileSync(f, 'utf8');
        } catch { continue; }
        if (text.indexOf('\u0000') >= 0) { skipped.push(path.basename(f)); continue; }
        readFiles++;
        const parts = chunkText(text, project.rag.chunk, project.rag.overlap);
        parts.forEach((t, i) => {
            const tk = tokens(t);
            if (!tk.length) return;
            const tf = new Map(); tk.forEach(x => tf.set(x, (tf.get(x) || 0) + 1));
            chunks.push({ file: path.basename(f), full: f, n: i + 1, text: t, tf, len: tk.length });
            words += tk.length;
        });
    }
    const df = new Map();
    chunks.forEach(c => c.tf.forEach((_v, k) => df.set(k, (df.get(k) || 0) + 1)));
    const avg = chunks.length ? words / chunks.length : 0;
    return { chunks, df, avg, stats: { files: readFiles, chunks: chunks.length, words, skipped: skipped.slice(0, 12), skippedCount: skipped.length, at: Date.now() } };
}

function search(index, query, k, minCov) {
    if (!index || !index.chunks.length) return [];
    const q = [...new Set(tokens(query))];
    if (!q.length) return [];
    const N = index.chunks.length; const K1 = 1.5; const B = 0.75;
    const out = [];
    for (const c of index.chunks) {
        let score = 0; let hit = 0;
        for (const t of q) {
            const f = c.tf.get(t);
            if (!f) continue;
            hit++;
            const d = index.df.get(t) || 0;
            const idf = Math.log(1 + (N - d + 0.5) / (d + 0.5));
            score += idf * (f * (K1 + 1)) / (f + K1 * (1 - B + B * c.len / (index.avg || 1)));
        }
        if (score > 0) out.push({ file: c.file, full: c.full, n: c.n, text: c.text, score: Math.round(score * 100) / 100, coverage: Math.round(hit / q.length * 100) / 100 });
    }
    out.sort((a, b) => b.score - a.score);
    return out.filter(r => r.coverage >= minCov).slice(0, k);
}

/* ---------------------------------------------------------------- calculator (no eval) */
function calculate(expr) {
    const s = String(expr).replace(/\s+/g, '').replace(/\u00d7/g, '*').replace(/\u00f7/g, '/').replace(/,/g, '');
    if (!s || s.length > 200 || /[^0-9+\-*/%^().]/.test(s)) throw new Error('Only numbers and + - * / % ^ ( ) are allowed.');
    let i = 0;
    const peek = () => s[i];
    function primary() {
        if (peek() === '(') { i++; const v = sum(); if (peek() !== ')') throw new Error('Missing )'); i++; return v; }
        if (peek() === '-') { i++; return -power(); }
        if (peek() === '+') { i++; return power(); }
        const m = /^\d+(\.\d+)?|^\.\d+/.exec(s.slice(i));
        if (!m) throw new Error('Expected a number');
        i += m[0].length; return parseFloat(m[0]);
    }
    function power() { const b = primary(); if (peek() === '^') { i++; const e = power(); return Math.pow(b, e); } return b; }
    function term() { let v = power(); while (peek() === '*' || peek() === '/' || peek() === '%') { const o = s[i++]; const r = power(); if (o === '*') v *= r; else if (o === '/') { if (r === 0) throw new Error('Divide by zero'); v /= r; } else v %= r; } return v; }
    function sum() { let v = term(); while (peek() === '+' || peek() === '-') { const o = s[i++]; const r = term(); v = o === '+' ? v + r : v - r; } return v; }
    const v = sum();
    if (i !== s.length) throw new Error('Unexpected ' + s[i]);
    if (!Number.isFinite(v)) throw new Error('Not a finite number');
    return Math.round(v * 1e10) / 1e10;
}

/* ---------------------------------------------------------------- agent */
function systemPrompt(p, hasDocs) {
    let s = p.agent.instructions.trim() + '\n\nRules: be honest and never invent facts.';
    if (p.agent.tools.docs) {
        s += hasDocs
            ? ' Use the search_documents tool to look in the user\'s documents before you answer questions about them. Only use facts you found there, and say so when you could not find the answer.'
            : ' No documents are loaded yet. If the user asks about their documents, tell them to add documents first.';
    }
    if (p.agent.tools.calc) s += ' Use the calculate tool for any arithmetic.';
    return s;
}

function toolList(p, hasDocs) {
    const t = [];
    if (p.agent.tools.docs && hasDocs) t.push({ type: 'function', function: { name: 'search_documents', description: 'Search the user\'s documents. Returns the best matching excerpts with their file names.', parameters: { type: 'object', properties: { query: { type: 'string', description: 'A short search query with the key words.' } }, required: ['query'] } } });
    if (p.agent.tools.calc) t.push({ type: 'function', function: { name: 'calculate', description: 'Calculate an arithmetic expression such as (12.5*4)+3.', parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } } });
    return t;
}

async function runAgent({ client, model, project, index, question, history, signal }) {
    const t0 = Date.now();
    const hasDocs = !!(index && index.chunks.length);
    const steps = []; const used = new Map(); let tokensUsed = 0; let grounded = false;
    const messages = [{ role: 'system', content: systemPrompt(project, hasDocs) }];
    if (project.agent.memory.on) {
        (history || []).filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .slice(-project.agent.memory.turns * 2).forEach(m => messages.push({ role: m.role, content: m.content.slice(0, 4000) }));
    }
    messages.push({ role: 'user', content: question });

    const doSearch = query => {
        const s = Date.now();
        const res = search(index, query, project.rag.topK, project.rag.minCoverage);
        res.forEach(r => used.set(r.file, Math.max(used.get(r.file) || 0, r.score)));
        if (res.length) grounded = true;
        steps.push({ tool: 'search_documents', input: String(query).slice(0, 200), ms: Date.now() - s, hits: res.length, top: res[0] ? res[0].score : 0 });
        return res.length ? res.map(r => '[' + r.file + '] ' + r.text).join('\n\n') : 'NO MATCHING EXCERPTS FOUND.';
    };
    const doCalc = expression => {
        const s = Date.now(); let out; let ok = true;
        try { out = String(calculate(expression)); } catch (e) { out = 'Error: ' + errorText(e); ok = false; }
        steps.push({ tool: 'calculate', input: String(expression).slice(0, 120), ms: Date.now() - s, result: out, ok });
        return out;
    };

    const tools = toolList(project, hasDocs);
    const base = { model, temperature: project.agent.creativity, max_completion_tokens: 1800 };
    let answer = ''; let useTools = tools.length > 0;

    try {
        for (let round = 0; round < 5; round++) {
            const req = Object.assign({}, base, { messages });
            if (useTools && round < 4) { req.tools = tools; req.tool_choice = 'auto'; }
            let resp;
            try {
                resp = await client.chat.completions.create(req, { signal });
            } catch (e) {
                if (signal && signal.aborted) throw e;
                // Some models or accounts refuse tool calls: fall back to a plain call with the excerpts added up front.
                if (useTools && /tool|function|400/i.test(String(e && (e.status || e.message)))) {
                    useTools = false;
                    if (hasDocs && project.agent.tools.docs) messages.push({ role: 'system', content: 'Excerpts from the user\'s documents:\n\n' + doSearch(question) });
                    continue;
                }
                throw e;
            }
            if (resp.usage && resp.usage.total_tokens) tokensUsed += resp.usage.total_tokens;
            const msg = resp.choices && resp.choices[0] && resp.choices[0].message;
            if (!msg) throw new Error('The AI returned nothing.');
            if (msg.tool_calls && msg.tool_calls.length && useTools && round < 4) {
                messages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls.map(c => ({ id: c.id, type: 'function', function: { name: c.function.name, arguments: c.function.arguments || '{}' } })) });
                for (const c of msg.tool_calls) {
                    let args = {}; try { args = JSON.parse(c.function.arguments || '{}'); } catch { /* bad json from the model */ }
                    let out;
                    if (c.function.name === 'search_documents' && hasDocs) out = doSearch(args.query || question);
                    else if (c.function.name === 'calculate' && project.agent.tools.calc) out = doCalc(args.expression || '');
                    else out = 'Unknown tool.';
                    messages.push({ role: 'tool', tool_call_id: c.id, content: out.slice(0, 6000) });
                }
                continue;
            }
            answer = String(msg.content || '').trim();
            break;
        }
        if (!answer) answer = 'I could not produce an answer. Try asking in a different way.';
        return { ok: true, answer, ms: Date.now() - t0, tokens: tokensUsed, steps, sources: [...used.keys()], grounded };
    } catch (e) {
        if (signal && signal.aborted) return { ok: false, cancelled: true, answer: '', ms: Date.now() - t0, tokens: tokensUsed, steps, sources: [], grounded };
        return { ok: false, answer: '', error: friendlyError(e), ms: Date.now() - t0, tokens: tokensUsed, steps, sources: [...used.keys()], grounded };
    }
}

function friendlyError(e) {
    const s = e && e.status;
    if (s === 401 || s === 403) return 'The AI key was refused. Check your API key.';
    if (s === 429) return 'The AI is busy (rate limit). Wait a moment and try again.';
    if (e && e.name === 'AbortError') return 'The AI took too long. Try again.';
    return errorText(e);
}

/* ---------------------------------------------------------------- tests */
const DONT_KNOW = /(could not|couldn'?t|can'?t|cannot|unable to|did not|didn'?t|do not|don'?t|does not|doesn'?t|not)\s+(find|know|see|have|mention|contain|say|include|provide|appear|exist|covered)|no (information|mention|record|data|details)|not (in|covered|available|found|sure)|unknown|isn'?t (in|covered|mentioned)/i;

function judge(c, r, project, hasDocs) {
    const why = [];
    if (!r.ok) return { pass: false, why: [r.cancelled ? 'Stopped.' : 'The AI call failed: ' + r.error] };
    const a = r.answer.toLowerCase();
    (c.must || []).forEach(w => { if (a.indexOf(String(w).toLowerCase()) < 0) why.push('Answer is missing "' + w + '".'); });
    if (c.refuse) { if (!DONT_KNOW.test(r.answer)) why.push('Should say it does not know, but it gave an answer.'); }
    else if (hasDocs && project.agent.tools.docs && !r.sources.length) why.push('No document was used for this answer.');
    return { pass: !why.length, why };
}

/* ---------------------------------------------------------------- runs + stats */
function trimRun(r) { return { id: r.id, t: r.t, src: r.src, q: r.q, a: r.a, ms: r.ms, tokens: r.tokens, steps: r.steps, sources: r.sources, grounded: r.grounded, err: r.err || '' }; }

function summarise(runs) {
    const n = runs.length;
    const ok = runs.filter(r => !r.err);
    const ms = ok.map(r => r.ms).sort((a, b) => a - b);
    const tool = {};
    runs.forEach(r => (r.steps || []).forEach(s => { tool[s.tool] = (tool[s.tool] || 0) + 1; }));
    return {
        runs: n, errors: n - ok.length,
        avgMs: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : 0,
        p95Ms: ms.length ? ms[Math.min(ms.length - 1, Math.floor(ms.length * 0.95))] : 0,
        tokens: runs.reduce((a, r) => a + (r.tokens || 0), 0),
        ungrounded: runs.filter(r => !r.err && !r.grounded).length,
        tools: tool,
        series: runs.slice(0, 40).reverse().map(r => ({ ms: r.ms, err: !!r.err }))
    };
}

/* ---------------------------------------------------------------- project export (a real, runnable app) */
const PY_RAG = String.raw`"""Small BM25 search over your documents. No extra libraries needed."""
import math
import os
import re
from collections import Counter

STOP = set("__STOP__".split())
TEXT_EXT = {__EXT__}
MAX_FILE_BYTES = 2 * 1024 * 1024


def tokens(text):
    return [t for t in re.findall(r"[^\W_]+", text.lower()) if len(t) > 1 and t not in STOP]


def read_file(path):
    ext = os.path.splitext(path)[1].lower()
    try:
        if os.path.getsize(path) > 20 * 1024 * 1024:
            return ""
        if ext == ".pdf":
            from pypdf import PdfReader
            return "\n".join((page.extract_text() or "") for page in PdfReader(path).pages)
        if ext in TEXT_EXT and os.path.getsize(path) <= MAX_FILE_BYTES:
            with open(path, "r", encoding="utf-8", errors="ignore") as f:
                return f.read()
    except Exception:
        return ""
    return ""


def chunk_text(text, size, overlap):
    words = text.split()
    out = []
    step = max(1, size - overlap)
    for i in range(0, len(words), step):
        out.append(" ".join(words[i:i + size]))
        if i + size >= len(words):
            break
    return out


class Index:
    def __init__(self, folder, chunk=180, overlap=30):
        self.folder, self.chunk, self.overlap = folder, chunk, overlap
        self.chunks, self.df, self.avg, self.files = [], Counter(), 0.0, 0
        self.build()

    def build(self):
        self.chunks, self.df, self.files = [], Counter(), 0
        for root, _dirs, names in os.walk(self.folder):
            for name in sorted(names):
                text = read_file(os.path.join(root, name))
                if not text.strip():
                    continue
                self.files += 1
                for i, part in enumerate(chunk_text(text, self.chunk, self.overlap)):
                    tk = tokens(part)
                    if tk:
                        self.chunks.append({"file": name, "n": i + 1, "text": part, "tf": Counter(tk), "len": len(tk)})
        for c in self.chunks:
            self.df.update(c["tf"].keys())
        self.avg = sum(c["len"] for c in self.chunks) / len(self.chunks) if self.chunks else 0.0

    def search(self, query, k=4, min_cov=0.34):
        q = list(dict.fromkeys(tokens(query)))
        if not q or not self.chunks:
            return []
        n, k1, b, out = len(self.chunks), 1.5, 0.75, []
        for c in self.chunks:
            score, hit = 0.0, 0
            for t in q:
                f = c["tf"].get(t)
                if not f:
                    continue
                hit += 1
                d = self.df.get(t, 0)
                idf = math.log(1 + (n - d + 0.5) / (d + 0.5))
                score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * c["len"] / (self.avg or 1)))
            if score > 0 and hit / len(q) >= min_cov:
                out.append({"file": c["file"], "n": c["n"], "text": c["text"], "score": round(score, 2)})
        out.sort(key=lambda r: -r["score"])
        return out[:k]
`;

const PY_AGENT = String.raw`"""The agent: instructions + tools + memory, powered by Groq."""
import ast
import json
import operator
import os
import time

from groq import Groq

MODEL = os.environ.get("MODEL", "openai/gpt-oss-120b")
OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
       ast.Mod: operator.mod, ast.Pow: operator.pow, ast.USub: operator.neg, ast.UAdd: operator.pos}


def calculate(expression):
    def ev(node):
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return node.value
        if isinstance(node, ast.BinOp) and type(node.op) in OPS:
            left, right = ev(node.left), ev(node.right)
            if isinstance(node.op, ast.Pow) and abs(right) > 100:
                raise ValueError("Power is too large")
            return OPS[type(node.op)](left, right)
        if isinstance(node, ast.UnaryOp) and type(node.op) in OPS:
            return OPS[type(node.op)](ev(node.operand))
        raise ValueError("Only numbers and + - * / % ** ( ) are allowed")
    if len(expression) > 200:
        raise ValueError("Expression is too long")
    return round(ev(ast.parse(expression.replace("^", "**").replace(",", ""), mode="eval")), 10)


class Agent:
    def __init__(self, cfg, index):
        self.cfg, self.index = cfg, index
        self.client = Groq(api_key=os.environ.get("GROQ_API_KEY", ""))

    def has_docs(self):
        return bool(self.index and self.index.chunks)

    def system_prompt(self):
        a = self.cfg["agent"]
        s = a["instructions"].strip() + "\n\nRules: be honest and never invent facts."
        if a["tools"]["docs"]:
            if self.has_docs():
                s += (" Use the search_documents tool to look in the user's documents before you answer questions about them."
                      " Only use facts you found there, and say so when you could not find the answer.")
            else:
                s += " No documents are loaded yet. If the user asks about their documents, tell them to add documents first."
        if a["tools"]["calc"]:
            s += " Use the calculate tool for any arithmetic."
        return s

    def tools(self):
        t, a = [], self.cfg["agent"]
        if a["tools"]["docs"] and self.has_docs():
            t.append({"type": "function", "function": {
                "name": "search_documents",
                "description": "Search the user's documents. Returns the best matching excerpts with their file names.",
                "parameters": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}}})
        if a["tools"]["calc"]:
            t.append({"type": "function", "function": {
                "name": "calculate", "description": "Calculate an arithmetic expression such as (12.5*4)+3.",
                "parameters": {"type": "object", "properties": {"expression": {"type": "string"}}, "required": ["expression"]}}})
        return t

    def run(self, question, history):
        t0, steps, used, tokens, grounded = time.time(), [], {}, 0, False
        a, rag = self.cfg["agent"], self.cfg["rag"]
        messages = [{"role": "system", "content": self.system_prompt()}]
        if a["memory"]["on"]:
            messages += history[-a["memory"]["turns"] * 2:]
        messages.append({"role": "user", "content": question})
        tools = self.tools()
        for rnd in range(5):
            kw = {"model": MODEL, "messages": messages, "temperature": a["creativity"], "max_completion_tokens": 1800}
            if tools and rnd < 4:
                kw["tools"], kw["tool_choice"] = tools, "auto"
            resp = self.client.chat.completions.create(**kw)
            tokens += getattr(resp.usage, "total_tokens", 0) or 0
            msg = resp.choices[0].message
            if msg.tool_calls and tools and rnd < 4:
                messages.append({"role": "assistant", "content": msg.content or "", "tool_calls": [
                    {"id": c.id, "type": "function", "function": {"name": c.function.name, "arguments": c.function.arguments or "{}"}}
                    for c in msg.tool_calls]})
                for c in msg.tool_calls:
                    s0, out = time.time(), "Unknown tool."
                    try:
                        args = json.loads(c.function.arguments or "{}")
                    except ValueError:
                        args = {}
                    if c.function.name == "search_documents":
                        res = self.index.search(args.get("query") or question, rag["topK"], rag["minCoverage"])
                        for r in res:
                            used[r["file"]] = max(used.get(r["file"], 0), r["score"])
                        grounded = grounded or bool(res)
                        out = "\n\n".join("[%s] %s" % (r["file"], r["text"]) for r in res) or "NO MATCHING EXCERPTS FOUND."
                        steps.append({"tool": "search_documents", "input": str(args.get("query", ""))[:200], "ms": int((time.time() - s0) * 1000), "hits": len(res)})
                    elif c.function.name == "calculate":
                        try:
                            out = str(calculate(str(args.get("expression", ""))))
                        except Exception as e:
                            out = "Error: %s" % e
                        steps.append({"tool": "calculate", "input": str(args.get("expression", ""))[:120], "ms": int((time.time() - s0) * 1000), "result": out})
                    messages.append({"role": "tool", "tool_call_id": c.id, "content": out[:6000]})
                continue
            answer = (msg.content or "").strip() or "I could not produce an answer. Try asking in a different way."
            return {"answer": answer, "sources": list(used), "steps": steps, "tokens": tokens,
                    "grounded": grounded, "ms": int((time.time() - t0) * 1000)}
        return {"answer": "I could not produce an answer.", "sources": list(used), "steps": steps, "tokens": tokens,
                "grounded": grounded, "ms": int((time.time() - t0) * 1000)}
`;

const PY_APP = String.raw`"""Backend for your AI app. Run:  uvicorn backend.app:app --reload --port __PORT__"""
import json
import os
import re
import time
import uuid
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent.parent
env_file = ROOT / ".env"
if env_file.exists():
    for line in env_file.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.strip().startswith("#"):
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))

from .agent import Agent  # noqa: E402  (needs the .env values first)
from .rag import Index, TEXT_EXT  # noqa: E402

CFG = json.loads((ROOT / "studio.json").read_text(encoding="utf-8"))
DOCS, DATA = ROOT / "docs", ROOT / "data"
DOCS.mkdir(exist_ok=True)
DATA.mkdir(exist_ok=True)

index = Index(str(DOCS), CFG["rag"]["chunk"], CFG["rag"]["overlap"])
agent = Agent(CFG, index)
sessions = {}
app = FastAPI(title=CFG["ui"]["title"])


class ChatIn(BaseModel):
    message: str
    session: str = ""


def log_run(entry):
    with open(DATA / "runs.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\n")


@app.get("/api/config")
def config():
    return {"title": CFG["ui"]["title"], "welcome": CFG["ui"]["welcome"], "accent": CFG["ui"]["accent"],
            "features": CFG["ui"]["features"], "docs": index.files}


@app.get("/api/health")
def health():
    return {"ok": True, "documents": index.files, "chunks": len(index.chunks), "key": bool(os.environ.get("GROQ_API_KEY"))}


@app.post("/api/chat")
def chat(body: ChatIn):
    question = body.message.strip()[:4000]
    if not question:
        raise HTTPException(400, "Write a question first.")
    if not os.environ.get("GROQ_API_KEY"):
        raise HTTPException(500, "GROQ_API_KEY is missing. Add it to the .env file and restart.")
    sid = body.session or uuid.uuid4().hex
    history = sessions.setdefault(sid, [])
    t0 = time.time()
    try:
        result = agent.run(question, history)
    except Exception as e:
        log_run({"t": int(t0 * 1000), "q": question[:300], "ms": int((time.time() - t0) * 1000), "err": str(e)[:200]})
        raise HTTPException(502, "The AI call failed: %s" % str(e)[:200])
    history += [{"role": "user", "content": question}, {"role": "assistant", "content": result["answer"]}]
    del history[:-40]
    log_run({"t": int(t0 * 1000), "q": question[:300], "ms": result["ms"], "tokens": result["tokens"],
             "tools": [s["tool"] for s in result["steps"]], "grounded": result["grounded"]})
    result["session"] = sid
    return result


@app.get("/api/history/{sid}")
def history(sid: str):
    return {"messages": sessions.get(sid, [])}


@app.delete("/api/history/{sid}")
def clear_history(sid: str):
    sessions.pop(sid, None)
    return {"ok": True}


@app.get("/api/docs")
def docs():
    return {"files": sorted(p.name for p in DOCS.iterdir() if p.is_file()), "chunks": len(index.chunks)}


@app.post("/api/upload")
async def upload(file: UploadFile = File(...)):
    if not CFG["ui"]["features"]["upload"]:
        raise HTTPException(403, "Uploads are turned off.")
    name = re.sub(r"[^A-Za-z0-9._-]+", "_", os.path.basename(file.filename or "file"))[:80]
    if os.path.splitext(name)[1].lower() not in TEXT_EXT | {".pdf"}:
        raise HTTPException(400, "Use a text, markdown, code or PDF file.")
    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(413, "File is bigger than 10 MB.")
    (DOCS / name).write_bytes(data)
    index.build()
    return {"ok": True, "name": name, "chunks": len(index.chunks)}


@app.get("/api/stats")
def stats():
    rows = []
    path = DATA / "runs.jsonl"
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines()[-500:]:
            try:
                rows.append(json.loads(line))
            except ValueError:
                pass
    ok = [r for r in rows if not r.get("err")]
    ms = sorted(r["ms"] for r in ok)
    tools = {}
    for r in ok:
        for t in r.get("tools", []):
            tools[t] = tools.get(t, 0) + 1
    return {"runs": len(rows), "errors": len(rows) - len(ok), "avg_ms": int(sum(ms) / len(ms)) if ms else 0,
            "p95_ms": ms[min(len(ms) - 1, int(len(ms) * 0.95))] if ms else 0,
            "tokens": sum(r.get("tokens", 0) for r in ok), "tools": tools}


@app.get("/")
def home():
    return FileResponse(ROOT / "frontend" / "index.html")


app.mount("/static", StaticFiles(directory=ROOT / "frontend"), name="static")
`;

const PY_EVALS = String.raw`"""Run your test cases against the running app:  python evals/run_evals.py"""
import json
import re
import sys
import urllib.request
from pathlib import Path

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:__PORT__"
DONT_KNOW = re.compile(r"(could not|couldn'?t|can'?t|cannot|unable to|did not|didn'?t|do not|don'?t|does not|doesn'?t|not)\s+(find|know|see|have|mention|contain|say|include|provide|appear|exist|covered)|no (information|mention|record|data|details)|not (in|covered|available|found|sure)|unknown", re.I)
cases = json.loads((Path(__file__).parent / "cases.json").read_text(encoding="utf-8"))
failed = 0
for i, c in enumerate(cases, 1):
    req = urllib.request.Request(URL + "/api/chat", json.dumps({"message": c["q"]}).encode(), {"Content-Type": "application/json"})
    try:
        r = json.load(urllib.request.urlopen(req, timeout=120))
    except Exception as e:
        print("FAIL %d. %s\n     call failed: %s" % (i, c["q"], e))
        failed += 1
        continue
    why = ["missing '%s'" % w for w in c.get("must", []) if w.lower() not in r["answer"].lower()]
    if c.get("refuse") and not DONT_KNOW.search(r["answer"]):
        why.append("should say it does not know")
    if not c.get("refuse") and not r["sources"] and __DOCS__:
        why.append("no document was used")
    print(("PASS" if not why else "FAIL"), "%d. %s  (%d ms)" % (i, c["q"], r["ms"]))
    if why:
        failed += 1
        print("     " + "; ".join(why))
print("\n%d of %d passed" % (len(cases) - failed, len(cases)))
sys.exit(1 if failed else 0)
`;

const HTML_APP = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI app</title>
<style>
:root{--bg:#1d2023;--card:#2a2e32;--line:#3a3f44;--text:#ddd6cc;--mut:#b9b2a8;--acc:#8fd18a;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;background:#5d5955;color:var(--text);font:14px/1.55 Montserrat,"Segoe UI",system-ui,sans-serif}
.app{display:flex;flex-direction:column;flex:1;width:100%;max-width:820px;margin:0 auto;padding:16px}
.shell{display:flex;flex-direction:column;flex:1;min-height:0;border-radius:30px;background:var(--bg);overflow:hidden}
header{display:flex;align-items:center;gap:12px;padding:18px 20px;border-bottom:1px solid var(--line)}
header h1{flex:1;margin:0;font-size:17px;font-weight:800;letter-spacing:.02em;text-transform:uppercase}
.dot{width:10px;height:10px;border-radius:50%;background:var(--acc)}
.btn{border:1px solid var(--line);border-radius:999px;padding:8px 14px;color:var(--text);background:transparent;font:inherit;font-size:12px;font-weight:700;cursor:pointer}
.btn:hover{background:var(--card)}
#log{flex:1;overflow:auto;padding:20px;display:flex;flex-direction:column;gap:14px;min-height:320px}
.msg{max-width:86%;padding:12px 16px;border-radius:20px;white-space:pre-wrap;overflow-wrap:anywhere}
.msg.user{align-self:flex-end;color:#1d2023;background:var(--acc)}
.msg.bot{align-self:flex-start;background:var(--card)}
.msg.err{align-self:center;color:#1d2023;background:#e8877a;font-weight:700}
.meta{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.chip{padding:3px 10px;border-radius:999px;background:var(--line);color:var(--mut);font-size:11px;font-weight:700}
.chip.src{color:#1d2023;background:var(--acc)}
.think{align-self:flex-start;color:var(--mut);font-size:12px}
form{display:flex;gap:10px;align-items:flex-end;padding:14px 16px;border-top:1px solid var(--line)}
textarea{flex:1;max-height:140px;resize:none;border:1px solid var(--line);border-radius:22px;padding:12px 16px;color:var(--text);background:var(--card);font:inherit}
textarea:focus{outline:2px solid var(--acc);outline-offset:1px}
.go{width:44px;height:44px;flex:none;border:0;border-radius:50%;color:#1d2023;background:var(--acc);font-size:18px;font-weight:800;cursor:pointer}
.go:disabled{opacity:.5;cursor:default}
.ic{width:44px;height:44px;flex:none;border:1px solid var(--line);border-radius:50%;color:var(--text);background:transparent;font-size:18px;cursor:pointer}
.ic:hover{background:var(--card)}
[hidden]{display:none!important}
</style>
</head>
<body>
<div class="app"><div class="shell">
<header><span class="dot"></span><h1 id="title">AI app</h1><button class="btn" id="fresh" type="button">New chat</button></header>
<div id="log" aria-live="polite"></div>
<form id="form">
<button class="ic" id="attach" type="button" title="Add a document" aria-label="Add a document" hidden>+</button>
<input id="file" type="file" accept=".pdf,.txt,.md,.csv,.json,.html,.py,.js,.ts" hidden>
<textarea id="q" rows="1" placeholder="Ask something..." aria-label="Your message"></textarea>
<button class="go" id="send" type="submit" aria-label="Send">&#10148;</button>
</form>
</div></div>
<script>
(function () {
  var $ = function (i) { return document.getElementById(i); };
  var cfg = { features: {} };
  var sid = '';
  try { sid = localStorage.getItem('session') || ''; } catch (e) {}
  function add(cls, text, meta) {
    var d = document.createElement('div'); d.className = 'msg ' + cls; d.textContent = text;
    if (meta && meta.length) { var m = document.createElement('div'); m.className = 'meta'; meta.forEach(function (c) { var s = document.createElement('span'); s.className = 'chip' + (c.src ? ' src' : ''); s.textContent = c.t; m.appendChild(s); }); d.appendChild(m); }
    $('log').appendChild(d); $('log').scrollTop = 1e9; return d;
  }
  function api(url, opt) { return fetch(url, opt).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.detail || 'Request failed'); return j; }); }); }
  function start() {
    $('log').textContent = '';
    add('bot', cfg.welcome || 'Hi! Ask me anything.');
  }
  api('/api/config').then(function (c) {
    cfg = c; document.title = c.title; $('title').textContent = c.title;
    document.documentElement.style.setProperty('--acc', c.accent);
    $('attach').hidden = !c.features.upload; $('fresh').hidden = !c.features.history;
    start();
    if (c.features.history && sid) api('/api/history/' + sid).then(function (h) { if (h.messages.length) { $('log').textContent = ''; h.messages.forEach(function (m) { add(m.role === 'user' ? 'user' : 'bot', m.content); }); } }).catch(function () {});
  }).catch(function () { add('err', 'Cannot reach the backend. Is it running?'); });
  $('form').addEventListener('submit', function (e) {
    e.preventDefault();
    var q = $('q').value.trim(); if (!q) return;
    $('q').value = ''; $('send').disabled = true; add('user', q);
    var wait = document.createElement('div'); wait.className = 'think'; wait.textContent = 'Thinking...'; $('log').appendChild(wait);
    api('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: q, session: sid }) })
      .then(function (r) {
        wait.remove(); sid = r.session; try { localStorage.setItem('session', sid); } catch (x) {}
        var meta = [];
        if (cfg.features.sources) r.sources.forEach(function (s) { meta.push({ t: s, src: true }); });
        meta.push({ t: (r.ms / 1000).toFixed(1) + ' s' });
        add('bot', r.answer, meta);
      })
      .catch(function (er) { wait.remove(); add('err', er.message); })
      .then(function () { $('send').disabled = false; $('q').focus(); });
  });
  $('q').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('form').requestSubmit(); } });
  $('fresh').addEventListener('click', function () { if (sid) fetch('/api/history/' + sid, { method: 'DELETE' }); sid = ''; try { localStorage.removeItem('session'); } catch (x) {} start(); });
  $('attach').addEventListener('click', function () { $('file').click(); });
  $('file').addEventListener('change', function () {
    var f = $('file').files[0]; if (!f) return;
    var fd = new FormData(); fd.append('file', f);
    api('/api/upload', { method: 'POST', body: fd }).then(function (r) { add('bot', 'Added ' + r.name + '. You can ask about it now.'); }).catch(function (er) { add('err', er.message); });
    $('file').value = '';
  });
})();
</script>
</body>
</html>
`;

function readmeText(p, port, docsCount) {
    return '# ' + p.ui.title + '\n\nAn AI app built with **CodeScale AI Engineering Studio**.\n\n' +
        '- **Agent:** ' + (p.agent.tools.docs ? 'searches your documents' : 'chat only') + (p.agent.tools.calc ? ', can calculate' : '') + '\n' +
        '- **Documents:** ' + docsCount + ' file(s) in `docs/` (add more any time)\n' +
        '- **Backend:** FastAPI + Groq (`' + 'openai/gpt-oss-120b' + '`)\n- **Frontend:** one page in `frontend/index.html`\n\n' +
        '## Run it\n\n```bash\npython -m venv .venv\n# Windows:  .venv\\Scripts\\activate\n# Mac/Linux: source .venv/bin/activate\npip install -r requirements.txt\ncopy .env.example .env   # Mac/Linux: cp .env.example .env\n# put your Groq key in .env, then:\nuvicorn backend.app:app --reload --port ' + port + '\n```\n\nOpen http://127.0.0.1:' + port + '\n\n## Test it\n\nWith the app running, in a second terminal:\n\n```bash\npython evals/run_evals.py\n```\n\n## Watch it\n\n- `GET /api/stats` shows runs, speed, tokens and tool use.\n- Every question is logged to `data/runs.jsonl`.\n\n## Files\n\n```\nbackend/app.py     API: /api/chat, /api/upload, /api/docs, /api/stats\nbackend/agent.py   instructions, tools, memory\nbackend/rag.py     document search (BM25)\nfrontend/          chat page\ndocs/              your documents\nevals/             test cases\nstudio.json        settings from Studio\n```\n';
}

function exportProject(project, index, destRoot) {
    const dir = path.join(destRoot, slug(project.name));
    if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error('The folder "' + path.basename(dir) + '" already exists and is not empty. Choose another place.');
    const port = project.backend.port;
    const files = [];
    const put = (rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, 'utf8'); files.push(rel.replace(/\\/g, '/')); };

    // Documents: copy every readable source file into docs/ so the app is self-contained.
    let docsCount = 0; const seen = new Set();
    const list = []; const skipped = [];
    for (const s of project.rag.sources) {
        try { const st = fs.statSync(s); if (st.isDirectory()) walk(s, list, skipped, 0); else if (st.isFile()) { addFile(s, list, skipped); if (isDoc(s)) list.push(s); } } catch { /* gone */ }
    }
    for (const s of project.rag.sources) {
        try { const st = fs.statSync(s); if (st.isDirectory()) collectPdf(s, list, 0); } catch { /* gone */ }
    }
    for (const f of [...new Set(list)]) {
        try {
            if (fs.statSync(f).size > 20 * 1024 * 1024) continue;
            let name = path.basename(f); let n = 2;
            while (seen.has(name.toLowerCase())) { name = path.basename(f, path.extname(f)) + '-' + (n++) + path.extname(f); }
            seen.add(name.toLowerCase());
            fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
            const fext = path.extname(f).toLowerCase();
            if (isDoc(f) && fext !== '.pdf') { // the exported app reads text and PDF: Excel / Word / PowerPoint go in as extracted text
                const txt = String(officeExtractText(fs.readFileSync(f), fext) || '').trim(); if (!txt) continue;
                name = path.basename(name, path.extname(name)) + '.txt'; let k = 2; while (seen.has(name.toLowerCase())) name = path.basename(f, fext) + '-' + (k++) + '.txt'; seen.add(name.toLowerCase());
                fs.writeFileSync(path.join(dir, 'docs', name), txt, 'utf8'); docsCount++; files.push('docs/' + name); continue;
            }
            fs.copyFileSync(f, path.join(dir, 'docs', name)); docsCount++; files.push('docs/' + name);
        } catch { /* skip unreadable */ }
    }
    if (!docsCount) put('docs/README.md', '# Your documents\n\nPut your notes, PDFs and text files in this folder. The app reads them when it starts, and again after an upload.\n');

    const cfg = { name: project.name, goal: project.goal, agent: project.agent, rag: { chunk: project.rag.chunk, overlap: project.rag.overlap, topK: project.rag.topK, minCoverage: project.rag.minCoverage }, ui: project.ui, exportedBy: 'CodeScale AI Engineering Studio' };
    put('studio.json', JSON.stringify(cfg, null, 2) + '\n');
    put('backend/__init__.py', '');
    put('backend/rag.py', PY_RAG.replace('__STOP__', [...STOP].join(' ')).replace('__EXT__', [...TEXT_EXT].map(e => "'" + e + "'").join(', ')));
    put('backend/agent.py', PY_AGENT);
    put('backend/app.py', PY_APP.replace(/__PORT__/g, String(port)));
    put('frontend/index.html', HTML_APP);
    put('evals/cases.json', JSON.stringify(project.tests.map(c => ({ q: c.q, must: c.must, refuse: c.refuse })), null, 2) + '\n');
    put('evals/run_evals.py', PY_EVALS.replace(/__PORT__/g, String(port)).replace('__DOCS__', project.agent.tools.docs && docsCount ? 'True' : 'False'));
    put('requirements.txt', 'fastapi>=0.110\nuvicorn[standard]>=0.29\ngroq>=0.9\npython-multipart>=0.0.9\npypdf>=4.0\n');
    put('.env.example', '# Get a free key at https://console.groq.com\nGROQ_API_KEY=\n# MODEL=openai/gpt-oss-120b\n');
    put('.gitignore', '.env\n.venv/\n__pycache__/\ndata/\n');
    put('README.md', readmeText(project, port, docsCount));
    return { dir, files, docsCount };
}

function collectPdf(dir, out, depth) {
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
        const full = path.join(dir, it.name);
        if (it.isDirectory()) { if (!SKIP_DIRS.has(it.name) && !it.name.startsWith('.') && depth < 6) collectPdf(full, out, depth + 1); }
        else if (it.isFile() && isDoc(it.name) && out.length < MAX_FILES) out.push(full);
    }
}

/* ---------------------------------------------------------------- panel handlers */
const SUGGEST_SYSTEM = 'You write test questions for an AI assistant. Reply with JSON only, no other text: {"cases":[{"q":"question","must":["keyword"],"refuse":false}]}. Write 4 questions the documents can answer (must = 1 or 2 short lowercase keywords that a correct answer has to contain) and 1 question that the documents cannot answer (refuse = true, must = []). Questions are short and written like a real user.';

function create({ vscode, context, getClient, getApiKey, MODEL }) {
    const indexes = new Map();     // project id -> built index (memory only)
    const aborts = new Map();      // project id -> AbortController of the running call
    const allowed = new Set();     // projects the user already allowed to send text to the AI this session

    const load = () => JSON.parse(JSON.stringify(context.globalState.get(PROJECTS_KEY, []) || []));
    const saveAll = list => context.globalState.update(PROJECTS_KEY, list);
    const find = id => load().find(p => p.id === id) || null;
    async function persist(p) { const l = load(); const i = l.findIndex(x => x.id === p.id); if (i >= 0) l[i] = p; else l.unshift(p); await saveAll(l); }
    const runsOf = id => context.globalState.get(RUNS_KEY(id), []) || [];
    async function addRun(id, run) { const r = runsOf(id); r.unshift(trimRun(run)); await context.globalState.update(RUNS_KEY(id), r.slice(0, MAX_RUNS)); }

    async function ensureIndex(p) {
        let ix = indexes.get(p.id);
        if (!ix) { await loadPdfs(p); ix = buildIndex(p); indexes.set(p.id, ix); }
        return ix;
    }
    function readiness(p) {
        const runs = runsOf(p.id).length;
        return {
            agent: p.agent.instructions.trim().length >= 20,
            knowledge: !p.agent.tools.docs || !!(p.rag.built && p.rag.built.chunks > 0),
            interface: !!p.ui.title.trim(),
            backend: !!p.backend.exported,
            test: !!(p.lastTest && p.lastTest.total > 0 && p.lastTest.failed === 0),
            monitor: runs > 0
        };
    }
    function summary(p) { return { id: p.id, name: p.name, template: p.template, updated: p.updated, ready: readiness(p) }; }
    async function consent(p, what) {
        if (allowed.has(p.id)) return true;
        const a = await vscode.window.showInformationMessage(
            'Studio will send ' + what + ' to the AI model to do this. Your files stay on your computer. Continue?', { modal: true }, 'Continue');
        if (a === 'Continue') { allowed.add(p.id); return true; }
        return false;
    }
    function snippet(t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n) + '...' : t; }

    async function handle(message, ctx) {
        const post = ctx.post;
        const toast = note => post({ command: 'aieToast', note });
        const sendProject = p => post({ command: 'aieProject', project: p, ready: readiness(p), index: p.rag.built || null });
        try {
            switch (message.command) {
                case 'aieInit': {
                    post({ command: 'aieHome', projects: load().map(summary), hasKey: !!(await getApiKey()), templates: Object.keys(TEMPLATES).map(id => ({ id, name: TEMPLATES[id].name, blurb: TEMPLATES[id].blurb })), accents: ACCENTS });
                    break;
                }
                case 'aieCreate': {
                    const p = makeProject(message.name, message.goal, message.template);
                    await persist(p);
                    sendProject(p);
                    break;
                }
                case 'aieOpen': {
                    const p = find(message.id);
                    if (!p) { toast('That app was not found.'); break; }
                    sendProject(p);
                    break;
                }
                case 'aieSave': {
                    const p = find(message.id); if (!p) break;
                    applyPatch(p, message.patch);
                    if (message.patch && message.patch.rag && ('chunk' in message.patch.rag || 'overlap' in message.patch.rag)) { indexes.delete(p.id); p.rag.built = null; }
                    await persist(p);
                    post({ command: 'aieSaved', id: p.id, at: p.updated, ready: readiness(p), rebuilt: !p.rag.built });
                    break;
                }
                case 'aieDelete': {
                    const p = find(message.id); if (!p) break;
                    const a = await vscode.window.showWarningMessage('Delete "' + p.name + '" from Studio? Folders you exported are not touched.', { modal: true }, 'Delete');
                    if (a !== 'Delete') break;
                    await saveAll(load().filter(x => x.id !== p.id));
                    await context.globalState.update(RUNS_KEY(p.id), undefined);
                    indexes.delete(p.id);
                    post({ command: 'aieDeleted', id: p.id });
                    break;
                }
                case 'aieAddSources': {
                    const p = find(message.id); if (!p) break;
                    const folder = message.kind === 'folder';
                    const picked = await vscode.window.showOpenDialog({ canSelectFiles: !folder, canSelectFolders: folder, canSelectMany: true, openLabel: folder ? 'Add folder' : 'Add files' });
                    if (!picked || !picked.length) break;
                    picked.forEach(u => { if (!p.rag.sources.includes(u.fsPath) && p.rag.sources.length < 30) p.rag.sources.push(u.fsPath); });
                    p.rag.built = null; indexes.delete(p.id); p.updated = Date.now();
                    await persist(p);
                    sendProject(p);
                    break;
                }
                case 'aieRemoveSource': {
                    const p = find(message.id); if (!p) break;
                    p.rag.sources.splice(Math.max(0, Number(message.index) | 0), 1);
                    p.rag.built = null; indexes.delete(p.id); p.updated = Date.now();
                    await persist(p);
                    sendProject(p);
                    break;
                }
                case 'aieBuild': {
                    const p = find(message.id); if (!p) break;
                    if (!p.rag.sources.length) { toast('Add a file or folder first.'); break; }
                    const pdfErrors = await loadPdfs(p);
                    if (pdfErrors.length) toast('Could not read file. ' + pdfErrors.slice(0, 3).join('; '));
                    const ix = buildIndex(p);
                    indexes.set(p.id, ix);
                    p.rag.built = ix.stats; p.updated = Date.now();
                    await persist(p);
                    sendProject(p);
                    break;
                }
                case 'aieSearch': {
                    const p = find(message.id); if (!p) break;
                    const ix = await ensureIndex(p);
                    const res = search(ix, str(message.q, 300), 5, 0).map(r => ({ file: r.file, n: r.n, score: r.score, coverage: r.coverage, pass: r.coverage >= p.rag.minCoverage, text: snippet(r.text, 320) }));
                    post({ command: 'aieSearchResult', id: p.id, q: str(message.q, 300), results: res, empty: !ix.chunks.length });
                    break;
                }
                case 'aieAsk': {
                    const p = find(message.id); if (!p) break;
                    const q = str(message.q, 4000).trim();
                    if (!q) break;
                    if (!(await getApiKey())) { post({ command: 'aieAnswer', id: p.id, error: 'Add your API key first.', needKey: true }); break; }
                    if (!(await consent(p, 'your question and the matching document excerpts'))) { post({ command: 'aieAnswer', id: p.id, cancelled: true }); break; }
                    const ctrl = new AbortController();
                    aborts.set(p.id, ctrl);
                    const timer = setTimeout(() => { ctrl.timedOut = true; ctrl.abort(); }, 90000);
                    let r;
                    try {
                        const ix = p.agent.tools.docs ? await ensureIndex(p) : null;
                        r = await runAgent({ client: getClient(await getApiKey()), model: MODEL, project: p, index: ix, question: q, history: message.history, signal: ctrl.signal });
                    } finally { clearTimeout(timer); aborts.delete(p.id); }
                    if (r.cancelled) { post({ command: 'aieAnswer', id: p.id, cancelled: !ctrl.timedOut, error: ctrl.timedOut ? 'The AI took too long. Try again.' : '' }); break; }
                    await addRun(p.id, { id: uid(), t: Date.now(), src: 'try', q, a: snippet(r.answer, 1200), ms: r.ms, tokens: r.tokens, steps: r.steps, sources: r.sources, grounded: r.grounded, err: r.ok ? '' : r.error });
                    post({ command: 'aieAnswer', id: p.id, ok: r.ok, answer: r.answer, error: r.error || '', ms: r.ms, tokens: r.tokens, steps: r.steps, sources: r.sources, grounded: r.grounded, ready: readiness(find(p.id)) });
                    break;
                }
                case 'aieCancel': {
                    const c = aborts.get(message.id); if (c) c.abort();
                    const t = aborts.get(message.id + ':tests'); if (t) { t.stop = true; t.abort(); }
                    break;
                }
                case 'aieImprove': {
                    const p = find(message.id); if (!p) break;
                    if (!(await getApiKey())) { post({ command: 'aieImproved', id: p.id, error: 'Add your API key first.', needKey: true }); break; }
                    if (!(await consent(p, 'your goal and instructions'))) { post({ command: 'aieImproved', id: p.id, cancelled: true }); break; }
                    const text = str(message.text, 6000) || p.agent.instructions;
                    const ctrl = new AbortController(); aborts.set(p.id, ctrl);
                    const timer = setTimeout(() => ctrl.abort(), 60000);
                    try {
                        const resp = await getClient(await getApiKey()).chat.completions.create({
                            model: MODEL, temperature: 0.4, max_completion_tokens: 1500,
                            messages: [
                                { role: 'system', content: 'You write system instructions for an AI assistant. Rewrite the draft so it is clear, short (under 150 words), and specific: who the assistant is, how it answers, what tone, and what to do when it does not know. Plain text only, no headings, no markdown, no quotes around it. Reply with the instructions only.' },
                                { role: 'user', content: 'Goal of the app: ' + (p.goal || p.name) + '\nUses documents: ' + (p.agent.tools.docs ? 'yes' : 'no') + '\n\nDraft instructions:\n' + text }
                            ]
                        }, { signal: ctrl.signal });
                        const out = String((resp.choices[0] && resp.choices[0].message && resp.choices[0].message.content) || '').trim();
                        if (!out) throw new Error('The AI returned nothing. Try again.');
                        post({ command: 'aieImproved', id: p.id, text: out.slice(0, 3000) });
                    } finally { clearTimeout(timer); aborts.delete(p.id); }
                    break;
                }
                case 'aieSuggestTests': {
                    const p = find(message.id); if (!p) break;
                    if (!(await getApiKey())) { post({ command: 'aieSuggested', id: p.id, error: 'Add your API key first.', needKey: true }); break; }
                    if (!(await consent(p, 'excerpts of your documents'))) { post({ command: 'aieSuggested', id: p.id, cancelled: true }); break; }
                    const ix = p.agent.tools.docs ? await ensureIndex(p) : null;
                    let material = 'Goal of the app: ' + (p.goal || p.name) + '\nInstructions: ' + snippet(p.agent.instructions, 600);
                    if (ix && ix.chunks.length) {
                        const take = Math.min(6, ix.chunks.length); const step = ix.chunks.length / take;
                        const parts = []; for (let i = 0; i < take; i++) { const c = ix.chunks[Math.floor(i * step)]; parts.push('[' + c.file + '] ' + snippet(c.text, 900)); }
                        material += '\n\nDocument excerpts:\n' + parts.join('\n\n');
                    }
                    const ctrl = new AbortController(); aborts.set(p.id, ctrl);
                    const timer = setTimeout(() => ctrl.abort(), 90000);
                    try {
                        const resp = await getClient(await getApiKey()).chat.completions.create({ model: MODEL, temperature: 0.4, max_completion_tokens: 1500, messages: [{ role: 'system', content: SUGGEST_SYSTEM }, { role: 'user', content: material }] }, { signal: ctrl.signal });
                        const content = String((resp.choices[0] && resp.choices[0].message && resp.choices[0].message.content) || '');
                        let parsed; try { parsed = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)); } catch { throw new Error('The AI answer was not readable. Try again.'); }
                        const cases = (parsed.cases || []).slice(0, 6).map(c => ({ id: uid(), q: str(c && c.q, 400).trim(), must: (Array.isArray(c && c.must) ? c.must : []).slice(0, 4).map(x => str(x, 60).toLowerCase().trim()).filter(Boolean), refuse: !!(c && c.refuse) })).filter(c => c.q);
                        if (!cases.length) throw new Error('The AI did not give usable questions. Try again.');
                        const fresh = find(p.id);
                        fresh.tests = fresh.tests.concat(cases).slice(0, 40); fresh.updated = Date.now();
                        await persist(fresh);
                        post({ command: 'aieSuggested', id: p.id, tests: fresh.tests, added: cases.length });
                    } finally { clearTimeout(timer); aborts.delete(p.id); }
                    break;
                }
                case 'aieRunTests': {
                    const p = find(message.id); if (!p) break;
                    if (!p.tests.length) { toast('Add at least one test question first.'); break; }
                    if (!(await getApiKey())) { post({ command: 'aieTestDone', id: p.id, error: 'Add your API key first.', needKey: true }); break; }
                    if (!(await consent(p, 'the test questions and matching document excerpts'))) { post({ command: 'aieTestDone', id: p.id, cancelled: true }); break; }
                    const ix = p.agent.tools.docs ? await ensureIndex(p) : null;
                    const hasDocs = !!(ix && ix.chunks.length);
                    const ctrl = new AbortController(); aborts.set(p.id + ':tests', ctrl);
                    const client = getClient(await getApiKey());
                    const results = []; let ms = 0;
                    try {
                        for (let i = 0; i < p.tests.length; i++) {
                            if (ctrl.stop) break;
                            const c = p.tests[i];
                            post({ command: 'aieTestProgress', id: p.id, i, n: p.tests.length, caseId: c.id, running: true });
                            const timeout = new AbortController();
                            const link = () => timeout.abort(); ctrl.signal.addEventListener('abort', link);
                            const timer = setTimeout(() => timeout.abort(), 90000);
                            let r;
                            try { r = await runAgent({ client, model: MODEL, project: p, index: ix, question: c.q, history: [], signal: timeout.signal }); }
                            finally { clearTimeout(timer); ctrl.signal.removeEventListener('abort', link); }
                            if (r.cancelled && ctrl.stop) break;
                            const j = judge(c, r, p, hasDocs);
                            ms += r.ms;
                            await addRun(p.id, { id: uid(), t: Date.now(), src: 'test', q: c.q, a: snippet(r.answer, 1200), ms: r.ms, tokens: r.tokens, steps: r.steps, sources: r.sources, grounded: r.grounded, err: r.ok ? '' : r.error });
                            const row = { id: c.id, pass: j.pass, why: j.why, ms: r.ms, a: snippet(r.answer, 500), sources: r.sources };
                            results.push(row);
                            post({ command: 'aieTestProgress', id: p.id, i, n: p.tests.length, caseId: c.id, result: row });
                        }
                    } finally { aborts.delete(p.id + ':tests'); }
                    const fresh = find(p.id);
                    if (results.length) {
                        fresh.lastTest = { at: Date.now(), total: results.length, passed: results.filter(r => r.pass).length, failed: results.filter(r => !r.pass).length, avgMs: Math.round(ms / results.length), results };
                        fresh.updated = Date.now();
                        await persist(fresh);
                    }
                    post({ command: 'aieTestDone', id: p.id, lastTest: fresh.lastTest, stopped: !!ctrl.stop, ready: readiness(fresh) });
                    break;
                }
                case 'aieRuns': {
                    const p = find(message.id); if (!p) break;
                    const runs = runsOf(p.id);
                    post({ command: 'aieRunsData', id: p.id, stats: summarise(runs), runs: runs.slice(0, 40).map(r => Object.assign({}, r, { a: snippet(r.a, 400) })) });
                    break;
                }
                case 'aieClearRuns': {
                    const p = find(message.id); if (!p) break;
                    const a = await vscode.window.showWarningMessage('Clear all monitoring data for "' + p.name + '"?', { modal: true }, 'Clear');
                    if (a !== 'Clear') break;
                    await context.globalState.update(RUNS_KEY(p.id), []);
                    post({ command: 'aieRunsData', id: p.id, stats: summarise([]), runs: [] });
                    break;
                }
                case 'aieExport': {
                    const p = find(message.id); if (!p) break;
                    const picked = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Create app here' });
                    if (!picked || !picked.length) break;
                    const out = exportProject(p, p.rag.built ? await ensureIndex(p) : null, picked[0].fsPath);
                    p.backend.exported = { at: Date.now(), dir: out.dir, files: out.files.length };
                    await persist(p);
                    post({ command: 'aieExported', id: p.id, dir: out.dir, files: out.files, docs: out.docsCount, ready: readiness(p) });
                    break;
                }
                case 'aieOpenExport': {
                    const p = find(message.id);
                    const dir = p && p.backend.exported && p.backend.exported.dir;
                    if (!dir || !fs.existsSync(dir)) { toast('The exported folder was not found.'); break; }
                    if (message.what === 'terminal') vscode.window.createTerminal({ name: p.name, cwd: dir }).show();
                    else if (message.what === 'readme') await vscode.window.showTextDocument(vscode.Uri.file(path.join(dir, 'README.md')), { preview: false });
                    else await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(dir));
                    break;
                }
                case 'aieCopy':
                    await vscode.env.clipboard.writeText(str(message.text, 2000));
                    toast('Copied.');
                    break;
                case 'aieSetKey':
                    await vscode.commands.executeCommand('codescale-ai.setApiKey');
                    post({ command: 'aieKey', hasKey: !!(await getApiKey()) });
                    break;
                default:
                    break;
            }
        } catch (error) {
            post({ command: 'aieError', text: friendlyError(error), for: message.command });
        }
    }

    return { handle };
}

module.exports = { create, calculate, search, loadPdfs, buildIndex, chunkText, tokens, makeProject, applyPatch, exportProject, runAgent, judge, summarise, TEMPLATES, ACCENTS };