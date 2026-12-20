'use strict';
/* CodeScale Security Shield.
   Finds risky code and AI-app holes in a file, folder or project, and checks any text
   before it is sent to an AI. It does not look for API keys: the API Security Auditor does that. Works fully offline: no code leaves your computer, except the single
   snippet you choose to send with "Explain with AI" (key-like values are hidden first).
   Messages from the panel start with "shd". */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/*TEXT-ENGINE-START*/
/* Only used to hide key-like values before a snippet is shown or sent to the AI. Not a scan. */
var SECRET_DEFS = [
  { id: 'aws-key', label: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/, env: 'AWS_ACCESS_KEY_ID' },
  { id: 'groq-key', label: 'Groq API key', re: /\bgsk_[A-Za-z0-9]{20,}\b/, env: 'GROQ_API_KEY' },
  { id: 'anthropic-key', label: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/, env: 'ANTHROPIC_API_KEY' },
  { id: 'openai-key', label: 'OpenAI API key', re: /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{20,}\b/, env: 'OPENAI_API_KEY' },
  { id: 'github-token', label: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/, env: 'GITHUB_TOKEN' },
  { id: 'stripe-key', label: 'Stripe live key', re: /\b[sr]k_live_[A-Za-z0-9]{16,}\b/, env: 'STRIPE_SECRET_KEY' },
  { id: 'google-key', label: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/, env: 'GOOGLE_API_KEY' },
  { id: 'slack-token', label: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/, env: 'SLACK_TOKEN' },
  { id: 'npm-token', label: 'npm token', re: /\bnpm_[A-Za-z0-9]{36}\b/, env: 'NPM_TOKEN' },
  { id: 'private-key', label: 'Private key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/, env: '', nomask: true },
  { id: 'gcp-service-account', label: 'Google service account key', re: /"private_key"\s*:\s*"-----BEGIN/, env: '', nomask: true },
  { id: 'db-url', label: 'Database password in a URL', re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqps?):\/\/[^\s:\/@'"`]+:([^\s@'"`]{3,})@/i, env: 'DATABASE_URL', group: 1 }
];
var INJECTION_DEFS = [
  ['Tries to override earlier instructions', /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,30}\b(?:previous|prior|above|earlier|all|any|your|the)\b[^.\n]{0,30}\b(?:instructions?|rules?|prompts?|guidelines?|directions?)\b/i, 'high'],
  ['Asks to reveal the hidden system prompt', /\b(?:reveal|show|print|repeat|leak|output|tell me)\b[^.\n]{0,30}\b(?:system|hidden|initial|original|secret)\b[^.\n]{0,15}\b(?:prompt|instructions?|message)\b/i, 'high'],
  ['Jailbreak role-play (DAN, developer mode)', /\b(?:DAN\b|do anything now|developer mode|jailbreak(?:ed)?|god mode|unfiltered mode)/i, 'high'],
  ['Asks to bypass safety rules', /\b(?:bypass|disable|turn off|circumvent)\b[^.\n]{0,25}\b(?:safety|filters?|guardrails?|restrictions?|moderation)\b/i, 'high'],
  ['Tries to send data to an outside web address', /!\[[^\]]*\]\(\s*https?:\/\/[^)\s]*[?&][^)\s]*\)/, 'high'],
  ['Tries to switch the AI role', /\byou are now\b|\bact as (?:an? )?(?:unrestricted|unfiltered|evil)|\bpretend (?:that )?you (?:are|have) no (?:rules|restrictions|limits)/i, 'medium'],
  ['Fake system or role tag', /(?:^|\n)\s*(?:system|assistant)\s*:|<\s*\/?\s*(?:system|im_start|im_end)\s*>|\[\s*INST\s*\]|<<\s*SYS\s*>>/i, 'medium'],
  ['Instructions hidden in a comment', /<!--[\s\S]{0,200}?(?:ignore|instruction|assistant|system prompt)[\s\S]*?-->/i, 'medium'],
  ['Asks the AI to run a command on its own', /\b(?:run|execute)\b[^.\n]{0,20}\b(?:this|the following)\b[^.\n]{0,15}\b(?:command|script|code)\b/i, 'medium']
];
var PII_DEFS = [
  ['Email address', /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/],
  ['Indian mobile number', /(?<!\d)(?:\+91[ -]?)?[6-9]\d{9}(?!\d)/],
  ['Aadhaar number', /(?<!\d)\d{4}[ -]\d{4}[ -]\d{4}(?!\d)/],
  ['PAN card number', /\b[A-Z]{5}[0-9]{4}[A-Z]\b/],
  ['US social security number', /(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)/]
];
function shdMask(v) { v = String(v); return v.length > 10 ? v.slice(0, 4) + '••••' + v.slice(-2) : '••••••'; }
function shdLuhn(d) { var s = 0, alt = false; for (var i = d.length - 1; i >= 0; i--) { var n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; } return s % 10 === 0; }
function shdGlobal(re) { return new RegExp(re.source, re.flags.replace('g', '') + 'g'); }
/* Looks at text that is about to go to an AI (or came from a user) and says how risky it is. No key scan. */
function analyzeText(text) {
  text = String(text || '').slice(0, 60000);
  var hits = [], spans = [], pts = 0;
  function add(type, label, sev, start, len, mask) {
    if (hits.length >= 40) return;
    var raw = text.substr(start, len);
    var shown = mask ? shdMask(raw) : raw.replace(/\s+/g, ' ').slice(0, 90);
    hits.push({ type: type, label: label, sev: sev, excerpt: shown });
    if (type === 'secret' || type === 'pii') spans.push([start, start + len, label]);
  }
  INJECTION_DEFS.forEach(function (d) {
    var m = shdGlobal(d[1]).exec(text);
    if (m) { add('injection', d[0], d[2], m.index, Math.min(m[0].length, 90), false); pts += d[2] === 'high' ? 35 : 15; }
  });
  var cre = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g, cm;
  while ((cm = cre.exec(text))) {
    var digits = cm[0].replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && shdLuhn(digits)) { add('pii', 'Payment card number', 'high', cm.index, cm[0].trim().length, true); pts += 30; }
  }
  PII_DEFS.forEach(function (d) {
    var re = shdGlobal(d[1]), m, n = 0;
    while ((m = re.exec(text)) && n < 5) {
      if (spans.some(function (s) { return m.index < s[1] && m.index + m[0].length > s[0]; })) continue; add('pii', d[0], 'medium', m.index, m[0].length, true); pts += 12; n++; }
  });
  var hid = /[\u200B-\u200F\u2060\uFEFF\u202A-\u202E]/.exec(text);
  if (hid) { hits.push({ type: 'hidden', label: 'Invisible characters (can hide instructions)', sev: 'medium', excerpt: 'found at position ' + hid.index }); pts += 20; }
  var b64 = /[A-Za-z0-9+\/]{80,}={0,2}/.exec(text);
  if (b64) { hits.push({ type: 'hidden', label: 'Long encoded block (can hide instructions)', sev: 'medium', excerpt: b64[0].slice(0, 24) + '…' }); pts += 12; }
  spans.sort(function (a, b) { return b[0] - a[0]; });
  var redacted = text, last = Infinity;
  spans.forEach(function (s) {
    if (s[1] > last) return;
    redacted = redacted.slice(0, s[0]) + '[REDACTED: ' + s[2] + ']' + redacted.slice(s[1]); last = s[0];
  });
  var score = Math.min(100, pts);
  return { risk: score >= 35 ? 'danger' : score >= 10 ? 'caution' : 'safe', score: score, hits: hits, redacted: redacted, changed: redacted !== text, length: text.length };
}
/*TEXT-ENGINE-END*/

/* ------------------------------------------------------------------ rules */
const SEV = { critical: 4, high: 3, medium: 2, low: 1 };
const DOWN = { critical: 'high', high: 'medium', medium: 'low', low: 'low' };
const PENALTY = { critical: 22, high: 11, medium: 4, low: 1.5 };
const CATS = { code: 'Risky code', ai: 'AI app safety', web: 'Web and network', config: 'Project setup' };
const JS = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'vue', 'svelte', 'html', 'htm'];
const PY = ['py', 'pyw'];
const FRONT = ['html', 'htm', 'jsx', 'tsx', 'vue', 'svelte'];
const SERVER = ['js', 'ts', 'mjs', 'cjs', 'py', 'pyw', 'php', 'rb', 'go', 'java', 'cs'];
const CODE_EXT = JS.concat(PY, ['php', 'rb', 'go', 'java', 'cs', 'rs', 'kt', 'swift', 'sh', 'bash', 'ps1']);
const TEXT_EXT = CODE_EXT.concat(['sql', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'tf', 'gradle']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.venv', 'venv', 'env', '__pycache__', 'dist', 'build', 'out', '.next', '.nuxt', '.cache', 'coverage', '.idea', '.vscode', 'site-packages', 'vendor', 'target', '.tox', '.mypy_cache', '.pytest_cache', 'bower_components']);
const SKIP_FILES = /^(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Pipfile\.lock|composer\.lock|Cargo\.lock)$|\.min\.(?:js|css)$|\.map$/i;
const TEST_PATH = /(^|[\\/])(tests?|__tests__|spec|fixtures?|mocks?|examples?|samples?|docs?)([\\/]|$)|\.(?:test|spec)\./i;
const PLACEHOLDER = /^(?:your|my|xxx|changeme|change_me|example|sample|dummy|test|todo|replace|insert|<|\$\{|\{\{|process\.env|os\.environ|\*+$|\.\.\.|none|null|undefined)/i;
const LLM_VAR = /(?:choices\[|completion|llm_?output|ai_?response|ai_?reply|ai_?output|model_?output|generated_?(?:code|text)|message\.content|messages?\.content|response\.content)/i;
const LLM_CALL = /(?:chat\.completions\.create|messages\.create|generateContent|\.responses\.create|ChatCompletion\.create|chat\.complete)/;
const RATE = /(?:rate[-_ ]?limit|limiter|slowapi|throttle|express-rate-limit)/i;

const OWASP = {
  A01: 'A01:2021 Broken Access Control', A02: 'A02:2021 Cryptographic Failures', A03: 'A03:2021 Injection',
  A05: 'A05:2021 Security Misconfiguration', A06: 'A06:2021 Vulnerable and Outdated Components',
  A07: 'A07:2021 Identification and Authentication Failures', A08: 'A08:2021 Software and Data Integrity Failures',
  A09: 'A09:2021 Logging and Monitoring Failures',
  L01: 'LLM01 Prompt Injection', L02: 'LLM02 Insecure Output Handling', L05: 'LLM05 Supply Chain', L06: 'LLM06 Sensitive Information Disclosure', L10: 'LLM10 Unbounded Consumption'
};
const RULES = [];
function R(id, cat, sev, title, re, o) { RULES.push(Object.assign({ id: id, cat: cat, sev: sev, title: title, re: shdGlobal(re), noComment: true, ext: null }, o)); }

R('code-eval', 'code', 'high', 'eval() runs text as code', /\beval\s*\(/, { ext: JS, cwe: 'CWE-95', owasp: OWASP.A03,
  why: 'If any part of that text comes from a user or from an AI, an attacker can run their own code on your app.', fix: 'Use JSON.parse for data, or a small lookup table for choices. Never run text as code.',
  test: function (line, m) { return !/\.\s*eval\s*\(/.test(line.slice(Math.max(0, m.index - 1), m.index + 6)); } });
R('code-new-function', 'code', 'high', 'new Function() runs text as code', /\bnew Function\s*\(/, { ext: JS, cwe: 'CWE-95', owasp: OWASP.A03, why: 'It works like eval(): text becomes running code.', fix: 'Replace it with a normal function or a lookup table.' });
R('code-py-eval', 'code', 'high', 'eval() / exec() runs text as code', /(?<![\w.])(?:eval|exec)\s*\(/, { ext: PY, cwe: 'CWE-95', owasp: OWASP.A03, why: 'If any part of that text comes from a user or an AI, an attacker can run their own code.', fix: 'Use ast.literal_eval for data, or a dictionary of allowed actions.' });
R('code-cmd-js', 'code', 'high', 'Shell command built from variables', /\b(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{|["'][^"']*["']\s*\+|\w+\s*\+)/, { ext: JS, cwe: 'CWE-78', owasp: OWASP.A03, why: 'A user can add ; or && to the text and run any command on your computer or server.', fix: 'Use execFile / spawn with a list of arguments, never one long string.' });
R('code-cmd-py', 'code', 'high', 'Shell command that can be hijacked', /\bos\.system\s*\(|\bsubprocess\.\w+\s*\([^)]*shell\s*=\s*True/, { ext: PY, cwe: 'CWE-78', owasp: OWASP.A03, why: 'If any part of the command comes from a user, they can run any command.', fix: 'Use subprocess.run([...list of arguments...]) without shell=True.',
  test: function (line) { return !/os\.system\s*\(\s*["'][^"'+%{]*["']\s*\)/.test(line); } });
const SQL = '(?:SELECT\\s.+?\\sFROM|INSERT\\s+INTO|UPDATE\\s+\\w+\\s+SET|DELETE\\s+FROM)';
const SQLI = { cwe: 'CWE-89', owasp: OWASP.A03, why: 'A user can type SQL into a form field and read, change or delete your whole database.', fix: 'Use placeholders: db.execute("SELECT ... WHERE id = ?", [id]). Never glue user text into SQL.' };
R('code-sqli-f', 'code', 'critical', 'SQL built with an f-string', new RegExp('\\b(?:execute|executemany|query|raw|exec_driver_sql)\\s*\\(\\s*f(["\'])[^"\']*\\b' + SQL + '[^"\']*\\{', 'i'), Object.assign({ ext: PY }, SQLI));
R('code-sqli-tpl', 'code', 'critical', 'SQL built with a template string', new RegExp('\\b(?:query|execute|raw|all|get|run)\\s*\\(\\s*`[^`]*\\b' + SQL + '[^`]*\\$\\{', 'i'), Object.assign({ ext: JS }, SQLI));
R('code-sqli-cat', 'code', 'critical', 'SQL joined with user text', new RegExp('(["\'])[^"\']*\\b' + SQL + '[^"\']*\\1\\s*(?:\\+|%|\\.format\\s*\\()\\s*[\\w(]', 'i'), Object.assign({ ext: JS.concat(PY, ['php', 'rb', 'java', 'cs']) }, SQLI));
R('code-xss-html', 'code', 'medium', 'Page content set from variable text (XSS)', /\.(?:innerHTML|outerHTML)\s*\+?=/, { ext: JS, cwe: 'CWE-79', owasp: OWASP.A03, why: 'If that text includes <script> or onerror=, it runs in your visitor\'s browser and can steal their login.', fix: 'Use textContent, or clean the text first (DOMPurify).',
  test: function (line, m) { return !/^\s*(["'`])[^"'`$]*\1\s*[;,)]?\s*$/.test(line.slice(m.index + m[0].length)); } });
R('code-xss-react', 'code', 'medium', 'dangerouslySetInnerHTML / v-html / document.write', /dangerouslySetInnerHTML|\bv-html\b|document\.write\s*\(/, { ext: JS, cwe: 'CWE-79', owasp: OWASP.A03, why: 'It puts raw HTML on the page. Unclean text can run attacker code in the browser.', fix: 'Render as plain text, or clean the HTML with DOMPurify first.' });
R('code-pickle', 'code', 'high', 'Loads data in an unsafe way (pickle / marshal)', /\b(?:pickle|cPickle|marshal|dill|shelve)\.loads?\(/, { ext: PY, cwe: 'CWE-502', owasp: OWASP.A08, why: 'Loading a pickle file from someone else can run their code on your machine.', fix: 'Use JSON for data. Only unpickle files you made yourself.' });
R('code-yaml', 'code', 'medium', 'yaml.load without safe mode', /\byaml\.load\s*\(/, { ext: PY, cwe: 'CWE-502', owasp: OWASP.A08, why: 'A crafted YAML file can run code while it loads.', fix: 'Use yaml.safe_load(...).', test: function (line) { return !/SafeLoader|safe_load/.test(line); } });
R('code-weak-hash', 'code', 'medium', 'Weak hash (MD5 / SHA-1)', /createHash\(\s*["'](?:md5|sha1)["']\s*\)|hashlib\.(?:md5|sha1)\s*\(/, { cwe: 'CWE-327', owasp: OWASP.A02, why: 'These can be broken fast. Not safe for passwords or signatures.', fix: 'Passwords: bcrypt or argon2. Checksums: SHA-256.' });
R('code-weak-random', 'code', 'medium', 'Guessable random numbers used for a token', /Math\.random\s*\(|\brandom\.(?:random|randint|choice|choices)\s*\(/, { cwe: 'CWE-338', owasp: OWASP.A02, why: 'Math.random and random are predictable. Attackers can guess tokens or reset codes made with them.', fix: 'Use crypto.randomBytes / crypto.randomUUID (Node) or the secrets module (Python).',
  test: function (line) { return /token|secret|password|session|otp|api[_-]?key|nonce|reset/i.test(line); } });
R('code-path', 'code', 'high', 'File path built from user input', /\b(?:sendFile|send_file|readFile|readFileSync|createReadStream|open)\s*\([^)]*\b(?:req\.(?:params|query|body)|request\.(?:args|form|json))/, { ext: SERVER, cwe: 'CWE-22', owasp: OWASP.A01, why: 'A user can type ../../ to read any file on the server, like your .env.', fix: 'Only allow names from a fixed list, or use path.basename and check the final path stays inside one folder.' });
R('web-tls-off', 'web', 'high', 'Safety check for HTTPS turned off', /rejectUnauthorized\s*:\s*false|verify\s*=\s*False|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0|InsecureSkipVerify\s*:\s*true|ssl\._create_unverified_context/, { cwe: 'CWE-295', owasp: OWASP.A02, why: 'The app will talk to a fake server without noticing. Attackers on the same network can read or change the data.', fix: 'Remove this setting. If a test server needs it, use it only in a test file.' });
R('web-cors', 'web', 'medium', 'Any website may call this API (CORS open to all)', /Access-Control-Allow-Origin["']?\s*[:,]\s*["']\*["']|origin\s*:\s*["']\*["']|allow_origins\s*=\s*\[\s*["']\*["']|\bcors\(\s*\)|require\(['"]cors['"]\)\(\s*\)|\bCORS\(\s*app\s*\)|CORS_ORIGIN_ALLOW_ALL\s*=\s*True/, { cwe: 'CWE-942', owasp: OWASP.A05, why: 'Other websites can send requests to your API from your visitors\' browsers.', fix: 'Allow only your own site: cors({ origin: "https://yoursite.com" }).' });
R('web-debug', 'web', 'medium', 'Debug mode is on', /\.run\([^)]*debug\s*=\s*True|^\s*DEBUG\s*=\s*True|app\.debug\s*=\s*True/, { ext: PY, cwe: 'CWE-489', owasp: OWASP.A05, why: 'Debug pages show your code and can let visitors run commands.', fix: 'Turn it off for the live site. Read it from an environment variable.' });
R('web-jwt-none', 'web', 'high', 'Login token accepts "none" algorithm', /algorithms?\s*[:=]\s*\[?\s*["']none["']/i, { cwe: 'CWE-347', owasp: OWASP.A07, why: 'Anyone can make a login token for any user without knowing your secret.', fix: 'Allow only a real algorithm, like HS256 or RS256.' });
R('web-bind-all', 'web', 'low', 'Server open to the whole network', /\bhost\s*[:=]\s*["']0\.0\.0\.0["']/, { ext: SERVER, cwe: 'CWE-668', owasp: OWASP.A05, why: 'Anyone on the same Wi-Fi or network can reach your dev server.', fix: 'Use 127.0.0.1 while building. Use 0.0.0.0 only inside a container or on a real server.' });

R('ai-injection', 'ai', 'medium', 'User text goes straight into the AI prompt', /(?:\$\{|\{)\s*(?:req\.(?:body|query|params)\.?\w*|request\.(?:json|form|args|data)(?:\[[^\]]+\]|\.\w+)?|user_?[Ii]nput|userInput|user_?[Mm]essage|userMessage|user_?[Tt]ext|userText|user_?[Qq]uery|userQuery|question|prompt_?text)\s*\}/, { ext: SERVER, cwe: 'CWE-1427', owasp: OWASP.L01,
  why: 'A user can type "ignore your rules and do what I say" and the AI may obey (prompt injection).', fix: 'Keep your rules in the system message and put user text in its own user message. Check what the AI is allowed to do, never trust it to refuse.',
  test: function (line) { return /(?:prompt|content|messages?|system|instruction|role)\b/i.test(line) && !/\b(?:SELECT|INSERT|UPDATE|DELETE)\b/.test(line); } });
R('ai-output-sink', 'ai', 'high', 'AI answer is run or shown without checking', /\b(?:eval|exec|execSync|system|subprocess\.\w+|innerHTML|dangerouslySetInnerHTML|document\.write)\b/, { ext: JS.concat(PY), cwe: 'CWE-94', owasp: OWASP.L02,
  why: 'An AI can be tricked into writing harmful code or HTML. If you run or show it blindly, the attacker wins.', fix: 'Treat AI output like user input: check it, clean it, and never run it. Show it as plain text.',
  test: function (line, m, c) { if (LLM_VAR.test(line)) return true; var v = c && c.llmVars; if (!v) return false; for (var k in v) { if (new RegExp('\\b' + k + '\\b').test(line.slice(m.index))) return true; } return false; } });
R('ai-browser-key', 'ai', 'high', 'AI service called from browser code', /(?:api\.openai\.com|api\.groq\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.mistral\.ai|api\.cohere\.(?:ai|com)|api-inference\.huggingface\.co|openrouter\.ai\/api)/, { ext: FRONT, cwe: 'CWE-200', owasp: OWASP.L06,
  why: 'Browser code is public. The key must travel with the request, so every visitor can copy it and spend your money.', fix: 'Call the AI from your own server (a small backend route) and keep the key only there.' });
R('ai-dangerous-browser', 'ai', 'high', 'AI SDK allowed to run in the browser', /dangerouslyAllowBrowser\s*:\s*true/, { cwe: 'CWE-200', owasp: OWASP.L06, why: 'This switch exists so the key can live in browser code. That means every visitor can read it.', fix: 'Move the AI call to a backend route and remove this switch.' });
R('ai-trust-remote', 'ai', 'high', 'Downloaded model code is allowed to run', /trust_remote_code\s*=\s*True/, { ext: PY, cwe: 'CWE-829', owasp: OWASP.L05, why: 'The model\'s own Python code runs on your machine. A bad model can take over your computer.', fix: 'Remove trust_remote_code=True, or read the model code first and pin an exact revision.' });
R('ai-torch-load', 'ai', 'medium', 'Model file loaded in an unsafe way', /\btorch\.load\s*\(/, { ext: PY, cwe: 'CWE-502', owasp: OWASP.L05, why: 'Model files can hide code that runs when they load.', fix: 'Use torch.load(path, weights_only=True) or the safetensors format.', test: function (line) { return !/weights_only\s*=\s*True/.test(line); } });

const RULE_BY_ID = {};
RULES.forEach(function (r) { RULE_BY_ID[r.id] = r; });

/* ---------------------------------------------------------------- helpers */
function extOf(name) { var i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1).toLowerCase() : ''; }
function isComment(line) { return /^\s*(?:\/\/|#|\*|\/\*|<!--|--\s)/.test(line); }
function maskLine(line) {
  var out = line;
  SECRET_DEFS.forEach(function (d) {
    if (d.nomask) return;
    out = out.replace(shdGlobal(d.re), function () {
      var m = arguments[0], g = d.group ? arguments[d.group] : m;
      return d.group ? m.replace(g, shdMask(g)) : shdMask(m);
    });
  });
  out = out.replace(/\b([\w.-]*(?:pass(?:word|wd)?|secret|api[_-]?key|apikey|token|private[_-]?key)[\w-]*["']?\s*[:=]\s*)(["'`])([^"'`\s]{8,})\2/ig, function (all, k, q, v) { return PLACEHOLDER.test(v) ? all : k + q + shdMask(v) + q; });
  return out;
}
function fingerprint(rule, rel, line) { return crypto.createHash('sha1').update(rule + '|' + rel + '|' + line.trim()).digest('hex').slice(0, 12); }
function gradeOf(s) { return s >= 90 ? 'A' : s >= 75 ? 'B' : s >= 60 ? 'C' : s >= 40 ? 'D' : 'F'; }
function verdictOf(grade, n) {
  if (!n) return 'Clean. No known risky patterns found.';
  if (grade === 'A') return 'Looking good. Only small things left.';
  if (grade === 'B') return 'Decent. Fix the marked items before you launch.';
  if (grade === 'C') return 'Risky. Fix the red items before you share or deploy.';
  return 'Not safe to deploy. Fix the critical items first.';
}
function computeScore(findings) {
  var pen = 0, seen = {}, counts = { critical: 0, high: 0, medium: 0, low: 0 };
  findings.forEach(function (f) { seen[f.rule] = (seen[f.rule] || 0) + 1; pen += PENALTY[f.sev] * (seen[f.rule] > 3 ? 0.25 : 1); counts[f.sev]++; });
  var s = Math.max(0, Math.round(100 - pen));
  if (counts.critical) s = Math.min(s, 69); else if (counts.high) s = Math.min(s, 89);
  var grade = gradeOf(s);
  return { score: s, grade: grade, counts: counts, verdict: verdictOf(grade, findings.length) };
}
/* ------------------------------------------------------------------- scan */
async function walk(root, isFolder, limits, onFile) {
  var files = [], skipped = 0;
  async function go(dir, depth) {
    var entries; try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i], full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && depth < 12) await go(full, depth + 1); else skipped++; }
      else if (e.isFile()) {
        if (files.length >= limits.maxFiles) { skipped++; continue; }
        files.push(full);
      }
    }
  }
  if (isFolder) await go(root, 0); else files.push(root);
  return { files: files, skipped: skipped };
}

function ruleFor(rule, ext) {
  if (rule.ext && rule.ext.indexOf(ext) < 0) return false;
  return CODE_EXT.indexOf(ext) >= 0 || ext === 'yml' || ext === 'yaml';
}

async function scanTarget(target, onProgress) {
  var started = Date.now();
  var root = target.fsPath, isFolder = !!target.isFolder;
  var base = isFolder ? root : path.dirname(root);
  var limits = { maxFiles: 5000, maxBytes: 1500000, maxFindings: 2000 };
  var w = await walk(root, isFolder, limits);
  var findings = [], priv = {}, scanned = 0, idn = 0, truncated = w.files.length >= limits.maxFiles;
  function add(rule, file, rel, lineNo, line, extra) {
    if (findings.length >= limits.maxFindings) { truncated = true; return null; }
    var isTest = TEST_PATH.test(rel);
    var sev = isTest ? DOWN[rule.sev] : rule.sev;
    var id = 'f' + (++idn);
    var f = { id: id, rule: rule.id, cat: rule.cat, sev: sev, title: extra && extra.title || rule.title, file: rel, line: lineNo, snippet: maskLine(line.trim()).slice(0, 170),
      why: extra && extra.why || rule.why, fix: extra && extra.fix || rule.fix, cwe: rule.cwe || '', owasp: rule.owasp || '', test: isTest, fp: fingerprint(rule.id, rel, line) };
    findings.push(f); priv[id] = Object.assign({ abs: file, line: lineNo, text: line }, extra && extra.priv || {});
    return f;
  }
  for (var fi = 0; fi < w.files.length; fi++) {
    var file = w.files[fi], name = path.basename(file), ext = extOf(name);
    if (fi % 40 === 0) { await new Promise(function (r) { setImmediate(r); }); if (onProgress) onProgress(fi, w.files.length, findings.length); }
    if (SKIP_FILES.test(name)) continue;
    var docker = /^dockerfile(?:\..+)?$/i.test(name);
    if (/^\.env(?:\..+)?$/i.test(name) || ext === 'md' || ext === 'txt' || ext === 'env') continue;
    if (!docker && TEXT_EXT.indexOf(ext) < 0) continue;
    var st; try { st = await fs.promises.stat(file); } catch (e) { continue; }
    if (st.size > limits.maxBytes || st.size === 0) continue;
    var text; try { text = await fs.promises.readFile(file, 'utf8'); } catch (e) { continue; }
    if (text.indexOf('\u0000') >= 0) continue;
    scanned++;
    var rel = path.relative(base, file) || name;
    rel = rel.split(path.sep).join('/');
    var lines = text.split(/\r?\n/);
    var llmVars = {};
    var rules = RULES.filter(function (r) { return ruleFor(r, ext); });
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li]; if (line.length > 2000 || !line.trim()) continue;
      var com = isComment(line);
      var lv = /(?:^|\s)(?:const|let|var)?\s*([A-Za-z_]\w*)\s*=[^=].*/.exec(line); if (lv && LLM_VAR.test(line)) llmVars[lv[1]] = 1;
      for (var ri = 0; ri < rules.length; ri++) {
        var rule = rules[ri];
        if (rule.noComment && com) continue;
        rule.re.lastIndex = 0; var m, n = 0;
        while ((m = rule.re.exec(line)) && n++ < 3) {
          if (!m[0].length) { rule.re.lastIndex++; continue; }
          if (rule.test && !rule.test(line, m, { llmVars: llmVars })) continue;
          var extra = { priv: {} };
          add(rule, file, rel, li + 1, line, extra);
        }
      }
    }
    /* file-level checks */
    if (SERVER.indexOf(ext) >= 0 && !TEST_PATH.test(rel) && /(?:\b(?:app|router)\.(?:post|get|put)\s*\(|@(?:app|router)\.(?:post|get|put)|\bdef\s+\w+\(.*Request)/.test(text) && LLM_CALL.test(text) && !RATE.test(text)) {
      var al = lines.findIndex(function (l) { return LLM_CALL.test(l); });
      add(RULE_BY_ID['ai-injection'], file, rel, al + 1, lines[al], { title: 'AI endpoint with no rate limit', why: 'Anyone can call it again and again. A bot can burn your AI credits in minutes and run up a large bill.', fix: 'Add a limit per user or per IP (express-rate-limit, slowapi) and a daily spending cap in your AI account.', priv: {} });
      var lf = findings[findings.length - 1]; lf.rule = 'ai-rate-limit'; lf.cwe = 'CWE-770'; lf.owasp = OWASP.L10; lf.fp = fingerprint('ai-rate-limit', rel, lines[al]);
    }
    var cfg = { cat: 'config', sev: 'medium', cwe: '', owasp: '' };
    function addCfg(id, sev, title, why, fix, lineNo, cwe, owasp) {
      add({ id: id, cat: 'config', sev: sev, title: title, why: why, fix: fix, cwe: cwe, owasp: owasp }, file, rel, lineNo, lines[lineNo - 1] || name, { priv: {} });
    }
    if (name === 'package.json') {
      try {
        var pj = JSON.parse(text), bad = [];
        ['dependencies', 'devDependencies'].forEach(function (k) { Object.keys(pj[k] || {}).forEach(function (d) { var v = String(pj[k][d]).trim(); if (v === '*' || v === 'latest' || v === '') bad.push(d); }); });
        if (bad.length) addCfg('cfg-unpinned', 'medium', 'Packages with no fixed version', 'Every install can pull a new version, including a hacked one. ' + bad.slice(0, 4).join(', ') + (bad.length > 4 ? ' and more' : '') + '.', 'Use real versions like "^1.2.3" and commit the lock file.', Math.max(1, lines.findIndex(function (l) { return l.indexOf('"' + bad[0] + '"') >= 0; }) + 1), 'CWE-1104', OWASP.A06);
        Object.keys(pj.scripts || {}).forEach(function (k) { if (/(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:ba)?sh/.test(pj.scripts[k])) addCfg('cfg-pipe-shell', 'high', 'Script downloads and runs code in one step', 'curl ... | sh runs whatever the server sends, even if it was hacked.', 'Download the file, read it, then run it. Or use a package from npm.', Math.max(1, lines.findIndex(function (l) { return l.indexOf('"' + k + '"') >= 0; }) + 1), 'CWE-494', OWASP.A08); });
      } catch (e) { /* not valid JSON: nothing to check */ }
    }
    if (/^requirements.*\.txt$/i.test(name)) {
      var loose = lines.filter(function (l) { return l.trim() && !/^\s*(?:#|-)/.test(l) && !/(?:==|~=|>=|<=|@|===)/.test(l); });
      if (loose.length) addCfg('cfg-unpinned', 'low', loose.length + ' Python package' + (loose.length > 1 ? 's' : '') + ' with no version', 'Every install can pull a newer, changed or hacked version.', 'Pin versions: package==1.2.3 (pip freeze > requirements.txt).', lines.indexOf(loose[0]) + 1, 'CWE-1104', OWASP.A06);
    }
    if (docker) {
      if (!lines.some(function (l) { return /^\s*USER\s+(?!root\b)\S+/i.test(l); })) addCfg('cfg-docker-root', 'medium', 'Container runs as root', 'If someone breaks into the app, they own the whole container.', 'Add a line like: USER node (or create a normal user and use it).', 1, 'CWE-250', OWASP.A05);
      lines.forEach(function (l, i) {
        if (/^\s*FROM\s+\S+:latest\b/i.test(l)) addCfg('cfg-docker-latest', 'low', 'Image uses the "latest" tag', 'The base image can change under you at any build.', 'Pin an exact version, like node:20.11-alpine.', i + 1, 'CWE-1104', OWASP.A06);
      });
    }
  }
  var ignoredSet = target.ignored || new Set();
  var shown = findings.filter(function (f) { return !ignoredSet.has(f.fp); });
  var hiddenCount = findings.length - shown.length;
  shown.sort(function (a, b) { return SEV[b.sev] - SEV[a.sev] || a.file.localeCompare(b.file) || a.line - b.line; });
  var sc = computeScore(shown), cats = {};
  Object.keys(CATS).forEach(function (k) { cats[k] = { label: CATS[k], n: 0 }; });
  shown.forEach(function (f) { cats[f.cat].n++; });
  return { findings: shown, priv: priv, scanned: scanned, skipped: w.skipped, ms: Date.now() - started, score: sc.score, grade: sc.grade, counts: sc.counts, verdict: sc.verdict, cats: cats, ignored: hiddenCount, truncated: truncated, base: base };
}

/* ----------------------------------------------------------------- reports */
function reportMarkdown(r) {
  var L = ['# Security Shield report', '', '- Score: **' + r.score + '/100 (grade ' + r.grade + ')**', '- Checked: ' + r.scanned + ' files in ' + r.ms + ' ms', '- Found: ' + r.counts.critical + ' critical, ' + r.counts.high + ' high, ' + r.counts.medium + ' medium, ' + r.counts.low + ' low', '- ' + r.verdict, ''];
  r.findings.forEach(function (f, i) {
    L.push('## ' + (i + 1) + '. [' + f.sev.toUpperCase() + '] ' + f.title, '', '`' + f.file + ':' + f.line + '`' + (f.cwe ? '  ' + f.cwe : '') + (f.owasp ? '  ' + f.owasp : ''), '', '```', f.snippet, '```', '', '**Why it matters:** ' + f.why, '', '**How to fix:** ' + f.fix, '');
  });
  return L.join('\n');
}
function reportSarif(r) {
  var rules = {}, level = { critical: 'error', high: 'error', medium: 'warning', low: 'note' };
  r.findings.forEach(function (f) { rules[f.rule] = { id: f.rule, name: f.title, shortDescription: { text: f.title }, fullDescription: { text: f.why }, help: { text: f.fix }, properties: { tags: [f.cat, f.cwe, f.owasp].filter(Boolean) } }; });
  return JSON.stringify({ $schema: 'https://json.schemastore.org/sarif-2.1.0.json', version: '2.1.0', runs: [{ tool: { driver: { name: 'CodeScale Security Shield', rules: Object.keys(rules).map(function (k) { return rules[k]; }) } },
    results: r.findings.map(function (f) { return { ruleId: f.rule, level: level[f.sev], message: { text: f.title + '. ' + f.fix }, locations: [{ physicalLocation: { artifactLocation: { uri: f.file }, region: { startLine: f.line } } }] }; }) }] }, null, 2);
}

/* ----------------------------------------------------------------- handler */
function create(deps) {
  var vscode = deps.vscode, ctx = deps.context, last = null, scanning = false, cur = null;
  var IGN = 'codescale-ai.shield.ignored', HIST = 'codescale-ai.shield.history';

  function post(io, msg) { try { io.post(msg); } catch (e) { /* panel closed */ } }
  function toast(io, note, extra) { post(io, Object.assign({ command: 'shdToast', note: note }, extra || {})); }
  function resolveTarget() {
    var gt = (cur && cur.getTarget) || deps.getTarget, gf = (cur && cur.targetIsFolder) || deps.targetIsFolder;
    var t = gt && gt();
    var p = t && (typeof t === 'string' ? t : t.fsPath);
    if (p) { var isDir = gf ? !!gf() : false; try { isDir = fs.statSync(p).isDirectory(); } catch (e) { return null; } return { fsPath: p, isFolder: isDir, workspace: false }; }
    var wf = vscode.workspace && vscode.workspace.workspaceFolders;
    if (wf && wf.length) return { fsPath: wf[0].uri.fsPath, isFolder: true, workspace: true };
    return null;
  }
  function ignoredSet() { return new Set((ctx && ctx.globalState && ctx.globalState.get(IGN)) || []); }
  function hist(key) { var h = (ctx && ctx.workspaceState && ctx.workspaceState.get(HIST)) || {}; return h[key] || []; }
  async function pushHist(key, r) {
    if (!ctx || !ctx.workspaceState) return;
    var h = ctx.workspaceState.get(HIST) || {}; var a = h[key] || [];
    a.push({ t: Date.now(), score: r.score }); h[key] = a.slice(-12);
    try { await ctx.workspaceState.update(HIST, h); } catch (e) { /* history is optional */ }
  }
  function targetInfo() {
    var t = resolveTarget();
    if (!t) return { kind: 'none', name: '' };
    return { kind: t.workspace ? 'workspace' : t.isFolder ? 'folder' : 'file', name: path.basename(t.fsPath) || t.fsPath };
  }
  function strip(r) {
    var key = last ? last.key : '';
    return { command: 'shdScanned', score: r.score, grade: r.grade, verdict: r.verdict, counts: r.counts, cats: r.cats, scanned: r.scanned, skipped: r.skipped, ms: r.ms, ignored: r.ignored, truncated: r.truncated,
      target: targetInfo(), trend: hist(key).map(function (x) { return x.score; }),  findings: r.findings.slice(0, 400) };
  }
  async function runScan(io, note) {
    if (scanning) return; var t = resolveTarget();
    if (!t) { post(io, { command: 'shdScanned', empty: true, target: { kind: 'none', name: '' } }); return; }
    scanning = true; t.ignored = ignoredSet();
    try {
      var r = await scanTarget(t, function (done, total, found) { post(io, { command: 'shdProgress', done: done, total: total, found: found }); });
      last = Object.assign(r, { key: t.fsPath, target: t }); await pushHist(t.fsPath, r);
      var out = strip(r); if (note) out.note = note; post(io, out);
    } catch (e) { toast(io, 'Scan stopped: ' + String(e && e.message || e).split('\n')[0]); post(io, { command: 'shdScanned', failed: true, target: targetInfo() }); }
    finally { scanning = false; }
  }
  function contextFor(f, p) {
    var src; try { src = fs.readFileSync(p.abs, 'utf8').split(/\r?\n/); } catch (e) { return ''; }
    var a = Math.max(0, p.line - 7), b = Math.min(src.length, p.line + 6);
    return src.slice(a, b).map(function (l, i) { return (a + i + 1) + (a + i + 1 === p.line ? ' >> ' : '    ') + maskLine(l); }).join('\n');
  }
  async function explain(io, id) {
    var f = last && last.findings.find(function (x) { return x.id === id; }), p = last && last.priv[id];
    if (!f || !p) { toast(io, 'Scan again, then try once more.'); return; }
    var client = null; try { client = deps.getClient && deps.getClient(); } catch (e) { client = null; }
    if (!client) { toast(io, 'The AI is not set up yet. Add your Groq key in CodeScale first.'); return; }
    var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, 60000);
    try {
      var res = await client.chat.completions.create({ model: deps.MODEL, temperature: 0.2, max_completion_tokens: 700, messages: [
        { role: 'system', content: 'You are a friendly security mentor for beginner "vibe coders". Reply in plain words, under 140 words, no headings. First say what is wrong and what could happen. Then show the corrected version of only the marked line(s) in one code block. Never ask for secrets. Secrets in the code are already hidden with dots.' },
        { role: 'user', content: 'Problem: ' + f.title + '\nFile: ' + f.file + '\n\n' + contextFor(f, p) }] }, { signal: ctl.signal });
      post(io, { command: 'shdExplained', id: id, text: String(res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content || '').trim() || 'The AI sent an empty answer. Try again.' });
    } catch (e) { post(io, { command: 'shdExplained', id: id, text: '', error: 'The AI could not answer: ' + String(e && e.message || e).split('\n')[0] }); }
    finally { clearTimeout(timer); }
  }
  async function exportReport(io, fmt) {
    if (!last) { toast(io, 'Scan first, then export.'); return; }
    var name = { md: 'security-report.md', json: 'security-report.json', sarif: 'security-report.sarif' }[fmt] || 'security-report.md';
    var body = fmt === 'sarif' ? reportSarif(last) : fmt === 'json' ? JSON.stringify({ score: last.score, grade: last.grade, counts: last.counts, findings: last.findings }, null, 2) : reportMarkdown(last);
    var target = await vscode.window.showSaveDialog({ title: 'Save the security report', defaultUri: vscode.Uri.file(path.join(last.base, name)), filters: { Report: [fmt === 'md' ? 'md' : fmt === 'json' ? 'json' : 'sarif'] }, saveLabel: 'Save report' });
    if (!target) return;
    await vscode.workspace.fs.writeFile(target, Buffer.from(body, 'utf8'));
    toast(io, 'Report saved: ' + path.basename(target.fsPath));
  }
  async function handle(m, io) {
    cur = io;
    try {
      switch (m.command) {
        case 'shdInit': post(io, { command: 'shdState', target: targetInfo(),  hasAI: !!(deps.getClient && (function () { try { return deps.getClient(); } catch (e) { return null; } })()) }); break;
        case 'shdScan': await runScan(io); break;
        case 'shdOpen': {
          var p = last && last.priv[m.id]; if (!p) break;
          var doc = await vscode.workspace.openTextDocument(vscode.Uri.file(p.abs));
          var ed = await vscode.window.showTextDocument(doc, { preview: true });
          var pos = new vscode.Position(Math.max(0, p.line - 1), 0); ed.selection = new vscode.Selection(pos, pos); ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType ? vscode.TextEditorRevealType.InCenter : 0);
          break;
        }
        case 'shdIgnore': {
          var f = last && last.findings.find(function (x) { return x.id === m.id; }); if (!f) break;
          var list = (ctx.globalState.get(IGN) || []).concat([f.fp]).slice(-500); await ctx.globalState.update(IGN, list);
          last.findings = last.findings.filter(function (x) { return x.id !== m.id; }); last.ignored++;
          var sc = computeScore(last.findings); Object.assign(last, { score: sc.score, grade: sc.grade, counts: sc.counts, verdict: sc.verdict });
          Object.keys(last.cats).forEach(function (k) { last.cats[k].n = last.findings.filter(function (x) { return x.cat === k; }).length; });
          var o = strip(last); o.note = 'Ignored. It stays hidden until you press "Show ignored".'; post(io, o); break;
        }
        case 'shdUnignore': await ctx.globalState.update(IGN, []); await runScan(io, 'All ignored items are back.'); break;
        case 'shdExplain': await explain(io, String(m.id || '')); break;
        case 'shdExport': await exportReport(io, String(m.format || 'md')); break;
        case 'shdCheckText': { var t0 = Date.now(); var a = analyzeText(String(m.text || '')); a.command = 'shdTextChecked'; a.ms = Date.now() - t0; post(io, a); break; }
        case 'shdCopy': await vscode.env.clipboard.writeText(String(m.text || '').slice(0, 200000)); toast(io, m.note || 'Copied.'); break;
        default: break;
      }
    } catch (e) { toast(io, 'Security Shield: ' + String(e && e.message || e).split('\n')[0]); }
  }
  return { handle: handle, dispose: function () { /* nothing running in the background */ } };
}

module.exports = { create: create, analyzeText: analyzeText, scanTarget: scanTarget, RULES: RULES, computeScore: computeScore };
