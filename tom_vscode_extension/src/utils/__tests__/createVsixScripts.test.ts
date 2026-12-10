/**
 * The VSIX create scripts (vscimpb155): create_all_vsix.sh / .ps1 pack the three platform VSIX from the
 * binaries layer; create_macos_vsix.sh, create_linux_vsix.sh and create_windows_vsix.ps1 pack this host's
 * platform's VSIX with its binaries built from source. Every one is package-only (through install_extension.*)
 * and publishes. Bash runs for real where it can stop before a build (the platform check, create_all's
 * refusals); PowerShell cannot run here and is checked in its source.
 *
 *   CS-1 create_all_vsix.sh: the release precheck, the layer sync, the binaries' check, then one package-only run
 *        of install_extension.sh from the layer for the three platforms (no Dart, no second sync), the summary
 *        with each binary's stamp and freshness, the release; --layer / --clone / --no-release, the whole help
 *   CS-2 create_all_vsix.sh refuses, before anything is built: a layer with uncommitted changes, a layer that has
 *        diverged from its remote, a platform whose binary the layer lacks (run for real on a throw-away layer)
 *   CS-3 create_all_vsix.ps1: the same steps in the same order
 *   CS-4 create_macos_vsix.sh / create_linux_vsix.sh: their platform, the platform check before anything else, the
 *        Dart SDK required, a from-source package-only run of install_extension.sh packing one VSIX, its summary
 *        and its release; executable; the whole help
 *   CS-5 the platform check with a faked `uname`: the wrong platform refused with a message naming this host and
 *        the script for it (macOS, Linux, Windows' Git Bash, another system); the right one passes
 *   CS-6 create_windows_vsix.ps1: Windows x64 checked first ($IsWindows, the architecture), the Dart SDK required,
 *        one from-source VSIX, its summary and its release
 *   CS-7 the old create scripts and the fleet build are gone, and nothing in the extension names them
 *   CS-8 install_extension.sh --package-only / install_extension.ps1 -PackageOnly: no uninstall, no install,
 *        no prompt; still packaged and checked
 *   CS-9 the summary prints the VSIX path and the workspace template beside it (bash, run for real)
 *   CS-10 install_extension.sh / .ps1: --binaries-only (from source with Dart only: no npm, no TypeScript, no VSIX,
 *        ends after the layer, before the template), --layer-binaries (the layer synced, a refusal fatal, then
 *        bundled; no Dart build), a from-source build puts its binaries into the layer, --no-layer; the wrong
 *        combinations refused (bash, run for real)
 *   CS-11 compile_and_install.sh / .ps1 pass --binaries-only / --no-layer on; --binaries-only without Dart is
 *        refused and ends with the layer report for this platform
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variables as the scripts read them */
import test, { describe, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync, spawnSync } from 'child_process';

const EXT = path.resolve(__dirname, '..', '..', '..');
const read = (f: string): string => fs.readFileSync(path.join(EXT, f), 'utf8');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'create-vsix-')));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });
const executable = (f: string): boolean => (fs.statSync(path.join(EXT, f)).mode & 0o111) !== 0;

const GIT_ENV = {
    GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'init.defaultBranch', GIT_CONFIG_VALUE_0: 'main',
};
function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } }).trim();
}

/** A bare remote and a clone of it as `tom_binaries`, its tom/ holding every platform's binaries. */
function layer(name: string): { remote: string; repo: string } {
    const root = path.join(SANDBOX, name);
    const remote = path.join(root, 'remote.git');
    fs.mkdirSync(remote, { recursive: true });
    git(root, 'init', '--quiet', '--bare', remote);
    const repo = path.join(root, 'tom_binaries');
    git(root, 'clone', '--quiet', remote, repo);
    for (const [platform, ext] of [['darwin-arm64', ''], ['linux-x64', ''], ['win32-x64', '.exe']]) {
        fs.mkdirSync(path.join(repo, 'tom', platform), { recursive: true });
        for (const name of ['tom_bs', 'tomspecs']) { fs.writeFileSync(path.join(repo, 'tom', platform, `${name}${ext}`), 'x\n'); }
    }
    git(repo, 'add', '.');
    git(repo, 'commit', '--quiet', '-m', 'binaries');
    git(repo, 'push', '--quiet', 'origin', 'HEAD:main');
    git(repo, 'branch', '--quiet', '--set-upstream-to=origin/main');
    return { remote, repo };
}

/** Run create_all_vsix.sh on a layer, without a release. */
function createAll(repo: string) {
    return spawnSync('bash', [path.join(EXT, 'create_all_vsix.sh'), '--layer', repo, '--no-release'], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
}

/** A directory with a `uname` answering `-s` / `-m` as given, for PATH. */
function fakeUname(name: string, os_: string, arch: string): string {
    const dir = path.join(SANDBOX, `uname-${name}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'uname'), `#!/bin/sh\ncase "$1" in\n  -s) echo '${os_}' ;;\n  -m) echo '${arch}' ;;\n  *) echo '${os_}' ;;\nesac\n`, { mode: 0o755 });
    return dir;
}

describe('the VSIX create scripts', () => {
    test('CVS-1: create_all_vsix.sh', () => {
        const sh = read('create_all_vsix.sh');
        const at = (s: string): number => { const i = sh.indexOf(s); assert.ok(i > 0, s); return i; };
        const precheck = at('RELEASE_PRECHECK="$(tom_release_precheck "$SCRIPT_DIR" "$NO_RELEASE")"');
        const sync = at('node scripts/binaries-layer.cjs sync --platforms "$PLATFORMS" ) || exit 1');
        const required = at('node scripts/binaries-layer.cjs require --platforms "$PLATFORMS" ) || exit 1');
        const pack = at('"$SCRIPT_DIR/install_extension.sh"');
        assert.ok(precheck < sync && sync < required && required < pack, 'precheck, sync, require, then packaging');
        assert.match(sh, /PLATFORMS="darwin-arm64,linux-x64,win32-x64"/);
        for (const flag of ['export TOM_LAYER_BINARIES=1', 'export TOM_LAYER_PLATFORMS="$PLATFORMS"', 'export TOM_LAYER_NO_SYNC=1', 'export TOM_PACKAGE_ONLY=1',
            'export TOM_SPLIT_PLATFORMS=1', 'export TOM_SKIP_FINISH_TS=1', 'export TOM_NO_DART=1']) {
            assert.ok(sh.slice(required, pack).includes(flag), flag);
        }
        assert.ok(!sh.includes('TOM_BRIDGE_FROM_SOURCE') && !sh.includes('find-dart'), 'no Dart step');
        const tail = sh.slice(pack);
        assert.match(tail, /tom_print_layer_vsix_summary "\$SCRIPT_DIR" "\$PLATFORMS"\ntom_release_publish "\$SCRIPT_DIR" "\$\(tom_platform_vsixes "\$SCRIPT_DIR"\)" "\$\(basename "\$0"\)" "\$RELEASE_PRECHECK" "\$NO_RELEASE"/);
        assert.match(sh, /--layer\) LAYER="\$\{2:-\}"/);
        assert.match(sh, /--clone\) CLONE=1/);
        assert.match(sh, /rm -rf "\$CLONE_DIR"\n\s+git clone --quiet --depth 1 "\$PUBLIC_REPO" "\$CLONE_DIR"/, 'its own clone made fresh, never reset');
        assert.ok(executable('create_all_vsix.sh'));
        const help = spawnSync('bash', [path.join(EXT, 'create_all_vsix.sh'), '--help'], { encoding: 'utf8' });
        assert.equal(help.status, 0);
        assert.match(help.stdout, /^Package the three platform VSIX files from the binaries layer/);
        assert.match(help.stdout, /binaries each VSIX carries and each binary's build stamp and freshness\.\n$/, 'the whole help');
        assert.equal(spawnSync('bash', [path.join(EXT, 'create_all_vsix.sh'), '--bogus'], { encoding: 'utf8' }).status, 1);
        assert.equal(spawnSync('bash', [path.join(EXT, 'create_all_vsix.sh'), '--layer'], { encoding: 'utf8' }).status, 1);
    });

    test('CVS-2: create_all_vsix.sh refuses a dirty or diverged layer and a missing binary', () => {
        const notBuilt = (out: string): void => assert.doesNotMatch(out, /Installing tom_vscode_extension/, 'nothing built');
        // Dirty: an uncommitted file in the layer.
        const dirty = layer('dirty');
        fs.writeFileSync(path.join(dirty.repo, 'tom', 'linux-x64', 'stray'), 'x\n');
        let r = createAll(dirty.repo);
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.match(r.stderr, /The binaries layer has 1 uncommitted change\(s\) \(tom\/linux-x64\/stray\)/);
        notBuilt(r.stdout);
        // Diverged: a commit of its own and one on the remote.
        const diverged = layer('diverged');
        const other = path.join(SANDBOX, 'diverged', 'other');
        git(SANDBOX, 'clone', '--quiet', diverged.remote, other);
        fs.writeFileSync(path.join(other, 'tom', 'win32-x64', 'tom_bs.exe'), 'theirs\n');
        git(other, 'commit', '--quiet', '-am', 'theirs');
        git(other, 'push', '--quiet');
        fs.writeFileSync(path.join(diverged.repo, 'tom', 'darwin-arm64', 'tom_bs'), 'mine\n');
        git(diverged.repo, 'commit', '--quiet', '-am', 'mine');
        r = createAll(diverged.repo);
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.match(r.stderr, /The binaries layer has diverged: 1 commit\(s\) of its own, 1 on origin\/main it lacks/);
        assert.equal(fs.readFileSync(path.join(diverged.repo, 'tom', 'darwin-arm64', 'tom_bs'), 'utf8'), 'mine\n', 'nothing merged');
        notBuilt(r.stdout);
        // Behind only: fast-forwarded; then a binary missing: refused.
        const missing = layer('missing');
        const pusher = path.join(SANDBOX, 'missing', 'other');
        git(SANDBOX, 'clone', '--quiet', missing.remote, pusher);
        fs.rmSync(path.join(pusher, 'tom', 'win32-x64', 'tomspecs.exe'));
        git(pusher, 'commit', '--quiet', '-am', 'win32 tomspecs gone');
        git(pusher, 'push', '--quiet');
        r = createAll(missing.repo);
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.match(r.stdout, /binaries layer fast-forwarded by 1 commit\(s\)/);
        assert.match(r.stderr, /The binaries layer \(.*\) lacks win32-x64\/tomspecs\.exe\./);
        notBuilt(r.stdout);
    });

    test('CVS-3: create_all_vsix.ps1', () => {
        const ps = read('create_all_vsix.ps1');
        const at = (s: string): number => { const i = ps.indexOf(s); assert.ok(i > 0, s); return i; };
        const precheck = at('$ReleasePrecheck = Get-TomReleasePrecheck $ScriptDir $NoRelease');
        const sync = at('& node scripts/binaries-layer.cjs sync --platforms $Platforms');
        const required = at('& node scripts/binaries-layer.cjs require --platforms $Platforms');
        const pack = at("& (Join-Path $ScriptDir 'install_extension.ps1')");
        assert.ok(precheck < sync && sync < required && required < pack);
        assert.match(ps, /if \(\$Synced -ne 0\) \{ exit 1 \}\n\s+if \(\$Complete -ne 0\) \{ exit 1 \}/);
        for (const flag of ["$env:TOM_LAYER_BINARIES = '1'", '$env:TOM_LAYER_PLATFORMS = $Platforms', "$env:TOM_LAYER_NO_SYNC = '1'", "$env:TOM_PACKAGE_ONLY = '1'",
            "$env:TOM_SPLIT_PLATFORMS = '1'", "$env:TOM_SKIP_FINISH_TS = '1'", "$env:TOM_NO_DART = '1'"]) {
            assert.ok(ps.slice(required, pack).includes(flag), flag);
        }
        assert.match(ps, /\$Platforms = 'darwin-arm64,linux-x64,win32-x64'/);
        assert.match(ps, /param\(\s+\[string\]\$Layer = '',\s+\[switch\]\$Clone,\s+\[switch\]\$NoRelease\s+\)/);
        assert.match(ps, /Write-TomLayerVsixSummary \$ScriptDir \$Platforms/);
        assert.match(ps, /Publish-TomRelease \$ScriptDir "\$\(\(Get-TomPlatformVsixes \$ScriptDir\) -join "`n"\)" 'create_all_vsix\.ps1' \$ReleasePrecheck \$NoRelease/);
        assert.ok(!ps.includes('TOM_BRIDGE_FROM_SOURCE') && !ps.includes('reset --hard'));
    });

    test('CVS-4: create_macos_vsix.sh and create_linux_vsix.sh', () => {
        for (const [file, platform] of [['create_macos_vsix.sh', 'darwin-arm64'], ['create_linux_vsix.sh', 'linux-x64']]) {
            const sh = read(file);
            assert.match(sh, new RegExp(`tom_create_platform_vsix ${platform} "\\$\\(basename "\\$0"\\)" "\\$@"`), file);
            assert.ok(executable(file), `${file} is executable`);
            const help = spawnSync('bash', [path.join(EXT, file), '--help'], { encoding: 'utf8' });
            assert.equal(help.status, 0);
            assert.match(help.stdout, new RegExp(`^Package the ${platform} VSIX`), `${file}: the help from its first line`);
            assert.match(help.stdout, /carries and their build stamps \(scripts\/binaries-layer\.cjs report\)\.\n$/, `${file}: the whole help`);
            assert.equal(spawnSync('bash', [path.join(EXT, file), '--bogus'], { encoding: 'utf8' }).status, 1);
        }
        const helper = read('scripts/create_platform_vsix.sh');
        const body = helper.slice(helper.indexOf('tom_create_platform_vsix() {'));
        const at = (s: string): number => { const i = body.indexOf(s); assert.ok(i > 0, s); return i; };
        const check = at('tom_require_vsix_platform "$platform" "$script"');
        const precheck = at('precheck="$(tom_release_precheck "$dir" "$no_release")"');
        const dart = at('node scripts/find-dart.cjs > /dev/null');
        const pack = at('"$dir/install_extension.sh"');
        assert.ok(check < precheck && precheck < dart && dart < pack, 'the platform first, then the release precheck, Dart, the build');
        for (const flag of ['export TOM_BRIDGE_FROM_SOURCE=1', 'export TOM_PACKAGE_ONLY=1', 'export TOM_SPLIT_PLATFORMS=1', 'export TOM_SKIP_FINISH_TS=1']) {
            assert.ok(body.slice(dart, pack).includes(flag), flag);
        }
        assert.match(body, /needs the Dart SDK, which was not found\."\n\s+echo "   Without Dart: create_all_vsix\.sh packs every platform's VSIX/);
        assert.match(body.slice(pack), /tom_print_layer_vsix_summary "\$dir" "\$platform"\n\s+tom_release_publish "\$dir" "\$vsix" "\$script" "\$precheck" "\$no_release"/, 'its one VSIX published');
        assert.ok(!body.includes('TOM_LAYER_BINARIES'), 'built from source, not from the layer');
    });

    test('CVS-5: the platform check with a faked uname', () => {
        const runAs = (file: string, os_: string, arch: string) => spawnSync('bash', [path.join(EXT, file)], {
            encoding: 'utf8', env: { ...process.env, PATH: `${fakeUname(`${os_}-${arch}`, os_, arch)}:${process.env.PATH}` },
        });
        let r = runAs('create_linux_vsix.sh', 'Darwin', 'arm64');
        assert.equal(r.status, 1);
        assert.equal(r.stdout.trim(), '❌ create_linux_vsix.sh builds the linux-x64 VSIX and must run on Linux x64; this is Darwin arm64 — use create_macos_vsix.sh or create_all_vsix.sh.');
        r = runAs('create_macos_vsix.sh', 'Linux', 'x86_64');
        assert.equal(r.status, 1);
        assert.match(r.stdout, /create_macos_vsix\.sh builds the darwin-arm64 VSIX and must run on macOS arm64 \(Apple silicon\); this is Linux x86_64 — use create_linux_vsix\.sh or create_all_vsix\.sh\./);
        r = runAs('create_macos_vsix.sh', 'MINGW64_NT-10.0-26100', 'x86_64');
        assert.match(r.stdout, /this is MINGW64_NT-10\.0-26100 x86_64 — use create_windows_vsix\.ps1 or create_all_vsix\.sh\./);
        r = runAs('create_macos_vsix.sh', 'Darwin', 'x86_64');
        assert.equal(r.status, 1, 'an Intel Mac is no darwin-arm64');
        assert.match(r.stdout, /this is Darwin x86_64 — use create_all_vsix\.sh\./);
        r = runAs('create_linux_vsix.sh', 'Linux', 'aarch64');
        assert.match(r.stdout, /this is Linux aarch64 — use create_all_vsix\.sh\./);
        // The right platform passes the check.
        const helper = path.join(EXT, 'scripts', 'create_platform_vsix.sh');
        for (const [os_, arch, platform] of [['Linux', 'x86_64', 'linux-x64'], ['Darwin', 'arm64', 'darwin-arm64'], ['MSYS_NT-10.0', 'x86_64', 'win32-x64']]) {
            const pass = spawnSync('bash', ['-c', `source "${helper}" && tom_vsix_host_platform && tom_require_vsix_platform ${platform} t.sh && echo passed`], {
                encoding: 'utf8', env: { ...process.env, PATH: `${fakeUname(`${os_}-${arch}-ok`, os_, arch)}:${process.env.PATH}` },
            });
            assert.equal(pass.stdout, `${platform}\npassed\n`, `${os_} ${arch}`);
        }
    });

    test('CVS-6: create_windows_vsix.ps1', () => {
        const ps = read('create_windows_vsix.ps1');
        const at = (s: string): number => { const i = ps.indexOf(s); assert.ok(i > 0, s); return i; };
        const check = at("if (-not $OnWindows -or $Arch -ne 'AMD64') {");
        const precheck = at('$ReleasePrecheck = Get-TomReleasePrecheck $ScriptDir $NoRelease');
        const dart = at('$null = & node scripts/find-dart.cjs');
        const pack = at("& (Join-Path $ScriptDir 'install_extension.ps1')");
        assert.ok(check < precheck && precheck < dart && dart < pack);
        assert.match(ps, /\$OnWindows = if \(Test-Path variable:IsWindows\) \{ \$IsWindows \} else \{ \$env:OS -eq 'Windows_NT' \}/);
        assert.match(ps, /\$Arch = if \(\$env:PROCESSOR_ARCHITEW6432\) \{ \$env:PROCESSOR_ARCHITEW6432 \} else \{ \$env:PROCESSOR_ARCHITECTURE \}/);
        assert.match(ps, /create_windows_vsix\.ps1 builds the win32-x64 VSIX and must run on Windows x64; this is \$Here - \$Hint\./);
        assert.match(ps, /'use create_macos_vsix\.sh or create_all_vsix\.ps1'/);
        for (const flag of ["$env:TOM_BRIDGE_FROM_SOURCE = '1'", "$env:TOM_PACKAGE_ONLY = '1'", "$env:TOM_SPLIT_PLATFORMS = '1'", "$env:TOM_SKIP_FINISH_TS = '1'"]) {
            assert.ok(ps.slice(dart, pack).includes(flag), flag);
        }
        assert.match(ps, /\$Vsix = Join-Path \$ScriptDir "tom-ai-extension-\$Platform\.vsix"/);
        assert.match(ps, /Write-TomLayerVsixSummary \$ScriptDir \$Platform\nPublish-TomRelease \$ScriptDir \$Vsix 'create_windows_vsix\.ps1' \$ReleasePrecheck \$NoRelease/);
        assert.match(ps, /\$Platform = 'win32-x64'/);
    });

    test('CVS-7: the old scripts are gone and nothing names them', () => {
        const gone = ['create_vsix', 'create_vsix_nodart', 'create_currentbinaries_vsix', 'create_fleetcompiled_vsix', 'create_layerbinaries_vsix'];
        for (const name of gone) {
            for (const ext of ['.sh', '.ps1']) { assert.equal(fs.existsSync(path.join(EXT, `${name}${ext}`)), false, `${name}${ext}`); }
        }
        assert.equal(fs.existsSync(path.join(EXT, 'scripts', 'fleet-binaries.cjs')), false, 'the fleet build');
        const names = new RegExp(`\\b(${gone.join('|')})\\b|fleet-binaries|TOM_LAYER_FF`);
        const skip = new Set(['node_modules', 'out', '.git', 'bin', 'bin.staging', '.vsix-split', '.tom_binaries', 'vendor', 'resources']);
        const offenders: string[] = [];
        const walk = (dir: string): void => {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                if (skip.has(e.name)) { continue; }
                const full = path.join(dir, e.name);
                if (e.isDirectory()) { walk(full); continue; }
                if (!/\.(ts|cjs|js|sh|ps1|md|json|ya?ml)$|^\.(gitignore|vscodeignore)$/.test(e.name)) { continue; }
                // This test names them to look for them.
                if (/^createVsixScripts\.test\.(ts|js)$/.test(e.name)) { continue; }
                if (names.test(fs.readFileSync(full, 'utf8'))) { offenders.push(path.relative(EXT, full)); }
            }
        };
        walk(EXT);
        assert.deepEqual(offenders, [], 'no file names the old scripts, the fleet build or TOM_LAYER_FF');
    });

    test('CVS-8: package only', () => {
        const sh = read('install_extension.sh');
        assert.match(sh, /--package-only\) export TOM_PACKAGE_ONLY=1 ;;/);
        assert.match(sh, /if \[ "\$PACKAGE_ONLY" = "1" \]; then\n\s+echo "📦 Package only: the VSIX is built and checked, not installed\."\nelif CODE_CLI="\$\(tom_find_code_cli\)"/, 'no code CLI looked up: no uninstall');
        assert.match(sh, /# Uninstall old version\(s\)\nif \[ -n "\$CODE_CLI" \]; then/);
        assert.match(sh, /elif \[ "\$PACKAGE_ONLY" = "1" \]; then\n\s+echo ""\n\s+echo "📦 Package only: not installed/);
        assert.ok(sh.indexOf('node scripts/check-vsix-contents.cjs "$VSIX_FILE"') < sh.indexOf('📦 Package only: not installed'), 'still checked');
        const ps1 = read('install_extension.ps1');
        assert.match(ps1, /param\(\[switch\]\$NoDart, \[switch\]\$PackageOnly[,)]/);
        assert.match(ps1, /elseif \(\$Arg -eq '--package-only'\) \{ \$PackageOnly = \$true \}/);
        assert.match(ps1, /if \(\$FromSource -or \$PackageOnlyMode[^)]*\) \{\s+\$Result = 'y'/, 'no prompt');
        assert.match(ps1, /if \(\$PackageOnlyMode\) \{\s+Write-Host ""\s+Write-Host "Package only: not installed/);
    });

    test('CVS-9: the summary names the template', () => {
        const dir = fs.mkdtempSync(path.join(SANDBOX, 'summary-'));
        fs.writeFileSync(path.join(dir, 'tom-ai-extension-0.1.0.vsix'), '');
        fs.writeFileSync(path.join(dir, 'workspace_template.zip'), '');
        const run = spawnSync('bash', ['-c', `source "${path.join(EXT, 'scripts', 'install_summary.sh')}" && tom_print_vsix_path "${dir}"`], { encoding: 'utf8' });
        assert.equal(run.status, 0, run.stderr);
        assert.ok(run.stdout.includes(`📦 VSIX: ${dir}/tom-ai-extension-0.1.0.vsix`));
        assert.ok(run.stdout.includes(`📦 Workspace template: ${dir}/workspace_template.zip (also inside the VSIX)`));
        assert.match(read('scripts/install_summary.ps1'), /Write-Host "Workspace template: \$template \(also inside the VSIX\)"/);
    });

    test('CVS-10: install_extension binaries-only, layer-binaries and the layer', () => {
        const sh = read('install_extension.sh');
        for (const opt of ['--binaries-only) export TOM_BINARIES_ONLY=1 ;;', '--layer-binaries) export TOM_LAYER_BINARIES=1 ;;', '--no-layer) export TOM_NO_LAYER=1 ;;']) {
            assert.ok(sh.includes(opt), opt);
        }
        const skipStart = sh.indexOf('if [ "$BINARIES_ONLY" != "1" ]; then\n# Build the TomSpecs SOM');
        const skipEnd = sh.indexOf('rm -f *.vsix\nfi # BINARIES_ONLY');
        assert.ok(skipStart > 0 && skipEnd > skipStart, 'SOM, npm, TypeScript, code CLI and vsce skipped');
        assert.ok(sh.indexOf('npm install\n') > skipStart && sh.indexOf('npm install\n') < skipEnd);
        assert.match(sh, /if \[ "\$LAYER_BINARIES" = "1" \]; then\n[\s\S]*?node scripts\/binaries-layer\.cjs sync \|\| exit 1\n[\s\S]*?node scripts\/binaries-layer\.cjs bundle "\$\{LAYER_ARGS\[@\]\}" \|\| exit 1\nelif \[ "\$FROM_SOURCE" = "1" \] && \[ "\$NO_DART" = "1" \]/,
            'the layer synced (a refusal fatal), then bundled');
        const publish = sh.indexOf('node scripts/binaries-layer.cjs publish )');
        assert.ok(publish > sh.indexOf('node scripts/build-validate-codespecs.cjs'), 'after both binaries are built');
        assert.match(sh, /if \[ "\$FROM_SOURCE" = "1" \] && \[ "\$NO_DART" != "1" \] && \[ "\$NO_LAYER" != "1" \]; then/);
        assert.match(sh, /if \[ "\$PUBLISH_STATUS" = "1" \]; then\n\s+echo "❌ Putting the binaries into the binaries layer failed/, 'only a failed publish is fatal; a refused push is not');
        const exitAt = sh.indexOf('(no VSIX: --binaries-only)."\n    exit 0');
        assert.ok(exitAt > publish && exitAt < sh.indexOf('# ── The workspace template'), 'binaries-only ends before the template and the VSIX');
        const env = { ...process.env, TOM_BRIDGE_FROM_SOURCE: '', TOM_BINARIES_ONLY: '', TOM_LAYER_BINARIES: '' };
        const notFromSource = spawnSync('bash', [path.join(EXT, 'install_extension.sh'), '--binaries-only'], { encoding: 'utf8', env });
        assert.equal(notFromSource.status, 1);
        assert.match(notFromSource.stdout, /--binaries-only builds the binaries from source with Dart/);
        const layerFromSource = spawnSync('bash', [path.join(EXT, 'install_extension.sh'), '--layer-binaries'], { encoding: 'utf8', env: { ...env, TOM_BRIDGE_FROM_SOURCE: '1' } });
        assert.equal(layerFromSource.status, 1);
        assert.match(layerFromSource.stdout, /--layer-binaries takes the binaries from the layer/);

        const ps1 = read('install_extension.ps1');
        assert.match(ps1, /param\(\[switch\]\$NoDart, \[switch\]\$PackageOnly, \[switch\]\$BinariesOnly, \[switch\]\$LayerBinaries, \[switch\]\$NoLayer\)/);
        assert.match(ps1, /if \(-not \$BinariesOnlyMode\) \{\n# Build the TomSpecs SOM/);
        assert.match(ps1, /\} # BinariesOnlyMode/);
        assert.match(ps1, /Invoke-Native \{ node scripts\/binaries-layer\.cjs sync \}\n\s+if \(\$LASTEXITCODE -ne 0\) \{ Write-Error "The binaries layer could not be brought level/);
        assert.match(ps1, /if \(\$LayerBinariesMode\) \{[\s\S]*?Invoke-Native \{ node scripts\/binaries-layer\.cjs bundle --platforms \$env:TOM_LAYER_PLATFORMS \}/);
        assert.match(ps1, /if \(\$FromSource -and -not \$NoDartMode -and -not \$NoLayerMode\) \{/);
        assert.match(ps1, /Invoke-Native \{ node scripts\/binaries-layer\.cjs publish \}\n\s+\$PublishStatus = \$LASTEXITCODE/);
        const psExit = ps1.indexOf('(no VSIX: -BinariesOnly)."\n        exit 0');
        assert.ok(psExit > 0 && psExit < ps1.indexOf('# ── The workspace template'));
    });

    test('CVS-11: compile_and_install passes the modes on', () => {
        const sh = read('compile_and_install.sh');
        assert.ok(sh.includes('--binaries-only) export TOM_BINARIES_ONLY=1 ;;'));
        assert.ok(sh.includes('--no-layer) export TOM_NO_LAYER=1 ;;'));
        assert.match(sh, /if \[ "\$\{TOM_BINARIES_ONLY:-0\}" = "1" \] && \[ "\$\{TOM_NO_DART:-0\}" = "1" \]; then\n\s+echo "❌ --binaries-only needs a Dart SDK/);
        assert.match(sh, /node scripts\/binaries-layer\.cjs report --platforms/);
        const noDart = spawnSync('bash', [path.join(EXT, 'compile_and_install.sh'), '--binaries-only', '--no-dart'], { encoding: 'utf8' });
        assert.equal(noDart.status, 1);
        assert.match(noDart.stdout, /--binaries-only needs a Dart SDK \(--no-dart given\)/);
        const ps1 = read('compile_and_install.ps1');
        assert.match(ps1, /param\(\[switch\]\$NoDart, \[switch\]\$BinariesOnly, \[switch\]\$NoLayer\)/);
        assert.match(ps1, /if \(\$BinariesOnly -and \$NoDartMode\) \{\s+Write-Error "-BinariesOnly needs a Dart SDK/);
        assert.match(ps1, /& node scripts\/binaries-layer\.cjs report --platforms \$Platform/);
    });
});
