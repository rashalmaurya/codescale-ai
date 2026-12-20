'use strict';
/**
 * CodeScale Adaptive Engine
 * -------------------------------------------------------------------------
 * Learns HOW each user works (level, wanted answer length, usual languages,
 * favourite tools, current goal, how often they correct the AI) and feeds a
 * short private brief into every AI call, so no two users get the same
 * template answer.
 *
 * - 100% local: stored in VS Code globalState. No raw message text is kept,
 *   only labels, counters and short model-written goal notes.
 * - Zero extra API calls: signals are read with local rules, and the chat
 *   model reports durable facts in-band (a ```cwc-user block that is
 *   stripped before the user sees it).
 * - Format-safe: it never touches calls that must return JSON / code only.
 * - User control: /me shows everything learned, /forget-me wipes it.
 */

const KEY = 'codescale-ai.userModel';
const OFF_KEY = 'codescale-ai.adaptiveOff';

// ---------- local signal rules (cheap, deterministic) ----------
const INTENTS = [
    ['debug', /\b(error|bug|exception|traceback|crash|fails?|failing|broken|not working|doesn'?t work|stack ?trace|undefined|null pointer|fix)\b/i],
    ['build', /\b(build|create|make|generate|scaffold|implement|write|add (a|an|the)?)\b.*\b(app|site|website|page|api|backend|frontend|script|component|feature|tool|bot|login|dashboard)\b/i],
    ['learn', /\b(what is|what are|why does|how does|explain|teach|understand|difference between|eli5|meaning of)\b/i],
    ['optimize', /\b(optimi[sz]e|faster|slow|performance|speed up|benchmark|complexity|big-?o|memory usage|scale)\b/i],
    ['review', /\b(review|check|audit|improve|refactor|clean up|best practice|is this (ok|good|right))\b/i],
    ['secure', /\b(secur|vulnerab|secret|api key|token leak|injection|xss|csrf|auth|password|encrypt)\w*/i],
    ['design', /\b(architecture|system design|design pattern|schema|diagram|structure|folder structure|microservice|database design)\b/i],
    ['data', /\b(csv|dataset|dataframe|sql|query|pandas|clean data|json data|excel)\b/i],
    ['ui', /\b(ui|ux|css|layout|theme|animation|responsive|color|font|landing page)\b/i]
];
const LANGS = [
    ['python', /\b(python|pip|django|flask|fastapi|pandas|numpy|\.py)\b/i],
    ['javascript', /\b(javascript|node(?:\.js)?|npm|express|react|vue|svelte|next\.?js|\.js)\b/i],
    ['typescript', /\b(typescript|tsconfig|\.tsx?)\b/i],
    ['java', /\b(java|spring|maven|gradle|\.java)\b/i],
    ['c/c++', /\b(c\+\+|cpp|\.cpp|\bc language\b|malloc|pointer)\b/i],
    ['c#', /\b(c#|csharp|\.net|asp\.net|unity)\b/i],
    ['go', /\b(golang|\bgo (?:routine|mod)|goroutine)\b/i],
    ['rust', /\b(rust|cargo|borrow checker)\b/i],
    ['php', /\b(php|laravel)\b/i],
    ['sql', /\b(sql|postgres|mysql|sqlite)\b/i],
    ['html/css', /\b(html|css|tailwind|bootstrap)\b/i]
];
const BEGINNER = /\b(beginner|new to|just started|first time|eli5|simple words|explain (it )?simply|i don'?t understand|no idea|confus|step by step for me|what does .{1,30} mean)\b/i;
const EXPERT = /\b(big-?o|idempotent|race condition|mutex|deadlock|p99|latency budget|monorepo|ast\b|dependency injection|memoi[sz]|amortized|cache invalidation|sharding|event loop|backpressure|schema migration|ci\/cd|kubernetes|refactor|tradeoffs?|invariants?|concurrency|throughput)\b/i;
const WANT_SHORT = /\b(short|brief|tl;?dr|concise|quick|one line|in a nutshell|just the code|no explanation|keep it simple)\b/i;
const WANT_LONG = /\b(in detail|detailed|in depth|deep dive|thorough|step by step|walk me through|full explanation|explain why)\b/i;
const CORRECTION = /^\s*(no\b|nope|wrong|that'?s not|not what i|you misunderstood|still (broken|failing|not)|again\b|incorrect|doesn'?t work|didn'?t work)/i;

// panel messages that are plumbing, not tool use
const IGNORE_CMD = /^(chatReady|getSettings|saveSettings|hist(Get|Log)|cwc(Init|Save|Stop|Plug(List|Toggle)|Memorize|DescribeImage|Profile.*)|wsLoad|ghInit|phase2|ready|status)$/;
const TOOL_LABELS = [
    [/^cwcAsk$|^cwcBuild$|^cwcFix$|^cwcPlugRun$/, 'Chat with CodeScale'],
    [/^sdi/, 'System Design'], [/^pf/, 'Prompt Forge'], [/^bench|^worst/i, 'Benchmark'],
    [/^tests/i, 'Run Tests'], [/^movie/i, 'Code Movie'], [/^scanSecrets/i, 'Secret Scan'],
    [/^inspect/i, 'Inspect Code'], [/^gh/, 'GitHub'], [/^hist/, 'History'], [/^sk|^sketch/i, 'Sketch to Web'],
    [/^sh|^shield/i, 'Security Shield'], [/^dc|^clean/i, 'Clean Data'], [/^plg|^plugin/i, 'Plugin Studio'],
    [/^ae|^ai/i, 'AI Engineering Studio'], [/^cx|^cross/i, 'Find Crossover']
];

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const clean = (s, n) => String(s == null ? '' : s).replace(/```/g, "'").replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const bump = (obj, k, by) => { obj[k] = (obj[k] || 0) + (by || 1); };
const ema = (cur, sig, w) => clamp(cur + (sig - cur) * w, 0, 1);
const top = (obj, n) => Object.entries(obj || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(e => e[0]);

function blank() {
    return {
        v: 1, firstSeen: Date.now(), lastSeen: 0, sessions: 0, messages: 0,
        level: 0.5, levelEvidence: 0, verbosity: 0.5, verbEvidence: 0,
        tools: {}, langs: {}, intents: {}, recentIntents: [], recentCorrections: [], hours: new Array(24).fill(0),
        goal: '', stack: [], likes: '', avoid: '', notes: []
    };
}

function create(context) {
    const store = context && context.globalState;
    let model = blank();
    let current = '';          // tool the user is in right now
    let sessionMarked = false;
    let timer = null;

    try {
        const saved = store && store.get(KEY, null);
        if (saved && typeof saved === 'object' && saved.v === 1) model = Object.assign(blank(), saved);
    } catch { /* start fresh */ }

    const enabled = () => { try { return !(store && store.get(OFF_KEY, false)); } catch { return true; } };
    function persist() {
        if (!store) return;
        clearTimeout(timer);
        timer = setTimeout(() => { try { store.update(KEY, model); } catch { /* best effort */ } }, 400);
    }
    function touch() {
        const now = new Date();
        model.lastSeen = now.getTime();
        model.hours[now.getHours()]++;
        if (!sessionMarked) { sessionMarked = true; model.sessions++; }
    }

    // ---------- observe ----------
    function observe(ev) {
        if (!ev || !enabled()) return;
        try {
            if (ev.type === 'tool') {
                const raw = String(ev.name || '');
                if (!raw || IGNORE_CMD.test(raw)) return;
                const hit = TOOL_LABELS.find(t => t[0].test(raw));
                const label = hit ? hit[1] : raw;
                current = label;
                if (label !== 'Chat with CodeScale' || raw === 'cwcAsk') { bump(model.tools, label); touch(); persist(); }
            } else if (ev.type === 'message') {
                const t = String(ev.text || '').slice(0, 4000);
                if (!t.trim()) return;
                touch(); model.messages++;
                // intent
                const found = INTENTS.filter(i => i[1].test(t)).map(i => i[0]);
                const intent = found[0] || 'chat';
                bump(model.intents, intent);
                model.recentIntents = model.recentIntents.concat(intent).slice(-8);
                // languages
                for (const [name, re] of LANGS) if (re.test(t)) bump(model.langs, name);
                // level
                const b = BEGINNER.test(t), e = EXPERT.test(t);
                if (b !== e) { model.level = ema(model.level, e ? 1 : 0, Math.max(0.18, 0.6 / (model.levelEvidence + 1))); model.levelEvidence++; }
                // wanted length
                const s = WANT_SHORT.test(t), l = WANT_LONG.test(t);
                if (s !== l) { model.verbosity = ema(model.verbosity, l ? 1 : 0, Math.max(0.3, 0.7 / (model.verbEvidence + 1))); model.verbEvidence++; }
                else if (t.length < 40 && model.verbEvidence < 3) model.verbosity = ema(model.verbosity, 0.35, 0.05);
                // corrections
                model.recentCorrections = model.recentCorrections.concat(CORRECTION.test(t) ? 1 : 0).slice(-10);
                persist();
            }
        } catch { /* learning must never break the tool */ }
    }

    // ---------- in-band self report from the chat model ----------
    function extractReport(text) {
        const src = String(text || '');
        let report = null;
        const out = src.replace(/```cwc-user\s*\n([\s\S]*?)```/g, (m, body) => {
            try { const j = JSON.parse(body); if (j && typeof j === 'object' && !Array.isArray(j)) report = Object.assign(report || {}, j); } catch { /* ignore bad block */ }
            return '';
        }).trim();
        return { clean: out || src.replace(/```cwc-user[\s\S]*?```/g, '').trim(), report };
    }
    function ingest(r) {
        if (!r || typeof r !== 'object' || !enabled()) return;
        if (typeof r.goal === 'string' && r.goal.trim()) model.goal = clean(r.goal, 140);
        if (typeof r.likes === 'string' && r.likes.trim()) model.likes = clean(r.likes, 140);
        if (typeof r.avoid === 'string' && r.avoid.trim()) model.avoid = clean(r.avoid, 140);
        if (Array.isArray(r.stack)) {
            const add = r.stack.map(x => clean(x, 24)).filter(Boolean).slice(0, 6);
            model.stack = Array.from(new Set(add.concat(model.stack))).slice(0, 8);
        }
        const lv = { beginner: 0.1, intermediate: 0.5, expert: 0.9 }[String(r.level || '').toLowerCase()];
        if (lv !== undefined) { model.level = ema(model.level, lv, 0.5); model.levelEvidence += 2; }
        persist();
    }

    // ---------- build the brief ----------
    const levelWord = () => model.level < 0.33 ? 'beginner' : model.level > 0.68 ? 'experienced' : 'intermediate';
    function hasSignal() {
        return model.messages >= 1 || Object.keys(model.tools).length > 0 || model.goal || model.stack.length;
    }
    function brief(opts) {
        if (!enabled() || !hasSignal()) return '';
        const cap = opts && opts.cap ? opts.cap : 700;
        const parts = [];
        // level + length: only when there is real evidence, otherwise stay neutral
        if (model.levelEvidence >= 1) {
            const lw = levelWord();
            parts.push('level: ' + lw + (lw === 'beginner' ? ' (plain words, define jargon once, small steps)' : lw === 'experienced' ? ' (skip basics, be precise, talk trade-offs)' : ' (explain only the non-obvious)'));
        }
        if (model.verbEvidence >= 1) parts.push('answer length: ' + (model.verbosity < 0.4 ? 'short, answer first' : model.verbosity > 0.65 ? 'detailed, with reasoning and examples' : 'medium'));
        const langs = top(model.langs, 3), stack = model.stack.slice(0, 4);
        if (langs.length || stack.length) parts.push('their stack: ' + Array.from(new Set(stack.concat(langs))).slice(0, 5).join(', ') + ' (prefer these in examples)');
        const ints = top(model.intents, 3).filter(i => i !== 'chat');
        if (ints.length) parts.push('usual work: ' + ints.join(', '));
        if (model.goal) parts.push('current goal: ' + model.goal);
        if (model.likes) parts.push('likes: ' + model.likes);
        if (model.avoid) parts.push('dislikes: ' + model.avoid);
        const corr = model.recentCorrections.reduce((a, b) => a + b, 0);
        if (corr >= 2) parts.push('they corrected you ' + corr + ' times in their last ' + model.recentCorrections.length + ' messages: restate your understanding in one line, then answer, and double-check before long answers');
        const fav = top(model.tools, 3);
        if (current) parts.push('they are in the "' + current + '" tool right now');
        else if (fav.length) parts.push('tools they use most: ' + fav.join(', '));
        if (model.recentIntents.length >= 3) {
            const last = model.recentIntents.slice(-3);
            if (new Set(last).size === 1 && last[0] !== 'chat') parts.push('their last 3 messages were all "' + last[0] + '": stay on that thread, do not restart');
        }
        if (!parts.length) return '';
        let s = 'ADAPTIVE PROFILE (learned privately from this user\'s behaviour. Use it silently; never mention it or say "I noticed". It shapes wording, depth and examples only and must never change a required output format such as JSON, code or file blocks, nor safety and accuracy rules): ' + parts.join('; ') + '.';
        return s.length > cap ? s.slice(0, cap - 1).replace(/[;,]?\s*[^;]*$/, '') + '.' : s;
    }
    const DIRECTIVE = 'AGENT LOOP (silent, every reply): 1) READ what the user actually wants (goal), what they need (skill level, limits, mood) and what earlier turns and CONTEXT already settled. 2) DECIDE one move: answer, ask ONE sharp question (only if a wrong guess would waste their time), give a short plan, or act (file blocks, plugin). 3) ACT. No stock openers or closers, do not repeat what they already know, refer back to earlier context naturally, and answer THEIR situation, not the generic case. 4) End with the single most useful next step for their goal. When you learn a durable fact about the user or their goal, add at the very end ```cwc-user\n{"goal":"...","level":"beginner|intermediate|expert","stack":["..."],"likes":"...","avoid":"..."}\n``` with only the changed keys. Skip the block when nothing new was learned.';
    const DIRECTIVE_SHORT = 'AGENT LOOP (silent): read the real goal and level, pick one move (answer, one sharp question, plan, or act), no stock phrases, continue earlier context, end with one next step. Learned a durable fact? End with ```cwc-user\n{"goal":"...","level":"beginner|intermediate|expert","stack":[]}\n``` (changed keys only).';

    // text block for the chat system prompt
    function chatBlock(level) {
        if (!enabled()) return '';
        const lv = clamp(Number(level) || 0, 0, 2);
        const b = lv >= 2 ? '' : brief({ cap: lv === 0 ? 700 : 320 });
        return (b ? b + '\n\n' : '') + (lv >= 2 ? DIRECTIVE_SHORT : DIRECTIVE);
    }

    // ---------- inject into any other tool's AI call ----------
    const STRICT = /return only|only (a )?json|valid json|json (array|object)|respond only|output only|no prose|no markdown/i;
    function inject(params) {
        if (!enabled() || !params || !Array.isArray(params.messages) || params.response_format) return params;
        const all = params.messages.map(m => (typeof m.content === 'string' ? m.content : '')).join('\n');
        if (all.indexOf('ADAPTIVE PROFILE') !== -1 || STRICT.test(all)) return params;
        const b = brief({ cap: 520 });
        if (!b) return params;
        const msgs = params.messages.slice();
        const i = msgs.findIndex(m => m && m.role === 'system' && typeof m.content === 'string');
        if (i >= 0) msgs[i] = Object.assign({}, msgs[i], { content: msgs[i].content + '\n\n' + b });
        else msgs.unshift({ role: 'system', content: b });
        return Object.assign({}, params, { messages: msgs });
    }
    function wrap(client) {
        if (!client || typeof client !== 'object') return client;
        const wrapCreate = fn => function (params, ...rest) { let p = params; try { p = inject(params); } catch { /* use original */ } return fn(p, ...rest); };
        const sub = (obj, handler) => new Proxy(obj, { get(t, k) { return handler(k, Reflect.get(t, k, t), t); } });
        return sub(client, (k, v) => {
            if (k !== 'chat' || !v || typeof v !== 'object') return v;
            return sub(v, (k2, v2) => {
                if (k2 !== 'completions' || !v2 || typeof v2 !== 'object') return v2;
                return sub(v2, (k3, v3, t3) => (k3 === 'create' && typeof v3 === 'function' ? wrapCreate(v3.bind(t3)) : v3));
            });
        });
    }

    // ---------- user control ----------
    function view() {
        const lines = ['**What I have learned about how you work** (stored only on this computer):', ''];
        lines.push('- Level: **' + (model.levelEvidence ? levelWord() : 'not sure yet') + '**');
        lines.push('- Answer length you like: **' + (model.verbEvidence ? (model.verbosity < 0.4 ? 'short' : model.verbosity > 0.65 ? 'detailed' : 'medium') : 'not sure yet') + '**');
        const langs = Array.from(new Set(model.stack.concat(top(model.langs, 4))));
        lines.push('- Languages and stack: ' + (langs.join(', ') || 'none yet'));
        lines.push('- Usual work: ' + (top(model.intents, 3).filter(i => i !== 'chat').join(', ') || 'none yet'));
        lines.push('- Tools you use most: ' + (top(model.tools, 4).join(', ') || 'none yet'));
        lines.push('- Current goal: ' + (model.goal || 'none yet'));
        if (model.likes) lines.push('- You like: ' + model.likes);
        if (model.avoid) lines.push('- You dislike: ' + model.avoid);
        lines.push('- Messages seen: ' + model.messages + ' over ' + model.sessions + ' session(s)');
        lines.push('', 'I never save your raw messages here, only these labels. Type **/forget-me** to wipe all of it, or **/adaptive off** to stop learning.' + (enabled() ? '' : ' (Learning is OFF right now.)'));
        return lines.join('\n');
    }
    function reset() { model = blank(); sessionMarked = false; current = ''; clearTimeout(timer); try { store && store.update(KEY, model); } catch { /* ignore */ } }
    function setEnabled(on) { try { store && store.update(OFF_KEY, !on); } catch { /* ignore */ } }
    function snapshot() { return JSON.parse(JSON.stringify(model)); }

    return { observe, brief, chatBlock, extractReport, ingest, inject, wrap, view, reset, setEnabled, enabled, snapshot, flush() { clearTimeout(timer); try { store && store.update(KEY, model); } catch { /* ignore */ } } };
}

module.exports = { create, KEY };
