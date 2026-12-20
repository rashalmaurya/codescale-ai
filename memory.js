'use strict';
// Four memory scopes: global, workspace, project, conversation.
// Items are stored on disk and retrieved with BM25 scoring, so only the few
// relevant memories go to the model, never the whole history.
const crypto = require('crypto');

const STOP = new Set('a an the and or but if then is are was were be been to of in on at for from with by as it its this that these those i you we they he she my your our me do does did can could should would will just please also not no yes so than into about over under up down out how what when where which who why make create add'.split(' '));

function stem(w) {
    return w.replace(/(ing|edly|ed|es|s)$/i, m => (w.length - m.length >= 3 ? '' : m));
}

function tokenize(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .split(/[^a-z0-9_]+/i)
        .map(w => w.toLowerCase())
        .filter(w => w.length > 1 && !STOP.has(w))
        .map(stem);
}

const hash = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const normText = t => String(t).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function jaccard(a, b) {
    const A = new Set(tokenize(a)), B = new Set(tokenize(b));
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const x of A) if (B.has(x)) inter++;
    return inter / (A.size + B.size - inter);
}

const MAX_ITEMS = 400;
const MAX_TEXT = 600;

class Memory {
    constructor(store) {
        this.store = store;
    }

    // scope: 'global' | 'workspace' | 'project' | 'conversation'; key identifies the workspace/project/conversation.
    _name(scope, key) {
        if (scope === 'global') return 'mem-global';
        if (!key) throw new Error('Memory scope "' + scope + '" needs a key.');
        const prefix = { workspace: 'mem-ws-', project: 'mem-proj-', conversation: 'mem-conv-' }[scope];
        if (!prefix) throw new Error('Unknown memory scope: ' + scope);
        return prefix + hash(key);
    }

    list(scope, key) {
        return this.store.get(this._name(scope, key), []) || [];
    }

    async add({ scope, key, kind = 'fact', text, tags = [], pinned = false, source = 'user' }) {
        text = String(text || '').trim().slice(0, MAX_TEXT);
        if (!text) return null;
        const name = this._name(scope, key);
        let saved = null;
        await this.store.update(name, [], items => {
            const n = normText(text);
            const dup = items.find(i => normText(i.text) === n || jaccard(i.text, text) >= 0.85);
            const now = Date.now();
            if (dup) {
                dup.updated = now;
                dup.weight = (dup.weight || 1) + 1;
                dup.pinned = dup.pinned || pinned;
                if (n.length > normText(dup.text).length) dup.text = text;
                saved = dup;
            } else {
                saved = { id: hash(now + text + Math.random()), kind, text, tags, pinned, source, created: now, updated: now, weight: 1 };
                items.push(saved);
            }
            if (items.length > MAX_ITEMS) {
                items.sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.weight + b.updated / 1e13) - (a.weight + a.updated / 1e13));
                items.length = MAX_ITEMS;
            }
            return items;
        });
        return saved;
    }

    async remove(scope, key, idOrText) {
        const name = this._name(scope, key);
        let removed = 0;
        const q = normText(idOrText);
        await this.store.update(name, [], items => {
            const keep = items.filter(i => !(i.id === idOrText || (q.length > 3 && normText(i.text).includes(q))));
            removed = items.length - keep.length;
            return keep;
        });
        return removed;
    }

    async clear(scope, key) {
        await this.store.set(this._name(scope, key), []);
    }

    // sources: [{ scope, key, label }]. Pinned instructions/preferences always come first.
    retrieve(query, sources, { k = 8, maxChars = 2400 } = {}) {
        const docs = [];
        for (const src of sources) {
            if (src.scope !== 'global' && !src.key) continue;
            for (const item of this.list(src.scope, src.key)) docs.push({ item, src });
        }
        if (!docs.length) return [];

        const q = tokenize(query);
        const toks = docs.map(d => tokenize(d.item.text + ' ' + (d.item.tags || []).join(' ')));
        const df = new Map();
        toks.forEach(t => new Set(t).forEach(w => df.set(w, (df.get(w) || 0) + 1)));
        const avg = toks.reduce((s, t) => s + t.length, 0) / toks.length || 1;
        const N = docs.length;
        const now = Date.now();

        const scored = docs.map((d, i) => {
            const tf = new Map();
            toks[i].forEach(w => tf.set(w, (tf.get(w) || 0) + 1));
            let bm = 0;
            for (const w of new Set(q)) {
                const f = tf.get(w) || 0;
                if (!f) continue;
                const idf = Math.log(1 + (N - (df.get(w) || 0) + 0.5) / ((df.get(w) || 0) + 0.5));
                bm += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * toks[i].length / avg));
            }
            const ageDays = (now - (d.item.updated || now)) / 864e5;
            const recency = 0.3 / (1 + ageDays / 30);
            const standing = (d.item.kind === 'instruction' || d.item.kind === 'preference') ? 0.6 : 0;
            return { ...d, bm, score: bm + recency + standing + Math.min(0.4, (d.item.weight || 1) * 0.05) };
        });

        const out = [];
        let used = 0;
        const take = s => {
            const len = s.item.text.length + 12;
            if (used + len > maxChars) return false;
            used += len;
            out.push({ ...s.item, scope: s.src.scope, label: s.src.label || s.src.scope });
            return true;
        };
        const seen = new Set();
        // 1. Pinned standing rules (always apply).
        for (const s of scored.filter(s => s.item.pinned && (s.item.kind === 'instruction' || s.item.kind === 'preference')).sort((a, b) => b.score - a.score)) {
            if (take(s)) seen.add(s.item.id);
        }
        // 2. Relevant memories.
        for (const s of scored.filter(s => !seen.has(s.item.id) && (s.bm > 0 || s.item.pinned)).sort((a, b) => b.score - a.score)) {
            if (out.length >= k + seen.size) break;
            take(s);
        }
        return out;
    }

    format(items) {
        if (!items.length) return '';
        return items.map(i => `- [${i.label}/${i.kind}] ${i.text}`).join('\n');
    }
}

// ---- turning chat text into memories (explicit statements only) ----------
const RULES = [
    { re: /\b(?:remember|keep in mind|note that|don'?t forget)\b[:,]?\s+(.{4,400})/i, kind: 'fact', pinned: true },
    { re: /\b((?:always|never|from now on|going forward|make sure (?:to|you)|do not ever|don'?t ever)\b.{4,400})/i, kind: 'instruction', pinned: true },
    { re: /\b((?:i|we) (?:prefer|like to use|want to use|don'?t like|do not like|hate|avoid)\b.{3,300})/i, kind: 'preference', pinned: true },
    { re: /\b((?:we|i|let'?s) (?:decided|chose|will use|are using|went with|settled on)\b.{3,300})/i, kind: 'decision', pinned: false },
    { re: /\b(use\s+\S+\s+(?:instead of|rather than)\s+\S+.{0,200})/i, kind: 'decision', pinned: false }
];

function inferScope(text, kind) {
    if (/\b(for|in|on) this (project|repo|repository|codebase|app)\b/i.test(text)) return 'project';
    if (/\b(in|for) this workspace\b/i.test(text)) return 'workspace';
    if (/\b(everywhere|in all (my )?projects|globally|for all projects|in every project)\b/i.test(text)) return 'global';
    return kind === 'preference' ? 'global' : 'project';
}

function extractMemories(userText) {
    const text = String(userText || '');
    if (text.length > 4000) return [];
    const found = [];
    const seen = new Set();
    for (const sentence of text.split(/(?<=[.!?\n])\s+/)) {
        for (const rule of RULES) {
            const m = sentence.match(rule.re);
            if (!m) continue;
            const body = m[1].trim().replace(/\s+/g, ' ');
            const key = normText(body);
            if (seen.has(key)) break;
            seen.add(key);
            found.push({ kind: rule.kind, text: rule.kind === 'fact' || rule.kind === 'decision' ? body : body[0].toUpperCase() + body.slice(1), pinned: rule.pinned, scope: inferScope(sentence, rule.kind) });
            break;
        }
    }
    return found;
}

// ---- conversations ---------------------------------------------------------
class Conversations {
    constructor(store) { this.store = store; }

    index() { return this.store.get('conv-index', { items: [], active: {} }); }

    async create(workspaceKey, title = 'New chat') {
        const id = 'c' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
        await this.store.update('conv-index', { items: [], active: {} }, idx => {
            idx.items.unshift({ id, workspaceKey, title, created: Date.now(), updated: Date.now() });
            idx.items = idx.items.slice(0, 200);
            idx.active[hash(workspaceKey)] = id;
        });
        await this.store.set('conv-' + id, { id, summary: '', summarizedTurns: 0, turns: [] });
        return id;
    }

    active(workspaceKey) {
        const idx = this.index();
        const id = idx.active[hash(workspaceKey)];
        return id && idx.items.some(i => i.id === id) ? id : null;
    }

    async ensure(workspaceKey) {
        return this.active(workspaceKey) || this.create(workspaceKey);
    }

    get(id) { return this.store.get('conv-' + id, { id, summary: '', summarizedTurns: 0, turns: [] }); }

    async append(id, role, text, extra = {}) {
        await this.store.update('conv-' + id, { id, summary: '', summarizedTurns: 0, turns: [] }, c => {
            c.turns.push({ role, text: String(text).slice(0, 20000), t: Date.now(), ...extra });
            if (c.turns.length > 400) {
                const drop = c.turns.length - 400;
                c.turns.splice(0, drop);
                c.summarizedTurns = Math.max(0, c.summarizedTurns - drop);
            }
        });
        await this.store.update('conv-index', { items: [], active: {} }, idx => {
            const it = idx.items.find(i => i.id === id);
            if (it) {
                it.updated = Date.now();
                if (it.title === 'New chat' && role === 'user') it.title = String(text).replace(/\s+/g, ' ').slice(0, 60);
            }
        });
    }

    // Summary + the newest turns that fit the budget. Older turns are folded into the summary.
    window(id, { maxChars = 6000, keepRecent = 6 } = {}) {
        const c = this.get(id);
        const recent = [];
        let used = 0;
        for (let i = c.turns.length - 1; i >= 0 && recent.length < 40; i--) {
            const t = c.turns[i];
            const len = Math.min(t.text.length, 1500) + 10;
            if (used + len > maxChars && recent.length >= 2) break;
            used += len;
            recent.unshift({ role: t.role, text: t.text.length > 1500 ? t.text.slice(0, 1500) + ' …[cut]' : t.text });
        }
        return { summary: c.summary, recent, unsummarized: c.turns.length - c.summarizedTurns, keepRecent };
    }

    needsSummary(id, { threshold = 9000, keepRecent = 6 } = {}) {
        const c = this.get(id);
        const pending = c.turns.slice(c.summarizedTurns, Math.max(c.summarizedTurns, c.turns.length - keepRecent));
        const chars = pending.reduce((s, t) => s + t.text.length, 0);
        return chars >= threshold ? pending : null;
    }

    async setSummary(id, summary, foldedCount) {
        await this.store.update('conv-' + id, { id, summary: '', summarizedTurns: 0, turns: [] }, c => {
            c.summary = String(summary).slice(0, 4000);
            c.summarizedTurns = Math.min(c.turns.length, c.summarizedTurns + foldedCount);
        });
    }
}

module.exports = { Memory, Conversations, extractMemories, tokenize, hash, jaccard };
