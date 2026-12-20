'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { tmp } = require('./helpers');
const { createUi } = require('../agent/vscode-ui');
const { ChangeSet } = require('../agent/changeset');
const { PathGuard } = require('../agent/safety');

function fakeVscode(over = {}) {
    const calls = { diffs: [], warnings: [] };
    let qp;
    const vscode = {
        calls, get qp() { return qp; },
        ThemeIcon: class { constructor(id) { this.id = id; } },
        Uri: { file: f => ({ fsPath: f, toString: () => 'file://' + f }) },
        commands: { executeCommand: async (...a) => { calls.diffs.push(a); } },
        window: {
            showWarningMessage: async (msg, opts, ...btns) => { calls.warnings.push(msg); return over.answer === undefined ? btns[0] : over.answer; },
            showErrorMessage: () => {},
            createQuickPick() {
                const h = {};
                qp = { items: [], selectedItems: [], show() {}, hide() { h.hide && h.hide(); }, dispose() {}, onDidTriggerItemButton: f => (h.btn = f), onDidAccept: f => (h.accept = f), onDidHide: f => (h.hide = f), _h: h };
                return qp;
            }
        },
        workspace: { textDocuments: over.docs || [] }
    };
    return vscode;
}

test('confirm returns true only when a button is pressed', async () => {
    const d = tmp();
    assert.strictEqual(await createUi(fakeVscode(), d).confirm('x', ['Yes']), true);
    assert.strictEqual(await createUi(fakeVscode({ answer: undefined, docs: [] }), d).confirm('x', ['Yes']), true);
    const v = fakeVscode(); v.window.showWarningMessage = async () => undefined;
    assert.strictEqual(await createUi(v, d).confirm('x', ['Yes']), false);
});

test('pickChanges: returns only ticked files; cancel returns null; diff opens', async () => {
    const root = tmp(), store = tmp();
    fs.writeFileSync(path.join(root, 'a.txt'), 'old');
    const cs = new ChangeSet(new PathGuard([{ path: root, access: 'rw' }]));
    cs.stageWrite('a.txt', 'new'); cs.stageWrite('b.txt', 'bee');
    const summary = await cs.summary();
    const v = fakeVscode();
    const ui = createUi(v, store);
    let p = ui.pickChanges(summary, cs);
    assert.strictEqual(v.qp.items.length, 2);
    assert.strictEqual(v.qp.selectedItems.length, 2, 'all ticked by default');
    await v.qp._h.btn({ item: v.qp.items[0] });
    await new Promise(r => setTimeout(r, 50));
    assert.strictEqual(v.calls.diffs[0][0], 'vscode.diff');
    v.qp.selectedItems = [v.qp.items[1]];
    v.qp._h.accept();
    const set = await p;
    assert.deepStrictEqual([...set], [summary[1].abs]);
    p = ui.pickChanges(summary, cs);
    v.qp.hide();
    assert.strictEqual(await p, null);
});

test('dirtyFiles and saveFiles only touch matching unsaved docs', async () => {
    let saved = [];
    const mk = (f, dirty) => ({ isDirty: dirty, uri: { fsPath: f }, save: async () => { saved.push(f); } });
    const v = fakeVscode({ docs: [mk('/a', true), mk('/b', false), mk('/c', true)] });
    const ui = createUi(v, tmp());
    assert.deepStrictEqual(await ui.dirtyFiles(['/a', '/b']), ['/a']);
    await ui.saveFiles(['/a', '/b']);
    assert.deepStrictEqual(saved, ['/a']);
});
