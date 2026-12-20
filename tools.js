'use strict';
// Tools the agent may call. Mutations are only STAGED here; nothing is written
// until the user approves the preview.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { isSensitive, redact, cleanEnv, checkCommand } = require('./safety');
const { symbolSearch } = require('./indexer');

const MAX_READ = 24000;
const MAX_OUT = 8000;

function schema(name, description, properties, required = []) {
    return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } };
}

function toolSchemas(uiToolNames) {
    return [
        schema('list_dir', 'List files and folders in a directory (max 2 levels).', { path: { type: 'string' } }, ['path']),
        schema('read_file', 'Read a text file. Use start_line/end_line for big files.', { path: { type: 'string' }, start_line: { type: 'integer' }, end_line: { type: 'integer' } }, ['path']),
        schema('search_code', 'Search the active project: symbol names from the index and text matches.', { query: { type: 'string' }, regex: { type: 'boolean' } }, ['query']),
        schema('write_file', 'Create a file or replace it completely. Parent folders are created automatically. Staged for user approval.', { path: { type: 'string' }, content: { type: 'string' } }, ['path', 'content']),
        schema('edit_file', 'Change part of an existing file. Each "old" must match the file exactly once.', { path: { type: 'string' }, edits: { type: 'array', items: { type: 'object', properties: { old: { type: 'string' }, new: { type: 'string' } }, required: ['old', 'new'] } } }, ['path', 'edits']),
        schema('make_dir', 'Create a folder (staged).', { path: { type: 'string' } }, ['path']),
        schema('delete_path', 'Delete a file (staged, needs extra user confirmation).', { path: { type: 'string' } }, ['path']),
        schema('move_path', 'Move or rename a file (staged).', { from: { type: 'string' }, to: { type: 'string' } }, ['from', 'to']),
        schema('run_command', 'Run a shell command in a project folder. The USER must approve it. Runs on files currently on disk (staged changes are NOT applied yet).', { command: { type: 'string' }, cwd: { type: 'string' } }, ['command']),
        schema('run_codescale_tool', 'Run an existing CodeScale tool. Available: ' + (uiToolNames.join(', ') || 'none'), { tool: { type: 'string', enum: uiToolNames.length ? uiToolNames : ['none'] }, args: { type: 'object' } }, ['tool']),
        schema('finish', 'Call when all work is staged. After the user approves and the changes are written, these commands run to verify them.', { summary: { type: 'string' }, verify_commands: { type: 'array', items: { type: 'string' } } }, ['summary'])
    ];
}

function runShell(command, cwd, timeout = 120000) {
    return new Promise(resolve => {
        const child = cp.spawn(command, { cwd, shell: true, env: cleanEnv(process.env), windowsHide: true });
        let out = '';
        const add = d => { if (out.length < 40000) out += d.toString(); };
        child.stdout.on('data', add); child.stderr.on('data', add);
        const timer = setTimeout(() => { try { child.kill(); } catch { /* done */ } out += '\n[stopped: timeout]'; }, timeout);
        child.on('close', code => { clearTimeout(timer); resolve({ code, out: redact(out).slice(-MAX_OUT) }); });
        child.on('error', e => { clearTimeout(timer); resolve({ code: -1, out: e.message }); });
    });
}

class ToolRunner {
    // ctx: { guard, changes, index, host, approvedCommands:Set, log(fn) }
    constructor(ctx) { this.ctx = ctx; }

    async call(name, args) {
        const fn = this[name];
        if (!fn || name === 'call' || name.startsWith('_')) return { error: 'Unknown tool: ' + name };
        try { return await fn.call(this, args || {}); } catch (e) { return { error: e.message }; }
    }

    async _writableRoot(p) {
        const { abs, root } = this.ctx.guard.resolve(p);
        if (root.access !== 'rw') {
            const ok = await this.ctx.host.confirm(`Allow CodeScale AI to change files in "${root.label || root.path}"? It is not your active project.`, ['Allow for this request']);
            if (!ok) throw new Error(`User did not allow changes in ${root.label || root.path}.`);
            this.ctx.guard.setAccess(root.path, 'rw');
        }
        return abs;
    }

    async list_dir({ path: p }) {
        const { abs } = this.ctx.guard.resolve(p);
        const lines = [];
        const rec = async (dir, depth) => {
            let ents;
            try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
            for (const e of ents.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 200)) {
                if (['node_modules', '.git', '__pycache__', '.venv'].includes(e.name)) continue;
                lines.push('  '.repeat(depth) + e.name + (e.isDirectory() ? '/' : ''));
                if (e.isDirectory() && depth < 1) await rec(path.join(dir, e.name), depth + 1);
            }
        };
        await rec(abs, 0);
        const staged = [...this.ctx.changes.ops.keys()].filter(k => path.dirname(k) === abs).map(k => path.basename(k) + ' (staged)');
        return { entries: lines.join('\n') + (staged.length ? '\n' + staged.join('\n') : '') };
    }

    async read_file({ path: p, start_line, end_line }) {
        const { abs } = this.ctx.guard.resolve(p);
        if (isSensitive(abs)) return { error: 'This looks like a secrets file (.env, key). It is never read or sent to the model.' };
        const text = await this.ctx.changes.read(abs);
        if (text === null) return { error: 'File does not exist: ' + p };
        const scan = await this.ctx.host.scanSecrets(text);
        if (scan && scan.count > 0) return { error: `File contains possible secrets (${scan.findings.slice(0, 3).map(f => f.category).join(', ')}). It was not sent to the model.` };
        const lines = text.split('\n');
        const a = Math.max(1, start_line || 1), b = Math.min(lines.length, end_line || lines.length);
        let body = lines.slice(a - 1, b).map((l, i) => `${a + i}| ${l}`).join('\n');
        let truncated = false;
        if (body.length > MAX_READ) { body = body.slice(0, MAX_READ); truncated = true; }
        this.ctx.log('read ' + p);
        return { path: p, total_lines: lines.length, shown: `${a}-${b}`, truncated, content: body };
    }

    async search_code({ query, regex }) {
        const out = { symbols: this.ctx.index ? symbolSearch(this.ctx.index, query, 15) : [], matches: [] };
        let re;
        try { re = regex ? new RegExp(query, 'i') : null; } catch { return { error: 'Bad regex.' }; }
        const needle = String(query).toLowerCase();
        const root = this.ctx.guard.roots[0].path;
        const files = this.ctx.index ? Object.keys(this.ctx.index.files) : [];
        for (const rel of files) {
            if (out.matches.length >= 40) break;
            const abs = path.join(root, rel);
            if (isSensitive(abs) || (this.ctx.index.files[rel].size || 0) > 300000) continue;
            const text = await this.ctx.changes.read(abs);
            if (text === null) continue;
            const lines = text.split('\n');
            for (let i = 0; i < lines.length && out.matches.length < 40; i++) {
                if (re ? re.test(lines[i]) : lines[i].toLowerCase().includes(needle)) out.matches.push(`${rel}:${i + 1}: ${redact(lines[i].trim().slice(0, 160))}`);
            }
        }
        return out;
    }

    async write_file({ path: p, content }) {
        const abs = await this._writableRoot(p);
        const scan = await this.ctx.host.scanSecrets(String(content));
        if (scan && scan.count > 0) return { error: 'Content looks like it contains a secret. Use a placeholder or an environment variable instead.' };
        const existed = await this.ctx.changes.exists(abs);
        this.ctx.changes.stageWrite(abs, content);
        return { staged: existed ? 'replace' : 'create', path: p, bytes: Buffer.byteLength(content) };
    }

    async edit_file({ path: p, edits }) {
        const abs = await this._writableRoot(p);
        let text = await this.ctx.changes.read(abs);
        if (text === null) return { error: 'File does not exist. Use write_file to create it.' };
        if (!Array.isArray(edits) || !edits.length) return { error: 'edits must be a non-empty list.' };
        for (const [i, e] of edits.entries()) {
            const old = String(e.old ?? '');
            if (!old) return { error: `edit ${i + 1}: "old" is empty.` };
            const count = text.split(old).length - 1;
            if (count === 0) return { error: `edit ${i + 1}: "old" text not found. Re-read the file and copy it exactly.` };
            if (count > 1) return { error: `edit ${i + 1}: "old" matches ${count} places. Add more surrounding lines.` };
            text = text.replace(old, () => String(e.new ?? ''));
        }
        this.ctx.changes.stageWrite(abs, text);
        return { staged: 'modify', path: p, edits: edits.length };
    }

    async make_dir({ path: p }) { const abs = await this._writableRoot(p); this.ctx.changes.stageMkdir(abs); return { staged: 'mkdir', path: p }; }

    async delete_path({ path: p }) {
        const abs = await this._writableRoot(p);
        let st;
        try { st = await fs.promises.stat(abs); } catch { return { error: 'Does not exist.' }; }
        if (st.isDirectory()) return { error: 'Deleting folders is not supported. Delete files one by one.' };
        this.ctx.changes.stageDelete(abs);
        return { staged: 'delete', path: p };
    }

    async move_path({ from, to }) { await this._writableRoot(from); await this._writableRoot(to); await this.ctx.changes.stageMove(from, to); return { staged: 'move', from, to }; }

    async run_command({ command, cwd }) {
        const policy = checkCommand(command);
        if (!policy.allowed) return { error: policy.reason };
        const dir = cwd ? this.ctx.guard.resolve(cwd).abs : this.ctx.guard.roots[0].path;
        if (!this.ctx.approvedCommands.has(command)) {
            const ok = await this.ctx.host.confirm(`CodeScale AI wants to run this command:\n\n${command}\n\nin ${dir}`, ['Run command']);
            if (!ok) return { error: 'User declined to run the command.' };
            this.ctx.approvedCommands.add(command);
        }
        const r = await runShell(command, dir);
        this.ctx.log('ran ' + command);
        return { exit_code: r.code, output: r.out };
    }

    async run_codescale_tool({ tool, args }) {
        const t = this.ctx.host.uiTools && this.ctx.host.uiTools[tool];
        if (!t) return { error: 'Tool not available: ' + tool };
        const r = await t.run(args || {}, this.ctx);
        this.ctx.log('tool ' + tool);
        return { tool, ok: !!r.ok, result: redact(String(r.text || '')).slice(0, MAX_OUT), note: r.note };
    }

    async finish(a) { return { done: true, summary: String(a.summary || ''), verify: (a.verify_commands || []).map(String).slice(0, 5) }; }
}

module.exports = { ToolRunner, toolSchemas, runShell };
