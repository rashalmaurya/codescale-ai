#!/usr/bin/env node
'use strict';

// CodeScale API Gateway, standalone.
//
// Serves the API keys you made in the CodeScale "API Keys" panel WITHOUT VS Code running.
// It reads the same key file as the extension (default: ~/.codescale/gateway/keys.json),
// so new, revoked and deleted keys apply within a couple of seconds.
//
//   GROQ_API_KEY=gsk_... node gateway-server.js [--port 8787] [--dir <folder>] [--groq-key-file <file>]
//
// PUBLIC MODE (host it on the internet, like a Groq key):
//   PUBLIC=1 ADMIN_TOKEN=<24+ random chars> GROQ_API_KEY=gsk_... node gateway-server.js
//   Binds 0.0.0.0 on $PORT. Use it behind HTTPS (Render, Fly, Railway and Cloud Run all give you that).
//   Keep CODESCALE_GATEWAY_DIR on a persistent disk. In CodeScale > API Keys > Public gateway, paste the
//   https address and the same ADMIN_TOKEN: keys you make are pushed to the host and work from anywhere.
//
// Otherwise it binds to 127.0.0.1 only. Your Groq key is read from the environment (or a key file you choose)
// and is never written to the key store.

const fs = require('fs');
const path = require('path');
const { create, KEY_RE } = require('./api-gateway');
const { createStore, defaultDir } = require('./gateway-store');

const MODEL = 'openai/gpt-oss-120b';

function arg(name, def) {
    const i = process.argv.indexOf('--' + name);
    return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

function groqKey() {
    const f = arg('groq-key-file', process.env.GROQ_API_KEY_FILE || '');
    if (f) { try { return fs.readFileSync(f, 'utf8').trim(); } catch (e) { console.error('Cannot read Groq key file: ' + e.message); process.exit(1); } }
    return String(process.env.GROQ_API_KEY || '').trim();
}

function main() {
    const key = groqKey();
    if (!key) {
        console.error('Set GROQ_API_KEY (or use --groq-key-file <file>) so the gateway can reach Groq.');
        process.exit(1);
    }
    const Groq = require('groq-sdk');
    const client = new (Groq.default || Groq)({ apiKey: key });

    const dir = path.resolve(arg('dir', defaultDir()));
    const port = parseInt(arg('port', process.env.PORT || '8787'), 10) || 8787;
    const store = createStore(dir);

    // Minimal stand-ins for the VS Code pieces the gateway expects.
    const mem = new Map([['codescale-gw.config', { enabled: true, port }]]);
    const context = {
        globalState: { get: (k, d) => (mem.has(k) ? mem.get(k) : d), update: async (k, v) => { mem.set(k, v); } },
        secrets: { get: async () => '', store: async () => {} }
    };
    const auth = { ready: Promise.resolve(), isSignedIn: () => true, onChange: () => ({ dispose() {} }), status: () => ({}) };
    const vscode = { env: { clipboard: { writeText: async () => {} } } };

    const pub = process.env.PUBLIC === '1' || process.argv.includes('--public');
    const adminToken = String(process.env.ADMIN_TOKEN || '').trim();
    if (pub && adminToken.length < 24) { console.error('Public mode needs ADMIN_TOKEN with at least 24 characters.'); process.exit(1); }
    const gw = create({ vscode, context, auth, getClient: () => client, MODEL, store, publicMode: pub, adminToken });
    gw._test.startServer(port).then(() => {
        const info = gw._test.info;
        if (!info.running) { console.error(info.error || 'Could not start.'); process.exit(1); }
        console.log('CodeScale gateway running ' + (pub ? 'PUBLIC on port ' + info.port + ' (use your https host address + /v1)' : 'at http://127.0.0.1:' + info.port + '/v1'));
        console.log('Key file: ' + store.file);
        if (info.port !== port) console.log('(port ' + port + ' was busy; if VS Code is also running its gateway, stop one of them)');
        const n = gw._test.keys.length;
        console.log(n ? n + ' key(s) loaded.' : (pub ? 'No keys yet. Connect CodeScale > API Keys > Public gateway.' : 'No keys yet. Create one in CodeScale > API Keys.'));
    });

    const stop = () => { try { gw.dispose(); } catch { /* done */ } setTimeout(() => process.exit(0), 200); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
}

if (require.main === module) main();
module.exports = { KEY_RE };