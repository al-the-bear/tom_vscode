#!/usr/bin/env node
/**
 * Every released version of the extension as a download, beside the
 * `vscode-extension-latest` release (scripts/vsix-release.cjs):
 *
 *   - a GitHub Release per version, `vscode-extension-v<version>` of
 *     al-the-bear/tom_binaries (the version of package.json), holding the same
 *     per-platform VSIX; a run of a create script uploads into it (`--clobber`:
 *     a rebuild of the same version replaces its files);
 *   - the download page, built from those releases: `vscode_extension/README.md`
 *     (rendered by GitHub) and `docs/index.html` (GitHub Pages,
 *     https://al-the-bear.github.io/tom_binaries/), every version newest first
 *     with its platform downloads, committed and pushed in the tom_binaries
 *     checkout.
 *
 *   node scripts/vsix-versions.cjs page        — rebuild the page from the releases
 *
 * vsix-release.cjs calls {@link publishVersion} and {@link writeDownloadPage}
 * after it updated the latest release. Pure parts: versionTag, compareVersions,
 * versionsFromReleases, downloadPageMarkdown, downloadPageHtml.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const EXT_ROOT = path.resolve(__dirname, '..');
const REPO = 'al-the-bear/tom_binaries';
const TAG_PREFIX = 'vscode-extension-v';
const PAGE_MD = 'vscode_extension/README.md';
const PAGE_HTML = 'docs/index.html';
const PAGE_NOJEKYLL = 'docs/.nojekyll';
const PAGE_TITLE = 'Tom AI VS Code Extension Release Download Page';
const PAGES_URL = 'https://al-the-bear.github.io/tom_binaries/';
const PLATFORMS = [
    { id: 'darwin-arm64', label: 'macOS (Apple Silicon)' },
    { id: 'linux-x64', label: 'Linux (x64)' },
    { id: 'win32-x64', label: 'Windows (x64)' },
];

function defaultRun(cmd, args, opts = {}) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
    if (r.error) { return { status: null, stdout: '', stderr: String(r.error.message || r.error) }; }
    return { status: r.status, stdout: (r.stdout || '').replace(/\s+$/, ''), stderr: (r.stderr || '').trim() };
}

/** The version of the extension (package.json). */
function readVersion(extRoot = EXT_ROOT) {
    return JSON.parse(fs.readFileSync(path.join(extRoot, 'package.json'), 'utf8')).version;
}

/** The release tag of a version. */
function versionTag(version) { return `${TAG_PREFIX}${version}`; }

/** The download link of an asset of a release. */
function assetUrl(tag, name) { return `https://github.com/${REPO}/releases/download/${tag}/${name}`; }

/** Newest first: numeric parts compared as numbers, a pre-release after its release. */
function compareVersions(a, b) {
    const parse = (v) => {
        const [core, pre] = String(v).split('-', 2);
        return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre: pre || '' };
    };
    const x = parse(a);
    const y = parse(b);
    for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
        const d = (y.nums[i] || 0) - (x.nums[i] || 0);
        if (d !== 0) { return d; }
    }
    if (x.pre === y.pre) { return 0; }
    if (!x.pre) { return -1; }
    if (!y.pre) { return 1; }
    return y.pre.localeCompare(x.pre);
}

/**
 * The versions from the releases (`[{tagName, publishedAt, assets: [{name, size}], body}]`): one per
 * `vscode-extension-v<version>` tag, newest first, each with its per-platform VSIX and the commit its notes name.
 */
function versionsFromReleases(releases) {
    return (releases || [])
        .filter((r) => r && typeof r.tagName === 'string' && r.tagName.startsWith(TAG_PREFIX))
        .map((r) => {
            const version = r.tagName.slice(TAG_PREFIX.length);
            const files = {};
            for (const a of r.assets || []) {
                const m = /^tom-ai-extension-(.+)\.vsix$/.exec(a.name || '');
                if (m) { files[m[1]] = { name: a.name, size: a.size, url: assetUrl(r.tagName, a.name) }; }
            }
            const commit = /tom_vscode `([0-9a-f]{7,40})`/.exec(r.body || '');
            return { version, tag: r.tagName, date: (r.publishedAt || '').slice(0, 10), files, commit: commit ? commit[1].slice(0, 12) : '' };
        })
        .sort((a, b) => compareVersions(a.version, b.version));
}

function mib(size) { return typeof size === 'number' ? `${(size / (1024 * 1024)).toFixed(1)} MiB` : ''; }

const INSTALL_STEPS = [
    'In VS Code: open the Extensions view, its `…` menu, **Install from VSIX…**, and pick the file — or `code --install-extension tom-ai-extension-<platform>.vsix`.',
    'An installed Tom AI extension is replaced (an older or a newer version alike); VS Code then asks to reload.',
    'Each VSIX is for one platform: take the one of the machine it is installed on.',
    'The provider SDKs (Anthropic, Claude Agent SDK) are not in the VSIX: the extension installs them on request (its Provider SDKs page).',
];

/** The page as Markdown (`vscode_extension/README.md`). */
function downloadPageMarkdown(versions) {
    const lines = [`# ${PAGE_TITLE}`, '', 'The Tom AI extension for Visual Studio Code, one VSIX per platform and version.', ''];
    lines.push(`The same page as a web page: <${PAGES_URL}>.`, '', '## Installing', '');
    for (const s of INSTALL_STEPS) { lines.push(`- ${s}`); }
    lines.push('', '## Versions', '');
    if (!versions.length) { lines.push('No version is released yet.', ''); return lines.join('\n'); }
    lines.push(`| Version | Released | ${PLATFORMS.map((p) => p.label).join(' | ')} |`, `|---|---|${PLATFORMS.map(() => '---').join('|')}|`);
    versions.forEach((v, i) => {
        const cells = PLATFORMS.map((p) => (v.files[p.id] ? `[\`${v.files[p.id].name}\`](${v.files[p.id].url}) (${mib(v.files[p.id].size)})` : '—'));
        lines.push(`| **${v.version}**${i === 0 ? ' (latest)' : ''} | ${v.date || '—'} | ${cells.join(' | ')} |`);
    });
    lines.push('', 'Every version is also a GitHub release of this repository (`vscode-extension-v<version>`); the newest build is the release `vscode-extension-latest`.', '');
    return lines.join('\n');
}

function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The page as HTML (`docs/index.html`, GitHub Pages). */
function downloadPageHtml(versions) {
    const latest = versions[0];
    const rows = versions.map((v, i) => `      <tr${i === 0 ? ' class="latest"' : ''}>
        <th scope="row">${esc(v.version)}${i === 0 ? ' <span class="badge">latest</span>' : ''}</th>
        <td>${esc(v.date || '—')}</td>
${PLATFORMS.map((p) => `        <td>${v.files[p.id] ? `<a href="${esc(v.files[p.id].url)}" download>${esc(p.label)}</a><br><span class="size">${esc(mib(v.files[p.id].size))}</span>` : '—'}</td>`).join('\n')}
      </tr>`).join('\n');
    const buttons = latest
        ? PLATFORMS.filter((p) => latest.files[p.id]).map((p) => `      <a class="button" href="${esc(latest.files[p.id].url)}" download>${esc(p.label)}<span>${esc(latest.files[p.id].name)} · ${esc(mib(latest.files[p.id].size))}</span></a>`).join('\n')
        : '      <p>No version is released yet.</p>';
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(PAGE_TITLE)}</title>
  <style>
    :root { color-scheme: light dark; --accent: #0b6bcb; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 960px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; }
    h1 { font-size: 1.6rem; margin-bottom: .2rem; }
    .lead { color: GrayText; margin-top: 0; }
    .buttons { display: flex; flex-wrap: wrap; gap: .75rem; margin: 1rem 0 2rem; }
    .button { display: flex; flex-direction: column; padding: .6rem 1rem; border-radius: 6px; background: var(--accent); color: #fff; text-decoration: none; font-weight: 600; }
    .button span { font-weight: 400; font-size: .8rem; opacity: .85; }
    table { border-collapse: collapse; width: 100%; }
    th, td { text-align: left; padding: .45rem .6rem; border-bottom: 1px solid color-mix(in srgb, GrayText 35%, transparent); vertical-align: top; }
    tr.latest { background: color-mix(in srgb, var(--accent) 10%, transparent); }
    .badge { font-size: .7rem; background: var(--accent); color: #fff; border-radius: 4px; padding: 0 .35rem; margin-left: .3rem; }
    .size { font-size: .8rem; color: GrayText; }
    code { font-size: .9em; }
  </style>
</head>
<body>
  <h1>${esc(PAGE_TITLE)}</h1>
  <p class="lead">The Tom AI extension for Visual Studio Code — one VSIX per platform and version.</p>
  <h2>${latest ? `Latest: ${esc(latest.version)}` : 'Latest'}</h2>
  <div class="buttons">
${buttons}
  </div>
  <h2>Installing</h2>
  <ul>
${INSTALL_STEPS.map((s) => `    <li>${esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>')}</li>`).join('\n')}
  </ul>
  <h2>All versions</h2>
  <table>
    <thead>
      <tr><th scope="col">Version</th><th scope="col">Released</th>${PLATFORMS.map((p) => `<th scope="col">${esc(p.label)}</th>`).join('')}</tr>
    </thead>
    <tbody>
${rows || '      <tr><td colspan="5">No version is released yet.</td></tr>'}
    </tbody>
  </table>
  <p class="size">Every version is a GitHub release of <a href="https://github.com/${REPO}/releases">${REPO}</a> (<code>vscode-extension-v&lt;version&gt;</code>).</p>
</body>
</html>
`;
}

/**
 * Upload the per-platform VSIX (`uploads`: files named tom-ai-extension-<platform>.vsix) into the release of
 * `version`, created when missing. Answers `{ok, tag, created, error?}`.
 */
function publishVersion({ uploads, version, notesFile }, deps = {}) {
    const run = deps.run || defaultRun;
    const gh = deps.gh || 'gh';
    const tag = versionTag(version);
    const exists = run(gh, ['release', 'view', tag, '-R', REPO, '--json', 'tagName']).status === 0;
    const title = `Tom AI VS Code extension ${version}`;
    const steps = exists
        ? [['release', 'upload', tag, ...uploads, '--clobber', '-R', REPO], ['release', 'edit', tag, '--title', title, '--notes-file', notesFile, '-R', REPO]]
        : [['release', 'create', tag, ...uploads, '--title', title, '--notes-file', notesFile, '--latest=false', '-R', REPO]];
    for (const args of steps) {
        const r = run(gh, args);
        if (r.status !== 0) { return { ok: false, tag, created: false, error: `gh ${args.slice(0, 2).join(' ')} failed${r.stderr ? `: ${r.stderr.split('\n')[0]}` : ''}` }; }
    }
    return { ok: true, tag, created: !exists };
}

/** The releases of the repository with their assets and notes (gh). */
function readReleases(deps = {}) {
    const run = deps.run || defaultRun;
    const gh = deps.gh || 'gh';
    const list = run(gh, ['release', 'list', '-R', REPO, '--limit', '200', '--json', 'tagName']);
    if (list.status !== 0) { return { ok: false, error: list.stderr || 'gh release list failed' }; }
    const tags = (JSON.parse(list.stdout || '[]') || []).map((r) => r.tagName).filter((t) => t && t.startsWith(TAG_PREFIX));
    const releases = [];
    for (const tag of tags) {
        const view = run(gh, ['release', 'view', tag, '-R', REPO, '--json', 'tagName,publishedAt,assets,body']);
        if (view.status === 0) { try { releases.push(JSON.parse(view.stdout)); } catch { /* skip an unreadable one */ } }
    }
    return { ok: true, releases };
}

/** Rebuild the download page from the releases and commit and push it in the tom_binaries checkout. */
function writeDownloadPage(deps = {}) {
    const run = deps.run || defaultRun;
    const log = deps.log || ((line) => console.log(line));
    const repo = deps.binariesRepo === undefined ? path.resolve(EXT_ROOT, '..', '..', '..', 'tom_binaries') : deps.binariesRepo;
    const read = readReleases(deps);
    if (!read.ok) { log(`⚠️  The download page was not rebuilt: ${read.error}`); return false; }
    const versions = versionsFromReleases(read.releases);
    if (!repo || !fs.existsSync(path.join(repo, '.git'))) { log('⚠️  The download page was not written: no tom_binaries checkout here.'); return false; }
    const git = (args) => run('git', args, { cwd: repo });
    git(['pull', '--ff-only', '--quiet']);
    const files = { [PAGE_MD]: downloadPageMarkdown(versions), [PAGE_HTML]: downloadPageHtml(versions), [PAGE_NOJEKYLL]: '' };
    for (const [rel, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
        fs.writeFileSync(path.join(repo, rel), text, 'utf8');
    }
    const paths = Object.keys(files);
    git(['add', '--', ...paths]);
    const commit = git(['commit', '--quiet', '--only', '-m', `vscode_extension: the download page (${versions.map((v) => v.version).join(', ') || 'no version yet'})`, '--', ...paths]);
    if (commit.status !== 0 && !/nothing to commit|no changes added/.test(`${commit.stdout} ${commit.stderr}`)) {
        log(`⚠️  The download page was written but not committed in ${repo}: ${commit.stderr.split('\n')[0]}`);
        return false;
    }
    const push = git(['push', '--quiet']);
    if (push.status !== 0) { log(`⚠️  The download page is committed in ${repo} but not pushed (${push.stderr.split('\n')[0]}): push it with /tom_push_binaries.`); return false; }
    log(`📝 The download page (${PAGE_MD}, ${PAGE_HTML}) lists ${versions.length} version(s): ${PAGES_URL}`);
    return true;
}

module.exports = {
    REPO, TAG_PREFIX, PAGE_MD, PAGE_HTML, PAGE_TITLE, PAGES_URL, PLATFORMS,
    readVersion, versionTag, assetUrl, compareVersions, versionsFromReleases, downloadPageMarkdown, downloadPageHtml,
    publishVersion, readReleases, writeDownloadPage,
};

if (require.main === module) {
    const [cmd] = process.argv.slice(2);
    if (cmd === 'page') {
        // eslint-disable-next-line global-require
        const { ghCommand } = require('./vsix-release.cjs');
        process.exitCode = writeDownloadPage({ gh: ghCommand() }) ? 0 : 1;
    } else {
        console.error('usage: vsix-versions.cjs page');
        process.exitCode = 2;
    }
}
