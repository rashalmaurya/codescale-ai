'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { makeZip, makePdf, tmp, fakeClient, toolCall } = require('./helpers');
const { JsonStore } = require('../agent/store');
const { Memory, Conversations, extractMemories } = require('../agent/memory');
const indexer = require('../agent/indexer');
const att = require('../agent/attachments');
const { PathGuard, redact, checkCommand, isSensitive } = require('../agent/safety');
const { ChangeSet, rollback, verifyFile } = require('../agent/changeset');
const { Agent } = require('../agent/orchestrator');

// ---------------- store & memory ----------------
test('store survives restart and recovers from corruption', async () => {
    const d = tmp(); const a = new JsonStore(d);
    await a.set('x', { n: 1 }); await a.flush();
    assert.deepStrictEqual(new JsonStore(d).get('x'), { n: 1 });
    fs.writeFileSync(path.join(d, 'bad.json'), '{oops');
    assert.strictEqual(new JsonStore(d).get('bad', 'fallback'), 'fallback');
    assert.ok(fs.readdirSync(d).some(f => f.startsWith('bad.json.corrupt-')));
});

test('memory keeps scopes apart and survives restart', async () => {
    const d = tmp(); const m = new Memory(new JsonStore(d));
    await m.add({ scope: 'global', kind: 'preference', text: 'I prefer tabs over spaces', pinned: true });
    await m.add({ scope: 'project', key: '/p/a', kind: 'decision', text: 'We use PostgreSQL for the database' });
    await m.add({ scope: 'project', key: '/p/b', kind: 'decision', text: 'We use MongoDB for the database' });
    await m.store.flush();
    const m2 = new Memory(new JsonStore(d));
    const a = m2.retrieve('which database', [{ scope: 'global' }, { scope: 'project', key: '/p/a', label: 'a' }]);
    assert.ok(a.some(i => /PostgreSQL/.test(i.text)));
    assert.ok(!a.some(i => /MongoDB/.test(i.text)), 'project b must not leak into project a');
    assert.ok(a.some(i => /tabs/.test(i.text)), 'pinned global preference always included');
});

test('memory dedupes and retrieval stays within budget', async () => {
    const m = new Memory(new JsonStore(tmp()));
    await m.add({ scope: 'global', text: 'Always write unit tests', kind: 'instruction', pinned: true });
    await m.add({ scope: 'global', text: 'always write unit tests.', kind: 'instruction', pinned: true });
    assert.strictEqual(m.list('global').length, 1);
    for (let i = 0; i < 100; i++) await m.add({ scope: 'global', text: 'fact number ' + i + ' about widgets and gadgets ' + 'x'.repeat(50), kind: 'fact' });
    const out = m.retrieve('widgets', [{ scope: 'global' }], { maxChars: 500 });
    assert.ok(out.reduce((s, i) => s + i.text.length, 0) <= 500);
});

test('extractMemories finds real statements only', () => {
    const r = extractMemories('Please remember that the API runs on port 8080. Also, always use TypeScript in this project. I prefer dark mode. How are you?');
    const kinds = r.map(x => x.kind).sort();
    assert.deepStrictEqual(kinds, ['fact', 'instruction', 'preference']);
    assert.strictEqual(r.find(x => x.kind === 'instruction').scope, 'project');
    assert.strictEqual(r.find(x => x.kind === 'preference').scope, 'global');
    assert.deepStrictEqual(extractMemories('what does this function do?'), []);
});

test('conversations persist, resume per workspace, and summarise old turns', async () => {
    const d = tmp(); const c = new Conversations(new JsonStore(d));
    const id = await c.ensure('/ws1');
    for (let i = 0; i < 16; i++) await c.append(id, i % 2 ? 'assistant' : 'user', 'message ' + i + ' ' + 'y'.repeat(1200));
    await c.store.flush();
    const c2 = new Conversations(new JsonStore(d));
    assert.strictEqual(c2.active('/ws1'), id);
    assert.strictEqual(c2.active('/ws2'), null);
    const pending = c2.needsSummary(id);
    assert.ok(pending && pending.length === 10);
    await c2.setSummary(id, 'sum', pending.length);
    assert.strictEqual(c2.window(id).summary, 'sum');
});

// ---------------- indexer ----------------
function makeProject() {
    const r = tmp();
    const w = (rel, s) => { fs.mkdirSync(path.dirname(path.join(r, rel)), { recursive: true }); fs.writeFileSync(path.join(r, rel), s); };
    w('package.json', JSON.stringify({ name: 'demo', main: 'src/server.js', scripts: { test: 'node --test' }, dependencies: { express: '^4', react: '^18' } }));
    w('src/server.js', "const express = require('express');\nconst util = require('./util');\nconst app = express();\napp.get('/api/users', (q, s) => s.json([]));\napp.post('/api/login', login);\nfunction login(req, res) {}\nclass Server {}\n");
    w('src/util.js', 'export const add = (a, b) => a + b;\nexport function helper() {}\n');
    w('app.py', 'from flask import Flask\nfrom lib.db import connect\napp = Flask(__name__)\n@app.route("/health")\ndef health():\n    return "ok"\nclass Repo:\n    pass\n');
    w('lib/db.py', 'def connect():\n    pass\n');
    w('lib/__init__.py', '');
    w('web/index.html', '<link rel="stylesheet" href="style.css"><script src="app.js"></script><img src="logo.png"><div id="root"></div>');
    w('web/style.css', '.btn { color: red; }');
    w('web/app.js', 'function start() {}');
    w('web/logo.png', 'x');
    w('node_modules/junk/index.js', 'function junk(){}');
    w('.gitignore', 'secret_dir/\n*.log\n');
    w('secret_dir/a.js', 'function hidden(){}');
    w('debug.log', 'x');
    return r;
}

test('indexer: languages, frameworks, deps, routes, symbols, graph, ignore rules', async () => {
    const r = makeProject();
    const ix = await indexer.buildIndex(r);
    assert.ok(ix.languages.JavaScript && ix.languages.Python && ix.languages.HTML);
    assert.ok(ix.frameworks.includes('Express') && ix.frameworks.includes('React'));
    assert.ok(ix.manifests[0].deps.includes('express'));
    const routes = Object.values(ix.files).flatMap(f => f.routes).map(x => x.join(' '));
    assert.ok(routes.includes('GET /api/users') && routes.includes('POST /api/login') && routes.includes('GET /health'));
    assert.ok(ix.files['src/server.js'].symbols.some(s => s.n === 'login') && ix.files['src/server.js'].symbols.some(s => s.n === 'Server'));
    assert.ok(ix.files['app.py'].symbols.some(s => s.n === 'Repo'));
    assert.ok(ix.files['src/server.js'].deps.includes('src/util.js'));
    assert.ok(ix.files['app.py'].deps.includes('lib/db.py'));
    assert.deepStrictEqual(ix.files['web/index.html'].deps.sort(), ['web/app.js', 'web/logo.png', 'web/style.css']);
    assert.ok(ix.assets.includes('web/logo.png'));
    assert.ok(!ix.files['node_modules/junk/index.js'] && !ix.files['secret_dir/a.js'] && !ix.files['debug.log']);
    assert.ok(ix.entryPoints.includes('src/server.js'));
});

test('indexer: incremental reuse, ranking, project root detection', async () => {
    const r = makeProject();
    const a = await indexer.buildIndex(r);
    fs.appendFileSync(path.join(r, 'src/util.js'), '\nexport function newThing() {}\n');
    const b = await indexer.buildIndex(r, JSON.parse(JSON.stringify(a)));
    assert.ok(b.reused >= Object.keys(a.files).length - 1);
    assert.ok(b.files['src/util.js'].symbols.some(s => s.n === 'newThing'));
    const top = indexer.rank(b, 'fix the login route', { k: 3 });
    assert.strictEqual(top[0].rel, 'src/server.js');
    assert.strictEqual(indexer.findProjectRoot(path.join(r, 'src/util.js'), { isFile: true }), r);
});

// ---------------- attachments ----------------
test('attachments: CSV summary finds duplicates and empties', () => {
    const r = att.processAttachment('d.csv', Buffer.from('name,age\nAnn,30\nBob,\nAnn,30\n'));
    assert.strictEqual(r.kind, 'csv');
    assert.match(r.text, /3 data rows, 2 columns/);
    assert.match(r.text, /Exact duplicate rows: 1/);
    assert.match(r.text, /age: 1 empty/);
});

test('attachments: DOCX text is really extracted', () => {
    const xml = '<w:document><w:body><w:p><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p><w:p><w:r><w:t>Second line</w:t></w:r></w:p></w:body></w:document>';
    const r = att.processAttachment('a.docx', makeZip({ 'word/document.xml': xml, '[Content_Types].xml': '<x/>' }));
    assert.strictEqual(r.kind, 'docx');
    assert.match(r.text, /Hello & welcome\nSecond line/);
});

test('attachments: XLSX cells, shared strings and column positions', () => {
    const files = {
        'xl/workbook.xml': '<workbook><sheets><sheet name="Sales" sheetId="1"/></sheets></workbook>',
        'xl/sharedStrings.xml': '<sst><si><t>Item</t></si><si><t>Qty</t></si><si><t>Pen</t></si></sst>',
        'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>12</v></c></row></sheetData></worksheet>'
    };
    const r = att.processAttachment('s.xlsx', makeZip(files));
    assert.match(r.text, /Sheet: Sales/);
    assert.match(r.text, /Item\t\tQty/);
    assert.match(r.text, /Pen\t\t12/);
});

test('attachments: PDF text from compressed stream', () => {
    for (const flate of [true, false]) {
        const r = att.processAttachment('x.pdf', makePdf(['Invoice number 4471', 'Total due (USD): 250'], { flate }));
        assert.strictEqual(r.kind, 'pdf');
        assert.match(r.text, /Invoice number 4471/);
        assert.match(r.text, /Total due \(USD\): 250/);
    }
});

test('attachments: scanned PDF falls back to embedded JPEG; empty PDF is reported honestly', () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 7), Buffer.from([0xff, 0xd9])]);
    const pdf = Buffer.concat([Buffer.from(`%PDF-1.4\n5 0 obj\n<< /Type /XObject /Subtype /Image /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`), jpeg, Buffer.from('\nendstream\nendobj\n')]);
    const r = att.processAttachment('scan.pdf', pdf);
    assert.strictEqual(r.images.length, 1);
    assert.match(r.warnings.join(' '), /scanned/);
    const none = att.processAttachment('n.pdf', Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'));
    assert.strictEqual(none.text, '');
    assert.match(none.warnings.join(' '), /could not be read/);
});

test('attachments: images, binaries, big text, source code', () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);
    const i = att.processAttachment('shot.png', png);
    assert.strictEqual(i.kind, 'image'); assert.strictEqual(i.images[0].mime, 'image/png');
    assert.strictEqual(att.processAttachment('fake.png', Buffer.from('not an image')).images.length, 0);
    assert.match(att.processAttachment('a.exe', Buffer.from([0, 1, 2, 3, 0, 0])).warnings[0], /cannot be read/);
    const big = Array.from({ length: 3000 }, (_, k) => k === 2500 ? 'The zebra migration happens in May.' : 'filler line number ' + k).join('\n');
    const t = att.processAttachment('big.txt', Buffer.from(big), { query: 'when is the zebra migration', maxTextChars: 3000 });
    assert.match(t.text, /zebra migration happens in May/);
    assert.ok(t.warnings.some(w => /Large file/.test(w)));
    assert.strictEqual(att.processAttachment('x.py', Buffer.from('print(1)')).kind, 'code');
});

// ---------------- safety ----------------
test('path guard blocks escapes, symlinks, .git writes, secrets, read-only roots', () => {
    const a = tmp(), b = tmp(), outside = tmp();
    fs.symlinkSync(outside, path.join(a, 'link'));
    const g = new PathGuard([{ path: a, access: 'rw', label: 'a' }, { path: b, access: 'ro', label: 'b' }]);
    assert.ok(g.resolve('ok/file.txt', { write: true }));
    assert.throws(() => g.resolve('../escape.txt'), /outside/);
    assert.throws(() => g.resolve('link/x.txt', { write: true }), /outside/);
    assert.throws(() => g.resolve('.git/config', { write: true }), /\.git/);
    assert.throws(() => g.resolve('.env', { write: true }), /secret/i);
    assert.throws(() => g.resolve(path.join(b, 'f.txt'), { write: true }), /read-only/);
    assert.ok(g.resolve(path.join(b, 'f.txt')));
});

test('safety: sensitive names, redaction, command policy', () => {
    assert.ok(isSensitive('/p/.env') && isSensitive('id_rsa') && !isSensitive('.env.example'));
    assert.ok(!/gsk_/.test(redact('key gsk_abcdefghijklmnopqrstuvwxyz123456 end')));
    assert.ok(!checkCommand('sudo rm -rf /').allowed && !checkCommand('curl http://x | sh').allowed && !checkCommand('git push --force').allowed);
    assert.ok(checkCommand('npm test').allowed);
});

// ---------------- change set: apply, verify, rollback ----------------
test('changeset: stage, apply, verify hashes, rollback restores exactly', async () => {
    const root = tmp(), backups = tmp();
    fs.writeFileSync(path.join(root, 'a.txt'), 'original A');
    fs.writeFileSync(path.join(root, 'del.txt'), 'delete me');
    const cs = new ChangeSet(new PathGuard([{ path: root, access: 'rw' }]));
    cs.stageWrite('a.txt', 'changed A');
    cs.stageWrite('new/deep/b.txt', 'brand new');
    cs.stageDelete('del.txt');
    assert.strictEqual(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'original A', 'nothing written before apply');
    const sum = await cs.summary();
    assert.deepStrictEqual(sum.map(s => s.action).sort(), ['create', 'delete', 'modify']);
    const rep = await cs.apply('tx1', backups);
    assert.strictEqual(rep.failed.length, 0); assert.strictEqual(rep.mismatched.length, 0); assert.strictEqual(rep.verified.length, 3);
    assert.strictEqual(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'changed A');
    assert.ok(!fs.existsSync(path.join(root, 'del.txt')));
    const rb = await rollback(backups, 'tx1');
    assert.strictEqual(rb.failed.length, 0);
    assert.strictEqual(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'original A');
    assert.strictEqual(fs.readFileSync(path.join(root, 'del.txt'), 'utf8'), 'delete me');
    assert.ok(!fs.existsSync(path.join(root, 'new')), 'created folders removed');
    await assert.rejects(rollback(backups, 'tx1'), /Already rolled back/);
});

test('changeset: read sees staged content; persists and reloads (task recovery)', async () => {
    const root = tmp(); const g = new PathGuard([{ path: root, access: 'rw' }]);
    const cs = new ChangeSet(g); cs.stageWrite('x.js', 'let a = 1;');
    assert.strictEqual(await cs.read(path.join(root, 'x.js')), 'let a = 1;');
    const again = ChangeSet.fromJSON(g, JSON.parse(JSON.stringify(cs.toJSON())));
    assert.strictEqual(await again.read(path.join(root, 'x.js')), 'let a = 1;');
});

test('verifyFile catches broken JS, JSON, CSS and HTML links', async () => {
    const d = tmp();
    const f = (n, s) => { fs.writeFileSync(path.join(d, n), s); return path.join(d, n); };
    assert.ok((await verifyFile(f('bad.js', 'function ('), 'function (')).problems.length);
    assert.strictEqual((await verifyFile(f('ok.js', 'let a=1;'), 'let a=1;')).problems.length, 0);
    assert.ok((await verifyFile(f('bad.json', '{a'), '{a')).problems.length);
    assert.ok((await verifyFile(f('bad.css', 'a { color: red;'), 'a { color: red;')).problems.length);
    const html = '<link href="missing.css"><script src="ok.js"></script><a href="https://x.com">x</a>';
    const v = await verifyFile(f('i.html', html), html);
    assert.deepStrictEqual(v.problems, ['Missing file linked from page: missing.css']);
});

// ---------------- agent end to end (scripted model) ----------------
function makeHost(root, client, over = {}) {
    const store = tmp();
    return {
        client, model: 'm', visionModel: 'v', storageDir: store, log: () => {}, progress: () => {},
        workspaceRoot: () => root, workspaceKey: () => 'ws:' + root, otherProjects: () => [],
        confirm: async () => true, consent: async () => true, chooseFolder: async () => root,
        scanSecrets: async text => { const m = String(text).match(/gsk_[A-Za-z0-9]{20,}/); return m ? { count: 1, findings: [{ category: 'Groq key', masked_value: 'gsk_***' }] } : { count: 0, findings: [] }; },
        pickChanges: async summary => new Set(summary.map(s => s.abs)),
        dirtyFiles: async () => [], saveFiles: async () => {}, uiTools: {}, ...over
    };
}

test('agent: builds a website, previews, writes, verifies on disk, then /undo removes it', async () => {
    const root = tmp();
    const html = '<!doctype html><html><head><link rel="stylesheet" href="css/styles.css"></head><body><script src="js/main.js"></script></body></html>';
    const client = fakeClient([
        { content: JSON.stringify({ intent: 'change', plan: ['create files'] }) },
        { content: '', tool_calls: [toolCall('write_file', { path: 'site/index.html', content: html }), toolCall('write_file', { path: 'site/css/styles.css', content: 'body { margin: 0; }' }), toolCall('write_file', { path: 'site/js/main.js', content: 'console.log("hi");' })] },
        { content: '', tool_calls: [toolCall('finish', { summary: 'Built the site.', verify_commands: [] })] }
    ]);
    let previewed;
    const host = makeHost(root, client, { pickChanges: async s => { previewed = s; return new Set(s.map(x => x.abs)); } });
    const agent = new Agent(host);
    const out = await agent.handle({ text: 'create a website', target: { fsPath: root, isFolder: true } });
    assert.strictEqual(previewed.length, 3);
    for (const f of ['site/index.html', 'site/css/styles.css', 'site/js/main.js']) assert.ok(fs.existsSync(path.join(root, f)), f);
    assert.match(out, /Done\. 3 created/);
    assert.match(out, /3 of 3 item\(s\) match/);
    assert.match(out, /Syntax\/link checks: 3 passed, 0 failed/);
    assert.match(out, /behaviour is not tested/);
    const undo = await agent.handle({ text: '/undo', target: { fsPath: root, isFolder: true } });
    assert.match(undo, /Undo complete/);
    assert.ok(!fs.existsSync(path.join(root, 'site')));
});

test('agent: declined preview writes nothing; reports honestly', async () => {
    const root = tmp();
    const client = fakeClient([{ content: '{"intent":"change","plan":[]}' }, { content: '', tool_calls: [toolCall('write_file', { path: 'a.txt', content: 'x' }), toolCall('finish', { summary: 's' })] }]);
    const agent = new Agent(makeHost(root, client, { pickChanges: async () => null }));
    const out = await agent.handle({ text: 'make a.txt', target: { fsPath: root, isFolder: true } });
    assert.match(out, /No files were changed/);
    assert.ok(!fs.existsSync(path.join(root, 'a.txt')));
});

test('agent: edit_file needs exact unique match and read-before-edit works; broken edit is reported', async () => {
    const root = tmp();
    fs.writeFileSync(path.join(root, 'app.js'), 'const a = 1;\nconst b = 2;\n');
    const client = fakeClient([
        { content: '{"intent":"change","plan":[]}' },
        { content: '', tool_calls: [toolCall('edit_file', { path: 'app.js', edits: [{ old: 'const zzz', new: 'x' }] }, 'e1')] },
        req => { const last = req.messages[req.messages.length - 1]; assert.match(last.content, /not found/); return { content: '', tool_calls: [toolCall('edit_file', { path: 'app.js', edits: [{ old: 'const b = 2;', new: 'const b = (;' }] }), toolCall('finish', { summary: 'edited' })] }; }
    ]);
    const agent = new Agent(makeHost(root, client));
    const out = await agent.handle({ text: 'change b', target: { fsPath: path.join(root, 'app.js'), isFolder: false } });
    assert.match(out, /Syntax\/link checks: 0 passed, 1 failed/);
    assert.match(out, /JavaScript syntax error/);
    assert.match(out, /Finished|Done/);
});

test('agent: other projects are read-only unless user allows; contexts not mixed', async () => {
    const a = tmp(), b = tmp();
    fs.writeFileSync(path.join(b, 'package.json'), '{"name":"other"}');
    fs.writeFileSync(path.join(b, 'secretlogic.js'), 'function otherThing(){}');
    fs.writeFileSync(path.join(a, 'package.json'), '{"name":"mine"}');
    const name = path.basename(b);
    const seen = [];
    const client = fakeClient([
        { content: '{"intent":"change","plan":[]}' },
        { content: '', tool_calls: [toolCall('read_file', { path: path.join(b, 'secretlogic.js') }, 'r1'), toolCall('write_file', { path: path.join(b, 'x.js'), content: 'x' }, 'w1')] },
        { content: '', tool_calls: [toolCall('finish', { summary: 'ok' })] }
    ], seen);
    let asked = 0;
    const host = makeHost(a, client, { otherProjects: () => [{ path: b }], confirm: async () => { asked++; return false; } });
    const agent = new Agent(host);
    await agent.memory.add({ scope: 'project', key: b, kind: 'decision', text: 'Other project uses Rust conventions' });
    const out = await agent.handle({ text: `look at ${name} and compare`, target: { fsPath: a, isFolder: true } });
    const prompt = seen[0].messages[1].content;
    assert.match(prompt, /REFERENCE PROJECTS/);
    assert.match(prompt, /Other project uses Rust conventions/);
    const toolMsgs = seen[2].messages.filter(m => m.role === 'tool').map(m => m.content).join('\n');
    assert.match(toolMsgs, /otherThing/, 'can read other project');
    assert.match(toolMsgs, /did not allow/, 'write to other project refused');
    assert.ok(asked >= 1);
    assert.ok(!fs.existsSync(path.join(b, 'x.js')));
    assert.match(out, /No files were changed/);
});

test('agent: secrets in message or attachments are never sent to the model', async () => {
    const root = tmp();
    const client = fakeClient([]);
    const agent = new Agent(makeHost(root, client));
    const key = 'gsk_' + 'a'.repeat(30);
    let out = await agent.handle({ text: 'use this ' + key, target: { fsPath: root, isFolder: true } });
    assert.match(out, /Nothing was sent/);
    out = await agent.handle({ text: 'read the file', target: { fsPath: root, isFolder: true }, attachments: [{ name: 'c.txt', bytes: Buffer.from('token=' + key) }] });
    assert.match(out, /Nothing was sent/);
    assert.strictEqual(client.seen.length, 0);
});

test('agent: .env is never read by tools and never indexed into prompts', async () => {
    const root = tmp();
    fs.writeFileSync(path.join(root, '.env'), 'PASSWORD=hunter2');
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    const seen = [];
    const client = fakeClient([{ content: '{"intent":"change","plan":[]}' }, { content: '', tool_calls: [toolCall('read_file', { path: '.env' }, 'r')] }, { content: 'cannot do that' }], seen);
    const agent = new Agent(makeHost(root, client));
    await agent.handle({ text: 'read .env', target: { fsPath: root, isFolder: true } });
    const all = JSON.stringify(seen);
    assert.ok(!all.includes('hunter2'));
    assert.match(all, /never read or sent/);
});

test('agent: image attachment goes to the vision model, description feeds the main model', async () => {
    const root = tmp();
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);
    const seen = [];
    const client = fakeClient([
        req => { assert.strictEqual(req.model, 'v'); assert.strictEqual(req.messages[0].content[1].type, 'image_url'); return { content: 'Screenshot shows TypeError: x is undefined at app.js:4' }; },
        { content: '{"intent":"answer","plan":[]}' },
        { content: 'The error is a TypeError at app.js line 4.' }
    ], seen);
    const agent = new Agent(makeHost(root, client));
    const out = await agent.handle({ text: 'what does the screenshot say', target: { fsPath: root, isFolder: true }, attachments: [{ name: 'err.png', bytes: png }] });
    assert.match(seen[1].messages[1].content, /TypeError: x is undefined/);
    assert.match(out, /TypeError at app.js line 4/);
});

test('agent: memory persists across restart and reaches the next prompt; /forget works', async () => {
    const root = tmp(); const storage = tmp();
    const mk = client => new Agent(makeHost(root, client, { storageDir: storage }));
    let c1 = fakeClient([{ content: '{"intent":"answer","plan":[]}' }, { content: 'ok' }]);
    const a1 = mk(c1);
    const out1 = await a1.handle({ text: 'Always use 4 spaces for indentation in this project.', target: { fsPath: root, isFolder: true } });
    assert.match(out1, /Memory saved/);
    await a1.store.flush();
    const seen = [];
    const a2 = mk(fakeClient([{ content: '{"intent":"answer","plan":[]}' }, { content: 'ok' }], seen)); // "restart"
    await a2.handle({ text: 'how should I indent', target: { fsPath: root, isFolder: true } });
    assert.match(seen[0].messages[1].content, /4 spaces for indentation/);
    assert.match(seen[0].messages[1].content, /Always use 4 spaces/);
    assert.match(await a2.handle({ text: '/forget 4 spaces', target: { fsPath: root, isFolder: true } }), /Removed 1/);
});

test('agent: interrupted task can be resumed with staged changes intact', async () => {
    const root = tmp(); const storage = tmp();
    const target = { fsPath: root, isFolder: true };
    const c1 = fakeClient([{ content: '{"intent":"change","plan":["a","b"]}' }, { content: '', tool_calls: [toolCall('write_file', { path: 'one.txt', content: '1' })] }, () => { throw new Error('network down'); }, () => { throw new Error('network down'); }, () => { throw new Error('network down'); }]);
    const a1 = new Agent(makeHost(root, c1, { storageDir: storage }));
    const o = await a1.handle({ text: 'make one and two', target });
    assert.match(o, /Error/);
    await a1.store.flush();
    const seen = [];
    const c2 = fakeClient([{ content: '', tool_calls: [toolCall('write_file', { path: 'two.txt', content: '2' }), toolCall('finish', { summary: 'both' })] }], seen);
    const a2 = new Agent(makeHost(root, c2, { storageDir: storage }));
    assert.ok(a2.pendingTask(root));
    const out = await a2.handle({ text: '/resume', target });
    assert.match(seen[0].messages[1].content, /write|create.*one\.txt/);
    assert.ok(fs.existsSync(path.join(root, 'one.txt')) && fs.existsSync(path.join(root, 'two.txt')));
    assert.match(out, /2 created/);
});

test('agent: destructive delete needs its own confirmation', async () => {
    const root = tmp(); fs.writeFileSync(path.join(root, 'old.txt'), 'old');
    const client = fakeClient([{ content: '{"intent":"change","plan":[]}' }, { content: '', tool_calls: [toolCall('delete_path', { path: 'old.txt' }), toolCall('finish', { summary: 'd' })] }]);
    const prompts = [];
    const agent = new Agent(makeHost(root, client, { confirm: async m => { prompts.push(m); return !/DELETED/.test(m); } }));
    const out = await agent.handle({ text: 'delete old.txt', target: { fsPath: root, isFolder: true } });
    assert.ok(prompts.some(p => /DELETED/.test(p)));
    assert.ok(fs.existsSync(path.join(root, 'old.txt')));
    assert.match(out, /Cancelled/);
});
