/**
 * The binaries layer (scripts/binaries-layer.cjs) and the fleet build
 * (scripts/fleet-binaries.cjs): a from-source build leaves this host's tom_bs
 * and clitool binary (tomspecs) in tom_binaries/tom/<platform>/, committed and
 * pushed; a VSIX for several platforms takes theirs from there and reports
 * how current each is. Run for real against throw-away git repositories (a
 * bare remote and its clones); the fleet driver's SSH side is checked through
 * its pure helpers (no host is contacted).
 *
 *   BL-1 publish: copies tom_bs and tomspecs with their stamps, writes tom_bs.build.json from the stamp
 *        tom_bs prints, commits exactly those files with a message naming the build, pushes; a second
 *        publish of the same build commits nothing; neither stamp nor message names the host (the layer
 *        is public)
 *   BL-9 publish removes the retired clitool binaries (validate_codespecs, spec_checks, irspecs) and their
 *        stamps from this platform's layer folder: committed ones in the build's commit, which names them
 *   BL-2 a refused push leaves the commit local (exit 3); --ff fast-forwards a layer that is only behind
 *        and pushes; --ff refuses a layer with commits of its own (exit 1) and commits nothing
 *   BL-3 bundle: the listed platforms' binaries into the extension's bin/<platform>/ with their stamps,
 *        a platform without binaries named; retired clitool binaries are neither bundled nor left there
 *   BL-4 report verdicts: no stamp, a tom_bs commit this checkout lacks, tomspecs fresh / stale against its own hash;
 *        md_export (optional) fresh / stale against tom_md_export's hash; typst with the version of its source record
 *   BL-10 publish carries md_export and md_export.build.json when this host built it, named in the commit message
 *   BL-11 typst <version>: each platform's official release asset downloaded, checked against the release's sha256
 *        digest (a mismatch writes nothing), the one binary unpacked into the layer with its typst.source.json,
 *        committed and pushed; an unknown version or a bad version argument refused
 *   BL-12 md_export's build stamp (build-md-export.cjs): the source hash over lib, bin and pubspec.yaml, blind to
 *        CRLF and to the untracked pubspec.lock, moved by a real edit
 *   BL-5 the bridge source hash in tom_bs's stamp: blind to `// Generated:` lines, CRLF and the versioner
 *        stamp file, moved by a real edit; a stamp whose hash matches the sources here is fresh (uncommitted
 *        edits included)
 *   BL-6 unpushed: silent when the layer is level (or absent); after refused pushes it names how many
 *        layer commits are not on the remote and how to push them, repeated in the closing lines of every
 *        install and VSIX script (sh and ps1), so a refusal printed mid-build is not the only trace
 *   BL-7 sync (before packaging from the layer, vscimpb70): a layer behind its remote is fast-forwarded (the other
 *        hosts' binaries), one with commits of its own is pushed, one that moved on both sides gets its commits put
 *        on top and pushed; a rebase that conflicts is aborted and the layer packaged as it is; no layer: nothing
 *   FB-1 the fleet_hosts registry: entries, build flags, comments ignored, the block's end
 *   FB-2 platform names from uname, Windows paths, the remote build commands (nice on Linux; PowerShell
 *        -File -BinariesOnly with TOM_LAYER_FF on Windows), a probe without `$`
 *   FB-3 the probe answer read behind login noise; hosts not level with this one named per repo
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variables and repository paths as written */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync, spawnSync } from 'child_process';

const EXT = path.resolve(__dirname, '..', '..', '..');
const LAYER_SCRIPT = path.join(EXT, 'scripts', 'binaries-layer.cjs');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const layer = require(LAYER_SCRIPT);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fleet = require(path.join(EXT, 'scripts', 'fleet-binaries.cjs'));

const GIT_ENV = {
    GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
};
const PLATFORM = 'linux-x64';

function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } }).trim();
}

/** A bare remote with one commit and a clone of it as `tom_binaries`; the layer folder is its tom/. */
function makeLayer(): { root: string; remote: string; repo: string; layerDir: string; bin: string } {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'binaries-layer-'));
    const remote = path.join(root, 'remote.git');
    git(root, 'init', '--quiet', '--bare', '-b', 'main', remote);
    const seed = path.join(root, 'seed');
    git(root, 'clone', '--quiet', remote, seed);
    fs.mkdirSync(path.join(seed, 'tom'));
    fs.writeFileSync(path.join(seed, 'tom', 'README'), 'layer\n');
    git(seed, 'add', '.');
    git(seed, 'commit', '--quiet', '-m', 'seed');
    git(seed, 'push', '--quiet', 'origin', 'HEAD:main');
    const repo = path.join(root, 'tom_binaries');
    git(root, 'clone', '--quiet', remote, repo);
    const bin = path.join(root, 'ext_bin');
    fs.mkdirSync(path.join(bin, PLATFORM), { recursive: true });
    return { root, remote, repo, layerDir: path.join(repo, 'tom'), bin };
}

/** A fake tom_bs that prints the versioner stamp and exits, and the clitool binaries with their stamps. */
function writeBuild(bin: string, build: number, commit = 'abcdef0'): void {
    const dir = path.join(bin, PLATFORM);
    fs.writeFileSync(path.join(dir, 'tom_bs'), `#!/bin/sh\necho "[BSTART] Version: 1.0.0+${build}.${commit} (2026-11-09T10:00:00Z) [Dart 3.13.7]"\n`, { mode: 0o755 });
    for (const name of ['tomspecs']) {
        fs.writeFileSync(path.join(dir, name), `#!/bin/sh\necho ${build}\n`, { mode: 0o755 });
        fs.writeFileSync(path.join(dir, `${name}.build.json`), JSON.stringify({
            format: 'validate-codespecs-build', formatVersion: 1, platform: PLATFORM, builtAt: '2026-11-09T10:00:00.000Z',
            sourceHash: `${name}-hash${build}`, sourceFiles: 3, clitool: { head: '1234567890abcdef', dirty: false },
        }, null, 2));
    }
}

function runLayer(env: { layerDir: string; bin: string }, ...args: string[]) {
    return spawnSync('node', [LAYER_SCRIPT, ...args], {
        encoding: 'utf8',
        env: { ...process.env, ...GIT_ENV, TOM_BINARIES_LAYER: env.layerDir, TOM_BINARIES_EXT_BIN: env.bin, TOM_BINARIES_HOST_PLATFORM: PLATFORM },
    });
}

describe('binaries layer', () => {
    test('BL-1: publish copies, stamps, commits those files and pushes', () => {
        const t = makeLayer();
        writeBuild(t.bin, 41);
        fs.writeFileSync(path.join(t.layerDir, 'unrelated.txt'), 'not ours\n');
        const r = runLayer(t, 'publish');
        assert.equal(r.status, 0, r.stderr + r.stdout);
        const dir = path.join(t.layerDir, PLATFORM);
        for (const f of ['tom_bs', 'tomspecs', 'tomspecs.build.json', 'tom_bs.build.json']) {
            assert.ok(fs.existsSync(path.join(dir, f)), f);
        }
        assert.ok((fs.statSync(path.join(dir, 'tom_bs')).mode & 0o111) !== 0, 'tom_bs executable');
        const stamp = JSON.parse(fs.readFileSync(path.join(dir, 'tom_bs.build.json'), 'utf8'));
        assert.equal(stamp.format, 'tom-bs-build');
        assert.equal(stamp.platform, PLATFORM);
        assert.equal(stamp.version, '1.0.0');
        assert.equal(stamp.build, 41);
        assert.equal(stamp.commit, 'abcdef0');
        assert.equal(stamp.builtOn, undefined, 'no host name: the layer is public');
        assert.ok(!JSON.stringify(stamp).includes(os.hostname()), 'the host is named nowhere in the stamp');
        assert.equal(stamp.builtAt, '2026-11-09T10:00:00.000Z', 'the versioner time, not the publish time');
        assert.ok(stamp.publishedAt);
        const files = git(t.repo, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort();
        assert.deepEqual(files, ['tom_bs', 'tom_bs.build.json', 'tomspecs', 'tomspecs.build.json'].map((f) => `tom/${PLATFORM}/${f}`).sort());
        assert.match(git(t.repo, 'log', '-1', '--format=%s'), new RegExp(`^tom_bs 1\\.0\\.0\\+41 \\(abcdef0\\), tomspecs \\(clitool 12345678\\) for ${PLATFORM}$`));
        assert.ok(!git(t.repo, 'log', '-1', '--format=%B').includes(os.hostname()), 'nor in the commit message');
        assert.equal(git(t.remote, 'rev-parse', 'main'), git(t.repo, 'rev-parse', 'HEAD'), 'pushed');
        assert.match(git(t.repo, 'status', '--porcelain'), /\?\? tom\/unrelated\.txt/, 'other files left alone');
        const head = git(t.repo, 'rev-parse', 'HEAD');
        const again = runLayer(t, 'publish');
        assert.equal(again.status, 0);
        assert.match(again.stdout, /already holds this build for linux-x64/, 'the same build keeps its stamp');
        assert.equal(git(t.repo, 'rev-parse', 'HEAD'), head);
    });

    test('BL-9: publish removes the retired clitool binaries from the layer', () => {
        const t = makeLayer();
        const dir = path.join(t.layerDir, PLATFORM);
        fs.mkdirSync(dir, { recursive: true });
        // Committed by an earlier build: validate_codespecs and spec_checks with their stamps; irspecs never committed.
        const committed = ['validate_codespecs', 'validate_codespecs.build.json', 'spec_checks', 'spec_checks.build.json'];
        for (const f of committed) { fs.writeFileSync(path.join(dir, f), `old ${f}`); }
        git(t.repo, 'add', '--', ...committed.map((f) => `tom/${PLATFORM}/${f}`));
        git(t.repo, 'commit', '--quiet', '-m', 'an earlier build');
        git(t.repo, 'push', '--quiet', 'origin', 'HEAD:main');
        fs.writeFileSync(path.join(dir, 'irspecs'), 'untracked');
        writeBuild(t.bin, 44);
        const r = runLayer(t, 'publish');
        assert.equal(r.status, 0, r.stderr + r.stdout);
        assert.deepEqual(fs.readdirSync(dir).sort(), ['tom_bs', 'tom_bs.build.json', 'tomspecs', 'tomspecs.build.json'], 'every retired binary and stamp gone');
        const changes = git(t.repo, 'show', '--name-status', '--format=', 'HEAD').split('\n').sort();
        for (const f of committed) { assert.ok(changes.includes(`D\ttom/${PLATFORM}/${f}`), `${f} removed in the build's commit`); }
        assert.match(git(t.repo, 'log', '-1', '--format=%s'), new RegExp(`, tomspecs \\(clitool 12345678\\), removed validate_codespecs, spec_checks for ${PLATFORM}$`));
        assert.equal(git(t.repo, 'status', '--porcelain'), '', 'nothing left uncommitted');
        assert.equal(git(t.remote, 'rev-parse', 'main'), git(t.repo, 'rev-parse', 'HEAD'), 'pushed');
        fs.rmSync(t.root, { recursive: true, force: true });
    });

    test('BL-2: refused push, --ff on a behind layer, --ff on a layer with own commits', () => {
        const t = makeLayer();
        // Another host pushes first: this clone is behind.
        const other = path.join(t.root, 'other');
        git(t.root, 'clone', '--quiet', t.remote, other);
        fs.writeFileSync(path.join(other, 'tom', 'other.txt'), 'x\n');
        git(other, 'add', '.');
        git(other, 'commit', '--quiet', '-m', 'other host');
        git(other, 'push', '--quiet', 'origin', 'HEAD:main');

        writeBuild(t.bin, 42);
        const refused = runLayer(t, 'publish');
        assert.equal(refused.status, 3, refused.stdout + refused.stderr);
        assert.match(refused.stderr, /commit stays local: the push was refused/);
        assert.match(git(t.repo, 'log', '-1', '--format=%s'), /^tom_bs 1\.0\.0\+42/, 'committed locally');

        // A layer with commits of its own: --ff refuses and adds none.
        const head = git(t.repo, 'rev-parse', 'HEAD');
        writeBuild(t.bin, 43);
        const own = runLayer(t, 'publish', '--ff');
        assert.equal(own.status, 1);
        assert.match(own.stderr, /has 1 commit\(s\) not on origin\/main: reconcile first/);
        assert.equal(git(t.repo, 'rev-parse', 'HEAD'), head);

        // Only behind: --ff fast-forwards, then commits on top and pushes.
        const fresh = path.join(t.root, 'fresh');
        git(t.root, 'clone', '--quiet', t.remote, fresh);
        fs.writeFileSync(path.join(other, 'tom', 'other2.txt'), 'y\n');
        git(other, 'add', '.');
        git(other, 'commit', '--quiet', '-m', 'other host again');
        git(other, 'push', '--quiet', 'origin', 'HEAD:main');
        const ff = runLayer({ layerDir: path.join(fresh, 'tom'), bin: t.bin }, 'publish', '--ff');
        assert.equal(ff.status, 0, ff.stdout + ff.stderr);
        assert.match(ff.stdout, /fast-forwarded by 1 commit/);
        assert.equal(git(t.remote, 'rev-parse', 'main'), git(fresh, 'rev-parse', 'HEAD'));
        assert.equal(git(fresh, 'log', '-2', '--format=%s').split('\n')[1], 'other host again');
    });

    test('BL-3: bundle copies the binaries, not the stamps', () => {
        const t = makeLayer();
        const dir = path.join(t.layerDir, 'win32-x64');
        fs.mkdirSync(dir, { recursive: true });
        // tomspecs and tom_bs, and the retired binaries a layer may still hold.
        for (const f of ['tom_bs.exe', 'tomspecs.exe', 'md_export.exe', 'tom_bs.build.json', 'tomspecs.build.json', 'md_export.build.json', ...layer.retiredFiles('win32-x64')]) {
            fs.writeFileSync(path.join(dir, f), f);
        }
        // An earlier bundle left a retired binary in the extension's bin/win32-x64/.
        fs.mkdirSync(path.join(t.bin, 'win32-x64'), { recursive: true });
        for (const f of layer.retiredFiles('win32-x64')) { fs.writeFileSync(path.join(t.bin, 'win32-x64', f), 'old'); }
        const r = runLayer(t, 'bundle', '--platforms', 'win32-x64,darwin-x64');
        assert.equal(r.status, 0, r.stderr);
        assert.deepEqual(fs.readdirSync(path.join(t.bin, 'win32-x64')).sort(), ['md_export.build.json', 'md_export.exe', 'tom_bs.build.json', 'tom_bs.exe', 'tomspecs.build.json', 'tomspecs.exe'], 'the stamps too (.vscodeignore keeps them out of the VSIX); no retired binary');
        assert.match(fs.readFileSync(path.join(EXT, '.vscodeignore'), 'utf8'), /^bin\/\*\/\*\.build\.json$/m);
        assert.match(r.stdout, /darwin-x64: none of tom_bs, tomspecs, md_export in the binaries layer/);
        assert.match(r.stdout, /Bundled 3 binaries from the binaries layer/);
        assert.deepEqual(layer.OPTIONAL_BINARIES, ['md_export']);
        assert.deepEqual(layer.DEFAULT_PLATFORMS, ['darwin-arm64', 'linux-x64', 'win32-x64'], "the fleet's build platforms only");
    });

    test('BL-8: tools copies the build tools with a stamp each, and goes on without them', () => {
        const t = makeLayer();
        const dir = path.join(t.layerDir, 'win32-x64');
        fs.mkdirSync(dir, { recursive: true });
        for (const f of ['buildkit.exe', 'testkit.exe', 'tom_bs.exe', 'typst.exe']) { fs.writeFileSync(path.join(dir, f), `bytes of ${f}`); }
        fs.writeFileSync(path.join(dir, 'typst.source.json'), JSON.stringify({ name: 'typst', version: '0.15.1', asset: 'typst-x86_64-pc-windows-msvc.zip', url: 'https://example.invalid/t.zip' }));
        git(t.repo, 'add', '.');
        git(t.repo, 'commit', '--quiet', '-m', 'win32 tools');
        const head = git(t.repo, 'rev-parse', 'HEAD');
        const r = runLayer(t, 'tools', '--platforms', 'win32-x64,darwin-x64');
        assert.equal(r.status, 0, r.stderr);
        assert.deepEqual(fs.readdirSync(path.join(t.bin, 'win32-x64')).sort(), ['buildkit.bundle.json', 'buildkit.exe', 'testkit.bundle.json', 'testkit.exe', 'typst.bundle.json', 'typst.exe'], 'the tools and typst, not tom_bs');
        const typstStamp = JSON.parse(fs.readFileSync(path.join(t.bin, 'win32-x64', 'typst.bundle.json'), 'utf8'));
        assert.deepEqual(typstStamp.release, { version: '0.15.1', asset: 'typst-x86_64-pc-windows-msvc.zip', url: 'https://example.invalid/t.zip' }, 'an external tool names its release');
        const stamp = JSON.parse(fs.readFileSync(path.join(t.bin, 'win32-x64', 'buildkit.bundle.json'), 'utf8'));
        assert.equal(stamp.format, 'tom-build-tool-bundle');
        assert.equal(stamp.file, 'buildkit.exe');
        assert.equal(stamp.size, 'bytes of buildkit.exe'.length);
        assert.equal(stamp.layerCommit, head, 'the layer commit that last changed it');
        assert.match(stamp.sha256, /^[0-9a-f]{64}$/);
        assert.match(r.stdout, /win32-x64: buildkit\.exe, testkit\.exe, typst\.exe \(not in the layer: d4rtgen, reflectiongenerator\)/);
        assert.match(r.stdout, /darwin-x64: none of the build tools \(buildkit, d4rtgen, reflectiongenerator, testkit, typst\) in the binaries layer/);
        assert.match(r.stdout, /Bundled 3 build tools from the binaries layer/);
        assert.match(fs.readFileSync(path.join(EXT, '.vscodeignore'), 'utf8'), /^bin\/\*\/\*\.bundle\.json$/m, 'the stamps stay out of the VSIX');
        assert.deepEqual(layer.BUILD_TOOLS, ['buildkit', 'd4rtgen', 'reflectiongenerator', 'testkit']);
        assert.deepEqual(layer.EXTERNAL_TOOLS, ['typst']);
        // No layer at all: named, exit 0, nothing copied.
        const none = spawnSync('node', [LAYER_SCRIPT, 'tools'], { encoding: 'utf8', env: { ...process.env, TOM_BINARIES_LAYER: path.join(t.root, 'no-layer'), TOM_BINARIES_EXT_BIN: path.join(t.root, 'bin2') } });
        assert.equal(none.status, 0);
        assert.match(none.stdout, /No binaries layer at .*: the VSIX carries no build tools/);
        assert.equal(fs.existsSync(path.join(t.root, 'bin2')), false);
        // Both installers run it, for this host or the layer's platforms.
        const sh = fs.readFileSync(path.join(EXT, 'install_extension.sh'), 'utf8');
        assert.match(sh, /node scripts\/binaries-layer\.cjs tools "\$\{TOOL_ARGS\[@\]\}"/);
        const ps1 = fs.readFileSync(path.join(EXT, 'install_extension.ps1'), 'utf8');
        assert.match(ps1, /node scripts\/binaries-layer\.cjs tools --platforms \$HostPlatform/);
        assert.match(ps1, /node scripts\/binaries-layer\.cjs tools --platforms \$env:TOM_LAYER_PLATFORMS/);
        fs.rmSync(t.root, { recursive: true, force: true });
    });

    test('BL-4: report verdicts', () => {
        const t = makeLayer();
        const dir = path.join(t.layerDir, PLATFORM);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'tom_bs'), 'x');
        fs.writeFileSync(path.join(dir, 'tomspecs'), 'x');
        const hashes = { tomspecs: 'h1' };
        let d = layer.describePlatform(PLATFORM, { layer: t.layerDir, currentHashes: hashes });
        assert.equal(d.tomBs.state, 'unknown');
        assert.match(d.tomBs.text, /no build stamp/);
        assert.equal(d.clitool.tomspecs.state, 'unknown');
        assert.match(d.clitool.tomspecs.text, /^tomspecs: no build stamp/);
        fs.writeFileSync(path.join(dir, 'tom_bs.build.json'), JSON.stringify({ version: '1.0.0', build: 7, commit: '0000000', builtAt: '2026-11-09T10:00:00.000Z' }));
        fs.writeFileSync(path.join(dir, 'tomspecs.build.json'), JSON.stringify({ sourceHash: 'h1', builtAt: '2026-11-09T10:00:00.000Z' }));
        d = layer.describePlatform(PLATFORM, { layer: t.layerDir, currentHashes: hashes });
        assert.equal(d.tomBs.state, 'unknown', 'a commit this checkout does not have');
        assert.match(d.tomBs.text, /^tom_bs 1\.0\.0\+7 \(0000000, built 2026-11-09 10:00\)/);
        assert.equal(d.clitool.tomspecs.state, 'fresh');
        d = layer.describePlatform(PLATFORM, { layer: t.layerDir, currentHashes: { tomspecs: 'h2' } });
        assert.equal(d.clitool.tomspecs.state, 'stale', 'against its own source hash');
        assert.match(d.clitool.tomspecs.text, /older than the sources/);
        assert.deepEqual(layer.describePlatform('darwin-x64', { layer: t.layerDir, currentHashes: hashes }),
            { platform: 'darwin-x64', tomBs: null, clitool: { tomspecs: null }, mdExport: null, tools: {} });
        // md_export, optional: fresh / stale against tom_md_export's source hash; typst with its release version.
        fs.writeFileSync(path.join(dir, 'md_export'), 'x');
        assert.equal(layer.describePlatform(PLATFORM, { layer: t.layerDir }).mdExport.state, 'unknown');
        fs.writeFileSync(path.join(dir, 'md_export.build.json'), JSON.stringify({ version: '0.2.0', sourceHash: 'm1', builtAt: '2026-11-30T20:00:00.000Z' }));
        assert.equal(layer.describePlatform(PLATFORM, { layer: t.layerDir, currentMdExportHash: 'm1' }).mdExport.state, 'fresh');
        const stale = layer.describePlatform(PLATFORM, { layer: t.layerDir, currentMdExportHash: 'm2' }).mdExport;
        assert.equal(stale.state, 'stale');
        assert.match(stale.text, /^md_export 0\.2\.0 \(built 2026-11-30 20:00\): ⚠️ {2}older than the sources/);
        fs.writeFileSync(path.join(dir, 'typst'), 'x');
        fs.writeFileSync(path.join(dir, 'typst.source.json'), JSON.stringify({ version: '0.15.1', asset: 'typst-x86_64-unknown-linux-musl.tar.xz' }));
        assert.match(layer.describePlatform(PLATFORM, { layer: t.layerDir }).tools.typst.text, /^typst 0\.15\.1 \(external, typst-x86_64-unknown-linux-musl\.tar\.xz\)$/);
    });

    test('BL-10: publish carries md_export with its stamp', () => {
        const t = makeLayer();
        writeBuild(t.bin, 42);
        const dir = path.join(t.bin, PLATFORM);
        fs.writeFileSync(path.join(dir, 'md_export'), '#!/bin/sh\n', { mode: 0o755 });
        fs.writeFileSync(path.join(dir, 'md_export.build.json'), JSON.stringify({ format: 'tom-md-export-build', version: '0.2.0', sourceHash: 'abcdef0123456789', builtAt: '2026-11-30T20:00:00.000Z' }));
        const r = runLayer(t, 'publish');
        assert.equal(r.status, 0, r.stderr + r.stdout);
        const files = git(t.repo, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort();
        assert.ok(files.includes(`tom/${PLATFORM}/md_export`) && files.includes(`tom/${PLATFORM}/md_export.build.json`), files.join(', '));
        assert.match(git(t.repo, 'log', '-1', '--format=%s'), /, md_export 0\.2\.0 \(source abcdef01\) for linux-x64$/);
        fs.rmSync(t.root, { recursive: true, force: true });
    });

    test('BL-11: typst <version> from the official release', () => {
        const t = makeLayer();
        const work = path.join(t.root, 'assets');
        fs.mkdirSync(work, { recursive: true });
        // The release's archives: tar.xz with the binary in a folder (as Typst ships them), and a zip for Windows.
        const archives: Record<string, string> = {};
        for (const [platform, asset] of Object.entries(layer.TYPST_ASSETS as Record<string, string>)) {
            if (!['linux-x64', 'win32-x64'].includes(platform)) { continue; }
            const folder = path.join(work, platform, asset.replace(/\.(tar\.xz|zip)$/, ''));
            fs.mkdirSync(folder, { recursive: true });
            const bin = platform === 'win32-x64' ? 'typst.exe' : 'typst';
            fs.writeFileSync(path.join(folder, bin), `typst for ${platform}`);
            fs.writeFileSync(path.join(folder, 'LICENSE'), 'Apache-2.0');
            const file = path.join(work, asset);
            if (asset.endsWith('.zip')) {
                execFileSync('zip', ['-qr', file, path.basename(folder)], { cwd: path.dirname(folder) });
            } else {
                execFileSync('tar', ['-cJf', file, '-C', path.dirname(folder), path.basename(folder)]);
            }
            archives[asset] = file;
        }
        const sha = (f: string): string => execFileSync('shasum', ['-a', '256', f], { encoding: 'utf8' }).split(' ')[0];
        const release = (digestOf: (asset: string) => string) => ({ assets: Object.keys(archives).map((name) => ({ name, browser_download_url: `https://example.invalid/${name}`, digest: `sha256:${digestOf(name)}` })) });
        const fetch = (url: string, file: string): void => { fs.copyFileSync(archives[url.split('/').pop()!], file); };
        const env = process.env.TOM_BINARIES_LAYER;
        process.env.TOM_BINARIES_LAYER = t.layerDir;
        try {
            const scratch = path.join(t.root, 'scratch');
            const mismatch = layer.typst('0.15.1', { platforms: ['linux-x64'], push: false, scratch, fetch, releaseOf: () => release(() => '0'.repeat(64)) });
            assert.equal(mismatch, 1, 'a digest that does not match writes nothing');
            assert.equal(fs.existsSync(path.join(t.layerDir, 'linux-x64', 'typst')), false);
            const ok = layer.typst('0.15.1', { platforms: ['linux-x64', 'win32-x64', 'darwin-x64'], scratch, fetch, releaseOf: () => release((n: string) => sha(archives[n])) });
            assert.equal(ok, 0);
            assert.equal(fs.readFileSync(path.join(t.layerDir, 'linux-x64', 'typst'), 'utf8'), 'typst for linux-x64');
            assert.equal(fs.readFileSync(path.join(t.layerDir, 'win32-x64', 'typst.exe'), 'utf8'), 'typst for win32-x64');
            const record = JSON.parse(fs.readFileSync(path.join(t.layerDir, 'linux-x64', 'typst.source.json'), 'utf8'));
            assert.deepEqual([record.version, record.asset, record.license], ['0.15.1', 'typst-x86_64-unknown-linux-musl.tar.xz', 'Apache-2.0']);
            assert.equal(record.archiveSha256, sha(archives['typst-x86_64-unknown-linux-musl.tar.xz']));
            const files = git(t.repo, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort();
            assert.deepEqual(files, ['tom/linux-x64/typst', 'tom/linux-x64/typst.source.json', 'tom/win32-x64/typst.exe', 'tom/win32-x64/typst.source.json']);
            assert.match(git(t.repo, 'log', '-1', '--format=%s'), /^typst 0\.15\.1 \(official release\) for linux-x64, win32-x64, darwin-x64$/);
            assert.equal(git(t.remote, 'rev-parse', 'main'), git(t.repo, 'rev-parse', 'HEAD'), 'pushed');
            assert.equal(fs.existsSync(scratch), false, 'the downloads are removed');
            assert.equal(layer.typst('latest', { scratch, fetch, releaseOf: () => release(() => '') }), 2, 'a version is x.y.z');
            assert.equal(layer.typst('9.9.9', { scratch, fetch, releaseOf: () => { throw new Error('404'); } }), 1);
        } finally {
            if (env === undefined) { delete process.env.TOM_BINARIES_LAYER; } else { process.env.TOM_BINARIES_LAYER = env; }
            fs.rmSync(t.root, { recursive: true, force: true });
        }
    });

    test('BL-12: md_export\'s build stamp', () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const md = require(path.join(EXT, 'scripts', 'build-md-export.cjs'));
        const pkg = fs.mkdtempSync(path.join(os.tmpdir(), 'md-export-src-'));
        fs.mkdirSync(path.join(pkg, 'lib', 'src'), { recursive: true });
        fs.mkdirSync(path.join(pkg, 'bin'));
        fs.writeFileSync(path.join(pkg, 'pubspec.yaml'), 'name: tom_md_export\nversion: 0.2.0\n');
        fs.writeFileSync(path.join(pkg, 'bin', 'md_export.dart'), 'void main() {}\n');
        fs.writeFileSync(path.join(pkg, 'lib', 'src', 'a.dart'), 'class A {}\n');
        const h0 = md.sourceHash(pkg);
        assert.equal(h0.files, 3);
        fs.writeFileSync(path.join(pkg, 'pubspec.lock'), 'packages: {}\n');
        fs.writeFileSync(path.join(pkg, 'lib', 'src', 'a.dart'), 'class A {}\r\n');
        assert.deepEqual(md.sourceHash(pkg), h0, 'the untracked lock and CRLF do not count');
        fs.writeFileSync(path.join(pkg, 'lib', 'src', 'a.dart'), 'class A { int x = 1; }\n');
        assert.notEqual(md.sourceHash(pkg).hash, h0.hash, 'a real edit does');
        const stamp = md.writeStamp({ packageDir: pkg, platform: 'win32-x64', dir: pkg });
        assert.deepEqual([stamp.format, stamp.platform, stamp.version], ['tom-md-export-build', 'win32-x64', '0.2.0']);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(pkg, md.MD_EXPORT_STAMP), 'utf8')).sourceHash, stamp.sourceHash);
        fs.rmSync(pkg, { recursive: true, force: true });
    });
});

describe('bridge source hash', () => {
    test('BL-5: what moves the hash, and the verdict it gives', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-hash-'));
        const bridge = path.join(root, 'tom_vscode_bridge');
        fs.mkdirSync(path.join(bridge, 'lib', 'src'), { recursive: true });
        fs.mkdirSync(path.join(bridge, 'bin'));
        fs.writeFileSync(path.join(bridge, 'pubspec.yaml'), 'name: b\n');
        fs.writeFileSync(path.join(bridge, 'bin', 'tom_bs.dart'), 'void main() {}\n');
        fs.writeFileSync(path.join(bridge, 'lib', 'a.b.dart'), '// Generated: 2026-11-09\nclass A {}\n');
        fs.writeFileSync(path.join(bridge, 'lib', 'src', 'version.versioner.dart'), 'const v = 1;\n');
        const h0 = layer.bridgeSourceHash(bridge);
        fs.writeFileSync(path.join(bridge, 'lib', 'a.b.dart'), '// Generated: 2026-11-10\r\nclass A {}\r\n');
        fs.writeFileSync(path.join(bridge, 'lib', 'src', 'version.versioner.dart'), 'const v = 2;\n');
        assert.equal(layer.bridgeSourceHash(bridge), h0, 'stamps and line endings do not count');
        fs.writeFileSync(path.join(bridge, 'lib', 'a.b.dart'), 'class A { int x = 1; }\n');
        assert.notEqual(layer.bridgeSourceHash(bridge), h0, 'a real edit does');

        const t = makeLayer();
        const dir = path.join(t.layerDir, PLATFORM);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'tom_bs'), 'x');
        fs.writeFileSync(path.join(dir, 'tom_bs.build.json'), JSON.stringify({ version: '1.0.0', build: 8, commit: '0000000', builtAt: '2026-11-09T10:00:00.000Z', bridgeSourceHash: h0 }));
        assert.equal(layer.describePlatform(PLATFORM, { layer: t.layerDir, currentBridgeHash: h0 }).tomBs.state, 'fresh');
        assert.equal(layer.describePlatform(PLATFORM, { layer: t.layerDir, currentBridgeHash: 'other' }).tomBs.state, 'unknown', 'else the commit decides (not in this checkout here)');
    });
});

describe('fleet build', () => {
    test('BL-6: unpushed layer commits named at the end', () => {
        const t = makeLayer();
        const level = runLayer(t, 'unpushed');
        assert.equal(level.status, 0);
        assert.equal(level.stdout + level.stderr, '', 'nothing to say when level');
        const absent = runLayer({ layerDir: path.join(t.root, 'nowhere', 'tom'), bin: t.bin }, 'unpushed');
        assert.equal(absent.status, 0);
        assert.equal(absent.stdout + absent.stderr, '', 'no layer, nothing to say');

        const other = path.join(t.root, 'other');
        git(t.root, 'clone', '--quiet', t.remote, other);
        fs.writeFileSync(path.join(other, 'tom', 'other.txt'), 'x\n');
        git(other, 'add', '.');
        git(other, 'commit', '--quiet', '-m', 'other host');
        git(other, 'push', '--quiet', 'origin', 'HEAD:main');
        writeBuild(t.bin, 50);
        assert.equal(runLayer(t, 'publish').status, 3);
        writeBuild(t.bin, 51);
        assert.equal(runLayer(t, 'publish').status, 3);
        const stuck = runLayer(t, 'unpushed');
        assert.equal(stuck.status, 0, 'a warning, not a failure');
        assert.match(stuck.stdout, /2 binaries layer commit\(s\) not on origin\/main/);
        assert.match(stuck.stdout, /behind it by 1/);
        assert.match(stuck.stdout, /\/tom_push_binaries/);

        // Every closing block runs it: the shared helpers and the scripts that print the last lines.
        const read = (f: string) => fs.readFileSync(path.join(EXT, f), 'utf8');
        assert.match(read('scripts/install_summary.sh'), /tom_print_layer_unpushed_warning\(\)[\s\S]*binaries-layer\.cjs unpushed/);
        assert.match(read('scripts/install_summary.ps1'), /function Write-TomLayerUnpushedWarning[\s\S]*binaries-layer\.cjs unpushed/);
        for (const f of ['install_extension.sh', 'compile_and_install.sh']) {
            assert.match(read(f), /tom_print_layer_unpushed_warning/, f);
        }
        for (const f of ['install_extension.ps1', 'compile_and_install.ps1']) {
            assert.match(read(f), /Write-TomLayerUnpushedWarning/, f);
        }
    });

    test('BL-7: sync brings the layer level before packaging', () => {
        const t = makeLayer();
        const other = path.join(t.root, 'other');
        git(t.root, 'clone', '--quiet', t.remote, other);
        const commitIn = (repo: string, file: string, text: string): void => {
            fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
            fs.writeFileSync(path.join(repo, file), text);
            git(repo, 'add', '.');
            git(repo, 'commit', '--quiet', '-m', file);
        };
        const remoteLog = (): string => git(t.root, '--git-dir', t.remote, 'log', '--format=%s', 'main');
        // Behind: fast-forwarded.
        commitIn(other, 'tom/win32-x64/tom_bs.exe', 'w1');
        git(other, 'push', '--quiet');
        let r = runLayer(t, 'sync');
        assert.equal(r.status, 0, r.stderr);
        assert.match(r.stdout, /fast-forwarded by 1 commit/);
        assert.ok(fs.existsSync(path.join(t.layerDir, 'win32-x64', 'tom_bs.exe')));
        // Ahead (a refused push left it local): pushed.
        commitIn(t.repo, `tom/${PLATFORM}/tom_bs`, 'l1');
        r = runLayer(t, 'sync');
        assert.match(r.stdout, /1 unpushed commit\(s\) pushed/);
        assert.match(remoteLog(), new RegExp(`^tom/${PLATFORM}/tom_bs`));
        // Both moved: this host's commit on top of the other's, then pushed.
        git(other, 'pull', '--quiet');
        commitIn(other, 'tom/win32-x64/tom_bs.exe', 'w2');
        git(other, 'push', '--quiet');
        commitIn(t.repo, `tom/${PLATFORM}/tomspecs`, 'l2');
        r = runLayer(t, 'sync');
        assert.match(r.stdout, /1 commit\(s\) of this host put on top of 1/);
        assert.deepEqual(remoteLog().split('\n').slice(0, 2), [`tom/${PLATFORM}/tomspecs`, 'tom/win32-x64/tom_bs.exe']);
        // A conflict: aborted, packaged as it is.
        git(other, 'pull', '--quiet');
        commitIn(other, `tom/${PLATFORM}/tomspecs`, 'theirs');
        git(other, 'push', '--quiet');
        commitIn(t.repo, `tom/${PLATFORM}/tomspecs`, 'mine');
        r = runLayer(t, 'sync');
        assert.equal(r.status, 0);
        assert.match(r.stdout, /could not be put on top[\s\S]*Packaging the layer as it is/);
        assert.equal(fs.readFileSync(path.join(t.layerDir, PLATFORM, 'tomspecs'), 'utf8'), 'mine', 'the rebase was aborted');
        assert.equal(git(t.repo, 'status', '--porcelain'), '', 'nothing left half-done');
        // No layer: nothing to do.
        assert.equal(runLayer({ layerDir: path.join(t.root, 'missing'), bin: t.bin }, 'sync').status, 0);
        // The install scripts sync before bundling.
        const sh = fs.readFileSync(path.join(EXT, 'install_extension.sh'), 'utf8');
        assert.ok(sh.indexOf('node scripts/binaries-layer.cjs sync') < sh.indexOf('node scripts/binaries-layer.cjs bundle'), 'sh: sync, then bundle');
        const ps = fs.readFileSync(path.join(EXT, 'install_extension.ps1'), 'utf8');
        assert.ok(ps.indexOf('node scripts/binaries-layer.cjs sync') > 0 && ps.indexOf('node scripts/binaries-layer.cjs sync') < ps.indexOf('node scripts/binaries-layer.cjs bundle'), 'ps1: sync, then bundle');
        fs.rmSync(t.root, { recursive: true, force: true });
    });

    test('FB-1: the fleet_hosts registry', () => {
        const text = [
            '# Repo structure', '', '```yaml', 'fleet_hosts:',
            '  - id: mbp', '    ssh: alexiskyaw@10.8.0.7', '    root: /Users/x/al_the_bear', '    shell: bash', '    ai: true', '    build: true      # macOS builder',
            '  - id: bomber', '    ssh: alexis@10.8.0.9', '    root: /srv/repos/al_the_bear', '    shell: bash', '    build: false     # reconcile-only',
            '  - id: legiondary01', '    ssh: alexi@10.8.0.6', '    root: /c/Code/al_the_bear', '    shell: gitbash', '    build: true',
            '```', 'after: ignored',
        ].join('\n');
        const hosts = fleet.parseRegistry(text);
        assert.deepEqual(hosts.map((h: { id: string }) => h.id), ['mbp', 'bomber', 'legiondary01']);
        assert.deepEqual(hosts.filter((h: { build: boolean }) => h.build).map((h: { id: string }) => h.id), ['mbp', 'legiondary01']);
        assert.equal(hosts[0].ssh, 'alexiskyaw@10.8.0.7');
        assert.equal(hosts[2].shell, 'gitbash');
        assert.deepEqual(fleet.FLEET_PLATFORMS, ['darwin-arm64', 'linux-x64', 'win32-x64']);
    });

    test('FB-2: platforms, paths and the remote commands', () => {
        assert.equal(fleet.platformFromUname('Darwin', 'arm64'), 'darwin-arm64');
        assert.equal(fleet.platformFromUname('Linux', 'x86_64'), 'linux-x64');
        assert.equal(fleet.platformFromUname('MINGW64_NT-10.0-26100', 'x86_64'), 'win32-x64');
        assert.equal(fleet.platformFromUname('SunOS', 'sparc'), null);
        assert.equal(fleet.windowsPath('/c/Code/al_the_bear'), 'C:\\Code\\al_the_bear');
        const rel = 'inhouse/ws';
        const linux = fleet.remoteBuild({ shell: 'bash', root: '/srv/repos/al_the_bear' }, rel);
        assert.equal(linux, "bash -lc 'cd /srv/repos/al_the_bear/inhouse/ws/tom_ai/vscode/tom_vscode_extension && TOM_LAYER_FF=1 nice -n 10 ./compile_and_install.sh --binaries-only'");
        const win = fleet.remoteBuild({ shell: 'gitbash', root: '/c/Code/al_the_bear' }, rel);
        assert.equal(win, "$env:TOM_LAYER_FF='1'; powershell -NoProfile -ExecutionPolicy Bypass -File \"C:\\Code\\al_the_bear\\inhouse\\ws\\tom_ai\\vscode\\tom_vscode_extension\\compile_and_install.ps1\" -BinariesOnly; exit $LASTEXITCODE");
        const probe = fleet.probeScript('/c/Code/al_the_bear/inhouse/ws');
        assert.ok(!probe.includes('$'), 'PowerShell would expand $ in the Git Bash wrap');
        assert.match(fleet.remoteBash({ shell: 'gitbash' }, probe), /^& "C:\\Program Files\\Git\\bin\\bash\.exe" -lc "cd \/c\/Code/);
        assert.match(fleet.remoteBash({ shell: 'bash' }, probe), /^bash -lc 'cd /);
    });

    test('FB-3: the probe answer and the level check', () => {
        const answer = ['Welcome to the host', 'Linux', 'x86_64', 'aaa1111', 'bbb2222', 'none', 'dart', 'node', ''].join('\r\n');
        const p = fleet.parseProbe(answer);
        assert.deepEqual(p, { platform: 'linux-x64', heads: { 'tom_ai/vscode': 'aaa1111', 'tom_ai/d4rt': 'bbb2222', 'tom_ai/ai_build': 'none' }, dart: true, node: true });
        assert.equal(fleet.parseProbe('Linux\nx86_64\n'), null);
        const here = { heads: { 'tom_ai/vscode': 'aaa1111', 'tom_ai/d4rt': 'ccc3333', 'tom_ai/ai_build': 'ddd4444' } };
        assert.deepEqual(fleet.levelDiffs(p, here), ['tom_ai/d4rt (bbb2222, here ccc3333)', 'tom_ai/ai_build (none, here ddd4444)']);
        assert.deepEqual(fleet.levelDiffs(here, here), []);
    });
});
