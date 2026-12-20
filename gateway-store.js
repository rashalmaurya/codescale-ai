'use strict';

// File-backed key store for the CodeScale API gateway.
//
// The VS Code extension and the standalone gateway process (gateway-server.js) both read and
// write the same JSON file, so a key made in the CodeScale panel keeps working when VS Code is closed.
//
// Safety: the file holds only HMAC hashes of keys (never the keys) plus the pepper used for the
// HMAC. It is written with mode 0600 inside a 0700 folder, so only your own OS account can read it.
// Writes are atomic (temp file + rename). Two writers are merged: newest settings win,
// usage counters never go backwards, and deleted keys are remembered ("tombstones") so a
// stale writer cannot bring them back.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const TOMBSTONE_TTL = 30 * 86400000;

function defaultDir() {
    if (process.env.CODESCALE_GATEWAY_DIR) return process.env.CODESCALE_GATEWAY_DIR;
    return path.join(os.homedir(), '.codescale', 'gateway');
}

const updOf = k => Number(k && (k.upd || k.created)) || 0;

// Merge two lists of key records. `a` = in-memory, `b` = on disk. Returns { keys, tombstones }.
function merge(a, b) {
    const tombs = { ...((b && b.tombstones) || {}), ...((a && a.tombstones) || {}) };
    const cutoff = Date.now() - TOMBSTONE_TTL;
    for (const id of Object.keys(tombs)) if (!(tombs[id] > cutoff)) delete tombs[id];

    const out = new Map();
    const add = rec => {
        if (!rec || typeof rec.id !== 'string' || typeof rec.hash !== 'string') return;
        if (tombs[rec.id]) return;
        const cur = out.get(rec.id);
        if (!cur) { out.set(rec.id, { ...rec }); return; }
        const winner = updOf(rec) > updOf(cur) ? rec : cur;
        const loser = winner === rec ? cur : rec;
        const m = { ...winner };
        m.requests = Math.max(cur.requests || 0, rec.requests || 0);
        m.tokens = Math.max(cur.tokens || 0, rec.tokens || 0);
        m.lastUsed = Math.max(cur.lastUsed || 0, rec.lastUsed || 0);
        if (cur.dayKey === rec.dayKey) m.dayTokens = Math.max(cur.dayTokens || 0, rec.dayTokens || 0);
        else if ((loser.dayKey || '') > (winner.dayKey || '')) { m.dayKey = loser.dayKey; m.dayTokens = loser.dayTokens || 0; }
        out.set(rec.id, m);
    };
    for (const r of (b && b.keys) || []) add(r);
    for (const r of (a && a.keys) || []) add(r);
    return { keys: [...out.values()], tombstones: tombs };
}

function createStore(dir) {
    const folder = dir || defaultDir();
    const file = path.join(folder, 'keys.json');

    function ensureDir() {
        fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    }

    function read() {
        try {
            const j = JSON.parse(fs.readFileSync(file, 'utf8'));
            return {
                pepper: typeof j.pepper === 'string' ? j.pepper : '',
                keys: Array.isArray(j.keys) ? j.keys.filter(k => k && typeof k.id === 'string' && typeof k.hash === 'string') : [],
                tombstones: j.tombstones && typeof j.tombstones === 'object' ? j.tombstones : {}
            };
        } catch { return null; }
    }

    function write(data) {
        ensureDir();
        const tmp = file + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, pepper: data.pepper, keys: data.keys, tombstones: data.tombstones || {} }), { mode: 0o600 });
        try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* gone */ } throw e; }
    }

    function mtime() {
        try { return fs.statSync(file).mtimeMs; } catch { return 0; }
    }

    return { dir: folder, file, read, write, mtime, exists: () => mtime() > 0 };
}

module.exports = { createStore, defaultDir, merge };
