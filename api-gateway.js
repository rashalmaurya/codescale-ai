'use strict';

// CodeScale API Gateway.
//
// Lets a signed-in user create their own API keys and use them from any project,
// the same way a Groq key is used: the key goes in an "Authorization: Bearer" header
// and the gateway answers the request. The real Groq key never leaves this extension.
//
// How it stays safe:
//   - Keys are 256 random bits ("csk_" + 43 characters). The full key is shown ONCE.
//   - Only an HMAC-SHA256 hash is saved (with a secret pepper kept in VS Code
//     SecretStorage), so a copy of the saved data cannot be turned back into a key.
//   - The server listens on 127.0.0.1 only, checks the Host header (blocks DNS rebinding)
//     and sends no CORS headers (other websites cannot read answers).
//   - Every key has scopes, an optional model list, an expiry, a per-minute rate limit,
//     a daily token budget and a max answer size. Keys can be revoked, rotated, deleted.
//   - Request bodies are size-limited and only a short list of fields is passed on.
//   - Prompts and answers are never saved. The activity log keeps counts only.
//
// Built with Node's own modules only: no packages to install.

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { merge: mergeStore } = require('./gateway-store');

const KEYS_STATE = 'codescale-gw.keys';
const CFG_STATE = 'codescale-gw.config';
const REMOTE_STATE = 'codescale-gw.remote';
const REMOTE_SECRET = 'codescale-gw.remoteToken';
const PEPPER_SECRET = 'codescale-gw.pepper';

const KEY_RE = /^csk_[A-Za-z0-9_-]{43}$/;
const SCOPES = ['chat', 'models'];
const EXTRA_MODELS = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-20b'];

const LIMITS = {
    maxKeys: 20,
    nameMax: 40,
    rpm: { min: 1, max: 600, def: 30 },
    dailyTokens: { min: 0, max: 10000000, def: 200000 },   // 0 = no daily budget
    maxTokens: { min: 1, max: 8192, def: 2048 },
    expiryDays: { min: 0, max: 365, def: 90 }              // 0 = never expires
};

const BODY_LIMIT = 1024 * 1024;
const MAX_MESSAGES = 100;
const MAX_MSG_CHARS = 100000;
const MAX_TOTAL_CHARS = 300000;
const UPSTREAM_TIMEOUT_MS = 120000;
const MAX_INFLIGHT = 8;
const MAX_INFLIGHT_PER_KEY = 4;
const DEFAULT_PORT = 8787;
const LOG_MAX = 100;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const clampInt = (v, lim) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(lim.max, Math.max(lim.min, n)) : lim.def;
};

class GwError extends Error {
    constructor(status, message, type, code, extra) {
        super(message);
        this.status = status;
        this.type = type || 'invalid_request_error';
        this.code = code || null;
        this.extra = extra || {};
    }
}

function scrub(text) {
    return String(text == null ? '' : text)
        .replace(/gsk_[A-Za-z0-9]+/g, '[key]')
        .replace(/csk_[A-Za-z0-9_-]+/g, '[key]')
        .replace(/Bearer\s+\S+/gi, 'Bearer [key]')
        .replace(/[\u0000-\u001f]/g, ' ')
        .slice(0, 300);
}

// `store` (optional) is a file store from gateway-store.js, or a function returning one (or null).
// With a store, keys live in a shared file, so the standalone gateway (gateway-server.js) can
// serve them while VS Code is closed. Without one, keys stay in VS Code storage as before.
// publicMode = this process is the hosted gateway on the internet (binds 0.0.0.0, accepts any Host,
// and takes key updates from the CodeScale panel on /admin/sync, protected by adminToken).
function create({ vscode, context, auth, getClient, MODEL, store: storeOption, scriptPath, publicMode, adminToken }) {
    const ALLOWED_MODELS = [MODEL, ...EXTRA_MODELS.filter(m => m !== MODEL)];

    // ------------------------------------------------------------------ storage
    let keys = [];                 // saved key records (with hash, never the key itself)
    let byHash = new Map();
    let pepper = null;
    let loaded = false;
    let loading = null;
    let dirty = false;
    let flushTimer = null;
    const log = [];
    const windows = new Map();     // key id -> request times in the last minute
    const inflightKey = new Map();
    const inflightAborts = new Set();
    let server = null;
    let serverInfo = { running: false, port: 0, error: '' };
    let startChain = Promise.resolve();
    let store = null;              // active file store (when sharing keys with the standalone gateway)
    let tombstones = {};           // deleted key ids -> time, so a stale writer cannot revive them
    let storeMtime = 0;
    let watchTimer = null;
    const resolveStore = () => (typeof storeOption === 'function' ? storeOption() : storeOption) || null;

    const cfg = () => ({ enabled: false, port: DEFAULT_PORT, ...(context.globalState.get(CFG_STATE, {}) || {}) });
    const saveCfg = patch => context.globalState.update(CFG_STATE, { ...cfg(), ...patch });
    const hashOf = secret => crypto.createHmac('sha256', pepper).update(secret).digest('hex');

    async function ensureLoaded() {
        if (loaded) return;
        if (!loading) {
            loading = (async () => {
                store = resolveStore();
                if (store) {
                    let disk = store.read();
                    if (!disk || !disk.pepper) {
                        // First run with a shared file: move over what this install already had, so old keys keep working.
                        let p = '';
                        try { p = (await context.secrets.get(PEPPER_SECRET)) || ''; } catch { /* none */ }
                        const saved = context.globalState.get(KEYS_STATE, []) || [];
                        disk = {
                            pepper: p || crypto.randomBytes(32).toString('hex'),
                            keys: Array.isArray(saved) ? saved.filter(k => k && typeof k.hash === 'string' && typeof k.id === 'string') : [],
                            tombstones: (disk && disk.tombstones) || {}
                        };
                        store.write(disk);
                    }
                    pepper = disk.pepper;
                    keys = disk.keys;
                    tombstones = disk.tombstones;
                    storeMtime = store.mtime();
                    reindex();
                    loaded = true;
                    startWatch();
                    return;
                }
                let p = await context.secrets.get(PEPPER_SECRET);
                if (!p) {
                    p = crypto.randomBytes(32).toString('hex');
                    await context.secrets.store(PEPPER_SECRET, p);
                }
                pepper = p;
                const saved = context.globalState.get(KEYS_STATE, []) || [];
                keys = Array.isArray(saved) ? saved.filter(k => k && typeof k.hash === 'string' && typeof k.id === 'string') : [];
                reindex();
                loaded = true;
            })().finally(() => { loading = null; });
        }
        await loading;
    }

    function reindex() {
        byHash = new Map(keys.map(k => [k.hash, k]));
    }

    function markDirty() {
        dirty = true;
        if (flushTimer) return;
        flushTimer = setTimeout(() => { flushTimer = null; flush(); }, 1500);
    }

    async function flush() {
        if (!dirty || !loaded) return;
        dirty = false;
        if (store) {
            try {
                // Merge with whatever the other process wrote meanwhile, then save.
                const disk = store.read();
                if (disk && disk.pepper === pepper) {
                    const m = mergeStore({ keys, tombstones }, disk);
                    keys = m.keys; tombstones = m.tombstones; reindex();
                }
                store.write({ pepper, keys, tombstones });
                storeMtime = store.mtime();
            } catch { dirty = true; }
            return;
        }
        try { await context.globalState.update(KEYS_STATE, JSON.parse(JSON.stringify(keys))); } catch { dirty = true; }
    }

    // Pick up changes made by the other process (new keys, revokes, deletes) without a restart.
    function reloadFromStore() {
        if (!store || !loaded) return false;
        const t = store.mtime();
        if (!t || t === storeMtime) return false;
        storeMtime = t;
        const disk = store.read();
        if (!disk || !disk.pepper) return false;
        if (disk.pepper !== pepper) { pepper = disk.pepper; }
        const m = mergeStore({ keys, tombstones }, disk);
        keys = m.keys; tombstones = m.tombstones; reindex();
        return true;
    }

    function startWatch() {
        if (watchTimer || !store) return;
        watchTimer = setInterval(() => { try { reloadFromStore(); } catch { /* retry next tick */ } }, 2000);
        if (watchTimer.unref) watchTimer.unref();
    }

    function resetUser() {
        stopServer();
        if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
        store = null;
        tombstones = {};
        storeMtime = 0;
        keys = [];
        byHash = new Map();
        pepper = null;
        loaded = false;
        dirty = false;
        windows.clear();
        inflightKey.clear();
        log.length = 0;
    }

    // ------------------------------------------------------------------ keys
    const today = () => new Date().toISOString().slice(0, 10);

    function statusOf(k) {
        if (k.revoked) return 'revoked';
        if (k.expires && k.expires <= Date.now()) return 'expired';
        return 'active';
    }

    function pub(k) {
        const day = k.dayKey === today() ? k.dayTokens || 0 : 0;
        return {
            id: k.id, name: k.name, prefix: k.prefix, last4: k.last4, created: k.created, expires: k.expires || 0,
            status: statusOf(k), scopes: k.scopes, models: k.models, rpm: k.rpm, dailyTokens: k.dailyTokens,
            maxTokens: k.maxTokens, lastUsed: k.lastUsed || 0, requests: k.requests || 0, tokens: k.tokens || 0, dayTokens: day
        };
    }

    function settingsFrom(input, base) {
        const b = base || {};
        const i = input || {};
        const name = String(i.name != null ? i.name : b.name || 'My key').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, LIMITS.nameMax);
        const scopes = Array.isArray(i.scopes) ? SCOPES.filter(s => i.scopes.includes(s)) : (b.scopes || SCOPES.slice());
        const models = Array.isArray(i.models) ? ALLOWED_MODELS.filter(m => i.models.includes(m)) : (b.models || []);
        return {
            name: name || 'My key',
            scopes: scopes.length ? scopes : SCOPES.slice(),
            models: models.length === ALLOWED_MODELS.length ? [] : models,
            rpm: i.rpm != null ? clampInt(i.rpm, LIMITS.rpm) : (b.rpm || LIMITS.rpm.def),
            dailyTokens: i.dailyTokens != null ? clampInt(i.dailyTokens, LIMITS.dailyTokens) : (b.dailyTokens != null ? b.dailyTokens : LIMITS.dailyTokens.def),
            maxTokens: i.maxTokens != null ? clampInt(i.maxTokens, LIMITS.maxTokens) : (b.maxTokens || LIMITS.maxTokens.def)
        };
    }

    function newSecret() {
        return 'csk_' + crypto.randomBytes(32).toString('base64url');
    }

    function applySecret(rec, secret) {
        rec.hash = hashOf(secret);
        rec.prefix = secret.slice(0, 8);
        rec.last4 = secret.slice(-4);
    }

    async function createKey(input) {
        await ensureLoaded();
        if (keys.length >= LIMITS.maxKeys) throw new GwError(400, 'You can have up to ' + LIMITS.maxKeys + ' keys. Delete one first.');
        const s = settingsFrom(input);
        const days = clampInt(input && input.expiresDays != null ? input.expiresDays : LIMITS.expiryDays.def, LIMITS.expiryDays);
        const secret = newSecret();
        const rec = {
            id: 'key_' + crypto.randomBytes(6).toString('hex'), ...s,
            created: Date.now(), expires: days ? Date.now() + days * 86400000 : 0, revoked: false,
            lastUsed: 0, requests: 0, tokens: 0, dayKey: today(), dayTokens: 0, upd: Date.now()
        };
        applySecret(rec, secret);
        keys.push(rec);
        reindex();
        await flushNow();
        return { secret, rec };
    }


    // ------------------------------------------------------------------ public gateway sync
    // The panel pushes the key list (hashes only, never keys) to the hosted gateway after every change,
    // and pulls usage counters back. Revoke and delete reach the host within seconds.
    let remoteInfo = { url: '', ok: false, at: 0, error: '' };
    let remoteTimer = null, remoteBusy = false, remoteAgain = false;
    const remoteCfg = () => (context.globalState.get(REMOTE_STATE, {}) || {});
    function cleanUrl(u) {
        let x; try { x = new URL(String(u || '').trim()); } catch { return ''; }
        const local = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(x.hostname);
        if (x.protocol !== 'https:' && !(x.protocol === 'http:' && local)) return '';
        return x.origin;
    }
    function remoteCall(base, token, method, body) {
        return new Promise(resolve => {
            const u = new URL(base + '/admin/sync');
            const data = body ? JSON.stringify(body) : '';
            const r = (u.protocol === 'https:' ? https : http).request({
                hostname: u.hostname, port: u.port || undefined, path: u.pathname, method, timeout: 20000,
                headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
            }, resp => {
                const c = []; resp.on('data', d => c.push(d));
                resp.on('end', () => {
                    let j = null; try { j = JSON.parse(Buffer.concat(c).toString('utf8')); } catch { /* not json */ }
                    resolve({ status: resp.statusCode, j });
                });
            });
            r.on('timeout', () => r.destroy(new Error('Timed out.')));
            r.on('error', e => resolve({ status: 0, error: scrub(e.message) }));
            r.end(data);
        });
    }
    async function syncRemote() {
        if (publicMode || !loaded) return;
        if (remoteBusy) { remoteAgain = true; return; }
        const c = remoteCfg();
        let token = ''; try { token = (await context.secrets.get(REMOTE_SECRET)) || ''; } catch { /* none */ }
        if (!c.url || !token) { remoteInfo = { url: '', ok: false, at: 0, error: '' }; return; }
        remoteBusy = true;
        try {
            const r = await remoteCall(c.url, token, 'PUT', { pepper, keys, tombstones });
            if (r.status === 200 && r.j && Array.isArray(r.j.keys)) {
                const m = mergeStore({ keys, tombstones }, { keys: r.j.keys, tombstones: r.j.tombstones || {} });
                keys = m.keys; tombstones = m.tombstones; reindex();
                remoteInfo = { url: c.url, ok: true, at: Date.now(), error: '' };
            } else {
                const why = r.status === 401 ? 'The admin token was refused.' : r.status === 0 ? (r.error || 'Cannot reach the gateway.') : (r.j && r.j.error && r.j.error.message) || ('HTTP ' + r.status);
                remoteInfo = { url: c.url, ok: false, at: remoteInfo.at, error: why };
            }
        } finally { remoteBusy = false; }
        if (remoteAgain) { remoteAgain = false; syncRemote(); }
    }
    function startRemoteTimer() {
        if (publicMode || remoteTimer) return;
        remoteTimer = setInterval(() => { syncRemote().catch(() => {}); }, 30000);
        if (remoteTimer.unref) remoteTimer.unref();
    }
    // Hosted side: take the pushed state, merge, save, answer with the merged state (usage counters).
    function adminSync(req, body) {
        if (body.pepper !== undefined) {
            const p = String(body.pepper || '');
            if (!/^[0-9a-f]{64}$/.test(p)) throw new GwError(400, 'Bad pepper.', 'invalid_request_error', 'bad_state');
            if (p !== pepper) { pepper = p; keys = []; tombstones = {}; }   // panel owns the pepper
            const ok = k => k && typeof k.id === 'string' && typeof k.hash === 'string' && /^[0-9a-f]{64}$/.test(k.hash);
            const inc = { keys: (Array.isArray(body.keys) ? body.keys : []).filter(ok).slice(0, 100), tombstones: body.tombstones && typeof body.tombstones === 'object' ? body.tombstones : {} };
            const m = mergeStore({ keys, tombstones }, inc);
            keys = m.keys; tombstones = m.tombstones; reindex();
            dirty = true; flush();
        }
        return { pepper: '', keys, tombstones };
    }

    async function flushNow() {
        dirty = true;
        if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
        await flush();
        await syncRemote().catch(() => {});   // revoke/delete reach the host before the panel says done
    }

    const findKey = id => keys.find(k => k.id === String(id || ''));

    // ------------------------------------------------------------------ server
    function errBody(e) {
        const b = { message: e.message, type: e.type, code: e.code };
        if (e.extra && e.extra.param) b.param = e.extra.param;
        return { error: b };
    }

    function send(res, status, body, headers) {
        if (res.headersSent) return;
        const text = JSON.stringify(body);
        res.writeHead(status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': Buffer.byteLength(text),
            ...headers
        });
        res.end(text);
    }

    function parseKey(req) {
        const h = String(req.headers.authorization || '');
        const m = /^Bearer\s+(\S+)$/i.exec(h);
        const candidate = m ? m[1] : String(req.headers['x-api-key'] || '');
        return KEY_RE.test(candidate) ? candidate : '';
    }

    const authFails = new Map();
    async function authenticate(req) {
        const ip = (publicMode && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '?';
        const f = authFails.get(ip) || { n: 0, t: Date.now() };
        if (Date.now() - f.t > 60000) { f.n = 0; f.t = Date.now(); }
        if (f.n > 10) await sleep(Math.min(2000, (f.n - 10) * 150));
        try { reloadFromStore(); } catch { /* use what we have */ }
        const secret = parseKey(req);
        // Lookup by HMAC: the pepper is secret, so timing here reveals nothing about a real key.
        const rec = secret && pepper ? byHash.get(hashOf(secret)) : null;
        if (!rec) {
            f.n += 1; authFails.set(ip, f);
            throw new GwError(401, 'Invalid API key. Send it as "Authorization: Bearer csk_...".', 'authentication_error', 'invalid_api_key');
        }
        if (rec.revoked) throw new GwError(401, 'This API key was revoked.', 'authentication_error', 'revoked_api_key');
        if (rec.expires && rec.expires <= Date.now()) throw new GwError(401, 'This API key has expired.', 'authentication_error', 'expired_api_key');
        return rec;
    }

    function rateCheck(rec, headers) {
        const now = Date.now();
        const w = (windows.get(rec.id) || []).filter(t => now - t < 60000);
        headers['x-ratelimit-limit-requests'] = String(rec.rpm);
        if (w.length >= rec.rpm) {
            const wait = Math.max(1, Math.ceil((60000 - (now - w[0])) / 1000));
            headers['retry-after'] = String(wait);
            headers['x-ratelimit-remaining-requests'] = '0';
            windows.set(rec.id, w);
            throw new GwError(429, 'Rate limit reached: ' + rec.rpm + ' requests per minute. Retry in ' + wait + 's.', 'rate_limit_error', 'rate_limit_exceeded');
        }
        w.push(now);
        windows.set(rec.id, w);
        headers['x-ratelimit-remaining-requests'] = String(rec.rpm - w.length);
        headers['x-ratelimit-reset-requests'] = '60s';
    }

    function budgetCheck(rec) {
        if (rec.dayKey !== today()) { rec.dayKey = today(); rec.dayTokens = 0; }
        if (rec.dailyTokens > 0 && rec.dayTokens >= rec.dailyTokens) {
            throw new GwError(429, 'Daily token budget used up. It resets at 00:00 UTC.', 'rate_limit_error', 'daily_budget_exceeded');
        }
    }

    function account(rec, tokens) {
        const n = Math.max(0, Math.round(tokens) || 0);
        if (rec.dayKey !== today()) { rec.dayKey = today(); rec.dayTokens = 0; }
        rec.tokens = (rec.tokens || 0) + n;
        rec.dayTokens = (rec.dayTokens || 0) + n;
        rec.lastUsed = Date.now();
        markDirty();
    }

    function readBody(req) {
        return new Promise((resolve, reject) => {
            const chunks = [];
            let n = 0, over = false;
            req.on('data', c => {
                if (over) return;
                n += c.length;
                if (n > BODY_LIMIT) { over = true; chunks.length = 0; reject(new GwError(413, 'Request is larger than 1 MB.', 'invalid_request_error', 'request_too_large')); return; }
                chunks.push(c);
            });
            req.on('end', () => { if (!over) resolve(Buffer.concat(chunks).toString('utf8')); });
            req.on('error', e => reject(e));
        });
    }

    function textOf(content, i) {
        if (typeof content === 'string') return content;
        if (Array.isArray(content)) {
            const parts = [];
            for (const p of content) {
                if (p && p.type === 'text' && typeof p.text === 'string') parts.push(p.text);
                else throw new GwError(400, 'Only text input is supported (messages[' + i + '].content).', 'invalid_request_error', 'unsupported_content', { param: 'messages' });
            }
            return parts.join('\n');
        }
        throw new GwError(400, 'messages[' + i + '].content must be a string.', 'invalid_request_error', 'invalid_messages', { param: 'messages' });
    }

    function buildParams(body, rec) {
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new GwError(400, 'Body must be a JSON object.');
        for (const bad of ['tools', 'tool_choice', 'functions', 'function_call']) {
            if (body[bad] !== undefined) throw new GwError(400, 'Tool calling is not supported by this gateway.', 'invalid_request_error', 'unsupported_parameter', { param: bad });
        }
        if (body.n !== undefined && Number(body.n) !== 1) throw new GwError(400, 'Only n=1 is supported.', 'invalid_request_error', 'unsupported_parameter', { param: 'n' });
        if (!Array.isArray(body.messages) || !body.messages.length) throw new GwError(400, '"messages" must be a non-empty array.', 'invalid_request_error', 'invalid_messages', { param: 'messages' });
        if (body.messages.length > MAX_MESSAGES) throw new GwError(400, 'At most ' + MAX_MESSAGES + ' messages are allowed.', 'invalid_request_error', 'too_many_messages', { param: 'messages' });

        let total = 0;
        const messages = body.messages.map((m, i) => {
            if (!m || typeof m !== 'object') throw new GwError(400, 'messages[' + i + '] must be an object.', 'invalid_request_error', 'invalid_messages', { param: 'messages' });
            const role = m.role === 'developer' ? 'system' : m.role;
            if (!['system', 'user', 'assistant'].includes(role)) throw new GwError(400, 'messages[' + i + '].role must be system, user or assistant.', 'invalid_request_error', 'invalid_messages', { param: 'messages' });
            const content = textOf(m.content, i);
            if (content.length > MAX_MSG_CHARS) throw new GwError(400, 'messages[' + i + '] is longer than ' + MAX_MSG_CHARS + ' characters.', 'invalid_request_error', 'message_too_long', { param: 'messages' });
            total += content.length;
            return { role, content };
        });
        if (total > MAX_TOTAL_CHARS) throw new GwError(400, 'The conversation is longer than ' + MAX_TOTAL_CHARS + ' characters.', 'invalid_request_error', 'context_too_long', { param: 'messages' });

        const allowedForKey = rec.models && rec.models.length ? rec.models : ALLOWED_MODELS;
        let model = body.model;
        if (model === undefined || model === null || model === '') {
            model = allowedForKey.includes(MODEL) ? MODEL : allowedForKey[0];
        }
        if (typeof model !== 'string' || !/^[A-Za-z0-9._\/-]{1,80}$/.test(model) || !ALLOWED_MODELS.includes(model)) {
            throw new GwError(400, 'Unknown model. Use one of: ' + ALLOWED_MODELS.join(', ') + '.', 'invalid_request_error', 'model_not_found', { param: 'model' });
        }
        if (!allowedForKey.includes(model)) throw new GwError(403, 'This key is not allowed to use "' + model + '".', 'permission_error', 'model_not_allowed', { param: 'model' });

        const params = { model, messages };
        const num = (name, lo, hi) => {
            if (body[name] === undefined || body[name] === null) return undefined;
            const v = Number(body[name]);
            if (!Number.isFinite(v) || v < lo || v > hi) throw new GwError(400, '"' + name + '" must be a number from ' + lo + ' to ' + hi + '.', 'invalid_request_error', 'invalid_parameter', { param: name });
            return v;
        };
        const t = num('temperature', 0, 2); if (t !== undefined) params.temperature = t;
        const tp = num('top_p', 0, 1); if (tp !== undefined) params.top_p = tp;
        const pp = num('presence_penalty', -2, 2); if (pp !== undefined) params.presence_penalty = pp;
        const fp = num('frequency_penalty', -2, 2); if (fp !== undefined) params.frequency_penalty = fp;
        const seed = num('seed', 0, 2147483647); if (seed !== undefined) params.seed = Math.floor(seed);

        const asked = body.max_completion_tokens != null ? body.max_completion_tokens : body.max_tokens;
        let max = asked == null ? Math.min(1024, rec.maxTokens) : Math.floor(Number(asked));
        if (!Number.isFinite(max) || max < 1) throw new GwError(400, '"max_tokens" must be a positive number.', 'invalid_request_error', 'invalid_parameter', { param: 'max_tokens' });
        params.max_completion_tokens = Math.min(max, rec.maxTokens);

        if (body.stop !== undefined && body.stop !== null) {
            const stops = Array.isArray(body.stop) ? body.stop : [body.stop];
            if (stops.length > 4 || stops.some(s => typeof s !== 'string' || !s || s.length > 64)) throw new GwError(400, '"stop" must be up to 4 non-empty strings of at most 64 characters.', 'invalid_request_error', 'invalid_parameter', { param: 'stop' });
            params.stop = stops;
        }
        if (body.response_format !== undefined && body.response_format !== null) {
            const type = body.response_format && body.response_format.type;
            if (type !== 'text' && type !== 'json_object') throw new GwError(400, '"response_format.type" must be text or json_object.', 'invalid_request_error', 'invalid_parameter', { param: 'response_format' });
            params.response_format = { type };
        }
        const stream = body.stream === true;
        if (body.stream !== undefined && typeof body.stream !== 'boolean') throw new GwError(400, '"stream" must be true or false.', 'invalid_request_error', 'invalid_parameter', { param: 'stream' });
        if (stream) params.stream = true;
        return { params, stream, promptChars: total };
    }

    function mapUpstream(e) {
        if (e instanceof GwError) return e;
        const name = String((e && e.name) || '');
        if (/abort/i.test(name) || (e && e.code === 'ABORT_ERR')) return new GwError(504, 'The AI provider took too long to answer.', 'api_error', 'upstream_timeout');
        const s = Number(e && (e.status || e.statusCode));
        if (s === 400 || s === 404 || s === 422) return new GwError(400, scrub(e.message) || 'The AI provider rejected the request.', 'invalid_request_error', 'upstream_rejected');
        if (s === 429) return new GwError(429, 'The AI provider is busy. Try again shortly.', 'rate_limit_error', 'upstream_rate_limited');
        if (s === 401 || s === 403) return new GwError(502, 'The gateway could not sign in to the AI provider. Check the Groq key in CodeScale AI.', 'api_error', 'upstream_auth');
        if (s >= 500) return new GwError(502, 'The AI provider had a problem. Try again.', 'api_error', 'upstream_error');
        return new GwError(500, 'Unexpected gateway error.', 'api_error', 'internal_error');
    }

    async function chatCompletions(req, res, rec, baseHeaders, entry) {
        const ctype = String(req.headers['content-type'] || '').toLowerCase();
        if (!ctype.includes('application/json')) throw new GwError(415, 'Send "Content-Type: application/json".', 'invalid_request_error', 'unsupported_media_type');
        const raw = await readBody(req);
        let body;
        try { body = JSON.parse(raw); } catch { throw new GwError(400, 'Body is not valid JSON.', 'invalid_request_error', 'invalid_json'); }
        const { params, stream, promptChars } = buildParams(body, rec);

        const client = (() => { try { return getClient(); } catch { return null; } })();
        if (!client) throw new GwError(503, 'No Groq key is set up in CodeScale AI yet.', 'api_error', 'no_upstream_key');

        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), UPSTREAM_TIMEOUT_MS);
        inflightAborts.add(ac);
        res.on('close', () => { if (!res.writableEnded) ac.abort(); });
        entry.model = params.model;
        const completionId = 'chatcmpl-' + crypto.randomBytes(12).toString('hex');
        try {
            if (!stream) {
                const out = await client.chat.completions.create(params, { signal: ac.signal });
                const used = out && out.usage && out.usage.total_tokens;
                const text = out && out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content;
                entry.tokens = used || Math.ceil((promptChars + String(text || '').length) / 4);
                if (out && typeof out === 'object') delete out.x_groq;
                send(res, 200, out, baseHeaders);
                return;
            }
            const upstream = await client.chat.completions.create(params, { signal: ac.signal });
            res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', ...baseHeaders
            });
            if (res.flushHeaders) res.flushHeaders();
            let used = 0, chars = 0;
            try {
                for await (const chunk of upstream) {
                    const u = (chunk && (chunk.x_groq && chunk.x_groq.usage)) || (chunk && chunk.usage);
                    if (u && u.total_tokens) used = u.total_tokens;
                    const d = chunk && chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
                    if (d && typeof d.content === 'string') chars += d.content.length;
                    if (chunk && typeof chunk === 'object') delete chunk.x_groq;
                    if (!res.write('data: ' + JSON.stringify(chunk) + '\n\n')) await new Promise(r => res.once('drain', r));
                }
                res.write('data: [DONE]\n\n');
            } catch (e) {
                if (!res.writableEnded && !ac.signal.aborted) {
                    const m = mapUpstream(e);
                    entry.status = m.status;
                    res.write('data: ' + JSON.stringify(errBody(m)) + '\n\n');
                }
            } finally {
                entry.tokens = used || Math.ceil((promptChars + chars) / 4);
                res.end();
            }
        } finally {
            clearTimeout(timer);
            inflightAborts.delete(ac);
            void completionId;
        }
    }

    async function onRequest(req, res) {
        const t0 = Date.now();
        const rid = 'req_' + crypto.randomBytes(8).toString('hex');
        const baseHeaders = { 'x-request-id': rid, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
        const entry = { t: t0, key: '', route: '', status: 500, ms: 0, tokens: 0, model: '' };
        let rec = null, counted = false;
        res.on('close', () => {
            entry.ms = Date.now() - t0;
            if (res.statusCode && !entry.status) entry.status = res.statusCode;
            if (entry.route) { log.unshift(entry); if (log.length > LOG_MAX) log.length = LOG_MAX; }
            if (rec && entry.tokens) account(rec, entry.tokens);
            if (counted && rec) inflightKey.set(rec.id, Math.max(0, (inflightKey.get(rec.id) || 1) - 1));
            if (counted) inflightNow = Math.max(0, inflightNow - 1);
        });
        try {
            const host = String(req.headers.host || '').toLowerCase();
            if (!publicMode && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) throw new GwError(421, 'Use http://127.0.0.1 to reach the gateway.', 'invalid_request_error', 'bad_host');
            const url = new URL(req.url, 'http://127.0.0.1');
            const path = url.pathname.replace(/\/+$/, '') || '/';
            entry.route = req.method + ' ' + path.slice(0, 60);
            entry.status = 0;

            if (req.method === 'OPTIONS') { res.writeHead(204, { Allow: 'GET, POST', ...baseHeaders }); res.end(); entry.route = ''; return; }
            if (publicMode && path === '/admin/sync') {
                entry.route = '';
                await ensureLoaded();
                const got = (String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i) || [])[1] || '';
                const a = crypto.createHash('sha256').update(got).digest(), b = crypto.createHash('sha256').update(String(adminToken || '\0')).digest();
                if (!adminToken || !crypto.timingSafeEqual(a, b)) { await sleep(400); throw new GwError(401, 'Bad admin token.', 'authentication_error', 'invalid_admin_token'); }
                if (req.method === 'GET') { send(res, 200, adminSync(req, {}), baseHeaders); return; }
                if (req.method === 'PUT') { send(res, 200, adminSync(req, JSON.parse((await readBody(req)) || '{}')), baseHeaders); return; }
                throw new GwError(405, 'Use GET or PUT.', 'invalid_request_error', 'method_not_allowed');
            }
            if (req.method === 'GET' && path === '/health') { entry.route = ''; send(res, 200, { ok: true, service: 'codescale-api-gateway' }, baseHeaders); return; }

            const known = {
                'POST /v1/chat/completions': 'chat',
                'GET /v1/models': 'models',
                'GET /v1/usage': 'usage'
            };
            const scope = known[req.method + ' ' + path];
            if (!scope) throw new GwError(404, 'Unknown route. Try POST /v1/chat/completions or GET /v1/models.', 'invalid_request_error', 'not_found');

            rec = await authenticate(req);
            entry.key = rec.name;
            if (scope !== 'usage' && !rec.scopes.includes(scope)) throw new GwError(403, 'This key does not have the "' + scope + '" permission.', 'permission_error', 'scope_missing');
            rateCheck(rec, baseHeaders);

            if (scope === 'models') {
                const list = rec.models && rec.models.length ? rec.models : ALLOWED_MODELS;
                send(res, 200, { object: 'list', data: list.map(id => ({ id, object: 'model', created: 0, owned_by: 'codescale' })) }, baseHeaders);
                return;
            }
            if (scope === 'usage') {
                const p = pub(rec);
                send(res, 200, {
                    object: 'usage', key: { name: p.name, prefix: p.prefix, status: p.status, expires: p.expires || null },
                    requests: p.requests, tokens: p.tokens, today: { tokens: p.dayTokens, limit: p.dailyTokens || null },
                    rate_limit: { requests_per_minute: p.rpm }, max_tokens_per_request: p.maxTokens
                }, baseHeaders);
                return;
            }

            budgetCheck(rec);
            if (inflightNow >= MAX_INFLIGHT || (inflightKey.get(rec.id) || 0) >= MAX_INFLIGHT_PER_KEY) {
                baseHeaders['retry-after'] = '2';
                throw new GwError(429, 'Too many requests running at once. Retry shortly.', 'rate_limit_error', 'too_many_concurrent');
            }
            inflightNow += 1; counted = true;
            inflightKey.set(rec.id, (inflightKey.get(rec.id) || 0) + 1);
            rec.requests = (rec.requests || 0) + 1;
            markDirty();
            await chatCompletions(req, res, rec, baseHeaders, entry);
            if (!entry.status) entry.status = 200;
        } catch (e) {
            const m = mapUpstream(e);
            entry.status = m.status;
            if (!(e instanceof GwError) && m.status === 500) { try { console.error('CodeScale gateway:', scrub(e && e.message)); } catch { /* ignore */ } }
            if (m.status === 413) res.once('finish', () => { try { req.socket.destroy(); } catch { /* closed */ } });
            const hdr = { ...baseHeaders };
            if (m.status === 413) hdr.Connection = 'close';
            send(res, m.status, errBody(m), hdr);
        }
    }
    let inflightNow = 0;

    function listen(port) {
        return new Promise((resolve, reject) => {
            const s = http.createServer((req, res) => { onRequest(req, res).catch(() => { try { res.destroy(); } catch { /* closed */ } }); });
            s.requestTimeout = 130000;
            s.headersTimeout = 15000;
            s.keepAliveTimeout = 5000;
            s.maxHeadersCount = 50;
            s.once('error', reject);
            s.listen(port, publicMode ? '0.0.0.0' : '127.0.0.1', () => { s.removeListener('error', reject); resolve(s); });
        });
    }

    function startServer(preferred) {
        startChain = startChain.then(async () => {
            if (server) return;
            await ensureLoaded();
            const first = Math.min(65000, Math.max(1024, parseInt(preferred || cfg().port, 10) || DEFAULT_PORT));
            let lastError = null;
            for (let i = 0; i < (publicMode ? 1 : 20); i += 1) {
                try {
                    server = await listen(first + i);
                    serverInfo = { running: true, port: first + i, error: '' };
                    server.on('error', () => { /* a later socket error must not crash the extension */ });
                    return;
                } catch (e) {
                    lastError = e;
                    if (e && e.code !== 'EADDRINUSE') break;
                }
            }
            serverInfo = { running: false, port: 0, error: 'Could not start the server: ' + scrub(lastError && lastError.message) };
        }).catch(e => { serverInfo = { running: false, port: 0, error: 'Could not start the server: ' + scrub(e && e.message) }; });
        return startChain;
    }

    function stopServer() {
        for (const ac of inflightAborts) { try { ac.abort(); } catch { /* done */ } }
        inflightAborts.clear();
        if (server) {
            try { server.close(); if (server.closeAllConnections) server.closeAllConnections(); } catch { /* closed */ }
            server = null;
        }
        inflightNow = 0;
        serverInfo = { running: false, port: 0, error: '' };
    }

    // ------------------------------------------------------------------ panel messages
    function snapshot() {
        return {
            command: 'apkState',
            server: { ...serverInfo, url: serverInfo.running ? 'http://127.0.0.1:' + serverInfo.port + '/v1' : '', enabled: !!cfg().enabled },
            keys: keys.map(pub).sort((a, b) => b.created - a.created),
            models: ALLOWED_MODELS,
            defaultModel: MODEL,
            limits: LIMITS,
            remote: { ...remoteInfo, url: remoteInfo.url || remoteCfg().url || '' },
            shared: store ? { dir: store.dir, script: scriptPath || '' } : null,
            log: log.slice(0, 30)
        };
    }

    function selfTest(secret) {
        return new Promise(resolve => {
            if (!serverInfo.running) return resolve({ ok: false, error: 'The server is off. Turn it on first.' });
            const payload = JSON.stringify({ messages: [{ role: 'user', content: 'Reply with the single word: Connected' }], max_tokens: 400 });
            const t0 = Date.now();
            const r = http.request({
                host: '127.0.0.1', port: serverInfo.port, path: '/v1/chat/completions', method: 'POST', timeout: 90000,
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), Authorization: 'Bearer ' + secret }
            }, resp => {
                const chunks = [];
                resp.on('data', c => chunks.push(c));
                resp.on('end', () => {
                    let j = null;
                    try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not json */ }
                    if (resp.statusCode === 200 && j && j.choices) {
                        const reply = String((j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').trim().slice(0, 200);
                        resolve({ ok: true, status: 200, ms: Date.now() - t0, reply: reply || '(empty answer)', model: j.model || '' });
                    } else {
                        resolve({ ok: false, status: resp.statusCode, ms: Date.now() - t0, error: scrub((j && j.error && j.error.message) || 'Unexpected answer.') });
                    }
                });
            });
            r.on('timeout', () => r.destroy(new Error('Timed out.')));
            r.on('error', e => resolve({ ok: false, error: scrub(e.message) }));
            r.end(payload);
        });
    }

    async function handle(message, { post }) {
        const toast = note => post({ command: 'apkToast', note });
        try {
            await auth.ready;
            if (!auth.isSignedIn()) { toast('Sign in to CodeScale AI first.'); return; }
            await ensureLoaded();
            reloadFromStore();
            const id = message.id;
            switch (message.command) {
                case 'apkInit':
                    startRemoteTimer(); if (remoteCfg().url && !remoteInfo.at && !remoteBusy) syncRemote().catch(() => {});
                    if (cfg().enabled && !serverInfo.running) await startServer();
                    break;
                case 'apkServer': {
                    const on = message.on === true;
                    await saveCfg({ enabled: on, ...(message.port ? { port: Math.min(65000, Math.max(1024, parseInt(message.port, 10) || DEFAULT_PORT)) } : {}) });
                    if (on) { if (serverInfo.running && message.port) stopServer(); await startServer(); } else stopServer();
                    break;
                }
                case 'apkCreate': {
                    const { secret, rec } = await createKey(message.settings || {});
                    if (!serverInfo.running) { await saveCfg({ enabled: true }); await startServer(); }
                    post({ command: 'apkCreated', key: secret, record: pub(rec) });
                    break;
                }
                case 'apkUpdate': {
                    const k = findKey(id);
                    if (!k) return toast('That key no longer exists.');
                    Object.assign(k, settingsFrom(message.settings || {}, k));
                    k.upd = Date.now();
                    if (message.settings && message.settings.expiresDays != null) {
                        const d = clampInt(message.settings.expiresDays, LIMITS.expiryDays);
                        k.expires = d ? Date.now() + d * 86400000 : 0;
                    }
                    await flushNow();
                    toast('Key updated.');
                    break;
                }
                case 'apkRevoke': {
                    const k = findKey(id);
                    if (!k) return toast('That key no longer exists.');
                    k.revoked = true;
                    k.upd = Date.now();
                    await flushNow();
                    toast('Key revoked. It stops working right now.');
                    break;
                }
                case 'apkDelete': {
                    const k = findKey(id);
                    if (!k) return toast('That key no longer exists.');
                    keys = keys.filter(x => x !== k);
                    tombstones[k.id] = Date.now();
                    windows.delete(k.id);
                    reindex();
                    await flushNow();
                    toast('Key deleted.');
                    break;
                }
                case 'apkRotate': {
                    const k = findKey(id);
                    if (!k) return toast('That key no longer exists.');
                    const secret = newSecret();
                    applySecret(k, secret);
                    k.revoked = false;
                    k.upd = Date.now();
                    k.created = Date.now();
                    reindex();
                    await flushNow();
                    post({ command: 'apkCreated', key: secret, record: pub(k), rotated: true });
                    break;
                }
                case 'apkTest': {
                    const secret = String(message.key || '');
                    if (!KEY_RE.test(secret)) { post({ command: 'apkTested', ok: false, error: 'Paste a full key that starts with csk_.' }); return; }
                    const r = await selfTest(secret);
                    post({ command: 'apkTested', ...r });
                    return;
                }
                case 'apkRemoteSet': {
                    const url = cleanUrl(message.url), token = String(message.token || '').trim();
                    if (!url) return toast('Enter the https:// address of your hosted gateway.');
                    if (token.length < 24) return toast('The admin token must be at least 24 characters.');
                    await context.secrets.store(REMOTE_SECRET, token);
                    await context.globalState.update(REMOTE_STATE, { url });
                    remoteInfo = { url, ok: false, at: 0, error: '' };
                    startRemoteTimer();
                    await syncRemote();
                    toast(remoteInfo.ok ? 'Connected. Your keys now work from anywhere.' : 'Saved, but not connected: ' + (remoteInfo.error || 'unknown problem'));
                    break;
                }
                case 'apkRemoteClear':
                    await context.globalState.update(REMOTE_STATE, {});
                    try { await context.secrets.store(REMOTE_SECRET, ''); } catch { /* none */ }
                    remoteInfo = { url: '', ok: false, at: 0, error: '' };
                    toast('Disconnected. Keys on the host keep working until you stop it or revoke them.');
                    break;
                case 'apkRemoteSync':
                    await syncRemote();
                    break;
                case 'apkCopy':
                    await vscode.env.clipboard.writeText(String(message.text || '').slice(0, 4000));
                    toast('Copied.');
                    return;
                default:
                    return;
            }
            post(snapshot());
        } catch (e) {
            toast(e instanceof GwError ? e.message : 'Something went wrong. Please try again.');
        }
    }

    // keep the server in step with sign in / sign out
    const sub = auth.onChange(() => {
        resetUser();
        Promise.resolve(auth.ready).then(async () => {
            if (auth.isSignedIn() && cfg().enabled) await startServer();
        }).catch(() => { /* stays off */ });
    });
    Promise.resolve(auth.ready).then(async () => {
        if (auth.isSignedIn() && cfg().enabled) await startServer();
    }).catch(() => { /* stays off */ });

    return {
        handle,
        dispose() { flush(); stopServer(); if (watchTimer) clearInterval(watchTimer); if (remoteTimer) clearInterval(remoteTimer); if (sub && sub.dispose) sub.dispose(); if (flushTimer) clearTimeout(flushTimer); },
        _test: { reloadFromStore, flush, createKey, startServer, stopServer, snapshot, adminSync, syncRemote, buildParams, settingsFrom, get keys() { return keys; }, get info() { return serverInfo; } }
    };
}

module.exports = { create, KEY_RE, LIMITS };