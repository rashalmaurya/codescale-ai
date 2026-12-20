'use strict';
// Small JSON file store. Atomic writes (tmp file + rename), a write queue per
// name, and corrupt files are moved aside instead of crashing the agent.
const fs = require('fs');
const path = require('path');

const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

class JsonStore {
    constructor(dir) {
        this.dir = dir;
        this.cache = new Map();
        this.queues = new Map();
        fs.mkdirSync(dir, { recursive: true });
    }

    _file(name) {
        if (!/^[\w.-]+$/.test(name)) throw new Error('Bad store name: ' + name);
        return path.join(this.dir, name + '.json');
    }

    get(name, def = null) {
        if (this.cache.has(name)) return clone(this.cache.get(name));
        const file = this._file(name);
        let raw;
        try { raw = fs.readFileSync(file, 'utf8'); } catch { return def; }
        try {
            const value = JSON.parse(raw);
            this.cache.set(name, value);
            return clone(value);
        } catch {
            try { fs.renameSync(file, file + '.corrupt-' + Date.now()); } catch { /* ignore */ }
            return def;
        }
    }

    set(name, value) {
        this.cache.set(name, clone(value));
        const file = this._file(name);
        const text = JSON.stringify(value);
        const prev = this.queues.get(name) || Promise.resolve();
        const next = prev.catch(() => {}).then(async () => {
            const tmp = file + '.' + process.pid + '.tmp';
            await fs.promises.writeFile(tmp, text, 'utf8');
            await fs.promises.rename(tmp, file);
        });
        this.queues.set(name, next);
        return next;
    }

    async update(name, def, fn) {
        const cur = this.get(name, def);
        const out = fn(cur);
        const next = out === undefined ? cur : out;
        await this.set(name, next);
        return next;
    }

    async delete(name) {
        this.cache.delete(name);
        await this.flush();
        try { await fs.promises.unlink(this._file(name)); } catch { /* already gone */ }
    }

    list(prefix = '') {
        try {
            return fs.readdirSync(this.dir)
                .filter(f => f.endsWith('.json') && f.startsWith(prefix))
                .map(f => f.slice(0, -5));
        } catch { return []; }
    }

    async flush() {
        await Promise.all([...this.queues.values()].map(p => p.catch(() => {})));
    }
}

module.exports = { JsonStore };
