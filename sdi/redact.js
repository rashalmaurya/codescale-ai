'use strict';
// Removes likely secrets before any text leaves the machine. This is a best-effort
// filter, so the caller must still ask the user before sending anything.
const RULES = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]'],
    [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED AWS KEY]'],
    [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED GITHUB TOKEN]'],
    [/\bgsk_[A-Za-z0-9]{20,}\b/g, '[REDACTED API KEY]'],
    [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, '[REDACTED API KEY]'],
    [/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED API KEY]'],
    [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED SLACK TOKEN]'],
    [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED JWT]'],
    [/([a-z][a-z0-9+.-]*:\/\/)[^\s:@/]+:[^\s@/]+@/gi, '$1[REDACTED]@'],
    [/((?:password|passwd|pwd|secret|token|api[_-]?key|auth|credential)\w*\s*[:=]\s*)(['"])[^'"\n]{4,}\2/gi, '$1$2[REDACTED]$2'],
    [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL]']
];

function redact(text) {
    let count = 0, out = String(text == null ? '' : text);
    for (const [re, rep] of RULES) out = out.replace(re, (...m) => { count++; return rep.replace(/\$(\d)/g, (_, i) => m[+i] || ''); });
    return { text: out, count };
}

module.exports = { redact };
