'use strict';
// CodeScale SDI engine: deterministic rules only. No I/O, no AI, no VS Code API,
// so every function can be unit-tested with plain node.
// The AI (or the quick reader below) decides WHAT the system is made of. Everything after that is rules.

const PN = ['Scalability', 'Performance', 'Availability', 'Reliability', 'Consistency', 'Durability', 'Security', 'Cost', 'Maintainability'];
const LV = ['Required', 'High', 'Medium', 'Low'];
const LVF = ['Fix first', 'Important', 'Worth doing', 'Nice to have'];
const PF = { Scalability: 'Handles growth', Performance: 'Feels fast', Availability: 'Stays online', Reliability: 'Copes with failures', Consistency: 'Data is always right', Durability: 'Never loses data', Security: 'Keeps data safe', Cost: 'Affordable to run', Maintainability: 'Easy to change' };
const PD = { Scalability: 'Keeps working as more people arrive.', Performance: 'Answers quickly.', Availability: 'Is up when people need it.', Reliability: 'Keeps going when a part fails.', Consistency: 'Everyone sees correct, matching data.',
    Durability: 'Saved data survives crashes.', Security: 'Only the right people get in.', Cost: 'Running it does not burn money.', Maintainability: 'Developers can change it safely.' };
const TL = { money: 'Handles money', pii: 'Personal details', readHeavy: 'Read a lot', writeHeavy: 'Changed a lot', critical: 'Must always work', async: 'Background work', realtime: 'Live updates', publicContent: 'Public content', auth: 'Login and access' };
const CONTEXTS = { shop: 'Shop or marketplace', fin: 'Banking or payments', soc: 'Social or community', api: 'General API' };

const Q = [
    { k: 'scale', q: 'How many people will use it each day?', why: 'This sets how much capacity to plan for.', o: ['Under 10 thousand', '10 thousand to 1 million', 'Over 1 million', 'Not sure'], d: '10 thousand to 1 million' },
    { k: 'rw', q: 'Do people mostly look at things, or mostly add and change things?', why: 'Browsing-heavy and update-heavy systems are built differently.', o: ['Mostly look', 'A mix', 'Mostly add and change', 'Not sure'], d: 'Mostly look' },
    { k: 'data', q: 'What is the most sensitive thing you will store?', why: 'This decides how much protection every part needs.', o: ['Public content only', 'Personal details', 'Payments or financial records', 'Not sure'], d: 'Personal details' },
    { k: 'avail', q: 'What happens if it is down for an hour?', why: 'This sets how hard we work to keep it online.', o: ['Few people mind', 'It costs us money', 'It is a serious problem', 'Not sure'], d: 'It costs us money' },
    { k: 'geo', q: 'Where are your users?', why: 'Far-away users need servers closer to them.', adv: 1, o: ['One country or region', 'Several continents', 'Not sure'], d: 'One country or region' },
    { k: 'budget', q: 'How tight is the budget?', why: 'A tight budget rules out expensive safety nets.', adv: 1, o: ['Very tight', 'Moderate', 'Flexible', 'Not sure'], d: 'Moderate' },
    { k: 'team', q: 'Who will build and run it?', why: 'Small teams need simpler setups.', adv: 1, o: ['One person or a small team', 'Several teams', 'Not sure'], d: 'One person or a small team' }
];

// ---------------------------------------------------------------- what the system is made of
// Capabilities a system can have. The quick reader matches your words to these; the AI can invent its own parts.
const CAPS = [
    { id: 'accounts', name: 'Accounts', words: /\b(users?|customers?|members?|accounts?|log ?in|sign ?up|register|profiles?|people|owners?|buyers?|sellers?|drivers?|riders?|patients?|students?|clients?)\b/, does: 'Sign-up, login and who is allowed to do what', traits: { auth: true, pii: true, critical: true }, entities: ['User(id, email, role)'], apis: ['POST /login'] },
    { id: 'catalog', name: 'Catalog', words: /\b(menus?|catalogu?e?s?|products?|items?|restaurants?|listings?|browse|marketplace|courses?|movies?|shops?|stores?)\b/, does: 'Lists what people can browse or choose from', traits: { readHeavy: true, publicContent: true }, entities: ['Item(id, owner_id, title, price)'], apis: ['GET /items?cursor='] },
    { id: 'orders', name: 'Orders', words: /\b(orders?|cart|checkout|purchase|buy|bookings?|book|reserve|reservations?|appointments?|tickets?)\b/, does: 'Takes requests and follows them from start to finish', traits: { writeHeavy: true, critical: true }, entities: ['Order(id, user_id, status, total)'], apis: ['POST /orders [safe to retry]', 'GET /orders/{id}'] },
    { id: 'payments', name: 'Payments', words: /\b(pay|payments?|invoices?|billing|subscriptions?|wallet|refunds?|salary|money|transactions?|commission|checkout)\b/, does: 'Charges customers and pays out, safely', traits: { money: true, critical: true, async: true }, externals: ['Payment gateway'], entities: ['Payment(id, order_id, amount, status)'], apis: ['POST /payments [safe to retry]'] },
    { id: 'tracking', name: 'Live Tracking', words: /\b(track|tracking|real[- ]?time|live|gps|maps?|location|eta)\b/, does: 'Shows where things are, as they move', traits: { realtime: true, readHeavy: true }, externals: ['Maps provider'], entities: ['Location(order_id, lat, lng, at)'], apis: ['GET /orders/{id}/location'] },
    { id: 'delivery', name: 'Delivery and Dispatch', words: /\b(deliver\w*|couriers?|dispatch|logistics|shipments?|shipping)\b/, does: 'Assigns drivers and follows each delivery', traits: { realtime: true, writeHeavy: true, critical: true }, entities: ['Delivery(id, order_id, driver_id, status)'], apis: ['POST /deliveries/{id}/assign'] },
    { id: 'matching', name: 'Nearby Matching', words: /\b(nearby|near me|closest|match\w*|around me|in my area)\b/, does: 'Finds the closest or best match', traits: { realtime: true, readHeavy: true }, apis: ['GET /nearby?lat=&lng='] },
    { id: 'notify', name: 'Notifications', words: /\b(notif\w*|alerts?|sms|e-?mail|remind\w*|push)\b/, does: 'Sends messages and alerts', traits: { async: true }, externals: ['Email or SMS provider'], apis: ['POST /notifications'] },
    { id: 'search', name: 'Search', words: /\b(search\w*|find|filters?|discover\w*|recommend\w*)\b/, does: 'Helps people find things quickly', traits: { readHeavy: true }, apis: ['GET /search?q='] },
    { id: 'chat', name: 'Messaging', words: /\b(chat\w*|messages?|messaging|inbox|conversations?|comments?)\b/, does: 'Lets people talk to each other', traits: { realtime: true, writeHeavy: true, pii: true }, entities: ['Message(id, from_id, to_id, body, at)'], apis: ['POST /messages'] },
    { id: 'feed', name: 'Feed', words: /\b(feeds?|timeline|follow\w*|posts?|share|likes?|social)\b/, does: 'Shows a personal stream of posts', traits: { readHeavy: true, realtime: true }, entities: ['Post(id, author_id, body)', 'Follow(follower_id, followee_id)'], apis: ['GET /feed?cursor='] },
    { id: 'media', name: 'Media Storage', words: /\b(photos?|images?|videos?|upload\w*|files?|documents?|media|stream\w*)\b/, does: 'Stores and serves photos, videos and files', traits: { readHeavy: true, publicContent: true }, externals: ['File storage and CDN'], entities: ['Media(id, owner_id, url)'], apis: ['POST /media'] },
    { id: 'reviews', name: 'Ratings and Reviews', words: /\b(reviews?|ratings?|rate|feedback|stars)\b/, does: 'Collects and shows opinions', traits: { readHeavy: true, publicContent: true, pii: true }, entities: ['Review(id, item_id, rating, text)'], apis: ['POST /reviews'] },
    { id: 'analytics', name: 'Reports and Analytics', words: /\b(analytics?|reports?|dashboards?|insights?|statistics|metrics|profit|loss|revenue|sales)\b/, does: 'Turns activity into reports', traits: { readHeavy: true, async: true }, apis: ['GET /reports/{id}'] },
    { id: 'stock', name: 'Stock', words: /\b(stock|inventory|warehouse|supplies|supply)\b/, does: 'Tracks what is available', traits: { writeHeavy: true, critical: true }, entities: ['StockLevel(item_id, quantity)'], apis: ['POST /stock/adjust'] },
    { id: 'scheduling', name: 'Scheduling', words: /\b(schedul\w*|calendar|slots?|availability|shifts?)\b/, does: 'Manages time slots and availability', traits: { writeHeavy: true }, entities: ['Slot(id, owner_id, start, end)'], apis: ['GET /slots'] },
    { id: 'ai', name: 'AI Assistant', words: /\b(ai|chatbot|assistant|predict\w*|machine learning|gpt|llm)\b/, does: 'Answers questions or makes predictions', traits: { async: true }, externals: ['AI model provider'], apis: ['POST /assistant'] },
    { id: 'admin', name: 'Admin Console', words: /\b(admin\w*|moderat\w*|back-?office|manage\w*)\b/, does: 'Lets staff manage the system', traits: { auth: true, pii: true }, apis: ['GET /admin/overview'] }
];
const CAPS_LIST = CAPS.map(c => ({ id: c.id, name: c.name, does: c.does }));

const TRAITS = Object.keys(TL);
const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

// Accepts untrusted JSON and returns a clean model, or null when it is unusable.
function validateModel(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.components)) return null;
    const seen = new Set(), comps = [];
    for (const c of raw.components.slice(0, 8)) {
        const name = clip(c && c.name, 28), key = name.toLowerCase();
        if (!name || seen.has(key)) continue;
        seen.add(key);
        const traits = {}; TRAITS.forEach(k => { traits[k] = !!(c.traits && c.traits[k]); });
        comps.push({ name, does: clip(c.does, 120), traits, keep: c.keep !== false });
    }
    if (comps.length < 2) return null;
    const list = (a, n, len) => (Array.isArray(a) ? a : []).slice(0, n).map(x => clip(x, len)).filter(Boolean);
    const questions = (Array.isArray(raw.questions) ? raw.questions : []).slice(0, 3)
        .map((q, i) => ({ k: 'q' + (i + 1), q: clip(q && q.q, 120), o: list(q && q.o, 4, 40) })).filter(q => q.q && q.o.length >= 2);
    return { label: clip(raw.label, 40) || 'Your app', summary: clip(raw.summary, 300), components: comps, functional: list(raw.functional, 8, 120),
        externals: list(raw.externals, 6, 40), entities: list(raw.entities, 10, 120), apis: list(raw.apis, 12, 80), questions };
}

const uniq = a => [...new Set(a)];
function modelFromCaps(ids, label) {
    const cs = uniq(ids).map(id => CAPS.find(c => c.id === id)).filter(Boolean).slice(0, 8);
    if (cs.length < 2) return null;
    return validateModel({ label: label || 'Your app', summary: 'Your idea comes down to ' + cs.length + ' main parts: ' + cs.map(c => c.name).join(', ') + '.',
        components: cs.map(c => ({ name: c.name, does: c.does, traits: c.traits })), functional: cs.map(c => c.does),
        externals: uniq(cs.flatMap(c => c.externals || [])), entities: uniq(cs.flatMap(c => c.entities || [])), apis: uniq(cs.flatMap(c => c.apis || [])) });
}
// Quick reader: works without AI by matching the user's own words to capabilities. Returns null when it cannot tell.
function readIdea(text) {
    const t = String(text || '').toLowerCase();
    return modelFromCaps(CAPS.filter(c => c.words.test(t)).map(c => c.id));
}
function addCapability(model, id) {
    const m = validateModel(model), c = CAPS.find(x => x.id === id);
    if (!m || !c || m.components.some(x => x.name.toLowerCase() === c.name.toLowerCase()) || m.components.length >= 8) return m;
    m.components.push({ name: c.name, does: c.does, traits: { ...Object.fromEntries(TRAITS.map(k => [k, false])), ...c.traits }, keep: true });
    m.externals = uniq(m.externals.concat(c.externals || [])).slice(0, 6); m.entities = uniq(m.entities.concat(c.entities || [])).slice(0, 10); m.apis = uniq(m.apis.concat(c.apis || [])).slice(0, 12);
    return m;
}

// Deterministic mapping from what a part does to its base priority levels (PN order, 0 = must hold).
function traitsToDigits(t) {
    const d = [2, 2, 2, 2, 2, 2, 2, 2, 2];
    if (t.readHeavy || t.writeHeavy) d[0] = 1;
    if (t.readHeavy || t.realtime) d[1] = 1;
    if (t.realtime) d[0] = 1;
    if (t.critical) { d[2] = 1; d[3] = 1; }
    if (t.money) { d[3] = Math.min(d[3], 1); d[4] = 0; d[5] = 0; d[6] = 1; }
    else if (t.writeHeavy || t.critical) d[4] = 1;
    else if (t.readHeavy) d[4] = 3;
    if (!t.money && (t.pii || t.writeHeavy)) d[5] = 1;
    if (t.pii) d[6] = 1;
    if (t.auth) d[6] = 0;
    if (t.async) d[3] = Math.min(d[3], 2);
    return d.join('');
}

const nf = x => (x >= 100 ? Math.round(x).toLocaleString('en') : String(+x.toPrecision(2)));
const hf = h => (h >= 1 ? nf(h) + ' hours' : Math.round(h * 60) + ' minutes');
const bytes = tb => (tb >= 1 ? nf(tb) + ' TB' : tb * 1e3 >= 1 ? nf(tb * 1e3) + ' GB' : nf(tb * 1e6) + ' MB');
const lower = s => s.charAt(0).toLowerCase() + s.slice(1);

function baseWhy(t, p, l) {
    if (p === 'Consistency') return t.money ? 'It handles money, so the numbers must always add up.' : l <= 1 ? 'Conflicting data here would be visible to people.' : '';
    if (p === 'Durability') return t.money ? 'Money records must never be lost.' : l <= 1 ? 'People rely on what is saved here.' : '';
    if (p === 'Availability') return t.critical ? 'People cannot use the app without it.' : '';
    if (p === 'Reliability') return t.money ? 'A half-finished payment is costly.' : t.critical ? 'A failure here is felt immediately.' : '';
    if (p === 'Scalability') return t.realtime ? 'Updates arrive constantly.' : t.readHeavy ? 'Many people read from it at once.' : t.writeHeavy ? 'It takes many changes.' : '';
    if (p === 'Performance') return t.realtime ? 'People expect live, instant updates.' : t.readHeavy ? 'People expect quick answers.' : '';
    if (p === 'Security') return t.auth ? 'It decides who gets in.' : t.pii ? 'It holds personal details.' : t.money ? 'It touches payments.' : '';
    return '';
}

function priority(c, i, x) {
    let l = +c.d[i];
    const p = PN[i], wr = c.role === 'write', fin = x.a.data.startsWith('Payments') && (c.traits.money || !x.hasMoney), finOther = x.a.data.startsWith('Payments'), w = [baseWhy(c.traits, p, l)];
    const up = (n, t) => { if (n < l) { l = n; w.push(t); } };
    if (p === 'Security') { if (fin) up(0, 'You store payment or financial records.'); else if (finOther || x.a.data === 'Personal details') up(1, finOther ? 'Financial records are stored in this system.' : 'You store personal details.'); }
    if (p === 'Durability' && wr && fin) up(0, 'Financial records must never be lost.');
    if (p === 'Consistency' && wr && fin) up(0, 'Money movements must be exact.');
    if (p === 'Availability' && +c.d[2] <= 1) up(x.t >= 99.99 ? 0 : x.t >= 99.9 ? 1 : 2, 'You said downtime is costly: about ' + hf(x.down) + ' a year is the most you can afford.');
    if (p === 'Cost' && x.a.budget === 'Very tight') up(1, 'The budget is very tight.');
    if (p === 'Performance' && x.a.geo !== 'One country or region') up(1, 'Users on several continents need fast responses.');
    if ((p === 'Performance' || p === 'Scalability') && c.role === 'read' && x.a.rw === 'Mostly look') up(1, 'Most people just browse, so reads dominate.');
    if (p === 'Maintainability' && x.small) up(1, 'A small team must keep things simple.');
    return { l, w: w.filter(Boolean) };
}

const ident = s => s.replace(/\W/g, '');
function mermaid(g) {
    return 'flowchart LR\n  Client-->API[' + g.api + ']\n' + g.mods.map(m => '  API-->' + ident(m) + '[' + m + ']').join('\n') + '\n' +
        g.mods.map(m => '  ' + ident(m) + '-->DB[(PostgreSQL)]').join('\n') + (g.cache ? '\n  ' + ident(g.mods[0]) + '-->Cache' : '') + (g.q ? '\n  ' + ident(g.mods[g.mods.length - 1]) + '-->Queue' : '');
}

// input: { desc, ans, act, model }  ->  JSON-safe design, or null when the idea has no usable parts yet
function design(input) {
    const desc = input.desc || '', act = Math.min(200, Math.max(5, +input.act || 30)), a = {}, as = [];
    const M = input.model ? validateModel(input.model) : readIdea(desc);
    const KM = M && { ...M, components: M.components.filter(c => c.keep) };
    if (!KM || KM.components.length < 2) return null;
    Q.forEach(z => {
        let v = (input.ans || {})[z.k];
        if (!v || v === 'Not sure' || !z.o.includes(v)) { v = z.d; as.push(z.q + ' Assumed: ' + v); }
        a[z.k] = v;
    });
    const dau = { 'Under 10 thousand': 5e3, '10 thousand to 1 million': 2e5, 'Over 1 million': 3e6 }[a.scale];
    const wf = { 'Mostly look': 0.05, 'A mix': 0.3, 'Mostly add and change': 0.7 }[a.rw];
    const t = a.avail === 'Few people mind' ? 99.5 : a.avail === 'It costs us money' ? 99.9 : 99.99;
    const down = (1 - t / 100) * 8766;
    const avg = dau * act / 86400, pk = avg * 3, w = pk * wf, r = pk - w;
    const tb = dau * act * wf * 365 / 1e9, bw = pk * 40 / 1000, inst = Math.max(2, Math.ceil(pk / 200));
    const small = a.team !== 'Several teams' && pk < 2000, glob = a.geo !== 'One country or region';
    const any = f => KM.components.some(f);
    const cache = r > 500, rep = r > 2000 || t >= 99.9, q = w > 100 || any(c => c.traits.async || c.traits.money);
    const shard = w > 1000, multi = t >= 99.99 && glob, cdn = glob || a.data === 'Public content only' || any(c => c.traits.publicContent);
    const money = any(c => c.traits.money), x = { a, t, down, small, hasMoney: money };
    const C = KM.components.map(m => {
        const c = { n: m.name, d: traitsToDigits(m.traits), role: m.traits.readHeavy && !m.traits.writeHeavy ? 'read' : 'write', traits: m.traits };
        const p = PN.map((_, i) => ({ ...priority(c, i, x), p: PN[i] }));
        const reasons = uniq(p.filter(u => u.l <= 1).flatMap(u => u.w)).slice(0, 3);
        return { n: m.name, does: m.does, traits: m.traits, role: c.role, p, top: [...p].sort((u, v) => u.l - v.l).filter(u => u.l <= 1).slice(0, 3),
            must: p.filter(u => u.l === 0).map(u => u.p), improve: p.filter(u => u.l === 1).map(u => u.p).slice(0, 3), why: reasons };
    });
    const cnt = C.map(c => c.must.length), need = Math.max(1, Math.min(3, Math.max(...cnt)));
    const hl = C.filter((c, i) => cnt[i] >= need).map(c => c.n);
    const st = ['PostgreSQL']; if (rep) st.push('Read replica'); if (cache) st.push('Cache'); if (q) st.push('Queue');

    const D = [
        { t: small ? 'Start as one app with clear modules' : 'Split it into separate services', ctx: 'At your busiest it handles about ' + nf(pk) + ' requests per second, and the team is ' + (small ? 'small' : 'large') + '.',
          gain: small ? 'Simple to build and cheap to run' : 'Teams work and scale independently', cost: small ? 'One part cannot grow alone' : 'More to run, and more ways for things to fail between parts',
          alt: small ? 'Split into services later, along the same module lines' : 'Stay as one app while the team is small' },
        { t: 'Keep the data in one reliable database (PostgreSQL)', ctx: money ? 'Money and orders must be recorded exactly, which a transactional database guarantees.' : 'Your data is linked together and needs to stay correct.',
          gain: 'All-or-nothing updates and mature tools', cost: 'It grows upward, not outward, unless you plan for it', alt: 'A document database, if your data is mostly free-form' }
    ];
    if (cache) D.push({ t: 'Add a cache for popular reads', ctx: 'About ' + nf(r) + ' reads per second at peak would otherwise all hit the database.', gain: 'Faster pages and a calmer database', cost: 'Data can be briefly out of date', alt: 'Tune the slow queries first' });
    if (rep) D.push({ t: 'Keep a standby copy of the database', ctx: t >= 99.9 ? 'You can only afford about ' + hf(down) + ' of downtime a year.' : 'It spreads about ' + nf(r) + ' reads per second.', gain: 'If the main database fails, the copy takes over', cost: 'Extra cost, and the copy can lag slightly behind', alt: 'Backups only: cheaper, but recovery is slower' });
    if (q) D.push({ t: 'Do slow or risky work in the background', ctx: money ? 'Payments and follow-up work should not make people wait or get lost.' : 'Some work can happen after the person has their answer.', gain: 'Busy moments are absorbed, and failed jobs can retry', cost: 'Results arrive a moment later, and there is one more thing to watch', alt: 'Do everything while the person waits: simpler but fragile' });
    if (cdn) D.push({ t: 'Serve images and pages from servers near users (CDN)', ctx: glob ? 'Your users are on several continents.' : 'Some of your content is public and the same for everyone.', gain: 'Faster loading and less load on your servers', cost: 'Changes take a moment to show everywhere', alt: 'Serve everything from one place' });
    if (multi) D.push({ t: 'Run in two regions', ctx: 'You can only afford about ' + hf(down) + ' of downtime a year, with users worldwide.', gain: 'Survives a whole data centre going down', cost: 'The most expensive and complex option', alt: 'One region with a fast restore, if you can relax the target' });
    if (shard) D.push({ t: 'Plan how to split the write load', ctx: 'About ' + nf(w) + ' changes per second is more than one database usually handles.', gain: 'Room to grow far beyond one database', cost: 'Cross-cutting queries get harder', alt: 'A bigger machine first' });

    const K = [];
    if (t >= 99.99 && !multi) K.push(['warn', 'You need near-perfect uptime (about ' + hf(down) + ' of downtime a year), but one region cannot promise that if its data centre fails. Run in two regions, or relax the target.']);
    else if (t >= 99.9) K.push(['note', 'About ' + hf(down) + ' of downtime a year is your limit. One data-centre outage could use most of it, so check the business accepts that.']);
    if (a.budget === 'Very tight' && t >= 99.99) K.push(['warn', 'A very tight budget and near-zero downtime pull in opposite directions. One of them has to give.']);
    if (a.budget === 'Very tight' && a.data.startsWith('Payments')) K.push(['warn', 'Security, audit logs and backups for financial data cannot be cut to save money.']);
    if (shard) K.push(['warn', 'Your write load is above what one database usually handles. Plan how to split it before launch.']);
    K.push(['ok', 'At least ' + inst + ' servers, so one failing server does not stop the service.']);
    if (rep) K.push(['ok', 'A standby database exists. Rehearse taking over before you rely on it.']);

    const R = [
        ['The main database stops', rep ? 'New changes pause until the standby takes over. People can still read.' : 'Everything stops until a backup is restored, and recent changes can be lost.', rep ? 'Automate the takeover and practise it.' : 'Add a standby copy and continuous backups.'],
        cache && ['The cache stops', 'The database suddenly takes all reads: about ' + nf(r) + ' per second at peak' + (r > 2000 ? ', more than one database handles comfortably.' : '.'), 'Limit request rates, and warm the cache before bringing traffic back.'],
        q && ['Background work stops', 'Follow-up work is delayed but not lost, as long as jobs are saved in the database first.', 'Save jobs first, retry automatically, and keep a list of jobs that keep failing.'],
        ...KM.externals.map(e => [e + ' is slow or down', 'Anything that depends on it hangs and ties up your servers.', 'Set timeouts, stop calling it when it keeps failing, retry safely, and show people a clear message.']),
        ['A bad release goes out', 'Errors reach every user at once.', 'Release to a few users first, and make rolling back one step.'],
        ['A whole data centre goes down', multi ? 'Traffic moves to the other region.' : 'Everything is offline until it recovers.', multi ? 'Practise switching regions.' : 'Accepted for now. Keep backups in another region.']
    ].filter(Boolean);

    const cap = [['Daily users', nf(dau)], ['Average requests per second', nf(avg)], ['Peak requests per second (3 times the average, assumed)', nf(pk)], ['Reads and changes at peak', nf(r) + ' and ' + nf(w)],
        ['New data per year (1 KB per change, assumed)', bytes(tb)], ['Bandwidth at peak (5 KB per response, assumed)', nf(bw) + ' Mbps'], ['Servers (200 requests per second each, assumed)', String(inst)]];
    const thr = [['A cache will help (above 500 reads per second)', r > 500], ['Extra read copies of the database will help (above 2,000 per second)', r > 2000], ['One database may not keep up with changes (above 1,000 per second)', w > 1000]];
    const stats = [{ n: nf(pk), l: 'requests per second at your busiest' }, { n: String(inst), l: 'servers at least, so one can fail safely' }, { n: bytes(tb), l: 'of new data per year' }];

    const top = C.slice().sort((x1, x2) => x2.must.length - x1.must.length || (x2.traits.money ? 1 : 0) - (x1.traits.money ? 1 : 0))[0], musts = top ? top.must.map(p => lower(PF[p])) : [];
    const story = [
        ['What you are building', KM.summary || 'Your idea comes down to ' + C.length + ' main parts: ' + C.map(c => c.n).join(', ') + '.'],
        ['What needs the most care', top && musts.length ? top.n + ' needs the most care. What matters most there: ' + musts.join(', ') + '.' + (top.why[0] ? ' ' + top.why[0] : '') : 'No single part has to be perfect, so spend effort where your users notice most: ' + (C[0].improve[0] ? lower(PF[C[0].improve[0]]) : 'speed') + ' in ' + C[0].n + '.'],
        ['How to build it', small ? 'Start as one app with clear modules and one database. It is simpler and cheaper, and you can split it later.' : 'Split it into separate services so teams can work and scale on their own.'],
        ['How big it needs to be', 'At your busiest, about ' + nf(pk) + ' requests per second, so plan for at least ' + inst + ' servers.'],
        ['What to watch', (K.find(k => k[0] === 'warn') || K.find(k => k[0] === 'note') || [0, 'Nothing in your answers conflicts with this design.'])[1]]
    ];
    const g = { a, as, label: KM.label, dau, avg, pk, w, r, tb, bw, inst, t, down, small, cache, rep, q, shard, multi, cdn, C, hl, mods: C.map(c => c.n), api: small ? 'App server' : 'API gateway', st,
        dec: D, K, R, cap, thr, stats, story, act, desc, model: KM, entities: KM.entities, apis: KM.apis, externals: KM.externals,
        extra: KM.questions.map(z => ({ q: z.q, a: (input.ans || {})['x:' + z.k] || 'Not answered' })) };
    g.mm = mermaid(g);
    return g;
}

// sc: 't' growth, 'd' database failure, 'b' budget cut. Everything here is theoretical.
function whatIf(g, sc, N) {
    if (sc === 't') {
        N = Math.min(100, Math.max(1, +N || 10));
        const p2 = g.pk * N, w2 = g.w * N, r2 = g.r * N, n = [];
        if (r2 > 500 && !g.cache) n.push('Reads pass the point where a cache helps. Add one.');
        if (r2 > 2000 && !g.rep) n.push('Reads pass the point where extra database copies help. Add them.');
        if (w2 > 1000) n.push('Changes pass what one database usually handles. Plan how to split the load.');
        if (!n.length) n.push('No new part is needed at this level, by the rule-of-thumb limits.');
        return { rows: [['Requests per second at peak', nf(g.pk) + ' → ' + nf(p2)], ['Servers needed', g.inst + ' → ' + Math.max(2, Math.ceil(p2 / 200))], ['Reads per second', nf(g.r) + ' → ' + nf(r2)], ['Changes per second', nf(g.w) + ' → ' + nf(w2)]], notes: n, items: [] };
    }
    if (sc === 'd') {
        return { rows: [], items: [], notes: [g.rep ? 'New changes pause until the standby takes over. People can still read.' : 'Everything stops until a backup is restored, and recent changes can be lost.',
            'A 30-minute outage (an assumption) uses about ' + nf(0.5 / g.down * 100) + '% of the ' + hf(g.down) + ' of downtime you can afford in a year.', 'Practise a real takeover to learn the true time.'] };
    }
    const B = [];
    if (g.multi) B.push(['Second region', 'A data-centre outage becomes a full outage.', 'Stays online']);
    if (g.rep) B.push(['Standby database', 'No automatic takeover. Recovery means restoring a backup.', 'Stays online']);
    if (g.q) B.push(['Background work', 'No safe retries, and busy moments hit people directly.', 'Copes with failures']);
    if (g.cache) B.push(['Cache', 'The database works harder and pages get slower.', 'Feels fast']);
    if (g.cdn) B.push(['CDN', 'Far-away users see slower pages.', 'Feels fast']);
    B.push(['Fewer servers', 'Less room for busy moments.', 'Handles growth']);
    return { rows: [], notes: ['What each saving costs you. Items marked “conflict” go against something you told me.'], items: B.map(u => ({ t: u[0], text: u[1], tag: u[2], hit: u[2] === 'Stays online' && g.t >= 99.9 })) };
}

function reportDesign(g, acc) {
    acc = acc || {};
    return 'CodeScale architecture report\n\nIdea: ' + g.desc + '\n\nIn short\n' + g.story.map(s => '- ' + s[0] + ': ' + s[1]).join('\n') +
        '\n\nParts\n' + g.C.map(c => '- ' + c.n + ' (' + c.does + '). Must hold: ' + (c.must.map(p => PF[p]).join(', ') || 'nothing absolute') + '. Worth improving: ' + (c.improve.map(p => PF[p]).join(', ') || 'nothing in particular')).join('\n') +
        (g.externals.length ? '\n\nThird-party services: ' + g.externals.join(', ') : '') + (g.model.functional.length ? '\n\nWhat it must do\n' + g.model.functional.map(f => '- ' + f).join('\n') : '') +
        (g.extra.length ? '\n\nYour answers\n' + g.extra.map(e => '- ' + e.q + ' ' + e.a).join('\n') : '') + '\n\nAssumptions: ' + (g.as.join('; ') || 'none') +
        '\n\nNumbers (calculated, planning figures)\n' + g.cap.map(r => '- ' + r[0] + ': ' + r[1]).join('\n') +
        '\n\nDecisions\n' + g.dec.map((d, i) => '- [' + (acc[i] ? 'Accepted' : 'Proposed') + '] ' + d.t + '. Why: ' + d.ctx + ' Gain: ' + d.gain + '. Cost: ' + d.cost + '. Alternative: ' + d.alt).join('\n') +
        '\n\nThings to watch\n' + g.K.map(k => '- ' + k[1]).join('\n') + '\n\nData model\n' + g.entities.map(e => '- ' + e).join('\n') + '\n\nAPI outline\n' + g.apis.map(e => '- ' + e).join('\n') + '\n\nDiagram (Mermaid)\n' + g.mm + '\n';
}

// ---------------------------------------------------------------- project analysis
// Evidence comes from analyzer/sdi_scan.py. These tables only add meaning and priority.
const RULES = {
    'unbounded-query': { principle: 'Scalability', title: 'Reads the whole table every time', plain: 'This loads every row each time it runs. Fine with 100 rows, painful with 1,000,000.', why: 'The query has no limit or filter, so the work grows with the size of the table.',
        gain: 'Steady speed as data grows', cost: 'Callers need a page or cursor parameter', alt: 'Cache the first page and accept slightly old data',
        steps: ['Choose a page size.', 'Add a limit with an offset or cursor.', 'Return a next-page token to callers.'], verify: 'Run EXPLAIN on the query and time it against a table of realistic size.', wi: 'About {m} times more rows read per request if the table grows {m} times. Estimate from the code shape, not measured.' },
    'query-in-loop': { principle: 'Performance', title: 'Database call inside a loop', plain: 'It asks the database one question per item instead of one question for all items, so it slows down as lists grow.', why: 'Each pass through the loop adds a database round trip (the N+1 pattern).',
        gain: 'One round trip per batch', cost: 'A slightly more complex query', alt: 'Cache the looked-up values',
        steps: ['Collect the ids before the loop.', 'Fetch them in one query.', 'Look results up in memory inside the loop.'], verify: 'Count queries per request before and after, using your ORM query log.', wi: 'Database calls grow with the list size, and calls per second grow about {m} times with traffic. Not measured.' },
    'http-in-loop': { principle: 'Performance', title: 'Network call inside a loop', plain: 'It waits for another service once per item, so total time adds up as lists grow.', why: 'Each pass through the loop waits for a network round trip.',
        gain: 'Time stops growing with the list size', cost: 'Needs batching or limited concurrency', alt: 'Use a batch endpoint if the provider has one',
        steps: ['Check for a batch endpoint.', 'Otherwise call concurrently with a limit.', 'Add timeouts to every call.'], verify: 'Time the request end to end with 1, 10 and 100 items.', wi: 'Waiting time grows with the list size, and open connections grow about {m} times with traffic. Not measured.' },
    'missing-timeout': { principle: 'Reliability', title: 'Network call can wait forever', plain: 'If the other service stops answering, this call never gives up, and your servers fill up with stuck requests.', why: 'The requests library has no timeout by default.',
        gain: 'Failures show up quickly', cost: 'You need a retry or fallback plan', alt: 'Add a circuit breaker',
        steps: ['Pick a timeout from the provider’s normal speed.', 'Pass timeout=… to the call.', 'Decide what happens on timeout: retry, fail or fall back.'], verify: 'Point the call at a deliberately slow server in a test and confirm it gives up.', wi: 'At {m} times the load, a slow provider fills your servers sooner. Not measured.' },
    'unauthenticated-route': { principle: 'Security', title: 'Route has no visible login check', plain: 'Nothing in this file checks who is calling. If nothing else protects it, anyone can use it.', why: 'No auth decorator, dependency or middleware was found for this route in the file. Authentication may be applied elsewhere.',
        gain: 'Only signed-in people reach the data', cost: 'Clients must send a credential', alt: 'Check once in a gateway or middleware',
        steps: ['Confirm whether a gateway or middleware already protects it.', 'If not, add your login check.', 'Add a test that an anonymous request is rejected.'], verify: 'Call the route without credentials and expect 401 or 403.', wi: 'At {m} times the traffic, the same open route is exposed to {m} times more requests.' },
    'non-idempotent-payment': { principle: 'Consistency', title: 'Payment can be charged twice on retry', plain: 'If this call times out and is tried again, the customer can be charged twice.', why: 'The payment call has no idempotency key, so a retry looks like a new payment.',
        gain: 'Retries become safe', cost: 'A key must be stored for each payment', alt: 'Look for an existing charge before retrying',
        steps: ['Create a stable key per payment, such as the order id.', 'Send it with the provider call.', 'Store it so a retry reuses it.'], verify: 'Replay the same request twice in a test and confirm one charge.', wi: 'Retries become more common at {m} times the load, so the chance of a double charge rises.' },
    'swallowed-exception': { principle: 'Reliability', title: 'Errors are silently ignored', plain: 'When something fails here, nobody finds out, so problems show up later and are hard to trace.', why: 'A broad except with no action hides failures.',
        gain: 'Failures become visible', cost: 'You decide what to do per error', alt: 'Catch only the error you expect',
        steps: ['Catch the specific error type.', 'Log it with context, or raise it again.', 'Decide if the caller should retry.'], verify: 'Trigger the error in a test and confirm it is logged or raised.', wi: 'More traffic means more hidden failures with the same blind spot.' },
    'sql-injection-risk': { principle: 'Security', title: 'Database query built from text', plain: 'The query is glued together from strings, so a crafted input can change what it does.', why: 'The query text is assembled with string formatting.',
        gain: 'Input can no longer change the query', cost: 'Queries need placeholders', alt: 'Use your ORM’s query builder',
        steps: ['Replace the formatted values with placeholders.', 'Pass the values as parameters.', 'Test with an input containing a quote character.'], verify: 'Send a single quote as input and confirm the query still treats it as data.', wi: 'Exposure grows with the number of requests that reach this query.' }
};

// Used only when there is no design to take priorities from.
const PRI = {
    shop: { Consistency: [0, 'Customers must never be charged twice.'], Scalability: [1, 'Traffic spikes during sales.'], Security: [1, 'Payment and account data is involved.'], Performance: [1, 'Slow pages lose purchases.'], Reliability: [1, 'A failed checkout is lost revenue.'] },
    fin: { Consistency: [0, 'Balances must always be correct.'], Security: [0, 'Financial data is regulated.'], Reliability: [0, 'An outage blocks customers from their money.'], Scalability: [2, 'Load is steady and predictable.'], Performance: [2, 'Correctness matters more than speed.'] },
    soc: { Scalability: [1, 'Read volume is large and uneven.'], Performance: [1, 'Feeds must feel instant.'], Security: [1, 'Account takeover harms trust.'], Reliability: [2, 'A short outage is tolerable.'], Consistency: [3, 'A feed can be briefly out of date.'] },
    api: { Security: [1, 'An API is exposed to the internet by design.'], Reliability: [1, 'Clients depend on predictable behaviour.'], Consistency: [1, 'Clients retry, so writes must be safe.'], Scalability: [2, 'Depends on adoption.'], Performance: [2, 'Depends on client expectations.'] }
};

function inferContext(project) {
    const names = ((project && project.modules) || []).concat((project && project.files) || []).join(' ').toLowerCase();
    const imps = ((project && project.imports) || []).join(' ').toLowerCase();
    if (/ledger|transfers?|accounts?\b/.test(names) || /plaid|dwolla|ledger/.test(imps)) return { ctx: 'fin', reason: 'Folders or imports mention ledgers, transfers or accounts.' };
    if (/cart|checkout|orders?|catalog|products?/.test(names) || /stripe|shopify|paypal|razorpay/.test(imps)) return { ctx: 'shop', reason: 'Folders or imports mention orders, products or a payment provider.' };
    if (/feed|follow|timeline|posts?|messages?/.test(names)) return { ctx: 'soc', reason: 'Folders mention feeds, posts or follows.' };
    return { ctx: 'api', reason: 'No clear signals, so a general API is assumed. Describe your app to get priorities that fit it.' };
}

// Finds the design part a file belongs to, by comparing names ("payments/charge.py" belongs to Payments).
function matchPart(file, g) {
    const stem = s => s.replace(/(ing|es|s)$/, '');
    const toks = file.toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length > 2).map(stem);
    return g.C.find(c => c.n.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2).map(stem).some(w => toks.some(t => t === w || (w.length > 3 && t.includes(w)) || (t.length > 3 && w.includes(t))))) || null;
}

function enrich(findings, ctx, g) {
    const table = PRI[ctx] || PRI.api;
    return findings.map(f => {
        const m = RULES[f.rule] || {};
        let level, reason, part = null;
        if (g) {
            part = matchPart(f.file, g);
            const rows = (part ? [part] : g.C).map(c => ({ c, p: c.p.find(u => u.p === m.principle) })).filter(u => u.p);
            const best = rows.sort((a, b) => a.p.l - b.p.l)[0];
            level = best ? best.p.l : 2;
            reason = part ? (best && best.p.w.length ? part.n + ': ' + best.p.w.join(' ') : part.n + ' does not especially need this.') : 'No part of your design matches this file, so the strictest need for “' + PF[m.principle].toLowerCase() + '” in your design was used.';
        } else { [level, reason] = table[m.principle] || [2, 'No context rule for this principle.']; }
        return { ...f, principle: m.principle, area: PF[m.principle] || m.principle, title: m.title, plain: m.plain, why: m.why, gain: m.gain, cost: m.cost, alt: m.alt, steps: m.steps, verify: m.verify, wi: m.wi,
            level, levelName: LV[level], levelLabel: LVF[level], reason, component: part ? part.n : f.file.includes('/') ? f.file.split('/')[0] : 'root' };
    }).sort((a, b) => a.level - b.level || a.file.localeCompare(b.file) || a.line - b.line);
}
function summarize(findings) {
    return PN.map(p => ({ p, name: PF[p], n: findings.filter(f => f.principle === p).length })).filter(x => x.n).sort((a, b) => b.n - a.n);
}

// ---------------------------------------------------------------- problems, in the user's own words
const AREAS = [
    { id: 'speed', label: 'It feels slow', re: /slow|latency|lag|speed|takes? (too )?long|loading|freez|hang/i, pr: ['Performance', 'Scalability'], why: 'Slowness usually comes from doing too much work per request, or waiting on something.', checks: ['Queries that read too much or run once per item', 'Calls to other services that wait too long', 'Pages that recompute what could be cached'] },
    { id: 'down', label: 'It breaks or goes offline', re: /down|outage|crash|unavailable|fail|error|broken|not working|stops?/i, pr: ['Reliability', 'Availability'], why: 'Outages usually come from one part failing with nothing to catch it.', checks: ['Parts with no backup or restart', 'Calls with no timeout or retry', 'Errors that are swallowed instead of reported'] },
    { id: 'data', label: 'Data is wrong or duplicated', re: /twice|duplicate|wrong|incorrect|balance|inconsisten|stale|mismatch|missing data|lost data/i, pr: ['Consistency', 'Durability'], why: 'Wrong data usually comes from two things changing it at once, or a retry repeating an action.', checks: ['Actions that are not safe to repeat', 'Updates that are not all-or-nothing', 'Copies of data that can fall out of step'] },
    { id: 'security', label: 'Something is not secure', re: /hack|leak|password|token|unauthori|security|breach|fraud|steal/i, pr: ['Security'], why: 'Security problems usually come from missing checks or secrets in the wrong place.', checks: ['Routes with no login check', 'Secrets stored in code or config', 'Input used without checking'] },
    { id: 'cost', label: 'It costs too much to run', re: /cost|expensive|bill|budget|cloud spend|overspend/i, pr: ['Cost'], why: 'High bills usually come from over-sized resources or wasteful calls.', checks: ['Servers sized for a peak that rarely comes', 'Chatty calls between parts', 'Data that grows without a clean-up'] },
    { id: 'growth', label: 'It struggles as more people use it', re: /traffic|scale|load|growth|more users|peak|busy/i, pr: ['Scalability', 'Performance'], why: 'Growth problems show up where work grows faster than the number of users.', checks: ['State kept on a single server', 'Queries that read everything', 'No easy way to add capacity'] },
    { id: 'money', label: 'We are losing money or sales', re: /loss|losing|profit|revenue|sales|money|churn|abandon|conversion|refund|chargeback/i, pr: ['Consistency', 'Reliability', 'Performance'], why: 'Lost revenue often hides in failed payments, slow checkouts, double charges and refunds.',
      checks: ['Payments that fail or time out without a retry', 'Customers charged twice, then refunded', 'Slow or broken checkout steps that make people leave', 'No way to see failed payments or abandoned orders'] }
];
const PGROUP = { Performance: ['Performance', 'Scalability'], Scalability: ['Performance', 'Scalability'], Reliability: ['Reliability', 'Availability'], Availability: ['Reliability', 'Availability'], Consistency: ['Consistency', 'Durability'], Durability: ['Consistency', 'Durability'], Security: ['Security'] };
const linkEvidence = (principle, findings) => (findings || []).filter(f => (PGROUP[principle] || [principle]).includes(f.principle)).map(f => ({ id: f.id, title: f.title, file: f.file, line: f.line }));
const AREA_LIST = AREAS.map(a => ({ id: a.id, label: a.label }));
function areaResult(a, findings) { return { id: a.id, label: a.label, why: a.why, checks: a.checks, principle: a.pr[0], evidence: [...new Map(a.pr.flatMap(p => linkEvidence(p, findings)).map(e => [e.id, e])).values()] }; }
function diagnose(text, findings) { return AREAS.filter(a => a.re.test(text || '')).map(a => areaResult(a, findings)); }
function diagnoseArea(id, findings) { const a = AREAS.find(x => x.id === id); return a ? [areaResult(a, findings)] : []; }

// Accepts untrusted JSON from the AI and returns causes the UI can show, with code evidence linked by rules.
function validateDiagnosis(raw, findings) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.causes)) return null;
    const list = (a, n, len) => (Array.isArray(a) ? a : []).slice(0, n).map(x => clip(x, len)).filter(Boolean);
    const causes = raw.causes.slice(0, 5).map(c => {
        const principle = PN.find(p => p.toLowerCase() === clip(c && c.principle, 20).toLowerCase()) || '';
        return { title: clip(c && c.title, 90), why: clip(c && c.why, 260), principle, checks: list(c && c.checks, 4, 140), evidence: principle ? linkEvidence(principle, findings) : [] };
    }).filter(c => c.title && c.why);
    return causes.length ? { restated: clip(raw.restated, 200), causes, questions: list(raw.questions, 3, 140) } : null;
}

function reportAnalysis(an, ctx) {
    const F = an.findings;
    return 'CodeScale project analysis\n\nPriorities based on: ' + (an.basis || CONTEXTS[ctx] || ctx) + '\nFiles inspected: ' + an.project.files.length + '\nFindings: ' + F.length +
        '\n\n' + (F.map(f => '- [' + f.levelLabel + ' · ' + f.area + '] ' + f.title + ' at ' + f.file + ':' + f.line + '\n    In plain words: ' + f.plain + '\n    Why it ranks here: ' + f.reason + '\n    Evidence: ' + (f.snippet || '').split('\n')[0].trim() + '\n    How to check: ' + f.verify).join('\n') || 'No findings in the files you approved.') +
        '\n\nLimits: findings are pattern matches on Python source. They are evidence to review, not proof of a defect, and nothing was executed or measured.\n';
}

module.exports = { PN, LV, LVF, PF, PD, TL, Q, CAPS_LIST, CONTEXTS, AREA_LIST, RULES, PRI, validateModel, validateDiagnosis, readIdea, modelFromCaps, addCapability, traitsToDigits,
    design, whatIf, reportDesign, inferContext, enrich, summarize, diagnose, diagnoseArea, linkEvidence, reportAnalysis, nf, hf };
