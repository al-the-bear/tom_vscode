/**
 * The version releases and the download page (scripts/vsix-versions.cjs). `gh` and `git` are stubs here.
 *
 *   VV-1 the tag of a version; versions newest first (numbers compared as numbers, a pre-release after its release)
 *   VV-2 the versions from the releases: only `vscode-extension-v*` tags, one VSIX per platform with its link, the
 *        commit the notes name
 *   VV-3 the page as Markdown and HTML: the title, every version newest first, the latest marked, a missing
 *        platform as a dash, the install steps (UI and command line), nothing unescaped in the HTML
 *   VV-4 publishing into a version's release: created (not marked latest) the first time, uploaded with --clobber
 *        and its notes edited after; a failing gh call answers the error
 *   VV-5 the page written: both files and .nojekyll committed by path and pushed in the tom_binaries checkout
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const vv = require(path.resolve(__dirname, '..', '..', '..', 'scripts', 'vsix-versions.cjs'));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const RELEASES = [
    { tagName: 'vscode-extension-latest', publishedAt: '2026-12-05T10:00:00Z', assets: [{ name: 'tom-ai-extension-linux-x64.vsix', size: 1 }], body: '' },
    { tagName: 'vscode-extension-v0.2.0', publishedAt: '2026-12-05T10:00:00Z', body: '| Built from | tom_vscode `8cd78f80aaaa` |', assets: [
        { name: 'tom-ai-extension-darwin-arm64.vsix', size: 104857600 }, { name: 'tom-ai-extension-linux-x64.vsix', size: 52428800 }, { name: 'tom-ai-extension-win32-x64.vsix', size: 62914560 }, { name: 'notes.md', size: 3 },
    ] },
    { tagName: 'vscode-extension-v0.10.0', publishedAt: '2027-01-02T10:00:00Z', body: '', assets: [{ name: 'tom-ai-extension-darwin-arm64.vsix', size: 1048576 }] },
];

describe('the version releases and the download page', () => {
    test('VV-1: tags and order', () => {
        assert.equal(vv.versionTag('0.2.0'), 'vscode-extension-v0.2.0');
        const sorted = ['0.2.0', '0.10.0', '0.2.1', '0.3.0-beta', '0.3.0'].sort(vv.compareVersions);
        assert.deepEqual(sorted, ['0.10.0', '0.3.0', '0.3.0-beta', '0.2.1', '0.2.0']);
    });

    test('VV-2: the versions from the releases', () => {
        const versions = vv.versionsFromReleases(RELEASES);
        assert.deepEqual(versions.map((v: Json) => v.version), ['0.10.0', '0.2.0'], 'only the version tags, newest first');
        const v2 = versions[1];
        assert.deepEqual(Object.keys(v2.files).sort(), ['darwin-arm64', 'linux-x64', 'win32-x64'], 'one VSIX per platform, nothing else');
        assert.equal(v2.files['linux-x64'].url, 'https://github.com/al-the-bear/tom_binaries/releases/download/vscode-extension-v0.2.0/tom-ai-extension-linux-x64.vsix');
        assert.equal(v2.commit, '8cd78f80aaaa');
        assert.equal(v2.date, '2026-12-05');
    });

    test('VV-3: the page', () => {
        const versions = vv.versionsFromReleases(RELEASES);
        const md = vv.downloadPageMarkdown(versions);
        assert.match(md, /^# Tom AI VS Code Extension Release Download Page/);
        assert.ok(md.indexOf('**0.10.0** (latest)') < md.indexOf('**0.2.0**'), 'newest first, the latest marked');
        assert.match(md, /\| \*\*0\.10\.0\*\* \(latest\) \| 2027-01-02 \| \[`tom-ai-extension-darwin-arm64\.vsix`\]\([^)]+\) \(1\.0 MiB\) \| — \| — \|/, 'a missing platform as a dash');
        assert.match(md, /Install from VSIX/);
        assert.match(md, /code --install-extension/);
        const html = vv.downloadPageHtml(versions);
        assert.match(html, /<title>Tom AI VS Code Extension Release Download Page<\/title>/);
        assert.match(html, /Latest: 0\.10\.0/);
        assert.equal((html.match(/<tr class="latest">/g) || []).length, 1);
        assert.match(html, /href="https:\/\/github\.com\/al-the-bear\/tom_binaries\/releases\/download\/vscode-extension-v0\.2\.0\/tom-ai-extension-win32-x64\.vsix" download/);
        assert.ok(!/<code>tom-ai-extension-<platform>/.test(html), 'the placeholder is escaped');
        assert.match(vv.downloadPageMarkdown([]), /No version is released yet/);
    });

    test('VV-4: publishing into a version release', () => {
        const calls: string[][] = [];
        let exists = false;
        const run = (cmd: string, args: string[]) => {
            calls.push(args);
            if (args[1] === 'view') { return exists ? { status: 0, stdout: '{}', stderr: '' } : { status: 1, stdout: '', stderr: 'release not found' }; }
            if (args[1] === 'create') { exists = true; }
            return { status: 0, stdout: '', stderr: '' };
        };
        const first = vv.publishVersion({ uploads: ['/w/tom-ai-extension-linux-x64.vsix'], version: '0.2.0', notesFile: '/w/notes.md' }, { run, gh: 'gh' });
        assert.deepEqual([first.ok, first.created, first.tag], [true, true, 'vscode-extension-v0.2.0']);
        const create = calls.find((c) => c[1] === 'create')!;
        assert.ok(create.includes('--latest=false'), 'the version release is not GitHub\'s latest');
        assert.ok(create.includes('/w/tom-ai-extension-linux-x64.vsix'));
        calls.length = 0;
        const again = vv.publishVersion({ uploads: ['/w/tom-ai-extension-linux-x64.vsix'], version: '0.2.0', notesFile: '/w/notes.md' }, { run, gh: 'gh' });
        assert.equal(again.created, false);
        assert.deepEqual(calls.map((c) => c[1]), ['view', 'upload', 'edit']);
        assert.ok(calls[1].includes('--clobber'));
        const failing = vv.publishVersion({ uploads: [], version: '0.2.0', notesFile: 'n' }, { run: (_c: string, a: string[]) => (a[1] === 'view' ? { status: 0, stdout: '', stderr: '' } : { status: 1, stdout: '', stderr: 'boom' }), gh: 'gh' });
        assert.deepEqual([failing.ok, failing.error], [false, 'gh release upload failed: boom']);
    });

    test('VV-5: the page written in tom_binaries', () => {
        const repo = fs.mkdtempSync(path.join(path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'ztmp'), 'vscode_extension_261205_vv5-'));
        try {
            fs.mkdirSync(path.join(repo, '.git'));
            const gitCalls: string[][] = [];
            const run = (cmd: string, args: string[]) => {
                if (cmd === 'git') { gitCalls.push(args); return { status: 0, stdout: '', stderr: '' }; }
                if (args[1] === 'list') { return { status: 0, stdout: JSON.stringify(RELEASES.map((r) => ({ tagName: r.tagName }))), stderr: '' }; }
                if (args[1] === 'view') { return { status: 0, stdout: JSON.stringify(RELEASES.find((r) => r.tagName === args[2])), stderr: '' }; }
                return { status: 1, stdout: '', stderr: '' };
            };
            const logs: string[] = [];
            assert.equal(vv.writeDownloadPage({ run, gh: 'gh', binariesRepo: repo, log: (l: string) => logs.push(l) }), true);
            assert.match(fs.readFileSync(path.join(repo, 'vscode_extension', 'README.md'), 'utf8'), /\*\*0\.10\.0\*\* \(latest\)/);
            assert.match(fs.readFileSync(path.join(repo, 'docs', 'index.html'), 'utf8'), /<!doctype html>/);
            assert.ok(fs.existsSync(path.join(repo, 'docs', '.nojekyll')));
            const commit = gitCalls.find((c) => c[0] === 'commit')!;
            assert.ok(commit.includes('--only'), 'committed by path');
            assert.deepEqual(commit.slice(commit.indexOf('--') + 1), ['vscode_extension/README.md', 'docs/index.html', 'docs/.nojekyll']);
            assert.ok(gitCalls.some((c) => c[0] === 'push'));
            assert.match(logs.at(-1)!, /lists 2 version\(s\)/);
        } finally {
            fs.rmSync(repo, { recursive: true, force: true });
        }
    });
});
