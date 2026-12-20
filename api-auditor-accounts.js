'use strict';
/*
 * CodeScale API Security Auditor: multi-email accounts layer.
 *
 * Sits on top of ./api-auditor.js and changes none of its scan logic.
 *  - audAccAdd      add many emails at once (paste, comma, space or new line separated)
 *  - audAccRemove   remove one email
 *  - audAccClear    remove all emails
 *  - audAccAssign   pin one key to one email by hand (for commits that only show a name)
 *  - audAccExport   save the per-email table as CSV
 * Everything else goes straight to the original auditor.
 * Only emails and key ids are saved (VS Code globalState, this computer only).
 * Raw key values are never stored here and never leave the original auditor.
 */

const STORE_KEY = 'codescale.auditor.accounts.v1';
const MAX_EMAILS = 500;
const MAX_TEXT = 40000;
const MAX_ROWS = 20000;
const MAX_CELL = 600;
const EMAIL_RE = /^[^\s@<>()"',;:\[\]\\]{1,64}@[^\s@<>()"',;:\[\]\\]{1,255}\.[A-Za-z]{2,}$/;

function parseEmails(text) {
    const valid = [];
    const invalid = [];
    const seen = new Set();
    String(text || '').slice(0, MAX_TEXT).split(/[\s,;]+/).forEach(raw => {
        const t = raw.replace(/^[<"'(\[]+|[>"')\],.]+$/g, '').trim();
        if (!t) return;
        const e = t.toLowerCase();
        if (!EMAIL_RE.test(e)) { if (invalid.length < 20) invalid.push(t.slice(0, 80)); return; }
        if (seen.has(e)) return;
        seen.add(e);
        valid.push(e);
    });
    return { valid, invalid };
}

function csvCell(v) {
    let s = String(v === undefined || v === null ? '' : v).slice(0, MAX_CELL).replace(/\r?\n/g, ' ');
    if (/^[=+\-@\t]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
    return '"' + s.replace(/"/g, '""') + '"';
}

function create(deps) {
    const { vscode, context } = deps;
    const base = require('./api-auditor');
    const inner = base.create(deps);

    function load() {
        let s = null;
        try { s = context.globalState.get(STORE_KEY); } catch { s = null; }
        const emails = [];
        const have = new Set();
        if (s && Array.isArray(s.emails)) {
            s.emails.forEach(x => {
                const e = x && typeof x.email === 'string' ? x.email.toLowerCase() : '';
                if (e && EMAIL_RE.test(e) && !have.has(e) && emails.length < MAX_EMAILS) {
                    have.add(e);
                    emails.push({ email: e, addedAt: typeof x.addedAt === 'string' ? x.addedAt : '' });
                }
            });
        }
        const assign = {};
        if (s && s.assign && typeof s.assign === 'object') {
            Object.keys(s.assign).forEach(id => {
                if (have.has(s.assign[id]) && typeof id === 'string' && id.length < 200) assign[id] = s.assign[id];
            });
        }
        return { emails, assign };
    }

    async function save(state) {
        try { await context.globalState.update(STORE_KEY, state); } catch (e) { console.error('Auditor accounts save failed:', e); }
    }

    function post(ctx, state, extra) {
        ctx.post(Object.assign({ command: 'audAccState', emails: state.emails, assign: state.assign }, extra || {}));
    }

    async function handleAcc(message, ctx) {
        const state = load();
        switch (message.command) {
            case 'audAccInit':
                post(ctx, state);
                return;
            case 'audAccAdd': {
                const p = parseEmails(message.text);
                let added = 0;
                let dup = 0;
                let over = 0;
                const have = new Set(state.emails.map(x => x.email));
                const now = new Date().toISOString();
                p.valid.forEach(e => {
                    if (have.has(e)) { dup++; return; }
                    if (state.emails.length >= MAX_EMAILS) { over++; return; }
                    have.add(e);
                    state.emails.push({ email: e, addedAt: now });
                    added++;
                });
                await save(state);
                const bits = [added + ' added'];
                if (dup) bits.push(dup + ' already there');
                if (p.invalid.length) bits.push(p.invalid.length + ' not valid');
                if (over) bits.push(over + ' over the ' + MAX_EMAILS + ' limit');
                post(ctx, state, { note: bits.join(', ') + '.', invalid: p.invalid, added });
                return;
            }
            case 'audAccRemove': {
                const e = String(message.email || '').toLowerCase();
                state.emails = state.emails.filter(x => x.email !== e);
                Object.keys(state.assign).forEach(id => { if (state.assign[id] === e) delete state.assign[id]; });
                await save(state);
                post(ctx, state);
                return;
            }
            case 'audAccClear':
                state.emails = [];
                state.assign = {};
                await save(state);
                post(ctx, state, { note: 'All emails removed.' });
                return;
            case 'audAccAssign': {
                const id = String(message.id || '');
                const e = String(message.email || '').toLowerCase();
                if (!id || id.length > 199) return;
                if (!e) delete state.assign[id];
                else if (state.emails.some(x => x.email === e)) state.assign[id] = e;
                else return;
                await save(state);
                post(ctx, state);
                return;
            }
            case 'audAccExport': {
                const rows = Array.isArray(message.rows) ? message.rows.slice(0, MAX_ROWS) : [];
                if (!rows.length) { ctx.post({ command: 'audToast', note: 'Nothing to export yet. Run a scan first.' }); return; }
                const csv = rows.map(r => (Array.isArray(r) ? r.slice(0, 20) : []).map(csvCell).join(',')).join('\r\n') + '\r\n';
                try {
                    const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
                    const uri = await vscode.window.showSaveDialog({
                        defaultUri: folder ? vscode.Uri.joinPath(folder.uri, 'api-keys-by-email.csv') : undefined,
                        filters: { CSV: ['csv'] },
                        saveLabel: 'Save report'
                    });
                    if (!uri) return;
                    await vscode.workspace.fs.writeFile(uri, Buffer.from('\ufeff' + csv, 'utf8'));
                    ctx.post({ command: 'audToast', note: 'Saved ' + (rows.length - 1) + ' rows.' });
                } catch (e) {
                    ctx.post({ command: 'audToast', note: 'Could not save: ' + (e && e.message ? e.message : e) });
                }
                return;
            }
            default:
                return;
        }
    }

    return {
        async handle(message, ctx) {
            const cmd = message && message.command;
            if (typeof cmd === 'string' && cmd.startsWith('audAcc')) return handleAcc(message, ctx);
            if (inner && typeof inner.handle === 'function') await inner.handle(message, ctx);
            if (cmd === 'audInit') post(ctx, load());
        },
        dispose() { try { if (inner && typeof inner.dispose === 'function') inner.dispose(); } catch { /* already stopped */ } }
    };
}

module.exports = { create, parseEmails };
