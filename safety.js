'use strict';
// Path sandbox, sensitive-file rules, command policy and secret redaction.
const fs = require('fs');
const path = require('path');

const WIN = process.platform === 'win32';
const norm = p => (WIN ? p.toLowerCase() : p);

const SENSITIVE_NAME = [
    /^\.env(\..+)?$/i, /\.pem$/i, /\.key$/i, /\.p12$/i, /\.pfx$/i, /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
    /^\.npmrc$/i, /^\.pypirc$/i, /^\.netrc$/i, /^credentials(\..+)?$/i, /^secrets?(\..+)?$/i, /\.keystore$/i
];
const SENSITIVE_OK = /^\.env\.(example|sample|template|dist)$/i;

function isSensitive(p) {
    const base = path.basename(p);
    if (SENSITIVE_OK.test(base)) return false;
    return SENSITIVE_NAME.some(re => re.test(base));
}

const SECRET_PATTERNS = [
    /gsk_[A-Za-z0-9]{20,}/g,
    /sk-[A-Za-z0-9_-]{20,}/g,
    /gh[pousr]_[A-Za-z0-9]{30,}/g,
    /github_pat_[A-Za-z0-9_]{40,}/g,
    /AKIA[0-9A-Z]{16}/g,
    /xox[abprs]-[A-Za-z0-9-]{10,}/g,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    /(bearer\s+)[A-Za-z0-9._~+\/-]{20,}/gi
];

function redact(text) {
    let out = String(text || '');
    for (const re of SECRET_PATTERNS) out = out.replace(re, (m, g1) => (g1 ? g1 : '') + '[REDACTED]');
    return out;
}

function cleanEnv(env) {
    const out = {};
    for (const [k, v] of Object.entries(env || {})) {
        if (!/key|token|secret|passw|credential|auth/i.test(k)) out[k] = v;
    }
    return out;
}

const DENY_COMMAND = [
    /\brm\s+(-[a-z]*r[a-z]*f?|-[a-z]*f[a-z]*r)[a-z]*\s+(\/|~|\$HOME|\*)(\s|$)/i,
    /\bsudo\b/i, /\bmkfs\b/i, /\bdd\s+if=/i, /\bshutdown\b/i, /\breboot\b/i,
    /:\(\)\s*\{/, />\s*\/dev\/sd/i, /\bformat\s+[a-z]:/i, /\bdel\s+\/[sq]/i, /\brmdir\s+\/s/i,
    /\b(curl|wget)\b[^|;&]*\|\s*(sh|bash|zsh|powershell|pwsh)\b/i,
    /\bgit\s+push\b.*(--force|-f\b)/i, /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f)/i,
    /\bchmod\s+-R\s+777\s+\//i, /\breg\s+(add|delete)\b/i, /\bnpm\s+publish\b/i, /\bpip\s+upload\b/i
];

function checkCommand(cmd) {
    const c = String(cmd || '').trim();
    if (!c) return { allowed: false, reason: 'Empty command.' };
    if (c.length > 500) return { allowed: false, reason: 'Command is too long.' };
    for (const re of DENY_COMMAND) {
        if (re.test(c)) return { allowed: false, reason: 'Command blocked by safety policy.' };
    }
    return { allowed: true };
}

function within(root, target) {
    const rel = path.relative(norm(root), norm(target));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function realOfExistingAncestor(p) {
    let cur = p;
    const tail = [];
    for (;;) {
        try {
            return path.join(fs.realpathSync.native(cur), ...tail.reverse());
        } catch {
            const parent = path.dirname(cur);
            if (parent === cur) return p;
            tail.push(path.basename(cur));
            cur = parent;
        }
    }
}

// roots: [{ path, access: 'rw' | 'ro', label }]
class PathGuard {
    constructor(roots) {
        this.roots = roots.map(r => ({ ...r, path: realOfExistingAncestor(path.resolve(r.path)) }));
    }

    rootFor(abs) {
        const real = realOfExistingAncestor(abs);
        return this.roots.find(r => within(r.path, real)) || null;
    }

    // Accepts absolute paths or paths relative to the first (active) root.
    resolve(p, { write = false } = {}) {
        if (typeof p !== 'string' || !p.trim() || p.includes('\0')) throw new Error('Invalid path.');
        const abs = path.isAbsolute(p) ? path.resolve(p) : path.resolve(this.roots[0].path, p);
        const real = realOfExistingAncestor(abs);
        const root = this.roots.find(r => within(r.path, real));
        if (!root) throw new Error(`Path is outside the allowed projects: ${p}`);
        if (write) {
            if (root.access !== 'rw') throw new Error(`Project "${root.label || root.path}" is read-only for this request.`);
            const rel = path.relative(root.path, real).split(path.sep);
            if (rel.includes('.git')) throw new Error('Writing inside .git is not allowed.');
            if (isSensitive(real)) throw new Error('Writing secret files (.env, keys) is not allowed.');
        }
        return { abs: real === abs ? abs : real, root };
    }
}

module.exports = { PathGuard, isSensitive, redact, cleanEnv, checkCommand, within };
