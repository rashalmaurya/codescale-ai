'use strict';

// GitHub Integration — authentication, repo import and manual git operations.
// Safety rules baked in here:
//   * the token never leaves the extension host (never posted to the webview)
//   * read-only commands (status, branch, log, diff) run without asking
//   * every write (commit, push, pull, branch switch, clone) needs an explicit
//     confirmation from the user before it runs

const cp = require('child_process');
const path = require('path');
const fs = require('fs');
const PAT_KEY = 'codescale-ai.githubPat';

function gitEnv(token) {
    if (!token) return process.env;

    // Pass the token through the environment, not the command line, so it does
    // not show up in process listings or in any output we print.
    return {
        ...process.env,
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: bearer ${token}`
    };
}

function runGit(args, cwd, token) {
    return new Promise((resolve, reject) => {
        cp.execFile(
            'git',
            args,
            {
                cwd,
                env: gitEnv(token),
                windowsHide: true,
                encoding: 'utf8',
                maxBuffer: 8 * 1024 * 1024,
                timeout: 120000
            },
            (error, stdout, stderr) => {
                if (error) {
                    const detail = String(stderr || error.message || '').trim().slice(0, 800);
                    reject(new Error(detail || `git ${args[0]} failed`));
                    return;
                }

                resolve(String(stdout || ''));
            }
        );
    });
}

function workspaceRoot(vscode) {
    const folder = vscode.workspace.workspaceFolders?.[0];

    if (!folder) {
        throw new Error('Open a folder in VS Code first, then connect it to GitHub.');
    }

    return folder.uri.fsPath;
}

function parseStatus(text) {
    const files = [];

    for (const raw of String(text || '').split(/\r?\n/)) {
        if (!raw.trim()) continue;

        const code = raw.slice(0, 2);
        let name = raw.slice(3).trim();

        if (name.includes(' -> ')) name = name.split(' -> ').pop().trim();

        let state = 'modified';

        if (code.includes('?')) state = 'untracked';
        else if (code.includes('D')) state = 'deleted';
        else if (code.includes('A')) state = 'added';
        else if (code.includes('R')) state = 'renamed';

        files.push({ path: name, state });
    }

    return files;
}

async function currentBranch(vscode, token) {
    const root = workspaceRoot(vscode);

    try {
        return (await runGit(['branch', '--show-current'], root, token)).trim() || '(detached)';
    } catch {
        return 'unknown';
    }
}

async function changedFiles(vscode, token) {
    const root = workspaceRoot(vscode);
    return parseStatus(await runGit(['status', '--porcelain'], root, token));
}

async function getToken(vscode, context, createIfNone) {
    try {
        const session = await vscode.authentication.getSession(
            'github',
            ['repo'],
            { createIfNone: !!createIfNone }
        );

        if (session?.accessToken) return session.accessToken;
    } catch {
        // Fall through to the PAT stored in Secret Storage.
    }

    return context.secrets.get(PAT_KEY);
}

async function api(vscode, context, path, options) {
    const token = await getToken(vscode, context, false);
    const headers = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'CodeScale-AI',
        ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options && options.headers)
    };

    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(`https://api.github.com${path}`, {
        ...options,
        headers
    });

    const body = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(body.message || `GitHub request failed (${response.status}).`);
    }

    return body;
}

async function connect(vscode, context) {
    let session = null;

    try {
        session = await vscode.authentication.getSession(
            'github',
            ['repo'],
            { createIfNone: true }
        );
    } catch {
        // Some VS Code builds do not offer the built-in provider. The PAT
        // fallback below still gives the user a working connection.
    }

    if (!session?.accessToken) {
        const answer = await vscode.window.showInformationMessage(
            'GitHub sign-in was not completed. CodeScale AI can also use a Personal Access Token.',
            'Enter a token'
        );

        if (answer !== 'Enter a token') return null;

        const pat = await vscode.window.showInputBox({
            title: 'GitHub Personal Access Token',
            prompt: 'Paste a token with the "repo" scope. It is saved in VS Code Secret Storage.',
            password: true,
            ignoreFocusOut: true
        });

        if (!pat?.trim()) return null;

        await context.secrets.store(PAT_KEY, pat.trim());
    }

    const user = await api(vscode, context, '/user');
    return { login: user.login, name: user.name || user.login };
}

async function handleGitHubMessage(message, ctx) {
    const { vscode, context, panel, errorText, onRepoCreated } = ctx;

    function send(command, payload) {
        panel.webview.postMessage({ command, ...payload });
    }

    async function state(extra) {
        const token = await getToken(vscode, context, false);

        let connected = null;
        let branch = '—';
        let files = [];
        let remote = '';

        if (token) {
            try {
                connected = await api(vscode, context, '/user');
            } catch {
                connected = { login: 'Connected', name: 'Connected' };
            }

            try {
                const root = workspaceRoot(vscode);
                branch = await currentBranch(vscode, token);
                files = await changedFiles(vscode, token);
                remote = (await runGit(['remote', 'get-url', 'origin'], root, token).catch(() => '')).trim();
            } catch {
                // A folder may be open but not a git repository yet.
            }
        }

        send('githubState', {
            connected: connected
                ? { login: connected.login, name: connected.name || connected.login }
                : null,
            branch,
            files,
            remote,
            ...extra
        });
    }

    switch (message.command) {
        case 'githubConnect': {
            try {
                const user = await connect(vscode, context);
                await state(user ? { message: `Connected as ${user.name}.` } : {});
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubDisconnect': {
            await context.secrets.delete(PAT_KEY);

            try {
                await vscode.authentication.getSession('github', ['repo'], { createIfNone: false });
                // VS Code sessions cannot be removed from an extension; clearing
                // the PAT is enough for our own API calls.
            } catch {
                // ignore
            }

            await state({
                message: 'CodeScale token removed. To fully sign out, remove the GitHub account in VS Code Accounts.'
            });
            return true;
        }

        case 'githubRepos': {
            try {
                const repos = await api(vscode, context, '/user/repos?per_page=100&sort=updated');

                send('githubRepos', {
                    repos: repos.map(item => ({
                        name: item.full_name,
                        clone_url: item.clone_url,
                        private: item.private,
                        description: item.description || ''
                    }))
                });
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubSelectRepo': {
            try {
                const url = String(message.clone_url || '');

                if (!/^https:\/\/(?:[^@/]+@)?github\.com\//i.test(url)) {
                    throw new Error('Only GitHub HTTPS repository URLs are accepted.');
                }

                const picked = await vscode.window.showOpenDialog({
                    title: 'Choose where to clone this repository',
                    canSelectFolders: true,
                    canSelectFiles: false,
                    canSelectMany: false,
                    openLabel: 'Clone here'
                });

                if (!picked?.[0]) return true;

                const name = url.split('/').pop().replace(/\.git$/, '') || 'repo';
                const token = await getToken(vscode, context, false);

                await vscode.window.withProgress(
                    {
                        location: vscode.ProgressLocation.Notification,
                        title: `Cloning ${name}...`,
                        cancellable: false
                    },
                    () => runGit(['clone', url, name], picked[0].fsPath, token)
                );

                const folder = vscode.Uri.file(require('path').join(picked[0].fsPath, name));
                await vscode.commands.executeCommand('vscode.openFolder', folder, {
                    forceNewWindow: false
                });

                await state({ message: `Cloned ${name}.` });
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubStatus':
            await state();
            return true;

        case 'githubBranches': {
            try {
                const token = await getToken(vscode, context, false);
                const root = workspaceRoot(vscode);
                const text = await runGit(['branch', '-a', '--format=%(refname:short)'], root, token);
                const seen = new Set();
                const branches = [];

                for (const line of text.split(/\r?\n/)) {
                    const name = line.trim().replace(/^remotes\//, '');

                    if (!name || name.includes(' -> ') || seen.has(name)) continue;

                    seen.add(name);
                    branches.push(name);
                }

                send('githubBranches', {
                    branches,
                    current: await currentBranch(vscode, token)
                });
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubSwitchBranch': {
            try {
                const branch = String(message.branch || '');

                if (!branch || !/^[\w./-]+$/.test(branch)) {
                    throw new Error('That branch name is not valid.');
                }

                const answer = await vscode.window.showWarningMessage(
                    `Switch this workspace to "${branch}"? Save your work first.`,
                    { modal: true },
                    'Switch Branch',
                    'Cancel'
                );

                if (answer !== 'Switch Branch') {
                    await state({ message: 'Branch switch cancelled.' });
                    return true;
                }

                const token = await getToken(vscode, context, false);
                await runGit(['checkout', branch], workspaceRoot(vscode), token);
                await state({ message: `Switched to ${branch}.` });
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubCommit': {
            try {
                const chosen = Array.isArray(message.files) ? message.files : [];
                const commitMessage = String(message.message || '').trim();

                if (!chosen.length) throw new Error('Select at least one file to commit.');
                if (!commitMessage) throw new Error('Write a commit message first.');

                const answer = await vscode.window.showWarningMessage(
                    `Commit ${chosen.length} file(s)?\n\n"${commitMessage}"\n\nThe diff was opened in a separate tab for review.`,
                    { modal: true },
                    'Commit Now',
                    'Cancel'
                );

                if (answer !== 'Commit Now') {
                    await state({ message: 'Commit cancelled.' });
                    return true;
                }

                const token = await getToken(vscode, context, false);
                const root = workspaceRoot(vscode);

                await runGit(['add', '--', ...chosen], root, token);
                await runGit(['commit', '-m', commitMessage], root, token);

                await state({ message: `Committed ${chosen.length} file(s).` });
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubPush': {
            try {
                const token = await getToken(vscode, context, false);
                const root = workspaceRoot(vscode);
                const ahead = (await runGit(['rev-list', '--count', '@{u}..HEAD'], root, token).catch(() => 'some')).trim();

                const answer = await vscode.window.showWarningMessage(
                    `Push ${ahead} commit(s) to GitHub?`,
                    { modal: true },
                    'Push Now',
                    'Cancel'
                );

                if (answer !== 'Push Now') {
                    await state({ message: 'Push cancelled.' });
                    return true;
                }

                const branch = await currentBranch(vscode, token);
                await runGit(['push', 'origin', branch], root, token);
                await state({ message: 'Pushed to GitHub.' });
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubPull': {
            try {
                const answer = await vscode.window.showWarningMessage(
                    'Pull changes from GitHub into this workspace?',
                    { modal: true },
                    'Pull Now',
                    'Cancel'
                );

                if (answer !== 'Pull Now') {
                    await state({ message: 'Pull cancelled.' });
                    return true;
                }

                const token = await getToken(vscode, context, false);
                await runGit(['pull'], workspaceRoot(vscode), token);
                await state({ message: 'Pulled the latest changes.' });
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubLog': {
            try {
                const token = await getToken(vscode, context, false);
                const text = await runGit(
                    ['log', '--pretty=format:%h%x1f%s%x1f%an%x1f%ad', '--date=short', '-20'],
                    workspaceRoot(vscode),
                    token
                );

                const commits = text.split(/\r?\n/).filter(Boolean).map(line => {
                    const [hash, subject, author, date] = line.split('\u001f');
                    return { hash, subject, author, date };
                });

                send('githubHistory', { commits });
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubDiff': {
            try {
                const token = await getToken(vscode, context, false);
                const root = workspaceRoot(vscode);
                const requested = String(message.file || '');

                let file = requested;

                if (path.isAbsolute(requested)) {
                    file = path.relative(root, requested).replace(/\\/g, '/');
                }

                if (!file || file.startsWith('..') || path.isAbsolute(file)) {
                    throw new Error('Choose a file from this workspace.');
                }

                let before = '';

                try {
                    before = await runGit(['show', `HEAD:${file}`], root, token);
                } catch {
                    before = '(new file — no previous version)';
                }

                const after = fs.existsSync(path.join(root, file))
                    ? fs.readFileSync(path.join(root, file), 'utf8')
                    : '(file deleted)';

                const left = await vscode.workspace.openTextDocument({
                    content: before,
                    language: 'plaintext'
                });
                const right = await vscode.workspace.openTextDocument({
                    content: after,
                    language: 'plaintext'
                });

                await vscode.commands.executeCommand(
                    'vscode.diff',
                    left.uri,
                    right.uri,
                    `${file} — before ↔ after`
                );
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubConnectExisting': {
            try {
                const fullName = String(message.fullName || '').trim();
                const match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(fullName);

                if (!match) {
                    throw new Error('Enter an existing repository as owner/repository.');
                }

                const folder = String(message.folder || '').trim() || workspaceRoot(vscode);

                if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
                    throw new Error('Choose a valid project folder before connecting a repository.');
                }

                let token = await getToken(vscode, context, false);

                if (!token) {
                    const user = await connect(vscode, context);

                    if (!user) {
                        await state({ message: 'GitHub connection cancelled. No changes were made.' });
                        return true;
                    }

                    token = await getToken(vscode, context, false);
                }

                const repo = await api(
                    vscode,
                    context,
                    `/repos/${encodeURIComponent(match[1])}/${encodeURIComponent(match[2])}`
                );

                const answer = await vscode.window.showWarningMessage(
                    `Connect ${repo.full_name} as the "origin" remote for:\n${folder}\n\n` +
                    'CodeScale AI will initialize Git only if needed and set the remote. ' +
                    'No files will be committed or pushed.',
                    { modal: true },
                    'Connect Repository',
                    'Cancel'
                );

                if (answer !== 'Connect Repository') {
                    await state({ message: 'Repository connection cancelled.' });
                    return true;
                }

                if (!fs.existsSync(path.join(folder, '.git'))) {
                    await runGit(['init'], folder, token);
                }

                await runGit(['remote', 'remove', 'origin'], folder, token).catch(() => {});
                await runGit(['remote', 'add', 'origin', repo.clone_url], folder, token);

                const info = {
                    fullName: String(repo.full_name || fullName),
                    url: String(repo.html_url || ''),
                    private: !!repo.private
                };

                if (onRepoCreated) {
                    await onRepoCreated(String(message.projectId || ''), info);
                }

                send('projectRepoCreated', { id: String(message.projectId || ''), repo: info });
                await state({ message: `Connected ${info.fullName}. Nothing was pushed.` });
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        case 'githubCreateRepo': {
            try {
                const name = String(message.name || '').trim();
                const folder = String(message.folder || '').trim();
                const description = String(message.description || '');
                const isPrivate = message.private !== false;

                if (!/^[A-Za-z0-9_.-]+$/.test(name)) {
                    throw new Error('Use letters, numbers, dots, dashes or underscores for the repo name.');
                }

                if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
                    throw new Error('Choose a folder for this project before creating its repository.');
                }

                const reviewedFiles = Array.isArray(message.files)
                    ? message.files.filter(file =>
                        typeof file === 'string' &&
                        file.trim() &&
                        !path.isAbsolute(file) &&
                        !file.split(/[\\/]/).includes('..')
                    )
                    : [];

                if (!reviewedFiles.length) {
                    throw new Error('No files were approved for the first commit. Nothing was published.');
                }

                let token = await getToken(vscode, context, false);

                if (!token) {
                    const user = await connect(vscode, context);

                    if (!user) {
                        await state({ message: 'GitHub connection cancelled. No repository was created.' });
                        return true;
                    }

                    token = await getToken(vscode, context, false);
                }

                if (!message.reviewed) {
                    const listed = Array.isArray(message.files)
                        ? message.files.slice(0, 12).join('\n')
                        : '';

                    const answer = await vscode.window.showWarningMessage(
                        `Create a ${isPrivate ? 'private' : 'public'} GitHub repository "${name}" and push the files in:\n${folder}\n\n` +
                        (listed ? `Files reviewed:\n${listed}\n\n` : '') +
                        'CodeScale AI will run git init, stage the reviewed files, make the first commit and push them. ' +
                        'Nothing is published until you confirm.',
                        { modal: true },
                        'Create & Push',
                        'Cancel'
                    );

                    if (answer !== 'Create & Push') {
                        await state({ message: 'Repository creation cancelled.' });
                        return true;
                    }
                }

                const repo = await api(vscode, context, '/user/repos', {
                    method: 'POST',
                    body: JSON.stringify({
                        name,
                        description,
                        private: isPrivate,
                        auto_init: false
                    })
                });

                await vscode.window.withProgress(
                    {
                        location: vscode.ProgressLocation.Notification,
                        title: `Creating ${repo.full_name}...`,
                        cancellable: false
                    },
                    async () => {
                        await runGit(['init'], folder, token);
                        await runGit(['symbolic-ref', 'HEAD', 'refs/heads/main'], folder, token).catch(() => {});

                        for (const file of reviewedFiles) {
                            await runGit(['add', '--', file], folder, token);
                        }

                        const status = await runGit(['status', '--porcelain'], folder, token);

                        if (status.trim()) {
                            await runGit(['commit', '-m', 'Initial commit from CodeScale AI'], folder, token);
                        }

                        await runGit(['remote', 'remove', 'origin'], folder, token).catch(() => {});
                        await runGit(['remote', 'add', 'origin', repo.clone_url], folder, token);

                        const branch = (await runGit(['branch', '--show-current'], folder, token)).trim() || 'main';
                        await runGit(['push', '-u', 'origin', branch], folder, token);
                    }
                );

                const info = {
                    fullName: String(repo.full_name || name),
                    url: String(repo.html_url || ''),
                    private: !!repo.private
                };

                if (onRepoCreated) {
                    await onRepoCreated(String(message.projectId || ''), info);
                }

                send('projectRepoCreated', { id: String(message.projectId || ''), repo: info });
                await state({ message: `Created and pushed ${info.fullName}.` });
            } catch (error) {
                send('githubError', { error: errorText(error) });
            }
            return true;
        }

        default:
            return false;
    }
}

function registerGitHubCommands({ vscode, context, output, errorText }) {
    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.connectGitHub', async () => {
            try {
                const user = await connect(vscode, context);
                vscode.window.showInformationMessage(
                    user ? `Connected to GitHub as ${user.name}.` : 'GitHub connection was cancelled.'
                );
            } catch (error) {
                output.appendLine(errorText(error));
                vscode.window.showErrorMessage('CodeScale AI: ' + errorText(error));
            }
        })
    );
}

module.exports = {
    handleGitHubMessage,
    registerGitHubCommands,
    PAT_KEY
};
