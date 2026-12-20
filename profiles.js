'use strict';

/**
 * CodeScale accounts.
 *
 * Each account owns a private slice of globalState, secrets and
 * globalStorageUri. Code outside this file keeps using `context.globalState`,
 * `context.secrets` and `context.globalStorageUri` as before: it receives a
 * scoped context, so one account can never read or overwrite another's data.
 *
 * Passwords are never stored. Only a random salt and a scrypt hash are kept.
 * Accounts are local to this VS Code install: this separates the people who
 * share one machine or VS Code profile. It is not a network login.
 */

const crypto = require('crypto');

const REGISTRY_KEY = 'codescale-ai.accounts';
const LAST_KEY = 'codescale-ai.lastAccount';
const MIGRATED_KEY = 'codescale-ai.legacyMigrated';
const PICK_KEY = 'codescale-ai.pickNext';

const LEGACY_STATE_KEYS = [
    'codescale-ai.settings',
    'codescale-ai.activity',
    'codescale-ai.workspace',
    'codescale-ai.githubAccount',
    'codescale-ai.githubAccounts',
    'codescale-ai.githubRecent'
];
const LEGACY_SECRET_KEYS = ['codescale-ai.groqApiKey', 'codescale-ai.githubToken'];

const MIN_PASSWORD = 8;
const MAX_ATTEMPTS = 5;
const LOCK_MS = 30000;
const NAME_RULE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,31}$/;

const failures = new Map();

function hashPassword(password, salt) {
    return crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
}

function checkPassword(password, account) {
    const salt = Buffer.from(account.salt, 'base64');
    const expected = Buffer.from(account.hash, 'base64');
    const actual = hashPassword(password, salt);

    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function lockedFor(id) {
    const entry = failures.get(id);

    if (!entry || entry.count < MAX_ATTEMPTS) return 0;

    const left = entry.last + LOCK_MS - Date.now();

    if (left <= 0) {
        failures.delete(id);
        return 0;
    }

    return Math.ceil(left / 1000);
}

function noteFailure(id) {
    const entry = failures.get(id) || { count: 0, last: 0 };

    entry.count += 1;
    entry.last = Date.now();
    failures.set(id, entry);
}

function readAccounts(rawContext) {
    const value = rawContext.globalState.get(REGISTRY_KEY, {});

    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/** Wrap globalState, secrets and globalStorageUri so every key lives under one account. */
function scopeContext(vscode, rawContext, accountId) {
    const prefix = `u.${accountId}.`;

    const state = {
        get: (key, fallback) => rawContext.globalState.get(prefix + key, fallback),
        update: (key, value) => rawContext.globalState.update(prefix + key, value),
        keys: () => rawContext.globalState
            .keys()
            .filter(key => key.startsWith(prefix))
            .map(key => key.slice(prefix.length)),
        setKeysForSync: () => { /* never sync one account's keys */ }
    };

    const secrets = {
        get: key => rawContext.secrets.get(prefix + key),
        store: (key, value) => rawContext.secrets.store(prefix + key, value),
        delete: key => rawContext.secrets.delete(prefix + key),
        onDidChange: rawContext.secrets.onDidChange
    };

    const storageUri = vscode.Uri.joinPath(rawContext.globalStorageUri, 'users', accountId);

    return new Proxy(rawContext, {
        get(target, property) {
            if (property === 'globalState') return state;
            if (property === 'secrets') return secrets;
            if (property === 'globalStorageUri') return storageUri;
            if (property === 'globalStoragePath') return storageUri.fsPath;

            const value = target[property];

            return typeof value === 'function' ? value.bind(target) : value;
        }
    });
}

/** First account adopts data saved before accounts existed, so nothing is lost. */
async function adoptLegacyData(rawContext, accountId) {
    if (rawContext.globalState.get(MIGRATED_KEY)) return;

    const prefix = `u.${accountId}.`;

    for (const key of LEGACY_STATE_KEYS) {
        const value = rawContext.globalState.get(key);

        if (value !== undefined) {
            await rawContext.globalState.update(prefix + key, value);
            await rawContext.globalState.update(key, undefined);
        }
    }

    for (const key of LEGACY_SECRET_KEYS) {
        const value = await rawContext.secrets.get(key);

        if (value) {
            await rawContext.secrets.store(prefix + key, value);
            await rawContext.secrets.delete(key);
        }
    }

    await rawContext.globalState.update(MIGRATED_KEY, true);
}

async function askPassword(vscode, title, prompt) {
    return vscode.window.showInputBox({
        title,
        prompt,
        password: true,
        ignoreFocusOut: true
    });
}

async function createAccount(vscode, rawContext) {
    const accounts = readAccounts(rawContext);

    const name = await vscode.window.showInputBox({
        title: 'Create CodeScale account',
        prompt: 'Account name',
        ignoreFocusOut: true,
        validateInput: value => {
            const text = String(value || '').trim();

            if (!NAME_RULE.test(text)) return 'Use 2 to 32 letters, numbers, spaces, dot, dash or underscore.';

            const taken = Object.values(accounts).some(
                item => item.name.toLowerCase() === text.toLowerCase()
            );

            return taken ? 'That name is already used.' : undefined;
        }
    });

    if (!name) return null;

    const password = await vscode.window.showInputBox({
        title: 'Create CodeScale account',
        prompt: `Password (at least ${MIN_PASSWORD} characters)`,
        password: true,
        ignoreFocusOut: true,
        validateInput: value => (String(value || '').length < MIN_PASSWORD
            ? `At least ${MIN_PASSWORD} characters.`
            : undefined)
    });

    if (!password) return null;

    const again = await askPassword(vscode, 'Create CodeScale account', 'Type the password again');

    if (again === undefined) return null;

    if (again !== password) {
        vscode.window.showErrorMessage('The passwords did not match.');
        return null;
    }

    const id = crypto.randomBytes(8).toString('hex');
    const salt = crypto.randomBytes(16);
    const isFirst = Object.keys(accounts).length === 0;

    accounts[id] = {
        id,
        name: name.trim(),
        salt: salt.toString('base64'),
        hash: hashPassword(password, salt).toString('base64'),
        created: Date.now()
    };

    await rawContext.globalState.update(REGISTRY_KEY, accounts);

    if (isFirst) await adoptLegacyData(rawContext, id);

    return accounts[id];
}

async function signInExisting(vscode, rawContext, accounts) {
    const list = Object.values(accounts).sort((a, b) => a.name.localeCompare(b.name));
    const lastId = rawContext.globalState.get(LAST_KEY);

    let account = list.find(item => item.id === lastId) || list[0];
    const forcePick = rawContext.globalState.get(PICK_KEY) === true;

    if (forcePick) await rawContext.globalState.update(PICK_KEY, undefined);

    if (list.length > 1 || forcePick) {
        const picked = await vscode.window.showQuickPick(
            [
                ...list.map(item => ({ label: item.name, account: item })),
                { label: '$(add) New account', create: true }
            ],
            { title: 'Sign in to CodeScale', ignoreFocusOut: true }
        );

        if (!picked) return null;
        if (picked.create) return createAccount(vscode, rawContext);

        account = picked.account;
    }

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        const wait = lockedFor(account.id);

        if (wait) {
            vscode.window.showWarningMessage(`Too many wrong passwords. Try again in ${wait} seconds.`);
            return null;
        }

        const password = await askPassword(
            vscode,
            `Sign in to CodeScale: ${account.name}`,
            'Password'
        );

        if (password === undefined) return null;

        if (checkPassword(password, account)) {
            failures.delete(account.id);
            return account;
        }

        noteFailure(account.id);
        vscode.window.showErrorMessage('Wrong password.');
    }

    return null;
}

/** Ask the user to sign in or create an account. Returns an account or null. */
async function signIn(vscode, rawContext) {
    const accounts = readAccounts(rawContext);

    const account = Object.keys(accounts).length
        ? await signInExisting(vscode, rawContext, accounts)
        : await createAccount(vscode, rawContext);

    if (account) await rawContext.globalState.update(LAST_KEY, account.id);

    return account;
}

/** Make the next sign in show the account list, so another account can be chosen or created. */
function requestPicker(rawContext) {
    return rawContext.globalState.update(PICK_KEY, true);
}

async function changePassword(vscode, rawContext, accountId) {
    const accounts = readAccounts(rawContext);
    const account = accounts[accountId];

    if (!account) return false;

    const current = await askPassword(vscode, 'Change password', 'Current password');

    if (current === undefined) return false;

    if (!checkPassword(current, account)) {
        vscode.window.showErrorMessage('Wrong password.');
        return false;
    }

    const next = await vscode.window.showInputBox({
        title: 'Change password',
        prompt: `New password (at least ${MIN_PASSWORD} characters)`,
        password: true,
        ignoreFocusOut: true,
        validateInput: value => (String(value || '').length < MIN_PASSWORD
            ? `At least ${MIN_PASSWORD} characters.`
            : undefined)
    });

    if (!next) return false;

    const salt = crypto.randomBytes(16);

    account.salt = salt.toString('base64');
    account.hash = hashPassword(next, salt).toString('base64');
    accounts[accountId] = account;

    await rawContext.globalState.update(REGISTRY_KEY, accounts);
    vscode.window.showInformationMessage('Password changed.');

    return true;
}

module.exports = {
    signIn,
    createAccount,
    changePassword,
    requestPicker,
    scopeContext,
    readAccounts,
    // exported for tests
    hashPassword,
    checkPassword
};
