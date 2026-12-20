'use strict';
/* Pet Overlay: small pets that live in your REAL code editor.
   Each pet is a tiny picture drawn on a line of code. It sits, walks and hops.
   Hover the pet: a small menu lets you Move it, change its hat, or Remove it.
   Move: press it, then click anywhere in the code. The pet goes there. */
const art = require('./pet-art');

function create({ vscode }) {
    const pets = new Map();
    const subs = [];
    let timer = null;
    let tickNo = 0;
    let moving = null; // id of the pet waiting for your next click

    const cfg = () => vscode.workspace.getConfiguration('codescale-ai');
    const SIZE = () => Math.max(24, Math.min(64, Number(cfg().get('petSize', 34)) || 34));
    const STEP = 4;      // px per tick while walking
    const RANGE = 70;    // px the pet strolls each way from its spot
    const COMMANDS = ['codescale-pet.move', 'codescale-pet.wear', 'codescale-pet.remove'];

    function metrics(ed) {
        const c = vscode.workspace.getConfiguration('editor', ed && ed.document.uri);
        const fs = Number(c.get('fontSize', 14)) || 14;
        const lh = Number(c.get('lineHeight', 0)) || 0;
        return { lh: lh > 8 ? lh : Math.round(fs * 1.5), cw: fs * 0.6 };
    }

    function cmdLink(label, cmd, args) {
        return '[' + label + '](command:' + cmd + '?' + encodeURIComponent(JSON.stringify(args)) + ')';
    }

    function menu(p) {
        const md = new vscode.MarkdownString(undefined, true);
        md.isTrusted = { enabledCommands: COMMANDS };
        const hats = art.WEAR.map(w => (w[0] === p.wear ? '**' + w[1] + '**' : cmdLink(w[1], 'codescale-pet.wear', [p.id, w[0]]))).join(' · ');
        md.appendMarkdown('**' + p.name + '**  ' + cmdLink('Move', 'codescale-pet.move', [p.id]) + '  ·  ' + cmdLink('Remove', 'codescale-pet.remove', [p.id]) + '\n\n');
        md.appendMarkdown('Hat: ' + hats);
        return md;
    }

    function clearEditor(ed) {
        if (!ed) return;
        for (const p of pets.values()) { try { ed.setDecorations(p.type, []); } catch { /* editor closed */ } p.last = ''; }
    }

    function draw() {
        const ed = vscode.window.activeTextEditor;
        if (!ed || !pets.size) return;
        tickNo++;
        const { lh, cw } = metrics(ed);
        const vis = ed.visibleRanges && ed.visibleRanges.length ? ed.visibleRanges[0] : null;
        for (const p of pets.values()) {
            if (tickNo >= p.until) {
                const r = Math.random();
                if (r < 0.3) { p.mode = 'walk'; p.until = tickNo + 14 + Math.floor(Math.random() * 16); if (Math.random() < 0.5) p.dir = -p.dir; }
                else if (r < 0.45) { p.mode = 'play'; p.until = tickNo + 12; }
                else { p.mode = 'rest'; p.until = tickNo + 40 + Math.floor(Math.random() * 30); }
            }
            if (moving === p.id) { p.mode = 'play'; p.until = tickNo + 2; }
            if (p.mode === 'walk') {
                p.x += p.dir * STEP;
                if (p.x > p.home + RANGE) { p.x = p.home + RANGE; p.dir = -1; }
                if (p.x < p.home - RANGE) { p.x = p.home - RANGE; p.dir = 1; }
            }
            let line = Math.min(p.line, ed.document.lineCount - 1);
            if (vis) line = Math.max(vis.start.line, Math.min(line, Math.max(vis.start.line, vis.end.line - 1)));
            const end = ed.document.lineAt(line).range.end;
            const minX = -end.character * cw;               // left edge of the line
            const x = Math.round(Math.max(minX, p.x) / STEP) * STEP;
            const left = p.dir < 0;
            const key = p.mode === 'walk' ? (Math.floor(tickNo / 2) % 2 ? 'A' : 'B') : p.mode === 'play' ? (Math.floor(tickNo / 3) % 2 ? 'H' : 'S') : 'S';
            const sig = line + '|' + x + '|' + key + (left ? 'r' : '') + '|' + p.wear;
            if (sig === p.last) continue;                    // nothing changed: leave it alone so the menu stays open
            p.last = sig;
            const s = p.size, h = Math.round(s * 78 / 76);
            ed.setDecorations(p.type, [{
                range: new vscode.Range(end, end),
                hoverMessage: menu(p),
                renderOptions: {
                    after: {
                        contentIconPath: vscode.Uri.parse(p.frames[key + (left ? 'r' : '')] || p.frames[key]),
                        width: s + 'px',
                        height: h + 'px',
                        margin: '-' + Math.max(0, h - lh) + 'px 0 0 ' + x + 'px'
                    }
                }
            }]);
        }
    }

    function start() { if (!timer) timer = setInterval(() => { try { draw(); } catch { /* keep going */ } }, 150); }
    function stopIfEmpty() { if (!pets.size && timer) { clearInterval(timer); timer = null; } }

    function place(kind, wear) {
        const def = art.BY[kind];
        if (!def) return false;
        if (pets.size >= 5) remove(pets.keys().next().value);
        const ed = vscode.window.activeTextEditor;
        const id = kind + '-' + Date.now() + '-' + Math.floor(Math.random() * 1e4);
        const w = wear || def.dw || 'none';
        pets.set(id, {
            id, kind, name: def.name, wear: w, type: vscode.window.createTextEditorDecorationType({}),
            frames: art.frames(kind, w), size: SIZE(), x: 40, home: 40, dir: 1, mode: 'rest', until: 0, last: '',
            line: ed ? ed.selection.active.line : 0
        });
        start(); draw();
        return id;
    }

    function remove(id) {
        const p = pets.get(id);
        if (!p) return;
        for (const ed of vscode.window.visibleTextEditors) { try { ed.setDecorations(p.type, []); } catch { /* gone */ } }
        p.type.dispose();
        pets.delete(id);
        if (moving === id) moving = null;
        stopIfEmpty();
    }

    function setWear(id, w) {
        const p = pets.get(id);
        if (!p || !art.WEAR.some(x => x[0] === w)) return;
        p.wear = w; p.frames = art.frames(p.kind, w); p.last = '';
        draw();
    }

    subs.push(
        vscode.commands.registerCommand('codescale-pet.move', (id) => {
            if (!pets.has(id)) return;
            moving = id;
            vscode.window.setStatusBarMessage('$(heart) Click in your code where the pet should go', 8000);
        }),
        vscode.commands.registerCommand('codescale-pet.wear', (id, w) => setWear(id, w)),
        vscode.commands.registerCommand('codescale-pet.remove', (id) => remove(id)),
        vscode.window.onDidChangeActiveTextEditor((ed) => { for (const e of vscode.window.visibleTextEditors) if (e !== ed) clearEditor(e); for (const p of pets.values()) p.last = ''; }),
        vscode.window.onDidChangeTextEditorVisibleRanges(() => { if (pets.size) draw(); }),
        vscode.window.onDidChangeTextEditorSelection((ev) => {
            if (!moving || ev.textEditor !== vscode.window.activeTextEditor) return;
            const p = pets.get(moving);
            moving = null;
            if (!p) return;
            const pos = ev.selections[0].active, ed = ev.textEditor;
            const end = ed.document.lineAt(pos.line).range.end;
            p.line = pos.line;
            p.home = (pos.character - end.character) * metrics(ed).cw;   // 0 = line end, negative = over the text
            p.x = p.home; p.mode = 'rest'; p.until = tickNo + 40; p.last = '';
            draw();
        })
    );

    return {
        async handle(message) {
            if (message.command === 'povPlace') {
                if (!place(String(message.kind || ''), typeof message.wear === 'string' ? message.wear : null)) {
                    vscode.window.showWarningMessage('CodeScale Pet: unknown pet.');
                }
            } else if (message.command === 'povRemove') {
                remove(String(message.id || ''));
            } else if (message.command === 'povRemoveAll') {
                for (const id of Array.from(pets.keys())) remove(id);
            }
        },
        dispose() { for (const id of Array.from(pets.keys())) remove(id); subs.forEach(s => s.dispose()); }
    };
}

module.exports = { create };