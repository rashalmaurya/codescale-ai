const assert = require('assert');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { create } = require('./gateway/api-gateway');
const { createStore, merge } = require('./gateway/gateway-store');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gwstore-'));
const mem = new Map(), sec = new Map();
const context = { globalState: { get: (k, d) => mem.has(k) ? mem.get(k) : d, update: async (k, v) => { mem.set(k, v); } }, secrets: { get: async k => sec.get(k), store: async (k, v) => { sec.set(k, v); } } };
const auth = { ready: Promise.resolve(), isSignedIn: () => true, onChange: () => ({ dispose() {} }) };
const vscode = { env: { clipboard: { writeText: async () => {} } } };
const client = { chat: { completions: { create: async p => ({ id: 'c', object: 'chat.completion', model: p.model, choices: [{ index: 0, message: { role: 'assistant', content: 'ext-ok' }, finish_reason: 'stop' }], usage: { total_tokens: 5 } }) } } };
const post = (port, key) => new Promise(res => { const r = http.request({ host: '127.0.0.1', port, path: '/v1/chat/completions', method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' } }, x => { const c = []; x.on('data', d => c.push(d)); x.on('end', () => { let j; try { j = JSON.parse(Buffer.concat(c)); } catch {} res({ status: x.statusCode, j }); }); }); r.on('error', () => res({ status: 0 })); r.end(JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] })); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  let n = 0; const ok = m => console.log('PASS', ++n, m);
  // merge unit checks
  const a = { keys: [{ id: 'k1', hash: 'h', upd: 5, revoked: true, tokens: 3, requests: 1 }], tombstones: {} };
  const b = { keys: [{ id: 'k1', hash: 'h', upd: 1, revoked: false, tokens: 9, requests: 0 }, { id: 'k2', hash: 'h2', upd: 1 }], tombstones: { k2: Date.now() } };
  const m = merge(a, b);
  assert.strictEqual(m.keys.length, 1); assert(m.keys[0].revoked); assert.strictEqual(m.keys[0].tokens, 9); ok('merge: newest settings win, counters max, tombstone blocks deleted key');

  // extension side creates a key into the shared file
  const ext = create({ vscode, context, auth, getClient: () => client, MODEL: 'openai/gpt-oss-120b', store: () => createStore(dir) });
  const { secret, rec } = await ext._test.createKey({ name: 'bg' });
  const raw = fs.readFileSync(path.join(dir, 'keys.json'), 'utf8');
  assert(!raw.includes(secret)); assert.strictEqual(fs.statSync(path.join(dir, 'keys.json')).mode & 0o077, 0); ok('file has hash only, owner-only permissions');
  ext.dispose();  // "VS Code closed"

  // standalone process serves it
  const port = 9511;
  const p = spawn(process.execPath, [path.join(__dirname, 'gateway-server.js'), '--dir', dir, '--port', String(port)], { env: { ...process.env, GROQ_API_KEY: 'gsk_test', NODE_PATH: '/tmp/claude-0/stub/node_modules' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
  for (let i = 0; i < 40 && !/running/.test(out); i += 1) await sleep(100);
  assert(/running/.test(out), out);
  let r = await post(port, secret); assert.strictEqual(r.status, 200); assert.strictEqual(r.j.choices[0].message.content, 'standalone-ok'); ok('standalone serves key while extension is closed');

  // extension comes back, creates + revokes; standalone follows without restart
  const ext2 = create({ vscode, context, auth, getClient: () => client, MODEL: 'openai/gpt-oss-120b', store: () => createStore(dir) });
  const k2 = await ext2._test.createKey({ name: 'new' });
  await sleep(2400);
  r = await post(port, k2.secret); assert.strictEqual(r.status, 200); ok('key created later in the panel works in standalone');
  const posts = []; await ext2.handle({ command: 'apkRevoke', id: rec.id }, { post: m => posts.push(m) });
  r = await post(port, secret); assert.strictEqual(r.status, 401); ok('revoke in panel kills key in standalone');
  await ext2.handle({ command: 'apkDelete', id: k2.rec.id }, { post: () => {} });
  r = await post(port, k2.secret); assert.strictEqual(r.status, 401); ok('delete in panel kills key in standalone');
  p.kill('SIGTERM'); await sleep(500);
  const disk = createStore(dir).read(); assert(disk.tombstones[k2.rec.id]); ok('tombstone persisted');
  ext2.dispose(); console.log('\nALL', n, 'CHECKS PASSED'); process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
