'use strict';
/* Sketch to Web: extension side.
   The drawing, the animations, the code and the live preview all live in the CodeScale panel (chat.html).
   This file only does what the panel cannot do by itself:
     skInit            send back the last drawing, saved drawings and saved animations
     skDraft           remember the current drawing (small, checked data only)
     skGallerySave     save the drawing under a name        skGalleryLoad / skGalleryDelete
     skAnimSave        save an animation you made           skAnimDelete
     skBunny           the bunny turns your words into a drawing (Groq, or her offline doodle book)
     skPreview         open the finished page next to the editor
     skBrowser         open the finished page in the default browser
     skEditor          open the code in an editor tab
     skAll             preview + browser + code tab + clipboard, all at once
     skSave            save index.html to a folder you pick
     skCopy            copy the code to the clipboard
   Everything the panel sends is size-limited and checked before it is used.
   A picture you choose is traced inside the panel. It is never uploaded anywhere. */
const path = require('path');
const os = require('os');

const KEY = 'codescale-sketch.draft';
const GALLERY_KEY = 'codescale-sketch.gallery';
const ANIM_KEY = 'codescale-sketch.anims';
const MAX_HTML = 400000;
const MAX_BODY = 300000;
const MAX_GALLERY = 20;
const MAX_ANIMS = 40;
const EASES = ['ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear'];
const OL = '#2b2b30';

// ---------------------------------------------------------------- small checkers
function num(v, lo, hi, d) {
    v = Number(v);
    if (!Number.isFinite(v)) return d;
    return Math.min(hi, Math.max(lo, Math.round(v * 100) / 100));
}
function colour(v, d) {
    v = String(v == null ? '' : v).trim();
    if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(v)) return ('#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3]).toLowerCase();
    if (v === 'none') return 'none';
    return d;
}
const idOk = v => /^[a-z0-9]{2,14}$/.test(String(v || ''));

// An animation = a name, a time, an easing and 2 to 8 key frames.
function cleanAnim(a) {
    if (!a || typeof a !== 'object') return null;
    const id = String(a.id || '');
    if (!/^c[a-z0-9]{3,12}$/.test(id)) return null;
    const frames = (Array.isArray(a.frames) ? a.frames : []).slice(0, 8).map(f => {
        if (!f || typeof f !== 'object') return null;
        const o = { p: num(f.p, 0, 100, 0) };
        if (f.x != null) o.x = num(f.x, -400, 400, 0);
        if (f.y != null) o.y = num(f.y, -400, 400, 0);
        if (f.r != null) o.r = num(f.r, -720, 720, 0);
        if (f.s != null) o.s = num(f.s, 0.05, 6, 1);
        if (f.o != null) o.o = num(f.o, 0, 1, 1);
        if (f.h != null) o.h = num(f.h, -360, 360, 0);
        if (f.d != null) o.d = num(f.d, 0, 1, 0);
        return o;
    }).filter(Boolean).sort((x, y) => x.p - y.p);
    if (frames.length < 2) return null;
    return {
        id,
        name: String(a.name || 'My animation').replace(/[^\w .\-]/g, '').slice(0, 24) || 'My animation',
        dur: num(a.dur, 0.2, 20, 2),
        ease: EASES.includes(a.ease) ? a.ease : 'ease-in-out',
        once: !!a.once,
        alt: !!a.alt,
        frames
    };
}

function cleanAnims(list, max) {
    const out = [];
    for (const a of Array.isArray(list) ? list : []) {
        const c = cleanAnim(a);
        if (c && !out.some(x => x.id === c.id)) out.push(c);
        if (out.length >= max) break;
    }
    return out;
}

// Accept only a small, well-formed draft. Anything else is dropped.
function cleanDraft(d) {
    if (!d || typeof d !== 'object') return null;
    const vb = String(d.vb || '');
    const bg = String(d.bg || '');
    const body = String(d.body || '');
    if (!/^[\d. -]{5,60}$/.test(vb) || !/^#[0-9a-f]{6}$/i.test(bg) || body.length > MAX_BODY) return null;
    const o = d.o && typeof d.o === 'object' ? d.o : {};
    return {
        vb, bg, body,
        o: {
            fill: !!o.fill,
            hov: o.hov !== false,
            anim: !!o.anim,
            stagger: o.stagger !== false,
            gAnim: idOk(o.gAnim) ? String(o.gAnim) : '',
            gDur: num(o.gDur, 0.2, 20, 0)
        },
        lib: cleanAnims(d.lib, 12)
    };
}

// ---------------------------------------------------------------- scenes (bunny drawings)
// A scene is {bg, title, shapes:[{t, a:{attrs}}]}. Every number, colour and path is checked.
const PATH_OK = /^[MLHVCQZAmlhvcqza0-9\s.,\-]+$/;
const PTS_OK = /^[0-9\s.,\-]+$/;

function cleanShape(s) {
    if (!s || typeof s !== 'object') return null;
    let t = String(s.t || s.type || '').toLowerCase();
    const a = s.a && typeof s.a === 'object' ? s.a : s;
    const paint = {};
    const fill = colour(a.fill, null);
    const stroke = colour(a.stroke, null);
    paint.fill = fill || 'none';
    if (stroke && stroke !== 'none') {
        paint.stroke = stroke;
        paint['stroke-width'] = num(a.sw != null ? a.sw : a['stroke-width'], 0.5, 14, 3);
        paint['stroke-linejoin'] = 'round';
        paint['stroke-linecap'] = 'round';
    } else if (!fill || fill === 'none') {
        return null;
    }
    if (a['fill-rule'] === 'evenodd') paint['fill-rule'] = 'evenodd';
    const X = v => num(v, -20, 660, 0);
    const Y = v => num(v, -20, 420, 0);
    if (t === 'rect') {
        const w = num(a.w != null ? a.w : a.width, 1, 700, 0), h = num(a.h != null ? a.h : a.height, 1, 440, 0);
        if (!w || !h) return null;
        return { t: 'rect', a: Object.assign({ x: X(a.x), y: Y(a.y), width: w, height: h }, paint) };
    }
    if (t === 'circle') {
        const r = num(a.r, 0.5, 400, 0); if (!r) return null;
        return { t: 'ellipse', a: Object.assign({ cx: X(a.cx), cy: Y(a.cy), rx: r, ry: r }, paint) };
    }
    if (t === 'ellipse') {
        const rx = num(a.rx, 0.5, 400, 0), ry = num(a.ry, 0.5, 400, 0);
        if (!rx || !ry) return null;
        return { t: 'ellipse', a: Object.assign({ cx: X(a.cx), cy: Y(a.cy), rx, ry }, paint) };
    }
    if (t === 'line') {
        if (!paint.stroke) return null;
        return { t: 'line', a: Object.assign({ x1: X(a.x1), y1: Y(a.y1), x2: X(a.x2), y2: Y(a.y2) }, paint, { fill: 'none' }) };
    }
    if (t === 'polygon') {
        const pts = String(a.pts != null ? a.pts : a.points || '');
        if (!PTS_OK.test(pts) || pts.length > 700 || pts.trim().split(/[\s,]+/).length < 6) return null;
        return { t: 'polygon', a: Object.assign({ points: pts.trim() }, paint) };
    }
    if (t === 'path') {
        const d = String(a.d || '').trim();
        if (!PATH_OK.test(d) || d.length > 1600 || !/^[Mm]/.test(d)) return null;
        return { t: 'path', a: Object.assign({ d }, paint) };
    }
    return null;
}

function cleanScene(raw) {
    const shapes = [];
    for (const s of (raw && raw.shapes) || []) {
        const c = cleanShape(s);
        if (c) shapes.push(c);
        if (shapes.length >= 90) break;
    }
    if (!shapes.length) return null;
    return {
        title: String((raw && raw.title) || 'My drawing').replace(/[^\w .,'\-]/g, '').slice(0, 40) || 'My drawing',
        bg: colour(raw && raw.bg, '#f8f2cf') === 'none' ? '#f8f2cf' : colour(raw && raw.bg, '#f8f2cf'),
        shapes
    };
}

// The model is asked for flat objects, so one cut-off answer still gives every complete shape before the cut.
function parseScene(text) {
    text = String(text || '');
    const at = text.indexOf('"shapes"');
    const head = at >= 0 ? text.slice(0, at) : text;
    const bg = /"bg"\s*:\s*"(#[0-9a-fA-F]{3,6})"/.exec(head);
    const title = /"title"\s*:\s*"([^"]{1,60})"/.exec(head);
    const shapes = [];
    const re = /\{[^{}]*\}/g;
    const tail = at >= 0 ? text.slice(at) : text;
    let m;
    while ((m = re.exec(tail))) {
        try { shapes.push(JSON.parse(m[0])); } catch { /* skip a broken shape */ }
    }
    return cleanScene({ bg: bg && bg[1], title: title && title[1], shapes });
}

const SCENE_RULES = `You are the CodeScale bunny, a cute artist. Turn the description into a flat, friendly cartoon vector drawing on a 640 wide, 400 high canvas.
Reply with ONE JSON object and nothing else:
{"title":"short name","bg":"#rrggbb","shapes":[ ... ]}
Each shape is a FLAT object (no nesting) in one of these forms:
{"t":"rect","x":0,"y":0,"w":10,"h":10,"fill":"#rrggbb","stroke":"#2b2b30","sw":3}
{"t":"ellipse","cx":0,"cy":0,"rx":10,"ry":10,"fill":"#rrggbb","stroke":"#2b2b30","sw":3}
{"t":"polygon","pts":"x,y x,y x,y","fill":"#rrggbb","stroke":"#2b2b30","sw":3}
{"t":"line","x1":0,"y1":0,"x2":10,"y2":10,"stroke":"#2b2b30","sw":4}
{"t":"path","d":"M 10 10 C 20 0 30 0 40 10 Z","fill":"#rrggbb","stroke":"#2b2b30","sw":3}
Rules: 18 to 55 shapes, ordered back to front (sky and ground first, details last). Keep everything inside the canvas. Bold dark outlines (stroke #2b2b30, sw 3 to 5), bright friendly colours, simple readable shapes, clear composition filling the canvas. Paths use ONLY the absolute commands M L H V C Q A Z. Use "fill":"none" for outline-only shapes. No text, no images, no scripts, no comments.`;

// ---------------------------------------------------------------- the bunny's offline doodle book
const R4 = n => Math.round(n * 10) / 10;
const paint = (fill, sw) => ({ fill, stroke: OL, 'stroke-width': sw || 3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
const dR = (x, y, w, h, fill) => ({ t: 'rect', a: Object.assign({ x: R4(x), y: R4(y), width: R4(w), height: R4(h) }, paint(fill)) });
const dE = (cx, cy, rx, ry, fill, noLine) => ({ t: 'ellipse', a: Object.assign({ cx: R4(cx), cy: R4(cy), rx: R4(rx), ry: R4(ry) }, noLine ? { fill, stroke: fill, 'stroke-width': 1 } : paint(fill)) });
const dP = (pts, fill) => ({ t: 'polygon', a: Object.assign({ points: pts.map(p => R4(p[0]) + ',' + R4(p[1])).join(' ') }, paint(fill)) });
const dPath = (d, fill, sw) => ({ t: 'path', a: Object.assign({ d }, paint(fill, sw)) });
const dL = (x1, y1, x2, y2, stroke, sw) => ({ t: 'line', a: { x1: R4(x1), y1: R4(y1), x2: R4(x2), y2: R4(y2), fill: 'none', stroke: stroke || OL, 'stroke-width': sw || 3, 'stroke-linecap': 'round' } });
const blob = (list, fill) => list.map(b => dE(b[0], b[1], b[2], b[3], fill)).concat(list.map(b => dE(b[0], b[1], b[2] - 2, b[3] - 2, fill, true)));

const DOODLES = {
    sun: (x, y) => {
        const out = [];
        for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5; out.push(dL(x + Math.cos(a) * 46, y + Math.sin(a) * 46, x + Math.cos(a) * 66, y + Math.sin(a) * 66, '#f2a81d', 5)); }
        out.push(dE(x, y, 36, 36, '#f9d71c'), dE(x - 12, y - 4, 3, 4, OL), dE(x + 12, y - 4, 3, 4, OL), dPath(`M ${x - 10} ${y + 10} Q ${x} ${y + 20} ${x + 10} ${y + 10}`, 'none', 2.5));
        return out;
    },
    moon: (x, y) => [dPath(`M ${x + 12} ${y - 38} A 38 38 0 1 0 ${x + 12} ${y + 38} A 29 29 0 1 1 ${x + 12} ${y - 38} Z`, '#fff3b0', 3)],
    cloud: (x, y) => blob([[x - 34, y, 30, 19], [x, y - 14, 32, 26], [x + 34, y, 30, 19]], '#ffffff'),
    star: (x, y) => {
        const pts = [];
        for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, k = i % 2 ? 15 : 36; pts.push([x + Math.cos(a) * k, y + Math.sin(a) * k]); }
        return [dP(pts, '#ffd93d')];
    },
    rainbow: (x, y) => ['#e8546e', '#f2a81d', '#f9d71c', '#6aa84f', '#2fb5c9', '#6a5acd'].map((c, i) => {
        const r = 118 - i * 12;
        return { t: 'path', a: { d: `M ${x - r} ${y} A ${r} ${r} 0 0 1 ${x + r} ${y}`, fill: 'none', stroke: c, 'stroke-width': 12, 'stroke-linecap': 'butt' } };
    }),
    tree: (x, y) => [dR(x - 9, y - 62, 18, 62, '#8b5a2b')].concat(blob([[x, y - 96, 46, 40], [x - 28, y - 74, 28, 24], [x + 28, y - 74, 28, 24]], '#4caf50'), [dE(x - 12, y - 100, 5, 5, '#e8546e'), dE(x + 18, y - 84, 5, 5, '#e8546e')]),
    house: (x, y) => [
        dR(x + 28, y - 140, 18, 40, '#b5651d'),
        dR(x - 62, y - 84, 124, 84, '#f2d49b'),
        dP([[x - 76, y - 84], [x, y - 148], [x + 76, y - 84]], '#d9534f'),
        dR(x - 15, y - 48, 30, 48, '#8b5a2b'), dE(x + 8, y - 24, 2.5, 2.5, '#f9d71c'),
        dR(x + 26, y - 68, 28, 28, '#9be3f5'), dL(x + 40, y - 68, x + 40, y - 40, OL, 2.5), dL(x + 26, y - 54, x + 54, y - 54, OL, 2.5),
        dR(x - 54, y - 68, 28, 28, '#9be3f5'), dL(x - 40, y - 68, x - 40, y - 40, OL, 2.5), dL(x - 54, y - 54, x - 26, y - 54, OL, 2.5)
    ],
    flower: (x, y) => {
        const out = [dL(x, y, x, y - 54, '#4c9a3a', 5), dE(x - 12, y - 22, 12, 6, '#6aa84f')];
        for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; out.push(dE(x + Math.cos(a) * 15, y - 62 + Math.sin(a) * 15, 10, 10, '#f48fb1')); }
        out.push(dE(x, y - 62, 9, 9, '#f9d71c'));
        return out;
    },
    heart: (x, y) => [dPath(`M ${x} ${y} C ${x - 64} ${y - 48} ${x - 36} ${y - 100} ${x} ${y - 64} C ${x + 36} ${y - 100} ${x + 64} ${y - 48} ${x} ${y} Z`, '#e8546e', 4)],
    mountain: (x, y) => [
        dP([[x - 130, y], [x - 36, y - 150], [x + 70, y]], '#8d99ae'),
        dP([[x - 36, y - 150], [x - 60, y - 110], [x - 44, y - 118], [x - 34, y - 102], [x - 20, y - 118], [x - 8, y - 110]], '#ffffff'),
        dP([[x + 10, y], [x + 80, y - 96], [x + 150, y]], '#a3b0c4')
    ],
    fish: (x, y) => [
        dP([[x + 34, y - 30], [x + 70, y - 54], [x + 70, y - 6]], '#ff9f43'),
        dE(x, y - 30, 42, 24, '#ff9f43'), dE(x - 20, y - 36, 5, 5, '#ffffff'), dE(x - 20, y - 36, 2.4, 2.4, OL),
        dPath(`M ${x - 4} ${y - 46} Q ${x + 4} ${y - 30} ${x - 4} ${y - 14}`, 'none', 2.5),
        dE(x - 56, y - 66, 6, 6, '#ffffff'), dE(x - 46, y - 88, 4, 4, '#ffffff')
    ],
    car: (x, y) => [
        dR(x - 76, y - 44, 152, 32, '#e8546e'),
        dP([[x - 44, y - 44], [x - 26, y - 78], [x + 34, y - 78], [x + 54, y - 44]], '#e8546e'),
        dP([[x - 36, y - 46], [x - 22, y - 72], [x - 2, y - 72], [x - 2, y - 46]], '#bfe9ff'),
        dP([[x + 6, y - 46], [x + 6, y - 72], [x + 30, y - 72], [x + 46, y - 46]], '#bfe9ff'),
        dE(x - 44, y - 10, 19, 19, '#33363b'), dE(x - 44, y - 10, 7, 7, '#cfd3d8'),
        dE(x + 44, y - 10, 19, 19, '#33363b'), dE(x + 44, y - 10, 7, 7, '#cfd3d8')
    ],
    bunny: (x, y) => [
        dE(x + 30, y - 22, 8, 8, '#ffffff'),
        dE(x - 15, y - 112, 8, 26, '#f7f0e6'), dE(x - 15, y - 110, 3.6, 17, '#f5a5b4', true),
        dE(x + 15, y - 112, 8, 26, '#f7f0e6'), dE(x + 15, y - 110, 3.6, 17, '#f5a5b4', true),
        dE(x, y - 34, 32, 32, '#f7f0e6'), dE(x, y - 78, 27, 24, '#f7f0e6'),
        dE(x - 10, y - 80, 3.4, 5, OL), dE(x + 10, y - 80, 3.4, 5, OL),
        dE(x - 19, y - 70, 5, 3.4, '#f5a5b4', true), dE(x + 19, y - 70, 5, 3.4, '#f5a5b4', true),
        dP([[x - 3.5, y - 74], [x + 3.5, y - 74], [x, y - 69]], '#e0788e'),
        dE(x - 14, y - 4, 13, 6, '#f7f0e6'), dE(x + 14, y - 4, 13, 6, '#f7f0e6')
    ]
};
const SKY = ['sun', 'moon', 'cloud', 'star', 'rainbow'];
const WORDS = [
    ['sun', /\b(sun|sunny|sunshine|day)\b/], ['moon', /\b(moon|night|crescent)\b/], ['cloud', /\b(clouds?|cloudy|sky)\b/],
    ['star', /\b(stars?|starry|space)\b/], ['rainbow', /\b(rainbows?)\b/],
    ['mountain', /\b(mountains?|hills?|snow)\b/], ['house', /\b(house|home|cottage|cabin|hut)\b/], ['tree', /\b(trees?|forest|woods?|apple)\b/],
    ['flower', /\b(flowers?|garden|rose|tulip|daisy)\b/], ['heart', /\b(hearts?|love)\b/], ['car', /\b(car|cars|truck|taxi)\b/],
    ['fish', /\b(fish|sea|ocean|underwater|aquarium)\b/], ['bunny', /\b(bunny|bunnies|rabbit|hare)\b/]
];

function offlineScene(prompt) {
    const text = String(prompt || '').toLowerCase();
    const found = [];
    for (const [name, re] of WORDS) { const m = re.exec(text); if (m) found.push({ name, at: m.index }); }
    found.sort((a, b) => a.at - b.at);
    const names = found.map(f => f.name);
    const sea = names.includes('fish');
    const night = names.includes('moon') || names.includes('star');
    const known = names.length > 0;
    if (!known) names.push('bunny', 'flower', 'heart', 'sun');
    const has = n => names.includes(n);
    const shapes = [];
    const bg = sea ? '#8fd3f4' : night ? '#27315c' : '#bfe6ff';
    if (has('rainbow')) shapes.push(...DOODLES.rainbow(320, 250));
    if (has('mountain')) shapes.push(...DOODLES.mountain(has('house') ? 130 : 220, 290));
    const skyAt = { sun: [540, 70], moon: [110, 80], star: [320, 60], cloud: [230, 80] };
    for (const n of SKY) {
        if (n === 'rainbow' || !has(n)) continue;
        shapes.push(...DOODLES[n](skyAt[n][0], skyAt[n][1]));
        if (n === 'star') { shapes.push(...DOODLES.star(470, 120)); shapes.push(...DOODLES.star(80, 170)); }
        if (n === 'cloud') shapes.push(...DOODLES.cloud(460, 110));
    }
    shapes.push({ t: 'rect', a: Object.assign({ x: -4, y: 300, width: 648, height: 104 }, paint(sea ? '#f2d49b' : night ? '#2f6b3f' : '#7ccf6d')) });
    const ground = names.filter(n => !SKY.includes(n) && n !== 'mountain');
    const slots = { 1: [320], 2: [210, 440], 3: [120, 320, 520], 4: [90, 240, 400, 555], 5: [70, 190, 315, 440, 565] };
    const list = ground.slice(0, 5);
    (slots[list.length] || []).forEach((x, i) => {
        const n = list[i];
        if (n === 'fish') shapes.push(...DOODLES.fish(x, 230 + (i % 2) * 70));
        else shapes.push(...DOODLES[n](x, 330));
    });
    return { title: known ? 'Bunny doodle' : 'Bunny surprise', bg, shapes: cleanScene({ shapes }).shapes };
}

// ---------------------------------------------------------------- the extension side
function create({ vscode, context, getClient, getApiKey, MODEL }) {
    let panel = null;

    const text = (value, max) => String(value == null ? '' : value).slice(0, max);

    // The preview page may not run scripts, load remote files or open frames.
    function guarded(html) {
        const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:;">';
        return /<head>/i.test(html) ? html.replace(/<head>/i, '<head>' + csp) : csp + html;
    }

    function openBeside(html) {
        if (!panel) {
            panel = vscode.window.createWebviewPanel(
                'codescaleSketch',
                'Sketch Preview',
                { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
                { enableScripts: false, localResourceRoots: [] }
            );
            panel.onDidDispose(() => { panel = null; });
        } else {
            try { panel.reveal(undefined, true); } catch { /* panel is closing */ }
        }
        panel.webview.html = guarded(html);
    }

    async function openBrowser(html) {
        const dir = path.join(os.tmpdir(), 'codescale-sketch');
        const file = vscode.Uri.file(path.join(dir, 'index.html'));
        await vscode.workspace.fs.createDirectory(vscode.Uri.file(dir));
        await vscode.workspace.fs.writeFile(file, Buffer.from(html, 'utf8'));
        await vscode.env.openExternal(file);
    }

    async function openCode(html) {
        const doc = await vscode.workspace.openTextDocument({ language: 'html', content: html });
        await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true, preview: false });
    }

    function startFolder(getTarget, targetIsFolder) {
        try {
            const target = getTarget && getTarget();
            if (target && targetIsFolder && targetIsFolder()) return target.fsPath;
        } catch { /* use the next choice */ }
        const folders = vscode.workspace.workspaceFolders;
        return (folders && folders[0] && folders[0].uri.fsPath) || os.homedir();
    }

    // ----- saved drawings and animations
    const gallery = () => (Array.isArray(context.globalState.get(GALLERY_KEY, [])) ? context.globalState.get(GALLERY_KEY, []) : []);
    const galleryMeta = () => gallery().map(g => ({ id: g.id, name: g.name, at: g.at, n: g.n }));
    const animList = () => cleanAnims(context.globalState.get(ANIM_KEY, []), MAX_ANIMS);

    // ----- the bunny
    async function askBunny(prompt, post, id) {
        const messages = [
            { role: 'system', content: SCENE_RULES },
            { role: 'user', content: 'Draw: ' + prompt }
        ];
        let reasoning = true;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const body = { model: MODEL, messages, max_completion_tokens: 4200, temperature: 0.6 };
                if (reasoning) body.reasoning_effort = 'low';
                const result = await getClient().chat.completions.create(body);
                const choice = result.choices && result.choices[0];
                return String((choice && choice.message && choice.message.content) || '');
            } catch (error) {
                const msg = String((error && error.message) || error);
                if (reasoning && /reasoning_effort/i.test(msg) && !/rate limit/i.test(msg)) { reasoning = false; continue; }
                if (((error && error.status === 429) || /rate limit|try again in/i.test(msg)) && attempt < 2) {
                    const wait = /try again in ([\d.]+)\s*(ms|s|m)\b/i.exec(msg);
                    let ms = 12000;
                    if (wait) ms = Number(wait[1]) * (wait[2].toLowerCase() === 'ms' ? 1 : wait[2].toLowerCase() === 'm' ? 60000 : 1000);
                    ms = Math.min(30000, Math.max(2000, ms + 1000));
                    post({ command: 'skBunnyNote', id, note: 'Groq needs a short rest. Waiting ' + Math.ceil(ms / 1000) + 's.' });
                    await new Promise(r => setTimeout(r, ms));
                    continue;
                }
                throw error;
            }
        }
        throw new Error('Groq did not answer.');
    }

    async function bunny(message, post) {
        const id = idOk(message.id) ? String(message.id) : 'x';
        const prompt = text(message.prompt, 600).trim();
        if (!prompt) { post({ command: 'skBunnyFail', id, note: 'Tell me what to draw first.' }); return; }
        let scene = null;
        let note = '';
        let hasKey = false;
        try { hasKey = !!(getApiKey && (await getApiKey())); } catch { hasKey = false; }
        if (hasKey && getClient) {
            try {
                scene = parseScene(await askBunny(prompt, post, id));
                if (!scene) note = 'The AI drew nothing I could use, so I used my doodle book.';
            } catch (error) {
                note = 'AI is not available now (' + String((error && error.message) || error).split('\n')[0].slice(0, 90) + '). I used my doodle book.';
            }
        } else {
            note = 'No Groq key yet, so I used my doodle book. Add a key in Settings for any idea.';
        }
        let source = 'ai';
        if (!scene) { scene = offlineScene(prompt); source = 'offline'; }
        post({ command: 'skBunnyDone', id, scene, source, note });
    }

    async function handle(message, ctx) {
        const post = ctx && ctx.post ? ctx.post : () => {};
        post({ command: 'skAck' });
        try {
            switch (message.command) {
                case 'skInit': {
                    post({ command: 'skState', draft: cleanDraft(context.globalState.get(KEY, null)), gallery: galleryMeta(), anims: animList() });
                    return;
                }
                case 'skDraft': {
                    const draft = cleanDraft(message.draft);
                    if (draft) await context.globalState.update(KEY, draft);
                    return;
                }
                case 'skGallerySave': {
                    const draft = cleanDraft(message.draft);
                    if (!draft || !draft.body) { post({ command: 'skToast', note: 'Draw something first, or the drawing is too big to save.' }); return; }
                    const name = text(message.name, 40).replace(/[^\w .,'\-]/g, '').trim() || 'My drawing';
                    const items = gallery().filter(g => g.name !== name);
                    items.unshift(Object.assign({ id: 'g' + Date.now().toString(36), name, at: Date.now(), n: (draft.body.match(/<(path|line|rect|ellipse|polygon)\b/g) || []).length }, draft));
                    await context.globalState.update(GALLERY_KEY, items.slice(0, MAX_GALLERY));
                    post({ command: 'skGallery', items: galleryMeta() });
                    post({ command: 'skToast', note: 'Saved "' + name + '" to My drawings.' });
                    return;
                }
                case 'skGalleryLoad': {
                    const found = gallery().find(g => g.id === String(message.id));
                    const draft = found && cleanDraft(found);
                    if (!draft) { post({ command: 'skToast', note: 'That drawing was not found.' }); return; }
                    post({ command: 'skLoaded', draft, name: found.name });
                    return;
                }
                case 'skGalleryDelete': {
                    await context.globalState.update(GALLERY_KEY, gallery().filter(g => g.id !== String(message.id)));
                    post({ command: 'skGallery', items: galleryMeta() });
                    return;
                }
                case 'skAnimSave': {
                    const a = cleanAnim(message.anim);
                    if (!a) { post({ command: 'skToast', note: 'That animation needs at least 2 steps.' }); return; }
                    const items = animList().filter(x => x.id !== a.id);
                    items.push(a);
                    await context.globalState.update(ANIM_KEY, items.slice(-MAX_ANIMS));
                    post({ command: 'skAnims', items: animList() });
                    post({ command: 'skToast', note: 'Saved animation "' + a.name + '".' });
                    return;
                }
                case 'skAnimDelete': {
                    await context.globalState.update(ANIM_KEY, animList().filter(x => x.id !== String(message.id)));
                    post({ command: 'skAnims', items: animList() });
                    return;
                }
                case 'skBunny': {
                    await bunny(message, post);
                    return;
                }
                case 'skPreview': {
                    openBeside(text(message.html, MAX_HTML));
                    return;
                }
                case 'skBrowser': {
                    await openBrowser(text(message.html, MAX_HTML));
                    post({ command: 'skToast', note: 'Opened in your browser.' });
                    return;
                }
                case 'skEditor': {
                    await openCode(text(message.html, MAX_HTML));
                    post({ command: 'skToast', note: 'Code opened in an editor tab.' });
                    return;
                }
                case 'skAll': {
                    const html = text(message.html, MAX_HTML);
                    const failed = [];
                    const run = async (name, fn) => { try { await fn(); } catch { failed.push(name); } };
                    await run('preview', async () => openBeside(html));
                    await run('browser', () => openBrowser(html));
                    await run('code tab', () => openCode(html));
                    await run('copy', async () => { await vscode.env.clipboard.writeText(html); });
                    post({ command: 'skToast', note: failed.length ? 'Done, except: ' + failed.join(', ') + '.' : 'Preview, browser and code tab are open. Code is copied.' });
                    return;
                }
                case 'skSave': {
                    const base = startFolder(ctx.getTarget, ctx.targetIsFolder);
                    const uri = await vscode.window.showSaveDialog({
                        defaultUri: vscode.Uri.file(path.join(base, 'index.html')),
                        filters: { 'Web page': ['html'] },
                        saveLabel: 'Save website'
                    });
                    if (!uri) { post({ command: 'skToast', note: 'Save cancelled.' }); return; }
                    await vscode.workspace.fs.writeFile(uri, Buffer.from(text(message.html, MAX_HTML), 'utf8'));
                    post({ command: 'skToast', note: 'Saved ' + path.basename(uri.fsPath) + '.' });
                    try { await vscode.commands.executeCommand('vscode.open', uri, { viewColumn: vscode.ViewColumn.Beside, preview: false }); } catch { /* saved anyway */ }
                    return;
                }
                case 'skCopy': {
                    await vscode.env.clipboard.writeText(text(message.text, MAX_HTML));
                    post({ command: 'skToast', note: 'Code copied.' });
                    return;
                }
                default:
                    return;
            }
        } catch (error) {
            post({ command: 'skToast', note: 'Sketch to Web: ' + String((error && error.message) || error).split('\n')[0].slice(0, 160) });
        }
    }

    return { handle };
}

module.exports = { create, _test: { cleanDraft, cleanAnim, cleanScene, parseScene, offlineScene } };