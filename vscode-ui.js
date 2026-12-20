'use strict';
// VS Code side of the agent: change preview picker, confirmations, dirty-file checks.
// Uses only the standard VS Code API. No webview changes.
const fs = require('fs');
const path = require('path');

function createUi(vscode, storageDir) {
    const previewDir = path.join(storageDir, 'agent', 'preview');

    async function confirm(message, buttons) {
        const answer = await vscode.window.showWarningMessage('CodeScale AI: ' + message, { modal: true }, ...buttons);
        return !!answer;
    }

    async function openDiff(item, changes) {
        const before = fs.existsSync(item.abs) ? vscode.Uri.file(item.abs) : null;
        await fs.promises.mkdir(previewDir, { recursive: true });
        const tmpFor = async (tag, text) => {
            const f = path.join(previewDir, tag + '-' + path.basename(item.abs));
            await fs.promises.writeFile(f, text, 'utf8');
            return vscode.Uri.file(f);
        };
        const after = item.action === 'delete' ? await tmpFor('after', '') : await tmpFor('after', (await changes.read(item.abs)) || '');
        const left = before || await tmpFor('before', '');
        await vscode.commands.executeCommand('vscode.diff', left, after, `${item.rel}: current <-> proposed`, { preview: true });
    }

    // Shows every staged change. The user can open a diff for each and untick files.
    function pickChanges(summary, changes) {
        return new Promise(resolve => {
            const qp = vscode.window.createQuickPick();
            qp.canSelectMany = true;
            qp.ignoreFocusOut = true;
            qp.title = `CodeScale AI: review ${summary.length} change(s)`;
            qp.placeholder = 'Untick anything you do not want. Click the diff icon to inspect. Press Enter to apply.';
            const icon = { create: '$(add)', modify: '$(edit)', delete: '$(trash)', mkdir: '$(folder)' };
            qp.items = summary.map(s => ({
                label: `${icon[s.action] || ''} ${s.action} ${s.rel}`,
                description: s.action === 'mkdir' ? '' : `+${s.add} -${s.del}${s.approx ? ' (approx)' : ''}`,
                detail: s.abs,
                abs: s,
                buttons: s.action === 'mkdir' ? [] : [{ iconPath: new vscode.ThemeIcon('diff'), tooltip: 'Show diff' }]
            }));
            qp.selectedItems = qp.items;
            let done = false;
            qp.onDidTriggerItemButton(e => { openDiff(e.item.abs, changes).catch(err => vscode.window.showErrorMessage('CodeScale AI: ' + err.message)); });
            qp.onDidAccept(() => { done = true; resolve(new Set(qp.selectedItems.map(i => i.abs.abs))); qp.hide(); });
            qp.onDidHide(() => { if (!done) resolve(null); qp.dispose(); });
            qp.show();
        });
    }

    async function dirtyFiles(paths) {
        const set = new Set(paths);
        return vscode.workspace.textDocuments.filter(d => d.isDirty && set.has(d.uri.fsPath)).map(d => d.uri.fsPath);
    }

    async function saveFiles(paths) {
        const set = new Set(paths);
        for (const d of vscode.workspace.textDocuments) if (d.isDirty && set.has(d.uri.fsPath)) await d.save();
    }

    return { confirm, pickChanges, dirtyFiles, saveFiles };
}

module.exports = { createUi };
