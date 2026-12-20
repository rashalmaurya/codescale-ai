'use strict';
/* Pet Studio (extension side).
   The chat panel builds the scene and the HTML code. This file only does the VS Code part:
   - opens the code in a real editor and a live preview panel at the same time,
   - keeps both in step while you drag pets in the panel,
   - saves the file, and remembers your scene between sessions.
   Messages all start with "pet". */
const crypto = require('crypto');

const KEY = 'codescale.pets.scene.v1';
const ANIMS = ['none', 'bob', 'wiggle', 'spin', 'float', 'pulse'];
const MAX_HTML = 300000;

const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };

function cleanScene(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, 80).map(it => {
        if (!it || typeof it !== 'object') return null;
        const kind = String(it.kind || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
        if (!kind) return null;
        return {
            kind,
            x: num(it.x, 0, 100, 50),
            y: num(it.y, 0, 100, 50),
            s: num(it.s, 24, 240, 88),
            r: num(it.r, -180, 180, 0),
            f: !!it.f,
            a: ANIMS.includes(it.a) ? it.a : 'none'
        };
    }).filter(Boolean);
}

function create({ vscode, context }) {
    let doc = null;          // the real editor document that holds the code
    let preview = null;      // the live preview panel
    let live = false;        // true while code and preview follow the pet stage
    let post = null;         // posts to the chat panel
    let applying = false;    // true while we write to the editor ourselves
    let editTimer = null;
    let sceneTimer = null;

    const say = note => { try { post && post({ command: 'petToast', note }); } catch { /* chat closed */ } };
    const tellLive = () => { try { post && post({ command: 'petState', live }); } catch { /* chat closed */ } };

    // The preview runs the generated page. It gets its own strict policy and only our own script may run.
    function wrap(html) {
        const nonce = crypto.randomBytes(16).toString('base64');
        const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src data:;">`;
        const withCsp = /<head>/i.test(html) ? html.replace(/<head>/i, m => m + csp) : csp + html;
        return withCsp.replace(/<script>/gi, `<script nonce="${nonce}">`);
    }

    async function fileUri() {
        const dir = context.globalStorageUri;
        await vscode.workspace.fs.createDirectory(dir);
        return vscode.Uri.joinPath(dir, 'pet-scene.html');
    }

    async function replaceText(html) {
        if (!doc || doc.isClosed || doc.getText() === html) return;
        applying = true;
        try {
            const edit = new vscode.WorkspaceEdit();
            edit.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), html);
            await vscode.workspace.applyEdit(edit);
            try { await doc.save(); } catch { /* user may have it open elsewhere */ }
        } finally { applying = false; }
    }

    // Send new code to the editor and the preview together.
    async function push(html) {
        if (doc && !doc.isClosed) {
            await replaceText(html);
        } else {
            doc = null;
            await vscode.workspace.fs.writeFile(await fileUri(), Buffer.from(html, 'utf8'));
        }
        if (preview) preview.webview.html = wrap(html);
    }

    async function openBoth(html) {
        const uri = await fileUri();
        await vscode.workspace.fs.writeFile(uri, Buffer.from(html, 'utf8'));
        if (!doc || doc.isClosed) doc = await vscode.workspace.openTextDocument(uri);
        else await replaceText(html);
        if (!vscode.window.visibleTextEditors.some(e => e.document === doc)) {
            await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: false, preserveFocus: false });
        }
        if (preview) {
            preview.webview.html = wrap(html);
            try { preview.reveal(undefined, true); } catch { /* panel closing */ }
        } else {
            preview = vscode.window.createWebviewPanel(
                'codescalePets',
                'Pet Scene Preview',
                { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
                { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] }
            );
            preview.onDidDispose(() => { preview = null; live = false; tellLive(); });
            preview.webview.html = wrap(html);
        }
    }

    // If you type in the code editor, the preview follows what you type.
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(e => {
            if (applying || !doc || e.document !== doc || !preview) return;
            clearTimeout(editTimer);
            editTimer = setTimeout(() => { if (preview && doc && !doc.isClosed) preview.webview.html = wrap(doc.getText()); }, 350);
        }),
        vscode.workspace.onDidCloseTextDocument(d => { if (d === doc) doc = null; })
    );

    const okHtml = h => typeof h === 'string' && h.length > 0 && h.length <= MAX_HTML;

    async function handle(message, io) {
        post = io && io.post;
        switch (message.command) {
            case 'petInit': {
                const saved = context.globalState.get(KEY, []);
                post({ command: 'petState', scene: cleanScene(saved), live });
                return;
            }
            case 'petScene': {
                clearTimeout(sceneTimer);
                const scene = cleanScene(message.scene);
                sceneTimer = setTimeout(() => { context.globalState.update(KEY, scene); }, 300);
                return;
            }
            case 'petSend': {
                if (!okHtml(message.html)) { say('Add a pet to the stage first.'); return; }
                try {
                    live = true;
                    await openBoth(message.html);
                    tellLive();
                    say('Code and preview are open side by side. They follow your stage.');
                } catch (error) {
                    live = false; tellLive();
                    say('Could not open VS Code panels: ' + String(error && error.message || error).slice(0, 160));
                }
                return;
            }
            case 'petSync': {
                if (!live || !okHtml(message.html)) return;
                try { await push(message.html); } catch { /* a closed editor must not break the chat */ }
                return;
            }
            case 'petLive': {
                live = !!message.on;
                if (live && okHtml(message.html) && (doc || preview)) { try { await push(message.html); } catch { /* ignore */ } }
                tellLive();
                return;
            }
            case 'petSave': {
                if (!okHtml(message.html)) { say('Add a pet to the stage first.'); return; }
                try {
                    const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
                    const target = await vscode.window.showSaveDialog({
                        defaultUri: folder ? vscode.Uri.joinPath(folder.uri, 'pets-scene.html') : undefined,
                        filters: { HTML: ['html'] },
                        saveLabel: 'Save pet scene'
                    });
                    if (!target) return;
                    await vscode.workspace.fs.writeFile(target, Buffer.from(message.html, 'utf8'));
                    await vscode.window.showTextDocument(target, { viewColumn: vscode.ViewColumn.Beside, preview: false });
                    say('Saved ' + target.fsPath.split(/[\\/]/).pop() + '.');
                } catch (error) {
                    say('Could not save: ' + String(error && error.message || error).slice(0, 160));
                }
                return;
            }
            default:
                return;
        }
    }

    return { handle };
}

module.exports = { create, cleanScene };
