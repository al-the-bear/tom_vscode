#!/usr/bin/env node
/**
 * The VS Code profiles an install goes into besides the default one.
 *
 * `code --install-extension <vsix>` reaches only the default profile. A profile
 * that keeps its own extension list (it does not share the default profile's
 * extensions) needs `code --install-extension <vsix> --profile <name>`. The
 * installers install into the default profile and into every such profile that
 * already has this extension, so a profile without it stays without it.
 *
 * VS Code lists its profiles in `<user data>/globalStorage/storage.json`
 * (`userDataProfiles`: name, location, useDefaultFlags); a profile's extension
 * list is `<user data>/profiles/<location>/extensions.json`.
 *
 *   node scripts/vscode-profiles.cjs targets     the profile names, one per line
 *
 * TOM_VSCODE_USER_DIR overrides the user data folder (e.g. VS Code Insiders).
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

/** The VS Code user data folder (`.../Code/User`) of this platform. */
function userDataDir({ platform = process.platform, home = os.homedir(), env = process.env } = {}) {
    if (env.TOM_VSCODE_USER_DIR) { return env.TOM_VSCODE_USER_DIR; }
    if (platform === 'darwin') { return path.join(home, 'Library', 'Application Support', 'Code', 'User'); }
    if (platform === 'win32') { return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Code', 'User'); }
    return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Code', 'User');
}

/** `<publisher>.<name>` from the extension's package.json. */
function extensionId(extRoot = path.resolve(__dirname, '..')) {
    const pkg = JSON.parse(fs.readFileSync(path.join(extRoot, 'package.json'), 'utf8'));
    return `${pkg.publisher}.${pkg.name}`;
}

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; }
}

/**
 * The profiles with an extension list of their own that hold `extensionId`, by name.
 * A profile sharing the default profile's extensions is covered by the default install.
 */
function targetProfiles({ userDir = userDataDir(), extensionId: id = extensionId() } = {}) {
    const storage = readJson(path.join(userDir, 'globalStorage', 'storage.json'));
    const profiles = Array.isArray(storage && storage.userDataProfiles) ? storage.userDataProfiles : [];
    const wanted = id.toLowerCase();
    return profiles
        .filter((p) => p && p.name && p.location && !(p.useDefaultFlags && p.useDefaultFlags.extensions))
        .filter((p) => {
            const list = readJson(path.join(userDir, 'profiles', p.location, 'extensions.json'));
            return Array.isArray(list) && list.some((e) => String(e && e.identifier && e.identifier.id).toLowerCase() === wanted);
        })
        .map((p) => p.name);
}

module.exports = { userDataDir, extensionId, targetProfiles };

if (require.main === module) {
    const cmd = process.argv[2];
    if (cmd !== 'targets') {
        console.error('usage: node scripts/vscode-profiles.cjs targets');
        process.exit(2);
    }
    for (const name of targetProfiles()) { console.log(name); }
}
