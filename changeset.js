'use strict';
// Staged changes. Nothing touches disk until apply(). apply() writes a backup
// manifest first (so a crash can be undone), verifies every file after writing,
// and rollback() restores the originals and checks they match.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const rd = async p => { try { return await fs.promises.readFile(p); } catch { return null; } };

function lineStats(before, after) {
    const a = before === null ? [] : before.split('\n');
    const b = after === null ? [] : after.split('\n');
    if (a.length * b.length > 4e6) return { add: b.length, del: a.length, approx: true };
    const m = a.length, n = b.length;
    let prev = new Array(n + 1).fill(0);
    for (let i = 1; i <= m; i++) {
        const cur = new Array(n + 1).fill(0);
        for (let j = 1; j <= n; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
        prev = cur;
    }
    const lcs = prev[n];
    return { add: n - lcs, del: m - lcs };
}

class ChangeSet {
    constructor(guard) {
        this.guard = guard;
        this.ops = new Map();     // abs path -> { type, content?, to? }
    }

    get size() { return this.ops.size; }

    async read(abs) {
        const op = this.ops.get(abs);
        if (op) { if (op.type === 'delete') return null; if (op.type === 'write') return op.content; }
        const b = await rd(abs);
        return b === null ? null : b.toString('utf8');
    }

    async exists(abs) {
        const op = this.ops.get(abs);
        if (op) return op.type !== 'delete';
        try { await fs.promises.stat(abs); return true; } catch { return false; }
    }

    stageWrite(p, content) {
        const { abs } = this.guard.resolve(p, { write: true });
        if (typeof content !== 'string') throw new Error('File content must be text.');
        if (content.length > 2 * 1024 * 1024) throw new Error('File is too large (limit 2 MB).');
        this.ops.set(abs, { type: 'write', content });
        return abs;
    }

    stageDelete(p) {
        const { abs } = this.guard.resolve(p, { write: true });
        this.ops.set(abs, { type: 'delete' });
        return abs;
    }

    stageMkdir(p) {
        const { abs } = this.guard.resolve(p, { write: true });
        if (!this.ops.has(abs)) this.ops.set(abs, { type: 'mkdir' });
        return abs;
    }

    async stageMove(from, to) {
        const f = this.guard.resolve(from, { write: true });
        const t = this.guard.resolve(to, { write: true });
        const content = await this.read(f.abs);
        if (content === null) throw new Error('Source does not exist: ' + from);
        this.ops.set(t.abs, { type: 'write', content });
        this.ops.set(f.abs, { type: 'delete' });
        return { from: f.abs, to: t.abs };
    }

    // [{ abs, rel, action, add, del }]
    async summary() {
        const out = [];
        for (const [abs, op] of this.ops) {
            const root = this.guard.rootFor(abs);
            const rel = root ? path.relative(root.path, abs).split(path.sep).join('/') : abs;
            const label = root && this.guard.roots.length > 1 ? `[${root.label || path.basename(root.path)}] ${rel}` : rel;
            if (op.type === 'mkdir') { out.push({ abs, rel: label, action: 'mkdir', add: 0, del: 0 }); continue; }
            const before = await rd(abs);
            const beforeText = before === null ? null : before.toString('utf8');
            if (op.type === 'delete') {
                if (before === null) continue;
                out.push({ abs, rel: label, action: 'delete', ...lineStats(beforeText, null) });
            } else {
                if (beforeText === op.content) continue;
                out.push({ abs, rel: label, action: before === null ? 'create' : 'modify', ...lineStats(beforeText, op.content) });
            }
        }
        return out.sort((a, b) => a.rel.localeCompare(b.rel));
    }

    toJSON() { return [...this.ops].map(([abs, op]) => ({ abs, ...op })); }

    static fromJSON(guard, list) {
        const cs = new ChangeSet(guard);
        for (const it of list || []) { const { abs, ...op } = it; cs.guard.resolve(abs, { write: true }); cs.ops.set(abs, op); }
        return cs;
    }

    // Applies the selected ops. backupRoot/<txId>/ holds manifest.json + files/.
    async apply(txId, backupRoot, selected = null) {
        const dir = path.join(backupRoot, txId);
        await fs.promises.mkdir(path.join(dir, 'files'), { recursive: true });
        const ops = [...this.ops].filter(([abs]) => !selected || selected.has(abs));
        const manifest = { id: txId, status: 'applying', created: Date.now(), entries: [] };
        const save = () => fs.promises.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest), 'utf8');
        let n = 0;
        for (const [abs, op] of ops) {
            this.guard.resolve(abs, { write: true });
            const entry = { abs, type: op.type, existed: false, backup: null, hashBefore: null, createdDirs: [] };
            if (op.type !== 'mkdir') {
                const before = await rd(abs);
                if (before !== null) {
                    entry.existed = true; entry.hashBefore = sha(before); entry.backup = 'files/' + (n++);
                    await fs.promises.writeFile(path.join(dir, entry.backup), before);
                }
            }
            if (op.type === 'write' || op.type === 'mkdir') {
                let d = op.type === 'mkdir' ? abs : path.dirname(abs);
                const missing = [];
                for (;;) { try { await fs.promises.stat(d); break; } catch { missing.push(d); const p = path.dirname(d); if (p === d) break; d = p; } }
                entry.createdDirs = missing;
            }
            manifest.entries.push(entry);
        }
        await save();   // write-ahead: if VS Code dies mid-apply, rollback still works
        const report = { id: txId, applied: [], failed: [], verified: [], mismatched: [] };
        for (let i = 0; i < ops.length; i++) {
            const [abs, op] = ops[i];
            try {
                if (op.type === 'mkdir') { await fs.promises.mkdir(abs, { recursive: true }); report.applied.push(abs); continue; }
                if (op.type === 'delete') {
                    await fs.promises.rm(abs, { recursive: false, force: true });
                    (await rd(abs)) === null ? report.verified.push(abs) : report.mismatched.push(abs);
                    report.applied.push(abs); continue;
                }
                await fs.promises.mkdir(path.dirname(abs), { recursive: true });
                await fs.promises.writeFile(abs, op.content, 'utf8');
                report.applied.push(abs);
                const back = await rd(abs);
                if (back !== null && sha(back) === sha(Buffer.from(op.content, 'utf8'))) report.verified.push(abs);
                else report.mismatched.push(abs);
            } catch (e) { report.failed.push({ abs, error: e.message }); }
        }
        manifest.status = report.failed.length ? 'partial' : 'applied';
        manifest.finished = Date.now();
        await save();
        await pruneBackups(backupRoot, 20);
        return report;
    }
}

async function listTransactions(backupRoot) {
    let names = [];
    try { names = await fs.promises.readdir(backupRoot); } catch { return []; }
    const out = [];
    for (const n of names) {
        try { const m = JSON.parse(await fs.promises.readFile(path.join(backupRoot, n, 'manifest.json'), 'utf8')); out.push({ id: m.id, status: m.status, created: m.created, files: m.entries.length }); } catch { /* skip */ }
    }
    return out.sort((a, b) => b.created - a.created);
}

async function pruneBackups(backupRoot, keep) {
    const all = await listTransactions(backupRoot);
    for (const t of all.slice(keep)) await fs.promises.rm(path.join(backupRoot, t.id), { recursive: true, force: true }).catch(() => {});
}

async function rollback(backupRoot, txId) {
    const dir = path.join(backupRoot, txId);
    let manifest;
    try { manifest = JSON.parse(await fs.promises.readFile(path.join(dir, 'manifest.json'), 'utf8')); } catch { throw new Error('No backup found for ' + txId); }
    if (manifest.status === 'rolled-back') throw new Error('Already rolled back.');
    const report = { restored: [], removed: [], failed: [] };
    for (const e of [...manifest.entries].reverse()) {
        try {
            if (e.type === 'mkdir') continue;
            if (e.existed) {
                const data = await fs.promises.readFile(path.join(dir, e.backup));
                await fs.promises.mkdir(path.dirname(e.abs), { recursive: true });
                await fs.promises.writeFile(e.abs, data);
                const back = await fs.promises.readFile(e.abs);
                if (sha(back) !== e.hashBefore) throw new Error('restored file does not match the backup');
                report.restored.push(e.abs);
            } else if (e.type === 'write') {
                await fs.promises.rm(e.abs, { force: true });
                report.removed.push(e.abs);
            }
        } catch (err) { report.failed.push({ abs: e.abs, error: err.message }); }
    }
    for (const e of [...manifest.entries].reverse()) {
        for (const d of e.createdDirs || []) { try { await fs.promises.rmdir(d); } catch { /* not empty or gone */ } }
    }
    if (!report.failed.length) { manifest.status = 'rolled-back'; await fs.promises.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest), 'utf8'); }
    return report;
}

// ---- verification of written files (real checks, no model involved) ------------------
const cp = require('child_process');
function run(cmd, args, cwd, timeout = 15000) {
    return new Promise(resolve => {
        cp.execFile(cmd, args, { cwd, timeout, windowsHide: true }, (err, stdout, stderr) => {
            resolve({ ok: !err, missing: err && err.code === 'ENOENT', out: String(stderr || stdout || (err && err.message) || '').trim().slice(0, 600) });
        });
    });
}

async function verifyFile(abs, text) {
    const ext = path.extname(abs).slice(1).toLowerCase();
    const problems = [];
    let checked = null;
    if (ext === 'json') { checked = 'JSON parse'; try { JSON.parse(text); } catch (e) { problems.push('Invalid JSON: ' + e.message); } }
    else if (['js', 'cjs', 'mjs'].includes(ext)) {
        checked = 'node --check';
        const r = await run(process.execPath, ['--check', abs], path.dirname(abs));
        if (!r.ok) problems.push('JavaScript syntax error: ' + r.out.split('\n').slice(0, 4).join(' | '));
    } else if (ext === 'py') {
        const r = await run(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'py_compile', abs], path.dirname(abs));
        if (r.missing) checked = null; else { checked = 'py_compile'; if (!r.ok) problems.push('Python syntax error: ' + r.out.split('\n').slice(-3).join(' | ')); }
    } else if (ext === 'css') {
        checked = 'brace balance';
        const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"]*"|'[^']*'/g, '');
        const o = (stripped.match(/\{/g) || []).length, c = (stripped.match(/\}/g) || []).length;
        if (o !== c) problems.push(`CSS braces do not match (${o} open, ${c} close).`);
    } else if (['html', 'htm'].includes(ext)) {
        checked = 'local links';
        for (const m of text.matchAll(/(?:src|href)=["']([^"']+)["']/gi)) {
            const ref = m[1];
            if (/^(https?:|\/\/|data:|mailto:|tel:|#|javascript:)/i.test(ref)) continue;
            const clean = ref.split(/[?#]/)[0];
            if (!clean) continue;
            const target = clean.startsWith('/') ? null : path.resolve(path.dirname(abs), clean);
            if (target) { try { await fs.promises.stat(target); } catch { problems.push(`Missing file linked from page: ${ref}`); } }
        }
    }
    return { checked, problems };
}

module.exports = { ChangeSet, rollback, listTransactions, verifyFile, lineStats, sha };
