'use strict';
/* CodeScale Plugin Studio (backend).
 *
 * A plugin is a small manifest (name, inputs, permissions) plus one JavaScript
 * function:  function run(inputs, api) { return "text" | { text, rows } }
 *
 * The webview shows the form built from the manifest (the preview) next to the
 * code, and calls "plgRun" to run the code. Plugins run inside a Node "vm"
 * context with no require, no process, no fetch, no eval, and a time limit.
 * Only plain JSON crosses the boundary. A vm context is a strong guard against
 * accidents, not a security boundary for hostile code, so the studio shows the
 * code to the user before anything is saved or run on their files.
 */
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const MAX_CODE = 20000;
const MAX_TEXT = 20000;
const MAX_ROWS = 200;
const MAX_COLS = 12;
const MAX_INPUTS = 8;
const RUN_MS = 3000;
const MAX_FILE_BYTES = 200 * 1024;
const INPUT_TYPES = ['text', 'textarea', 'number', 'select', 'checkbox'];
const PERMISSIONS = ['readTarget'];

function slug(value) {
    const s = String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return s || 'my-plugin';
}

function str(value, max) {
    return String(value == null ? '' : value).slice(0, max);
}

/* Turn anything the AI or the user typed into a safe, complete plugin object. */
function sanitize(raw) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'The plugin is missing.' };
    const code = typeof raw.code === 'string' ? raw.code : '';
    if (!code.trim()) return { ok: false, error: 'The plugin has no code.' };
    if (code.length > MAX_CODE) return { ok: false, error: 'The code is too long (limit ' + MAX_CODE + ' characters).' };

    const inputs = [];
    const seen = new Set();
    for (const item of Array.isArray(raw.inputs) ? raw.inputs.slice(0, MAX_INPUTS) : []) {
        if (!item || typeof item !== 'object') continue;
        let key = String(item.key || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 30);
        if (!key || /^\d/.test(key) || seen.has(key)) continue;
        seen.add(key);
        const type = INPUT_TYPES.includes(item.type) ? item.type : 'text';
        const field = { key, label: str(item.label || key, 60), type };
        if (type === 'select') {
            const options = (Array.isArray(item.options) ? item.options : []).map(o => str(o, 60)).filter(Boolean).slice(0, 20);
            if (!options.length) continue;
            field.options = options;
            field.default = options.includes(item.default) ? item.default : options[0];
        } else if (type === 'number') {
            const n = Number(item.default);
            field.default = Number.isFinite(n) ? n : 0;
        } else if (type === 'checkbox') {
            field.default = item.default === true || item.default === 'true';
        } else {
            field.default = str(item.default, 2000);
        }
        if (item.placeholder && (type === 'text' || type === 'textarea')) field.placeholder = str(item.placeholder, 80);
        inputs.push(field);
    }

    const permissions = (Array.isArray(raw.permissions) ? raw.permissions : []).filter(p => PERMISSIONS.includes(p));
    const name = str(raw.name, 60).trim() || 'My plugin';
    return {
        ok: true,
        plugin: {
            id: slug(raw.id || name),
            name,
            description: str(raw.description, 240).trim(),
            version: /^\d+\.\d+\.\d+$/.test(String(raw.version || '')) ? String(raw.version) : '1.0.0',
            permissions: Array.from(new Set(permissions)),
            chat: raw.chat === true || raw.chat === 'true',
            inputs,
            code
        }
    };
}

function defaultsOf(plugin) {
    const values = {};
    for (const f of plugin.inputs) values[f.key] = f.default;
    return values;
}

/* Cleans what run() returned into { text, rows } (plain strings only). */
function shapeResult(value) {
    const out = { text: '', rows: [] };
    const cell = v => str(typeof v === 'object' && v !== null ? JSON.stringify(v) : v, 200);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        if (value.text != null) out.text = str(value.text, MAX_TEXT);
        if (Array.isArray(value.rows)) {
            out.rows = value.rows.slice(0, MAX_ROWS).map(r => (Array.isArray(r) ? r : [r]).slice(0, MAX_COLS).map(cell));
        }
    } else if (Array.isArray(value)) {
        out.rows = value.slice(0, MAX_ROWS).map(r => (Array.isArray(r) ? r : [r]).slice(0, MAX_COLS).map(cell));
    } else if (value !== undefined && value !== null) {
        out.text = str(value, MAX_TEXT);
    }
    return out;
}

/* Runs plugin code. Inputs and results cross as JSON text only. */
function runCode(code, values, file) {
    const started = Date.now();
    try {
        const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
        context.__in = JSON.stringify(values || {});
        context.__text = file ? String(file.text || '') : '';
        context.__name = file ? String(file.name || '') : '';
        const source = '"use strict";\n' + code + '\n;(function () {\n' +
            'if (typeof run !== "function") throw new Error("The code must define a function named run(inputs, api).");\n' +
            'var r = run(JSON.parse(__in), { fileText: __text, fileName: __name });\n' +
            'if (r && typeof r.then === "function") throw new Error("run() must return its result directly, not a promise.");\n' +
            'return JSON.stringify(r === undefined ? null : r);\n})()';
        const json = new vm.Script(source, { filename: 'plugin.js' }).runInContext(context, { timeout: RUN_MS });
        return { ok: true, result: shapeResult(JSON.parse(json)), ms: Date.now() - started };
    } catch (error) {
        let message = String(error && error.message ? error.message : error);
        if (/timed out/i.test(message)) message = 'The plugin ran for more than ' + RUN_MS / 1000 + ' seconds and was stopped.';
        if (/Code generation from strings disallowed/i.test(message)) message = 'eval and new Function are not allowed in plugins.';
        return { ok: false, error: message.slice(0, 400), ms: Date.now() - started };
    }
}

function parseModelJson(text) {
    let s = String(text || '').trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('The AI did not return a plugin. Try describing it again.');
    return JSON.parse(s.slice(a, b + 1));
}

const SYSTEM = [
    'You design small plugins for the CodeScale AI VS Code extension.',
    'Reply with ONE JSON object and nothing else (no markdown fences, no commentary):',
    '{"name":"short title","description":"one sentence","permissions":[],',
    ' "inputs":[{"key":"camelCaseKey","label":"Label","type":"text|textarea|number|select|checkbox","default":"value","options":["only for select"],"placeholder":"optional"}],',
    ' "code":"function run(inputs, api) { ... }"}',
    'Rules for "code":',
    '- Plain JavaScript, synchronous, one function named run(inputs, api). Helper functions are fine.',
    '- inputs.<key> holds each value (numbers are numbers, checkboxes are booleans).',
    '- Return a string, or an object { text: "summary", rows: [["col1","col2"],["a","b"]] } (first row is the header). Keep output under 200 rows.',
    '- No require, import, fetch, process, eval, new Function, timers, DOM or file access. Only standard JavaScript (Math, JSON, Date, RegExp, Array, String, Map, Set).',
    '- If the plugin must read the file the user picked in CodeScale, set "permissions":["readTarget"] and read api.fileText and api.fileName. Otherwise leave permissions empty.',
    '- Give every input a realistic default so the preview shows a useful result immediately. Use at most 6 inputs.',
    '- Be correct on edge cases (empty input, invalid numbers, huge input) and return a clear message instead of throwing. The code is also run with empty inputs to check this.',
    '- Make the FIRST input the main text (type text or textarea) when the plugin works on text, so it can be used in chat as: /plugin-name some text.',
    '- Be precise: compute exactly what the description says, show units and totals, round only for display, and never invent data. Prefer a short, correct result over a long one.',
    '- Keep the description one plain sentence that says what goes in and what comes out.'
].join('\n');

function create(deps) {
    const { vscode, context, getClient, getApiKey, MODEL } = deps;
    let abort = null;
    let cancelled = false;

    const root = () => path.join(context.globalStorageUri.fsPath, 'plugins');

    function listPlugins() {
        const out = [];
        let dirs = [];
        try { dirs = fs.readdirSync(root(), { withFileTypes: true }).filter(d => d.isDirectory()); } catch { return out; }
        for (const d of dirs) {
            try {
                const m = JSON.parse(fs.readFileSync(path.join(root(), d.name, 'plugin.json'), 'utf8'));
                out.push({ id: d.name, name: str(m.name, 60), description: str(m.description, 240), version: str(m.version, 20), chat: m.chat === true, updated: m.updated || '' });
            } catch { /* skip a broken folder */ }
        }
        return out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    }

    function loadPlugin(id) {
        const dir = path.join(root(), slug(id));
        const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
        const code = fs.readFileSync(path.join(dir, 'index.js'), 'utf8');
        return sanitize(Object.assign({}, manifest, { code }));
    }

    function bump(version) {
        const p = String(version || '1.0.0').split('.').map(Number);
        return p.length === 3 && p.every(Number.isFinite) ? p[0] + '.' + p[1] + '.' + (p[2] + 1) : '1.0.0';
    }

    function writeFiles(dir, plugin, extra) {
        fs.mkdirSync(dir, { recursive: true });
        const manifest = {
            id: plugin.id, name: plugin.name, description: plugin.description, version: plugin.version,
            entry: 'index.js', permissions: plugin.permissions, chat: !!plugin.chat, inputs: plugin.inputs
        };
        fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify(Object.assign(manifest, extra || {}), null, 2) + '\n', 'utf8');
        fs.writeFileSync(path.join(dir, 'index.js'), plugin.code.replace(/\r\n/g, '\n') + (plugin.code.endsWith('\n') ? '' : '\n'), 'utf8');
    }

    function savePlugin(plugin) {
        const dir = path.join(root(), plugin.id);
        let version = plugin.version;
        let created = new Date().toISOString();
        try {
            const old = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
            version = bump(old.version);
            created = old.created || created;
        } catch { /* first save */ }
        const saved = Object.assign({}, plugin, { version });
        writeFiles(dir, saved, { created, updated: new Date().toISOString() });
        return saved;
    }

    async function ask(messages) {
        const client = getClient();
        const controller = new AbortController();
        abort = controller;
        const timer = setTimeout(() => controller.abort(), 120000);
        try {
            const response = await client.chat.completions.create({
                model: MODEL, messages, max_completion_tokens: 6000, temperature: 0.1
            }, { signal: controller.signal });
            const content = response.choices && response.choices[0] && response.choices[0].message && response.choices[0].message.content;
            if (!content || !content.trim()) throw new Error('The model returned an empty response.');
            return content;
        } finally {
            clearTimeout(timer);
            abort = null;
        }
    }

    /* Builds (or changes) a plugin, then runs it once with its defaults to check it works. */
    async function generate(request, current) {
        const user = current
            ? 'Current plugin:\n' + JSON.stringify({ name: current.name, description: current.description, permissions: current.permissions, inputs: current.inputs, code: current.code }) +
              '\n\nChange it like this and return the full updated plugin JSON:\n' + request
            : 'Build this plugin:\n' + request;
        const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }];
        let plugin = null;
        let test = null;
        for (let attempt = 0; attempt < 2; attempt++) {
            const content = await ask(messages);
            const checked = sanitize(parseModelJson(content));
            if (!checked.ok) throw new Error(checked.error);
            plugin = checked.plugin;
            if (current) { plugin.id = current.id; plugin.version = current.version; }
            const sampleFile = plugin.permissions.includes('readTarget') ? { text: 'sample line one\nsample line two\n', name: 'sample.txt' } : null;
            plugin.chat = current ? !!current.chat : true;
            test = runCode(plugin.code, defaultsOf(plugin), sampleFile);
            if (test.ok) {
                // Second check: empty / zero inputs must give a clear message, never an error.
                const blank = {};
                for (const f of plugin.inputs) blank[f.key] = f.type === 'number' ? 0 : f.type === 'checkbox' ? false : f.type === 'select' ? f.default : '';
                const edge = runCode(plugin.code, blank, sampleFile ? { text: '', name: 'empty.txt' } : null);
                if (!edge.ok) test = { ok: false, error: 'With empty inputs it failed: ' + edge.error, ms: edge.ms };
            }
            if (test.ok) break;
            messages.push({ role: 'assistant', content }, { role: 'user', content: 'Running run() with the default inputs failed with: ' + test.error + '\nReturn the corrected full plugin JSON.' });
        }
        return { plugin, test };
    }

    function targetFile(plugin, getTarget, targetIsFolder) {
        if (!plugin.permissions.includes('readTarget')) return null;
        const uri = getTarget && getTarget();
        if (!uri || (targetIsFolder && targetIsFolder())) return { text: '', name: '', note: 'Pick a file as the target to use this plugin on it.' };
        try {
            const stat = fs.statSync(uri.fsPath);
            if (stat.size > MAX_FILE_BYTES) return { text: '', name: path.basename(uri.fsPath), note: 'The target file is larger than 200 KB.' };
            return { text: fs.readFileSync(uri.fsPath, 'utf8'), name: path.basename(uri.fsPath) };
        } catch {
            return { text: '', name: '', note: 'The target file could not be read.' };
        }
    }

    async function handle(message, ctx) {
        const post = ctx.post;
        const fail = (command, error) => post({ command, note: 'Error: ' + String(error && error.message ? error.message : error) });
        try {
            switch (message.command) {
                case 'plgInit':
                    post({ command: 'plgState', hasKey: !!(await getApiKey()), plugins: listPlugins() });
                    return;
                case 'plgSetKey':
                    await vscode.commands.executeCommand('codescale-ai.setApiKey');
                    post({ command: 'plgState', hasKey: !!(await getApiKey()), plugins: listPlugins() });
                    return;
                case 'plgCancel':
                    cancelled = true;
                    try { abort && abort.abort(); } catch { /* ignore */ }
                    return;
                case 'plgGenerate': {
                    if (!(await getApiKey())) { post({ command: 'plgGenerated', needKey: true }); return; }
                    const request = String(message.prompt || '').trim().slice(0, 3000);
                    if (!request) { post({ command: 'plgGenerated', error: 'Describe what the plugin should do.' }); return; }
                    cancelled = false;
                    let current = null;
                    if (message.current) { const c = sanitize(message.current); if (c.ok) current = c.plugin; }
                    try {
                        const made = await generate(request, current);
                        post({ command: 'plgGenerated', plugin: made.plugin, test: made.test, seq: message.seq });
                    } catch (error) {
                        post({ command: 'plgGenerated', cancelled: cancelled, error: cancelled ? '' : String(error && error.message ? error.message : error) });
                    }
                    return;
                }
                case 'plgRun': {
                    const checked = sanitize(message.plugin);
                    if (!checked.ok) { post({ command: 'plgRan', seq: message.seq, ok: false, error: checked.error }); return; }
                    const plugin = checked.plugin;
                    const values = {};
                    for (const f of plugin.inputs) {
                        const v = message.values && message.values[f.key];
                        values[f.key] = f.type === 'number' ? (Number.isFinite(Number(v)) && v !== '' ? Number(v) : f.default)
                            : f.type === 'checkbox' ? v === true
                            : f.type === 'select' ? (f.options.includes(v) ? v : f.default)
                            : str(v, 20000);
                    }
                    const file = targetFile(plugin, ctx.getTarget, ctx.targetIsFolder);
                    const res = runCode(plugin.code, values, file);
                    post(Object.assign({ command: 'plgRan', seq: message.seq, note: file && file.note ? file.note : '', usedFile: file && file.name ? file.name : '' }, res));
                    return;
                }
                case 'plgSave': {
                    const checked = sanitize(message.plugin);
                    if (!checked.ok) { post({ command: 'plgSaved', error: checked.error }); return; }
                    const saved = savePlugin(checked.plugin);
                    post({ command: 'plgSaved', plugin: saved, note: 'Saved "' + saved.name + '" (version ' + saved.version + ').' + (saved.chat ? ' Use it in Chat with CodeScale: /' + saved.id : ''), plugins: listPlugins() });
                    return;
                }
                case 'plgOpen': {
                    const loaded = loadPlugin(message.id);
                    if (!loaded.ok) throw new Error(loaded.error);
                    post({ command: 'plgLoaded', plugin: loaded.plugin });
                    return;
                }
                case 'plgDelete': {
                    const dir = path.join(root(), slug(message.id));
                    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
                    post({ command: 'plgState', hasKey: !!(await getApiKey()), plugins: listPlugins(), note: 'Plugin deleted.' });
                    return;
                }
                case 'plgCopy':
                    await vscode.env.clipboard.writeText(String(message.text || '').slice(0, MAX_CODE));
                    post({ command: 'plgToast', note: 'Copied.' });
                    return;
                case 'plgExport': {
                    const checked = sanitize(message.plugin);
                    if (!checked.ok) { post({ command: 'plgToast', note: checked.error }); return; }
                    const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Export plugin here', title: 'Choose where to save the plugin folder' });
                    if (!picked || !picked[0]) return;
                    const dir = path.join(picked[0].fsPath, checked.plugin.id);
                    writeFiles(dir, checked.plugin, {});
                    fs.writeFileSync(path.join(dir, 'README.md'), '# ' + checked.plugin.name + '\n\n' + checked.plugin.description + '\n\nCodeScale AI plugin. `plugin.json` describes the inputs and permissions; `index.js` defines `run(inputs, api)`.\n', 'utf8');
                    post({ command: 'plgToast', note: 'Exported to ' + dir });
                    return;
                }
                default:
                    return;
            }
        } catch (error) {
            fail('plgToast', error);
        }
    }

    function setChat(id, on) {
        const file = path.join(root(), slug(id), 'plugin.json');
        const m = JSON.parse(fs.readFileSync(file, 'utf8'));
        m.chat = !!on;
        fs.writeFileSync(file, JSON.stringify(m, null, 2) + '\n', 'utf8');
        return listPlugins();
    }

    return { handle, listPlugins, loadPlugin, savePlugin, setChat };
}

module.exports = { create, sanitize, runCode, parseModelJson, defaultsOf, shapeResult, slug, RUN_MS };