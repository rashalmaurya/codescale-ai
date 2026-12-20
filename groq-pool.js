// groq-pool.js — loads several Groq API keys and rotates between them.
// If one key fails (rate limit, invalid, server error) the next one is tried automatically.
'use strict';
const fs = require('fs');
const path = require('path');
const Groq = require('groq-sdk').default;

// Public URL of YOUR key-holding proxy (see worker.js). Real keys never ship inside the extension.
// Can also be overridden with GROQ_PROXY_URL in the environment / .env while developing.
const DEFAULT_PROXY_URL = '';           // e.g. 'https://codescale-proxy.yourname.workers.dev'
const PROXY_APP_TOKEN = 'codescale-v1'; // not a secret; just filters random traffic (must match worker.js)

// Reads a text file as UTF-8, UTF-8 with BOM, or UTF-16 (PowerShell's `echo > .env`).
function readTextFile(file) {
    const buf = fs.readFileSync(file);
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.slice(2).toString('utf16le');
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
        const sw = Buffer.from(buf.slice(2));
        sw.swap16();
        return sw.toString('utf16le');
    }
    let text = buf.toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
}

// Reads KEY=VALUE lines from a .env file without needing the dotenv package.
function parseEnvFile(file) {
    const out = {};
    try {
        for (const rawLine of readTextFile(file).split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;
            const m = line.replace(/^export\s+/, '').match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
            if (!m) continue;
            let value = m[2].trim();
            const quoted = value.match(/^(['"])(.*)\1/);
            value = quoted ? quoted[2] : value.replace(/\s+#.*$/, ''); // drop trailing comment
            out[m[1]] = value.trim();
        }
    } catch { /* unreadable: handled by the caller */ }
    return out;
}

// Every place a .env might reasonably live.
function candidateEnvFiles(context) {
    const dirs = [context.extensionPath, path.dirname(context.extensionPath)];
    try {
        const vscode = require('vscode');
        for (const f of (vscode.workspace.workspaceFolders || [])) dirs.push(f.uri.fsPath);
    } catch { /* not running inside VS Code */ }
    return [...new Set(dirs.filter(Boolean).map(d => path.join(d, '.env')))];
}

// Accepts GROQ_API_KEYS=a,b,c  and/or  GROQ_API_KEY_1=a GROQ_API_KEY_2=b ...  and/or GROQ_API_KEY=a
// (also tolerates GROQ_KEY, GROQ_KEYS, GROQ_API_KEY1, GROQ_TOKEN, ...)
function collectKeys(env) {
    const list = [];
    for (const k of Object.keys(env).sort()) {
        if (/^GROQ_(API_)?KEYS$/i.test(k)) list.push(...String(env[k] || '').split(/[,\s;]+/));
        else if (/^GROQ_(API_)?(KEY|TOKEN)_?\d*$/i.test(k)) list.push(env[k]);
    }
    // Real Groq keys start with "gsk_"; drop obvious placeholders.
    return [...new Set(list.map(s => (s || '').trim()).filter(s => s && !/^(your|xxx|changeme|<)/i.test(s)))];
}

function createGroqPool(context, { userKeyReader, log = () => {} } = {}) {
    let state = [];
    let proxyUrl = '';
    let next = 0; // round-robin start so load is spread over all keys

    function loadBundled() {
        const files = candidateEnvFiles(context);
        let fileEnv = {};
        const report = [];
        for (const f of files) {
            const exists = fs.existsSync(f);
            const parsed = exists ? parseEnvFile(f) : {};
            const n = collectKeys(parsed).length;
            report.push(`${f} (${exists ? 'found, ' + n + ' key(s)' : 'not found'})`);
            fileEnv = { ...parsed, ...fileEnv }; // earlier locations win
        }
        proxyUrl = String(({ ...fileEnv, ...process.env }).GROQ_PROXY_URL || DEFAULT_PROXY_URL || '').trim().replace(/\/+$/, '');
        const bundled = collectKeys({ ...fileEnv, ...process.env });
        log(`Groq pool: checked ${report.join('; ')} -> ${bundled.length} key(s) total; proxy: ${proxyUrl || 'none'}`);
        const old = new Map(state.map(s => [s.key, s]));
        state = bundled.map(key => old.get(key) || { key, until: 0, client: null });
    }
    loadBundled();

    const mask = k => k.slice(0, 6) + '…' + k.slice(-4);
    const clientFor = s => (s.client ||= new Groq({ apiKey: s.key, maxRetries: 0 }));

    async function activeSlots() {
        if (!state.length) loadBundled(); // maybe .env was fixed after startup
        const slots = [];
        const userKey = userKeyReader ? await userKeyReader() : undefined;
        if (userKey) {
            let u = state.find(s => s.key === userKey);
            if (!u) { u = { key: userKey, until: 0, client: null }; state.unshift(u); }
            slots.push(u);
        }
        const n = state.length;
        for (let i = 0; i < n; i++) {
            const s = state[(next + i) % n];
            if (!slots.includes(s)) slots.push(s);
        }
        return slots;
    }

    async function hasKeys() {
        if (!state.length && !proxyUrl) loadBundled();
        return state.length > 0 || !!proxyUrl || !!(userKeyReader && await userKeyReader());
    }

    // Sends the request to the shared proxy, which holds the real keys and rotates them.
    async function viaProxy(params, options) {
        const res = await fetch(proxyUrl + '/chat', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-codescale-app': PROXY_APP_TOKEN },
            body: JSON.stringify(params),
            signal: options && options.signal
        });
        const text = await res.text();
        let data; try { data = JSON.parse(text); } catch { data = { error: { message: text.slice(0, 300) } }; }
        if (!res.ok) {
            const e = new Error((data && data.error && data.error.message) || ('Proxy error ' + res.status));
            e.status = res.status;
            e.headers = { 'retry-after': res.headers.get('retry-after') };
            throw e;
        }
        return data;
    }

    async function create(params, options) {
        const slots = await activeSlots();
        if (!slots.length) {
            if (proxyUrl) return viaProxy(params, options);
            throw new Error('No Groq API key is configured.');
        }
        const now = Date.now();
        // keys that are not cooling down go first; cooling keys are still tried last
        slots.sort((a, b) => (a.until > now) - (b.until > now));
        let lastError;
        for (const s of slots) {
            try {
                const res = await clientFor(s).chat.completions.create(params, options);
                next = (state.indexOf(s) + 1) % Math.max(state.length, 1);
                return res;
            } catch (error) {
                lastError = error;
                if (options && options.signal && options.signal.aborted) throw error; // user cancelled
                const status = error && (error.status || error.statusCode);
                if (status === 400 || status === 404 || status === 413 || status === 422) throw error; // request itself is bad: another key will not help
                if (status === 401 || status === 403) s.until = Date.now() + 60 * 60 * 1000; // bad key: skip for an hour
                else if (status === 429) {
                    const ra = Number(error.headers && (error.headers['retry-after'] || (error.headers.get && error.headers.get('retry-after'))));
                    s.until = Date.now() + (ra > 0 ? ra * 1000 : 60000);
                } else s.until = Date.now() + 10000; // 5xx / network
                log(`Groq key ${mask(s.key)} failed (${status || 'network'}), trying the next key`);
            }
        }
        if (proxyUrl && !(lastError && [400, 404, 413, 422].includes(lastError.status))) {
            try { return await viaProxy(params, options); } catch (pe) { lastError = pe; }
        }
        const e = new Error('All Groq API keys failed or are rate limited. Please try again in a minute. (' + (lastError && lastError.message) + ')');
        e.status = lastError && lastError.status;
        throw e;
    }

    // Looks like the Groq SDK client, so existing code `client.chat.completions.create(...)` keeps working.
    const client = { chat: { completions: { create } } };
    return { create, client, hasKeys, count: () => state.length };
}

module.exports = { createGroqPool };