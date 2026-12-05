#!/usr/bin/env node
/**
 * The packaged VSIX as a download: the GitHub Release `vscode-extension-latest`
 * of al-the-bear/tom_binaries, and `vscode_extension/vsix/README.md` there.
 *
 *   node scripts/vsix-release.cjs precheck
 *   node scripts/vsix-release.cjs publish --vsix <file> [--vsix <file> ...] --script <name> --precheck "<line>" [--no-release]
 *
 * Every create_*_vsix script (sh and ps1) runs both: `precheck` at its start —
 * the release must name a tom_vscode commit anyone can check out, so the
 * checkout the VSIX is built from may hold no local change and no unpushed
 * commit — and `publish` at its end, after the VSIX is packed (and, where the
 * script publishes binaries, after they are pushed). The VSIX stays where it
 * was packed for a local install.
 *
 * precheck — one line on stdout: `ok <commit>`, or `skip <why>` naming what is
 *   uncommitted or unpushed.
 * publish — without --no-release and with a precheck `ok` whose commit is still
 *   HEAD: with `gh` and a login that may push to the repository, uploads the
 *   VSIX as assets of the release (`gh release create` the first time,
 *   `gh release upload --clobber` after): each per-platform VSIX
 *   (`--vsix` once per file, tom-ai-extension-<platform>.vsix;
 *   scripts/vsix-split.cjs) as its own asset of that name — create_all_vsix.*
 *   three, create_macos_vsix.sh / create_linux_vsix.sh /
 *   create_windows_vsix.ps1 one. The release's other assets stay and the
 *   README lists them (a leftover single `tom-ai-extension.vsix` as an
 *   older build no longer made). A file that names no platform is
 *   refused. It sets the release notes (commit, date, size, script, the
 *   Dart binaries and build tools each carries), and writes the README with
 *   the same, committed and pushed in the tom_binaries checkout (else through
 *   the GitHub API). Anything missing: a warning naming what to run, the VSIX
 *   stays local. It always exits 0 (the script that packed it still
 *   succeeds); its last line says whether the release was updated.
 *
 * After the latest release, the run's VSIX also go into the release of their
 * version (`vscode-extension-v<version>`, package.json), and the download page
 * is rebuilt from the version releases (scripts/vsix-versions.cjs).
 *
 * No other check: build hosts may be on other tom_vscode commits, and the
 * layer's state is reported by the scripts themselves.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const vsixContents = require('./check-vsix-contents.cjs');
const vsixSplit = require('./vsix-split.cjs');

const EXT_ROOT = path.resolve(__dirname, '..');
const REPO = 'al-the-bear/tom_binaries';
const TAG = 'vscode-extension-latest';
/** The single VSIX of an older script: no longer made; a leftover in the release is listed as such. */
const ASSET = 'tom-ai-extension.vsix';
const README_PATH = 'vscode_extension/vsix/README.md';
const TITLE = 'Tom AI VS Code extension — latest build';
const DART_BINARIES = ['tom_bs', 'tomspecs', 'md_export'];
const BUILD_TOOLS = [...vsixContents.BUILD_TOOLS, ...vsixContents.EXTERNAL_TOOLS];
/** The download link of a release asset. */
function assetLink(asset) { return `https://github.com/${REPO}/releases/download/${TAG}/${asset}`; }

/** Run a command: `{status, stdout, stderr}`; status null when it could not be started. */
function defaultRun(cmd, args, opts = {}) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
    if (r.error) { return { status: null, stdout: '', stderr: String(r.error.message || r.error) }; }
    // Only the line end goes: `git status --porcelain` starts lines with a space.
    return { status: r.status, stdout: (r.stdout || '').replace(/\s+$/, ''), stderr: (r.stderr || '').trim() };
}

/** `gh`: on PATH, else where Homebrew puts it (a launcher's PATH may lack it). */
function ghCommand(exists = fs.existsSync) {
    if (process.env.TOM_GH) { return process.env.TOM_GH; }
    for (const candidate of ['/opt/homebrew/bin/gh', '/usr/local/bin/gh']) {
        if (exists(candidate)) { return candidate; }
    }
    return 'gh';
}

/** The tom_vscode checkout the VSIX is built from: no local change and no unpushed commit. */
function precheck({ repoDir = EXT_ROOT, run = defaultRun } = {}) {
    const git = (args) => run('git', args, { cwd: repoDir });
    const status = git(['status', '--porcelain']);
    if (status.status !== 0) { return { ok: false, reason: `tom_vscode is not a git checkout here (${status.stderr || 'git status failed'})` }; }
    const changed = status.stdout ? status.stdout.split('\n').map((l) => l.replace(/^.. /, '').trim()).filter(Boolean) : [];
    git(['fetch', '--quiet']);
    const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    const reasons = [];
    if (changed.length) {
        reasons.push(`${changed.length} uncommitted change(s) in tom_vscode: ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? `, … (${changed.length - 5} more)` : ''}`);
    }
    if (upstream.status !== 0) {
        reasons.push('the tom_vscode branch has no upstream: push it first');
    } else {
        const ahead = Number(git(['rev-list', '--count', `${upstream.stdout}..HEAD`]).stdout || '0');
        if (ahead > 0) { reasons.push(`${ahead} unpushed commit(s) in tom_vscode (not on ${upstream.stdout}): push them first`); }
    }
    if (reasons.length) { return { ok: false, reason: reasons.join('; ') }; }
    return { ok: true, commit: git(['rev-parse', 'HEAD']).stdout };
}

function precheckLine(result) {
    return result.ok ? `ok ${result.commit}` : `skip ${result.reason}`;
}

function parsePrecheck(line) {
    const text = String(line || '').trim();
    if (text.startsWith('ok ')) { return { ok: true, commit: text.slice(3).trim() }; }
    if (text.startsWith('skip ')) { return { ok: false, reason: text.slice(5).trim() }; }
    return { ok: false, reason: 'the start of the script did not check the tom_vscode checkout' };
}

/** Each platform's Dart binaries in the VSIX, with the build stamps found beside them. */
function vsixPlatforms(vsix, { extBin = path.join(EXT_ROOT, 'bin'), layer, target } = {}) {
    const names = new Set(vsixContents.readCentralDirectory(fs.readFileSync(vsix)).map((e) => (typeof e === 'string' ? e : e.name)));
    const layerDir = layer ?? path.resolve(EXT_ROOT, '..', '..', '..', 'tom_binaries', 'tom');
    // A per-platform VSIX reports its own platform; another one also this host's.
    const report = target ? vsixContents.dartBinaryReport(names, target) : vsixContents.dartBinaryReport(names);
    return report.map(({ platform, binaries, buildTools }) => {
        const carried = DART_BINARIES.filter((b) => binaries[b]);
        const tools = BUILD_TOOLS.filter((t) => buildTools && buildTools[t]);
        const stamps = {};
        for (const name of carried) {
            for (const dir of [path.join(extBin, platform), path.join(layerDir, platform)]) {
                const file = path.join(dir, `${name}.build.json`);
                if (!fs.existsSync(file)) { continue; }
                try {
                    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
                    const from = s.commit || (s.clitool && s.clitool.head) || s.head || '';
                    stamps[name] = `${s.builtAt || s.buildTime || '?'}${from ? ` from ${String(from).slice(0, 12)}` : ''}`;
                } catch { /* an unreadable stamp: none */ }
                break;
            }
        }
        return { platform, carried, stamps, tools };
    });
}

/** One row of the release's other assets, for the README. */
function otherAssetLine(a) {
    const mib = typeof a.size === 'number' ? ` (${(a.size / (1024 * 1024)).toFixed(1)} MiB` : ' (';
    return `- [\`${a.name}\`](${assetLink(a.name)})${mib}${a.updatedAt ? `${typeof a.size === 'number' ? ', ' : ''}updated ${a.updatedAt}` : ''})`;
}

/**
 * The README (and the release notes) for the per-platform VSIX of one run
 * (scripts/vsix-split.cjs): one download per platform with the Dart binaries
 * and build tools it carries; the release's other assets listed after them (a
 * single-platform run lists the other platforms' VSIX there).
 */
function readmeTextPlatforms(info) {
    const lines = [
        '# Tom AI VS Code extension — the latest VSIX',
        '',
        'One VSIX per platform: take the one for the machine it is installed on. VS Code installs a VSIX only on the platform it was packed for (`vsce package --target`), and each carries only that platform\'s Dart binaries and build tools.',
        '',
        '| Platform | Download | Size | Dart binaries | Build tools |',
        '|---|---|---|---|---|',
    ];
    for (const v of info.vsixes) {
        const bins = v.carried.length ? v.carried.map((b) => `${b}${v.stamps[b] ? ` (${v.stamps[b]})` : ''}`).join(', ') : 'none (no DartScript, no CodeSpecs validation)';
        const tools = v.tools && v.tools.length ? v.tools.join(', ') : 'none';
        lines.push(`| ${v.platform} | [\`${v.asset}\`](${assetLink(v.asset)}) | ${(v.size / (1024 * 1024)).toFixed(1)} MiB | ${bins} | ${tools} |`);
    }
    lines.push(
        '',
        'Install it with VS Code\'s command line (or *Extensions: Install from VSIX…*):',
        '',
        '```sh',
        'code --install-extension tom-ai-extension-<platform>.vsix',
        '```',
        '',
        '| | |',
        '|---|---|',
        `| Built from | tom_vscode \`${info.commit}\` |`,
        `| Built at | ${info.date} |`,
        `| Packed by | \`${info.script}\` |`,
        '',
    );
    const others = (info.others || []).filter((a) => !info.vsixes.some((v) => v.asset === a.name));
    if (others.length) {
        lines.push('## Also in the release', '');
        for (const a of others) {
            lines.push(otherAssetLine(a) + (a.name === ASSET ? ': an older single VSIX, no longer made — take the one for your platform above' : ''));
        }
        lines.push('');
    }
    lines.push('Provider SDKs (Anthropic, Agent SDK) are not in the VSIX: the extension installs them on request (Provider SDKs page).', '');
    return lines.join('\n');
}

/**
 * Upload the VSIX and write the README. `deps`: run (commands), gh (the gh
 * command), binariesRepo (the tom_binaries checkout), workDir (scratch for the
 * asset copy and the notes), now, log.
 */
function publish(opts, deps = {}) {
    const run = deps.run || defaultRun;
    const log = deps.log || ((line) => console.log(line));
    const gh = deps.gh || ghCommand();
    // The per-platform VSIX of a run (tom-ai-extension-<platform>.vsix): three of create_all_vsix, one of a single-platform script.
    const files = (Array.isArray(opts.vsix) ? opts.vsix : [opts.vsix]).filter(Boolean);
    const notUpdated = (why, hint) => {
        log(`⚠️  The release was not updated: ${why}.`);
        if (hint) { log(`   ${hint}`); }
        log(`   The VSIX stays local: ${files.length ? files.join(', ') : '(none)'}`);
        return { updated: false, reason: why };
    };
    if (opts.noRelease) { return notUpdated('--no-release given'); }
    if (!files.length || files.some((f) => !fs.existsSync(f))) { return notUpdated('no VSIX was packed'); }
    const perPlatform = files.map((f) => vsixSplit.platformOfVsix(f));
    if (perPlatform.some((p) => !p) || new Set(perPlatform).size !== perPlatform.length) {
        return notUpdated(`the files are not one VSIX per platform (${files.map((f) => path.basename(f)).join(', ')})`);
    }
    const pre = parsePrecheck(opts.precheck);
    if (!pre.ok) { return notUpdated(pre.reason, 'Commit and push tom_vscode, then run the script again, so the release names a commit anyone can check out.'); }
    const head = run('git', ['rev-parse', 'HEAD'], { cwd: deps.repoDir || EXT_ROOT });
    if (head.status === 0 && head.stdout && head.stdout !== pre.commit) {
        return notUpdated(`tom_vscode moved from ${pre.commit.slice(0, 12)} to ${head.stdout.slice(0, 12)} while the VSIX was built`, 'Run the script again.');
    }
    const version = run(gh, ['--version']);
    if (version.status !== 0) {
        return notUpdated('the GitHub CLI (gh) is not installed', 'Install it (https://cli.github.com, e.g. `brew install gh` / `winget install GitHub.cli`), run `gh auth login`, then the script again.');
    }
    const access = run(gh, ['api', `repos/${REPO}`, '--jq', '.permissions.push']);
    if (access.status !== 0 || access.stdout !== 'true') {
        return notUpdated(`gh has no login that may push to ${REPO}${access.stderr ? ` (${access.stderr.split('\n')[0]})` : ''}`, 'Run `gh auth login` with an account that may write to the repository, then the script again.');
    }

    // The release as it is: whether it exists, and the assets it holds (listed in the README).
    const view = run(gh, ['release', 'view', TAG, '-R', REPO, '--json', 'assets']);
    const exists = view.status === 0;
    let others = [];
    if (exists) {
        try { others = (JSON.parse(view.stdout || '{}').assets || []).map((a) => ({ name: a.name, size: a.size, updatedAt: a.updatedAt })); } catch { others = []; }
    }
    const script = opts.script || 'a create_*_vsix script';
    const workDir = deps.workDir || path.join(EXT_ROOT, 'out', 'vsix-release');
    fs.mkdirSync(workDir, { recursive: true });
    const vsixes = files.map((file, i) => {
        const platform = perPlatform[i];
        const stat = fs.statSync(file);
        const found = (typeof deps.platforms === 'function' ? deps.platforms(file, platform) : vsixPlatforms(file, { target: platform }))
            .find((p) => p.platform === platform) || { carried: [], stamps: {}, tools: [] };
        return { asset: vsixSplit.vsixName(platform), platform, size: stat.size, date: stat.mtime.toISOString(), carried: found.carried, stamps: found.stamps, tools: found.tools || [], file };
    });
    const newest = Math.max(...files.map((f) => fs.statSync(f).mtimeMs));
    const info = { commit: pre.commit, date: (deps.now || new Date(newest)).toISOString(), script, vsixes, others: others.filter((a) => !vsixes.some((v) => v.asset === a.name)) };
    const text = readmeTextPlatforms(info);
    const assets = vsixes.map((v) => ({ src: v.file, name: v.asset }));
    const uploads = assets.map((a) => {
        const copy = path.join(workDir, a.name);
        fs.copyFileSync(a.src, copy);
        return copy;
    });
    const notes = path.join(workDir, 'notes.md');
    fs.writeFileSync(notes, text, 'utf8');

    const steps = exists
        ? [['release', 'upload', TAG, ...uploads, '--clobber', '-R', REPO], ['release', 'edit', TAG, '--title', TITLE, '--notes-file', notes, '-R', REPO]]
        : [['release', 'create', TAG, ...uploads, '--title', TITLE, '--notes-file', notes, '-R', REPO]];
    for (const args of steps) {
        const r = run(gh, args);
        if (r.status !== 0) { return notUpdated(`gh ${args.slice(0, 2).join(' ')} failed${r.stderr ? `: ${r.stderr.split('\n')[0]}` : ''}`); }
    }
    const links = assets.map((a) => assetLink(a.name));
    log(`🚀 Release ${exists ? 'updated' : 'created'}: ${links.join(', ')}`);
    writeReadme(text, info, { run, gh, log, binariesRepo: deps.binariesRepo });
    return { updated: true, created: !exists, link: links[0], links, assets: assets.map((a) => a.name), text, uploads, notes };
}

/** The README in tom_binaries: committed and pushed in the checkout, else through the GitHub API. */
function writeReadme(text, info, { run, gh, log, binariesRepo }) {
    const repo = binariesRepo === undefined ? path.resolve(EXT_ROOT, '..', '..', '..', 'tom_binaries') : binariesRepo;
    const message = `vscode_extension/vsix: README for the VSIX of tom_vscode ${info.commit.slice(0, 12)} (${info.script})`;
    if (repo && fs.existsSync(path.join(repo, '.git'))) {
        const git = (args) => run('git', args, { cwd: repo });
        git(['pull', '--ff-only', '--quiet']);
        fs.mkdirSync(path.dirname(path.join(repo, README_PATH)), { recursive: true });
        fs.writeFileSync(path.join(repo, README_PATH), text, 'utf8');
        git(['add', '--', README_PATH]);
        const commit = git(['commit', '--quiet', '--only', '-m', message, '--', README_PATH]);
        if (commit.status !== 0 && !/nothing to commit|no changes added/.test(`${commit.stdout} ${commit.stderr}`)) {
            log(`⚠️  ${README_PATH} was written but not committed in ${repo}: ${commit.stderr.split('\n')[0]}`);
            return false;
        }
        const push = git(['push', '--quiet']);
        if (push.status !== 0) {
            log(`⚠️  ${README_PATH} is committed in ${repo} but not pushed (${push.stderr.split('\n')[0]}): push it with /tom_push_binaries.`);
            return false;
        }
        log(`📝 ${README_PATH} committed and pushed in tom_binaries`);
        return true;
    }
    // No checkout here: through the API (a commit on the remote's default branch).
    const current = run(gh, ['api', `repos/${REPO}/contents/${README_PATH}`, '--jq', '.sha']);
    const args = ['api', '-X', 'PUT', `repos/${REPO}/contents/${README_PATH}`, '-f', `message=${message}`, '-f', `content=${Buffer.from(text, 'utf8').toString('base64')}`];
    if (current.status === 0 && current.stdout) { args.push('-f', `sha=${current.stdout}`); }
    const put = run(gh, args);
    if (put.status !== 0) {
        log(`⚠️  ${README_PATH} could not be written through the GitHub API: ${put.stderr.split('\n')[0]}`);
        return false;
    }
    log(`📝 ${README_PATH} written in tom_binaries (GitHub API; no checkout here)`);
    return true;
}

function argValue(argv, name) {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
}

/** Every value of a repeated option (`--vsix a --vsix b`). */
function argValues(argv, name) {
    const out = [];
    argv.forEach((a, i) => { if (a === name && argv[i + 1] !== undefined) { out.push(argv[i + 1]); } });
    return out;
}

module.exports = { REPO, TAG, ASSET, README_PATH, assetLink, precheck, precheckLine, parsePrecheck, vsixPlatforms, readmeTextPlatforms, publish, writeReadme, ghCommand };

if (require.main === module) {
    const [cmd, ...argv] = process.argv.slice(2);
    if (cmd === 'precheck') {
        console.log(precheckLine(precheck()));
        process.exitCode = 0;
    } else if (cmd === 'publish') {
        try {
            const result = publish({
                vsix: argValues(argv, '--vsix'),
                script: argValue(argv, '--script'),
                precheck: argValue(argv, '--precheck'),
                noRelease: argv.includes('--no-release'),
            });
            if (result.updated) {
                // eslint-disable-next-line global-require
                const versions = require('./vsix-versions.cjs');
                const gh = ghCommand();
                const version = versions.readVersion();
                const v = versions.publishVersion({ uploads: result.uploads, version, notesFile: result.notes }, { gh });
                console.log(v.ok
                    ? `🚀 Release ${v.tag} ${v.created ? 'created' : 'updated'}: ${result.uploads.map((u) => versions.assetUrl(v.tag, path.basename(u))).join(', ')}`
                    : `⚠️  The release of version ${version} was not updated: ${v.error}.`);
                versions.writeDownloadPage({ gh });
            }
        } catch (e) {
            console.log(`⚠️  The release was not updated: ${e && e.message ? e.message : e}.`);
        }
        process.exitCode = 0;
    } else {
        console.error('usage: vsix-release.cjs precheck | publish --vsix <file> [--vsix <file> ...] --script <name> --precheck "<line>" [--no-release]');
        process.exitCode = 2;
    }
}
