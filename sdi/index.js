'use strict';
// SDI host module. Wires the webview messages to the engine, the Python scanner,
// permissions, redaction, history and reviewable file changes.
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const engine = require('./engine');
const { redact } = require('./redact');
const { Store } = require('./store');

const SENSITIVE = /(^|\/)(\.env[^/]*|id_rsa[^/]*|[^/]*\.(pem|key|p12|pfx|keystore)|secrets?\.[a-z]+|credentials[^/]*)$/i;
const SKIP_GLOB = '**/{node_modules,.git,.venv,venv,__pycache__,.idea,dist,build}/**';
const ALLOW_KEY = 'sdi.allowIdeaText';

const UNDERSTAND = 'You are a principal software architect. Read the product idea and return ONLY one JSON object, with no prose and no code fences, shaped like: ' +
    '{"label": short name for this kind of system, "summary": one plain sentence, "components": [{"name": 1-3 words, "does": under 15 plain words, "traits": {"money": moves or stores money, "pii": holds personal data, "readHeavy": bool, "writeHeavy": bool, "critical": unusable without it, "async": does background work, "realtime": bool, "publicContent": serves public content, "auth": handles identity or access}}], ' +
    '"functional": [up to 8 short requirements], "externals": [third-party services this idea needs], "entities": ["Name(field, field)"], "apis": ["METHOD /path", adding [safe to retry] to writes that must be safe to repeat], "questions": [up to 3 of {"q": plain question, "o": [2 to 4 short options]}]}. ' +
    'Use 3 to 7 components that are specific to THIS idea, not a generic web stack (no "database" or "frontend" components). Ask only questions the idea does not answer and that would change the architecture. Do not include traffic numbers, costs, latency figures or uptime claims.';
const DIAGNOSE = 'You are a principal software architect helping a non-expert find why something is going wrong. Return ONLY one JSON object, no prose and no code fences: ' +
    '{"restated": the problem in one plain sentence, "causes": [up to 4 of {"title": short plain title, "why": one or two plain sentences on how this could cause the problem, "principle": exactly one of Scalability, Performance, Availability, Reliability, Consistency, Durability, Security, Cost, Maintainability, "checks": [2 to 4 concrete things to look at]}], "questions": [up to 2 plain questions that would narrow it down]}. ' +
    'These are hypotheses to check, not conclusions. Use plain words. Do not invent numbers, measurements or findings.';
const AI_RULES = 'Do not claim to have measured, run or tested anything. Do not invent line numbers, benchmarks, percentages or confidence scores. If you are unsure, say so.';

function parseJson(text) {
    const t = String(text || '').replace(/```(?:json)?/gi, ''), a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}

function create({ vscode, context, enginePython, getClient, MODEL, SECRET_KEY }) {
    const store = new Store(context.globalStorageUri.fsPath);
    let last = null;          // last analysis: { root, ctx, inferred, raw, findings, excluded, g, basis }
    const applied = {};       // finding id -> applied change, for rollback

    const inside = (root, rel) => {
        const p = path.resolve(root, rel), r = path.resolve(root);
        return p === r || p.startsWith(r + path.sep) ? p : null;
    };

    async function pickFiles(root) {
        const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/*.py'), SKIP_GLOB, 500);
        const rels = uris.map(u => path.relative(root, u.fsPath).split(path.sep).join('/')).sort();
        const excluded = rels.filter(r => SENSITIVE.test(r)), offered = rels.filter(r => !SENSITIVE.test(r));
        if (!offered.length) return { approved: [], excluded, none: true };
        const picked = await vscode.window.showQuickPick(offered.map(label => ({ label, picked: true })), {
            canPickMany: true, ignoreFocusOut: true, title: 'Choose the files CodeScale may inspect',
            placeHolder: 'Only ticked files are read. Sensitive files are already left out.'
        });
        return { approved: picked ? picked.map(p => p.label) : null, excluded };
    }

    function runScan(root, files) {
        return new Promise((resolve, reject) => {
            const py = enginePython();
            const child = cp.spawn(py.command, [...py.args, path.join(context.extensionPath, 'analyzer', 'sdi_scan.py'), root], { cwd: context.extensionPath });
            let out = '', err = '';
            const timer = setTimeout(() => { child.kill(); reject(new Error('The scan took longer than 60 seconds.')); }, 60000);
            child.stdout.on('data', d => { out += d; });
            child.stderr.on('data', d => { err += d; });
            child.on('error', e => { clearTimeout(timer); reject(e); });
            child.on('close', code => {
                clearTimeout(timer);
                if (code !== 0) return reject(new Error(err.trim() || 'The scanner exited with code ' + code + '.'));
                try { resolve(JSON.parse(out)); } catch { reject(new Error('The scanner returned unreadable output.')); }
            });
            child.stdin.end(JSON.stringify({ files }));
        });
    }

    function analysisPayload() {
        const { raw, findings, ctx, inferred, excluded, g, basis } = last, p = raw.project;
        return { ctx, inferred, basis, designed: !!g, parts: g ? g.mods : [], contexts: engine.CONTEXTS, summary: engine.summarize(findings), findings: findings.map(f => ({ ...f, applied: !!applied[f.id] })),
            project: { files: p.files.length, loc: p.loc, frameworks: p.frameworks, datastores: p.datastores, externals: p.externals, routes: p.routes.length, unguarded: p.routes.filter(r => !r.guarded).length, modules: p.modules },
            excluded, skipped: raw.skipped, errors: raw.errors };
    }
    function reprioritise() { last.findings = engine.enrich(last.raw.findings, last.ctx, last.g); last.basis = last.g ? 'your design (' + last.g.mods.join(', ') + ')' : 'the app type "' + engine.CONTEXTS[last.ctx] + '"'; }

    // ---- sending anything outside the machine needs a yes. Idea text can be allowed once for good.
    async function consentIdea(what, detail) {
        if (context.globalState && context.globalState.get(ALLOW_KEY)) return true;
        const ok = await vscode.window.showWarningMessage('Send ' + what + ' to Groq?', { modal: true, detail }, 'Send', 'Always allow my idea text');
        if (ok === 'Always allow my idea text' && context.globalState) await context.globalState.update(ALLOW_KEY, true);
        return ok === 'Send' || ok === 'Always allow my idea text';
    }
    async function consent(what, detail) {
        const ok = await vscode.window.showWarningMessage('Send ' + what + ' to Groq?', { modal: true, detail }, 'Send');
        return ok === 'Send';
    }
    async function ask(system, user, tokens) {
        const key = await context.secrets.get(SECRET_KEY);
        if (!key) throw new Error('Run CodeScale AI: Set Groq API Key first.');
        const res = await getClient(key).chat.completions.create({ model: MODEL, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_completion_tokens: tokens || 1200 });
        const text = res.choices[0]?.message?.content?.trim();
        if (!text) throw new Error('The model returned an empty response.');
        return text;
    }

    // Reads an idea. Uses the AI when there is a key and permission, and always falls back to the quick reader.
    async function understand(desc) {
        const quick = engine.readIdea(desc);
        const key = await context.secrets.get(SECRET_KEY);
        if (!key) return { model: quick, source: 'quick', note: quick ? 'Quick read of your words. Save your Groq API key for a deeper reading.' : '' };
        const idea = redact(String(desc || '').slice(0, 2000));
        if (!(await consentIdea('your idea description', 'Only your description is sent (secrets redacted: ' + idea.count + '). No source code, files or other data are included.'))) {
            return { model: quick, source: 'quick', note: quick ? 'Nothing was sent. This is a quick read of your words.' : '' };
        }
        try {
            const model = engine.validateModel(parseJson(await ask(UNDERSTAND, 'IDEA:\n' + idea.text, 4000)));
            if (model) return { model, source: 'ai', note: '' };
            return { model: quick, source: 'quick', note: 'The AI answer could not be used, so this is a quick read of your words.' };
        } catch (e) { return { model: quick, source: 'quick', note: (e && e.message ? e.message : String(e)) + ' This is a quick read of your words.' }; }
    }

    async function handle(m, io) {
        const post = io.post, root = () => io.getRoot();
        try {
            switch (m.command) {
                case 'sdiInit':
                    return post({ command: 'sdiState', questions: engine.Q, caps: engine.CAPS_LIST, areas: engine.AREA_LIST, names: { PF: engine.PF, PD: engine.PD, TL: engine.TL }, history: store.list() });

                case 'sdiUnderstand': {
                    const r = await understand(m.desc);
                    return post({ command: 'sdiModel', model: r.model, source: r.source, note: r.note });
                }
                case 'sdiBuildCaps':
                    return post({ command: 'sdiModel', model: engine.modelFromCaps(m.ids || []), source: 'quick', note: '' });

                case 'sdiAddCap':
                    return post({ command: 'sdiModel', model: engine.addCapability(m.model, m.id), source: m.source || 'quick', note: '' });

                case 'sdiDesign': {
                    const g = engine.design(m.input || {});
                    return g ? post({ command: 'sdiDesignResult', g }) : post({ command: 'sdiError', text: 'I need a little more to go on. Describe what the app does, or pick its parts.' });
                }
                case 'sdiWhatIf': {
                    const g = engine.design(m.input || {});
                    return g && post({ command: 'sdiWhatIfResult', sc: m.sc, result: engine.whatIf(g, m.sc, m.n) });
                }
                case 'sdiReportDesign': {
                    const g = engine.design(m.input || {});
                    return g && post({ command: 'sdiReport', title: 'Architecture report', name: 'architecture-report.md', text: engine.reportDesign(g, m.acc) });
                }
                case 'sdiSaveDesign': {
                    const g = engine.design(m.input || {});
                    if (!g) return;
                    store.add('Design', (m.input.desc || 'Design').slice(0, 60), engine.reportDesign(g, m.acc));
                    return post({ command: 'sdiHistory', history: store.list(), saved: 'design' });
                }
                case 'sdiAnalyze': {
                    let r = root();
                    if (!r) {
                        const pick = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Analyze this folder', title: 'Choose the project folder to analyze' });
                        if (!pick || !pick[0]) return post({ command: 'sdiCancelled' });
                        r = pick[0].fsPath;
                    }
                    const pickF = await pickFiles(r);
                    if (pickF.none) return post({ command: 'sdiError', text: 'No Python files were found in that folder.' });
                    if (!pickF.approved) return post({ command: 'sdiCancelled' });
                    post({ command: 'sdiRunning', count: pickF.approved.length });
                    const raw = await runScan(r, pickF.approved), inferred = engine.inferContext(raw.project);
                    last = { root: r, raw, inferred, ctx: inferred.ctx, excluded: pickF.excluded, g: m.input && m.input.model ? engine.design(m.input) : null };
                    reprioritise();
                    return post({ command: 'sdiAnalysis', ...analysisPayload() });
                }
                case 'sdiContext': {            // "tell me what this app does" for smarter priorities
                    if (!last) return;
                    const r = await understand(m.desc);
                    last.g = r.model ? engine.design({ desc: m.desc, model: r.model, ans: {} }) : null;
                    reprioritise();
                    return post({ command: 'sdiAnalysis', ...analysisPayload(), note: last.g ? '' : 'I could not tell what the app does from that, so priorities still use the app type.' });
                }
                case 'sdiSetContext':
                    if (!last || !engine.CONTEXTS[m.ctx]) return;
                    last.ctx = m.ctx; last.g = null; reprioritise();
                    return post({ command: 'sdiAnalysis', ...analysisPayload() });

                case 'sdiSaveAnalysis': {
                    if (!last) return;
                    const text = engine.reportAnalysis({ findings: last.findings, project: last.raw.project, basis: last.basis }, last.ctx);
                    store.add('Analysis', path.basename(last.root) + ': ' + last.findings.length + ' findings', text);
                    return post({ command: 'sdiReport', title: 'Analysis report', name: 'analysis-report.md', text, history: store.list() });
                }
                case 'sdiProblem': {
                    const findings = last ? last.findings : [], text = String(m.text || '').slice(0, 1500);
                    if (m.area) return post({ command: 'sdiProblemResult', text, results: engine.diagnoseArea(m.area, findings), analysed: !!last, source: 'quick' });
                    const key = await context.secrets.get(SECRET_KEY);
                    let note = '';
                    if (key) {
                        const red = redact(text);
                        const parts = m.input && m.input.model ? engine.design(m.input) : last && last.g;
                        const ctxLine = parts ? '\nTHE SYSTEM HAS THESE PARTS: ' + parts.C.map(c => c.n + ' (' + c.does + ')').join('; ') : '';
                        if (await consentIdea('your problem description', 'Only your description' + (parts ? ' and the names of your system’s parts' : '') + ' is sent (secrets redacted: ' + red.count + '). No source code is included.')) {
                            try {
                                const d = engine.validateDiagnosis(parseJson(await ask(DIAGNOSE, 'PROBLEM:\n' + red.text + ctxLine, 3000)), findings);
                                if (d) return post({ command: 'sdiProblemResult', text, ai: d, results: [], analysed: !!last, source: 'ai' });
                                note = 'The AI answer could not be used, so this is a quick read of your words.';
                            } catch (e) { note = (e && e.message ? e.message : String(e)) + ' This is a quick read of your words.'; }
                        } else note = 'Nothing was sent. This is a quick read of your words.';
                    } else note = 'Save your Groq API key for a deeper reading. This is a quick read of your words.';
                    return post({ command: 'sdiProblemResult', text, results: engine.diagnose(text, findings), analysed: !!last, source: 'quick', note });
                }
                case 'sdiOpenFile': {
                    const p = last && inside(last.root, m.file);
                    if (!p) return;
                    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(p));
                    const line = Math.max(0, (+m.line || 1) - 1);
                    return void await vscode.window.showTextDocument(doc, { selection: new vscode.Range(line, 0, line, 0), preview: true });
                }
                case 'sdiReview': {
                    const f = last && last.findings.find(x => x.id === m.id);
                    if (!f || !f.fix) return post({ command: 'sdiError', text: 'This finding has no automatic change. Follow the steps shown instead.' });
                    const uri = vscode.Uri.file(inside(last.root, f.file)), doc = await vscode.workspace.openTextDocument(uri);
                    const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n', arr = doc.getText().split(/\r?\n/);
                    if (arr[f.fix.line - 1] !== f.fix.before) return post({ command: 'sdiError', text: 'The file changed since the scan. Run the analysis again.' });
                    arr[f.fix.line - 1] = f.fix.after;
                    const prev = path.join(store.previewDir(), path.basename(f.file));
                    fs.writeFileSync(prev, arr.join(eol));
                    return void await vscode.commands.executeCommand('vscode.diff', uri, vscode.Uri.file(prev), 'CodeScale: ' + f.file + ' (proposed change)');
                }
                case 'sdiApply': {
                    const f = last && last.findings.find(x => x.id === m.id);
                    if (!f || !f.fix || applied[f.id]) return;
                    const uri = vscode.Uri.file(inside(last.root, f.file)), doc = await vscode.workspace.openTextDocument(uri);
                    if (doc.lineAt(f.fix.line - 1).text !== f.fix.before) return post({ command: 'sdiError', text: 'The file changed since the scan. Run the analysis again.' });
                    const ok = await vscode.window.showWarningMessage('Apply this change to ' + f.file + ':' + f.fix.line + '?', { modal: true,
                        detail: '- ' + f.fix.before.trim() + '\n+ ' + f.fix.after.trim() + '\n\nA backup of the file is stored first. The file is not saved automatically, and you can roll back from CodeScale.' }, 'Apply');
                    if (ok !== 'Apply') return post({ command: 'sdiApplied', id: f.id, ok: false });
                    const backup = path.join(store.backupDir(), Date.now() + '-' + path.basename(f.file) + '.bak');
                    fs.writeFileSync(backup, doc.getText());
                    const edit = new vscode.WorkspaceEdit();
                    edit.replace(uri, doc.lineAt(f.fix.line - 1).range, f.fix.after);
                    if (!(await vscode.workspace.applyEdit(edit))) return post({ command: 'sdiError', text: 'VS Code could not apply the change.' });
                    applied[f.id] = { uri, line: f.fix.line, before: f.fix.before, after: f.fix.after, backup };
                    store.add('Change', f.title + ' in ' + f.file, 'Applied after approval (unsaved edit)\n' + f.file + ':' + f.fix.line + '\n- ' + f.fix.before + '\n+ ' + f.fix.after + '\nBackup: ' + backup);
                    return post({ command: 'sdiApplied', id: f.id, ok: true, backup, history: store.list() });
                }
                case 'sdiRollback': {
                    const a = applied[m.id];
                    if (!a) return;
                    const doc = await vscode.workspace.openTextDocument(a.uri);
                    if (doc.lineAt(a.line - 1).text !== a.after) return post({ command: 'sdiError', text: 'That line changed after the edit, so it was not rolled back. The backup is at ' + a.backup });
                    const edit = new vscode.WorkspaceEdit();
                    edit.replace(a.uri, doc.lineAt(a.line - 1).range, a.before);
                    await vscode.workspace.applyEdit(edit);
                    delete applied[m.id];
                    return post({ command: 'sdiRolledBack', id: m.id });
                }
                case 'sdiExplain': {
                    const f = last && last.findings.find(x => x.id === m.id);
                    if (!f) return;
                    const p = inside(last.root, f.file), lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
                    const excerpt = redact(lines.slice(Math.max(0, f.line - 6), f.line + 9).join('\n'));
                    if (!(await consent('a ' + excerpt.text.split('\n').length + '-line excerpt of ' + f.file, 'Secrets are redacted first (' + excerpt.count + ' found). Only this excerpt, the rule name and what your app does are sent.'))) return post({ command: 'sdiExplanation', id: f.id, cancelled: true });
                    const app = last.g ? last.g.label + ' with parts ' + last.g.mods.join(', ') : engine.CONTEXTS[last.ctx];
                    const text = await ask('You explain static-analysis findings to a developer in plain words. In under 120 words: why this matters for this particular app, one concrete fix, and one risk of that fix. ' + AI_RULES,
                        'App: ' + app + '\nRule: ' + f.rule + ' (' + f.principle + ')\nFinding: ' + f.title + '\nExcerpt of ' + f.file + ' around line ' + f.line + ':\n' + excerpt.text);
                    return post({ command: 'sdiExplanation', id: f.id, text });
                }
                case 'sdiAiReview': {
                    const g = engine.design(m.input || {});
                    if (!g) return;
                    const idea = redact(g.desc);
                    if (!(await consent('your idea, answers and proposed parts', 'Your description (secrets redacted), your answers, the parts and the decisions are sent. No source code is included.'))) return post({ command: 'sdiAiReviewResult', cancelled: true });
                    const text = await ask('You review a system design that a rule engine produced. In plain words, list at most 5 risks or missing considerations that the CHECKS do not already cover. Mark each as an assumption or a consequence of the answers. ' + AI_RULES,
                        'IDEA: ' + idea.text + '\nPARTS: ' + g.C.map(c => c.n + ' (' + c.does + ')').join('; ') + '\nANSWERS: ' + JSON.stringify(g.a) + '\nDECISIONS: ' + g.dec.map(d => d.t).join('; ') + '\nCHECKS: ' + g.K.map(k => k[1]).join(' | '));
                    return post({ command: 'sdiAiReviewResult', text });
                }
                case 'sdiHistoryOpen': {
                    const h = store.get(m.id);
                    return h && post({ command: 'sdiReport', title: h.title, name: 'report.md', text: h.text });
                }
                case 'sdiHistoryClear':
                    store.clear();
                    return post({ command: 'sdiHistory', history: [] });

                case 'sdiExport': {
                    const dest = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(root() || os.homedir(), m.name || 'report.md')), filters: { Markdown: ['md'] } });
                    if (!dest) return;
                    fs.writeFileSync(dest.fsPath, String(m.text || ''));
                    return post({ command: 'sdiToast', text: 'Saved to ' + dest.fsPath });
                }
            }
        } catch (e) {
            post({ command: 'sdiError', text: e && e.message ? e.message : String(e) });
        }
    }

    return { handle };
}

module.exports = { create };
