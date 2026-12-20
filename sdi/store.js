'use strict';
// Small JSON store in the extension's own storage folder. Nothing here touches the user's workspace.
const fs = require('fs');
const path = require('path');

class Store {
    constructor(dir) {
        this.dir = dir;
        this.file = path.join(dir, 'sdi-history.json');
    }
    _read() {
        try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return []; }
    }
    _write(items) {
        fs.mkdirSync(this.dir, { recursive: true });
        fs.writeFileSync(this.file, JSON.stringify(items.slice(0, 50)));
    }
    list() { return this._read().map(({ id, type, title, t }) => ({ id, type, title, t })); }
    get(id) { return this._read().find(x => x.id === id) || null; }
    add(type, title, text) {
        const items = this._read();
        items.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), type, title: String(title).slice(0, 80), text, t: new Date().toISOString() });
        this._write(items);
    }
    clear() { this._write([]); }
    backupDir() { const d = path.join(this.dir, 'sdi-backups'); fs.mkdirSync(d, { recursive: true }); return d; }
    previewDir() { const d = path.join(this.dir, 'sdi-preview'); fs.mkdirSync(d, { recursive: true }); return d; }
}

module.exports = { Store };
