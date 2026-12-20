'use strict';

const fs = require('fs');
const path = require('path');

// My CodeScale Projects — persistent workspaces with their own chat history,
// target, attachments and free-text instructions. Everything lives in VS Code
// globalState, so it survives restarts and never leaves the machine.

const KEY_PROJECTS = 'codescale-ai.projects';
const KEY_ACTIVE = 'codescale-ai.activeProject';
const MAX_MESSAGES = 300;

function makeId() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function blankProject(name, instructions, folder, extra) {
    const now = new Date().toISOString();
    const options = extra || {};

    return {
        id: makeId(),
        name: String(name || 'Untitled Project').trim(),
        created: now,
        lastOpened: now,
        target: folder
            ? { uri: folder.toString(), fsPath: folder.fsPath, isFolder: true }
            : null,
        attachments: [],
        messages: [],
        instructions: String(instructions || ''),
        description: String(options.description || ''),
        repo: options.repo || null,
        gitLocal: options.gitLocal || null,
        setupPending: !!options.setupPending,
        activity: Array.isArray(options.activity) ? options.activity.slice(-40) : []
    };
}

function createStore({ context }) {
    function all() {
        const saved = context.globalState.get(KEY_PROJECTS, []);
        return Array.isArray(saved) ? saved : [];
    }

    function persist(list) {
        return context.globalState.update(KEY_PROJECTS, list);
    }

    function activeId() {
        return context.globalState.get(KEY_ACTIVE, null);
    }

    function setActiveId(id) {
        return context.globalState.update(KEY_ACTIVE, id);
    }

    function find(id) {
        return all().find(item => item.id === id) || null;
    }

    function active() {
        const id = activeId();
        return find(id) || all()[0] || null;
    }

    async function ensureDefault() {
        const list = all();

        if (!list.length) {
            // First run is a setup step, not a generic placeholder the user
            // has to rename later. The panel opens a clean creation dialog.
            const project = blankProject('New Project', '', null, { setupPending: true });
            await persist([project]);
            await setActiveId(project.id);
            return project;
        }

        if (!find(activeId())) {
            await setActiveId(list[0].id);
        }

        return active();
    }

    async function touch(project) {
        const list = all();
        const index = list.findIndex(item => item.id === project.id);

        if (index < 0) return;

        project.lastOpened = new Date().toISOString();
        list[index] = project;
        await persist(list);
    }

    function replace(project) {
        const list = all();
        const index = list.findIndex(item => item.id === project.id);

        if (index < 0) return list;

        list[index] = project;
        return list;
    }

    return {
        all, find, active, activeId, setActiveId, persist,
        ensureDefault, touch, replace, blankProject
    };
}

function serializableState(vscode, state) {
    const target = state.target
        ? {
            uri: state.target.toString(),
            fsPath: state.target.fsPath || '',
            isFolder: !!state.targetIsFolder
        }
        : null;

    const attachments = (state.attachments || []).map(item => ({
        uri: item.uri ? item.uri.toString() : '',
        name: item.name,
        content: item.content
    }));

    return {
        target,
        attachments,
        messages: (state.messages || []).slice(-MAX_MESSAGES)
    };
}

function restoreUri(vscode, saved) {
    if (!saved) return null;

    if (typeof saved !== 'string' && saved.uri) {
        try {
            return vscode.Uri.parse(saved.uri);
        } catch {
            // Try the file path below.
        }
    }

    const filePath = typeof saved === 'string'
        ? saved
        : (saved.fsPath || '');

    if (!filePath) return null;

    try {
        return vscode.Uri.file(filePath);
    } catch {
        return null;
    }
}

function publicProject(item) {
    return {
        id: item.id,
        name: item.name,
        created: item.created,
        lastOpened: item.lastOpened,
        instructions: String(item.instructions || ''),
        description: String(item.description || ''),
        repo: item.repo || null,
        gitLocal: item.gitLocal || null,
        setupPending: !!item.setupPending,
        activity: Array.isArray(item.activity) ? item.activity.slice(-40) : []
    };
}

function projectStateMessage(project) {
    return {
        command: 'projectState',
        project: publicProject(project),
        target: project.target || null,
        attachments: project.attachments || [],
        messages: project.messages || []
    };
}

// Handles every project-related message sent by the webview.
async function handleProjectMessage(message, ctx) {
    const { vscode, panel, store } = ctx;

    function send(command, payload) {
        panel.webview.postMessage({ command, ...payload });
    }

    function broadcast() {
        send('projects', {
            projects: store.all().map(publicProject),
            activeId: store.activeId()
        });
    }

    function sendActiveState() {
        const project = store.active();

        if (project) send('projectState', projectStateMessage(project));
    }

    function setProjectStatusSafe(send, text) {
        send('projectStatusNote', { text });
    }

    switch (message.command) {
        case 'getProjects': {
            const project = await store.ensureDefault();

            send('projectInstructions', {
                instructions: String(project.instructions || '')
            });
            broadcast();
            sendActiveState();
            return true;
        }

        case 'browseProjectFolder': {
            const picked = await vscode.window.showOpenDialog({
                title: 'Choose a folder for this project (optional)',
                canSelectFiles: false,
                canSelectFolders: true,
                canSelectMany: false,
                openLabel: 'Use this folder'
            });

            if (picked?.[0]) {
                send('projectFolderPicked', {
                    path: picked[0].fsPath,
                    name: picked[0].fsPath.split(/[\\/]/).pop() || 'folder'
                });
            }

            return true;
        }

        case 'openProjectFolder': {
            const picked = await vscode.window.showOpenDialog({
                title: 'Open an existing project folder',
                canSelectFiles: false,
                canSelectFolders: true,
                canSelectMany: false,
                openLabel: 'Open project'
            });

            if (!picked?.[0]) return true;

            const folder = picked[0];
            const folderPath = folder.fsPath;
            const name = path.basename(folderPath) || 'Existing Project';
            const hasGit = fs.existsSync(path.join(folderPath, '.git'));
            const list = store.all();
            const project = store.blankProject(
                name,
                '',
                folder,
                {
                    description: 'Existing local project.',
                    gitLocal: hasGit
                        ? { path: folderPath, detected: true }
                        : null
                }
            );

            list.push(project);
            await store.persist(list);
            await store.setActiveId(project.id);

            send('projectInstructions', { instructions: '' });
            send('projectFolderPicked', { path: folderPath, name });
            broadcast();
            sendActiveState();
            setProjectStatusSafe(send, hasGit
                ? `Opened ${name}. A local Git repository was detected.`
                : `Opened ${name}. No Git repository was detected.`);
            return true;
        }

        case 'createProjectFolder': {
            const name = String(message.name || '').trim();

            if (!name || /[\\/:*?"<>|]/.test(name)) {
                send('projectError', { error: 'Enter a folder name without path characters.' });
                return true;
            }

            const active = store.active();
            const parent = String(message.parent || active?.target?.fsPath || '').trim() ||
                (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || '');

            if (!parent) {
                send('projectError', { error: 'Open a project folder before creating a folder.' });
                return true;
            }

            const target = path.join(parent, name);

            if (fs.existsSync(target)) {
                send('projectError', { error: 'A file or folder with that name already exists.' });
                return true;
            }

            await vscode.workspace.fs.createDirectory(vscode.Uri.file(target));
            send('projectFolderPicked', { path: target, name });
            setProjectStatusSafe(send, `Created folder ${name}.`);
            return true;
        }

        case 'setProjectContext': {
            const project = store.active();

            if (!project) return true;

            project.description = String(message.description || '');
            project.instructions = String(message.instructions || message.description || '');
            await store.persist(store.replace(project));

            send('projectInstructions', { instructions: project.instructions });
            broadcast();
            sendActiveState();
            return true;
        }

        case 'setProjectActivity': {
            const entry = message.entry;

            if (!entry || typeof entry !== 'object') return true;

            const project = store.find(message.id) || store.active();

            if (!project) return true;

            const clean = {
                id: String(entry.id || Date.now().toString(36)),
                time: String(entry.time || new Date().toISOString()),
                type: String(entry.type || 'activity').slice(0, 40),
                title: String(entry.title || 'Project activity').slice(0, 160),
                detail: String(entry.detail || '').slice(0, 260),
                status: String(entry.status || 'done').slice(0, 20)
            };

            project.activity = (Array.isArray(project.activity) ? project.activity : [])
                .filter(item => item.id !== clean.id)
                .concat(clean)
                .slice(-40);

            await store.persist(store.replace(project));
            sendActiveState();
            return true;
        }

        case 'dismissProjectSetup': {
            const project = store.active();

            if (!project) return true;

            project.setupPending = false;
            await store.persist(store.replace(project));
            broadcast();
            sendActiveState();
            return true;
        }

        case 'createProject': {
            const name = String(message.name || '').trim();

            if (!name) {
                send('projectError', { error: 'Give the project a name first.' });
                return true;
            }

            const description = String(message.description || message.instructions || '');
            const folder = message.folder ? vscode.Uri.file(String(message.folder)) : null;
            const list = store.all();
            let project = store.active();

            // First-run setup reuses the project that ensureDefault() created
            // instead of leaving an extra "New Project" behind.
            if (project?.setupPending) {
                project.name = name;
                project.description = description;
                project.instructions = description;
                project.target = folder
                    ? { uri: folder.toString(), fsPath: folder.fsPath, isFolder: true }
                    : null;
                project.setupPending = false;
                project.lastOpened = new Date().toISOString();

                if (message.repo) project.repo = message.repo;

                await store.persist(store.replace(project));
            } else {
                project = store.blankProject(name, description, folder, {
                    description,
                    repo: message.repo || null
                });

                list.push(project);
                await store.persist(list);
                await store.setActiveId(project.id);
            }

            send('projectInstructions', { instructions: project.instructions });
            broadcast();
            sendActiveState();
            return true;
        }

        case 'renameProject': {
            const name = String(message.name || '').trim();

            if (!name) {
                send('projectError', { error: 'Give the project a name first.' });
                return true;
            }

            const list = store.all();
            const project = list.find(item => item.id === message.id);

            if (!project) return true;

            project.name = name;
            await store.persist(list);
            broadcast();
            return true;
        }

        case 'deleteProject': {
            const list = store.all();

            if (list.length <= 1) {
                send('projectError', { error: 'Keep at least one project.' });
                return true;
            }

            const project = list.find(item => item.id === message.id);

            if (!project) return true;

            const answer = await vscode.window.showWarningMessage(
                `Delete "${project.name}"? Its chat and settings will be removed from this computer.`,
                { modal: true },
                'Delete Project',
                'Cancel'
            );

            if (answer !== 'Delete Project') {
                broadcast();
                return true;
            }

            const remaining = list.filter(item => item.id !== message.id);
            await store.persist(remaining);

            if (store.activeId() === message.id) {
                await store.setActiveId(remaining[0].id);
            }

            const next = store.active();
            send('projectInstructions', {
                instructions: String(next.instructions || '')
            });
            broadcast();
            sendActiveState();
            return true;
        }

        case 'switchProject': {
            const project = store.find(message.id);

            if (!project) return true;

            await store.setActiveId(project.id);
            await store.touch(project);

            send('projectInstructions', {
                instructions: String(project.instructions || '')
            });
            broadcast();
            sendActiveState();
            return true;
        }

        case 'saveProjectState': {
            const project = store.active();

            if (!project) return true;

            const saved = serializableState(vscode, message.state || {});
            Object.assign(project, saved);
            await store.persist(store.replace(project));
            return true;
        }

        case 'appendMessages': {
            const project = store.active();

            if (!project) return true;

            const incoming = Array.isArray(message.messages)
                ? message.messages.filter(item => typeof item === 'string' && item.trim())
                : [];

            if (!incoming.length) return true;

            project.messages = (project.messages || [])
                .concat(incoming)
                .slice(-MAX_MESSAGES);

            await store.persist(store.replace(project));
            return true;
        }

        case 'setProjectInstructions': {
            const project = store.active();

            if (!project) return true;

            project.instructions = String(message.instructions || '');
            await store.persist(store.replace(project));

            send('projectInstructions', { instructions: project.instructions });
            return true;
        }

        case 'setProjectRepo': {
            const list = store.all();
            const project = list.find(item => item.id === message.id) || store.active();

            if (!project) return true;

            project.repo = {
                fullName: String(message.repo?.fullName || ''),
                url: String(message.repo?.url || ''),
                private: !!message.repo?.private
            };

            if (message.gitLocal) project.gitLocal = message.gitLocal;

            await store.persist(store.replace(project));
            broadcast();
            send('projectRepoCreated', {
                id: project.id,
                repo: project.repo
            });
            return true;
        }

        case 'getProjectInstructions': {
            const project = store.active();

            send('projectInstructions', {
                instructions: project ? String(project.instructions || '') : ''
            });
            return true;
        }

        default:
            return false;
    }
}

// Applies a stored project state to the live chat state. Returns the messages
// that the webview should render (it owns the DOM).
function applyProjectState(vscode, liveState, saved) {
    const target = restoreUri(vscode, saved.target);

    liveState.target = target;
    liveState.targetIsFolder = !!(saved.target && saved.target.isFolder);
    liveState.folderPython = null;

    liveState.attachments = (saved.attachments || []).map(item => {
        const uri = restoreUri(vscode, item);

        return {
            uri,
            name: item.name,
            content: item.content
        };
    }).filter(item => item.uri || item.name);

    return Array.isArray(saved.messages) ? saved.messages.slice() : [];
}

function registerProjectCommands({ vscode, context, output, errorText }) {
    const store = createStore({ vscode, context });

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.openProjects', async () => {
            try {
                const project = await store.ensureDefault();
                vscode.window.showInformationMessage(
                    `Current project: ${project.name}. Open the CodeScale AI chat to switch projects.`
                );
                await vscode.commands.executeCommand('codescale-ai.openChat');
            } catch (error) {
                output.appendLine(errorText(error));
                vscode.window.showErrorMessage('CodeScale AI: ' + errorText(error));
            }
        })
    );

    return store;
}

module.exports = {
    createStore,
    handleProjectMessage,
    applyProjectState,
    registerProjectCommands
};
