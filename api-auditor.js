'use strict';
/*
 * CodeScale API Security Auditor (messages start with "aud").
 *
 * What it does
 *  - Finds API keys and other credentials in the chosen target (file, folder or
 *    project), in Git history and, if the user picks repos, in connected GitHub repos.
 *  - Tracks WHERE each key is stored and WHERE it is used (variable names, .env
 *    files, source lines), when it was first seen in Git, and whether it was pushed.
 *  - Flags exposed or insecure credentials and gives provider-specific advice to
 *    secure, revoke or rotate.
 *  - Optional "Check with provider" (one click, per key) asks GitHub, OpenAI,
 *    Groq, Anthropic or Hugging Face if the key still works. That is the only
 *    time a key value leaves this computer, and only to its own provider.
 *
 * Safety rules
 *  - Raw key values are never stored, logged, sent to the web view or exported.
 *    Only a masked preview and a SHA-256 fingerprint are kept. The raw value stays
 *    in memory for the current session so "Check with provider" can work.
 *  - The inventory is saved in the signed-in user's own storage folder.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FILES = 4000;
const MAX_GIT_COMMITS = 3000;
const MAX_GIT_BYTES = 60 * 1024 * 1024;
const GH_MAX_FILES_PER_REPO = 250;
const GH_MAX_COMMITS_PER_REPO = 25;
const STALE_DAYS = 90;

const SKIP_DIRS = new Set([
    'node_modules', '.git', '.hg', '.svn', '.venv', 'venv', '__pycache__', 'dist', 'build', 'out',
    '.next', '.nuxt', 'target', 'vendor', 'coverage', '.idea', '.vscode-test', '.gradle', 'bower_components'
]);
const SKIP_EXT = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.pdf', '.zip', '.gz', '.tar', '.7z', '.rar',
    '.exe', '.dll', '.so', '.dylib', '.bin', '.class', '.jar', '.woff', '.woff2', '.ttf', '.eot', '.mp3',
    '.mp4', '.mov', '.avi', '.webm', '.wasm', '.pyc', '.lock', '.map', '.min.js', '.svg', '.psd', '.sqlite', '.db'
]);

// ---------------------------------------------------------------------------
// Providers: how to recognise a key, and what to do when it leaks.
// ---------------------------------------------------------------------------

const PROVIDERS = {
    openai: { name: 'OpenAI', revoke: 'https://platform.openai.com/api-keys', rotate: 'Create a new key in the OpenAI dashboard, update your app, then delete the old key.', checkable: true },
    anthropic: { name: 'Anthropic', revoke: 'https://console.anthropic.com/settings/keys', rotate: 'Create a new key in the Anthropic Console, update your app, then delete the old key.', checkable: true },
    groq: { name: 'Groq', revoke: 'https://console.groq.com/keys', rotate: 'Create a new key in the Groq Console, update your app, then delete the old key.', checkable: true },
    github: { name: 'GitHub', revoke: 'https://github.com/settings/tokens', rotate: 'Regenerate or delete the token in GitHub settings, then create a new one with the smallest scopes you need.', checkable: true },
    huggingface: { name: 'Hugging Face', revoke: 'https://huggingface.co/settings/tokens', rotate: 'Delete the token in Hugging Face settings and create a new one.', checkable: true },
    aws: { name: 'AWS', revoke: 'https://console.aws.amazon.com/iam/home#/security_credentials', rotate: 'In IAM, make the access key inactive, create a new one, update your app, then delete the old key. Check CloudTrail for use you do not recognise.', checkable: false },
    google: { name: 'Google Cloud', revoke: 'https://console.cloud.google.com/apis/credentials', rotate: 'Regenerate the key in Credentials and add application and API restrictions to the new one.', checkable: false },
    stripe: { name: 'Stripe', revoke: 'https://dashboard.stripe.com/apikeys', rotate: 'Roll the key in the Stripe dashboard. Live secret keys can move money, so do this first.', checkable: false },
    slack: { name: 'Slack', revoke: 'https://api.slack.com/apps', rotate: 'Revoke or regenerate the token in your Slack app settings.', checkable: false },
    sendgrid: { name: 'SendGrid', revoke: 'https://app.sendgrid.com/settings/api_keys', rotate: 'Delete the key in SendGrid and create a new one with restricted access.', checkable: false },
    twilio: { name: 'Twilio', revoke: 'https://console.twilio.com/us1/account/keys-credentials/api-keys', rotate: 'Delete the API key in the Twilio console and create a new one.', checkable: false },
    npm: { name: 'npm', revoke: 'https://www.npmjs.com/settings/~/tokens', rotate: 'Revoke the token on npmjs.com and create a new granular token.', checkable: false },
    mailgun: { name: 'Mailgun', revoke: 'https://app.mailgun.com/settings/api_security', rotate: 'Regenerate the key in Mailgun API security.', checkable: false },
    telegram: { name: 'Telegram bot', revoke: 'https://t.me/BotFather', rotate: 'Send /revoke to BotFather to get a new bot token.', checkable: false },
    privatekey: { name: 'Private key', revoke: '', rotate: 'Generate a new key pair, install the new public key everywhere the old one was trusted, then delete the old pair.', checkable: false },
    dburl: { name: 'Database password', revoke: '', rotate: 'Change the database password and update the connection string in your secret store.', checkable: false },
    generic: { name: 'Unknown provider', revoke: '', rotate: 'Find the service that issued this value, revoke it there and create a new one.', checkable: false }
};

// Order matters: specific patterns first. "min" is the shortest believable length.
const PATTERNS = [
    { id: 'anthropic', re: /\bsk-ant-(?:api\d{2}-)?[A-Za-z0-9_\-]{30,}/g, label: 'Anthropic API key', live: true },
    { id: 'openai', re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_\-]{32,}(?![A-Za-z0-9_\-])/g, label: 'OpenAI API key', live: true },
    { id: 'groq', re: /\bgsk_[A-Za-z0-9]{40,}/g, label: 'Groq API key', live: true },
    { id: 'github', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{50,}/g, label: 'GitHub token', live: true },
    { id: 'huggingface', re: /\bhf_[A-Za-z0-9]{30,}/g, label: 'Hugging Face token', live: true },
    { id: 'aws', re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, label: 'AWS access key ID', live: true },
    { id: 'google', re: /\bAIza[0-9A-Za-z_\-]{35}\b/g, label: 'Google API key', live: true },
    { id: 'stripe', re: /\b(?:sk|rk)_(live|test)_[A-Za-z0-9]{16,}/g, label: 'Stripe secret key', live: 'stripe' },
    { id: 'slack', re: /\bxox[abprs]-[A-Za-z0-9\-]{10,}/g, label: 'Slack token', live: true },
    { id: 'sendgrid', re: /\bSG\.[A-Za-z0-9_\-]{16,}\.[A-Za-z0-9_\-]{16,}/g, label: 'SendGrid API key', live: true },
    { id: 'twilio', re: /\bSK[0-9a-fA-F]{32}\b/g, label: 'Twilio API key', live: true },
    { id: 'npm', re: /\bnpm_[A-Za-z0-9]{36}\b/g, label: 'npm token', live: true },
    { id: 'mailgun', re: /\bkey-[0-9a-f]{32}\b/g, label: 'Mailgun API key', live: true },
    { id: 'telegram', re: /\b\d{8,10}:AA[A-Za-z0-9_\-]{33}\b/g, label: 'Telegram bot token', live: true },
    { id: 'privatekey', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----/g, label: 'Private key', live: true, whole: true },
    { id: 'dburl', re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:@\/'"]+:([^\s@'"]{4,})@[^\s'"]+/g, label: 'Database URL with password', live: true, group: 1 }
];

const NAME_HINT = /(api[_\-]?key|apikey|secret|token|passwd|password|pwd|auth[_\-]?key|access[_\-]?key|private[_\-]?key|client[_\-]?secret|bearer)/i;
const ASSIGN = /([A-Za-z_][A-Za-z0-9_\-.]*)\s*(?::|=|=>)\s*(?:r?['"`])?([A-Za-z0-9_\-\/+=.~!@#$%^&*]{16,})(?:['"`])?/;
const PLACEHOLDER = /(example|sample|your[_\-]?|<[^>]+>|\$\{|\{\{|changeme|change_me|xxxx|\*\*\*|placeholder|dummy|fake|test[_\-]?key|todo|process\.env|os\.environ|getenv|import\.meta|secrets\.|redacted|\.\.\.\.)/i;

const USE_PATTERNS = [
    /process\.env\.([A-Z][A-Z0-9_]{2,})/g,
    /process\.env\[\s*['"]([A-Z][A-Z0-9_]{2,})['"]\s*\]/g,
    /import\.meta\.env\.([A-Z][A-Z0-9_]{2,})/g,
    /os\.environ(?:\.get)?\(\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g,
    /os\.environ\[\s*['"]([A-Z][A-Z0-9_]{2,})['"]\s*\]/g,
    /(?:os\.)?getenv\(\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g,
    /System\.getenv\(\s*"([A-Z][A-Z0-9_]{2,})"/g,
    /\$\{([A-Z][A-Z0-9_]{2,})\}/g,
    /\bENV\[\s*['"]([A-Z][A-Z0-9_]{2,})['"]\s*\]/g
];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function shannon(s) {
    if (!s) return 0;
    const freq = new Map();
    for (const ch of s) freq.set(ch, (freq.get(ch) || 0) + 1);
    let h = 0;
    for (const n of freq.values()) { const p = n / s.length; h -= p * Math.log2(p); }
    return h;
}

function fingerprint(value) {
    return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
}

function mask(value, providerId) {
    const v = String(value);
    if (providerId === 'privatekey') return '-----BEGIN PRIVATE KEY----- (hidden)';
    if (v.length <= 8) return v.slice(0, 1) + '\u2026' + '(' + v.length + ' chars)';
    const head = Math.min(6, Math.floor(v.length / 5));
    return v.slice(0, head) + '\u2026' + v.slice(-4);
}

function errText(e) { return e && e.message ? e.message : String(e); }

function isTextExt(file) {
    const lower = file.toLowerCase();
    for (const e of SKIP_EXT) if (lower.endsWith(e)) return false;
    return true;
}

function looksBinary(buf) {
    const n = Math.min(buf.length, 4000);
    for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
    return false;
}

function fileKind(rel) {
    const base = path.basename(rel).toLowerCase();
    if (base === '.env' || base.startsWith('.env.')) return 'env';
    if (/\.(env|ini|cfg|conf|toml|ya?ml|properties|json)$/.test(base)) return 'config';
    if (/\.(html?|jsx|tsx|vue|svelte)$/.test(base)) return 'frontend';
    if (/(^|\/)(test|tests|spec|__tests__|fixtures?)\//i.test(rel.replace(/\\/g, '/')) || /\.(test|spec)\./.test(base)) return 'test';
    if (/\.(md|txt|rst)$/.test(base)) return 'docs';
    if (/\.(log)$/.test(base)) return 'log';
    return 'source';
}

function daysSince(iso) {
    const t = Date.parse(iso);
    if (!t) return null;
    return Math.floor((Date.now() - t) / 86400000);
}

// ---------------------------------------------------------------------------
// Line scanner: returns raw candidate secrets found in one line of text.
// ---------------------------------------------------------------------------

function scanLine(line) {
    const out = [];
    if (!line || line.length > 2000) return out;
    const taken = [];
    const overlaps = (a, b) => taken.some(t => a < t[1] && b > t[0]);

    for (const p of PATTERNS) {
        p.re.lastIndex = 0;
        let m;
        while ((m = p.re.exec(line))) {
            let value = m[0];
            let start = m.index;
            if (p.group && m[p.group]) { value = m[p.group]; start = m.index + m[0].indexOf(value); }
            if (PLACEHOLDER.test(value)) continue;
            if (!p.whole && shannon(value) < 3.0 && p.id !== 'aws') continue;
            if (p.id === 'dburl' && /^(password|pass|pwd|secret|root|admin|\*+)$/i.test(value)) continue;
            const end = start + value.length;
            if (overlaps(start, end)) continue;
            taken.push([start, end]);
            let isLive = p.live === true;
            let label = p.label;
            if (p.id === 'stripe') { const live = /_live_/.test(value); isLive = live; label = live ? 'Stripe live secret key' : 'Stripe test secret key'; }
            out.push({ provider: p.id, label, value, live: isLive, confidence: 'high', varName: nameBefore(line, p.group ? m.index : start) });
        }
    }

    const a = ASSIGN.exec(line);
    if (a && NAME_HINT.test(a[1])) {
        const value = a[2];
        const start = line.indexOf(value, a.index);
        const end = start + value.length;
        if (!overlaps(start, end) && !PLACEHOLDER.test(value) && !PLACEHOLDER.test(line.slice(a.index, a.index + a[0].length)) && shannon(value) >= 3.3 && /[A-Za-z]/.test(value) && /[0-9]/.test(value)) {
            out.push({ provider: 'generic', label: 'Possible secret in "' + a[1].slice(0, 40) + '"', value, live: false, confidence: 'medium', varName: a[1] });
        }
    }
    return out;
}

function nameBefore(line, index) {
    const head = line.slice(0, index);
    const m = /([A-Za-z_][A-Za-z0-9_\-.]*)\s*(?::|=|=>)\s*(?:r?['"`])?$/.exec(head);
    return m ? m[1] : '';
}

function usesIn(text) {
    const names = [];
    for (const re of USE_PATTERNS) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(text))) names.push({ name: m[1], index: m.index });
    }
    return names;
}

function lineOf(text, index) {
    let n = 1;
    for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
    return n;
}

// ---------------------------------------------------------------------------
// Findings store (grouped by fingerprint, never keeps raw values on disk)
// ---------------------------------------------------------------------------

class Findings {
    constructor() { this.map = new Map(); this.uses = new Map(); this.raw = new Map(); }

    add(hit, loc) {
        const id = fingerprint(hit.value);
        let f = this.map.get(id);
        if (!f) {
            f = {
                id, provider: hit.provider, label: hit.label, masked: mask(hit.value, hit.provider), live: hit.live,
                confidence: hit.confidence, varNames: new Set(), locations: [], history: [], remotes: []
            };
            this.map.set(id, f);
            this.raw.set(id, hit.value);
        }
        if (hit.varName) f.varNames.add(hit.varName);
        if (hit.confidence === 'high') f.confidence = 'high';
        if (loc) {
            const key = [loc.source, loc.repo || '', loc.file, loc.line, loc.commit || ''].join('|');
            const list = loc.source === 'git' ? f.history : loc.source === 'github' || loc.source === 'github-history' ? f.remotes : f.locations;
            if (!list.some(x => x._k === key)) list.push(Object.assign({ _k: key }, loc));
        }
        return f;
    }

    addUse(name, loc) {
        if (!this.uses.has(name)) this.uses.set(name, []);
        const list = this.uses.get(name);
        const key = loc.file + ':' + loc.line;
        if (list.length < 60 && !list.some(x => x.file + ':' + x.line === key)) list.push(loc);
    }
}

// ---------------------------------------------------------------------------
// Risk rules
// ---------------------------------------------------------------------------

const SEV_ORDER = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

function assess(f, ctx) {
    const issues = [];
    const add = (sev, text) => issues.push({ sev, text });
    const prov = PROVIDERS[f.provider] || PROVIDERS.generic;
    const work = f.locations;
    const inFrontend = work.some(l => l.kind === 'frontend');
    const trackedHit = work.find(l => l.tracked === true && l.kind !== 'env');
    const envTracked = work.find(l => l.kind === 'env' && l.tracked === true);
    const envNotIgnored = work.find(l => l.kind === 'env' && l.ignored === false && l.tracked !== true && ctx.isGit);
    const hardcoded = work.filter(l => l.kind === 'source' || l.kind === 'frontend');
    const pushed = f.history.some(h => h.pushed === true);
    const onlyInHistory = work.length === 0 && f.history.length > 0;
    const publicRemote = f.remotes.some(r => r.visibility === 'public');
    const privateRemote = f.remotes.some(r => r.visibility === 'private');

    if (publicRemote) add('critical', 'Found in a PUBLIC GitHub repository. Treat it as stolen: bots scan public repos within minutes.');
    if (pushed && !publicRemote) add('high', 'This key was committed and pushed to a remote. Anyone with access to that repository can read it.');
    if (f.history.length && !pushed) add('high', 'This key is in your Git history. Deleting the file does not remove it from older commits.');
    if (onlyInHistory) add('medium', 'Not in your files any more, but still readable in Git history.');
    if (inFrontend) add('critical', 'Used in front-end code (HTML, JSX, Vue). Anyone who opens the page can read it.');
    if (envTracked) add('critical', 'Stored in a .env file that Git tracks. .env files must never be committed.');
    if (trackedHit) add('high', 'Hard-coded in a file that Git tracks (' + trackedHit.file + ').');
    if (envNotIgnored) add('high', 'Stored in ' + envNotIgnored.file + ' which is not in .gitignore. One careless commit will leak it.');
    if (hardcoded.length && !trackedHit && !inFrontend) add('medium', 'Hard-coded in source (' + hardcoded[0].file + '). Move it to an environment variable or secret manager.');
    if (f.live && (f.provider === 'stripe') && /live/i.test(f.label)) add('critical', 'This is a LIVE Stripe key. It can move real money.');
    if (f.provider === 'privatekey') add('high', 'A private key is stored in plain text.');
    if (f.provider === 'dburl') add('high', 'A database password is written inside a connection string.');
    if (f.remotes.length && privateRemote && !publicRemote) add('medium', 'Found in a private GitHub repository. Anyone with repo access can read it.');
    if (work.length + f.history.length + f.remotes.length > 2) add('low', 'The same key is stored in ' + (work.length + f.history.length + f.remotes.length) + ' places. More copies means more to clean up.');
    if (f.firstSeen) {
        const d = daysSince(f.firstSeen);
        if (d !== null && d > STALE_DAYS) add('low', 'First seen ' + d + ' days ago. Long-lived keys should be rotated regularly.');
    }
    if (f.confidence === 'medium' && f.provider === 'generic') add('info', 'Looks like a secret from its name and shape, but the provider is unknown.');
    if (f.check && f.check.status === 'valid') add('critical', 'Checked with the provider: this key still WORKS. Revoke it now.');
    if (f.check && f.check.status === 'invalid') add('info', 'Checked with the provider: this key no longer works (already revoked or expired).');
    if (f.check && f.check.status === 'valid' && f.check.scopes) add('high', 'Token scopes: ' + f.check.scopes + '. Reduce them when you create the replacement.');

    let sev = 'info';
    for (const i of issues) if (SEV_ORDER[i.sev] > SEV_ORDER[sev]) sev = i.sev;
    if (f.check && f.check.status === 'invalid' && SEV_ORDER[sev] > SEV_ORDER.medium) sev = 'medium';
    if (f.confidence === 'medium' && SEV_ORDER[sev] > SEV_ORDER.high) sev = 'high';
    issues.sort((a, b) => SEV_ORDER[b.sev] - SEV_ORDER[a.sev]);
    return { severity: sev, issues, provider: prov };
}

function actions(f, a, ctx) {
    const prov = a.provider;
    const steps = [];
    const dead = f.check && f.check.status === 'invalid';
    if (!dead) {
        steps.push({ t: 'Revoke the exposed key now', d: prov.revoke ? 'Open ' + prov.name + ' and delete or disable it: ' + prov.revoke : 'Revoke it where it was issued.' });
        steps.push({ t: 'Create a replacement', d: prov.rotate });
    } else {
        steps.push({ t: 'Confirm it is gone', d: 'The provider says this key no longer works. Make sure nothing still depends on it.' });
    }
    const name = f.varNames.size ? Array.from(f.varNames)[0] : (f.provider.toUpperCase() + '_API_KEY');
    const envName = /^[A-Z][A-Z0-9_]*$/.test(name) ? name : name.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
    steps.push({ t: 'Keep the new key out of code', d: 'Put it in a .env file (never committed) as ' + envName + '=..., and read it with process.env.' + envName + ' or os.getenv("' + envName + '"). On servers, use a secret manager.' });
    if (f.locations.some(l => l.kind === 'env' && l.ignored === false)) steps.push({ t: 'Ignore .env files', d: 'Add .env to .gitignore (the Add to .gitignore button does this for you).' });
    if (f.history.length || f.remotes.some(r => r.source === 'github-history')) steps.push({ t: 'Clean Git history', d: 'Rotating is what protects you. To also erase it from history use git filter-repo --replace-text, then force-push and ask collaborators to re-clone.' });
    steps.push({ t: 'Block it next time', d: 'Add a pre-commit secret scan and turn on GitHub secret scanning and push protection for the repository.' });
    return steps;
}

// ---------------------------------------------------------------------------
// Git helpers
// ---------------------------------------------------------------------------

function git(cwd, args, opts) {
    return new Promise((resolve, reject) => {
        cp.execFile('git', args, Object.assign({ cwd, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, opts || {}), (err, stdout) => {
            if (err) reject(err); else resolve(String(stdout));
        });
    });
}

async function gitRoot(dir) {
    try { return (await git(dir, ['rev-parse', '--show-toplevel'])).trim(); } catch { return null; }
}

async function gitIsIgnored(root, rel) {
    try { await git(root, ['check-ignore', '-q', '--', rel]); return true; } catch (e) { return e && e.code === 1 ? false : null; }
}

async function gitIsTracked(root, rel) {
    try { await git(root, ['ls-files', '--error-unmatch', '--', rel]); return true; } catch (e) { return e && e.code === 1 ? false : null; }
}

async function gitPushed(root, hash) {
    try {
        const out = (await git(root, ['branch', '-r', '--contains', hash])).trim();
        return out.length > 0;
    } catch { return null; }
}

// Streams `git log -p` and calls onHit for every added line that holds a secret.
function scanGitHistory(root, onHit, shouldStop) {
    return new Promise(resolve => {
        const args = ['log', '--all', '-p', '-U0', '--no-color', '--no-ext-diff', '--diff-filter=AM', '-n', String(MAX_GIT_COMMITS),
            '--format=@@COMMIT\x01%H\x01%aI\x01%ae'];
        const child = cp.spawn('git', args, { cwd: root, windowsHide: true });
        let buf = '';
        let bytes = 0;
        let commit = null;
        let file = '';
        let commits = 0;
        let ok = true;
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            bytes += chunk.length;
            if (bytes > MAX_GIT_BYTES || (shouldStop && shouldStop())) { ok = false; try { child.kill(); } catch { /* done */ } return; }
            buf += chunk;
            let idx;
            while ((idx = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, idx).replace(/\r$/, '');
                buf = buf.slice(idx + 1);
                if (line.startsWith('@@COMMIT\x01')) {
                    const p = line.split('\x01');
                    commit = { hash: p[1], date: p[2], author: p[3] };
                    commits++;
                } else if (line.startsWith('+++ ')) {
                    file = line.startsWith('+++ b/') ? line.slice(6) : '';
                } else if (line.startsWith('+') && commit && file && isTextExt(file)) {
                    const text = line.slice(1);
                    if (text.length > 2000) continue;
                    for (const hit of scanLine(text)) onHit(hit, { commit, file });
                }
            }
        });
        child.on('error', () => resolve({ commits, ok: false }));
        child.on('close', () => resolve({ commits, ok }));
    });
}

// ---------------------------------------------------------------------------
// GitHub helpers (read-only API calls with the token the user already added)
// ---------------------------------------------------------------------------

async function ghFetch(token, url, accept) {
    const res = await fetch(url, {
        headers: {
            'Authorization': 'Bearer ' + token,
            'Accept': accept || 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'CodeScale-AI-Auditor'
        }
    });
    if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') throw new Error('GitHub rate limit reached. Try again later.');
    return res;
}

// ---------------------------------------------------------------------------
// Provider checks (explicit, one key at a time)
// ---------------------------------------------------------------------------

async function checkWithProvider(provider, value) {
    const timeout = AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined;
    const get = (url, headers) => fetch(url, { headers: Object.assign({ 'User-Agent': 'CodeScale-AI-Auditor' }, headers), signal: timeout });
    try {
        if (provider === 'github') {
            const r = await get('https://api.github.com/user', { 'Authorization': 'Bearer ' + value, 'Accept': 'application/vnd.github+json' });
            if (r.status === 401) return { status: 'invalid', note: 'GitHub says this token is not valid (revoked, expired or wrong).' };
            if (r.ok) {
                const j = await r.json().catch(() => ({}));
                const exp = r.headers.get('github-authentication-token-expiration') || '';
                return { status: 'valid', account: j.login || '', scopes: r.headers.get('x-oauth-scopes') || '', expires: exp, note: 'Works. Belongs to GitHub user "' + (j.login || 'unknown') + '".' + (exp ? ' Expires ' + exp + '.' : ' No expiry date.') };
            }
            return { status: 'unknown', note: 'GitHub answered with status ' + r.status + '.' };
        }
        if (provider === 'openai') {
            const r = await get('https://api.openai.com/v1/models', { 'Authorization': 'Bearer ' + value });
            if (r.status === 401) return { status: 'invalid', note: 'OpenAI says this key is not valid.' };
            if (r.ok) return { status: 'valid', note: 'Works. OpenAI accepted it. (OpenAI does not tell us when it was created.)' };
            return { status: 'unknown', note: 'OpenAI answered with status ' + r.status + '.' };
        }
        if (provider === 'groq') {
            const r = await get('https://api.groq.com/openai/v1/models', { 'Authorization': 'Bearer ' + value });
            if (r.status === 401) return { status: 'invalid', note: 'Groq says this key is not valid.' };
            if (r.ok) return { status: 'valid', note: 'Works. Groq accepted it. (Groq does not tell us when it was created.)' };
            return { status: 'unknown', note: 'Groq answered with status ' + r.status + '.' };
        }
        if (provider === 'anthropic') {
            const r = await get('https://api.anthropic.com/v1/models', { 'x-api-key': value, 'anthropic-version': '2023-06-01' });
            if (r.status === 401) return { status: 'invalid', note: 'Anthropic says this key is not valid.' };
            if (r.ok) return { status: 'valid', note: 'Works. Anthropic accepted it. (Anthropic does not tell us when it was created.)' };
            return { status: 'unknown', note: 'Anthropic answered with status ' + r.status + '.' };
        }
        if (provider === 'huggingface') {
            const r = await get('https://huggingface.co/api/whoami-v2', { 'Authorization': 'Bearer ' + value });
            if (r.status === 401) return { status: 'invalid', note: 'Hugging Face says this token is not valid.' };
            if (r.ok) {
                const j = await r.json().catch(() => ({}));
                return { status: 'valid', account: j.name || '', note: 'Works. Belongs to "' + (j.name || 'unknown') + '".' };
            }
            return { status: 'unknown', note: 'Hugging Face answered with status ' + r.status + '.' };
        }
    } catch (e) {
        return { status: 'unknown', note: 'Could not reach the provider: ' + errText(e) };
    }
    return { status: 'unsupported', note: 'Live checks are not available for this provider. Check its dashboard instead.' };
}

// ---------------------------------------------------------------------------
// The module
// ---------------------------------------------------------------------------

function create(deps) {
    const { vscode, context, auth } = deps;
    const session = { findings: null, ctx: null, cancel: false, scanning: false, lastTarget: null };

    // ---- per-user inventory ----
    function storeFile() {
        const dir = context.globalStorageUri.fsPath;
        try { fs.mkdirSync(dir, { recursive: true }); } catch { /* may exist */ }
        return path.join(dir, 'api-auditor.json');
    }
    function loadInventory() {
        try { return JSON.parse(fs.readFileSync(storeFile(), 'utf8')); } catch { return { keys: {}, scans: [] }; }
    }
    function saveInventory(inv) {
        try { fs.writeFileSync(storeFile(), JSON.stringify(inv, null, 1), 'utf8'); } catch (e) { console.error('Auditor could not save:', e); }
    }

    function whoAmI() {
        try {
            const s = auth && auth.status && auth.status();
            if (s && s.user && s.user.email) return String(s.user.email);
        } catch { /* signed out */ }
        return '';
    }

    function githubToken() {
        return context.secrets.get('codescale-ai.githubToken').then(v => v || '').catch(() => '');
    }

    function targets(getTarget) {
        const t = getTarget && getTarget();
        if (t && t.fsPath) return [t.fsPath];
        return (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath);
    }

    async function sendState(post, getTarget) {
        const email = whoAmI();
        const inv = loadInventory();
        const tk = await githubToken();
        post({
            command: 'audState',
            email,
            signedIn: !!email,
            hasGithub: !!tk,
            targets: targets(getTarget).map(p => path.basename(p) || p),
            lastScan: inv.scans && inv.scans.length ? inv.scans[inv.scans.length - 1] : null,
            scans: (inv.scans || []).slice(-8)
        });
    }

    async function listRepos(post) {
        const tk = await githubToken();
        if (!tk) { post({ command: 'audRepos', repos: [], note: 'No GitHub account is connected. Add one in the GitHub tool first.' }); return; }
        try {
            const res = await ghFetch(tk, 'https://api.github.com/user/repos?per_page=40&sort=pushed&affiliation=owner,collaborator');
            if (!res.ok) throw new Error('GitHub answered with status ' + res.status + '.');
            const list = await res.json();
            post({ command: 'audRepos', repos: list.map(r => ({ full: r.full_name, visibility: r.private ? 'private' : 'public', branch: r.default_branch, pushed: r.pushed_at })) });
        } catch (e) {
            post({ command: 'audRepos', repos: [], note: errText(e) });
        }
    }

    // ---- scanning the working files ----
    async function collectFiles(roots, post) {
        const files = [];
        const stack = roots.map(r => ({ abs: r, base: r }));
        const seen = new Set();
        while (stack.length && files.length < MAX_FILES) {
            if (session.cancel) break;
            const { abs, base } = stack.pop();
            let st;
            try { st = fs.statSync(abs); } catch { continue; }
            if (st.isDirectory()) {
                const name = path.basename(abs);
                if (SKIP_DIRS.has(name) && abs !== base) continue;
                let kids = [];
                try { kids = fs.readdirSync(abs); } catch { continue; }
                for (const k of kids) stack.push({ abs: path.join(abs, k), base });
            } else if (st.isFile()) {
                if (seen.has(abs)) continue;
                seen.add(abs);
                if (st.size > MAX_FILE_BYTES || st.size === 0) continue;
                const nm = path.basename(abs).toLowerCase();
                const isEnv = nm === '.env' || nm.startsWith('.env.');
                if (!isEnv && !isTextExt(abs)) continue;
                files.push({ abs, base: fs.statSync(base).isDirectory() ? base : path.dirname(base), size: st.size });
            }
        }
        return files;
    }

    async function scanWorkingTree(roots, post, findings) {
        const files = await collectFiles(roots, post);
        const roots2 = new Map();
        let done = 0;
        const ctx = { isGit: false, roots: [] };
        for (const r of roots) {
            const dir = fs.existsSync(r) && fs.statSync(r).isDirectory() ? r : path.dirname(r);
            const g = await gitRoot(dir);
            if (g) { roots2.set(dir, g); ctx.isGit = true; if (!ctx.roots.includes(g)) ctx.roots.push(g); }
        }
        const rootFor = abs => {
            for (const g of ctx.roots) if (abs.toLowerCase().startsWith(g.toLowerCase() + path.sep) || abs.toLowerCase() === g.toLowerCase()) return g;
            return null;
        };
        const envDefs = new Map(); // variable name -> fingerprint
        const pendingUses = [];

        for (const f of files) {
            if (session.cancel) break;
            let buf;
            try { buf = fs.readFileSync(f.abs); } catch { continue; }
            if (looksBinary(buf)) continue;
            const text = buf.toString('utf8');
            const rel = path.relative(f.base, f.abs).split(path.sep).join('/') || path.basename(f.abs);
            const kind = fileKind(rel);
            const lines = text.split(/\r?\n/);
            for (let i = 0; i < lines.length; i++) {
                const hits = scanLine(lines[i]);
                for (const h of hits) {
                    const fd = findings.add(h, { source: 'files', file: rel, abs: f.abs, line: i + 1, kind, excerpt: lines[i].replace(h.value, mask(h.value, h.provider)).trim().slice(0, 160) });
                    if (h.varName) envDefs.set(h.varName, fd.id);
                }
            }
            for (const u of usesIn(text)) pendingUses.push({ name: u.name, loc: { file: rel, abs: f.abs, line: lineOf(text, u.index), kind } });
            done++;
            if (done % 40 === 0) { post({ command: 'audProgress', phase: 'Reading files', done, total: files.length }); await new Promise(r => setImmediate(r)); }
        }
        for (const u of pendingUses) findings.addUse(u.name, u.loc);

        // .gitignore / tracked status for the files that hold a secret
        if (ctx.isGit) {
            const cache = new Map();
            for (const f of findings.map.values()) {
                for (const loc of f.locations) {
                    const g = rootFor(loc.abs);
                    if (!g) continue;
                    const relRoot = path.relative(g, loc.abs).split(path.sep).join('/');
                    if (!cache.has(loc.abs)) cache.set(loc.abs, { ignored: await gitIsIgnored(g, relRoot), tracked: await gitIsTracked(g, relRoot) });
                    const c = cache.get(loc.abs);
                    loc.ignored = c.ignored;
                    loc.tracked = c.tracked;
                    loc.gitRoot = g;
                }
            }
        }
        return { files: files.length, ctx };
    }

    async function scanGit(ctx, post, findings) {
        let commitsTotal = 0;
        for (const root of ctx.roots) {
            if (session.cancel) break;
            post({ command: 'audProgress', phase: 'Reading Git history', done: 0, total: 0 });
            const seenInRoot = new Map();
            const res = await scanGitHistory(root, (hit, where) => {
                const f = findings.add(hit, { source: 'git', file: where.file, line: 0, commit: where.commit.hash.slice(0, 8), fullCommit: where.commit.hash, date: where.commit.date, author: where.commit.author, gitRoot: root, kind: fileKind(where.file) });
                const prev = seenInRoot.get(f.id);
                if (!prev || Date.parse(where.commit.date) < Date.parse(prev)) seenInRoot.set(f.id, where.commit.date);
                if (!f.firstSeen || Date.parse(where.commit.date) < Date.parse(f.firstSeen)) { f.firstSeen = where.commit.date; f.firstSeenCommit = where.commit.hash.slice(0, 8); f.firstSeenBy = where.commit.author; }
                if (!f.lastSeen || Date.parse(where.commit.date) > Date.parse(f.lastSeen)) f.lastSeen = where.commit.date;
            }, () => session.cancel);
            commitsTotal += res.commits;
            // Was the oldest commit pushed to a remote?
            for (const f of findings.map.values()) {
                for (const h of f.history) {
                    if (h.gitRoot !== root || h.pushed !== undefined) continue;
                    h.pushed = await gitPushed(root, h.fullCommit);
                }
            }
        }
        return commitsTotal;
    }

    async function scanGithub(repos, post, findings) {
        const tk = await githubToken();
        if (!tk) return { repos: 0, files: 0 };
        let totalFiles = 0;
        let repoCount = 0;
        const infoFor = {};
        try {
            const res = await ghFetch(tk, 'https://api.github.com/user/repos?per_page=100&affiliation=owner,collaborator');
            if (res.ok) for (const r of await res.json()) infoFor[r.full_name] = r;
        } catch { /* visibility falls back to unknown */ }

        for (const full of repos) {
            if (session.cancel) break;
            repoCount++;
            const info = infoFor[full] || {};
            const visibility = info.private === false ? 'public' : info.private === true ? 'private' : 'unknown';
            const branch = info.default_branch || 'HEAD';
            post({ command: 'audProgress', phase: 'GitHub: ' + full, done: 0, total: 0 });

            try {
                const tree = await ghFetch(tk, 'https://api.github.com/repos/' + full + '/git/trees/' + encodeURIComponent(branch) + '?recursive=1');
                if (!tree.ok) throw new Error('could not list files (status ' + tree.status + ')');
                const tj = await tree.json();
                const blobs = (tj.tree || []).filter(n => n.type === 'blob' && n.size && n.size < 200000 && isTextExt(n.path) && !n.path.split('/').some(s => SKIP_DIRS.has(s))).slice(0, GH_MAX_FILES_PER_REPO);
                let i = 0;
                for (const b of blobs) {
                    if (session.cancel) break;
                    const r = await ghFetch(tk, 'https://api.github.com/repos/' + full + '/git/blobs/' + b.sha);
                    if (!r.ok) continue;
                    const j = await r.json();
                    const buf = Buffer.from(j.content || '', 'base64');
                    if (looksBinary(buf)) continue;
                    const lines = buf.toString('utf8').split(/\r?\n/);
                    for (let n = 0; n < lines.length; n++) {
                        for (const h of scanLine(lines[n])) findings.add(h, { source: 'github', repo: full, visibility, file: b.path, line: n + 1, kind: fileKind(b.path), excerpt: lines[n].replace(h.value, mask(h.value, h.provider)).trim().slice(0, 160) });
                    }
                    totalFiles++;
                    if (++i % 15 === 0) post({ command: 'audProgress', phase: 'GitHub: ' + full, done: i, total: blobs.length });
                }

                const cs = await ghFetch(tk, 'https://api.github.com/repos/' + full + '/commits?per_page=' + GH_MAX_COMMITS_PER_REPO);
                if (cs.ok) {
                    for (const c of await cs.json()) {
                        if (session.cancel) break;
                        const cr = await ghFetch(tk, 'https://api.github.com/repos/' + full + '/commits/' + c.sha);
                        if (!cr.ok) continue;
                        const cj = await cr.json();
                        const date = cj.commit && cj.commit.author ? cj.commit.author.date : '';
                        for (const file of cj.files || []) {
                            if (!file.patch || !isTextExt(file.filename)) continue;
                            for (const pl of file.patch.split('\n')) {
                                if (!pl.startsWith('+')) continue;
                                for (const h of scanLine(pl.slice(1))) {
                                    const f = findings.add(h, { source: 'github-history', repo: full, visibility, file: file.filename, line: 0, commit: c.sha.slice(0, 8), date, kind: fileKind(file.filename) });
                                    if (date && (!f.firstSeen || Date.parse(date) < Date.parse(f.firstSeen))) { f.firstSeen = date; f.firstSeenCommit = c.sha.slice(0, 8); }
                                }
                            }
                        }
                    }
                }

                // GitHub's own secret scanning (adds provider-confirmed data when the account may read it)
                const sa = await ghFetch(tk, 'https://api.github.com/repos/' + full + '/secret-scanning/alerts?state=open&per_page=30');
                if (sa.ok) {
                    const alerts = await sa.json();
                    for (const al of alerts) findings.githubAlerts = (findings.githubAlerts || []).concat([{ repo: full, type: al.secret_type_display_name || al.secret_type, created: al.created_at, url: al.html_url, validity: al.validity || 'unknown' }]);
                }
            } catch (e) {
                post({ command: 'audToast', note: 'GitHub ' + full + ': ' + errText(e) });
            }
        }
        return { repos: repoCount, files: totalFiles };
    }

    // ---- put it together ----
    function finish(findings, ctx, meta) {
        const inv = loadInventory();
        const out = [];
        for (const f of findings.map.values()) {
            const rec = inv.keys[f.id] || {};
            const prior = session.checks && session.checks[f.id];
            if (prior) f.check = prior;
            const a = assess(f, ctx);
            const names = Array.from(f.varNames);
            const used = [];
            for (const n of names) for (const u of (findings.uses.get(n) || [])) used.push(Object.assign({ name: n }, u));
            const item = {
                id: f.id,
                provider: f.provider,
                providerName: a.provider.name,
                label: f.label,
                masked: f.masked,
                varNames: names,
                severity: a.severity,
                issues: a.issues,
                steps: actions(f, a, ctx),
                revokeUrl: a.provider.revoke,
                checkable: !!a.provider.checkable,
                check: f.check || null,
                stored: f.locations.map(l => ({ file: l.file, line: l.line, kind: l.kind, tracked: l.tracked, ignored: l.ignored, excerpt: l.excerpt })),
                history: f.history.map(h => ({ file: h.file, commit: h.commit, date: h.date, author: h.author, pushed: h.pushed })).slice(0, 12),
                remotes: f.remotes.map(r => ({ repo: r.repo, visibility: r.visibility, file: r.file, line: r.line, commit: r.commit, date: r.date, source: r.source })).slice(0, 12),
                used: used.slice(0, 40).map(u => ({ name: u.name, file: u.file, line: u.line })),
                firstSeen: f.firstSeen || (rec.firstSeen || null),
                firstSeenCommit: f.firstSeenCommit || null,
                firstSeenBy: f.firstSeenBy || null,
                lastSeen: f.lastSeen || null,
                trackedSince: rec.trackedSince || new Date().toISOString(),
                state: rec.state || 'open'
            };
            out.push(item);
            inv.keys[f.id] = Object.assign({}, rec, {
                provider: f.provider, masked: f.masked, label: f.label, trackedSince: item.trackedSince,
                firstSeen: item.firstSeen, severity: item.severity, lastScan: new Date().toISOString(),
                state: rec.state || 'open', places: item.stored.length + item.history.length + item.remotes.length
            });
        }
        out.sort((a, b) => SEV_ORDER[b.severity] - SEV_ORDER[a.severity] || b.stored.length - a.stored.length);
        const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
        for (const i of out) if (i.state !== 'ignored' && i.state !== 'resolved') counts[i.severity]++;
        const score = Math.max(0, 100 - counts.critical * 30 - counts.high * 15 - counts.medium * 6 - counts.low * 2);
        const summary = Object.assign({ at: new Date().toISOString(), keys: out.length, counts, score }, meta);
        inv.scans = (inv.scans || []).concat([summary]).slice(-30);
        saveInventory(inv);
        session.ctx = ctx;
        return { items: out, summary, alerts: findings.githubAlerts || [] };
    }

    async function runScan(message, post, getTarget) {
        if (session.scanning) { post({ command: 'audToast', note: 'A scan is already running.' }); return; }
        const email = whoAmI();
        if (!email) { post({ command: 'audError', needLogin: true, text: 'Sign in with your email first so your key inventory stays private to you.' }); return; }
        session.scanning = true;
        session.cancel = false;
        session.checks = session.checks || {};
        const src = Object.assign({ files: true, git: true, github: false }, message.sources || {});
        const findings = new Findings();
        session.findings = findings;
        const started = Date.now();
        try {
            const roots = targets(getTarget);
            if (src.files && !roots.length) throw new Error('Open a folder in VS Code or pick a target in CodeScale first.');
            let ctx = { isGit: false, roots: [] };
            let meta = { files: 0, commits: 0, repos: 0, sources: [] };
            if (src.files && roots.length) {
                post({ command: 'audProgress', phase: 'Finding files', done: 0, total: 0 });
                const r = await scanWorkingTree(roots, post, findings);
                ctx = r.ctx; meta.files = r.files; meta.sources.push('files');
            }
            if (src.git && ctx.roots.length && !session.cancel) {
                meta.commits = await scanGit(ctx, post, findings);
                meta.sources.push('git');
            }
            if (src.github && Array.isArray(message.repos) && message.repos.length && !session.cancel) {
                const r = await scanGithub(message.repos.slice(0, 15), post, findings);
                meta.repos = r.repos; meta.githubFiles = r.files; meta.sources.push('github');
            }
            if (session.cancel) { post({ command: 'audCancelled' }); return; }
            post({ command: 'audProgress', phase: 'Rating risks', done: 0, total: 0 });
            const result = finish(findings, ctx, meta);
            result.summary.seconds = Math.round((Date.now() - started) / 100) / 10;
            post({ command: 'audResult', items: result.items, summary: result.summary, alerts: result.alerts, email });
        } catch (e) {
            post({ command: 'audError', text: errText(e) });
        } finally {
            session.scanning = false;
        }
    }

    function reassess(id, post) {
        // Re-rate one key after a provider check and send it back.
        const findings = session.findings;
        if (!findings || !findings.map.has(id)) return;
        const f = findings.map.get(id);
        const a = assess(f, session.ctx || { isGit: false });
        post({ command: 'audChecked', id, check: f.check, severity: a.severity, issues: a.issues, steps: actions(f, a, session.ctx || {}) });
    }

    async function handle(message, host) {
        const post = host.post;
        const getTarget = host.getTarget;
        switch (message.command) {
            case 'audInit': return sendState(post, getTarget);
            case 'audRepos': return listRepos(post);
            case 'audScan': return runScan(message, post, getTarget);
            case 'audCancel': session.cancel = true; return undefined;
            case 'audCheck': {
                const findings = session.findings;
                const f = findings && findings.map.get(message.id);
                const raw = findings && findings.raw.get(message.id);
                if (!f || !raw) { post({ command: 'audToast', note: 'Scan again first. Key values are only kept in memory during a session.' }); return undefined; }
                const prov = PROVIDERS[f.provider];
                if (!prov || !prov.checkable) { post({ command: 'audToast', note: 'Live checks are not available for ' + (prov ? prov.name : 'this provider') + '.' }); return undefined; }
                const choice = await vscode.window.showWarningMessage('Send this key to ' + prov.name + ' to see if it still works? The key goes only to ' + prov.name + '.', { modal: true }, 'Check it');
                if (choice !== 'Check it') return undefined;
                post({ command: 'audChecking', id: message.id });
                const res = await checkWithProvider(f.provider, raw);
                res.at = new Date().toISOString();
                session.checks[message.id] = res;
                f.check = res;
                reassess(message.id, post);
                return undefined;
            }
            case 'audMark': {
                const inv = loadInventory();
                if (inv.keys[message.id]) {
                    inv.keys[message.id].state = ['open', 'resolved', 'ignored'].includes(message.state) ? message.state : 'open';
                    inv.keys[message.id].stateAt = new Date().toISOString();
                    saveInventory(inv);
                }
                return undefined;
            }
            case 'audOpen': {
                const f = session.findings && session.findings.map.get(message.id);
                const loc = f && f.locations[message.index || 0];
                if (!loc || !loc.abs) return undefined;
                try {
                    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(loc.abs));
                    const line = Math.max(0, (loc.line || 1) - 1);
                    await vscode.window.showTextDocument(doc, { selection: new vscode.Range(line, 0, line, 0), preview: true });
                } catch (e) { post({ command: 'audToast', note: 'Could not open the file: ' + errText(e) }); }
                return undefined;
            }
            case 'audRevoke': {
                const f = session.findings && session.findings.map.get(message.id);
                const url = f && PROVIDERS[f.provider] ? PROVIDERS[f.provider].revoke : '';
                if (url) await vscode.env.openExternal(vscode.Uri.parse(url));
                return undefined;
            }
            case 'audIgnoreEnv': {
                const f = session.findings && session.findings.map.get(message.id);
                const loc = f && f.locations.find(l => l.kind === 'env' && l.gitRoot);
                if (!loc) { post({ command: 'audToast', note: 'No .env file with this key was found in a Git project.' }); return undefined; }
                try {
                    const gi = path.join(loc.gitRoot, '.gitignore');
                    const rel = path.relative(loc.gitRoot, loc.abs).split(path.sep).join('/');
                    let cur = '';
                    try { cur = fs.readFileSync(gi, 'utf8'); } catch { /* no file yet */ }
                    const rule = '/' + rel;
                    if (cur.split(/\r?\n/).some(l => l.trim() === rule || l.trim() === rel || l.trim() === '.env')) {
                        post({ command: 'audToast', note: rel + ' is already listed in .gitignore.' });
                        return undefined;
                    }
                    fs.writeFileSync(gi, cur + (cur && !cur.endsWith('\n') ? '\n' : '') + '# added by CodeScale API Security Auditor\n' + rule + '\n', 'utf8');
                    post({ command: 'audToast', note: 'Added ' + rule + ' to .gitignore. If Git already tracks it, also run: git rm --cached ' + rel });
                } catch (e) { post({ command: 'audToast', note: 'Could not edit .gitignore: ' + errText(e) }); }
                return undefined;
            }
            case 'audExport': return exportReport(message, post, host);
            default: return undefined;
        }
    }

    async function exportReport(message, post, host) {
        const data = message.data;
        if (!data || !Array.isArray(data.items)) return;
        const fmt = message.format === 'json' ? 'json' : 'md';
        const safe = data.items.map(i => ({
            provider: i.providerName, key: i.masked, severity: i.severity, variable: i.varNames,
            stored: (i.stored || []).map(s => s.file + (s.line ? ':' + s.line : '')),
            gitHistory: (i.history || []).map(h => h.commit + ' ' + h.file + ' ' + (h.date || '')),
            github: (i.remotes || []).map(r => r.repo + ' (' + r.visibility + ') ' + r.file),
            usedIn: (i.used || []).map(u => u.file + ':' + u.line),
            firstSeen: i.firstSeen, issues: (i.issues || []).map(x => x.text), nextSteps: (i.steps || []).map(s => s.t + ': ' + s.d)
        }));
        let text;
        if (fmt === 'json') text = JSON.stringify({ generatedAt: new Date().toISOString(), summary: data.summary, keys: safe }, null, 2);
        else {
            const L = ['# API Security Audit', '', 'Generated: ' + new Date().toISOString(), 'Keys found: ' + safe.length, 'Security score: ' + (data.summary ? data.summary.score : '?') + '/100', '', 'Key values are masked. This report contains no usable secrets.', ''];
            for (const k of safe) {
                L.push('## ' + k.provider + ' key ' + k.key + ' (' + k.severity.toUpperCase() + ')', '');
                if (k.variable.length) L.push('Variable: ' + k.variable.join(', '));
                if (k.firstSeen) L.push('First seen: ' + k.firstSeen);
                if (k.stored.length) L.push('Stored in: ' + k.stored.join(', '));
                if (k.gitHistory.length) L.push('Git history: ' + k.gitHistory.join('; '));
                if (k.github.length) L.push('GitHub: ' + k.github.join('; '));
                if (k.usedIn.length) L.push('Used in: ' + k.usedIn.join(', '));
                L.push('', 'Problems:'); k.issues.forEach(x => L.push('- ' + x));
                L.push('', 'What to do:'); k.nextSteps.forEach((x, n) => L.push((n + 1) + '. ' + x));
                L.push('');
            }
            text = L.join('\n');
        }
        const folders = vscode.workspace.workspaceFolders;
        const def = folders && folders.length ? vscode.Uri.joinPath(folders[0].uri, 'api-security-audit.' + (fmt === 'json' ? 'json' : 'md')) : undefined;
        const uri = await vscode.window.showSaveDialog({ defaultUri: def, filters: fmt === 'json' ? { JSON: ['json'] } : { Markdown: ['md'] } });
        if (!uri) return;
        await vscode.workspace.fs.writeFile(uri, Buffer.from(text, 'utf8'));
        post({ command: 'audToast', note: 'Report saved. Key values are masked.' });
    }

    return { handle, dispose() { session.cancel = true; } };
}

module.exports = { create, _test: { scanLine, usesIn, shannon, mask, fingerprint, assess, actions, Findings, scanGitHistory, gitRoot, PROVIDERS } };
